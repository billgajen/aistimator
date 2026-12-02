import { NextResponse } from 'next/server'
import { startDataExport } from '@/lib/account/export'
import { logAdminActivity, verifyAdmin } from '@/lib/admin'
import { jsonRoute } from '@/lib/api-route'
import { createAdminClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

const refuse = (status: number, code: string, message: string) => NextResponse.json({ error: { code, message } }, { status })

/**
 * POST /api/admin/tenants/:tenantId/data-export  (T-225, E1). Platform admins only.
 * Start a copy of a business's data for it. The business is emailed when it is ready and
 * downloads it signed in; the admin is given the copy's state and nothing else. One copy at a
 * time for a business, as for the business itself. Written to `admin_activity_logs`.
 *   202 { export: ExportView } · 409 IN_PROGRESS · 503 NOT_STARTED
 */
async function POST(_request: Request, { params }: { params: { tenantId: string } }) {
  const admin = await verifyAdmin()
  if (!admin) return refuse(403, 'FORBIDDEN', 'Admin access required')

  const supabase = createAdminClient()
  const { data: tenant } = await supabase.from('tenants').select('id, is_demo').eq('id', params.tenantId).maybeSingle()
  const row = tenant as { id: string; is_demo: boolean | null } | null
  if (!row || row.id !== params.tenantId) return refuse(404, 'NOT_FOUND', 'Tenant not found')
  if (row.is_demo) return refuse(400, 'DEMO_BUSINESS', 'The public demo business has no data of its own to copy')

  const result = await startDataExport(supabase, { tenantId: row.id, userId: admin.userId, via: 'admin' })
  await logAdminActivity(supabase, {
    adminUserId: admin.userId,
    action: 'data_export',
    resourceType: 'tenant',
    resourceId: row.id,
    details: result.ok ? { exportId: result.export.id } : { refused: result.why },
  })
  if (result.ok) return NextResponse.json({ export: result.export }, { status: 202 })
  return NextResponse.json({ error: { code: result.why.toUpperCase(), message: result.message } }, { status: result.why === 'in_progress' ? 409 : result.why === 'too_many' ? 429 : 503 })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
