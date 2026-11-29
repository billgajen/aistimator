/**
 * T-217: what the public visit routes share. Server only.
 *
 * The business is found from the key its own form carries (as the form's other routes find it),
 * never from anything else a visitor sends; and a visit can be asked about only when the business
 * offers one. To anyone else the routes are simply not there.
 */
import { NextResponse } from 'next/server'
import { unstable_noStore as noStore } from 'next/cache'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { CalendarState } from './store'
import { visitsFor } from './visits'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

export const fail = (status: number, code: string, message: string, more: Record<string, unknown> = {}) => NextResponse.json({ error: { code, message, ...more } }, { status })
export const notThere = () => fail(404, 'NOT_FOUND', 'Not found')

export interface VisitBusiness {
  tenantId: string
  name: string
  state: CalendarState
  minutes: number
}

/** The business behind a form's key, when it offers visits. Null: no such key, switched off, the demo, or no visits. */
export async function visitBusiness(db: Db, tenantKey: unknown): Promise<VisitBusiness | null> {
  if (typeof tenantKey !== 'string' || !/^[A-Za-z0-9_-]{6,120}$/.test(tenantKey)) return null
  noStore()
  const { data: site } = await db.from('tenant_sites').select('tenant_id, is_active').eq('tenant_key', tenantKey).maybeSingle()
  const row = site as { tenant_id: string; is_active: boolean } | null
  if (!row || !row.is_active) return null
  const { data: tenant } = await db.from('tenants').select('name, is_demo').eq('id', row.tenant_id).maybeSingle()
  const business = tenant as { name?: string; is_demo?: boolean | null } | null
  if (!business || business.is_demo) return null
  const visit = await visitsFor(db, row.tenant_id)
  return visit ? { tenantId: row.tenant_id, name: business.name || 'the business', state: visit.state, minutes: visit.minutes } : null
}
