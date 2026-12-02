// T-225, the "honest" section of verify-t225 (A3: no silent defaults). The worker's own pipeline
// runs in this process against T-224's stand-in model (t224/stand-in.mts) and the local database;
// the business's quote page is a real browser against the built web app. No model is asked.
//
// What it proves: a step of a quote that got NO answer from the model never answers for it.
//   the checker      the quote goes on as priced and is sent; no "passed" check is recorded for it,
//                    and the quote's record says the check did not run
//   the wording      the quote is worded from the business's own configuration (not the model's
//                    words), after the same two requests, and its record says so
//   add-ons (note)   the business's own trigger word still prices its add-on, and the record says the
//                    model did not decide
//   add-ons (photos) the quote is HELD: "Held because: Photos could not be read. …the extras the
//                    photos show (the reading failed)…" on the business's page; the customer sees no figure
//   other services   only the business's keywords were matched, and the record says so
//   …and when every step answers, none of these marks is on the quote
// And the hold "We couldn't match the service": a request the web app could not check against the
// service the customer chose (the flag on the request) is held, never sent, and the page says why.
import type { Harness, Row } from '../t201/harness.mts'
import { http } from '../lib.mjs'
import { WORDING, photoStore, price, why } from '../t224/stand-in.mts'
import { browserCookies, totalOf, type Json } from './kit.mts'

const WALLS = { id: 'walls', name: 'Exterior walls', description: 'Prepare and paint the exterior walls', costType: 'per_unit', defaultCost: 18, optional: false, unitLabel: 'sq ft', quantitySource: { type: 'form_field', fieldId: 'wall_area' } }
const MOSS = { id: 'moss_treatment', label: 'Moss treatment', price: 60, triggerKeywords: ['moss'], triggerConditions: ['moss_growth'] }
const formPriced = (name: string): Json => ({
  name,
  description: 'Painting of exterior walls, priced by the area the customer gives.',
  scopeIncludes: ['Preparation and two coats on exterior walls'],
  scopeExcludes: ['Roofline replacement'],
  defaultAssumptions: ['Walls are sound and accessible from the ground'],
  autoSend: true,
  mediaConfig: { minPhotos: 0, maxPhotos: 4, photoGuidance: 'A photo of each wall', requiredAngles: [] },
  workSteps: [WALLS],
  expectedSignals: [],
  suggestedFields: [{ fieldId: 'wall_area', label: 'Wall area (square feet)', type: 'number', required: true, criticalForPricing: true }],
  pricingRules: { baseFee: 0, minimumCharge: 0, addons: [MOSS], multipliers: [], workSteps: [WALLS] },
})
const FIXED = { id: 'patio', name: 'Patio cleaning', description: 'Clean the patio', costType: 'fixed', defaultCost: 150, optional: false }
const photoRead = (name: string): Json => ({
  name,
  description: 'Cleaning a patio, at one price, with extras the photos call for.',
  scopeIncludes: ['Pressure washing the patio'],
  scopeExcludes: ['Repairs'],
  defaultAssumptions: ['There is a tap outside'],
  autoSend: true,
  mediaConfig: { minPhotos: 1, maxPhotos: 4, photoGuidance: 'A photo of the patio', requiredAngles: [] },
  workSteps: [FIXED],
  expectedSignals: [],
  suggestedFields: [],
  pricingRules: { baseFee: 0, minimumCharge: 0, addons: [MOSS], multipliers: [], workSteps: [FIXED] },
})
const NOTE = 'Paint the outside walls please. There is some moss on the north wall.'

type Marks = { checker?: { ran: boolean; why: string }; wordingFallback?: string; addonDetection?: string; photoAddonDetection?: string; crossServiceDetection?: string; recommendations?: string }
const marksOf = (row: Row) => (row.pricing_trace_json ?? {}) as Marks
const MARK_KEYS: Array<keyof Marks> = ['checker', 'wordingFallback', 'addonDetection', 'photoAddonDetection', 'crossServiceDetection', 'recommendations']
const anyMark = (row: Row) => MARK_KEYS.filter((key) => marksOf(row)[key] !== undefined)
const reasonOf = (row: Row) => String((row.quality_gate_json as { reason?: string } | null)?.reason ?? '')
const scopeOf = (row: Row) => String((row.content_json as { scopeSummary?: string } | null)?.scopeSummary ?? '')
const lineLabels = (row: Row) => ((row.pricing_json as { breakdown?: Array<{ label?: string }> } | null)?.breakdown ?? []).map((line) => String(line.label ?? ''))

export async function run(h: Harness): Promise<void> {
  const { check, section, rows, app } = h
  const store = photoStore()
  const biz = await h.business('t225h')
  await h.sb.insert('subscriptions', { tenant_id: biz.tenantId, plan_id: 'plan_us_pro', status: 'active', stripe_customer_id: null, stripe_subscription_id: null })
  const key = await h.siteKey(biz)
  const create = async (body: Json) => {
    const made = await http('POST', `${app}/api/services`, { headers: biz.cookie, body })
    return { id: String((made.json as { service?: { id?: string } } | null)?.service?.id ?? ''), made }
  }
  const ask = async (customer: string, serviceId: string, answers: unknown[], assetIds?: string[]) => {
    const sent = await http('POST', `${app}/api/public/quotes`, {
      body: { tenantKey: key, serviceId, customer: { name: customer, email: `${customer.toLowerCase().replace(/[^a-z]+/g, '.')}@example.com`, phone: '(555) 225-0303' }, job: { postcodeOrZip: '63021', answers }, ...(assetIds && { assetIds }), source: { type: 'widget' } },
      timeoutMs: 150_000,
    })
    const id = String((sent.json as { quoteId?: string } | null)?.quoteId ?? '')
    if (id) await h.waitForQuote(id, (row) => !['queued', 'generating'].includes(String(row.status)))
    return { id, sent }
  }
  const validationRows = async (quoteId: string) => (await rows('quote_validation_logs', `quote_id=eq.${quoteId}&select=id`)).length

  // =========================================================================
  section('The fixtures: a service priced from the customer\'s answers with an add-on, one read from photos, and a second service')
  // =========================================================================
  const walls = await create(formPriced('Exterior wall painting'))
  const patio = await create(photoRead('Patio cleaning'))
  const gutters = await create({ ...formPriced('Gutter clearing'), description: 'Clearing the gutters of a house.', pricingRules: { baseFee: 0, minimumCharge: 0, addons: [], multipliers: [], workSteps: [WALLS] } })
  check('three services are created', !!walls.id && !!patio.id && !!gutters.id, [walls.made.json, patio.made.json, gutters.made.json])
  const answers = [{ fieldId: '_project_description', value: NOTE }, { fieldId: 'wall_area', value: 40 }]
  const q = await ask('Hana Honest', walls.id, answers)
  const assetRow = await h.sb.insert('assets', { tenant_id: biz.tenantId, type: 'image', file_name: 'patio.jpg', content_type: 'image/jpeg', size_bytes: 2404, r2_key: `${biz.tenantId}/t225-${h.shortId()}-patio.jpg` })
  store.put(String(assetRow.r2_key), 'patio', Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2400, 't225 patio ')]))
  const p = await ask('Pia Patio', patio.id, [{ fieldId: '_project_description', value: 'Please clean the patio at the back.' }], [String(assetRow.id)])
  check('a request for each is accepted', !!q.id && !!p.id, [q.sent.json, p.sent.json])
  if (!q.id || !p.id) throw new Error('a fixture request was not accepted: nothing below can run')

  // =========================================================================
  section('Every step answers: no mark')
  // =========================================================================
  const answered = await price(q.id, {})
  check('a quote whose every step answered is sent, with none of the "no answer" marks on its record', answered.quote.status === 'sent' && anyMark(answered.quote).length === 0, why(answered, { marks: anyMark(answered.quote) }))
  check('…its check is recorded (one row of the checker\'s)', (await validationRows(q.id)) >= 1, await validationRows(q.id))
  const withoutMoss = totalOf(answered.quote)
  console.log(`   (with every step answering, the total is ${withoutMoss}: 40 × 18 = 720${withoutMoss === 780 ? ' and the moss treatment, 60' : ''})`)

  // =========================================================================
  section('The checker gives no answer')
  // =========================================================================
  {
    await h.http('DELETE', `${h.cfg.supabaseUrl}/rest/v1/quote_validation_logs?quote_id=eq.${q.id}`, { headers: { apikey: h.cfg.serviceKey, Authorization: `Bearer ${h.cfg.serviceKey}` } })
    const r = await price(q.id, { plan: { fail: ['checker'] } })
    check('the quote goes on as priced and is sent, at the same total', r.quote.status === 'sent' && totalOf(r.quote) === withoutMoss, why(r, totalOf(r.quote)))
    check('…NO "passed" check is recorded for it (a made-up one used to be)', (await validationRows(q.id)) === 0, await validationRows(q.id))
    check('…and its record says the check did not run, and why: { ran: false, why: "error" }', JSON.stringify(marksOf(r.quote).checker) === '{"ran":false,"why":"error"}', marksOf(r.quote).checker)
  }

  // =========================================================================
  section('The wording gives no answer')
  // =========================================================================
  {
    const r = await price(q.id, { plan: { fail: ['wording'] } })
    check('the quote is sent, worded from the business\'s own configuration, not with the model\'s words', r.quote.status === 'sent' && scopeOf(r.quote) !== '' && scopeOf(r.quote) !== WORDING, why(r, scopeOf(r.quote)))
    check('…after the same two requests, and no third', r.of('wording').length === 2, r.of('wording').length)
    check('…and its record says no model wrote the wording: wordingFallback "error"', marksOf(r.quote).wordingFallback === 'error', marksOf(r.quote))
  }

  // =========================================================================
  section('Add-ons from the customer\'s note: no answer')
  // =========================================================================
  {
    const r = await price(q.id, { plan: { fail: ['addons'] } })
    check('the note says "moss", the business\'s own trigger word: the moss treatment IS priced (40 × 18 + 60 = 780)', totalOf(r.quote) === 780 && lineLabels(r.quote).some((label) => /Moss treatment/.test(label)), why(r, { total: totalOf(r.quote), lines: lineLabels(r.quote) }))
    check('…the quote is sent', r.quote.status === 'sent', why(r))
    check('…and its record says the model did not decide the add-ons: "failed:error"', marksOf(r.quote).addonDetection === 'failed:error', marksOf(r.quote))
  }

  // =========================================================================
  section('Other services in the note: no answer')
  // =========================================================================
  {
    const r = await price(q.id, { plan: { fail: ['cross_service'] } })
    check('the request for other services got no answer: the quote is sent as before', r.of('cross_service').length >= 1 && r.quote.status === 'sent', why(r))
    check('…and its record says only the business\'s keywords were matched', marksOf(r.quote).crossServiceDetection === 'keywords_only', marksOf(r.quote))
  }

  // =========================================================================
  section('Add-ons the photos call for: no answer, and the quote is held')
  // =========================================================================
  const control = await price(p.id, { store, plan: { conditions: ['moss_growth'] } })
  check('(the photo reading sees moss and every step answers: the patio quote is sent)', control.quote.status === 'sent', why(control))
  const held = await price(p.id, { store, plan: { conditions: ['moss_growth'], fail: ['addons'] } })
  {
    const unread = (held.quote.content_json as { photosUnread?: { steps?: Array<{ step?: string; why?: string }> } } | null)?.photosUnread
    check('the request about the extras the photos show got no answer: the quote is HELD for the business, not sent', held.quote.status === 'pending_review' && held.quote.review_hold !== 'shown', why(held, { hold: held.quote.review_hold }))
    check('…the quote records which reading failed: the extras, "error"', (unread?.steps ?? []).some((one) => one.step === 'extras' && one.why === 'error'), held.quote.content_json)
    check('…and its record says so: photoAddonDetection "failed:error"', marksOf(held.quote).photoAddonDetection === 'failed:error', marksOf(held.quote))
    check('…its reason begins "Photos could not be read." and names the extras the photos show', reasonOf(held.quote).startsWith('Photos could not be read.') && /the extras the photos show \(the reading failed\)/.test(reasonOf(held.quote)), reasonOf(held.quote))
  }

  // =========================================================================
  section('"We couldn\'t match the service": the request is held')
  // =========================================================================
  // (the web app marks a request it could not check against the chosen service; that half needs the
  // service-match stand-in, which only a development server honours: it is unit-tested)
  const u = await ask('Uma Unmatched', walls.id, answers)
  if (u.id) {
    const requestId = String((await rows('quotes', `id=eq.${u.id}&select=quote_request_id`))[0]?.quote_request_id ?? '')
    const source = ((await rows('quote_requests', `id=eq.${requestId}&select=source_json`))[0]?.source_json ?? {}) as Json
    h.expectOk('mark the request', await h.patch('quote_requests', `id=eq.${requestId}`, { source_json: { ...source, serviceUnmatched: true } }))
  }
  const unmatched = u.id ? await price(u.id, {}) : null
  check('a request marked "could not be matched" for a service that sends by itself is held for the business, never sent', unmatched?.quote.status === 'pending_review' && unmatched.quote.review_hold === 'check', unmatched ? why(unmatched, { hold: unmatched.quote.review_hold }) : 'no request')
  check('…its reason names the service the customer chose', unmatched ? reasonOf(unmatched.quote).startsWith('We couldn\'t match the service:') && reasonOf(unmatched.quote).includes('"Exterior wall painting"') : false, unmatched ? reasonOf(unmatched.quote) : '')

  // =========================================================================
  section('The business\'s page says why (a browser)')
  // =========================================================================
  {
    const { browserDeps } = await import('../browser.mjs')
    const browser = await browserDeps().chromium.launch()
    const heldLine = async (quoteId: string) => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
      await ctx.addCookies(browserCookies(biz))
      const page = await ctx.newPage()
      try {
        await page.goto(`${app}/app/quotes/${quoteId}`, { waitUntil: 'networkidle' })
        const grade = page.locator('[data-testid=estimate-grade]').first()
        await grade.waitFor({ timeout: 30_000 }).catch(() => undefined)
        return (await grade.count()) > 0 ? (await grade.innerText()).replace(/\s+/g, ' ') : (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 400)
      } finally {
        await ctx.close()
      }
    }
    try {
      const photos = await heldLine(p.id)
      check('the held patio quote shows "Held because: Photos could not be read." and the extras', photos.includes('Held because: Photos could not be read.') && photos.includes('the extras the photos show'), photos)
      if (u.id) {
        const service = await heldLine(u.id)
        check('the unmatched request shows "Held because: We couldn\'t match the service: …"Exterior wall painting"…"', service.includes('Held because: We couldn\'t match the service:') && service.includes('"Exterior wall painting"'), service)
      }
    } finally {
      await browser.close()
    }
  }
}
