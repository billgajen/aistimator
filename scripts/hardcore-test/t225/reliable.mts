// T-225, the "reliable" section of verify-t225 (D1, E4 on the web). Against the real servers (the
// built web app, the local worker and database). No model is asked.
//
// What it proves
//   D1  the daily work is eight jobs, each at its own address: each refuses a request with no secret or
//       one nearly right, and with the right one runs its own passes and says how each went; a quote whose
//       link ran out is marked expired by the expiry job; an upload nobody linked for a day is removed by
//       the clean-up job; every pass writes one line to the web app's log, and every job one more at its end
//   D1  the old address /api/cron/lifecycle still answers as it did (the ten older scripts read its keys),
//       says which addresses replaced it, and does not run the new account deletions
//   E4  /api/health: no sign-in, four named checks, "ok" or "fail" and nothing else, kept 30 seconds,
//       never stored by a cache, and HEAD answers the same
// Not here (the built web app does not honour the settings they need; see the verify notes): the email
// retry against a stand-in for Postmark, the alert on the webhook channel from the web app, a missing
// DocRaptor key on the live site, and the rate limits with Upstash unreachable.
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { Harness, Row } from '../t201/harness.mts'
import { ROOT } from '../lib.mjs'
import { FORM_ANSWERS, createService, formService, json, request, webLog, type Json } from './kit.mts'

const SECRET = 'local-cron-t153'
/** Each job and its passes, in their order (apps/web/src/app/api/cron/jobs.ts) */
const JOBS: Record<string, string[]> = {
  expiry: ['expire'],
  reminders: ['bookings', 'handovers', 'quotes', 'emails'],
  cleanup: ['old-calls', 'counters', 'setup-jobs', 'uploads', 'demo'],
  rereads: ['websites'],
  'typical-prices': ['fill'],
  calls: ['abandoned', 'unfinished'],
  whatsapp: ['renewal', 'release-alert'],
  // T-229 and T-231 added the phone passes (numbers released before deletions; UK registrations checked)
  closures: ['exports', 'phone-registrations', 'phone-numbers', 'accounts'],
}
const OLD_KEYS = ['expired', 'remindersSent', 'remindersFailed', 'demoDeleted', 'uploadsDeleted', 'countersEmptied', 'whatsapp']
const REPLACED_BY = ['expiry', 'reminders', 'cleanup', 'typical-prices', 'whatsapp', 'calls', 'rereads'].map((job) => `/api/cron/${job}`)

type Report = { job?: string; ok?: boolean; ms?: number; passes?: Record<string, { ok?: boolean; ms?: number; error?: string; result?: Json | null }> }

export async function run(h: Harness): Promise<void> {
  const { check, section, rows, app } = h
  const cron = async (job: string, authorization?: string) => {
    const res = await fetch(`${app}/api/cron/${job}`, { headers: authorization ? { authorization } : {}, redirect: 'manual' })
    const text = await res.text()
    return { status: res.status, text, body: json<Report & Json>(text) }
  }

  // =========================================================================
  section('D1. The daily work is eight jobs, each at its own address')
  // =========================================================================
  const refused: Array<[string, number, number, number, string]> = []
  for (const job of Object.keys(JOBS)) {
    const none = await cron(job)
    const shorter = await cron(job, `Bearer ${SECRET.slice(0, -1)}`)
    const longer = await cron(job, `Bearer ${SECRET}x`)
    refused.push([job, none.status, shorter.status, longer.status, String((none.body?.error as Json | undefined)?.code ?? '')])
  }
  check('each of the eight jobs refuses a request with no secret, and one with a secret that is nearly right (shorter, longer): 401 "UNAUTHORIZED"', refused.every(([, a, b, c, code]) => a === 401 && b === 401 && c === 401 && code === 'UNAUTHORIZED'), refused)

  // the fixtures: a quote whose link ran out, and an upload nobody linked for 30 hours
  const biz = await h.business('t225r')
  const key = await h.siteKey(biz)
  const service = await createService(biz, formService())
  const sent = await request(key, service.id, 'Otto Outofdate', FORM_ANSWERS())
  check('a fixture quote is priced and sent (the expiry job needs one waiting for the customer)', sent.quote.status === 'sent', { status: sent.quote.status, answer: sent.sent.json })
  h.expectOk('the link ran out yesterday', await h.patch('quotes', `id=eq.${sent.id}`, { token_expires_at: new Date(Date.now() - 86_400_000).toISOString() }))
  const old = new Date(Date.now() - 30 * 3_600_000).toISOString()
  const stale = await h.sb.insert('assets', { tenant_id: biz.tenantId, type: 'image', file_name: 'abandoned.jpg', content_type: 'image/jpeg', size_bytes: 1000, r2_key: `${biz.tenantId}/1700000000225-abandoned.jpg`, created_at: old })
  const fresh = await h.sb.insert('assets', { tenant_id: biz.tenantId, type: 'image', file_name: 'just-now.jpg', content_type: 'image/jpeg', size_bytes: 1000, r2_key: `${biz.tenantId}/1700000000226-just-now.jpg` })

  const log = webLog()
  const ran: Record<string, { status: number; body: (Report & Json) | null; text: string }> = {}
  for (const job of Object.keys(JOBS)) ran[job] = await cron(job, `Bearer ${SECRET}`)
  // (a local database carries the unlinked uploads of every earlier run, oldest first and a batch a run: run until the backlog is through)
  let removed = Number(ran.cleanup?.body?.passes?.uploads?.result?.rows ?? 0)
  for (let i = 0; i < 12 && Number(ran.cleanup?.body?.passes?.uploads?.result?.found ?? 0) >= 300; i++) {
    ran.cleanup = await cron('cleanup', `Bearer ${SECRET}`)
    removed += Number(ran.cleanup.body?.passes?.uploads?.result?.rows ?? 0)
  }

  const shapes = Object.entries(JOBS).map(([job, passes]) => {
    const body = ran[job]!.body
    const named = Object.keys(body?.passes ?? {})
    return { job, status: ran[job]!.status, ok: body?.ok, named, right: ran[job]!.status === 200 && body?.job === job && body.ok === true && typeof body.ms === 'number' && JSON.stringify(named) === JSON.stringify(passes) && Object.values(body.passes ?? {}).every((pass) => pass.ok === true && typeof pass.ms === 'number') }
  })
  for (const shape of shapes) {
    check(`with the right secret the "${shape.job}" job runs its own passes (${JOBS[shape.job]!.join(', ')}), each to its end, and answers 200 saying so`, shape.right, { status: shape.status, ok: shape.ok, passes: ran[shape.job]!.body?.passes ?? ran[shape.job]!.text.slice(0, 300) })
  }

  const quote: Row = (await rows('quotes', `id=eq.${sent.id}&select=status`))[0] ?? {}
  check('the expiry job marks the quote whose link ran out as expired, and counts it', quote.status === 'expired' && Number(ran.expiry?.body?.passes?.expire?.result?.expired ?? 0) >= 1, { status: quote.status, result: ran.expiry?.body?.passes?.expire?.result })
  const there = async (row: Row) => (await rows('assets', `id=eq.${String(row.id)}&select=id`)).length > 0
  check('the clean-up job removes the upload nobody linked for 30 hours, and keeps one made a moment ago', removed >= 1 && !(await there(stale)) && (await there(fresh)), { removed, uploads: ran.cleanup?.body?.passes?.uploads?.result })
  check('…and says how many counters it emptied (a number)', typeof ran.cleanup?.body?.passes?.counters?.result?.emptied === 'number', ran.cleanup?.body?.passes?.counters)

  if (!log.known) check('the web app\'s log can be read (WEB_LOG)', false, process.env.WEB_LOG ?? 'WEB_LOG is not set')
  else {
    const lines = log.lines().filter((line) => line.includes('[Cron] '))
    const missing: string[] = []
    for (const [job, passes] of Object.entries(JOBS)) {
      for (const pass of passes) if (!lines.some((line) => new RegExp(`\\[Cron\\] ${job}/${pass} ok in \\d+ ms: `).test(line))) missing.push(`${job}/${pass}`)
      if (!lines.some((line) => new RegExp(`\\[Cron\\] ${job} done in \\d+ ms: ${passes.length} of ${passes.length} passes ok`).test(line))) missing.push(`${job} done`)
    }
    check('the web app\'s log has one line for every pass ("[Cron] expiry/expire ok in 12 ms: expired=1") and one for every job\'s end ("… done in … ms: 1 of 1 passes ok")', missing.length === 0, { missing, seen: lines.slice(-6) })
    const leaked = lines.filter((line) => /@|qte_|tnt_|Bearer/.test(line))
    check('…and those lines hold counts only: no address, no quote or business id, no secret', leaked.length === 0, leaked.slice(0, 3))
  }

  // =========================================================================
  section('D1. The old address still answers as it always did, and is no longer the schedule')
  // =========================================================================
  const lifecycleDenied = await cron('lifecycle', `Bearer ${SECRET}x`)
  check('/api/cron/lifecycle still refuses a wrong secret (401)', lifecycleDenied.status === 401, lifecycleDenied.status)
  const lifecycle = await cron('lifecycle', `Bearer ${SECRET}`)
  const body = lifecycle.body ?? {}
  check('with the right one it answers 200 with every key the older scripts read (expired, remindersSent, remindersFailed, demoDeleted, uploadsDeleted, countersEmptied, whatsapp)', lifecycle.status === 200 && OLD_KEYS.every((name) => name in body) && typeof body.countersEmptied === 'number' && typeof body.expired === 'number', { status: lifecycle.status, keys: Object.keys(body) })
  check('…it says which seven addresses replaced it', JSON.stringify(body.replacedBy) === JSON.stringify(REPLACED_BY), body.replacedBy)
  const jobs = Object.keys((body.jobs as Json | undefined) ?? {})
  check('…it runs those seven jobs, each to its end, and NOT the new account deletions', JSON.stringify([...jobs].sort()) === JSON.stringify(REPLACED_BY.map((a) => a.slice('/api/cron/'.length)).sort()) && !jobs.includes('closures') && Object.values((body.jobs as Record<string, Report>) ?? {}).every((job) => job.ok === true), { jobs, failed: Object.values((body.jobs as Record<string, Report>) ?? {}).filter((job) => job.ok !== true) })

  // =========================================================================
  section('E4. /api/health says whether the web app can do its work, and nothing else')
  // =========================================================================
  {
    // whether the local web app has an email token at all (read by name; the value is never printed)
    const envFile = path.join(ROOT, 'apps/web/.env.local')
    const emailSetUp = existsSync(envFile) && /^POSTMARK_API_TOKEN=["']?[^"'\s]+/m.test(readFileSync(envFile, 'utf8'))
    const from = Date.now()
    const first = await fetch(`${app}/api/health`, { redirect: 'manual' })
    const took = Date.now() - from
    const text = await first.text()
    const answer = json<{ ok?: boolean; checks?: Record<string, string>; at?: string }>(text)
    const checks = answer?.checks ?? {}
    check('asked with no sign-in, /api/health answers (no redirect to log-in) within about two seconds', (first.status === 200 || first.status === 503) && took < 2500, { status: first.status, took })
    check('…its answer has exactly three things: ok, checks and at', JSON.stringify(Object.keys(answer ?? {}).sort()) === JSON.stringify(['at', 'checks', 'ok']), text.slice(0, 300))
    check('…and exactly four checks, database, queue, storage and email, each "ok" or "fail"', JSON.stringify(Object.keys(checks).sort()) === JSON.stringify(['database', 'email', 'queue', 'storage']) && Object.values(checks).every((state) => state === 'ok' || state === 'fail'), checks)
    check('…the database and the queue (the local worker) are "ok"', checks.database === 'ok' && checks.queue === 'ok', checks)
    check('…and so is storage (the bucket the local web app is set up with)', checks.storage === 'ok', checks)
    // (the local web app has no email token: a check that is not set up is "fail", and the answer is then 503)
    if (emailSetUp) check('…email is set up here: all four are "ok", and the answer is 200 with ok: true', first.status === 200 && answer?.ok === true && Object.values(checks).every((state) => state === 'ok'), { status: first.status, answer })
    else check('…email is not set up on the local web app (no token): its check says "fail", and the whole answer is 503 with ok: false (a monitor would be told)', checks.email === 'fail' && first.status === 503 && answer?.ok === false, { status: first.status, answer })
    check('…"ok" is true exactly when every check is, and the status follows it (200, else 503)', answer?.ok === Object.values(checks).every((state) => state === 'ok') && first.status === (answer?.ok ? 200 : 503), { status: first.status, answer })
    check('…the answer names no host, setting, token, bucket or error', !/localhost|127\.0\.0\.1|ECONN|fetch failed|token|bucket|error|postmark|supabase|r2/i.test(text), text)
    check('…and is never kept by a cache (Cache-Control: no-store)', /no-store/.test(first.headers.get('cache-control') ?? ''), first.headers.get('cache-control'))
    const again = json<{ at?: string }>(await (await fetch(`${app}/api/health`)).text())
    check('asked again inside 30 seconds, it gives the answer it worked out the first time (the same "at"), so a monitor costs nothing', !!answer?.at && again?.at === answer.at, [answer?.at, again?.at])
    const head = await fetch(`${app}/api/health`, { method: 'HEAD' })
    const headBody = await head.text()
    check('HEAD /api/health (what free monitors send) gives the same status with no body', head.status === first.status && headBody === '', { status: head.status, body: headBody.slice(0, 100) })
  }
}
