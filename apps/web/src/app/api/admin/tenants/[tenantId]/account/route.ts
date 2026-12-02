import { unstable_noStore as noStore } from 'next/cache'
import { NextResponse } from 'next/server'
import { ACCOUNT_DATA } from '@qolumns/shared'
import { readClosure } from '@/lib/account/closure'
import { listExports } from '@/lib/account/export'
import { verifyAdmin } from '@/lib/admin'
import { jsonRoute } from '@/lib/api-route'
import { createAdminClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

const refuse = (status: number, code: string, message: string) => NextResponse.json({ error: { code, message } }, { status })

/**
 * GET /api/admin/tenants/:tenantId/account  (T-225, E1). Platform admins only.
 * Where a business's account stands: open or closing (and the date it is deleted), its latest
 * copies of its data (their state only: an admin is never given a copy or its address; the
 * business downloads it signed in), and, for a business that has been deleted, the record of it.
 *   200 { tenantId, businessName, closure, exports, deletion, undoDays }
 */
async function GET(_request: Request, { params }: { params: { tenantId: string } }) {
  noStore()
  const admin = await verifyAdmin()
  if (!admin) return refuse(403, 'FORBIDDEN', 'Admin access required')
  if (!/^[A-Za-z0-9_-]{6,80}$/.test(params.tenantId)) return refuse(404, 'NOT_FOUND', 'Tenant not found')

  const supabase = createAdminClient()
  const [found, record] = await Promise.all([
    readClosure(supabase, params.tenantId),
    supabase.from('account_deletions').select('tenant_id, closed_by, closing_at, delete_after, purge_started_at, files_deleted, rows_deleted_at, finished_at').eq('tenant_id', params.tenantId).maybeSingle(),
  ])
  const deletion = (record.data as Record<string, unknown> | null) ?? null
  if (!found && !deletion) return refuse(404, 'NOT_FOUND', 'Tenant not found')
  return NextResponse.json({
    tenantId: params.tenantId,
    businessName: found?.businessName ?? null,
    closure: found?.view ?? null,
    exports: found ? await listExports(supabase, params.tenantId) : [],
    deletion,
    undoDays: ACCOUNT_DATA.closeUndoDays,
  })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
export { routeGET as GET }
