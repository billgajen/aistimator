/**
 * T-228 (D1): the site's example prices for a UK visitor.
 *
 * The examples are built from the US templates' own rates (lib/marketing/examples.ts). On the UK twins
 * of Home (app/gb, app/gb/h/[h]: the existing visitor-country switch) the same examples are shown in
 * pounds, at amounts a UK customer would find sensible: the dollar figure times GBP_PER_USD, rounded
 * (to £5 from £100, to £1 below). Each line is rounded once and the totals are added up from the
 * rounded lines, so a picture's lines always add up to its total. Pure and client-safe.
 */
export type ExampleCurrency = 'USD' | 'GBP'

/** Roughly what a UK job costs for a US job of the same dollar price: a rate, not a live exchange rate */
export const GBP_PER_USD = 0.8

export function exampleAmount(usd: number, currency: ExampleCurrency): number {
  if (currency === 'USD') return usd
  const gbp = usd * GBP_PER_USD
  return gbp >= 100 ? Math.round(gbp / 5) * 5 : Math.round(gbp)
}

export function exampleLocale(currency: ExampleCurrency): 'en-GB' | 'en-US' {
  return currency === 'GBP' ? 'en-GB' : 'en-US'
}
