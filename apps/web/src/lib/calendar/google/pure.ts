/**
 * T-228: Google Calendar, the pure part. No network, no database: every rule here is a unit test.
 *
 * - Which Google events make a business busy: not cancelled, not marked "free" (transparent), and
 *   not one of Qolumns' own (those carry the booking's id in a private property; the booking itself is
 *   already busy time in the engine, with its travel gap).
 * - What a Qolumns booking looks like in Google.
 * - Whether a booking's Google event was deleted or moved by the business in Google.
 */
import type { Busy } from '../free-times'

/** The private property on every event Qolumns writes */
export const OWN_PROPERTY = 'qolumnsBookingId'

/** The least Google gives: read and write events, and list the calendars (to pick from) */
export const GOOGLE_SCOPES = ['https://www.googleapis.com/auth/calendar.calendarlist.readonly', 'https://www.googleapis.com/auth/calendar.events'] as const

/** How far the busy-times cache looks: from a day ago to this many days ahead (the longest a customer can book, 12 weeks, and a long job's run) */
export const CACHE_DAYS_BACK = 1
export const CACHE_DAYS_AHEAD = 105
/** The worker's timer refreshes every 5 minutes; a cache older than this is still used (Google may be down), never ignored */
export const REFRESH_MINUTES = 5

export interface GoogleEvent {
  id?: string
  status?: string
  summary?: string
  transparency?: string
  start?: { dateTime?: string; date?: string; timeZone?: string }
  end?: { dateTime?: string; date?: string; timeZone?: string }
  extendedProperties?: { private?: Record<string, string> }
}

/** One cached busy time: start and end in ms, and the title only when the business chose to see titles */
export interface CachedBusy {
  s: number
  e: number
  t?: string
}

/** An all-day event's date as an instant: midnight in the business's zone */
type DateToMs = (date: string) => number

function edge(point: GoogleEvent['start'], dateToMs: DateToMs): number | null {
  if (!point) return null
  if (point.dateTime) {
    const ms = Date.parse(point.dateTime)
    return Number.isFinite(ms) ? ms : null
  }
  if (point.date && /^\d{4}-\d{2}-\d{2}$/.test(point.date)) return dateToMs(point.date)
  return null
}

export function ownBookingId(event: GoogleEvent): string | null {
  const id = event.extendedProperties?.private?.[OWN_PROPERTY]
  return typeof id === 'string' && id.length > 0 ? id : null
}

/** The events that make the business busy, as cached spans (Qolumns' own left out) */
export function busyFromEvents(events: readonly GoogleEvent[], dateToMs: DateToMs, withTitles: boolean): CachedBusy[] {
  const out: CachedBusy[] = []
  for (const event of events) {
    if (event.status === 'cancelled' || event.transparency === 'transparent' || ownBookingId(event)) continue
    const s = edge(event.start, dateToMs)
    const e = edge(event.end, dateToMs)
    if (s === null || e === null || e <= s) continue
    out.push(withTitles && event.summary ? { s, e, t: event.summary.slice(0, 80) } : { s, e })
  }
  return out.sort((a, b) => a.s - b.s)
}

/** The cache as the free-times engine reads it: exact time, no travel gap, never counted as a booking */
export function cacheToBusy(cache: unknown): Busy[] {
  if (!Array.isArray(cache)) return []
  const out: Busy[] = []
  for (const item of cache as Array<Partial<CachedBusy>>) {
    if (typeof item?.s === 'number' && typeof item.e === 'number' && item.e > item.s) out.push({ start: item.s, end: item.e, block: true })
  }
  return out
}

/** Does anything in these spans overlap this time? */
export function clashes(spans: readonly { s: number; e: number }[], start: number, end: number): boolean {
  return spans.some((x) => x.s < end && x.e > start)
}

export interface BookingForGoogle {
  id: string
  start: string
  end: string
  customerName: string | null
  serviceName: string | null
  phone: string | null
  address: string | null
  note: string | null
  window: string
  quoteUrl: string | null
}

/** A Qolumns booking as a Google event */
export function eventForBooking(b: BookingForGoogle, productName: string): GoogleEvent & { description: string; location?: string } {
  const summary = [b.customerName, b.serviceName].filter(Boolean).join(': ') || 'Booking'
  const description = [
    b.customerName ? `Customer: ${b.customerName}` : '',
    b.phone ? `Phone: ${b.phone}` : '',
    b.address ? `Address: ${b.address}` : '',
    b.serviceName ? `Job: ${b.serviceName}` : '',
    b.note ? `About: ${b.note}` : '',
    `Arriving: ${b.window}`,
    b.quoteUrl ? `Quote: ${b.quoteUrl}` : '',
    '',
    `Booked through ${productName}. To change or cancel it, use ${productName}: the customer is told.`,
  ]
    .filter((line, i, all) => line !== '' || (i > 0 && all[i - 1] !== ''))
    .join('\n')
  return {
    summary,
    description,
    ...(b.address && { location: b.address }),
    start: { dateTime: new Date(b.start).toISOString() },
    end: { dateTime: new Date(b.end).toISOString() },
    extendedProperties: { private: { [OWN_PROPERTY]: b.id } },
  }
}

/**
 * Has the business deleted or moved this booking's event in Google? `found` is the event as Google
 * has it now (null: gone). Pure.
 */
export function flagFor(booking: { start: string; end: string }, found: GoogleEvent | null, dateToMs: DateToMs): 'deleted' | 'moved' | null {
  if (!found || found.status === 'cancelled') return 'deleted'
  const s = edge(found.start, dateToMs)
  const e = edge(found.end, dateToMs)
  if (s === null || e === null) return null
  return s === Date.parse(booking.start) && e === Date.parse(booking.end) ? null : 'moved'
}

/** A calendar from Google's list, as stored and shown */
export interface CalendarChoice {
  id: string
  name: string
  primary: boolean
  /** the business may only read it (it cannot be written to) */
  readOnly: boolean
}

export function calendarChoices(items: unknown): CalendarChoice[] {
  if (!Array.isArray(items)) return []
  return (items as Array<{ id?: string; summary?: string; summaryOverride?: string; primary?: boolean; accessRole?: string }>)
    .filter((c) => typeof c.id === 'string')
    .map((c) => ({ id: c.id!, name: c.summaryOverride || c.summary || c.id!, primary: c.primary === true, readOnly: c.accessRole !== 'owner' && c.accessRole !== 'writer' }))
    .sort((a, b) => Number(b.primary) - Number(a.primary) || a.name.localeCompare(b.name))
}

/** The ids kept from what the business picked: only calendars Google listed. Picking none keeps the main one. */
export function cleanPicks(choices: readonly CalendarChoice[], busy: unknown, write: unknown): { busy: string[]; write: string } {
  const known = new Set(choices.map((c) => c.id))
  const primary = choices.find((c) => c.primary)?.id ?? 'primary'
  const picked = Array.isArray(busy) ? Array.from(new Set(busy.filter((id): id is string => typeof id === 'string' && known.has(id)))) : []
  const writable = choices.filter((c) => !c.readOnly).map((c) => c.id)
  return { busy: picked.length > 0 ? picked.slice(0, 20) : [primary], write: typeof write === 'string' && writable.includes(write) ? write : primary }
}
