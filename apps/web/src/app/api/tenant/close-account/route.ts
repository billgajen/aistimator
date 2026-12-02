import { unstable_noStore as noStore } from 'next/cache'
import { NextResponse } from 'next/server'
import { ACCOUNT_DATA } from '@qolumns/shared'
import { CLOSE_COPY, closeAccount, readClosure, type CloseRefusal } from '@/lib/account/closure'
import { requireAccountOwner } from '@/lib/account/route-auth'
import { jsonRoute } from '@/lib/api-route'
import { OWNER_ROLE } from '@/lib/roles'
import { createAdminClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

const refuse = (status: number, code: string, message: string) => NextResponse.json({ error: { code, message } }, { status })

const STATUS: Record<CloseRefusal, number> = { name: 400, already: 409, demo: 403, platform_admin: 403, not_found: 404, billing: 503, failed: 500 }

/**
 * GET /api/tenant/close-account  (T-225, E1)
 * Where the signed-in business's account stands, and the name closing asks for.
 *   200 { closure: ClosureView, businessName, undoDays }
 */
async function GET(request: Request) {
  noStore()
  const auth = await requireAccountOwner(request)
  if (!auth.ok) return auth.response
  const found = await readClosure(createAdminClient(), auth.tenantId)
  if (!found) return refuse(404, 'NOT_FOUND', 'Business not found')
  return NextResponse.json({ closure: found.view, businessName: found.businessName, undoDays: ACCOUNT_DATA.closeUndoDays })
}

/**
 * POST /api/tenant/close-account  { confirmName }
 * Close the account. `confirmName` must be the business's name, exactly. The plan is set not to
 * renew, new requests stop, and the account is deleted after `undoDays` unless it is kept
 * (POST /api/tenant/close-account/keep).
 *   200 { closure: ClosureView, plan, emailed }
 *   400 NAME · 409 ALREADY · 403 DEMO / PLATFORM_ADMIN · 503 BILLING (Stripe could not be told; nothing closed)
 */
async function POST(request: Request) {
  const auth = await requireAccountOwner(request)
  if (!auth.ok) return auth.response
  // a platform admin's own sign-in never closes a business from here (the database refuses it too)
  if (auth.role !== OWNER_ROLE) return refuse(403, 'PLATFORM_ADMIN', CLOSE_COPY.platformAdmin)
  const body = (await request.json().catch(() => null)) as { confirmName?: unknown } | null
  const result = await closeAccount(createAdminClient(), { tenantId: auth.tenantId, by: 'owner', confirmName: body?.confirmName })
  if (!result.ok) return NextResponse.json({ error: { code: result.why.toUpperCase(), message: result.message }, ...(result.view && { closure: result.view }) }, { status: STATUS[result.why] })
  return NextResponse.json({ closure: result.view, plan: result.plan, emailed: result.emailed })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
const routePOST = jsonRoute(POST)
export { routeGET as GET, routePOST as POST }
