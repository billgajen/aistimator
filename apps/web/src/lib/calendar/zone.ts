/**
 * T-213: civil dates and wall-clock times in a business's time zone, with Intl only.
 *
 * The calendar stores every instant in UTC and thinks in the business's own days and hours
 * ("Tuesday, 8 to 5"). These few functions go between the two, and are right across a
 * daylight-saving change: 8 am is 8 am on the Sunday the clocks move too. Pure and client-safe.
 */

/** `YYYY-MM-DD`, a day on the business's wall calendar */
export type CivilDate = string

const pad = (n: number) => String(n).padStart(2, '0')
const MINUTE = 60_000

const formatters = new Map<string, Intl.DateTimeFormat>()
function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    formatters.set(timeZone, f)
  }
  return f
}

/** The wall clock of an instant in a zone */
export function wallClock(utcMs: number, timeZone: string): { date: CivilDate; minutes: number } {
  const parts = partsFormatter(timeZone).formatToParts(new Date(utcMs))
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  return { date: `${get('year')}-${pad(get('month'))}-${pad(get('day'))}`, minutes: (get('hour') % 24) * 60 + get('minute') }
}

/** How far the zone's wall clock is ahead of UTC at an instant, in minutes */
export function offsetMinutes(utcMs: number, timeZone: string): number {
  const whole = Math.floor(utcMs / MINUTE) * MINUTE
  const wall = wallClock(whole, timeZone)
  const [y, m, d] = splitDate(wall.date)
  return Math.round((Date.UTC(y, m - 1, d, 0, wall.minutes) - whole) / MINUTE)
}

export function splitDate(date: CivilDate): [number, number, number] {
  const [y, m, d] = date.split('-').map(Number)
  return [y!, m!, d!]
}

/** A real `YYYY-MM-DD` */
export function isCivilDate(text: unknown): text is CivilDate {
  if (typeof text !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return false
  const [y, m, d] = splitDate(text)
  const made = new Date(Date.UTC(y, m - 1, d))
  return made.getUTCFullYear() === y && made.getUTCMonth() === m - 1 && made.getUTCDate() === d
}

/**
 * The instant of a wall-clock time on a civil date in a zone. `minutes` may pass midnight
 * (1,440 is the next day's start). A time the clocks skip (spring forward) is the instant the
 * clocks jump to; a time that happens twice (autumn) is the first of the two.
 */
export function zonedToUtc(date: CivilDate, minutes: number, timeZone: string): number {
  const [y, m, d] = splitDate(date)
  const asUtc = Date.UTC(y, m - 1, d, 0, minutes)
  const first = asUtc - offsetMinutes(asUtc, timeZone) * MINUTE
  const second = asUtc - offsetMinutes(first, timeZone) * MINUTE
  if (second === first) return first
  // the two guesses straddle a change: the one that reads back as the wanted wall time is right
  const wanted = wallClock(asUtc, 'UTC')
  const reads = (t: number) => {
    const w = wallClock(t, timeZone)
    return w.date === wanted.date && w.minutes === wanted.minutes
  }
  if (reads(first) && reads(second)) return Math.min(first, second)
  if (reads(second)) return second
  if (reads(first)) return first
  // a skipped time: the later instant is where the clocks land
  return Math.max(first, second)
}

/** A civil date some days on (or back) */
export function addDays(date: CivilDate, days: number): CivilDate {
  const [y, m, d] = splitDate(date)
  const made = new Date(Date.UTC(y, m - 1, d + days))
  return `${made.getUTCFullYear()}-${pad(made.getUTCMonth() + 1)}-${pad(made.getUTCDate())}`
}

/** 0 is Sunday */
export function weekdayOf(date: CivilDate): number {
  const [y, m, d] = splitDate(date)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

/** Days from one civil date to another (negative when `to` is earlier) */
export function daysBetween(from: CivilDate, to: CivilDate): number {
  const [y1, m1, d1] = splitDate(from)
  const [y2, m2, d2] = splitDate(to)
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000)
}

/** Whether a string names a time zone this runtime knows */
export function isTimeZone(timeZone: unknown): timeZone is string {
  if (typeof timeZone !== 'string' || !timeZone) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return true
  } catch {
    return false
  }
}

/** `HH:MM` (24 hour) to minutes from midnight; null when it is not a time */
export function parseClock(text: unknown): number | null {
  if (typeof text !== 'string') return null
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(text.trim())
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

export const clockText = (minutes: number) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`
