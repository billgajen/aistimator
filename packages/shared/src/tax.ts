/**
 * T-224: tax arithmetic in one place. Pure, no IO.
 *
 * Three things were worked out in more than one way, and the ways disagreed:
 *
 *   1. The rate. The database keeps it as a decimal (0.07); a quote keeps it as
 *      a percentage (7). `0.07 * 100` is 7.000000000000001 in floating point,
 *      and the quote page, the PDF and the dashboard print the stored figure,
 *      so a customer could read "(7.000000000000001%)". `taxRatePercent` gives 7.
 *   2. The amount. `Math.round(x * 100) / 100` rounds a half penny down when
 *      the product falls a hair short of it (10% of 10.35 is 1.035, held as
 *      1.0349999…, so it gave 1.03). `taxAmountOn` works in whole pennies and
 *      rounds a half up, always (1.04). It is never below zero.
 *   3. Whether a quote is taxed at all. The pricing engine leaves a tax-exempt
 *      service untaxed; the quote editor's save taxed every quote. Both follow
 *      `serviceIsTaxed` now.
 *
 * Nothing here knows a business, a service or a price.
 */
import { roundMoney } from './money'

/** A percentage keeps at most this many decimals (8.875% is a real rate; the database keeps four of the decimal form) */
const PERCENT_DECIMALS = 3
const PERCENT_SCALE = 10 ** PERCENT_DECIMALS

/** A percentage without floating-point dust: 7.000000000000001 → 7. Not a number, or below zero → 0. */
export function cleanTaxPercent(percent: number | null | undefined): number {
  if (typeof percent !== 'number' || !Number.isFinite(percent) || percent <= 0) return 0
  return Math.round(percent * PERCENT_SCALE) / PERCENT_SCALE
}

/**
 * The rate a quote keeps (7 for 7%), from the decimal the database keeps (0.07).
 * A database driver may hand a numeric column over as text ("0.0700"): that is read too.
 */
export function taxRatePercent(decimalRate: number | string | null | undefined): number {
  const rate = typeof decimalRate === 'string' && decimalRate.trim() !== '' ? Number(decimalRate) : decimalRate
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) return 0
  return Math.round(rate * 100 * PERCENT_SCALE) / PERCENT_SCALE
}

/**
 * The tax on an amount at a percentage (20 = 20%), to the penny, a half rounded up.
 * Worked out in whole numbers (pennies × thousandths of a percent), so no
 * floating-point product is ever rounded. Nothing or less to tax, or no rate → 0.
 */
export function taxAmountOn(amount: number, ratePercent: number | null | undefined): number {
  const rate = cleanTaxPercent(ratePercent)
  const taxable = roundMoney(amount)
  if (!(rate > 0) || !(taxable > 0)) return 0
  const pennies = Math.round(taxable * 100)
  const thousandths = Math.round(rate * PERCENT_SCALE)
  const product = pennies * thousandths
  const per = 100 * PERCENT_SCALE
  // Past what a double holds exactly (an amount in the billions): the plain product, rounded as money
  if (!Number.isSafeInteger(product)) return roundMoney((taxable * rate) / 100)
  const whole = Math.floor(product / per)
  const rest = product - whole * per
  return (whole + (rest * 2 >= per ? 1 : 0)) / 100
}

/**
 * Is a service's price taxed? The pricing engine's rule (T-133): the business
 * charges tax, and the service is not marked tax-exempt.
 */
export function serviceIsTaxed(
  tenant: { tax_enabled?: boolean | null } | null | undefined,
  service: { tax_exempt?: boolean | null } | null | undefined
): boolean {
  return Boolean(tenant?.tax_enabled) && service?.tax_exempt !== true
}

export interface EditedQuoteTaxInput {
  /** The edited quote's subtotal: its lines added up */
  subtotal: number
  /** The business charges tax (`tenants.tax_enabled`) */
  taxEnabled: boolean | null | undefined
  /** The business's rate as the database keeps it: a decimal (0.2 = 20%) */
  taxRate: number | string | null | undefined
  /** The quote's service is not taxed (`services.tax_exempt`) */
  taxExempt: boolean | null | undefined
  /** The tax's name in the business's region */
  taxLabel?: string
}

export interface EditedQuoteTax {
  /** The service is taxed. When false the quote keeps no tax label and no rate, as the engine's own output. */
  taxed: boolean
  taxLabel?: string
  /** Whole-number percentage (20 = 20%); absent when the service is not taxed */
  taxRate?: number
  taxAmount: number
  total: number
}

/**
 * The tax and total of a single-service quote the business has edited, by the
 * same rule the pricing engine priced it with: a tax-exempt service gains no
 * tax by being edited, and a taxed one is taxed exactly as the engine does it.
 * (A quote with added services is totalled by `withSections`, which already
 * leaves a tax-exempt part out of the taxable amount.)
 */
export function editedQuoteTax(input: EditedQuoteTaxInput): EditedQuoteTax {
  const subtotal = roundMoney(input.subtotal)
  if (!serviceIsTaxed({ tax_enabled: input.taxEnabled }, { tax_exempt: input.taxExempt })) {
    return { taxed: false, taxAmount: 0, total: subtotal }
  }
  const taxRate = taxRatePercent(input.taxRate)
  const taxAmount = taxAmountOn(subtotal, taxRate)
  return { taxed: true, ...(input.taxLabel !== undefined && { taxLabel: input.taxLabel }), taxRate, taxAmount, total: roundMoney(subtotal + taxAmount) }
}
