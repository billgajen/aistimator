import { NextResponse, type NextRequest } from 'next/server'
import { resolveContext } from '@/lib/assistant/context'
import { beginCall } from '@/lib/assistant/begin-call'
import { deviceIdOf, ipHashOf } from '@/lib/assistant/guard'
import { CHECK_NOT_RUN_MESSAGE, HUMAN_CHECK_MESSAGE, HUMAN_CHECK_TIMEOUT_MS, humanCheckOf, mayStartCall, refusalCodeOf, refusalLogLine } from '@/lib/assistant/human-check'
import { readBody } from '@/lib/assistant/route-session'
import { sessionSecret } from '@/lib/assistant/session'
import { getClientIp } from '@/lib/rate-limit'
import { createAdminClient } from '@/lib/supabase/server'
import { verifyTurnstileToken } from '@/lib/turnstile'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

const fail = (status: number, code: string, message: string, more: Record<string, unknown> = {}) => NextResponse.json({ error: { code, message }, ...more }, { status })
const notThere = () => fail(404, 'NOT_FOUND', 'Not found')
/** What the platform's test page is sent and a customer's page is not: what a call costs us, how the engine is tuned, and counts of other visitors */
const NOT_FOR_A_CUSTOMER = ['prices', 'minutePrice', 'backendPrice', 'tuning', 'guard']

/**
 * POST /api/public/assistant/start (T-214)
 *
 * Starts one call with a business's assistant: a customer's from an estimate page
 * (`{ quoteId, token }`), a visitor's from a quote link or website form (`{ tenantKey, contact }`),
 * or the owner's own test (`{ ownerTest: true }`, signed in). In order: whose call it is
 * (lib/assistant/context.ts); the assistant is open for that business and switched on, and it has
 * minutes left; the bot check where a visitor typed their own details; blocks and the day's
 * limits; then the call is opened the one way every call is, and recorded.
 *
 * When she cannot start, the answer says why in a way the page can act on (`callBack: true`: show
 * the "Request a call-back" form), never a reason that tells a visitor about the business's plan.
 * For a business the assistant is not open for, the route is not there (404).
 */
async function POST(request: NextRequest) {
  const ip = getClientIp(request)
  const body = await readBody(request, 40_000)
  if (!body) return fail(400, 'INVALID_REQUEST', 'Something is missing. Reload the page and try again.')
  const db = createAdminClient()
  try {
    const found = await resolveContext(db, body)
    if (!found.ok) return fail(found.status, found.code, found.message, found.fields ? { fields: found.fields } : {})
    const ctx = found.context
    const secret = sessionSecret()
    const sdp = typeof body.sdp === 'string' && body.sdp.length > 0 && body.sdp.length < 20_000 ? body.sdp : undefined
    // T-229: the steps of a start are lib/assistant/begin-call.ts, shared with a phone call
    const begun = await beginCall(db, {
      ctx,
      limitKey: { ip, key: ctx.tenantId },
      visitor: { deviceId: deviceIdOf(body.deviceId), ipHash: secret ? ipHashOf(ip, secret) : null },
      sdp,
      // A visitor who typed their own details passes the bot check first: a call costs money from its first second
      ...(ctx.kind === 'customer' && ctx.placedOn !== 'estimate' && {
        humanCheck: async () => {
          const verification = await verifyTurnstileToken(typeof body.turnstileToken === 'string' ? body.turnstileToken : undefined, ip, HUMAN_CHECK_TIMEOUT_MS)
          const human = humanCheckOf(verification)
          if (mayStartCall(human)) return { ok: true as const, word: human }
          // T-218b: which of the three it was is in the log (names only), and the page is told the two refusals apart
          console.warn(refusalLogLine(verification, ctx.placedOn, body.checkNote))
          return human === 'failed' ? { ok: false as const, status: 403, code: refusalCodeOf(human), message: HUMAN_CHECK_MESSAGE } : { ok: false as const, status: 403, code: refusalCodeOf(human), message: CHECK_NOT_RUN_MESSAGE, more: { callBack: true } }
        },
      }),
    })
    if (!begun.ok) return begun.response ?? (begun.status === 404 ? notThere() : fail(begun.status, begun.code, begun.message, begun.more))
    const opened = begun
    // What a customer's page is sent: enough to connect and to draw the screen. Never her instructions, never a price of ours.
    const payload = Object.fromEntries(Object.entries(opened.payload).filter(([key]) => !NOT_FOR_A_CUSTOMER.includes(key)))
    return NextResponse.json({ ...payload, guard: { blocked: false, blockedUntil: null, strikes: 0, deviceCallsToday: null, businessCallsToday: null, unavailable: false } })
  } catch (error) {
    console.error('[Assistant] Could not start a call:', error instanceof Error ? error.name : 'unknown error')
    return fail(500, 'INTERNAL_ERROR', 'The call could not be started.', { callBack: true })
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
