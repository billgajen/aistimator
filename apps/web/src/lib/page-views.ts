/**
 * T-223 (E1): page views on our own public pages, counted by Vercel Web Analytics.
 *
 * What this file decides, as plain functions a unit test can go through:
 *
 *   - WHERE: only on a real address. On a laptop (localhost) nothing is loaded: there is no
 *     Vercel in front of the site to serve the script, and a missing script would be an error
 *     in every local check of a marketing page.
 *   - WHAT: page views only. Anything that is not a page view is dropped before it is sent, so
 *     no custom event can ever leave, whoever calls the library later.
 *   - THE ADDRESS SENT: the page's path and the five campaign tags (utm_*), nothing else. Every
 *     other part of a query string is removed first (a mailing tool's link can carry an id of
 *     the person it was sent to), and so is a tag that carries an "@".
 *
 * No cookie is involved anywhere here; the component that uses this (components/marketing/
 * PageViews.tsx) is mounted by the marketing header and the sign-up page, and by nothing else.
 */
import { UTM_KEYS } from '@/lib/signup-source'

/** Who counts them, as the Privacy Policy names it (the page never types a provider's name) */
export const PAGE_VIEWS_BY = 'Vercel Web Analytics'

/** A laptop or a check run: no page views from here */
export function isLocalHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '')
  return host === '' || host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host === '0.0.0.0' || host === '::1'
}

/** Are page views counted on this host? */
export function pageViewsOn(hostname: string): boolean {
  return !isLocalHost(hostname)
}

/** The address as it is sent: the path, and the campaign tags only. Null when it is not an address. */
export function pageViewAddress(address: string): string | null {
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return null
  }
  const kept = new URLSearchParams()
  for (const key of UTM_KEYS) {
    const value = url.searchParams.get(`utm_${key}`)
    if (value && !value.includes('@')) kept.set(`utm_${key}`, value.slice(0, 120))
  }
  const query = kept.toString()
  return `${url.origin}${url.pathname}${query ? `?${query}` : ''}`
}

/**
 * The library asks this before it sends anything. A page view goes, with its address cleaned;
 * everything else (a custom event, whatever a later version adds) does not.
 */
export function pageViewOnly<E extends { type: string; url: string }>(event: E): E | null {
  if (event.type !== 'pageview') return null
  const url = pageViewAddress(event.url)
  return url ? { ...event, url } : null
}
