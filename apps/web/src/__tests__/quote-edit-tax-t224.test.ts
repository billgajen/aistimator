/**
 * T-224, part F1: tax on a quote the business edits.
 *
 * `PATCH /api/quotes/[quoteId]` works every figure out again on save. It taxed every quote the
 * business's rate, and never read the service's exemption, so a tax-exempt service's quote gained
 * tax by being edited. It now follows the pricing engine's rule (the business charges tax AND the
 * service is not exempt), through one shared function, `editedQuoteTax`
 * (packages/shared/src/tax.ts), tested here. A quote with added services was already totalled by
 * `withSections` with that rule; that is pinned here too, so both paths are seen to agree.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { editedQuoteTax, serviceIsTaxed, taxAmountOn, taxRatePercent, withSections, type CombinedPricing, type QuoteSection } from '@qolumns/shared'

const route = readFileSync(path.join(__dirname, '..', 'app', 'api', 'quotes', '[quoteId]', 'route.ts'), 'utf8')

describe('which service is taxed: the pricing engine\'s rule', () => {
  it('the business charges tax and the service is not exempt', () => {
    expect(serviceIsTaxed({ tax_enabled: true }, { tax_exempt: false })).toBe(true)
    expect(serviceIsTaxed({ tax_enabled: true }, {})).toBe(true)
    expect(serviceIsTaxed({ tax_enabled: true }, { tax_exempt: null })).toBe(true)
  })
  it('an exempt service is not taxed; nor is anything when the business charges no tax', () => {
    expect(serviceIsTaxed({ tax_enabled: true }, { tax_exempt: true })).toBe(false)
    expect(serviceIsTaxed({ tax_enabled: false }, { tax_exempt: false })).toBe(false)
    expect(serviceIsTaxed(null, null)).toBe(false)
  })
})

describe('an edited single-service quote', () => {
  // The business charges 20%. The quote's lines add up to 500.
  const business = { taxEnabled: true, taxRate: 0.2, taxLabel: 'VAT' }

  it('a TAX-EXEMPT service gains no tax by being edited (before: +100, total 600)', () => {
    const tax = editedQuoteTax({ subtotal: 500, ...business, taxExempt: true })
    expect(tax).toEqual({ taxed: false, taxAmount: 0, total: 500 })
    // no label and no rate, as the engine's own output for an untaxed service
    expect('taxLabel' in tax).toBe(false)
    expect('taxRate' in tax).toBe(false)
  })

  it('a taxed service is taxed as before: 500 at 20% is 100, total 600', () => {
    expect(editedQuoteTax({ subtotal: 500, ...business, taxExempt: false })).toEqual({ taxed: true, taxLabel: 'VAT', taxRate: 20, taxAmount: 100, total: 600 })
    expect(editedQuoteTax({ subtotal: 500, ...business, taxExempt: null })).toMatchObject({ taxAmount: 100, total: 600 })
    expect(editedQuoteTax({ subtotal: 500, ...business, taxExempt: undefined })).toMatchObject({ taxAmount: 100, total: 600 })
  })

  it('a business that charges no tax: none, no label, no rate', () => {
    expect(editedQuoteTax({ subtotal: 500, taxEnabled: false, taxRate: 0.2, taxExempt: false, taxLabel: 'VAT' })).toEqual({ taxed: false, taxAmount: 0, total: 500 })
  })

  it('tax switched on with a rate of nothing: the label and a rate of 0, as the engine stores it, and no tax', () => {
    expect(editedQuoteTax({ subtotal: 500, taxEnabled: true, taxRate: 0, taxExempt: false, taxLabel: 'VAT' })).toEqual({ taxed: true, taxLabel: 'VAT', taxRate: 0, taxAmount: 0, total: 500 })
    expect(editedQuoteTax({ subtotal: 500, taxEnabled: true, taxRate: null, taxExempt: false })).toEqual({ taxed: true, taxRate: 0, taxAmount: 0, total: 500 })
  })

  it('the stored rate has no floating-point dust (before: 7.000000000000001 for a rate of 0.07)', () => {
    expect(0.07 * 100).not.toBe(7)
    expect(editedQuoteTax({ subtotal: 100, taxEnabled: true, taxRate: 0.07, taxExempt: false }).taxRate).toBe(7)
    expect(editedQuoteTax({ subtotal: 100, taxEnabled: true, taxRate: 0.0725, taxExempt: false }).taxRate).toBe(7.25)
    expect(taxRatePercent(0.0825)).toBe(8.25)
    // a numeric column handed over as text is the same rate
    expect(taxRatePercent('0.2000')).toBe(20)
    expect(editedQuoteTax({ subtotal: 500, taxEnabled: true, taxRate: '0.2000', taxExempt: false })).toMatchObject({ taxRate: 20, taxAmount: 100, total: 600 })
    expect(taxRatePercent('')).toBe(0)
    expect(taxRatePercent('abc')).toBe(0)
  })

  it('a half penny of tax rounds up: 10.35 at 10% is 1.04 (before: 1.03)', () => {
    // the route's old sum
    expect(Math.round(10.35 * 0.1 * 100) / 100).toBe(1.03)
    expect(editedQuoteTax({ subtotal: 10.35, taxEnabled: true, taxRate: 0.1, taxExempt: false })).toMatchObject({ taxAmount: 1.04, total: 11.39 })
  })

  it('at 20% and 8.25% the old sum and the new agree on every subtotal to 2,000.00', () => {
    for (const rate of [0.2, 0.0825]) {
      for (let pennies = 0; pennies <= 200000; pennies++) {
        const subtotal = pennies / 100
        const old = Math.round(subtotal * rate * 100) / 100
        if (editedQuoteTax({ subtotal, taxEnabled: true, taxRate: rate, taxExempt: false }).taxAmount !== old) throw new Error(`${subtotal} at ${rate}`)
      }
    }
  })

  it('tax is never below zero', () => {
    expect(editedQuoteTax({ subtotal: -50, taxEnabled: true, taxRate: 0.2, taxExempt: false }).taxAmount).toBe(0)
    expect(taxAmountOn(-50, 20)).toBe(0)
  })
})

describe('a quote with added services already follows the same rule (withSections)', () => {
  const main: CombinedPricing = { currency: 'GBP', subtotal: 500, taxAmount: 0, total: 500, breakdown: [{ label: 'Main line', amount: 500 }] }
  const section = (subtotal: number, taxExempt: boolean): QuoteSection => ({
    serviceId: taxExempt ? 'svc_exempt' : 'svc_taxed',
    serviceName: 'Added',
    breakdown: [{ label: 'Added line', amount: subtotal }],
    subtotal,
    ...(taxExempt && { taxExempt: true }),
    addedBy: 'business',
    addedAt: '2026-12-01T00:00:00.000Z',
  })

  it('an exempt main service with a taxed added service: tax on the added part only', () => {
    const combined = withSections(main, [section(200, false)], { ratePercent: 20, label: 'VAT', mainTaxable: false })
    expect(combined).toMatchObject({ subtotal: 700, taxAmount: 40, total: 740, taxRate: 20, taxLabel: 'VAT' })
  })

  it('a taxed main service with an exempt added service: tax on the main part only', () => {
    const combined = withSections(main, [section(200, true)], { ratePercent: 20, label: 'VAT', mainTaxable: true })
    expect(combined).toMatchObject({ subtotal: 700, taxAmount: 100, total: 800 })
  })

  it('with no added service it agrees with the single-service function, exempt or not', () => {
    for (const exempt of [true, false]) {
      const single = editedQuoteTax({ subtotal: 500, taxEnabled: true, taxRate: 0.2, taxExempt: exempt, taxLabel: 'VAT' })
      const combined = withSections(main, [], { ratePercent: 20, label: 'VAT', mainTaxable: !exempt })
      expect([combined.taxAmount, combined.total]).toEqual([single.taxAmount, single.total])
    }
  })
})

describe('the route uses it', () => {
  it('reads the service\'s exemption with the quote', () => {
    expect(route).toMatch(/services!service_id \(\s*id, name, tax_exempt\s*\)/)
  })
  it('works the tax out with the shared function, and no longer by itself', () => {
    expect(route).toMatch(/editedQuoteTax\(\{/)
    expect(route).toMatch(/taxExempt: service\.tax_exempt/)
    expect(route).not.toMatch(/tenant\.tax_rate \* 100/)
    expect(route).not.toMatch(/pricing\.subtotal \* tenant\.tax_rate/)
  })
  it('clears the label and the rate of an untaxed quote', () => {
    expect(route).toMatch(/delete pricing\.taxLabel/)
    expect(route).toMatch(/delete pricing\.taxRate/)
  })
  it('refuses lines that add up to less than zero, before anything is saved', () => {
    const refusal = route.indexOf('add up to less than zero')
    const save = route.indexOf(".from('quotes')\n      .update(updatePayload)")
    expect(refusal).toBeGreaterThan(0)
    expect(save).toBeGreaterThan(refusal)
    expect(route).toMatch(/pricing\.subtotal < 0 \|\| pricing\.taxAmount < 0 \|\| pricing\.total < 0/)
  })
})
