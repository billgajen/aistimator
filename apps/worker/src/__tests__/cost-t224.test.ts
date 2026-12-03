/**
 * T-224: cost and speed of a quote, with no loss of quality (the worker's part).
 *
 * Each block holds one of the ticket's items to what it promises. Nothing here asks a model.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { AiUsageMeter, estimateCostUsd, getModelPrice, visionPhotoKey } from '@qolumns/shared'
import type { AiClient, GenerationOptions, ImageInput } from '../ai/client'
import { AiCallTimeoutError, withAiTimeout } from '../ai/timeouts'
import { adjudicateMeasurement, adjudicateMeasurements, adjudicationBatchTimeoutMs, measureQuantities, seniorReviewOn, SENIOR_REVIEW_DEFAULT, type MeasuredQuantity, type PassMeasurement } from '../ai/measurement'
import { hasActionableSignal } from '../ai/signal-recommendations'
import { implausibleAnswerHoldReason } from '../price-hold'
import { readVisionCheckpoint, visionFingerprint, VISION_CHECKPOINT_VERSION, type VisionCheckpoint } from '../vision-checkpoint'

const ROOT = path.resolve(__dirname, '../../../..')
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8')
const processor = read('apps/worker/src/quote-processor.ts')

const IMAGES: ImageInput[] = [{ mimeType: 'image/jpeg', base64: 'AAAA' }]
const TARGET = { signalKey: 'wall_area', description: 'Wall area to paint', unit: 'sqm' }
const pass = (value: number, key = 'wall_area'): PassMeasurement => ({ targetKey: key, feasible: true, directValue: value } as PassMeasurement)
const measured = (key: string, value: number): MeasuredQuantity => ({
  signalKey: key,
  value,
  confidence: 0.6,
  cov: 0.3,
  passesUsed: 2,
  evidence: 'Measured across 2 independent passes',
  rawPasses: [
    { value: value * 0.8, entry: pass(value * 0.8, key) },
    { value: value * 1.2, entry: pass(value * 1.2, key) },
  ],
  band: { low: value * 0.7, high: value * 1.3 },
  basis: 'measured',
})

/** A model that records every request and answers what the test says */
function recordingClient(answer: (prompt: string) => unknown) {
  const calls: Array<{ prompt: string; images: number; schema: Record<string, unknown>; system?: string; options?: GenerationOptions }> = []
  const client: AiClient = {
    route: { provider: 'gemini', model: 'test-model' },
    generateText: async () => '',
    generateWithImages: async () => '',
    generateWithSchema: async <T>() => ({}) as T,
    generateWithImagesAndSchema: async <T>(prompt: string, images: ImageInput[], schema: Record<string, unknown>, system?: string, options?: GenerationOptions) => {
      calls.push({ prompt, images: images.length, schema, system, options })
      return answer(prompt) as T
    },
  }
  return { client, calls }
}

describe('A9: a call past its cap is really stopped', () => {
  it('the call is handed a signal, and at the cap the signal fires', async () => {
    vi.useFakeTimers()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      let seen: AbortSignal | undefined
      const pending = withAiTimeout('wording', 5_000, (signal) => {
        seen = signal
        return new Promise<string>((_, reject) => signal.addEventListener('abort', () => reject(new Error('stopped'))))
      })
      const caught = pending.catch((e: unknown) => e)
      expect(seen?.aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(4_999)
      expect(seen?.aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(await caught).toBeInstanceOf(AiCallTimeoutError)
      expect(seen?.aborted).toBe(true)
    } finally {
      warn.mockRestore()
      vi.useRealTimers()
    }
  })

  it('a call that answers in time is not stopped, and no cap still hands a signal', async () => {
    let seen: AbortSignal | undefined
    expect(await withAiTimeout('checker', 1_000, async (signal) => ((seen = signal), 'ok'))).toBe('ok')
    expect(seen?.aborted).toBe(false)
    expect(await withAiTimeout('checker', 0, async (signal) => (signal.aborted ? 'stopped' : 'ok'))).toBe('ok')
  })

  it('the wording, the add-ons and the checker each pass the signal to their request', () => {
    expect(processor).toContain("withAiTimeout('wording', aiCallTimeoutMs('wording', env), (signal) => generateWording(textAi, wordingContext, { signal })))")
    expect(processor.split("withAiTimeout('addons', aiCallTimeoutMs('addons', env), (signal) =>").length - 1).toBe(2)
    expect(processor).toContain("withAiTimeout('checker', aiCallTimeoutMs('checker', env), (signal) => validateQuote(")
    // no capped call is left that ignores the signal
    expect(processor).not.toMatch(/withAiTimeout\([^)]*\), \(\) =>/)
    const wording = read('apps/worker/src/ai/wording.ts')
    // stopped at the cap: no second request is made
    expect(wording).toContain('if (options.signal?.aborted) throw error')
    expect(read('apps/worker/src/ai/quote-validator.ts')).toContain('options.signal ? { signal: options.signal } : undefined')
    expect(read('apps/worker/src/ai/busy.ts')).toContain('client.generateWithSchema<T>(prompt, schema, systemPrompt, options), options?.signal)')
  })
})

// T-225 (A1) took T-224's A4 back: two passes first and a third after them made a quote whose first
// two passes disagreed one pass slower. Every pass starts together again; T-224's abort is kept.
describe('A4, as changed by T-225 (A1): every pass starts together, and one no longer needed is stopped', () => {
  it('two that agree: the third was started beside them and is stopped, its request cancelled', async () => {
    const started: number[] = []
    let thirdStopped = false
    const out = await measureQuantities({
      gemini: null,
      images: IMAGES,
      targets: [TARGET],
      passes: 3,
      runPass: (i, signal) => {
        started.push(i)
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => resolve([pass([60, 62, 500][i]!)]), [5, 10, 300][i])
          signal?.addEventListener('abort', () => { if (i === 2) thirdStopped = true; clearTimeout(timer); reject(new Error('aborted')) })
        })
      },
    })
    expect(started).toEqual([0, 1, 2])
    expect(thirdStopped).toBe(true)
    expect(out[0]!.passesUsed).toBe(2)
    expect(out[0]!.value).toBe(61)
  })

  it('two that disagree: the third is already running beside them (no wait for it to start), and all three are used', async () => {
    const order: string[] = []
    const out = await measureQuantities({
      gemini: null,
      images: IMAGES,
      targets: [TARGET],
      passes: 3,
      runPass: async (i) => {
        order.push(`start ${i}`)
        await new Promise((r) => setTimeout(r, 5))
        order.push(`end ${i}`)
        return [pass([40, 80, 62][i]!)]
      },
    })
    expect(order.indexOf('start 2')).toBeLessThan(order.indexOf('end 0'))
    expect(order.indexOf('start 2')).toBeLessThan(order.indexOf('end 1'))
    expect(out[0]!.passesUsed).toBe(3)
    expect(out[0]!.value).toBe(62)
  })

  it('one fails, or sees nothing: the others are used', async () => {
    const started: number[] = []
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const out = await measureQuantities({ gemini: null, images: IMAGES, targets: [TARGET], passes: 3, runPass: async (i) => { started.push(i); if (i === 1) throw new Error('busy'); return [pass(60)] } })
      expect(started).toEqual([0, 1, 2])
      expect(out[0]!.passesUsed).toBe(2)
    } finally {
      error.mockRestore()
    }
    const unseen: number[] = []
    await measureQuantities({ gemini: null, images: IMAGES, targets: [TARGET], passes: 3, runPass: async (i) => (unseen.push(i), [{ ...pass(60), feasible: i !== 0 } as PassMeasurement]) })
    expect(unseen).toEqual([0, 1, 2])
  })

  it('a deployment set to one or two passes runs exactly those', async () => {
    for (const passes of [1, 2]) {
      const started: number[] = []
      await measureQuantities({ gemini: null, images: IMAGES, targets: [TARGET], passes, runPass: async (i) => (started.push(i), [pass(i === 0 ? 40 : 90)]) })
      expect(started).toHaveLength(passes)
    }
  })

  it('the request of a stopped pass is cancelled at the model: the signal reaches the client', () => {
    const text = read('apps/worker/src/ai/measurement.ts')
    expect(text).toContain('{ temperature: 0.7, maxOutputTokens: 16384, signal }')
    expect(text).toContain('for (const c of controllers) c.abort()')
  })
})

describe('A5: one senior review for every quantity that needs one', () => {
  const scope = ['Which sides: Front only']

  it('ONE quantity: the request is exactly the request it was before', async () => {
    const before = recordingClient(() => ({ finalValue: 70, lowValue: 60, highValue: 80, scopeResolution: 'front only' }))
    const after = recordingClient(() => ({ finalValue: 70, lowValue: 60, highValue: 80, scopeResolution: 'front only' }))
    const one = measured('wall_area', 60)
    const old = await adjudicateMeasurement({ adjudicator: before.client, images: IMAGES, target: TARGET, measured: one, customerScope: scope })
    const now = await adjudicateMeasurements({ adjudicator: after.client, images: IMAGES, items: [{ target: TARGET, measured: one }], customerScope: scope })
    expect(after.calls).toHaveLength(1)
    expect({ ...after.calls[0], options: { ...after.calls[0]!.options, signal: undefined } }).toEqual({ ...before.calls[0], options: { ...before.calls[0]!.options, signal: undefined } })
    expect(now.get('wall_area')).toEqual(old)
    expect(old?.basis).toBe('adjudicated')
  })

  it('TWO quantities: one request, the same photos once, the same instructions, one answer each', async () => {
    const single = recordingClient(() => ({ finalValue: 1, lowValue: 1, highValue: 1, scopeResolution: 'x' }))
    await adjudicateMeasurement({ adjudicator: single.client, images: IMAGES, target: TARGET, measured: measured('wall_area', 60) })
    const TRIM = { signalKey: 'trim_length', description: 'Trim to paint', unit: 'm' }
    const both = recordingClient(() => ({
      results: [
        { targetKey: 'trim_length', finalValue: 22, lowValue: 20, highValue: 24, scopeResolution: 'front trim' },
        { targetKey: 'wall_area', finalValue: 70, lowValue: 65, highValue: 75, scopeResolution: 'front only' },
        { targetKey: 'something_else', finalValue: 9, lowValue: 9, highValue: 9, scopeResolution: 'never asked about' },
      ],
    }))
    const out = await adjudicateMeasurements({ adjudicator: both.client, images: IMAGES, items: [{ target: TARGET, measured: measured('wall_area', 60) }, { target: TRIM, measured: measured('trim_length', 20) }], customerScope: scope })
    expect(both.calls).toHaveLength(1)
    expect(both.calls[0]!.images).toBe(IMAGES.length)
    // the senior's instructions are the ones a single review gets, word for word
    expect(both.calls[0]!.system).toBe(single.calls[0]!.system)
    for (const part of ['Target: "wall_area" (unit: sqm) — Wall area to paint', 'Target: "trim_length" (unit: m) — Trim to paint', 'Junior 1: 48 sqm', 'Junior 2: 24 m', "The customer's answers about this job (they define the scope):\n<<<CUSTOMER_TEXT", "\nWhich sides: Front only\nCUSTOMER_TEXT>>>"]) {
      expect(both.calls[0]!.prompt).toContain(part)
    }
    expect(out.get('wall_area')?.value).toBe(70)
    expect(out.get('trim_length')?.value).toBe(22)
    expect(out.get('wall_area')?.basis).toBe('adjudicated')
    expect([...out.keys()].sort()).toEqual(['trim_length', 'wall_area'])
  })

  it('an answer missing for one quantity, or unusable, keeps that quantity\'s pass median (null)', async () => {
    const some = recordingClient(() => ({ results: [{ targetKey: 'wall_area', finalValue: 0, lowValue: 0, highValue: 0, scopeResolution: 'cannot tell' }] }))
    const out = await adjudicateMeasurements({ adjudicator: some.client, images: IMAGES, items: [{ target: TARGET, measured: measured('wall_area', 60) }, { target: { ...TARGET, signalKey: 'b' }, measured: measured('b', 5) }] })
    expect(out.get('wall_area')).toBeNull()
    expect(out.get('b')).toBeNull()
  })

  it('a review of several that fails or runs past its cap keeps every median, and never throws', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const items = [{ target: TARGET, measured: measured('wall_area', 60) }, { target: { ...TARGET, signalKey: 'b' }, measured: measured('b', 5) }]
      const failed = await adjudicateMeasurements({ adjudicator: null, images: IMAGES, items })
      expect([...failed.values()]).toEqual([null, null])
      let stopped = false
      const slow = await adjudicateMeasurements({ adjudicator: null, images: IMAGES, items, timeoutMs: 10, runMany: (signal) => new Promise((_, reject) => signal.addEventListener('abort', () => ((stopped = true), reject(new Error('stopped'))))) })
      expect([...slow.values()]).toEqual([null, null])
      expect(stopped).toBe(true)
    } finally {
      error.mockRestore()
      warn.mockRestore()
    }
  })

  it('one review of several is given half as long again; a review of one keeps its cap', () => {
    expect(adjudicationBatchTimeoutMs(30_000, 1)).toBe(30_000)
    expect(adjudicationBatchTimeoutMs(30_000, 2)).toBe(45_000)
    expect(adjudicationBatchTimeoutMs(30_000, 5)).toBe(45_000)
    expect(adjudicationBatchTimeoutMs(0, 3)).toBe(0)
  })

  it('it is not called at all unless a deployment switches it on (the owner\'s decision)', () => {
    expect(SENIOR_REVIEW_DEFAULT).toBe(false)
    expect(seniorReviewOn({})).toBe(false)
    expect(seniorReviewOn({ SENIOR_REVIEW: 'off' })).toBe(false)
    expect(seniorReviewOn({ SENIOR_REVIEW: ' On ' })).toBe(true)
    expect(seniorReviewOn({ SENIOR_REVIEW: 'yes' })).toBe(false)
    // decided before anything is sent: a quantity that would have been reviewed keeps its passes' median
    // T-225 (B3): the switch is asked per quantity, with what its price line is charged on
    const asked = 'if (decision.shouldAdjudicate && !seniorReviewFor(env, targets.find((t) => t.signalKey === m.signalKey)?.chargedOn, decision.reason)) {'
    expect(processor).toContain(asked)
    expect(processor.indexOf(asked)).toBeLessThan(processor.indexOf('toAdjudicate.push({'))
  })

  it('the processor asks once, for all of them', () => {
    expect(processor.split('adjudicateMeasurements({').length - 1).toBe(1)
    expect(processor).not.toMatch(/adjudicateMeasurement\(\{/)
  })
})

describe('A6 and C5: nothing waits that does not have to', () => {
  const at = (text: string) => {
    const i = processor.indexOf(text)
    expect(i, text).toBeGreaterThan(-1)
    return i
  }
  it('cross-service detection, the learning context and the earlier-request count start before the photos are read', () => {
    const photos = at("fetchedImages = await timer.time('images'")
    expect(at("timer.time('cross_service', () => detectCrossServiceMentionsWithAI(")).toBeLessThan(photos)
    expect(at('const learningContextPromise')).toBeLessThan(photos)
    expect(at('const previousQuoteCountPromise')).toBeLessThan(photos)
    // …and each is read only where it is needed
    expect(at('const learningContext = await learningContextPromise')).toBeGreaterThan(photos)
    expect(at('const previousQuoteCount = await previousQuoteCountPromise')).toBeGreaterThan(photos)
    // the count decides nothing about the photos or the price
    expect(processor).toContain('triageClassify(triageInput, 0)')
  })

  it('other services the customer asked for are prepared side by side', () => {
    const start = at('const prepared = await Promise.all(')
    expect(processor.slice(start, start + 1200)).toContain('priceSection(supabase, env, { quoteId, serviceId: rec.serviceId })')
  })

  it('no recommendation is asked for when every unused signal says nothing was found', () => {
    const s = (value: string | number | boolean) => ({ key: 'k', value, source: 'vision' as const, evidence: '', confidence: 0.9 })
    expect(hasActionableSignal([s('none'), s('N/A'), s(' Not applicable ')])).toBe(false)
    expect(hasActionableSignal([s('none'), s('heavy')])).toBe(true)
    // a "false" can be the finding itself, and a number is a fact: the model is asked
    expect(hasActionableSignal([s(false)])).toBe(true)
    expect(hasActionableSignal([s(0)])).toBe(true)
    expect(hasActionableSignal([])).toBe(false)
  })

  it('the checker still reads the finished wording (it runs after it, on purpose)', () => {
    // A7 was not done as written: see Docs/CHANGELOG.md, T-224. The checker's CHECK 2 and CHECK 6 read the scope text and the notes.
    expect(at("content = await timer.time('wording'")).toBeLessThan(at("validationResult = await timer.time('validation'"))
    expect(read('apps/worker/src/ai/quote-validator.ts')).toContain('- Scope Text: "${quote.content.scopeSummary || \'\'}"')
  })

  it('D5: the customer email\'s brand is read only when a customer email goes', () => {
    expect(processor).toContain("const customerEmailGoes = Boolean(emailOn && quoteToken && quoteRequest.customer_email && (finalStatus !== 'pending_review' || shownEarly))")
  })
})

describe('A8: the photo stage is kept for a retry', () => {
  const parts = { assetIds: ['ast_1', 'ast_2'], serviceId: 'svc_1', measured: [{ signalKey: 'wall_area', unit: 'sqm' }], expectedSignalKeys: ['wall_area', 'storeys'], answers: [{ fieldId: 'storeys', value: 2 }] }
  const kept = (fingerprint: string): VisionCheckpoint => ({
    version: VISION_CHECKPOINT_VERSION,
    fingerprint,
    legacySignals: { confidence: 0.8, observations: [], warnings: [] } as unknown as VisionCheckpoint['legacySignals'],
    structuredSignals: { signals: [{ key: 'wall_area', value: 61, confidence: 0.8, source: 'vision', evidence: 'Measured' }] } as unknown as VisionCheckpoint['structuredSignals'],
    photoFailures: [],
    measurementCalibration: [{ signalKey: 'wall_area', factor: 1, confirmedExamples: 0 }],
    aiUsage: [{ task: 'extraction_pass', provider: 'gemini', model: 'gemini-3.8-flash', calls: 3, inputTokens: 9000, outputTokens: 3000, estimatedCostUsd: 0.018, totalMs: 30000 }],
    stages: { images: 300, signals: 9000, measurement: 15000 },
    measurementPassesMs: [9000, 15000],
    imagesRead: 2,
    savedAt: '2026-12-01T00:00:00.000Z',
  })

  it('the same work has the same fingerprint; any other work has another', () => {
    const print = visionFingerprint(parts)
    expect(visionFingerprint(structuredClone(parts))).toBe(print)
    for (const other of [
      { ...parts, assetIds: ['ast_2', 'ast_1'] },
      { ...parts, assetIds: ['ast_1'] },
      { ...parts, serviceId: 'svc_2' },
      { ...parts, measured: [{ signalKey: 'wall_area', unit: 'sqft' }] },
      { ...parts, expectedSignalKeys: ['wall_area'] },
      { ...parts, answers: [{ fieldId: 'storeys', value: 3 }] },
    ]) {
      expect(visionFingerprint(other)).not.toBe(print)
    }
  })

  it('a kept stage is used only by a run of the same work, and as a copy of its own', () => {
    const print = visionFingerprint(parts)
    const stored = JSON.parse(JSON.stringify(kept(print))) as unknown
    const back = readVisionCheckpoint(stored, print)
    expect(back?.structuredSignals?.signals[0]?.value).toBe(61)
    // the run may change what it was given without changing what is stored
    back!.structuredSignals!.signals[0]!.value = 999
    expect((stored as VisionCheckpoint).structuredSignals!.signals[0]!.value).toBe(61)
    expect(readVisionCheckpoint(stored, visionFingerprint({ ...parts, serviceId: 'svc_2' }))).toBeNull()
  })

  it('anything that is not a whole checkpoint of this version is ignored (the photos are read again)', () => {
    const print = visionFingerprint(parts)
    for (const bad of [null, undefined, 'text', [], {}, { ...kept(print), version: 2 }, { ...kept(print), legacySignals: null }, { ...kept(print), structuredSignals: { signals: 'no' } }, { ...kept(print), aiUsage: 'no' }]) {
      expect(readVisionCheckpoint(bad, print)).toBeNull()
    }
  })

  it('what the photo stage cost stays on the quote\'s record of a later run', () => {
    const meter = new AiUsageMeter()
    meter.seed(kept('x').aiUsage)
    meter.record('wording', { provider: 'gemini', model: 'gemini-3.8-flash' }, 3000, 300, 2500)
    meter.record('extraction_pass', { provider: 'gemini', model: 'gemini-3.8-flash' }, 1000, 100, 1000)
    const sum = meter.summary()
    expect(sum.calls).toBe(5)
    expect(sum.byTask.find((t) => t.task === 'extraction_pass')).toMatchObject({ calls: 4, inputTokens: 10000, outputTokens: 3100 })
  })

  it('the processor keeps a clean stage, reads none again, and removes it when the quote is stored', () => {
    expect(processor).toContain('if (visionPrint && !photoRead.failed && busy.exhaustedTasks.length === 0) {')
    expect(processor).toContain('} else if (keptVision) {')
    // never on a reprice, a preview or an added section
    expect(processor).toContain('!reprice && !options.preview && !section && gemini && imageAssets.length > 0')
    expect(processor.split('if (visionKept) await clearVisionCheckpoint(supabase, quoteId)').length - 1).toBe(2)
    // the quote's row is handed to the processor field by field: the kept stage must be one of the fields
    expect(processor).toContain('vision_stage_json: quote.vision_stage_json,')
    // a busy model on the photo stage itself is thrown before anything is kept
    expect(processor.indexOf('busy.throwIfExhausted()')).toBeLessThan(processor.indexOf('saveVisionCheckpoint(supabase, quoteId, {'))
  })
})

// T-225 (A2) removed T-224's A3: a second, 1,280 px copy of every photo, uploaded beside the original.
// It saved no model cost and was never read; it only made every customer upload each photo twice.
describe('A3, as removed by T-225 (A2): no vision copy is read, and there is no setting for one', () => {
  it('the photo stage sends every reader the customer\'s own photo, labels included', () => {
    const processor = read('apps/worker/src/quote-processor.ts')
    expect(processor).toContain("fetchedImages = await timer.time('images', () => fetchImages(imageAssets, env))")
    for (const gone of ['fetchPhotoSet', 'visionCopyReads', 'visionPhotoBytesOk', 'visionCopyType', 'photoSet.', 'visionCopiesRead']) expect(processor, gone).not.toContain(gone)
  })

  it('the worker has no setting for it', () => {
    expect(read('apps/worker/src/index.ts')).not.toContain('VISION_COPY')
    expect(read('apps/worker/wrangler.toml')).not.toContain('VISION_COPY')
  })

  it('only the key is left, for the clean-ups of the copies made on the one day they were uploaded', () => {
    expect(visionPhotoKey('t/a1.jpg')).toBe('t/a1.jpg.vision')
    const shared = read('packages/shared/src/vision-photo.ts')
    expect(shared.match(/^export /gm)).toHaveLength(1)
  })
})

describe('F1: the customer\'s own number is never cut to the usual range', () => {
  it('it is kept, and the quote waits for the business with the reason', () => {
    expect(processor).toContain("if (finding.action === 'clamped' && existing && (existing.source === 'form' || existing.basis === 'scanned' || existing.basis === 'confirmed')) {")
    const reason = implausibleAnswerHoldReason([{ stepName: 'Wall area', value: 400, min: 20, max: 150, unit: 'sqm' }])
    expect(reason).toBe('The customer gave 400 sqm for "Wall area" (usually 20 to 150). That is outside the usual range for this service. The estimate is priced from the customer\'s own answer and nothing was changed: please check it before it is sent.')
    expect(implausibleAnswerHoldReason([{ stepName: 'A', value: 2.25, min: 5, max: 9 }, { stepName: 'B', value: 90, min: 1, max: 10 }, { stepName: 'A', value: 2.25, min: 5, max: 9 }])).toContain('2.3 for "A" (usually 5 to 9) and 90 for "B" (usually 1 to 10)')
    expect(implausibleAnswerHoldReason([])).toBeNull()
    // held whatever the service's send setting is, and never while a question is still open
    expect(processor).toContain("if (implausibleAnswers.length > 0 && qualityGateResult?.action !== 'ask_clarification') {")
  })
})

describe('the price from 1 January', () => {
  it('the registry carries the announced change, and a cost worked out after it uses it', () => {
    const price = getModelPrice('gemini-3.8-flash')
    expect(price?.next).toEqual({ from: '2027-01-01', inputPerMTok: 1.5, outputPerMTok: 7.5 })
    const before = estimateCostUsd('gemini-3.8-flash', 1_000_000, 1_000_000, new Date('2026-12-31T23:59:59Z'))
    const after = estimateCostUsd('gemini-3.8-flash', 1_000_000, 1_000_000, new Date('2027-01-01T00:00:00Z'))
    expect(before).toBe(4.5)
    expect(after).toBe(9)
    // a model with no announced change costs the same on both days
    expect(estimateCostUsd('gemini-3.5-flash-lite', 1_000_000, 1_000_000, new Date('2027-01-01T00:00:00Z'))).toBe(estimateCostUsd('gemini-3.5-flash-lite', 1_000_000, 1_000_000, new Date('2026-12-01T00:00:00Z')))
  })
})
