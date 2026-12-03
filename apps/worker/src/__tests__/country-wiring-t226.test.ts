/**
 * T-226 (A4): the worker writes for a business by its COUNTRY (tenants.country) on its market's structure.
 * GB/GB and US/US: exactly as before. Elsewhere: its own currency, locale, tax word, postcode and units.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { getRegion, regionPromptBlock, resolveRegionContext } from '@qolumns/shared'
import { resolveCountryContext } from '@qolumns/shared/src/countries'
import { pushStore } from '../push'

const SRC = join(__dirname, '..')
const source = (file: string) => readFileSync(join(SRC, file), 'utf8')

function quoteDb(tenant: Record<string, unknown>) {
  const asked: string[] = []
  const chain = {
    select: (columns: string) => (asked.push(columns), chain),
    eq: () => chain,
    maybeSingle: async () => ({
      data: { id: 'q1', tenant_id: 't1', customer_json: { name: 'Sam' }, pricing_json: { total: 1234.5 }, is_test: false, is_demo: false, tenant, service: { name: 'Job' }, request: null },
      error: null,
    }),
  }
  return { db: { from: () => chain } as never, asked }
}

describe('T-226 A4: the worker by the business’s country', () => {
  it('GB/GB and US/US: the estimate’s region block and context are what they were', () => {
    for (const market of ['GB', 'US'] as const) {
      for (const tenant of [
        { region: market, country: market, currency: market === 'GB' ? 'GBP' : 'USD', tax_label: undefined },
        { region: market, currency: 'EUR', unit_system: 'metric', tax_label: 'Tax' },
      ]) {
        const { country, distanceUnit, ...ctx } = resolveCountryContext(tenant)
        expect(ctx).toEqual(resolveRegionContext(tenant))
        expect(ctx.region).toBe(getRegion(market))
        expect(regionPromptBlock({ ...ctx, country, distanceUnit } as Parameters<typeof regionPromptBlock>[0])).toBe(regionPromptBlock(resolveRegionContext(tenant)))
        expect(distanceUnit).toBe('mi')
      }
    }
  })

  it('elsewhere: the estimate’s wording is told its country, currency, tax word, postcode and metric units', () => {
    const cases = [
      ['NL', 'EUR', 'VAT', 'postal code'],
      ['IE', 'EUR', 'VAT', 'Eircode'],
      ['CA', 'CAD', 'GST', 'postal code'],
      ['AU', 'AUD', 'GST', 'postcode'],
    ] as const
    for (const [country, currency, tax, noun] of cases) {
      const ctx = resolveCountryContext({ region: 'US', country })
      expect(ctx.currency).toBe(currency)
      expect(ctx.taxLabel).toBe(tax)
      expect(ctx.unitSystem).toBe('metric')
      expect(ctx.distanceUnit).toBe('km')
      // the market's reference sizes stay (measurement is unchanged)
      expect(ctx.region.referenceObjects).toBe(getRegion('US').referenceObjects)
      const block = regionPromptBlock(ctx)
      expect(block).toContain(`- Currency: ${currency}.`)
      expect(block).toContain(`The tax line is called "${tax}". Postal codes are called "${noun}".`)
    }
  })

  it('the quote processor and the price preview read the country with the business (no new read)', () => {
    const processor = source('quote-processor.ts')
    expect(processor).toMatch(/tenants!tenant_id \(\s*id,\s*name,\s*region,\s*country,/)
    expect(processor).toContain('const regionCtx = resolveCountryContext(tenant)')
    expect(processor).not.toContain('resolveRegionContext(')
    expect(source('preview-pricing.ts')).toMatch(/TENANT_COLUMNS = 'id, name, region, country,/)
    expect(source('setup-jobs.ts')).toContain("select('region, country, currency, unit_system, tax_label')")
  })

  it('a phone notice’s money: the market’s own country as before, another country its own locale and currency', async () => {
    for (const market of ['GB', 'US'] as const) {
      for (const country of [market, undefined]) {
        const { db, asked } = quoteDb({ region: market, country, currency: null })
        const facts = await pushStore(db).quote('q1')
        expect(facts?.locale).toBe(getRegion(market).locale)
        expect(facts?.currency).toBe(getRegion(market).currency)
        expect(asked[0]).toContain('tenant:tenants!tenant_id (region, country, currency, is_demo)')
      }
    }
    const { db } = quoteDb({ region: 'US', country: 'NL', currency: null })
    const facts = await pushStore(db).quote('q1')
    expect(facts?.currency).toBe('EUR')
    expect(facts?.locale).toBe(resolveCountryContext({ region: 'US', country: 'NL' }).locale)
  })
})
