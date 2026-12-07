// T-223 check: estimates are right, photos are optional, and the site can be found. Against the
// real servers (local stack): the web app, the worker, the database. No model is asked (the
// stand-in), no email is sent, nothing here touches production, and no business's data is used.
//
// What it proves
//   A  ESTIMATES
//      A1 a service is priced from its own price lines when it has any, and from its rules' lines
//         when its own list is EMPTY (it was priced from no lines at all); the pricing route's
//         lines are priced from
//      A3 a customer's answer on the public estimate page teaches calibration nothing; the
//         signed-in business's own answer is recorded as "business"; a test request is not
//      A4 a shared question keeps its link to a price in a service that has questions of its own
//   B  PHOTOS
//      B1 a new service asks for no photo unless a price can only come from one
//      B2 "optional" on a service that needs a photo is refused with the sentence, on create and
//         on save; a save that only renames is never stopped; with a question for the quantity it
//         saves; and the editor shows the choice and the two ways out
//      B3 a request with no photo is accepted and priced from the answers (a price by size and
//         count); the estimate and the dashboard say so; a photo-required service refuses it, by
//         the API and in the form with a plain sentence
//   C  WHATSAPP'S LABEL  the release date, from one value, on Pricing and in the dashboard
//   D  SEARCH  sitemap, robots, llms.txt, the key file, a page's title, canonical and JSON-LD,
//      and "noindex" on the dashboard and a customer's page
//   E  TRACKING  page views are mounted on marketing pages and sign-up only; the sign-up
//      question; the admin "Sign-ups" page
//
// Run by the checks:  node scripts/checks/run.mjs quick --only t223
import { h, finish } from './t201/harness.mts'
import { http, shortId } from './lib.mjs'
import { PRICED_FROM_ANSWERS, PRICED_FROM_YOUR_ANSWERS } from '../../packages/shared/src/photo-need'

const { check, section, rows, app, cfg, sb } = h
type Json = Record<string, unknown>
const admin = { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` }
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const priced = (row: Json) => ['sent', 'pending_review', 'failed'].includes(String(row.status))
const totalOf = (row: Json) => Number((row.pricing_json as { total?: number } | null)?.total)
let exit = 1

// A price by size and count, from the customer's own answers (the ticket's example shape)
const WHEEL_STEPS = [
  { id: 'small', name: 'Wheels up to 17 inch', description: 'Refurbish each wheel', costType: 'per_unit', defaultCost: 60, optional: false, unitLabel: 'wheel', quantitySource: { type: 'form_field', fieldId: 'wheel_count' }, when: { fieldId: 'wheel_size', operator: 'equals', equals: 'up_to_17' } },
  { id: 'large', name: 'Wheels 18 inch and over', description: 'Refurbish each wheel', costType: 'per_unit', defaultCost: 75, optional: false, unitLabel: 'wheel', quantitySource: { type: 'form_field', fieldId: 'wheel_count' }, when: { fieldId: 'wheel_size', operator: 'equals', equals: '18_plus' } },
]
const WHEEL_FIELDS = [
  { fieldId: 'wheel_size', label: 'What size are the wheels?', type: 'select', required: true, criticalForPricing: true, options: [{ value: 'up_to_17', label: 'Up to 17 inch' }, { value: '18_plus', label: '18 inch and over' }] },
  { fieldId: 'wheel_count', label: 'How many wheels?', type: 'number', required: true, criticalForPricing: true },
]
const wheelBody = (name: string, extra: Json = {}): Json => ({
  name, description: 'Refurbishment of alloy wheels, priced by size and how many.',
  scopeIncludes: ['Strip, repair and repaint each wheel'], scopeExcludes: ['Tyres'], defaultAssumptions: ['Wheels are brought to the workshop'],
  autoSend: true,
  workSteps: WHEEL_STEPS, expectedSignals: [], suggestedFields: WHEEL_FIELDS,
  pricingRules: { baseFee: 0, minimumCharge: 60, addons: [], multipliers: [], workSteps: WHEEL_STEPS },
  ...extra,
})
// A price by an area only the photos measure
const AREA_STEP = { id: 'walls', name: 'Wall painting', description: 'Prepare and paint the walls', costType: 'per_unit', defaultCost: 18, optional: false, unitLabel: 'sq ft', quantitySource: { type: 'ai_signal', signalKey: 'wall_area' } }
const areaBody = (name: string, extra: Json = {}): Json => ({
  name, description: 'Painting of walls, priced by their area.',
  scopeIncludes: ['Two coats'], scopeExcludes: ['Ceilings'], defaultAssumptions: ['Walls are sound'],
  autoSend: true,
  workSteps: [AREA_STEP], expectedSignals: [{ signalKey: 'wall_area', type: 'number', unit: 'sqft', description: 'The area of the walls to paint' }],
  suggestedFields: [{ fieldId: 'colour', label: 'Which colour?', type: 'text', required: false, infoOnly: true }],
  pricingRules: { baseFee: 0, minimumCharge: 0, addons: [], multipliers: [], workSteps: [AREA_STEP] },
  ...extra,
})
const service = async (id: string) => ((await rows('services', `id=eq.${id}&select=*`))[0] ?? {}) as Json
const submit = (key: string, serviceId: string, name: string, answers: unknown[], extra: Json = {}) =>
  http('POST', `${app}/api/public/quotes`, {
    body: { tenantKey: key, serviceId, customer: { name, email: `${name.toLowerCase().replace(/[^a-z]+/g, '.')}@example.com`, phone: '(555) 223-0101' }, job: { postcodeOrZip: '63021', answers }, source: { type: 'widget' }, ...extra },
    timeoutMs: 150_000,
  })
const tokenOf = (json: Json | null) => String((json as { token?: string } | null)?.token ?? (json?.quoteViewUrl ? new URL(String(json.quoteViewUrl), app).searchParams.get('token') : '') ?? '')

try {
  const a = await h.business('t223')
  const key = await h.siteKey(a)

  // =========================================================================
  section('B1/B2. A new service: photos optional unless a price needs one; the save check')
  // =========================================================================
  const wheels = await http('POST', `${app}/api/services`, { headers: a.cookie, body: wheelBody('Alloy Wheel Refurbishment') })
  const wheelsId = String((wheels.json as { service?: { id?: string } } | null)?.service?.id ?? '')
  check('a service priced by size and count is created', wheels.ok && !!wheelsId, wheels.json)
  check('…and asks for NO photo (none was named, and no price needs one)', ((await service(wheelsId)).media_config as { minPhotos?: number } | null)?.minPhotos === 0, (await service(wheelsId)).media_config)
  check('…and is switched on', (await service(wheelsId)).active === true)

  const refused = await http('POST', `${app}/api/services`, { headers: a.cookie, body: areaBody('Wall Painting Optional', { mediaConfig: { minPhotos: 0, maxPhotos: 6, photoGuidance: null } }) })
  const refusedError = (refused.json as { error?: { code?: string; message?: string } } | null)?.error
  check('"optional" on a service whose price can only come from a photo is refused (400 PHOTO_NEEDED)', refused.status === 400 && refusedError?.code === 'PHOTO_NEEDED', refused.json)
  check('…with the sentence that names the line and the two ways out', refusedError?.message === '"Wall painting" is priced from a measurement of the customer\'s photos, and no question asks for it. Add a question for it, or make photos required.', refusedError?.message)
  check('…and nothing was saved', (await rows('services', `tenant_id=eq.${a.tenantId}&name=eq.Wall%20Painting%20Optional&select=id`)).length === 0)

  const area = await http('POST', `${app}/api/services`, { headers: a.cookie, body: areaBody('Wall Painting') })
  const areaId = String((area.json as { service?: { id?: string } } | null)?.service?.id ?? '')
  check('the same service with no photo settings named is created asking for ONE photo', area.ok && ((await service(areaId)).media_config as { minPhotos?: number } | null)?.minPhotos === 1, (await service(areaId)).media_config)

  const toOptional = await http('PATCH', `${app}/api/services/${areaId}`, { headers: a.cookie, body: { mediaConfig: { minPhotos: 0, maxPhotos: 6, photoGuidance: null } } })
  check('saving it as "optional" is refused the same way', toOptional.status === 400 && (toOptional.json as { error?: { code?: string } } | null)?.error?.code === 'PHOTO_NEEDED', toOptional.json)
  check('…and the stored setting is unchanged', ((await service(areaId)).media_config as { minPhotos?: number } | null)?.minPhotos === 1)
  const renamed = await http('PATCH', `${app}/api/services/${areaId}`, { headers: a.cookie, body: { description: 'Painting of walls, priced by the area the photos show.' } })
  check('a save that touches neither photos, prices nor questions is never stopped', renamed.ok, renamed.json)

  // =========================================================================
  section('A4 + B2. A shared question supplies the quantity: "optional" saves, and the answer prices the job')
  // =========================================================================
  // the business-wide row of questions: one of them gives the area the photos would measure
  const shared = [{ fieldId: 'area_typed', label: 'Wall area in square feet, if you know it', type: 'number', required: false, mapsToSignal: 'wall_area' }]
  const sharedRow = await rows('widget_configs', `tenant_id=eq.${a.tenantId}&service_id=is.null&select=id,config_json`)
  if (sharedRow[0]) await h.patch('widget_configs', `id=eq.${sharedRow[0].id}`, { config_json: { ...((sharedRow[0].config_json as Json) ?? {}), fields: shared } })
  else await sb.insert('widget_configs', { tenant_id: a.tenantId, service_id: null, config_json: { fields: shared, files: { minPhotos: 0, maxPhotos: 8, maxDocs: 3 } } })
  const ownRow = await rows('widget_configs', `tenant_id=eq.${a.tenantId}&service_id=eq.${areaId}&select=id,config_json`)
  check('the service has a row of questions of its own (so the shared row used to be ignored by the worker)', ownRow.length === 1 && ((ownRow[0]?.config_json as { fields?: unknown[] } | null)?.fields?.length ?? 0) >= 1, ownRow)
  const nowOptional = await http('PATCH', `${app}/api/services/${areaId}`, { headers: a.cookie, body: { mediaConfig: { minPhotos: 0, maxPhotos: 6, photoGuidance: null } } })
  check('with a question that asks for the quantity, "optional" is saved', nowOptional.ok && ((await service(areaId)).media_config as { minPhotos?: number } | null)?.minPhotos === 0, nowOptional.json)

  const typed = await submit(key, areaId, 'Tessa Area', [{ fieldId: '_project_description', value: 'Paint the hall walls' }, { fieldId: 'area_typed', value: 40 }])
  check('a request with no photo, the area typed into the SHARED question, is accepted', typed.ok, typed.json)
  const typedQuote = typed.ok ? await h.waitForQuote(String((typed.json as Json).quoteId), priced) : {}
  check('…and priced from it: 40 sq ft at 18 = 720 (the shared question kept its link to the price)', totalOf(typedQuote) === 720, { status: typedQuote.status, total: totalOf(typedQuote), gate: typedQuote.quality_gate_json })

  // neither a photo nor the number: the quantity is simply unknown. No price may go out for it.
  const neither = await submit(key, areaId, 'Nell Neither', [{ fieldId: '_project_description', value: 'Paint some walls' }])
  check('a request with NEITHER a photo nor the size is accepted (both are optional)', neither.ok, neither.json)
  const neitherQuote = neither.ok ? await h.waitForQuote(String((neither.json as Json).quoteId), (row) => ['sent', 'pending_review', 'failed', 'awaiting_clarification'].includes(String(row.status))) : {}
  console.log(`   neither a photo nor the size: status ${String(neitherQuote.status)}, hold ${String(neitherQuote.review_hold)}, total ${totalOf(neitherQuote)}, reason ${JSON.stringify((neitherQuote.quality_gate_json as { reason?: string } | null)?.reason ?? null)}`)
  check('…and no price is sent for it: the customer is asked, or it waits for the business', neitherQuote.status === 'awaiting_clarification' || (neitherQuote.status === 'pending_review' && neitherQuote.review_hold !== 'shown'), { status: neitherQuote.status, hold: neitherQuote.review_hold, total: totalOf(neitherQuote) })
  check('…with the reason the business reads (no model is asked here, so nothing could ask the customer)', neitherQuote.status === 'awaiting_clarification' || (neitherQuote.quality_gate_json as { reason?: string } | null)?.reason === 'The size for "Wall painting" was not given: the customer sent no photo and no number. No price was sent. Ask the customer for it, or price this request yourself, then approve.', neitherQuote.quality_gate_json)

  // =========================================================================
  section('B3. A request with no photos: priced from the answers')
  // =========================================================================
  const noPhoto = await submit(key, wheelsId, 'Wren Wheels', [{ fieldId: '_project_description', value: 'Two kerbed wheels' }, { fieldId: 'wheel_size', value: '18_plus' }, { fieldId: 'wheel_count', value: 2 }])
  check('a request with no photo for a photo-optional service is accepted', noPhoto.ok, noPhoto.json)
  const wheelQuoteId = String((noPhoto.json as Json | null)?.quoteId ?? '')
  const wheelToken = tokenOf(noPhoto.json as Json | null)
  const wheelQuote = noPhoto.ok ? await h.waitForQuote(wheelQuoteId, priced) : {}
  check('…priced by size and count: 2 wheels at 75 = 150', totalOf(wheelQuote) === 150, { status: wheelQuote.status, total: totalOf(wheelQuote) })
  check('…and sent (nothing held it for want of a photo)', wheelQuote.status === 'sent', { status: wheelQuote.status, gate: wheelQuote.quality_gate_json })
  const trace = (wheelQuote.pricing_trace_json ?? {}) as { aiUsage?: { calls?: Array<{ task?: string }>; byTask?: Json } }
  const tasks = JSON.stringify(trace.aiUsage ?? {})
  check('…with no model asked to look at a photo', !/extraction_pass|measurement|identification|adjudication/.test(tasks), trace.aiUsage)
  check('…and no "photos could not be read" record', !/photos could not be read/i.test(JSON.stringify(wheelQuote.quality_gate_json ?? {})) && !(wheelQuote.pricing_trace_json as { photoRead?: { failed?: boolean } } | null)?.photoRead?.failed)

  const view = await http('GET', `${app}/api/public/quotes/${wheelQuoteId}?token=${encodeURIComponent(wheelToken)}`)
  check('the customer\'s estimate is told it was priced from the answers', view.ok && (view.json as { pricedFromAnswers?: boolean } | null)?.pricedFromAnswers === true, { status: view.status, keys: Object.keys((view.json as Json | null) ?? {}) })

  // a service that REQUIRES a photo
  const needPhoto = await http('POST', `${app}/api/services`, { headers: a.cookie, body: { name: 'Gate Repair', description: 'A fixed price to repair a gate.', autoSend: true, mediaConfig: { minPhotos: 1, maxPhotos: 4, photoGuidance: 'A photo of the gate' }, workSteps: [{ id: 'repair', name: 'Gate repair', description: 'Repair the gate', costType: 'fixed', defaultCost: 140, optional: false }], expectedSignals: [], suggestedFields: [], pricingRules: { baseFee: 0, minimumCharge: 0, addons: [], multipliers: [], workSteps: [{ id: 'repair', name: 'Gate repair', description: 'Repair the gate', costType: 'fixed', defaultCost: 140, optional: false }] } } })
  const gateId = String((needPhoto.json as { service?: { id?: string } } | null)?.service?.id ?? '')
  check('a service set to "required" keeps its number', needPhoto.ok && ((await service(gateId)).media_config as { minPhotos?: number } | null)?.minPhotos === 1, needPhoto.json)
  const noPhotoRefused = await submit(key, gateId, 'Gil Gate', [{ fieldId: '_project_description', value: 'The gate has dropped' }])
  const refusal = (noPhotoRefused.json as { error?: { code?: string; message?: string } } | null)?.error
  check('a request with no photo for a photo-required service is refused by the server (400)', noPhotoRefused.status === 400 && refusal?.code === 'VALIDATION_ERROR', noPhotoRefused.json)
  check('…in a plain sentence', refusal?.message === 'Please provide at least 1 photo for an accurate quote', refusal?.message)

  // =========================================================================
  section('A1. Which price lines a service is priced from')
  // =========================================================================
  const paintId = await h.paintService(a)
  const before = await service(paintId)
  check('the editor writes a service\'s lines to both places', Array.isArray(before.work_steps) && (before.work_steps as unknown[]).length === 2)
  // its own list emptied by hand, the rules still holding the two lines: the state the review found
  await h.patch('services', `id=eq.${paintId}`, { work_steps: [] })
  const fromRules = await h.submit(key, paintId, 'Rula Rules')
  const fromRulesQuote = await h.waitForQuote(fromRules.id, priced)
  check('own list EMPTY, lines in the rules: priced from the rules\' lines (40 × 18 + 20 × 7.35 = 867), not from nothing', totalOf(fromRulesQuote) === 867, { status: fromRulesQuote.status, total: totalOf(fromRulesQuote) })
  // its own list says 20 a unit, the rules still say 18: its own wins
  const own = [{ id: 'walls', name: 'Exterior walls', description: 'Prepare and paint the exterior walls', costType: 'per_unit', defaultCost: 20, optional: false, unitLabel: 'sq ft', quantitySource: { type: 'form_field', fieldId: 'wall_area' } }]
  await h.patch('services', `id=eq.${paintId}`, { work_steps: own })
  const fromOwn = await h.submit(key, paintId, 'Owen Own')
  const fromOwnQuote = await h.waitForQuote(fromOwn.id, priced)
  check('own list holds a line: priced from it (40 × 20 = 800), whatever the rules hold', totalOf(fromOwnQuote) === 800, { status: fromOwnQuote.status, total: totalOf(fromOwnQuote) })
  // lines written through the pricing route are priced from
  const viaRoute = [{ ...own[0], defaultCost: 25 }]
  const put = await http('PUT', `${app}/api/services/${paintId}/pricing`, { headers: a.cookie, body: { rules: { baseFee: 0, minimumCharge: 0, addons: [], multipliers: [], workSteps: viaRoute } } })
  check('the pricing route saves', put.ok, put.json)
  check('…and writes its lines to the service too', Number(((await service(paintId)).work_steps as Array<{ defaultCost?: number }> | null)?.[0]?.defaultCost) === 25, (await service(paintId)).work_steps)
  const fromRoute = await h.submit(key, paintId, 'Rae Route')
  const fromRouteQuote = await h.waitForQuote(fromRoute.id, priced)
  check('…so the next request is priced from them (40 × 25 = 1000)', totalOf(fromRouteQuote) === 1000, { status: fromRouteQuote.status, total: totalOf(fromRouteQuote) })

  // =========================================================================
  section('A3. Who may teach calibration')
  // =========================================================================
  const examples = async () => rows('measurement_examples', `tenant_id=eq.${a.tenantId}&select=source,signal_key,measured_value,confirmed_value`)
  const asking = async (quoteId: string, extra: Json = {}) =>
    h.patch('quotes', `id=eq.${quoteId}`, {
      status: 'awaiting_clarification',
      clarification_questions_json: [{ id: 'q_area', targetSignalKey: 'wall_area', question: 'How big is the wall area?', type: 'number', aiValue: 40 }],
      signals_json: { signals: [{ key: 'wall_area', value: 40, confidence: 0.5, source: 'vision', evidence: 'Measured from the photos' }], overallConfidence: 0.5 },
      ...extra,
    })
  await asking(fromOwn.id)
  const publicAnswer = await http('POST', `${app}/api/public/quotes/${fromOwn.id}/clarify`, { body: { token: fromOwn.token, answers: [{ questionId: 'q_area', answer: '20' }] } })
  check('a customer answers on the public estimate page', publicAnswer.ok, publicAnswer.json)
  await sleep(1500)
  check('…and NOTHING is recorded as a calibration example (it used to be)', (await examples()).length === 0, await examples())
  await asking(fromRoute.id)
  const businessAnswer = await http('POST', `${app}/api/app/quotes/${fromRoute.id}/answers`, { headers: a.cookie, body: { answers: [{ questionId: 'q_area', answer: '52' }] } })
  check('the signed-in business confirms the same kind of answer', businessAnswer.ok, businessAnswer.json)
  await sleep(1500)
  const recorded = await examples()
  check('…and ONE example is recorded, as "business" (measured 40, confirmed 52)', recorded.length === 1 && recorded[0]?.source === 'business' && Number(recorded[0]?.measured_value) === 40 && Number(recorded[0]?.confirmed_value) === 52, recorded)
  await asking(fromRules.id, { is_test: true })
  const testAnswer = await http('POST', `${app}/api/app/quotes/${fromRules.id}/answers`, { headers: a.cookie, body: { answers: [{ questionId: 'q_area', answer: '99' }] } })
  await sleep(1500)
  check('a test request teaches nothing, even when the business answers it', testAnswer.ok && (await examples()).length === 1, { answer: testAnswer.json, rows: await examples() })
  const allowed = await http('POST', `${cfg.supabaseUrl}/rest/v1/measurement_examples`, { headers: { ...admin, Prefer: 'return=minimal' }, body: { tenant_id: a.tenantId, service_id: paintId, signal_key: 'x', measured_value: 1, confirmed_value: 1, source: 'a customer' } })
  check('the database takes no other kind of source', !allowed.ok, allowed.status)

  // =========================================================================
  section('B2/B3 in a browser: the editor, the dashboard, the estimate, the form')
  // =========================================================================
  {
    const { browserDeps } = await import('./browser.mjs')
    const browser = await browserDeps().chromium.launch()
    const origin = new URL(app).origin
    const cookies = a.cookie.Cookie.split('; ').map((pair: string) => ({ name: pair.slice(0, pair.indexOf('=')), value: pair.slice(pair.indexOf('=') + 1), url: origin }))
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
      await ctx.addCookies(cookies)
      const page = await ctx.newPage()

      // the dashboard's quote page
      await page.goto(`${app}/app/quotes/${wheelQuoteId}`, { waitUntil: 'networkidle' })
      const dash = page.locator('[data-testid=priced-from-answers]').first()
      await dash.waitFor({ timeout: 30_000 }).catch(() => undefined)
      check(`the dashboard says "${PRICED_FROM_ANSWERS}" where the photo findings would be`, (await dash.count()) > 0 && (await dash.innerText()).startsWith(PRICED_FROM_ANSWERS), await page.locator('[data-testid=understood-panel]').innerText().catch(() => 'no panel'))

      // the editor: "Scope & Photos" of the service that needs a photo to be optional
      await page.goto(`${app}/app/services`, { waitUntil: 'networkidle' })
      await page.locator('[data-testid=service-row]').filter({ has: page.getByText('Gate Repair', { exact: true }) }).first().locator('[data-testid=service-edit]').click()
      await page.getByRole('button', { name: 'Next', exact: true }).waitFor({ timeout: 20_000 })
      await page.getByRole('button', { name: 'Next', exact: true }).click() // scope & photos
      const choice = page.locator('[data-testid=photo-choice]').first()
      await choice.waitFor({ timeout: 20_000 }).catch(() => undefined)
      check('the editor shows one choice: Optional or Required', (await choice.count()) > 0 && (await choice.locator('input[type=radio]').count()) === 2 && /Optional/.test(await choice.innerText()) && /Required/.test(await choice.innerText()), await choice.innerText().catch(() => 'not found'))
      check('…"Required" is selected for this service, with how many', await choice.locator('[data-testid=photos-required-choice]').isChecked().catch(() => false) && (await choice.locator('[data-testid=photos-required]').inputValue().catch(() => '')) === '1')
      await choice.locator('[data-testid=photos-optional-choice]').check()
      check('…choosing "Optional" hides the number and says what it means', (await choice.locator('[data-testid=photos-required]').count()) === 0 && /Photos are optional/.test(await choice.locator('[data-testid=photos-hint]').innerText()))
      check('…and a fixed price needs no photo, so nothing asks for a question', (await choice.locator('[data-testid=photo-needed]').count()) === 0)
      await ctx.close()

      // the customer's estimate page
      const pub = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })
      const estimate = await pub.newPage()
      await estimate.goto(`${app}/q/${wheelQuoteId}?token=${encodeURIComponent(wheelToken)}`, { waitUntil: 'networkidle' })
      const line = estimate.locator('[data-testid=priced-from-answers]').first()
      await line.waitFor({ timeout: 30_000 }).catch(() => undefined)
      check(`the customer's estimate says "${PRICED_FROM_YOUR_ANSWERS}" (phone width)`, (await line.count()) > 0 && (await line.innerText()).startsWith(PRICED_FROM_YOUR_ANSWERS))
      check('…and has no "Measurement & takeoff" block', (await estimate.locator('[data-testid=what-was-read]').count()) === 0)

      // the form: a photo-required service with no questions, no photo added
      const only = await h.business('t223form')
      const onlyKey = await h.siteKey(only)
      const gate = await http('POST', `${app}/api/services`, { headers: only.cookie, body: { name: 'Gate Repair', description: 'A fixed price to repair a gate.', mediaConfig: { minPhotos: 1, maxPhotos: 4, photoGuidance: 'A photo of the gate' }, workSteps: [{ id: 'repair', name: 'Gate repair', description: 'Repair the gate', costType: 'fixed', defaultCost: 140, optional: false }], expectedSignals: [], suggestedFields: [], pricingRules: { baseFee: 0, minimumCharge: 0, addons: [], multipliers: [], workSteps: [{ id: 'repair', name: 'Gate repair', description: 'Repair the gate', costType: 'fixed', defaultCost: 140, optional: false }] } } })
      check('(a business with one photo-required service, for the form)', gate.ok, gate.json)
      const form = await pub.newPage()
      await form.goto(`${app}/embed/${onlyKey}`, { waitUntil: 'domcontentloaded' })
      await form.locator('#contact-name').waitFor({ timeout: 30_000 })
      await form.locator('#contact-name').fill('Fern Form')
      await form.locator('#contact-email').fill('fern.form@example.com')
      await form.locator('#contact-phone').fill('(555) 223-0199').catch(() => undefined)
      await form.getByRole('button', { name: /Continue|Next/ }).first().click()
      const needed = form.locator('[data-testid=photos-needed]')
      await needed.waitFor({ timeout: 20_000 }).catch(() => undefined)
      check('in the form, with no photo added, a plain sentence says one is needed', (await needed.count()) > 0 && (await needed.innerText()).trim() === 'Please add at least 1 photo to continue', await form.locator('[data-testid=request-form]').innerText().catch(() => 'no form'))
      check('…and the form cannot go on without it', await form.getByRole('button', { name: 'Continue' }).last().isDisabled().catch(() => false))
      await pub.close()

      // the new words at phone width: nothing wider than the screen, and a picture of each for the eye
      const { mkdirSync } = await import('node:fs')
      const { default: nodePath } = await import('node:path')
      const { ROOT } = await import('./lib.mjs')
      const shots = nodePath.join(ROOT, 'scripts/hardcore-test/results/t223')
      mkdirSync(shots, { recursive: true })
      const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })
      const errors: string[] = []
      for (const [name, pathname] of [['pricing', '/pricing'], ['features', '/features'], ['signup', '/signup'], ['home', '/']] as const) {
        const p = await phone.newPage()
        p.on('console', (message: { type(): string; text(): string }) => { if (message.type() === 'error') errors.push(`${pathname}: ${message.text().slice(0, 160)}`) })
        await p.goto(`${app}${pathname}`, { waitUntil: 'networkidle' })
        const wide = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
        check(`${pathname} at 390 px: nothing is wider than the screen`, wide <= 1, wide)
        await p.screenshot({ path: nodePath.join(shots, `${name}-390.png`), fullPage: true }).catch(() => undefined)
        await p.close()
      }
      check('…and none of them logs an error in the browser', errors.length === 0, errors)
      await phone.close()
      const wideCtx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
      await wideCtx.addCookies(cookies)
      const editor = await wideCtx.newPage()
      await editor.goto(`${app}/app/services`, { waitUntil: 'networkidle' })
      await editor.locator('[data-testid=service-row]').filter({ has: editor.getByText('Wall Painting', { exact: true }) }).first().locator('[data-testid=service-edit]').click()
      await editor.getByRole('button', { name: 'Next', exact: true }).waitFor({ timeout: 20_000 })
      await editor.getByRole('button', { name: 'Next', exact: true }).click()
      const wallChoice = editor.locator('[data-testid=photo-choice]').first()
      await wallChoice.waitFor({ timeout: 20_000 }).catch(() => undefined)
      check('the editor agrees with the save: "Optional" is chosen, and the SHARED question is counted, so nothing asks for another', (await wallChoice.locator('[data-testid=photos-optional-choice]').isChecked().catch(() => false)) && (await wallChoice.locator('[data-testid=photo-needed]').count()) === 0, await wallChoice.innerText().catch(() => 'not found'))
      // a service that really needs a photo and has no question for it: the note and its two ways out
      const bare = await http('POST', `${app}/api/services`, { headers: a.cookie, body: areaBody('Ceiling Painting') })
      check('(a service whose area only the photos can give, created asking for one photo)', bare.ok, bare.json)
      await editor.goto(`${app}/app/services`, { waitUntil: 'networkidle' })
      // the business-wide question would supply it too: take it away for this part
      const sharedNow = await rows('widget_configs', `tenant_id=eq.${a.tenantId}&service_id=is.null&select=id,config_json`)
      if (sharedNow[0]) await h.patch('widget_configs', `id=eq.${sharedNow[0].id}`, { config_json: { ...((sharedNow[0].config_json as Json) ?? {}), fields: [] } })
      await editor.reload({ waitUntil: 'networkidle' })
      await editor.locator('[data-testid=service-row]').filter({ has: editor.getByText('Ceiling Painting', { exact: true }) }).first().locator('[data-testid=service-edit]').click()
      await editor.getByRole('button', { name: 'Next', exact: true }).waitFor({ timeout: 20_000 })
      await editor.getByRole('button', { name: 'Next', exact: true }).click()
      const bareChoice = editor.locator('[data-testid=photo-choice]').first()
      await bareChoice.locator('[data-testid=photos-optional-choice]').check()
      const note = bareChoice.locator('[data-testid=photo-needed]')
      check('choosing "Optional" there shows the note that names the line, with the two ways out', (await note.count()) === 1 && /"Wall painting" is priced from a measurement/.test(await note.innerText()) && (await note.getByRole('button').count()) === 2, await bareChoice.innerText().catch(() => 'not found'))
      await bareChoice.screenshot({ path: nodePath.join(shots, 'editor-photo-choice.png') }).catch(() => undefined)
      await note.locator('[data-testid=photo-add-question]').click()
      check('"Add a question for it" clears the note (the customer can now give the size themselves)', (await bareChoice.locator('[data-testid=photo-needed]').count()) === 0)
      await wideCtx.close()
    } finally {
      await browser.close()
    }
  }

  // =========================================================================
  section('C. WhatsApp: the release date, from one value')
  // =========================================================================
  const { whatsappMark } = await import('../../apps/web/src/lib/marketing/plan-claims')
  const { WHATSAPP_RELEASE_DATE, releaseDay } = await import('../../apps/web/src/lib/marketing/whatsapp-release')
  const mark = whatsappMark(new Date())
  const text = (html: string) => html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&#x27;|&apos;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ')
  const get = async (pathname: string, headers: Record<string, string> = {}) => {
    const res = await fetch(`${app}${pathname}`, { headers, redirect: 'manual' })
    return { status: res.status, type: res.headers.get('content-type') ?? '', robots: res.headers.get('x-robots-tag') ?? '', html: await res.text() }
  }
  console.log(`   the date is ${WHATSAPP_RELEASE_DATE}; today the mark is ${JSON.stringify(mark)}`)
  check('before the day the mark names the day; from the day on it is the plain words; never a date in the past', mark === null || mark === `Releasing ${releaseDay()}` || mark === 'Coming soon', mark)
  check('…and on the day itself, and after it, it is "Coming soon" (the same function, given those days)', whatsappMark(new Date(`${WHATSAPP_RELEASE_DATE}T12:00:00Z`)) === (mark === null ? null : 'Coming soon') && whatsappMark(new Date('2030-01-01T00:00:00Z')) === (mark === null ? null : 'Coming soon'))
  if (mark) {
    const pricing = await get('/pricing')
    const home = await get('/')
    check(`Pricing shows "${mark}" beside WhatsApp`, pricing.status === 200 && text(pricing.html).includes(mark), pricing.status)
    check(`Home shows "${mark}" beside WhatsApp`, home.status === 200 && text(home.html).includes(`In your WhatsApp chat ${mark}`))
    if (mark !== 'Coming soon') check('the date is typed nowhere else: every "Releasing" on Home is that one mark', text(home.html).split('Releasing').length === text(home.html).split(mark).length)
    const config = await http('GET', `${app}/api/whatsapp/config`, { headers: a.cookie })
    check('the dashboard\'s WhatsApp page is given the same mark', config.ok && (config.json as { connect?: { soon?: { mark?: string } } } | null)?.connect?.soon?.mark === mark, (config.json as Json | null)?.connect)
    const billing = await http('GET', `${app}/api/billing`, { headers: a.cookie })
    check('…and so is the billing page, from the server', billing.ok && (billing.json as { whatsappMark?: string | null } | null)?.whatsappMark === mark, (billing.json as Json | null)?.whatsappMark)
  }

  // =========================================================================
  section('D. Search engines and AI answers')
  // =========================================================================
  const robots = await get('/robots.txt')
  const AGENTS = ['Googlebot', 'Bingbot', 'GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'PerplexityBot', 'ClaudeBot', 'Google-Extended']
  check('/robots.txt answers', robots.status === 200 && /text\/plain/.test(robots.type), [robots.status, robots.type])
  check('…it names the eight agents', AGENTS.every((agent) => new RegExp(`User-Agent: ${agent}`, 'i').test(robots.html)), AGENTS.filter((agent) => !new RegExp(`User-Agent: ${agent}`, 'i').test(robots.html)))
  check('…it closes the dashboard, the admin pages, the API and customers\' pages', ['/app', '/admin', '/api', '/q/', '/quote/', '/approve', '/embed', '/visit', '/room-model', '/auth', '/design', '/demo'].every((closed) => new RegExp(`Disallow: ${closed.replace(/\//g, '\\/')}`).test(robots.html)), robots.html.slice(0, 600))
  check('…and points to the sitemap', /Sitemap: \S+\/sitemap\.xml/.test(robots.html))
  const sitemap = await get('/sitemap.xml')
  const locs = [...sitemap.html.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!)
  const paths = locs.map((loc) => new URL(loc).pathname)
  check('/sitemap.xml answers, with the public pages', sitemap.status === 200 && ['/', '/pricing', '/features', '/trades', '/painting', '/support', '/privacy', '/terms'].every((p) => paths.includes(p)), paths)
  check('…and none that is not public', !paths.some((p) => /^\/(app|admin|api|q|quote|approve|embed|visit|auth|design|demo|signup|login)(\/|$)/.test(p)), paths)
  const heads: Array<{ path: string; title: string; description: string; canonical: string; og: boolean; twitter: boolean; noindex: boolean; status: number }> = []
  for (const loc of locs) {
    const pathname = new URL(loc).pathname
    const got = await get(pathname)
    if (got.status >= 300 && got.status < 400) { console.log(`   ${pathname} is a redirect (${got.status}): it has no page of its own`); continue }
    const meta = (name: string, by = 'name') => (new RegExp(`<meta[^>]+${by}="${name}"[^>]+content="([^"]*)"`).exec(got.html) ?? new RegExp(`<meta[^>]+content="([^"]*)"[^>]+${by}="${name}"`).exec(got.html))?.[1] ?? ''
    heads.push({
      path: pathname,
      status: got.status,
      title: (/<title>([^<]*)<\/title>/.exec(got.html)?.[1] ?? '').replace(/&amp;/g, '&').replace(/&#x27;/g, "'"),
      description: meta('description').replace(/&amp;/g, '&').replace(/&#x27;/g, "'"),
      canonical: /<link[^>]+rel="canonical"[^>]+href="([^"]*)"/.exec(got.html)?.[1] ?? '',
      og: !!meta('og:title', 'property') && !!meta('og:description', 'property') && !!meta('og:url', 'property') && !!meta('og:image', 'property'),
      twitter: meta('twitter:card') === 'summary_large_image' && !!meta('twitter:title') && !!meta('twitter:image'),
      noindex: /noindex/.test(meta('robots')),
    })
  }
  const bad = (test: (h: (typeof heads)[number]) => boolean) => heads.filter((head) => !test(head)).map((head) => `${head.path}: ${head.title.length}/${head.description.length}`)
  check(`every page in the sitemap answers 200 (${heads.length} pages)`, heads.length >= 10 && bad((x) => x.status === 200).length === 0, bad((x) => x.status === 200))
  check('…has a title under 60 characters', bad((x) => x.title.length > 0 && x.title.length < 60).length === 0, heads.filter((x) => !(x.title.length > 0 && x.title.length < 60)).map((x) => [x.path, x.title]))
  check('…that no other page has', new Set(heads.map((x) => x.title)).size === heads.length, heads.map((x) => x.title))
  check('…a description under 155', bad((x) => x.description.length > 0 && x.description.length < 155).length === 0, bad((x) => x.description.length > 0 && x.description.length < 155))
  check('…a canonical address that is its own', heads.every((x) => x.canonical !== '' && new URL(x.canonical).pathname === x.path), heads.filter((x) => x.canonical === '' || new URL(x.canonical).pathname !== x.path).map((x) => [x.path, x.canonical]))
  check('…Open Graph and Twitter tags, and no "noindex"', heads.every((x) => x.og && x.twitter && !x.noindex), heads.filter((x) => !(x.og && x.twitter && !x.noindex)).map((x) => x.path))
  const signup = await get('/signup?plan=plan_us_pro')
  const signupCanonical = /<link[^>]+rel="canonical"[^>]+href="([^"]*)"/.exec(signup.html)?.[1] ?? ''
  check('/signup?plan=… is canonical to /signup', signup.status === 200 && signupCanonical !== '' && new URL(signupCanonical).pathname === '/signup' && new URL(signupCanonical).search === '', signupCanonical)
  const ld = (html: string) => [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].map((m) => { try { return JSON.parse(m[1]!) as Json } catch { return {} as Json } })
  const homeLd = ld((await get('/')).html).map((x) => x['@type'])
  check('Home carries Organization and WebSite', homeLd.includes('Organization') && homeLd.includes('WebSite'), homeLd)
  const pricingLd = ld((await get('/pricing')).html)
  const softwareLd = pricingLd.find((x) => x['@type'] === 'SoftwareApplication') as { offers?: Array<{ price?: string | number; name?: string }> } | undefined
  const { getPlan } = await import('../../packages/shared/src/plans')
  const starter = getPlan('plan_us_starter')
  const starterMonthly = Number(starter?.monthlyPrice?.USD ?? 0) / 100
  check(`Pricing carries SoftwareApplication, with Starter's price from the plans (${starterMonthly})`, !!softwareLd && (softwareLd.offers ?? []).some((offer) => Number(offer.price) === starterMonthly) && (softwareLd.offers ?? []).some((offer) => Number(offer.price) === 0), softwareLd?.offers)
  const faqLd = pricingLd.find((x) => x['@type'] === 'FAQPage') as { mainEntity?: unknown[] } | undefined
  check('…and an FAQPage of 5 to 7 questions', !!faqLd && (faqLd.mainEntity?.length ?? 0) >= 5 && (faqLd.mainEntity?.length ?? 0) <= 7, faqLd?.mainEntity?.length)
  const featuresFaq = ld((await get('/features')).html).find((x) => x['@type'] === 'FAQPage') as { mainEntity?: Array<{ acceptedAnswer?: { text?: string } }> } | undefined
  check('Features has its FAQPage too', (featuresFaq?.mainEntity?.length ?? 0) >= 5 && (featuresFaq?.mainEntity?.length ?? 0) <= 7, featuresFaq?.mainEntity?.length)
  const answers = [...(faqLd?.mainEntity ?? []), ...(featuresFaq?.mainEntity ?? [])].map((q) => String((q as { acceptedAnswer?: { text?: string } }).acceptedAnswer?.text ?? ''))
  check('no answer says Murph answers the phone, or that WhatsApp is live', !answers.some((answer) => /answers? (your |the )?phone calls?|picks up the phone/i.test(answer)) && (mark === null || !answers.some((answer) => /WhatsApp is (live|available now|open)/i.test(answer))), answers.filter((answer) => /phone|WhatsApp/i.test(answer)))
  const llms = await get('/llms.txt')
  const { PRODUCT_NAME } = await import('../../packages/shared/src/brand')
  check('/llms.txt answers as plain text, and starts with what the product is', llms.status === 200 && /text\/plain/.test(llms.type) && llms.html.startsWith(`# ${PRODUCT_NAME}`), [llms.status, llms.type, llms.html.slice(0, 60)])
  check('…with the plans\' own prices and a line for every page of the sitemap', llms.html.includes(`$${starterMonthly}`) && heads.every((x) => llms.html.includes(x.canonical)), heads.filter((x) => !llms.html.includes(x.canonical)).map((x) => x.path))
  const indexNow = await get('/indexnow-key.txt')
  check('the IndexNow key file answers the key when one is set, and 404 when none is (never anything else)', (indexNow.status === 404) || (indexNow.status === 200 && /text\/plain/.test(indexNow.type) && /^[A-Za-z0-9-]{8,128}$/.test(indexNow.html.trim())), [indexNow.status, indexNow.type])
  console.log(`   the key file answers ${indexNow.status} on this stack`)
  const quotePage = await get(`/q/${wheelQuoteId}?token=${encodeURIComponent(wheelToken)}`)
  check('a customer\'s estimate page sends "noindex"', /<meta[^>]+name="robots"[^>]+content="[^"]*noindex/.test(quotePage.html) || /noindex/.test(quotePage.robots), quotePage.html.slice(0, 400))
  const dashboard = await get('/app/services', a.cookie)
  check('a dashboard page sends "noindex"', dashboard.status === 200 && (/<meta[^>]+name="robots"[^>]+content="[^"]*noindex/.test(dashboard.html) || /noindex/.test(dashboard.robots)), [dashboard.status, dashboard.robots])

  // =========================================================================
  section('E. Tracking: page views on marketing pages and sign-up only; the sign-up question; "Sign-ups"')
  // =========================================================================
  const counts = (html: string) => (html.match(/data-testid="page-views"/g) ?? []).length
  const marketing: Record<string, number> = {}
  for (const pathname of ['/', '/pricing', '/features', '/trades', '/privacy', '/terms', '/signup']) marketing[pathname] = counts((await get(pathname)).html)
  check('page views are mounted once on each marketing page and on sign-up', Object.values(marketing).every((n) => n === 1), marketing)
  const elsewhere: Record<string, number> = {}
  for (const pathname of ['/login', '/forgot-password', `/embed/${key}`, `/q/${wheelQuoteId}?token=${encodeURIComponent(wheelToken)}`]) elsewhere[pathname.split('?')[0]!] = counts((await get(pathname)).html)
  elsewhere['/app/services'] = counts(dashboard.html)
  elsewhere['/app/quotes'] = counts((await get('/app/quotes', a.cookie)).html)
  check('…and nowhere else: not log-in, the dashboard, the form or a customer\'s estimate', Object.values(elsewhere).every((n) => n === 0), elsewhere)
  const allPages = (await Promise.all(['/', '/pricing', '/signup'].map((p) => get(p)))).map((r) => r.html).join('\n')
  check('no Google Analytics anywhere on them', !/googletagmanager\.com|google-analytics\.com|gtag\(/.test(allPages))
  // T-237: the question is gone from the form (older answers stay on the business and in the admin list)
  check('the sign-up page no longer asks "How did you hear about us?"', !/How did you hear about us\?/.test(text(signup.html)) && !/data-testid="heard-from"/.test(signup.html), text(signup.html).slice(0, 300))
  const privacy = await get('/privacy')
  check('the Privacy Policy says what is kept', /How did you hear about us/.test(text(privacy.html)) && /page views?/i.test(text(privacy.html)))
  const signedOut = await http('GET', `${app}/api/admin/signups`)
  const asBusiness = await http('GET', `${app}/api/admin/signups`, { headers: a.cookie })
  check('the "Sign-ups" list refuses a signed-out caller and an ordinary business, as JSON', [401, 403].includes(signedOut.status) && [401, 403].includes(asBusiness.status) && !!(asBusiness.json as { error?: unknown } | null)?.error, [signedOut.status, asBusiness.status])
  await h.patch('user_profiles', `id=eq.${a.userId}`, { role: 'admin' })
  try {
    const list = await http('GET', `${app}/api/admin/signups?limit=5`, { headers: a.cookie })
    const items = ((list.json as { items?: Json[] } | null)?.items ?? []) as Array<Json & { steps?: Json }>
    check('a platform admin gets the list: newest first, each with its steps', list.ok && items.length > 0 && items.length <= 5 && items.every((item) => typeof item.signedUpAt === 'string' && typeof item.steps === 'object') && items.every((item, i) => i === 0 || String(items[i - 1]!.signedUpAt) >= String(item.signedUpAt)), list.json)
    check('…and no customer\'s details are in it', !/@example\.com|customer_json|"phone"/.test(JSON.stringify(list.json)))
    const adminPage = await get('/admin/signups', a.cookie)
    check('the "Sign-ups" page opens for the admin', adminPage.status === 200, adminPage.status)
  } finally {
    await h.patch('user_profiles', `id=eq.${a.userId}`, { role: 'owner' })
  }


  exit = finish()
} catch (error) {
  console.error('\nThe script stopped:', error instanceof Error ? (error.stack ?? error.message) : error)
  finish()
  exit = 1
}
process.exit(exit)
