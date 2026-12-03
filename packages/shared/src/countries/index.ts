/**
 * T-226 (A): every country a business can be in, from standard lists (scripts/generate-country-data.mts writes
 * data.json; nothing here is typed by hand). Import from '@qolumns/shared/src/countries', NOT from the package's
 * index: the data is about 5 KB compressed and must never reach the customer's quote page or form.
 *
 * Two words matter:
 *   - COUNTRY: where the business is (ISO 3166-1 alpha-2, `tenants.country`). Money and dates, the distance
 *     unit, the postcode's format and name, the tax word and the emergency number follow it.
 *   - MARKET: the region layer of T-133 (`tenants.region`, 'GB' | 'US'): which family of templates, reference
 *     sizes and free allowance a business has. The United Kingdom is the GB market; every other country uses
 *     the US structure (its templates' prices left for the business to set: templates.ts).
 */
import data from './data.json'
import type { RegionCode, RegionDefinition, UnitSystem } from '../regions/types'
import { getRegion, isUnitSystem, type RegionContext } from '../regions'

export interface CountryFacts {
  code: string
  /** ISO 4217, the country's current legal tender (CLDR); null for the few places with none */
  currency: string | null
  /** international calling code without "+" (libphonenumber) */
  calling: string | null
  /** CLDR measurement system: 'metric', 'US' or 'UK' */
  measure: string
  /** member of the European Union (CLDR) */
  eu: boolean
  postal: { pattern: string; example: string | null; label: string } | null
  /** the number to call for a fire, gas or someone hurt; `ambulance` when that one differs */
  emergency: { number: string; ambulance?: string } | null
}

interface RawCountry {
  currency: string | null
  calling: string | null
  measure: string
  eu?: boolean
  postal?: { pattern: string; example: string | null; label: string }
  emergency?: { number: string; ambulance?: string }
}

const COUNTRIES = (data as { countries: Record<string, RawCountry> }).countries

/** The number that works from any mobile phone where a country's own is not known (GSM standard) */
export const FALLBACK_EMERGENCY_NUMBER = '112'

export function isCountryCode(value: unknown): value is string {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(COUNTRIES, value)
}

/** "gb", " GB " → "GB"; null when it is not a country */
export function cleanCountryCode(value: unknown): string | null {
  const code = typeof value === 'string' ? value.trim().toUpperCase() : ''
  return isCountryCode(code) ? code : null
}

export function countryCodes(): string[] {
  return Object.keys(COUNTRIES)
}

export function countryFacts(code: string | null | undefined): CountryFacts | null {
  const c = cleanCountryCode(code)
  if (!c) return null
  const raw = COUNTRIES[c]!
  return { code: c, currency: raw.currency, calling: raw.calling, measure: raw.measure, eu: raw.eu === true, postal: raw.postal ?? null, emergency: raw.emergency ?? null }
}

/** The currency a country's businesses are preselected (ISO 4217). USD where a place has none of its own. */
export function countryCurrency(code: string | null | undefined): string {
  return countryFacts(code)?.currency ?? 'USD'
}

/** The market (template family, reference sizes, free allowance) a country belongs to */
export function marketOf(country: string | null | undefined): RegionCode {
  return cleanCountryCode(country) === 'GB' ? 'GB' : 'US'
}

/** The country a market's businesses had before T-226 (every row before migration 65 is GB or US) */
export function countryOfMarket(region: string | null | undefined): string {
  return region === 'US' ? 'US' : 'GB'
}

/** Miles where the country measures roads in miles (CLDR: the US and UK systems), else kilometres */
export function distanceUnitOf(country: string | null | undefined): 'mi' | 'km' {
  const measure = countryFacts(country)?.measure ?? 'metric'
  return measure === 'US' || measure === 'UK' ? 'mi' : 'km'
}

/** Sizes in feet only where the country uses the US system; the UK and everyone else, metres */
export function unitSystemOf(country: string | null | undefined): UnitSystem {
  return countryFacts(country)?.measure === 'US' ? 'imperial' : 'metric'
}

/**
 * The locale money and dates are written in: English, with the country's own conventions where the
 * runtime knows them ("en-NL": € 1.234,56), else English as the market writes it.
 */
export function countryLocale(country: string | null | undefined): string {
  const c = cleanCountryCode(country)
  if (!c) return 'en-US'
  const wanted = `en-${c}`
  try {
    return Intl.NumberFormat.supportedLocalesOf([wanted])[0] === wanted ? wanted : getRegion(marketOf(c)).locale
  } catch {
    return getRegion(marketOf(c)).locale
  }
}

/** The number to call in an emergency, and the ambulance's when it is a different one */
export function emergencyNumberOf(country: string | null | undefined): { number: string; ambulance?: string } {
  return countryFacts(country)?.emergency ?? { number: FALLBACK_EMERGENCY_NUMBER }
}

/** GST countries (their tax authorities' own name for the tax) */
const GST = new Set(['AU', 'NZ', 'CA', 'SG', 'IN', 'MY', 'PG', 'FJ'])

/** The word for the tax line; the business can rename it */
export function taxLabelOf(country: string | null | undefined): string {
  const c = cleanCountryCode(country)
  if (c === 'US') return getRegion('US').copy.taxLabel
  if (c === 'JP') return 'Consumption tax'
  if (c && GST.has(c)) return 'GST'
  return 'VAT'
}

/** What a postcode is called in this country, and an example */
export function postalOf(country: string | null | undefined): { label: string; noun: string; example: string; pattern: string | null } {
  const c = cleanCountryCode(country)
  if (c === 'US' || c === 'GB') {
    const r = getRegion(c)
    return { label: r.copy.postalCodeLabel, noun: r.copy.postalCodeNoun, example: r.copy.postalCodeExample, pattern: r.postalCodePattern }
  }
  const postal = countryFacts(c)?.postal
  const label = postal?.label ?? 'Postal code'
  const noun = /^[A-Z][a-z]/.test(label) && label !== 'Eircode' ? label.charAt(0).toLowerCase() + label.slice(1) : label
  return { label, noun, example: postal?.example ?? '', pattern: postal ? `^(?:${postal.pattern})$` : null }
}

/**
 * The region layer as one business sees it: its market's structure (templates, reference sizes) with its
 * country's money, dates, postcode, tax word, emergency number and calling code on top. For the two
 * markets' own countries this is the market's definition unchanged.
 */
export function regionFor(region: string | null | undefined, country: string | null | undefined): RegionDefinition {
  const market = getRegion(region)
  const c = cleanCountryCode(country)
  if (!c || c === market.code) return market
  const postal = postalOf(c)
  return {
    ...market,
    name: new Intl.DisplayNames(['en'], { type: 'region' }).of(c) ?? c,
    currency: countryCurrency(c),
    locale: countryLocale(c),
    emergencyNumber: emergencyNumberOf(c).number,
    unitSystem: unitSystemOf(c),
    postalCodePattern: postal.pattern ?? '^.{2,12}$',
    callingCode: countryFacts(c)?.calling ?? market.callingCode,
    copy: {
      ...market.copy,
      postalCodeLabel: postal.label,
      postalCodeNoun: postal.noun,
      postalCodeExample: postal.example,
      postalPrefixExample: postal.example,
      taxLabel: taxLabelOf(c),
      // UK spelling everywhere but the US market's own country
      languageVariant: getRegion('GB').copy.languageVariant,
    },
  }
}

/**
 * The country of a visitor from Vercel's `x-vercel-ip-country` header (ISO alpha-2). Null when absent or
 * not a country ("XX", "T1" for Tor).
 */
export function countryFromHeader(value: string | null | undefined): string | null {
  return cleanCountryCode(value)
}

/** Countries whose visitors are asked before any marketing cookie (UK GDPR, EU/EEA GDPR, Switzerland's FADP) */
const EEA_NOT_EU = new Set(['IS', 'LI', 'NO'])
export function needsCookieConsent(country: string | null | undefined): boolean {
  const c = cleanCountryCode(country)
  if (!c) return false
  return c === 'GB' || c === 'CH' || EEA_NOT_EU.has(c) || countryFacts(c)?.eu === true
}

/** Countries, named in the visitor's language, sorted for a picker */
export function countryOptions(locales: readonly string[] = ['en']): Array<{ code: string; name: string }> {
  let names: Intl.DisplayNames
  try {
    names = new Intl.DisplayNames([...locales, 'en'], { type: 'region' })
  } catch {
    names = new Intl.DisplayNames(['en'], { type: 'region' })
  }
  const collator = new Intl.Collator([...locales, 'en'])
  return countryCodes()
    .map((code) => ({ code, name: names.of(code) ?? code }))
    .sort((a, b) => collator.compare(a.name, b.name))
}

/** ISO 4217 currencies (the runtime's list, else every country's), named in the visitor's language */
export function currencyOptions(locales: readonly string[] = ['en']): Array<{ code: string; name: string }> {
  const fromRuntime = (() => {
    try {
      return (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('currency') ?? []
    } catch {
      return []
    }
  })()
  const codes = new Set([...fromRuntime, ...Object.values(COUNTRIES).map((c) => c.currency).filter((c): c is string => Boolean(c))])
  let names: Intl.DisplayNames
  try {
    names = new Intl.DisplayNames([...locales, 'en'], { type: 'currency' })
  } catch {
    names = new Intl.DisplayNames(['en'], { type: 'currency' })
  }
  return [...codes].sort().map((code) => ({ code, name: `${names.of(code) ?? code} (${code})` }))
}

export function isCurrencyCode(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Z]{3}$/.test(value) && currencyOptions().some((c) => c.code === value)
}

/** Everything a request needs to localise output for one business, by its country (resolveRegionContext + country) */
export interface CountryContext extends RegionContext {
  country: string
  distanceUnit: 'mi' | 'km'
}

/**
 * resolveRegionContext, with the business's country: its market's structure and its country's money, dates,
 * postcode and tax word, then the business's own overrides (currency, unit system, tax label) on top.
 */
export function resolveCountryContext(tenant: {
  region?: string | null
  country?: string | null
  currency?: string | null
  unit_system?: string | null
  tax_label?: string | null
}): CountryContext {
  const country = cleanCountryCode(tenant.country) ?? countryOfMarket(tenant.region)
  const region = regionFor(tenant.region, country)
  return {
    region,
    country,
    distanceUnit: distanceUnitOf(country),
    currency: tenant.currency?.trim() || region.currency,
    locale: region.locale,
    unitSystem: isUnitSystem(tenant.unit_system) ? tenant.unit_system : region.unitSystem,
    taxLabel: tenant.tax_label?.trim() || region.copy.taxLabel,
  }
}
