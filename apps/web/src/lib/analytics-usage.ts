/**
 * T-224: the "usage" half of the Analytics page, from one read of each table.
 *
 * The route used to read `subscriptions` itself (for the plan's name) and
 * then call `checkPlanLimit`, which read `subscriptions` again, and it read
 * `usage_counters` twice the same way. It now reads each once and works the
 * answer out here.
 *
 * The limit and what it counts are the SAME rule as `checkPlanLimit`
 * (lib/plan-limits.ts), written with the same shared pieces: a live plan
 * counts this month against the plan's number; no plan means the region's
 * free allowance. A unit test runs both on the same rows and holds them
 * equal, so a change to one that is not made to the other fails the build.
 *
 * Pure.
 */
import { freeAllowance, getPlan, subscriptionLive } from '@qolumns/shared'
import type { UsageData, UsageRow } from '@qolumns/shared'
import { usedForAllowance } from '@/lib/plan-limits'

export interface AnalyticsUsageInput {
  subscription: { plan_id?: string | null; status?: string | null } | null | undefined
  /** Every month's row of the business (the free allowance counts them all) */
  usageRows: ReadonlyArray<UsageRow & { estimates_sent?: number | null }> | null | undefined
  region: string | null | undefined
  /** This month, as YYYYMM */
  period: string
}

export function analyticsUsage(input: AnalyticsUsageInput): UsageData {
  const rows = [...(input.usageRows ?? [])]
  const live = input.subscription && subscriptionLive(input.subscription.status)
  const plan = live ? getPlan(input.subscription!.plan_id as string) : null
  // a live plan counts this month; no plan = the region's free allowance
  const allowance = plan ? null : freeAllowance(input.region)
  const limit = plan ? plan.quoteLimit : allowance!.quotes
  const per = allowance?.per ?? 'month'
  const unlimited = limit <= 0
  return {
    periodYYYYMM: input.period,
    estimatesCreated: usedForAllowance(rows, per, input.period),
    estimatesSent: rows.find((row) => row.period_yyyymm === input.period)?.estimates_sent || 0,
    planLimit: unlimited ? 0 : limit,
    planName: plan?.name || 'Free',
    per,
  }
}
