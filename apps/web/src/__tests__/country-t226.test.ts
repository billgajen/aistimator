/**
 * T-226 (A, B): countries from standard lists, the sign-up's starting country, the plan currency, the migration.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  countryCodes,
  countryCurrency,
  countryLocale,
  countryOptions,
  currencyOptions,
  distanceUnitOf,
  emergencyNumberOf,
  isCurrencyCode,
  marketOf,
  needsCookieConsent,
  postalOf,
  regionFor,
  resolveCountryContext,
  taxLabelOf,
} from '@qolumns/shared/src/countries'
import { allowanceRegion, freeAllowance, LEGACY_GB_ALLOWANCE_BEFORE, getRegion, resolveRegionContext, PLANS, PLAN_TAX, planCurrencyForCountry, planCurrencyOf, planPriceNote, planTaxNote, stripePriceEnvKey } from '@qolumns/shared'
import { cleanSignupCountry, startingCountry } from '@/lib/signup-country'
import { cleanVisitorCountry, readVisitorCountry } from '@/lib/visitor-country'

const ROOT = path.resolve(__dirname, '../../../..')
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8')

describe('A1: every country, from a standard list', () => {
  it('holds the ISO 3166-1 list (249 assigned codes plus Kosovo is not in it): 250 entries, two capitals each', () => {
    const codes = countryCodes()
    expect(codes.length).toBeGreaterThanOrEqual(249)
    expect(codes.every((c) => /^[A-Z]{2}$/.test(c))).toBe(true)
    for (const c of ['US', 'GB', 'NL', 'DE', 'FR', 'IE', 'CA', 'AU', 'NZ', 'IN', 'JP', 'BR', 'ZA', 'CH', 'NO']) expect(codes).toContain(c)
  })
  it('is generated, not typed: the data file names its sources and the generator exists', () => {
    const data = JSON.parse(read('packages/shared/src/countries/data.json')) as { _source: string }
    expect(data._source).toMatch(/ISO 3166/)
    expect(data._source).toMatch(/CLDR/)
    expect(read('scripts/generate-country-data.mts')).toMatch(/codes\.json/)
  })
  it('names countries in the visitor\'s language', () => {
    const nl = countryOptions(['nl'])
    expect(nl.find((c) => c.code === 'GB')?.name).toBe('Verenigd Koninkrijk')
    expect(countryOptions(['en']).find((c) => c.code === 'DE')?.name).toBe('Germany')
  })
})

describe('A2: a country preselects its currency (ISO 4217); a currency is chosen from a list', () => {
  it('maps countries to their legal tender', () => {
    expect(countryCurrency('NL')).toBe('EUR')
    expect(countryCurrency('GB')).toBe('GBP')
    expect(countryCurrency('US')).toBe('USD')
    expect(countryCurrency('CA')).toBe('CAD')
    expect(countryCurrency('CH')).toBe('CHF')
    expect(countryCurrency('JP')).toBe('JPY')
  })
  it('offers ISO 4217 codes only, and refuses a typed one that is not', () => {
    expect(currencyOptions().length).toBeGreaterThan(100)
    expect(isCurrencyCode('EUR')).toBe(true)
    expect(isCurrencyCode('EURO')).toBe(false)
    expect(isCurrencyCode('ABC')).toBe(false)
  })
})

describe('A3: the sign-up starts on the visitor\'s country, then the time zone, then the United States', () => {
  it('visitor header first', () => {
    expect(startingCountry({ visitorCountry: 'NL', timeZone: 'Europe/London' })).toEqual({ country: 'NL', currency: 'EUR', from: 'visitor' })
    expect(startingCountry({ visitorCountry: 'gb', timeZone: null })).toEqual({ country: 'GB', currency: 'GBP', from: 'visitor' })
  })
  it('then the time-zone guess (GB or US only), then the United States', () => {
    expect(startingCountry({ visitorCountry: null, timeZone: 'Europe/London' }).country).toBe('GB')
    expect(startingCountry({ visitorCountry: 'XX', timeZone: 'America/Chicago' }).country).toBe('US')
    expect(startingCountry({ visitorCountry: null, timeZone: 'Europe/Amsterdam' })).toEqual({ country: 'US', currency: 'USD', from: 'default' })
  })
  it('reads the middleware\'s cookie, ignoring Vercel\'s unknown "XX"', () => {
    expect(readVisitorCountry('a=1; q_cc=NL; b=2')).toBe('NL')
    expect(readVisitorCountry('q_cc=XX')).toBeNull()
    expect(cleanVisitorCountry('T1')).toBeNull()
  })
  it('the server keeps only a real country and an ISO currency (else the country\'s own)', () => {
    expect(cleanSignupCountry('nl', 'eur')).toEqual({ country: 'NL', currency: 'EUR' })
    expect(cleanSignupCountry('NL', 'XYZ')).toEqual({ country: 'NL', currency: 'EUR' })
    expect(cleanSignupCountry('ZZ', 'EUR')).toBeNull()
    expect(cleanSignupCountry(undefined, undefined)).toBeNull()
  })
})

describe('A4: what follows the business\'s country', () => {
  it('GB in GB and US in the US are exactly the market\'s region, unchanged', () => {
    expect(regionFor('GB', 'GB')).toBe(getRegion('GB'))
    expect(regionFor('US', 'US')).toBe(getRegion('US'))
    const before = resolveRegionContext({ region: 'GB', currency: 'GBP' })
    const after = resolveCountryContext({ region: 'GB', country: 'GB', currency: 'GBP' })
    expect({ ...after, country: undefined, distanceUnit: undefined }).toEqual({ ...before, country: undefined, distanceUnit: undefined })
  })
  it('distance: miles in the US and UK, kilometres elsewhere', () => {
    expect(distanceUnitOf('US')).toBe('mi')
    expect(distanceUnitOf('GB')).toBe('mi')
    expect(distanceUnitOf('NL')).toBe('km')
    expect(distanceUnitOf('CA')).toBe('km')
  })
  it('postcode names: "ZIP code", "Postcode", and the local term elsewhere', () => {
    expect(postalOf('US').label).toBe('ZIP code')
    expect(postalOf('GB').label).toBe('Postcode')
    expect(postalOf('IE').label).toBe('Eircode')
    expect(postalOf('IN').label).toBe('PIN code')
    expect(postalOf('NL').label).toBe('Postal code')
    expect(new RegExp(postalOf('NL').pattern!, 'i').test('1234 AB')).toBe(true)
    expect(new RegExp(postalOf('CA').pattern!, 'i').test('H3Z 2Y7')).toBe(true)
  })
  it('tax wording and money format follow the country', () => {
    expect(taxLabelOf('US')).toBe('Sales tax')
    expect(taxLabelOf('NL')).toBe('VAT')
    expect(taxLabelOf('AU')).toBe('GST')
    const nl = regionFor('US', 'NL')
    expect(nl.currency).toBe('EUR')
    expect(nl.locale).toBe(countryLocale('NL'))
    expect(nl.unitSystem).toBe('metric')
    expect(new Intl.NumberFormat(nl.locale, { style: 'currency', currency: 'EUR' }).format(10)).toContain('€')
  })
  it('the market: the United Kingdom is GB, every other country uses the US structure', () => {
    expect(marketOf('GB')).toBe('GB')
    expect(marketOf('NL')).toBe('US')
    expect(marketOf('US')).toBe('US')
  })
  it('emergency numbers by country (911, 999, 112 across the EU)', () => {
    expect(emergencyNumberOf('US').number).toBe('911')
    expect(emergencyNumberOf('CA').number).toBe('911')
    expect(emergencyNumberOf('GB').number).toBe('999')
    for (const eu of ['NL', 'DE', 'FR', 'IE', 'ES', 'IT', 'PL', 'SE']) expect(emergencyNumberOf(eu).number).toBe('112')
    expect(emergencyNumberOf('AU').number).toBe('000')
  })
  it('cookie consent: the UK, the EU/EEA and Switzerland; not the US', () => {
    for (const c of ['GB', 'NL', 'DE', 'IE', 'NO', 'IS', 'LI', 'CH']) expect(needsCookieConsent(c)).toBe(true)
    for (const c of ['US', 'CA', 'AU', null]) expect(needsCookieConsent(c)).toBe(false)
  })
})

describe('B: plans in pounds for UK businesses', () => {
  const plan = (id: string) => PLANS.find((p) => p.id === id)!
  it('Starter £49 and Pro £99 a month; annual keeps the dollar ratio (10 x monthly)', () => {
    expect(plan('plan_us_starter').monthlyPrice).toEqual({ USD: 4900, GBP: 4900 })
    expect(plan('plan_us_pro').monthlyPrice).toEqual({ USD: 9900, GBP: 9900 })
    for (const id of ['plan_us_starter', 'plan_us_pro']) {
      const p = plan(id)
      expect(p.annualPrice!.GBP! / p.monthlyPrice.GBP!).toBe(p.annualPrice!.USD! / p.monthlyPrice.USD!)
    }
  })
  it('no other per-country price: Business stays hidden and in dollars only', () => {
    expect(plan('plan_us_business').offered).toBe(false)
    expect(Object.keys(plan('plan_us_business').monthlyPrice)).toEqual(['USD'])
  })
  it('UK pays in GBP, everyone else in USD; a stored currency wins', () => {
    expect(planCurrencyForCountry('GB')).toBe('GBP')
    expect(planCurrencyForCountry('NL')).toBe('USD')
    expect(planCurrencyOf('GBP')).toBe('GBP')
    expect(planCurrencyOf(null)).toBe('USD')
  })
  it('no VAT wording while not VAT-registered, one setting to change', () => {
    expect(PLAN_TAX.vatRegistered).toBe(false)
    expect(planTaxNote('GBP')).toBeNull()
    expect(planTaxNote('USD')).toBe('plus tax')
    expect(planPriceNote('GBP')).toBe('Prices for UK businesses')
    expect(planPriceNote('USD')).toBe('Prices in US dollars')
  })
  it('the GBP price env names follow the rule, and are in .env.example', () => {
    const example = read('apps/web/.env.example')
    for (const i of ['monthly', 'annual'] as const) {
      for (const id of ['plan_us_starter', 'plan_us_pro']) expect(example).toContain(`${stripePriceEnvKey(id, i, 'GBP')}=`)
    }
  })
  it('checkout sells in the business\'s own plan currency, never a typed USD', () => {
    const route = read('apps/web/src/app/api/billing/checkout/route.ts')
    expect(route).toContain('planCurrencyOf(')
    expect(route).not.toMatch(/const currency = 'USD'/)
  })
})

describe('the free allowance: one offer for every new business', () => {
  it('a GB business made before T-226 keeps 50 a month; one made since gets 10 in total, like everyone new', () => {
    const before = new Date(Date.parse(LEGACY_GB_ALLOWANCE_BEFORE) - 60_000).toISOString()
    const after = new Date(Date.parse(LEGACY_GB_ALLOWANCE_BEFORE) + 60_000).toISOString()
    expect(freeAllowance(allowanceRegion('GB', before))).toEqual({ quotes: 50, per: 'month' })
    expect(freeAllowance(allowanceRegion('GB', after))).toEqual({ quotes: 10, per: 'total' })
    expect(freeAllowance(allowanceRegion('US', before))).toEqual({ quotes: 10, per: 'total' })
    // a date that cannot be read never takes an allowance away
    expect(freeAllowance(allowanceRegion('GB', null))).toEqual({ quotes: 50, per: 'month' })
  })
})

describe('migration 65', () => {
  const sql = read('supabase/migrations/00000000000065_t226.sql')
  it('adds the country and the plan currency, and the sign-up trigger reads the form\'s country', () => {
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS country TEXT/)
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS billing_currency TEXT/)
    expect(sql).toMatch(/raw_user_meta_data->>'country'/)
    expect(sql).toMatch(/WHEN chosen_country = 'GB' THEN 'GBP' ELSE 'USD'/)
  })
  it('the sign-up trigger takes only a real country and currency: its lists hold every country and currency the form offers', () => {
    for (const code of countryCodes()) expect(sql).toContain(`'${code}'`)
    for (const c of currencyOptions()) expect(sql).toContain(`'${c.code}'`)
    expect(sql).toMatch(/NOT chosen_country = ANY \(ARRAY\[/)
    expect(sql).toMatch(/NOT chosen_currency = ANY \(ARRAY\[/)
  })
  it('keeps existing subscribers in USD, and only the server can change what a business pays in', () => {
    expect(sql).toMatch(/stripe_customer_id IS NOT NULL\) THEN 'USD'/)
    expect(sql).toMatch(/tenants_billing_currency_guard/)
  })
})
