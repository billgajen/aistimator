/**
 * T-232: the sign-up's conversion for Reditus (the affiliate programme). The business only exists once its
 * owner confirms the email (the database makes it then), so the conversion, which carries the business's id,
 * is sent from the first dashboard page after that, in the same browser:
 *
 * 1. POST /api/auth/confirm sets `q_joined` (10 minutes) only when the browser came from a partner's link
 *    (it holds Reditus's `_gr_id`), sends no Global Privacy Control, and its cookie choice allows marketing.
 * 2. The dashboard (ReditusJoined) sees `q_joined`, removes it, asks GET /api/tenant/joined for the
 *    business id and the sign-in email, and sends gr('track', 'conversion', { email, uid }) once.
 *
 * Nobody without a partner's link sends anything, or loads anything, or asks for anything.
 */
import { consentAllowsMarketing, mustAskConsent, readConsent } from '@/lib/cookie-consent'

export const JOINED_COOKIE = 'q_joined'
export const JOINED_MAX_AGE_SECONDS = 600
/** Reditus's own cookie: present only after a visit from a partner's link */
export const REDITUS_COOKIE = '_gr_id'

const has = (cookieText: string, name: string) => new RegExp(`(?:^|;\\s*)${name}=[^;]+`).test(cookieText)

/** Should the sign-up be told to Reditus? (a partner's visitor, no GPC, and consent where it is asked) */
export function joinedAllowed(cookieText: string, gpc: boolean): boolean {
  if (gpc || !has(cookieText, REDITUS_COOKIE)) return false
  return consentAllowsMarketing(mustAskConsent(cookieText), readConsent(cookieText))
}

/** Is the dashboard to send the conversion now? */
export function joinedPending(cookieText: string): boolean {
  return has(cookieText, JOINED_COOKIE)
}
