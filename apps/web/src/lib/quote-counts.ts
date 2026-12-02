/**
 * T-224: counts of quotes, counted in the database.
 *
 * The Analytics page and the platform owner's two pages used to read every
 * quote of a business (or of every listed business) and count the rows on the
 * server. They now ask the database for the counts themselves, through three
 * small functions of migration 63:
 *
 *   quote_analytics_counts(business)    the Analytics page's figures
 *   quote_counts_for_tenants(ids[])     how many quotes each listed business has
 *   quote_status_counts(business)       one business's quotes by status
 *
 * The numbers are the same as before. (They are also right for a business
 * with more than 1,000 quotes: the old reads were silently cut off at 1,000
 * rows, the database API's limit, so the old figures stopped growing there.)
 *
 * The functions are the server's alone. Each route checks who is asking
 * first and passes the business it found; nothing here takes a business id
 * from a browser.
 *
 * The old counting is kept below as pure functions (`countByTenant`,
 * `statusStatsOfRows`, and `analyticsMetrics` in lib/analytics-metrics.ts).
 * No route calls them any more: the unit test holds the database's
 * definitions to them.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { AnalyticsMetrics } from '@qolumns/shared'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the service client is not typed with the schema
type Db = SupabaseClient<any, any, any>

/** A count from the database as a whole number, never negative; anything else is 0 */
const whole = (value: unknown): number => {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

/** A function's answer as its rows: the database API gives a set-returning function's rows as a list */
const rowsOf = (data: unknown): Array<Record<string, unknown>> =>
  (Array.isArray(data) ? data : data && typeof data === 'object' ? [data] : []).filter((row): row is Record<string, unknown> => !!row && typeof row === 'object')

// ---------------------------------------------------------------------------------------------
// The Analytics page
// ---------------------------------------------------------------------------------------------

/** The Analytics figures from the database's counts. The rate is worked out as before: accepted ÷ sent, to a whole per cent. */
export function metricsFromCounts(row: Record<string, unknown> | null | undefined): AnalyticsMetrics {
  const sent = whole(row?.quotes_sent)
  const accepted = whole(row?.quotes_accepted)
  return {
    totalQuotes: whole(row?.total_quotes),
    quotesSent: sent,
    quotesViewed: whole(row?.quotes_viewed),
    quotesAccepted: accepted,
    quotesPaid: whole(row?.quotes_paid),
    conversionRate: sent > 0 ? Math.round((accepted / sent) * 100) : 0,
  }
}

/** One business's Analytics figures. Null when the database could not be asked: the route then answers as it did for a failed read. */
export async function readAnalyticsCounts(db: Db, tenantId: string): Promise<AnalyticsMetrics | null> {
  const { data, error } = await db.rpc('quote_analytics_counts', { p_tenant_id: tenantId })
  if (error) {
    console.error('[QuoteCounts] analytics counts could not be read:', error.code ?? 'unknown')
    return null
  }
  return metricsFromCounts(rowsOf(data)[0])
}

// ---------------------------------------------------------------------------------------------
// The platform owner's list of businesses
// ---------------------------------------------------------------------------------------------

/** The old counting, kept for the unit test: one per row, by business */
export function countByTenant(rows: ReadonlyArray<{ tenant_id: string }> | null | undefined): Record<string, number> {
  return (rows ?? []).reduce(
    (acc, item) => {
      acc[item.tenant_id] = (acc[item.tenant_id] || 0) + 1
      return acc
    },
    {} as Record<string, number>
  )
}

/** The database's rows (business, how many) as the same record the old counting made */
export function tenantCountsFromRows(rows: ReadonlyArray<Record<string, unknown>> | null | undefined): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const row of rows ?? []) {
    if (typeof row.tenant_id === 'string' && whole(row.quotes) > 0) counts[row.tenant_id] = whole(row.quotes)
  }
  return counts
}

/** How many quotes each listed business has. Null when the database could not be asked (the list then shows 0, as before). */
export async function readQuoteCountsByTenant(db: Db, tenantIds: readonly string[]): Promise<Record<string, number> | null> {
  if (tenantIds.length === 0) return {}
  const { data, error } = await db.rpc('quote_counts_for_tenants', { p_tenant_ids: [...tenantIds] })
  if (error) {
    console.error('[QuoteCounts] counts by business could not be read:', error.code ?? 'unknown')
    return null
  }
  return tenantCountsFromRows(rowsOf(data))
}

// ---------------------------------------------------------------------------------------------
// The platform owner's page of one business
// ---------------------------------------------------------------------------------------------

/** The statuses that page shows a figure for, beside the total */
export const ADMIN_STAT_STATUSES = ['queued', 'generating', 'sent', 'viewed', 'accepted', 'paid', 'failed', 'expired'] as const

export type AdminQuoteStats = { total: number } & Record<(typeof ADMIN_STAT_STATUSES)[number], number>

/** The old counting, kept for the unit test: every row in the total, and one figure for each status the page shows */
export function statusStatsOfRows(rows: ReadonlyArray<{ status: string }> | null | undefined): AdminQuoteStats {
  const stats = { total: rows?.length || 0 } as AdminQuoteStats
  for (const status of ADMIN_STAT_STATUSES) stats[status] = rows?.filter((q) => q.status === status).length || 0
  return stats
}

/** The database's rows (status, how many) as the same figures: the total is every status together */
export function statusStatsFromCounts(rows: ReadonlyArray<Record<string, unknown>> | null | undefined): AdminQuoteStats {
  const by = new Map<string, number>()
  for (const row of rows ?? []) {
    if (typeof row.status === 'string') by.set(row.status, (by.get(row.status) ?? 0) + whole(row.quotes))
  }
  const stats = { total: [...by.values()].reduce((sum, n) => sum + n, 0) } as AdminQuoteStats
  for (const status of ADMIN_STAT_STATUSES) stats[status] = by.get(status) ?? 0
  return stats
}

/** One business's quotes by status. A read that failed gives zeros, as the old read did. */
export async function readQuoteStatusStats(db: Db, tenantId: string): Promise<AdminQuoteStats> {
  const { data, error } = await db.rpc('quote_status_counts', { p_tenant_id: tenantId })
  if (error) {
    console.error('[QuoteCounts] counts by status could not be read:', error.code ?? 'unknown')
    return statusStatsFromCounts([])
  }
  return statusStatsFromCounts(rowsOf(data))
}
