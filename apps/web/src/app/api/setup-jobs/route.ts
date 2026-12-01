import { NextResponse } from 'next/server'
import { jsonRoute } from '@/lib/api-route'
import { requireTenant } from '@/lib/auth-tenant'
import { openJobInSlot } from '@/lib/setup-jobs'

export const dynamic = 'force-dynamic'

/**
 * GET /api/setup-jobs?slot=…
 * T-222: the newest setup job in one place on a page that the page has not used yet, or null. A
 * page that was reloaded while a job worked asks this and picks the job up again, instead of
 * starting the work a second time. Only the signed-in business's own jobs, of the last half hour.
 */
async function GET(request: Request) {
  const auth = await requireTenant()
  if (!auth.ok) return auth.response
  const slot = new URL(request.url).searchParams.get('slot') ?? ''
  return NextResponse.json({ job: await openJobInSlot(auth.tenantId, slot) }, { headers: { 'Cache-Control': 'no-store' } })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
export { routeGET as GET }
