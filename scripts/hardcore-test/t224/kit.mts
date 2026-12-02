// T-224: small things the web sections of verify-t224 share (pages, data, prices, templates).
// Local stack only. Nothing here asks a model.
import { h, type Row } from '../t201/harness.mts'
import { http } from '../lib.mjs'

export type Json = Record<string, unknown>
export type Biz = Awaited<ReturnType<typeof h.business>>

/** A service priced from the form alone (18.00 a square foot, 7.35 a foot), set to send automatically */
export const FORM_STEPS = [
  { id: 'walls', name: 'Exterior walls', description: 'Prepare and paint the exterior walls', costType: 'per_unit', defaultCost: 18, optional: false, unitLabel: 'sq ft', quantitySource: { type: 'form_field', fieldId: 'wall_area' } },
  { id: 'trim', name: 'Trim and sills', description: 'Paint the trim and window sills', costType: 'per_unit', defaultCost: 7.35, optional: false, unitLabel: 'ft', quantitySource: { type: 'form_field', fieldId: 'trim_length' } },
]
export const FORM_FIELDS = [
  { fieldId: 'wall_area', label: 'Wall area (square feet)', type: 'number', required: true, criticalForPricing: true },
  { fieldId: 'trim_length', label: 'Trim length (feet)', type: 'number', required: true, criticalForPricing: true },
]
export const formService = (name = 'Exterior wall painting', extra: Json = {}): Json => ({
  name,
  description: 'Painting of exterior walls, trim and sills, priced by measured area.',
  scopeIncludes: ['Preparation and two coats on exterior walls', 'Trim and window sills'],
  scopeExcludes: ['Roofline replacement'],
  defaultAssumptions: ['Walls are sound and accessible from the ground'],
  autoSend: true,
  mediaConfig: { minPhotos: 0, maxPhotos: 4, photoGuidance: 'A photo of each wall', requiredAngles: [] },
  workSteps: FORM_STEPS,
  expectedSignals: [],
  suggestedFields: FORM_FIELDS,
  pricingRules: { baseFee: 0, minimumCharge: 0, addons: [], multipliers: [], workSteps: FORM_STEPS },
  ...extra,
})
/** 41 sq ft and 20 ft: 41 × 18 + 20 × 7.35 = 885 */
export const FORM_ANSWERS = (note = 'Paint the outside walls and the trim.', area = 41) => [
  { fieldId: '_project_description', value: note },
  { fieldId: 'wall_area', value: area },
  { fieldId: 'trim_length', value: 20 },
]

export const totalOf = (row: Row) => Number((row.pricing_json as { total?: number } | null)?.total)
export const reasonOf = (row: Row) => String((row.quality_gate_json as { reason?: string } | null)?.reason ?? '')
export const priced = (row: Row) => ['sent', 'viewed', 'pending_review', 'failed', 'awaiting_clarification'].includes(String(row.status))
export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Create a service through the app; answers its id and whether it is live */
export async function createService(biz: Biz, body: Json) {
  const made = await http('POST', `${h.app}/api/services`, { headers: biz.cookie, body })
  const id = String((made.json as { service?: { id?: string } } | null)?.service?.id ?? '')
  const row = id ? ((await h.rows('services', `id=eq.${id}&select=active,media_config`))[0] ?? {}) : {}
  return { id, made, live: made.ok && row.active === true, minPhotos: (row.media_config as { minPhotos?: number } | null)?.minPhotos }
}

/** One customer request through the public route (it waits for its price); answers the quote, its row and the customer's token */
export async function request(tenantKey: string, serviceId: string, customer: string, answers: unknown[], assetIds?: string[]) {
  const sent = await http('POST', `${h.app}/api/public/quotes`, {
    body: {
      tenantKey,
      serviceId,
      customer: { name: customer, email: `${customer.toLowerCase().replace(/[^a-z]+/g, '.')}@example.com`, phone: '(555) 224-0103' },
      job: { postcodeOrZip: '63021', answers },
      ...(assetIds && { assetIds }),
      source: { type: 'widget' },
    },
    timeoutMs: 150_000,
  })
  const json = sent.json as { quoteId?: string; token?: string; quoteViewUrl?: string } | null
  const id = String(json?.quoteId ?? '')
  const token = String(json?.token ?? (json?.quoteViewUrl ? new URL(json.quoteViewUrl, h.app).searchParams.get('token') : '') ?? '')
  const quote = id ? await h.waitForQuote(id, priced) : ({} as Row)
  return { id, token, sent, quote }
}

/** A page or a route as it is answered, redirects not followed */
export async function get(pathname: string, headers: Record<string, string> = {}) {
  const res = await fetch(`${h.app}${pathname}`, { headers, redirect: 'manual' })
  return {
    status: res.status,
    location: res.headers.get('location') ?? '',
    cache: res.headers.get('cache-control') ?? '',
    robots: res.headers.get('x-robots-tag') ?? '',
    setCookie: res.headers.getSetCookie?.() ?? [],
    body: await res.text(),
  }
}
/** A page's words, without its markup and scripts */
export const words = (html: string) => html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&#x27;|&apos;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/\s+/g, ' ')

/** A session cookie as a browser context takes it */
export const browserCookies = (biz: { cookie: { Cookie: string } }) => {
  const origin = new URL(h.app).origin
  return biz.cookie.Cookie.split('; ').map((pair: string) => ({ name: pair.slice(0, pair.indexOf('=')), value: pair.slice(pair.indexOf('=') + 1), url: origin }))
}
