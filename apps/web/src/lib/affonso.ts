/**
 * T-233: Affonso, the affiliate programme's tracking (AD-222 to AD-226).
 *
 * - Affonso's pixel (`https://cdn.affonso.io/js/pixel.min.js`) is loaded on our marketing pages and the sign-up
 *   page (components/marketing/Affonso.tsx), never on a business's quote link, website form or a customer's
 *   estimate. When a visitor arrives from a partner's link (`?atp=`, `?affonso=`, `?aff=`, `?via=` or `?ref=`), it
 *   asks Affonso for a click id and keeps it in the cookie `affonso_referral`, on our main domain itself (it finds
 *   the widest domain the browser accepts), so every page of ours, the dashboard and checkout included, can read it.
 * - It follows the Meta Pixel's cookie rules (AD-172): a visitor from the UK, the EU/EEA or Switzerland gets it only
 *   after "Accept"; nobody gets it when the browser sends Global Privacy Control.
 * - The sign-up (`Affonso.signup`) is told once the business exists, from the dashboard: POST /api/auth/confirm sets
 *   `q_joined` (10 minutes) only for a partner's visitor; the dashboard (AffonsoJoined) sees it, removes it, loads
 *   the pixel and calls `window.Affonso.signup({ email, externalUserId: <tenant id>, name: <business name> })`.
 * - Checkout carries the click id to Stripe (`affonsoReferral`, lib/stripe.ts).
 *
 * Every part fails open: Affonso down or blocked never stops a sign-up, a page or a checkout.
 * Tiny and dependency-free: it is in the marketing pages' browser code and in server routes.
 */
import { AFFILIATE_PROGRAM } from '@qolumns/shared'
import { consentAllowsMarketing, mustAskConsent, readConsent } from '@/lib/cookie-consent'

/** The programme id from Affonso's dashboard (public: it is in the page). Off without it. */
export const AFFONSO_ID = process.env.NEXT_PUBLIC_AFFONSO_ID?.trim() || undefined
export const AFFONSO_SCRIPT = 'https://cdn.affonso.io/js/pixel.min.js'
/** The script element's id: it is added once per page */
export const AFFONSO_ELEMENT_ID = 'affonso-pixel'
/** Affonso's own cookie: present only after a visit from a partner's link. The key Stripe gets has the same name. */
export const AFFONSO_REFERRAL_COOKIE = 'affonso_referral'
/** Affonso's other cookie (the partner's offer, if any) and its browser storage (a random visitor id) */
export const AFFONSO_DATA_COOKIE = 'affonso_data'
export const AFFONSO_VISITOR_KEY = 'affonso_visitor_id'
/** Ours: tells the dashboard to report the sign-up once */
export const JOINED_COOKIE = 'q_joined'
export const JOINED_MAX_AGE_SECONDS = 600
/** Stripe allows 500 characters in a metadata value; a click id is far shorter */
const REFERRAL_MAX = 200

type AffonsoApi = { signup?: (input: { email?: string; externalUserId?: string; name?: string }) => void }
declare global {
  interface Window {
    Affonso?: AffonsoApi
  }
  interface Navigator {
    globalPrivacyControl?: boolean
  }
}

function cookieValue(cookieText: string, name: string): string | null {
  const match = cookieText.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`))
  if (!match?.[1]) return null
  try {
    return decodeURIComponent(match[1])
  } catch {
    return null
  }
}

/** May tracking run for this visitor? (no Global Privacy Control, and the cookie choice allows it) */
export function trackingAllowedBy(cookieText: string, gpc: boolean): boolean {
  if (gpc) return false
  return consentAllowsMarketing(mustAskConsent(cookieText), readConsent(cookieText))
}

/** In the browser: may Affonso run here? (the id is set, and the visitor's choices allow it) */
export function affonsoAllowed(id: string | undefined = AFFONSO_ID): boolean {
  if (!id || typeof document === 'undefined' || typeof navigator === 'undefined') return false
  let cookies = ''
  try {
    cookies = document.cookie
  } catch {
    return false
  }
  return trackingAllowedBy(cookies, navigator.globalPrivacyControl === true)
}

/**
 * The click id for Stripe, read on the server: the `affonso_referral` cookie, or '' when there is none, when it is
 * not a plain short value, or when the visitor's choices do not allow tracking.
 */
export function affonsoReferral(cookieText: string | null | undefined, gpc: boolean): string {
  if (!cookieText || !trackingAllowedBy(cookieText, gpc)) return ''
  const value = cookieValue(cookieText, AFFONSO_REFERRAL_COOKIE)?.trim() ?? ''
  return value.length <= REFERRAL_MAX && /^[\x21-\x7e]+$/.test(value) ? value : ''
}

/** Should the confirm step ask the dashboard to report the sign-up? (a partner's visitor, tracking allowed) */
export function joinedAllowed(cookieText: string, gpc: boolean): boolean {
  return affonsoReferral(cookieText, gpc) !== ''
}

/** Is the dashboard to report the sign-up now? */
export function joinedPending(cookieText: string): boolean {
  return cookieValue(cookieText, JOINED_COOKIE) !== null
}

/** The pixel's attributes, as Affonso's dashboard gives them (the cookie lasts as long as the Affiliate Terms say) */
export function affonsoAttributes(id: string): Record<string, string> {
  return { 'data-affonso': id, 'data-cookie_duration': String(AFFILIATE_PROGRAM.cookieDays) }
}

/**
 * Add the pixel to the page once (async and deferred: it never holds the page up). Calls `onReady` when the
 * script has run, at once if it already had; never when it fails to load (blocked, offline, Affonso down).
 */
export function loadAffonso(id: string, onReady?: () => void): void {
  try {
    const present = document.getElementById(AFFONSO_ELEMENT_ID) as HTMLScriptElement | null
    if (present) {
      if (!onReady) return
      if (window.Affonso) onReady()
      else present.addEventListener('load', () => onReady(), { once: true })
      return
    }
    const tag = document.createElement('script')
    tag.id = AFFONSO_ELEMENT_ID
    tag.async = true
    tag.defer = true
    tag.src = AFFONSO_SCRIPT
    for (const [name, value] of Object.entries(affonsoAttributes(id))) tag.setAttribute(name, value)
    if (onReady) tag.addEventListener('load', () => onReady(), { once: true })
    document.head.appendChild(tag)
  } catch {
    // nothing to do: tracking never stops the page
  }
}

/** Tell Affonso about the sign-up, if its script is there. Never throws. */
export function affonsoSignup(input: { email: string | null; uid: string; name: string | null }): boolean {
  try {
    const signup = typeof window === 'undefined' ? undefined : window.Affonso?.signup
    if (typeof signup !== 'function') return false
    signup({ ...(input.email && { email: input.email }), externalUserId: input.uid, ...(input.name && { name: input.name }) })
    return true
  } catch {
    return false
  }
}
