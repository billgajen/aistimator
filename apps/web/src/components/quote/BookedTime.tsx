'use client'

import { useEffect, useState } from 'react'
import type { CalendarWindow, CustomerCalendarView, QuoteTimesResponse } from '@qolumns/shared'
import { TimePicker } from '@/components/calendar/TimePicker'

type Booking = NonNullable<CustomerCalendarView['booking']>

/**
 * T-213: the booked time on the accepted estimate page, with "Add to my calendar" (downloads the
 * invite), "Change time" and "Cancel this time" until the business's cut-off. Past the cut-off the
 * page says to contact the business. Nothing here is an alert(); every answer is said in the page.
 */
export function BookedTime({
  quoteId,
  token,
  businessName,
  zone,
  booking,
  onChanged,
  onCancelled,
}: {
  quoteId: string
  token: string
  businessName: string
  zone: string
  booking: Booking
  onChanged: (booking: Booking) => void
  onCancelled: () => void
}) {
  const [mode, setMode] = useState<'view' | 'change' | 'cancel'>('view')
  const [times, setTimes] = useState<QuoteTimesResponse | null>(null)
  const [picked, setPicked] = useState<CalendarWindow | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    if (mode !== 'change') return
    let cancelled = false
    setTimes(null)
    fetch(`/api/public/quotes/${quoteId}/times?token=${encodeURIComponent(token)}&change=1`)
      .then(async (res) => (res.ok ? ((await res.json()) as QuoteTimesResponse) : null))
      .then((data) => {
        if (cancelled) return
        if (!data || data.days.length === 0) {
          setMode('view')
          setNote(`No other time is free to pick here. Please contact ${businessName}.`)
          return
        }
        setTimes(data)
        setPicked(null)
      })
      .catch(() => {
        if (!cancelled) {
          setMode('view')
          setNote('We couldn’t reach the server. Check your connection and try again.')
        }
      })
    return () => {
      cancelled = true
    }
  }, [mode, reload, quoteId, token, businessName])

  async function send(method: 'PATCH' | 'DELETE') {
    if (busy) return
    setBusy(true)
    setNote(null)
    try {
      const res = await fetch(`/api/public/quotes/${quoteId}/booking`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(method === 'PATCH' && picked ? { token, window: { start: picked.start, end: picked.end } } : { token }),
      })
      const data = (await res.json().catch(() => null)) as { booking?: Booking; error?: { code?: string; message?: string } } | null
      if (res.ok && method === 'DELETE') return onCancelled()
      if (res.ok && data?.booking) {
        onChanged(data.booking)
        setMode('view')
        setNote('Your time is changed.')
        return
      }
      setNote(data?.error?.message || 'We couldn’t do that just now. Please try again.')
      // a time taken a moment ago: fresh times
      if (data?.error?.code === 'TIME_TAKEN') setReload((n) => n + 1)
      else if (method === 'DELETE') setMode('view')
    } catch {
      setNote('We couldn’t reach the server. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  // full width on a phone, side by side from 640 px
  const quiet = 'inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-field bg-white px-4 text-sm font-semibold text-text-primary transition hover:bg-surface disabled:opacity-50 sm:w-auto'
  const main = 'inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-primary px-4 text-sm font-semibold text-on-primary transition hover:bg-primary-hover disabled:opacity-50 sm:w-auto'

  return (
    // on a phone the box takes the block's full width (it steps back under the step's number)
    <div className="-ml-9 mt-2 rounded-xl border border-secondary-line bg-white p-4 sm:ml-0" data-testid="booked-time">
      <p data-testid="booked-line" data-line={booking.line}>
        <span className="block font-display text-lg font-bold text-text-primary">{booking.day}</span>
        <span className="block text-base text-text-primary">
          Arriving <span className="figure whitespace-nowrap">{booking.arriving}</span>
          <span className="text-text-secondary">, {booking.about}</span>
        </span>
      </p>
      <p className="mt-1 text-xs text-text-muted">Times are in {zone}.</p>
      {note && (
        <p role="status" className="mt-3 text-sm font-semibold text-text-primary" data-testid="booked-note">{note}</p>
      )}

      {mode === 'view' && (
        <div className="mt-3 flex flex-wrap gap-2">
          <a href={`/api/public/quotes/${quoteId}/booking/invite?token=${encodeURIComponent(token)}`} download className={main} data-testid="add-to-calendar">
            Add to my calendar
          </a>
          {booking.canChange ? (
            <>
              <button type="button" className={quiet} onClick={() => { setNote(null); setMode('change') }} data-testid="change-time">Change time</button>
              <button type="button" className={quiet} onClick={() => { setNote(null); setMode('cancel') }} data-testid="cancel-time">Cancel this time</button>
            </>
          ) : (
            <p className="basis-full text-sm text-text-secondary" data-testid="past-cutoff">To change or cancel this time, please contact {businessName}.</p>
          )}
        </div>
      )}

      {mode === 'change' && (
        <div className="mt-4 border-t border-border pt-4">
          {!times && <p className="text-sm text-text-secondary" role="status">Looking up {businessName}&apos;s free times…</p>}
          {times && <TimePicker times={times} value={picked} onChange={setPicked} legend="Pick a new time" />}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={main} disabled={!picked || busy} onClick={() => send('PATCH')} data-testid="save-new-time">{busy ? 'Saving…' : 'Save new time'}</button>
            <button type="button" className={quiet} disabled={busy} onClick={() => setMode('view')}>Keep my time</button>
          </div>
        </div>
      )}

      {mode === 'cancel' && (
        <div className="mt-4 border-t border-border pt-4" data-testid="cancel-confirm">
          <p className="text-sm text-text-primary">Cancel this time? Your accepted quote stays as it is, and {businessName} will arrange another time with you.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={quiet} disabled={busy} onClick={() => setMode('view')}>Keep my time</button>
            <button type="button" className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-danger bg-white px-4 text-sm font-semibold text-danger transition hover:bg-danger-light disabled:opacity-50 sm:w-auto" disabled={busy} onClick={() => send('DELETE')} data-testid="confirm-cancel-time">
              {busy ? 'Cancelling…' : 'Yes, cancel this time'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
