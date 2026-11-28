/**
 * T-213: the calendar. The free-times engine (hours, notice, horizon, days off, the travel gap,
 * the daily maximum, jobs of several days, the weeks the clocks change in the US and the UK), time
 * needed for one and several services, the invite utility, the open/closed rule, the change and
 * cancel cut-off, and which bookings are due a reminder.
 *
 * The accept flow with the calendar closed, two customers on one window, a calendar that fails,
 * and one business never reading another's calendar are scripts/hardcore-test/verify-t213.mts.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_TIME_NEEDED,
  TIME_NEEDED_CHOICES,
  addTimeNeeded,
  isQuoteTimeNeeded,
  isServiceTimeNeeded,
  parseTimeNeeded,
  quoteTimeNeeded,
  sendBusinessPush,
  timeNeededKey,
  timeNeededLabel,
  timeNeededOptions,
  type PushStore,
  type TimeNeeded,
} from '@qolumns/shared'
import { BOOKED_TIMING, NO_TIME_TIMING, TIMING_CHOICES, checkAcceptance, checkAcceptanceWithTime, timingLabel } from '@/lib/acceptance'
import { calendarOpenFor } from '@/lib/calendar-open'
import { CALENDAR, availabilityFromRow, availabilityToRow, checkAvailability, defaultAvailability, type Availability } from '@/lib/calendar/availability'
import { generateBookingChangedEmailHtml, generateBookingEmailHtml, bookingEmailSubject } from '@/lib/calendar/email-templates'
import { feedAddress, feedSecretFrom, hashFeedSecret, newFeedSecret } from '@/lib/calendar/feed'
import { earliestStart, findFreeWindow, freeTimes, freeWindowsOn, horizonDate, soonestWindows, type Busy, type FreeTimesInput, type FreeWindow } from '@/lib/calendar/free-times'
import { feedFile, foldLine, icsText, icsTime, inviteFile, type CalendarEvent } from '@/lib/calendar/ics'
import { acceptedPushWithTime, bookingEvent, changeNote, reminderDue } from '@/lib/calendar/notify'
import { customerCanChange, type BookingRow } from '@/lib/calendar/store'
import { aboutLabel, bookedLine, dayLabel, rangeLabel, windowLabel, zoneLabel } from '@/lib/calendar/words'
import { addDays, daysBetween, isCivilDate, offsetMinutes, parseClock, wallClock, weekdayOf, zonedToUtc } from '@/lib/calendar/zone'
import { generateQuoteAcceptedEmailHtml } from '@/lib/email-templates'
import { sendEmail } from '@/lib/postmark'
import { buildChecklist } from '@/lib/setup-checklist'

const NY = 'America/New_York'
const LONDON = 'Europe/London'
const need = (key: string): TimeNeeded => parseTimeNeeded(key)!
const at = (date: string, clock: string, tz: string) => zonedToUtc(date, parseClock(clock)!, tz)
/** A window as "8-10" in the zone's own hours (10.5 is half past ten) */
const hours = (w: FreeWindow, tz: string) => `${wallClock(Date.parse(w.start), tz).minutes / 60}-${wallClock(Date.parse(w.end), tz).minutes / 60}`
const booked = (date: string, from: string, to: string, tz = NY, block = false): Busy => ({ start: at(date, from, tz), end: at(date, to, tz), block })
/** Monday 30 November 2026, 10 am in New York */
const NOW = new Date(at('2026-11-30', '10:00', NY))
const input = (over: Omit<Partial<FreeTimesInput>, 'availability'> & { availability?: Partial<Availability> } = {}): FreeTimesInput => ({
  timeZone: NY,
  needed: need('2h'),
  busy: [],
  now: NOW,
  ...over,
  availability: { ...defaultAvailability(), ...over.availability },
})
const day = (i: FreeTimesInput, date: string) => freeWindowsOn(i, date).map((w) => hours(w, i.timeZone))

// ---------------------------------------------------------------------------
describe('who the calendar is open for', () => {
  it('unset means closed for everyone', () => {
    for (const value of [undefined, null, '', '  ', ',']) expect(calendarOpenFor('tnt_a', value)).toBe(false)
  })
  it('a list names the businesses it is open for, and nobody else', () => {
    expect(calendarOpenFor('tnt_a', 'tnt_a')).toBe(true)
    expect(calendarOpenFor('tnt_b', ' tnt_a , tnt_b ')).toBe(true)
    expect(calendarOpenFor('tnt_c', 'tnt_a,tnt_b')).toBe(false)
    // a name is matched whole
    expect(calendarOpenFor('tnt_a', 'tnt_ab')).toBe(false)
  })
  it('"all" opens it for every business; a business with no id is never open', () => {
    expect(calendarOpenFor('tnt_anyone', 'all')).toBe(true)
    expect(calendarOpenFor('tnt_anyone', 'tnt_a, all')).toBe(true)
    expect(calendarOpenFor('', 'all')).toBe(false)
    expect(calendarOpenFor(null, 'all')).toBe(false)
  })
})

// ---------------------------------------------------------------------------
describe('time needed', () => {
  it('the choices are the one list: 30 minutes to 4 hours, 1 to 5 days, and "longer"', () => {
    expect(TIME_NEEDED_CHOICES.map((c) => c.key)).toEqual(['30m', '1h', '2h', '3h', '4h', '1d', '2d', '3d', '4d', '5d', 'longer'])
    expect(DEFAULT_TIME_NEEDED).toBe('2h')
    for (const c of TIME_NEEDED_CHOICES) expect(isServiceTimeNeeded(c.key)).toBe(true)
    expect(isServiceTimeNeeded('5h')).toBe(false)
    expect(isServiceTimeNeeded(null)).toBe(false)
  })
  it('a key reads as minutes, days or longer, and anything else is nothing', () => {
    expect(parseTimeNeeded('30m')).toEqual({ kind: 'minutes', minutes: 30 })
    expect(parseTimeNeeded('3h')).toEqual({ kind: 'minutes', minutes: 180 })
    expect(parseTimeNeeded('4d')).toEqual({ kind: 'days', days: 4 })
    expect(parseTimeNeeded('longer')).toEqual({ kind: 'longer' })
    for (const bad of ['', '0h', '9h', '11d', 'two hours', '2 h', null, undefined, 4]) expect(parseTimeNeeded(bad)).toBeNull()
  })
  it('one service: its own time, and 2 hours when it has none', () => {
    expect(addTimeNeeded(['3h'])).toEqual({ kind: 'minutes', minutes: 180 })
    expect(addTimeNeeded([null])).toEqual({ kind: 'minutes', minutes: 120 })
    expect(addTimeNeeded([])).toEqual({ kind: 'minutes', minutes: 120 })
  })
  it('several services add together; past a working day they become whole days, rounded up', () => {
    expect(addTimeNeeded(['2h', '3h'])).toEqual({ kind: 'minutes', minutes: 300 })
    expect(addTimeNeeded(['4h', '4h'])).toEqual({ kind: 'minutes', minutes: 480 })
    expect(addTimeNeeded(['4h', '4h', '1h'])).toEqual({ kind: 'days', days: 2 })
    expect(addTimeNeeded(['1d', '2h'])).toEqual({ kind: 'days', days: 2 })
    expect(addTimeNeeded(['2d', '3d'])).toEqual({ kind: 'days', days: 5 })
    expect(addTimeNeeded(['2h', null])).toEqual({ kind: 'minutes', minutes: 240 })
  })
  it('any "longer" makes the whole longer, and so do more days than can be picked', () => {
    expect(addTimeNeeded(['2h', 'longer'])).toEqual({ kind: 'longer' })
    expect(addTimeNeeded(['5d', '5d', '1d'])).toEqual({ kind: 'longer' })
  })
  it("a quote's own value, set at approval, wins over its services'", () => {
    expect(quoteTimeNeeded('1d', ['2h', '2h'])).toEqual({ kind: 'days', days: 1 })
    expect(quoteTimeNeeded(null, ['2h', '2h'])).toEqual({ kind: 'minutes', minutes: 240 })
    expect(quoteTimeNeeded('nonsense', ['30m'])).toEqual({ kind: 'minutes', minutes: 30 })
  })
  it('a quote may hold a sum that is not on the list; the choices then show it in its place', () => {
    expect(timeNeededKey({ kind: 'minutes', minutes: 300 })).toBe('5h')
    expect(timeNeededKey({ kind: 'minutes', minutes: 90 })).toBe('90m')
    expect(isQuoteTimeNeeded('5h')).toBe(true)
    expect(isQuoteTimeNeeded('300m')).toBe(false) // one spelling of each time
    expect(timeNeededOptions('5h').map((o) => o.key)).toEqual(['30m', '1h', '2h', '3h', '4h', '5h', '1d', '2d', '3d', '4d', '5d', 'longer'])
    expect(timeNeededOptions('2h')).toHaveLength(TIME_NEEDED_CHOICES.length)
    expect(timeNeededOptions('7d').map((o) => o.key).slice(-2)).toEqual(['7d', 'longer'])
  })
  it('is said in words', () => {
    expect(timeNeededLabel('30m')).toBe('30 minutes')
    expect(timeNeededLabel('1h')).toBe('1 hour')
    expect(timeNeededLabel('90m')).toBe('1 hour 30 minutes')
    expect(timeNeededLabel('3d')).toBe('3 days')
    expect(timeNeededLabel(null)).toBe('2 hours')
    expect(aboutLabel('2h')).toBe('about 2 hours')
  })
})

// ---------------------------------------------------------------------------
describe('civil dates and wall clocks in a zone', () => {
  it('8 am is 8 am on both sides of a clock change', () => {
    // the US springs forward on Sunday 14 March 2027, the UK on Sunday 28 March 2027
    expect(new Date(at('2027-03-13', '08:00', NY)).toISOString()).toBe('2027-03-13T13:00:00.000Z')
    expect(new Date(at('2027-03-14', '08:00', NY)).toISOString()).toBe('2027-03-14T12:00:00.000Z')
    expect(new Date(at('2027-03-27', '08:00', LONDON)).toISOString()).toBe('2027-03-27T08:00:00.000Z')
    expect(new Date(at('2027-03-28', '08:00', LONDON)).toISOString()).toBe('2027-03-28T07:00:00.000Z')
    // and back: the UK on Sunday 31 October 2027, the US on Sunday 7 November 2027
    expect(new Date(at('2027-10-31', '08:00', LONDON)).toISOString()).toBe('2027-10-31T08:00:00.000Z')
    expect(new Date(at('2027-11-06', '08:00', NY)).toISOString()).toBe('2027-11-06T12:00:00.000Z')
    expect(new Date(at('2027-11-07', '08:00', NY)).toISOString()).toBe('2027-11-07T13:00:00.000Z')
  })
  it('reads an instant back as the same wall clock, and knows the offset', () => {
    for (const [date, tz] of [['2027-03-14', NY], ['2027-11-07', NY], ['2027-03-28', LONDON], ['2027-10-31', LONDON], ['2026-12-01', 'Australia/Sydney']] as const) {
      for (const clock of ['00:00', '08:00', '12:30', '17:00', '23:30']) {
        expect(wallClock(at(date, clock, tz), tz)).toEqual({ date, minutes: parseClock(clock) })
      }
    }
    expect(offsetMinutes(at('2027-01-15', '12:00', NY), NY)).toBe(-300)
    expect(offsetMinutes(at('2027-07-15', '12:00', NY), NY)).toBe(-240)
    expect(offsetMinutes(at('2027-07-15', '12:00', LONDON), LONDON)).toBe(60)
  })
  it('a day that is 23 or 25 hours long is still one day', () => {
    expect((at('2027-03-15', '00:00', NY) - at('2027-03-14', '00:00', NY)) / 3_600_000).toBe(23)
    expect((at('2027-11-08', '00:00', NY) - at('2027-11-07', '00:00', NY)) / 3_600_000).toBe(25)
    // midnight written as 24:00 is the next day's start
    expect(zonedToUtc('2027-03-14', 24 * 60, NY)).toBe(at('2027-03-15', '00:00', NY))
  })
  it('a time the clocks skip lands where they jump to; one that happens twice is the first', () => {
    expect(new Date(at('2027-03-14', '02:30', NY)).toISOString()).toBe('2027-03-14T07:30:00.000Z') // 3:30 EDT
    expect(new Date(at('2027-11-07', '01:30', NY)).toISOString()).toBe('2027-11-07T05:30:00.000Z') // the EDT one
  })
  it('date arithmetic is on the calendar, not the clock', () => {
    expect(addDays('2027-02-27', 2)).toBe('2027-03-01')
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31')
    expect(weekdayOf('2026-11-30')).toBe(1)
    expect(daysBetween('2026-11-30', '2026-12-25')).toBe(25)
    expect(isCivilDate('2027-02-29')).toBe(false)
    expect(isCivilDate('2028-02-29')).toBe(true)
    expect(isCivilDate('2027-2-9')).toBe(false)
    expect(parseClock('24:00')).toBeNull()
    expect(parseClock('08:30')).toBe(510)
  })
})

// ---------------------------------------------------------------------------
describe('free times: working hours', () => {
  it('an empty working day is windows laid end to end from opening time; a closed day has none', () => {
    const i = input()
    expect(day(i, '2026-12-01')).toEqual(['8-10', '10-12', '12-14', '14-16'])
    expect(day(i, '2026-12-05')).toEqual([]) // Saturday
    expect(day(i, '2026-12-06')).toEqual([]) // Sunday
  })
  it("each weekday keeps its own hours", () => {
    const week = defaultAvailability().week.map((d, n) => (n === 3 ? { open: true, start: 13 * 60, end: 18 * 60 } : n === 6 ? { open: true, start: 9 * 60, end: 12 * 60 } : d))
    const i = input({ availability: { week } })
    expect(day(i, '2026-12-02')).toEqual(['13-15', '15-17']) // Wednesday
    expect(day(i, '2026-12-05')).toEqual(['9-11']) // Saturday
  })
  it('one-hour windows, and morning or afternoon', () => {
    expect(day(input({ availability: { window: 'one_hour' }, needed: need('1h') }), '2026-12-01')).toEqual(['8-9', '9-10', '10-11', '11-12', '12-13', '13-14', '14-15', '15-16', '16-17'])
    expect(day(input({ availability: { window: 'half_day' } }), '2026-12-01')).toEqual(['8-12', '12-17'])
    // a business that opens after noon has an afternoon only
    const week = defaultAvailability().week.map((d) => ({ ...d, start: 13 * 60 }))
    expect(day(input({ availability: { window: 'half_day', week } }), '2026-12-01')).toEqual(['13-17'])
  })
  it('a job under a day must end the same working day', () => {
    // a 4-hour job in one-hour windows: the last arrival is 1 pm
    expect(day(input({ availability: { window: 'one_hour' }, needed: need('4h') }), '2026-12-01')).toEqual(['8-9', '9-10', '10-11', '11-12', '12-13', '13-14'])
    expect(day(input({ needed: need('4h') }), '2026-12-01')).toEqual(['8-10', '10-12', '12-14'])
    // a morning or afternoon is offered only when the job fits before closing
    expect(day(input({ availability: { window: 'half_day' }, needed: need('4h') }), '2026-12-01')).toEqual(['8-12', '12-17'])
    const short = defaultAvailability().week.map((d) => ({ ...d, end: 15 * 60 }))
    expect(day(input({ availability: { window: 'half_day', week: short }, needed: need('4h') }), '2026-12-01')).toEqual(['8-12'])
  })
  it('busy time is the window start plus the time needed, and never shorter than the window', () => {
    const until = (i: FreeTimesInput) => freeWindowsOn(i, '2026-12-01').map((w) => wallClock(Date.parse(w.busyUntil), NY).minutes / 60)
    expect(until(input({ needed: need('30m') }))).toEqual([10, 12, 14, 16]) // the window itself
    expect(until(input({ needed: need('3h') }))).toEqual([11, 13, 15, 17])
    expect(until(input({ availability: { window: 'half_day' }, needed: need('2h') }))).toEqual([12, 17])
  })
})

describe('free times: notice and how far ahead', () => {
  it('"from tomorrow" starts at the next day, whatever the hour', () => {
    expect(freeTimes(input())[0]!.date).toBe('2026-12-01')
    expect(freeTimes(input({ now: new Date(at('2026-11-30', '23:55', NY)) }))[0]!.date).toBe('2026-12-01')
    expect(new Date(earliestStart(defaultAvailability(), NY, NOW)).toISOString()).toBe(new Date(at('2026-12-01', '00:00', NY)).toISOString())
  })
  it('a notice in hours counts from now, and windows start on the half-hour grid after it', () => {
    // 10 am + 2 hours: the first window starts at noon
    expect(day(input({ availability: { notice: '2h' } }), '2026-11-30')).toEqual(['12-14', '14-16'])
    // 10:10 + 2 hours = 12:10: the next grid step is 12:30
    expect(day(input({ availability: { notice: '2h' }, now: new Date(at('2026-11-30', '10:10', NY)) }), '2026-11-30')).toEqual(['12.5-14.5', '14.5-16.5'])
    expect(day(input({ availability: { notice: '4h' } }), '2026-11-30')).toEqual(['14-16'])
  })
  it('two days, three days and a week', () => {
    expect(freeTimes(input({ availability: { notice: '2d' } }))[0]).toMatchObject({ date: '2026-12-02' })
    expect(day(input({ availability: { notice: '2d' } }), '2026-12-02')).toEqual(['10-12', '12-14', '14-16'])
    expect(freeTimes(input({ availability: { notice: '3d' } }))[0]!.date).toBe('2026-12-03')
    expect(freeTimes(input({ availability: { notice: '1w' } }))[0]!.date).toBe('2026-12-07')
  })
  it('nothing is offered past the horizon: 2, 4, 8 or 12 weeks', () => {
    for (const weeks of CALENDAR.horizons) {
      const days = freeTimes(input({ availability: { horizonWeeks: weeks } }))
      expect(horizonDate({ ...defaultAvailability(), horizonWeeks: weeks }, NY, NOW)).toBe(addDays('2026-11-30', weeks * 7))
      expect(days[days.length - 1]!.date).toBe(addDays('2026-11-30', weeks * 7))
      expect(freeWindowsOn(input({ availability: { horizonWeeks: weeks } }), addDays('2026-11-30', weeks * 7 + 1))).toEqual([])
    }
  })
  it('the business itself needs no notice and can look further ahead', () => {
    expect(day(input({ forBusiness: true }), '2026-11-30')).toEqual(['10-12', '12-14', '14-16'])
    expect(freeWindowsOn(input({ forBusiness: true }), addDays('2026-11-30', 12 * 7)).length).toBe(4)
    expect(freeWindowsOn(input(), addDays('2026-11-30', 12 * 7))).toEqual([])
  })
})

describe('free times: days off', () => {
  it('a single date and a range are both closed; the days around them are not', () => {
    const i = input({ availability: { daysOff: [{ from: '2026-12-02', to: '2026-12-02', note: '' }, { from: '2026-12-08', to: '2026-12-10', note: 'Away' }] } })
    expect(day(i, '2026-12-01').length).toBe(4)
    expect(day(i, '2026-12-02')).toEqual([])
    expect(day(i, '2026-12-03').length).toBe(4)
    for (const off of ['2026-12-08', '2026-12-09', '2026-12-10']) expect(day(i, off)).toEqual([])
    expect(day(i, '2026-12-11').length).toBe(4)
    expect(freeTimes(i).map((d) => d.date)).not.toContain('2026-12-09')
  })
})

describe('free times: bookings, the travel gap and blocked time', () => {
  it('a booking takes its time and the gap on both sides; the next windows start where the gap ends', () => {
    const i = input({ busy: [booked('2026-12-01', '10:00', '12:00')] })
    // 8 to 10 would run into the gap before the 10 o'clock booking
    expect(day(i, '2026-12-01')).toEqual(['12.5-14.5', '14.5-16.5'])
    expect(day(input({ busy: [booked('2026-12-01', '08:00', '10:00')] }), '2026-12-01')).toEqual(['10.5-12.5', '12.5-14.5', '14.5-16.5'])
  })
  it('the gap is the business\'s own: none, or up to an hour', () => {
    const busy = [booked('2026-12-01', '08:00', '10:00')]
    expect(day(input({ busy, availability: { gapMinutes: 0 } }), '2026-12-01')).toEqual(['10-12', '12-14', '14-16'])
    expect(day(input({ busy, availability: { gapMinutes: 60 } }), '2026-12-01')).toEqual(['11-13', '13-15', '15-17'])
    expect(day(input({ busy, availability: { gapMinutes: 15 } }), '2026-12-01')).toEqual(['10.5-12.5', '12.5-14.5', '14.5-16.5'])
  })
  it('blocked time is exactly what was typed, with no gap', () => {
    const i = input({ busy: [booked('2026-12-01', '12:00', '13:00', NY, true)] })
    expect(day(i, '2026-12-01')).toEqual(['8-10', '10-12', '13-15', '15-17'])
  })
  it('a whole day blocked leaves nothing that day', () => {
    const i = input({ busy: [{ start: at('2026-12-01', '00:00', NY), end: at('2026-12-02', '00:00', NY), block: true }] })
    expect(day(i, '2026-12-01')).toEqual([])
    expect(day(i, '2026-12-02').length).toBe(4)
  })
  it('a morning or afternoon shortened by a booking is offered while enough of it is left', () => {
    const i = input({ availability: { window: 'half_day' }, busy: [booked('2026-12-01', '08:00', '10:00')] })
    expect(day(i, '2026-12-01')).toEqual(['10.5-12', '12-17'])
    // booked all morning: the afternoon starts where the gap ends
    expect(day(input({ availability: { window: 'half_day' }, busy: [booked('2026-12-01', '08:00', '12:00')] }), '2026-12-01')).toEqual(['12.5-17'])
  })
  it('the most bookings in a day: a full day offers nothing, blocked time does not count', () => {
    const busy = [booked('2026-12-01', '08:00', '10:00'), booked('2026-12-01', '13:00', '15:00', NY, true)]
    expect(day(input({ busy, availability: { maxPerDay: 1 } }), '2026-12-01')).toEqual([])
    expect(day(input({ busy, availability: { maxPerDay: 2 } }), '2026-12-01')).toEqual(['10.5-12.5', '15-17'])
    expect(day(input({ busy, availability: { maxPerDay: 1 } }), '2026-12-02').length).toBe(4)
  })
  it('a window is found again exactly, or not at all', () => {
    const i = input({ busy: [booked('2026-12-01', '08:00', '10:00')] })
    const offered = freeWindowsOn(i, '2026-12-01')[0]!
    expect(findFreeWindow(i, { start: offered.start, end: offered.end })).toEqual(offered)
    // 10 to 12 is inside the gap: it is not free, whatever the caller says
    expect(findFreeWindow(i, { start: new Date(at('2026-12-01', '10:00', NY)).toISOString(), end: new Date(at('2026-12-01', '12:00', NY)).toISOString() })).toBeNull()
    // a real start with a made-up end
    expect(findFreeWindow(i, { start: offered.start, end: new Date(Date.parse(offered.end) + 3_600_000).toISOString() })).toBeNull()
    expect(findFreeWindow(i, { start: 'yesterday', end: 'tomorrow' })).toBeNull()
  })
  it('the soonest three are the first three across the days', () => {
    const days = freeTimes(input({ busy: [booked('2026-12-01', '08:00', '14:30')] }))
    const soonest = soonestWindows(days)
    expect(soonest).toHaveLength(3)
    expect(soonest.map((w) => `${wallClock(Date.parse(w.start), NY).date} ${hours(w, NY)}`)).toEqual(['2026-12-01 15-17', '2026-12-02 8-10', '2026-12-02 10-12'])
  })
})

describe('free times: jobs of several days', () => {
  it('N working days in a row, arriving in the first window of the first day', () => {
    const windows = freeWindowsOn(input({ needed: need('3d') }), '2026-12-01')
    expect(windows).toHaveLength(1)
    expect(hours(windows[0]!, NY)).toBe('8-10')
    // busy to the end of the third working day
    expect(wallClock(Date.parse(windows[0]!.busyUntil), NY)).toEqual({ date: '2026-12-03', minutes: 17 * 60 })
  })
  it('the run steps over a weekend', () => {
    const friday = freeWindowsOn(input({ needed: need('2d') }), '2026-12-04')
    expect(wallClock(Date.parse(friday[0]!.busyUntil), NY)).toEqual({ date: '2026-12-07', minutes: 17 * 60 })
  })
  it('a day off, or anything booked, stops the run: the job cannot start where it would not finish', () => {
    const off = input({ needed: need('3d'), availability: { daysOff: [{ from: '2026-12-09', to: '2026-12-09', note: '' }] } })
    expect(freeTimes(off).map((d) => d.date).slice(0, 6)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-10', '2026-12-11'])
    const busy = input({ needed: need('2d'), busy: [booked('2026-12-03', '14:00', '15:00')] })
    expect(freeTimes(busy).map((d) => d.date).slice(0, 3)).toEqual(['2026-12-01', '2026-12-04', '2026-12-07'])
  })
  it('the first day obeys the notice, and morning or afternoon arrives in the morning', () => {
    expect(freeWindowsOn(input({ needed: need('1d'), availability: { notice: '2d' } }), '2026-12-02')).toEqual([]) // 8 am is inside the two days
    expect(freeWindowsOn(input({ needed: need('1d'), availability: { notice: '2d' } }), '2026-12-03')).toHaveLength(1)
    expect(hours(freeWindowsOn(input({ needed: need('2d'), availability: { window: 'half_day' } }), '2026-12-01')[0]!, NY)).toBe('8-12')
  })
  it('"longer, we\'ll arrange it" is never offered a time', () => {
    expect(freeTimes(input({ needed: { kind: 'longer' } }))).toEqual([])
  })
})

describe('free times: the weeks the clocks change', () => {
  const everyDay = defaultAvailability().week.map((d) => ({ ...d, open: true }))
  const cases: Array<[string, string, string[]]> = [
    ['the US spring forward', NY, ['2027-03-12', '2027-03-13', '2027-03-14', '2027-03-15', '2027-03-16']],
    ['the US fall back', NY, ['2027-11-05', '2027-11-06', '2027-11-07', '2027-11-08', '2027-11-09']],
    ['the UK spring forward', LONDON, ['2027-03-26', '2027-03-27', '2027-03-28', '2027-03-29', '2027-03-30']],
    ['the UK autumn change', LONDON, ['2027-10-29', '2027-10-30', '2027-10-31', '2027-11-01', '2027-11-02']],
  ]
  for (const [name, tz, dates] of cases) {
    it(`${name}: every day is 8 to 5 on the wall clock, and each window is two real hours`, () => {
      const i = input({ timeZone: tz, now: new Date(at(addDays(dates[0]!, -1), '10:00', tz)), availability: { week: everyDay } })
      for (const date of dates) {
        const windows = freeWindowsOn(i, date)
        expect(windows.map((w) => hours(w, tz))).toEqual(['8-10', '10-12', '12-14', '14-16'])
        for (const w of windows) expect(Date.parse(w.end) - Date.parse(w.start)).toBe(2 * 3_600_000)
      }
    })
  }
  it('a job of several days across the change ends at 5 pm on the wall clock', () => {
    const i = input({ needed: need('3d'), now: new Date(at('2027-03-11', '10:00', NY)), availability: { week: everyDay } })
    const window = freeWindowsOn(i, '2027-03-13')[0]!
    expect(wallClock(Date.parse(window.start), NY)).toEqual({ date: '2027-03-13', minutes: 8 * 60 })
    expect(wallClock(Date.parse(window.busyUntil), NY)).toEqual({ date: '2027-03-15', minutes: 17 * 60 })
  })
  it('a booking made before the change still blocks its own wall-clock time after it', () => {
    const i = input({ timeZone: LONDON, now: new Date(at('2027-03-25', '10:00', LONDON)), availability: { week: everyDay, gapMinutes: 0 }, busy: [booked('2027-03-29', '10:00', '12:00', LONDON)] })
    expect(day(i, '2027-03-29')).toEqual(['8-10', '12-14', '14-16'])
  })
})

// ---------------------------------------------------------------------------
describe('availability', () => {
  it('the defaults are generic and save in one press: Monday to Friday, 8 to 5', () => {
    const d = defaultAvailability()
    expect(d.week.map((x) => x.open)).toEqual([false, true, true, true, true, true, false])
    expect(d.week[1]).toEqual({ open: true, start: 480, end: 1020 })
    expect(d).toMatchObject({ window: 'two_hours', notice: 'tomorrow', horizonWeeks: 4, gapMinutes: 30, maxPerDay: null, daysOff: [], customersPick: true, remindCustomers: true, cutoffHours: 24 })
    expect(checkAvailability(d)).toEqual({ ok: true, value: d })
  })
  it('what a business may choose is the one list of choices', () => {
    expect(CALENDAR.windows.map((w) => w.key)).toEqual(['one_hour', 'two_hours', 'half_day'])
    expect(CALENDAR.notices[0]!.minutes).toBe(120)
    expect(CALENDAR.notices[CALENDAR.notices.length - 1]!.minutes).toBe(7 * 24 * 60)
    expect([...CALENDAR.horizons]).toEqual([2, 4, 8, 12])
    expect(Math.max(...CALENDAR.gaps)).toBe(60)
  })
  it('refuses what cannot be a working week', () => {
    const d = defaultAvailability()
    const bad = (patch: Record<string, unknown>) => checkAvailability({ ...d, ...patch })
    expect(bad({ week: d.week.map((x) => ({ ...x, open: false })) })).toMatchObject({ ok: false, errors: { week: expect.any(String) } })
    expect(bad({ week: d.week.map((x) => ({ ...x, end: x.start + 30 })) })).toMatchObject({ ok: false, errors: { week: expect.any(String) } })
    expect(bad({ window: 'all_day' })).toMatchObject({ ok: false, errors: { window: expect.any(String) } })
    expect(bad({ notice: 'never' })).toMatchObject({ ok: false })
    expect(bad({ horizonWeeks: 3 })).toMatchObject({ ok: false })
    expect(bad({ gapMinutes: 90 })).toMatchObject({ ok: false })
    expect(bad({ maxPerDay: 0 })).toMatchObject({ ok: false })
    expect(bad({ cutoffHours: 5 })).toMatchObject({ ok: false })
    expect(bad({ daysOff: [{ from: '2026-12-10', to: '2026-12-09' }] })).toMatchObject({ ok: false, errors: { daysOff: expect.any(String) } })
  })
  it('hours may arrive as HH:MM; days off are kept in order', () => {
    const d = defaultAvailability()
    const check = checkAvailability({ ...d, week: d.week.map((x) => ({ open: x.open, start: '09:00', end: '16:30' })), daysOff: [{ from: '2026-12-24', to: '2026-12-26', note: ' Closed ' }, { from: '2026-12-03' }] })
    expect(check.ok && check.value.week[1]).toEqual({ open: true, start: 540, end: 990 })
    expect(check.ok && check.value.daysOff).toEqual([{ from: '2026-12-03', to: '2026-12-03', note: '' }, { from: '2026-12-24', to: '2026-12-26', note: 'Closed' }])
  })
  it('a stored row reads back as it was saved; no row, or one that does not read, is the defaults', () => {
    const value: Availability = { ...defaultAvailability(), window: 'half_day', notice: '2d', horizonWeeks: 8, gapMinutes: 45, maxPerDay: 3, customersPick: false, remindCustomers: false, cutoffHours: 48 }
    expect(availabilityFromRow({ tenant_id: 't', saved_at: 'x', ...availabilityToRow(value) })).toEqual(value)
    expect(availabilityFromRow(null)).toEqual(defaultAvailability())
    expect(availabilityFromRow({ tenant_id: 't', saved_at: null, ...availabilityToRow(value), week_json: 'nonsense' })).toEqual(defaultAvailability())
  })
})

// ---------------------------------------------------------------------------
describe('how a booked time is said', () => {
  const window = { start: new Date(at('2026-12-03', '08:00', NY)).toISOString(), end: new Date(at('2026-12-03', '10:00', NY)).toISOString() }
  it('in the business\'s zone and its region\'s order', () => {
    expect(bookedLine(window, NY, 'en-GB', '2h')).toBe('Thursday 3 December, arriving 8 to 10 am, about 2 hours')
    expect(bookedLine(window, NY, 'en-US', '2h')).toBe('Thursday, December 3, arriving 8 to 10 am, about 2 hours')
    // the same instants, read in London, are an afternoon
    expect(windowLabel(window, LONDON)).toBe('1 to 3 pm')
  })
  it('a range says its half of the day once, unless it crosses noon', () => {
    expect(rangeLabel(480, 600)).toBe('8 to 10 am')
    expect(rangeLabel(600, 720)).toBe('10 am to 12 pm')
    expect(rangeLabel(630, 750)).toBe('10:30 am to 12:30 pm')
    expect(rangeLabel(720, 1020)).toBe('12 to 5 pm')
    expect(dayLabel('2026-12-03', 'en-GB', { short: true })).toBe('Thu 3 Dec')
  })
  it('the zone is named in words', () => {
    expect(zoneLabel(NY, 'en-US', NOW)).toBe('Eastern Time')
    expect(zoneLabel(LONDON, 'en-GB', NOW)).toMatch(/United Kingdom|UK|Greenwich|British/)
  })
})

// ---------------------------------------------------------------------------
describe('the invite', () => {
  const event: CalendarEvent = { uid: 'bkg_abc@example.test', sequence: 0, start: '2026-12-03T13:00:00.000Z', end: '2026-12-03T15:00:00.000Z', summary: 'Harbor Lane: Walls, trim; and sills', description: 'Arriving 8 to 10 am.\nAbout 2 hours.', location: '14 Harbor Lane, Springfield', stamp: '2026-11-30T15:00:00.000Z' }
  it('is a calendar file a calendar app reads: its own lines, times in UTC, text escaped', () => {
    const file = inviteFile(event, 'Product')
    expect(file.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true)
    expect(file.endsWith('END:VCALENDAR\r\n')).toBe(true)
    expect(file.split('\r\n').every((line) => !line.includes('\n'))).toBe(true)
    for (const line of ['METHOD:PUBLISH', 'UID:bkg_abc@example.test', 'SEQUENCE:0', 'DTSTAMP:20261130T150000Z', 'DTSTART:20261203T130000Z', 'DTEND:20261203T150000Z', 'STATUS:CONFIRMED', 'SUMMARY:Harbor Lane: Walls\\, trim\\; and sills', 'DESCRIPTION:Arriving 8 to 10 am.\\nAbout 2 hours.', 'LOCATION:14 Harbor Lane\\, Springfield', 'BEGIN:VEVENT', 'END:VEVENT']) {
      expect(file).toContain(`${line}\r\n`)
    }
  })
  it('a moved booking is the same entry with a higher counter; a cancelled one removes it', () => {
    const moved = inviteFile({ ...event, sequence: 1, start: '2026-12-04T13:00:00.000Z', end: '2026-12-04T15:00:00.000Z' }, 'Product')
    expect(moved).toContain('UID:bkg_abc@example.test\r\n')
    expect(moved).toContain('SEQUENCE:1\r\n')
    expect(moved).toContain('DTSTART:20261204T130000Z\r\n')
    const cancelled = inviteFile({ ...event, sequence: 2, cancelled: true }, 'Product')
    expect(cancelled).toContain('METHOD:CANCEL\r\n')
    expect(cancelled).toContain('STATUS:CANCELLED\r\n')
    expect(cancelled).toContain('UID:bkg_abc@example.test\r\n')
    expect(cancelled).toContain('SEQUENCE:2\r\n')
  })
  it('the same booking always makes the same file', () => {
    expect(inviteFile(event, 'Product')).toBe(inviteFile({ ...event }, 'Product'))
  })
  it('long lines are folded at 75 bytes, never inside a character', () => {
    const long = `SUMMARY:${'é'.repeat(80)}`
    const folded = foldLine(long)
    const lines = folded.split('\r\n')
    expect(lines.length).toBeGreaterThan(2)
    for (const line of lines) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75)
    expect(lines.slice(1).every((line) => line.startsWith(' '))).toBe(true)
    expect(lines.map((line, n) => (n === 0 ? line : line.slice(1))).join('')).toBe(long)
    expect(foldLine('SUMMARY:short')).toBe('SUMMARY:short')
    expect(icsText('a\\b;c,d\ne')).toBe('a\\\\b\\;c\\,d\\ne')
    expect(icsTime('2026-12-03T13:05:09.000Z')).toBe('20261203T130509Z')
  })
  it('a feed is one calendar of many events, with a name', () => {
    const file = feedFile([event, { ...event, uid: 'bkg_def@example.test', summary: 'Blocked' }], 'Product', 'Harbor Lane bookings')
    expect(file.match(/BEGIN:VEVENT/g)).toHaveLength(2)
    expect(file).toContain('X-WR-CALNAME:Harbor Lane bookings\r\n')
    expect(file).toContain('METHOD:PUBLISH\r\n')
  })
  it('a booking\'s invite keeps one id for its life, and says the right thing to each side', () => {
    const row = { id: 'bkg_1', tenant_id: 't', quote_id: 'q', kind: 'job', source: 'estimate', status: 'booked', window_start: event.start, window_end: event.end, busy_until: event.end, time_needed: '2h', cancelled_by: null, cancelled_at: null, change_count: 3, reminder_sent_at: null, contact_name: null, contact_email: null, contact_phone: null, address: null, note: null, created_at: event.stamp, updated_at: event.stamp } as BookingRow
    const facts = { businessName: 'Harbor Lane', customerName: 'Dana Reyes', serviceName: 'Exterior walls', address: '14 Harbor Lane', phone: '(555) 201-3434', locale: 'en-US' }
    const forCustomer = bookingEvent(row, facts, 'customer', NY)
    const forBusiness = bookingEvent(row, facts, 'business', NY)
    expect(forCustomer.uid).toBe(forBusiness.uid)
    expect(forCustomer.uid.startsWith('bkg_1@')).toBe(true)
    expect(forCustomer.sequence).toBe(3)
    expect(forCustomer.summary).toBe('Harbor Lane: Exterior walls')
    expect(forBusiness.summary).toBe('Dana Reyes: Exterior walls')
    expect(forCustomer.description).toBe('Arriving 8 to 10 am (Eastern Time), about 2 hours.')
    expect(forCustomer.description).not.toContain('555')
    expect(forBusiness.description).toContain('Phone: (555) 201-3434')
    expect(bookingEvent({ ...row, status: 'cancelled' }, facts, 'customer', NY).cancelled).toBe(true)
  })
})

// ---------------------------------------------------------------------------
describe('changing and cancelling: the cut-off', () => {
  const start = '2026-12-03T13:00:00.000Z'
  const hoursBefore = (n: number) => new Date(Date.parse(start) - n * 3_600_000)
  it('a customer may change or cancel until the business\'s cut-off, and not after', () => {
    const booking = { window_start: start, status: 'booked' as const }
    expect(customerCanChange(booking, 24, hoursBefore(48))).toBe(true)
    expect(customerCanChange(booking, 24, hoursBefore(24.01))).toBe(true)
    expect(customerCanChange(booking, 24, hoursBefore(24))).toBe(false)
    expect(customerCanChange(booking, 24, hoursBefore(1))).toBe(false)
    expect(customerCanChange(booking, 2, hoursBefore(3))).toBe(true)
    expect(customerCanChange(booking, 72, hoursBefore(48))).toBe(false)
  })
  it('never after it has started, and never a cancelled one', () => {
    expect(customerCanChange({ window_start: start, status: 'booked' }, 2, new Date(Date.parse(start) + 60_000))).toBe(false)
    expect(customerCanChange({ window_start: start, status: 'cancelled' }, 24, hoursBefore(100))).toBe(false)
  })
  it('the customer is told how late they may change it', () => {
    expect(changeNote(24)).toBe('You can change or cancel this time from your quote page up to 24 hours before.')
    expect(changeNote(48)).toContain('2 days before')
    expect(changeNote(2)).toContain('2 hours before')
  })
})

describe('the reminder: which bookings are due', () => {
  const now = new Date('2026-12-02T08:00:00.000Z')
  const inHours = (n: number) => new Date(now.getTime() + n * 3_600_000).toISOString()
  const booking = (over: Partial<Pick<BookingRow, 'status' | 'kind' | 'reminder_sent_at' | 'window_start'>> = {}) => ({ status: 'booked' as const, kind: 'job' as const, reminder_sent_at: null, window_start: inHours(24), ...over })
  it('a booking that starts within the next 36 hours', () => {
    expect(reminderDue(booking(), now)).toBe(true)
    expect(reminderDue(booking({ window_start: inHours(36) }), now)).toBe(true)
    expect(reminderDue(booking({ window_start: inHours(36.5) }), now)).toBe(false)
    expect(reminderDue(booking({ window_start: inHours(72) }), now)).toBe(false)
    expect(CALENDAR.reminderWithinHours).toBe(36)
  })
  it('never twice, never one that has started, been cancelled, or is blocked time', () => {
    expect(reminderDue(booking({ reminder_sent_at: inHours(-1) }), now)).toBe(false)
    expect(reminderDue(booking({ window_start: inHours(-1) }), now)).toBe(false)
    expect(reminderDue(booking({ status: 'cancelled' }), now)).toBe(false)
    expect(reminderDue(booking({ kind: 'block' }), now)).toBe(false)
    expect(reminderDue(booking({ kind: 'visit' }), now)).toBe(true)
  })
})

// ---------------------------------------------------------------------------
describe('accepting, with and without a time', () => {
  const good = { address: '14 Harbor Lane', phone: '(555) 201-3434' }
  it('the three choices a customer is offered are unchanged', () => {
    expect(TIMING_CHOICES.map((c) => c.value)).toEqual(['asap', 'two_weeks', 'flexible'])
    expect(checkAcceptance({ ...good, timing: 'flexible' }).ok).toBe(true)
    // a picked time is never one of the choices
    expect(checkAcceptance({ ...good, timing: BOOKED_TIMING }).ok).toBe(false)
    expect(checkAcceptance({ ...good, timing: NO_TIME_TIMING }).ok).toBe(false)
  })
  it('a picked time needs two instants in order, and the same address and phone', () => {
    const window = { start: '2026-12-03T13:00:00.000Z', end: '2026-12-03T15:00:00.000Z' }
    const ok = checkAcceptanceWithTime({ ...good, window })
    expect(ok.ok && ok.value).toMatchObject({ timing: 'booked', timingNote: null, window, address: '14 Harbor Lane' })
    expect(checkAcceptanceWithTime({ ...good, window: { start: window.end, end: window.start } })).toMatchObject({ ok: false, errors: { window: 'Please pick a time.' } })
    expect(checkAcceptanceWithTime({ ...good, window: { start: 'soon', end: 'later' } }).ok).toBe(false)
    expect(checkAcceptanceWithTime({ ...good }).ok).toBe(false)
    expect(checkAcceptanceWithTime({ window, address: 'x', phone: '1' })).toMatchObject({ ok: false, errors: { address: expect.any(String), phone: expect.any(String) } })
  })
  it('the business reads what happened', () => {
    expect(timingLabel('asap')).toBe('As soon as possible')
    expect(timingLabel(BOOKED_TIMING)).toBe('Picked a time')
    expect(timingLabel(NO_TIME_TIMING)).toBe('Could not pick a time online. Please arrange one with them.')
  })
})

// ---------------------------------------------------------------------------
describe('emails', () => {
  const accepted = { businessName: 'Harbor Lane', customerName: 'Dana Reyes', serviceName: 'Exterior walls', totalFormatted: '$1,200.00', dashboardUrl: 'https://example.test/app/quotes/q' }
  const step = { timing: 'As soon as possible', timingNote: null, address: '14 Harbor Lane', phone: '(555) 201-3434' }
  it('"accepted" without a booked time is exactly what it was', () => {
    const html = generateQuoteAcceptedEmailHtml({ ...accepted, nextStep: step })
    expect(html).toContain('When suits them')
    expect(html).toContain('The customer is expecting to hear from you — reaching out quickly keeps the momentum going.')
    expect(html).not.toContain('Booked time')
    expect(html).not.toContain('calendar')
    // an empty `booked` is no booked time
    expect(generateQuoteAcceptedEmailHtml({ ...accepted, nextStep: { ...step, booked: null } })).toBe(html)
    expect(generateQuoteAcceptedEmailHtml({ ...accepted, nextStep: { ...step, booked: '' } })).toBe(html)
  })
  it('"accepted" with a booked time carries it in place of "When suits them"', () => {
    const html = generateQuoteAcceptedEmailHtml({ ...accepted, nextStep: { ...step, timing: 'Picked a time', booked: 'Thursday, December 3, arriving 8 to 10 am, about 2 hours' } })
    expect(html).toContain('Booked time')
    expect(html).toContain('Thursday, December 3, arriving 8 to 10 am, about 2 hours')
    expect(html).not.toContain('When suits them')
    expect(html).toContain('The time is in your calendar')
  })
  const time = { day: 'Thursday, December 3', window: '8 to 10 am', about: 'about 2 hours', zone: 'Eastern Time' }
  const base = { businessName: 'Harbor <Lane>', customerName: 'Dana', serviceName: 'Exterior walls', time, address: '14 Harbor Lane', quoteViewUrl: 'https://example.test/q/1?token=t', brand: { logoUrl: null, showPoweredBy: true } }
  it('the customer\'s four emails say the time, in the shared page, and escape what a business typed', () => {
    for (const kind of ['booked', 'moved', 'cancelled', 'reminder'] as const) {
      const html = generateBookingEmailHtml({ ...base, kind, by: 'customer', changeNote: changeNote(24) })
      expect(html).toContain('Thursday, December 3')
      expect(html).toContain('Arriving 8 to 10 am')
      expect(html).toContain('Eastern Time')
      expect(html).toContain('Harbor &lt;Lane&gt;')
      expect(html).not.toContain('Harbor <Lane>')
      // the one page every email is put in: light colours declared, the fixed card
      expect(html).toContain('<meta name="color-scheme" content="light only">')
      expect(html).toContain('data-role="email-card"')
      expect(html).toContain('data-role="powered-by"')
    }
    expect(generateBookingEmailHtml({ ...base, kind: 'booked' })).toContain('adds it to your calendar')
    expect(generateBookingEmailHtml({ ...base, kind: 'moved', previous: { ...time, day: 'Wednesday, December 2' } })).toContain('It was Wednesday, December 2, arriving 8 to 10 am.')
    expect(generateBookingEmailHtml({ ...base, kind: 'cancelled', by: 'business' })).toContain('has cancelled this time')
    expect(generateBookingEmailHtml({ ...base, kind: 'cancelled', by: 'customer' })).toContain('Your accepted quote stands')
    expect(generateBookingEmailHtml({ ...base, kind: 'reminder', invite: false })).not.toContain('calendar file')
    expect(generateBookingEmailHtml({ ...base, kind: 'booked', brand: { logoUrl: null, showPoweredBy: false } })).not.toContain('data-role="powered-by"')
  })
  it('subjects name the business and the day', () => {
    expect(bookingEmailSubject('booked', 'Harbor Lane', 'Thursday, December 3')).toBe('Booked with Harbor Lane: Thursday, December 3')
    expect(bookingEmailSubject('moved', 'Harbor Lane', 'Friday, December 4')).toContain('has moved to Friday, December 4')
    expect(bookingEmailSubject('cancelled', 'Harbor Lane', 'x')).toBe('Your booking with Harbor Lane is cancelled')
    expect(bookingEmailSubject('reminder', 'Harbor Lane', 'Thursday, December 3')).toBe('Reminder: Harbor Lane, Thursday, December 3')
  })
  it('the business is told when a customer moves or cancels, with no "Powered by"', () => {
    const moved = generateBookingChangedEmailHtml({ kind: 'moved', customerName: 'Dana Reyes', serviceName: 'Exterior walls', time, previous: { ...time, day: 'Wednesday, December 2' }, address: '14 Harbor Lane', phone: '(555) 201-3434', dashboardUrl: 'https://example.test/app/quotes/q' })
    expect(moved).toContain('Dana Reyes moved their booking')
    expect(moved).toContain('It was Wednesday, December 2')
    expect(moved).not.toContain('data-role="powered-by"')
    const cancelled = generateBookingChangedEmailHtml({ kind: 'cancelled', customerName: 'Dana Reyes', serviceName: 'Exterior walls', time, dashboardUrl: 'https://example.test/app/quotes/q' })
    expect(cancelled).toContain('Dana Reyes cancelled their booking')
    expect(cancelled).toContain('their quote is still accepted')
  })
})

describe('sending: an attachment only when there is one', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })
  it('an email with no attachment is the request it always was; with one, the file is added', async () => {
    vi.stubEnv('POSTMARK_API_TOKEN', 'test-token')
    vi.stubEnv('POSTMARK_FROM_EMAIL', 'quotes@example.test')
    const sent: Array<Record<string, unknown>> = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => {
      sent.push(JSON.parse(init.body) as Record<string, unknown>)
      return { ok: true, json: async () => ({ MessageID: 'm' }) }
    }))
    const message = { from: { kind: 'business' as const }, to: 'owner@example.test', subject: 'Quote accepted', htmlBody: '<p>Hello</p>' }
    await sendEmail(message)
    await sendEmail({ ...message, attachments: [] })
    await sendEmail({ ...message, attachments: [{ name: 'booking.ics', content: 'BEGIN:VCALENDAR\r\n', contentType: 'text/calendar; charset=utf-8' }] })
    expect(Object.keys(sent[0]!)).toEqual(['From', 'To', 'Subject', 'HtmlBody', 'TextBody', 'MessageStream'])
    expect(JSON.stringify(sent[1])).toBe(JSON.stringify(sent[0]))
    expect(sent[2]!.Attachments).toEqual([{ Name: 'booking.ics', Content: Buffer.from('BEGIN:VCALENDAR\r\n').toString('base64'), ContentType: 'text/calendar; charset=utf-8' }])
  })
})

// ---------------------------------------------------------------------------
describe('the notification', () => {
  const facts = { quoteId: 'q1', tenantId: 't1', customerName: 'Dana Reyes', serviceName: 'Exterior walls', total: 1200, currency: 'USD', locale: 'en-US' }
  const store = (claims: string[]): PushStore => ({
    quote: async () => facts,
    devices: async () => [{ token: 'ExponentPushToken[abc]', prefs: { newRequest: true, accepted: true, question: true } }],
    claim: async (_t, _q, key) => {
      if (claims.includes(key)) return false
      claims.push(key)
      return true
    },
    removeTokens: async () => undefined,
    saveTickets: async () => undefined,
  })
  const sender = (claims: string[], bodies: string[]) => ({
    store: store(claims),
    fetch: async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as Array<{ body: string }>
      if (Array.isArray(body)) bodies.push(...body.map((m) => m.body))
      return { ok: true, status: 200, json: async () => ({ data: Array.isArray(body) ? body.map(() => ({ status: 'ok', id: 'x' })) : {} }) }
    },
  })
  it('"accepted" is what it was, and carries the booked time when there is one', async () => {
    const claims: string[] = []
    const bodies: string[] = []
    await sendBusinessPush(sender(claims, bodies), 'accepted', 'q1')
    expect(bodies).toEqual(['Dana Reyes accepted your estimate: $1,200.00'])
    expect(claims).toEqual(['accepted'])
    const say = acceptedPushWithTime({ window_start: '2026-12-03T13:00:00.000Z', window_end: '2026-12-03T15:00:00.000Z' }, NY, 'en-US')
    expect(say('Dana Reyes accepted your estimate: $1,200.00')).toBe('Dana Reyes accepted your estimate: $1,200.00. Booked Thu, Dec 3, 8 to 10 am')
  })
  it('a moved or cancelled booking notifies once per change, on its own key', async () => {
    const claims: string[] = []
    const bodies: string[] = []
    const moved = { ...sender(claims, bodies), say: () => 'Dana Reyes moved their booking to Friday, December 4, 8 to 10 am', eventKey: 'booking_moved:bkg_1:1' }
    await sendBusinessPush(moved, 'accepted', 'q1')
    await sendBusinessPush(moved, 'accepted', 'q1')
    await sendBusinessPush({ ...moved, eventKey: 'booking_moved:bkg_1:2' }, 'accepted', 'q1')
    expect(bodies).toEqual(['Dana Reyes moved their booking to Friday, December 4, 8 to 10 am', 'Dana Reyes moved their booking to Friday, December 4, 8 to 10 am'])
    expect(claims).toEqual(['booking_moved:bkg_1:1', 'booking_moved:bkg_1:2'])
  })
})

// ---------------------------------------------------------------------------
describe('the calendar feed\'s address', () => {
  it('a long random secret, kept only as its hash', () => {
    const a = newFeedSecret()
    const b = newFeedSecret()
    expect(a.secret).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(a.secret).not.toBe(b.secret)
    expect(a.hash).toBe(hashFeedSecret(a.secret))
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/)
    expect(a.hash).not.toContain(a.secret)
  })
  it('the address ends in .ics, and only a real secret is read from one', () => {
    const { secret } = newFeedSecret()
    const address = feedAddress('https://example.test/', secret)
    expect(address).toBe(`https://example.test/api/public/calendar/${secret}.ics`)
    expect(feedSecretFrom(`${secret}.ics`)).toBe(secret)
    expect(feedSecretFrom(secret)).toBe(secret)
    for (const bad of ['', 'short.ics', `${secret}x.ics`, '../../etc/passwd', `${secret.slice(0, 42)}!.ics`]) expect(feedSecretFrom(bad)).toBeNull()
  })
})

// ---------------------------------------------------------------------------
describe('getting set up', () => {
  const done = { hasService: true, pricesCheckedAt: 'x', quoteLinkCopiedAt: 'x', quoteLinkFirstVisitAt: null, hasRealRequest: true }
  it('a business the calendar is not open for has the four steps it always had', () => {
    const list = buildChecklist(done)
    expect(list.steps.map((s) => s.id)).toEqual(['service', 'prices', 'share', 'first_request'])
    expect(list.complete).toBe(true)
  })
  it('one it is open for has "Set your availability", done when availability is saved', () => {
    const open = buildChecklist({ ...done, availabilitySaved: false })
    expect(open.steps.map((s) => s.id)).toEqual(['service', 'prices', 'share', 'availability', 'first_request'])
    expect(open.steps[3]).toEqual({ id: 'availability', label: 'Set your availability', completed: false, href: '/app/calendar/availability' })
    expect(open.complete).toBe(false)
    expect(buildChecklist({ ...done, availabilitySaved: true }).complete).toBe(true)
  })
})
