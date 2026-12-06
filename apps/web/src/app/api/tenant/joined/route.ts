import { NextResponse } from 'next/server'
import { currentTenant } from '@/lib/current-tenant'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

/**
 * GET /api/tenant/joined  (T-233)
 * The signed-in business's id and name and the sign-in email, for the one Affonso sign-up after a sign-up from a
 * partner's link (lib/affonso.ts). Asked only by the dashboard, only when the confirm step set `q_joined`.
 */
async function GET() {
  const auth = await currentTenant()
  if (!auth.ok) return auth.response
  const [{ data: who }, { data: tenant }] = await Promise.all([
    auth.supabase.auth.getUser(),
    auth.supabase.from('tenants').select('name').eq('id', auth.tenantId).maybeSingle(),
  ])
  const email = who.user?.email ?? null
  const name = (tenant as { name?: string | null } | null)?.name ?? null
  return NextResponse.json({ uid: auth.tenantId, email, name }, { headers: { 'Cache-Control': 'no-store' } })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
export { routeGET as GET }
