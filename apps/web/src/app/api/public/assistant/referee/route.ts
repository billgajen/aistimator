import { NextResponse, type NextRequest } from 'next/server'
import { keep, liveCall } from '@/lib/assistant/call-state'
import { isStrike, strikeOnce } from '@/lib/assistant/guard'
import { CALL_GUARD } from '@/lib/assistant/guard-config'
import { guardStore } from '@/lib/assistant/guard-store'
import { refereePrompt, refereeStep, type RefereeTurn } from '@/lib/assistant/referee'
import { askReferee } from '@/lib/assistant/referee-model'
import { SKIPPED_ANSWER, skipsReferee } from '@/lib/assistant/referee-skip'
import { signTicket } from '@/lib/assistant/referee-ticket'
import { readBody, ticketOf } from '@/lib/assistant/route-session'
import { sessionSecret } from '@/lib/assistant/session'
import { checkRateLimit, getClientIp, rateLimitedResponse } from '@/lib/rate-limit'
import { createAdminClient } from '@/lib/supabase/server'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

const fail = (status: number, code: string, message: string) => NextResponse.json({ error: { code, message } }, { status })

/**
 * POST /api/public/assistant/referee (T-214; the rules are T-212's, AD-103)
 *
 * One caller sentence in, a label and what to do about it out. The caller's WORDS go to a small
 * text model (no audio, no tools); the rules in lib/assistant/referee.ts turn its label into
 * nothing, a warning, a steer, or the end of the call. A referee that fails, is slow or is unsure
 * answers "no label": the page then does nothing. Wrongly ending a customer's call is worse than
 * letting a rude one run. Nothing of what the caller said is logged or kept here.
 *
 * T-221: the counts (how many abusive turns, how many off topic) are on the call's own row, not in
 * the ticket: a page that sends an earlier ticket again no longer starts them from nought. The
 * ticket only says which call this is, and it works only while that call is live.
 */
async function POST(request: NextRequest) {
  const body = await readBody(request, 20_000)
  const turn = typeof body?.turn === 'string' ? body.turn.trim() : ''
  if (!body || !turn) return fail(400, 'INVALID_REQUEST', 'A turn is needed.')
  const secret = sessionSecret()
  if (!secret) return fail(503, 'NOT_CONFIGURED', 'Calls are not set up on this server.')
  const nowSeconds = Math.floor(Date.now() / 1000)
  const ticket = await ticketOf(body.ticket, secret, nowSeconds)
  if (!ticket) return fail(401, 'INVALID_TICKET', 'This call has ended.')
  const limit = await checkRateLimit('assistant_call', { ip: getClientIp(request), key: ticket.callId })
  if (!limit.allowed) return rateLimitedResponse(limit)

  const earlier: RefereeTurn[] = Array.isArray(body.earlier)
    ? body.earlier.flatMap((t) => (t && typeof t === 'object' && typeof (t as RefereeTurn).text === 'string' && ((t as RefereeTurn).who === 'caller' || (t as RefereeTurn).who === 'her') ? [{ who: (t as RefereeTurn).who, text: (t as RefereeTurn).text }] : [])).slice(-8)
    : []
  const db = createAdminClient()
  // the call is the signed ticket's; a ticket made before T-221 names no business, so its call's own row says whose it is
  const tenantId = ticket.tenantId ?? ((await db.from('assistant_calls').select('tenant_id').eq('id', ticket.callId).maybeSingle()).data as { tenant_id?: string } | null)?.tenant_id ?? ''
  const call = tenantId ? await liveCall(db, tenantId, ticket.callId).catch(() => null) : null
  if (!call) return fail(401, 'INVALID_TICKET', 'This call has ended.')
  // T-224 (B4): a short, plainly harmless answer to a question of hers is not sent to the model (referee-skip.ts).
  // It is given the model's own "on topic" and goes through the same rules below, so the call's counts, what the
  // page is told to do and the ticket it is handed are exactly what that label leaves. Every other turn: the model.
  const answer = skipsReferee(turn, earlier, call.state.referee, { foreign: body.foreign === true }) ? SKIPPED_ANSWER : await askReferee(refereePrompt(ticket.brief, turn, earlier))
  // T-215: the rules are given the caller's own words and what came before them: a label alone ends nothing
  // T-234: an estimate asked for by email that has not gone (no address yet) keeps the call open, as a tool running does
  const sendPending = call.state.notes.sendPending === true && !call.state.notes.estimateSent && !call.state.notes.callBack
  const step = refereeStep(call.state.referee, answer.label, { turn, earlier, busy: body.busy === true || sendPending, foreign: body.foreign === true })
  if (step.state !== call.state.referee) await keep(db, tenantId, ticket.callId, 'referee', step.state).catch(() => false)
  if (step.action.kind === 'end' && isStrike(step.action.reason)) await strikeOnce(guardStore(), ticket.callId, { deviceId: ticket.deviceId, ipHash: ticket.ipHash }, nowSeconds, CALL_GUARD)
  // a customer's page is told what to do, never what the label cost us
  return NextResponse.json({ label: answer.label, action: step.action, ticket: signTicket({ ...ticket, state: step.state }, secret), ms: answer.ms })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
