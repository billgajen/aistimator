/**
 * T-226 (A4): what a business's customers and the model are given follows the business's COUNTRY
 * (tenants.country), on its market's structure (tenants.region). For a GB business in GB and a US
 * business in the US every output is what it was before T-226; for a business elsewhere the money,
 * dates, postcode's name and example, tax word and units are its own country's.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/plan-features', () => ({ hasCustomBranding: async () => false }))
vi.mock('@/lib/start-screen-server', () => ({ startFor: async () => null }))
vi.mock('@/lib/r2', () => ({ isR2Configured: () => false, generateDownloadUrl: async () => '', uploadToR2: async () => undefined, deleteFromR2: async () => undefined }))
const made = vi.hoisted(() => ({ html: [] as string[] }))
vi.mock('@/lib/docraptor', () => ({
  isDocRaptorConfigured: () => true,
  generatePdf: async ({ html }: { html: string }) => {
    made.html.push(html)
    return { success: true, pdf: Buffer.from('%PDF') }
  },
}))

import { formatMoney, getRegion, regionPromptBlock, resolveRegionContext } from '@qolumns/shared'
import { regionFor, resolveCountryContext } from '@qolumns/shared/src/countries'
import { readWidgetConfig } from '@/lib/widget-config'
import { loadTenantRegionBlock } from '@/app/api/services/ai-draft/shared'
import { makeQuotePdf } from '@/lib/quote-pdf'
import { extractPostalCode, loadTenantRegion } from '@/lib/messaging/intake-engine'
import { callQuote } from '@/lib/assistant/context'
import { moneyWords } from '@/lib/assistant/money-words'

type Answer = { data: unknown; error: unknown }
interface Read { table: string; steps: unknown[][] }

/** A database that answers each read by its table, and keeps what was asked */
function fakeDb(answer: (read: Read) => Answer) {
  const reads: Read[] = []
  const from = (table: string) => {
    const read: Read = { table, steps: [] }
    reads.push(read)
    const chain: unknown = new Proxy(
      {},
      {
        get(_target, name: string) {
          if (name === 'then') return (done: (value: Answer) => unknown, failed: (error: unknown) => unknown) => Promise.resolve(answer(read)).then(done, failed)
          return (...args: unknown[]) => {
            read.steps.push([name, ...args])
            return chain
          }
        },
      }
    )
    return chain
  }
  return { db: { from } as never, reads }
}
const selected = (reads: Read[], table: string): string => String(reads.find((r) => r.table === table)?.steps.find((s) => s[0] === 'select')?.[1] ?? '')

const MARKETS = ['GB', 'US'] as const
const ELSEWHERE = [
  { country: 'NL', currency: 'EUR', locale: 'en-NL', label: 'Postal code', noun: 'postal code', example: '1234 AB', tax: 'VAT', unit: 'km' },
  { country: 'IE', currency: 'EUR', locale: 'en-IE', label: 'Eircode', noun: 'Eircode', example: 'A65 F4E2', tax: 'VAT', unit: 'km' },
  { country: 'CA', currency: 'CAD', locale: 'en-CA', label: 'Postal code', noun: 'postal code', example: 'H3Z 2Y7', tax: 'GST', unit: 'km' },
  { country: 'AU', currency: 'AUD', locale: 'en-AU', label: 'Postcode', noun: 'postcode', example: '2060', tax: 'GST', unit: 'km' },
] as const

describe('T-226 A4: the two markets’ own countries are exactly as before', () => {
  it('regionFor is getRegion itself for GB/GB, US/US and a row from before migration 65', () => {
    for (const market of MARKETS) {
      expect(regionFor(market, market)).toBe(getRegion(market))
      expect(regionFor(market, null)).toBe(getRegion(market))
      expect(regionFor(market, market.toLowerCase())).toBe(getRegion(market))
    }
    expect(regionFor(null, null)).toBe(getRegion(null))
  })

  it('resolveCountryContext is resolveRegionContext plus the country and its distance unit', () => {
    const rows = [
      { region: 'GB', country: 'GB' },
      { region: 'US', country: 'US' },
      { region: 'GB', country: null },
      { region: 'US' },
      { region: 'US', country: 'US', currency: 'EUR', unit_system: 'metric', tax_label: 'Tax' },
      { region: 'GB', country: 'GB', currency: 'USD', unit_system: 'imperial', tax_label: ' ' },
      {},
    ]
    for (const row of rows) {
      const { country, distanceUnit, ...rest } = resolveCountryContext(row)
      expect(rest).toEqual(resolveRegionContext(row))
      expect(rest.region).toBe(resolveRegionContext(row).region)
      expect(country).toBe(row.region === 'US' ? 'US' : 'GB')
      expect(distanceUnit).toBe('mi')
    }
  })

  it('the prompt block the drafts are written with is the same text', async () => {
    for (const market of MARKETS) {
      for (const country of [market, null]) {
        const row = { region: market, country, currency: null, unit_system: null, tax_label: null }
        const { db, reads } = fakeDb(() => ({ data: row, error: null }))
        expect(await loadTenantRegionBlock(db, 't1')).toBe(regionPromptBlock(resolveRegionContext(row)))
        expect(selected(reads, 'tenants')).toContain('country')
      }
    }
  })

  it('the form’s settings say what they said', async () => {
    for (const market of MARKETS) {
      const today = getRegion(market)
      for (const country of [market, undefined]) {
        const result = await readWidgetConfig(formDb({ region: market, ...(country && { country }) }).db, 'tk_1')
        expect(result.status).toBe(200)
        expect(JSON.stringify((result.body as { region: unknown }).region)).toBe(
          JSON.stringify({
            code: today.code,
            locale: today.locale,
            postalCodeLabel: today.copy.postalCodeLabel,
            postalCodeExample: today.copy.postalCodeExample,
            phoneExample: today.copy.phoneExample,
            phoneHint: today.copy.phoneHint,
          })
        )
      }
    }
  })

  it('the PDF is the same document with or without the country', async () => {
    for (const market of MARKETS) {
      made.html.length = 0
      await makeQuotePdf(pdfDb({ region: market, country: market }).db, 'q1')
      await makeQuotePdf(pdfDb({ region: market }).db, 'q1')
      expect(made.html).toHaveLength(2)
      expect(made.html[0]).toBe(made.html[1])
      expect(made.html[0]).toContain(formatMoney(1234.5, getRegion(market).currency, getRegion(market).locale))
    }
  })

  it('WhatsApp’s postcode wording and finding are the market’s own', async () => {
    for (const market of MARKETS) {
      const { db } = fakeDb(() => ({ data: { region: market, country: market }, error: null }))
      expect(await loadTenantRegion(db, 't1')).toBe(getRegion(market))
    }
    expect(extractPostalCode('12 High St, Maidstone ME16 9AH', getRegion('GB'))).toBe('ME16 9AH')
    expect(extractPostalCode('500 Main St, Austin 78701', getRegion('US'))).toBe('78701')
  })
})

describe('T-226 A4: a business elsewhere is written its own country’s way', () => {
  it('the prompt block names its country, currency, tax word, postcode and metric units', async () => {
    for (const c of ELSEWHERE) {
      const { db } = fakeDb(() => ({ data: { region: 'US', country: c.country, currency: c.currency }, error: null }))
      const block = await loadTenantRegionBlock(db, 't1')
      expect(block).toContain(`- Currency: ${c.currency}.`)
      expect(block).toContain(`The tax line is called "${c.tax}". Postal codes are called "${c.noun}".`)
      expect(block).toContain('- Units: metric')
      expect(block).not.toContain('United States')
    }
  })

  it('the form is given its postcode’s name, example and locale', async () => {
    for (const c of ELSEWHERE) {
      const result = await readWidgetConfig(formDb({ region: 'US', country: c.country }).db, 'tk_1')
      const region = (result.body as { region: { code: string; locale: string; postalCodeLabel: string; postalCodeExample: string } }).region
      expect(region.code).toBe('US') // the market (templates) stays
      expect(region.locale).toBe(c.locale)
      expect(region.postalCodeLabel).toBe(c.label)
      expect(region.postalCodeExample).toBe(c.example)
    }
  })

  it('the PDF’s money and dates are in its country’s format', async () => {
    for (const c of ELSEWHERE) {
      made.html.length = 0
      await makeQuotePdf(pdfDb({ region: 'US', country: c.country }, c.currency).db, 'q1')
      const html = made.html[0]!
      expect(html).toContain(formatMoney(1234.5, c.currency, c.locale))
      expect(html).toContain(new Date(CREATED).toLocaleDateString(c.locale, { day: 'numeric', month: 'long', year: 'numeric' }))
    }
    // a date the US way is never what an Irish business's customer reads
    expect(made.html.join('')).not.toContain(new Date(CREATED).toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric' }))
  })

  it('a money line on an estimate call is in its country’s format', async () => {
    for (const c of ELSEWHERE) {
      const { db } = fakeDb(() => ({
        data: { id: 'q1', status: 'sent', approved_at: null, pricing_json: { total: 1234.5, breakdown: [] }, content_json: null, tenants: { region: 'US', country: c.country, currency: null, template_json: null }, services: { name: 'Job' } },
        error: null,
      }))
      const quote = await callQuote(db, 'q1', 't1')
      expect(quote?.totalSay).toBe(moneyWords(1234.5, c.currency) ?? formatMoney(1234.5, c.currency, c.locale))
      if (c.currency === 'EUR') expect(quote?.totalSay).toMatch(/euro/)
    }
  })

  it('WhatsApp asks for its postcode by name, and a country with no format finds no postcode in free text', async () => {
    for (const c of ELSEWHERE) {
      const { db } = fakeDb(() => ({ data: { region: 'US', country: c.country }, error: null }))
      expect((await loadTenantRegion(db, 't1')).copy.postalCodeNoun).toBe(c.noun)
    }
    expect(extractPostalCode('Keizersgracht 1, 1015 CJ Amsterdam', regionFor('US', 'NL'))).toBe('1015 CJ')
    const noFormat = { ...regionFor('US', 'NL'), code: 'US' as const, postalCodePattern: '^.{2,12}$' }
    expect(extractPostalCode('the house by the church', noFormat)).toBeUndefined()
  })
})

const CREATED = '2026-03-04T12:00:00Z'

function formDb(tenant: Record<string, unknown>) {
  return fakeDb((read) => {
    switch (read.table) {
      case 'tenant_sites':
        return { data: { tenant_id: 'tnt_a', is_active: true }, error: null }
      case 'tenants':
        return { data: { name: 'Harlow Works', branding_json: {}, contact_requirement: 'email', is_demo: false, ...tenant }, error: null }
      case 'services':
        return { data: [{ id: 'svc_a', name: 'Job', media_config: null, expected_signals: null, work_steps: null }], error: null }
      default:
        return { data: [], error: null }
    }
  })
}

function pdfDb(tenant: Record<string, unknown>, currency = tenant.region === 'GB' ? 'GBP' : 'USD') {
  return fakeDb(() => ({
    data: {
      id: 'q1',
      tenant_id: 'tnt_a',
      created_at: CREATED,
      customer_json: { name: 'Sam', email: 'sam@example.com' },
      pricing_json: { currency, subtotal: 1234.5, taxAmount: 0, total: 1234.5, breakdown: [{ label: 'Labour', amount: 1234.5 }] },
      content_json: { summary: 'The job', assumptions: [], exclusions: [] },
      tenants: { id: 'tnt_a', name: 'Harlow Works', branding_json: null, template_json: null, default_terms_text: null, ...tenant },
      services: { name: 'Job' },
      quote_requests: null,
    },
    error: null,
  }))
}
