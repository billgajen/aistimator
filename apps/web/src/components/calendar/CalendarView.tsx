'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { PortalBooking } from '@/lib/calendar/portal'
import { dayLabel } from '@/lib/calendar/words'
import { gridHours, lanes, pieceOn, spanFor, spanMs, stepAnchor, type ViewMode } from '@/lib/calendar/view'
import { addDays, splitDate, wallClock, type CivilDate } from '@/lib/calendar/zone'
import { BookingAction, BookingsAgenda } from './BookingsAgenda'

/**
 * T-228: the Calendar, as a calendar. Month, week and day; the business's bookings as blocks it can
 * open, its blocked time, and its Google events as grey "Busy" (with their titles only when it chose
 * that in Settings › Calendar). A block opens a small preview: Change time, Cancel, Open quote, and the
 * full details. Changing or cancelling tells the customer, exactly as the list does. "List" is the
 * agenda of T-213 (with Block time). At phone width the week reads as a list of days.
 */

interface ViewData {
  zone: string
  timeZone: string
  locale: string
  saved: boolean
  google: { status: 'ok' | 'reconnect'; showTitles: boolean } | null
  bookings: PortalBooking[]
  busy: Array<{ start: string; end: string; title: string | null }>
}

type Item = { type: 'booking'; start: string; end: string; booking: PortalBooking } | { type: 'busy'; start: string; end: string; title: string | null }

const quiet = 'inline-flex min-h-[44px] items-center justify-center rounded-lg border border-field bg-white px-3 text-sm font-semibold text-text-primary transition-colors hover:bg-surface disabled:opacity-50'
const main = 'inline-flex min-h-[44px] items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-white transition-colors hover:bg-primary-hover disabled:opacity-50'
const HOUR_PX = 48
const WEEKDAYS_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

function clock(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24
  const m = minutes % 60
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}${m ? `:${String(m).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`
}

function title(mode: ViewMode, anchor: CivilDate, locale: string): string {
  const [y, m, d] = splitDate(anchor)
  const at = new Date(Date.UTC(y, m - 1, d))
  if (mode === 'month') return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(at)
  if (mode === 'day') return dayLabel(anchor, locale, { year: true })
  const { first } = spanFor('week', anchor)
  return `${dayLabel(first, locale, { short: true })} to ${dayLabel(addDays(first, 6), locale, { short: true })}`
}

function itemTone(item: Item): string {
  if (item.type === 'busy') return 'border border-border bg-background text-text-muted'
  if (item.booking.kind === 'block') return 'border border-field bg-surface text-text-secondary'
  if (item.booking.googleFlag) return 'border-2 border-danger bg-mint text-text-primary'
  return 'border-l-4 border-primary bg-mint text-text-primary'
}

function itemName(item: Item): string {
  if (item.type === 'busy') return item.title ?? 'Busy'
  if (item.booking.kind === 'block') return item.booking.note ? `Blocked: ${item.booking.note}` : 'Blocked'
  return [item.booking.customerName ?? 'Customer', item.booking.serviceName].filter(Boolean).join(' · ')
}

export function CalendarView({ today, start, view = 'week', timeZone, locale }: { today: CivilDate; start?: CivilDate; view?: ViewMode | 'list'; timeZone: string; locale: string }) {
  const [mode, setMode] = useState<ViewMode | 'list'>(view)
  const [anchor, setAnchor] = useState<CivilDate>(start ?? today)
  const [data, setData] = useState<ViewData | null>(null)
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState<Item | null>(null)
  const [note, setNote] = useState<string | null>(null)

  const span = useMemo(() => spanFor(mode === 'list' ? 'week' : mode, anchor), [mode, anchor])
  const load = useCallback(() => {
    if (mode === 'list') return
    const { from, to } = spanMs(span.first, span.days, timeZone)
    fetch(`/api/calendar/view?from=${from}&to=${to}`)
      .then((res) => (res.ok ? (res.json() as Promise<ViewData>) : Promise.reject(new Error('failed'))))
      .then((json) => {
        setData(json)
        setFailed(false)
      })
      .catch(() => setFailed(true))
  }, [mode, span, timeZone])
  useEffect(load, [load])

  const items: Item[] = useMemo(
    () => [
      ...(data?.busy ?? []).map((b) => ({ type: 'busy' as const, start: b.start, end: b.end, title: b.title })),
      ...(data?.bookings ?? []).map((b) => ({ type: 'booking' as const, start: b.start, end: b.kind === 'block' ? b.busyUntil : b.end, booking: b })),
    ],
    [data]
  )
  const days = useMemo(() => Array.from({ length: span.days }, (_, i) => addDays(span.first, i)), [span])

  const toolbar = (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3" data-testid="calendar-toolbar">
      <div className="flex items-center gap-2">
        {mode !== 'list' && (
          <>
            <button type="button" className={quiet} onClick={() => setAnchor(today)} data-testid="view-today">Today</button>
            <button type="button" className={quiet} aria-label="Previous" onClick={() => setAnchor((a) => stepAnchor(mode, a, -1))} data-testid="view-prev">‹</button>
            <button type="button" className={quiet} aria-label="Next" onClick={() => setAnchor((a) => stepAnchor(mode, a, 1))} data-testid="view-next">›</button>
            <h2 className="ml-1 font-display text-base font-bold text-text-primary sm:text-lg" data-testid="view-title">{title(mode, anchor, locale)}</h2>
          </>
        )}
      </div>
      <div role="tablist" aria-label="Calendar view" className="inline-flex rounded-lg border border-field bg-white p-0.5">
        {(['month', 'week', 'day', 'list'] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            onClick={() => setMode(m)}
            className={`min-h-[40px] rounded-md px-3 text-sm font-semibold capitalize transition-colors ${mode === m ? 'bg-primary text-white' : 'text-text-secondary hover:text-text-primary'}`}
            data-testid={`view-${m}`}
          >
            {m}
          </button>
        ))}
      </div>
    </div>
  )

  if (mode === 'list') {
    return (
      <div>
        {toolbar}
        <BookingsAgenda />
      </div>
    )
  }

  return (
    <div data-testid="calendar-view" data-mode={mode}>
      {toolbar}
      {data?.google?.status === 'reconnect' && (
        <p role="alert" className="mb-4 rounded-xl border border-danger-line bg-danger-light px-4 py-3 text-sm text-danger" data-testid="view-reconnect">
          <span className="font-semibold">Reconnect your calendar.</span> Google stopped answering, so your Google busy times are not blocking slots.{' '}
          <Link href="/app/settings/calendar" className="font-semibold underline underline-offset-2">Reconnect</Link>
        </p>
      )}
      {!data?.google && data && (
        <p className="mb-3 text-sm text-text-muted">
          Times are in {data.zone}. <Link href="/app/settings/calendar" className="font-semibold text-primary underline underline-offset-2">Connect Google Calendar</Link> to see your own events here.
        </p>
      )}
      {data?.google && <p className="mb-3 text-sm text-text-muted">Times are in {data.zone}. Grey is busy in your Google Calendar.</p>}
      {note && <p role="status" className="mb-4 rounded-xl border border-secondary-line bg-secondary-light px-4 py-3 text-sm font-semibold text-secondary" data-testid="view-note">{note}</p>}
      {failed && !data && (
        <p role="alert" className="rounded-xl border border-danger-line bg-danger-light px-4 py-3 text-sm text-danger">
          Your calendar could not be loaded. <button type="button" className="font-semibold underline" onClick={load}>Try again</button>
        </p>
      )}

      {mode === 'month' && <MonthGrid days={days} anchor={anchor} today={today} items={items} timeZone={timeZone} onOpen={setOpen} onDay={(d) => { setAnchor(d); setMode('day') }} />}
      {mode === 'week' && (
        <>
          <div className="hidden sm:block"><TimeGrid days={days} today={today} items={items} timeZone={timeZone} locale={locale} onOpen={setOpen} /></div>
          <div className="sm:hidden"><DayList days={days} today={today} items={items} timeZone={timeZone} locale={locale} onOpen={setOpen} /></div>
        </>
      )}
      {mode === 'day' && <TimeGrid days={days} today={today} items={items} timeZone={timeZone} locale={locale} onOpen={setOpen} />}

      {open && (
        <Preview
          item={open}
          timeZone={timeZone}
          locale={locale}
          onClose={() => setOpen(null)}
          onDone={(message) => {
            setOpen(null)
            setNote(message)
            load()
          }}
        />
      )}
    </div>
  )
}

function Chip({ item, onOpen, compact = false }: { item: Item; onOpen: (item: Item) => void; compact?: boolean }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(item)}
      className={`block w-full truncate rounded-md px-1.5 text-left ${compact ? 'py-0.5 text-[11px]' : 'py-1 text-xs'} ${itemTone(item)}`}
      data-testid={item.type === 'busy' ? 'view-busy' : 'view-booking'}
      data-kind={item.type === 'busy' ? 'google' : item.booking.kind}
    >
      {itemName(item)}
    </button>
  )
}

function MonthGrid({ days, anchor, today, items, timeZone, onOpen, onDay }: { days: CivilDate[]; anchor: CivilDate; today: CivilDate; items: Item[]; timeZone: string; onOpen: (i: Item) => void; onDay: (d: CivilDate) => void }) {
  const month = splitDate(anchor)[1]
  return (
    <div className="overflow-hidden rounded-2xl bg-white shadow-warm-md" data-testid="view-month">
      <div className="grid grid-cols-7 border-b border-border bg-surface">
        {WEEKDAYS_SHORT.map((d) => (
          <div key={d} className="px-1 py-2 text-center text-[11px] font-semibold uppercase tracking-wide text-text-muted sm:text-xs">{d}</div>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {days.map((date, i) => {
          const on = items
            .map((item) => pieceOn(item, date, timeZone))
            .filter((p): p is NonNullable<typeof p> => p !== null)
            .sort((a, b) => Number(a.item.type === 'busy') - Number(b.item.type === 'busy') || a.from - b.from)
          const shown = on.slice(0, 3)
          const inMonth = splitDate(date)[1] === month
          return (
            <div key={date} className={`min-h-[72px] border-border p-1 sm:min-h-[104px] ${i % 7 ? 'border-l' : ''} ${i >= 7 ? 'border-t' : ''} ${inMonth ? '' : 'bg-background'}`} data-testid="month-day">
              <button type="button" onClick={() => onDay(date)} className={`figure mb-1 inline-flex h-6 min-w-[24px] items-center justify-center rounded-full px-1 text-xs ${date === today ? 'bg-primary font-semibold text-white' : inMonth ? 'text-text-primary' : 'text-text-muted'}`} aria-label={`Open ${date}`}>
                {splitDate(date)[2]}
              </button>
              <div className="space-y-0.5">
                {/* at phone width a day shows dots; the day view has the rest */}
                <div className="hidden space-y-0.5 sm:block">
                  {shown.map((p, j) => <Chip key={j} item={p.item} onOpen={onOpen} compact />)}
                </div>
                <div className="flex flex-wrap gap-0.5 sm:hidden">
                  {on.slice(0, 6).map((p, j) => (
                    <button key={j} type="button" onClick={() => onOpen(p.item)} aria-label={itemName(p.item)} className={`h-2 w-2 rounded-full ${p.item.type === 'busy' ? 'bg-field' : p.item.booking.kind === 'block' ? 'bg-text-muted' : p.item.booking.googleFlag ? 'bg-danger' : 'bg-primary'}`} />
                  ))}
                </div>
                {on.length > 3 && (
                  <button type="button" onClick={() => onDay(date)} className="hidden text-[11px] font-semibold text-primary sm:block">{on.length - 3} more</button>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function TimeGrid({ days, today, items, timeZone, locale, onOpen }: { days: CivilDate[]; today: CivilDate; items: Item[]; timeZone: string; locale: string; onOpen: (i: Item) => void }) {
  const perDay = days.map((date) => {
    const pieces = items.map((item) => pieceOn(item, date, timeZone)).filter((p): p is NonNullable<typeof p> => p !== null)
    return { date, allDay: pieces.filter((p) => p.from === 0 && p.to === 1440), timed: lanes(pieces.filter((p) => !(p.from === 0 && p.to === 1440))) }
  })
  const hours = gridHours(perDay.flatMap((d) => d.timed))
  const height = ((hours.end - hours.start) / 60) * HOUR_PX
  const now = wallClock(Date.now(), timeZone)
  const cols = days.length === 1 ? 'grid-cols-[3.5rem_1fr]' : 'grid-cols-[3.5rem_repeat(7,minmax(0,1fr))]'
  return (
    <div className="overflow-hidden rounded-2xl bg-white shadow-warm-md" data-testid={days.length === 1 ? 'view-day' : 'view-week'}>
      <div className={`grid ${cols} border-b border-border bg-surface`}>
        <div />
        {perDay.map((d) => (
          <div key={d.date} className="border-l border-border px-1 py-2 text-center">
            <p className={`text-xs font-semibold ${d.date === today ? 'text-primary' : 'text-text-secondary'}`}>{days.length === 1 ? dayLabel(d.date, locale) : dayLabel(d.date, locale, { short: true })}</p>
            {d.allDay.length > 0 && <div className="mt-1 space-y-0.5">{d.allDay.map((p, j) => <Chip key={j} item={p.item} onOpen={onOpen} compact />)}</div>}
          </div>
        ))}
      </div>
      <div className={`relative grid ${cols}`} style={{ height }}>
        <div className="relative">
          {Array.from({ length: (hours.end - hours.start) / 60 }, (_, i) => (
            <span key={i} className="figure absolute right-1.5 -translate-y-1/2 text-[11px] text-text-muted" style={{ top: i * HOUR_PX }}>
              {i === 0 ? '' : clock(hours.start + i * 60)}
            </span>
          ))}
        </div>
        {perDay.map((d) => (
          <div key={d.date} className="relative border-l border-border">
            {Array.from({ length: (hours.end - hours.start) / 60 }, (_, i) => (
              <div key={i} className="absolute inset-x-0 border-t border-border/60" style={{ top: i * HOUR_PX }} />
            ))}
            {d.date === now.date && now.minutes >= hours.start && now.minutes <= hours.end && (
              <div className="absolute inset-x-0 z-10 border-t-2 border-danger" style={{ top: ((now.minutes - hours.start) / 60) * HOUR_PX }} aria-hidden="true" />
            )}
            {d.timed.map((p, j) => {
              const top = ((Math.max(p.from, hours.start) - hours.start) / 60) * HOUR_PX
              const h = Math.max(20, ((Math.min(p.to, hours.end) - Math.max(p.from, hours.start)) / 60) * HOUR_PX - 2)
              return (
                <button
                  key={j}
                  type="button"
                  onClick={() => onOpen(p.item)}
                  className={`absolute overflow-hidden rounded-md px-1.5 py-1 text-left text-xs ${itemTone(p.item)}`}
                  style={{ top: top + 1, height: h, left: `calc(${(p.lane / p.of) * 100}% + 2px)`, width: `calc(${100 / p.of}% - 4px)` }}
                  data-testid={p.item.type === 'busy' ? 'view-busy' : 'view-booking'}
                  data-kind={p.item.type === 'busy' ? 'google' : p.item.booking.kind}
                >
                  <span className="figure block text-[11px] opacity-80">{clock(p.from)}</span>
                  <span className="block truncate font-semibold">{itemName(p.item)}</span>
                </button>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}

/** The week at phone width: each day, its items in order */
function DayList({ days, today, items, timeZone, locale, onOpen }: { days: CivilDate[]; today: CivilDate; items: Item[]; timeZone: string; locale: string; onOpen: (i: Item) => void }) {
  return (
    <ol className="space-y-3" data-testid="view-week-list">
      {days.map((date) => {
        const on = items.map((item) => pieceOn(item, date, timeZone)).filter((p): p is NonNullable<typeof p> => p !== null).sort((a, b) => a.from - b.from)
        return (
          <li key={date} className="rounded-2xl bg-white p-3 shadow-warm-md">
            <p className={`mb-2 text-sm font-semibold ${date === today ? 'text-primary' : 'text-text-primary'}`}>{dayLabel(date, locale)}</p>
            {on.length === 0 ? (
              <p className="text-sm text-text-muted">Nothing booked</p>
            ) : (
              <ul className="space-y-1.5">
                {on.map((p, j) => (
                  <li key={j} className="flex items-stretch gap-2">
                    <span className="figure w-16 shrink-0 pt-1 text-xs text-text-muted">{p.from === 0 && p.to === 1440 ? 'All day' : clock(p.from)}</span>
                    <div className="min-w-0 flex-1"><Chip item={p.item} onOpen={onOpen} /></div>
                  </li>
                ))}
              </ul>
            )}
          </li>
        )
      })}
    </ol>
  )
}

/** The small preview a block opens, with the full details one press away */
function Preview({ item, timeZone, locale, onClose, onDone }: { item: Item; timeZone: string; locale: string; onClose: () => void; onDone: (message: string) => void }) {
  const [action, setAction] = useState<'move' | 'cancel' | null>(null)
  const [details, setDetails] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const when = (() => {
    const a = wallClock(Date.parse(item.start), timeZone)
    const b = wallClock(Date.parse(item.end), timeZone)
    const day = dayLabel(a.date, locale)
    if (a.minutes === 0 && b.minutes === 0) return `${day}, all day`
    return `${day}, ${clock(a.minutes)} to ${clock(b.minutes)}`
  })()

  async function keep(id: string) {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/calendar/bookings/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'keep' }) })
      if (!res.ok) throw new Error('failed')
      onDone('Kept. The booking is back in your Google Calendar at its booked time.')
    } catch {
      setError('That could not be done. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  const b = item.type === 'booking' ? item.booking : null
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/40 sm:items-center sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="preview-title"
        className="max-h-[90vh] w-full overflow-y-auto rounded-t-2xl bg-white p-5 shadow-warm-md sm:max-w-md sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
        data-testid="booking-preview"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 id="preview-title" className="font-display text-base font-bold text-text-primary">{itemName(item)}</h3>
            <p className="mt-0.5 text-sm text-text-secondary">{b && b.kind !== 'block' ? `${b.day}, ${b.window}` : when}</p>
          </div>
          <button type="button" onClick={onClose} className="-mr-2 -mt-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-text-muted hover:bg-surface" aria-label="Close">✕</button>
        </div>

        {item.type === 'busy' && <p className="mt-3 text-sm text-text-secondary">Busy in your Google Calendar. Customers are not offered this time. Change it in Google.</p>}

        {b?.googleFlag && (
          <div className="mt-3 rounded-xl border border-danger-line bg-danger-light p-3" data-testid="google-flag">
            <p className="text-sm font-semibold text-danger">{b.googleFlag === 'deleted' ? 'You deleted this booking in Google Calendar.' : 'You moved this booking in Google Calendar.'}</p>
            <p className="mt-1 text-sm text-text-primary">It is still booked here and the customer still expects you{b.googleFlag === 'moved' ? ' at the booked time' : ''}. Change the time or cancel it here to tell them, or keep it as booked.</p>
            <button type="button" className={`${quiet} mt-2`} disabled={busy} onClick={() => keep(b.id)} data-testid="keep-booking">Keep it as booked</button>
          </div>
        )}
        {error && <p role="alert" className="mt-3 text-sm font-semibold text-danger">{error}</p>}

        {b && b.kind !== 'block' && (
          <dl className="mt-3 space-y-1 text-sm">
            {b.serviceName && <div><dt className="sr-only">Job</dt><dd className="text-text-primary">{b.serviceName}</dd></div>}
            {b.address && <div><dt className="sr-only">Address</dt><dd className="text-text-secondary">{b.address}</dd></div>}
            {b.phone && <div><dt className="sr-only">Phone</dt><dd><a href={`tel:${b.phone}`} className="figure text-primary underline underline-offset-2">{b.phone}</a></dd></div>}
          </dl>
        )}

        {b && details && (
          <dl className="mt-3 grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1.5 border-t border-border pt-3 text-sm" data-testid="booking-details">
            <dt className="text-text-muted">What</dt><dd className="text-text-primary">{b.kind === 'job' ? 'Job' : b.kind === 'visit' ? 'Visit' : b.kind === 'call_back' ? 'Call back' : 'Blocked time'}</dd>
            <dt className="text-text-muted">Arriving</dt><dd className="figure text-text-primary">{b.day}, {b.window}</dd>
            {b.timeNeeded && <><dt className="text-text-muted">Time needed</dt><dd className="text-text-primary">{b.timeNeeded}</dd></>}
            {b.until && <><dt className="text-text-muted">Until</dt><dd className="text-text-primary">{b.until}</dd></>}
            <dt className="text-text-muted">Booked</dt><dd className="text-text-primary">{b.source === 'estimate' ? 'When they accepted the estimate' : b.source === 'assistant' ? 'On a call' : b.source === 'customer' ? 'From your quote link' : 'By you'}</dd>
            {b.note && <><dt className="text-text-muted">Note</dt><dd className="text-text-primary">{b.note}</dd></>}
          </dl>
        )}

        {b && !action && (
          <div className="mt-4 flex flex-wrap gap-2">
            {b.kind !== 'block' && <button type="button" className={main} onClick={() => setAction('move')} data-testid="preview-move">Change time</button>}
            <button type="button" className={quiet} onClick={() => setAction('cancel')} data-testid="preview-cancel">{b.kind === 'block' ? 'Remove' : 'Cancel'}</button>
            {b.quoteId && <Link href={`/app/quotes/${b.quoteId}`} className={quiet} data-testid="preview-quote">Open quote</Link>}
            {!details && <button type="button" className={quiet} onClick={() => setDetails(true)} data-testid="preview-details">Details</button>}
          </div>
        )}
        {b && action && (
          <div className="-mx-5 mt-4 -mb-5">
            <BookingAction booking={b} what={action} onClose={() => setAction(null)} onDone={onDone} />
          </div>
        )}
      </div>
    </div>
  )
}
