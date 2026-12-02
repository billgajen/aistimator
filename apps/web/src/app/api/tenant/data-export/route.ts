import { unstable_noStore as noStore } from 'next/cache'
import { NextResponse } from 'next/server'
import { ACCOUNT_DATA } from '@qolumns/shared'
import { listExports, startDataExport } from '@/lib/account/export'
import { requireAccountOwner } from '@/lib/account/route-auth'
import { jsonRoute } from '@/lib/api-route'
import { createAdminClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

/**
 * GET /api/tenant/data-export  (T-225, E1)
 * The signed-in business's latest copies of its data: each one's state, the day it is kept until
 * and whether it can be downloaded. Never where a file is.
 *   200 { exports: ExportView[], keptDays, perDay }
 */
async function GET(request: Request) {
  noStore()
  const auth = await requireAccountOwner(request)
  if (!auth.ok) return auth.response
  return NextResponse.json({ exports: await listExports(createAdminClient(), auth.tenantId), keptDays: ACCOUNT_DATA.exportLinkDays, perDay: ACCOUNT_DATA.exportsPerDay })
}

/**
 * POST /api/tenant/data-export
 * "Download my data": start a copy. The copy is made in the background by the worker; this
 * answers at once.
 *   202 { export: ExportView }
 *   409 IN_PROGRESS   one is already being made
 *   429 TOO_MANY      the day's number is used
 *   503 NOT_STARTED   the worker could not be reached (the row is failed at once)
 */
async function POST(request: Request) {
  const auth = await requireAccountOwner(request)
  if (!auth.ok) return auth.response
  const result = await startDataExport(createAdminClient(), { tenantId: auth.tenantId, userId: auth.userId, via: 'owner' })
  if (result.ok) return NextResponse.json({ export: result.export }, { status: 202 })
  const status = result.why === 'in_progress' ? 409 : result.why === 'too_many' ? 429 : 503
  return NextResponse.json({ error: { code: result.why.toUpperCase(), message: result.message } }, { status })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
const routePOST = jsonRoute(POST)
export { routeGET as GET, routePOST as POST }
