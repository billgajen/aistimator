import { createHmac } from 'crypto'
import { NextResponse } from 'next/server'
import { beginCall } from '@/lib/assistant/begin-call'
import { sessionSecret } from '@/lib/assistant/session'
import { fromTheWorker } from '@/lib/from-the-worker'
import { noMinutesAnswer } from '@/lib/phone/answer'
import { loadLine } from '@/lib/phone/lines'
import { readPhoneTicket } from '@/lib/phone/ticket'
import { redirectCall, twilioConfig } from '@/lib/phone/twilio'
import { twimlNotTaking } from '@/lib/phone/twiml'
import { createAdminClient } from '@/lib/supabase/server'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

const fail = (status: number, code: string) => NextResponse.json({ ok: false, error: { code } }, { status })
/** What the worker is never sent: what a call costs us, how the engine is tuned, counts of other callers, her instructions */
const NOT_FOR_THE_LINE = ['prices', 'minutePrice', 'backendPrice', 'guard', 'instruction', 'typical']

/**
 * POST /api/internal/phone/start   { ticket }   (T-229)
 *
 * The worker asks this as Twilio opens a call's sound with it. Only the worker (the secret the two
 * share); to anyone else the route is not there. The ticket is the one our webhook signed for this
 * call. The call is opened by `beginCall`, exactly as a call from the website is: the same checks,
 * the same instructions, tools and voice, the same minutes. The caller is counted for strikes and
 * blocks by their number (a salted hash of it, never the number itself).
 *
 * If Murph cannot take the call after all (the minutes ran out, too many calls at once, a caller
 * who is blocked), the call is given new instructions at Twilio here (the "no minutes" line and the
 * caller's reason, or "not taking calls"), and the worker lets the stream go.
 */
async function POST(request: Request) {
  if (!fromTheWorker(request)) return fail(404, 'NOT_FOUND')
  const body = (await request.json().catch(() => null)) as { ticket?: unknown } | null
  const secret = sessionSecret()
  if (!secret) return fail(503, 'NOT_CONFIGURED')
  const ticket = readPhoneTicket(body?.ticket, secret)
  if (!ticket) return fail(401, 'INVALID_TICKET')
  const db = createAdminClient()
  // who is counted: the caller's number, hashed (a hidden number counts as nobody in particular)
  const caller = ticket.from ? createHmac('sha256', secret).update(`qolumns:phone-caller:v1:${ticket.from}`).digest('hex').slice(0, 32) : null
  const begun = await beginCall(db, {
    ctx: { kind: 'customer', placedOn: 'phone', tenantId: ticket.tenantId, userId: '', contact: { name: '', email: null, phone: ticket.from }, quoteId: null, quoteToken: null, quote: null },
    limitKey: { ip: caller ? `tel-${caller}` : 'tel-hidden', key: ticket.tenantId },
    visitor: { deviceId: caller ? `tel-${caller}` : null, ipHash: null },
    phone: { callerNumber: ticket.from },
  })
  if (begun.ok) {
    const payload = Object.fromEntries(Object.entries(begun.payload).filter(([key]) => !NOT_FOR_THE_LINE.includes(key)))
    return NextResponse.json({ ok: true, callId: begun.callId, ...payload })
  }

  // Murph cannot take it: the caller is answered another way, at once
  const config = twilioConfig()
  const line = await loadLine(db, ticket.tenantId)
  let twiml = twimlNotTaking()
  if (line && (begun.why === 'no_minutes' || begun.why === 'busy')) {
    const { data } = await db.from('tenants').select('name').eq('id', ticket.tenantId).maybeSingle()
    twiml = noMinutesAnswer(line, (data as { name?: string } | null)?.name || 'us', ticket.callSid, ticket.from).twiml
  }
  const redirected = config ? await redirectCall(config, ticket.callSid, twiml) : false
  if (!redirected) console.error(`[Phone] a call the assistant could not take could not be redirected (${begun.code})`)
  return NextResponse.json({ ok: false, error: { code: begun.code }, redirected }, { status: 200 })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
