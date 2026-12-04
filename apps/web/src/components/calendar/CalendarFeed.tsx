'use client'

import { useState } from 'react'

/**
 * T-213: "Show bookings in your calendar". A private address the business adds to its own calendar
 * app; it lists its booked and blocked time. Only a hash of the address's secret is kept, so the
 * address is shown once, when it is made. "Make a new address" replaces it, and the old one stops
 * working at once. T-228: it lives in Settings › Calendar as "Subscribe", and can be turned off.
 */
export function CalendarFeed({ made, madeAt }: { made: boolean; madeAt: string | null }) {
  const [address, setAddress] = useState<string | null>(null)
  const [exists, setExists] = useState(made)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)

  async function turnOff() {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/calendar/feed', { method: 'DELETE' })
      if (!res.ok) {
        setError('The link could not be turned off. Please try again.')
        return
      }
      setAddress(null)
      setExists(false)
      setConfirming(false)
    } catch {
      setError('We could not reach the server. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  async function make() {
    setBusy(true)
    setError(null)
    setCopied(false)
    try {
      const res = await fetch('/api/calendar/feed', { method: 'POST' })
      const json = (await res.json().catch(() => null)) as { address?: string; error?: { message?: string } } | null
      if (!res.ok || !json?.address) {
        setError(json?.error?.message || 'The address could not be made. Please try again.')
        return
      }
      setAddress(json.address)
      setExists(true)
      setConfirming(false)
    } catch {
      setError('We could not reach the server. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  const quiet = 'inline-flex min-h-[44px] items-center justify-center rounded-lg border border-field bg-white px-4 text-sm font-semibold text-text-primary transition-colors hover:bg-surface disabled:opacity-50'
  const main = 'inline-flex min-h-[44px] items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-white transition-colors hover:bg-primary-hover disabled:opacity-50'

  return (
    <section className="rounded-2xl bg-white p-5 shadow-warm-md sm:p-6" aria-labelledby="feed-title" data-testid="calendar-feed">
      <h2 id="feed-title" className="font-display text-base font-bold text-text-primary">Subscribe from any calendar app</h2>
      <p className="mt-1 text-sm text-text-secondary">
        Apple Calendar, Outlook or another app: add a private link and your bookings appear there. It only shows them; it does not read your calendar, so busy times there do not block anything.
      </p>
      {error && <p role="alert" className="mt-3 text-sm font-semibold text-danger">{error}</p>}

      {address ? (
        <div className="mt-4" data-testid="feed-address">
          <p className="text-sm font-semibold text-text-primary">Your address</p>
          <p className="mt-0.5 text-xs text-text-muted">Copy it now. For your safety it is shown only this once.</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input readOnly value={address} aria-label="Your calendar address" onFocus={(e) => e.currentTarget.select()} className="figure min-h-[44px] min-w-0 flex-1 rounded-lg border border-field bg-surface px-3 text-xs text-text-primary focus:outline-none focus:ring-2" />
            <button
              type="button"
              className={main}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(address)
                  setCopied(true)
                } catch {
                  setCopied(false)
                }
              }}
            >
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <ol className="mt-4 space-y-2 text-sm text-text-secondary" data-testid="feed-steps">
            <li><span className="font-semibold text-text-primary">Apple:</span> on an iPhone, Settings › Calendar › Accounts › Add Account › Other › Add Subscribed Calendar, and paste. On a Mac, File › New Calendar Subscription.</li>
            <li><span className="font-semibold text-text-primary">Google:</span> on a computer, beside &quot;Other calendars&quot; press +, choose &quot;From URL&quot;, and paste. (Connecting Google above does more.)</li>
            <li><span className="font-semibold text-text-primary">Outlook:</span> Add calendar › Subscribe from web, and paste.</li>
          </ol>
          <p className="mt-3 text-xs text-text-muted">Calendar apps read the address every few hours, so a new booking can take a while to show. Anyone with the address can see your bookings: do not share it.</p>
        </div>
      ) : exists ? (
        <div className="mt-4">
          <p className="text-sm text-text-primary" data-testid="feed-exists">
            You have an address{madeAt ? `, made on ${new Date(madeAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}` : ''}. It is shown only when it is made. If you have lost it, or someone else has it, make a new one.
          </p>
          {confirming ? (
            <div className="mt-3">
              <p className="text-sm text-text-primary">Make a new address? The one in your calendar app stops working, and you add the new one in its place.</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" className={main} disabled={busy} onClick={make} data-testid="confirm-new-feed">{busy ? 'Making…' : 'Make a new address'}</button>
                <button type="button" className={quiet} disabled={busy} onClick={() => setConfirming(false)}>Keep the one I have</button>
              </div>
            </div>
          ) : (
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className={quiet} onClick={() => setConfirming(true)} data-testid="new-feed">Make a new address</button>
              <button type="button" className={quiet} disabled={busy} onClick={turnOff} data-testid="turn-off-feed">Turn off the link</button>
            </div>
          )}
        </div>
      ) : (
        <button type="button" className={`${main} mt-4`} disabled={busy} onClick={make} data-testid="make-feed">{busy ? 'Making…' : 'Get my subscribe link'}</button>
      )}
    </section>
  )
}
