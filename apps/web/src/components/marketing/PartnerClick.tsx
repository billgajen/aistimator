'use client'

import { useEffect } from 'react'
import { PARTNER_CLICK_ROUTE, PARTNER_PARAM, cleanPartnerCode, looksLikeRobot, withoutPartnerParam } from '@/lib/partner-click'

/**
 * T-238: a partner's outreach link (`?p=<code>`). After the page has loaded, the browser sends the code and the page's
 * path with `navigator.sendBeacon` (a person's browser, not a mail scanner fetching the link), then takes `?p=` out of
 * the address bar. No cookie, no local storage; every failure is silent. Draws nothing.
 */
export function PartnerClick() {
  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has(PARTNER_PARAM)) return
    const done = () => {
      try {
        const code = cleanPartnerCode(new URLSearchParams(window.location.search).get(PARTNER_PARAM))
        if (code && !looksLikeRobot(navigator.userAgent, navigator.webdriver === true) && typeof navigator.sendBeacon === 'function') {
          navigator.sendBeacon(PARTNER_CLICK_ROUTE, JSON.stringify({ code, page: window.location.pathname }))
        }
      } catch {
        // nothing: a click that cannot be sent is not recorded
      }
      try {
        const clean = withoutPartnerParam(window.location.href)
        // the router's own state is kept, so Next stays in step with the address (Next 14.1+)
        if (clean) window.history.replaceState(window.history.state, '', clean)
      } catch {
        // nothing
      }
    }
    if (document.readyState === 'complete') done()
    else {
      window.addEventListener('load', done, { once: true })
      return () => window.removeEventListener('load', done)
    }
  }, [])
  return null
}
