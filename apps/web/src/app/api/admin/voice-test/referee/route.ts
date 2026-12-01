import { NextResponse, type NextRequest } from 'next/server'
import { checkRateLimit, getClientIp, rateLimitedResponse } from '@/lib/rate-limit'
import { notThere, voiceTestAdmin } from '@/lib/assistant/access'
import { isStrike, strikeOnce } from '@/lib/assistant/guard'
import { testPageGuardStore } from '@/lib/assistant/guard-store'
import { refereePrompt, refereeStep, type RefereeTurn } from '@/lib/assistant/referee'
import { askReferee } from '@/lib/assistant/referee-model'
import { readTicket, signTicket } from '@/lib/assistant/referee-ticket'
import { sessionSecret } from '@/lib/assistant/session'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

const fail = (status: number, code: string, message: string) => NextResponse.json({ error: { code, message } }, { status })

/**
 * POST /api/admin/voice-test/referee (T-212)
 *
 * One caller turn in, a label and what to do about it out. The caller's WORDS go to a small text
 * model (no audio, no tools); the rules in lib/assistant/referee.ts turn its label into nothing, a
 * warning, a steer, or the end of the call. The call's counts are in the signed ticket the page
 * sends back each time, so the page cannot lower them. When the rules end a call as off topic or
 * abusive, the strike is kept here.
 *
 * A referee that fails or is slow answers "no label": the page then does nothing, and the call
 * carries on. Nothing of what the caller said is logged or kept.
 */
async function POST(request: NextRequest) {
  const admin = await voiceTestAdmin()
  if (!admin) return notThere()
  const limit = await checkRateLimit('voice_test_tool', { ip: getClientIp(request), key: admin.userId })
  if (!limit.allowed) return rateLimitedResponse(limit)

  const raw = await request.text().catch(() => '')
  if (raw.length > 20_000) return fail(400, 'INVALID_REQUEST', 'That turn is too large.')
  const body = ((): { ticket?: unknown; turn?: unknown; earlier?: unknown; busy?: unknown; foreign?: unknown } | null => {
    try {
      const parsed: unknown = JSON.parse(raw)
      return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed : null
    } catch {
      return null
    }
  })()
  const turn = typeof body?.turn === 'string' ? body.turn.trim() : ''
  if (!body || !turn) return fail(400, 'INVALID_REQUEST', 'A turn is needed.')

  const secret = sessionSecret()
  if (!secret) return fail(503, 'NOT_CONFIGURED', 'The voice test is not set up on this server.')
  const nowSeconds = Math.floor(Date.now() / 1000)
  const ticket = readTicket(body.ticket, secret, { adminId: admin.userId, nowSeconds })
  if (!ticket) return fail(401, 'INVALID_TICKET', 'This call has ended. Start a new one.')

  const earlier: RefereeTurn[] = Array.isArray(body.earlier)
    ? body.earlier.flatMap((t) => (t && typeof t === 'object' && typeof (t as RefereeTurn).text === 'string' && ((t as RefereeTurn).who === 'caller' || (t as RefereeTurn).who === 'her') ? [{ who: (t as RefereeTurn).who, text: (t as RefereeTurn).text }] : [])).slice(-8)
    : []
  const answer = await askReferee(refereePrompt(ticket.brief, turn, earlier))
  // T-215: the rules are given the caller's own words and what came before them: a label alone ends nothing
  const step = refereeStep(ticket.state, answer.label, { turn, earlier, busy: body.busy === true, foreign: body.foreign === true })
  // An off-topic or abusive ending is a strike, once for the call, for the device and the address it started from
  const guard = step.action.kind === 'end' && isStrike(step.action.reason) ? await strikeOnce(testPageGuardStore(), ticket.callId, { deviceId: ticket.deviceId, ipHash: ticket.ipHash }, nowSeconds) : undefined
  return NextResponse.json({ label: answer.label, action: step.action, ticket: signTicket({ ...ticket, state: step.state }, secret), ms: answer.ms, tokensIn: answer.tokensIn, tokensOut: answer.tokensOut, usd: answer.usd, guard })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
