import { NextResponse } from 'next/server'
import { currentTenant } from '@/lib/current-tenant'
import { jsonRoute } from '@/lib/api-route'

/**
 * POST /api/tenant/share-event  { event: 'copied' | 'shared' | 'qr' }
 * T-149: the business copied its quote link (or a "Where to put it" text).
 * T-202: or pressed Share on it ('shared': "Send on WhatsApp" in the dashboard,
 * "Send the link" in the phone app), or downloaded its QR code ('qr', the
 * owner's decision of 25 Nov 2026: the picture is made to be printed or
 * posted). Each ticks "Share your quote link" on the home checklist; only the
 * first one is kept. Signed in only (the
 * dashboard's cookie or the app's bearer sign-in), so a visitor cannot tick it.
 */
async function POST(request: Request) {
  const auth = await currentTenant()
  if (!auth.ok) return auth.response
  const body = (await request.json().catch(() => null)) as { event?: unknown } | null
  if (body?.event !== 'copied' && body?.event !== 'shared' && body?.event !== 'qr') {
    return NextResponse.json({ error: { code: 'INVALID_EVENT', message: 'event must be "copied", "shared" or "qr"' } }, { status: 400 })
  }
  const { error } = await auth.supabase
    .from('tenants')
    .update({ quote_link_copied_at: new Date().toISOString() })
    .eq('id', auth.tenantId)
    .is('quote_link_copied_at', null)
  if (error) {
    console.error('[ShareEvent] update failed:', error.message)
    return NextResponse.json({ error: { code: 'DB_ERROR', message: 'Could not record the event' } }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
