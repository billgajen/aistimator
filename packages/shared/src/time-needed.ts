/**
 * T-213: "Time to allow" for a service, and the time a quote needs.
 *
 * The ONE list of choices a business picks from on a service. A value is a short key:
 * `30m`, `2h`, `3d`, or `longer`. A quote with several services adds their times together, so a
 * quote's own value can be a key that is not on the list (`5h`, `7d`); the grammar is the same.
 *
 * Pure and shared: the dashboard, the estimate page, the calendar's free-times engine and (in its
 * next build) the on-site app all read a time from here. Nothing about any trade is in this file.
 */

export type TimeNeeded =
  /** Under a day: the job must start and end in the same working day */
  | { kind: 'minutes'; minutes: number }
  /** Whole working days in a row */
  | { kind: 'days'; days: number }
  /** Too long to pick a time for: the business and the customer arrange it */
  | { kind: 'longer' }

export const TIME_NEEDED_LONGER = 'longer'

/** What a business can choose for a service, in the order shown */
export const TIME_NEEDED_CHOICES = [
  { key: '30m', label: '30 minutes' },
  { key: '1h', label: '1 hour' },
  { key: '2h', label: '2 hours' },
  { key: '3h', label: '3 hours' },
  { key: '4h', label: '4 hours' },
  { key: '1d', label: '1 day' },
  { key: '2d', label: '2 days' },
  { key: '3d', label: '3 days' },
  { key: '4d', label: '4 days' },
  { key: '5d', label: '5 days' },
  { key: TIME_NEEDED_LONGER, label: "Longer, we'll arrange it" },
] as const

/** Used when a service has no value set */
export const DEFAULT_TIME_NEEDED = '2h'

/** Times under a day that add up to more than this become whole days */
export const WORKING_DAY_MINUTES = 8 * 60

/** Services that add up to more days than this are "longer, we'll arrange it" */
export const MAX_TIME_NEEDED_DAYS = 10

const KEY = /^([1-9]\d{0,3})(m|h|d)$/

/** Read a key. Null for anything that is not one. */
export function parseTimeNeeded(key: unknown): TimeNeeded | null {
  if (typeof key !== 'string') return null
  const text = key.trim().toLowerCase()
  if (text === TIME_NEEDED_LONGER) return { kind: 'longer' }
  const m = KEY.exec(text)
  if (!m) return null
  const n = Number(m[1])
  if (m[2] === 'd') return n <= MAX_TIME_NEEDED_DAYS ? { kind: 'days', days: n } : null
  const minutes = m[2] === 'h' ? n * 60 : n
  return minutes <= WORKING_DAY_MINUTES ? { kind: 'minutes', minutes } : null
}

/** The key for a time: `90m` is kept as minutes, `120m` is written `2h` */
export function timeNeededKey(time: TimeNeeded): string {
  if (time.kind === 'longer') return TIME_NEEDED_LONGER
  if (time.kind === 'days') return `${time.days}d`
  return time.minutes % 60 === 0 ? `${time.minutes / 60}h` : `${time.minutes}m`
}

/** A key a SERVICE may hold: one of the listed choices */
export function isServiceTimeNeeded(key: unknown): key is string {
  return typeof key === 'string' && TIME_NEEDED_CHOICES.some((c) => c.key === key)
}

/** A key a QUOTE may hold: anything the grammar reads (a sum of services need not be on the list) */
export function isQuoteTimeNeeded(key: unknown): key is string {
  const time = parseTimeNeeded(key)
  return time !== null && timeNeededKey(time) === key
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** "2 hours", "1 hour 30 minutes", "3 days", "Longer, we'll arrange it" */
export function timeNeededLabel(time: TimeNeeded | string | null | undefined): string {
  const value = typeof time === 'string' || time == null ? parseTimeNeeded(time ?? DEFAULT_TIME_NEEDED) ?? parseTimeNeeded(DEFAULT_TIME_NEEDED)! : time
  if (value.kind === 'longer') return "Longer, we'll arrange it"
  if (value.kind === 'days') return plural(value.days, 'day')
  const hours = Math.floor(value.minutes / 60)
  const minutes = value.minutes % 60
  return [hours > 0 ? plural(hours, 'hour') : '', minutes > 0 ? plural(minutes, 'minute') : ''].filter(Boolean).join(' ')
}

/**
 * The time for several services: their times added together. A service with no value counts as the
 * default. Any "longer" makes the whole "longer". Times under a day that pass a working day become
 * whole days, rounded up; more than MAX_TIME_NEEDED_DAYS is "longer".
 */
export function addTimeNeeded(keys: ReadonlyArray<string | null | undefined>): TimeNeeded {
  const times = (keys.length > 0 ? keys : [null]).map((key) => parseTimeNeeded(key ?? DEFAULT_TIME_NEEDED) ?? parseTimeNeeded(DEFAULT_TIME_NEEDED)!)
  if (times.some((t) => t.kind === 'longer')) return { kind: 'longer' }
  let minutes = 0
  let days = 0
  for (const t of times) {
    if (t.kind === 'minutes') minutes += t.minutes
    else if (t.kind === 'days') days += t.days
  }
  if (days === 0 && minutes <= WORKING_DAY_MINUTES) return { kind: 'minutes', minutes }
  const total = days + Math.ceil(minutes / WORKING_DAY_MINUTES)
  return total > MAX_TIME_NEEDED_DAYS ? { kind: 'longer' } : { kind: 'days', days: total }
}

/**
 * The time a quote needs: its own value when the business set one at approval, else its services'
 * times added together.
 */
export function quoteTimeNeeded(quoteValue: string | null | undefined, serviceValues: ReadonlyArray<string | null | undefined>): TimeNeeded {
  return (quoteValue ? parseTimeNeeded(quoteValue) : null) ?? addTimeNeeded(serviceValues)
}

/** The choices for a quote's "Time needed": the list, and the quote's own value when it is not on it */
export function timeNeededOptions(current?: string | null): Array<{ key: string; label: string }> {
  const list: Array<{ key: string; label: string }> = TIME_NEEDED_CHOICES.map((c) => ({ key: c.key, label: c.label }))
  if (current && isQuoteTimeNeeded(current) && !list.some((c) => c.key === current)) {
    const time = parseTimeNeeded(current)!
    const at = list.findIndex((c) => {
      const other = parseTimeNeeded(c.key)!
      return rank(other) > rank(time)
    })
    list.splice(at === -1 ? list.length : at, 0, { key: current, label: timeNeededLabel(time) })
  }
  return list
}

const rank = (t: TimeNeeded) => (t.kind === 'longer' ? Number.MAX_SAFE_INTEGER : t.kind === 'days' ? t.days * 24 * 60 : t.minutes)
