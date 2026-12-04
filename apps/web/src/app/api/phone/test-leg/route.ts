import { twimlTestLeg } from '@/lib/phone/twiml'
import { notTwilio, twilioForm, twimlResponse } from '@/lib/phone/webhook'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

/** POST /api/phone/test-leg (T-229): our own leg of a "Test it" call, once it is answered: it waits a moment and hangs up */
async function POST(request: Request) {
  const form = await twilioForm(request)
  if (!form) return notTwilio()
  return twimlResponse(twimlTestLeg())
}

// T-222: every route is wrapped; a throw becomes a JSON 500 (each handler here already answers Twilio in TwiML on its own faults)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
