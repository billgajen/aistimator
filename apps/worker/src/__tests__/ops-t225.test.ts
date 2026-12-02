/**
 * T-225: the worker's side of reliability.
 *   D2  an email request has a time limit and ONE retry on a passing failure, never on a refusal;
 *       a last failure is alerted (never the address)
 *   D4  the dead-letter queue has a consumer: a dead quote job marks the quote failed with the
 *       plain sentence (only while it still has no price), every dead message alerts and is acked
 *   D6  the owner's alerts go by email AND by webhook
 *   E3  errors are reported to the error tracker with nothing of a customer in them
 *   E4  /health looks, answers with names only, and is kept in memory
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The pipeline itself is covered elsewhere; here it is never run.
const processQuote = vi.fn()
vi.mock('../quote-processor', () => ({ processQuote: (...a: unknown[]) => processQuote(...a) }))
// The entry file asks this module for its database client: the tests hand it a stand-in.
let currentDb: unknown = null
vi.mock('../supabase', () => ({ getSupabaseClient: () => currentDb, updateQuoteStatus: vi.fn() }))

import { ERROR_REPORT_TIMEOUT_MS, OPS_ALERT_WEBHOOK_TIMEOUT_MS, SETUP_JOB_MESSAGES, buildErrorEnvelope } from '@qolumns/shared'
import type { OpsAlertKind } from '@qolumns/shared'
import worker from '../index'
import type { Env } from '../index'
import { DEAD_LETTER_RETRY_SECONDS, DEAD_LETTER_TRIES, DEAD_QUOTE_SENTENCE, deadJobOf, handleDeadLetter, isDeadLetterQueue } from '../dead-letters'
import { POSTMARK_RETRY_WAIT_MS, POSTMARK_TIMEOUT_MS, POSTMARK_TRIES, isTransientStatus, onEmailFailure, refusalOf, sendEmail, type EmailFailure } from '../email/postmark'
import { markQuoteFailed } from '../failed-quote'
import { guarded, reportFault } from '../guard'
import { HEALTH_CHECK_TIMEOUT_MS, HEALTH_KEEP_FAILING_MS, HEALTH_KEEP_MS, SCHEDULED_LATE_MINUTES, checkHealth, forgetHealth, healthNow } from '../health'
import { EMAIL_ALERT_WAIT_MS, emailFailedAlert, sendOpsAlert, watchEmailFailures } from '../ops-alert'
import { MAX_DELIVERY_RETRIES } from '../queue-consumer'

const read = (file: string): string => readFileSync(join(__dirname, '../..', file), 'utf8')

// ───────────────────────────── stand-ins ─────────────────────────────

const CUSTOMER = { name: 'Megan Grant', email: 'megan@customer.test', phone: '+1 415 555 0142' }
const WEBHOOK = 'https://hooks.chat.test/services/T0001/B0002/k3yk3yk3yk3yk3yk3y'
const DSN = 'https://0123456789abcdef0123456789abcdef@o42.ingest.tracker.test/4242'
/** Every value here is a secret or an address that must never be in an answer, a log or an alert */
const SECRETS = {
  CLOUDFLARE_WORKER_TOKEN: 'worker-token-value-91',
  SUPABASE_URL: 'https://project-ref-value.db.test',
  SUPABASE_SERVICE_KEY: 'service-key-value-92',
  POSTMARK_API_TOKEN: 'pm-token-value-93',
  GEMINI_API_KEY: 'model-key-value-94',
  UPSTASH_REDIS_TOKEN: 'limiter-token-value-95',
  OPS_ALERT_WEBHOOK_URL: WEBHOOK,
}
const mailEnv = { POSTMARK_API_TOKEN: SECRETS.POSTMARK_API_TOKEN, POSTMARK_FROM_EMAIL: 'quotes@sender.test', APP_URL: 'https://app.test', ENVIRONMENT: 'production' }
const ALERT_TO = 'owner@alerts.test'

interface Op {
  table: string
  action: 'select' | 'update' | 'upsert' | 'insert' | 'delete'
  values?: Record<string, unknown>
  filters: Array<[string, string, unknown]>
}

interface DbState {
  quote?: Record<string, unknown> | null
  quoteReadFails?: boolean
  quoteWriteFails?: boolean
  setup?: { status: string } | null
  setupWriteFails?: boolean
  /** The row the 5-minute check keeps (ops_alerts, kind queue_watch) */
  watch?: { last_sent_at: string } | null
  watchFails?: boolean
  watchHangs?: boolean
  /** claim_ops_alert's answer; 'down' = the database cannot say */
  claim?: { send: boolean; held_back: number } | 'down'
}

/** A stand-in for the service-role client: every chain is recorded and answered from `state` */
function fakeDb(state: DbState = {}) {
  const ops: Op[] = []
  const rpcs: Array<{ name: string; args: unknown }> = []
  const from = (table: string) => {
    const op: Op = { table, action: 'select', filters: [] }
    ops.push(op)
    const statusAllows = (current: unknown): boolean => {
      const filter = op.filters.find(([, column]) => column === 'status')
      if (!filter) return true
      return filter[0] === 'in' ? (filter[2] as unknown[]).includes(current) : filter[2] === current
    }
    const answer = async (): Promise<{ data: unknown; error: { message: string; code?: string } | null }> => {
      if (table === 'quotes') {
        if (op.action === 'select') {
          if (state.quoteReadFails) return { data: null, error: { message: 'down', code: '57P01' } }
          return state.quote ? { data: { ...state.quote }, error: null } : { data: null, error: { message: 'no rows', code: 'PGRST116' } }
        }
        if (state.quoteWriteFails) return { data: null, error: { message: 'down' } }
        if (!state.quote || !statusAllows(state.quote.status)) return { data: [], error: null }
        Object.assign(state.quote, op.values)
        return { data: [{ id: 'qte' }], error: null }
      }
      if (table === 'setup_jobs') {
        if (state.setupWriteFails) return { data: null, error: { message: 'down' } }
        if (!state.setup || !statusAllows(state.setup.status)) return { data: [], error: null }
        Object.assign(state.setup, op.values)
        return { data: [{ id: 'sjob' }], error: null }
      }
      if (table === 'ops_alerts') {
        if (state.watchHangs) return new Promise(() => undefined)
        if (state.watchFails) return { data: null, error: { message: 'down' } }
        return { data: state.watch ?? null, error: null }
      }
      return { data: null, error: null }
    }
    const chain: Record<string, unknown> = {
      update: (values: Record<string, unknown>) => ((op.action = 'update'), (op.values = values), proxy),
      upsert: (values: Record<string, unknown>) => ((op.action = 'upsert'), (op.values = values), proxy),
      insert: (values: Record<string, unknown>) => ((op.action = 'insert'), (op.values = values), proxy),
      delete: () => ((op.action = 'delete'), proxy),
      eq: (column: string, value: unknown) => (op.filters.push(['eq', column, value]), proxy),
      in: (column: string, value: unknown) => (op.filters.push(['in', column, value]), proxy),
      single: () => answer(),
      maybeSingle: () => answer(),
      then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => answer().then(resolve, reject),
    }
    // any other step of a chain (select, order, limit, abortSignal …) changes nothing here
    const proxy: unknown = new Proxy(chain, { get: (target, name: string) => (name in target ? target[name] : () => proxy) })
    return proxy
  }
  const db = {
    from,
    rpc: async (name: string, args: unknown) => {
      rpcs.push({ name, args })
      if (state.claim === 'down') return { data: null, error: { message: 'down' } }
      return { data: [state.claim ?? { send: true, held_back: 0 }], error: null }
    },
    auth: { admin: { getUserById: async () => ({ data: null }) } },
  }
  const writes = (table: string) => ops.filter((op) => op.table === table && op.action !== 'select')
  return { db: db as never, ops, rpcs, writes, state }
}

const quoteRow = (status: string, extra: Record<string, unknown> = {}) => ({
  tenant_id: 'tnt_0123456789abcdef01234567',
  status,
  customer_json: { ...CUSTOMER },
  content_json: { takeoff: { kept: true } },
  is_test: false,
  is_demo: false,
  tenant: { name: 'Fixture Business', notification_email: 'office@business.test', is_demo: false },
  service: { name: 'Service Alpha' },
  ...extra,
})

const QUOTE_ID = 'qte_0123456789abcdef01234567'
const TENANT_ID = 'tnt_0123456789abcdef01234567'
const quoteJob = { quoteId: QUOTE_ID, quoteRequestId: 'qr_0123456789abcdef01234567', tenantId: TENANT_ID, timestamp: 1, quoteToken: 'tok_secret_link_value' }

function message(body: unknown, attempts = 1) {
  return { body, attempts, ack: vi.fn(), retry: vi.fn() }
}

interface Sent {
  url: string
  body: string
  headers: Record<string, string>
  signal?: AbortSignal
}

/** Every request the code makes to the outside, by where it goes */
function stubOutside(answers: { postmark?: () => Response | Promise<Response>; webhook?: () => Response | Promise<Response>; tracker?: () => Response | Promise<Response> } = {}) {
  const sent: Sent[] = []
  const fetchMock = vi.fn(async (input: unknown, init?: { body?: unknown; headers?: Record<string, string>; signal?: AbortSignal }) => {
    const url = String(input)
    sent.push({ url, body: typeof init?.body === 'string' ? init.body : '', headers: init?.headers ?? {}, signal: init?.signal })
    if (url.includes('api.postmarkapp.com')) return answers.postmark ? answers.postmark() : new Response(JSON.stringify({ MessageID: 'm1' }), { status: 200 })
    if (url.startsWith('https://hooks.chat.test')) return answers.webhook ? answers.webhook() : new Response('ok', { status: 200 })
    if (url.includes('ingest.tracker.test')) return answers.tracker ? answers.tracker() : new Response('{}', { status: 200 })
    return new Response('not found', { status: 404 })
  })
  vi.stubGlobal('fetch', fetchMock)
  const to = (part: string) => sent.filter((request) => request.url.includes(part))
  return { sent, fetchMock, emails: () => to('api.postmarkapp.com'), hooks: () => to('hooks.chat.test'), reports: () => to('ingest.tracker.test') }
}

function captureLogs() {
  const lines: string[] = []
  const keep = (...args: unknown[]) => void lines.push(args.map((a) => (typeof a === 'string' ? a : a instanceof Error ? a.message : JSON.stringify(a))).join(' '))
  vi.spyOn(console, 'log').mockImplementation(keep)
  vi.spyOn(console, 'warn').mockImplementation(keep)
  vi.spyOn(console, 'error').mockImplementation(keep)
  return lines
}

const noWait = async () => undefined
const config = { apiToken: SECRETS.POSTMARK_API_TOKEN, fromEmail: 'quotes@sender.test' }
const mail = { from: { kind: 'business' as const }, to: CUSTOMER.email, subject: 'Your quote', htmlBody: '<p>Hello</p>', tag: 'quote-customer' }

beforeEach(() => {
  currentDb = null
  forgetHealth()
  onEmailFailure(null)
  processQuote.mockReset()
})

afterEach(() => {
  onEmailFailure(null)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

// ───────────────────────────── D2: Postmark ─────────────────────────────

describe('D2: an email request has a time limit and one retry', () => {
  it('the numbers: 5 s a try, 0.5 s between, two tries; so 10.5 s at the very worst, and 5.5 s more for the alert', () => {
    expect([POSTMARK_TIMEOUT_MS, POSTMARK_RETRY_WAIT_MS, POSTMARK_TRIES]).toEqual([5000, 500, 2])
    expect(POSTMARK_TIMEOUT_MS * POSTMARK_TRIES + POSTMARK_RETRY_WAIT_MS).toBe(10_500)
    expect(EMAIL_ALERT_WAIT_MS).toBe(5500)
    // the alert's wait covers the webhook's own limit
    expect(EMAIL_ALERT_WAIT_MS).toBeGreaterThan(OPS_ALERT_WEBHOOK_TIMEOUT_MS)
  })

  it('what is worth one more try: too many requests and the service’s own faults; nothing else', () => {
    expect([429, 500, 502, 503, 504].map(isTransientStatus)).toEqual([true, true, true, true, true])
    expect([400, 401, 403, 404, 413, 422].map(isTransientStatus)).toEqual([false, false, false, false, false, false])
    // the web app's rule for an address the service refuses
    expect([refusalOf(406), refusalOf(300), refusalOf(0), refusalOf(10), refusalOf(undefined)]).toEqual(['inactive', 'invalid', undefined, undefined, undefined])
  })

  it('an email that goes the first time is one request, with a time limit, and no wait', async () => {
    const out = stubOutside()
    const wait = vi.fn(noWait)
    expect(await sendEmail(config, mail, { wait })).toEqual({ success: true, messageId: 'm1' })
    expect(out.emails()).toHaveLength(1)
    expect(out.emails()[0]!.signal).toBeInstanceOf(AbortSignal)
    expect(wait).not.toHaveBeenCalled()
  })

  it('a 503 is tried once more after the wait, and the second answer is the result', async () => {
    captureLogs()
    let n = 0
    const out = stubOutside({ postmark: () => (++n === 1 ? new Response('{}', { status: 503 }) : new Response(JSON.stringify({ MessageID: 'm2' }), { status: 200 })) })
    const wait = vi.fn(noWait)
    const failures: EmailFailure[] = []
    onEmailFailure((failure) => void failures.push(failure))
    expect(await sendEmail(config, mail, { wait })).toEqual({ success: true, messageId: 'm2' })
    expect(out.emails()).toHaveLength(2)
    expect(wait).toHaveBeenCalledTimes(1)
    expect(wait).toHaveBeenCalledWith(POSTMARK_RETRY_WAIT_MS)
    // the same email both times
    expect(out.emails()[1]!.body).toBe(out.emails()[0]!.body)
    expect(failures).toEqual([])
  })

  it('a 429 and a network error are tried once more too; never a third time', async () => {
    captureLogs()
    const busy = stubOutside({ postmark: () => new Response('{}', { status: 429 }) })
    expect((await sendEmail(config, mail, { wait: noWait })).success).toBe(false)
    expect(busy.emails()).toHaveLength(2)

    const down = stubOutside({
      postmark: () => {
        throw new TypeError('fetch failed')
      },
    })
    expect(await sendEmail(config, mail, { wait: noWait })).toEqual({ success: false, error: 'fetch failed' })
    expect(down.emails()).toHaveLength(2)
  })

  it('a refusal is never tried again: the address (406, 300) or the request itself (401, 422)', async () => {
    captureLogs()
    const failures: EmailFailure[] = []
    onEmailFailure((failure) => void failures.push(failure))
    const wait = vi.fn(noWait)

    const inactive = stubOutside({ postmark: () => new Response(JSON.stringify({ ErrorCode: 406, Message: `Found inactive addresses: ${CUSTOMER.email}.` }), { status: 422 }) })
    const refused = await sendEmail(config, mail, { wait })
    expect(refused.success).toBe(false)
    expect(refused.refused).toBe('inactive')
    expect(refused.error).not.toContain(CUSTOMER.email)
    expect(inactive.emails()).toHaveLength(1)

    const invalid = stubOutside({ postmark: () => new Response(JSON.stringify({ ErrorCode: 300, Message: 'Invalid email request' }), { status: 422 }) })
    expect((await sendEmail(config, mail, { wait })).refused).toBe('invalid')
    expect(invalid.emails()).toHaveLength(1)
    // an address the service refuses is one customer's address, not a fault to alert the owner about
    expect(failures).toEqual([])

    const badToken = stubOutside({ postmark: () => new Response(JSON.stringify({ ErrorCode: 10, Message: 'Bad or missing Server API token.' }), { status: 401 }) })
    const result = await sendEmail(config, mail, { wait })
    expect(result).toEqual({ success: false, error: 'Bad or missing Server API token.' })
    expect(badToken.emails()).toHaveLength(1)
    expect(wait).not.toHaveBeenCalled()
    // …but a request the service refuses for a reason of ours IS told
    expect(failures).toEqual([{ tag: 'quote-customer', answer: 'HTTP 401', tries: 1 }])
  })

  it('a last failure is logged and told with the kind of email and the answer, never the address', async () => {
    const lines = captureLogs()
    stubOutside({ postmark: () => new Response(JSON.stringify({ Message: `Could not deliver to ${CUSTOMER.email}` }), { status: 503 }) })
    const failures: EmailFailure[] = []
    onEmailFailure((failure) => void failures.push(failure))
    const result = await sendEmail(config, mail, { wait: noWait })
    expect(result.success).toBe(false)
    expect(failures).toEqual([{ tag: 'quote-customer', answer: 'HTTP 503', tries: 2 }])
    const all = lines.join('\n') + JSON.stringify(failures) + JSON.stringify(result)
    expect(all).not.toContain(CUSTOMER.email)
    expect(all).not.toContain(SECRETS.POSTMARK_API_TOKEN)
    expect(lines.some((line) => line.includes('[Postmark] API error after 2 tries'))).toBe(true)
  })

  it('no answer in time is a passing failure: the request is stopped at its limit and made once more', async () => {
    captureLogs()
    const out = stubOutside({
      postmark: () => {
        const error = new Error('The operation was aborted due to timeout')
        error.name = 'TimeoutError'
        throw error
      },
    })
    const failures: EmailFailure[] = []
    onEmailFailure((failure) => void failures.push(failure))
    expect((await sendEmail(config, mail, { wait: noWait })).success).toBe(false)
    expect(out.emails()).toHaveLength(2)
    expect(failures).toEqual([{ tag: 'quote-customer', answer: 'TimeoutError', tries: 2 }])
  })

  it('a listener that throws, or that is slow, cannot break the sender', async () => {
    captureLogs()
    stubOutside({ postmark: () => new Response('{}', { status: 500 }) })
    onEmailFailure(() => {
      throw new Error('listener broke')
    })
    expect((await sendEmail(config, mail, { wait: noWait })).success).toBe(false)
  })

  it('an email that fails for good raises the owner’s email_failed alert on the webhook, and the alert’s own email never raises another', async () => {
    captureLogs()
    const out = stubOutside({ postmark: () => new Response('{}', { status: 503 }) })
    const db = fakeDb()
    watchEmailFailures({ ...mailEnv, ALERT_EMAIL: ALERT_TO, OPS_ALERT_WEBHOOK_URL: WEBHOOK }, () => db.db, (cfg, msg) => sendEmail(cfg, msg, { wait: noWait }))
    expect((await sendEmail(config, mail, { wait: noWait })).success).toBe(false)
    // the customer's email twice, then the alert's own email twice (the service is down for it too): four, not an endless round
    expect(out.emails()).toHaveLength(4)
    expect(db.rpcs).toEqual([{ name: 'claim_ops_alert', args: { p_kind: 'email_failed', p_every_seconds: 3600 } }])
    expect(out.hooks()).toHaveLength(1)
    const posted = JSON.parse(out.hooks()[0]!.body) as { text: string; source: string; at: string }
    expect(posted.source).toBe('worker')
    expect(posted.text).toContain('An email could not be sent')
    expect(posted.text).toContain('Email: quote-customer')
    expect(posted.text).toContain('Result: HTTP 503')
    expect(posted.text).not.toContain(CUSTOMER.email)
    expect(emailFailedAlert({ tag: 'quote-business', answer: 'TypeError', tries: 2 })).toEqual({ kind: 'email_failed', details: { Email: 'quote-business', Result: 'TypeError', Tries: 2, From: 'the worker' } })
  })

  it('the sender waits for that alert a bounded time only', async () => {
    captureLogs()
    vi.useFakeTimers()
    // the email service refuses at once; the webhook never answers
    const out = stubOutside({ postmark: () => new Response('{}', { status: 500 }), webhook: () => new Promise<Response>(() => undefined) })
    const db = fakeDb()
    watchEmailFailures({ ...mailEnv, OPS_ALERT_WEBHOOK_URL: WEBHOOK }, () => db.db)
    let done = false
    const sending = sendEmail(config, mail, { wait: noWait }).then((result) => {
      done = true
      return result
    })
    await vi.advanceTimersByTimeAsync(EMAIL_ALERT_WAIT_MS - 100)
    expect(out.hooks()).toHaveLength(1)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(200)
    expect(done).toBe(true)
    expect((await sending).success).toBe(false)
  })

  it('the entry file sets the listener for every invocation, and the pipeline’s own senders are untouched', () => {
    const guard = read('src/guard.ts')
    expect(guard).toContain('watchEmailFailures(env, () => supabaseOf(env))')
    expect(read('src/index.ts')).toMatch(/export default guarded\(worker, /)
    // one place makes the request: no second sender without the limit and the retry
    const sources = ['src/email/index.ts', 'src/failed-quote.ts', 'src/ops-alert.ts', 'src/support.ts', 'src/dead-letters.ts'].map(read).join('\n')
    expect(sources).not.toContain('api.postmarkapp.com')
    expect(read('src/email/postmark.ts').match(/fetch\)\(POSTMARK_API_URL/g)).toHaveLength(1)
    expect(read('src/email/postmark.ts')).toContain('signal: AbortSignal.timeout(deps.timeoutMs ?? POSTMARK_TIMEOUT_MS)')
  })
})

// ───────────────────────────── D6: two channels ─────────────────────────────

describe('D6: the owner’s alerts go by email and by webhook', () => {
  const alert = { kind: 'worker_error' as OpsAlertKind, details: { Where: 'the queue', Error: 'TypeError' } }

  it('both are tried for one alert, under one claim of the hour', async () => {
    captureLogs()
    const out = stubOutside()
    const db = fakeDb({ claim: { send: true, held_back: 3 } })
    const send = vi.fn(async () => ({ success: true }))
    expect(await sendOpsAlert(db.db, { ...mailEnv, ALERT_EMAIL: ALERT_TO, OPS_ALERT_WEBHOOK_URL: WEBHOOK }, alert, send)).toBe('sent')
    expect(send).toHaveBeenCalledTimes(1)
    expect((send.mock.calls[0] as unknown as [unknown, { to: string; tag: string }])[1]).toMatchObject({ to: ALERT_TO, tag: 'ops-alert' })
    expect(db.rpcs).toHaveLength(1)
    expect(out.hooks()).toHaveLength(1)
    const request = out.hooks()[0]!
    expect(request.url).toBe(WEBHOOK)
    expect(request.headers['Content-Type']).toBe('application/json')
    expect(request.signal).toBeInstanceOf(AbortSignal)
    const body = JSON.parse(request.body) as Record<string, string>
    expect(Object.keys(body).sort()).toEqual(['at', 'source', 'text'])
    expect(body.source).toBe('worker')
    expect(Number.isNaN(Date.parse(body.at!))).toBe(false)
    expect(body.text).toContain('The pricing worker hit an error')
    expect(body.text).toContain('Where: the queue | Error: TypeError')
    expect(body.text).toContain('3 more of this kind in the last hour')
  })

  it('neither waits for the other: the webhook is posted while the email is still on its way', async () => {
    captureLogs()
    const out = stubOutside()
    let release: (value: { success: boolean }) => void = () => undefined
    const send = vi.fn(() => new Promise<{ success: boolean }>((resolve) => (release = resolve)))
    const raised = sendOpsAlert(fakeDb().db, { ...mailEnv, ALERT_EMAIL: ALERT_TO, OPS_ALERT_WEBHOOK_URL: WEBHOOK }, alert, send)
    await vi.waitFor(() => expect(out.hooks()).toHaveLength(1))
    expect(send).toHaveBeenCalledTimes(1)
    release({ success: true })
    expect(await raised).toBe('sent')
  })

  it('one channel down is not a silent day: sent when either went, failed only when both did', async () => {
    captureLogs()
    const env = { ...mailEnv, ALERT_EMAIL: ALERT_TO, OPS_ALERT_WEBHOOK_URL: WEBHOOK }
    // the email service is down; the webhook goes
    stubOutside()
    expect(await sendOpsAlert(fakeDb().db, env, alert, vi.fn(async () => ({ success: false, error: 'HTTP 503' })))).toBe('sent')
    // the webhook is down; the email goes
    stubOutside({ webhook: () => new Response('no', { status: 500 }) })
    expect(await sendOpsAlert(fakeDb().db, env, alert, vi.fn(async () => ({ success: true })))).toBe('sent')
    // both down
    stubOutside({
      webhook: () => {
        throw new TypeError('fetch failed')
      },
    })
    expect(await sendOpsAlert(fakeDb().db, env, alert, vi.fn(async () => ({ success: false })))).toBe('failed')
  })

  it('never throws, whatever the channels do', async () => {
    captureLogs()
    stubOutside({
      webhook: () => {
        throw new Error('boom')
      },
    })
    const send = vi.fn(async () => {
      throw new Error('boom')
    })
    await expect(sendOpsAlert(fakeDb({ claim: 'down' }).db, { ...mailEnv, ALERT_EMAIL: ALERT_TO, OPS_ALERT_WEBHOOK_URL: WEBHOOK }, alert, send, new Map())).resolves.toBe('failed')
  })

  it('the webhook alone is enough (no address, or no email service), and without either alerts are off', async () => {
    captureLogs()
    const out = stubOutside()
    const send = vi.fn(async () => ({ success: true }))
    // no alert address
    expect(await sendOpsAlert(fakeDb().db, { ...mailEnv, OPS_ALERT_WEBHOOK_URL: WEBHOOK }, alert, send)).toBe('sent')
    // no email service at all
    expect(await sendOpsAlert(fakeDb().db, { ALERT_EMAIL: ALERT_TO, OPS_ALERT_WEBHOOK_URL: WEBHOOK, ENVIRONMENT: 'production' }, alert, send)).toBe('sent')
    expect(send).not.toHaveBeenCalled()
    expect(out.hooks()).toHaveLength(2)
    // neither: exactly as before T-225
    const none = fakeDb()
    expect(await sendOpsAlert(none.db, mailEnv, alert, send)).toBe('off')
    expect(await sendOpsAlert(none.db, { ALERT_EMAIL: ALERT_TO }, alert, send)).toBe('off')
    expect(none.rpcs).toHaveLength(0)
    expect(out.hooks()).toHaveLength(2)
  })

  it('the hour’s limit holds both back, and an address that is not https is not posted to in production', async () => {
    captureLogs()
    const out = stubOutside()
    const send = vi.fn(async () => ({ success: true }))
    expect(await sendOpsAlert(fakeDb({ claim: { send: false, held_back: 1 } }).db, { ...mailEnv, ALERT_EMAIL: ALERT_TO, OPS_ALERT_WEBHOOK_URL: WEBHOOK }, alert, send)).toBe('held')
    expect(send).not.toHaveBeenCalled()
    expect(out.hooks()).toHaveLength(0)
    expect(await sendOpsAlert(fakeDb().db, { ENVIRONMENT: 'production', OPS_ALERT_WEBHOOK_URL: 'http://hooks.chat.test/plain' }, alert, send)).toBe('off')
    expect(out.sent).toHaveLength(0)
  })

  it('the webhook’s address is never logged', async () => {
    const lines = captureLogs()
    stubOutside({ webhook: () => new Response('no', { status: 403 }) })
    await sendOpsAlert(fakeDb().db, { ...mailEnv, OPS_ALERT_WEBHOOK_URL: WEBHOOK }, alert)
    expect(lines.join('\n')).toContain('the webhook channel failed: HTTP 403')
    expect(lines.join('\n')).not.toContain('hooks.chat.test')
  })

  it('the setting is a name in the worker’s settings file, never a value, and is in the entry file’s types', () => {
    const toml = read('wrangler.toml')
    expect(toml).toMatch(/^# - OPS_ALERT_WEBHOOK_URL \(optional, T-225/m)
    expect(toml).toMatch(/^# - SENTRY_DSN \(optional, T-225/m)
    for (const name of ['OPS_ALERT_WEBHOOK_URL', 'SENTRY_DSN']) {
      expect(toml, name).not.toMatch(new RegExp(`^\\s*${name}\\s*=`, 'm'))
      expect(read('src/index.ts'), name).toMatch(new RegExp(`^  ${name}\\?: string$`, 'm'))
    }
    expect(toml).not.toMatch(/https:\/\/hooks\.|ingest\.sentry\.io/)
  })
})

// ───────────────────────────── D4: dead letters ─────────────────────────────

describe('D4: the dead-letter queue has a consumer', () => {
  const env = { ...mailEnv, ALERT_EMAIL: ALERT_TO, OPS_ALERT_WEBHOOK_URL: WEBHOOK, SENTRY_DSN: DSN } as Env
  const dlq = (m: ReturnType<typeof message>, queue = 'quote-jobs-dlq') => ({ queue, messages: [m], retryAll: vi.fn(), ackAll: vi.fn() }) as unknown as MessageBatch<never>

  it('which queue a batch came from decides: only a dead-letter queue’s batch is handled here', () => {
    expect(['quote-jobs-dlq', 'quote-jobs-local-dlq'].map(isDeadLetterQueue)).toEqual([true, true])
    expect(['quote-jobs', 'quote-jobs-local', '', undefined, null, 7].map(isDeadLetterQueue)).toEqual([false, false, false, false, false, false])
    expect(DEAD_QUOTE_SENTENCE).toBe("We couldn't price this one. Please check it.")
  })

  it('what a dead message was: its kind and its ids, nothing else of it', () => {
    expect(deadJobOf(quoteJob)).toEqual({ job: 'quote', ids: { Quote: QUOTE_ID, Business: TENANT_ID }, quoteId: QUOTE_ID })
    expect(deadJobOf({ kind: 'setup_job', jobId: 'sjob_26b84aefc8f1feeda247adbc', tenantId: TENANT_ID })).toMatchObject({ job: 'setup_job', ids: { 'Setup job': 'sjob_26b84aefc8f1feeda247adbc', Business: TENANT_ID } })
    expect(deadJobOf({ kind: 'support_sort', id: 'rep-1', help: 'the customer wrote this' })).toEqual({ job: 'support_sort', ids: { Report: 'rep-1' } })
    expect(deadJobOf({ kind: 'feature_title', id: 'feat-1' })).toEqual({ job: 'feature_title', ids: { Request: 'feat-1' } })
    expect(deadJobOf({ kind: 'assistant_reread', tenantId: TENANT_ID, sourceId: 'src_0123456789' })).toEqual({ job: 'assistant_reread', ids: { Source: 'src_0123456789', Business: TENANT_ID } })
    expect(deadJobOf({ kind: 'assistant_nudge', tenantId: TENANT_ID, callId: 'call_0123456789' })).toEqual({ job: 'assistant_nudge', ids: { Call: 'call_0123456789', Business: TENANT_ID } })
    // a kind added later is named, with its ids when they have the usual names; nothing else of it is read
    expect(deadJobOf({ kind: 'data_export', exportId: 'exp_0123456789abcdef01234567', tenantId: TENANT_ID, email: CUSTOMER.email, note: 'free text' })).toEqual({ job: 'data_export', ids: { Export: 'exp_0123456789abcdef01234567', Business: TENANT_ID } })
    expect(deadJobOf({ kind: 'something_new', id: `not an id ${CUSTOMER.email}` })).toEqual({ job: 'something_new', ids: {} })
    for (const odd of [null, 'text', 7, {}, { kind: 'Not A Kind!' }, { quoteId: `x' or ${CUSTOMER.email}` }]) expect(deadJobOf(odd)).toEqual({ job: 'unknown', ids: {} })
  })

  it('a dead quote job marks the quote failed with the plain sentence, tells the business once, alerts the owner once, and is acked', async () => {
    const lines = captureLogs()
    const out = stubOutside()
    const db = fakeDb({ quote: quoteRow('generating') })
    currentDb = db.db
    const m = message(quoteJob, 1)
    await worker.queue(dlq(m), env)

    // marked, through the one existing way, and only while it was still waiting
    expect(db.state.quote!.status).toBe('failed')
    const content = db.state.quote!.content_json as Record<string, unknown>
    expect(content.error).toBe(DEAD_QUOTE_SENTENCE)
    expect(typeof content.failedAt).toBe('string')
    expect(typeof content.failedNotifiedAt).toBe('string')
    expect(content.takeoff).toEqual({ kept: true })
    const writes = db.writes('quotes')
    expect(writes[0]!.values!.status).toBe('failed')
    expect(writes[0]!.filters).toEqual([['eq', 'id', QUOTE_ID], ['in', 'status', ['queued', 'generating']]])
    // the second write is only the email's stamp, and only while the quote is still failed
    expect(writes).toHaveLength(2)
    expect(writes[1]!.values!.status).toBeUndefined()
    expect(writes[1]!.filters).toEqual([['eq', 'id', QUOTE_ID], ['eq', 'status', 'failed']])

    // the business: the email every failed request gets (who asked, where it is), once; then the owner's alert
    const emails = out.emails().map((request) => JSON.parse(request.body) as { To: string; Tag: string; Subject: string; HtmlBody: string })
    expect(emails.map((email) => email.Tag)).toEqual(['quote-failed', 'ops-alert'])
    expect(emails[0]!.To).toBe('office@business.test')
    expect(emails[0]!.HtmlBody).toContain(`https://app.test/app/quotes/${QUOTE_ID}`)
    // the owner: ONE alert for the message, on both channels, with the kind and the ids only
    expect(db.rpcs).toEqual([{ name: 'claim_ops_alert', args: { p_kind: 'dead_letter', p_every_seconds: 3600 } }])
    expect(emails[1]!.To).toBe(ALERT_TO)
    expect(out.hooks()).toHaveLength(1)
    const text = (JSON.parse(out.hooks()[0]!.body) as { text: string }).text
    expect(text).toContain('A job ended in the dead-letter queue')
    expect(text).toContain('Where: a job ended in the dead-letter queue')
    expect(text).toContain('Job: quote')
    expect(text).toContain(`Quote: ${QUOTE_ID}`)
    expect(text).toContain(`Business: ${TENANT_ID}`)
    expect(text).toContain('What was done: the quote was marked failed and the business emailed')
    // one error report, with ids and nothing of the customer
    expect(out.reports()).toHaveLength(1)
    const report = out.reports()[0]!.body
    expect(report).toContain('DeadLetter')
    expect(report).toContain(QUOTE_ID)
    for (const outside of [text, emails[1]!.HtmlBody, report, lines.join('\n')]) {
      expect(outside).not.toContain(CUSTOMER.email)
      expect(outside).not.toContain(CUSTOMER.name)
      expect(outside).not.toContain('415 555')
      expect(outside).not.toContain(quoteJob.quoteToken)
    }
    // never run again, never put back
    expect(processQuote).not.toHaveBeenCalled()
    expect(m.ack).toHaveBeenCalledTimes(1)
    expect(m.retry).not.toHaveBeenCalled()
  })

  it('a quote that was priced, sent or already marked in the meantime is never touched, and nobody is told it failed', async () => {
    captureLogs()
    for (const status of ['sent', 'pending_review', 'viewed', 'accepted', 'paid', 'failed', 'awaiting_clarification']) {
      const out = stubOutside()
      const db = fakeDb({ quote: quoteRow(status) })
      currentDb = db.db
      const m = message(quoteJob, 1)
      await worker.queue(dlq(m), env)
      expect(db.state.quote!.status, status).toBe(status)
      expect(db.writes('quotes'), status).toHaveLength(0)
      // no "could not be priced" email to the business; the owner still hears that a job died
      const tags = out.emails().map((request) => (JSON.parse(request.body) as { Tag: string }).Tag)
      expect(tags, status).toEqual(['ops-alert'])
      expect(db.rpcs.map((call) => (call.args as { p_kind: string }).p_kind), status).toEqual(['dead_letter'])
      const text = (JSON.parse(out.hooks()[0]!.body) as { text: string }).text
      expect(text, status).toContain(`What was done: the quote was left as it is (${status})`)
      expect(m.ack, status).toHaveBeenCalledTimes(1)
    }
  })

  it('a quote priced between the look and the write is not marked either (the write names the states it may change)', async () => {
    captureLogs()
    stubOutside()
    const db = fakeDb({ quote: quoteRow('generating') })
    const send = vi.fn(async () => ({ success: true }))
    // the pipeline finishes just after markQuoteFailed has read the row
    const racing = {
      ...(db.db as unknown as Record<string, unknown>),
      from: (table: string) => {
        const chain = (db.db as unknown as { from(t: string): unknown }).from(table)
        if (table === 'quotes' && db.ops.filter((op) => op.table === 'quotes').length === 2) db.state.quote!.status = 'sent'
        return chain
      },
    }
    const result = await markQuoteFailed(racing as never, mailEnv, QUOTE_ID, DEAD_QUOTE_SENTENCE, send, { onlyIfWaiting: true, ownerAlert: false })
    expect(result).toEqual({ marked: false, emailed: false, left: 'changed in the meantime' })
    expect(db.state.quote!.status).toBe('sent')
    expect((db.state.quote!.content_json as Record<string, unknown>).error).toBeUndefined()
    expect(send).not.toHaveBeenCalled()
  })

  it('a quote that is not there is acked with an alert; the ordinary way of marking a failed quote is unchanged', async () => {
    captureLogs()
    const out = stubOutside()
    const none = fakeDb({ quote: null })
    const m = message(quoteJob, 1)
    const result = await handleDeadLetter(m, env, none.db)
    expect(result).toMatchObject({ job: 'quote', done: 'the quote was left as it is (not found)', then: 'acked', marked: false })
    expect(out.hooks()).toHaveLength(1)
    expect(m.ack).toHaveBeenCalledTimes(1)

    // without the guard (a job's own last failure): any state is marked, in one write by id, as before
    const db = fakeDb({ quote: quoteRow('sent') })
    const send = vi.fn(async () => ({ success: true }))
    expect(await markQuoteFailed(db.db, mailEnv, QUOTE_ID, 'the model timed out', send)).toEqual({ marked: true, emailed: true })
    expect(db.writes('quotes')).toHaveLength(1)
    expect(db.writes('quotes')[0]!.filters).toEqual([['eq', 'id', QUOTE_ID]])
  })

  it('a dead setup job is finished as failed with the page’s own "lost" words, only while it is unfinished', async () => {
    captureLogs()
    const job = { kind: 'setup_job', jobId: 'sjob_26b84aefc8f1feeda247adbc', tenantId: TENANT_ID }
    for (const status of ['queued', 'working']) {
      const out = stubOutside()
      const db = fakeDb({ setup: { status } })
      const m = message(job)
      const result = await handleDeadLetter(m, env, db.db)
      expect(result).toMatchObject({ job: 'setup_job', done: 'the setup job was marked failed', then: 'acked', marked: true })
      const write = db.writes('setup_jobs')[0]!
      expect(write.values).toMatchObject({ status: 'failed', result_json: null, error_code: 'lost', error_message: SETUP_JOB_MESSAGES.lost })
      expect(write.filters).toEqual([['eq', 'id', job.jobId], ['eq', 'tenant_id', TENANT_ID], ['in', 'status', ['queued', 'working']]])
      expect((JSON.parse(out.hooks()[0]!.body) as { text: string }).text).toContain('Job: setup_job | Setup job: sjob_26b84aefc8f1feeda247adbc')
      expect(m.ack).toHaveBeenCalledTimes(1)
    }
    stubOutside()
    const finished = fakeDb({ setup: { status: 'done' } })
    const m = message(job)
    expect((await handleDeadLetter(m, env, finished.db)).done).toBe('the setup job was left as it is (already finished, or not there)')
    expect(finished.state.setup!.status).toBe('done')
    expect(m.ack).toHaveBeenCalledTimes(1)
  })

  it('every other kind alerts and is acked: support jobs, website re-reads, reminders, and kinds not known here', async () => {
    captureLogs()
    const bodies: Array<[unknown, string]> = [
      [{ kind: 'support_sort', id: 'rep-1' }, 'Job: support_sort | Report: rep-1'],
      [{ kind: 'feature_title', id: 'feat-1' }, 'Job: feature_title | Request: feat-1'],
      [{ kind: 'assistant_reread', tenantId: TENANT_ID, sourceId: 'src_0123456789' }, 'Job: assistant_reread | Source: src_0123456789'],
      [{ kind: 'assistant_nudge', tenantId: TENANT_ID, callId: 'call_0123456789' }, 'Job: assistant_nudge | Call: call_0123456789'],
      [{ kind: 'data_export', exportId: 'exp_0123456789abcdef01234567', tenantId: TENANT_ID }, 'Job: data_export | Export: exp_0123456789abcdef01234567'],
      ['not a job at all', 'Job: unknown'],
    ]
    for (const [body, said] of bodies) {
      const out = stubOutside()
      const db = fakeDb()
      currentDb = db.db
      const m = message(body)
      await worker.queue(dlq(m, 'quote-jobs-local-dlq'), env)
      expect(db.ops.filter((op) => op.action !== 'select'), said).toHaveLength(0)
      expect(db.rpcs.map((call) => (call.args as { p_kind: string }).p_kind), said).toEqual(['dead_letter'])
      const text = (JSON.parse(out.hooks()[0]!.body) as { text: string }).text
      expect(text, said).toContain(said)
      expect(text, said).toContain('What was done: nothing to mark')
      expect(out.reports(), said).toHaveLength(1)
      expect(m.ack, said).toHaveBeenCalledTimes(1)
      expect(m.retry, said).not.toHaveBeenCalled()
    }
    expect(processQuote).not.toHaveBeenCalled()
  })

  it('a mark that cannot be written is tried again later, a bounded number of times, and then told plainly', async () => {
    captureLogs()
    expect([DEAD_LETTER_TRIES, DEAD_LETTER_RETRY_SECONDS]).toEqual([3, 300])
    for (const state of [{ quote: quoteRow('generating'), quoteWriteFails: true }, { quoteReadFails: true }] as DbState[]) {
      const out = stubOutside()
      const db = fakeDb(state)
      const early = message(quoteJob, 1)
      expect(await handleDeadLetter(early, env, db.db)).toMatchObject({ then: 'again', marked: false })
      expect(early.retry).toHaveBeenCalledWith({ delaySeconds: DEAD_LETTER_RETRY_SECONDS })
      expect(early.ack).not.toHaveBeenCalled()
      // not told yet: the alert goes with the delivery that ends the message
      expect(out.sent).toHaveLength(0)

      const last = message(quoteJob, DEAD_LETTER_TRIES)
      const result = await handleDeadLetter(last, env, db.db)
      expect(result).toMatchObject({ then: 'acked', marked: false })
      expect(result.done).toContain('could NOT be marked failed')
      expect(last.ack).toHaveBeenCalledTimes(1)
      expect(last.retry).not.toHaveBeenCalled()
      expect(out.hooks()).toHaveLength(1)
    }
    // no database settings at all: the same (the alert is then limited by this process's own memory of the hour)
    stubOutside()
    const alert = vi.fn(async () => 'sent' as const)
    const first = message(quoteJob, 1)
    expect((await handleDeadLetter(first, env, null, { alert })).then).toBe('again')
    const last = message(quoteJob, DEAD_LETTER_TRIES)
    expect((await handleDeadLetter(last, env, null, { alert })).then).toBe('acked')
    expect(last.ack).toHaveBeenCalledTimes(1)
    expect(alert).toHaveBeenCalledTimes(1)
    expect((alert.mock.calls[0] as unknown as [unknown, unknown, { kind: string; details: Record<string, string> }])[2]).toMatchObject({ kind: 'dead_letter', details: { Job: 'quote', Quote: QUOTE_ID, Business: TENANT_ID } })
  })

  it('never throws and always acks, even when everything it calls throws', async () => {
    captureLogs()
    stubOutside()
    const boom = async () => {
      throw new Error('boom')
    }
    const m = message(quoteJob, DEAD_LETTER_TRIES)
    const result = await handleDeadLetter(m, env, fakeDb().db, { markFailed: boom as never, alert: boom as never, report: boom as never })
    expect(result.then).toBe('acked')
    expect(m.ack).toHaveBeenCalledTimes(1)
  })

  it('a batch from the ordinary queue is not touched by any of this', async () => {
    captureLogs()
    stubOutside()
    processQuote.mockResolvedValue({ success: true })
    currentDb = fakeDb({ quote: quoteRow('queued') }).db
    const m = message(quoteJob, 1)
    await worker.queue({ queue: 'quote-jobs', messages: [m], retryAll: vi.fn() } as unknown as MessageBatch<never>, { ENVIRONMENT: 'production', SUPABASE_URL: 'u', SUPABASE_SERVICE_KEY: 'k' })
    expect(processQuote).toHaveBeenCalledTimes(1)
    expect(m.ack).toHaveBeenCalledTimes(1)
  })

  it('wrangler.toml: both queues name a dead-letter queue, each has its consumer here, and the retry count still reaches the code’s last try', () => {
    const toml = read('wrangler.toml')
    const blocks = toml.split(/\n(?=\[\[)/).filter((block) => /^\[\[(env\.production\.)?queues\.consumers\]\]/.test(block))
    const consumers = blocks.map((block) => ({
      production: block.startsWith('[[env.production.'),
      queue: /^queue = "([^"]+)"$/m.exec(block)?.[1],
      dlq: /^dead_letter_queue = "([^"]+)"$/m.exec(block)?.[1],
      retries: /^max_retries = (\d+)$/m.exec(block)?.[1],
    }))
    expect(consumers).toEqual([
      { production: false, queue: 'quote-jobs-local', dlq: 'quote-jobs-local-dlq', retries: '13' },
      { production: false, queue: 'quote-jobs-local-dlq', dlq: undefined, retries: undefined },
      { production: true, queue: 'quote-jobs', dlq: 'quote-jobs-dlq', retries: '13' },
      { production: true, queue: 'quote-jobs-dlq', dlq: undefined, retries: undefined },
    ])
    // every dead-letter queue named is one this worker reads, and is recognised by its name
    for (const consumer of consumers.filter((c) => c.dlq)) {
      expect(consumers.some((c) => c.queue === consumer.dlq && c.production === consumer.production)).toBe(true)
      expect(isDeadLetterQueue(consumer.dlq)).toBe(true)
      expect(isDeadLetterQueue(consumer.queue)).toBe(false)
      // T-203's rule: the queue gives a message up only after the code's own last try
      expect(Number(consumer.retries)).toBeGreaterThanOrEqual(MAX_DELIVERY_RETRIES)
    }
    // the dead-letter consumer puts a message back at most twice, inside the queue's own default of 3 retries
    expect(DEAD_LETTER_TRIES - 1).toBeLessThanOrEqual(3)
    expect(toml).toContain('The queue\n# `quote-jobs-dlq` must EXIST before a deploy with this block')
  })

  it('the entry file hands a dead-letter batch over before anything else can put it back', () => {
    const entry = read('src/index.ts')
    const queue = entry.slice(entry.indexOf('async queue('), entry.indexOf('async scheduled('))
    const handed = queue.indexOf('if (isDeadLetterQueue(batch.queue)) {')
    expect(handed).toBeGreaterThan(-1)
    expect(handed).toBeLessThan(queue.indexOf('batch.retryAll()'))
    expect(handed).toBeLessThan(queue.indexOf('for (const message of batch.messages)'))
  })
})

// ───────────────────────────── E4: health ─────────────────────────────

describe('E4: the worker’s health answer', () => {
  const NOW = Date.parse('2026-12-02T10:00:00.000Z')
  const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()
  const bucket = (head: () => Promise<unknown> = async () => null) => ({ head: vi.fn(head) })
  const allSet = (extra: Record<string, unknown> = {}) => ({ ENVIRONMENT: 'production', QUOTE_JOBS: { send: vi.fn() }, ASSETS: bucket(), ...extra })

  it('every check passing is ok, with names and states only', async () => {
    const db = fakeDb({ watch: { last_sent_at: minutesAgo(3) } })
    const answer = await checkHealth(allSet(), db.db, { now: () => NOW })
    expect(answer).toEqual({
      ok: true,
      status: 'ok',
      checks: { database: 'ok', queue: 'ok', storage: 'ok', scheduled: 'ok' },
      failed: [],
      scheduledLastRunAt: minutesAgo(3),
      checkedAt: new Date(NOW).toISOString(),
    })
    // the database look is one small read of the row the 5-minute check keeps; nothing is written
    expect(db.ops).toHaveLength(1)
    expect(db.ops[0]).toMatchObject({ table: 'ops_alerts', action: 'select', filters: [['eq', 'kind', 'queue_watch']] })
  })

  it('each check that fails is named, and nothing else is said about it', async () => {
    const fresh = { watch: { last_sent_at: minutesAgo(1) } }
    const cases: Array<[string, Promise<{ ok: boolean; failed: string[]; checks: Record<string, string> }>, string[], Record<string, string>]> = [
      ['the database errors', checkHealth(allSet(), fakeDb({ watchFails: true }).db, { now: () => NOW }), ['database'], { database: 'failed', scheduled: 'not_checked' }],
      ['no database settings', checkHealth(allSet(), null, { now: () => NOW }), ['database'], { database: 'missing' }],
      ['the queue is not bound', checkHealth(allSet({ QUOTE_JOBS: undefined }), fakeDb(fresh).db, { now: () => NOW }), ['queue'], { queue: 'missing' }],
      ['the file store is not bound', checkHealth(allSet({ ASSETS: undefined }), fakeDb(fresh).db, { now: () => NOW }), ['storage'], { storage: 'missing' }],
      ['the file store errors', checkHealth(allSet({ ASSETS: bucket(async () => Promise.reject(new Error(`secret ${SECRETS.SUPABASE_SERVICE_KEY}`))) }), fakeDb(fresh).db, { now: () => NOW }), ['storage'], { storage: 'failed' }],
      ['the 5-minute check has not run lately', checkHealth(allSet(), fakeDb({ watch: { last_sent_at: minutesAgo(SCHEDULED_LATE_MINUTES + 1) } }).db, { now: () => NOW }), ['scheduled'], { scheduled: 'late' }],
      ['the 5-minute check has never run', checkHealth(allSet(), fakeDb({ watch: null }).db, { now: () => NOW }), ['scheduled'], { scheduled: 'late' }],
    ]
    for (const [name, look, failed, states] of cases) {
      const answer = await look
      expect(answer.ok, name).toBe(false)
      expect(answer.failed, name).toEqual(failed)
      expect(answer.checks, name).toMatchObject(states)
      expect(JSON.stringify(answer), name).not.toContain('secret')
    }
  })

  it('the timer is only looked for where there is one: outside production a missing run is not a failure', async () => {
    const answer = await checkHealth(allSet({ ENVIRONMENT: 'development' }), fakeDb({ watch: null }).db, { now: () => NOW })
    expect(answer.ok).toBe(true)
    expect(answer.checks.scheduled).toBe('not_checked')
    expect(SCHEDULED_LATE_MINUTES).toBe(15)
  })

  it('a look that does not come back is given up at its time limit, for the database and for the file store', async () => {
    expect(HEALTH_CHECK_TIMEOUT_MS).toBe(2000)
    const started = Date.now()
    const answer = await checkHealth(allSet({ ASSETS: bucket(() => new Promise(() => undefined)) }), fakeDb({ watchHangs: true }).db, { now: () => NOW, timeoutMs: 30 })
    expect(Date.now() - started).toBeLessThan(1000)
    expect(answer.failed).toEqual(['database', 'storage'])
  })

  it('one look is kept for 30 seconds (5 while something is failing), so asking often costs nothing', async () => {
    expect([HEALTH_KEEP_MS, HEALTH_KEEP_FAILING_MS]).toEqual([30_000, 5_000])
    let clock = NOW
    const db = fakeDb({ watch: { last_sent_at: minutesAgo(1) } })
    const env = allSet()
    for (let i = 0; i < 50; i++) expect((await healthNow(env, () => db.db, { now: () => clock })).ok).toBe(true)
    expect(db.ops).toHaveLength(1)
    expect(env.ASSETS.head).toHaveBeenCalledTimes(1)
    clock += HEALTH_KEEP_MS - 1
    await healthNow(env, () => db.db, { now: () => clock })
    expect(db.ops).toHaveLength(1)
    clock += 2
    await healthNow(env, () => db.db, { now: () => clock })
    expect(db.ops).toHaveLength(2)

    // a failing answer is looked at again sooner, so a recovery shows
    forgetHealth()
    const down = fakeDb({ watchFails: true })
    expect((await healthNow(env, () => down.db, { now: () => clock })).ok).toBe(false)
    await healthNow(env, () => down.db, { now: () => clock + HEALTH_KEEP_FAILING_MS - 1 })
    expect(down.ops).toHaveLength(1)
    down.state.watchFails = false
    down.state.watch = { last_sent_at: new Date(clock).toISOString() }
    expect((await healthNow(env, () => down.db, { now: () => clock + HEALTH_KEEP_FAILING_MS + 1 })).ok).toBe(true)
  })

  it('GET /health needs no sign-in and its answer holds no secret, no address and nothing of a customer', async () => {
    const lines = captureLogs()
    const out = stubOutside()
    const db = fakeDb({ watch: { last_sent_at: new Date().toISOString() }, quote: quoteRow('generating') })
    currentDb = db.db
    const env = { ...SECRETS, ...mailEnv, ALERT_EMAIL: ALERT_TO, SENTRY_DSN: DSN, POSTMARK_API_TOKEN: SECRETS.POSTMARK_API_TOKEN, QUOTE_JOBS: { send: vi.fn() }, ASSETS: bucket() } as unknown as Env
    const response = await worker.fetch(new Request('https://worker.test/health'), env)
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    const text = await response.text()
    const body = JSON.parse(text) as Record<string, unknown>
    expect(body).toMatchObject({ ok: true, status: 'ok', checks: { database: 'ok', queue: 'ok', storage: 'ok', scheduled: 'ok' }, failed: [], env: 'production' })
    // the keys the check runner and the deploy notes read are still there
    for (const key of ['status', 'env', 'hasRedis', 'hasSupabase', 'hasGemini', 'aiKey', 'ai']) expect(body, key).toHaveProperty(key)
    for (const value of [...Object.values(SECRETS), DSN, ALERT_TO, 'quotes@sender.test', CUSTOMER.email, CUSTOMER.name, QUOTE_ID, TENANT_ID, 'hooks.chat.test', 'db.test']) expect(text, value).not.toContain(value)
    // it asked nobody outside (no AI model, no email, no webhook), and no quote was read
    expect(out.sent).toHaveLength(0)
    expect(db.ops.map((op) => op.table)).toEqual(['ops_alerts'])
    expect(lines.join('\n')).not.toContain(SECRETS.SUPABASE_SERVICE_KEY)
  })

  it('GET /health answers 503 with the failing checks’ names when something is wrong', async () => {
    captureLogs()
    stubOutside()
    currentDb = fakeDb({ watchFails: true }).db
    const response = await worker.fetch(new Request('https://worker.test/health'), { ...SECRETS, ENVIRONMENT: 'production', ASSETS: bucket() } as unknown as Env)
    expect(response.status).toBe(503)
    const body = (await response.json()) as { ok: boolean; status: string; failed: string[] }
    expect(body.ok).toBe(false)
    expect(body.status).toBe('failing')
    expect(body.failed).toEqual(['database', 'queue'])
  })
})

// ───────────────────────────── E3: error reports ─────────────────────────────

describe('E3: errors are reported to the error tracker, with nothing of a customer in them', () => {
  const env = { ...mailEnv, SENTRY_DSN: DSN }
  const dirty = () => {
    const error = new TypeError(`Could not email ${CUSTOMER.email} or call ${CUSTOMER.phone}; they wrote "please paint the back fence by Friday"; token=${SECRETS.SUPABASE_SERVICE_KEY}`)
    return error
  }

  it('an error report carries no email, no phone, no quoted words and no key', () => {
    const envelope = buildErrorEnvelope(DSN, dirty(), { where: 'queue quote-jobs', environment: 'production', tags: { quote: QUOTE_ID, note: `reach ${CUSTOMER.email}` } })
    expect(envelope).not.toBeNull()
    const body = envelope!.body
    expect(body).toContain('TypeError')
    expect(body).toContain(QUOTE_ID)
    for (const never of [CUSTOMER.email, 'customer.test', '415 555 0142', 'back fence', SECRETS.SUPABASE_SERVICE_KEY]) expect(body, never).not.toContain(never)
    expect(ERROR_REPORT_TIMEOUT_MS).toBeLessThanOrEqual(3000)
  })

  it('an error nothing caught is reported and thrown on exactly as before, for a request, a batch and the timer', async () => {
    const out = stubOutside()
    const boom = async (): Promise<never> => {
      throw dirty()
    }
    const wrapped = guarded({ fetch: boom, queue: boom, scheduled: boom }, () => null)
    const waited: Array<Promise<unknown>> = []
    const ctx = { waitUntil: (work: Promise<unknown>) => void waited.push(work), passThroughOnException: () => undefined } as unknown as ExecutionContext

    await expect(wrapped.fetch(new Request(`https://worker.test/process?token=${quoteJob.quoteToken}`, { method: 'POST' }), env, ctx)).rejects.toThrow(TypeError)
    await expect(wrapped.queue({ queue: 'quote-jobs', messages: [] } as unknown as MessageBatch<unknown>, env, ctx)).rejects.toThrow(TypeError)
    await expect(wrapped.scheduled({} as ScheduledEvent, env, ctx)).rejects.toThrow(TypeError)
    // each report was handed to the runtime to finish after the answer
    expect(waited).toHaveLength(3)
    await Promise.all(waited)
    expect(out.reports()).toHaveLength(3)
    const places = out.reports().map((request) => (JSON.parse(request.body.split('\n')[2]!) as { transaction: string }).transaction)
    expect(places).toEqual(['POST /process', 'queue quote-jobs', 'scheduled'])
    for (const request of out.reports()) {
      expect(request.url).toBe('https://o42.ingest.tracker.test/api/4242/envelope/')
      for (const never of [CUSTOMER.email, '415 555 0142', 'back fence', quoteJob.quoteToken, SECRETS.SUPABASE_SERVICE_KEY]) expect(request.body, never).not.toContain(never)
    }
  })

  it('without a ctx the report is waited for; without the setting nothing is sent; a tracker that is down changes nothing', async () => {
    const out = stubOutside()
    await reportFault(env, undefined, 'a test', dirty())
    expect(out.reports()).toHaveLength(1)
    await reportFault({ ...mailEnv }, undefined, 'a test', dirty())
    expect(out.reports()).toHaveLength(1)

    stubOutside({
      tracker: () => {
        throw new Error('tracker down')
      },
    })
    const wrapped = guarded({ fetch: async () => new Response('fine'), queue: async () => undefined, scheduled: async () => undefined }, () => null)
    expect((await wrapped.fetch(new Request('https://worker.test/health'), env)).status).toBe(200)
    await expect(reportFault(env, undefined, 'a test', dirty())).resolves.toBeUndefined()
    // a ctx that refuses the work is not a second fault either
    const refusing = { waitUntil: () => { throw new Error('too late') } }
    await expect(reportFault(env, refusing, 'a test', dirty())).resolves.toBeUndefined()
  })

  it('a handler that works is not touched: same answer, nothing sent anywhere, nothing waited for', async () => {
    const out = stubOutside()
    const waitUntil = vi.fn()
    const answer = new Response('fine')
    const wrapped = guarded({ fetch: async () => answer, queue: async () => undefined, scheduled: async () => undefined }, () => null)
    expect(await wrapped.fetch(new Request('https://worker.test/trigger'), env, { waitUntil } as unknown as ExecutionContext)).toBe(answer)
    await wrapped.queue({ queue: 'quote-jobs', messages: [] } as unknown as MessageBatch<unknown>, env, { waitUntil } as unknown as ExecutionContext)
    expect(out.sent).toHaveLength(0)
    expect(waitUntil).not.toHaveBeenCalled()
  })

  it('a quote that fails for good is reported with its id and the business’s id, and never the customer', async () => {
    captureLogs()
    const out = stubOutside()
    const db = fakeDb({ quote: quoteRow('generating') })
    const send = vi.fn(async () => ({ success: true }))
    await markQuoteFailed(db.db, { ...env, ALERT_EMAIL: ALERT_TO }, QUOTE_ID, `the model said "${CUSTOMER.name} wants a fence" to ${CUSTOMER.email}`, send)
    expect(out.reports()).toHaveLength(1)
    const event = JSON.parse(out.reports()[0]!.body.split('\n')[2]!) as { tags: Record<string, string>; exception: { values: Array<{ type: string; value: string }> }; environment: string }
    expect(event.exception.values[0]!.type).toBe('QuoteFailed')
    expect(event.tags).toEqual({ quote: QUOTE_ID, business: TENANT_ID })
    expect(event.environment).toBe('production')
    for (const never of [CUSTOMER.email, CUSTOMER.name, '415 555']) expect(out.reports()[0]!.body, never).not.toContain(never)

    // the public demo's quotes are left out, as they are from the alert
    const demo = fakeDb({ quote: quoteRow('generating', { is_demo: true }) })
    await markQuoteFailed(demo.db, env, QUOTE_ID, 'x', send)
    expect(out.reports()).toHaveLength(1)
  })

  it('the worker’s own caught errors are reported where they are alerted, and the entry file is wrapped once', () => {
    const entry = read('src/index.ts')
    const workerError = entry.slice(entry.indexOf('async function workerError'), entry.indexOf('function jsonResponse'))
    expect(workerError).toContain('const reported = reportFault(env, ctx, where, error)')
    expect(workerError).toContain('await reported')
    // a request's own handler passes its ctx, so its answer does not wait for the report
    expect(entry.match(/await workerError\(env, '[^']+', (?:error|'configuration'), ctx\)/g)).toHaveLength(3)
    expect(entry.match(/export default /g)).toHaveLength(1)
    // no SDK: the small shared sender is the only way out
    const pkg = JSON.parse(read('package.json')) as { dependencies: Record<string, string> }
    expect(Object.keys(pkg.dependencies).filter((name) => name.includes('sentry'))).toEqual([])
    for (const file of ['src/guard.ts', 'src/failed-quote.ts', 'src/dead-letters.ts']) expect(read(file), file).toContain('reportError')
  })
})
