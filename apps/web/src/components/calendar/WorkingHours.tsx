'use client'

import { WEEKDAYS, type Availability } from '@/lib/calendar/availability'
import { clockText, parseClock } from '@/lib/calendar/zone'

/**
 * T-213, T-216: a business's working days and hours: one row a day, Monday first. ONE editor,
 * used by the calendar's Availability page and by the assistant's setup (which saves it to the
 * same calendar): there is one place a business's hours are kept, not two.
 */

const field = 'min-h-[44px] rounded-lg border border-field bg-white px-3 text-sm text-text-primary focus:outline-none focus:ring-2 disabled:bg-surface disabled:text-text-muted'
// Monday first on the screen; the stored week is Sunday first
const SCREEN_ORDER = [1, 2, 3, 4, 5, 6, 0]

export function WorkingHours({ week, onChange, error }: { week: Availability['week']; onChange: (week: Availability['week']) => void; error?: string }) {
  const setDay = (day: number, patch: Partial<Availability['week'][number]>) => onChange(week.map((d, i) => (i === day ? { ...d, ...patch } : d)))
  return (
    <>
      <ul className="mt-3 divide-y divide-border">
        {SCREEN_ORDER.map((day) => {
          const hours = week[day]!
          const name = WEEKDAYS[day]!
          return (
            <li key={day} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2" data-testid="weekday" data-day={name}>
              <label className="flex min-h-[44px] w-36 cursor-pointer items-center gap-2.5 text-sm font-semibold text-text-primary">
                <input type="checkbox" checked={hours.open} onChange={(e) => setDay(day, { open: e.target.checked })} className="h-[18px] w-[18px] accent-[var(--color-primary)]" />
                {name}
              </label>
              {hours.open ? (
                <div className="flex items-center gap-2">
                  <input type="time" step={1800} aria-label={`${name} start`} value={clockText(hours.start)} onChange={(e) => setDay(day, { start: parseClock(e.target.value) ?? hours.start })} className={`${field} figure`} />
                  <span className="text-sm text-text-muted">to</span>
                  <input type="time" step={1800} aria-label={`${name} finish`} value={clockText(Math.min(hours.end, 24 * 60 - 1))} onChange={(e) => setDay(day, { end: parseClock(e.target.value) ?? hours.end })} className={`${field} figure`} />
                </div>
              ) : (
                <span className="text-sm text-text-muted">Closed</span>
              )}
            </li>
          )
        })}
      </ul>
      {error && <p className="mt-1 text-xs text-danger">{error}</p>}
    </>
  )
}
