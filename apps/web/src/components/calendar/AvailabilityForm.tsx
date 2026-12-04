'use client'

import { useEffect, useState } from 'react'
import { CALENDAR, checkAvailability, type Availability, type AvailabilityErrors, type DayOff } from '@/lib/calendar/availability'
import Link from 'next/link'
import { WorkingHours } from './WorkingHours'

/**
 * T-213: a business's availability, on one screen. The defaults (Monday to Friday, 8 to 5,
 * two-hour arrival windows, from tomorrow, four weeks ahead, 30 minutes between bookings) are
 * filled in, so saving takes one press. Once saved, a customer who accepts picks an arrival time
 * from the business's free times.
 */

interface Answer {
  saved: boolean
  availability: Availability
  timeZone: string
  zone: string
  timeZoneSet: boolean
  feed: { made: boolean; madeAt: string | null }
}

const field = 'min-h-[44px] rounded-lg border border-field bg-white px-3 text-sm text-text-primary focus:outline-none focus:ring-2 disabled:bg-surface disabled:text-text-muted'
const label = 'mb-1 block text-sm font-semibold text-text-primary'
const help = 'mt-1 text-xs text-text-muted'

function zones(): string[] {
  try {
    return (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? []
  } catch {
    return []
  }
}

export function AvailabilityForm() {
  const [data, setData] = useState<Answer | null>(null)
  const [failed, setFailed] = useState(false)
  const [value, setValue] = useState<Availability | null>(null)
  const [timeZone, setTimeZone] = useState('')
  const [errors, setErrors] = useState<AvailabilityErrors & { timeZone?: string }>({})
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [newOff, setNewOff] = useState<DayOff>({ from: '', to: '', note: '' })

  useEffect(() => {
    fetch('/api/calendar/availability')
      .then((res) => (res.ok ? (res.json() as Promise<Answer>) : Promise.reject(new Error('failed'))))
      .then((json) => {
        setData(json)
        setValue(json.availability)
        // the business's own zone once it has one; the browser's until then
        setTimeZone(json.timeZoneSet ? json.timeZone : Intl.DateTimeFormat().resolvedOptions().timeZone || json.timeZone)
      })
      .catch(() => setFailed(true))
  }, [])

  if (failed) return <p role="alert" className="rounded-xl border border-danger-line bg-danger-light px-4 py-3 text-sm text-danger">Your availability could not be loaded. Reload the page to try again.</p>
  if (!data || !value) return <p className="text-sm text-text-secondary" role="status">Loading your availability…</p>

  const set = (patch: Partial<Availability>) => {
    setValue({ ...value, ...patch })
    setNote(null)
  }

  async function save() {
    if (!value) return
    const check = checkAvailability(value)
    if (!check.ok) {
      setErrors(check.errors)
      setError('Check the parts marked below.')
      return
    }
    setBusy(true)
    setErrors({})
    setError(null)
    try {
      const res = await fetch('/api/calendar/availability', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ availability: value, timeZone }) })
      const json = (await res.json().catch(() => null)) as { error?: { message?: string; fields?: AvailabilityErrors & { timeZone?: string } } } | null
      if (!res.ok) {
        setErrors(json?.error?.fields ?? {})
        setError(json?.error?.message || 'Your availability could not be saved. Please try again.')
        return
      }
      setData((now) => (now ? { ...now, saved: true, timeZoneSet: true, timeZone } : now))
      setNote(value.customersPick ? 'Saved. A customer who accepts now picks an arrival time from your free times.' : 'Saved. Customers are not asked to pick a time.')
    } catch {
      setError('We could not reach the server. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  const section = 'border-t border-border pt-6 mt-6 first:mt-0 first:border-t-0 first:pt-0'
  const allZones = zones()

  return (
    <div data-testid="availability-form">
      <form
        className="rounded-2xl bg-white p-5 shadow-warm-md sm:p-6"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        {!data.saved && (
          <p className="mb-6 rounded-xl bg-mist px-4 py-3 text-sm text-text-primary" data-testid="availability-intro">
            These are a starting point. Change what is different for you, then save. Customers see no change until you do.
          </p>
        )}

        <section className={section} aria-labelledby="av-zone">
          <h2 id="av-zone" className="font-display text-base font-bold text-text-primary">Time zone</h2>
          {data.timeZoneSet ? (
            <p className="mt-1 text-sm text-text-secondary" data-testid="time-zone-set">
              Your times are in <span className="font-semibold text-text-primary">{data.zone}</span> ({data.timeZone.replace(/_/g, ' ')}). You can change it in <a href="/app/settings" className="font-semibold text-primary underline underline-offset-2">Settings</a>.
            </p>
          ) : (
            <div className="mt-2 max-w-sm">
              <label htmlFor="av-time-zone" className={label}>Your time zone</label>
              {allZones.length > 0 ? (
                <select id="av-time-zone" value={timeZone} onChange={(e) => setTimeZone(e.target.value)} className={`${field} w-full`}>
                  {!allZones.includes(timeZone) && <option value={timeZone}>{timeZone.replace(/_/g, ' ')}</option>}
                  {allZones.map((z) => (
                    <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>
                  ))}
                </select>
              ) : (
                <input id="av-time-zone" type="text" value={timeZone} onChange={(e) => setTimeZone(e.target.value)} className={`${field} w-full`} />
              )}
              {errors.timeZone && <p className="mt-1 text-xs text-danger">{errors.timeZone}</p>}
              <p className={help}>Every time on your calendar and your customers&apos; estimate pages is in this zone.</p>
            </div>
          )}
        </section>

        <section className={section} aria-labelledby="av-hours">
          <h2 id="av-hours" className="font-display text-base font-bold text-text-primary">Working days and hours</h2>
          {/* T-216: the one editor of a business's hours, shared with the assistant's setup */}
          <WorkingHours week={value.week} onChange={(week) => set({ week })} error={errors.week} />
        </section>

        <section className={section} aria-labelledby="av-booking">
          <h2 id="av-booking" className="font-display text-base font-bold text-text-primary">How customers book</h2>
          <fieldset className="mt-3">
            <legend className={label}>Arrival window customers pick</legend>
            <div className="flex flex-wrap gap-2">
              {CALENDAR.windows.map((w) => (
                <label key={w.key} className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg border border-field bg-white px-4 text-sm text-text-primary has-[:checked]:border-primary has-[:checked]:bg-mint">
                  <input type="radio" name="av-window" checked={value.window === w.key} onChange={() => set({ window: w.key })} className="h-4 w-4 accent-[var(--color-primary)]" />
                  {w.label}
                </label>
              ))}
            </div>
            <p className={help}>You arrive some time inside the window. A shorter window is a firmer promise.</p>
          </fieldset>

          <div className="mt-5 grid gap-5 sm:grid-cols-2">
            <div>
              <label htmlFor="av-notice" className={label}>Notice you need</label>
              <select id="av-notice" value={value.notice} onChange={(e) => set({ notice: e.target.value as Availability['notice'] })} className={`${field} w-full`}>
                {CALENDAR.notices.map((n) => (
                  <option key={n.key} value={n.key}>{n.label}</option>
                ))}
              </select>
              <p className={help}>The soonest a customer can book.</p>
            </div>
            <div>
              <label htmlFor="av-horizon" className={label}>How far ahead customers can book</label>
              <select id="av-horizon" value={value.horizonWeeks} onChange={(e) => set({ horizonWeeks: Number(e.target.value) })} className={`${field} w-full`}>
                {CALENDAR.horizons.map((weeks) => (
                  <option key={weeks} value={weeks}>{weeks} weeks</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="av-gap" className={label}>Gap between bookings, for travel</label>
              <select id="av-gap" value={value.gapMinutes} onChange={(e) => set({ gapMinutes: Number(e.target.value) })} className={`${field} w-full`}>
                {(CALENDAR.gaps as readonly number[]).concat((CALENDAR.gaps as readonly number[]).includes(value.gapMinutes) ? [] : [value.gapMinutes]).sort((a, b) => a - b).map((minutes) => (
                  <option key={minutes} value={minutes}>{minutes === 0 ? 'None' : `${minutes} minutes`}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="av-max" className={label}>Most bookings in a day <span className="font-normal text-text-muted">(optional)</span></label>
              <input
                id="av-max"
                type="number"
                inputMode="numeric"
                min={1}
                max={CALENDAR.maxPerDayLimit}
                value={value.maxPerDay ?? ''}
                onChange={(e) => set({ maxPerDay: e.target.value === '' ? null : Number(e.target.value) })}
                className={`${field} figure w-full`}
              />
              {errors.maxPerDay ? <p className="mt-1 text-xs text-danger">{errors.maxPerDay}</p> : <p className={help}>Leave empty for no limit.</p>}
            </div>
          </div>
        </section>

        <section className={section} aria-labelledby="av-off">
          <h2 id="av-off" className="font-display text-base font-bold text-text-primary">Days off</h2>
          <p className="mt-0.5 text-sm text-text-secondary">Holidays and other days you do not work. One date, or a first and last day.</p>
          {value.daysOff.length > 0 && (
            <ul className="mt-3 divide-y divide-border rounded-xl border border-border" data-testid="days-off">
              {value.daysOff.map((off, i) => (
                <li key={`${off.from}-${off.to}-${i}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                  <span className="min-w-0">
                    <span className="figure text-text-primary">{off.from === off.to ? off.from : `${off.from} to ${off.to}`}</span>
                    {off.note && <span className="text-text-secondary"> · {off.note}</span>}
                  </span>
                  <button type="button" className="min-h-[44px] px-2 text-sm font-semibold text-text-secondary underline underline-offset-2" onClick={() => set({ daysOff: value.daysOff.filter((_, j) => j !== i) })}>
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-3 grid gap-3 sm:grid-cols-[1fr,1fr,1.4fr,auto] sm:items-end">
            <div>
              <label htmlFor="off-from" className={label}>First day</label>
              <input id="off-from" type="date" value={newOff.from} onChange={(e) => setNewOff({ ...newOff, from: e.target.value })} className={`${field} w-full`} />
            </div>
            <div>
              <label htmlFor="off-to" className={label}>Last day <span className="font-normal text-text-muted">(optional)</span></label>
              <input id="off-to" type="date" min={newOff.from || undefined} value={newOff.to} onChange={(e) => setNewOff({ ...newOff, to: e.target.value })} className={`${field} w-full`} />
            </div>
            <div>
              <label htmlFor="off-note" className={label}>Note <span className="font-normal text-text-muted">(optional)</span></label>
              <input id="off-note" type="text" maxLength={CALENDAR.noteLimit} value={newOff.note} onChange={(e) => setNewOff({ ...newOff, note: e.target.value })} className={`${field} w-full`} />
            </div>
            <button
              type="button"
              disabled={!newOff.from || (newOff.to !== '' && newOff.to < newOff.from)}
              onClick={() => {
                set({ daysOff: [...value.daysOff, { from: newOff.from, to: newOff.to || newOff.from, note: newOff.note.trim() }].sort((a, b) => (a.from < b.from ? -1 : 1)) })
                setNewOff({ from: '', to: '', note: '' })
              }}
              className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-field bg-white px-4 text-sm font-semibold text-text-primary transition-colors hover:bg-surface disabled:opacity-50"
              data-testid="add-day-off"
            >
              Add
            </button>
          </div>
          {errors.daysOff && <p className="mt-1 text-xs text-danger">{errors.daysOff}</p>}
        </section>

        <section className={section} aria-labelledby="av-switches">
          <h2 id="av-switches" className="font-display text-base font-bold text-text-primary">Customers</h2>
          <div className="mt-2 space-y-1">
            <label className="flex min-h-[44px] cursor-pointer items-start gap-2.5 py-2 text-sm text-text-primary">
              <input type="checkbox" checked={value.customersPick} onChange={(e) => set({ customersPick: e.target.checked })} className="mt-0.5 h-[18px] w-[18px] shrink-0 accent-[var(--color-primary)]" data-testid="customers-pick" />
              <span>
                <span className="font-semibold">Customers pick a time when they accept</span>
                <span className="block text-xs text-text-muted">Off: they are asked when suits them, as before, and you arrange the time.</span>
              </span>
            </label>
            <label className="flex min-h-[44px] cursor-pointer items-start gap-2.5 py-2 text-sm text-text-primary">
              <input type="checkbox" checked={value.remindCustomers} onChange={(e) => set({ remindCustomers: e.target.checked })} className="mt-0.5 h-[18px] w-[18px] shrink-0 accent-[var(--color-primary)]" />
              <span>
                <span className="font-semibold">Remind customers the day before</span>
                <span className="block text-xs text-text-muted">One email, with the time and how to reach you.</span>
              </span>
            </label>
            {/* T-217: a visit booked from the quote link or the website form, with no estimate first */}
            <label className="flex min-h-[44px] cursor-pointer items-start gap-2.5 py-2 text-sm text-text-primary">
              <input type="checkbox" checked={value.visitsBookable} onChange={(e) => set({ visitsBookable: e.target.checked })} className="mt-0.5 h-[18px] w-[18px] shrink-0 accent-[var(--color-primary)]" data-testid="visits-bookable" />
              <span>
                <span className="font-semibold">Customers can book a visit without an estimate</span>
                <span className="block text-xs text-text-muted">Your quote link and your website form then offer &quot;Book a visit&quot; beside the estimate. They pick from your free times.</span>
              </span>
            </label>
          </div>
          {value.visitsBookable && (
            <fieldset className="mt-3">
              <legend className={label}>Visit length</legend>
              <div className="flex flex-wrap gap-2" data-testid="visit-length">
                {CALENDAR.visitLengths.map((minutes) => (
                  <label key={minutes} className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg border border-field bg-white px-4 text-sm text-text-primary has-[:checked]:border-primary has-[:checked]:bg-mint">
                    <input type="radio" name="av-visit" checked={value.visitMinutes === minutes} onChange={() => set({ visitMinutes: minutes })} className="h-4 w-4 accent-[var(--color-primary)]" />
                    {minutes} minutes
                  </label>
                ))}
              </div>
              {errors.visitMinutes ? <p className="mt-1 text-xs text-danger">{errors.visitMinutes}</p> : <p className={help}>How long you keep free for a visit, after you arrive.</p>}
            </fieldset>
          )}
          <div className="mt-3 max-w-sm">
            <label htmlFor="av-cutoff" className={label}>A customer may change or cancel up to</label>
            <select id="av-cutoff" value={value.cutoffHours} onChange={(e) => set({ cutoffHours: Number(e.target.value) })} className={`${field} w-full`}>
              {CALENDAR.cutoffs.map((hours) => (
                <option key={hours} value={hours}>{hours} hours before</option>
              ))}
            </select>
            <p className={help}>After that, their estimate page says to contact you.</p>
          </div>
        </section>

        <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-border pt-5">
          <button type="submit" disabled={busy} className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-primary px-5 text-sm font-semibold text-white transition-colors hover:bg-primary-hover disabled:opacity-50" data-testid="save-availability">
            {busy ? 'Saving…' : data.saved ? 'Save changes' : 'Save availability'}
          </button>
          {note && <p role="status" className="text-sm font-semibold text-secondary" data-testid="availability-saved">{note}</p>}
          {error && <p role="alert" className="text-sm font-semibold text-danger">{error}</p>}
        </div>
      </form>

      {/* T-228: Google Calendar and the subscribe link live in Settings › Calendar */}
      <p className="mt-6 text-sm text-text-secondary" data-testid="calendar-settings-link">
        Use Google Calendar, Apple Calendar or Outlook? Connect or subscribe in{' '}
        <Link href="/app/settings/calendar" className="font-semibold text-primary underline underline-offset-2">Settings › Calendar</Link>.
      </p>
    </div>
  )
}
