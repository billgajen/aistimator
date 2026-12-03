/**
 * T-221: the quote PDF's HTML. What a business can set (its tax label, its brand colour) and the
 * quote's id are data, never markup: the label and the id are escaped wherever they are written,
 * and the colour is a strict six-digit hex or the file's own default.
 * Fixture names are made up.
 */
import { describe, expect, it } from 'vitest'
import type { QuoteContent, QuotePricing, TenantBranding, TenantTemplate } from '@qolumns/shared'
import { generateQuotePdfHtml, type QuotePdfData } from '@/lib/pdf-template'

// T-226: the default is juniper, and the old blue default reads as none chosen
const DEFAULT_COLOUR = '#205E56'
const template: TenantTemplate = { showLineItems: true, includeAssumptions: true, includeExclusions: true, validityDays: 30 }
const content = { scopeSummary: 'The work, in a sentence.', assumptions: ['One assumption.'], exclusions: ['One exclusion.'], notes: 'A note.' } as QuoteContent
const pricing = (over: Partial<QuotePricing> = {}): QuotePricing =>
  ({ currency: 'GBP', subtotal: 100, taxLabel: 'VAT', taxRate: 20, taxAmount: 20, total: 120, breakdown: [{ label: 'A line', amount: 100 }], ...over }) as QuotePricing

const brand = (colour: unknown) => ({ logoAssetId: null, primaryColor: colour, footerNotes: null }) as TenantBranding
const html = (over: Partial<QuotePdfData> = {}): string =>
  generateQuotePdfHtml({
    quoteId: 'qte_fixture',
    businessName: 'A Made-up Business',
    branding: brand('#205E56'),
    template,
    customer: { name: 'A Customer', email: 'customer@example.test' },
    pricing: pricing(),
    content,
    createdAt: '2026-11-30T10:00:00Z',
    terms: 'Our terms.',
    ...over,
  })

/** The document with this as the business's brand colour (whatever it is: `undefined` too) */
const coloured = (colour: unknown): string => html({ branding: brand(colour) })
const colourUses = (text: string, colour: string): number => text.split(colour).length - 1

describe('T-221 the quote PDF: a tax label and a quote id are text', () => {
  it('a tax label with markup in it is written escaped, and loads nothing', () => {
    const out = html({ pricing: pricing({ taxLabel: 'VAT<img src="https://elsewhere.example/x.png"><script>alert(1)</script>' }) })
    expect(out).not.toContain('<img src="https://elsewhere.example')
    expect(out).not.toContain('<script>')
    expect(out).toContain('VAT&lt;img src=&quot;https://elsewhere.example/x.png&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt; (20%)')
  })

  it('an ordinary tax label reads exactly as before, and none is "Tax"', () => {
    expect(html().replace(/\s+/g, ' ')).toContain('> VAT (20%) </td>')
    expect(html({ pricing: pricing({ taxLabel: 'Sales & Use Tax' }) })).toContain('Sales &amp; Use Tax (20%)')
    expect(html({ pricing: pricing({ taxLabel: undefined }) }).replace(/\s+/g, ' ')).toContain('> Tax (20%) </td>')
  })

  it('a quote id with markup in it is escaped in the title and in the reference', () => {
    const out = html({ quoteId: 'qte_1</title><script src="https://elsewhere.example/x.js"></script>' })
    expect(out).not.toContain('<script')
    expect(out.match(/<\/title>/g)).toHaveLength(1)
    expect(out).toContain('<title>Quote qte_1&lt;/title&gt;&lt;script src=&quot;https://elsewhere.example/x.js&quot;&gt;&lt;/script&gt; - A Made-up Business</title>')
    expect(out).toContain('<p style="margin: 0; font-weight: 600; color: #111827;">qte_1&lt;/title&gt;')
  })

  it('an ordinary quote id reads exactly as before', () => {
    const out = html()
    expect(out).toContain('<title>Quote qte_fixture - A Made-up Business</title>')
    expect(out).toContain('<p style="margin: 0; font-weight: 600; color: #111827;">qte_fixture</p>')
  })
})

describe('T-221 the quote PDF: the brand colour is a six-digit hex, or the default', () => {
  it('a six-digit hex is used as it is, in either case', () => {
    for (const colour of ['#7A2E8C', '#ffc53d', '#000000']) {
      const out = coloured(colour)
      expect(colourUses(out, colour), colour).toBeGreaterThan(5)
      expect(out, colour).not.toContain(DEFAULT_COLOUR)
    }
  })

  it('anything else falls back to the default, and none of it reaches the document', () => {
    const breakout = '#205E56; background: url(https://elsewhere.example/x.png)'
    const tag = 'red;"></h2><img src="https://elsewhere.example/x.png"><h2 style="'
    const others: unknown[] = ['#2563eb', '#2563EB', breakout, tag, 'red', '#fff', '#12345', '#1234567', '#12345g', ' #205E56', '#205E56\n', 'rgb(0,0,0)', 'url(https://elsewhere.example/x)', '', null, undefined, 205, { toString: () => '#205E56' }]
    const usual = coloured(DEFAULT_COLOUR)
    for (const colour of others) {
      const out = coloured(colour)
      expect(out, String(colour)).toBe(usual)
      expect(out, String(colour)).not.toContain('elsewhere.example')
    }
    expect(colourUses(usual, DEFAULT_COLOUR)).toBeGreaterThan(5)
  })

  it('a valid colour changes nothing but the colour: the same document as the default, recoloured', () => {
    expect(coloured('#7A2E8C').split('#7A2E8C').join(DEFAULT_COLOUR)).toBe(coloured(DEFAULT_COLOUR))
  })
})
