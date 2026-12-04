import { answerCall } from '@/lib/phone/answer'
import { answeredByBusiness } from '@/lib/phone/routing'
import { twimlHangup, twimlNotTaking } from '@/lib/phone/twiml'
import { notTwilio, twilioForm, twimlResponse } from '@/lib/phone/webhook'
import { createAdminClient } from '@/lib/supabase/server'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'
export const maxDuration = 15

/**
 * POST /api/phone/after-dial (T-229)
 *
 * Twilio asks this once the business's own phone has rung ("Ring my phone first", or "Only after
 * hours" in opening hours). The business answered: the call is over when they hang up. Anything
 * else (no answer, busy, declined, failed): Murph answers, and the phone is not rung again.
 */
async function POST(request: Request) {
  const form = await twilioForm(request)
  if (!form) return notTwilio()
  if (answeredByBusiness(form.DialCallStatus)) return twimlResponse(twimlHangup())
  try {
    const answer = await answerCall(createAdminClient(), { to: form.To, from: form.From, callSid: form.CallSid }, { afterRing: true })
    return twimlResponse(answer.twiml)
  } catch (error) {
    console.error('[Phone] a call could not be put through after the ring:', error instanceof Error ? error.name : 'unknown error')
    return twimlResponse(twimlNotTaking())
  }
}

// T-222: every route is wrapped; a throw becomes a JSON 500 (each handler here already answers Twilio in TwiML on its own faults)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
