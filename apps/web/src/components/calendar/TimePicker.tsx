'use client'

import { useId, useMemo, useState } from 'react'
import type { CalendarWindow, QuoteTimesResponse } from '@qolumns/shared'
import { dayLabel, windowLabel } from '@/lib/calendar/words'
import { addDays, splitDate, wallClock, weekdayOf, type CivilDate } from '@/lib/calendar/zone'

/**
 * T-213: picking an arrival window from a business's free times. One component for the customer
 * who accepts, the customer who changes their time, and the business moving a booking.
 *
 * - The three soonest free windows are large choices; "More dates" opens a calendar with the free
 *   days marked, and that day's windows under it.
 * - Every time is in the business's time zone, named once under the choices.
 * - A line says what is picked ("Tuesday 3 December, arriving 8 to 10 am, about 2 hours") and is
 *   read out when it changes. Its short entrance is the one motion here (the global reduced-motion
 *   rule stills it).
 * - Rows to tap are 48 px. On a phone the free days are large buttons in a wrapping grid (a month
 *   grid's seven columns leave each day under 44 px there); from 640 px they are a month calendar
 *   with the free days marked. Radios and buttons are the browser's own, so the keyboard and a
 *   screen reader work without anything extra.
 */

const SOONEST = 3
const same = (a: { start: string; end: string } | null | undefined, b: { start: string; end: string }) => !!a && a.start === b.start && a.end === b.end

export function pickedLine(window: { start: string; end: string }, times: Pick<QuoteTimesResponse, 'timeZone' | 'locale' | 'about'>): string {
  return `${dayLabel(wallClock(Date.parse(window.start), times.timeZone).date, times.locale)}, arriving ${windowLabel(window, times.timeZone)}, ${times.about}`
}

export function TimePicker({
  times,
  value,
  onChange,
  legend = 'Pick a time',
}: {
  times: QuoteTimesResponse
  value: CalendarWindow | null
  onChange: (window: CalendarWindow) => void
  legend?: string
}) {
  const id = useId()
  const [more, setMore] = useState(false)
  const valueDate = value ? wallClock(Date.parse(value.start), times.timeZone).date : null
  const [day, setDay] = useState<CivilDate | null>(null)
  const shownDay = day ?? valueDate ?? times.days[0]?.date ?? null
  const soonest = useMemo(() => times.days.flatMap((d) => d.windows).slice(0, SOONEST), [times.days])
  const byDate = useMemo(() => new Map(times.days.map((d) => [d.date, d.windows])), [times.days])
  // the calendar opens on the week of the first free day, not on an empty one
  const firstFree = times.days[0]?.date ?? times.from
  const weeks = useMemo(() => calendarWeeks(firstFree, times.to, times.locale), [firstFree, times.to, times.locale])
  const dayWindows = shownDay ? (byDate.get(shownDay) ?? []) : []
  const row = 'flex min-h-[48px] cursor-pointer items-center gap-3 rounded-xl border border-field bg-white px-4 py-3 transition has-[:checked]:border-primary has-[:checked]:bg-mint'

  return (
    <fieldset data-testid="time-picker">
      <legend className="mb-2 text-[13px] font-semibold text-text-primary">{legend}</legend>
      <div className="space-y-2" role="radiogroup" aria-label="Soonest times">
        {soonest.map((w) => (
          <label key={w.start} className={row} data-testid="soonest-time">
            <input type="radio" name={`${id}-soonest`} checked={same(value, w)} onChange={() => onChange(w)} className="h-[18px] w-[18px] shrink-0 accent-[var(--color-primary)]" />
            <span className="min-w-0">
              <span className="block text-base font-semibold text-text-primary">{dayLabel(wallClock(Date.parse(w.start), times.timeZone).date, times.locale)}</span>
              <span className="figure block text-sm text-text-secondary">{windowLabel(w, times.timeZone)}</span>
            </span>
          </label>
        ))}
      </div>

      <button
        type="button"
        onClick={() => setMore((open) => !open)}
        aria-expanded={more}
        aria-controls={`${id}-more`}
        className="mt-3 inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-1 text-sm font-semibold text-primary underline underline-offset-4"
        data-testid="more-dates"
      >
        {more ? 'Fewer dates' : 'More dates'}
      </button>

      {more && (
        <div id={`${id}-more`} className="mt-2 rounded-2xl border border-border bg-white p-3 sm:p-4" data-testid="more-dates-panel">
          {/* a phone: the free days themselves, as large buttons */}
          <div className="grid grid-cols-[repeat(auto-fill,minmax(3.5rem,1fr))] gap-2 sm:hidden" data-testid="free-day-chips">
            {times.days.map((d) => {
              const chosen = shownDay === d.date
              return (
                <button
                  key={d.date}
                  type="button"
                  onClick={() => setDay(d.date)}
                  aria-pressed={chosen}
                  aria-label={`${dayLabel(d.date, times.locale)}, ${d.windows.length} ${d.windows.length === 1 ? 'time' : 'times'} free`}
                  data-testid="free-day-chip"
                  data-date={d.date}
                  className={`flex h-14 flex-col items-center justify-center rounded-lg border transition ${chosen ? 'border-primary bg-primary text-on-primary' : 'border-field bg-white text-text-primary'}`}
                >
                  <span className="text-xs">{shortWeekday(d.date, times.locale)}</span>
                  <span className="figure text-sm font-semibold">{shortDate(d.date, times.locale)}</span>
                </button>
              )
            })}
          </div>

          {/* from 640 px: a month calendar with the free days marked */}
          <div className="hidden sm:block">
          <div className="grid grid-cols-7 gap-1 text-center" aria-hidden="true">
            {weeks.head.map((name) => (
              <span key={name} className="pb-1 text-xs font-semibold text-text-muted">{name}</span>
            ))}
          </div>
          <div className="space-y-1">
            {weeks.rows.map((week) => (
              <div key={week.key}>
                {week.month && <p className="mb-1 mt-2 text-xs font-semibold uppercase tracking-[0.14em] text-text-muted">{week.month}</p>}
                <div className="grid grid-cols-7 gap-1">
                  {week.days.map((date, i) => {
                    if (!date) return <span key={`${week.key}-${i}`} />
                    const free = byDate.get(date)?.length ?? 0
                    const number = splitDate(date)[2]
                    if (free === 0) {
                      return (
                        <span key={date} className="figure flex h-11 items-center justify-center rounded-lg text-sm text-text-muted" aria-hidden="true">
                          {number}
                        </span>
                      )
                    }
                    const chosen = shownDay === date
                    return (
                      <button
                        key={date}
                        type="button"
                        onClick={() => setDay(date)}
                        aria-pressed={chosen}
                        aria-label={`${dayLabel(date, times.locale)}, ${free} ${free === 1 ? 'time' : 'times'} free`}
                        data-testid="free-day"
                        data-date={date}
                        className={`figure flex h-11 items-center justify-center rounded-lg border text-sm font-semibold transition ${chosen ? 'border-primary bg-primary text-on-primary' : 'border-field bg-white text-text-primary hover:bg-mint'}`}
                      >
                        {number}
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
          </div>

          {shownDay && (
            <div className="mt-4 border-t border-border pt-4">
              <p className="mb-2 text-sm font-semibold text-text-primary" data-testid="shown-day">{dayLabel(shownDay, times.locale)}</p>
              <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={`Times on ${dayLabel(shownDay, times.locale)}`}>
                {dayWindows.map((w) => (
                  <label key={w.start} className={row} data-testid="day-time">
                    <input type="radio" name={`${id}-day`} checked={same(value, w)} onChange={() => onChange(w)} className="h-[18px] w-[18px] shrink-0 accent-[var(--color-primary)]" />
                    <span className="figure text-sm text-text-primary">{windowLabel(w, times.timeZone)}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      <p className="mt-3 text-xs text-text-muted" data-testid="time-zone-note">Times are in {times.zone}.</p>
      {/* what is picked, said in one line and read out when it changes; its short entrance is the one motion here */}
      <p className="mt-2 min-h-[3rem] text-sm font-semibold text-text-primary" aria-live="polite" data-testid="picked-line">
        {value && (
          <span key={value.start} className="block animate-fade-in-up rounded-xl bg-mint px-4 py-3">
            {pickedLine(value, times)}
          </span>
        )}
      </p>
    </fieldset>
  )
}

const utcDay = (date: CivilDate) => {
  const [y, m, d] = splitDate(date)
  return new Date(Date.UTC(y, m - 1, d))
}
/** "Tue" */
const shortWeekday = (date: CivilDate, locale: string) => new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(utcDay(date))
/** "1 Dec" (or "Dec 1") */
const shortDate = (date: CivilDate, locale: string) => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(utcDay(date))

/** The days from `from` to `to` as rows of a week, the first row of each month named */
function calendarWeeks(from: CivilDate, to: CivilDate, locale: string): { head: string[]; rows: Array<{ key: string; month: string | null; days: Array<CivilDate | null> }> } {
  // the week starts on Sunday where the region's calendars do, on Monday elsewhere
  const firstDay = locale === 'en-US' ? 0 : 1
  const names = Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 7 + ((firstDay + i) % 7)))))
  const rows: Array<{ key: string; month: string | null; days: Array<CivilDate | null> }> = []
  let start = addDays(from, -((weekdayOf(from) - firstDay + 7) % 7))
  let lastMonth = ''
  for (let guard = 0; start <= to && guard < 60; guard++) {
    const days = Array.from({ length: 7 }, (_, i) => addDays(start, i)).map((d) => (d >= from && d <= to ? d : null))
    const first = days.find((d): d is CivilDate => d !== null)
    if (first) {
      const [y, m] = splitDate(first)
      const month = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1)))
      rows.push({ key: start, month: month !== lastMonth ? month : null, days })
      lastMonth = month
    }
    start = addDays(start, 7)
  }
  return { head: names, rows }
}
