'use client'

/**
 * T-226 (G): the cookie choice, for visitors from the UK, the EU/EEA and Switzerland only (the middleware's
 * `q_ask` cookie, lib/cookie-consent.ts). Everyone else never sees it.
 *
 * Small and plain: a white card at the foot of the screen, one sentence, and "Accept" and "Reject" with
 * equal weight (the same size, the same style, side by side). Nothing loads before a choice: the Meta
 * Pixel waits for "Accept". The choice is remembered for 180 days; the footer's "Cookie settings" opens
 * this again to change it. It never takes the focus and never covers the page with a dimmed layer.
 */
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { OPEN_COOKIE_SETTINGS_EVENT, mustAskConsent, readConsent, saveConsent, type MarketingConsent } from '@/lib/cookie-consent'

export const COOKIE_BANNER = {
  label: 'Cookie choice',
  text: 'May we use a Meta advertising cookie to see whether our ads work? Nothing is set unless you accept.',
  accept: 'Accept',
  reject: 'Reject',
  more: 'Cookies in our privacy policy',
  settings: 'Cookie settings',
} as const

const CHOICE = 'motion-press inline-flex min-h-[44px] min-w-[7rem] items-center justify-center rounded-lg border border-field bg-white px-5 text-sm font-semibold text-text-primary hover:bg-surface'

export function CookieBanner() {
  const [open, setOpen] = useState(false)
  const [current, setCurrent] = useState<MarketingConsent | null>(null)

  useEffect(() => {
    if (!mustAskConsent()) return
    const choice = readConsent()
    setCurrent(choice)
    if (!choice) setOpen(true)
    const reopen = () => {
      setCurrent(readConsent())
      setOpen(true)
    }
    window.addEventListener(OPEN_COOKIE_SETTINGS_EVENT, reopen)
    return () => window.removeEventListener(OPEN_COOKIE_SETTINGS_EVENT, reopen)
  }, [])

  if (!open) return null
  const choose = (choice: MarketingConsent) => {
    saveConsent(choice)
    setCurrent(choice)
    setOpen(false)
  }
  return (
    <section
      aria-label={COOKIE_BANNER.label}
      className="fixed inset-x-4 bottom-4 z-50 mx-auto max-w-xl rounded-2xl border border-border bg-white p-5 shadow-warm-lg"
      data-testid="cookie-banner"
    >
      <p className="text-sm text-text-primary">
        {COOKIE_BANNER.text}{' '}
        <Link href="/privacy#cookies" className="font-semibold text-primary underline underline-offset-2">{COOKIE_BANNER.more}</Link>
      </p>
      {current ? (
        <p className="mt-2 text-xs text-text-muted" data-testid="cookie-current">
          Your choice now: {current === 'accepted' ? COOKIE_BANNER.accept : COOKIE_BANNER.reject}
        </p>
      ) : null}
      <div className="mt-4 flex flex-wrap gap-3">
        <button type="button" className={CHOICE} onClick={() => choose('accepted')} data-testid="cookie-accept">
          {COOKIE_BANNER.accept}
        </button>
        <button type="button" className={CHOICE} onClick={() => choose('rejected')} data-testid="cookie-reject">
          {COOKIE_BANNER.reject}
        </button>
      </div>
    </section>
  )
}

/**
 * The footer's "Cookie settings": shown only to a visitor who is asked (and only where there is a pixel),
 * it opens the banner again.
 */
export function CookieSettingsLink({ className = '' }: { className?: string }) {
  const [shown, setShown] = useState(false)
  useEffect(() => setShown(Boolean(process.env.NEXT_PUBLIC_META_PIXEL_ID) && mustAskConsent()), [])
  if (!shown) return null
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        try {
          window.dispatchEvent(new Event(OPEN_COOKIE_SETTINGS_EVENT))
        } catch {
          // nothing to do
        }
      }}
      data-testid="cookie-settings"
    >
      {COOKIE_BANNER.settings}
    </button>
  )
}
