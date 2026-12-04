import { answerCall } from '@/lib/phone/answer'
import { twimlNotTaking } from '@/lib/phone/twiml'
import { notTwilio, twilioForm, twimlResponse } from '@/lib/phone/webhook'
import { createAdminClient } from '@/lib/supabase/server'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'
export const maxDuration = 15

/**
 * POST /api/phone/voice (T-229)
 *
 * Twilio asks this as a call reaches a Murph number. Only Twilio (its signature); to anyone else
 * the route is not there. The answer is TwiML (lib/phone/answer.ts): Murph, the business's phone
 * first, the "no minutes left" line, a test call's line, or "not taking calls". A caller never
 * meets silence: anything that goes wrong here answers with the not-taking line.
 */
async function POST(request: Request) {
  const form = await twilioForm(request)
  if (!form) return notTwilio()
  try {
    const answer = await answerCall(createAdminClient(), { to: form.To, from: form.From, callSid: form.CallSid })
    return twimlResponse(answer.twiml)
  } catch (error) {
    console.error('[Phone] a call could not be answered:', error instanceof Error ? error.name : 'unknown error')
    return twimlResponse(twimlNotTaking())
  }
}

// T-222: every route is wrapped; a throw becomes a JSON 500 (each handler here already answers Twilio in TwiML on its own faults)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
