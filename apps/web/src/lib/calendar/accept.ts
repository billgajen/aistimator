/**
 * T-213: accepting with a picked time. Server only.
 *
 * The booking and the acceptance happen together or not at all (one database step, store.ts).
 * Four ways it can end:
 *   booked          the quote is accepted and the time is booked
 *   taken           someone took that time a moment ago: NOTHING is accepted, the page shows fresh times
 *   not_acceptable  the quote was accepted or changed in the meantime: nothing is done
 *   failed          the calendar itself failed. The caller then accepts WITHOUT a time, as before
 *                   the calendar existed, and the business is told. A yes is never lost to the
 *                   calendar (AD-104).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { AcceptanceDetails } from '@/lib/acceptance'
import { neededOf, type QuoteForCalendar } from './customer'
import { bookTime, bookingById, customersCanPick, loadCalendar, type BookingRow, type CalendarState } from './store'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

export type AcceptWithTime =
  | { outcome: 'booked'; acceptedAt: string; booking: BookingRow; state: CalendarState }
  | { outcome: 'taken' }
  | { outcome: 'not_acceptable' }
  | { outcome: 'failed' }

export async function acceptWithTime(
  db: Db,
  input: {
    quote: QuoteForCalendar
    details: AcceptanceDetails & { window: { start: string; end: string } }
    customer: { name?: string | null; email?: string | null } | null
  }
): Promise<AcceptWithTime> {
  try {
    const state = await loadCalendar(db, input.quote.tenant_id)
    // switched off since the page was opened: the yes still counts
    if (!customersCanPick(state)) return { outcome: 'failed' }
    const needed = await neededOf(db, input.quote)
    if (needed.kind === 'longer') return { outcome: 'failed' }
    const result = await bookTime(db, state, {
      kind: 'job',
      source: 'estimate',
      window: input.details.window,
      needed,
      quoteId: input.quote.id,
      contact: { name: input.customer?.name ?? null, email: input.customer?.email ?? null, phone: input.details.phone, address: input.details.address },
      accept: { details: input.details, expectedStatus: input.quote.status },
    })
    if (!result.ok) return { outcome: result.code === 'taken' ? 'taken' : result.code === 'not_acceptable' ? 'not_acceptable' : 'failed' }
    const booking = await bookingById(db, state.tenantId, result.bookingId)
    if (!booking) return { outcome: 'failed' }
    return { outcome: 'booked', acceptedAt: result.acceptedAt, booking, state }
  } catch (error) {
    console.error('[Calendar] booking on accept failed:', error instanceof Error ? error.message.slice(0, 200) : 'unknown error')
    return { outcome: 'failed' }
  }
}
