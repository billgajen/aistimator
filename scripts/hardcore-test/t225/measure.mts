// T-225, the "measure" section of verify-t225: what a size measured from the customer's photos is.
// The worker's own pipeline runs in this process against T-224's stand-in model and photo storage
// (t224/stand-in.mts) and the local database; the form is a real browser against the built web app,
// with storage stood in for by the browser itself. No model is asked, nothing reaches storage.
//
// What it proves
//   A1  every measurement pass of a line charged "less" starts at the same moment, and when the first
//       two to answer agree the third is stopped (the worker closes its request)
//   A2  the form uploads a large photo ONCE: the browser asks for one address and makes no copy of it
//       (T-224 made a 1,280 px copy and uploaded it beside the original)
//   B   "charged on": a line with no setting is measured with the request it always had; a line
//       charged on the whole is told so, and is asked for no share; a line charged LESS what the
//       business takes off is told the business's own words and asked for the share, and CODE takes
//       the share off the outline (never the model's own number; a share above 0.9 is held to 0.9);
//       the evidence says which size it is; the customer's confirm question says which size they are
//       confirming; the senior review is asked only for a "less" line whose passes disagree (not for a
//       whole line, not for a line that agrees though it is worth a lot), and it is told the setting;
//       a kept photo stage is not reused once the setting has changed
import path from 'node:path'
import { readFileSync } from 'node:fs'
import type { Harness, Row } from '../t201/harness.mts'
import { http } from '../lib.mjs'
import { photoStore, price, why, type Run, type Seen } from '../t224/stand-in.mts'
import { drawnFixtures } from './fronts.mts'
import { sleep, type Json } from './kit.mts'
import { toTheForm } from '../to-the-form.mts'

const SCRATCH = path.join(process.cwd(), 'scripts/hardcore-test/results/t225-measure')
const TAKEN_OFF = 'windows and doors'
const RATE = 2
/** A line priced by the wall's area, measured from the photos; its setting is the case's */
const wallLine = (chargedOn?: Json, rate = RATE): Json => ({
  id: 'walls',
  name: 'Exterior walls',
  description: 'Prepare and paint the exterior walls',
  costType: 'per_unit',
  defaultCost: rate,
  optional: false,
  unitLabel: 'sq ft',
  quantitySource: { type: 'ai_signal', signalKey: 'wall_area' },
  ...(chargedOn && { chargedOn }),
})
const WALL_FACT = { signalKey: 'wall_area', type: 'number', unit: 'sqft', description: 'The area of the outside walls to paint', criticalForPricing: true, envelope: { absoluteMin: 20, absoluteMax: 3000 } }
const service = (name: string, line: Json): Json => ({
  name,
  description: 'Painting of the outside walls of a house, priced by their area.',
  scopeIncludes: ['Two coats on the outside walls'],
  scopeExcludes: ['Roof and gutters'],
  defaultAssumptions: ['The walls are sound'],
  autoSend: true,
  mediaConfig: { minPhotos: 1, maxPhotos: 8, photoGuidance: 'A photo of each wall, from across the road', requiredAngles: [] },
  workSteps: [line],
  expectedSignals: [WALL_FACT],
  suggestedFields: [],
  pricingRules: { baseFee: 0, minimumCharge: 0, addons: [], multipliers: [], workSteps: [line] },
})

// The outline every pass gives: 5 × 2.5 of the region's entry-door height (80 in = 2.032 m): 10.16 × 5.08 m
// = 51.6128 m², 555.6 sq ft. Taken off by code at a share of 0.2: 444.4 sq ft.
const DOOR = 'entry_door_height'
const outline = (width = 5, share?: number, directValue?: number) => ({ referenceObject: DOOR, widthInRefUnits: width, heightInRefUnits: 2.5, ...(share !== undefined && { deductedShare: share }), ...(directValue !== undefined && { directValue }) })
const WHOLE_SQFT = 555.6
const LESS_SQFT = 444.4

const SCHEMA_MARK = '\n\nRespond with a single JSON object only'
/** The request as the worker wrote it, and the shape of the answer it asked for */
const promptOf = (row: Seen | undefined) => (row?.prompt ?? '').split(SCHEMA_MARK)[0] ?? ''
const schemaOf = (row: Seen | undefined) => (row?.prompt ?? '').split(SCHEMA_MARK)[1] ?? ''
const signalOf = (row: Row, key: string) => ((row.signals_json as { signals?: Array<{ key: string; value: unknown; basis?: string; evidence?: string }> } | null)?.signals ?? []).find((s) => s.key === key)
const totalOf = (row: Row) => Number((row.pricing_json as { total?: number } | null)?.total)
const questionsOf = (row: Row) => (row.clarification_questions_json as Array<{ targetSignalKey?: string; question?: string; type?: string }> | null) ?? []

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0])
const picture = (name: string) => Buffer.concat([JPEG, Buffer.alloc(2400, `t225 ${name} `)])

export async function run(h: Harness): Promise<void> {
  const { check, section, rows, app } = h
  const store = photoStore()
  const biz = await h.business('t225m')
  await h.sb.insert('subscriptions', { tenant_id: biz.tenantId, plan_id: 'plan_us_pro', status: 'active', stripe_customer_id: null, stripe_subscription_id: null })
  const key = await h.siteKey(biz)

  const create = async (body: Json) => {
    const made = await http('POST', `${app}/api/services`, { headers: biz.cookie, body })
    const id = String((made.json as { service?: { id?: string } } | null)?.service?.id ?? '')
    const row = id ? ((await rows('services', `id=eq.${id}&select=active,work_steps`))[0] ?? {}) : {}
    return { id, made, live: made.ok && row.active === true, steps: (row.work_steps as Json[] | null) ?? [] }
  }
  const photo = async (name: string) => {
    const r2Key = `${biz.tenantId}/t225-${h.shortId()}-${name}.jpg`
    const bytes = picture(name)
    const row = await h.sb.insert('assets', { tenant_id: biz.tenantId, type: 'image', file_name: `${name}.jpg`, content_type: 'image/jpeg', size_bytes: bytes.length, r2_key: r2Key })
    store.put(r2Key, name, bytes)
    return String(row.id)
  }
  const ask = async (customer: string, serviceId: string) => {
    const sent = await http('POST', `${app}/api/public/quotes`, {
      body: {
        tenantKey: key,
        serviceId,
        customer: { name: customer, email: `${customer.toLowerCase().replace(/[^a-z]+/g, '.')}@example.com`, phone: '(555) 225-0101' },
        job: { postcodeOrZip: '63021', answers: [{ fieldId: '_project_description', value: 'Paint the outside walls of the house, as the photos show.' }] },
        assetIds: [await photo(`${customer}-front`), await photo(`${customer}-side`)],
        source: { type: 'widget' },
      },
      timeoutMs: 150_000,
    })
    const id = String((sent.json as { quoteId?: string } | null)?.quoteId ?? '')
    if (id) await h.waitForQuote(id, (row) => !['queued', 'generating'].includes(String(row.status)))
    return { id, sent }
  }

  // =========================================================================
  section('The fixtures: the same wall priced three ways (no setting, the whole of it, less windows and doors)')
  // =========================================================================
  const none = await create(service('Walls, no setting', wallLine()))
  const whole = await create(service('Walls, the whole', wallLine({ basis: 'whole' })))
  const less = await create(service('Walls, less openings', wallLine({ basis: 'less', less: TAKEN_OFF })))
  const lessDear = await create(service('Walls, less openings, dear', wallLine({ basis: 'less', less: TAKEN_OFF }, 10)))
  check('four services priced by a measured wall are created live', [none, whole, less, lessDear].every((s) => s.live), [none, whole, less, lessDear].map((s) => s.made.json))
  check('…and each line keeps its setting as saved: none, the whole, less "windows and doors"', none.steps[0]?.chargedOn === undefined && (whole.steps[0]?.chargedOn as Json | undefined)?.basis === 'whole' && Object.keys((whole.steps[0]?.chargedOn as Json | undefined) ?? {}).length === 1 && (less.steps[0]?.chargedOn as Json | undefined)?.basis === 'less' && (less.steps[0]?.chargedOn as Json | undefined)?.less === TAKEN_OFF, [none.steps[0]?.chargedOn, whole.steps[0]?.chargedOn, less.steps[0]?.chargedOn])
  const qNone = await ask('Nora Nosetting', none.id)
  const qWhole = await ask('Walt Wholewall', whole.id)
  const qLess = await ask('Lena Lessopenings', less.id)
  const qDear = await ask('Dara Dearwall', lessDear.id)
  check('a request with two photos is accepted for each', [qNone, qWhole, qLess, qDear].every((q) => q.sent.ok && !!q.id), [qNone, qWhole, qLess, qDear].map((q) => q.sent.json))
  if (![qNone, qWhole, qLess, qDear].every((q) => q.id)) throw new Error('a fixture request was not accepted: nothing below can run')

  const agreeing = (share?: number, directValue?: number) => ({ passes: [{ wall_area: outline(5, share, directValue) }], senior: { wall_area: { finalValue: 400, lowValue: 390, highValue: 410 } } })
  const product = { SENIOR_REVIEW: undefined } // the product's own setting, as deployed

  // =========================================================================
  section('B. What each measurement pass is told')
  // =========================================================================
  const rNone = await price(qNone.id, { store, env: product, plan: agreeing(0.2) })
  const rWhole = await price(qWhole.id, { store, env: product, plan: agreeing(0.2) })
  const rLess = await price(qLess.id, { store, env: product, plan: agreeing(0.2, 999) })
  {
    const [n, w, l] = [rNone.of('measure'), rWhole.of('measure'), rLess.of('measure')]
    check('a line with no setting: three passes, and none of them is told anything about what is charged', n.length === 3 && n.every((row) => !/CHARGED ON/.test(row.prompt)), why(rNone, promptOf(n[0]).slice(0, 400)))
    check('…nor asked for a share of the outline', n.length === 3 && n.every((row) => !schemaOf(row).includes('deductedShare')), schemaOf(n[0]))
    check('a line charged on the whole: every pass is told "CHARGED ON THE WHOLE OF IT" and to take nothing off', w.length === 3 && w.every((row) => promptOf(row).includes('CHARGED ON THE WHOLE OF IT') && promptOf(row).includes('Take NOTHING off')), why(rWhole, promptOf(w[0]).slice(0, 600)))
    check('…and is not asked for a share', w.every((row) => !schemaOf(row).includes('deductedShare')), schemaOf(w[0]))
    check(`a line charged less: every pass is told the business's own words, "CHARGED ON IT LESS: ${TAKEN_OFF}"`, l.length === 3 && l.every((row) => promptOf(row).includes(`CHARGED ON IT LESS: ${TAKEN_OFF}.`)), why(rLess, promptOf(l[0]).slice(0, 600)))
    check('…and is asked for the share of the outline those take up, as a number in its answer', l.every((row) => /"deductedShare":\{"type":"number"/.test(schemaOf(row))), schemaOf(l[0]))
    check('…the request of a line with no setting reads as the request of a line charged on the whole, less only the words about what is charged', promptOf(n[0]) === promptOf(w[0]).replace(/\n {2}CHARGED ON THE WHOLE OF IT[^\n]*/, '') || promptOf(n[0]).replace(/Walls, no setting/g, 'X') === promptOf(w[0]).replace(/\n {2}CHARGED ON THE WHOLE OF IT[^\n]*/, '').replace(/Walls, the whole/g, 'X'), { none: promptOf(n[0]).slice(0, 300), whole: promptOf(w[0]).slice(0, 300) })
  }

  // =========================================================================
  section('B. The share is taken off by code, and the evidence says which size it is')
  // =========================================================================
  {
    const sNone = signalOf(rNone.quote, 'wall_area')
    const sWhole = signalOf(rWhole.quote, 'wall_area')
    const sLess = signalOf(rLess.quote, 'wall_area')
    check(`the same outline (10.16 × 5.08 m) on a line with no setting is priced whole, the share ignored: ${WHOLE_SQFT} sq ft, ${WHOLE_SQFT} × ${RATE} = 1,111.20`, sNone?.value === WHOLE_SQFT && totalOf(rNone.quote) === 1111.2, why(rNone, { size: sNone, total: totalOf(rNone.quote) }))
    check(`…on a line charged on the whole: ${WHOLE_SQFT} sq ft, 1,111.20`, sWhole?.value === WHOLE_SQFT && totalOf(rWhole.quote) === 1111.2, why(rWhole, { size: sWhole, total: totalOf(rWhole.quote) }))
    check(`…on a line charged less, with a share of 0.2: code takes it off, ${LESS_SQFT} sq ft, ${LESS_SQFT} × ${RATE} = 888.80 (the 999 the model also gave is not used)`, sLess?.value === LESS_SQFT && totalOf(rLess.quote) === 888.8, why(rLess, { size: sLess, total: totalOf(rLess.quote) }))
    check(`the evidence of the line charged less ends "; less ${TAKEN_OFF}"`, String(sLess?.evidence ?? '').endsWith(`; less ${TAKEN_OFF}`), sLess?.evidence)
    check('…of the line charged on the whole, "; the whole of it, nothing taken off"', String(sWhole?.evidence ?? '').endsWith('; the whole of it, nothing taken off'), sWhole?.evidence)
    check('…and of the line with no setting, neither', !/; (less |the whole of it)/.test(String(sNone?.evidence ?? '')), sNone?.evidence)
    check('the three passes that agree need no senior review, on any of the three lines', [rNone, rWhole, rLess].every((r) => r.of('senior').length === 0), [rNone, rWhole, rLess].map((r) => r.of('senior').length))
    check('…and each quote is sent', [rNone, rWhole, rLess].every((r) => r.quote.status === 'sent'), [rNone, rWhole, rLess].map((r) => why(r)))
  }
  const greedy = await price(qLess.id, { store, env: product, plan: agreeing(1.5) })
  check('a pass that says 1.5 of the outline is taken off is held to 0.9: 55.6 sq ft, never zero or less', signalOf(greedy.quote, 'wall_area')?.value === 55.6, why(greedy, signalOf(greedy.quote, 'wall_area')))

  // =========================================================================
  section('A1 (a line charged less). Every pass starts together; one no longer needed is stopped')
  // =========================================================================
  {
    const LATE = 1500
    const run = await price(qLess.id, { store, env: product, plan: { passes: [{ wall_area: outline(5, 0.2) }, { wall_area: outline(5, 0.2) }, { wall_area: outline(9, 0) }], passDelaysMs: [0, 0, LATE] } })
    const passes = run.of('measure')
    const firstAnswer = Math.min(...passes.map((row) => row.answeredAt ?? Infinity))
    const stopped = passes.filter((row) => row.closedAt !== undefined && row.answeredAt === undefined)
    check('three passes are sent before the first is answered', passes.length === 3 && passes.every((row) => row.at < firstAnswer), why(run, passes.map((row) => [row.at, row.answeredAt])))
    check(`…the first two agree, so the third is stopped at once: closed by the worker, never answered, long before its ${LATE} ms`, stopped.length === 1 && stopped[0]!.closedAt! - stopped[0]!.at < LATE, passes.map((row) => [row.at, row.answeredAt, row.closedAt]))
    check(`…and the price is the two that agreed: ${LESS_SQFT} sq ft, 888.80`, signalOf(run.quote, 'wall_area')?.value === LESS_SQFT && totalOf(run.quote) === 888.8, why(run, totalOf(run.quote)))
  }

  // =========================================================================
  section('B. The senior review: only for a line charged less whose passes disagree')
  // =========================================================================
  const spread = { passes: [{ wall_area: outline(2, 0.2) }, { wall_area: outline(5, 0.2) }, { wall_area: outline(10, 0.2) }], senior: { wall_area: { finalValue: 420, lowValue: 410, highValue: 430 } } }
  const lessSpread = await price(qLess.id, { store, env: product, plan: spread })
  {
    const review = lessSpread.of('senior')
    const text = promptOf(review[0])
    check('a line charged less whose three passes disagree (outlines 2, 5 and 10 doors wide): ONE senior request, with the product\'s own setting', review.length === 1, why(lessSpread))
    check(`…it is told the setting: "CHARGED ON IT LESS: ${TAKEN_OFF}"`, text.includes(`This quantity is CHARGED ON IT LESS: ${TAKEN_OFF}.`), text.slice(0, 600))
    check('…and each pass\'s line shows the share it took off (20%)', (text.match(/20% of the outline taken off/g) ?? []).length === 3, text.slice(0, 900))
    check('…its answer is the size priced: 420 sq ft, 840', signalOf(lessSpread.quote, 'wall_area')?.value === 420 && totalOf(lessSpread.quote) === 840, why(lessSpread, { size: signalOf(lessSpread.quote, 'wall_area'), total: totalOf(lessSpread.quote) }))
  }
  const wholeSpread = await price(qWhole.id, { store, env: product, plan: spread })
  check('a line charged on the whole whose passes disagree the same way: no senior request; the median is priced (555.6 sq ft)', wholeSpread.of('measure').length === 3 && wholeSpread.of('senior').length === 0 && signalOf(wholeSpread.quote, 'wall_area')?.value === WHOLE_SQFT, why(wholeSpread, signalOf(wholeSpread.quote, 'wall_area')))
  const noneSpread = await price(qNone.id, { store, env: product, plan: spread })
  check('…nor for a line with no setting', noneSpread.of('measure').length === 3 && noneSpread.of('senior').length === 0, why(noneSpread))
  const dear = await price(qDear.id, { store, env: product, plan: agreeing(0.2) })
  check(`a line charged less whose passes agree, worth 2,500 or more (${LESS_SQFT} × 10 = 4,444): no senior request`, dear.of('measure').length === 3 && dear.of('senior').length === 0 && totalOf(dear.quote) === 4444, why(dear, totalOf(dear.quote)))
  const oneUsable = await price(qLess.id, { store, env: product, plan: { passes: [{ wall_area: outline(5, 0.2) }, 'error', { wall_area: null }], senior: { wall_area: { finalValue: 430, lowValue: 420, highValue: 440 } } } })
  check('a line charged less with only one usable pass: one senior request, and its answer is priced (430 sq ft)', oneUsable.of('senior').length === 1 && signalOf(oneUsable.quote, 'wall_area')?.value === 430, why(oneUsable, signalOf(oneUsable.quote, 'wall_area')))

  // =========================================================================
  section('B. The customer\'s confirm question says which size they are confirming')
  // =========================================================================
  {
    // passes that disagree, the review switched off: the size is in doubt and the customer is asked to confirm it
    const off = { SENIOR_REVIEW: 'off' }
    const askLess = await price(qLess.id, { store, env: off, plan: spread })
    const askWhole = await price(qWhole.id, { store, env: off, plan: spread })
    const askNone = await price(qNone.id, { store, env: off, plan: spread })
    const q = (r: Run) => questionsOf(r.quote).find((one) => one.targetSignalKey === 'wall_area')
    check(`a line charged less: "From your photos and details, we estimated wall area (less ${TAKEN_OFF}): ${LESS_SQFT}. Is that right?"`, q(askLess)?.question === `From your photos and details, we estimated wall area (less ${TAKEN_OFF}): ${LESS_SQFT}. Is that right?`, why(askLess, questionsOf(askLess.quote)))
    check(`a line charged on the whole: "…we estimated wall area (the whole of it, nothing taken off): ${WHOLE_SQFT}. Is that right?"`, q(askWhole)?.question === `From your photos and details, we estimated wall area (the whole of it, nothing taken off): ${WHOLE_SQFT}. Is that right?`, why(askWhole, questionsOf(askWhole.quote)))
    check(`a line with no setting is asked as before: "…we estimated wall area: ${WHOLE_SQFT}. Is that right?"`, q(askNone)?.question === `From your photos and details, we estimated wall area: ${WHOLE_SQFT}. Is that right?`, why(askNone, questionsOf(askNone.quote)))
  }

  // =========================================================================
  section('B. A kept photo stage is not reused once the line\'s setting has changed')
  // =========================================================================
  {
    const kept = await price(qWhole.id, { store, env: product, plan: { ...agreeing(0.2), busy: ['wording'] } })
    const lessLine = wallLine({ basis: 'less', less: TAKEN_OFF })
    const changed = await http('PATCH', `${app}/api/services/${whole.id}`, { headers: biz.cookie, body: { workSteps: [lessLine], pricingRules: { baseFee: 0, minimumCharge: 0, addons: [], multipliers: [], workSteps: [lessLine] } } })
    const again = await price(qWhole.id, { store, env: product, keep: true, plan: agreeing(0.2) })
    check('a delivery that ends "busy" keeps the photo stage on the quote', kept.quote.vision_stage_json !== null, why(kept))
    check('…the business changes the line to "less windows and doors"', changed.ok, changed.json ?? changed.text)
    check(`…and the next delivery measures again, told the new setting: ${LESS_SQFT} sq ft, not the ${WHOLE_SQFT} kept`, again.of('measure').length === 3 && again.of('measure').every((row) => promptOf(row).includes('CHARGED ON IT LESS')) && signalOf(again.quote, 'wall_area')?.value === LESS_SQFT, why(again, signalOf(again.quote, 'wall_area')))
  }

  // =========================================================================
  section('A2. The form uploads a photo once: no copy is made or sent')
  // =========================================================================
  {
    const [front] = await drawnFixtures(SCRATCH, ['ranch'])
    const file = path.join(SCRATCH, 'ranch.png')
    const bytes = readFileSync(file)
    const { browserDeps } = await import('../browser.mjs')
    const browser = await browserDeps().chromium.launch()
    try {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, reducedMotion: 'reduce' })
      await ctx.addInitScript('globalThis.__name = (f) => f')
      const page = await ctx.newPage()
      const puts: Array<{ path: string; size: number }> = []
      type Init = { body: { files?: Array<Record<string, unknown>> } | null; answer: { uploads?: Array<Record<string, unknown>> } | null }
      const init: Init = { body: null, answer: null }
      type Req = { url(): string; method(): string; postDataBuffer(): Buffer | null; postDataJSON(): unknown; response(): Promise<{ json(): Promise<unknown> } | null> }
      // storage is stood in for: every PUT is answered here and goes nowhere
      await page.route((url: URL) => !url.href.startsWith(app), async (route: { request(): Req; fulfill(o: { status: number; body: string }): Promise<void>; continue(): Promise<void> }) => {
        const req = route.request()
        if (req.method() === 'PUT') {
          puts.push({ path: decodeURIComponent(new URL(req.url()).pathname), size: req.postDataBuffer()?.length ?? 0 })
          await route.fulfill({ status: 200, body: '' })
        } else await route.continue()
      })
      page.on('requestfinished', async (req: Req) => {
        if (!req.url().includes('/api/public/uploads/init')) return
        init.body = req.postDataJSON() as Init['body']
        init.answer = (await (await req.response())?.json().catch(() => null)) as Init['answer']
      })
      await page.goto(`${app}/embed/${key}?serviceId=${less.id}`, { waitUntil: 'networkidle' })
      await toTheForm(page).catch(() => false)
      // fill the details and answers until the photo step shows
      const photos = page.locator('[data-testid=photo-input]')
      for (let step = 0; step < 6 && (await photos.count()) === 0; step++) {
        const name = page.getByLabel('Your name')
        if ((await name.count()) > 0 && (await name.isVisible())) {
          await name.fill('Ursula Uploadonce')
          await page.getByLabel('Email').fill('ursula.uploadonce@example.com')
          await page.getByLabel('Phone').fill('(555) 225-0202')
        }
        const next = page.getByRole('button', { name: 'Continue' })
        if ((await next.count()) === 0) break
        await next.first().click().catch(() => undefined)
        await sleep(800)
      }
      const reached = (await photos.count()) > 0
      if (reached) {
        await page.locator('[data-testid=photo-input]').setInputFiles(file)
        for (let i = 0; i < 40 && (!init.answer || puts.length === 0); i++) await sleep(500)
        await sleep(1500)
      }
      const files = init.body?.files ?? []
      const uploads = init.answer?.uploads ?? []
      const originals = puts.filter((put) => !put.path.endsWith('.small'))
      check(`(the form reached its photo step, for a photo of ${front ? '1,656' : '?'} px across)`, reached, reached)
      check('the form asks for ONE address for the photo, and offers no copy of it', files.length === 1 && !('vision' in (files[0] ?? {})), files)
      check('…the server hands out no address for a copy', uploads.length === 1 && !JSON.stringify(uploads).includes('vision'), uploads)
      check(`…and the photo goes up once, whole (${bytes.length} bytes), with nothing beside it but the small picture for the page`, originals.length === 1 && originals[0]!.size === bytes.length && puts.filter((put) => put.path.endsWith('.small')).length <= 1 && puts.length <= 2, puts)
      await ctx.close()
    } finally {
      await browser.close()
    }
  }
}

