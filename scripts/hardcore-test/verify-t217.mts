// T-217 check: the start screen of the quote link and the website form, a visit booked without an
// estimate, "Ask about my quote", the website's launch rule, and the small fixes, against the real
// servers (local stack). No model and no voice engine is asked: the Live token, the helper models,
// a made-up website, Postmark, Expo and Upstash are stand-ins this script starts. Nothing here
// touches production.
//
// What it proves
//   A  ONLY THE FORM: the config answer has the keys it always had and no start screen, and the
//      page (quote link and frame, 390 and 1280 px) is, character for character, the copy taken
//      before the start screen was built (t217-form-only.json)
//   B  a business with everything sees its choices as large cards, the estimate first (T-218: three,
//      "Ask about my quote" is a small link and never makes a screen by itself); each goes when
//      what it needs goes (visits switched off, she is switched off)
//   C  "Ask about my quote": the same answer whether or not anything was found; the links are
//      emailed only to the address the quotes were sent to, and open the quotes; never another
//      business's
//   D  a visit booked from the quote link lands in Bookings as a visit a customer made, with the
//      invite emailed to the customer and the business told; two customers cannot have one time;
//      change and cancel from the email's own link, up to the cut-off; a link opens no other booking
//   E  which choice was picked is counted in the form's existing analytics
//   F  the website says nothing of the assistant or the calendar while the switches are not "all"
//   G  an email the email service refuses is recorded as NOT sent, shown on the call, and tried
//      once more by the daily job
//   H  the monthly re-read goes through the worker, one job a business
//   I  a customer email draws the logo at its own size when that is under 56 px
//   J  in a browser at 390 and 1280 px: the start screen, back without losing the form, a visit
//      booked, the booking's own page, and the start screen inside a frame on another page
//
// Run by the checks:  node scripts/checks/run.mjs quick --only t217 --sets t217
// It needs the web app's development server started with the `t217` set's settings
// (scripts/checks/manifest.mjs). The harness is T-201's.
import nodeHttp from 'node:http'
import path from 'node:path'
import { mkdirSync } from 'node:fs'
import { h, finish } from './t201/harness.mts'
import { ROOT, http, sessionCookieHeader, shortId } from './lib.mjs'
import { formMarkup, keysOf, readCopy } from './t217-form-only.mts'
import { ASSISTANT_NAME } from '../../packages/shared/src/assistant'
import { defaultAvailability } from '../../apps/web/src/lib/calendar/availability'
import { ASK_ANSWER, ASK_WORDS, START_LINE, START_WORDS } from '../../apps/web/src/lib/start-screen'

const { app, cfg, sb, check, section, rows, patch } = h
const OPEN_A = 'tnt_t217startopen0000000a'
const PORT = 8803
const outDir = path.join(ROOT, 'scripts/hardcore-test/results/t217')
mkdirSync(outDir, { recursive: true })
const admin = { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
type Json = Record<string, unknown>

// ---------------------------------------------------------------------------
// Stand-ins: email (which can refuse an address), phones, the models, a website, the strike store
// ---------------------------------------------------------------------------
interface Mail { From: string; To: string; Subject: string; HtmlBody: string; TextBody: string; Tag?: string; Attachments?: Array<{ Name: string; ContentType: string; Content: string }> }
const mails: Mail[] = []
const pushes: Array<{ to: string; body: string }> = []
/** Addresses the email service has marked inactive: it refuses them as the real one does (422, code 406) */
const inactive = new Set<string>()
const refusedTries: string[] = []
const tokens: Array<{ instruction: string; tools: string[] }> = []
let siteExtra = ''
const redis = new Map<string, string>()
const redisCommand = ([name, key, ...rest]: unknown[]): unknown => {
  const k = String(key)
  switch (String(name).toUpperCase()) {
    case 'GET':
      return redis.get(k) ?? null
    case 'SET':
      redis.set(k, typeof rest[0] === 'string' ? rest[0] : JSON.stringify(rest[0]))
      return 'OK'
    case 'DEL':
      return [key, ...rest].filter((one) => redis.delete(String(one))).length
    case 'INCR': {
      if (!k.startsWith('voice:')) return 1
      const next = Number(redis.get(k) ?? 0) + 1
      redis.set(k, String(next))
      return next
    }
    default:
      return 1
  }
}
const model = (res: nodeHttp.ServerResponse, text: string) => {
  res.writeHead(200, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 10 } }))
}
const standIn = nodeHttp.createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', (c: Buffer) => chunks.push(c))
  req.on('end', () => {
    let body: unknown = null
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null')
    } catch {
      body = null
    }
    const url = req.url ?? '/'
    const send = (status: number, json: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(json))
    }
    if (url.startsWith('/postmark/email')) {
      const mail = body as Mail
      if (inactive.has(mail.To)) {
        refusedTries.push(mail.To)
        return send(422, { ErrorCode: 406, Message: `You tried to send to a recipient that has been marked as inactive. Found inactive addresses: ${mail.To}.` })
      }
      mails.push(mail)
      return send(200, { ErrorCode: 0, Message: 'OK', MessageID: `m-${shortId()}` })
    }
    if (url.startsWith('/outside')) {
      // a business's own page, on another origin than the app, with the form in a frame; it sizes the frame to the heights it is told, as the loader does
      const src = new URL(url, 'http://x').searchParams.get('src') ?? ''
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      return res.end(`<!doctype html><html><body><h1>A business's own page</h1><script>window.heights = []; window.addEventListener('message', function (e) { var h = e.data && e.data.height; if (typeof h === 'number') { window.heights.push(h); document.getElementById('form').style.height = h + 'px' } })</script><iframe id="form" src="${src.replace(/"/g, '')}" style="width:100%;max-width:640px;height:300px;border:0" title="Request an estimate"></iframe></body></html>`)
    }
    if (url.endsWith('/getReceipts')) return send(200, { data: {} })
    if (url.startsWith('/push') && url.endsWith('/send')) {
      pushes.push(...(body as Array<{ to: string; body: string }>))
      return send(200, { data: (body as unknown[]).map(() => ({ status: 'ok', id: `t-${shortId()}` })) })
    }
    if (url.startsWith('/site/')) {
      const pathName = `/${url.split('?')[0]!.split('/').slice(3).join('/')}`
      if (pathName === '/robots.txt') {
        res.writeHead(404)
        return res.end('')
      }
      res.writeHead(pathName === '/' ? 200 : 404, { 'Content-Type': 'text/html; charset=utf-8' })
      return res.end(pathName === '/' ? `<html><body><main><h1>Harlow</h1><p>${'We look after homes and small businesses across the county. '.repeat(4)} ${siteExtra}</p></main></body></html>` : '')
    }
    if (url.startsWith('/ai/auth_tokens')) {
      const setup = (body as { bidiGenerateContentSetup?: { systemInstruction?: { parts?: Array<{ text?: string }> }; tools?: Array<{ functionDeclarations?: Array<{ name: string }> }> } } | null)?.bidiGenerateContentSetup
      tokens.push({ instruction: setup?.systemInstruction?.parts?.[0]?.text ?? '', tools: (setup?.tools?.[0]?.functionDeclarations ?? []).map((t) => t.name) })
      return send(200, { name: `auth_tokens/stand-in-${tokens.length}` })
    }
    if (url.startsWith('/ai/knowledge_learn')) return model(res, JSON.stringify({ facts: siteExtra ? [{ topic: 'hours', fact: siteExtra, section: 1, isPrice: false }] : [] }))
    if (url.startsWith('/ai/call_notes')) return model(res, JSON.stringify({ wanted: 'To ask a question.', jobDetails: [], promised: [], couldNotAnswer: [], complaints: [], nextStep: 'Nothing to do.' }))
    if (url.startsWith('/ai/')) return model(res, 'on_topic')
    if (url.startsWith('/upstash')) {
      if (!Array.isArray(body)) return send(400, { error: 'ERR not a command' })
      return Array.isArray(body[0]) ? send(200, (body as unknown[][]).map((command) => ({ result: redisCommand(command) }))) : send(200, { result: redisCommand(body) })
    }
    send(404, {})
  })
})
await new Promise<void>((resolve, reject) => standIn.once('error', reject).listen(PORT, '127.0.0.1', resolve))
const mailsTo = (to: string, tag?: string) => mails.filter((m) => m.To === to && (tag === undefined || m.Tag === tag))
async function waitFor<T>(read: () => T | undefined | null | false | Promise<T | undefined | null | false>, ms = 30_000): Promise<T | null> {
  const until = Date.now() + ms
  for (;;) {
    const value = await read()
    if (value) return value
    if (Date.now() > until) return null
    await sleep(400)
  }
}
function done(): never {
  standIn.close()
  process.exit(finish())
}

// ---------------------------------------------------------------------------
// Businesses: A has everything (the id the web app was started with); B has only quotes; F has only the form
// ---------------------------------------------------------------------------
interface Biz { cookie: { Cookie: string }; tenantId: string; email: string; name: string }
async function openBusiness(label: string, tenantId: string): Promise<Biz> {
  await http('DELETE', `${cfg.supabaseUrl}/rest/v1/tenants?id=eq.${tenantId}`, { headers: admin })
  const id = shortId()
  const email = `owner+t217-${label}-${id}@hardcore.test`
  const password = `Hardcore-${id}-Aa1!`
  const name = `Harlow ${label} ${id}`
  const user = await sb.createUser(email, password, name)
  await sb.insert('tenants', { id: tenantId, name, slug: `harlow-t217-${id}` })
  const made = (await rows('user_profiles', `id=eq.${user.id}&select=tenant_id`))[0]?.tenant_id as string | undefined
  if (made) {
    h.expectOk('profile', await patch('user_profiles', `id=eq.${user.id}`, { tenant_id: tenantId }))
    await http('DELETE', `${cfg.supabaseUrl}/rest/v1/tenants?id=eq.${made}`, { headers: admin })
  } else await sb.insert('user_profiles', { id: user.id, tenant_id: tenantId, role: 'owner', display_name: 'Owner' })
  const session = await sb.signIn(email, password)
  const cookie = { Cookie: sessionCookieHeader(cfg, session) }
  h.expectOk(`${label} region`, await http('PUT', `${app}/api/tenant`, { headers: cookie, body: { region: 'US', currency: 'USD', taxEnabled: false, taxRate: 0, serviceAreaMode: 'none', serviceAreaValues: [] } }))
  return { cookie, tenantId, email, name }
}
const slugOf = async (biz: { tenantId: string }) => String((await rows('tenants', `id=eq.${biz.tenantId}&select=slug`))[0]?.slug)
const config = async (key: string) => (await http('GET', `${app}/api/public/widget/config?tenantKey=${key}`)).json as Json
const isSent = (row: Json) => ['sent', 'viewed'].includes(String(row.status))

const a = await openBusiness('all-a', OPEN_A)
const serviceA = await h.paintService(a as never)
await patch('services', `id=eq.${serviceA}`, { auto_send: true })
const keyA = await h.siteKey(a as never)
const slugA = await slugOf(a)
const b = await h.business('quotes-b')
const serviceB = await h.paintService(b as never)
await patch('services', `id=eq.${serviceB}`, { auto_send: true })
const keyB = await h.siteKey(b as never)
const f = await h.business('form-only')
await h.paintService(f as never)
const keyF = await h.siteKey(f as never)
const slugF = await slugOf(f)
const slugB = await slugOf(b)

const save = (biz: Biz, change: Json) => http('PUT', `${app}/api/assistant`, { headers: biz.cookie, body: change })
// Two days' notice, so every time offered is well outside the 24 hour cut-off whatever the hour this runs at
// (with the default, "from tomorrow", a run after 8 am New York time is offered a time it can no longer change).
const availability = (biz: Biz, change: Json = {}) => http('PUT', `${app}/api/calendar/availability`, { headers: biz.cookie, body: { availability: { ...defaultAvailability(), notice: '2d', ...change }, timeZone: 'America/New_York' } })
const visitTimes = (key: string) => http('GET', `${app}/api/public/visits?tenantKey=${key}`)
type Window = { start: string; end: string }
const windowsOf = (json: Json | null | undefined): Window[] => ((json?.days ?? []) as Array<{ windows: Window[] }>).flatMap((d) => d.windows)
const visitBody = (key: string, window: Window, who: Json = {}) => ({ tenantKey: key, serviceId: serviceA, note: 'The side gate sticks.', name: 'Dana Reyes', email: 'dana.reyes@example.com', phone: '(555) 201-3434', address: '12 Elm Street, Springfield', window, ...who })
const bookVisit = (key: string, window: Window, who: Json = {}) => http('POST', `${app}/api/public/visits`, { body: visitBody(key, window, who), timeoutMs: 60_000 })
const linkOf = (mail: Mail | undefined) => /href="([^"]*\/visit\/([^"?]+)\?token=([^"&]+))"/.exec(mail?.HtmlBody ?? '')

try {
  // -------------------------------------------------------------------------
  section('A. Only the form: the config answer and the page are as they were')
  const copy = readCopy()
  {
    const answer = await config(keyF)
    check('the config answer has exactly the keys it had, in the same order, and no start screen', JSON.stringify(keysOf(answer)) === JSON.stringify(copy.configKeys) && !('start' in answer), keysOf(answer))
    const also = await config(keyB)
    check('a business that has sent no quote yet, with nothing else switched on, has no start screen either', !('start' in also), keysOf(also))
    check('…and no visit can be asked of it: the routes are not there', (await visitTimes(keyF)).status === 404 && (await bookVisit(keyF, { start: new Date(Date.now() + 86_400_000).toISOString(), end: new Date(Date.now() + 90_000_000).toISOString() })).status === 404)
  }

  // -------------------------------------------------------------------------
  section('B. Two of estimate, talk and visit make a start screen; a sent quote alone does not')
  const quoteA = await h.submit(keyA, serviceA, 'Dana Reyes')
  await h.waitForQuote(quoteA.id, isSent)
  {
    const one = await config(keyA)
    check('one sent quote, and nothing else: NO start screen (the estimate alone), only the "Already have a quote?" link is offered', JSON.stringify(one.start) === JSON.stringify({ choices: ['estimate'], ask: true }), one.start)
    check('…and every other key of the answer is as it was, the start screen last', JSON.stringify(keysOf(one)) === JSON.stringify([...copy.configKeys, 'start']))
    h.expectOk('availability', await availability(a))
    const withVisit = await config(keyA)
    check('availability saved: "Book a visit" is offered, for 60 minutes, and with the estimate that makes a screen', JSON.stringify((withVisit.start as Json).choices) === JSON.stringify(['estimate', 'visit']) && (withVisit.start as Json).ask === true && JSON.stringify((withVisit.start as Json).visit) === JSON.stringify({ minutes: 60 }), withVisit.start)
    h.expectOk('her setup', await save(a, { setupDone: true }))
    const all = await config(keyA)
    check('she is set up and on: all three, in order, the estimate first', JSON.stringify((all.start as Json).choices) === JSON.stringify(['estimate', 'talk', 'visit']) && JSON.stringify((all.start as Json).assistant) === JSON.stringify({ engine: 'gemini' }), all.start)
    h.expectOk('visits off', await availability(a, { visitsBookable: false }))
    const noVisit = await config(keyA)
    check('"Customers can book a visit without an estimate" switched off: the choice goes, and its routes are not there', JSON.stringify((noVisit.start as Json).choices) === JSON.stringify(['estimate', 'talk']) && (await visitTimes(keyA)).status === 404, noVisit.start)
    h.expectOk('visits on, 45 minutes', await availability(a, { visitMinutes: 45 }))
    check('"Visit length" is what the customer is told: 45 minutes', ((await config(keyA)).start as { visit?: { minutes: number } }).visit?.minutes === 45 && (await visitTimes(keyA)).json?.minutes === 45 && /45 minutes/.test(String((await visitTimes(keyA)).json?.about)))
    check('a visit length that is not one of the three is refused', (await availability(a, { visitMinutes: 20 })).status === 400)
    await save(a, { enabled: false })
    check('she is switched off: "Talk to her" goes', JSON.stringify(((await config(keyA)).start as Json).choices) === JSON.stringify(['estimate', 'visit']))
    h.expectOk('visits off as well', await availability(a, { visitsBookable: false }))
    check('…and with visits off as well, the estimate is alone again: no screen, whatever quotes were sent', JSON.stringify((await config(keyA)).start) === JSON.stringify({ choices: ['estimate'], ask: true }))
    await save(a, { enabled: true })
    h.expectOk('60 minutes again', await availability(a))
  }

  // -------------------------------------------------------------------------
  section('C. "Ask about my quote": the same answer, and the links only by email')
  {
    const quoteB = await h.submit(keyB, serviceB, 'Omar Haddad')
    await h.waitForQuote(quoteB.id, isSent)
    const customerA = String(((await rows('quotes', `id=eq.${quoteA.id}&select=customer_json`))[0]?.customer_json as { email?: string } | undefined)?.email)
    const customerB = String(((await rows('quotes', `id=eq.${quoteB.id}&select=customer_json`))[0]?.customer_json as { email?: string } | undefined)?.email)
    const ask = async (key: string, email: string) => {
      const started = Date.now()
      const res = await http('POST', `${app}/api/public/ask-quote`, { body: { tenantKey: key, email }, timeoutMs: 30_000 })
      return { res, ms: Date.now() - started }
    }
    mails.length = 0
    const hit = await ask(keyA, customerA.toUpperCase())
    const miss = await ask(keyA, 'nobody.at.all@example.com')
    const others = await ask(keyA, customerB)
    check('found or not, the answer is the same: the same status and the same words', hit.res.status === 200 && JSON.stringify(hit.res.json) === JSON.stringify(miss.res.json) && JSON.stringify(hit.res.json) === JSON.stringify(others.res.json) && hit.res.json?.message === ASK_ANSWER, { hit: hit.res.json, miss: miss.res.json })
    check('…and nothing of any quote is in it', !/qte_|token|Dana|\$|\d{3,}/.test(JSON.stringify(hit.res.json)))
    check('…and neither is answered sooner than a fixed moment', hit.ms >= 1400 && miss.ms >= 1400, { hit: hit.ms, miss: miss.ms })
    const sent = await waitFor(() => mailsTo(customerA, 'quote-links')[0])
    const link = /href="([^"]*\/q\/([^"?]+)\?token=([^"&]+))"/.exec(sent?.HtmlBody ?? '')
    check('the customer the quotes were sent to is emailed their link, whatever case they typed their address in', sent !== null && sent.Subject === `Your quote from ${a.name}` && link?.[2] === quoteA.id, sent?.Subject)
    check('…the link opens the quote', link !== null && (await http('GET', `${app}/api/public/quotes/${link![2]}?token=${link![3]}`)).status === 200)
    check('…and the link they already had still works', (await http('GET', `${app}/api/public/quotes/${quoteA.id}?token=${quoteA.token}`)).status === 200)
    await sleep(1500)
    check('an address with no quotes is sent nothing; and another business\'s customer is sent nothing by this one', mails.filter((m) => m.Tag === 'quote-links').length === 1 && mailsTo(customerB, 'quote-links').length === 0, mails.filter((m) => m.Tag === 'quote-links').map((m) => m.To))
    const wild = await ask(keyA, '%@example.com')
    await sleep(1500)
    check('an address written as a pattern matches nothing', wild.res.status === 200 && mails.filter((m) => m.Tag === 'quote-links').length === 1)
    check('something that is not an address is said plainly (a visitor can see that for themselves)', (await ask(keyA, 'not an address')).res.status === 400)
  }

  // -------------------------------------------------------------------------
  section('D. A visit booked from the quote link, without an estimate')
  let visitId = ''
  let visitToken = ''
  {
    const times = await visitTimes(keyA)
    const free = windowsOf(times.json)
    check('the business\'s free times for a visit are given: times only', times.status === 200 && free.length > 5 && !/Dana|example\.com|contact/.test(JSON.stringify(times.json)), free.length)
    const bad = await Promise.all([bookVisit(keyA, free[0]!, { email: '' }), bookVisit(keyA, free[0]!, { phone: '12' }), bookVisit(keyA, free[0]!, { address: '' }), bookVisit(keyA, { start: 'x', end: 'y' })])
    check('a visit with no email, a phone that is not one, no address or no time is refused, and nothing is booked', bad.every((r) => r.status === 400) && (await rows('bookings', `tenant_id=eq.${a.tenantId}&select=id`)).length === 0, bad.map((r) => r.status))
    mails.length = 0
    pushes.length = 0
    const booked = await bookVisit(keyA, free[0]!)
    visitId = String(booked.json?.bookingId ?? '')
    visitToken = String(booked.json?.token ?? '')
    const row = (await rows('bookings', `id=eq.${visitId}&select=*`))[0] ?? {}
    check('it is booked: a visit, made by a customer, with no quote, for 60 minutes', booked.status === 200 && row.kind === 'visit' && row.source === 'customer' && row.quote_id === null && row.time_needed === '1h' && row.status === 'booked', { status: booked.status, kind: row.kind, source: row.source, needed: row.time_needed })
    check('…with who it is for and what it is about kept on it', row.contact_name === 'Dana Reyes' && row.contact_email === 'dana.reyes@example.com' && row.address === '12 Elm Street, Springfield' && row.note === 'Exterior wall painting: The side gate sticks.', { note: row.note })
    const toCustomer = await waitFor(() => mailsTo('dana.reyes@example.com', 'booking-booked')[0])
    const invite = toCustomer?.Attachments?.[0]
    check('the customer gets the confirmation with a calendar invite', toCustomer !== null && /^Booked with /.test(toCustomer.Subject) && invite?.ContentType?.startsWith('text/calendar') === true && Buffer.from(invite.Content, 'base64').toString('utf8').includes('BEGIN:VEVENT'), toCustomer?.Subject)
    const link = linkOf(toCustomer ?? undefined)
    check('…and the link to change or cancel it: the booking\'s own', link?.[2] === visitId && link[3] === visitToken && /Change or cancel/.test(toCustomer?.HtmlBody ?? '') && /with the button below, up to 24 hours before/.test(toCustomer?.HtmlBody ?? ''), link?.[1])
    const toBusiness = await waitFor(() => mailsTo(a.email, 'visit-booked-business')[0])
    check('the business is emailed, with the invite, the address, the phone and what it is about', toBusiness !== null && /^Visit booked: Dana Reyes, /.test(toBusiness.Subject) && toBusiness.Attachments?.length === 1 && ['12 Elm Street, Springfield', '(555) 201-3434', 'The side gate sticks.'].every((part) => toBusiness.HtmlBody.includes(part)), toBusiness?.Subject)
    const agenda = await http('GET', `${app}/api/calendar/bookings`, { headers: a.cookie })
    const listed = ((agenda.json?.bookings ?? []) as Json[]).find((x) => x.id === visitId)
    check('it lands in Bookings: the customer, "Visit", the address and what it is about', listed?.customerName === 'Dana Reyes' && listed.serviceName === 'Visit' && listed.source === 'customer' && listed.address === '12 Elm Street, Springfield' && /side gate/.test(String(listed.note)), listed)

    // the same overlap protection as every booking
    const again = await bookVisit(keyA, free[0]!, { name: 'Omar Haddad', email: 'omar.haddad@example.com' })
    check('the same time cannot be booked twice: the second customer is told it has just been taken', again.status === 409 && again.json?.error?.code === 'TIME_TAKEN' && (await rows('bookings', `tenant_id=eq.${a.tenantId}&status=eq.booked&select=id`)).length === 1, again.json)
    check('…and that time is no longer offered', !windowsOf((await visitTimes(keyA)).json).some((w) => w.start === free[0]!.start))
    const next = windowsOf((await visitTimes(keyA)).json)[0]!
    const race = await Promise.all([bookVisit(keyA, next, { name: 'Ana Costa', email: 'ana.costa@example.com' }), bookVisit(keyA, next, { name: 'Ben Okoro', email: 'ben.okoro@example.com' })])
    check('two customers pressing the same time at the same moment: exactly one has it', race.filter((r) => r.status === 200).length === 1 && race.filter((r) => r.status === 409).length === 1 && (await rows('bookings', `tenant_id=eq.${a.tenantId}&status=eq.booked&select=id`)).length === 2, race.map((r) => r.status))
    const jobWindow = windowsOf((await http('GET', `${app}/api/public/quotes/${quoteA.id}/times?token=${quoteA.token}`)).json)
    check('a visit\'s time is not offered to a customer accepting an estimate either: one calendar', jobWindow.length > 0 && !jobWindow.some((w) => w.start === free[0]!.start), jobWindow.length)

    // the booking's own link
    const view = await http('GET', `${app}/api/public/visits/${visitId}?token=${visitToken}`)
    check('the link opens the booking: when it is, and that it can still be changed', view.status === 200 && view.json?.business === a.name && (view.json.booking as Json).canChange === true && view.json.cancelled === false && windowsOf(view.json.times as Json).length > 0, view.json?.booking)
    const other = (await rows('bookings', `tenant_id=eq.${a.tenantId}&status=eq.booked&id=neq.${visitId}&select=id`))[0]?.id as string
    const wrong = await Promise.all([
      http('GET', `${app}/api/public/visits/${visitId}?token=${visitToken.slice(0, -2)}xx`),
      http('GET', `${app}/api/public/visits/${visitId}`),
      http('GET', `${app}/api/public/visits/${other}?token=${visitToken}`),
      http('PATCH', `${app}/api/public/visits/${other}`, { body: { token: visitToken, window: next } }),
      http('DELETE', `${app}/api/public/visits/${other}`, { body: { token: visitToken } }),
      http('GET', `${app}/api/public/visits/bkg_does_not_exist?token=${visitToken}`),
    ])
    check('a wrong token, no token, or one booking\'s token on another: not found, and nothing changes', wrong.every((r) => r.status === 404) && (await rows('bookings', `id=eq.${other}&select=status`))[0]?.status === 'booked', wrong.map((r) => r.status))
    mails.length = 0
    const target = windowsOf(view.json!.times as Json).find((w) => w.start !== free[0]!.start && w.start !== next.start)!
    const moved = await http('PATCH', `${app}/api/public/visits/${visitId}`, { body: { token: visitToken, window: target } })
    check('the customer changes the time from the link', moved.status === 200 && new Date(String((await rows('bookings', `id=eq.${visitId}&select=window_start`))[0]?.window_start)).toISOString() === target.start, moved.json)
    check('…both are told: the customer with the updated invite, the business too', (await waitFor(() => mailsTo('dana.reyes@example.com', 'booking-moved')[0])) !== null && (await waitFor(() => mailsTo(a.email, 'visit-moved-business')[0]))?.Attachments?.length === 1)
    const taken = await http('PATCH', `${app}/api/public/visits/${visitId}`, { body: { token: visitToken, window: next } })
    check('it cannot be moved onto another customer\'s time', taken.status === 409 && taken.json?.error?.code === 'TIME_TAKEN')
    // the cut-off: the same rule as every booking
    const soon = new Date(Date.now() + 3 * 3_600_000)
    const saved = (await rows('bookings', `id=eq.${visitId}&select=window_start,window_end,busy_until`))[0]!
    await patch('bookings', `id=eq.${visitId}`, { window_start: soon.toISOString(), window_end: new Date(soon.getTime() + 7_200_000).toISOString(), busy_until: new Date(soon.getTime() + 10_800_000).toISOString() })
    const late = await Promise.all([http('PATCH', `${app}/api/public/visits/${visitId}`, { body: { token: visitToken, window: target } }), http('DELETE', `${app}/api/public/visits/${visitId}`, { body: { token: visitToken } })])
    check('inside the business\'s cut-off it can no longer be changed or cancelled from the link', late.every((r) => r.status === 409 && r.json?.error?.code === 'TOO_LATE') && (await http('GET', `${app}/api/public/visits/${visitId}?token=${visitToken}`)).json?.times === null, late.map((r) => r.status))
    await patch('bookings', `id=eq.${visitId}`, saved)
    mails.length = 0
    const cancelled = await http('DELETE', `${app}/api/public/visits/${visitId}`, { body: { token: visitToken } })
    check('the customer cancels from the link: the time is free again', cancelled.status === 200 && (await rows('bookings', `id=eq.${visitId}&select=status,cancelled_by`))[0]?.cancelled_by === 'customer' && windowsOf((await visitTimes(keyA)).json).some((w) => w.start === target.start))
    const cancelMail = await waitFor(() => mailsTo('dana.reyes@example.com', 'booking-cancelled')[0])
    check('…and both are told; the customer\'s email says nothing of a quote', cancelMail !== null && !/accepted quote/.test(cancelMail.HtmlBody) && (await waitFor(() => mailsTo(a.email, 'visit-cancelled-business')[0])) !== null)
    check('a cancelled booking\'s link still opens it, and says it is cancelled', (await http('GET', `${app}/api/public/visits/${visitId}?token=${visitToken}`)).json?.cancelled === true)
    check('the phones are told of the booking, the move and the cancelling on the "Accepted estimates" switch (none registered here: none sent)', pushes.length === 0)
  }

  // -------------------------------------------------------------------------
  section('E. Which choice was picked is counted')
  {
    const before = (await rows('widget_analytics', `tenant_id=eq.${a.tenantId}&event=eq.start_choice&select=id`)).length
    const picked = await http('POST', `${app}/api/public/widget/analytics`, { body: { tenantKey: keyA, event: 'start_choice', mode: 'form', metadata: { choice: 'visit', place: 'quote_link', email: 'someone@example.com' } } })
    const kept = (await rows('widget_analytics', `tenant_id=eq.${a.tenantId}&event=eq.start_choice&select=metadata_json&order=created_at.desc`))[0]?.metadata_json
    check('a pick is one row in the form\'s existing analytics: the choice and where, and nothing about the visitor', picked.status === 200 && (await rows('widget_analytics', `tenant_id=eq.${a.tenantId}&event=eq.start_choice&select=id`)).length === before + 1 && JSON.stringify(Object.entries((kept ?? {}) as Json).sort()) === JSON.stringify([['choice', 'visit'], ['place', 'quote_link']]), kept)
    check('a pick that is not a choice or the link is refused; the link itself is counted', (await http('POST', `${app}/api/public/widget/analytics`, { body: { tenantKey: keyA, event: 'start_choice', mode: 'form', metadata: { choice: 'pay' } } })).status === 400 && (await http('POST', `${app}/api/public/widget/analytics`, { body: { tenantKey: keyA, event: 'start_choice', mode: 'form', metadata: { choice: 'ask', place: 'quote_link' } } })).status === 200)
  }

  // -------------------------------------------------------------------------
  section('F. The website says nothing of either while the switches are not "all"')
  {
    // this set's switches name one business: not "all"
    const pages = await Promise.all(['/', '/features', '/pricing', '/trades/painting'].map(async (p) => ({ p, res: await fetch(`${app}${p}`).then(async (r) => ({ status: r.status, html: await r.text() })) })))
    check('Home, Features, Pricing and a trade page all load', pages.every((x) => x.res.status === 200), pages.map((x) => [x.p, x.res.status]))
    const html = pages.map((x) => x.res.html).join('\n')
    check('none has the launch section, a launch feature, or the trade pages\' lines', !/data-testid="launch"|data-feature="assistant"|data-feature="calendar"|data-testid="trade-launch-lines"|data-testid="launch-picture/.test(html))
    check(`…or a word about ${ASSISTANT_NAME}, her minutes, or picking a time from the calendar`, !new RegExp(`\\b${ASSISTANT_NAME}\\b|minutes a month of|pick a time from your calendar|picks the time when they accept`, 'i').test(html))
  }

  // -------------------------------------------------------------------------
  section('G. An email the email service refuses is not "sent", is shown, and is tried once more')
  {
    inactive.add(a.email)
    mails.length = 0
    const started = await http('POST', `${app}/api/public/assistant/start`, { headers: a.cookie, body: { ownerTest: true, deviceId: `device-t217-${shortId()}-000001` } })
    const session = String(started.json?.session ?? '')
    const callId = JSON.parse(Buffer.from(session.split('.')[0]!, 'base64url').toString('utf8')).callId as string
    await sleep(1200)
    await http('POST', `${app}/api/public/assistant/progress`, { headers: a.cookie, body: { session, transcript: [{ who: 'her', text: 'Hello there.', at: 1 }, { who: 'caller', text: 'Do you work weekends?', at: 3 }], end: { reason: 'finished', seconds: 8 } }, timeoutMs: 60_000 })
    const row = await waitFor(async () => {
      const r = (await rows('assistant_calls', `id=eq.${callId}&select=notes_email_json,notes_json,notes_sent_at`))[0]
      return r?.notes_email_json ? r : null
    })
    const outcome = (row?.notes_email_json ?? {}) as Json
    check('the notes email was refused by the email service, and is recorded as refused: never as sent', refusedTries.includes(a.email) && outcome.state === 'refused' && outcome.why === 'inactive' && !('retried_at' in outcome) && mailsTo(a.email, 'assistant-notes').length === 0, outcome)
    check('the notes themselves are still kept on the call', row?.notes_json != null)
    const detail = await http('GET', `${app}/api/assistant/calls/${callId}`, { headers: a.cookie })
    const problem = detail.json?.notesEmail as { state?: string; words?: string } | null
    check('the call says so to the business, with what puts it right', problem?.state === 'refused' && /could not be emailed to you/.test(problem.words ?? '') && /marked as inactive/.test(problem.words ?? '') && /We try once more the next day/.test(problem.words ?? ''), problem)
    check('…and the address itself is nowhere in what is kept', !JSON.stringify(outcome).includes(a.email))
    // the business puts its address right; the next daily job tries once more
    inactive.delete(a.email)
    const cron = () => http('GET', `${app}/api/cron/lifecycle`, { headers: { Authorization: `Bearer ${process.env.CRON_SECRET || 'local-cron-t153'}` }, timeoutMs: 120_000 })
    const first = await cron()
    const after = ((await rows('assistant_calls', `id=eq.${callId}&select=notes_email_json`))[0]?.notes_email_json ?? {}) as Json
    check('the daily job tries it once more, and it goes: sent, with when it was first refused and when it was tried again', (first.json?.assistant as Json | undefined)?.emails != null && ((first.json!.assistant as Json).emails as Json).sent === 1 && after.state === 'sent' && typeof after.retried_at === 'string' && after.at === outcome.at && mailsTo(a.email, 'assistant-notes').length === 1, { emails: (first.json?.assistant as Json | undefined)?.emails, after })
    check('…and the call no longer shows a problem', (await http('GET', `${app}/api/assistant/calls/${callId}`, { headers: a.cookie })).json?.notesEmail === null)
    const again = await cron()
    check('the job after that sends nothing again', ((again.json!.assistant as Json).emails as Json).tried === 0 && mailsTo(a.email, 'assistant-notes').length === 1, (again.json?.assistant as Json).emails)
  }

  // -------------------------------------------------------------------------
  section('H. The monthly re-read goes through the worker, one job a business')
  {
    const read = await http('POST', `${app}/api/assistant/knowledge/website`, { headers: a.cookie, body: { url: 'harlow-t217.example' }, timeoutMs: 90_000 })
    const siteId = String(((read.json?.sources ?? []) as Json[]).find((s) => s.kind === 'website')?.id)
    await http('POST', `${app}/api/assistant/knowledge/learn`, { headers: a.cookie, timeoutMs: 90_000 })
    check('her website is read once', read.status === 200 && ((read.json?.sources ?? []) as Json[]).find((s) => s.id === siteId)?.state === 'done')
    const cron = () => http('GET', `${app}/api/cron/lifecycle`, { headers: { Authorization: `Bearer ${process.env.CRON_SECRET || 'local-cron-t153'}` }, timeoutMs: 120_000 })
    const quiet = await cron()
    check('read within the month, nothing is due and nothing is handed over', ((quiet.json!.assistant as Json).websites as Json).due === 0, (quiet.json?.assistant as Json).websites)
    await patch('assistant_sources', `id=eq.${siteId}`, { read_at: new Date(Date.now() - 31 * 86_400_000).toISOString() })
    siteExtra = 'We now also work on Saturday mornings.'
    mails.length = 0
    const due = await cron()
    const told = (due.json!.assistant as Json).websites as Json
    check('a month on, it is due: the daily job hands it to the worker, which has the web app read that one site', told.due === 1 && told.read === 1 && told.changed === 1 && told.told === 1, told)
    check('…the new fact waits for the business, which is emailed once', ((await http('GET', `${app}/api/assistant/knowledge`, { headers: a.cookie })).json?.facts as Json[]).some((x) => x.body === siteExtra && x.confirmed === false) && mailsTo(a.email, 'assistant-new-facts').length === 1)
    const asWorker = { Authorization: 'Bearer local-worker-t217' }
    const ask = (headers: Record<string, string>, body: Json) => http('POST', `${app}/api/internal/assistant/reread`, { headers, body })
    check('the route the worker asks is not there for anyone without the worker\'s secret', (await ask({ Authorization: 'Bearer not-the-secret' }, { tenantId: a.tenantId, sourceId: siteId })).status === 404 && (await ask({}, { tenantId: a.tenantId, sourceId: siteId })).status === 404)
    check('…and, with it, reads nothing for a business she is not open for, or a source that is not there', (await ask(asWorker, { tenantId: b.tenantId, sourceId: siteId })).status === 404 && (await ask(asWorker, { tenantId: a.tenantId, sourceId: 'src_does_not_exist' })).status === 404)
    await http('DELETE', `${app}/api/assistant/knowledge/sources/${siteId}`, { headers: a.cookie })
  }

  // -------------------------------------------------------------------------
  section('I. A customer email draws a small logo at its own size')
  {
    // a 60 by 30 PNG: only its header matters to its size
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAADwAAAAeCAYAAABwmH1PAAAAHklEQVR42u3BMQEAAADCoPVPbQ0PoAAAAAAAAAAA4N8AHkAAAZk8hFsAAAAASUVORK5CYII=', 'base64')
    const form = new FormData()
    form.append('file', new Blob([png], { type: 'image/png' }), 'logo.png')
    const up = await fetch(`${app}/api/tenant/logo`, { method: 'POST', headers: a.cookie, body: form })
    const branding = ((await rows('tenants', `id=eq.${a.tenantId}&select=branding_json`))[0]?.branding_json ?? {}) as { logoSize?: { width: number; height: number }; logoAssetId?: string }
    check('a logo\'s own size is kept with it when it is uploaded', up.ok && JSON.stringify(branding.logoSize) === JSON.stringify({ width: 60, height: 30 }), { status: up.status, size: branding.logoSize })
    mails.length = 0
    const free = windowsOf((await visitTimes(keyA)).json)
    const booked = await bookVisit(keyA, free[2]!, { name: 'Lena Fischer', email: 'lena.fischer@example.com' })
    const mail = await waitFor(() => mailsTo('lena.fischer@example.com', 'booking-booked')[0])
    check('the customer\'s email draws it 30 by 60, not stretched to 56 px', booked.status === 200 && /data-role="business-logo"/.test(mail?.HtmlBody ?? '') && /height="30" width="60"/.test(mail?.HtmlBody ?? '') && new RegExp(`/api/public/logo/${branding.logoAssetId}`).test(mail?.HtmlBody ?? ''), /<img[^>]*business|<table role="presentation" data-role="business-logo"[\s\S]{0,400}/.exec(mail?.HtmlBody ?? '')?.[0])
    check('…on its own white plate, for a program that darkens the email', /background-image: linear-gradient\(#FFFFFF, #FFFFFF\)/.test(mail?.HtmlBody ?? ''))
    await fetch(`${app}/api/tenant/logo`, { method: 'DELETE', headers: a.cookie })
    await http('DELETE', `${app}/api/public/visits/${String(booked.json?.bookingId)}`, { body: { token: booked.json?.token } })
  }

  // -------------------------------------------------------------------------
  section('J. In a browser, at 390 and 1280 px')
  {
    const { browserDeps } = await import('./browser.mjs')
    const browser = await browserDeps().chromium.launch()
    const pageErrors: string[] = []
    async function open(width: number, url: string) {
      const ctx = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 }, reducedMotion: 'reduce' })
      const p = await ctx.newPage()
      p.on('pageerror', (e) => pageErrors.push(e.message))
      await p.goto(url, { waitUntil: 'domcontentloaded' })
      return { ctx, p }
    }
    type P = Awaited<ReturnType<typeof open>>['p']
    const fits = (p: P) => p.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1') as Promise<boolean>
    const tall = async (p: P, selector: string, min = 44) => ((await p.locator(selector).first().boundingBox())?.height ?? 0) >= min
    const shot = (p: P, name: string) => p.screenshot({ path: path.join(outDir, `${name}.png`), fullPage: true })
    const view = (p: P, name: string) => p.locator(`[data-testid=start-area][data-view=${name}]`).waitFor({ timeout: 20_000 }).then(() => true).catch(() => false)

    try {
      for (const width of [390, 1280]) {
        // ---- only the form: the page is as it was ----
        const only = await open(width, `${app}/quote/${slugF}`)
        const linkMarkup = await formMarkup(only.p as never, `${app}/quote/${slugF}`, f)
        check(`${width} only the form: the quote link page is, character for character, the copy taken before the start screen was built`, linkMarkup === copy.markup[`link-${width}`], { now: linkMarkup.length, before: copy.markup[`link-${width}`]?.length })
        const frameMarkup = await formMarkup(only.p as never, `${app}/embed/${keyF}`, f)
        check(`${width} only the form: and so is the form in a frame`, frameMarkup === copy.markup[`embed-${width}`], { now: frameMarkup.length, before: copy.markup[`embed-${width}`]?.length })
        check(`${width} only the form: nothing of the start screen is drawn, and no link`, (await only.p.locator('[data-testid=start-area], [data-testid=form-back-to-start], [data-testid=ask-link]').count()) === 0)
        await only.ctx.close()

        // ---- only the form, and a quote sent (T-218): straight to the form, with the small link under it ----
        const q = await open(width, `${app}/quote/${slugB}`)
        await q.p.locator('#contact-name').waitFor({ timeout: 30_000 }).catch(() => undefined)
        check(`${width} a sent quote and only the form: the link opens straight on the form, no screen in front of it`, (await q.p.locator('[data-testid=start-area], [data-testid=form-back-to-start]').count()) === 0 && (await q.p.locator('[data-testid=form-heading]').count()) === 1)
        const under = await q.p.evaluate(() => { const link = document.querySelector('[data-testid=ask-link]'); const card = document.querySelector('[data-testid=form-card]'); return link && card ? { text: link.textContent?.trim(), below: link.getBoundingClientRect().top >= card.getBoundingClientRect().bottom - 1, size: getComputedStyle(link).fontSize } : null })
        check(`${width} a sent quote and only the form: "${ASK_WORDS.link}" is a small link under the form`, under?.text === ASK_WORDS.link && under.below === true && under.size === '14px' && (await tall(q.p, '[data-testid=ask-link]')) && (await fits(q.p)), under)
        await shot(q.p, `form-with-link-${width}`)
        await q.p.locator('#contact-name').fill('Omar Haddad')
        await q.p.locator('[data-testid=ask-link]').click()
        check(`${width} the link opens "${ASK_WORDS.title}", the same email flow`, (await view(q.p, 'ask')) && (await q.p.locator('#ask-email').count()) === 1 && (await q.p.locator('[data-testid=ask-quote]').innerText()).includes(ASK_WORDS.title))
        await q.p.locator('[data-testid=start-back]').click()
        await q.p.locator('#contact-name').waitFor({ timeout: 10_000 }).catch(() => undefined)
        check(`${width} …and Back returns to the form, which still holds what was typed`, (await q.p.locator('#contact-name').inputValue().catch(() => '')) === 'Omar Haddad' && (await q.p.locator('[data-testid=start-area]').count()) === 0)
        await q.ctx.close()

        // ---- everything on: the start screen ----
        const s = await open(width, `${app}/quote/${slugA}`)
        check(`${width} start: the quote link opens on the choices, under the business's name as the page's heading`, (await view(s.p, 'start')) && (await s.p.locator('h1[data-testid=start-heading]').innerText()) === a.name)
        const titles = await s.p.locator('[data-testid=start-choice]').evaluateAll((els) => els.map((el) => [el.getAttribute('data-choice'), el.querySelector('[data-testid=start-choice-title]')?.textContent]))
        check(`${width} start: three large choices, "Get an instant estimate" first, her name from the one constant; "Ask about my quote" is not one`, JSON.stringify(titles) === JSON.stringify([['estimate', START_WORDS.estimate.title(ASSISTANT_NAME)], ['talk', `Talk to ${ASSISTANT_NAME}`], ['visit', 'Book a visit']]), titles)
        check(`${width} start: one line under the business's name, in its voice`, (await s.p.locator('[data-testid=start-line]').innerText()) === START_LINE)
        const colours = await s.p.locator('[data-testid=start-choice]').evaluateAll((els) => els.map((el) => getComputedStyle(el).backgroundColor))
        check(`${width} start: the estimate is the one filled in the business's colour; the others are outlined on white`, colours[0] !== colours[1] && colours[1] === colours[2] && colours[1] === 'rgb(255, 255, 255)', colours)
        const cards = await s.p.locator('[data-testid=start-choice]').evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); const mark = el.querySelector('svg')!.getBoundingClientRect(); const title = getComputedStyle(el.querySelector('[data-testid=start-choice-title]')!); return { height: r.height, width: r.width, left: r.left, right: r.right, mark: mark.width, title: title.fontSize, weight: Number(title.fontWeight) } }))
        check(`${width} start: each card is at least 96 px tall, with a 40 px mark and a bold 20 px title`, cards.every((c) => c.height >= 96 && c.mark === 40 && c.title === '20px' && c.weight >= 700), cards)
        if (width < 640) check(`${width} start: the cards fill the width (a 16 px gutter each side), and the page fits`, cards.every((c) => c.left === 16 && c.right === width - 16) && (await fits(s.p)), cards.map((c) => [c.left, c.right]))
        else check(`${width} start: the cards are one centred column no wider than 560 px`, cards.every((c) => c.width <= 560 && c.width >= 480 && Math.abs((c.left + c.right) / 2 - width / 2) <= 1) && (await fits(s.p)), cards.map((c) => [c.left, c.width]))
        {
          // upper middle: not a small block at the top of an empty page, and not below the middle either
          const block = await s.p.locator('[data-testid=start-area]').evaluate((el) => { const top = el.querySelector('[data-testid=start-top]')!.getBoundingClientRect().top; const list = el.querySelector('[data-testid=start-choices]')!.getBoundingClientRect(); return { top, middle: (top + list.bottom) / 2, screen: window.innerHeight } })
          check(`${width} start: the block sits in the upper middle of the screen (its middle between 30% and 50% of the height)`, block.top >= 24 && block.middle >= block.screen * 0.3 && block.middle <= block.screen * 0.5, block)
        }
        check(`${width} start: the choices are the browser's own buttons, each with a mark, and the list is named by the line above it`, (await s.p.locator('button[data-testid=start-choice]').count()) === 3 && (await s.p.locator('[data-testid=start-choice] svg.h-10[aria-hidden=true]').count()) === 3 && (await s.p.locator('ul[data-testid=start-choices][aria-labelledby=start-line]').count()) === 1)
        check(`${width} start: under the cards, the small link "${ASK_WORDS.link}", at least 44 px to press`, (await s.p.locator('[data-testid=start-area] [data-testid=ask-link]').innerText()) === ASK_WORDS.link && (await tall(s.p, '[data-testid=ask-link]')))
        await shot(s.p, `start-${width}`)

        // by keyboard: the first choice is reached and opened without a pointer
        await s.p.locator('[data-testid=start-choice]').first().focus()
        await s.p.keyboard.press('Enter')
        await s.p.locator('[data-testid=form-back-to-start]').waitFor({ timeout: 10_000 }).catch(() => undefined)
        check(`${width} start: Enter on the first choice opens the form, with a way back to all the options, and the small link under it`, (await s.p.locator('[data-testid=form-back-to-start]').count()) === 1 && (await s.p.locator('[data-testid=form-heading]').count()) === 1 && (await s.p.locator('[data-testid=request-form] > p [data-testid=ask-link]').count()) === 1)
        // typed into the form, back to the choices, and into the form again: nothing is lost
        await s.p.locator('#contact-name').fill('Dana Reyes')
        await s.p.locator('[data-testid=form-back-to-start]').click()
        check(`${width} back: "All options" returns to the start screen`, await view(s.p, 'start'))
        await s.p.locator('[data-testid=start-choice][data-choice=estimate]').click()
        await s.p.locator('#contact-name').waitFor({ timeout: 10_000 }).catch(() => undefined)
        check(`${width} back: the form still holds what was typed`, (await s.p.locator('#contact-name').inputValue().catch(() => '')) === 'Dana Reyes')
        await s.p.goBack()
        check(`${width} back: the browser's own Back returns to the start screen too, and does not leave the page`, (await view(s.p, 'start')) && s.p.url().includes(`/quote/${slugA}`))

        // "Ask about my quote", from the small link under the cards
        await s.p.locator('[data-testid=ask-link]').click()
        await view(s.p, 'ask')
        await s.p.locator('#ask-email').fill('nobody.at.all@example.com')
        await s.p.locator('[data-testid=ask-send]').click()
        await s.p.locator('[data-testid=ask-answer]').waitFor({ timeout: 20_000 }).catch(() => undefined)
        check(`${width} ask: the one answer is shown, and nothing else`, (await s.p.locator('[data-testid=ask-answer]').innerText().catch(() => '')) === ASK_ANSWER && (await fits(s.p)))
        await shot(s.p, `ask-${width}`)
        await s.p.locator('[data-testid=start-back]').click()
        await view(s.p, 'start')

        // "Talk to her": the call component, opened at her details form
        await s.p.locator('[data-testid=start-choice][data-choice=talk]').click()
        await view(s.p, 'talk')
        await s.p.locator('[data-testid=assistant][data-stage=details]').waitFor({ timeout: 10_000 }).catch(() => undefined)
        check(`${width} talk: the call component opens at its details form, with its notice`, (await s.p.locator('[data-testid=assistant][data-stage=details]').count()) === 1 && (await s.p.locator('#call-name, #call-email').count()) >= 1 && (await fits(s.p)))
        await shot(s.p, `talk-${width}`)
        await s.p.locator('[data-testid=start-back]').click()
        await view(s.p, 'start')

        // "Book a visit": what it is about, who and where, a time, booked
        const customer = `visit.${width}@example.com`
        mails.length = 0
        await s.p.locator('[data-testid=start-choice][data-choice=visit]').click()
        await s.p.locator('[data-testid=visit-flow][data-stage=about]').waitFor({ timeout: 10_000 }).catch(() => undefined)
        check(`${width} visit: step 1 says how long the visit is and asks what it is about`, /about 60 minutes/.test(await s.p.locator('[data-testid=visit-flow]').innerText()) && (await s.p.locator('#visit-note').count()) === 1)
        await s.p.locator('#visit-note').fill('The side gate sticks.')
        await s.p.locator('[data-testid=visit-next]').click()
        await s.p.locator('[data-testid=visit-flow][data-stage=details]').waitFor({ timeout: 10_000 }).catch(() => undefined)
        await s.p.locator('[data-testid=visit-next]').click()
        check(`${width} visit: step 2 will not go on without a name, an email, a phone and an address, and says which`, (await s.p.locator('[data-testid=visit-flow][data-stage=details] [role=alert]').count()) === 4)
        await s.p.locator('#visit-name').fill('Vera Lindqvist')
        await s.p.locator('#visit-email').fill(customer)
        await s.p.locator('#visit-phone').fill('(555) 201-9090')
        await s.p.locator('#visit-address').fill('48 Birch Lane, Springfield')
        check(`${width} visit: each message goes as its field is filled in`, (await s.p.locator('[data-testid=visit-flow][data-stage=details] [role=alert]').count()) === 0)
        check(`${width} visit: step 2 fits its width, and its fields are 48 px tall`, (await fits(s.p)) && (await tall(s.p, '#visit-name', 48)))
        await shot(s.p, `visit-details-${width}`)
        await s.p.locator('[data-testid=visit-next]').click()
        await s.p.locator('[data-testid=visit-flow][data-stage=time] input[type=radio]').first().waitFor({ timeout: 20_000 }).catch(() => undefined)
        check(`${width} visit: step 3 is the time picker, and "Book this visit" waits for a time`, (await s.p.locator('[data-testid=visit-flow][data-stage=time] input[type=radio]').count()) >= 3 && (await s.p.locator('[data-testid=visit-book]').isDisabled()))
        await s.p.locator('[data-testid=visit-flow][data-stage=time] input[type=radio]').first().check({ force: true })
        await s.p.locator('[data-testid=picked-line]').filter({ hasText: 'arriving' }).waitFor({ timeout: 5_000 }).catch(() => undefined)
        check(`${width} visit: the picked time is said back in words, once; the picker fits`, /arriving/.test(await s.p.locator('[data-testid=picked-line]').innerText().catch(() => '')) && (await s.p.getByText(/arriving \d/).count()) === 1 && (await fits(s.p)))
        await shot(s.p, `visit-time-${width}`)
        await s.p.locator('[data-testid=visit-book]').click()
        await s.p.locator('[data-testid=visit-done]').waitFor({ timeout: 30_000 }).catch(() => undefined)
        const doneText = await s.p.locator('[data-testid=visit-done]').innerText().catch(() => '')
        check(`${width} visit: booked, with the day, the time, and where the confirmation went`, /Your visit is booked/.test(doneText) && /Arriving/.test(doneText) && doneText.includes(customer) && (await fits(s.p)), doneText.slice(0, 200))
        await shot(s.p, `visit-done-${width}`)
        const made = (await rows('bookings', `tenant_id=eq.${a.tenantId}&contact_email=eq.${customer}&select=id,kind,source,status,note`))[0]
        check(`${width} visit: it is in the calendar as a visit a customer made`, made?.kind === 'visit' && made.source === 'customer' && made.status === 'booked' && /side gate/.test(String(made.note)), made)
        const confirmation = await waitFor(() => mailsTo(customer, 'booking-booked')[0])
        check(`${width} visit: and its confirmation, with the invite, is emailed`, confirmation !== null && confirmation.Attachments?.length === 1)
        await s.ctx.close()

        // ---- the Bookings page shows it ----
        const d = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' })
        await d.addCookies(a.cookie.Cookie.split('; ').map((pair) => ({ name: pair.slice(0, pair.indexOf('=')), value: pair.slice(pair.indexOf('=') + 1), url: new URL(app).origin })))
        const dp = await d.newPage()
        await dp.goto(`${app}/app/calendar`, { waitUntil: 'domcontentloaded' })
        await dp.getByText('Vera Lindqvist').first().waitFor({ timeout: 20_000 }).catch(() => undefined)
        const agenda = await dp.locator('main').innerText().catch(() => '')
        check(`${width} portal: Bookings lists the visit with the customer, what it is about and that it came from the quote link`, /Vera Lindqvist/.test(agenda) && /booked from your quote link/.test(agenda) && /side gate/.test(agenda) && /48 Birch Lane/.test(agenda), agenda.slice(0, 300))
        await d.close()

        // ---- the booking's own page, from the email's link ----
        const link = linkOf(confirmation ?? undefined)
        const v = await open(width, link?.[1] ?? `${app}/visit/none`)
        await v.p.locator('[data-testid=visit-time]').waitFor({ timeout: 20_000 }).catch(() => undefined)
        check(`${width} booking page: the email's link opens the visit, with Change time and Cancel`, /Your visit/.test(await v.p.locator('h1').innerText().catch(() => '')) && (await v.p.locator('[data-testid=visit-change]').count()) === 1 && (await v.p.locator('[data-testid=visit-cancel]').count()) === 1 && (await fits(v.p)) && (await tall(v.p, '[data-testid=visit-change]')))
        await shot(v.p, `booking-page-${width}`)
        await v.p.locator('[data-testid=visit-change]').click()
        await v.p.locator('[data-testid=visit-move] input[type=radio]').first().waitFor({ timeout: 20_000 }).catch(() => undefined)
        const before = String((await rows('bookings', `id=eq.${String(made?.id)}&select=window_start`))[0]?.window_start)
        await v.p.locator('[data-testid=visit-move] input[type=radio]').nth(1).check({ force: true })
        await v.p.locator('[data-testid=visit-move-confirm]').click()
        await v.p.locator('[data-testid=visit-said]').waitFor({ timeout: 20_000 }).catch(() => undefined)
        check(`${width} booking page: the time is changed, and the page says so`, /Your time is changed/.test(await v.p.locator('[data-testid=visit-said]').innerText().catch(() => '')) && String((await rows('bookings', `id=eq.${String(made?.id)}&select=window_start`))[0]?.window_start) !== before)
        await v.p.locator('[data-testid=visit-cancel]').click()
        await v.p.locator('[data-testid=visit-cancel-yes]').click()
        await v.p.locator('[data-testid=visit-said]').filter({ hasText: 'cancelled' }).waitFor({ timeout: 20_000 }).catch(() => undefined)
        check(`${width} booking page: cancelling asks first, then says it is cancelled`, /is cancelled/.test(await v.p.locator('h1').innerText().catch(() => '')) && (await rows('bookings', `id=eq.${String(made?.id)}&select=status`))[0]?.status === 'cancelled' && (await fits(v.p)))
        await shot(v.p, `booking-cancelled-${width}`)
        await v.p.goto(`${app}/visit/${String(made?.id)}?token=wrong`, { waitUntil: 'domcontentloaded' })
        check(`${width} booking page: a link that is not the booking's own shows nothing of it`, await v.p.locator('[data-testid=visit-missing]').waitFor({ timeout: 20_000 }).then(() => true).catch(() => false))
        await v.ctx.close()

        // ---- the form inside a frame on another page (the website widget's own mode) ----
        const w = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' })
        const wp = await w.newPage()
        wp.on('pageerror', (e) => pageErrors.push(e.message))
        // a page of ANOTHER origin (this script's stand-in serves it), with the form in a frame as a business embeds it
        await wp.goto(`http://127.0.0.1:${PORT}/outside?src=${encodeURIComponent(`${app}/embed/${keyA}`)}`, { waitUntil: 'domcontentloaded' })
        const frame = wp.frameLocator('#form')
        await frame.locator('[data-testid=start-choices]').waitFor({ timeout: 30_000 }).catch(() => undefined)
        check(`${width} frame: the start screen is drawn inside a frame on another page, the business's name one heading down`, (await frame.locator('[data-testid=start-choice]').count()) === 3 && (await frame.locator('h2[data-testid=start-heading]').count()) === 1 && (await frame.locator('[data-testid=ask-link]').count()) === 1)
        const heights = await waitFor(async () => {
          const got = (await wp.evaluate('window.heights')) as number[]
          return got.length > 0 ? got : null
        }, 10_000)
        check(`${width} frame: it tells the page how tall it is, so the frame can be sized to it`, heights !== null && Math.max(...heights) > 200, heights?.slice(-3))
        await frame.locator('[data-testid=start-choice][data-choice=visit]').click()
        await frame.locator('[data-testid=visit-flow][data-stage=about]').waitFor({ timeout: 10_000 }).catch(() => undefined)
        const grew = await waitFor(async () => ((await wp.evaluate('window.heights')) as number[]).length > (heights?.length ?? 0), 10_000)
        check(`${width} frame: a choice opens inside the frame, which is sized again`, (await frame.locator('[data-testid=visit-flow]').count()) === 1 && grew === true)
        await frame.locator('[data-testid=start-back]').click()
        check(`${width} frame: and Back returns to the choices inside it`, await frame.locator('[data-testid=start-choices]').waitFor({ timeout: 10_000 }).then(() => true).catch(() => false))
        const frameBox = await wp.locator('#form').boundingBox()
        check(`${width} frame: the frame fits the page it is on, and is as tall as the choices`, (await fits(wp)) && (frameBox?.height ?? 0) > 300, frameBox)
        await wp.waitForTimeout(400)
        await wp.screenshot({ path: path.join(outDir, `frame-${width}.png`) })
        await w.close()
      }
      check('no page threw an error in the browser', pageErrors.length === 0, pageErrors.slice(0, 3))
    } finally {
      await browser.close()
    }
  }
} catch (error) {
  check('the script ran to its end', false, error instanceof Error ? `${error.message}\n${error.stack?.split('\n').slice(1, 4).join('\n')}` : String(error))
}
done()
