import { NextResponse, type NextRequest } from 'next/server'
import { callActions } from '@/lib/assistant/actions'
import { loadVoiceBusiness } from '@/lib/assistant/business'
import { addEvent } from '@/lib/assistant/calls'
import { addTimelineTool } from '@/lib/assistant/timeline'
import { demoActions, demoCard } from '@/lib/assistant/demo'
import { isStrike, strikeOnce } from '@/lib/assistant/guard'
import { CALL_GUARD } from '@/lib/assistant/guard-config'
import { guardStore } from '@/lib/assistant/guard-store'
import { readBody, sessionOf } from '@/lib/assistant/route-session'
import { kindOf, sessionSecret, signSession, type CallSession } from '@/lib/assistant/session'
import { switchesOf } from '@/lib/assistant/settings'
import { runTool, toolResponse } from '@/lib/assistant/tools'
import { previewPriceNow } from '@/lib/pricing-preview'
import { checkRateLimit, getClientIp, rateLimitedResponse } from '@/lib/rate-limit'
import { createAdminClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const fail = (status: number, code: string, message: string) => NextResponse.json({ error: { code, message } }, { status })

/**
 * POST /api/public/assistant/tool (T-214)
 *
 * One of her tool calls, passed through by the call's page (a tap on a free time comes the same
 * way). The business, the call and the caller are the SIGNED session's and nothing else's: no
 * argument can name another business, and a page cannot change the session without breaking its
 * signature. Each tool is real here (lib/assistant/actions.ts) and is held to what the business
 * has switched on. A tool that changes the call's own state is answered with a newly signed
 * session. Nothing of a call is logged: not the arguments, not the answer.
 */
export async function POST(request: NextRequest) {
  const body = await readBody(request, 30_000)
  if (!body) return fail(400, 'INVALID_REQUEST', 'A tool call needs a session and a name.')
  const secret = sessionSecret()
  if (!secret) return fail(503, 'NOT_CONFIGURED', 'Calls are not set up on this server.')
  const nowSeconds = Math.floor(Date.now() / 1000)
  const session = await sessionOf(body.session, secret, nowSeconds)
  if (!session) return fail(401, 'INVALID_SESSION', 'This call has ended.')
  const limit = await checkRateLimit('assistant_call', { ip: getClientIp(request), key: session.callId })
  if (!limit.allowed) return rateLimitedResponse(limit)

  try {
    const started = Date.now()
    const db = createAdminClient()
    // The business is the session's. Nothing in `body.args` is read to find it.
    const [business, settings] = await Promise.all([loadVoiceBusiness(db, session.tenantId), db.from('assistant_settings').select('prices_mode, bookings, questions, advice').eq('tenant_id', session.tenantId).maybeSingle()])
    if (!business) return fail(404, 'NO_BUSINESS', 'There is no such business.')
    const switches = switchesOf(settings.data as never)
    const kind = kindOf(session) === 'owner_test' ? 'owner_test' : 'customer'
    // T-219: the website's demo call: her tools answer as on a real call and do nothing (lib/assistant/demo.ts)
    const demo = kindOf(session) === 'demo'
    const outcome = await runTool({ business, session }, body.name, body.args, {
      price: previewPriceNow,
      actions: demo ? demoActions(business) : callActions({ db, business, session, kind }),
      allow: demo ? { estimates: true, bookings: true, lookUp: false } : { estimates: switches.prices === 'full', bookings: switches.bookings, lookUp: switches.questions },
    })
    // T-220: what she did, kept for the platform's own page: the tool, when, whether it worked, the card it made
    await addTimelineTool(db, session.tenantId, session.callId, { name: String(body.name).slice(0, 40), ok: outcome.ok, ms: Date.now() - started, ...(outcome.ok ? { ...(outcome.card && { card: outcome.card.type }), ...(typeof outcome.result.status === 'string' && { status: outcome.result.status }) } : { code: outcome.code }) })
    if (!outcome.ok) return NextResponse.json({ ok: false, response: toolResponse(outcome, session.notes), code: outcome.code, ms: Date.now() - started })

    const next: CallSession = outcome.change ? { ...session, contact: outcome.change.contact ?? session.contact, notes: outcome.change.notes ?? session.notes } : session
    // a price given is kept on the call: the notes say what the engine said, not what was heard
    if (body.name === 'get_estimate' && outcome.engine) {
      await addEvent(db, session.tenantId, session.callId, { kind: 'estimate', text: String(outcome.result.service ?? ''), data: { total: outcome.engine.total, serviceId: next.notes.last?.serviceId, answers: next.notes.last?.answers } }).catch(() => undefined)
    }
    // An off-topic or abusive ending is a strike for the device and the address the call started from: one a call
    if (outcome.end && isStrike(outcome.end)) await strikeOnce(guardStore(), session.callId, { deviceId: session.deviceId, ipHash: session.ipHash }, nowSeconds, CALL_GUARD)
    return NextResponse.json({ ok: true, response: toolResponse(outcome, next.notes), ...(outcome.change && { session: signSession(next, secret) }), card: demo ? demoCard(outcome.card) : outcome.card, contact: demo ? undefined : outcome.contact, end: outcome.end, ms: Date.now() - started })
  } catch (error) {
    console.error('[Assistant] A tool call failed:', error instanceof Error ? error.name : 'unknown error')
    return fail(500, 'INTERNAL_ERROR', 'That could not be done.')
  }
}
