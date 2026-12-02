// T-224, the "photos" section of verify-t224: everything about a quote whose price comes from the
// customer's photos. The worker's own pipeline runs in this process against the stand-in model and
// the stand-in storage (t224/stand-in.mts) and the local database. No model is asked.
//
// What it proves
//   A4  two measurement passes start together; a third is made only when those two do not agree,
//       one of them failed, or one saw nothing; and only after both were answered
//   A5  ONE senior review for every quantity that needs one: the single request, word for word as
//       it always was, for one quantity (passes that disagree, one usable pass, a line worth 2,500
//       or more); one request that begins "There are 2 targets to review" for two
//   A6  the request that reads the customer's note for other services is sent before any photo
//       request is answered, and what it finds still reaches the quote
//   C5  the business's learning context and the count of earlier requests are asked for beside
//       the photo work
//   A3  with VISION_COPY=on, reading, measuring and the senior review are sent a photo's
//       "<key>.vision" copy when it is a WebP or JPEG of at most 1,536 KB, the original otherwise;
//       label reading is always sent the originals; off: only originals, and no copy is asked for
//   A8  the photo stage's results are kept on the quote as soon as the stage ends cleanly; a later
//       delivery of the same job asks no model about photos and opens none; a stage in which a
//       photo step failed or the photo model was busy is not kept; other work reads them again
//   F1  a size the PHOTOS gave outside the usual range is still cut to it and asked about
//       (the customer's own number is in the "text" section)
import type { Harness, Row } from '../t201/harness.mts'
import { http } from '../lib.mjs'
import { resolveModelRoute } from '../../../packages/shared/src/ai-models'
import { VISION_COPY_READS_DEFAULT, VISION_PHOTO_MAX_BYTES } from '../../../packages/shared/src/vision-photo'
import { PASS_REASON, PHOTO_KINDS, WORDING, photoStore, price, why, type Run, type Seen } from './stand-in.mts'

type Json = Record<string, unknown>

// A price by an area only the photos measure, and a second service priced by two measured sizes
const WALLS = { id: 'walls', name: 'Wall painting', description: 'Prepare and paint the walls', costType: 'per_unit', defaultCost: 18, optional: false, unitLabel: 'sq ft', quantitySource: { type: 'ai_signal', signalKey: 'wall_area' } }
const TRIM = { id: 'trim', name: 'Skirting painting', description: 'Paint the skirting and the door frames', costType: 'per_unit', defaultCost: 6, optional: false, unitLabel: 'ft', quantitySource: { type: 'ai_signal', signalKey: 'trim_length' } }
const WALL_ABOUT = 'The area of the walls to paint'
const WALL_FACT = { signalKey: 'wall_area', type: 'number', unit: 'sqft', description: WALL_ABOUT, envelope: { absoluteMin: 20, absoluteMax: 500 } }
const TRIM_FACT = { signalKey: 'trim_length', type: 'number', unit: 'ft', description: 'The length of skirting and door frames to paint' }
// read from a label, and used by no price: it only makes the pipeline read labels
const FINISH_FACT = { signalKey: 'paint_finish', type: 'enum', possibleValues: ['Matt', 'Satin', 'Gloss'], description: 'The finish named on the old paint tin', identify: { readFrom: 'the label of the paint tin' } }
const GUTTERS = { id: 'clear', name: 'Gutter clearing', description: 'Clear the gutters of one house', costType: 'fixed', defaultCost: 90, optional: false }

const NOTE = 'Paint the walls of the front room. Please also clear out my gutters.'
const ALSO_WORDS = 'clear out my gutters'
const NOTE_TWO = 'Paint the walls and the skirting of the back bedroom.'

const service = (name: string, description: string, steps: Json[], facts: Json[]): Json => ({
  name,
  description,
  scopeIncludes: ['Two coats'],
  scopeExcludes: ['Ceilings'],
  defaultAssumptions: ['Walls are sound'],
  autoSend: true,
  mediaConfig: { minPhotos: 1, maxPhotos: 8, photoGuidance: 'A photo of each wall', requiredAngles: [] },
  workSteps: steps,
  expectedSignals: facts,
  suggestedFields: [{ fieldId: 'colour', label: 'Which colour?', type: 'text', required: false, infoOnly: true }],
  pricingRules: { baseFee: 0, minimumCharge: 0, addons: [], multipliers: [], workSteps: steps },
})

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0])
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x24, 0x08, 0x00, 0x00]), Buffer.from('WEBP')])
/** Bytes that start as a picture of that kind does, and are different for every name */
const picture = (start: Buffer, name: string, size = 2400) => Buffer.concat([start, Buffer.alloc(size, `t224 ${name} `)])

const sorted = (list: string[]) => [...list].sort()
const same = (a: string[], b: string[]) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b))
const totalOf = (row: Row) => Number((row.pricing_json as { total?: number } | null)?.total)
const signalOf = (row: Row, key: string) => ((row.signals_json as { signals?: Array<{ key: string; value: unknown; basis?: string; source?: string }> } | null)?.signals ?? []).find((s) => s.key === key)
const traceOf = (row: Row) => (row.pricing_trace_json ?? {}) as { photoStageReused?: boolean; visionCopy?: string; aiUsage?: { byTask?: Array<{ task: string; calls: number }> } }
const reasonOf = (row: Row) => String((row.quality_gate_json as { reason?: string } | null)?.reason ?? '')
const isBusy = (error: unknown): error is Error & { task?: string } => error instanceof Error && error.name === 'AiBusyError'
/** The prompt as the worker wrote it, without the note about the answer's shape that the client adds */
const asked = (row: Seen | undefined) => (row?.prompt ?? '').split('\n\nRespond with a single JSON object only')[0] ?? ''
/** One senior review of ONE quantity, as that request has always read (apps/worker/src/ai/measurement.ts, T-119) */
const singleReview = (key: string, unit: string, about: string, values: number[], note: string) =>
  `Target: "${key}" (unit: ${unit}) — ${about}\n\nJunior takeoffs to review:\n${values.map((value, i) => `Junior ${i + 1}: ${value} ${unit} (direct estimate) — "${PASS_REASON}"`).join('\n')}\n\nThe customer's answers about this job (they define the scope):\n- Customer's description: "${note}"\n\nRe-examine the photos, resolve the scope, and produce your final measurement.`

export async function run(h: Harness): Promise<void> {
  const { check, section, rows, app } = h
  const store = photoStore()
  const biz = await h.business('t224m')
  // more runs of one quote than a plan with no card counts: the business is given a plan
  await h.sb.insert('subscriptions', { tenant_id: biz.tenantId, plan_id: 'plan_us_pro', status: 'active', stripe_customer_id: null, stripe_subscription_id: null })
  const key = await h.siteKey(biz)

  const create = async (body: Json) => {
    const made = await http('POST', `${app}/api/services`, { headers: biz.cookie, body })
    const id = String((made.json as { service?: { id?: string } } | null)?.service?.id ?? '')
    const row = id ? ((await rows('services', `id=eq.${id}&select=active,media_config`))[0] ?? {}) : {}
    return { id, made, live: made.ok && row.active === true, minPhotos: (row.media_config as { minPhotos?: number } | null)?.minPhotos }
  }
  /** A photo of the business's own, not yet on any request: its row, and its bytes in the stand-in storage */
  const photo = async (name: string) => {
    const r2Key = `${biz.tenantId}/t224-${h.shortId()}-${name}.jpg`
    const bytes = picture(JPEG, name)
    const row = await h.sb.insert('assets', { tenant_id: biz.tenantId, type: 'image', file_name: `${name}.jpg`, content_type: 'image/jpeg', size_bytes: bytes.length, r2_key: r2Key })
    store.put(r2Key, name, bytes)
    return { id: String(row.id), key: r2Key, name }
  }
  const request = async (customer: string, serviceId: string, note: string, photos: Array<{ id: string }>) => {
    const sent = await http('POST', `${app}/api/public/quotes`, {
      body: {
        tenantKey: key,
        serviceId,
        customer: { name: customer, email: `${customer.toLowerCase().replace(/[^a-z]+/g, '.')}@example.com`, phone: '(555) 224-0101' },
        job: { postcodeOrZip: '63021', answers: [{ fieldId: '_project_description', value: note }] },
        assetIds: photos.map((p) => p.id),
        source: { type: 'widget' },
      },
      timeoutMs: 150_000,
    })
    const id = String((sent.json as { quoteId?: string } | null)?.quoteId ?? '')
    // the checks' own worker asks no model: it prices what it can and stops
    const first = id ? await h.waitForQuote(id, (row) => !['queued', 'generating'].includes(String(row.status))) : {}
    return { id, sent, first }
  }

  // =========================================================================
  section('The fixtures: two services priced from photos, a second kind of service, three requests with photos')
  // =========================================================================
  const one = await create(service('Wall painting', 'Painting of walls, priced by their area.', [WALLS], [WALL_FACT, FINISH_FACT]))
  const two = await create(service('Walls and skirting', 'Painting of walls and skirting, priced by area and by length.', [WALLS, TRIM], [WALL_FACT, TRIM_FACT]))
  const gutters = await create({
    name: 'Gutter clearing', description: 'Clearing leaves and moss from the gutters of a house, at one price.', autoSend: true,
    mediaConfig: { minPhotos: 0, maxPhotos: 4, photoGuidance: null, requiredAngles: [] },
    workSteps: [GUTTERS], expectedSignals: [], suggestedFields: [],
    pricingRules: { baseFee: 0, minimumCharge: 0, addons: [], multipliers: [], workSteps: [GUTTERS] },
  })
  check('a service priced from one measured size is created live, asking for a photo', one.live && one.minPhotos === 1, one.made.json)
  check('…and one priced from two measured sizes, and a fixed-price service beside them', two.live && gutters.live, [two.made.json, gutters.made.json])

  const front = await photo('front')
  const side = await photo('side')
  const q1 = await request('Mara Frontroom', one.id, NOTE, [front, side])
  check('a request with two photos is accepted', q1.sent.ok && !!q1.id, q1.sent.json)
  check('…and carries them (with no model to measure, the checks\' own worker holds it: the size "could not be measured from the photos")', q1.first.status === 'pending_review' && /could not be measured from the photos/.test(reasonOf(q1.first)), { status: q1.first.status, reason: reasonOf(q1.first) })
  const q2 = await request('Bram Backbedroom', two.id, NOTE_TWO, [await photo('bedroom-a'), await photo('bedroom-b')])
  check('a request for the two-size service is accepted', q2.sent.ok && !!q2.id, q2.sent.json)

  // five photos; four have something stored where a vision copy would be
  const p = [await photo('p1'), await photo('p2'), await photo('p3'), await photo('p4'), await photo('p5')]
  store.put(`${p[0]!.key}.vision`, 'p1.vision', picture(WEBP, 'p1 copy', 900))
  store.put(`${p[1]!.key}.vision`, 'p2.vision', picture(JPEG, 'p2 copy', 900))
  store.put(`${p[2]!.key}.vision`, 'p3.vision', Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg">${'t224 not a picture '.repeat(40)}</svg>`))
  store.put(`${p[3]!.key}.vision`, 'p4.vision', picture(JPEG, 'p4 copy', VISION_PHOTO_MAX_BYTES + 1 - JPEG.length))
  const q3 = await request('Iris Fiverooms', one.id, 'Paint the walls of the hall, as the five photos show.', p)
  check('a request with five photos is accepted', q3.sent.ok && !!q3.id, q3.sent.json)
  if (!q1.id || !q2.id || !q3.id) throw new Error('a fixture request was not accepted: nothing below can run')

  const photoRows = (run: Run) => run.of(...PHOTO_KINDS)
  const firstPhotoAnswer = (run: Run) => Math.min(...photoRows(run).map((row) => row.answeredAt ?? Infinity))
  const SENIOR_MODEL = resolveModelRoute('adjudication').model

  // =========================================================================
  section('A4. Two measurement passes first; a third only when they do not settle it')
  // =========================================================================
  const agree = await price(q1.id, {
    store,
    plan: { passes: [{ wall_area: 60 }, { wall_area: 62 }], alsoAsked: [{ serviceId: gutters.id, serviceName: 'Gutter clearing', confidence: 0.95, matchedPhrase: ALSO_WORDS, reason: 'The customer asks for the gutters to be cleared.' }] },
  })
  {
    const passes = agree.of('measure')
    check('two passes that agree (60 and 62 sq ft): two measurement requests are made, and no third', passes.length === 2, why(agree))
    check('…the two start together: the second is sent before the first is answered', passes.length === 2 && passes[1]!.at < (passes[0]!.answeredAt ?? 0), passes.map((row) => [row.at, row.answeredAt]))
    check('…each is sent both photos', passes.every((row) => same(row.images, ['front', 'side'])), passes.map((row) => row.images))
    check('…the size is their median, 61 sq ft, and the price is the line\'s rate times it: 61 × 18 = 1,098', signalOf(agree.quote, 'wall_area')?.value === 61 && totalOf(agree.quote) === 1098, { size: signalOf(agree.quote, 'wall_area'), total: totalOf(agree.quote) })
    check('…no senior review is asked for (the passes agree, and the line is worth less than 2,500)', agree.of('senior').length === 0)
    check('…and the quote is sent, worded by the model', agree.quote.status === 'sent' && (agree.quote.content_json as { scopeSummary?: string } | null)?.scopeSummary === WORDING, why(agree))
  }

  const disagree = await price(q1.id, { store, plan: { passes: [{ wall_area: 40 }, { wall_area: 80 }, { wall_area: 62 }], senior: { wall_area: { finalValue: 64, lowValue: 63, highValue: 65 } } } })
  {
    const passes = disagree.of('measure')
    check('two passes that disagree (40 and 80 sq ft): a third is made', passes.length === 3, why(disagree))
    check('…and only after both were answered (it used to start beside them, and was paid for even when they agreed)', passes.length === 3 && passes[2]!.at >= Math.max(passes[0]!.answeredAt ?? Infinity, passes[1]!.answeredAt ?? Infinity), passes.map((row) => [row.at, row.answeredAt]))
  }

  const failed = await price(q1.id, { store, plan: { passes: [{ wall_area: 60 }, 'error', { wall_area: null }], senior: { wall_area: { finalValue: 60, lowValue: 59, highValue: 61 } } } })
  check('one of the two passes fails: a third is made', failed.of('measure').length === 3 && failed.of('measure')[1]?.status === 500, why(failed, failed.of('measure').map((row) => row.status)))

  const unseen = await price(q1.id, { store, plan: { passes: [{ wall_area: 60 }, { wall_area: null }, { wall_area: 61 }] } })
  check('one of the two sees nothing: a third is made, and the two that saw it are used (60 and 61: 60.5 sq ft, 1,089)', unseen.of('measure').length === 3 && signalOf(unseen.quote, 'wall_area')?.value === 60.5 && totalOf(unseen.quote) === 1089, why(unseen, { size: signalOf(unseen.quote, 'wall_area'), total: totalOf(unseen.quote) }))
  check('…and two usable passes that agree need no senior review', unseen.of('senior').length === 0)

  // =========================================================================
  section('A5. One senior review for every quantity that needs one')
  // =========================================================================
  {
    const review = disagree.of('senior')
    const text = asked(review[0])
    check('ONE quantity whose passes disagree: one senior request, to the senior model', review.length === 1 && review[0]!.model === SENIOR_MODEL, why(disagree, review.map((row) => row.model)))
    check(
      '…and it is the request a review of one quantity has always been, word for word',
      text === singleReview('wall_area', 'sqft', WALL_ABOUT, [40, 80, 62], NOTE) || text === singleReview('wall_area', 'sqft', WALL_ABOUT, [80, 40, 62], NOTE),
      text
    )
    check('…with the photos in it once', review.length === 1 && same(review[0]!.images, ['front', 'side']), review[0]?.images)
    check('…its answer is the size that is priced: 64 sq ft, 64 × 18 = 1,152', signalOf(disagree.quote, 'wall_area')?.value === 64 && signalOf(disagree.quote, 'wall_area')?.basis === 'adjudicated' && totalOf(disagree.quote) === 1152, { size: signalOf(disagree.quote, 'wall_area'), total: totalOf(disagree.quote) })
    check('only one pass was usable: one senior request, the single one', failed.of('senior').length === 1 && asked(failed.of('senior')[0]).startsWith('Target: "wall_area" (unit: sqft)') && totalOf(failed.quote) === 1080, why(failed, asked(failed.of('senior')[0]).slice(0, 160)))
  }

  const stakes = await price(q1.id, { store, plan: { passes: [{ wall_area: 150 }, { wall_area: 152 }], senior: { wall_area: { finalValue: 151, lowValue: 150, highValue: 152 } } } })
  check('two passes that agree on a line worth 2,500 or more (151 sq ft × 18 = 2,718): two passes, and one senior review', stakes.of('measure').length === 2 && stakes.of('senior').length === 1 && totalOf(stakes.quote) === 2718, why(stakes, totalOf(stakes.quote)))

  const both = await price(q2.id, {
    store,
    plan: {
      passes: [{ wall_area: 40, trim_length: 20 }, { wall_area: 80, trim_length: 40 }, { wall_area: 62, trim_length: 30 }],
      senior: { wall_area: { finalValue: 64, lowValue: 63, highValue: 65 }, trim_length: { finalValue: 31, lowValue: 30, highValue: 32 } },
    },
  })
  {
    const review = both.of('senior')
    const text = asked(review[0])
    check('TWO quantities that both need a review: ONE senior request (there used to be one each, the photos sent twice)', review.length === 1, why(both))
    check('…it begins "There are 2 targets to review" and names both, each with its own passes', text.startsWith('There are 2 targets to review, each with its own junior takeoffs.') && text.includes('Target: "wall_area" (unit: sqft)') && text.includes('Target: "trim_length" (unit: ft)') && text.includes('Junior 3: 62 sqft') && text.includes('Junior 3: 30 ft'), text.slice(0, 600))
    check('…it ends by asking for one entry per target, and carries the customer\'s own words', text.endsWith('Return one entry per target, with its targetKey exactly as written above.') && text.includes(`- Customer's description: "${NOTE_TWO}"`), text.slice(-400))
    check('…the photos are in it once', review.length === 1 && same(review[0]!.images, ['bedroom-a', 'bedroom-b']), review[0]?.images)
    check('…and each quantity takes its own answer: 64 sq ft and 31 ft, 64 × 18 + 31 × 6 = 1,338', signalOf(both.quote, 'wall_area')?.value === 64 && signalOf(both.quote, 'trim_length')?.value === 31 && totalOf(both.quote) === 1338, { wall: signalOf(both.quote, 'wall_area'), trim: signalOf(both.quote, 'trim_length'), total: totalOf(both.quote) })
  }

  const oneOfTwo = await price(q2.id, {
    store,
    plan: { passes: [{ wall_area: 60, trim_length: 20 }, { wall_area: 62, trim_length: 40 }, { wall_area: 61, trim_length: 30 }], senior: { trim_length: { finalValue: 31, lowValue: 30, highValue: 32 } } },
  })
  {
    const review = oneOfTwo.of('senior')
    const text = asked(review[0])
    check('of two quantities only one needs a review: one request, the single one, for that quantity alone', review.length === 1 && text.startsWith('Target: "trim_length" (unit: ft)') && !text.includes('wall_area') && !text.includes('targets to review'), why(oneOfTwo, text.slice(0, 200)))
    check('…the other keeps the median of its passes: 61 sq ft and 31 ft, 61 × 18 + 31 × 6 = 1,284', signalOf(oneOfTwo.quote, 'wall_area')?.value === 61 && signalOf(oneOfTwo.quote, 'trim_length')?.value === 31 && totalOf(oneOfTwo.quote) === 1284, { wall: signalOf(oneOfTwo.quote, 'wall_area'), trim: signalOf(oneOfTwo.quote, 'trim_length'), total: totalOf(oneOfTwo.quote) })
  }

  // =========================================================================
  section('The senior review is not called unless it is switched on (the owner\'s decision)')
  // =========================================================================
  {
    // the same three cases as above (passes that disagree, a line worth 2,500 or more, two quantities), as the product is set by default
    const off = { SENIOR_REVIEW: undefined }
    const quiet = await price(q1.id, { store, env: off, plan: { passes: [{ wall_area: 40 }, { wall_area: 80 }, { wall_area: 62 }], senior: { wall_area: { finalValue: 64, lowValue: 63, highValue: 65 } } } })
    check('passes that disagree, with the product\'s own setting: three passes and NO senior request', quiet.of('measure').length === 3 && quiet.of('senior').length === 0, why(quiet))
    check('…the size priced is the passes\' median, 62 sq ft (62 × 18 = 1,116), marked as measured, not reviewed', signalOf(quiet.quote, 'wall_area')?.value === 62 && signalOf(quiet.quote, 'wall_area')?.basis !== 'adjudicated' && totalOf(quiet.quote) === 1116, { size: signalOf(quiet.quote, 'wall_area'), total: totalOf(quiet.quote) })
    const large = await price(q1.id, { store, env: off, plan: { passes: [{ wall_area: 150 }, { wall_area: 152 }], senior: { wall_area: { finalValue: 151, lowValue: 150, highValue: 152 } } } })
    check('a line worth 2,500 or more: two passes, no senior request, priced at their median (151 × 18 = 2,718)', large.of('measure').length === 2 && large.of('senior').length === 0 && totalOf(large.quote) === 2718, why(large, totalOf(large.quote)))
    const two = await price(q2.id, { store, env: off, plan: { passes: [{ wall_area: 40, trim_length: 20 }, { wall_area: 80, trim_length: 40 }, { wall_area: 62, trim_length: 30 }] } })
    check('two quantities whose passes disagree: no senior request, each priced at its median (62 × 18 + 30 × 6 = 1,296)', two.of('senior').length === 0 && totalOf(two.quote) === 1296, why(two, totalOf(two.quote)))
    check('…and nothing was sent to the senior model in any of the three', [...quiet.seen, ...large.seen, ...two.seen].every((row) => row.model !== SENIOR_MODEL), [...quiet.seen, ...large.seen, ...two.seen].map((row) => row.model))
  }

  // =========================================================================
  section('A6 and C5. Nothing waits that does not have to (the first run above)')
  // =========================================================================
  {
    const note = agree.of('cross_service')
    const before = firstPhotoAnswer(agree)
    check('the customer\'s note is read for other services once, with the business\'s other services in the request', note.length === 1 && note[0]!.prompt.includes(NOTE) && note[0]!.prompt.includes('Gutter clearing'), why(agree))
    check('…and that request is sent before any photo request is answered (it used to be sent after the price was worked out)', note.length === 1 && note[0]!.at < before, { noteAt: note[0]?.at, firstPhotoAnswer: before })
    const offered = ((agree.quote.content_json as { alsoAsked?: Array<{ serviceId?: string | null; state?: string; words?: string }> } | null)?.alsoAsked ?? []).find((card) => card.serviceId === gutters.id)
    check('…what it found still reaches the quote: the other service is offered on it, in the customer\'s words', offered?.state === 'offered' && offered.words === ALSO_WORDS, (agree.quote.content_json as { alsoAsked?: unknown } | null)?.alsoAsked ?? why(agree))
    const learning = agree.tables.find((t) => t.table === 'tenant_learning_context')
    const earlier = agree.tables.find((t) => t.table === 'quote_requests')
    check('the business\'s learning context is asked for beside the photo work (it used to be asked for after it)', !!learning && learning.at < before, { learningAt: learning?.at, firstPhotoAnswer: before })
    check('…and so is the count of the customer\'s earlier requests, which is still written down with the quote', !!earlier && earlier.at < before && Number((agree.quote.triage_json as { previousQuoteCount?: number } | null)?.previousQuoteCount) >= 1, { earlierAt: earlier?.at, triage: agree.quote.triage_json })
  }

  // =========================================================================
  section('A3. The vision copy of a photo')
  // =========================================================================
  const reading = ['p1.vision', 'p2.vision', 'p3', 'p4', 'p5']
  const originals = ['p1', 'p2', 'p3', 'p4', 'p5']
  const reviewed = { passes: [{ wall_area: 40 }, { wall_area: 80 }, { wall_area: 62 }], senior: { wall_area: { finalValue: 64, lowValue: 63, highValue: 65 } } }
  const on = await price(q3.id, { store, env: { VISION_COPY: 'on' }, plan: reviewed })
  {
    const typeOf = (name: string) => {
      const row = on.of('signals')[0]
      return row ? row.mimes[row.images.indexOf(name)] : undefined
    }
    check('switched on: the request that reads the photos is sent the two usable copies and three originals', on.of('signals').length >= 1 && on.of('signals').every((row) => same(row.images, reading)), why(on, on.of('signals').map((row) => row.images)))
    check('…so is every measurement pass', on.of('measure').length === 3 && on.of('measure').every((row) => same(row.images, reading)), on.of('measure').map((row) => row.images))
    check('…and the senior review', on.of('senior').length === 1 && same(on.of('senior')[0]!.images, reading), on.of('senior').map((row) => row.images))
    check('…a copy is sent as what its first bytes say it is: WebP, and JPEG', typeOf('p1.vision') === 'image/webp' && typeOf('p2.vision') === 'image/jpeg', on.of('signals')[0]?.mimes)
    check('…a copy that is not a picture, and one of 1,536 KB and a byte, are never sent: their originals are', !photoRows(on).some((row) => row.images.includes('p3.vision') || row.images.includes('p4.vision')) && on.storageAsked.includes(`${p[2]!.key}.vision`) && on.storageAsked.includes(`${p[3]!.key}.vision`))
    check('label reading is ALWAYS sent the originals', on.of('label').length === 1 && same(on.of('label')[0]!.images, originals), on.of('label').map((row) => row.images))
    check('the quote records how its photos were read: "2 of 5 photos read from the vision copy"', traceOf(on.quote).visionCopy === '2 of 5 photos read from the vision copy', why(on, traceOf(on.quote).visionCopy))
  }
  const off = await price(q3.id, { store, env: { VISION_COPY: 'off' }, plan: reviewed })
  check('switched off: every request about the photos is sent the originals', photoRows(off).length >= 6 && photoRows(off).every((row) => same(row.images, originals)), why(off, photoRows(off).map((row) => [row.kind, row.images])))
  check('…no copy is even asked of storage, and the quote records nothing about copies', off.storageAsked.length > 0 && !off.storageAsked.some((storageKey) => storageKey.endsWith('.vision')) && traceOf(off.quote).visionCopy === undefined, { asked: off.storageAsked.length, visionCopy: traceOf(off.quote).visionCopy })
  check('…and the price is the same either way (64 × 18 = 1,152)', totalOf(on.quote) === 1152 && totalOf(off.quote) === 1152, [totalOf(on.quote), totalOf(off.quote)])
  console.log(`   with no VISION_COPY setting this build ${VISION_COPY_READS_DEFAULT ? 'reads the copy' : 'reads the originals'} (VISION_COPY_READS_DEFAULT, packages/shared/src/vision-photo.ts)`)

  // =========================================================================
  section('A8. The photo stage is kept for a later delivery of the same job')
  // =========================================================================
  const quiet = [{ wall_area: 60 }, { wall_area: 62 }]
  const usage = (row: Row, task: string) => traceOf(row).aiUsage?.byTask?.find((entry) => entry.task === task)?.calls
  type Kept = { version?: number; fingerprint?: string; imagesRead?: number; structuredSignals?: { signals?: Array<{ key: string; value: unknown }> }; aiUsage?: Array<{ task: string; calls: number }> }
  const first = await price(q1.id, { store, plan: { passes: quiet, busy: ['wording'] } })
  {
    const kept = first.quote.vision_stage_json as Kept | null
    check('a delivery whose wording finds the model busy on every try ends "busy" (the queue puts such a job back)', isBusy(first.error) && first.error.task === 'wording' && first.of('wording').length === 4, why(first, first.of('wording').length))
    check('…nothing of the price was stored: the quote is still being priced', first.quote.status === 'generating' && first.quote.pricing_trace_json === null, { status: first.quote.status })
    check(
      '…but what the photo stage produced is on the quote: the measured 61 sq ft, the two photos read, and the stage\'s three calls of the photo model',
      kept?.version === 1 && typeof kept.fingerprint === 'string' && kept.imagesRead === 2 && kept.structuredSignals?.signals?.find((s) => s.key === 'wall_area')?.value === 61 && kept.aiUsage?.find((entry) => entry.task === 'extraction_pass')?.calls === 3,
      kept ? { version: kept.version, imagesRead: kept.imagesRead, signals: kept.structuredSignals?.signals, aiUsage: kept.aiUsage } : why(first, 'vision_stage_json is empty')
    )
  }
  const second = await price(q1.id, { store, keep: true, plan: { passes: quiet } })
  check('delivered again: NO request about the photos is made', photoRows(second).length === 0, why(second))
  check('…and no photo is opened', second.storageAsked.length === 0, second.storageAsked)
  check('…the quote is priced from the kept results (61 × 18 = 1,098) and sent, worded by the model this time', totalOf(second.quote) === 1098 && second.quote.status === 'sent' && (second.quote.content_json as { scopeSummary?: string } | null)?.scopeSummary === WORDING, why(second, totalOf(second.quote)))
  check('…its record says so (photoStageReused), and still counts what the photo stage cost: 3 calls of the photo model, 1 of the label reader', traceOf(second.quote).photoStageReused === true && usage(second.quote, 'extraction_pass') === 3 && usage(second.quote, 'identification') === 1, traceOf(second.quote).aiUsage?.byTask ?? why(second))
  check('…and the kept results are removed once the quote is stored', second.quote.vision_stage_json === null, second.quote.vision_stage_json)

  const unread = await price(q1.id, { store, plan: { passes: quiet, fail: ['label'], busy: ['wording'] } })
  check('a stage in which a photo step failed (the label could not be read) is NOT kept', isBusy(unread.error) && unread.of('label').length === 1 && unread.quote.vision_stage_json === null, why(unread, unread.quote.vision_stage_json))
  const photoBusy = await price(q1.id, { store, plan: { passes: quiet, busy: ['signals'] } })
  check('a stage in which the photo model was busy is NOT kept (and the delivery ends "busy")', isBusy(photoBusy.error) && photoBusy.error.task === 'extraction_pass' && photoBusy.quote.vision_stage_json === null, why(photoBusy, photoBusy.quote.vision_stage_json))

  // the same photos for OTHER work: the customer's answers changed between the two deliveries
  const keptAgain = await price(q1.id, { store, plan: { passes: quiet, busy: ['wording'] } })
  const requestId = String(keptAgain.quote.quote_request_id ?? '')
  const answersBefore = (await rows('quote_requests', `id=eq.${requestId}&select=job_answers`))[0]?.job_answers as Array<{ fieldId: string; value: unknown }> | undefined
  h.expectOk('change the answers', await h.patch('quote_requests', `id=eq.${requestId}`, { job_answers: [...(answersBefore ?? []), { fieldId: 'colour', value: 'Off white' }] }))
  const otherWork = await price(q1.id, { store, keep: true, plan: { passes: quiet } })
  check('a delivery of OTHER work (the customer\'s answers changed) does not use what was kept: the photos are read again', keptAgain.quote.vision_stage_json !== null && photoRows(otherWork).length >= 4 && traceOf(otherWork.quote).photoStageReused === undefined && otherWork.quote.status === 'sent', why(otherWork, { kept: keptAgain.quote.vision_stage_json !== null, reused: traceOf(otherWork.quote).photoStageReused }))
  h.expectOk('put the answers back', await h.patch('quote_requests', `id=eq.${requestId}`, { job_answers: answersBefore ?? [] }))

  // =========================================================================
  section('F1 (photos). A size the PHOTOS gave outside the usual range is still cut to it, and asked about')
  // =========================================================================
  const tooBig = await price(q1.id, { store, plan: { passes: [{ wall_area: 900 }, { wall_area: 910 }], senior: { wall_area: { finalValue: 905, lowValue: 900, highValue: 910 } } } })
  {
    const size = signalOf(tooBig.quote, 'wall_area')
    const questions = (tooBig.quote.clarification_questions_json as Array<{ targetSignalKey?: string }> | null) ?? []
    check('the photos gave 905 sq ft for a line whose usual range is 20 to 500: the size is cut to 500, as before', size?.value === 500 && size.basis === 'envelope', why(tooBig, size))
    check('…the customer is asked for the size, as before', tooBig.quote.status === 'awaiting_clarification' && questions.some((q) => q.targetSignalKey === 'wall_area'), why(tooBig, questions))
    check('…and the quote is not held with "outside the usual range" (that sentence is for the customer\'s own number)', !/outside the usual range/.test(reasonOf(tooBig.quote)), reasonOf(tooBig.quote))
  }
}
