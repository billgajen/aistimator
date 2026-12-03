/**
 * T-226 (G): marketing-cookie consent for visitors from the UK, the EU/EEA and Switzerland.
 *
 * - The middleware knows the visitor's country (Vercel's header) and decides whether they must be asked
 *   (`needsCookieConsent`, packages/shared/src/countries). It hands the answer to the page in a small
 *   first-party cookie, `q_ask=1`, so no page has to become dynamic and the country list never reaches the
 *   browser. No such cookie (the United States, a local run, a visitor whose country is not known): nobody
 *   is asked and nothing changes.
 * - The visitor's choice is a first-party cookie, `q_consent` = accepted | rejected, for 180 days. The
 *   sign-up page sends it with the form (`marketingConsent`), and the business keeps it
 *   (tenants.marketing_consent).
 * - Global Privacy Control still turns the pixel off everywhere, whatever the choice.
 *
 * Tiny and dependency-free: it is in the marketing pages' browser code.
 */
export const CONSENT_ASK_COOKIE = 'q_ask'
export const CONSENT_COOKIE = 'q_consent'
/** How long a choice is remembered (the ICO and EDPB accept six months; we ask again after that) */
export const CONSENT_MAX_AGE_SECONDS = 180 * 24 * 60 * 60
/** The window event the footer's "Cookie settings" link sends to open the banner again */
export const OPEN_COOKIE_SETTINGS_EVENT = 'qolumns:cookie-settings'
/** The window event sent when the visitor has chosen (the pixel listens) */
export const CONSENT_CHANGED_EVENT = 'qolumns:consent-changed'
/** The user metadata key that carries the sign-up page's choice to the business (like `signup_heard_from`) */
export const MARKETING_CONSENT_METADATA_KEY = 'signup_marketing_consent'

export type MarketingConsent = 'accepted' | 'rejected'

/** 'accepted' or 'rejected', else null */
export function cleanMarketingConsent(value: unknown): MarketingConsent | null {
  return value === 'accepted' || value === 'rejected' ? value : null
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

function documentCookies(): string {
  try {
    return typeof document === 'undefined' ? '' : document.cookie
  } catch {
    return ''
  }
}

/** Must this visitor be asked before the pixel loads? (the middleware's answer) */
export function mustAskConsent(cookieText: string = documentCookies()): boolean {
  return cookieValue(cookieText, CONSENT_ASK_COOKIE) === '1'
}

/** The visitor's remembered choice, or null */
export function readConsent(cookieText: string = documentCookies()): MarketingConsent | null {
  return cleanMarketingConsent(cookieValue(cookieText, CONSENT_COOKIE))
}

/** Remember the choice (never throws: blocked cookies only mean we ask again next time) */
export function saveConsent(choice: MarketingConsent): void {
  try {
    const secure = typeof location !== 'undefined' && location.protocol === 'https:' ? '; Secure' : ''
    document.cookie = `${CONSENT_COOKIE}=${choice}; Path=/; Max-Age=${CONSENT_MAX_AGE_SECONDS}; SameSite=Lax${secure}`
  } catch {
    // nothing to do
  }
  try {
    window.dispatchEvent(new Event(CONSENT_CHANGED_EVENT))
  } catch {
    // nothing to do
  }
}

/**
 * May marketing cookies be used for this visitor? Not asked: yes (as before T-226). Asked: only once they
 * accepted. (GPC is checked by the pixel itself, on top of this.)
 */
export function consentAllowsMarketing(ask: boolean, choice: MarketingConsent | null): boolean {
  return !ask || choice === 'accepted'
}

/**
 * The value the sign-up form sends as `marketingConsent`: the choice when the visitor was asked, else
 * nothing (a visitor who was never asked has made no choice to record).
 */
export function signupMarketingConsent(cookieText: string = documentCookies()): MarketingConsent | undefined {
  if (!mustAskConsent(cookieText)) return undefined
  return readConsent(cookieText) ?? undefined
}
