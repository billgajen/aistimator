/**
 * T-225 part D (the web side): the daily job split into jobs, time limits and one retry on the
 * email and PDF services, no test PDF on the live site, one bucket name, alerts on a second
 * channel, and a count kept in memory when Upstash cannot be asked.
 *
 * No network, no database, no model: `fetch` is a stand-in throughout.
 */
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as OpsAlertModule from '@/lib/ops-alert'
import { OPS_ALERT_WEBHOOK_ENV, OPS_ALERT_WEBHOOK_TIMEOUT_MS, R2_DEFAULT_BUCKET, opsAlertEmail, opsAlertWebhookBody, opsAlertWebhookUrl, postOpsAlertWebhook, type OpsAlert } from '@qolumns/shared'

// The alert a failed send raises is watched here, not sent: the alert module's own tests are further down
// and use the real one (`sendOpsAlert` is untouched by this stand-in).
const background = vi.hoisted(() => ({ alerts: [] as Array<{ alert: unknown; options: unknown }> }))
vi.mock('@/lib/ops-alert', async (original) => ({
  ...(await original<typeof OpsAlertModule>()),
  alertInBackground: (alert: unknown, options: unknown) => {
    background.alerts.push({ alert, options })
  },
}))
// A database nobody may touch in these tests unless a test hands one over
const database = vi.hoisted(() => ({ client: null as unknown }))
vi.mock('@/lib/supabase/server', () => ({ createAdminClient: () => database.client }))

import { ALL_CRON_JOBS, CRON_JOBS } from '@/app/api/cron/jobs'
import * as passes from '@/app/api/cron/passes'
import { GUARD_ALL_STORES_MS, guardWithMemory, memoryGuardStore } from '@/lib/assistant/guard-store'
import { recordStrike, guardStatus, type GuardStore } from '@/lib/assistant/guard'
import { VOICE_GUARD } from '@/lib/assistant/guard-config'
import { answerCronJob, countsLine, refuseUnlessCron, runCronJob, type CronAdmin, type CronJob } from '@/lib/cron-job'
import { DOCRAPTOR_RETRY_WAIT_MS, DOCRAPTOR_TIMEOUT_MS, docRaptorSetup, generatePdf, isDocRaptorConfigured, resetDocRaptorForTesting } from '@/lib/docraptor'
import { opsAlertChannels, sendOpsAlert } from '@/lib/ops-alert'
import { POSTMARK_RETRY_WAIT_MS, POSTMARK_TIMEOUT_MS, sendEmail } from '@/lib/postmark'
import { checkRateLimit, setRateLimitFallbackForTesting, setRateLimitStoreForTesting, type RateLimitStore } from '@/lib/rate-limit'
import { COST_BEARING_SCOPES, RATE_LIMITS, RATE_LIMIT_TIMEOUT_MS } from '@/lib/rate-limit-config'
import { MEMORY_LIMIT, TtlMap, countInMemory, memoryCountersHeld, resetMemoryLimitsForTesting } from '@/lib/rate-limit-memory'

const ROOT = join(__dirname, '../../../..')
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8')

const WEBHOOK = 'https://hooks.example.test/services/T000/B000/not-a-real-hook'
const POSTMARK = 'https://api.postmarkapp.com/email'
const DOCRAPTOR = 'https://docraptor.com/docs'

interface Call {
  url: string
  init: RequestInit
}

/** A `fetch` that answers from a list per address (the last answer repeats), and keeps what it was asked */
function fetchStandIn(answers: Record<string, Array<Response | Error | (() => Response)>>): { calls: Call[]; to: (url: string) => Call[] } {
  const calls: Call[] = []
  const given: Record<string, number> = {}
  vi.stubGlobal('fetch', async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input)
    calls.push({ url, init })
    const list = answers[url]
    if (!list) throw new Error(`no stand-in for ${url}`)
    const answer = list[Math.min(given[url] ?? 0, list.length - 1)]!
    given[url] = (given[url] ?? 0) + 1
    if (answer instanceof Error) throw answer
    return typeof answer === 'function' ? answer() : answer.clone()
  })
  return { calls, to: (url) => calls.filter((call) => call.url === url) }
}

const json = (status: number, body: unknown = {}): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const email = { from: { kind: 'business' as const }, to: 'owner@example.test', subject: 'A subject', htmlBody: '<p>Hello</p>', tag: 'quote-approved' }

beforeEach(() => {
  background.alerts.length = 0
  database.client = null
  vi.stubEnv('POSTMARK_API_TOKEN', 'not-a-real-token')
  vi.stubEnv('POSTMARK_FROM_EMAIL', 'quotes@example.test')
  vi.stubEnv('POSTMARK_API_BASE_URL', '')
  vi.stubEnv('ALERT_EMAIL', '')
  vi.stubEnv(OPS_ALERT_WEBHOOK_ENV, '')
  vi.stubEnv('VERCEL_ENV', '')
  vi.stubEnv('RATE_LIMITS_OFF', '')
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  setRateLimitStoreForTesting(undefined)
  setRateLimitFallbackForTesting(undefined)
  resetMemoryLimitsForTesting()
  resetDocRaptorForTesting()
})

const logged = (method: 'log' | 'warn' | 'error'): string => (console[method] as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((call) => call.map(String).join(' ')).join('\n')

// ---------------------------------------------------------------------------------------------
describe('T-225 D1: the daily job is several jobs', () => {
  /** The jobs the old all-in-one job became */
  const OLD = ['expiry', 'reminders', 'cleanup', 'rereads', 'typical-prices', 'calls', 'whatsapp']
  /** …and the one that is new in this ticket (account closing) */
  const JOBS = [...OLD, 'closures']
  const crons = (JSON.parse(read('apps/web/vercel.json')) as { crons: Array<{ path: string; schedule: string }> }).crons

  it('each job has its own route, with its own time limit, run through the one wrapper', () => {
    expect(Object.keys(CRON_JOBS).sort()).toEqual([...JOBS].sort())
    for (const name of JOBS) {
      const job = CRON_JOBS[name as keyof typeof CRON_JOBS]
      expect(job.name).toBe(name)
      const route = read(`apps/web/src/app/api/cron/${name}/route.ts`)
      expect(route, name).toContain(`export const maxDuration = ${job.maxSeconds}\n`)
      expect(route, name).toContain("export const dynamic = 'force-dynamic'")
      expect(route, name).toMatch(new RegExp(`return answerCronJob\\(request, CRON_JOBS(\\.${name}|\\['${name}'\\])\\)`))
      expect(route, name).toContain('const routeGET = jsonRoute(GET)')
      // the passes' time leaves room under the route's limit for the alert (an alert email can take 16.3 s)
      expect(job.budgetMs, name).toBeLessThanOrEqual(job.maxSeconds * 1000 - 20_000)
      expect(job.maxSeconds, name).toBeLessThanOrEqual(60)
      expect(job.passes.length, name).toBeGreaterThan(0)
    }
  })

  it('each is scheduled once a day at its own minute, and the old address is not scheduled any more', () => {
    expect(crons.map((cron) => cron.path).sort()).toEqual(JOBS.map((name) => `/api/cron/${name}`).sort())
    // once a day is all the host's free plan allows: minute and hour as numbers, every day
    for (const cron of crons) expect(cron.schedule, cron.path).toMatch(/^\d{1,2} \d{1,2} \* \* \*$/)
    expect(new Set(crons.map((cron) => cron.schedule)).size).toBe(crons.length)
    expect(crons.find((cron) => cron.path === '/api/cron/lifecycle')).toBeUndefined()
  })

  it('every pass of the old job is in exactly one job, and none is lost', () => {
    const all = Object.values(passes).filter((value): value is (typeof passes)['expireQuotes'] => typeof value === 'object' && value !== null && 'run' in value)
    expect(all).toHaveLength(16)
    const used = Object.values(CRON_JOBS).filter((job) => job.name !== 'closures').flatMap((job) => job.passes.map((pass) => pass))
    expect(used).toHaveLength(16)
    for (const pass of all) expect(used.filter((one) => one === pass), pass.name).toHaveLength(1)
    const where = Object.fromEntries(Object.values(CRON_JOBS).map((job) => [job.name, job.passes.map((pass) => pass.name)]))
    expect(where).toEqual({
      expiry: ['expire'],
      reminders: ['bookings', 'handovers', 'quotes', 'emails'],
      cleanup: ['old-calls', 'counters', 'setup-jobs', 'uploads', 'demo'],
      rereads: ['websites'],
      'typical-prices': ['fill'],
      calls: ['abandoned', 'unfinished'],
      whatsapp: ['renewal', 'release-alert'],
      // new in this ticket, never part of the old job
      closures: ['exports', 'phone-registrations', 'phone-numbers', 'accounts'], // T-229: a closed or cancelled business's number is released before the account goes; T-231: UK registrations checked first
    })
    // what the old route called, the passes file calls: each once
    const source = read('apps/web/src/app/api/cron/passes.ts')
    for (const call of ['dueReminders(', 'sendBookingReminders(', 'retryRefusedEmails(', 'remindDue(', 'cleanUpDemoRequests(', 'cleanUpStaleUploads(', 'emptyExpiredCounters(', 'deleteOldSetupJobs(', 'emptyOldCalls(', 'fillTypicalPrices(', 'checkWhatsAppTokens(', 'sendReleaseAlert(', 'abandonedCalls(', 'leftUnfinished(', 'rereadDueWebsites(']) {
      expect(source.split(`await ${call}`).length - 1, call).toBe(1)
    }
    expect(source).toContain(".update({ status: 'expired' })")
  })

  it('the old address still answers: it runs every job, in its old shape, and says what replaced it', () => {
    const route = read('apps/web/src/app/api/cron/lifecycle/route.ts')
    expect(route).toContain('const refused = refuseUnlessCron(request)')
    expect(route).toContain('for (const job of ALL_CRON_JOBS) reports[job.name] = await runCronJob(job, { supabase, budget: false })')
    expect(route).toContain('replacedBy: ALL_CRON_JOBS.map((job) => `/api/cron/${job.name}`)')
    for (const key of ['expired:', 'remindersSent:', 'remindersFailed:', 'demoDeleted:', 'uploadsDeleted:', 'countersEmptied:', 'whatsapp,', '...(bookingReminders && { bookingReminders })', '...(assistant && { assistant })']) expect(route, key).toContain(key)
    // what the old job did, and only that: the new account-closing job is not run from the old address
    expect([...ALL_CRON_JOBS].map((job) => job.name).sort()).toEqual([...OLD].sort())
  })

  it('a job is authorised with the cron secret, compared in the same time; without the setting nothing runs', async () => {
    const request = (authorization?: string) => new Request('https://app.example.test/api/cron/expiry', { headers: authorization ? { authorization } : {} })
    vi.stubEnv('CRON_SECRET', '')
    expect(refuseUnlessCron(request('Bearer anything'))?.status).toBe(503)
    vi.stubEnv('CRON_SECRET', 'the-right-secret')
    expect(refuseUnlessCron(request())?.status).toBe(401)
    expect(refuseUnlessCron(request('Bearer the-right-secre'))?.status).toBe(401)
    expect(refuseUnlessCron(request('Bearer the-right-secretx'))?.status).toBe(401)
    expect(refuseUnlessCron(request('the-right-secret'))?.status).toBe(401)
    expect(refuseUnlessCron(request('Bearer the-right-secret'))).toBeNull()
    expect(read('apps/web/src/lib/cron-job.ts')).toContain("if (!sameSecret(request.headers.get('authorization'), `Bearer ${cronSecret}`)) {")

    // a refused request runs no pass
    let ran = 0
    const job: CronJob = { name: 'probe', budgetMs: 1000, passes: [{ name: 'one', run: async () => ({ ran: ++ran }) }] }
    expect((await answerCronJob(request('Bearer wrong'), job)).status).toBe(401)
    expect(ran).toBe(0)
    const answer = await answerCronJob(request('Bearer the-right-secret'), job)
    expect(answer.status).toBe(200)
    expect(await answer.json()).toMatchObject({ job: 'probe', ok: true, passes: { one: { ok: true, result: { ran: 1 } } } })
  })

  it('one pass that throws does not stop the next; each is logged with counts and time; the failure is alerted once, by job and pass', async () => {
    const order: string[] = []
    const alerts: Array<{ alert: OpsAlert; options: { claimAs?: string } }> = []
    const lines: string[] = []
    const job: CronJob = {
      name: 'cleanup',
      budgetMs: 5000,
      passes: [
        { name: 'first', run: async () => (order.push('first'), { deleted: 3, more: false }) },
        {
          name: 'second',
          run: async () => {
            order.push('second')
            throw Object.assign(new TypeError('megan@example.test could not be read'), {})
          },
        },
        { name: 'third', run: async () => (order.push('third'), { emptied: 2, inner: { rows: 4, objects: 1 }, note: 'megan@example.test said hello' }) },
        { name: 'fourth', run: async () => (order.push('fourth'), null) },
      ],
    }
    const report = await runCronJob(job, { supabase: null as unknown as CronAdmin, alert: async (alert, options) => void alerts.push({ alert, options }), log: (line) => void lines.push(line) })
    expect(order).toEqual(['first', 'second', 'third', 'fourth'])
    expect(report.ok).toBe(false)
    expect(report.passes.first).toMatchObject({ ok: true, result: { deleted: 3, more: false } })
    expect(report.passes.second).toMatchObject({ ok: false, error: 'TypeError' })
    expect(report.passes.third!.ok).toBe(true)
    expect(report.passes.fourth).toMatchObject({ ok: true, result: null })
    // one line a pass, then the job's
    expect(lines).toHaveLength(5)
    expect(lines[0]).toMatch(/^\[Cron\] cleanup\/first ok in \d+ ms: deleted=3 more=false$/)
    expect(lines[1]).toMatch(/^\[Cron\] cleanup\/second FAILED in \d+ ms: TypeError$/)
    expect(lines[2]).toMatch(/^\[Cron\] cleanup\/third ok in \d+ ms: emptied=2 inner\.rows=4 inner\.objects=1$/)
    expect(lines[3]).toMatch(/^\[Cron\] cleanup\/fourth ok in \d+ ms: nothing to do$/)
    expect(lines[4]).toMatch(/^\[Cron\] cleanup done in \d+ ms: 3 of 4 passes ok$/)
    // no personal data: an error's message and a pass's free text never reach the log or the alert
    expect(lines.join('\n')).not.toContain('megan')
    expect(alerts).toHaveLength(1)
    expect(alerts[0]!.alert).toEqual({ kind: 'cron_failed', details: { Job: 'cleanup', Failed: 'second (TypeError)', Passes: '3 of 4 ran to their end' } })
    expect(alerts[0]!.options).toEqual({ claimAs: 'cron_failed:cleanup' })
    expect(JSON.stringify(alerts)).not.toContain('megan')

    // a job whose passes all ran raises nothing
    alerts.length = 0
    expect((await runCronJob({ name: 'quiet', budgetMs: 1000, passes: [{ name: 'only', run: async () => ({ done: 1 }) }] }, { supabase: null as unknown as CronAdmin, alert: async (alert, options) => void alerts.push({ alert, options }), log: () => undefined })).ok).toBe(true)
    expect(alerts).toHaveLength(0)
    expect(countsLine({ sent: 'not_due' })).toBe('sent=not_due')
  })

  it('a pass still running when the job’s time ends is no longer waited for, the rest are not started, and all of it is alerted', async () => {
    const alerts: OpsAlert[] = []
    const started: string[] = []
    const job: CronJob = {
      name: 'reminders',
      // long enough that a busy machine still starts the first pass inside it
      budgetMs: 300,
      passes: [
        { name: 'quick', run: async () => (started.push('quick'), { sent: 1 }) },
        { name: 'stuck', run: () => (started.push('stuck'), new Promise(() => undefined)) },
        { name: 'never', run: async () => (started.push('never'), { sent: 9 }) },
      ],
    }
    const before = Date.now()
    const report = await runCronJob(job, { supabase: null as unknown as CronAdmin, alert: async (alert) => void alerts.push(alert), log: () => undefined })
    expect(Date.now() - before).toBeLessThan(5000)
    expect(started).toEqual(['quick', 'stuck'])
    expect(report.passes).toMatchObject({ quick: { ok: true }, stuck: { ok: false, error: 'out of time' }, never: { ok: false, error: 'out of time', ms: 0 } })
    expect(alerts).toHaveLength(1)
    expect(alerts[0]!.details).toMatchObject({ Job: 'reminders', Failed: 'stuck (out of time), never (out of time)' })
    // the old all-in-one address gives no budget: the same job is waited for (here, a pass that takes longer than the budget)
    const slow: CronJob = { name: 'slow', budgetMs: 20, passes: [{ name: 'takes-a-while', run: () => new Promise((resolve) => setTimeout(() => resolve({ done: 1 }), 400)) }] }
    expect((await runCronJob(slow, { supabase: null as unknown as CronAdmin, budget: false, alert: async () => undefined, log: () => undefined })).ok).toBe(true)
    expect((await runCronJob(slow, { supabase: null as unknown as CronAdmin, alert: async () => undefined, log: () => undefined })).ok).toBe(false)
  })

  it('a job that failed answers 500 with its report, so the host’s list of runs shows it; the alert goes out through the alert module', async () => {
    vi.stubEnv('CRON_SECRET', 'the-right-secret')
    vi.stubEnv(OPS_ALERT_WEBHOOK_ENV, WEBHOOK)
    const web = fetchStandIn({ [WEBHOOK]: [json(200)] })
    database.client = { rpc: async () => ({ data: [{ send: true, held_back: 0 }], error: null }) }
    const job: CronJob = { name: 'expiry', budgetMs: 1000, passes: [{ name: 'expire', run: async () => Promise.reject(new RangeError('x')) }] }
    const answer = await answerCronJob(new Request('https://app.example.test/api/cron/expiry', { headers: { authorization: 'Bearer the-right-secret' } }), job)
    expect(answer.status).toBe(500)
    expect(await answer.json()).toMatchObject({ job: 'expiry', ok: false, passes: { expire: { ok: false, error: 'RangeError' } } })
    expect(web.to(WEBHOOK)).toHaveLength(1)
    expect(JSON.parse(String(web.to(WEBHOOK)[0]!.init.body)).text).toMatch(/A daily job did not finish \| Job: expiry \| Failed: expire \(RangeError\)/)
  })

  it('the assistant’s and the calendar’s passes ask nothing where those are not open; a pass that cannot do its work throws', async () => {
    vi.stubEnv('ASSISTANT_OPEN', '')
    vi.stubEnv('CALENDAR_OPEN', '')
    const untouched = new Proxy({}, { get: () => { throw new Error('the database was asked') } }) as unknown as CronAdmin
    const ctx = { supabase: untouched, now: new Date(), nowIso: new Date().toISOString(), timeLeftMs: () => 60_000 }
    for (const pass of [passes.oldCalls, passes.abandonedCallNotes, passes.unfinishedCallNotes, passes.websiteRereads, passes.refusedEmails, passes.handoverReminders, passes.bookingReminders]) {
      expect(await pass.run(ctx), pass.name).toBeNull()
    }
    // expiry: the database refusing is a failure of the pass (it used to be a log line and nothing else)
    const refusing = { from: () => ({ update: () => ({ in: () => ({ lt: () => ({ select: async () => ({ data: null, error: { code: '57014', message: 'megan@example.test' } }) }) }) }) }) } as unknown as CronAdmin
    await expect(passes.expireQuotes.run({ ...ctx, supabase: refusing })).rejects.toThrow('expire: 57014')
    const answering = { from: () => ({ update: () => ({ in: () => ({ lt: () => ({ select: async () => ({ data: [{ id: 'q1' }, { id: 'q2' }], error: null }) }) }) }) }) } as unknown as CronAdmin
    expect(await passes.expireQuotes.run({ ...ctx, supabase: answering })).toEqual({ expired: 2 })
    // the two passes that loop over emails and calls stop when the job's time is nearly used
    const source = read('apps/web/src/app/api/cron/passes.ts')
    expect(source.match(/if \(timeLeftMs\(\) < (REMINDER_RESERVE_MS|CALL_NOTES_RESERVE_MS)\) \{/g)).toHaveLength(3)
    expect(passes.REMINDER_RESERVE_MS).toBeGreaterThan(2 * POSTMARK_TIMEOUT_MS + POSTMARK_RETRY_WAIT_MS)
  })

  it('account closing has its own job: the deletion is given what is left of the job’s time', () => {
    expect(existsSync(join(ROOT, 'apps/web/src/lib/account/closure.ts'))).toBe(true)
    const pass = read('apps/web/src/app/api/cron/closures/pass.ts')
    expect(pass).toContain("import { runAccountClosures } from '@/lib/account/closure'")
    expect(pass).toContain('await runAccountClosures(supabase, { budgetMs: Math.max(1000, timeLeftMs() - CLOSURES_RESERVE_MS) })')
    expect(CRON_JOBS.closures.passes.map((one) => one.name)).toEqual(['exports', 'phone-registrations', 'phone-numbers', 'accounts'])
  })
})

// ---------------------------------------------------------------------------------------------
describe('T-225 D2: the email service has a time limit and one more try', () => {
  it('a request has a time limit; a 503 is tried once more, and the email goes', async () => {
    const web = fetchStandIn({ [POSTMARK]: [json(503, { Message: 'Service unavailable' }), json(200, { MessageID: 'm-1' })] })
    const started = Date.now()
    expect(await sendEmail(email)).toEqual({ success: true, messageId: 'm-1' })
    expect(web.to(POSTMARK)).toHaveLength(2)
    expect(Date.now() - started).toBeGreaterThanOrEqual(POSTMARK_RETRY_WAIT_MS - 20)
    for (const call of web.calls) expect(call.init.signal).toBeInstanceOf(AbortSignal)
    // the same email both times
    expect(web.calls[0]!.init.body).toBe(web.calls[1]!.init.body)
    expect(background.alerts).toHaveLength(0)
    expect(POSTMARK_TIMEOUT_MS).toBe(8000)
    expect(read('apps/web/src/lib/postmark.ts')).toContain('signal: AbortSignal.timeout(POSTMARK_TIMEOUT_MS)')
  })

  it('no connection and a 429 are tried once more too', async () => {
    const gone = fetchStandIn({ [POSTMARK]: [new TypeError('fetch failed'), json(200, { MessageID: 'm-2' })] })
    expect((await sendEmail(email)).success).toBe(true)
    expect(gone.calls).toHaveLength(2)
    const busy = fetchStandIn({ [POSTMARK]: [json(429, { Message: 'Too many requests' }), json(200, { MessageID: 'm-3' })] })
    expect((await sendEmail(email)).success).toBe(true)
    expect(busy.calls).toHaveLength(2)
  })

  it('a refused address is never tried again and raises no alert: it keeps its own handling', async () => {
    for (const [status, code, refused] of [[422, 406, 'inactive'], [422, 300, 'invalid']] as const) {
      const web = fetchStandIn({ [POSTMARK]: [json(status, { ErrorCode: code, Message: 'megan@example.test is inactive' })] })
      const result = await sendEmail(email)
      expect(result).toMatchObject({ success: false, refused })
      expect(result.error).not.toContain('megan@example.test')
      expect(web.calls, refused).toHaveLength(1)
    }
    expect(background.alerts).toHaveLength(0)
    expect(logged('error')).not.toContain('[Email] send failed')
  })

  it('any other refusal of the request (a bad token, a sender not confirmed) is not tried again, and is logged and alerted', async () => {
    const web = fetchStandIn({ [POSTMARK]: [json(401, { ErrorCode: 10, Message: 'Bad or missing server token' })] })
    expect((await sendEmail(email)).success).toBe(false)
    expect(web.calls).toHaveLength(1)
    expect(logged('error')).toContain('[Email] send failed: quote-approved HTTP 401')
    expect(background.alerts).toEqual([{ alert: { kind: 'email_failed', details: { Email: 'quote-approved', Result: 'HTTP 401', Tries: 1 } }, options: undefined }])
  })

  it('an email that still has not gone after the second try is logged and alerted, with no address, whatever the caller does with the answer', async () => {
    const web = fetchStandIn({ [POSTMARK]: [json(503, { Message: 'owner@example.test could not be reached' })] })
    // a caller that does not look at the answer
    await sendEmail(email)
    expect(web.calls).toHaveLength(2)
    expect(logged('error')).toContain('[Email] send failed: quote-approved HTTP 503 (after a second try)')
    expect(logged('error')).not.toContain('owner@example.test')
    expect(logged('warn')).not.toContain('owner@example.test')
    expect(background.alerts).toHaveLength(1)
    expect(background.alerts[0]!.alert).toEqual({ kind: 'email_failed', details: { Email: 'quote-approved', Result: 'HTTP 503', Tries: 2 } })
    expect(JSON.stringify(background.alerts)).not.toContain('example.test')

    // no answer at all, twice: the error's name, never its message
    background.alerts.length = 0
    fetchStandIn({ [POSTMARK]: [Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })] })
    expect((await sendEmail(email)).success).toBe(false)
    expect(background.alerts[0]!.alert).toMatchObject({ details: { Result: 'TimeoutError', Tries: 2 } })
  })

  it('the alert’s own email never raises an alert about itself, and with no email service set up nothing is tried', async () => {
    fetchStandIn({ [POSTMARK]: [json(500)] })
    expect((await sendEmail({ ...email, tag: 'ops-alert' }, { alertOnFailure: false })).success).toBe(false)
    expect(background.alerts).toHaveLength(0)
    vi.stubEnv('POSTMARK_API_TOKEN', '')
    const web = fetchStandIn({})
    expect(await sendEmail(email)).toEqual({ success: false, error: 'Postmark not configured' })
    expect(web.calls).toHaveLength(0)
    expect(background.alerts).toHaveLength(0)
  })
})

// ---------------------------------------------------------------------------------------------
describe('T-225 D2, D3: the PDF service', () => {
  const pdf = (): Response => new Response(new Uint8Array([37, 80, 68, 70]), { status: 200 })
  const bodyOf = (call: Call) => JSON.parse(String(call.init.body)) as { doc: { test: boolean } }

  it('on the live site a missing key is an error and an alert: no PDF is made, and never a test document', async () => {
    vi.stubEnv('VERCEL_ENV', 'production')
    vi.stubEnv('DOCRAPTOR_API_KEY', '')
    vi.stubEnv('DOCRAPTOR_TEST_MODE', 'true')
    const web = fetchStandIn({ [DOCRAPTOR]: [pdf()] })
    expect(docRaptorSetup()).toEqual({ configured: false, testMode: false, production: true, missingInProduction: true })
    // the callers' own "no PDF" answer rests on this
    expect(isDocRaptorConfigured()).toBe(false)
    expect(await generatePdf({ name: 'Quote-1', html: '<p>x</p>' })).toEqual({ success: false, error: 'PDF generation is not configured' })
    expect(await generatePdf({ name: 'Quote-1', html: '<p>x</p>', test: true })).toMatchObject({ success: false })
    expect(web.calls).toHaveLength(0)
    expect(logged('error')).toContain('[PDF] DOCRAPTOR_API_KEY is not set on the live site: no PDF is made')
    // said and alerted once per server instance, not on every page that asks
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(background.alerts).toHaveLength(1)
    expect(background.alerts[0]!.alert).toMatchObject({ kind: 'pdf_failed', details: { Why: 'DOCRAPTOR_API_KEY is not set on the live site' } })
    expect(read('apps/web/src/lib/quote-pdf.ts')).toContain("if (!isDocRaptorConfigured()) return { ok: false, status: 503, code: 'PDF_NOT_CONFIGURED'")
  })

  it('on the live site with a key the document is a real one, whatever the test setting or the caller says', async () => {
    vi.stubEnv('VERCEL_ENV', 'production')
    vi.stubEnv('DOCRAPTOR_API_KEY', 'not-a-real-key')
    vi.stubEnv('DOCRAPTOR_TEST_MODE', 'true')
    const web = fetchStandIn({ [DOCRAPTOR]: [pdf()] })
    expect(isDocRaptorConfigured()).toBe(true)
    expect((await generatePdf({ name: 'Quote-1', html: '<p>x</p>', test: true })).success).toBe(true)
    expect(bodyOf(web.calls[0]!).doc.test).toBe(false)
    expect(background.alerts).toHaveLength(0)
  })

  it('anywhere else test documents are made as before: with no key, or with the test setting', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview')
    vi.stubEnv('DOCRAPTOR_API_KEY', '')
    vi.stubEnv('DOCRAPTOR_TEST_MODE', '')
    const web = fetchStandIn({ [DOCRAPTOR]: [pdf()] })
    expect(isDocRaptorConfigured()).toBe(true)
    const made = await generatePdf({ name: 'Quote-1', html: '<p>x</p>' })
    expect(made.success).toBe(true)
    expect(made.pdf?.subarray(0, 4).toString()).toBe('%PDF')
    expect(bodyOf(web.calls[0]!).doc.test).toBe(true)
    vi.stubEnv('VERCEL_ENV', '')
    vi.stubEnv('DOCRAPTOR_API_KEY', 'not-a-real-key')
    expect(docRaptorSetup()).toMatchObject({ configured: true, testMode: false })
    vi.stubEnv('DOCRAPTOR_TEST_MODE', 'true')
    expect(docRaptorSetup()).toMatchObject({ configured: true, testMode: true, missingInProduction: false })
    expect(background.alerts).toHaveLength(0)
  })

  it('a 503 is asked once more; a refusal is not; a document that still was not made is logged and alerted', async () => {
    vi.stubEnv('DOCRAPTOR_API_KEY', 'not-a-real-key')
    const twice = fetchStandIn({ [DOCRAPTOR]: [new Response('busy', { status: 503 }), pdf()] })
    expect((await generatePdf({ name: 'Quote-1', html: '<p>x</p>' })).success).toBe(true)
    expect(twice.calls).toHaveLength(2)
    for (const call of twice.calls) expect(call.init.signal).toBeInstanceOf(AbortSignal)
    expect(background.alerts).toHaveLength(0)

    const refused = fetchStandIn({ [DOCRAPTOR]: [new Response('the document is not valid', { status: 422 })] })
    expect((await generatePdf({ name: 'Quote-1', html: '<p>x</p>' })).success).toBe(false)
    expect(refused.calls).toHaveLength(1)
    expect(background.alerts).toHaveLength(1)

    background.alerts.length = 0
    const down = fetchStandIn({ [DOCRAPTOR]: [new Response('down', { status: 500 })] })
    expect(await generatePdf({ name: 'Quote-1', html: '<p>x</p>' })).toMatchObject({ success: false })
    expect(down.calls).toHaveLength(2)
    expect(logged('error')).toContain('[PDF] not made: HTTP 500 (after a second try)')
    expect(background.alerts).toEqual([{ alert: { kind: 'pdf_failed', details: { Why: 'the PDF service did not make a document', Result: 'HTTP 500', Tries: 2 } }, options: undefined }])
    // two tries and the wait between them fit inside the routes' 60 seconds
    expect(2 * DOCRAPTOR_TIMEOUT_MS + DOCRAPTOR_RETRY_WAIT_MS).toBeLessThan(60_000)
    expect(read('apps/web/src/lib/docraptor.ts')).toContain('signal: AbortSignal.timeout(DOCRAPTOR_TIMEOUT_MS)')
  })
})

// ---------------------------------------------------------------------------------------------
describe('T-225 D5: the bucket has one name', () => {
  it('the web app’s default is the shared constant, and the worker is bound to the same name everywhere', () => {
    const bound = [...read('apps/worker/wrangler.toml').matchAll(/^bucket_name = "([^"]+)"$/gm)].map((match) => match[1])
    expect(bound.length).toBeGreaterThanOrEqual(2)
    for (const name of bound) expect(name).toBe(R2_DEFAULT_BUCKET)
    const web = read('apps/web/src/lib/r2.ts')
    expect(web).toContain('const R2_BUCKET_NAME = process.env.R2_BUCKET_NAME || R2_DEFAULT_BUCKET')
    // no bucket name is typed in the web app's storage client
    expect(web).not.toMatch(/['"][a-z]+-assets['"]/)
    // and the name is typed once in the shared package
    expect(read('packages/shared/src/r2-bucket.ts').match(/'[a-z]+-assets'/g)).toEqual([`'${R2_DEFAULT_BUCKET}'`])
  })

  it('the example settings name the same bucket (a copied example used to point the web app at another)', () => {
    for (const file of ['apps/web/.env.example', '.env.example']) {
      expect(read(file).match(/^R2_BUCKET_NAME=(.*)$/m)?.[1], file).toBe(R2_DEFAULT_BUCKET)
    }
  })
})

// ---------------------------------------------------------------------------------------------
describe('T-225 D6: the owner’s alerts go out on two channels', () => {
  const alert: OpsAlert = { kind: 'worker_error', details: { Where: 'the web app could not hand a request to the worker', Quote: 'qte_1', Business: 'tnt_1' } }
  const claiming = (send = true) => ({ rpc: vi.fn(async () => ({ data: [{ send, held_back: 0 }], error: null })) })
  type Db = Parameters<typeof sendOpsAlert>[0]
  const env = (extra: Record<string, string> = {}) => ({ ALERT_EMAIL: 'owner@example.test', [OPS_ALERT_WEBHOOK_ENV]: WEBHOOK, VERCEL_ENV: 'production', NEXT_PUBLIC_APP_URL: 'https://app.example.test', ...extra })

  it('the webhook’s body is three plain strings a chat tool’s incoming webhook takes, with ids and counts only', () => {
    const now = new Date('2026-12-02T10:00:00.000Z')
    const body = opsAlertWebhookBody(alert, { source: 'web', environment: 'production', now })
    expect(Object.keys(body)).toEqual(['text', 'source', 'at'])
    expect(body).toEqual({ text: `${opsAlertEmail(alert).subject} | Where: the web app could not hand a request to the worker | Quote: qte_1 | Business: tnt_1`, source: 'web', at: '2026-12-02T10:00:00.000Z' })
    // a test environment is said, so a test never reads as live
    expect(opsAlertWebhookBody(alert, { source: 'worker', environment: 'preview', now }).text).toContain('alert (preview): ')
    // long values are cut
    expect(opsAlertWebhookBody({ kind: 'cron_failed', details: { Failed: 'x'.repeat(5000) } }, { source: 'web' }).text.length).toBeLessThanOrEqual(1000)
    expect(OPS_ALERT_WEBHOOK_ENV).toBe('OPS_ALERT_WEBHOOK_URL')
  })

  it('the address: off when unset or not an address; https only on the live site', () => {
    expect(opsAlertWebhookUrl(undefined, true)).toBeNull()
    expect(opsAlertWebhookUrl('  ', true)).toBeNull()
    expect(opsAlertWebhookUrl('not an address', true)).toBeNull()
    expect(opsAlertWebhookUrl('http://hooks.example.test/x', true)).toBeNull()
    expect(opsAlertWebhookUrl('http://127.0.0.1:8799/hook', false)).toBe('http://127.0.0.1:8799/hook')
    expect(opsAlertWebhookUrl(WEBHOOK, true)).toBe(WEBHOOK)
  })

  it('both are tried, side by side: the email and a small JSON post with a time limit', async () => {
    const web = fetchStandIn({ [POSTMARK]: [json(200, { MessageID: 'm-1' })], [WEBHOOK]: [json(200)] })
    const db = claiming()
    expect(await sendOpsAlert(db as unknown as Db, alert, env())).toBe('sent')
    expect(web.to(POSTMARK)).toHaveLength(1)
    expect(web.to(WEBHOOK)).toHaveLength(1)
    const post = web.to(WEBHOOK)[0]!
    expect(post.init.method).toBe('POST')
    expect(post.init.headers).toEqual({ 'Content-Type': 'application/json' })
    expect(post.init.signal).toBeInstanceOf(AbortSignal)
    const body = JSON.parse(String(post.init.body)) as Record<string, string>
    expect(Object.keys(body)).toEqual(['text', 'source', 'at'])
    expect(body.source).toBe('web')
    expect(body.text).toContain('Quote: qte_1')
    expect(OPS_ALERT_WEBHOOK_TIMEOUT_MS).toBe(5000)
    // one claim covers both: the webhook is not posted more often than the email is sent
    expect(db.rpc).toHaveBeenCalledTimes(1)
    expect(db.rpc).toHaveBeenCalledWith('claim_ops_alert', { p_kind: 'worker_error', p_every_seconds: 3600 })
    const held = fetchStandIn({ [POSTMARK]: [json(200)], [WEBHOOK]: [json(200)] })
    expect(await sendOpsAlert(claiming(false) as unknown as Db, alert, env())).toBe('held')
    expect(held.calls).toHaveLength(0)
    // a job's alert is claimed under its own name
    const job = claiming()
    await sendOpsAlert(job as unknown as Db, { kind: 'cron_failed', details: { Job: 'cleanup' } }, env(), { claimAs: 'cron_failed:cleanup' })
    expect(job.rpc).toHaveBeenCalledWith('claim_ops_alert', { p_kind: 'cron_failed:cleanup', p_every_seconds: 3600 })
  })

  it('the email service down: the alert still goes, by the webhook, and no alert is raised about the alert', async () => {
    const web = fetchStandIn({ [POSTMARK]: [json(503)], [WEBHOOK]: [json(200)] })
    expect(await sendOpsAlert(claiming() as unknown as Db, alert, env())).toBe('sent')
    expect(web.to(POSTMARK)).toHaveLength(2)
    expect(web.to(WEBHOOK)).toHaveLength(1)
    expect(logged('error')).toContain('[Alert] the email channel failed for worker_error; the webhook channel carried it')
    expect(background.alerts).toHaveLength(0)
  })

  it('the webhook down: the email still goes; both down: it says so and does not throw', async () => {
    const web = fetchStandIn({ [POSTMARK]: [json(200, { MessageID: 'm-1' })], [WEBHOOK]: [json(500)] })
    expect(await sendOpsAlert(claiming() as unknown as Db, alert, env())).toBe('sent')
    expect(web.to(POSTMARK)).toHaveLength(1)
    // the email went, so the answer was not held for the webhook: its failure is logged when it comes
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(logged('error')).toContain('[Alert] the webhook channel failed: HTTP 500')
    // the address of the webhook can carry a secret: it is never logged
    expect(logged('error') + logged('log') + logged('warn')).not.toContain('hooks.example.test')

    fetchStandIn({ [POSTMARK]: [new TypeError('fetch failed')], [WEBHOOK]: [new TypeError('fetch failed')] })
    await expect(sendOpsAlert(claiming() as unknown as Db, alert, env())).resolves.toBe('failed')
    // a database that cannot answer, or none at all, does not stop an alert (this instance's memory keeps the hour)
    fetchStandIn({ [POSTMARK]: [json(200)], [WEBHOOK]: [json(200)] })
    await expect(sendOpsAlert({ rpc: async () => { throw new Error('down') } } as unknown as Db, { kind: 'pdf_failed', details: {} }, env())).resolves.toBe('sent')
    await expect(sendOpsAlert(null, { kind: 'email_failed', details: {} }, env())).resolves.toBe('sent')
    expect(await postOpsAlertWebhook(WEBHOOK, { text: 't', source: 'web', at: 'now' }, { fetchImpl: async () => { throw new Error('x') }, log: () => undefined })).toBe(false)
  })

  it('either channel alone is enough; with neither, alerts are off and nothing is asked', async () => {
    // the webhook alone (no address, or no email service)
    const only = fetchStandIn({ [WEBHOOK]: [json(200)] })
    expect(await sendOpsAlert(claiming() as unknown as Db, alert, env({ ALERT_EMAIL: '' }))).toBe('sent')
    expect(only.calls.map((call) => call.url)).toEqual([WEBHOOK])
    // the email alone, as before this ticket
    const before = fetchStandIn({ [POSTMARK]: [json(200, { MessageID: 'm-1' })] })
    expect(await sendOpsAlert(claiming() as unknown as Db, alert, env({ [OPS_ALERT_WEBHOOK_ENV]: '' }))).toBe('sent')
    expect(before.calls.map((call) => call.url)).toEqual([POSTMARK])
    // neither
    const none = fetchStandIn({})
    const db = claiming()
    expect(await sendOpsAlert(db as unknown as Db, alert, env({ ALERT_EMAIL: '', [OPS_ALERT_WEBHOOK_ENV]: '' }))).toBe('off')
    expect(db.rpc).not.toHaveBeenCalled()
    expect(none.calls).toHaveLength(0)
    expect(opsAlertChannels(env({ ALERT_EMAIL: '', [OPS_ALERT_WEBHOOK_ENV]: '' }))).toEqual({ email: false, webhook: false })
    expect(opsAlertChannels(env())).toEqual({ email: true, webhook: true })
  })

  it('a caller that awaits an alert never waits for the webhook once the email has gone', async () => {
    let answer: (response: Response) => void = () => undefined
    const hanging = new Promise<Response>((resolve) => { answer = resolve })
    const posts: string[] = []
    vi.stubGlobal('fetch', async (input: string | URL) => {
      posts.push(String(input))
      return String(input) === WEBHOOK ? hanging : json(200, { MessageID: 'm-1' })
    })
    // the webhook has not answered, and the alert has: with the email gone there is nothing to wait for
    expect(await sendOpsAlert(claiming() as unknown as Db, alert, env())).toBe('sent')
    expect(posts.sort()).toEqual([POSTMARK, WEBHOOK].sort())
    answer(json(200))
    expect(read('apps/web/src/lib/ops-alert.ts')).toContain('if (posting) afterResponse(posting)')
  })

  it('the setting is written down by name only, and a customer’s request never waits for an alert', () => {
    expect(read('apps/web/.env.example')).toMatch(/^# OPS_ALERT_WEBHOOK_URL=$/m)
    const source = read('apps/web/src/lib/ops-alert.ts')
    // the email and PDF clients raise theirs after the response has gone
    expect(source).toContain('afterResponse(')
    expect(read('apps/web/src/lib/postmark.ts')).toContain("alertInBackground({ kind: 'email_failed'")
    expect(read('apps/web/src/lib/docraptor.ts')).toContain('alertInBackground(alert)')
  })
})

// ---------------------------------------------------------------------------------------------
describe('T-225 D7: Upstash unreachable', () => {
  const down: RateLimitStore = {
    async incrementWithExpiry() {
      throw new Error('redis down')
    },
  }
  const databaseDown: RateLimitStore = {
    async incrementWithExpiry() {
      throw new Error('database down')
    },
  }
  const ones: RateLimitStore = { incrementWithExpiry: async (keys) => keys.map(() => 1) }
  // inside one minute of the clock, whatever the time the test runs at
  const fixClock = () => vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-02T10:00:10.000Z'))

  it('what costs money: the 31st request from one address on an instance is refused, even with the database down too', async () => {
    fixClock()
    setRateLimitStoreForTesting(down)
    setRateLimitFallbackForTesting(databaseDown)
    for (const scope of COST_BEARING_SCOPES) {
      for (let i = 1; i <= MEMORY_LIMIT.perIp; i++) expect((await checkRateLimit(scope, { ip: '203.0.113.9', key: `tk_${i}` })).allowed, `${scope} ${i}`).toBe(true)
      expect(await checkRateLimit(scope, { ip: '203.0.113.9', key: 'tk_x' }), scope).toEqual({ allowed: false, limitType: 'ip', retryAfterSeconds: 50 })
      // another caller is untouched
      expect((await checkRateLimit(scope, { ip: '203.0.113.10', key: 'tk_y' })).allowed, scope).toBe(true)
    }
    expect(MEMORY_LIMIT).toEqual({ windowSeconds: 60, perIp: 30, perKey: 120, maxEntries: 5000 })
    expect(logged('warn')).toContain('Blocked quotes request, counted on this server instance while Upstash cannot be asked (ip limit, 50s left)')
    // the next minute starts a new count
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-02T10:01:00.000Z'))
    expect((await checkRateLimit('quotes', { ip: '203.0.113.9', key: 'tk_x' })).allowed).toBe(true)
  })

  it('one business from many addresses is held too, and the database’s own count still decides below that', async () => {
    fixClock()
    setRateLimitStoreForTesting(down)
    setRateLimitFallbackForTesting(ones)
    for (let i = 1; i <= MEMORY_LIMIT.perKey; i++) expect((await checkRateLimit('chat', { ip: `198.51.100.${i}`, key: 'tk_attacked' })).allowed).toBe(true)
    expect(await checkRateLimit('chat', { ip: '198.51.100.250', key: 'tk_attacked' })).toMatchObject({ allowed: false, limitType: 'key' })
    // under this instance's count, the database is still asked and still refuses (T-221)
    setRateLimitFallbackForTesting({ incrementWithExpiry: async (keys) => keys.map(() => 999_999) })
    expect((await checkRateLimit('quotes', { ip: '192.0.2.1', key: 'tk_b' })).allowed).toBe(false)
  })

  it('a cheap request still goes ahead when Upstash does not answer, as before, and is not counted here', async () => {
    fixClock()
    setRateLimitStoreForTesting(down)
    setRateLimitFallbackForTesting(databaseDown)
    for (const scope of ['leads', 'quote_page', 'widget_config', 'uploads', 'quote_actions', 'login'] as const) {
      expect((COST_BEARING_SCOPES as readonly string[]).includes(scope)).toBe(false)
      for (let i = 0; i < 40; i++) expect((await checkRateLimit(scope, { ip: '203.0.113.9', key: 'tk_a' })).allowed, scope).toBe(true)
    }
    expect(memoryCountersHeld()).toBe(0)
    expect(logged('error')).toContain('FAILING OPEN: Upstash did not answer for leads')
  })

  it('no real customer meets it: its numbers are at or above every per-minute limit of what it guards', () => {
    for (const scope of COST_BEARING_SCOPES) {
      for (const window of RATE_LIMITS[scope]) {
        if (window.seconds !== MEMORY_LIMIT.windowSeconds) continue
        expect(MEMORY_LIMIT.perIp, scope).toBeGreaterThanOrEqual(window.perIp)
        expect(MEMORY_LIMIT.perKey, scope).toBeGreaterThanOrEqual(window.perKey)
      }
    }
    // it adds no wait: a count, no promise; and Upstash's own half second is as it was
    expect(countInMemory('quotes', { ip: '203.0.113.1' })).toEqual({ allowed: true, retryAfterSeconds: 0 })
    expect(RATE_LIMIT_TIMEOUT_MS).toBe(500)
  })

  it('Upstash not set up: the live site is treated as unreachable; anywhere else is as before; the one switch still turns everything off', async () => {
    fixClock()
    // development and the checks: the database alone, and with it down the request goes ahead (as before this ticket)
    setRateLimitStoreForTesting(null)
    setRateLimitFallbackForTesting(databaseDown)
    for (let i = 0; i < 40; i++) expect((await checkRateLimit('quotes', { ip: '203.0.113.9', key: 'tk_a' })).allowed).toBe(true)
    expect(memoryCountersHeld()).toBe(0)
    // the live site
    vi.stubEnv('VERCEL_ENV', 'production')
    for (let i = 1; i <= MEMORY_LIMIT.perIp; i++) expect((await checkRateLimit('quotes', { ip: '203.0.113.9', key: 'tk_a' })).allowed).toBe(true)
    expect((await checkRateLimit('quotes', { ip: '203.0.113.9', key: 'tk_a' })).allowed).toBe(false)
    expect((await checkRateLimit('leads', { ip: '203.0.113.9', key: 'tk_a' })).allowed).toBe(true)
    // RATE_LIMITS_OFF
    vi.stubEnv('RATE_LIMITS_OFF', 'true')
    for (let i = 0; i < 5; i++) expect((await checkRateLimit('quotes', { ip: '203.0.113.9', key: 'tk_a' })).allowed).toBe(true)
  })

  it('the memory is small and bounded', () => {
    const map = new TtlMap<number>(100)
    for (let i = 0; i < 1000; i++) map.set(`k${i}`, i, 60, 1_000_000)
    expect(map.size).toBeLessThanOrEqual(100)
    // the newest is kept, and what has run out is gone
    expect(map.get('k999', 1_000_000)).toBe(999)
    expect(map.get('k999', 1_000_000 + 61_000)).toBeUndefined()
    // run-out entries make room first
    const tidy = new TtlMap<number>(3)
    tidy.set('a', 1, 1, 0)
    tidy.set('b', 2, 1, 0)
    tidy.set('c', 3, 100, 0)
    tidy.set('d', 4, 100, 5000)
    expect(tidy.size).toBe(2)
    expect(tidy.get('c', 5000)).toBe(3)
    // attacker-made keys cannot grow it: 20 000 addresses in a minute stay within the cap
    for (let i = 0; i < 20_000; i++) countInMemory('quotes', { ip: `ip-${i}` }, 60_000)
    expect(memoryCountersHeld()).toBeLessThanOrEqual(MEMORY_LIMIT.maxEntries)
  })
})

// ---------------------------------------------------------------------------------------------
describe('T-225 D7: the assistant’s strikes when no store can be reached', () => {
  const visitor = { deviceId: 'device-0123456789abcdef', ipHash: 'a'.repeat(32) }
  const failing = (): GuardStore & { asked: number } => {
    const store = {
      asked: 0,
      get: async () => { store.asked++; throw new Error('down') },
      set: async () => { store.asked++; throw new Error('down') },
      increment: async () => { store.asked++; throw new Error('down') },
      remove: async () => { store.asked++; throw new Error('down') },
    }
    return store as GuardStore & { asked: number }
  }

  it('strikes are kept in memory instead of not at all, and a visitor struck often enough is blocked', async () => {
    const now = 1_800_000_000
    const stores = failing()
    const store = guardWithMemory(stores, memoryGuardStore(() => now * 1000), GUARD_ALL_STORES_MS, () => undefined, 60_000, () => now * 1000)
    let last = await recordStrike(store, visitor, now)
    expect(last.recorded).toBe(true)
    for (let i = 1; i < VOICE_GUARD.strikesToBlock; i++) last = await recordStrike(store, visitor, now + i)
    expect(last).toMatchObject({ recorded: true, blocked: true })
    expect(await guardStatus(store, visitor, null, now + 10)).toMatchObject({ blocked: true })
    // with no memory under them (as before this ticket) nothing was recorded and nobody was blocked
    expect(await recordStrike(failing(), visitor, now)).toMatchObject({ recorded: false, blocked: false })
    // after the first failure the stores are left alone for a minute (a guard has little time): only the
    // first step's two questions, asked together, ever reached them
    expect(stores.asked).toBe(2)
    expect(GUARD_ALL_STORES_MS).toBeLessThan(VOICE_GUARD.storeTimeoutMs)
  })

  it('the day’s call counts are kept in memory too', async () => {
    const store = guardWithMemory(failing(), memoryGuardStore(), GUARD_ALL_STORES_MS)
    expect(await store.increment('voice:calls:business:tnt_1:2026-12-02', 60)).toBe(1)
    expect(await store.increment('voice:calls:business:tnt_1:2026-12-02', 60)).toBe(2)
    expect(await store.get('voice:calls:business:tnt_1:2026-12-02')).toBe('2')
    await store.remove(['voice:calls:business:tnt_1:2026-12-02'])
    expect(await store.get('voice:calls:business:tnt_1:2026-12-02')).toBeNull()
  })

  it('once the stores answer again theirs is the word, and what memory kept is read only where they hold nothing', async () => {
    let up = false
    let clock = 0
    const kept = new Map<string, string>([['blocked-before', 'from the stores']])
    const stores: GuardStore = {
      get: async (key) => { if (!up) throw new Error('down'); return kept.get(key) ?? null },
      set: async (key, value) => { if (!up) throw new Error('down'); kept.set(key, value) },
      increment: async () => { if (!up) throw new Error('down'); return 7 },
      remove: async (keys) => { if (!up) throw new Error('down'); for (const key of keys) kept.delete(key) },
    }
    const said: string[] = []
    const store = guardWithMemory(stores, memoryGuardStore(() => clock), 50, () => void said.push('fallback'), 60_000, () => clock)
    await store.set('struck-in-outage', 'from memory', 600)
    await store.set('blocked-before', 'newer, from memory', 600)
    expect(said).toEqual(['fallback'])
    expect(await store.get('struck-in-outage')).toBe('from memory')
    // the stores are back, and the minute's rest is over
    up = true
    clock = 61_000
    expect(await store.get('blocked-before')).toBe('from the stores')
    expect(await store.get('struck-in-outage')).toBe('from memory')
    expect(await store.increment('count', 60)).toBe(7)
    // a later write reaches the stores, and memory's copy goes
    await store.set('struck-in-outage', 'written to the stores', 600)
    expect(kept.get('struck-in-outage')).toBe('written to the stores')
    expect(await store.get('struck-in-outage')).toBe('written to the stores')
    // a store that does not answer in time is treated as one that failed
    const hung: GuardStore = { get: () => new Promise(() => undefined), set: () => new Promise(() => undefined), increment: () => new Promise(() => undefined), remove: () => new Promise(() => undefined) }
    const slow = guardWithMemory(hung, memoryGuardStore(), 20)
    expect(await slow.increment('k', 60)).toBe(1)
  })

  it('the real guard store has memory under it, whichever stores there are', () => {
    const source = read('apps/web/src/lib/assistant/guard-store.ts')
    expect(source.match(/cached = withMemory\(/g)).toHaveLength(2)
    expect(source).toContain('guardWithMemory(stores, memoryGuardStore(), GUARD_ALL_STORES_MS')
  })
})
