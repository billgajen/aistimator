/**
 * T-223 (E1): page views on our own public pages, counted by Vercel Web Analytics.
 *
 * What this file decides, as plain functions a unit test can go through:
 *
 *   - WHERE: only on a real address. On a laptop (localhost) nothing is loaded: there is no
 *     Vercel in front of the site to serve the script, and a missing script would be an error
 *     in every local check of a marketing page.
 *   - WHAT: page views, and since T-236 a few named events from a fixed list (SITE_EVENTS), each with
 *     properties whose values come from fixed lists too: nothing a visitor types, no address. Anything
 *     else (an unknown name, a value off the list) is dropped before it is sent, and a property the
 *     list does not name is removed, whoever calls the library later.
 *   - THE ADDRESS SENT: the page's path and the five campaign tags (utm_*), nothing else. Every
 *     other part of a query string is removed first (a mailing tool's link can carry an id of
 *     the person it was sent to), and so is a tag that carries an "@".
 *
 * No cookie is involved anywhere here; the component that uses this (components/marketing/
 * PageViews.tsx) is mounted by the marketing header and the sign-up page, and by nothing else.
 */
import { UTM_KEYS } from '@/lib/signup-source'
import type { GuideId } from '@/lib/guides'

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
 * The guide videos by id, written out so this file (on every marketing page) does not bring in the guides' words
 * (lib/guides.ts); t236.test.ts keeps it the same as the guides' own list
 */
export const VIDEO_IDS = ['hero', 'add-service', 'set-prices', 'test-pricing', 'quote-link', 'approve', 'on-site'] as const satisfies readonly GuideId[]
const VIDEOS = VIDEO_IDS

/**
 * T-236: the only custom events that may leave, each with its properties and the values each may take.
 * At most one property per event, well inside the plan's limits for custom events.
 *   cta_click          a press of a main sign-up button: the hero's, the closing one, the header's, the menu's, the footer's
 *   video_play         a guide video's first play in its window; video_half at half way; video_end when it finishes
 *   signup_form_focus  T-242: the first focus on one of the sign-up form's fields, once per page load, no properties
 *                      (tells "left without typing" from "started typing, then left")
 */
export const SITE_EVENTS = {
  cta_click: { cta: ['hero', 'closing', 'nav', 'menu', 'footer'] },
  video_play: { video: VIDEOS },
  video_half: { video: VIDEOS },
  video_end: { video: VIDEOS },
  signup_form_focus: {},
} as const satisfies Record<string, Record<string, readonly string[]>>

export type SiteEventName = keyof typeof SITE_EVENTS
export type SiteEventProps<N extends SiteEventName> = { [K in keyof (typeof SITE_EVENTS)[N]]: (typeof SITE_EVENTS)[N][K] extends readonly (infer V)[] ? V : never }

/** A named event as it may be sent: its listed properties only, each with a listed value. Null for anything else. */
export function siteEvent(name: unknown, data: unknown): { name: SiteEventName; data: Record<string, string> } | null {
  if (typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(SITE_EVENTS, name)) return null
  const listed = SITE_EVENTS[name as SiteEventName] as Record<string, readonly string[]>
  const given = data && typeof data === 'object' ? (data as Record<string, unknown>) : {}
  const kept: Record<string, string> = {}
  for (const [key, values] of Object.entries(listed)) {
    const value = given[key]
    if (typeof value !== 'string' || !values.includes(value)) return null
    kept[key] = value
  }
  return { name: name as SiteEventName, data: kept }
}

/** Which of a video's three moments the player has reached (play, half way, the end) */
export function videoMoments(currentTime: number, duration: number): Array<'video_play' | 'video_half' | 'video_end'> {
  if (!(currentTime > 0)) return []
  const moments: Array<'video_play' | 'video_half' | 'video_end'> = ['video_play']
  if (duration > 0 && Number.isFinite(duration)) {
    if (currentTime / duration >= 0.5) moments.push('video_half')
    if (currentTime / duration >= 0.99) moments.push('video_end')
  }
  return moments
}

/**
 * The library asks this before it sends anything. A page view goes, with its address cleaned. A custom
 * event (the library hands it over as `payload: { name, data }`) goes only when SITE_EVENTS lists it,
 * with its listed properties alone. Everything else (an identify call, whatever a later version adds)
 * does not.
 */
export function pageViewOnly<E extends { type: string; url: string; payload?: unknown }>(event: E): E | null {
  if (event.type !== 'pageview' && event.type !== 'event') return null
  const url = pageViewAddress(event.url)
  if (!url) return null
  if (event.type === 'pageview') return { ...event, url }
  const payload = (event.payload ?? null) as { name?: unknown; data?: unknown } | null
  const allowed = siteEvent(payload?.name, payload?.data)
  return allowed ? { ...event, url, payload: allowed } : null
}
