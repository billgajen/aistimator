/**
 * T-228: keeping Qolumns and a business's Google Calendar in step. Server only.
 *
 * - connect / disconnect (disconnect revokes the token at Google and deletes the row);
 * - `refreshGoogle`: the worker's timer (every 5 minutes) and every booking change. It reads the
 *   chosen calendars, stores the busy-times cache, writes any booking Google does not have yet (or
 *   has at an older version), removes the events of cancelled bookings, and flags a booking whose
 *   event the business deleted or moved in Google. A booking is NEVER cancelled or moved because of
 *   Google: the flag asks the business.
 * - `syncBooking`: one booking written to Google (new, moved, cancelled).
 *
 * Every Google failure here is caught and logged by name only; the booking itself never depends on it.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { PRODUCT_NAME } from '@qolumns/shared'
import { BOOKING_COLUMNS, loadCalendar, type BookingRow, type CalendarState } from '../store'
import { withQuotes } from '../portal'
import { zonedToUtc } from '../zone'
import { GoogleError, deleteEvent, exchangeCode, getEvent, insertEvent, listCalendars, listEvents, patchEvent, revoke } from './api'
import { accessToken, loadGoogle, markReconnect, type GoogleRow } from './cache'
import { openToken, sealToken } from './crypto'
import { CACHE_DAYS_AHEAD, CACHE_DAYS_BACK, busyFromEvents, calendarChoices, eventForBooking, flagFor, ownBookingId, type GoogleEvent } from './pure'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

const DAY = 86_400_000
/** Bookings written per refresh (the rest go at the next one) */
const WRITES_PER_REFRESH = 25

const why = (error: unknown) => (error instanceof GoogleError ? error.message : error instanceof Error ? error.name : 'unknown error')

/** Finish connecting: the code Google sent back becomes a stored (encrypted) connection */
export async function connectGoogle(db: Db, tenantId: string, code: string): Promise<void> {
  const answer = await exchangeCode(code)
  if (!answer.refresh_token) throw new GoogleError(400, 'no_refresh_token')
  const choices = calendarChoices(await listCalendars(answer.access_token))
  const primary = choices.find((c) => c.primary)?.id ?? 'primary'
  const existing = await loadGoogle(db, tenantId)
  const keep = (ids: string[] | undefined) => (ids ?? []).filter((id) => choices.some((c) => c.id === id))
  const busyIds = keep(existing?.busy_calendar_ids)
  const writeId = keep(existing ? [existing.write_calendar_id] : [])[0]
  const row = {
    tenant_id: tenantId,
    account: primary === 'primary' ? null : primary,
    refresh_token_enc: sealToken(answer.refresh_token),
    access_token_enc: sealToken(answer.access_token),
    access_expires_at: new Date(Date.now() + (answer.expires_in ?? 3600) * 1000).toISOString(),
    status: 'ok',
    // connecting again keeps what the business picked before, where those calendars still exist
    busy_calendar_ids: busyIds.length > 0 ? busyIds : [primary],
    write_calendar_id: writeId ?? primary,
    calendars_json: choices,
    busy_json: [],
    connected_at: new Date().toISOString(),
  }
  const { error } = await db.from('calendar_google').upsert(row, { onConflict: 'tenant_id' })
  if (error) throw new Error(`calendar_google: ${error.message}`)
}

/** Disconnect: revoke at Google, delete the row. Events already written stay in the business's calendar. */
export async function disconnectGoogle(db: Db, tenantId: string): Promise<void> {
  const row = await loadGoogle(db, tenantId)
  if (!row) return
  const token = openToken(row.refresh_token_enc)
  if (token) await revoke(token)
  await db.from('calendar_google').delete().eq('tenant_id', tenantId)
  await db.from('bookings').update({ google_flag: null, google_flag_at: null }).eq('tenant_id', tenantId).not('google_flag', 'is', null)
}

async function writeOne(db: Db, state: CalendarState, row: GoogleRow, token: string, booking: BookingRow & GoogleCols): Promise<void> {
  // a cancelled booking: its event goes
  if (booking.status !== 'booked') {
    if (booking.google_event_id) await deleteEvent(token, booking.google_calendar_id ?? row.write_calendar_id, booking.google_event_id)
    await db.from('bookings').update({ google_event_id: null, google_calendar_id: null, google_flag: null, google_flag_at: null, google_synced_change: booking.change_count, google_synced_at: new Date().toISOString() }).eq('id', booking.id).eq('tenant_id', state.tenantId)
    return
  }
  const [line] = await withQuotes(db, state, [booking])
  if (!line) return
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/+$/, '')
  const event = eventForBooking(
    { id: booking.id, start: line.start, end: line.busyUntil, customerName: line.customerName, serviceName: line.serviceName, phone: line.phone, address: line.address, note: line.quoteId ? null : line.note, window: `${line.day}, ${line.window}`, quoteUrl: line.quoteId ? `${appUrl}/app/quotes/${line.quoteId}` : null },
    PRODUCT_NAME
  )
  let written: GoogleEvent | null = null
  let calendarId = booking.google_calendar_id ?? row.write_calendar_id
  if (booking.google_event_id) written = await patchEvent(token, calendarId, booking.google_event_id, event)
  // new, or gone from Google since: written (again) where bookings go now
  if (!written) {
    calendarId = row.write_calendar_id
    written = await insertEvent(token, calendarId, event)
  }
  await db
    .from('bookings')
    .update({ google_event_id: written?.id ?? null, google_calendar_id: calendarId, google_flag: null, google_flag_at: null, google_synced_change: booking.change_count, google_synced_at: new Date().toISOString() })
    .eq('id', booking.id)
    .eq('tenant_id', state.tenantId)
}

interface GoogleCols {
  google_event_id: string | null
  google_calendar_id: string | null
  google_flag: 'deleted' | 'moved' | null
  google_synced_change: number | null
}
const COLUMNS = `${BOOKING_COLUMNS}, google_event_id, google_calendar_id, google_synced_change`

/** One booking written to Google after Qolumns changed it (booked, moved, cancelled). Never throws. */
export async function syncBooking(db: Db, tenantId: string, bookingId: string): Promise<void> {
  try {
    const row = await loadGoogle(db, tenantId)
    if (!row || row.status !== 'ok') return
    const state = await loadCalendar(db, tenantId)
    if (!state) return
    const { data } = await db.from('bookings').select(COLUMNS).eq('tenant_id', tenantId).eq('id', bookingId).maybeSingle()
    const booking = data as (BookingRow & GoogleCols) | null
    if (!booking || booking.kind === 'block') return
    const token = await accessToken(db, row)
    if (!token) return
    await writeOne(db, state, row, token, booking)
  } catch (error) {
    if (error instanceof GoogleError && error.status === 401) await markReconnect(db, tenantId)
    console.warn('[Calendar] booking not written to Google:', why(error))
  }
}

/**
 * After a booking change: write it to Google, then refresh the cache. store.ts runs this after the
 * response (afterResponse), so no caller (Murph above all) waits for Google.
 */
export async function syncThenRefresh(db: Db, tenantId: string, bookingId: string): Promise<void> {
  const row = await loadGoogle(db, tenantId)
  if (!row || row.status !== 'ok') return
  await syncBooking(db, tenantId, bookingId)
  await refreshGoogle(db, tenantId)
}

export interface RefreshResult {
  ok: boolean
  busy: number
  written: number
  flagged: number
}

/** The refresh, for one business. Never throws. */
export async function refreshGoogle(db: Db, tenantId: string, now: Date = new Date()): Promise<RefreshResult> {
  const result: RefreshResult = { ok: false, busy: 0, written: 0, flagged: 0 }
  try {
    const row = await loadGoogle(db, tenantId)
    if (!row || row.status !== 'ok') return result
    const state = await loadCalendar(db, tenantId)
    if (!state) return result
    const token = await accessToken(db, row)
    if (!token) return result
    const dateToMs = (date: string) => zonedToUtc(date, 0, state.timeZone)
    const from = now.getTime() - CACHE_DAYS_BACK * DAY
    const to = now.getTime() + CACHE_DAYS_AHEAD * DAY

    // the bookings that have, or should have, an event in Google
    const { data } = await db.from('bookings').select(COLUMNS).eq('tenant_id', tenantId).neq('kind', 'block').gt('busy_until', now.toISOString()).order('window_start').limit(500)
    const upcoming = (data ?? []) as Array<BookingRow & GoogleCols>
    const calendars = Array.from(new Set([...row.busy_calendar_ids, row.write_calendar_id, ...upcoming.map((b) => b.google_calendar_id).filter((id): id is string => !!id)]))
    const lists = new Map<string, GoogleEvent[]>()
    await Promise.all(calendars.map(async (id) => lists.set(id, await listEvents(token, id, from, to))))

    // 1. the busy-times cache: the busy calendars' events, Qolumns' own left out
    const busy = busyFromEvents(row.busy_calendar_ids.flatMap((id) => lists.get(id) ?? []), dateToMs, row.show_titles)
    result.busy = busy.length

    // 2. bookings Google does not have yet, or has an older version of; cancelled bookings' events removed
    const due = upcoming.filter((b) => (b.status === 'booked' ? !b.google_flag && (!b.google_event_id || b.google_synced_change !== b.change_count) : Boolean(b.google_event_id)))
    for (const booking of due.slice(0, WRITES_PER_REFRESH)) {
      await writeOne(db, state, row, token, booking)
      result.written++
    }

    // 3. deleted or moved in Google: flagged, never cancelled
    const own = new Map<string, GoogleEvent>()
    for (const events of Array.from(lists.values())) for (const e of events) {
      const id = ownBookingId(e)
      if (id && e.status !== 'cancelled') own.set(id, e)
    }
    const written = new Set(due.slice(0, WRITES_PER_REFRESH).map((b) => b.id))
    for (const b of upcoming) {
      if (b.status !== 'booked' || !b.google_event_id || written.has(b.id) || Date.parse(b.window_start) > to) continue
      let found: GoogleEvent | null = own.get(b.id) ?? null
      // not in the list: gone, or moved out of the window looked at
      if (!found) found = await getEvent(token, b.google_calendar_id ?? row.write_calendar_id, b.google_event_id)
      const flag = flagFor({ start: b.window_start, end: b.busy_until }, found, dateToMs)
      if (flag !== b.google_flag) {
        await db.from('bookings').update({ google_flag: flag, google_flag_at: flag ? now.toISOString() : null }).eq('id', b.id).eq('tenant_id', tenantId)
        if (flag) result.flagged++
      }
    }

    await db.from('calendar_google').update({ busy_json: busy, busy_from: new Date(from).toISOString(), busy_to: new Date(to).toISOString(), refreshed_at: now.toISOString() }).eq('tenant_id', tenantId)
    result.ok = true
    return result
  } catch (error) {
    if (error instanceof GoogleError && error.status === 401) await markReconnect(db, tenantId)
    console.warn('[Calendar] Google refresh failed:', why(error))
    return result
  }
}

/** The worker's timer: every connected business, a few at a time. Counts only. */
export async function refreshAll(db: Db, budgetMs = 50_000): Promise<{ businesses: number; ok: number; flagged: number }> {
  const started = Date.now()
  const { data } = await db.from('calendar_google').select('tenant_id').eq('status', 'ok').order('refreshed_at', { ascending: true, nullsFirst: true }).limit(200)
  const ids = ((data ?? []) as Array<{ tenant_id: string }>).map((r) => r.tenant_id)
  const out = { businesses: ids.length, ok: 0, flagged: 0 }
  for (let i = 0; i < ids.length && Date.now() - started < budgetMs; i += 5) {
    const done = await Promise.all(ids.slice(i, i + 5).map((id) => refreshGoogle(db, id)))
    for (const r of done) {
      if (r.ok) out.ok++
      out.flagged += r.flagged
    }
  }
  return out
}

/** The business's choices, saved; the calendar list refreshed from Google when it answers */
export async function saveGoogleChoices(db: Db, tenantId: string, choices: { busy: string[]; write: string; showTitles: boolean }): Promise<void> {
  const { error } = await db.from('calendar_google').update({ busy_calendar_ids: choices.busy, write_calendar_id: choices.write, show_titles: choices.showTitles }).eq('tenant_id', tenantId)
  if (error) throw new Error(`calendar_google: ${error.message}`)
}

/** The calendar list again from Google (the settings page asks when it opens). Never throws. */
export async function refreshCalendarList(db: Db, row: GoogleRow): Promise<void> {
  try {
    const token = await accessToken(db, row)
    if (!token) return
    const choices = calendarChoices(await listCalendars(token))
    if (choices.length > 0) {
      await db.from('calendar_google').update({ calendars_json: choices }).eq('tenant_id', row.tenant_id)
      row.calendars_json = choices
    }
  } catch (error) {
    console.warn('[Calendar] Google calendar list not read:', why(error))
  }
}
