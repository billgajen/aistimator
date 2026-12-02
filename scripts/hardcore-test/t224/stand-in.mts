// T-224: what the sections of verify-t224 share. Local stack only; no model is asked, no email
// is sent, nothing here touches production.
//
//   1. A stand-in for the model provider: one small HTTP server (port 8809) that answers every
//      kind of request the quote pipeline makes, in the provider's own shape. It knows which kind
//      a request is from the words of the worker's own prompt. Each case of the script says what
//      the next answers are (`Plan`: a value per measurement pass, the senior review's answer, a
//      finding of the checker, "busy", "fails", "never answers"), and every request is recorded:
//      its kind, when it arrived, when it was answered or when the caller closed the connection,
//      and which photos were in it.
//   2. A stand-in for photo storage: an object with `get(key)`, as the worker's storage binding
//      has, holding exactly the bytes the script puts there (an original, a copy).
//   3. `price(quoteId)`: the worker's own `processQuote`, run in this process against the two
//      stand-ins and the local database, on a quote put back to "being priced".
import http from 'node:http'
import { createHash } from 'node:crypto'
import { h, type Row } from '../t201/harness.mts'
import { processQuote } from '../../../apps/worker/src/quote-processor'
import { getSupabaseClient } from '../../../apps/worker/src/supabase'

export const PORT = 8809

export type Kind = 'signals' | 'measure' | 'senior' | 'label' | 'addons' | 'cross_service' | 'recommendations' | 'wording' | 'checker' | 'gate' | 'repair' | 'prefill' | 'other'
/** The requests that carry the customer's photos */
export const PHOTO_KINDS: readonly Kind[] = ['signals', 'measure', 'senior', 'label']

/** How a request is recognised: words of the worker's own prompt for that step (apps/worker/src/ai, agents/quality-gate.ts) */
const MARKS: ReadonlyArray<readonly [Kind, string]> = [
  ['checker', '## VALIDATION CHECKS'],
  ['senior', 'SENIOR quantity surveyor'],
  ['measure', 'performing a photo-based takeoff'],
  ['label', 'You read equipment labels'],
  ['signals', 'analyzing photos for a quote request'],
  ['wording', 'Write quote content for the following job request'],
  ['addons', 'identify which add-on services they need'],
  ['cross_service', 'Find work they EXPLICITLY ASK FOR'],
  ['recommendations', 'identify POTENTIAL additional work'],
  ['gate', 'Return a JSON object with a "questions" array'],
  ['repair', 'Rewrite each sentence below'],
  ['prefill', 'In it they also ask for this service'],
]
const kindOf = (text: string): Kind => MARKS.find(([, mark]) => text.includes(mark))?.[0] ?? 'other'

export interface Finding {
  id: string
  category: string
  severity: 'critical' | 'high' | 'medium' | 'low'
  check: string
  description: string
  found: string
  expected: string
  autoFixable: boolean
}

/** T-225 (B1): a pass's answer for one quantity, anchored to a reference object, with the share of the outline taken off */
export interface AnchoredAnswer {
  referenceObject?: string
  widthInRefUnits?: number
  heightInRefUnits?: number
  deductedShare?: number
  directValue?: number
}

export interface Plan {
  /**
   * What each measurement pass answers, in the order the passes arrive (the last entry repeats):
   * a value per quantity (one not named is 50), null for "cannot be seen in these photos", or
   * 'error' for a request that fails (HTTP 500). T-225 (B1): a value may also be the pass's own answer for that
   * quantity (an outline in reference units, the share taken off), given as it is.
   */
  passes: Array<Record<string, number | null | AnchoredAnswer> | 'error'>
  /** The senior review's answer per quantity (one not named: 50, between 49 and 51) */
  senior: Record<string, { finalValue: number; lowValue: number; highValue: number }>
  /** The checker's findings */
  issues: Finding[]
  /** What the reader of the customer's note finds */
  alsoAsked: Array<{ serviceId: string | null; serviceName: string | null; confidence: number; matchedPhrase: string; reason: string }>
  /** Kinds answered "busy" (503) on every try */
  busy: Kind[]
  /** Kinds answered with a plain failure (500) */
  fail: Kind[]
  /** Kinds never answered: the connection stays open until the caller closes it */
  hang: Kind[]
  /** How long a request that carries photos is held before it is answered, ms (so "before" and "after" can be told apart) */
  photoDelayMs: number
  /**
   * T-225 (A1): how much LONGER each measurement pass is held, by the order the passes arrive (one not named: 0).
   * Every pass starts together now, so a case that needs to know which pass was "not needed" makes that one slow.
   */
  passDelaysMs: number[]
  /** T-225 (A3): conditions the photo reading reports seeing (one of the worker's known list) */
  conditions: string[]
}

const DEFAULT_PLAN: Plan = { passes: [{}], senior: {}, issues: [], alsoAsked: [], busy: [], fail: [], hang: [], photoDelayMs: 250, passDelaysMs: [], conditions: [] }
let plan: Plan = { ...DEFAULT_PLAN }
let passesSeen = 0
export function setPlan(next: Partial<Plan> = {}): void {
  plan = { ...DEFAULT_PLAN, ...next }
  passesSeen = 0
}

/** One request the stand-in received */
export interface Seen {
  kind: Kind
  /** The model named in the request's address */
  model: string
  at: number
  /** When the stand-in answered it (absent: it never did) */
  answeredAt?: number
  /** When the CALLER closed the connection before any answer */
  closedAt?: number
  status?: number
  /** The instructions and the prompt together (what the kind is read from) */
  text: string
  /** The prompt alone, as the model would read it */
  prompt: string
  /** The photos in it, by the name the script gave each (photoStore), in the request's order */
  images: string[]
  /** …and the type each was sent as */
  mimes: string[]
}
export const seen: Seen[] = []

/** The wording the stand-in writes: a quote that carries it was worded by "the model", not by the template */
export const WORDING = 'We will prepare the surfaces described in the request and apply two full coats. The work is carried out by our own team and the area is left clean and tidy.'
/** The reasoning every measurement pass gives */
export const PASS_REASON = 'Direct estimate from the photos.'

const photoNames = new Map<string, string>()
const sha = (base64: string) => createHash('sha1').update(base64).digest('hex')

type Part = { text?: string; inlineData?: { mimeType?: string; data?: string } }
type RequestBody = { systemInstruction?: { parts?: Part[] }; contents?: Array<{ parts?: Part[] }> }

const ok = (text: string) =>
  JSON.stringify({ candidates: [{ content: { parts: [{ text }], role: 'model' }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 100, totalTokenCount: 1100 } })
const OVERLOADED = '{"error":{"code":503,"status":"UNAVAILABLE","message":"The model is overloaded. Please try again later."}}'
const FAILED = '{"error":{"code":500,"status":"INTERNAL","message":"The stand-in was told to fail this request."}}'

/** The answer to one request, as the model's own JSON; 'error' for a pass that is to fail */
function answerFor(row: Seen): unknown | 'error' {
  const targets = [...row.prompt.matchAll(/targetKey "([^"]+)"/g)].map((m) => m[1]!)
  switch (row.kind) {
    case 'signals':
      return { confidence: 0.9, siteVisitRecommended: false, materials: [], complexity: { level: 'unknown', factors: [] }, observations: ['The surfaces to be painted, seen from inside the room.'], warnings: [], signals: [], ...(plan.conditions.length > 0 && { detectedConditions: plan.conditions }) }
    case 'measure': {
      const entry = plan.passes[Math.min(passesSeen, plan.passes.length - 1)] ?? {}
      passesSeen += 1
      if (entry === 'error') return 'error'
      return {
        measurements: targets.map((targetKey) => {
          const value = entry[targetKey]
          if (value === null) return { targetKey, feasible: false, reasoning: 'Not visible in these photos.' }
          if (typeof value === 'object') return { targetKey, feasible: true, ...value, reasoning: PASS_REASON }
          return { targetKey, feasible: true, directValue: value ?? 50, reasoning: PASS_REASON }
        }),
      }
    }
    case 'senior': {
      const keys = [...row.prompt.matchAll(/Target: "([^"]+)"/g)].map((m) => m[1]!)
      const one = (key: string) => ({ ...(plan.senior[key] ?? { finalValue: 50, lowValue: 49, highValue: 51 }), scopeResolution: 'The whole of what was asked for is in view and was included.' })
      return row.prompt.includes('targets to review') ? { results: keys.map((targetKey) => ({ targetKey, ...one(targetKey) })) } : one(keys[0] ?? '')
    }
    case 'label':
      return { readings: targets.map((targetKey) => ({ targetKey, legible: true, transcribed: 'SATIN FINISH 5 L', value: 'Satin', photo: 1 })) }
    case 'addons':
      return []
    case 'cross_service':
      return { requests: plan.alsoAsked }
    case 'recommendations':
      return { recommendations: [] }
    case 'wording':
      return {
        scopeSummary: WORDING,
        assumptions: ['The surfaces are sound and can be reached from the ground.'],
        exclusions: ['Repairs to the surfaces.'],
        notes: 'We will agree a start date with you once you accept.',
        validityDays: 30,
        serviceMismatch: false,
        mismatchReason: '',
        quantityConcern: '',
        quantityConcernFieldId: '',
        quantityConcernSuggestedValue: '',
        quantityConcernQuestion: '',
      }
    case 'checker': {
      const total = Number(/The actualTotal for this quote is ([0-9.]+)/.exec(row.prompt)?.[1] ?? 0)
      return {
        overallStatus: plan.issues.length > 0 ? 'REVIEW_NEEDED' : 'PASS',
        confidenceScore: 0.9,
        issues: plan.issues,
        summary: { criticalCount: 0, highCount: 0, mediumCount: 0, lowCount: 0, autoFixableCount: 0, configIssueCount: 0 },
        calculatedExpectedTotal: total,
        actualTotal: total,
        pricingGapPercent: 0,
      }
    }
    case 'gate':
      return { questions: [...row.prompt.matchAll(/^- "([^"]+)":/gm)].map((m) => ({ targetSignalKey: m[1]!, question: 'How large is the area you would like painted?' })) }
    case 'repair':
      return { rewrites: [] }
    case 'prefill':
      return { answers: {} }
    default:
      return {}
  }
}

const server = http.createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', (chunk: Buffer) => chunks.push(chunk))
  req.on('end', () => {
    const address = (req.url ?? '').split('?')[0] ?? ''
    // anything that is not a model request (the phones' push service): answered, never passed on
    if (!address.startsWith('/gemini/')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end('{"data":[]}')
      return
    }
    let body: RequestBody = {}
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as RequestBody
    } catch {
      /* not JSON: recorded as "other" with no text */
    }
    const userParts = (body.contents ?? []).flatMap((turn) => turn.parts ?? [])
    const prompt = userParts.map((part) => part.text ?? '').filter(Boolean).join('\n')
    const system = (body.systemInstruction?.parts ?? []).map((part) => part.text ?? '').join('\n')
    const pictures = userParts.filter((part) => part.inlineData?.data)
    const text = `${system}\n${prompt}`
    const row: Seen = {
      kind: kindOf(text),
      model: decodeURIComponent((address.split('/').pop() ?? '').split(':')[0] ?? ''),
      at: Date.now(),
      text,
      prompt,
      images: pictures.map((part) => photoNames.get(sha(part.inlineData!.data!)) ?? `unknown (${part.inlineData!.data!.length} characters)`),
      mimes: pictures.map((part) => part.inlineData?.mimeType ?? ''),
    }
    seen.push(row)
    // the caller gave up before any answer: its connection closes (T-224, A9)
    res.on('close', () => {
      if (!res.writableEnded) row.closedAt = Date.now()
    })
    const send = (status: number, payload: string) => {
      if (res.destroyed || res.writableEnded) return
      row.status = status
      row.answeredAt = Date.now()
      // one request, one connection: a kept connection closing as the next request is sent would look like a failed call
      res.writeHead(status, { 'Content-Type': 'application/json', Connection: 'close' })
      res.end(payload)
    }
    if (plan.hang.includes(row.kind)) return
    if (plan.busy.includes(row.kind)) return send(503, OVERLOADED)
    if (plan.fail.includes(row.kind)) return send(500, FAILED)
    // (read before the answer is made: making a pass's answer counts the pass)
    const slower = row.kind === 'measure' ? (plan.passDelaysMs[passesSeen] ?? 0) : 0
    const answer = answerFor(row)
    if (answer === 'error') return send(500, FAILED)
    const reply = () => send(200, ok(JSON.stringify(answer)))
    const wait = (PHOTO_KINDS.includes(row.kind) ? plan.photoDelayMs : 0) + slower
    if (wait > 0) setTimeout(reply, wait)
    else reply()
  })
})
await new Promise<void>((resolve, reject) => server.once('error', reject).listen(PORT, '127.0.0.1', resolve))

// ---------------------------------------------------------------------------
// Photo storage
// ---------------------------------------------------------------------------
export interface PhotoStore {
  /** Put these bytes at this key, under a name the recorded requests will show */
  put(key: string, name: string, bytes: Buffer): void
  /** Every key the worker asked storage for, in order */
  asked: string[]
  /** What the worker is handed as its storage binding */
  bucket: { get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null> }
}

export function photoStore(): PhotoStore {
  const files = new Map<string, Buffer>()
  const asked: string[] = []
  return {
    put(key, name, bytes) {
      files.set(key, bytes)
      photoNames.set(sha(bytes.toString('base64')), name)
    },
    asked,
    bucket: {
      async get(key) {
        asked.push(key)
        const bytes = files.get(key)
        if (!bytes) return null
        return { arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer }
      },
    },
  }
}

// ---------------------------------------------------------------------------
// The worker's own pipeline, in this process
// ---------------------------------------------------------------------------
const db = getSupabaseClient(h.cfg.supabaseUrl, h.cfg.serviceKey)!

/**
 * What the script's main file hands every run beside the settings below: the made-up value the
 * worker must hold before it makes a model client at all. It is named there and not here, so that
 * no file of this folder names a model key (a unit test of the repo holds every helper to that).
 */
let handed: Record<string, unknown> = {}
export const handWorker = (settings: Record<string, unknown>): void => {
  handed = { ...settings }
}

/** The worker's settings: development, the model at the stand-in, short waits between busy tries */
export const workerEnv = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  ENVIRONMENT: 'development',
  ...handed,
  AI_GEMINI_BASE_URL: `http://127.0.0.1:${PORT}/gemini`,
  AI_BUSY_WAITS_MS: '40,80,120',
  // T-224: the senior review is NOT called unless a deployment switches it on (the owner's decision, 1 Dec 2026).
  // The checks of the review's own code (one request for several quantities, the cap, the kept stage) run with it
  // on; the section "the senior review is not called" passes `SENIOR_REVIEW: undefined` to see the product's default.
  SENIOR_REVIEW: 'on',
  // a phone's notification could only ever go to the stand-in (the script's businesses have no phone)
  EXPO_PUSH_BASE_URL: `http://127.0.0.1:${PORT}/push`,
  APP_URL: h.cfg.appUrl,
  ...extra,
})

/** A quote as it is while it is being priced for the first time: nothing of an earlier run decides anything */
const BEING_PRICED = {
  status: 'generating',
  review_hold: null,
  sent_at: null,
  signals_json: null,
  quality_gate_json: null,
  clarification_questions_json: null,
  clarification_answers_json: null,
  clarification_count: 0,
  pricing_trace_json: null,
  vision_stage_json: null,
}

export interface Run {
  /** What `processQuote` threw, if it threw */
  error: unknown
  /** What it answered, if it answered */
  result: { success?: boolean; error?: string } | null
  /** The requests the stand-in received during this run */
  seen: Seen[]
  of: (...kinds: Kind[]) => Seen[]
  /** The quote's row after the run */
  quote: Row
  /** Each table the run asked the database for, and when */
  tables: Array<{ table: string; at: number }>
  /** The storage keys the run asked for */
  storageAsked: string[]
  /** What the worker logged (printed only when a check fails) */
  log: string[]
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const line = (args: unknown[]) =>
  args
    .map((arg) => {
      if (typeof arg === 'string') return arg
      if (arg instanceof Error) return `${arg.name}: ${arg.message}`
      try {
        return JSON.stringify(arg)
      } catch {
        return String(arg)
      }
    })
    .join(' ')

/**
 * Price a quote with the worker's own code. Unless `keep` is set the quote is first put back to
 * "being priced" (as a first delivery of its job finds it); with `keep` it is left exactly as the
 * last run left it (a later delivery of the same job).
 */
export async function price(quoteId: string, options: { plan?: Partial<Plan>; env?: Record<string, unknown>; store?: PhotoStore; keep?: boolean } = {}): Promise<Run> {
  if (!options.keep) h.expectOk('put the quote back to being priced', await h.patch('quotes', `id=eq.${quoteId}`, BEING_PRICED))
  const requestId = String((await h.rows('quotes', `id=eq.${quoteId}&select=quote_request_id`))[0]?.quote_request_id ?? '')
  setPlan(options.plan)
  const from = seen.length
  const askedFrom = options.store?.asked.length ?? 0
  const tables: Run['tables'] = []
  const watched = new Proxy(db, {
    get(target, property) {
      if (property === 'from') {
        return (table: string) => {
          tables.push({ table, at: Date.now() })
          return target.from(table)
        }
      }
      // read on the client itself, never on this wrapper: its own methods and fields must see the real object
      const value: unknown = Reflect.get(target, property, target)
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value
    },
  })
  // the pipeline logs a line for every step; the checks say what happened, and a failed check prints the end of it
  const log: string[] = []
  const real = { log: console.log, warn: console.warn, error: console.error }
  const keepLine = (...args: unknown[]) => void log.push(line(args))
  console.log = keepLine
  console.warn = keepLine
  console.error = keepLine
  let error: unknown
  let result: Run['result'] = null
  try {
    result = await processQuote(quoteId, requestId, watched, workerEnv({ ...(options.store && { ASSETS: options.store.bucket }), ...options.env }) as never)
  } catch (thrown) {
    error = thrown
  }
  // what the run left in flight (a write it does not wait for, a connection being closed) settles
  await sleep(250)
  console.log = real.log
  console.warn = real.warn
  console.error = real.error
  const quote = (await h.rows('quotes', `id=eq.${quoteId}&select=*`))[0] ?? {}
  const mine = seen.slice(from)
  return { error, result, seen: mine, of: (...kinds) => mine.filter((row) => kinds.includes(row.kind)), quote, tables, storageAsked: options.store ? options.store.asked.slice(askedFrom) : [], log }
}

/** What to print when a check on a run fails: how it ended, what was asked, and the end of the worker's log */
export const why = (run: Run, more: unknown = undefined) => ({
  ...(more !== undefined && { more }),
  ended: run.error instanceof Error ? `${run.error.name}: ${run.error.message}` : run.error !== undefined ? String(run.error) : run.result?.success === true ? 'ok' : (run.result?.error ?? 'no result'),
  status: run.quote.status,
  asked: run.seen.map((row) => row.kind).join(','),
  log: run.log.slice(-6),
})

export const closeStandIn = (): void => void server.close()
