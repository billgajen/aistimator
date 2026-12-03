import { whatsappMark } from '@/lib/marketing/plan-claims'
import { createClient } from '@/lib/supabase/server'
import { toPlanInfo } from '@/lib/plans-view'
import { billingPagePlans, getPlan, freeAllowance, freeQuotesLeftLine, isFreeTestAccount, subscriptionLive, usageLevel, planCurrencyOf, allowanceRegion } from '@qolumns/shared'
import { usedForAllowance } from '@/lib/plan-limits'
import { NextResponse } from 'next/server'
import type { BillingResponse, PlanInfo, SubscriptionInfo, BillingUsage } from '@qolumns/shared'
import { jsonRoute } from '@/lib/api-route'

/**
 * GET /api/billing
 * Get billing information for the current tenant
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

    // Get current period (YYYYMM)
    const now = new Date()
    const currentPeriod = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`

    // Fetch subscription with plan
    const { data: subscription } = await supabase
      .from('subscriptions')
      .select(`
        *,
        plans!plan_id (*)
      `)
      .eq('tenant_id', tenantId)
      .single()

    // Usage counters, every month (T-152: the free allowance counts all of them)
    const { data: usageRows } = await supabase
      .from('usage_counters')
      .select('period_yyyymm, estimates_created, estimates_sent, plan_estimates_created')
      .eq('tenant_id', tenantId)
    const usageCounter = (usageRows ?? []).find((r) => r.period_yyyymm === currentPeriod) ?? null

    // T-134: plans come from the shared definitions, not the plans table
    const { data: tenantRow } = await supabase.from('tenants').select('region, created_at, currency, billing_currency, selected_plan, suspended_at').eq('id', tenantId).single()
    // T-226: a GB business made since T-226 has the new free offer (allowanceRegion)
    const tenantRegion = allowanceRegion((tenantRow as { region?: string } | null)?.region ?? null, (tenantRow as { created_at?: string | null } | null)?.created_at) ?? null
    // T-226: the currency this business pays its plan in (GBP for a UK sign-up, else USD)
    const planCurrency = planCurrencyOf((tenantRow as { billing_currency?: string | null } | null)?.billing_currency)

    let subscriptionInfo: SubscriptionInfo = {
      status: 'none',
      plan: null,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
      stripeCustomerId: null,
    }

    // T-180: a plan is held only while the subscription is live (active, trialing, or a payment
    // being retried). An ended one is "no plan": the page shows the free allowance again.
    const live = Boolean(subscription && subscriptionLive(subscription.status as string))
    const storedPlan = subscription ? getPlan(subscription.plan_id as string) : null
    const currentPlan = live ? storedPlan : null
    const testAccount = isFreeTestAccount(subscription)
    if (subscription) {
      // Everything here is what the webhook stored from Stripe; this route never calls Stripe
      const cancelAt = live ? ((subscription.cancel_at as string | null) ?? null) : null
      subscriptionInfo = {
        status: subscription.status as SubscriptionInfo['status'],
        plan: currentPlan ? toPlanInfo(currentPlan, planCurrency) : null,
        currentPeriodEnd: live ? subscription.current_period_end : null,
        cancelAtPeriodEnd: Boolean(cancelAt),
        cancelAt,
        stripeCustomerId: subscription.stripe_customer_id,
        interval: live ? ((subscription.billing_interval as 'monthly' | 'annual' | null) ?? null) : null,
        testAccount,
        paymentFailed: subscription.status === 'past_due',
        endedPlanName: !live ? storedPlan?.name ?? null : null,
      }
    }

    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1)
    const periodEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0)

    // T-152: a live plan counts this month; without one, the free allowance
    // (US: 10 in total, never resets; legacy GB: 50 a month)
    const allowance = live && currentPlan ? null : freeAllowance(tenantRegion)
    const per = allowance?.per ?? 'month'
    const created = usedForAllowance(usageRows, per, currentPeriod)
    const planLimit = allowance ? allowance.quotes : currentPlan!.quoteLimit
    const overagePriceCents =
      subscription?.status === 'active' && currentPlan?.overageEnabled ? currentPlan.overagePriceCents ?? null : null

    // Leads captured over the limit this period (T-134), or ever for the free allowance (T-152)
    let heldQuery = supabase
      .from('quotes')
      .select('id', { count: 'exact', head: true })
      .eq('tenant_id', tenantId)
      .eq('status', 'pending_review')
      .contains('content_json', { limitHold: true })
    if (per === 'month') heldQuery = heldQuery.gte('created_at', periodStart.toISOString())
    const { count: heldLeads } = await heldQuery

    const usage: BillingUsage = {
      estimatesCreated: created,
      estimatesSent: usageCounter?.estimates_sent || 0,
      planLimit,
      periodStart: periodStart.toISOString(),
      periodEnd: periodEnd.toISOString(),
      overageUsed: planLimit > 0 ? Math.max(0, created - planLimit) : 0,
      overagePriceCents,
      level: usageLevel(created, planLimit),
      heldLeads: heldLeads ?? 0,
      per,
    }

    // T-200: the plans on offer, and after them the business's own plan when it is one that is no longer
    // offered (Business): it keeps the plan and sees it here as its current one; nobody else is shown it.
    const availablePlans: PlanInfo[] = billingPagePlans(currentPlan).map((p) => toPlanInfo(p, planCurrency))

    const response: BillingResponse = {
      subscription: subscriptionInfo,
      usage,
      availablePlans,
      selectedPlanId: (tenantRow as { selected_plan?: string | null } | null)?.selected_plan ?? null,
      // Checkout is for a business with no plan now; a test account is never offered it (T-177)
      canCheckout: !live && !testAccount,
      canManage: Boolean(subscription?.stripe_customer_id),
      freeQuotesLeftLine: per === 'total' ? freeQuotesLeftLine(created, planLimit) : null,
      suspended: Boolean((tenantRow as { suspended_at?: string | null } | null)?.suspended_at),
    }

    // T-223 (C1, C2): the WhatsApp line's mark, from the server's own knowledge of whether it is open
    return NextResponse.json({ ...response, whatsappMark: whatsappMark() })
  } catch (error) {
    console.error('Billing error:', error)
    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } },
      { status: 500 }
    )
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
export { routeGET as GET }
