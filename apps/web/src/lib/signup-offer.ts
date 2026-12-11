/**
 * T-242: the sign-up page's words about the offer, in the place they are decided.
 *
 *   - The line over the form's fields ("10 free quotes · No card needed · No contract"): the number and its period
 *     come from FREE_ALLOWANCE (packages/shared/src/plans.ts), for the market a business made NOW from the visitor's
 *     country would be in: GB for the United Kingdom, US for everywhere else, as the database's sign-up trigger
 *     decides (migration 65). `allowanceRegion` then gives a GB business made since T-226 the one free offer every new
 *     business gets (10 quotes in total); only GB businesses made before T-226 kept 50 a month. So the line says what
 *     the person is about to get, never an allowance a new account would not have. No number is typed here.
 *   - Nothing about a set-up time: none has been measured.
 *
 * Server code (the sign-up layout): the page gets the finished words, so the form's script brings in no plan data.
 */
import { allowanceRegion, freeAllowance } from '@qolumns/shared'

/** The market of a business made from this country: GB for the United Kingdom, else US (the sign-up trigger's rule) */
export function signupMarket(country: string | null | undefined): 'GB' | 'US' {
  return typeof country === 'string' && country.trim().toUpperCase() === 'GB' ? 'GB' : 'US'
}

/** "10 free quotes" / "50 free quotes a month": an allowance as the line says it */
export function freeQuotesWords(allowance: { quotes: number; per: 'month' | 'total' }): string {
  return `${allowance.quotes} free quotes${allowance.per === 'month' ? ' a month' : ''}`
}

/** The line over the sign-up form's fields, for a business made now (or at `now`) in this country's market */
export function signupOfferLine(country: string | null | undefined, now: Date = new Date()): string {
  const allowance = freeAllowance(allowanceRegion(signupMarket(country), now.toISOString()))
  return `${freeQuotesWords(allowance)} · No card needed · No contract`
}

/** The line for each market, for the page to choose from once it knows the country (T-237's order) */
export function signupOfferLines(now: Date = new Date()): Record<'GB' | 'US', string> {
  return { GB: signupOfferLine('GB', now), US: signupOfferLine('US', now) }
}
