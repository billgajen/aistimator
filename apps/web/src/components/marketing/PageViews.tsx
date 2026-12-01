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
 */
import { Analytics, type BeforeSendEvent } from '@vercel/analytics/next'
import { useEffect, useState } from 'react'
import { pageViewOnly, pageViewsOn } from '@/lib/page-views'

const beforeSend = (event: BeforeSendEvent) => pageViewOnly(event)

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
