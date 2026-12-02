import { NextResponse } from 'next/server'
import { closeAccount, keepAccount, type CloseRefusal, type KeepRefusal } from '@/lib/account/closure'
import { logAdminActivity, verifyAdmin } from '@/lib/admin'
import { jsonRoute } from '@/lib/api-route'
import { createAdminClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

const refuse = (status: number, code: string, message: string) => NextResponse.json({ error: { code, message } }, { status })

const CLOSE_STATUS: Record<CloseRefusal, number> = { name: 400, already: 409, demo: 403, platform_admin: 403, not_found: 404, billing: 503, failed: 500 }
const KEEP_STATUS: Record<KeepRefusal, number> = { not_closing: 409, too_late: 410, not_found: 404, failed: 500 }

/**
 * POST /api/admin/tenants/:tenantId/close-account  (T-225, E1). Platform admins only.
 *   { action: 'close', confirmName, reason }   close a business's account for it. The same steps
 *       as the business's own "Close my account": the name typed exactly, the plan set not to
 *       renew, new requests stopped, an email to the business with the date and how to keep it,
 *       deletion after the same number of days. A reason is required; it is the admin's note and
 *       the business never sees it.
 *   { action: 'keep', reason? }                undo a closing, as "Keep my account" does.
 * Every change is written to `admin_activity_logs` with who did it and the reason.
 *   200 { closure: ClosureView, plan, emailed }
 */
async function POST(request: Request, { params }: { params: { tenantId: string } }) {
  const admin = await verifyAdmin()
  if (!admin) return refuse(403, 'FORBIDDEN', 'Admin access required')

  const body = (await request.json().catch(() => null)) as { action?: unknown; confirmName?: unknown; reason?: unknown } | null
  if (body?.action !== 'close' && body?.action !== 'keep') return refuse(400, 'VALIDATION_ERROR', 'action must be close or keep')
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : ''
  if (body.action === 'close' && !reason) return refuse(400, 'VALIDATION_ERROR', 'A reason is required to close a business')
  if (!/^[A-Za-z0-9_-]{6,80}$/.test(params.tenantId)) return refuse(404, 'NOT_FOUND', 'Tenant not found')

  const supabase = createAdminClient()
  if (body.action === 'close') {
    const result = await closeAccount(supabase, { tenantId: params.tenantId, by: 'admin', confirmName: body.confirmName })
    if (!result.ok) return NextResponse.json({ error: { code: result.why.toUpperCase(), message: result.message }, ...(result.view && { closure: result.view }) }, { status: CLOSE_STATUS[result.why] })
    await logAdminActivity(supabase, {
      adminUserId: admin.userId,
      action: 'close_account',
      resourceType: 'tenant',
      resourceId: params.tenantId,
      details: { reason, deleteAfter: result.view.deleteAfter, plan: result.plan },
    })
    return NextResponse.json({ closure: result.view, plan: result.plan, emailed: result.emailed })
  }

  const result = await keepAccount(supabase, { tenantId: params.tenantId, by: 'admin' })
  if (!result.ok) return NextResponse.json({ error: { code: result.why.toUpperCase(), message: result.message } }, { status: KEEP_STATUS[result.why] })
  await logAdminActivity(supabase, { adminUserId: admin.userId, action: 'keep_account', resourceType: 'tenant', resourceId: params.tenantId, details: { reason: reason || null, plan: result.plan } })
  return NextResponse.json({ closure: result.view, plan: result.plan, emailed: result.emailed })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
