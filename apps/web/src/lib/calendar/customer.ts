/**
 * T-213: the calendar as a customer meets it on their estimate page. Server only.
 *
 * Everything here answers null (or "no picker") for a business the calendar is not open for, and
 * never throws: the estimate page and a customer's yes must never wait on, or fail with, the
 * calendar.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { CalendarWindow, CustomerCalendarView, QuoteTimesResponse, TimeNeeded } from '@qolumns/shared'
import { horizonDate } from './free-times'
import { bookingOfQuote, customerCanChange, customersCanPick, freeDays, loadCalendar, neededForQuote, type BookingRow, type CalendarState } from './store'
import { aboutLabel, bookedLine, dayLabel, windowDate, windowLabel, zoneLabel } from './words'
import { wallClock } from './zone'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

export interface QuoteForCalendar {
  id: string
  tenant_id: string
  status: string
  service_id?: string | null
  pricing_json?: unknown
}

const ACCEPTED = ['accepted', 'paid']

export function bookingWindow(booking: Pick<BookingRow, 'window_start' | 'window_end' | 'busy_until'>): CalendarWindow {
  // one spelling for every instant that leaves the server ("…Z"), however the database wrote it
  const instant = (value: string) => new Date(value).toISOString()
  return { start: instant(booking.window_start), end: instant(booking.window_end), busyUntil: instant(booking.busy_until) }
}

/** A booking as the customer's page shows it */
export function customerBooking(state: CalendarState, booking: BookingRow, now: Date = new Date()): NonNullable<CustomerCalendarView['booking']> {
  return {
    window: bookingWindow(booking),
    line: bookedLine(bookingWindow(booking), state.timeZone, state.locale, booking.time_needed),
    day: dayLabel(windowDate(bookingWindow(booking), state.timeZone), state.locale),
    arriving: windowLabel(bookingWindow(booking), state.timeZone),
    about: aboutLabel(booking.time_needed),
    canChange: customerCanChange(booking, state.availability.cutoffHours, now),
  }
}

/** The time a quote needs. The quote's own value is read here, so no other route has to select it. */
export async function neededOf(db: Db, quote: QuoteForCalendar): Promise<TimeNeeded> {
  const { data } = await db.from('quotes').select('time_needed').eq('id', quote.id).maybeSingle()
  return neededForQuote(db, { ...quote, time_needed: (data as { time_needed?: string | null } | null)?.time_needed ?? null })
}

/**
 * What the estimate page is told. Null when the calendar is closed for the business, has not been
 * set up, or has nothing to show for this quote.
 */
export async function customerCalendarView(db: Db, quote: QuoteForCalendar, canAccept: boolean): Promise<CustomerCalendarView | null> {
  try {
    const state = await loadCalendar(db, quote.tenant_id)
    if (!state) return null
    const base = { timeZone: state.timeZone, zone: zoneLabel(state.timeZone, state.locale) }
    if (ACCEPTED.includes(quote.status)) {
      const booking = await bookingOfQuote(db, quote.tenant_id, quote.id)
      return booking ? { ...base, picker: false, booking: customerBooking(state, booking) } : null
    }
    if (!canAccept || !customersCanPick(state)) return null
    // "longer, we'll arrange it": no picker for that quote
    if ((await neededOf(db, quote)).kind === 'longer') return null
    return { ...base, picker: true }
  } catch (error) {
    console.error('[Calendar] view failed:', error instanceof Error ? error.name : 'unknown error')
    return null
  }
}

/** The business's free times for a quote: times only, never anything about another customer */
export async function quoteTimes(db: Db, state: CalendarState, needed: TimeNeeded, options: { ignoreBookingId?: string | null; now?: Date; forBusiness?: boolean } = {}): Promise<QuoteTimesResponse> {
  const now = options.now ?? new Date()
  const days = await freeDays(db, state, { needed, now, ignoreBookingId: options.ignoreBookingId, forBusiness: options.forBusiness })
  return {
    timeZone: state.timeZone,
    zone: zoneLabel(state.timeZone, state.locale, now),
    locale: state.locale,
    about: aboutLabel(needed),
    days,
    from: wallClock(now.getTime(), state.timeZone).date,
    to: horizonDate(state.availability, state.timeZone, now, options.forBusiness),
  }
}
