'use client'

/**
 * T-236: what our marketing pages note about the way to sign up. Rendered by SiteNav (every marketing page) and
 * the sign-up page, and by nothing else: never the dashboard, the admin pages, the widget or a quote page.
 *
 * - A press of a main sign-up button (`data-cta`: a page's own, the header's, the menu's, the footer's): a
 *   `cta_click` for the page-view counter, naming which button (lib/start-signup.ts), and StartSignup.
 * - The sign-up page opening (`onSignupPage`): StartSignup.
 *
 * StartSignup goes once per visit, to the Meta Pixel and to our Conversions API route with the same event id,
 * and only where the pixel itself may run (its id set, no GPC, consent where it is asked). It carries the page's
 * address with the campaign tags alone, and nothing about the visitor.
 */
import { useEffect } from 'react'
import { CONSENT_CHANGED_EVENT } from '@/lib/cookie-consent'
import { pageViewAddress } from '@/lib/page-views'
import { START_SIGNUP_EVENT, claimStartSignup, ctaOf, startSignupPending } from '@/lib/start-signup'
import { trackMetaCustom, trackingAllowed } from './MetaPixel'
import { trackSiteEvent } from './PageViews'

function tabStore(): Storage | null {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

/** 32 hex characters (getRandomValues works on every page; randomUUID only on a secure one) */
function newEventId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function startSignup(): void {
  // T-239: not again within 30 minutes of the last one (the route's cookie), in any tab
  if (!trackingAllowed() || startSignupPending(document.cookie)) return
  const eventId = claimStartSignup(tabStore(), newEventId)
  if (!eventId) return
  trackMetaCustom(START_SIGNUP_EVENT, {}, eventId)
  fetch('/api/marketing/event', {
    method: 'POST',
    keepalive: true,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ eventName: START_SIGNUP_EVENT, eventId, pageUrl: pageViewAddress(window.location.href) ?? undefined }),
  }).catch(() => undefined)
}

export function SignupSignals({ onSignupPage = false }: { onSignupPage?: boolean }) {
  useEffect(() => {
    const pressed = (event: MouseEvent) => {
      const cta = ctaOf(event.target instanceof Element ? event.target : null, document)
      if (!cta) return
      trackSiteEvent('cta_click', { cta })
      startSignup()
    }
    document.addEventListener('click', pressed, { capture: true })
    if (onSignupPage) {
      startSignup()
      // an "Accept" given on the sign-up page itself
      window.addEventListener(CONSENT_CHANGED_EVENT, startSignup)
    }
    return () => {
      document.removeEventListener('click', pressed, { capture: true })
      window.removeEventListener(CONSENT_CHANGED_EVENT, startSignup)
    }
  }, [onSignupPage])
  return null
}
