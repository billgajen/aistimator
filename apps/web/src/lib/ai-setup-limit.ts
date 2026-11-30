/**
 * T-221: a limit on the AI setup routes (drafting a service, reading a website or a price list,
 * compiling and refining pricing, analysing past quotes).
 *
 * They are signed-in routes, and they had no limit at all: each asks a model (some read other
 * servers first), and a free account needs no card, so anyone could make an account and run up
 * model cost with a script. Now each call is counted for the business and for the address, and a
 * business with no paid plan also has a daily number (lib/rate-limit-config.ts: `ai_setup`,
 * `ai_setup_free_day`). Both are counted in our own database when Upstash is off or does not
 * answer (they cost money). Server only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { NextResponse } from 'next/server'
import { getPlan, subscriptionLive } from '@qolumns/shared'
import { checkRateLimit, getClientIp, rateLimitedResponse } from './rate-limit'
import { createAdminClient } from './supabase/server'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the service client is not typed with the schema
type Db = SupabaseClient<any, any, any>

/** Has this business a paid plan that is live? Pure. */
export function hasPaidPlan(subscription: { plan_id?: string | null; status?: string | null } | null | undefined): boolean {
  return Boolean(subscription && subscriptionLive(subscription.status) && getPlan(subscription.plan_id))
}

/** Null: the call may go ahead. Otherwise the 429 to answer with. */
export async function limitAiSetup(request: Request, tenantId: string, db: Db = createAdminClient()): Promise<NextResponse | null> {
  const limit = await checkRateLimit('ai_setup', { ip: getClientIp(request), key: tenantId })
  if (!limit.allowed) return rateLimitedResponse(limit)
  // an account with no paid plan: a day's worth, counted for the business
  const { data, error } = await db.from('subscriptions').select('plan_id, status').eq('tenant_id', tenantId).maybeSingle()
  // when the plan cannot be read the daily number is not applied: the limit above still was
  if (error || hasPaidPlan(data as { plan_id?: string | null; status?: string | null } | null)) return null
  const day = await checkRateLimit('ai_setup_free_day', { key: tenantId })
  return day.allowed ? null : rateLimitedResponse(day)
}
