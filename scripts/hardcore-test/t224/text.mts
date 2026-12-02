// T-224, the "text" section of verify-t224: the parts of a quote that need no photo.
//
// What it proves
//   F1  the customer's own number, outside the usual range for the service, is priced as given
//       (it used to be cut to the range) and the quote waits for the business with the reason.
//       Through the real web app and the real local worker: no model is needed for it.
//   F2  a critical finding of the checker holds a real quote, whatever the service's send setting:
//       the reason starts "Our check of this estimate found a problem and changed nothing:", the
//       price is exactly the engine's (the same request with a checker that passes), a "high"
//       finding alone holds nothing, and the business's page shows "Held because:" (a browser).
//       The worker's own pipeline runs in this process against the stand-in model.
//   A9  a call past its cap is really stopped: at AI_TIMEOUT_ADDONS_MS, AI_TIMEOUT_WORDING_MS and
//       AI_TIMEOUT_CHECKER_MS the request in flight is closed, the wording makes no second
//       request, and the quote goes on with what a failed call falls back to.
import type { Harness, Row } from '../t201/harness.mts'
import { http } from '../lib.mjs'
import { implausibleAnswerHoldReason } from '../../../apps/worker/src/price-hold'
import { WORDING, price, why, type Finding, type Run } from './stand-in.mts'

type Json = Record<string, unknown>

// F1: a size the customer types, for a line the photos could also measure, with a usual range
const AREA = { id: 'walls', name: 'Wall painting', description: 'Prepare and paint the walls', costType: 'per_unit', defaultCost: 18, optional: false, unitLabel: 'sq ft', quantitySource: { type: 'ai_signal', signalKey: 'wall_area' } }
const AREA_SERVICE: Json = {
  name: 'Interior wall painting',
  description: 'Painting of interior walls, priced by their area.',
  scopeIncludes: ['Two coats'],
  scopeExcludes: ['Ceilings'],
  defaultAssumptions: ['Walls are sound'],
  autoSend: true,
  mediaConfig: { minPhotos: 0, maxPhotos: 6, photoGuidance: null, requiredAngles: [] },
  workSteps: [AREA],
  expectedSignals: [{ signalKey: 'wall_area', type: 'number', unit: 'sqft', description: 'The area of the walls to paint', envelope: { absoluteMin: 20, absoluteMax: 150 } }],
  suggestedFields: [{ fieldId: 'wall_area_typed', label: 'Wall area in square feet', type: 'number', required: true, criticalForPricing: true, mapsToSignal: 'wall_area' }],
  pricingRules: { baseFee: 0, minimumCharge: 0, addons: [], multipliers: [], workSteps: [AREA] },
}

// F2 and A9: a service priced from the form alone, with one extra the customer can ask for
const FORM_STEPS = [
  { id: 'walls', name: 'Exterior walls', description: 'Prepare and paint the exterior walls', costType: 'per_unit', defaultCost: 18, optional: false, unitLabel: 'sq ft', quantitySource: { type: 'form_field', fieldId: 'wall_area' } },
  { id: 'trim', name: 'Trim and sills', description: 'Paint the trim and window sills', costType: 'per_unit', defaultCost: 7.35, optional: false, unitLabel: 'ft', quantitySource: { type: 'form_field', fieldId: 'trim_length' } },
]
const EXTRA = { id: 'gutter_clean', label: 'Gutter clean', price: 45 }
const FORM_SERVICE: Json = {
  name: 'Exterior wall painting',
  description: 'Painting of exterior walls, trim and sills, priced by measured area.',
  scopeIncludes: ['Preparation and two coats on exterior walls', 'Trim and window sills'],
  scopeExcludes: ['Roofline replacement'],
  defaultAssumptions: ['Walls are sound and accessible from the ground'],
  // "send automatically": whatever holds a quote of this service is a check, not the setting
  autoSend: true,
  mediaConfig: { minPhotos: 0, maxPhotos: 4, photoGuidance: 'A photo of each wall', requiredAngles: [] },
  workSteps: FORM_STEPS,
  expectedSignals: [],
  suggestedFields: [
    { fieldId: 'wall_area', label: 'Wall area (square feet)', type: 'number', required: true, criticalForPricing: true },
    { fieldId: 'trim_length', label: 'Trim length (feet)', type: 'number', required: true, criticalForPricing: true },
  ],
  pricingRules: { baseFee: 0, minimumCharge: 0, addons: [EXTRA], multipliers: [], workSteps: FORM_STEPS },
}
const FORM_NOTE = 'Paint the outside walls and the trim. Please include the gutter clean.'
const FORM_ANSWERS = [
  { fieldId: '_project_description', value: FORM_NOTE },
  { fieldId: 'wall_area', value: 40 },
  { fieldId: 'trim_length', value: 20 },
]
// A finding that stands: nothing on the quote proves it wrong (packages/shared/src/checker.ts)
const CRITICAL: Finding = {
  id: 'addon-missing',
  category: 'addons',
  severity: 'critical',
  check: 'CHECK 5: ADDONS',
  description: 'the customer asked for the gutter clean in their note, and no line of the breakdown prices it',
  found: 'No line for "Gutter clean"',
  expected: 'A "Gutter clean" line of 45.00',
  autoFixable: false,
}
const HIGH: Finding = {
  id: 'scope-vague',
  category: 'scope',
  severity: 'high',
  check: 'CHECK 2: SCOPE',
  description: 'the scope text does not say how many coats the trim gets',
  found: 'Two full coats, with no mention of the trim',
  expected: 'The trim named in the scope text',
  autoFixable: false,
}
const HELD_START = 'Our check of this estimate found a problem and changed nothing:'
const HELD_SENTENCE = `${HELD_START} The customer asked for the gutter clean in their note, and no line of the breakdown prices it.`

const totalOf = (row: Row) => Number((row.pricing_json as { total?: number } | null)?.total)
const linesOf = (row: Row) => ((row.pricing_json as { breakdown?: Array<{ label?: string; amount?: number }> } | null)?.breakdown ?? []).map((line) => [line.label, line.amount])
const reasonOf = (row: Row) => String((row.quality_gate_json as { reason?: string } | null)?.reason ?? '')
const priced = (row: Row) => ['sent', 'pending_review', 'failed', 'awaiting_clarification'].includes(String(row.status))
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export async function run(h: Harness): Promise<void> {
  const { check, section, rows, app } = h
  const send = (tenantKey: string, serviceId: string, customer: string, answers: unknown[]) =>
    http('POST', `${app}/api/public/quotes`, {
      body: { tenantKey, serviceId, customer: { name: customer, email: `${customer.toLowerCase().replace(/[^a-z]+/g, '.')}@example.com`, phone: '(555) 224-0102' }, job: { postcodeOrZip: '63021', answers }, source: { type: 'widget' } },
      timeoutMs: 150_000,
    })
  const idOf = (sent: { json: unknown }) => String((sent.json as { quoteId?: string } | null)?.quoteId ?? '')
  const live = async (made: { ok: boolean; json: unknown }) => {
    const id = String((made.json as { service?: { id?: string } } | null)?.service?.id ?? '')
    const row = id ? ((await rows('services', `id=eq.${id}&select=active,media_config,auto_send`))[0] ?? {}) : {}
    return { id, ok: made.ok && row.active === true && row.auto_send === true, minPhotos: (row.media_config as { minPhotos?: number } | null)?.minPhotos }
  }

  // =========================================================================
  section('F1. The customer\'s own number is priced as given, and the quote waits for the business')
  // =========================================================================
  const f = await h.business('t224f')
  const fKey = await h.siteKey(f)
  const areaMade = await http('POST', `${app}/api/services`, { headers: f.cookie, body: AREA_SERVICE })
  const area = await live(areaMade)
  check('a service whose size the customer may type (usual range 20 to 150 sq ft), set to send automatically, is created live', area.ok && area.minPhotos === 0, areaMade.json)
  const typed = async (customer: string, size: number) => {
    const sent = await send(fKey, area.id, customer, [{ fieldId: '_project_description', value: 'Paint the walls of the hall and the landing.' }, { fieldId: 'wall_area_typed', value: size }])
    return { sent, quote: sent.ok ? await h.waitForQuote(idOf(sent), priced) : ({} as Row) }
  }
  const big = await typed('Bea Bighall', 400)
  check('a request that gives 400 sq ft is accepted', big.sent.ok, big.sent.json)
  check('…and priced from the customer\'s own number: 400 × 18 = 7,200 (it used to be cut to 150: 2,700)', totalOf(big.quote) === 7200, { status: big.quote.status, total: totalOf(big.quote), lines: linesOf(big.quote) })
  check('…the quote waits for the business, on a service that sends automatically, and no price is shown meanwhile', big.quote.status === 'pending_review' && big.quote.review_hold === 'check' && big.quote.sent_at === null, { status: big.quote.status, hold: big.quote.review_hold })
  const bigReason = implausibleAnswerHoldReason([{ stepName: 'Wall painting', value: 400, min: 20, max: 150, unit: 'sqft' }]) ?? ''
  check('…with the reason: the number, the usual range, and that nothing was changed', reasonOf(big.quote) === bigReason && bigReason.includes('The customer gave 400 sqft for "Wall painting" (usually 20 to 150).') && bigReason.includes('outside the usual range for this service'), reasonOf(big.quote))
  const small = await typed('Sam Smallnook', 5)
  check('5 sq ft, below the range, is priced as given too (5 × 18 = 90, not raised to 20) and waits the same way', totalOf(small.quote) === 90 && small.quote.status === 'pending_review' && reasonOf(small.quote).includes('outside the usual range for this service'), { status: small.quote.status, total: totalOf(small.quote), reason: reasonOf(small.quote) })
  const usual = await typed('Una Usualroom', 60)
  check('60 sq ft, inside the range, is sent as before (60 × 18 = 1,080) with no such reason', totalOf(usual.quote) === 1080 && usual.quote.status === 'sent' && !reasonOf(usual.quote).includes('outside the usual range'), { status: usual.quote.status, total: totalOf(usual.quote), reason: reasonOf(usual.quote) })

  // =========================================================================
  section('F2. A critical finding of the checker holds a real quote; a "high" one does not')
  // =========================================================================
  const c = await h.business('t224c')
  await h.sb.insert('subscriptions', { tenant_id: c.tenantId, plan_id: 'plan_us_pro', status: 'active', stripe_customer_id: null, stripe_subscription_id: null })
  const cKey = await h.siteKey(c)
  const formMade = await http('POST', `${app}/api/services`, { headers: c.cookie, body: FORM_SERVICE })
  const form = await live(formMade)
  check('a service priced from the form, with one extra, set to send automatically, is created live', form.ok, formMade.json)
  const asked = async (customer: string) => {
    const sent = await send(cKey, form.id, customer, FORM_ANSWERS)
    const id = idOf(sent)
    if (!sent.ok || !id) throw new Error(`the request of ${customer} was not accepted: ${JSON.stringify(sent.json).slice(0, 300)}`)
    await h.waitForQuote(id, priced)
    return id
  }
  const passId = await asked('Pia Passes')
  const highId = await asked('Hugh Highonly')
  const heldId = await asked('Cora Critical')

  const passes = await price(passId, { plan: { issues: [] } })
  check('with a checker that finds nothing, the request is priced by the engine (40 × 18 + 20 × 7.35 = 867) and sent', totalOf(passes.quote) === 867 && passes.quote.status === 'sent' && passes.quote.review_hold === null, why(passes, { total: totalOf(passes.quote), hold: passes.quote.review_hold }))
  check('…the model was asked for the extras, the wording and the check, once each', passes.of('addons').length === 1 && passes.of('wording').length === 1 && passes.of('checker').length === 1 && (passes.quote.content_json as { scopeSummary?: string } | null)?.scopeSummary === WORDING, why(passes))
  check('…and the check was shown the customer\'s note and the engine\'s lines', passes.of('checker')[0]?.prompt.includes(FORM_NOTE) === true && passes.of('checker')[0]?.prompt.includes('The actualTotal for this quote is 867') === true)

  const high = await price(highId, { plan: { issues: [HIGH] } })
  check('a "high" finding alone does NOT hold the quote: it is sent, at the same price', high.quote.status === 'sent' && high.quote.review_hold === null && totalOf(high.quote) === 867 && !reasonOf(high.quote).startsWith(HELD_START), why(high, { total: totalOf(high.quote), reason: reasonOf(high.quote) }))

  const held = await price(heldId, { plan: { issues: [HIGH, CRITICAL] } })
  check('a critical finding holds the quote for the business, on a service that sends automatically', held.quote.status === 'pending_review' && held.quote.review_hold === 'check' && held.quote.sent_at === null, why(held, { hold: held.quote.review_hold }))
  check(`…the reason starts "${HELD_START}" and is the finding in one sentence`, reasonOf(held.quote) === HELD_SENTENCE && (held.quote.quality_gate_json as { action?: string } | null)?.action === 'require_review', reasonOf(held.quote))
  check('…the price is exactly the engine\'s: the same total and the same lines as the quote whose check passed', totalOf(held.quote) === 867 && JSON.stringify(linesOf(held.quote)) === JSON.stringify(linesOf(passes.quote)) && linesOf(held.quote).length === 2, { held: linesOf(held.quote), passed: linesOf(passes.quote) })
  check('…the check changed nothing else either: what it expected (a line for the extra) was not added', !linesOf(held.quote).some(([label]) => String(label).includes('Gutter clean')), linesOf(held.quote))
  // the checker's own log is written beside the run, not waited for
  let logged: Row[] = []
  for (let i = 0; i < 10 && logged.length === 0; i++) {
    logged = await rows('quote_validation_logs', `quote_id=eq.${heldId}&select=outcome&order=created_at.desc&limit=1`)
    if (logged.length === 0) await sleep(500)
  }
  check('…and the check\'s own log says the quote was sent for review', logged[0]?.outcome === 'sent_for_review', logged)

  // =========================================================================
  section('A9. A call past its cap is really stopped')
  // =========================================================================
  const slowId = await asked('Tess Timeout')
  const CAPS = { AI_TIMEOUT_ADDONS_MS: '600', AI_TIMEOUT_WORDING_MS: '700', AI_TIMEOUT_CHECKER_MS: '800' }
  const slow: Run = await price(slowId, { env: CAPS, plan: { hang: ['addons', 'wording', 'checker'] } })
  const closedAfter = (kind: 'addons' | 'wording' | 'checker') => {
    const row = slow.of(kind)[0]
    return row?.closedAt !== undefined ? row.closedAt - row.at : undefined
  }
  const stoppedAt = (kind: 'addons' | 'wording' | 'checker', cap: number) => {
    const after = closedAfter(kind)
    return slow.of(kind).length === 1 && slow.of(kind)[0]!.answeredAt === undefined && after !== undefined && after >= cap - 150 && after <= cap + 2500
  }
  console.log(`   never answered: extras closed after ${closedAfter('addons')} ms (cap 600), wording after ${closedAfter('wording')} ms (cap 700), the check after ${closedAfter('checker')} ms (cap 800)`)
  check('the request for extras, never answered, is closed by the worker at its cap (it used to run on, and be paid for)', stoppedAt('addons', 600), why(slow, closedAfter('addons')))
  check('…so is the wording request, at its cap', stoppedAt('wording', 700), why(slow, closedAfter('wording')))
  check('…and the wording makes NO second request', slow.of('wording').length === 1, slow.of('wording').length)
  check('…and the check, at its cap', stoppedAt('checker', 800), why(slow, closedAfter('checker')))
  check('the quote goes on with what a failed call falls back to: the template wording, no AI extras, unchecked, the engine\'s price (867), sent', !slow.error && slow.quote.status === 'sent' && totalOf(slow.quote) === 867 && typeof (slow.quote.content_json as { scopeSummary?: string } | null)?.scopeSummary === 'string' && (slow.quote.content_json as { scopeSummary?: string } | null)?.scopeSummary !== WORDING, why(slow, { total: totalOf(slow.quote), scope: (slow.quote.content_json as { scopeSummary?: string } | null)?.scopeSummary }))

  // =========================================================================
  section('F2 and F1 in a browser: the business\'s page says "Held because:"')
  // =========================================================================
  {
    const { browserDeps } = await import('../browser.mjs')
    const browser = await browserDeps().chromium.launch()
    const origin = new URL(app).origin
    const cookiesOf = (biz: { cookie: { Cookie: string } }) => biz.cookie.Cookie.split('; ').map((pair: string) => ({ name: pair.slice(0, pair.indexOf('=')), value: pair.slice(pair.indexOf('=') + 1), url: origin }))
    const heldLine = async (biz: { cookie: { Cookie: string } }, quoteId: string) => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
      await ctx.addCookies(cookiesOf(biz))
      const page = await ctx.newPage()
      try {
        await page.goto(`${app}/app/quotes/${quoteId}`, { waitUntil: 'networkidle' })
        const grade = page.locator('[data-testid=estimate-grade]').first()
        await grade.waitFor({ timeout: 30_000 }).catch(() => undefined)
        const text = (await grade.count()) > 0 ? (await grade.innerText()).replace(/\s+/g, ' ') : ''
        const all = text ? '' : (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300)
        return { text, all }
      } finally {
        await ctx.close()
      }
    }
    try {
      const checkerPage = await heldLine(c, heldId)
      check('the quote the checker held shows "Held because:" with that sentence, beside its price', checkerPage.text.includes(`Held because: ${HELD_SENTENCE}`), checkerPage.text || checkerPage.all)
      const sentPage = await heldLine(c, highId)
      check('…the quote with only a "high" finding shows no "Held because:"', sentPage.text !== '' && !sentPage.text.includes('Held because:'), sentPage.text || sentPage.all)
      const numberPage = await heldLine(f, String(big.quote.id ?? ''))
      check('the quote held for the customer\'s own number shows "Held because:" with its sentence', numberPage.text.includes(`Held because: ${bigReason}`), numberPage.text || numberPage.all)
    } finally {
      await browser.close()
    }
  }
}
