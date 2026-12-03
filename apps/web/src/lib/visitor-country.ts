/**
 * T-226: the visitor's country, from Vercel's `x-vercel-ip-country` header, as the middleware hands it to the
 * browser in a small first-party cookie (no personal data: two letters). Static pages read it in the browser,
 * so no page has to become dynamic to know it.
 *
 * It only ever PRESELECTS (the sign-up form's country, the pricing page's currency, whether a cookie banner is
 * shown). It never decides anything about a business: a business's country is its own setting.
 */
export const VISITOR_COUNTRY_COOKIE = 'q_cc'
export const VISITOR_COUNTRY_HEADER = 'x-vercel-ip-country'

/** Two capital letters, or null ("XX" and "T1" are Vercel's "unknown" and Tor: null too) */
export function cleanVisitorCountry(value: string | null | undefined): string | null {
  const code = typeof value === 'string' ? value.trim().toUpperCase() : ''
  return /^[A-Z]{2}$/.test(code) && code !== 'XX' ? code : null
}

/** In the browser: the country the middleware saw, or null */
export function readVisitorCountry(cookieText: string = typeof document === 'undefined' ? '' : document.cookie): string | null {
  const match = cookieText.match(new RegExp(`(?:^|;\\s*)${VISITOR_COUNTRY_COOKIE}=([^;]*)`))
  return cleanVisitorCountry(match?.[1] ? decodeURIComponent(match[1]) : null)
}
