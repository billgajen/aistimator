import { NextResponse, type NextRequest } from 'next/server'
import { getLiveMinutePrice, getLivePrice, getModelPrice, resolveComparisonModel } from '@qolumns/shared'
import { cleanTranscript, endCall, loadCall, saveProgress } from '@/lib/assistant/calls'
import { NO_MINUTES, NO_TOKENS, callCost, minuteCost, type CallTokens, type MinuteUsage } from '@/lib/assistant/cost'
import { afterCall } from '@/lib/assistant/notify'
import { saveCardTimes } from '@/lib/assistant/timeline'
import { readBody, sessionOf } from '@/lib/assistant/route-session'
import { sessionSecret } from '@/lib/assistant/session'
import { checkRateLimit, getClientIp, rateLimitedResponse } from '@/lib/rate-limit'
import { createAdminClient } from '@/lib/supabase/server'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'
// the notes are written, and the business emailed, before this answers
export const maxDuration = 60

const fail = (status: number, code: string, message: string) => NextResponse.json({ error: { code, message } }, { status })
const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0)

/** What the call cost us, at the registry's prices, from what the engine told the page. For our own monitoring only. */
function costOf(engine: string | null, model: string | null, seconds: number, raw: { tokens?: unknown; minutes?: unknown }) {
  const t = (raw.tokens ?? {}) as Partial<CallTokens>
  const tokens: CallTokens = { ...NO_TOKENS, turns: count(t.turns), textIn: count(t.textIn), audioIn: count(t.audioIn), otherIn: count(t.otherIn), textOut: count(t.textOut), audioOut: count(t.audioOut), thoughts: count(t.thoughts) }
  const m = (raw.minutes ?? {}) as Partial<MinuteUsage>
  const minutes: MinuteUsage = { ...NO_MINUTES, seconds, backendIn: count(m.backendIn), backendCachedIn: count(m.backendCachedIn), backendOut: count(m.backendOut) }
  if (engine === 'openai') {
    const cost = model ? minuteCost(minutes, getLiveMinutePrice(model), getModelPrice(resolveComparisonModel('voice_call_openai_backend', process.env).model)) : null
    return { engine, model, seconds, minutes, usd: cost?.totalUsd ?? null, usdPerMinute: cost?.perMinuteUsd ?? null }
  }
  const cost = model ? callCost(tokens, getLivePrice(model), seconds) : null
  return { engine, model, seconds, tokens, usd: cost?.totalUsd ?? null, usdPerMinute: cost?.perMinuteUsd ?? null }
}

/**
 * POST /api/public/assistant/progress (T-214)
 *
 * What a call's page sends as it goes: every few seconds its transcript so far (a sign of life),
 * and once, as the call ends, the whole transcript with why it ended. The END is where a call is
 * counted and finished: its length by our own clock (lib/assistant/calls.ts), its minutes, what it
 * cost us, the notes, the business's email. A page that closes without saying so is ended by the
 * daily job at its last sign of life.
 *
 * No audio is ever sent here: there is none to keep. Sent as text so that a page's last message
 * (sendBeacon, as it is closed) is read too.
 */
async function POST(request: NextRequest) {
  const body = await readBody(request)
  if (!body) return fail(400, 'INVALID_REQUEST', 'Nothing to record.')
  const secret = sessionSecret()
  if (!secret) return fail(503, 'NOT_CONFIGURED', 'Calls are not set up on this server.')
  // a call's last message may arrive a moment after its session ran out: it is still that call's
  const session = await sessionOf(body.session, secret, Math.floor(Date.now() / 1000) - 120)
  if (!session) return fail(401, 'INVALID_SESSION', 'This call has ended.')
  const limit = await checkRateLimit('assistant_call', { ip: getClientIp(request), key: session.callId })
  if (!limit.allowed) return rateLimitedResponse(limit)

  try {
    const db = createAdminClient()
    const transcript = cleanTranscript(body.transcript)
    const end = typeof body.end === 'object' && body.end !== null ? (body.end as Record<string, unknown>) : null
    if (!end) {
      await saveProgress(db, session.tenantId, session.callId, transcript)
      return NextResponse.json({ ok: true })
    }
    const live = await loadCall(db, session.tenantId, session.callId)
    if (!live) return fail(404, 'NOT_FOUND', 'Not found')
    const seconds = typeof end.seconds === 'number' ? end.seconds : undefined
    const ended = await endCall(db, session.tenantId, session.callId, { transcript, reason: typeof end.reason === 'string' ? end.reason : null, claimedSeconds: seconds })
    // already ended (a second goodbye, or the daily job got there first): nothing more to do
    if (!ended) return NextResponse.json({ ok: true, ended: false })
    // T-220: when each card came up on the caller's screen, as the page saw it
    await saveCardTimes(db, session.tenantId, session.callId, end.cards)
    // T-215: beside the cost, the settings the call ran with (written as it started) and what the page counted of
    // her manner: questions she repeated, turns that were not speech, and what set the ending off. Ours only.
    const q = (typeof end.quality === 'object' && end.quality !== null ? end.quality : {}) as { repeats?: unknown; blanks?: unknown; trigger?: unknown }
    const quality = { repeats: count(q.repeats), blanks: count(q.blanks), trigger: typeof q.trigger === 'string' ? q.trigger.slice(0, 40) : null }
    // T-229: a phone call's own timing (the worker's): from the line opening to her first sound, and each turn's wait. Numbers only.
    const t = (typeof end.timing === 'object' && end.timing !== null ? end.timing : null) as { connectMs?: unknown; turnMs?: unknown } | null
    const timing = t ? { connectMs: count(t.connectMs) || null, turnMs: Array.isArray(t.turnMs) ? t.turnMs.slice(0, 200).map((ms) => (typeof ms === 'number' && Number.isFinite(ms) ? Math.round(ms) : null)) : [] } : null
    // T-216: and what each look-up took (written as the call went)
    const { setup, lookups } = (ended.cost_json ?? {}) as { setup?: unknown; lookups?: unknown }
    await db.from('assistant_calls').update({ cost_json: { ...costOf(ended.engine, ended.model, ended.seconds, end), quality, ...(timing && { timing }), ...(setup ? { setup } : {}), ...(Array.isArray(lookups) && lookups.length > 0 ? { lookups } : {}) } }).eq('id', ended.id).eq('tenant_id', ended.tenant_id)
    await afterCall(db, ended)
    return NextResponse.json({ ok: true, ended: true })
  } catch (error) {
    console.error('[Assistant] progress failed:', error instanceof Error ? error.name : 'unknown error')
    return fail(500, 'INTERNAL_ERROR', 'That could not be recorded.')
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
