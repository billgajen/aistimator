/**
 * T-213: a business's availability, as the calendar reads it.
 *
 * One calendar per business (AD-104). Every number a business can choose, and every default, is in
 * `CALENDAR` below; nothing about any business or trade is in code. Pure and client-safe: the
 * Availability screen, the routes and the free-times engine all read the same shapes.
 */
import { isCivilDate, parseClock, type CivilDate } from './zone'

export const CALENDAR = {
  /** Free windows start on this grid, counted from opening time */
  stepMinutes: 30,
  /** The arrival window a customer picks */
  windows: [
    { key: 'one_hour', label: '1 hour', minutes: 60 },
    { key: 'two_hours', label: '2 hours', minutes: 120 },
    { key: 'half_day', label: 'Morning or afternoon', minutes: null },
  ],
  defaultWindow: 'two_hours',
  /** Morning ends and afternoon starts here (minutes from midnight) */
  noonMinutes: 12 * 60,
  /** A morning or afternoon shortened by another booking is offered only when this much is left */
  shortestHalfDayMinutes: 60,
  /** Notice a business needs before a booking. `tomorrow` is the start of the next day. */
  notices: [
    { key: '2h', label: '2 hours', minutes: 120 },
    { key: '4h', label: '4 hours', minutes: 240 },
    { key: 'tomorrow', label: 'From tomorrow', minutes: null },
    { key: '2d', label: '2 days', minutes: 2 * 24 * 60 },
    { key: '3d', label: '3 days', minutes: 3 * 24 * 60 },
    { key: '1w', label: '1 week', minutes: 7 * 24 * 60 },
  ],
  defaultNotice: 'tomorrow',
  /** How far ahead customers can book, in weeks */
  horizons: [2, 4, 8, 12],
  defaultHorizon: 4,
  /** The business itself, moving a booking in the portal, can look this far ahead */
  businessHorizonWeeks: 26,
  /** Travel time kept free around a booking, in minutes */
  gaps: [0, 15, 30, 45, 60],
  defaultGap: 30,
  /** "Most bookings in a day" is optional; when set it is between 1 and this */
  maxPerDayLimit: 20,
  /** How late a customer may change or cancel: this many hours before the arrival window */
  cutoffs: [2, 12, 24, 48, 72],
  defaultCutoff: 24,
  /** The reminder goes for a booking that starts within this many hours */
  reminderWithinHours: 36,
  /** The picker opens on this many soonest free windows */
  soonest: 3,
  daysOffLimit: 60,
  noteLimit: 120,
  /** T-217: a visit booked without an estimate is given this long (minutes), as the business chooses */
  visitLengths: [30, 45, 60],
  defaultVisitMinutes: 60,
  /** The most a customer may write about what the visit is for */
  visitNoteLimit: 400,
} as const

export type WindowKind = (typeof CALENDAR.windows)[number]['key']
export type NoticeKey = (typeof CALENDAR.notices)[number]['key']

/** One weekday's hours, in minutes from midnight */
export interface DayHours {
  open: boolean
  start: number
  end: number
}

export interface DayOff {
  from: CivilDate
  to: CivilDate
  note: string
}

export interface Availability {
  /** Seven days, Sunday first */
  week: DayHours[]
  window: WindowKind
  notice: NoticeKey
  horizonWeeks: number
  gapMinutes: number
  maxPerDay: number | null
  daysOff: DayOff[]
  /** Customers pick a time when they accept */
  customersPick: boolean
  /** Remind customers the day before */
  remindCustomers: boolean
  /** A customer may change or cancel up to this many hours before */
  cutoffHours: number
  /** T-217: customers can book a visit without an estimate first (from the quote link and the website form) */
  visitsBookable: boolean
  /** T-217: how long such a visit is given, in minutes */
  visitMinutes: number
}

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const

/** Monday to Friday, 8 to 5: saving takes one press */
export function defaultAvailability(): Availability {
  return {
    week: WEEKDAYS.map((_, day) => ({ open: day >= 1 && day <= 5, start: 8 * 60, end: 17 * 60 })),
    window: CALENDAR.defaultWindow,
    notice: CALENDAR.defaultNotice,
    horizonWeeks: CALENDAR.defaultHorizon,
    gapMinutes: CALENDAR.defaultGap,
    maxPerDay: null,
    daysOff: [],
    customersPick: true,
    remindCustomers: true,
    cutoffHours: CALENDAR.defaultCutoff,
    visitsBookable: true,
    visitMinutes: CALENDAR.defaultVisitMinutes,
  }
}

export type AvailabilityErrors = Partial<Record<'week' | 'window' | 'notice' | 'horizonWeeks' | 'gapMinutes' | 'maxPerDay' | 'daysOff' | 'cutoffHours' | 'visitMinutes', string>>

const minutesOf = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) ? value : parseClock(value))

/** Check what the Availability screen sends. Hours arrive as minutes or as `HH:MM`. */
export function checkAvailability(input: unknown): { ok: true; value: Availability } | { ok: false; errors: AvailabilityErrors } {
  const raw = (input ?? {}) as Record<string, unknown>
  const errors: AvailabilityErrors = {}
  const base = defaultAvailability()

  const week: DayHours[] = []
  const rawWeek = Array.isArray(raw.week) ? raw.week : []
  if (rawWeek.length !== 7) errors.week = 'Set your hours for each day of the week.'
  else {
    for (const item of rawWeek) {
      const day = (item ?? {}) as Record<string, unknown>
      const open = day.open === true
      const start = minutesOf(day.start)
      const end = minutesOf(day.end)
      if (open && (start === null || end === null || start < 0 || end > 24 * 60 || end - start < 60)) {
        errors.week = 'A working day needs a start and a finish at least an hour apart.'
        break
      }
      week.push({ open, start: start ?? base.week[1]!.start, end: end ?? base.week[1]!.end })
    }
    if (!errors.week && !week.some((d) => d.open)) errors.week = 'Choose at least one working day.'
  }

  const window = CALENDAR.windows.find((w) => w.key === raw.window)?.key
  if (!window) errors.window = 'Choose an arrival window.'
  const notice = CALENDAR.notices.find((n) => n.key === raw.notice)?.key
  if (!notice) errors.notice = 'Choose how much notice you need.'
  const horizonWeeks = (CALENDAR.horizons as readonly number[]).includes(raw.horizonWeeks as number) ? (raw.horizonWeeks as number) : null
  if (horizonWeeks === null) errors.horizonWeeks = 'Choose how far ahead customers can book.'
  const gapMinutes = typeof raw.gapMinutes === 'number' && Number.isInteger(raw.gapMinutes) && raw.gapMinutes >= 0 && raw.gapMinutes <= 60 ? raw.gapMinutes : null
  if (gapMinutes === null) errors.gapMinutes = 'The gap between bookings is from 0 to 60 minutes.'
  let maxPerDay: number | null = null
  if (raw.maxPerDay !== null && raw.maxPerDay !== undefined && raw.maxPerDay !== '') {
    if (typeof raw.maxPerDay === 'number' && Number.isInteger(raw.maxPerDay) && raw.maxPerDay >= 1 && raw.maxPerDay <= CALENDAR.maxPerDayLimit) maxPerDay = raw.maxPerDay
    else errors.maxPerDay = `Most bookings in a day is from 1 to ${CALENDAR.maxPerDayLimit}, or left empty.`
  }
  const cutoffHours = (CALENDAR.cutoffs as readonly number[]).includes(raw.cutoffHours as number) ? (raw.cutoffHours as number) : null
  if (cutoffHours === null) errors.cutoffHours = 'Choose how late a customer may change or cancel.'
  // T-217: left out (a page from before it), the visit length is the default; sent, it is one of the three
  const visitMinutes = raw.visitMinutes === undefined || raw.visitMinutes === null ? CALENDAR.defaultVisitMinutes : (CALENDAR.visitLengths as readonly number[]).includes(raw.visitMinutes as number) ? (raw.visitMinutes as number) : null
  if (visitMinutes === null) errors.visitMinutes = 'Choose how long a visit is.'

  const daysOff: DayOff[] = []
  const rawDays = Array.isArray(raw.daysOff) ? raw.daysOff : []
  if (rawDays.length > CALENDAR.daysOffLimit) errors.daysOff = `At most ${CALENDAR.daysOffLimit} days off can be kept.`
  else {
    for (const item of rawDays) {
      const day = (item ?? {}) as Record<string, unknown>
      const from = day.from
      const to = day.to === undefined || day.to === null || day.to === '' ? from : day.to
      if (!isCivilDate(from) || !isCivilDate(to) || to < from) {
        errors.daysOff = 'A day off needs a date, and a range needs its last day on or after its first.'
        break
      }
      daysOff.push({ from, to, note: typeof day.note === 'string' ? day.note.trim().slice(0, CALENDAR.noteLimit) : '' })
    }
    daysOff.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0))
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors }
  return {
    ok: true,
    value: {
      week,
      window: window!,
      notice: notice!,
      horizonWeeks: horizonWeeks!,
      gapMinutes: gapMinutes!,
      maxPerDay,
      daysOff,
      customersPick: raw.customersPick !== false,
      remindCustomers: raw.remindCustomers !== false,
      cutoffHours: cutoffHours!,
      visitsBookable: raw.visitsBookable !== false,
      visitMinutes: visitMinutes!,
    },
  }
}

/** A row of `calendar_settings`, as the database holds it */
export interface CalendarSettingsRow {
  tenant_id: string
  week_json: unknown
  window_kind: string
  notice: string
  horizon_weeks: number
  gap_minutes: number
  max_per_day: number | null
  days_off_json: unknown
  customers_pick: boolean
  remind_customers: boolean
  cutoff_hours: number
  /** Null until the business has saved its availability once */
  saved_at: string | null
  feed_secret_hash?: string | null
  /** T-217 (migration 56) */
  visits_bookable?: boolean | null
  visit_minutes?: number | null
}

/** Read a stored row. A row that does not read (it never should) is the defaults, so nothing breaks. */
export function availabilityFromRow(row: CalendarSettingsRow | null | undefined): Availability {
  if (!row) return defaultAvailability()
  const check = checkAvailability({
    week: row.week_json,
    window: row.window_kind,
    notice: row.notice,
    horizonWeeks: row.horizon_weeks,
    gapMinutes: row.gap_minutes,
    maxPerDay: row.max_per_day,
    daysOff: row.days_off_json,
    customersPick: row.customers_pick,
    remindCustomers: row.remind_customers,
    cutoffHours: row.cutoff_hours,
    visitsBookable: row.visits_bookable !== false,
    visitMinutes: row.visit_minutes ?? undefined,
  })
  return check.ok ? check.value : defaultAvailability()
}

export function availabilityToRow(value: Availability): Omit<CalendarSettingsRow, 'tenant_id' | 'saved_at' | 'feed_secret_hash'> {
  return {
    week_json: value.week,
    window_kind: value.window,
    notice: value.notice,
    horizon_weeks: value.horizonWeeks,
    gap_minutes: value.gapMinutes,
    max_per_day: value.maxPerDay,
    days_off_json: value.daysOff,
    customers_pick: value.customersPick,
    remind_customers: value.remindCustomers,
    cutoff_hours: value.cutoffHours,
    visits_bookable: value.visitsBookable,
    visit_minutes: value.visitMinutes,
  }
}
