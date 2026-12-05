import { NextResponse } from 'next/server'
import { currentTenant } from '@/lib/current-tenant'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

/**
 * GET /api/tenant/joined  (T-232)
 * The signed-in business's id and the sign-in email, for the one Reditus conversion after sign-up
 * (lib/reditus-joined.ts). Asked only by the dashboard, only when the confirm step set `q_joined`.
 */
async function GET() {
  const auth = await currentTenant()
  if (!auth.ok) return auth.response
  const { data } = await auth.supabase.auth.getUser()
  const email = data.user?.email ?? null
  return NextResponse.json({ uid: auth.tenantId, email }, { headers: { 'Cache-Control': 'no-store' } })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
export { routeGET as GET }
