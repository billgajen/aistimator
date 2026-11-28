import { NextResponse, type NextRequest } from 'next/server'
import { isStrike, strikeOnce } from '@/lib/assistant/guard'
import { CALL_GUARD } from '@/lib/assistant/guard-config'
import { guardStore } from '@/lib/assistant/guard-store'
import { refereePrompt, refereeStep, type RefereeTurn } from '@/lib/assistant/referee'
import { askReferee } from '@/lib/assistant/referee-model'
import { signTicket } from '@/lib/assistant/referee-ticket'
import { readBody, ticketOf } from '@/lib/assistant/route-session'
import { sessionSecret } from '@/lib/assistant/session'
import { checkRateLimit, getClientIp, rateLimitedResponse } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

const fail = (status: number, code: string, message: string) => NextResponse.json({ error: { code, message } }, { status })

/**
 * POST /api/public/assistant/referee (T-214; the rules are T-212's, AD-103)
 *
 * One caller sentence in, a label and what to do about it out. The caller's WORDS go to a small
 * text model (no audio, no tools); the rules in lib/assistant/referee.ts turn its label into
 * nothing, a warning, a steer, or the end of the call. The counts are in the signed ticket, so a
 * page cannot lower them. A referee that fails, is slow or is unsure answers "no label": the page
 * then does nothing. Wrongly ending a customer's call is worse than letting a rude one run.
 * Nothing of what the caller said is logged or kept here.
 */
export async function POST(request: NextRequest) {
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
  const answer = await askReferee(refereePrompt(ticket.brief, turn, earlier))
  // T-215: the rules are given the caller's own words and what came before them: a label alone ends nothing
  const step = refereeStep(ticket.state, answer.label, { turn, earlier, busy: body.busy === true, foreign: body.foreign === true })
  if (step.action.kind === 'end' && isStrike(step.action.reason)) await strikeOnce(guardStore(), ticket.callId, { deviceId: ticket.deviceId, ipHash: ticket.ipHash }, nowSeconds, CALL_GUARD)
  // a customer's page is told what to do, never what the label cost us
  return NextResponse.json({ label: answer.label, action: step.action, ticket: signTicket({ ...ticket, state: step.state }, secret), ms: answer.ms })
}
