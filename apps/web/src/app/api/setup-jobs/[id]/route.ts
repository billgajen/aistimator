import { NextResponse } from 'next/server'
import { jsonRoute } from '@/lib/api-route'
import { requireTenant } from '@/lib/auth-tenant'
import { markSetupJobSeen, readSetupJob } from '@/lib/setup-jobs'

export const dynamic = 'force-dynamic'

const notFound = () => NextResponse.json({ error: { code: 'NOT_FOUND', message: 'That is no longer here. Try again.' } }, { status: 404 })

/**
 * GET /api/setup-jobs/{id}
 * T-222: the state of one setup job of the signed-in business: queued, working, done (with the
 * result) or failed (with a code and a plain sentence). The page asks every two seconds. Another
 * business's job is "not found". A job left unfinished for minutes is answered as failed, so no
 * page waits for ever.
 */
async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireTenant()
  if (!auth.ok) return auth.response
  const { id } = await params
  const job = await readSetupJob(auth.tenantId, id)
  return job ? NextResponse.json({ job }, { headers: { 'Cache-Control': 'no-store' } }) : notFound()
}

/**
 * PATCH /api/setup-jobs/{id}
 * The page has used the job's result, or put it aside: it is not offered again after a reload.
 */
async function PATCH(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireTenant()
  if (!auth.ok) return auth.response
  const { id } = await params
  // another business's job, or no job at all, is "not found": never answered as done
  return (await markSetupJobSeen(auth.tenantId, id)) ? NextResponse.json({ ok: true }) : notFound()
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
const routePATCH = jsonRoute(PATCH)
export { routeGET as GET, routePATCH as PATCH }
