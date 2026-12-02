// T-224, the "prices" section of verify-t224 (Part F1, the engine's open items from T-223).
// Through the real web app and the real local worker. No model is asked: every price here comes
// from the business's own lines and the customer's answers.
//
// What it proves
//   1  an edited quote of a tax-exempt service stays untaxed (the editor's save used to add the
//      business's tax to it)
//   2  a quote taxed at 7% says 7 (not 7.000000000000001), and saving it in the editor keeps the
//      worker's tax to the cent
//   3  the editor refuses lines that add up to less than zero, and saves nothing
//   4  credits worth more than the price: every figure is held at zero, one more line says what
//      was not taken off, the quote waits for the business with the reason, and "Test price" in
//      the service editor shows the same; with a minimum charge the price is the minimum, as before
//   5  a quantity nobody gave, on a line priced from a sum over it: the quote is held with the
//      reason and no price is sent (it used to go out at the minimum charge)
import type { Harness, Row } from '../t201/harness.mts'
import { http } from '../lib.mjs'
import { CREDIT_LIMIT_LABEL } from '../../../apps/worker/src/pricing'
import { missingQuantityHoldReason } from '../../../apps/worker/src/price-hold'
import { FORM_ANSWERS, createService, formService, reasonOf, request, totalOf, type Json } from './kit.mts'

type Pricing = { subtotal?: number; taxAmount?: number; total?: number; taxRate?: number; taxLabel?: string; breakdown?: Array<{ label?: string; amount?: number }> }
const pricingOf = (row: Row) => (row.pricing_json ?? {}) as Pricing

const WORK = { id: 'work', name: 'Remove the old unit', description: 'Take out and dispose of the old unit', costType: 'fixed', defaultCost: 100, optional: false }
const CREDIT = { id: 'credit', name: 'Trade-in credit', description: 'Credit for the old unit', costType: 'credit', defaultCost: 150, optional: false }
const creditService = (name: string, minimumCharge: number): Json => ({
  name,
  description: 'Removal of an old unit, with a credit for its trade-in value.',
  scopeIncludes: ['Removal and disposal'],
  scopeExcludes: [],
  defaultAssumptions: [],
  autoSend: true,
  mediaConfig: { minPhotos: 0, maxPhotos: 4, photoGuidance: null, requiredAngles: [] },
  workSteps: [WORK, CREDIT],
  expectedSignals: [],
  suggestedFields: [],
  pricingRules: { baseFee: 0, minimumCharge, addons: [], multipliers: [], workSteps: [WORK, CREDIT] },
})

// 2.50 a square foot, where the square feet are a sum: the wall area (only the photos give it) times the coats
const BY_SUM = { id: 'walls', name: 'Wall painting', description: 'Paint the walls', costType: 'per_unit', defaultCost: 2.5, optional: false, unitLabel: 'sq ft', quantitySource: { type: 'derived', formula: 'wall_area * coats' } }
const SUM_SERVICE: Json = {
  name: 'Wall painting by the coat',
  description: 'Painting of walls, priced by their area and the number of coats.',
  scopeIncludes: ['Preparation and painting'],
  scopeExcludes: ['Ceilings'],
  defaultAssumptions: ['Walls are sound'],
  autoSend: true,
  mediaConfig: { minPhotos: 1, maxPhotos: 6, photoGuidance: 'A photo of each wall', requiredAngles: [] },
  workSteps: [BY_SUM],
  expectedSignals: [{ signalKey: 'wall_area', type: 'number', unit: 'sqft', description: 'The area of the walls to paint' }],
  suggestedFields: [{ fieldId: 'coats', label: 'How many coats?', type: 'number', required: true, criticalForPricing: true }],
  pricingRules: { baseFee: 0, minimumCharge: 150, addons: [], multipliers: [], workSteps: [BY_SUM] },
}

export async function run(h: Harness): Promise<void> {
  const { check, section, rows, app } = h
  const biz = await h.business('t224x')
  const key = await h.siteKey(biz)
  const taxAt = async (taxRate: number) => h.expectOk('tax', await http('PUT', `${app}/api/tenant`, { headers: biz.cookie, body: { region: 'US', currency: 'USD', taxEnabled: true, taxRate, serviceAreaMode: 'none', serviceAreaValues: [] } }))
  const row = async (id: string): Promise<Row> => (await rows('quotes', `id=eq.${id}&select=*`))[0] ?? {}
  const saveAsIs = async (id: string, change: (pricing: Pricing) => Pricing = (pricing) => pricing) => {
    const now = await row(id)
    return http('PATCH', `${app}/api/quotes/${id}`, { headers: biz.cookie, body: { version: now.version, pricing_json: change(pricingOf(now)), content_json: now.content_json } })
  }

  // =========================================================================
  section('Prices 1. An edited quote of a tax-exempt service stays untaxed')
  // =========================================================================
  await taxAt(0.2)
  const exempt = await createService(biz, formService('Exempt wall painting'))
  h.expectOk('tax exempt', await h.patch('services', `id=eq.${exempt.id}`, { tax_exempt: true }))
  const untaxed = await request(key, exempt.id, 'Eli Exempt', FORM_ANSWERS())
  const worker = pricingOf(untaxed.quote)
  check('a business that charges 20% tax, a service marked tax-exempt: the worker prices 885 with no tax', exempt.live && worker.subtotal === 885 && worker.taxAmount === 0 && worker.total === 885 && !('taxLabel' in worker) && !('taxRate' in worker), worker)
  const savedExempt = await saveAsIs(untaxed.id)
  const afterSave = pricingOf(await row(untaxed.id))
  check('the business opens the editor and saves without changing a line: still 885, no tax, no tax label or rate (it became 1,062)', savedExempt.ok && afterSave.subtotal === 885 && afterSave.taxAmount === 0 && afterSave.total === 885 && !('taxLabel' in afterSave) && !('taxRate' in afterSave), { status: savedExempt.status, afterSave: { ...afterSave, breakdown: undefined } })

  // =========================================================================
  section('Prices 4. Credits worth more than the price: zero, never below, and held with the reason')
  // =========================================================================
  const over = await createService(biz, creditService('Unit removal', 0))
  const floored = await createService(biz, creditService('Unit removal with a minimum', 80))
  check('(two services with a line of 100 and a credit of 150, one with a minimum charge of 80, are created live)', over.live && floored.live, [over.made.json, floored.made.json])
  const credited = await request(key, over.id, 'Cy Credit', [{ fieldId: '_project_description', value: 'Take out my old unit, I am trading it in.' }])
  const zero = pricingOf(credited.quote)
  const lines = (zero.breakdown ?? []).map((line) => [line.label, line.amount])
  check('100 less a credit of 150, tax at 20%: subtotal, tax and total are all 0 (they were -50, -10 and -60)', zero.subtotal === 0 && zero.taxAmount === 0 && zero.total === 0, { ...zero, breakdown: lines })
  check(`…the lines still add up: the two as configured, and "${CREDIT_LIMIT_LABEL}" 50`, lines.length === 3 && lines[2]?.[0] === CREDIT_LIMIT_LABEL && lines[2]?.[1] === 50 && lines.reduce((sum, line) => sum + Number(line[1]), 0) === 0, lines)
  check('…the quote waits for the business, on a service that sends automatically, with the reason', credited.quote.status === 'pending_review' && credited.quote.review_hold === 'check' && credited.quote.sent_at === null && reasonOf(credited.quote).startsWith('The credits on this estimate came to $50.00 more than everything else on it, so the total would have been below zero.'), { status: credited.quote.status, reason: reasonOf(credited.quote) })
  const preview = await http('POST', `${app}/api/services/preview-price`, { headers: biz.cookie, body: { service: creditService('Unit removal', 0), values: {}, serviceId: over.id }, timeoutMs: 60_000 })
  const previewed = (preview.json as { price?: { subtotal?: number; total?: number; lines?: Array<{ label?: string; amount?: number }> } } | null)?.price
  check('"Test price" in the service editor shows the same to the business while it sets up: 0, and the line that says why', preview.ok && previewed?.subtotal === 0 && (previewed.lines ?? []).some((line) => line.label === CREDIT_LIMIT_LABEL && line.amount === 50), preview.json)
  const atMinimum = await request(key, floored.id, 'Mina Minimum', [{ fieldId: '_project_description', value: 'Take out my old unit, I am trading it in.' }])
  const minimum = pricingOf(atMinimum.quote)
  check('with a minimum charge of 80 nothing changed: 80, tax 16, total 96, sent', minimum.subtotal === 80 && minimum.taxAmount === 16 && minimum.total === 96 && atMinimum.quote.status === 'sent', { ...minimum, status: atMinimum.quote.status })

  // =========================================================================
  section('Prices 2 and 3. Tax at 7% is 7; the editor keeps the worker\'s tax, and refuses a total below zero')
  // =========================================================================
  await taxAt(0.07)
  const taxedService = await createService(biz, formService('Taxed wall painting'))
  const taxed = await request(key, taxedService.id, 'Tex Taxed', FORM_ANSWERS())
  const byWorker = pricingOf(taxed.quote)
  check('a business that charges 7%: the worker stores the rate as 7 (it was 7.000000000000001) and the tax as 61.95 on 885', byWorker.taxRate === 7 && byWorker.taxAmount === 61.95 && byWorker.total === 946.95, { ...byWorker, breakdown: undefined })
  const savedTaxed = await saveAsIs(taxed.id)
  const byEditor = pricingOf(await row(taxed.id))
  check('saved in the editor with no line changed: the same rate, tax and total, to the cent', savedTaxed.ok && byEditor.taxRate === 7 && byEditor.taxAmount === byWorker.taxAmount && byEditor.total === byWorker.total, { status: savedTaxed.status, byEditor: { ...byEditor, breakdown: undefined } })
  const beforeRefusal = await row(taxed.id)
  const refused = await saveAsIs(taxed.id, (pricing) => ({ ...pricing, breakdown: [...(pricing.breakdown ?? []), { label: 'Goodwill credit', amount: -(Number(pricing.subtotal) + 1) }] }))
  const refusal = (refused.json as { error?: { code?: string; message?: string } } | null)?.error
  const afterRefusal = await row(taxed.id)
  check('a line that takes the total below zero is refused in the editor (400), in a plain sentence', refused.status === 400 && refusal?.code === 'INVALID_REQUEST' && String(refusal.message).includes('less than zero'), refused.json)
  check('…and nothing was saved: the same version and the same price', afterRefusal.version === beforeRefusal.version && JSON.stringify(afterRefusal.pricing_json) === JSON.stringify(beforeRefusal.pricing_json), [beforeRefusal.version, afterRefusal.version])

  // =========================================================================
  section('Prices 5. A quantity nobody gave is never priced as one and sent')
  // =========================================================================
  const bySum = await createService(biz, SUM_SERVICE)
  check('(a service at 2.50 a square foot, the square feet being wall area × coats, minimum charge 150, is created live and asks for a photo)', bySum.live && bySum.minPhotos === 1, bySum.made.json)
  const photo = await h.sb.insert('assets', { tenant_id: biz.tenantId, type: 'image', file_name: 'wall.jpg', content_type: 'image/jpeg', size_bytes: 2048, r2_key: `${biz.tenantId}/t224-${h.shortId()}-wall.jpg` })
  // the checks' own worker asks no model, so the photo gives no wall area: the sum has a part nobody gave
  const unknown = await request(key, bySum.id, 'Nia Nobody', [{ fieldId: '_project_description', value: 'Two coats on the walls of the hall.' }, { fieldId: 'coats', value: 2 }], [String(photo.id)])
  check('a request whose wall area nobody gave is accepted', unknown.sent.ok, unknown.sent.json)
  check('…it is NOT sent at the minimum charge (it was: 1 × 2.50, raised to 150): it waits for the business', unknown.quote.status === 'pending_review' && unknown.quote.review_hold === 'check' && unknown.quote.sent_at === null, { status: unknown.quote.status, hold: unknown.quote.review_hold, total: totalOf(unknown.quote) })
  check('…with the reason, which names the line', reasonOf(unknown.quote) === missingQuantityHoldReason([{ stepName: 'Wall painting' }]) && reasonOf(unknown.quote).includes('The quantity for "Wall painting" was not given, so it could only be priced as one. No price was sent.'), reasonOf(unknown.quote))
}
