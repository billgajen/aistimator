/**
 * T-225 (A3 "no silent defaults", and D2 for the web app's model calls).
 *
 * What is pinned, with the model mocked (no model is asked here):
 *   1. one retry, once, and inside the task's old limit (lib/ai/ask.ts);
 *   2. service match: a final failure holds the request with the reason and is never a guessed
 *      service, a guessed "it matches", a general inquiry or a refusal;
 *   3. WhatsApp intent: a failed read never ends in silence (a log line and an alert), and still
 *      writes nothing to the customer;
 *   4. the chat form and the streamed answer ask once more on a busy answer;
 *   5. no new bare swallowed failure on the customer paths this ticket cleaned.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const alerts: Array<{ alert: { kind: string; details: Record<string, string | number> }; options?: { claimAs?: string } }> = []
const enqueueQuoteJob = vi.fn(async (_job: unknown) => undefined)
vi.mock('@/lib/ops-alert', () => ({
  alertInBackground: (alert: { kind: string; details: Record<string, string | number> }, options?: { claimAs?: string }) => void alerts.push({ alert, options }),
}))
vi.mock('@/lib/queue', () => ({ enqueueQuoteJob: (job: unknown) => enqueueQuoteJob(job) }))
vi.mock('@/lib/failed-quote', () => ({ markQuoteFailed: vi.fn(async () => ({ marked: true, emailed: true })) }))
vi.mock('@/lib/plan-limits', () => {
  const status = { allowed: true, overageAvailable: false, used: 1, limit: 100, per: 'month' }
  return {
    checkPlanLimit: vi.fn(async () => status),
    claimPlanQuote: vi.fn(async () => ({ claimed: true, reason: 'ok', counted: true, overage: false, status: { ...status, used: 2 }, period: '202612' })),
    releasePlanQuote: vi.fn(async () => undefined),
    maybeWarnFreeQuotesLeft: vi.fn(async () => undefined),
    maybeNotifyLimitReached: vi.fn(async () => undefined),
    recordOverageQuote: vi.fn(async () => undefined),
  }
})
vi.mock('@/lib/lead-hold', () => ({ leadHoldContent: vi.fn(), leadHeldMessage: vi.fn(), notifyLeadHeld: vi.fn() }))

import { SERVICE_UNMATCHED_KEY, serviceSuggestionOf, serviceUnmatchedOf, serviceUnmatchedReason, withServiceUnmatched } from '@qolumns/shared'
import { BUSY_PAUSE_MS, LABEL_SECOND_ASK_MS, ModelStatus, UnreadableAnswer, askTwice, busyAsResponse, busyEarnsSecondTry, generateOnce, isTransientStatus } from '@/lib/ai/ask'
import { NO_ANSWER_ALERT_KIND, noAnswerLine, reportNoAnswer } from '@/lib/ai/no-answer'
import { MATCH_TIMING, readMatchAnswer, unansweredMatch, validateServiceMatch, type MatchService } from '@/lib/ai/service-matcher'
import { INTENT_TIMING, NO_INTENT, classifyPriceIntent, isIntentAnswer, type IntentBusiness } from '@/lib/ai/whatsapp-intent'
import { streamModel } from '@/lib/ai/stream'
import { createQuoteSubmission, type QuoteIntakeInput } from '@/lib/quote-intake'
import { DESCRIPTION_FIELD, MATCH_THRESHOLDS, decideServiceMatch } from '@/lib/service-match'

const ROOT = join(__dirname, '..', '..', '..', '..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')

// ---------- a made-up business ----------
const ALPHA: MatchService = { id: 'svc_alpha', name: 'Service Alpha', description: 'Alpha work done on site', scopeIncludes: ['alpha part one'], scopeExcludes: ['beta work'] }
const BETA: MatchService = { id: 'svc_beta', name: 'Service Beta', description: 'Beta work', scopeIncludes: ['beta part one'], scopeExcludes: [] }
const WORDS = 'Zebra-striped words that only this customer wrote, long enough to judge.'
const BUSINESS: IntentBusiness = { name: 'Fixture Business', services: [{ id: 'svc_alpha', name: 'Service Alpha' }] }
const MESSAGE = 'How much for the zebra-striped thing, please?'

const modelSays = (text: string, finishReason = 'STOP') => new Response(JSON.stringify({ candidates: [{ finishReason, content: { parts: [{ text }] } }] }), { status: 200 })
const GOOD_MATCH = '{"isMatch": false, "confidence": 0.95, "suggestedServiceId": "svc_beta", "reason": "They describe beta work."}'
const GOOD_INTENT = '{"wants_price": true, "service_id": "svc_alpha", "confidence": 0.9, "job_described": true}'
/** A request that never answers, and stops when it is told to */
const never = (seen: { asked: number; stopped: number }) =>
  vi.fn((_url: string, init: RequestInit) => {
    seen.asked++
    return new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => {
        seen.stopped++
        reject(Object.assign(new Error('stopped'), { name: 'AbortError' }))
      })
    })
  })

let errors: string[] = []
beforeEach(() => {
  alerts.length = 0
  errors = []
  enqueueQuoteJob.mockClear()
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void errors.push(args.map(String).join(' ')))
  vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => void errors.push(args.map(String).join(' ')))
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  process.env.GEMINI_API_KEY = 'test-key'
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

// ───────────────────────────── 1. one retry, inside the limit ─────────────────────────────

describe('askTwice: one more try, once, and never past the limit', () => {
  const timing = { totalMs: 8_000, secondAskAfterMs: 3_500 }

  it('an answer on the first try is one request', async () => {
    const once = vi.fn(async () => 'answer')
    expect(await askTwice(once, timing)).toEqual({ answered: true, value: 'answer' })
    expect(once).toHaveBeenCalledTimes(1)
  })

  it('a busy or broken answer earns ONE second try, after a moment; a third is never made', async () => {
    vi.useFakeTimers()
    const tries: number[] = []
    const busyThenGood = vi.fn(async () => {
      tries.push(Date.now())
      if (tries.length === 1) throw new ModelStatus(503)
      return 'answer'
    })
    const asked = askTwice(busyThenGood, timing)
    await vi.advanceTimersByTimeAsync(BUSY_PAUSE_MS + 1)
    expect(await asked).toEqual({ answered: true, value: 'answer' })
    expect(tries).toHaveLength(2)
    expect(tries[1]! - tries[0]!).toBe(BUSY_PAUSE_MS)

    const alwaysBusy = vi.fn(async () => {
      throw new ModelStatus(429)
    })
    const failed = askTwice(alwaysBusy, timing)
    await vi.advanceTimersByTimeAsync(timing.totalMs)
    expect(await failed).toEqual({ answered: false, why: 'ModelStatus429' })
    expect(alwaysBusy).toHaveBeenCalledTimes(2)
  })

  it('an answer that cannot be read, and a network failure, earn the second try too', async () => {
    for (const failure of [new UnreadableAnswer(), new TypeError('fetch failed')]) {
      let n = 0
      const once = vi.fn(async () => {
        if (++n === 1) throw failure
        return 'answer'
      })
      expect(await askTwice(once, timing)).toEqual({ answered: true, value: 'answer' })
      expect(once).toHaveBeenCalledTimes(2)
    }
    const unreadable = vi.fn(async () => {
      throw new UnreadableAnswer()
    })
    expect(await askTwice(unreadable, timing)).toEqual({ answered: false, why: 'UnreadableAnswer' })
    expect(unreadable).toHaveBeenCalledTimes(2)
  })

  it('a refusal that asking again cannot mend is not asked again', async () => {
    for (const status of [400, 401, 403, 404]) {
      const once = vi.fn(async () => {
        throw new ModelStatus(status)
      })
      expect(await askTwice(once, timing)).toEqual({ answered: false, why: `ModelStatus${status}` })
      expect(once).toHaveBeenCalledTimes(1)
    }
    expect([408, 429, 500, 502, 503, 504].every(isTransientStatus)).toBe(true)
    expect([200, 400, 401, 403, 404].some(isTransientStatus)).toBe(false)
  })

  it('a slow first try is asked once more BESIDE it; the first answer wins and the other is stopped', async () => {
    vi.useFakeTimers()
    const stopped: number[] = []
    let n = 0
    const once = vi.fn((signal: AbortSignal) => {
      const mine = ++n
      signal.addEventListener('abort', () => stopped.push(mine))
      // the first never answers; the second answers a second after it is asked
      return mine === 1 ? new Promise<string>(() => undefined) : new Promise<string>((resolve) => setTimeout(() => resolve('answer 2'), 1_000))
    })
    const asked = askTwice(once, timing)
    await vi.advanceTimersByTimeAsync(timing.secondAskAfterMs - 1)
    expect(once).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(once).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await asked).toEqual({ answered: true, value: 'answer 2' })
    expect(stopped).toEqual([1])
  })

  it('with no answer at all, it ends AT the limit and not after: both requests stopped, and it says so', async () => {
    vi.useFakeTimers()
    const seen = { asked: 0, stopped: 0 }
    let settled: unknown = null
    const asked = askTwice((signal) => new Promise<string>((_resolve, reject) => (seen.asked++, signal.addEventListener('abort', () => (seen.stopped++, reject(new Error('stopped')))))), timing).then((out) => (settled = out))
    await vi.advanceTimersByTimeAsync(timing.totalMs - 1)
    expect(settled).toBeNull()
    await vi.advanceTimersByTimeAsync(1)
    await asked
    expect(settled).toEqual({ answered: false, why: 'TimeoutError' })
    expect(seen).toEqual({ asked: 2, stopped: 2 })
  })

  it('the two label tasks keep the limit they had (8 seconds), and ask again inside it', () => {
    for (const t of [MATCH_TIMING, INTENT_TIMING]) {
      expect(t.totalMs).toBe(8_000)
      expect(t.secondAskAfterMs).toBe(LABEL_SECOND_ASK_MS)
      expect(t.secondAskAfterMs).toBeGreaterThan(0)
      expect(t.secondAskAfterMs).toBeLessThan(t.totalMs)
    }
  })

  it('one request: the key in a header, the answer without the thinking, an error status thrown by its number', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'thinking…', thought: true }, { text: 'the ' }, { text: 'answer' }] } }] }), { status: 200 }))
    expect(await generateOnce('https://model.test/x:generateContent', 'the-key', { a: 1 }, new AbortController().signal, fetchImpl as typeof fetch)).toEqual({ text: 'the answer', finishReason: 'STOP', usage: null })
    const [url, init] = fetchImpl.mock.calls[0]!
    expect(String(url)).not.toContain('the-key')
    expect((init!.headers as Record<string, string>)['x-goog-api-key']).toBe('the-key')
    await expect(generateOnce('https://model.test/x', 'k', {}, new AbortController().signal, (async () => new Response('busy', { status: 503 })) as typeof fetch)).rejects.toMatchObject({ name: 'ModelStatus503', status: 503, transient: true })
  })
})

// ───────────────────────────── 2. service match ─────────────────────────────

describe('service match: no answer is never a guess', () => {
  it('the model is down: asked twice, then "unanswered", logged by name and alerted; nothing of the customer in either', async () => {
    const down = vi.fn(async () => new Response('{"error":"overloaded"}', { status: 503 }))
    vi.stubGlobal('fetch', down)
    const result = await validateServiceMatch(WORDS, ALPHA, [ALPHA, BETA], 'key')
    expect(down).toHaveBeenCalledTimes(2)
    expect(result).toEqual({ isMatch: false, confidence: 0, reason: '', unanswered: 'ModelStatus503' })
    expect(result.suggestedServiceId).toBeUndefined()
    expect(errors).toEqual(['[ServiceMatcher] no answer from the model: ModelStatus503; the request is held for the business to check the service'])
    expect(alerts).toHaveLength(1)
    expect(alerts[0]!.alert.kind).toBe(NO_ANSWER_ALERT_KIND)
    expect(alerts[0]!.options).toEqual({ claimAs: 'ai_no_answer:service_match' })
    expect(JSON.stringify([errors, alerts])).not.toMatch(/Zebra|zebra/)
  })

  it('too slow twice: "unanswered" at 8 seconds, never later, with both requests stopped', async () => {
    vi.useFakeTimers()
    const seen = { asked: 0, stopped: 0 }
    vi.stubGlobal('fetch', never(seen))
    let result: Awaited<ReturnType<typeof validateServiceMatch>> | null = null
    const asked = validateServiceMatch(WORDS, ALPHA, [ALPHA, BETA], 'key').then((r) => (result = r))
    await vi.advanceTimersByTimeAsync(LABEL_SECOND_ASK_MS)
    expect(seen.asked).toBe(2)
    await vi.advanceTimersByTimeAsync(MATCH_TIMING.totalMs - LABEL_SECOND_ASK_MS - 1)
    expect(result).toBeNull()
    await vi.advanceTimersByTimeAsync(1)
    await asked
    expect(result).toMatchObject({ unanswered: 'TimeoutError', isMatch: false, confidence: 0 })
    expect(seen).toEqual({ asked: 2, stopped: 2 })
  })

  it('an answer that cannot be read is asked for once more; a good second answer is used as it always was', async () => {
    const replies = [modelSays('{"isMatch": tru', 'MAX_TOKENS'), modelSays(GOOD_MATCH)]
    const model = vi.fn(async () => replies.shift()!)
    vi.stubGlobal('fetch', model)
    expect(await validateServiceMatch(WORDS, ALPHA, [ALPHA, BETA], 'key')).toEqual({ isMatch: false, confidence: 0.95, suggestedServiceId: 'svc_beta', suggestedServiceName: 'Service Beta', reason: 'They describe beta work.' })
    expect(model).toHaveBeenCalledTimes(2)
    expect(alerts).toEqual([])
    // unreadable twice: unanswered, never "it matches"
    vi.stubGlobal('fetch', vi.fn(async () => modelSays('Sure! It matches.')))
    expect(await validateServiceMatch(WORDS, ALPHA, [ALPHA, BETA], 'key')).toMatchObject({ unanswered: 'UnreadableAnswer', isMatch: false })
  })

  it('text that is not an answer is read as no answer; an answer is read exactly as before', () => {
    for (const broken of ['', 'not json', 'null', '[]', '{}', '{"confidence": 0.9}', '{"isMatch": "false", "confidence": 0.9}']) {
      const result = readMatchAnswer(broken, ALPHA, [ALPHA, BETA])
      expect(result, broken).toEqual(unansweredMatch('UnreadableAnswer'))
      expect(result.isMatch, broken).toBe(false)
    }
    expect(readMatchAnswer('{"isMatch": true, "confidence": 0.9, "reason": "Fits."}', ALPHA, [ALPHA, BETA])).toEqual({ isMatch: true, confidence: 0.9, reason: 'Fits.' })
    expect(readMatchAnswer(GOOD_MATCH, ALPHA, [ALPHA, BETA])).toEqual({ isMatch: false, confidence: 0.95, suggestedServiceId: 'svc_beta', suggestedServiceName: 'Service Beta', reason: 'They describe beta work.' })
  })

  it('the form\'s rule: no answer is "unmatched" at every strictness and setting, never proceed, a suggestion, an inquiry or a refusal', () => {
    for (const mode of [...Object.keys(MATCH_THRESHOLDS), 'something else']) {
      for (const generalInquiryEnabled of [true, false]) {
        expect(decideServiceMatch(unansweredMatch('TimeoutError'), { mode, generalInquiryEnabled })).toEqual({ kind: 'unmatched', why: 'TimeoutError' })
        // even if such a result carried a made-up suggestion or a "true", nothing of it is read
        expect(decideServiceMatch({ isMatch: true, confidence: 1, suggestedServiceId: 'svc_beta', suggestedServiceName: 'Service Beta', reason: 'x', unanswered: 'TimeoutError' }, { mode, generalInquiryEnabled }).kind).toBe('unmatched')
      }
    }
    // what happens when the model DOES answer is unchanged
    const settings = { mode: 'medium', generalInquiryEnabled: true }
    expect(decideServiceMatch({ isMatch: true, confidence: 0.99, reason: '' }, settings)).toEqual({ kind: 'proceed' })
    expect(decideServiceMatch({ isMatch: false, confidence: 0.95, suggestedServiceId: 'svc_beta', suggestedServiceName: 'Service Beta', reason: 'r' }, settings)).toEqual({ kind: 'hold', suggestion: { serviceId: 'svc_beta', serviceName: 'Service Beta', reason: 'r' } })
    expect(decideServiceMatch({ isMatch: false, confidence: 0.9, reason: 'x' }, settings)).toEqual({ kind: 'general_inquiry' })
    expect(decideServiceMatch({ isMatch: false, confidence: 0.9, reason: 'x' }, { mode: 'medium', generalInquiryEnabled: false })).toEqual({ kind: 'not_available', reason: 'x' })
  })

  it('the mark a request carries, and what the business is told', () => {
    const source = { type: 'widget', pageUrl: 'https://example.test/' }
    const marked = withServiceUnmatched(source)
    expect(marked).toEqual({ type: 'widget', pageUrl: 'https://example.test/', [SERVICE_UNMATCHED_KEY]: true })
    expect(source).toEqual({ type: 'widget', pageUrl: 'https://example.test/' })
    expect(serviceUnmatchedOf(marked)).toBe(true)
    for (const not of [null, undefined, 'x', {}, { serviceUnmatched: 'true' }, { serviceUnmatched: 1 }, source]) expect(serviceUnmatchedOf(not)).toBe(false)
    // it is not a suggestion of another service, and is never read as one
    expect(serviceSuggestionOf(marked)).toBeNull()
    const reason = serviceUnmatchedReason('Service Alpha')
    expect(reason).toMatch(/^We couldn't match the service: /)
    expect(reason).toContain('"Service Alpha"')
    expect(reason).toContain('Check it is the right one before you send it.')
    expect(reason).not.toMatch(/!|\bAI\b|model|timeout|error/i)
    expect(serviceUnmatchedReason('  ')).toContain('the service they chose')
  })
})

// ---------- the form, with the real matcher and a model that is down ----------
type Row = Record<string, unknown>
function fakeDb(opts: { generalInquiryEnabled?: boolean } = {}) {
  const inserts: Array<{ table: string; values: Row }> = []
  const tables: Record<string, Row[]> = {
    services: [ALPHA, BETA].map((s) => ({ id: s.id, tenant_id: 'tnt_fixture', active: true, name: s.name, description: s.description, scope_includes: s.scopeIncludes, scope_excludes: s.scopeExcludes, document_type_default: 'instant_estimate', media_config: { minPhotos: 0 } })),
    tenants: [{ id: 'tnt_fixture', name: 'Fixture Business', currency: 'USD', tax_enabled: false, service_area_mode: 'none', service_area_values: [], service_match_mode: 'medium', general_inquiry_enabled: opts.generalInquiryEnabled ?? true }],
    widget_configs: [],
    assets: [],
  }
  const db = {
    from(table: string) {
      const filters: Row = {}
      const rows = () => (tables[table] ?? []).filter((r) => Object.entries(filters).every(([k, v]) => (r[k] ?? null) === v))
      const q = {
        select: () => q,
        eq: (col: string, value: unknown) => ((filters[col] = value), q),
        is: (col: string, value: null) => ((filters[col] = value), q),
        in: () => q,
        single: async () => ({ data: rows()[0] ?? null, error: rows()[0] ? null : { message: 'no row' } }),
        then: (resolve: (v: { data: Row[]; error: null }) => unknown) => resolve({ data: rows(), error: null }),
        insert: (values: Row) => {
          inserts.push({ table, values })
          return { select: () => ({ single: async () => ({ data: { id: table === 'quotes' ? 'qte_new' : 'qr_new', ...values }, error: null }) }) }
        },
        update: () => {
          const u = { eq: () => u, is: () => u, in: () => u, then: (resolve: (v: { error: null }) => unknown) => resolve({ error: null }) }
          return u
        },
        delete: () => ({ eq: async () => ({ error: null }) }),
      }
      return q
    },
  }
  return { db: db as never, inserts }
}
const request = (): QuoteIntakeInput => ({
  tenantId: 'tnt_fixture',
  serviceId: 'svc_alpha',
  customer: { name: 'Megan Grant', email: 'megan@customer.test' },
  job: { answers: [{ fieldId: DESCRIPTION_FIELD, value: WORDS }] },
  assetIds: [],
  source: { type: 'widget' },
})

describe('the request form, when the matcher gives no answer', () => {
  it('the request is made on the service the customer chose and carries the mark the worker holds it by; the customer is not stopped', async () => {
    for (const generalInquiryEnabled of [true, false]) {
      vi.stubGlobal('fetch', vi.fn(async () => new Response('busy', { status: 503 })))
      const { db, inserts } = fakeDb({ generalInquiryEnabled })
      const result = await createQuoteSubmission(db, request())
      // never refused (not even for a business that switched general inquiries off), never an inquiry
      expect(result.status).toBe(200)
      expect(result.json.error).toBeUndefined()
      expect(result.json.status).toBe('queued')
      expect(result.json.isGeneralInquiry).toBe(false)
      const made = inserts.find((i) => i.table === 'quote_requests')!.values
      expect(made.service_id).toBe('svc_alpha')
      expect(made.source_json).toEqual({ type: 'widget', serviceUnmatched: true })
      // no service was guessed for it
      expect(serviceSuggestionOf(made.source_json)).toBeNull()
      expect(serviceUnmatchedOf(made.source_json)).toBe(true)
      expect(enqueueQuoteJob).toHaveBeenCalled()
    }
    expect(errors.some((line) => line.startsWith('[QuoteAPI] The service could not be checked (ModelStatus503)'))).toBe(true)
    expect(errors.join('\n')).not.toMatch(/Zebra|megan/i)
  })

  it('when the model answers, the form does what it did: a match carries no mark, another service carries the suggestion', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => modelSays('{"isMatch": true, "confidence": 0.9, "suggestedServiceId": null, "reason": "Fits."}')))
    const fits = fakeDb()
    expect((await createQuoteSubmission(fits.db, request())).status).toBe(200)
    expect(fits.inserts.find((i) => i.table === 'quote_requests')!.values.source_json).toEqual({ type: 'widget' })

    vi.stubGlobal('fetch', vi.fn(async () => modelSays(GOOD_MATCH)))
    const other = fakeDb()
    expect((await createQuoteSubmission(other.db, request())).status).toBe(200)
    expect(other.inserts.find((i) => i.table === 'quote_requests')!.values.source_json).toEqual({ type: 'widget', serviceSuggestion: { serviceId: 'svc_beta', serviceName: 'Service Beta', reason: 'They describe beta work.' } })
    expect(alerts).toEqual([])
  })
})

// ───────────────────────────── 3. WhatsApp intent ─────────────────────────────

describe('WhatsApp intent: a message that could not be read never ends in silence', () => {
  it('the model is down: asked twice, nothing is written to the customer, and it is logged and alerted', async () => {
    const down = vi.fn(async () => new Response('busy', { status: 503 }))
    vi.stubGlobal('fetch', down)
    const intent = await classifyPriceIntent(BUSINESS, MESSAGE, 'key')
    expect(down).toHaveBeenCalledTimes(2)
    // the assistant still starts nothing…
    expect(intent).toEqual({ ...NO_INTENT, unread: 'ModelStatus503' })
    expect(intent.start).toBe(false)
    // …but it is not passed off as the model's "no": a line, and an alert
    expect(errors).toEqual(['[WhatsApp intent] no answer from the model: ModelStatus503; the assistant wrote nothing to the customer; this message was left for a person to answer'])
    expect(alerts).toHaveLength(1)
    expect(alerts[0]!.options).toEqual({ claimAs: 'ai_no_answer:whatsapp_intent' })
    expect(alerts[0]!.alert.details['What failed']).toBe('no answer from the model (ModelStatus503)')
    expect(JSON.stringify([errors, alerts])).not.toMatch(/zebra|Fixture Business/i)
  })

  it('too slow twice: it ends at 8 seconds with "unread"; an unreadable answer is asked for once more', async () => {
    vi.useFakeTimers()
    const seen = { asked: 0, stopped: 0 }
    vi.stubGlobal('fetch', never(seen))
    const asked = classifyPriceIntent(BUSINESS, MESSAGE, 'key')
    await vi.advanceTimersByTimeAsync(INTENT_TIMING.totalMs)
    expect(await asked).toEqual({ ...NO_INTENT, unread: 'TimeoutError' })
    expect(seen).toEqual({ asked: 2, stopped: 2 })
    vi.useRealTimers()

    const replies = [modelSays('{"wants_price": tr'), modelSays(GOOD_INTENT)]
    const model = vi.fn(async () => replies.shift()!)
    vi.stubGlobal('fetch', model)
    expect(await classifyPriceIntent(BUSINESS, MESSAGE, 'key')).toEqual({ start: true, serviceId: 'svc_alpha', jobDescribed: true })
    expect(model).toHaveBeenCalledTimes(2)
  })

  it('the model\'s own "no" is still a plain no: nothing is logged or alerted for it', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => modelSays('{"wants_price": false, "service_id": null, "confidence": 0.99, "job_described": false}')))
    expect(await classifyPriceIntent(BUSINESS, 'Thanks, see you tomorrow.', 'key')).toEqual(NO_INTENT)
    expect(errors).toEqual([])
    expect(alerts).toEqual([])
    expect(isIntentAnswer('{"wants_price": false}')).toBe(true)
    expect(isIntentAnswer('```json\n{"wants_price": true, "service_id": "svc_alpha"}\n```')).toBe(true)
    for (const broken of ['', 'yes', 'null', '[]', '{}', '{"wants_price": "true"}', '{"wants_price": tru']) expect(isIntentAnswer(broken), broken).toBe(false)
  })

  it('the assistant acts on `start` alone, so an unread message can never start a request', () => {
    const assistant = read('apps/web/src/lib/whatsapp-assistant.ts')
    expect(assistant).toContain('const service = intent.start ? business.services.find((s) => s.id === intent.serviceId) : undefined')
    expect(assistant).toContain('if (!service) return { ...SILENT, ...dropped }')
  })
})

// ───────────────────────────── 4. the other web-side model calls ─────────────────────────────

describe('D2: the chat form and the streamed answer ask once more on a busy answer', () => {
  it('a busy answer is a failed try, once with a pause; any other response passes through untouched', async () => {
    vi.useFakeTimers()
    const check = busyEarnsSecondTry()
    const fine = new Response('{}', { status: 200 })
    const refused = new Response('{}', { status: 400 })
    expect(await check(fine)).toBe(fine)
    expect(await check(refused)).toBe(refused)
    let first: unknown = null
    void check(new Response('busy', { status: 429 })).catch((error: unknown) => (first = error))
    await vi.advanceTimersByTimeAsync(BUSY_PAUSE_MS - 1)
    expect(first).toBeNull()
    await vi.advanceTimersByTimeAsync(1)
    expect(first).toMatchObject({ name: 'ModelStatus429', status: 429 })
    // the second busy answer is not waited on: it is the outcome
    await expect(check(new Response('busy', { status: 503 }))).rejects.toMatchObject({ status: 503 })
    // …and comes back to the route as the status it always handled
    expect(busyAsResponse(new ModelStatus(429)).status).toBe(429)
    const other = Object.assign(new Error('late'), { name: 'TimeoutError' })
    expect(() => busyAsResponse(other)).toThrow(other)
  })

  it('the chat route asks through it, reports a final failure, and tells the customer what it always told them', () => {
    const route = read('apps/web/src/app/api/public/widget/chat/route.ts')
    expect(route).toContain('const secondTryIfBusy = busyEarnsSecondTry()')
    expect(route).toContain('}).then((response) => secondTryIfBusy(response, signal))')
    expect(route).toContain('.catch(busyAsResponse)')
    expect(route.match(/reportNoAnswer\(\{ area: 'Chat', task: 'chat_widget'/g)).toHaveLength(2)
    // one request shape, asked at most twice by `firstAnswer`; the customer's answers are as before
    expect(route.match(/fetch\(/g)).toHaveLength(1)
    expect(route).toContain("{ error: { code: 'RATE_LIMITED', message: 'Please try again in a moment' } }")
    expect(route).toContain("{ error: { code: 'AI_ERROR', message: 'Failed to generate response' } }")
  })

  it('the streamed answer: a busy first request is asked once more; a second failure is thrown, logged and alerted', async () => {
    const sse = () => new Response(new ReadableStream<Uint8Array>({ start: (c) => (c.enqueue(new TextEncoder().encode('data: {"candidates":[{"content":{"parts":[{"text":"Hello"}]}}]}\n\n')), c.close()) }), { status: 200 })
    const replies = [new Response('busy', { status: 503 }), sse()]
    const model = vi.fn(async () => replies.shift()!)
    vi.stubGlobal('fetch', model)
    const pieces: string[] = []
    for await (const piece of streamModel('help_answer', { system: 's', prompt: 'p' })) pieces.push(piece)
    expect(pieces).toEqual(['Hello'])
    expect(model).toHaveBeenCalledTimes(2)
    expect(alerts).toEqual([])

    const down = vi.fn(async () => new Response('busy', { status: 503 }))
    vi.stubGlobal('fetch', down)
    await expect(streamModel('help_answer', { system: 's', prompt: 'p' }).next()).rejects.toMatchObject({ name: 'ModelStatus503' })
    expect(down).toHaveBeenCalledTimes(2)
    expect(alerts).toHaveLength(1)
    expect(alerts[0]!.options).toEqual({ claimAs: 'ai_no_answer:help_answer' })

    // a refusal is not asked again; a caller that stopped waiting is not reported as the model's failure
    const refused = vi.fn(async () => new Response('no', { status: 403 }))
    vi.stubGlobal('fetch', refused)
    await expect(streamModel('help_answer', { system: 's', prompt: 'p' }).next()).rejects.toMatchObject({ name: 'ModelStatus403' })
    expect(refused).toHaveBeenCalledTimes(1)
    alerts.length = 0
    const gone = new AbortController()
    gone.abort()
    vi.stubGlobal('fetch', vi.fn(async () => { throw Object.assign(new Error('stopped'), { name: 'AbortError' }) }))
    await expect(streamModel('help_answer', { system: 's', prompt: 'p', signal: gone.signal }).next()).rejects.toMatchObject({ name: 'AbortError' })
    expect(alerts).toEqual([])
  })

  it('the line that is logged carries the task, the failure\'s name and what was done, and reporting never throws', () => {
    expect(noAnswerLine({ area: 'Chat', task: 'chat_widget', why: 'TimeoutError', then: 'the customer was asked to try again' })).toBe('[Chat] no answer from the model: TimeoutError; the customer was asked to try again')
    expect(() => reportNoAnswer({ area: 'Chat', task: 'chat_widget', why: 'TimeoutError', then: 'x' })).not.toThrow()
    expect(alerts[0]!.alert.details).toEqual({ Where: 'the web app, chat_widget', 'What failed': 'no answer from the model (TimeoutError)', 'What was done': 'x' })
  })
})

// ───────────────────────────── 5. no new swallowed failure on the customer paths ─────────────────────────────

/**
 * The customer paths this ticket went through. A failure dropped without a word (a bare
 * `.catch(() => undefined | null | false | {} | [])`, or an empty `catch {}`) is how a default gets
 * passed off as an answer. A new one in these files fails this test until it either says what
 * failed (a log line by the error's name) or is put on the list below WITH ITS REASON.
 */
const CUSTOMER_PATHS = [
  'apps/web/src/app/api/public',
  'apps/web/src/app/api/whatsapp/webhook',
  'apps/web/src/app/api/sms/webhook',
  'apps/web/src/app/api/services/ai-draft/shared.ts',
  'apps/web/src/lib/ai',
  'apps/web/src/lib/messaging',
  'apps/web/src/lib/quote-intake.ts',
  'apps/web/src/lib/service-match.ts',
  'apps/web/src/lib/sms-intake.ts',
  'apps/web/src/lib/whatsapp-assistant.ts',
]

const BARE = /\.catch\(\s*\(\s*\)\s*=>\s*(?:undefined|null|false|void 0|\{\s*\}|\[\s*\]|''|""|\(\s*\{\s*\}\s*\))\s*\)|catch\s*(?:\([^)]*\))?\s*\{\s*\}/g

/** Reading a request's body: an unreadable body is null, and the next lines answer it 400. Not a failure of ours. */
const READS_A_BODY = /await request\.json\(\)\.catch\(\(\) => null\)/

/** file → the dropped failures it may hold, each with why nothing is lost by it */
const ALLOWED: Record<string, Array<{ code: string; why: string }>> = {
  'apps/web/src/app/api/public/assistant/referee/route.ts': [
    { code: 'liveCall(db, tenantId, ticket.callId).catch(() => null)', why: 'a call that cannot be read is answered 401 "This call has ended" on the next line: said to the page, not dropped' },
    { code: "keep(db, tenantId, ticket.callId, 'referee', step.state).catch(() => false)", why: 'the referee\'s state also travels in the signed ticket handed back below; the row is its copy (another helper\'s file: listed in the T-225 notes as "should log")' },
  ],
  'apps/web/src/app/api/public/assistant/start/route.ts': [
    { code: 'loadCalendar(db, ctx.tenantId).catch(() => null)', why: 'no calendar read means `canBook: false`: she offers no visit times, and says the team will arrange it (another helper\'s file: listed in the T-225 notes as "should log")' },
  ],
  'apps/web/src/app/api/public/visits/[bookingId]/route.ts': [
    { code: 'hasCustomBranding(db, state.tenantId).catch(() => false)', why: 'decides only whether the product\'s badge shows on the visit page; a failed read shows it' },
  ],
}

function filesUnder(path: string): string[] {
  const full = join(ROOT, path)
  if (statSync(full).isFile()) return [path]
  return readdirSync(full, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? filesUnder(`${path}/${entry.name}`) : /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [`${path}/${entry.name}`] : []))
}

describe('no failure is dropped without a word on the customer paths', () => {
  const files = CUSTOMER_PATHS.flatMap(filesUnder)

  it('the paths are really walked', () => {
    expect(files.length).toBeGreaterThan(40)
    for (const must of ['apps/web/src/app/api/public/widget/chat/route.ts', 'apps/web/src/app/api/public/quotes/route.ts', 'apps/web/src/lib/ai/service-matcher.ts', 'apps/web/src/lib/messaging/intake-engine.ts']) expect(files).toContain(must)
  })

  it('every bare dropped failure is on the list, with its reason; a new one fails here', () => {
    const found: string[] = []
    for (const file of files) {
      const allowed = (ALLOWED[file] ?? []).map((entry) => entry.code)
      for (const [index, line] of read(file).split('\n').entries()) {
        if (!line.match(BARE)) continue
        if (READS_A_BODY.test(line) && line.match(BARE)!.length === 1) continue
        if (allowed.some((code) => line.includes(code)) && line.match(BARE)!.length === 1) continue
        found.push(`${file}:${index + 1}: ${line.trim().slice(0, 160)}`)
      }
    }
    expect(found).toEqual([])
  })

  it('the list holds nothing that is no longer there, and every entry says why', () => {
    for (const [file, entries] of Object.entries(ALLOWED)) {
      const text = read(file)
      for (const entry of entries) {
        expect(text, `${file}: ${entry.code}`).toContain(entry.code)
        expect(entry.why.length, `${file}: ${entry.code}`).toBeGreaterThan(30)
      }
    }
  })

  it('the pattern catches what it is meant to, and not a failure that is said', () => {
    for (const bad of ['await save().catch(() => undefined)', 'x.catch(() => null)', 'x.catch(()=>false)', 'x.catch(() => {})', 'x.catch(() => [])', 'x.catch(() => ({}))', 'try { a() } catch {}', 'try { a() } catch (e) { }']) expect(bad.match(BARE), bad).not.toBeNull()
    for (const fine of ["x.catch((error: unknown) => console.error('[Area] it failed:', name(error)))", 'x.catch(busyAsResponse)', '} catch (error) {', '} catch {']) expect(fine.match(BARE), fine).toBeNull()
  })

  it('the files of the two label tasks hold no fallback that reads as an answer', () => {
    const matcher = read('apps/web/src/lib/ai/service-matcher.ts')
    const intent = read('apps/web/src/lib/ai/whatsapp-intent.ts')
    // the old defaults are gone: a failure used to `return pass(…)` / `return NO_INTENT` from a catch
    expect(matcher).not.toMatch(/catch[^}]*\{[^}]*return pass\(/)
    expect(matcher).not.toContain('AI validation error')
    expect(matcher).not.toContain('AI validation temporarily unavailable')
    expect(matcher).not.toContain('Could not read the answer')
    expect(intent).not.toContain('staying silent')
    for (const text of [matcher, intent]) {
      expect(text).toContain('askTwice(')
      expect(text).toContain('reportNoAnswer(')
      expect(text).not.toContain('AbortSignal.timeout(')
    }
  })
})
