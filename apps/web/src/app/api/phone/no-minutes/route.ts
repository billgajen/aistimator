import { ASSISTANT } from '@qolumns/shared'
import { recordCallBack } from '@/lib/assistant/call-back'
import { sessionSecret } from '@/lib/assistant/session'
import { readPhoneTicket } from '@/lib/phone/ticket'
import { twimlNoMinutesThanks } from '@/lib/phone/twiml'
import { notTwilio, twilioForm, twimlResponse } from '@/lib/phone/webhook'
import { createAdminClient } from '@/lib/supabase/server'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

/**
 * POST /api/phone/no-minutes?t=<ticket> (T-229 C6)
 *
 * The business's minutes were used up: the caller heard a short line and said what their call is
 * about (Twilio's speech recognition, `SpeechResult`; nothing recorded as audio). It is passed on to
 * the business exactly as the web's "Request a call-back" is, with the number they called from, and
 * kept with the business's calls (it used no minutes). Twilio asks this exactly once a call: with
 * what the caller said, or (the `<Redirect>` after the `<Gather>`) with nothing when they said
 * nothing; it is passed on all the same, so the business still has the number.
 */
async function POST(request: Request) {
  const form = await twilioForm(request)
  if (!form) return notTwilio()
  const secret = sessionSecret()
  // the ticket is ours: it was signed when the call arrived, and runs out two minutes later
  const ticket = secret ? readPhoneTicket(new URL(request.url).searchParams.get('t'), secret) : null
  if (!ticket || ticket.callSid !== form.CallSid) return twimlResponse(twimlNoMinutesThanks())
  try {
    const db = createAdminClient()
    const said = (form.SpeechResult ?? '').replace(/\s+/g, ' ').trim().slice(0, ASSISTANT.answerLimit)
    const reason = said ? `Called when no call minutes were left. Said: "${said}"` : 'Called when no call minutes were left, and gave no reason.'
    await recordCallBack(db, { tenantId: ticket.tenantId, placedOn: 'phone', contact: { name: '', email: null, phone: ticket.from }, reason })
  } catch (error) {
    console.error('[Phone] a no-minutes call could not be passed on:', error instanceof Error ? error.name : 'unknown error')
  }
  return twimlResponse(twimlNoMinutesThanks())
}

// T-222: every route is wrapped; a throw becomes a JSON 500 (each handler here already answers Twilio in TwiML on its own faults)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
