import { randomUUID } from 'crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { LIVE_VOICES, comparisonVoices, resolveComparisonModel } from '@qolumns/shared'
import { checkContact } from '@/lib/contact-rules'
import { createAdminClient } from '@/lib/supabase/server'
import { checkRateLimit, getClientIp, rateLimitedResponse } from '@/lib/rate-limit'
import { verifyTurnstileToken } from '@/lib/turnstile'
import { notThere, voiceTestAdmin } from '@/lib/assistant/access'
import { loadVoiceBusiness } from '@/lib/assistant/business'
import { ENGINES, type Engine } from '@/lib/assistant/config'
import { deviceIdOf, ipHashOf, startCall } from '@/lib/assistant/guard'
import { testPageGuardStore } from '@/lib/assistant/guard-store'
import { HUMAN_CHECK_MESSAGE, HUMAN_CHECK_TIMEOUT_MS, humanCheckOf, mayStartCall } from '@/lib/assistant/human-check'
import { openAiEnabled } from '@/lib/assistant/openai-live'
import { sessionSecret } from '@/lib/assistant/session'
import { openCall } from '@/lib/assistant/start'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

const fail = (status: number, code: string, message: string, more: Record<string, unknown> = {}) => NextResponse.json({ error: { code, message }, ...more }, { status })
const shortText = (value: unknown, max: number): string => (typeof value === 'string' ? value.trim().slice(0, max) : '')

/**
 * POST /api/admin/voice-test/session (T-210, T-211)
 *
 * Starts one test call. In order: the caller's details pass the business's own contact rules;
 * the bot check has passed; the visitor is not blocked and neither daily limit is reached; then
 * her instructions are built from the business's configuration and the call is opened on the
 * chosen engine with the model, the instructions, the voice and the tools fixed by the server.
 * The page gets what it needs to connect and a signed call session; it never gets an API key.
 * Nothing is stored but the call's counts and strikes (lib/assistant/guard.ts).
 */
async function POST(request: NextRequest) {
  const admin = await voiceTestAdmin()
  if (!admin) return notThere()
  const ip = getClientIp(request)
  const limit = await checkRateLimit('voice_test_start', { ip, key: admin.userId })
  if (!limit.allowed) return rateLimitedResponse(limit)

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const tenantId = typeof body?.tenantId === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(body.tenantId) ? body.tenantId : null
  const engine = (ENGINES as readonly string[]).includes(String(body?.engine ?? 'gemini')) ? (String(body?.engine ?? 'gemini') as Engine) : null
  if (!body || !tenantId || !engine || (engine === 'openai' && !openAiEnabled())) return fail(400, 'INVALID_REQUEST', 'Pick a business and one of the listed engines.')

  try {
    const business = await loadVoiceBusiness(createAdminClient(), tenantId)
    if (!business) return fail(404, 'NO_BUSINESS', 'There is no such business.')

    // 1. The caller's details, by the business's own rules (the request form's)
    const given = (typeof body.contact === 'object' && body.contact !== null ? body.contact : {}) as Record<string, unknown>
    const contact = checkContact({ name: shortText(given.name, 200), email: shortText(given.email, 300), phone: shortText(given.phone, 60) }, business.contactRequirement)
    if (!contact.ok) return fail(400, 'INVALID_CONTACT', 'Check the details and try again.', { fields: contact.errors })

    // The voice must be one of the chosen engine's, before anything is counted
    const offered = engine === 'gemini' ? LIVE_VOICES : (comparisonVoices(resolveComparisonModel('voice_call_openai', process.env).model)?.voices ?? [])
    const voice = typeof body.voice === 'string' && offered.includes(body.voice) ? body.voice : ''
    if (!voice || (engine === 'openai' && !(typeof body.sdp === 'string' && body.sdp.length > 0 && body.sdp.length < 20_000))) return fail(400, 'INVALID_REQUEST', 'Pick one of the listed voices.')

    // 2. The bot check: a call does not start without a passed one
    const human = humanCheckOf(await verifyTurnstileToken(typeof body.turnstileToken === 'string' ? body.turnstileToken : undefined, ip, HUMAN_CHECK_TIMEOUT_MS))
    if (!mayStartCall(human)) return fail(403, 'HUMAN_CHECK', HUMAN_CHECK_MESSAGE)

    const secret = sessionSecret()
    if (!secret) return fail(503, 'NOT_CONFIGURED', 'The voice test is not set up on this server.')

    // 3. Strikes, blocks and the day's limits. The address is hashed here and goes no further.
    const visitor = { deviceId: deviceIdOf(body.deviceId), ipHash: ipHashOf(ip, secret) }
    const now = new Date()
    const nowSeconds = Math.floor(now.getTime() / 1000)
    const start = await startCall(testPageGuardStore(), visitor, business.id, nowSeconds)
    if (!start.allowed) return fail(403, 'CALLS_UNAVAILABLE', start.message, { why: start.why, guard: start.status })

    // 4. Her instructions, and the call itself: opened the one way every call is (lib/assistant/start.ts).
    // This page's calls are dry runs: no call is recorded, and every tool only says what it would do.
    const opened = await openCall({
      kind: 'admin_test',
      business,
      engine,
      voice,
      contact: contact.clean,
      userId: admin.userId,
      visitor,
      callId: randomUUID(),
      secret,
      setup: { basedIn: shortText(body.basedIn, 80), generalAdvice: body.generalAdvice !== false },
      sdp: engine === 'openai' ? String(body.sdp) : undefined,
      guard: start.status,
      humanCheck: human,
      now,
    })
    if (!opened.ok) return fail(opened.status, opened.code, opened.message)
    return NextResponse.json(opened.payload)
  } catch (error) {
    console.error('[VoiceTest] Could not start a call:', error instanceof Error ? error.name : 'unknown error')
    return fail(500, 'INTERNAL_ERROR', 'The call could not be started.')
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
