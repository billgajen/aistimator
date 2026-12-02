import { NextResponse, type NextRequest } from 'next/server'
import { DEFAULT_LIVE_VOICE } from '@qolumns/shared'
import { loadVoiceBusiness } from '@/lib/assistant/business'
import { createCall } from '@/lib/assistant/calls'
import { DEMO_CALL, DEMO_CALLER, DEMO_FACTS, DEMO_WORDS, demoGreeting, decideDemoCall, demoCallCounts, demoContact, demoLive } from '@/lib/assistant/demo'
import { deviceIdOf, ipHashOf } from '@/lib/assistant/guard'
import { CHECK_NOT_RUN_MESSAGE, HUMAN_CHECK_MESSAGE, HUMAN_CHECK_TIMEOUT_MS, humanCheckOf, mayStartCall, refusalCodeOf, refusalLogLine } from '@/lib/assistant/human-check'
import { readBody } from '@/lib/assistant/route-session'
import { sessionSecret } from '@/lib/assistant/session'
import { openCall } from '@/lib/assistant/start'
import { launched } from '@/lib/marketing/launch'
import { checkRateLimit, getClientIp, rateLimitedResponse } from '@/lib/rate-limit'
import { createAdminClient } from '@/lib/supabase/server'
import { verifyTurnstileToken } from '@/lib/turnstile'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

const fail = (status: number, code: string, message: string, more: Record<string, unknown> = {}) => NextResponse.json({ error: { code, message }, ...more }, { status })
/** What a visitor's page is not sent: what a call costs us, how the engine is tuned, and counts of other visitors */
const NOT_FOR_A_VISITOR = ['prices', 'minutePrice', 'backendPrice', 'tuning', 'guard', 'instruction', 'typical', 'contact']

/**
 * POST /api/public/assistant/demo   { turnstileToken, deviceId }
 *
 * T-219: start the website's demo call: a visitor talks to her as the example business. It is
 * there only once she is launched to everyone (the site shows her only then); before that the
 * route is not there.
 *
 * Nothing of a demo call is real (lib/assistant/demo.ts). In order: the route's own rate limit;
 * the bot check, which a call needs to have PASSED (as for any call); the day's two limits, counted
 * from the demo calls themselves; then a call is opened for two minutes. When a limit is reached
 * the answer says `sample: true` and the page shows a sample call instead. A demo call is kept
 * like any call (so what it cost us is recorded), under the example business, as its own kind.
 */
async function POST(request: NextRequest) {
  // T-220: and only where the live demo is switched on (DEMO_LIVE); the site's demo is the pre-made sample call
  if (!launched('assistant') || !demoLive()) return fail(404, 'NOT_FOUND', 'Not found')
  const ip = getClientIp(request)
  const body = await readBody(request, 40_000)
  if (!body) return fail(400, 'INVALID_REQUEST', 'Something is missing. Reload the page and try again.')
  const limit = await checkRateLimit('assistant_start', { ip, key: DEMO_CALL.tenantId })
  if (!limit.allowed) return rateLimitedResponse(limit)
  const db = createAdminClient()
  try {
    const verification = await verifyTurnstileToken(typeof body.turnstileToken === 'string' ? body.turnstileToken : undefined, ip, HUMAN_CHECK_TIMEOUT_MS)
    const human = humanCheckOf(verification)
    if (!mayStartCall(human)) {
      console.warn(refusalLogLine(verification, 'site', body.checkNote))
      return human === 'failed' ? fail(403, refusalCodeOf(human), HUMAN_CHECK_MESSAGE) : fail(403, refusalCodeOf(human), CHECK_NOT_RUN_MESSAGE, { sample: true })
    }

    const secret = sessionSecret()
    if (!secret) return fail(503, 'NOT_CONFIGURED', DEMO_WORDS.notNow, { sample: true })
    const visitor = { deviceId: deviceIdOf(body.deviceId), ipHash: ipHashOf(ip, secret) }
    const now = new Date()
    const decision = decideDemoCall(await demoCallCounts(db, visitor.ipHash, now))
    if (!decision.allowed) return fail(429, decision.why === 'site_cap' ? 'DEMO_BUSY' : 'DEMO_LIMIT', DEMO_WORDS[decision.why], { sample: true })

    const business = await loadVoiceBusiness(db, DEMO_CALL.tenantId)
    if (!business) return fail(503, 'NOT_CONFIGURED', DEMO_WORDS.notNow, { sample: true })
    const voice = DEFAULT_LIVE_VOICE
    const setup = { prices: 'full', bookings: true, canBook: true, questions: true, advice: true, pace: 'normal' }
    // the row holds no name, email or phone number: only the visitor's hashed address, which the day's limit counts
    const callId = await createCall(db, { tenantId: DEMO_CALL.tenantId, kind: 'demo', placedOn: 'site', engine: 'gemini', voice, contact: demoContact(visitor.ipHash), setup })
    const opened = await openCall({
      kind: 'demo',
      business,
      engine: 'gemini',
      voice,
      contact: DEMO_CALLER,
      userId: '',
      visitor,
      callId,
      secret,
      setup: { basedIn: business.basedIn, generalAdvice: true, prices: 'full', canBook: true, questions: true, greeting: demoGreeting(), urgent: null, answers: [], quote: null, real: true, pace: 'normal', facts: DEMO_FACTS, notes: '', canLookUp: false },
      guard: { blocked: false, blockedUntil: null, strikes: 0, deviceCallsToday: null, businessCallsToday: null, unavailable: false },
      humanCheck: human,
      now,
      db,
      shorter: { callSeconds: DEMO_CALL.callSeconds, wrapUpSeconds: DEMO_CALL.wrapUpSeconds, wrapUpNote: DEMO_CALL.wrapUpNote },
    })
    if (!opened.ok) {
      // a call that never opened used nothing and is not kept
      await db.from('assistant_calls').delete().eq('id', callId).eq('tenant_id', DEMO_CALL.tenantId)
      return fail(opened.status, opened.code, DEMO_WORDS.notNow, { sample: true })
    }
    await db.from('assistant_calls').update({ model: opened.model }).eq('id', callId).eq('tenant_id', DEMO_CALL.tenantId)
    return NextResponse.json(Object.fromEntries(Object.entries(opened.payload).filter(([key]) => !NOT_FOR_A_VISITOR.includes(key))))
  } catch (error) {
    console.error('[Assistant] Could not start a demo call:', error instanceof Error ? error.name : 'unknown error')
    return fail(500, 'INTERNAL_ERROR', DEMO_WORDS.notNow, { sample: true })
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
