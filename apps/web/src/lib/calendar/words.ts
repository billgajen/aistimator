/**
 * T-213: how a booked time is said. One place, so the estimate page, the emails, the portal and
 * the invite all say a time the same way: in the business's time zone and its region's date order.
 * "Tuesday 3 December, arriving 8 to 10 am, about 2 hours". Pure and client-safe.
 */
import { timeNeededLabel, type TimeNeeded } from '@qolumns/shared'
import { wallClock, splitDate, type CivilDate } from './zone'

/** "8", "10:30" and its half of the day */
function clock(minutes: number): { text: string; half: 'am' | 'pm' } {
  const hour = Math.floor(minutes / 60) % 24
  const minute = minutes % 60
  const h = hour % 12 === 0 ? 12 : hour % 12
  return { text: minute === 0 ? String(h) : `${h}:${String(minute).padStart(2, '0')}`, half: hour < 12 ? 'am' : 'pm' }
}

/** "8 am", "12:30 pm" */
export function clockLabel(minutes: number): string {
  const c = clock(minutes)
  return `${c.text} ${c.half}`
}

/** "8 to 10 am", "10 am to 12 pm" */
export function rangeLabel(startMinutes: number, endMinutes: number): string {
  const a = clock(startMinutes)
  const b = clock(endMinutes)
  return a.half === b.half ? `${a.text} to ${b.text} ${b.half}` : `${a.text} ${a.half} to ${b.text} ${b.half}`
}

/** "Tuesday 3 December" (or "Tuesday, December 3"), by the region's own order */
export function dayLabel(date: CivilDate, locale: string, options: { short?: boolean; year?: boolean } = {}): string {
  const [y, m, d] = splitDate(date)
  return new Intl.DateTimeFormat(locale, {
    timeZone: 'UTC',
    weekday: options.short ? 'short' : 'long',
    day: 'numeric',
    month: options.short ? 'short' : 'long',
    ...(options.year && { year: 'numeric' }),
  }).format(new Date(Date.UTC(y, m - 1, d)))
}

/** The arrival window of an instant pair, in the business's zone: "8 to 10 am" */
export function windowLabel(window: { start: string; end: string }, timeZone: string): string {
  const a = wallClock(Date.parse(window.start), timeZone)
  const b = wallClock(Date.parse(window.end), timeZone)
  return rangeLabel(a.minutes, b.minutes)
}

/** The civil day a window starts on, in the business's zone */
export function windowDate(window: { start: string }, timeZone: string): CivilDate {
  return wallClock(Date.parse(window.start), timeZone).date
}

/** "about 2 hours", "about 3 days" */
export function aboutLabel(needed: TimeNeeded | string | null | undefined): string {
  return `about ${timeNeededLabel(needed).toLowerCase()}`
}

/** "Tuesday 3 December, arriving 8 to 10 am, about 2 hours" */
export function bookedLine(window: { start: string; end: string }, timeZone: string, locale: string, needed?: TimeNeeded | string | null): string {
  const base = `${dayLabel(windowDate(window, timeZone), locale)}, arriving ${windowLabel(window, timeZone)}`
  return needed === undefined ? base : `${base}, ${aboutLabel(needed)}`
}

/** The zone, named once under a list of times: "Eastern Time" */
export function zoneLabel(timeZone: string, locale: string, at: Date = new Date()): string {
  try {
    const part = new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: 'longGeneric' }).formatToParts(at).find((p) => p.type === 'timeZoneName')
    if (part?.value) return part.value
  } catch {
    // an older runtime: the zone's own name is still true
  }
  return timeZone.replace(/_/g, ' ')
}
