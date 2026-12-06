/**
 * T-222: what "a working price" is, in one place.
 *
 * A service has a working price when a customer's request can come out at
 * something other than its minimum charge:
 *
 *   - it has at least one PRICE STEP (a price line with an amount: a fixed
 *     price, a price per unit or per hour; or, for a service saved before
 *     price lines, its per-unit price or a priced catalogue item), or
 *   - it is one FLAT price, and the business has said so in so many words
 *     (`flatPriceConfirmed` in its pricing rules, the tick "This is one flat
 *     price for every job").
 *
 * A minimum charge or a base fee alone is NOT a price: on 30 Nov 2026 a
 * service was saved with only those, after its pricing step timed out, and
 * every quote would have been the minimum whatever the customer asked for.
 *
 * A service without one is "Not priced": it is saved switched off, labelled in
 * the portal, and the worker never sends a price for it by itself.
 *
 * Pure. No trade, service name or amount is known here.
 */

export interface PricedStepLike {
  costType?: string | null
  defaultCost?: number | null
  costBand?: { low?: number | null; high?: number | null } | null
}

export interface WorkingPriceRules {
  baseFee?: number | null
  minimumCharge?: number | null
  workSteps?: readonly PricedStepLike[] | null
  measurementModel?: { type?: string | null; pricePerUnit?: number | null } | null
  itemCatalog?: ReadonlyArray<{ pricePerUnit?: number | null }> | null
  /** The business ticked "This is one flat price for every job" */
  flatPriceConfirmed?: boolean | null
}

const positive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0

/** The kinds of line that charge an amount of their own (a percentage or a credit only changes other lines) */
const PRICE_STEP_TYPES = new Set(['fixed', 'per_unit', 'per_hour'])

/** A price line with an amount of its own */
export function isPriceStep(step: PricedStepLike | null | undefined): boolean {
  if (!step || !PRICE_STEP_TYPES.has(step.costType ?? '')) return false
  return positive(step.defaultCost) || positive(step.costBand?.high)
}

export type WorkingPrice =
  /** at least one price step */
  | 'steps'
  /** one flat price (a base fee or a minimum), confirmed as flat by the business */
  | 'flat'
  /** nothing a customer's request could be priced from */
  | 'none'

/** Which kind of working price these rules hold, or 'none' */
export function workingPriceOf(rules: WorkingPriceRules | null | undefined): WorkingPrice {
  if (!rules) return 'none'
  if ((rules.workSteps ?? []).some(isPriceStep)) return 'steps'
  // services saved before price lines (T-115) are still priced by the engine from these
  if (rules.measurementModel?.type === 'per_unit' && positive(rules.measurementModel.pricePerUnit)) return 'steps'
  if ((rules.itemCatalog ?? []).some((item) => positive(item?.pricePerUnit))) return 'steps'
  if (rules.flatPriceConfirmed === true && (positive(rules.baseFee) || positive(rules.minimumCharge))) return 'flat'
  return 'none'
}

/** The one question every caller asks: can a request for this service be priced? */
export function hasWorkingPrice(rules: WorkingPriceRules | null | undefined): boolean {
  return workingPriceOf(rules) !== 'none'
}

/** A flat price can be offered for confirming: there is an amount, and no price step */
export function couldBeFlatPrice(rules: WorkingPriceRules | null | undefined): boolean {
  if (!rules) return false
  return workingPriceOf({ ...rules, flatPriceConfirmed: false }) === 'none' && (positive(rules.baseFee) || positive(rules.minimumCharge))
}

/** The label a service without a working price carries, everywhere it is named */
export const NOT_PRICED_LABEL = 'Not priced'

/** What the business reads beside that label */
export const NOT_PRICED_EXPLAINED = 'This service has no prices yet. Customers do not see it. Set its prices to switch it on.'

/** What the business reads when it switches such a service on anyway */
/** T-234: on the services page, for a service that is switched on with no prices */
export const NOT_PRICED_ACTIVE_WARNING = "This service has no prices yet. Customers won't get a price for it."
export const NOT_PRICED_SHOWN_EXPLAINED = 'Customers can ask for this service, but it has no prices: every request waits for you, and no price is sent until you set one.'

/** Why the worker held a request for such a service (shown to the business on the quote) */
export const NOT_PRICED_HOLD_REASON = 'This service has no prices set, so no price was sent to the customer. Set the service\'s prices, or price this request yourself, then approve.'

/** What "Skip for now" says in setup */
export const SKIP_PRICING_EXPLAINED = 'Skip for now: the service is saved as "Not priced". Customers will not see it, and no price is ever sent for it, until you set its prices.'
