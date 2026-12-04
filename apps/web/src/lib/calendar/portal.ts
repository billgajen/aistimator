/**
 * T-213: the calendar as the business sees it in the portal. Server only.
 *
 * Every read is the business's own rows (`tenant_id` is in every question), and every route asks
 * `calendarFor` first: for a business the calendar is not open for, the routes are not there.
 */
import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { timeNeededLabel } from '@qolumns/shared'
import { requireTenant } from '@/lib/auth-tenant'
import { createAdminClient } from '@/lib/supabase/server'
import { BOOKING_COLUMNS, bookingOfQuote, loadCalendar, type BookingRow, type CalendarState } from './store'
import { timeNeededChoice, type TimeNeededChoice } from './time-needed'
import { dayLabel, windowDate, windowLabel, zoneLabel } from './words'
import { wallClock } from './zone'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

export const calendarNotFound = () => NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Not found' } }, { status: 404 })

/** The signed-in business and its calendar; a 404 when the calendar is not open for it */
export async function calendarFor(): Promise<{ ok: true; db: Db; tenantId: string; userId: string; state: CalendarState } | { ok: false; response: NextResponse }> {
  const auth = await requireTenant()
  if (!auth.ok) return auth
  const db = createAdminClient()
  const state = await loadCalendar(db, auth.tenantId)
  if (!state) return { ok: false, response: calendarNotFound() }
  return { ok: true, db, tenantId: auth.tenantId, userId: auth.userId, state }
}

/** One line of the agenda */
export interface PortalBooking {
  id: string
  kind: BookingRow['kind']
  source: BookingRow['source']
  start: string
  end: string
  busyUntil: string
  /** The business's civil day it starts on, and that day in words */
  date: string
  day: string
  /** "8 to 10 am"; for blocked whole days, "All day" */
  window: string
  /** "2 hours" */
  timeNeeded: string | null
  quoteId: string | null
  customerName: string | null
  serviceName: string | null
  address: string | null
  phone: string | null
  note: string | null
  /** A block that runs past its first day ends on this day, in words */
  until: string | null
  /** T-228: the business deleted or moved this booking's event in Google */
  googleFlag: 'deleted' | 'moved' | null
}

const one = <T>(value: T | T[] | null | undefined): T | null => (Array.isArray(value) ? (value[0] ?? null) : (value ?? null))

interface QuoteBits {
  id: string
  customer_json: { name?: string; phone?: string } | null
  acceptance_json: { address?: string; phone?: string } | null
  services: unknown
}

export function portalBooking(state: CalendarState, row: BookingRow, quote?: QuoteBits | null): PortalBooking {
  const window = { start: row.window_start, end: row.window_end }
  const date = windowDate(window, state.timeZone)
  const a = wallClock(Date.parse(row.window_start), state.timeZone)
  const b = wallClock(Date.parse(row.busy_until), state.timeZone)
  const wholeDays = row.kind === 'block' && a.minutes === 0 && b.minutes === 0
  // a block of whole days ends at the next midnight: its last day is the day before
  const lastDate = wholeDays ? wallClock(Date.parse(row.busy_until) - 60_000, state.timeZone).date : b.date
  return {
    id: row.id,
    kind: row.kind,
    source: row.source,
    start: new Date(row.window_start).toISOString(),
    end: new Date(row.window_end).toISOString(),
    busyUntil: new Date(row.busy_until).toISOString(),
    date,
    day: dayLabel(date, state.locale),
    window: wholeDays ? 'All day' : windowLabel(row.kind === 'block' ? { start: row.window_start, end: row.busy_until } : window, state.timeZone),
    timeNeeded: row.kind === 'block' ? null : timeNeededLabel(row.time_needed),
    quoteId: row.quote_id,
    customerName: quote?.customer_json?.name ?? row.contact_name ?? null,
    // T-214: a visit or a call back the assistant booked has no quote, so no service: it is named for what it is
    serviceName: one(quote?.services as { name?: string } | null)?.name ?? (row.kind === 'visit' ? 'Visit' : row.kind === 'call_back' ? 'Call back' : null),
    address: quote?.acceptance_json?.address ?? row.address ?? null,
    phone: quote?.acceptance_json?.phone ?? quote?.customer_json?.phone ?? row.contact_phone ?? null,
    note: row.note,
    until: lastDate !== date ? dayLabel(lastDate, state.locale) : null,
    googleFlag: row.google_flag ?? null,
  }
}

/** What is coming up for a business: booked and blocked time that has not ended, soonest first */
export async function upcomingBookings(db: Db, state: CalendarState, options: { now?: Date; limit?: number } = {}): Promise<PortalBooking[]> {
  const now = options.now ?? new Date()
  const { data, error } = await db
    .from('bookings')
    .select(BOOKING_COLUMNS)
    .eq('tenant_id', state.tenantId)
    .eq('status', 'booked')
    .gt('busy_until', now.toISOString())
    .order('window_start', { ascending: true })
    .limit(options.limit ?? 200)
  if (error) throw new Error(`bookings: ${error.message}`)
  return withQuotes(db, state, (data ?? []) as BookingRow[])
}

/** T-228: the calendar view: booked and blocked time touching a span, past included */
export async function bookingsBetween(db: Db, state: CalendarState, fromMs: number, toMs: number): Promise<PortalBooking[]> {
  const { data, error } = await db
    .from('bookings')
    .select(BOOKING_COLUMNS)
    .eq('tenant_id', state.tenantId)
    .eq('status', 'booked')
    .gt('busy_until', new Date(fromMs).toISOString())
    .lt('window_start', new Date(toMs).toISOString())
    .order('window_start', { ascending: true })
    .limit(1000)
  if (error) throw new Error(`bookings: ${error.message}`)
  return withQuotes(db, state, (data ?? []) as BookingRow[])
}

/** Booking rows as agenda lines, with their quotes' customer, job and address */
export async function withQuotes(db: Db, state: CalendarState, rows: BookingRow[]): Promise<PortalBooking[]> {
  const quoteIds = Array.from(new Set(rows.map((r) => r.quote_id).filter((id): id is string => !!id)))
  const quotes = new Map<string, QuoteBits>()
  if (quoteIds.length > 0) {
    const { data: found } = await db.from('quotes').select('id, customer_json, acceptance_json, services!service_id ( name )').eq('tenant_id', state.tenantId).in('id', quoteIds)
    for (const q of (found ?? []) as unknown as QuoteBits[]) quotes.set(q.id, q)
  }
  return rows.map((row) => portalBooking(state, row, row.quote_id ? quotes.get(row.quote_id) : null))
}

/** The booked time of each of these quotes, for the quotes list's small mark: quote id to "3 Dec" */
export async function bookedMarks(db: Db, tenantId: string, quoteIds: string[]): Promise<Record<string, string>> {
  if (quoteIds.length === 0) return {}
  const state = await loadCalendar(db, tenantId)
  if (!state) return {}
  const { data } = await db.from('bookings').select('quote_id, window_start').eq('tenant_id', tenantId).eq('status', 'booked').in('quote_id', quoteIds)
  const out: Record<string, string> = {}
  for (const row of (data ?? []) as Array<{ quote_id: string; window_start: string }>) {
    const [, month, day] = wallClock(Date.parse(row.window_start), state.timeZone).date.split('-').map(Number)
    out[row.quote_id] = new Intl.DateTimeFormat(state.locale, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, month! - 1, day!)))
  }
  return out
}

/** The calendar on one quote's page in the portal: "Time needed" and the booked time. Null when the calendar is not open. */
export async function quoteCalendar(
  db: Db,
  tenantId: string,
  quoteId: string
): Promise<{ timeNeeded: TimeNeededChoice | null; booking: { id: string; day: string; window: string; timeNeeded: string | null; zone: string } | null } | null> {
  try {
    const state = await loadCalendar(db, tenantId)
    if (!state) return null
    const [timeNeeded, row] = await Promise.all([timeNeededChoice(db, tenantId, quoteId), bookingOfQuote(db, tenantId, quoteId)])
    const booking = row ? portalBooking(state, row) : null
    return {
      timeNeeded,
      booking: booking ? { id: booking.id, day: booking.day, window: booking.window, timeNeeded: booking.timeNeeded, zone: zoneLabel(state.timeZone, state.locale) } : null,
    }
  } catch {
    return null
  }
}

/**
 * Home's share of the calendar: whether availability is saved (the setup step) and "Next up", the
 * next booking (never blocked time). Null when the calendar is not open for the business.
 */
export async function homeCalendar(db: Db, tenantId: string): Promise<{ saved: boolean; nextUp: PortalBooking | null } | null> {
  try {
    const state = await loadCalendar(db, tenantId)
    if (!state) return null
    return { saved: state.saved, nextUp: (await upcomingBookings(db, state, { limit: 25 })).find((b) => b.kind !== 'block') ?? null }
  } catch {
    return null
  }
}
