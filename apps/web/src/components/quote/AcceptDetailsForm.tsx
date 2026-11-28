'use client'

import { useEffect, useRef, useState } from 'react'
import type { CalendarWindow, QuoteTimesResponse } from '@qolumns/shared'
import { TIMING_CHOICES, checkAcceptance, checkAcceptanceWithTime, type Timing } from '@/lib/acceptance'
import { TimePicker } from '@/components/calendar/TimePicker'

/**
 * T-151: tapping Accept asks for the next step — when suits the customer,
 * the job address and a phone number — and accepts with them in one go, so
 * the business's acceptance email carries all of it.
 *
 * T-171: when it opens it is scrolled into view and its first field takes
 * the focus (it used to appear mid-page, where a phone might not show it).
 * The fields have an edge that can be seen (3:1), and the timing note has a
 * label of its own, not only a placeholder.
 *
 * T-213: for a business whose calendar is open (`calendar` is given), "When suits you?" is the
 * time picker: the customer picks a real arrival window from the business's free times. A way out
 * is always there and is never drawn as an error: "None of these suit me, I'll arrange a time with
 * {business}" brings back the three choices and the note. When no time is free, or the free times
 * cannot be read, the three choices are shown by themselves. Without `calendar` nothing here is
 * different from before.
 */
export function AcceptDetailsForm({
  businessName,
  initialPhone,
  phoneExample,
  submitting,
  serverErrors,
  onCancel,
  onConfirm,
  calendar,
}: {
  businessName: string
  initialPhone: string
  phoneExample?: string
  submitting: boolean
  serverErrors?: Partial<Record<string, string>>
  onCancel: () => void
  onConfirm: (details: { timing?: Timing; timingNote: string; address: string; phone: string; window?: { start: string; end: string } }) => void
  /** T-213: the business's free times are read from here; `taken` goes up each time the server says a picked time has gone */
  calendar?: { quoteId: string; token: string; taken: number } | null
}) {
  const [timing, setTiming] = useState<Timing | ''>('')
  // T-213: 'loading' until the free times arrive, then 'pick' (the picker) or 'arrange' (the three choices)
  const [mode, setMode] = useState<'loading' | 'pick' | 'arrange'>(calendar ? 'loading' : 'arrange')
  const [times, setTimes] = useState<QuoteTimesResponse | null>(null)
  const [picked, setPicked] = useState<CalendarWindow | null>(null)
  const calendarQuote = calendar?.quoteId
  const calendarToken = calendar?.token
  const taken = calendar?.taken ?? 0
  useEffect(() => {
    if (!calendarQuote || !calendarToken) return
    let cancelled = false
    // a time that has just gone: the old times are never shown beside the sentence that says so
    if (taken > 0) setMode('loading')
    fetch(`/api/public/quotes/${calendarQuote}/times?token=${encodeURIComponent(calendarToken)}`)
      .then((res) => (res.ok ? (res.json() as Promise<QuoteTimesResponse>) : null))
      .then((data) => {
        if (cancelled) return
        const free = data && data.days.length > 0 ? data : null
        setTimes(free)
        setPicked(null)
        // no free time, or the calendar could not be read: the way out, by itself
        setMode(free ? 'pick' : 'arrange')
      })
      .catch(() => {
        if (!cancelled) setMode('arrange')
      })
    return () => {
      cancelled = true
    }
  }, [calendarQuote, calendarToken, taken])
  const [note, setNote] = useState('')
  const [address, setAddress] = useState('')
  const [phone, setPhone] = useState(initialPhone)
  const [touched, setTouched] = useState(false)
  const picking = mode === 'pick' && times !== null
  const check = picking ? checkAcceptanceWithTime({ window: picked, address, phone }) : checkAcceptance({ timing, timingNote: note, address, phone })
  const errors: Partial<Record<string, string>> = { ...(touched && !check.ok ? check.errors : {}), ...serverErrors }
  const input = 'w-full min-h-[48px] px-4 py-3 text-base border border-field rounded-xl bg-white text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:border-primary transition'
  const root = useRef<HTMLDivElement>(null)
  const first = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    root.current?.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' })
    first.current?.focus({ preventScroll: true })
  }, [])

  return (
    <div ref={root} className="scroll-mt-4 space-y-5 rounded-2xl border border-border bg-background p-5" data-testid="accept-details">
      <div>
        <h3 className="font-display text-lg font-bold text-text-primary">Great. A few details for {businessName}</h3>
        <p className="mt-1 text-sm text-text-secondary">So they can get in touch and plan the job.</p>
      </div>

      {mode === 'loading' && (
        <p className="text-sm text-text-secondary" role="status" data-testid="times-loading">Looking up {businessName}&apos;s free times…</p>
      )}

      {taken > 0 && mode !== 'arrange' && (
        <p role="alert" className="-mb-2 rounded-xl border border-border bg-mist px-4 py-3 text-sm font-semibold text-text-primary" data-testid="time-taken">
          That time has just been taken. Please pick another.
        </p>
      )}

      {picking && times && (
        <div>
          <TimePicker times={times} value={picked} onChange={setPicked} />
          {errors.window && <p className="text-xs text-danger mt-1">{errors.window}</p>}
          <button
            type="button"
            onClick={() => setMode('arrange')}
            className="mt-2 inline-flex min-h-[44px] items-center text-left text-sm font-semibold text-text-secondary underline underline-offset-4"
            data-testid="arrange-instead"
          >
            None of these suit me, I&apos;ll arrange a time with {businessName}
          </button>
        </div>
      )}

      {mode === 'arrange' && calendar && (
        <p className="-mb-2 text-sm text-text-secondary" data-testid="arrange-note">
          {times ? `You'll arrange a time with ${businessName}.` : `${businessName} will arrange a time with you.`}{' '}
          {times && (
            <button type="button" onClick={() => setMode('pick')} className="inline-flex min-h-[44px] items-center font-semibold text-primary underline underline-offset-4" data-testid="pick-instead">
              Pick a time instead
            </button>
          )}
        </p>
      )}

      {mode === 'arrange' && (
      <fieldset>
        <legend className="text-[13px] font-semibold text-text-primary mb-2">When suits you?</legend>
        <div className="space-y-2">
          {TIMING_CHOICES.map((choice, i) => (
            <label key={choice.value} className="flex min-h-[48px] items-center gap-2.5 px-4 py-3 bg-white border border-field rounded-xl cursor-pointer has-[:checked]:border-primary has-[:checked]:bg-mint transition">
              <input ref={i === 0 ? first : undefined} type="radio" name="timing" value={choice.value} checked={timing === choice.value} onChange={() => setTiming(choice.value)} className="w-[18px] h-[18px] accent-[var(--color-primary)]" />
              <span className="text-sm text-text-primary">{choice.label}</span>
            </label>
          ))}
        </div>
        {errors.timing && <p className="text-xs text-danger mt-1">{errors.timing}</p>}
        <label htmlFor="timing-note" className="mt-3 block text-[13px] font-semibold text-text-primary mb-1.5">Anything about timing? <span className="font-normal text-text-muted">(optional)</span></label>
        <input id="timing-note" type="text" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className={input} />
      </fieldset>
      )}

      <div>
        <label htmlFor="job-address" className="block text-[13px] font-semibold text-text-primary mb-1.5">Address of the job</label>
        <input id="job-address" type="text" autoComplete="street-address" value={address} onChange={(e) => setAddress(e.target.value)} className={input} />
        {errors.address && <p className="text-xs text-danger mt-1">{errors.address}</p>}
      </div>

      <div>
        <label htmlFor="accept-phone" className="block text-[13px] font-semibold text-text-primary mb-1.5">Best phone number</label>
        <input id="accept-phone" type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={phoneExample} className={input} />
        {errors.phone && <p className="text-xs text-danger mt-1">{errors.phone}</p>}
      </div>

      <div className="flex gap-3">
        <button type="button" onClick={onCancel} className="min-h-[48px] py-3 px-4 text-sm font-semibold text-text-secondary border border-field rounded-xl hover:bg-surface transition">
          Back
        </button>
        <button
          type="button"
          disabled={submitting || mode === 'loading'}
          onClick={() => {
            setTouched(true)
            if (!check.ok) return
            if (picking && picked) onConfirm({ timingNote: '', address, phone, window: { start: picked.start, end: picked.end } })
            else onConfirm({ timing: check.value.timing as Timing, timingNote: note, address, phone })
          }}
          className="flex-1 min-h-[48px] py-3 px-4 rounded-xl font-display font-bold text-on-primary bg-primary hover:bg-primary-hover disabled:opacity-50 transition"
        >
          {submitting ? 'Accepting…' : 'Confirm and accept'}
        </button>
      </div>
    </div>
  )
}
