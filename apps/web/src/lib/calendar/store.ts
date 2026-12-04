/**
 * T-213: the calendar's database side. Server only.
 *
 * The booking engine for EVERY caller: the estimate page books a job when a customer accepts, the
 * portal blocks time and moves bookings, and the call assistant (T-214) will book a visit through
 * `bookTime` with `source: 'assistant'` and no quote. None of them writes a booking any other way.
 *
 * The rules of what is free are free-times.ts (pure). What makes a double booking impossible is
 * the database (migration 52): `calendar_book` takes one business's bookings one at a time and
 * re-checks under that lock, and the `bookings_no_overlap` constraint refuses an overlap whoever
 * writes it.
 *
 * `loadCalendar` answers null for a business the calendar is not open for (CALENDAR_OPEN), before
 * anything is read: closed means nothing here runs.
 */
import { unstable_noStore as noStore } from 'next/cache'
import type { SupabaseClient } from '@supabase/supabase-js'
import { addedSections, parseTimeNeeded, quoteTimeNeeded, timeNeededKey, type TimeNeeded } from '@qolumns/shared'
import { regionFor } from '@qolumns/shared/src/countries'
import { calendarOpen } from '@/lib/calendar-open'
import { afterResponse } from '@/lib/assistant/after-response'
import { cachedGoogleBusy, liveGoogleClash } from './google/cache'
import { businessTimeZone } from '@/lib/won'
import { availabilityFromRow, type Availability, type CalendarSettingsRow } from './availability'
import { findFreeWindow, freeTimes, horizonDate, type Busy, type FreeDay, type FreeWindow } from './free-times'
import { addDays, wallClock, zonedToUtc, type CivilDate } from './zone'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

export type BookingKind = 'job' | 'visit' | 'call_back' | 'block'
/** T-217: "customer" is a visit booked from the quote link or the website form, with no estimate first */
export type BookingSource = 'estimate' | 'assistant' | 'business' | 'customer'

export interface BookingRow {
  id: string
  tenant_id: string
  quote_id: string | null
  kind: BookingKind
  source: BookingSource
  status: 'booked' | 'cancelled'
  window_start: string
  window_end: string
  busy_until: string
  time_needed: string | null
  cancelled_by: 'customer' | 'business' | null
  cancelled_at: string | null
  change_count: number
  reminder_sent_at: string | null
  contact_name: string | null
  contact_email: string | null
  contact_phone: string | null
  address: string | null
  note: string | null
  created_at: string
  updated_at: string
  /** T-228: the business deleted or moved this booking's event in Google (the booking is unchanged) */
  google_flag?: 'deleted' | 'moved' | null
}

export const BOOKING_COLUMNS =
  'id, tenant_id, quote_id, kind, source, status, window_start, window_end, busy_until, time_needed, cancelled_by, cancelled_at, change_count, reminder_sent_at, contact_name, contact_email, contact_phone, address, note, created_at, updated_at, google_flag'

export interface CalendarState {
  tenantId: string
  /** The business has saved its availability at least once */
  saved: boolean
  availability: Availability
  timeZone: string
  locale: string
  row: CalendarSettingsRow | null
  /** The business's own zone, as stored (null when it has never been set) */
  storedTimeZone: string | null
}

/** A business's calendar. Null when the calendar is not open for it: nothing is read. */
export async function loadCalendar(db: Db, tenantId: string | null | undefined): Promise<CalendarState | null> {
  if (!tenantId || !calendarOpen(tenantId)) return null
  // a calendar is read fresh, always: a GET route would otherwise be handed an earlier read of the
  // same rows (a business that has since saved its availability, a time that has since been booked)
  noStore()
  const [settings, tenant] = await Promise.all([
    db.from('calendar_settings').select('*').eq('tenant_id', tenantId).maybeSingle(),
    db.from('tenants').select('time_zone, region, country').eq('id', tenantId).maybeSingle(),
  ])
  if (settings.error) throw new Error(`calendar settings: ${settings.error.message}`)
  const row = (settings.data as CalendarSettingsRow | null) ?? null
  const tenantRow = tenant.data as { time_zone?: string | null; region?: string | null; country?: string | null } | null
  return {
    tenantId,
    saved: Boolean(row?.saved_at),
    availability: availabilityFromRow(row),
    timeZone: businessTimeZone(tenantRow),
    locale: regionFor(tenantRow?.region, tenantRow?.country).locale,
    row,
    storedTimeZone: tenantRow?.time_zone ?? null,
  }
}

/** Can a customer of this business pick a time when accepting? */
export function customersCanPick(state: CalendarState | null): state is CalendarState {
  return Boolean(state && state.saved && state.availability.customersPick)
}

/** What is booked or blocked for a business between two instants */
export async function loadBusy(db: Db, tenantId: string, fromMs: number, toMs: number, ignoreId?: string | null): Promise<Busy[]> {
  const { data, error } = await db
    .from('bookings')
    .select('id, kind, window_start, busy_until')
    .eq('tenant_id', tenantId)
    .eq('status', 'booked')
    .gt('busy_until', new Date(fromMs).toISOString())
    .lt('window_start', new Date(toMs).toISOString())
    .limit(2000)
  if (error) throw new Error(`bookings: ${error.message}`)
  return ((data ?? []) as Array<{ id: string; kind: string; window_start: string; busy_until: string }>)
    .filter((b) => b.id !== ignoreId)
    .map((b) => ({ start: Date.parse(b.window_start), end: Date.parse(b.busy_until), block: b.kind === 'block' }))
}

/** The time a quote needs: its own value when the business set one, else its services' times added together */
export async function neededForQuote(db: Db, quote: { tenant_id: string; service_id?: string | null; time_needed?: string | null; pricing_json?: unknown }): Promise<TimeNeeded> {
  const own = quote.time_needed ? parseTimeNeeded(quote.time_needed) : null
  if (own) return own
  const ids = [quote.service_id, ...addedSections(quote.pricing_json as object | null).map((s) => s.serviceId)].filter((id): id is string => typeof id === 'string' && id.length > 0)
  if (ids.length === 0) return quoteTimeNeeded(null, [])
  const { data } = await db.from('services').select('id, time_needed').eq('tenant_id', quote.tenant_id).in('id', ids)
  const byId = new Map(((data ?? []) as Array<{ id: string; time_needed: string | null }>).map((s) => [s.id, s.time_needed]))
  return quoteTimeNeeded(null, ids.map((id) => byId.get(id) ?? null))
}

export interface FreeQuery {
  needed: TimeNeeded
  now?: Date
  /** A booking being moved: its own time does not count against it */
  ignoreBookingId?: string | null
  forBusiness?: boolean
  from?: CivilDate
  to?: CivilDate
}

async function engineInput(db: Db, state: CalendarState, query: FreeQuery) {
  const now = query.now ?? new Date()
  const last = horizonDate(state.availability, state.timeZone, now, query.forBusiness)
  // a job of several days can run on past the last day it may start
  // T-228: the business's Google busy times come from the cache, read beside the bookings: nobody waits on Google
  const [own, google] = await Promise.all([loadBusy(db, state.tenantId, now.getTime() - 86_400_000, zonedToUtc(addDays(last, 45), 0, state.timeZone), query.ignoreBookingId), cachedGoogleBusy(db, state.tenantId)])
  const busy = google.length > 0 ? [...own, ...google] : own
  return { availability: state.availability, timeZone: state.timeZone, needed: query.needed, busy, now, from: query.from, to: query.to, forBusiness: query.forBusiness }
}

/** A business's free arrival windows for a job of this length */
export async function freeDays(db: Db, state: CalendarState, query: FreeQuery): Promise<FreeDay[]> {
  return freeTimes(await engineInput(db, state, query))
}

/**
 * T-228: the one live look at Google, asked when a booking is confirmed or moved, BESIDE the engine's
 * own reads (so it adds nothing when Google answers as fast as the database). It spans the day the
 * window starts on and, for a job of days, the days after; `check` then answers for the exact time.
 * Fails open (cache.ts).
 */
function liveCheck(db: Db, state: CalendarState, startIso: string, needed: TimeNeeded) {
  const from = Date.parse(startIso)
  if (!Number.isFinite(from)) return Promise.resolve({ check: () => false })
  const span = needed.kind === 'days' ? (needed.days * 2 + 4) * 86_400_000 : 86_400_000
  return liveGoogleClash(db, state.tenantId, state.timeZone, from, from + span)
}

/** T-228: after a booking change, write it to the business's Google calendar: after the response, never awaited */
function toGoogle(db: Db, tenantId: string, bookingId: string): void {
  afterResponse(import('./google/sync').then((m) => m.syncThenRefresh(db, tenantId, bookingId)))
}

export type BookFailure = 'taken' | 'not_acceptable' | 'not_found' | 'failed'

export interface BookRequest {
  kind: BookingKind
  source: BookingSource
  /** The window as picked; it is found again in what is free, never trusted */
  window: { start: string; end: string }
  needed: TimeNeeded
  quoteId?: string | null
  contact?: { name?: string | null; email?: string | null; phone?: string | null; address?: string | null; note?: string | null }
  /** Accept the quote in the same step: the acceptance details to store, and the status the quote was read at */
  accept?: { details: unknown; expectedStatus: string }
  now?: Date
  forBusiness?: boolean
}

function dayBounds(state: CalendarState, startIso: string): { start: string; end: string } {
  const date = wallClock(Date.parse(startIso), state.timeZone).date
  return { start: new Date(zonedToUtc(date, 0, state.timeZone)).toISOString(), end: new Date(zonedToUtc(addDays(date, 1), 0, state.timeZone)).toISOString() }
}

/**
 * Book a time. The window is found again in the engine's answer (so the busy time is ours, not the
 * caller's), then the database books it in one step, with the acceptance when asked for.
 */
export async function bookTime(db: Db, state: CalendarState, request: BookRequest): Promise<{ ok: true; bookingId: string; acceptedAt: string; window: FreeWindow } | { ok: false; code: BookFailure }> {
  const [input, google] = await Promise.all([engineInput(db, state, { needed: request.needed, now: request.now, forBusiness: request.forBusiness }), liveCheck(db, state, request.window.start, request.needed)])
  const window = findFreeWindow(input, request.window)
  if (!window) return { ok: false, code: 'taken' }
  if (google.check(Date.parse(window.start), Date.parse(window.busyUntil))) return { ok: false, code: 'taken' }
  const day = dayBounds(state, window.start)
  const { data, error } = await db.rpc('calendar_book', {
    p_tenant_id: state.tenantId,
    p_quote_id: request.quoteId ?? null,
    p_kind: request.kind,
    p_source: request.source,
    p_window_start: window.start,
    p_window_end: window.end,
    p_busy_until: window.busyUntil,
    p_gap_minutes: state.availability.gapMinutes,
    p_max_per_day: state.availability.maxPerDay,
    p_day_start: day.start,
    p_day_end: day.end,
    p_time_needed: timeNeededKey(request.needed),
    p_contact: request.contact ?? {},
    p_accept: request.accept?.details ?? null,
    p_expected_status: request.accept?.expectedStatus ?? null,
  })
  if (error) throw new Error(`calendar_book: ${error.message}`)
  const answer = data as { ok?: boolean; code?: string; booking_id?: string; accepted_at?: string } | null
  if (answer?.ok === true && answer.booking_id) {
    toGoogle(db, state.tenantId, answer.booking_id)
    return { ok: true, bookingId: answer.booking_id, acceptedAt: new Date(answer.accepted_at ?? Date.now()).toISOString(), window }
  }
  return { ok: false, code: answer?.code === 'not_acceptable' ? 'not_acceptable' : answer?.code === 'taken' ? 'taken' : 'failed' }
}

/** Block time: a date and hours, or whole days. Exactly what the business typed; refused when a booking is in it. */
export async function blockTime(db: Db, state: CalendarState, block: { start: string; end: string; note?: string | null }): Promise<{ ok: true; bookingId: string } | { ok: false; code: BookFailure }> {
  const { data, error } = await db.rpc('calendar_book', {
    p_tenant_id: state.tenantId,
    p_quote_id: null,
    p_kind: 'block',
    p_source: 'business',
    p_window_start: block.start,
    p_window_end: block.end,
    p_busy_until: block.end,
    p_gap_minutes: 0,
    p_max_per_day: null,
    p_day_start: block.start,
    p_day_end: block.end,
    p_time_needed: null,
    p_contact: { note: block.note ?? null },
    p_accept: null,
    p_expected_status: null,
  })
  if (error) throw new Error(`calendar_book: ${error.message}`)
  const answer = data as { ok?: boolean; code?: string; booking_id?: string } | null
  if (answer?.ok === true && answer.booking_id) return { ok: true, bookingId: answer.booking_id }
  return { ok: false, code: answer?.code === 'taken' ? 'taken' : 'failed' }
}

/** Move a booking to another free window, by the same rules */
export async function moveBooking(
  db: Db,
  state: CalendarState,
  booking: Pick<BookingRow, 'id' | 'time_needed'>,
  target: { start: string; end: string },
  options: { now?: Date; forBusiness?: boolean } = {}
): Promise<{ ok: true; window: FreeWindow; changeCount: number } | { ok: false; code: BookFailure }> {
  const needed = parseTimeNeeded(booking.time_needed) ?? quoteTimeNeeded(null, [])
  const [input, google] = await Promise.all([engineInput(db, state, { needed, now: options.now, forBusiness: options.forBusiness, ignoreBookingId: booking.id }), liveCheck(db, state, target.start, needed)])
  const window = findFreeWindow(input, target)
  if (!window) return { ok: false, code: 'taken' }
  if (google.check(Date.parse(window.start), Date.parse(window.busyUntil))) return { ok: false, code: 'taken' }
  const day = dayBounds(state, window.start)
  const { data, error } = await db.rpc('calendar_move', {
    p_tenant_id: state.tenantId,
    p_booking_id: booking.id,
    p_window_start: window.start,
    p_window_end: window.end,
    p_busy_until: window.busyUntil,
    p_gap_minutes: state.availability.gapMinutes,
    p_max_per_day: state.availability.maxPerDay,
    p_day_start: day.start,
    p_day_end: day.end,
  })
  if (error) throw new Error(`calendar_move: ${error.message}`)
  const answer = data as { ok?: boolean; code?: string; change_count?: number } | null
  if (answer?.ok === true) {
    toGoogle(db, state.tenantId, booking.id)
    return { ok: true, window, changeCount: answer.change_count ?? 0 }
  }
  return { ok: false, code: answer?.code === 'not_found' ? 'not_found' : answer?.code === 'taken' ? 'taken' : 'failed' }
}

export async function cancelBooking(db: Db, tenantId: string, bookingId: string, by: 'customer' | 'business'): Promise<{ ok: true; changeCount: number } | { ok: false; code: BookFailure }> {
  const { data, error } = await db.rpc('calendar_cancel', { p_tenant_id: tenantId, p_booking_id: bookingId, p_by: by })
  if (error) throw new Error(`calendar_cancel: ${error.message}`)
  const answer = data as { ok?: boolean; code?: string; change_count?: number } | null
  if (answer?.ok === true) {
    toGoogle(db, tenantId, bookingId)
    return { ok: true, changeCount: answer.change_count ?? 0 }
  }
  return { ok: false, code: answer?.code === 'not_found' ? 'not_found' : 'failed' }
}

/** A quote's live booking, if it has one */
export async function bookingOfQuote(db: Db, tenantId: string, quoteId: string): Promise<BookingRow | null> {
  const { data } = await db.from('bookings').select(BOOKING_COLUMNS).eq('tenant_id', tenantId).eq('quote_id', quoteId).eq('status', 'booked').maybeSingle()
  return (data as BookingRow | null) ?? null
}

export async function bookingById(db: Db, tenantId: string, bookingId: string): Promise<BookingRow | null> {
  const { data } = await db.from('bookings').select(BOOKING_COLUMNS).eq('tenant_id', tenantId).eq('id', bookingId).maybeSingle()
  return (data as BookingRow | null) ?? null
}

/**
 * May the customer still change or cancel? Up to the business's cut-off before the arrival window.
 * Pure.
 */
export function customerCanChange(booking: Pick<BookingRow, 'window_start' | 'status'>, cutoffHours: number, now: Date = new Date()): boolean {
  return booking.status === 'booked' && Date.parse(booking.window_start) - now.getTime() > cutoffHours * 3_600_000
}
