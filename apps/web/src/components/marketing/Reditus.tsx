'use client'

/**
 * T-232: Reditus, our affiliate programme's tracking. Rendered where the Meta Pixel is (SiteNav: every
 * marketing page; the sign-up page), never the dashboard, a business's quote link, its website form or a
 * customer's estimate. Off without NEXT_PUBLIC_REDITUS_ID.
 *
 * It follows the Meta Pixel's cookie rules (AD-172): a marketing cookie (`_gr_id`, set only when a visitor
 * arrives from a partner's link with `?red=` or `?refby=`), so a visitor from the UK, the EU/EEA or Switzerland
 * gets it only after "Accept", and nobody gets it when the browser sends Global Privacy Control. The script is
 * added once the page is idle (`lazyOnload`), as the pixel is.
 *
 * The sign-up's conversion is sent later, from the dashboard, once the business exists (ReditusJoined).
 */
import Script from 'next/script'
import { useEffect, useState } from 'react'
import { AFFILIATE_PROGRAM } from '@qolumns/shared'
import { CONSENT_CHANGED_EVENT, consentAllowsMarketing, mustAskConsent, readConsent } from '@/lib/cookie-consent'

export const REDITUS_ID = process.env.NEXT_PUBLIC_REDITUS_ID
export const REDITUS_SCRIPT = 'https://script.getreditus.com/v2.js'

type Gr = ((...args: unknown[]) => void) & { q?: unknown[]; ce?: number }
declare global {
  interface Window {
    gr?: Gr
  }
}

/** May Reditus run for this visitor? (the id is set, no Global Privacy Control, and the cookie choice allows it) */
export function reditusAllowed(id: string | undefined = REDITUS_ID): boolean {
  if (!id || typeof navigator === 'undefined' || navigator.globalPrivacyControl === true) return false
  return consentAllowsMarketing(mustAskConsent(), readConsent())
}

/** Reditus's loader, as its dashboard gives it: a queue for calls made before the script arrives, then the script */
export function reditusLoader(id: string): string {
  return `(function(w,d,s,p){w.gr=w.gr||function(){(w.gr.q=w.gr.q||[]).push(arguments)};w.gr.ce=${AFFILIATE_PROGRAM.cookieDays};var t=d.createElement(s);t.async=true;t.src=p;var f=d.getElementsByTagName(s)[0];f.parentNode.insertBefore(t,f)})(window,document,'script',${JSON.stringify(REDITUS_SCRIPT)});gr('initCustomer',${JSON.stringify(id)});gr('track','pageview');`
}

export function Reditus() {
  const [allowed, setAllowed] = useState(false)
  useEffect(() => {
    const check = () => setAllowed(reditusAllowed())
    check()
    // the banner's "Accept" loads it at once
    window.addEventListener(CONSENT_CHANGED_EVENT, check)
    return () => window.removeEventListener(CONSENT_CHANGED_EVENT, check)
  }, [])
  if (!allowed || !REDITUS_ID) return null
  return (
    <Script id="reditus" strategy="lazyOnload">
      {reditusLoader(REDITUS_ID)}
    </Script>
  )
}
