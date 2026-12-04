import { recordTest } from '@/lib/phone/lines'
import { notTwilio, twilioForm } from '@/lib/phone/webhook'
import { createAdminClient } from '@/lib/supabase/server'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

/**
 * POST /api/phone/test-status?test=<id> (T-229)
 *
 * Twilio says how our "Test it" call ended. If the forwarded call never reached the Murph number
 * while it lasted (the test is still waiting), forwarding is not on: "not reached". A test that
 * already has its result keeps it.
 */
async function POST(request: Request) {
  const form = await twilioForm(request)
  if (!form) return notTwilio()
  const id = new URL(request.url).searchParams.get('test')
  const ended = ['completed', 'busy', 'no-answer', 'failed', 'canceled'].includes(form.CallStatus ?? '')
  if (id && ended && form.From) {
    const db = createAdminClient()
    const { data } = await db.from('phone_lines').select('tenant_id').eq('number', form.From).eq('status', 'active').maybeSingle()
    const tenantId = (data as { tenant_id?: string } | null)?.tenant_id
    if (tenantId) await recordTest(db, tenantId, id, form.CallStatus === 'failed' ? 'failed' : 'not_reached')
  }
  return new Response(null, { status: 204 })
}

// T-222: every route is wrapped; a throw becomes a JSON 500 (each handler here already answers Twilio in TwiML on its own faults)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
