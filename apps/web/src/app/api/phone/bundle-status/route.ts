import { twilioForm } from '@/lib/phone/webhook'
import { applyStatus, refreshRegistration, type RegistrationRow } from '@/lib/phone/uk-register'
import { createAdminClient } from '@/lib/supabase/server'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * POST /api/phone/bundle-status (T-231)
 *
 * The phone company says a UK registration's status changed. Signed (its usual signature on a
 * form): the status and reason are taken as sent. Otherwise (unsigned, or sent as JSON, which its
 * documents also show) nothing in the request is believed but the registration's id: we ask the
 * phone company ourselves where that registration stands. An id that is not ours: 404.
 */
async function POST(request: Request) {
  const signed = await twilioForm(request.clone())
  const raw = signed ? null : await request.text().catch(() => '')
  let given: Record<string, unknown> = signed ?? {}
  if (raw) {
    try {
      given = raw.trim().startsWith('{') ? (JSON.parse(raw) as Record<string, unknown>) : Object.fromEntries(new URLSearchParams(raw))
    } catch {
      given = {}
    }
  }
  const bundleSid = String(given.BundleSid ?? given.BundleSID ?? given.bundle_sid ?? '')
  if (!/^BU[0-9a-zA-Z]{6,40}$/.test(bundleSid)) return new Response('Not found', { status: 404 })
  const db = createAdminClient()
  const { data } = await db.from('phone_registrations').select('*').eq('bundle_sid', bundleSid).maybeSingle()
  const row = data as RegistrationRow | null
  if (!row) return new Response('Not found', { status: 404 })
  if (signed) await applyStatus(db, row, signed.Status, signed.FailureReason ?? null)
  else await refreshRegistration(db, row)
  return new Response(null, { status: 204 })
}

const routePOST = jsonRoute(POST)
export { routePOST as POST }
