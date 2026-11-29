'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import type { CalendarWindow, QuoteTimesResponse } from '@qolumns/shared'
import type { PortalBooking } from '@/lib/calendar/portal'
import { TimePicker } from './TimePicker'

/**
 * T-213: what is coming up, as an agenda: grouped by day, soonest first. Each line is the arrival
 * window, the customer and the job, and where; it opens the quote. A booking can be moved or
 * cancelled here, and time can be blocked. No entrance animations (the dashboard's rule).
 */

interface Answer {
  saved: boolean
  zone: string
  bookings: PortalBooking[]
}

const field = 'min-h-[44px] w-full rounded-lg border border-field bg-white px-3 text-sm text-text-primary focus:outline-none focus:ring-2'
const quiet = 'inline-flex min-h-[44px] items-center justify-center rounded-lg border border-field bg-white px-4 text-sm font-semibold text-text-primary transition-colors hover:bg-surface disabled:opacity-50'
const main = 'inline-flex min-h-[44px] items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-white transition-colors hover:bg-primary-hover disabled:opacity-50'
const danger = 'inline-flex min-h-[44px] items-center justify-center rounded-lg border border-danger bg-white px-4 text-sm font-semibold text-danger transition-colors hover:bg-danger-light disabled:opacity-50'

export function BookingsAgenda() {
  const [data, setData] = useState<Answer | null>(null)
  const [failed, setFailed] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [blocking, setBlocking] = useState(false)
  const [open, setOpen] = useState<{ id: string; what: 'move' | 'cancel' } | null>(null)

  const load = useCallback(() => {
    fetch('/api/calendar/bookings')
      .then((res) => (res.ok ? (res.json() as Promise<Answer>) : Promise.reject(new Error('failed'))))
      .then((json) => {
        setData(json)
        setFailed(false)
      })
      .catch(() => setFailed(true))
  }, [])
  useEffect(load, [load])

  if (failed && !data) {
    return (
      <p role="alert" className="rounded-xl border border-danger-line bg-danger-light px-4 py-3 text-sm text-danger">
        Your bookings could not be loaded. <button type="button" className="font-semibold underline" onClick={load}>Try again</button>
      </p>
    )
  }
  if (!data) return <p className="text-sm text-text-secondary" role="status">Loading your bookings…</p>

  const days: Array<{ date: string; day: string; items: PortalBooking[] }> = []
  for (const b of data.bookings) {
    const last = days[days.length - 1]
    if (last && last.date === b.date) last.items.push(b)
    else days.push({ date: b.date, day: b.day, items: [b] })
  }

  return (
    <div data-testid="bookings-agenda">
      {!data.saved && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white p-5 shadow-warm-md" data-testid="availability-needed">
          <div className="min-w-0">
            <p className="font-display text-base font-bold text-text-primary">Set your availability first</p>
            <p className="mt-0.5 text-sm text-text-secondary">Once it is saved, a customer who accepts picks an arrival time from your free times.</p>
          </div>
          <Link href="/app/calendar/availability" className={main}>Set your availability</Link>
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-text-muted">Times are in {data.zone}.</p>
        {!blocking && (
          <button type="button" className={quiet} onClick={() => { setBlocking(true); setNote(null) }} data-testid="block-time">Block time</button>
        )}
      </div>

      {note && (
        <p role="status" className="mb-4 rounded-xl border border-secondary-line bg-secondary-light px-4 py-3 text-sm font-semibold text-secondary" data-testid="agenda-note">{note}</p>
      )}

      {blocking && (
        <BlockTimeForm
          onClose={() => setBlocking(false)}
          onDone={() => {
            setBlocking(false)
            setNote('That time is blocked. Customers are not offered it.')
            load()
          }}
        />
      )}

      {days.length === 0 ? (
        <div className="rounded-2xl border border-border bg-surface p-8 text-center" data-testid="agenda-empty">
          <h2 className="font-display text-lg font-bold text-text-primary">Nothing booked yet</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-text-secondary">
            When a customer accepts an estimate and picks a time, it appears here, grouped by day with the soonest first. Time you block appears here too.
          </p>
          <Link href="/app/calendar/availability" className="mt-4 inline-flex min-h-[44px] items-center text-sm font-semibold text-primary underline underline-offset-4">
            {data.saved ? 'Check your availability' : 'Set your availability'}
          </Link>
        </div>
      ) : (
        <ol className="space-y-6">
          {days.map((group) => (
            <li key={group.date} data-testid="agenda-day">
              <h2 className="mb-2 flex items-baseline justify-between gap-3">
                <span className="font-display text-base font-bold text-text-primary">{group.day}</span>
                <span className="figure text-xs text-text-muted">{group.items.filter((b) => b.kind !== 'block').length || ''}</span>
              </h2>
              <ul className="overflow-hidden rounded-2xl bg-white shadow-warm-md">
                {group.items.map((b, i) => (
                  <li key={b.id} className={i > 0 ? 'border-t border-border' : ''} data-testid="agenda-item" data-kind={b.kind}>
                    <div className={`flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:gap-5 ${b.kind === 'block' ? 'bg-surface' : ''}`}>
                      <div className="shrink-0 sm:w-44">
                        <p className="figure text-base font-semibold text-text-primary">{b.window}</p>
                        {b.timeNeeded && <p className="text-xs text-text-muted">{b.timeNeeded}</p>}
                        {b.until && <p className="text-xs text-text-muted">to {b.until}</p>}
                      </div>
                      <div className="min-w-0 flex-1">
                        {b.kind === 'block' ? (
                          <>
                            <p className="text-sm font-semibold text-text-primary">Blocked</p>
                            {b.note && <p className="text-sm text-text-secondary">{b.note}</p>}
                          </>
                        ) : (
                          <>
                            {b.quoteId ? (
                              <Link href={`/app/quotes/${b.quoteId}`} className="text-sm font-semibold text-primary underline underline-offset-2" data-testid="agenda-quote">
                                {b.customerName ?? 'Customer'}
                              </Link>
                            ) : (
                              <p className="text-sm font-semibold text-text-primary">{b.customerName ?? 'Customer'}</p>
                            )}
                            {b.serviceName && <p className="text-sm text-text-primary">{b.serviceName}{b.source === 'customer' && <span className="text-text-secondary"> · booked from your quote link</span>}</p>}
                            {b.address && <p className="text-sm text-text-secondary">{b.address}</p>}
                            {/* T-217: a booking with no quote carries what it is about, and how to reach them, on itself */}
                            {!b.quoteId && b.note && <p className="text-sm text-text-secondary" data-testid="agenda-about">{b.note}</p>}
                            {!b.quoteId && b.phone && <p className="figure text-sm text-text-secondary">{b.phone}</p>}
                          </>
                        )}
                      </div>
                      <div className="flex shrink-0 gap-2">
                        {b.kind !== 'block' && (
                          <button type="button" className={quiet} onClick={() => { setNote(null); setOpen(open?.id === b.id && open.what === 'move' ? null : { id: b.id, what: 'move' }) }} aria-expanded={open?.id === b.id && open.what === 'move'} data-testid="move-booking">
                            Move
                          </button>
                        )}
                        <button type="button" className={quiet} onClick={() => { setNote(null); setOpen(open?.id === b.id && open.what === 'cancel' ? null : { id: b.id, what: 'cancel' }) }} aria-expanded={open?.id === b.id && open.what === 'cancel'} data-testid="cancel-booking">
                          {b.kind === 'block' ? 'Remove' : 'Cancel'}
                        </button>
                      </div>
                    </div>
                    {open?.id === b.id && (
                      <BookingAction
                        booking={b}
                        what={open.what}
                        onClose={() => setOpen(null)}
                        onDone={(message) => {
                          setOpen(null)
                          setNote(message)
                          load()
                        }}
                      />
                    )}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

/** Moving or cancelling one booking, opened in place under its line */
export function BookingAction({ booking, what, onClose, onDone }: { booking: Pick<PortalBooking, 'id' | 'kind' | 'customerName'> & Partial<Pick<PortalBooking, 'quoteId'>>; what: 'move' | 'cancel'; onClose: () => void; onDone: (message: string) => void }) {
  const [times, setTimes] = useState<QuoteTimesResponse | null>(null)
  const [picked, setPicked] = useState<CalendarWindow | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const who = booking.customerName ?? 'The customer'

  useEffect(() => {
    if (what !== 'move') return
    let cancelled = false
    fetch(`/api/calendar/bookings/${booking.id}/times`)
      .then((res) => (res.ok ? (res.json() as Promise<QuoteTimesResponse>) : null))
      .then((json) => {
        if (cancelled) return
        if (!json) setError('Your free times could not be loaded. Please try again.')
        else {
          setTimes(json)
          setPicked(null)
        }
      })
      .catch(() => !cancelled && setError('Your free times could not be loaded. Please try again.'))
    return () => {
      cancelled = true
    }
  }, [booking.id, what, reload])

  async function send(body: Record<string, unknown>, done: string) {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/calendar/bookings/${booking.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const json = (await res.json().catch(() => null)) as { emailed?: boolean; error?: { code?: string; message?: string } } | null
      if (res.ok) return onDone(done)
      setError(json?.error?.message || 'That could not be done. Please try again.')
      if (json?.error?.code === 'TIME_TAKEN') setReload((n) => n + 1)
    } catch {
      setError('We could not reach the server. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="border-t border-border bg-background p-4" data-testid={`booking-${what}`}>
      {error && <p role="alert" className="mb-3 text-sm font-semibold text-danger">{error}</p>}
      {what === 'move' ? (
        <>
          {!times && !error && <p className="text-sm text-text-secondary" role="status">Looking up your free times…</p>}
          {times && times.days.length === 0 && <p className="text-sm text-text-secondary">No other time is free for a job of this length. Check your availability or blocked time.</p>}
          {times && times.days.length > 0 && <TimePicker times={times} value={picked} onChange={setPicked} legend="Move to" />}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={main} disabled={!picked || busy} onClick={() => picked && send({ action: 'move', window: { start: picked.start, end: picked.end } }, `Moved. ${who} is emailed the new time.`)} data-testid="confirm-move">
              {busy ? 'Moving…' : 'Move booking'}
            </button>
            <button type="button" className={quiet} disabled={busy} onClick={onClose}>Keep this time</button>
          </div>
        </>
      ) : (
        <>
          <p className="text-sm text-text-primary">
            {booking.kind === 'block' ? 'Remove this blocked time? Customers can be offered it again.' : booking.quoteId === null ? `Cancel this booking? ${who} is emailed, and the time is free again.` : `Cancel this booking? ${who} is emailed, the time is free again, and their quote stays accepted.`}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={quiet} disabled={busy} onClick={onClose}>{booking.kind === 'block' ? 'Keep it blocked' : 'Keep booking'}</button>
            <button type="button" className={danger} disabled={busy} onClick={() => send({ action: 'cancel' }, booking.kind === 'block' ? 'That time is free again.' : `Cancelled. ${who} is emailed.`)} data-testid="confirm-cancel">
              {busy ? 'Working…' : booking.kind === 'block' ? 'Remove blocked time' : 'Cancel booking'}
            </button>
          </div>
        </>
      )}
    </div>
  )
}

function BlockTimeForm({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [date, setDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [wholeDay, setWholeDay] = useState(true)
  const [start, setStart] = useState('12:00')
  const [end, setEnd] = useState('13:00')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save() {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/calendar/bookings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(wholeDay ? { date, toDate: toDate || date, wholeDay: true, note } : { date, wholeDay: false, start, end, note }),
      })
      const json = (await res.json().catch(() => null)) as { error?: { message?: string } } | null
      if (res.ok) return onDone()
      setError(json?.error?.message || 'That time could not be blocked. Please try again.')
    } catch {
      setError('We could not reach the server. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="mb-6 rounded-2xl bg-white p-5 shadow-warm-md"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
      data-testid="block-time-form"
    >
      <h2 className="font-display text-base font-bold text-text-primary">Block time</h2>
      <p className="mt-0.5 text-sm text-text-secondary">Customers are not offered a time you block.</p>
      {error && <p role="alert" className="mt-3 text-sm font-semibold text-danger">{error}</p>}
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="block-date" className="mb-1 block text-sm font-semibold text-text-primary">{wholeDay ? 'First day' : 'Date'}</label>
          <input id="block-date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} className={field} />
        </div>
        {wholeDay ? (
          <div>
            <label htmlFor="block-to" className="mb-1 block text-sm font-semibold text-text-primary">Last day <span className="font-normal text-text-muted">(optional)</span></label>
            <input id="block-to" type="date" min={date || undefined} value={toDate} onChange={(e) => setToDate(e.target.value)} className={field} />
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="block-start" className="mb-1 block text-sm font-semibold text-text-primary">From</label>
              <input id="block-start" type="time" required value={start} onChange={(e) => setStart(e.target.value)} className={field} />
            </div>
            <div>
              <label htmlFor="block-end" className="mb-1 block text-sm font-semibold text-text-primary">To</label>
              <input id="block-end" type="time" required value={end} onChange={(e) => setEnd(e.target.value)} className={field} />
            </div>
          </div>
        )}
      </div>
      <label className="mt-4 flex min-h-[44px] cursor-pointer items-center gap-2.5 text-sm text-text-primary">
        <input type="checkbox" checked={wholeDay} onChange={(e) => setWholeDay(e.target.checked)} className="h-[18px] w-[18px] accent-[var(--color-primary)]" data-testid="block-whole-day" />
        Whole days
      </label>
      <div className="mt-2">
        <label htmlFor="block-note" className="mb-1 block text-sm font-semibold text-text-primary">Note <span className="font-normal text-text-muted">(optional)</span></label>
        <input id="block-note" type="text" maxLength={120} value={note} onChange={(e) => setNote(e.target.value)} className={field} />
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="submit" className={main} disabled={busy || !date} data-testid="save-block">{busy ? 'Blocking…' : 'Block this time'}</button>
        <button type="button" className={quiet} disabled={busy} onClick={onClose}>Cancel</button>
      </div>
    </form>
  )
}
