'use client'

import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { ASSISTANT_NAME, PRODUCT_NAME } from '@qolumns/shared'
import type { CalendarChoice } from '@/lib/calendar/google/pure'

/**
 * T-228: Settings › Calendar, Google. Connect (Google's own consent screen), pick the calendars that
 * count as busy and the one bookings are written to, show titles in the calendar view or not, and
 * disconnect. A refused token shows "Reconnect your calendar"; booking goes on meanwhile on Qolumns'
 * own times.
 */

interface State {
  available: boolean
  connected: boolean
  account?: string | null
  status?: 'ok' | 'reconnect'
  calendars?: CalendarChoice[]
  busy?: string[]
  write?: string
  showTitles?: boolean
  refreshedAt?: string | null
}

const quiet = 'inline-flex min-h-[44px] items-center justify-center rounded-lg border border-field bg-white px-4 text-sm font-semibold text-text-primary transition-colors hover:bg-surface disabled:opacity-50'
const main = 'inline-flex min-h-[44px] items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-white transition-colors hover:bg-primary-hover disabled:opacity-50'
const danger = 'inline-flex min-h-[44px] items-center justify-center rounded-lg border border-danger bg-white px-4 text-sm font-semibold text-danger transition-colors hover:bg-danger-light disabled:opacity-50'

const RESULT: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: 'Google Calendar is connected. Your busy times now block slots, and bookings are written to it.' },
  cancelled: { ok: false, text: 'Google was not connected. To connect, press Connect Google and allow access to your calendar.' },
  denied: { ok: false, text: 'Google said no. Allow access to your calendar when Google asks, or ask us for help.' },
  failed: { ok: false, text: 'Google could not be connected. Please try again.' },
  unavailable: { ok: false, text: 'Connecting Google is not available yet.' },
}

export function GoogleCalendarSettings() {
  const params = useSearchParams()
  const result = RESULT[params.get('google') ?? '']
  const [data, setData] = useState<State | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<string[]>([])
  const [write, setWrite] = useState('')
  const [showTitles, setShowTitles] = useState(false)
  const [saving, setSaving] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)

  const load = useCallback(() => {
    fetch('/api/calendar/google')
      .then((res) => (res.ok ? (res.json() as Promise<State>) : Promise.reject(new Error('failed'))))
      .then((json) => {
        setData(json)
        setBusy(json.busy ?? [])
        setWrite(json.write ?? '')
        setShowTitles(json.showTitles === true)
        setFailed(false)
      })
      .catch(() => setFailed(true))
  }, [])
  useEffect(load, [load])

  async function save() {
    setSaving(true)
    setNote(null)
    setError(null)
    try {
      const res = await fetch('/api/calendar/google', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ busy, write, showTitles }) })
      if (!res.ok) throw new Error('failed')
      setNote('Saved. Your busy times are up to date.')
      load()
    } catch {
      setError('Your choices could not be saved. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  async function disconnect() {
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/calendar/google', { method: 'DELETE' })
      if (!res.ok) throw new Error('failed')
      setConfirming(false)
      setNote('Google Calendar is disconnected. Bookings already in it stay there.')
      load()
    } catch {
      setError('Google could not be disconnected. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  const connect = (
    <a href="/api/calendar/google/connect" className={main} data-testid="connect-google">
      {data?.connected ? 'Reconnect Google' : 'Connect Google'}
    </a>
  )

  return (
    <section className="rounded-2xl bg-white p-5 shadow-warm-md sm:p-6" aria-labelledby="google-title" data-testid="google-calendar">
      <h2 id="google-title" className="font-display text-base font-bold text-text-primary">Google Calendar</h2>
      <p className="mt-1 text-sm text-text-secondary">
        Connect it and anything in your Google Calendar blocks those times for customers and {ASSISTANT_NAME}. Every booking, change and cancellation is written to it, with the customer, phone, address and job.
      </p>

      {result && (
        <p role="status" className={`mt-3 rounded-xl px-4 py-3 text-sm font-semibold ${result.ok ? 'border border-secondary-line bg-secondary-light text-secondary' : 'border border-danger-line bg-danger-light text-danger'}`} data-testid="google-result">
          {result.text}
        </p>
      )}
      {note && <p role="status" className="mt-3 text-sm font-semibold text-secondary" data-testid="google-note">{note}</p>}
      {error && <p role="alert" className="mt-3 text-sm font-semibold text-danger">{error}</p>}

      {failed && !data && (
        <p role="alert" className="mt-4 text-sm text-danger">
          This could not be loaded. <button type="button" className="font-semibold underline" onClick={load}>Try again</button>
        </p>
      )}
      {!data && !failed && <p className="mt-4 text-sm text-text-secondary" role="status">Loading…</p>}

      {data && !data.available && !data.connected && <p className="mt-4 text-sm text-text-muted">Connecting Google is not available yet. The subscribe link below works with Google too.</p>}

      {data && data.available && !data.connected && <div className="mt-4">{connect}</div>}

      {data?.connected && data.status === 'reconnect' && (
        <div className="mt-4 rounded-xl border border-danger-line bg-danger-light p-4" data-testid="google-reconnect">
          <p className="font-semibold text-danger">Reconnect your calendar</p>
          <p className="mt-1 text-sm text-text-primary">Google stopped letting us read your calendar (the access was removed, or your Google password changed). Until you reconnect, customers are offered times from your {PRODUCT_NAME} hours only, and new bookings are not written to Google.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {connect}
            <button type="button" className={quiet} disabled={saving} onClick={disconnect}>Disconnect</button>
          </div>
        </div>
      )}

      {data?.connected && data.status === 'ok' && (
        <div className="mt-4" data-testid="google-connected">
          <p className="text-sm text-text-primary">
            Connected{data.account ? <> as <span className="font-semibold">{data.account}</span></> : ''}.
            {data.refreshedAt && <span className="text-text-muted"> Busy times read {new Date(data.refreshedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}.</span>}
          </p>

          <fieldset className="mt-4">
            <legend className="text-sm font-semibold text-text-primary">Calendars that count as busy</legend>
            <div className="mt-2 space-y-1">
              {(data.calendars ?? []).map((c) => (
                <label key={c.id} className="flex min-h-[44px] cursor-pointer items-center gap-2.5 text-sm text-text-primary">
                  <input
                    type="checkbox"
                    className="h-[18px] w-[18px] accent-[var(--color-primary)]"
                    checked={busy.includes(c.id)}
                    onChange={(e) => setBusy((now) => (e.target.checked ? [...now, c.id] : now.filter((id) => id !== c.id)))}
                    data-testid="busy-calendar"
                  />
                  {c.name}
                  {c.primary && <span className="text-text-muted">(main)</span>}
                </label>
              ))}
            </div>
          </fieldset>

          <div className="mt-4">
            <label htmlFor="write-calendar" className="text-sm font-semibold text-text-primary">Write bookings to</label>
            <select id="write-calendar" value={write} onChange={(e) => setWrite(e.target.value)} className="mt-1 block min-h-[44px] w-full max-w-sm rounded-lg border border-field bg-white px-3 text-sm text-text-primary focus:outline-none focus:ring-2" data-testid="write-calendar">
              {(data.calendars ?? []).filter((c) => !c.readOnly).map((c) => (
                <option key={c.id} value={c.id}>{c.name}{c.primary ? ' (main)' : ''}</option>
              ))}
            </select>
          </div>

          <label className="mt-4 flex min-h-[44px] cursor-pointer items-center gap-2.5 text-sm text-text-primary">
            <input type="checkbox" className="h-[18px] w-[18px] accent-[var(--color-primary)]" checked={showTitles} onChange={(e) => setShowTitles(e.target.checked)} data-testid="show-titles" />
            Show the titles of my Google events in the {PRODUCT_NAME} calendar (otherwise they read &quot;Busy&quot;)
          </label>

          <div className="mt-4 flex flex-wrap gap-2 border-t border-border pt-4">
            <button type="button" className={main} disabled={saving} onClick={save} data-testid="save-google">{saving ? 'Saving…' : 'Save'}</button>
            {confirming ? (
              <>
                <button type="button" className={danger} disabled={saving} onClick={disconnect} data-testid="confirm-disconnect">Disconnect Google</button>
                <button type="button" className={quiet} disabled={saving} onClick={() => setConfirming(false)}>Keep it connected</button>
              </>
            ) : (
              <button type="button" className={quiet} onClick={() => setConfirming(true)} data-testid="disconnect-google">Disconnect</button>
            )}
          </div>
          {confirming && <p className="mt-2 text-sm text-text-secondary">Your Google busy times stop blocking slots and new bookings are no longer written to Google. Bookings already there stay.</p>}
        </div>
      )}
    </section>
  )
}
