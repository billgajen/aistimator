import { NextResponse } from 'next/server'
import { KEEP_PLAN_LINES } from '@qolumns/shared'
import { keepAccount, type KeepRefusal } from '@/lib/account/closure'
import { requireAccountOwner } from '@/lib/account/route-auth'
import { jsonRoute } from '@/lib/api-route'
import { createAdminClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

const STATUS: Record<KeepRefusal, number> = { not_closing: 409, too_late: 410, not_found: 404, failed: 500 }

/**
 * POST /api/tenant/close-account/keep  (T-225, E1)
 * "Keep my account": undo a closing. What closing switched off is switched back on, the marks are
 * cleared, and the plan is set to renew again if it is still running.
 *   200 { closure: ClosureView, plan, planLine, emailed }
 *   409 NOT_CLOSING · 410 TOO_LATE (the deletion has started)
 */
async function POST(request: Request) {
  const auth = await requireAccountOwner(request)
  if (!auth.ok) return auth.response
  const result = await keepAccount(createAdminClient(), { tenantId: auth.tenantId, by: 'owner' })
  if (!result.ok) return NextResponse.json({ error: { code: result.why.toUpperCase(), message: result.message } }, { status: STATUS[result.why] })
  return NextResponse.json({ closure: result.view, plan: result.plan, planLine: KEEP_PLAN_LINES[result.plan] || null, emailed: result.emailed })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
