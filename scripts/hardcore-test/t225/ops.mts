// T-225, the "ops" section of verify-t225: the worker when something goes wrong. The worker's own
// entry (apps/worker/src/index.ts, as deployed: the guarded handlers) runs in this process against
// the local database; where it reaches an outside service it is handed the address of a listener of
// this script (the alert webhook, the error tracker) or, for the email service, its requests are
// caught in this process and answered by a listener (nothing leaves the machine). The local worker
// on 8787 is asked for /health. No model is asked, no email is sent.
//
// What it proves
//   E4  the worker's /health LOOKS: the database, the queue and the file store answer "ok", the
//       5-minute check "not_checked" (no timer runs locally); names and states only, none of its
//       settings' values; twenty asks in a second are all answered
//   D4  a quote job the queue gave up (a message on the dead-letter queue) marks its quote failed with
//       the owner's plain sentence, and the business reads it on the quote's page; the message is
//       acknowledged; a dead job whose quote was priced in the meantime leaves it as it is
//   D6  the owner is told on two channels: one post to the webhook, with only `text`, `source`, `at`,
//       from "worker"; and one alert email; a second dead job in the hour posts nothing more
//   E3  one error report to the error tracker beside it, in the tracker's own format, with no
//       customer's address in it; a request the worker cannot price (/process) is reported and alerted
//   D2  the worker's email is tried once more after a "busy" answer (two requests, the same body);
//       an email that fails twice raises the owner's "An email could not be sent" alert
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { Harness, Row } from '../t201/harness.mts'
import { ROOT, http } from '../lib.mjs'
import { DEAD_QUOTE_SENTENCE } from '../../../packages/shared/src/quote-turn'
import * as workerModule from '../../../apps/worker/src/index'
import { sendEmail } from '../../../apps/worker/src/email/postmark'
import { workerEnv } from '../t224/stand-in.mts'
import { FORM_ANSWERS, browserCookies, createService, formService, json, listener, request, sleep, type Listener } from './kit.mts'

const POSTMARK_HOST = 'api.postmarkapp.com'
/** The worker's handlers as deployed (its default export; tsx may wrap it once more) */
type Handlers = { fetch(request: Request, env: never, ctx: never): Promise<Response>; queue(batch: never, env: never, ctx: never): Promise<void> }
const loaded = workerModule as unknown as { default: Handlers & { default?: Handlers } }
const worker: Handlers = loaded.default.default ?? loaded.default

/** Every request this process makes to the email service goes to `to` instead (and nothing else is changed) */
function catchEmail(to: Listener): () => void {
  const real = globalThis.fetch
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    if (url.host === POSTMARK_HOST) return real(`${to.url}${url.pathname}`, init)
    return real(input, init)
  }) as typeof fetch
  return () => {
    globalThis.fetch = real
  }
}

const aroundAt = (text: string) => [...text.matchAll(/.{0,40}@.{0,40}/g)].map((m) => m[0])
type Envelope = { lines: string[]; event: Record<string, unknown> | null; auth: string }
const envelopeOf = (body: string, auth: string): Envelope => {
  const lines = body.split('\n').filter(Boolean)
  return { lines, event: json(lines[2] ?? ''), auth }
}

export async function run(h: Harness): Promise<void> {
  const { check, section, rows, app, cfg } = h
  const admin = { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` }
  const clearAlert = (kind: string) => http('DELETE', `${cfg.supabaseUrl}/rest/v1/ops_alerts?kind=eq.${kind}`, { headers: admin })

  // =========================================================================
  section('E4. The worker\'s /health looks at what it needs')
  // =========================================================================
  {
    const got = await http('GET', 'http://localhost:8787/health', { timeoutMs: 15_000 })
    const body = (got.json ?? {}) as Row
    check('/health answers 200, ok, status "ok"', got.status === 200 && body.ok === true && body.status === 'ok', body)
    check('…its checks are exactly the database, the queue and the file store "ok", and the 5-minute check "not_checked" (no timer runs locally)', JSON.stringify(body.checks) === JSON.stringify({ database: 'ok', queue: 'ok', storage: 'ok', scheduled: 'not_checked' }) && Array.isArray(body.failed) && (body.failed as unknown[]).length === 0, { checks: body.checks, failed: body.failed })
    check('…and it still says what it said before (which model key, the stand-in, the database)', 'ai' in body && 'aiKey' in body && body.hasSupabase === true, Object.keys(body))
    // the values of the worker's local settings (read here, never printed): none is in the answer
    const values = readFileSync(path.join(ROOT, 'apps/worker/.dev.vars'), 'utf8').split('\n').map((line) => /^[A-Z0-9_]+=(.*)$/.exec(line)?.[1]?.replace(/^["']|["']$/g, '') ?? '').filter((value) => value.length >= 8)
    check('…with none of the worker\'s settings\' values in it', values.length > 0 && values.every((value) => !got.text.includes(value)), `${values.filter((value) => got.text.includes(value)).length} value(s) found`)
    const many = await Promise.all(Array.from({ length: 20 }, () => http('GET', 'http://localhost:8787/health', { timeoutMs: 15_000 })))
    check('twenty asks at once are all answered 200', many.every((one) => one.status === 200), many.map((one) => one.status))
  }

  // =========================================================================
  section('The fixtures: a business, a quote priced and sent, a listener for each outside service')
  // =========================================================================
  const biz = await h.business('t225o')
  const key = await h.siteKey(biz)
  const service = await createService(biz, formService())
  const one = await request(key, service.id, 'Dora Deadletter', FORM_ANSWERS())
  const two = await request(key, service.id, 'Pele Pricedalready', FORM_ANSWERS())
  check('two requests are priced by the local worker and sent', one.quote.status === 'sent' && two.quote.status === 'sent', [one.quote.status, two.quote.status])
  if (!one.id || !two.id) throw new Error('a fixture request was not accepted: nothing below can run')
  const hook = await listener()
  const tracker = await listener()
  const mail = await listener()
  mail.answer({ status: 200, body: JSON.stringify({ ErrorCode: 0, Message: 'OK', MessageID: 'stand-in' }) })
  const uncatch = catchEmail(mail)
  const env = workerEnv({
    SUPABASE_URL: cfg.supabaseUrl,
    SUPABASE_SERVICE_KEY: cfg.serviceKey,
    OPS_ALERT_WEBHOOK_URL: `${hook.url}/hook`,
    SENTRY_DSN: `http://t225public@127.0.0.1:${tracker.port}/7`,
    // not a key: every request to the email service is caught in this process (catchEmail)
    POSTMARK_API_TOKEN: 'local-stand-in-token',
    POSTMARK_FROM_EMAIL: 'quotes@example.com',
    ALERT_EMAIL: 'owner-alerts@example.com',
  })
  const later: Array<Promise<unknown>> = []
  const ctx = { waitUntil: (work: Promise<unknown>) => void later.push(work), passThroughOnException: () => undefined } as never
  const settle = async () => {
    await Promise.allSettled(later.splice(0))
    await sleep(300)
  }
  const message = (body: unknown) => {
    const seen = { acked: 0, retried: 0 }
    return { seen, message: { id: h.shortId(), timestamp: new Date(), body, attempts: 1, ack: () => void (seen.acked += 1), retry: () => void (seen.retried += 1) } }
  }
  const deliver = async (body: unknown) => {
    const m = message(body)
    await worker.queue({ queue: 'quote-jobs-local-dlq', messages: [m.message], retryAll: () => undefined, ackAll: () => undefined } as never, env as never, ctx)
    await settle()
    return m.seen
  }

  try {
    // =========================================================================
    section('D4. A quote job the queue gave up')
    // =========================================================================
    await clearAlert('dead_letter')
    h.expectOk('put the quote back to waiting for its price', await h.patch('quotes', `id=eq.${one.id}`, { status: 'generating' }))
    const requestId = String(one.quote.quote_request_id ?? '')
    const [hooksBefore, reportsBefore, mailsBefore] = [hook.heard.length, tracker.heard.length, mail.heard.length]
    const seen = await deliver({ quoteId: one.id, quoteRequestId: requestId, tenantId: biz.tenantId })
    const after = (await rows('quotes', `id=eq.${one.id}&select=status,content_json`))[0] ?? {}
    check('the quote that was still waiting is marked failed', after.status === 'failed', after.status)
    check(`…with the owner's plain sentence as its reason: "${DEAD_QUOTE_SENTENCE}"`, (after.content_json as { error?: string } | null)?.error === DEAD_QUOTE_SENTENCE, after.content_json)
    check('…and the message is acknowledged, never put back', seen.acked === 1 && seen.retried === 0, seen)
    const posts = hook.heard.slice(hooksBefore)
    const post = json<Record<string, unknown>>(posts[0]?.body ?? '')
    check('the owner is told on the webhook: ONE post', posts.length === 1, posts.map((p) => p.body.slice(0, 200)))
    check('…its body has exactly `text`, `source` and `at`, and comes from "worker"', !!post && JSON.stringify(Object.keys(post).sort()) === '["at","source","text"]' && post.source === 'worker', post)
    check('…its text says a job ended in the dead-letter queue, names the quote, and what was done', /A job ended in the dead-letter queue/.test(String(post?.text)) && String(post?.text).includes(`Quote: ${one.id}`) && /marked failed/.test(String(post?.text)), post?.text)
    const mails = mail.heard.slice(mailsBefore).map((m) => json<{ To?: string; Subject?: string; Tag?: string }>(m.body))
    check('…and by email, to the owner\'s alert address', mails.some((m) => m?.To === 'owner-alerts@example.com' && /dead-letter/.test(String(m.Subject))), mails.map((m) => [m?.To?.replace(/@.*/, '@…'), m?.Subject, m?.Tag]))
    check('the business is emailed that the request could not be priced (once)', mails.filter((m) => m?.To === biz.email).length === 1, mails.map((m) => [m?.Subject, m?.Tag]))
    const reports = tracker.heard.slice(reportsBefore)
    const envelope = reports[0] ? envelopeOf(reports[0].body, String(reports[0].headers['x-sentry-auth'] ?? '')) : null
    check('one error report goes to the error tracker, to its envelope address', reports.length === 1 && reports[0]!.path === '/api/7/envelope/', reports.map((r) => r.path))
    check('…in the tracker\'s format: its key in the X-Sentry-Auth header, three lines, an event named DeadLetter', !!envelope && /sentry_key=t225public/.test(envelope.auth) && envelope.lines.length === 3 && JSON.stringify(envelope.event ?? {}).includes('DeadLetter'), envelope && { auth: envelope.auth.replace(/sentry_key=\w+/, 'sentry_key=…'), lines: envelope.lines.length, event: envelope.lines[2]?.slice(0, 300) })
    check('…with no email address in its event (the envelope\'s header carries only the tracker\'s own address)', !!envelope && !(envelope.lines[2] ?? '').includes('@'), envelope && aroundAt(envelope.lines[2] ?? ''))

    // the business's page reads the sentence
    {
      const { browserDeps } = await import('../browser.mjs')
      const browser = await browserDeps().chromium.launch()
      try {
        const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })).newPage()
        await page.context().addCookies(browserCookies(biz))
        await page.goto(`${app}/app/quotes/${one.id}`, { waitUntil: 'networkidle' })
        await page.getByText(DEAD_QUOTE_SENTENCE).first().waitFor({ timeout: 20_000 }).catch(() => undefined)
        const text = (await page.locator('main').first().innerText().catch(() => '')).replace(/\s+/g, ' ')
        check(`the business's quote page says "${DEAD_QUOTE_SENTENCE}" and to quote it themselves`, text.includes(DEAD_QUOTE_SENTENCE) && /quote it yourself/.test(text), text.slice(0, 400))
      } finally {
        await browser.close()
      }
    }

    const [hooks2, mails2] = [hook.heard.length, mail.heard.length]
    const priced = await deliver({ quoteId: two.id, quoteRequestId: String(two.quote.quote_request_id ?? ''), tenantId: biz.tenantId })
    const still = (await rows('quotes', `id=eq.${two.id}&select=status`))[0] ?? {}
    check('a dead job whose quote was priced and sent in the meantime leaves it as it is ("sent"), and the message is acknowledged', still.status === 'sent' && priced.acked === 1, { status: still.status, priced })
    check('…the business is not emailed', mail.heard.slice(mails2).every((m) => json<{ To?: string }>(m.body)?.To !== biz.email), mail.heard.length - mails2)
    check('…and a second dead job in the same hour posts nothing more to the webhook (one alert of a kind an hour)', hook.heard.length === hooks2, hook.heard.slice(hooks2).map((p) => p.body.slice(0, 160)))

    // =========================================================================
    section('E3 and D6. A request the worker cannot price')
    // =========================================================================
    await clearAlert('quote_failed')
    await clearAlert('worker_error')
    const [hooks3, reports3] = [hook.heard.length, tracker.heard.length]
    const ghost = 'qte_000000000000000000000000'
    const res = await worker.fetch(new Request('http://worker.local/process', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ quoteId: ghost, quoteRequestId: 'qr_000000000000000000000000' }) }), env as never, ctx)
    await settle()
    check('/process for a quote that does not exist answers 500', res.status === 500, res.status)
    const ghostPosts = hook.heard.slice(hooks3).map((p) => json<{ text?: string; source?: string }>(p.body))
    check('…the webhook gets "A quote could not be priced", naming the quote', ghostPosts.some((p) => /A quote could not be priced/.test(String(p?.text)) && String(p?.text).includes(`Quote: ${ghost}`) && p?.source === 'worker'), ghostPosts)
    const ghostReports = tracker.heard.slice(reports3).map((r) => envelopeOf(r.body, String(r.headers['x-sentry-auth'] ?? '')))
    check('…and the error tracker gets a report about it, with no email address in it', ghostReports.length >= 1 && ghostReports.every((e) => e.lines.length === 3 && !(e.lines[2] ?? '').includes('@')), ghostReports.map((e) => aroundAt(e.lines[2] ?? '')))

    // =========================================================================
    section('D2. The worker\'s email: one more try after "busy"; an alert when it does not go')
    // =========================================================================
    {
      const from = mail.heard.length
      let n = 0
      mail.answer(() => (n++ === 0 ? { status: 503, body: '{"ErrorCode":503,"Message":"busy"}' } : { status: 200, body: '{"ErrorCode":0,"Message":"OK"}' }))
      const sent = await sendEmail({ apiToken: 'local-stand-in-token', fromEmail: 'quotes@example.com' }, { from: { kind: 'business' }, to: 'someone@example.com', subject: 'T-225 retry', htmlBody: '<p>T-225</p>', textBody: 'T-225', tag: 't225-retry' })
      const tries = mail.heard.slice(from)
      check('the email service answers "busy" once: the worker asks again, with the same body, and the email goes', sent.success === true && tries.length === 2 && tries[0]!.body === tries[1]!.body, { success: sent.success, tries: tries.length })
    }
    {
      await clearAlert('email_failed')
      const [from, hooks4] = [mail.heard.length, hook.heard.length]
      mail.answer((req) => (json<{ Tag?: string }>(req.body)?.Tag === 't225-fails' ? { status: 503, body: '{"ErrorCode":503,"Message":"busy"}' } : { status: 200, body: '{"ErrorCode":0,"Message":"OK"}' }))
      // through the worker's entry, as an email in a job is sent: the failure listener is set by it
      const res2 = await worker.fetch(new Request('http://worker.local/health'), env as never, ctx)
      await res2.text()
      const failed = await sendEmail({ apiToken: 'local-stand-in-token', fromEmail: 'quotes@example.com' }, { from: { kind: 'business' }, to: 'someone@example.com', subject: 'T-225 fails', htmlBody: '<p>T-225</p>', textBody: 'T-225', tag: 't225-fails' })
      await settle()
      const tries = mail.heard.slice(from).filter((m) => json<{ Tag?: string }>(m.body)?.Tag === 't225-fails')
      const alerts = hook.heard.slice(hooks4).map((p) => String(json<{ text?: string }>(p.body)?.text ?? ''))
      check('the email service is "busy" both times: two requests, no third, and the email is reported as not sent', failed.success === false && tries.length === 2, { success: failed.success, tries: tries.length })
      check('…and the owner is told: "An email could not be sent | Email: t225-fails | Result: HTTP 503 | Tries: 2"', alerts.some((text) => text.includes('An email could not be sent') && text.includes('Email: t225-fails') && text.includes('Result: HTTP 503') && text.includes('Tries: 2')), alerts)
    }
  } finally {
    uncatch()
    await Promise.all([hook.close(), tracker.close(), mail.close()])
  }
}
