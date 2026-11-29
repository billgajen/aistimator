/**
 * T-219: a business's working hours, for two things a handover needs: whether "today" can still be
 * promised to a caller, and when four WORKING hours have passed since something was passed on.
 *
 * The hours are the business's own availability when it has saved one (its week and its days off);
 * otherwise nine to five on weekdays, in the business's time zone (HANDOVER.defaultHours). Pure.
 */
import { HANDOVER } from '@qolumns/shared'
import type { Availability, DayHours, DayOff } from '@/lib/calendar/availability'
import { addDays, weekdayOf, wallClock, zonedToUtc, type CivilDate } from '@/lib/calendar/zone'

export interface WorkingHours {
  /** Seven days, Sunday first */
  week: readonly DayHours[]
  daysOff: readonly Pick<DayOff, 'from' | 'to'>[]
  timeZone: string
  /** Whose hours these are: the business's own saved availability, or the default */
  from: 'availability' | 'default'
}

export function defaultWorkingHours(timeZone: string): WorkingHours {
  const { start, end, weekdays } = HANDOVER.defaultHours
  return { week: Array.from({ length: 7 }, (_, day) => ({ open: weekdays.includes(day), start, end })), daysOff: [], timeZone, from: 'default' }
}

/** The business's hours: its saved availability when it has one with at least one working day, else the default */
export function workingHoursOf(calendar: { saved: boolean; availability: Pick<Availability, 'week' | 'daysOff'>; timeZone: string } | null | undefined, timeZone: string): WorkingHours {
  const week = calendar?.saved ? calendar.availability.week : null
  if (!calendar || !week || week.length !== 7 || !week.some((day) => day.open && day.end > day.start)) return defaultWorkingHours(calendar?.timeZone || timeZone)
  return { week, daysOff: calendar.availability.daysOff ?? [], timeZone: calendar.timeZone || timeZone, from: 'availability' }
}

const isDayOff = (hours: WorkingHours, date: CivilDate) => hours.daysOff.some((off) => off.from <= date && date <= off.to)

/** That day's working hours as two instants, or null when the business does not work that day */
function dayWindow(hours: WorkingHours, date: CivilDate): { start: number; end: number } | null {
  const day = hours.week[weekdayOf(date)]
  if (!day || !day.open || day.end <= day.start || isDayOff(hours, date)) return null
  return { start: zonedToUtc(date, day.start, hours.timeZone), end: zonedToUtc(date, day.end, hours.timeZone) }
}

/** How many working minutes are left today (0 when it is closed, or the day is over) */
export function minutesLeftToday(hours: WorkingHours, now: Date): number {
  const window = dayWindow(hours, wallClock(now.getTime(), hours.timeZone).date)
  if (!window || now.getTime() >= window.end) return 0
  return Math.floor((window.end - Math.max(now.getTime(), window.start)) / 60_000)
}

export const isWorkingNow = (hours: WorkingHours, now: Date): boolean => {
  const window = dayWindow(hours, wallClock(now.getTime(), hours.timeZone).date)
  return !!window && now.getTime() >= window.start && now.getTime() < window.end
}

/**
 * The instant that is `minutes` WORKING minutes after `from`. Time outside the working hours does
 * not count: four working hours after 4 pm on a Friday (nine to five) is 12 noon on Monday.
 */
export function addWorkingMinutes(hours: WorkingHours, from: Date, minutes: number): Date {
  let left = Math.max(0, minutes) * 60_000
  let date = wallClock(from.getTime(), hours.timeZone).date
  // two months of days is more than any week of hours needs; a business that never works falls out below
  for (let i = 0; i < 62; i++) {
    const window = dayWindow(hours, date)
    if (window) {
      const start = Math.max(window.start, from.getTime())
      const room = window.end - start
      if (room > 0) {
        if (room >= left) return new Date(start + left)
        left -= room
      }
    }
    date = addDays(date, 1)
  }
  return new Date(from.getTime() + Math.max(0, minutes) * 60_000)
}
