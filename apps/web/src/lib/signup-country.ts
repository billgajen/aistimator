/**
 * T-226 (A3): the country and currency the sign-up form starts on. In order: the visitor's country (Vercel's
 * header, through the middleware's cookie), else the time-zone guess T-220 already made (GB or US only), else
 * the United States. Nothing is forced: the person can choose another in the form, and the business can
 * change it later in Settings.
 */
import { regionForTimeZone } from '@qolumns/shared'
import { cleanCountryCode, countryCurrency, isCurrencyCode } from '@qolumns/shared/src/countries'
import { cleanVisitorCountry, readVisitorCountry } from '@/lib/visitor-country'

export const DEFAULT_SIGNUP_COUNTRY = 'US'

export function startingCountry(input: { visitorCountry?: string | null; timeZone?: string | null }): { country: string; currency: string; from: 'visitor' | 'time-zone' | 'default' } {
  const visitor = cleanCountryCode(input.visitorCountry)
  if (visitor) return { country: visitor, currency: countryCurrency(visitor), from: 'visitor' }
  const zone = regionForTimeZone(input.timeZone)
  if (zone) return { country: zone, currency: countryCurrency(zone), from: 'time-zone' }
  return { country: DEFAULT_SIGNUP_COUNTRY, currency: countryCurrency(DEFAULT_SIGNUP_COUNTRY), from: 'default' }
}

/**
 * T-237: the sign-up's country and currency, decided by the server (the form no longer asks). The same order as
 * `startingCountry`: the visitor's country from the request (Vercel's header), else the middleware's `q_cc` cookie,
 * else the time zone the browser sent, else the United States. Anything the body says about a country is not read.
 */
export function signupPlace(input: { countryHeader?: string | null; cookieText?: string | null; timeZone?: unknown }): { country: string; currency: string } {
  const visitorCountry = requestCountry(input)
  const timeZone = typeof input.timeZone === 'string' ? input.timeZone.trim().slice(0, 64) : null
  const { country, currency } = startingCountry({ visitorCountry, timeZone })
  return { country, currency }
}

/**
 * T-242: the first two steps of `signupPlace`, for the sign-up page's own server layout: the request's country
 * (Vercel's header), else the `q_cc` cookie; null when neither says (the page then asks the browser's time zone).
 */
export function requestCountry(input: { countryHeader?: string | null; cookieText?: string | null }): string | null {
  return cleanVisitorCountry(input.countryHeader ?? null) ?? readVisitorCountry(input.cookieText ?? '')
}

/** The server's reading of what the form sent: a real country and a real ISO 4217 currency, or nothing */
export function cleanSignupCountry(country: unknown, currency: unknown): { country: string; currency: string } | null {
  const c = cleanCountryCode(country)
  if (!c) return null
  const cur = typeof currency === 'string' ? currency.trim().toUpperCase() : ''
  return { country: c, currency: isCurrencyCode(cur) ? cur : countryCurrency(c) }
}
