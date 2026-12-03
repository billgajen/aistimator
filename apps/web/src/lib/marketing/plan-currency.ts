/**
 * T-226 (B4): which currency a marketing page shows its plan prices in.
 *
 * Home and Pricing are static pages. A UK visitor is sent by the middleware to their twin (`/gb`,
 * `/pricing/gb`: a rewrite, the address bar keeps `/` and `/pricing`), which is the same page built once
 * more with the prices in pounds. So a UK visitor sees £ in the first paint, with no script and no flash
 * of $; everyone else sees $ exactly as before.
 *
 * The twin says which currency before the page itself renders (`setPagePlanCurrency`), and the parts that
 * write a price read it (`pagePlanCurrency`). The value lives for one render only (React's `cache`, which
 * is per request on the server); outside one, it is USD. Server components only.
 */
import * as React from 'react'
import { formatMoney, planPriceNote, planTaxNote, type PlanCurrency } from '@qolumns/shared'

type Store = { currency: PlanCurrency }
// React's server build has `cache`; the plain React of a unit test has not: there every call is a new
// store, so every price is in dollars, as outside a twin page
const perRender = (React as { cache?: (fn: () => Store) => () => Store }).cache
const pageCurrency: () => Store = perRender ? perRender(() => ({ currency: 'USD' })) : () => ({ currency: 'USD' })

/** Called first by a twin page: every price on this render is in `currency` */
export function setPagePlanCurrency(currency: PlanCurrency): void {
  pageCurrency().currency = currency
}

/** The currency of the plan prices on the page being rendered (USD unless a twin set it) */
export function pagePlanCurrency(): PlanCurrency {
  return pageCurrency().currency
}

/** "$49" / "£49": whole units when there are no cents, in the currency's own country's style */
export function planMoney(cents: number, currency: PlanCurrency): string {
  return formatMoney(cents / 100, currency, currency === 'GBP' ? 'en-GB' : 'en-US', { decimals: cents % 100 === 0 ? 0 : 2 })
}

/** "a month, plus tax" (USD) / "a month" (GBP: no tax words while not VAT-registered, plans.ts PLAN_TAX) */
export function perPeriod(period: 'a month' | 'a year', currency: PlanCurrency, usdNote: string): string {
  const tax = planTaxNote(currency, usdNote)
  return tax ? `${period}, ${tax}` : period
}

/** The small print under the plan cards: "Prices in US dollars" / "Prices for UK businesses" */
export function planSmallPrint(currency: PlanCurrency): string {
  return planPriceNote(currency)
}
