'use client'

/**
 * T-223 (E1): counts page views on OUR public pages with Vercel Web Analytics. Rendered by the
 * marketing header (SiteNav) and by the sign-up page, and by nothing else: never the dashboard,
 * the admin pages, the widget or a customer's quote page (a unit test walks the source tree and
 * fails if one of them ever reaches this file).
 *
 * No cookie and no banner: the library stores nothing in the browser and sends a page view only
 * (lib/page-views.ts drops everything else and cleans the address). A page view is sent while
 * this component is on the page; once the person moves to a page without it, nothing is sent.
 * Off on a laptop. The marker it leaves is hidden and is there for the checks to find.
 *
 * T-236: and the few named events of lib/page-views.ts (SITE_EVENTS), sent by `trackSiteEvent` from the same
 * marketing pages. The library's filter (pageViewOnly) checks each one again before it leaves.
 */
import { Analytics, type BeforeSendEvent } from '@vercel/analytics/next'
import { track } from '@vercel/analytics'
import { useEffect, useState } from 'react'
import { pageViewOnly, pageViewsOn, siteEvent, type SiteEventName, type SiteEventProps } from '@/lib/page-views'

const beforeSend = (event: BeforeSendEvent) => pageViewOnly(event)

/**
 * T-236: one named event from the list, on a real address only. Nothing is sent where this component is not
 * on the page (the library has nowhere to send it), and nothing off the list is sent anywhere.
 */
export function trackSiteEvent<N extends SiteEventName>(name: N, props: SiteEventProps<N>): void {
  if (typeof window === 'undefined' || !pageViewsOn(window.location.hostname)) return
  const allowed = siteEvent(name, props)
  if (allowed) track(allowed.name, allowed.data)
}

export function PageViews() {
  const [on, setOn] = useState(false)
  useEffect(() => setOn(pageViewsOn(window.location.hostname)), [])
  return (
    <>
      <span hidden data-testid="page-views" data-state={on ? 'on' : 'off'} />
      {on && <Analytics beforeSend={beforeSend} />}
    </>
  )
}
