/**
 * T-213: the free-times engine. ONE engine, pure, for the estimate page, the portal and (T-214)
 * the call assistant, so a time offered in one place can never clash with one picked in another.
 *
 * In: a business's availability and time zone, the time a job needs, what is already booked or
 * blocked, and now. Out: days with their free arrival windows.
 *
 * A window is free when the whole job fits:
 *   - inside that day's working hours, and not on a day off;
 *   - after the notice the business needs, and inside how far ahead it takes bookings;
 *   - clear of every booking (with the travel gap kept free on both sides of it) and of every
 *     blocked time (exactly as the business typed it, no gap);
 *   - on a day that is still under the business's "most bookings in a day".
 * A job under a day ends the same working day. A job of N days takes N working days in a row
 * (days the business is closed every week are stepped over; a day off or anything booked stops the
 * run) and arrives in the first window of the first day.
 *
 * Busy time for a booking is the window's start plus the time needed, and never shorter than the
 * window itself.
 *
 * Windows start on a 30-minute grid counted from opening time and are laid end to end, so an empty
 * day reads 8 to 10, 10 to 12, 12 to 2. After a booking the next windows start where the gap ends.
 * Every instant is UTC; days and hours are the business's own (zone.ts), right across a
 * daylight-saving change.
 */
import type { TimeNeeded } from '@qolumns/shared'
import { CALENDAR, type Availability } from './availability'
import { addDays, wallClock, weekdayOf, zonedToUtc, type CivilDate } from './zone'

const MINUTE = 60_000

/** Something already in the calendar. `block` is time the business blocked; anything else is a booking. */
export interface Busy {
  /** UTC milliseconds */
  start: number
  end: number
  block: boolean
}

export interface FreeWindow {
  /** ISO instants (UTC) */
  start: string
  end: string
  /** The job's busy time ends here */
  busyUntil: string
}

export interface FreeDay {
  date: CivilDate
  windows: FreeWindow[]
}

export interface FreeTimesInput {
  availability: Availability
  timeZone: string
  needed: TimeNeeded
  busy: readonly Busy[]
  now: Date
  /** First and last civil day wanted. Default: today to the end of the booking horizon. */
  from?: CivilDate
  to?: CivilDate
  /**
   * The business itself is placing or moving a booking (the portal): it needs no notice from
   * itself and may look further ahead than its customers can.
   */
  forBusiness?: boolean
}

interface Span {
  a: number
  b: number
}

/** The earliest instant a booking may start: now plus the notice */
export function earliestStart(availability: Availability, timeZone: string, now: Date, forBusiness = false): number {
  if (forBusiness) return now.getTime()
  const notice = CALENDAR.notices.find((n) => n.key === availability.notice)
  if (!notice || notice.minutes === null) return zonedToUtc(addDays(wallClock(now.getTime(), timeZone).date, 1), 0, timeZone)
  return now.getTime() + notice.minutes * MINUTE
}

/** The last civil day a booking may start on */
export function horizonDate(availability: Availability, timeZone: string, now: Date, forBusiness = false): CivilDate {
  const weeks = forBusiness ? Math.max(availability.horizonWeeks, CALENDAR.businessHorizonWeeks) : availability.horizonWeeks
  return addDays(wallClock(now.getTime(), timeZone).date, weeks * 7)
}

function isDayOff(availability: Availability, date: CivilDate): boolean {
  return availability.daysOff.some((d) => date >= d.from && date <= d.to)
}

/** A day's working hours as instants; null on a day the business does not work */
export function workingHours(availability: Availability, timeZone: string, date: CivilDate): Span | null {
  const hours = availability.week[weekdayOf(date)]
  if (!hours || !hours.open || hours.end <= hours.start || isDayOff(availability, date)) return null
  return { a: zonedToUtc(date, hours.start, timeZone), b: zonedToUtc(date, hours.end, timeZone) }
}

/** `spans` with `cut` taken out */
function subtract(spans: Span[], cut: Span): Span[] {
  const out: Span[] = []
  for (const s of spans) {
    if (cut.b <= s.a || cut.a >= s.b) out.push(s)
    else {
      if (cut.a > s.a) out.push({ a: s.a, b: cut.a })
      if (cut.b < s.b) out.push({ a: cut.b, b: s.b })
    }
  }
  return out
}

/** What is free inside a day's working hours */
function freeSpans(hours: Span, busy: readonly Busy[], gapMs: number): Span[] {
  let spans: Span[] = [hours]
  for (const b of busy) spans = subtract(spans, b.block ? { a: b.start, b: b.end } : { a: b.start - gapMs, b: b.end + gapMs })
  return spans
}

/** Bookings (not blocked time) touching a civil day */
function bookingsOn(busy: readonly Busy[], timeZone: string, date: CivilDate): number {
  const a = zonedToUtc(date, 0, timeZone)
  const b = zonedToUtc(addDays(date, 1), 0, timeZone)
  return busy.filter((x) => !x.block && x.start < b && x.end > a).length
}

const iso = (ms: number) => new Date(ms).toISOString()

function windowsUnderADay(input: FreeTimesInput, date: CivilDate, minutes: number, earliest: number): FreeWindow[] {
  const { availability, timeZone, busy } = input
  const hours = workingHours(availability, timeZone, date)
  if (!hours) return []
  if (availability.maxPerDay !== null && bookingsOn(busy, timeZone, date) >= availability.maxPerDay) return []
  const step = CALENDAR.stepMinutes * MINUTE
  const need = minutes * MINUTE
  // the grid is counted from opening time
  const onGrid = (t: number) => hours.a + Math.ceil(Math.max(0, t - hours.a) / step) * step
  const spans = freeSpans(hours, busy, availability.gapMinutes * MINUTE)
    .map((s) => ({ a: onGrid(Math.max(s.a, earliest)), b: s.b }))
    .filter((s) => s.b > s.a)
  const out: FreeWindow[] = []
  const kind = CALENDAR.windows.find((w) => w.key === availability.window) ?? CALENDAR.windows[1]
  if (kind.minutes !== null) {
    const length = kind.minutes * MINUTE
    const busyFor = Math.max(length, need)
    for (const s of spans) {
      for (let t = s.a; t + busyFor <= s.b; t += length) out.push({ start: iso(t), end: iso(t + length), busyUntil: iso(t + busyFor) })
    }
    return out
  }
  // morning and afternoon: the free part of each half, when enough of it is left and the job fits
  const noon = zonedToUtc(date, CALENDAR.noonMinutes, timeZone)
  const halves: Span[] = []
  if (hours.a < noon) halves.push({ a: hours.a, b: Math.min(noon, hours.b) })
  if (hours.b > noon) halves.push({ a: Math.max(noon, hours.a), b: hours.b })
  for (const half of halves) {
    for (const s of spans) {
      const a = Math.max(half.a, s.a)
      const b = Math.min(half.b, s.b)
      if (b - a < CALENDAR.shortestHalfDayMinutes * MINUTE || a + need > s.b) continue
      out.push({ start: iso(a), end: iso(b), busyUntil: iso(Math.max(b, a + need)) })
      break
    }
  }
  return out
}

/** The first arrival window of a day, with nothing else looked at */
function firstWindow(availability: Availability, timeZone: string, date: CivilDate, hours: Span): Span {
  const kind = CALENDAR.windows.find((w) => w.key === availability.window) ?? CALENDAR.windows[1]
  if (kind.minutes !== null) return { a: hours.a, b: Math.min(hours.b, hours.a + kind.minutes * MINUTE) }
  const noon = zonedToUtc(date, CALENDAR.noonMinutes, timeZone)
  return { a: hours.a, b: hours.a < noon ? Math.min(noon, hours.b) : hours.b }
}

function windowForDays(input: FreeTimesInput, date: CivilDate, days: number, earliest: number): FreeWindow[] {
  const { availability, timeZone, busy } = input
  const gapMs = availability.gapMinutes * MINUTE
  const clear = (day: CivilDate): Span | null => {
    const hours = workingHours(availability, timeZone, day)
    if (!hours) return null
    const spans = freeSpans(hours, busy, gapMs)
    if (spans.length !== 1 || spans[0]!.a !== hours.a || spans[0]!.b !== hours.b) return null
    if (availability.maxPerDay !== null && bookingsOn(busy, timeZone, day) >= availability.maxPerDay) return null
    return hours
  }
  const first = clear(date)
  if (!first || first.a < earliest) return []
  let last = first
  let day = date
  for (let found = 1; found < days; ) {
    day = addDays(day, 1)
    const weekly = availability.week[weekdayOf(day)]
    // closed every week (a weekend): the run steps over it
    if (!weekly || !weekly.open) {
      if (!availability.week.some((d) => d.open)) return []
      continue
    }
    const hours = clear(day)
    // a day off, or something booked: the run stops, so the job does not start on `date`
    if (!hours) return []
    last = hours
    found++
  }
  const window = firstWindow(availability, timeZone, date, first)
  return [{ start: iso(window.a), end: iso(window.b), busyUntil: iso(last.b) }]
}

/** The free arrival windows of one civil day */
export function freeWindowsOn(input: FreeTimesInput, date: CivilDate): FreeWindow[] {
  const { availability, timeZone, needed, now } = input
  if (needed.kind === 'longer') return []
  if (date > horizonDate(availability, timeZone, now, input.forBusiness)) return []
  const earliest = earliestStart(availability, timeZone, now, input.forBusiness)
  return needed.kind === 'days' ? windowForDays(input, date, needed.days, earliest) : windowsUnderADay(input, date, needed.minutes, earliest)
}

/** Days with their free arrival windows, soonest first. Days with none are left out. */
export function freeTimes(input: FreeTimesInput): FreeDay[] {
  const { availability, timeZone, now } = input
  const today = wallClock(now.getTime(), timeZone).date
  const horizon = horizonDate(availability, timeZone, now, input.forBusiness)
  const from = input.from && input.from > today ? input.from : today
  const to = input.to && input.to < horizon ? input.to : horizon
  const out: FreeDay[] = []
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const windows = freeWindowsOn(input, date)
    if (windows.length > 0) out.push({ date, windows })
  }
  return out
}

/**
 * Is this exact window free right now? The server never trusts a window as sent: it finds it again
 * in what the engine offers that day, and takes the busy time from there.
 */
export function findFreeWindow(input: FreeTimesInput, window: { start: string; end: string }): FreeWindow | null {
  const start = Date.parse(window.start)
  const end = Date.parse(window.end)
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null
  const date = wallClock(start, input.timeZone).date
  return freeWindowsOn(input, date).find((w) => Date.parse(w.start) === start && Date.parse(w.end) === end) ?? null
}

/** The soonest few windows across the days, for the picker's large choices */
export function soonestWindows(days: readonly FreeDay[], count: number = CALENDAR.soonest): FreeWindow[] {
  const out: FreeWindow[] = []
  for (const day of days) {
    for (const w of day.windows) {
      if (out.length >= count) return out
      out.push(w)
    }
  }
  return out
}
