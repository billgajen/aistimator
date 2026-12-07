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
 *
 * T-236: a PageView on every move to another page inside the site (a `<Link>` loads no new document, so the
 * snippet's own PageView came only once). The snippet notes the path it counted (`window.__qolumnsPixelPath`); a page change
 * is counted only when the path differs from the last one counted, so the first page is never counted twice,
 * however the pages mount. `trackMetaCustom` sends a custom event (StartSignup) with a dedup id; one fired
 * before the script is there waits for it (`PIXEL_READY_EVENT`) instead of being dropped.
 */
import Script from 'next/script'
import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'
import { CONSENT_CHANGED_EVENT, consentAllowsMarketing, mustAskConsent, readConsent } from '@/lib/cookie-consent'
import { ASKS_CONSENT, CookieBanner } from './CookieBanner'

type Fbq = (...args: unknown[]) => void
declare global {
  interface Window {
    fbq?: Fbq
    /** T-236: the path of the last PageView the pixel was given */
    __qolumnsPixelPath?: string
  }
  interface Navigator {
    globalPrivacyControl?: boolean
  }
}

const PIXEL_ID = process.env.NEXT_PUBLIC_META_PIXEL_ID
/** T-236: said by the snippet once `fbq` is there */
export const PIXEL_READY_EVENT = 'qolumns:pixel-ready'

/**
 * T-226 (G): and, for a visitor from the UK, the EU/EEA or Switzerland (the middleware's `q_ask` cookie),
 * only once they accepted marketing cookies on the banner. Everyone else: as before.
 */
export function trackingAllowed(): boolean {
  if (!PIXEL_ID || typeof navigator === 'undefined' || navigator.globalPrivacyControl === true) return false
  return consentAllowsMarketing(mustAskConsent(), readConsent())
}

/** Fire a standard event with a dedup id shared with the Conversions API. */
export function trackMeta(eventName: string, params: Record<string, unknown> = {}, eventId?: string): void {
  if (!trackingAllowed() || typeof window === 'undefined' || !window.fbq) return
  window.fbq('track', eventName, params, eventId ? { eventID: eventId } : undefined)
}

/**
 * T-236: a custom event (`fbq('trackCustom')`) with a dedup id shared with the Conversions API. Same rules as
 * `trackMeta`; asked again when the pixel arrives, since a choice can change meanwhile.
 */
export function trackMetaCustom(eventName: string, params: Record<string, unknown>, eventId: string): void {
  if (typeof window === 'undefined' || !trackingAllowed()) return
  const fire = () => {
    if (trackingAllowed()) window.fbq?.('trackCustom', eventName, params, { eventID: eventId })
  }
  if (window.fbq) fire()
  else window.addEventListener(PIXEL_READY_EVENT, fire, { once: true })
}

/** T-236: should a page change be counted? Only once the pixel counted a page, and only for a new path */
export function pageChangeCounts(counted: string | undefined, now: string): boolean {
  return counted !== undefined && counted !== now
}

export function MetaPixel() {
  const [allowed, setAllowed] = useState(false)
  const pathname = usePathname()
  useEffect(() => {
    if (!allowed || !window.fbq) return
    const now = window.location.pathname
    if (pageChangeCounts(window.__qolumnsPixelPath, now) && trackingAllowed()) window.fbq('track', 'PageView')
    window.__qolumnsPixelPath = now
  }, [allowed, pathname])
  useEffect(() => {
    const check = () => setAllowed(trackingAllowed())
    check()
    // T-226: the banner's "Accept" loads it at once; a later "Reject" stops new events (trackMeta checks
    // again), and the script already on the page goes with the next page load
    window.addEventListener(CONSENT_CHANGED_EVENT, check)
    return () => window.removeEventListener(CONSENT_CHANGED_EVENT, check)
  }, [])
  // T-226: the banner exists only where there is something to ask about (T-233: the pixel or Affonso)
  const banner = ASKS_CONSENT ? <CookieBanner /> : null
  if (!allowed) return banner
  return (
    <>
    {banner}
    <Script id="meta-pixel" strategy="lazyOnload">
      {`!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init',${JSON.stringify(PIXEL_ID)});fbq('track','PageView');window.__qolumnsPixelPath=location.pathname;window.dispatchEvent(new Event(${JSON.stringify(PIXEL_READY_EVENT)}));`}
    </Script>
    </>
  )
}
