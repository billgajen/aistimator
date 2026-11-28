/**
 * T-213: "Time needed" on a quote, for the business to see and change when it approves. Server only.
 * Null for a business the calendar is not open for: nothing is read and nothing is shown.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { isQuoteTimeNeeded, timeNeededKey, timeNeededLabel, timeNeededOptions } from '@qolumns/shared'
import { calendarOpen } from '@/lib/calendar-open'
import { neededForQuote } from './store'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

export interface TimeNeededChoice {
  /** The quote's time as a key: its own when the business set one, else its services' times added together */
  value: string
  label: string
  options: Array<{ key: string; label: string }>
}

export async function timeNeededChoice(db: Db, tenantId: string, quoteId: string): Promise<TimeNeededChoice | null> {
  if (!calendarOpen(tenantId)) return null
  try {
    const { data } = await db.from('quotes').select('tenant_id, service_id, pricing_json, time_needed').eq('id', quoteId).eq('tenant_id', tenantId).maybeSingle()
    if (!data) return null
    const needed = await neededForQuote(db, data as { tenant_id: string; service_id: string | null; pricing_json: unknown; time_needed: string | null })
    const value = timeNeededKey(needed)
    return { value, label: timeNeededLabel(needed), options: timeNeededOptions(value) }
  } catch {
    return null
  }
}

/** What an approval may store as the quote's time: a real key, and only for a business the calendar is open for */
export function timeNeededToStore(tenantId: string, value: unknown): string | null {
  return calendarOpen(tenantId) && isQuoteTimeNeeded(value) ? value : null
}
