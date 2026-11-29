'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { CalendarWindow, QuoteTimesResponse } from '@qolumns/shared'
import { PRODUCT_NAME } from '@qolumns/shared'
import { TimePicker, pickedLine } from './TimePicker'

/**
 * T-217: a customer's booking that has no quote: when it is, and (up to the business's cut-off)
 * a way to move it to another free time or to cancel it. The same rules and the same time picker
 * as a booking made by accepting a quote. Phone first; the browser's own buttons; what happens is
 * said in words and announced.
 */

interface View {
  business: string
  kind: 'visit' | 'call_back'
  cancelled: boolean
  booking: { day: string; arriving: string; about: string | null; canChange: boolean; window: CalendarWindow }
  address: string | null
  cutoffHours: number
  times: QuoteTimesResponse | null
  showPoweredBy?: boolean
}

const main = 'inline-flex min-h-[48px] items-center justify-center rounded-xl bg-primary px-5 text-[15px] font-display font-bold text-on-primary transition hover:bg-primary-hover disabled:opacity-50'
const quiet = 'inline-flex min-h-[48px] items-center justify-center rounded-xl border border-field bg-white px-5 text-sm font-semibold text-text-primary transition hover:bg-surface disabled:opacity-50'
const danger = 'inline-flex min-h-[48px] items-center justify-center rounded-xl border border-danger-line bg-white px-5 text-sm font-semibold text-danger transition hover:bg-danger-light disabled:opacity-50'

const cutoffWords = (hours: number) => (hours % 24 === 0 && hours >= 24 ? (hours === 24 ? '24 hours' : `${hours / 24} days`) : `${hours} hours`)

export function VisitPage({ bookingId, token }: { bookingId: string; token: string }) {
  const [view, setView] = useState<View | null>(null)
  const [missing, setMissing] = useState(false)
  const [mode, setMode] = useState<'view' | 'move' | 'cancel'>('view')
  const [picked, setPicked] = useState<CalendarWindow | null>(null)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const status = useRef<HTMLParagraphElement>(null)

  const load = useCallback(
    () =>
      fetch(`/api/public/visits/${encodeURIComponent(bookingId)}?token=${encodeURIComponent(token)}`, { cache: 'no-store' })
        .then((res) => (res.ok ? (res.json() as Promise<View>) : Promise.reject(new Error('missing'))))
        .then(setView)
        .catch(() => setMissing(true)),
    [bookingId, token]
  )
  useEffect(() => {
    void load()
  }, [load])
  useEffect(() => {
    if (said) status.current?.focus()
  }, [said])

  const act = async (method: 'PATCH' | 'DELETE', body: Record<string, unknown>, done: string) => {
    setBusy(true)
    setProblem(null)
    try {
      const res = await fetch(`/api/public/visits/${encodeURIComponent(bookingId)}`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, ...body }) })
      const json = (await res.json().catch(() => null)) as { error?: { message?: string } } | null
      if (!res.ok) return setProblem(json?.error?.message ?? 'That could not be done just now. Please try again.')
      // the booking is read again BEFORE the page says it is done: what is said and what is shown never disagree
      await load()
      setSaid(done)
      setMode('view')
      setPicked(null)
    } catch {
      setProblem('We could not reach the server. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  const what = view?.kind === 'call_back' ? 'call back' : 'visit'
  return (
    <main className="min-h-screen bg-white font-body sm:bg-background sm:px-6 sm:py-10" data-testid="visit-page">
      <div className="bg-white px-4 py-6 sm:mx-auto sm:max-w-xl sm:rounded-3xl sm:border sm:border-border sm:p-8 sm:shadow-warm-lg">
        {missing ? (
          <div data-testid="visit-missing">
            <h1 className="font-display text-xl font-bold text-text-primary">We could not find that booking</h1>
            <p className="mt-2 text-sm text-text-secondary">The link may be incomplete. Open it again from your confirmation email, or contact the business you booked with.</p>
          </div>
        ) : !view ? (
          <p role="status" className="text-sm text-text-secondary">Loading your booking…</p>
        ) : (
          <>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-text-muted">{view.business}</p>
            <h1 className="mt-1 font-display text-2xl font-bold text-text-primary">{view.cancelled ? `Your ${what} is cancelled` : `Your ${what}`}</h1>
            {said && <p ref={status} tabIndex={-1} role="status" className="mt-4 rounded-xl border border-secondary-line bg-secondary-light px-4 py-3 text-sm font-semibold text-secondary focus:outline-none" data-testid="visit-said">{said}</p>}
            <div className={`mt-4 rounded-xl px-4 py-4 ${view.cancelled ? 'bg-surface' : 'bg-mint'}`} data-testid="visit-time">
              <p className={`font-display text-lg font-bold text-text-primary ${view.cancelled ? 'line-through' : ''}`}>{view.booking.day}</p>
              <p className={`text-base text-text-primary ${view.cancelled ? 'line-through' : ''}`}>Arriving {view.booking.arriving}{view.booking.about ? <span className="text-text-secondary">, {view.booking.about}</span> : null}</p>
              {view.address && <p className="mt-1 text-sm text-text-secondary">{view.address}</p>}
            </div>

            {view.cancelled ? (
              <p className="mt-4 text-sm text-text-secondary">This time is no longer booked. To arrange another, contact {view.business}.</p>
            ) : !view.booking.canChange ? (
              <p className="mt-4 text-sm text-text-secondary" data-testid="visit-too-late">It is too close to the time to change it here. Please contact {view.business}.</p>
            ) : mode === 'view' ? (
              <>
                <p className="mt-4 text-sm text-text-secondary">You can change or cancel this up to {cutoffWords(view.cutoffHours)} before.</p>
                <div className="mt-4 flex flex-wrap gap-3">
                  <button type="button" className={quiet} onClick={() => { setSaid(null); setMode('move') }} data-testid="visit-change">Change time</button>
                  {/* a destructive action sits apart from the others */}
                  <button type="button" className={`${danger} sm:ml-auto`} onClick={() => { setSaid(null); setMode('cancel') }} data-testid="visit-cancel">Cancel {what}</button>
                </div>
              </>
            ) : mode === 'move' ? (
              <div className="mt-5" data-testid="visit-move">
                {view.times && view.times.days.length > 0 ? (
                  <>
                    <TimePicker times={view.times} value={picked} onChange={setPicked} legend="Pick a new time" />
                    {picked && <p className="mt-3 text-sm font-semibold text-text-primary">{pickedLine(picked, view.times)}</p>}
                  </>
                ) : (
                  <p className="rounded-xl bg-surface px-4 py-3 text-sm text-text-primary">{view.business} has no other free times to book just now. Please contact them.</p>
                )}
                {problem && <p role="alert" className="mt-3 rounded-xl border border-danger-line bg-danger-light px-4 py-3 text-sm text-danger">{problem}</p>}
                <div className="mt-5 flex flex-wrap gap-3">
                  <button type="button" className={quiet} disabled={busy} onClick={() => { setMode('view'); setProblem(null) }}>Keep my time</button>
                  <button type="button" className={main} disabled={busy || !picked} onClick={() => picked && act('PATCH', { window: { start: picked.start, end: picked.end } }, 'Your time is changed. We have emailed you the new one.')} data-testid="visit-move-confirm">{busy ? 'Changing…' : 'Change to this time'}</button>
                </div>
              </div>
            ) : (
              <div className="mt-5 rounded-xl border border-border p-4" data-testid="visit-cancel-confirm">
                <p className="text-sm text-text-primary">Cancel this {what}? {view.business} is told, and the time is free again.</p>
                {problem && <p role="alert" className="mt-3 rounded-xl border border-danger-line bg-danger-light px-4 py-3 text-sm text-danger">{problem}</p>}
                <div className="mt-4 flex flex-wrap gap-3">
                  <button type="button" className={quiet} disabled={busy} onClick={() => { setMode('view'); setProblem(null) }}>Keep it</button>
                  <button type="button" className={danger} disabled={busy} onClick={() => act('DELETE', {}, `Your ${what} is cancelled.`)} data-testid="visit-cancel-yes">{busy ? 'Cancelling…' : `Yes, cancel`}</button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
      {view?.showPoweredBy !== false && <p className="figure px-4 py-4 text-center text-xs text-text-muted sm:mt-4 sm:py-0">Powered by {PRODUCT_NAME}</p>}
    </main>
  )
}
