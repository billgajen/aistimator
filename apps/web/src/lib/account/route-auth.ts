/**
 * T-225 (E1): who may ask for a copy of a business's data or close its account (server only).
 *
 * The signed-in account, the business it belongs to, and its role, in the one read the dashboard's
 * other routes make (lib/auth-tenant.ts) with the role added. Every account of a business is its
 * owner today (lib/roles.ts); a role this code does not know is refused, so a lesser role added
 * later cannot export or close by default.
 *
 * Each request is also counted for the business. No scope of its own exists yet for these routes
 * (lib/rate-limit-config.ts is not this ticket part's file), so they share `address_check`: a
 * signed-in scope counted by business. What really bounds them is in the database: one copy at a
 * time and three a day, and an account can be closed once.
 */
import { NextResponse } from 'next/server'
import { OWNER_ROLE, PLATFORM_ADMIN_ROLE } from '@/lib/roles'
import { checkRateLimit, getClientIp, rateLimitedResponse, type RateLimitScope } from '@/lib/rate-limit'
import { createClient } from '@/lib/supabase/server'

/** The scope these routes are counted under */
export const ACCOUNT_RATE_SCOPE: RateLimitScope = 'address_check'

export type AccountAuth = { ok: true; tenantId: string; userId: string; role: string } | { ok: false; response: NextResponse }

const refuse = (status: number, code: string, message: string) => NextResponse.json({ error: { code, message } }, { status })

/** May this role act for its business here? Pure. */
export const mayManageAccount = (role: unknown): boolean => role === OWNER_ROLE || role === PLATFORM_ADMIN_ROLE

export async function requireAccountOwner(request: Request): Promise<AccountAuth> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { ok: false, response: refuse(401, 'UNAUTHORIZED', 'Not authenticated') }
  const { data: profile } = await supabase.from('user_profiles').select('tenant_id, role').eq('id', user.id).single()
  const row = profile as { tenant_id?: string | null; role?: string | null } | null
  if (!row?.tenant_id) return { ok: false, response: refuse(404, 'NO_TENANT', 'User has no tenant') }
  if (!mayManageAccount(row.role)) return { ok: false, response: refuse(403, 'FORBIDDEN', 'Only the owner of the business can do this.') }
  const limit = await checkRateLimit(ACCOUNT_RATE_SCOPE, { ip: getClientIp(request), key: row.tenant_id })
  if (!limit.allowed) return { ok: false, response: rateLimitedResponse(limit) }
  return { ok: true, tenantId: row.tenant_id, userId: user.id, role: row.role as string }
}
