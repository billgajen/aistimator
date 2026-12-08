/**
 * T-238: a click on a partner's outreach link, `?p=<code>` on a page of the marketing site.
 *
 * The contract with the partners pipeline:
 *   - a code is 4 to 6 characters from `a-h j k m n p-z 2-9` (no i, l, o, 0 or 1: nothing to misread); anything else
 *     is not a partner code and is never recorded;
 *   - the BROWSER records the click, after the page has loaded, with `navigator.sendBeacon` to
 *     `PARTNER_CLICK_ROUTE`; never the server's answer to the page itself, because mail scanners (Safe Links, Mimecast,
 *     Proofpoint) fetch every link in a message before anyone clicks it;
 *   - what is kept: the code, the time (UTC, the database's clock) and the page's path. No network address, no cookie,
 *     no local storage, nothing else from the link;
 *   - then `?p=` leaves the address bar (`history.replaceState`); the page's canonical address never carries it.
 *
 * No server module here: the browser's component and the routes share it.
 */
export { looksLikeRobot } from './robots'

export const PARTNER_PARAM = 'p'
export const PARTNER_CODE = /^[a-hjkmnp-z2-9]{4,6}$/
/** Where the browser sends the click */
export const PARTNER_CLICK_ROUTE = '/api/marketing/partner-click'
const PATH_MAX = 200

export function cleanPartnerCode(value: unknown): string | null {
  return typeof value === 'string' && PARTNER_CODE.test(value) ? value : null
}

/** A page's path as recorded: starts with "/", no query or fragment, at most 200 characters */
export function cleanLandingPage(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || /[?#\s]/.test(value) || value.length > PATH_MAX) return null
  return value
}

/** The address without `p` (every other part kept), or null when it has none */
export function withoutPartnerParam(href: string): string | null {
  const url = new URL(href)
  if (!url.searchParams.has(PARTNER_PARAM)) return null
  url.searchParams.delete(PARTNER_PARAM)
  return `${url.pathname}${url.search}${url.hash}`
}
