'use client'

/**
 * Meta Pixel for OUR marketing pages (T-144). Rendered by SiteNav and the
 * signup page only, never the dashboard, the widget or a customer's quote
 * page. Off without NEXT_PUBLIC_META_PIXEL_ID, and off when the browser sends
 * Global Privacy Control (a legal opt-out signal in several US states).
 *
 * T-224 (C4): the pixel's script is added once the page has finished loading and
 * the browser is idle (`lazyOnload`), so it never competes with the page itself.
 * It used to be added as the page became interactive. An event fired before the
 * script is there is dropped, as it always was (`trackMeta` checks for it).
 */
import Script from 'next/script'
import { useEffect, useState } from 'react'
import { CONSENT_CHANGED_EVENT, consentAllowsMarketing, mustAskConsent, readConsent } from '@/lib/cookie-consent'
import { ASKS_CONSENT, CookieBanner } from './CookieBanner'

type Fbq = (...args: unknown[]) => void
declare global {
  interface Window {
    fbq?: Fbq
  }
  interface Navigator {
    globalPrivacyControl?: boolean
  }
}

const PIXEL_ID = process.env.NEXT_PUBLIC_META_PIXEL_ID

/**
 * T-226 (G): and, for a visitor from the UK, the EU/EEA or Switzerland (the middleware's `q_ask` cookie),
 * only once they accepted marketing cookies on the banner. Everyone else: as before.
 */
function trackingAllowed(): boolean {
  if (!PIXEL_ID || typeof navigator === 'undefined' || navigator.globalPrivacyControl === true) return false
  return consentAllowsMarketing(mustAskConsent(), readConsent())
}

/** Fire a standard event with a dedup id shared with the Conversions API. */
export function trackMeta(eventName: string, params: Record<string, unknown> = {}, eventId?: string): void {
  if (!trackingAllowed() || typeof window === 'undefined' || !window.fbq) return
  window.fbq('track', eventName, params, eventId ? { eventID: eventId } : undefined)
}

export function MetaPixel() {
  const [allowed, setAllowed] = useState(false)
  useEffect(() => {
    const check = () => setAllowed(trackingAllowed())
    check()
    // T-226: the banner's "Accept" loads it at once; a later "Reject" stops new events (trackMeta checks
    // again), and the script already on the page goes with the next page load
    window.addEventListener(CONSENT_CHANGED_EVENT, check)
    return () => window.removeEventListener(CONSENT_CHANGED_EVENT, check)
  }, [])
  // T-226: the banner exists only where there is something to ask about (T-232: the pixel or Reditus)
  const banner = ASKS_CONSENT ? <CookieBanner /> : null
  if (!allowed) return banner
  return (
    <>
    {banner}
    <Script id="meta-pixel" strategy="lazyOnload">
      {`!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init',${JSON.stringify(PIXEL_ID)});fbq('track','PageView');`}
    </Script>
    </>
  )
}
