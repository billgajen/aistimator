import { allowanceRegion } from '@qolumns/shared'
import { createAdminClient, createClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'
import { unstable_noStore as noStore } from 'next/cache'
import type { AnalyticsResponse, UsageRow } from '@qolumns/shared'
import { readAnalyticsCounts } from '@/lib/quote-counts'
import { analyticsUsage } from '@/lib/analytics-usage'
import { jsonRoute } from '@/lib/api-route'

/**
 * GET /api/analytics
 * Get quote metrics and usage data for the current tenant
 */
async function GET() {
  try {
    const supabase = await createClient()

    // Verify authentication
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser()

    if (userError || !user) {
      return NextResponse.json(
        { error: { code: 'UNAUTHORIZED', message: 'Not authenticated' } },
        { status: 401 }
      )
    }

    // Get user's tenant
    const { data: profile } = await supabase
      .from('user_profiles')
      .select('tenant_id')
      .eq('id', user.id)
      .single()

    if (!profile?.tenant_id) {
      return NextResponse.json(
        { error: { code: 'NO_TENANT', message: 'User has no tenant' } },
        { status: 404 }
      )
    }

    const tenantId = profile.tenant_id

    // Get current month period (YYYYMM format)
    const now = new Date()
    const currentPeriod = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`

    // T-224: the figures are counted in the database (quote_analytics_counts, migration 63), not from
    // every quote read here. The rules are the same (lib/analytics-metrics.ts): setup tests left out;
    // opened counts every opened quote; the rate is accepted ÷ sent. The function is the server's
    // alone, so it is asked with the server's client, for the business this session belongs to.
    // (A read by the server's client in a GET route is kept by a built app unless told not to.)
    noStore()
    const metrics = await readAnalyticsCounts(createAdminClient(), tenantId)

    if (!metrics) {
      return NextResponse.json(
        { error: { code: 'DB_ERROR', message: 'Failed to fetch quotes' } },
        { status: 500 }
      )
    }

    // T-152: the same limit and count as enforcement and billing (the free allowance counts every
    // month; plans count this month). T-224: each table is read once (lib/analytics-usage.ts);
    // `subscriptions` and `usage_counters` were each read twice.
    const [{ data: subscription }, { data: usageRows }, { data: tenant }] = await Promise.all([
      supabase.from('subscriptions').select('plan_id, status').eq('tenant_id', tenantId).single(),
      supabase.from('usage_counters').select('period_yyyymm, estimates_created, plan_estimates_created, estimates_sent').eq('tenant_id', tenantId),
      supabase.from('tenants').select('region, created_at').eq('id', tenantId).single(),
    ])

    const response: AnalyticsResponse = {
      metrics,
      usage: analyticsUsage({
        subscription: subscription as { plan_id?: string | null; status?: string | null } | null,
        usageRows: usageRows as Array<UsageRow & { estimates_sent?: number | null }> | null,
        region: allowanceRegion((tenant as { region?: string | null } | null)?.region, (tenant as { created_at?: string | null } | null)?.created_at),
        period: currentPeriod,
      }),
    }

    return NextResponse.json(response)
  } catch (error) {
    console.error('Analytics error:', error)
    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } },
      { status: 500 }
    )
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
export { routeGET as GET }
