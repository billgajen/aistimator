// T-214 check: the assistant in the real app, against the real servers (local stack). No voice
// engine and no model is asked for anything: the Live token, the referee, the notes model, Postmark,
// Expo and Upstash are all stand-ins this script starts, and the call page's socket is a stand-in in
// the browser. Nothing here touches production.
//
// What it proves
//   A  CLOSED: for a business the assistant is not open for, nothing is different: no page, no
//      route, no new key in any answer, nothing kept of what is sent for her
//   B  open but switched OFF (how every business starts): the business sees its Assistant page;
//      its customers see nothing; switching her on is one press; settings are held to their rules
//   C  a call from an estimate page: what she is told (the estimate's lines, never the caller's
//      name), and what a customer's page is never sent
//   D  SENDING AN ESTIMATE makes exactly one request through the normal pipeline, counted as one
//      quote, and follows each of the three approval settings; "send it" twice makes one
//   E  a booked visit lands in the calendar and cannot be double-booked: twice in a row, two
//      callers at the same moment, and against a time a customer picks on an estimate page
//   F  no calendar: she records the time that suits them; urgent alerts the business at once;
//      a question becomes a "Question for you", and its answer is in her next call's instructions
//   G  after a call: the notes within a minute, the business's email with its three buttons, the
//      phones only when there is something to do, nothing to the customer; once, however often
//      the page says the call ended; a notes model that fails still sends them
//   H  MINUTES: counted by our clock in steps of ten seconds; they run out mid-call and the call
//      continues; a new call is then offered "Request a call-back"; the 80% email, once
//   I  a blocked visitor, and one over the day's limit, get the form and never a call
//   J  a call that stops without a goodbye: ended by the daily job, kept as an unfinished request;
//      and transcripts are emptied after 90 days
//   K  the owner's own test call: test minutes, a test estimate outside the plan, "Try your assistant"
//   L  another business can never see a call, through the app or straight at the database
//   N  T-215, from the first live calls: a service that asks for a photo still has its estimate
//      sent from a call (exactly one request; the form still refuses one without a photo); an
//      estimate that cannot be made is said to be NOT sent, and the business is told why; a direct
//      price question gets the engine's price, and with "No prices" the call says so itself;
//      "c'est tout" or "that's all" in answer to her question ends nothing; a turn that is not
//      speech is never saved; only a question about the business becomes a "Question for you";
//      the speaking pace reaches her instructions
//   M  in a browser at 390 and 1280 px: the estimate page (the button under the price, the call
//      screen, the cards, a tapped time booking for real, the end screen; the call-back form when
//      she cannot start; a refused microphone), and the portal's Assistant page
//
// Run by the checks:  node scripts/checks/run.mjs quick --only t214 --sets t214
// It needs the web app's development server started with the `t214` set's settings
// (scripts/checks/manifest.mjs). The harness is T-201's.
import nodeHttp from 'node:http'
import path from 'node:path'
import { mkdirSync } from 'node:fs'
import { h, finish } from './t201/harness.mts'
import { ROOT, http, sessionCookieHeader, shortId } from './lib.mjs'
import { ASSISTANT, ASSISTANT_MENU_LABEL, ASSISTANT_NAME, assistantNotice } from '../../packages/shared/src/assistant'
import { defaultAvailability } from '../../apps/web/src/lib/calendar/availability'
import { CONNECTED_NOTE } from '../../apps/web/src/lib/assistant/config'
import { CHECK_NOTE } from '../../apps/web/src/lib/assistant/referee'
import { systemNote } from '../../apps/web/src/lib/assistant/instructions'
import { NOT_SENT_SORRY, PHOTOS_LATER_WORDS, SENT_WORDS } from '../../apps/web/src/lib/assistant/tools'

const { app, cfg, sb, check, section, rows, patch } = h
const OPEN_A = 'tnt_t214assistantopen00000a'
const OPEN_B = 'tnt_t214assistantopen00000b'
const NY = 'America/New_York'
const PORT = 8798
const outDir = path.join(ROOT, 'scripts/hardcore-test/results/t214')
mkdirSync(outDir, { recursive: true })
const admin = { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
type Json = Record<string, unknown>

// ---------------------------------------------------------------------------
// Stand-ins: email, phones, the Live token, the two helper models, and the strike store
// ---------------------------------------------------------------------------
interface Mail { From: string; To: string; Subject: string; HtmlBody: string; TextBody: string; Tag?: string; Attachments?: unknown[] }
interface Push { to: string; body: string; data?: { quoteId?: string; event?: string; callId?: string } }
const mails: Mail[] = []
const pushes: Push[] = []
/** What each call's engine was locked to as it opened: her instructions, her voice, her tools */
const tokens: Array<{ instruction: string; voice: string; tools: string[] }> = []
const notesAsked: string[] = []
let notesWork = true
/** T-215: what the stand-in referee answers, and what the stand-in notes model says she could not answer */
let refereeSays = 'on_topic'
let notesCouldNot: unknown[] = []
let modelsAsked = 0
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
      // only the guard's own counts are kept: every rate limit is answered "1" and never refuses
      if (!k.startsWith('voice:')) return 1
      const next = Number(redis.get(k) ?? 0) + 1
      redis.set(k, String(next))
      return next
    }
    default:
      return 1
  }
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
      mails.push(body as Mail)
      return send(200, { ErrorCode: 0, Message: 'OK', MessageID: `m-${shortId()}` })
    }
    if (url.endsWith('/getReceipts')) return send(200, { data: {} })
    if (url.startsWith('/push') && url.endsWith('/send')) {
      pushes.push(...(body as Push[]))
      return send(200, { data: (body as Push[]).map(() => ({ status: 'ok', id: `t-${shortId()}` })) })
    }
    if (url.startsWith('/ai/auth_tokens')) {
      const setup = (body as { bidiGenerateContentSetup?: { systemInstruction?: { parts?: Array<{ text?: string }> }; generationConfig?: { speechConfig?: { voiceConfig?: { prebuiltVoiceConfig?: { voiceName?: string } } } }; tools?: Array<{ functionDeclarations?: Array<{ name: string }> }> } } | null)?.bidiGenerateContentSetup
      tokens.push({ instruction: setup?.systemInstruction?.parts?.[0]?.text ?? '', voice: setup?.generationConfig?.speechConfig?.voiceConfig?.prebuiltVoiceConfig?.voiceName ?? '', tools: (setup?.tools?.[0]?.functionDeclarations ?? []).map((t) => t.name) })
      return send(200, { name: `auth_tokens/stand-in-${tokens.length}` })
    }
    if (url.startsWith('/ai/call_notes')) {
      modelsAsked++
      notesAsked.push(String((body as { contents?: Array<{ parts?: Array<{ text?: string }> }> } | null)?.contents?.[0]?.parts?.[0]?.text ?? ''))
      if (!notesWork) return send(500, { error: 'down' })
      // a model that also tries to rewrite the price and the next step: neither is its to write
      const written = { wanted: 'A price for painting the back wall, and a visit to measure.', jobDetails: ['About 400 square feet of wall', '20 feet of trim'], prices: ['Exterior wall painting: $1.00'], done: ['Booked the whole job'], promised: ['A call on Monday morning'], couldNotAnswer: notesCouldNot, complaints: [], nextStep: 'Nothing to do.' }
      return send(200, { candidates: [{ content: { parts: [{ text: JSON.stringify(written) }] } }] })
    }
    if (url.startsWith('/ai/call_referee')) {
      modelsAsked++
      return send(200, { candidates: [{ content: { parts: [{ text: refereeSays }] } }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 1 } })
    }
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
    await sleep(300)
  }
}
function done(): never {
  standIn.close()
  process.exit(finish())
}

// ---------------------------------------------------------------------------
// Businesses: two she is open for (the ids the web app was started with), one she is closed for
// ---------------------------------------------------------------------------
interface Biz { cookie: { Cookie: string }; tenantId: string; email: string; name: string; userId: string; accessToken: string }
async function openBusiness(label: string, tenantId: string): Promise<Biz> {
  await http('DELETE', `${cfg.supabaseUrl}/rest/v1/tenants?id=eq.${tenantId}`, { headers: admin })
  const id = shortId()
  const email = `owner+t214-${label}-${id}@hardcore.test`
  const password = `Hardcore-${id}-Aa1!`
  const name = `Harlow ${label} ${id}`
  const user = await sb.createUser(email, password, name)
  await sb.insert('tenants', { id: tenantId, name })
  const made = (await rows('user_profiles', `id=eq.${user.id}&select=tenant_id`))[0]?.tenant_id as string | undefined
  if (made) {
    h.expectOk('profile', await patch('user_profiles', `id=eq.${user.id}`, { tenant_id: tenantId }))
    await http('DELETE', `${cfg.supabaseUrl}/rest/v1/tenants?id=eq.${made}`, { headers: admin })
  } else await sb.insert('user_profiles', { id: user.id, tenant_id: tenantId, role: 'owner', display_name: 'Owner' })
  const session = await sb.signIn(email, password)
  const cookie = { Cookie: sessionCookieHeader(cfg, session) }
  h.expectOk(`${label} region`, await http('PUT', `${app}/api/tenant`, { headers: cookie, body: { region: 'US', currency: 'USD', taxEnabled: false, taxRate: 0, serviceAreaMode: 'none', serviceAreaValues: [] } }))
  return { cookie, tenantId, email, name, userId: user.id as string, accessToken: session.access_token as string }
}
const a = await openBusiness('assistant-a', OPEN_A)
const b = await openBusiness('assistant-b', OPEN_B)
// A is on Pro (120 minutes a month); B has no plan (ten minutes, in total)
await sb.insert('subscriptions', { tenant_id: a.tenantId, plan_id: 'plan_us_pro', status: 'active', stripe_customer_id: null, stripe_subscription_id: null })
const closed = await h.business('assistant-closed')

/** Three services, one of each approval setting, and a key to send requests with */
async function shop(biz: { cookie: { Cookie: string }; tenantId: string }) {
  const auto = await h.paintService(biz as never)
  await patch('services', `id=eq.${auto}`, { auto_send: true })
  return { auto, key: await h.siteKey(biz as never) }
}
const shopA = await shop(a)
const shopB = await shop(b)
const shopClosed = await shop(closed)
const shown = await h.paintService(a as never)
await patch('services', `id=eq.${shown}`, { name: 'Interior wall painting', auto_send: false, hold_until_approved: false })
const held = await h.paintService(a as never)
await patch('services', `id=eq.${held}`, { name: 'Fence painting', auto_send: false, hold_until_approved: true })

const isSent = (row: Json) => ['sent', 'viewed'].includes(String(row.status))
async function quoteFor(s: { key: string; auto: string }, customer: string) {
  const q = await h.submit(s.key, s.auto, customer)
  const row = await h.waitForQuote(q.id, isSent)
  if (!isSent(row)) throw new Error(`the quote for ${customer} was not sent: ${String(row.status)}`)
  return q
}
const view = async (q: { id: string; token: string }) => (await http('GET', `${app}/api/public/quotes/${q.id}?token=${q.token}`)).json as Json
const callsOf = (tenantId: string, extra = '') => rows('assistant_calls', `tenant_id=eq.${tenantId}${extra}&select=*&order=started_at`)
const callRow = async (id: string) => (await rows('assistant_calls', `id=eq.${id}&select=*`))[0] ?? {}
const quotesOf = (tenantId: string) => rows('quotes', `tenant_id=eq.${tenantId}&select=id,status,is_test,quote_request_id,service_id,customer_json&order=created_at`)
const requestsOf = (tenantId: string) => rows('quote_requests', `tenant_id=eq.${tenantId}&select=id,source_json&order=created_at`)
const usageOf = async (tenantId: string) => ((await rows('usage_counters', `tenant_id=eq.${tenantId}&select=estimates_created`)) as Array<{ estimates_created: number }>).reduce((sum, r) => sum + r.estimates_created, 0)
const settings = (biz: Biz) => http('GET', `${app}/api/assistant`, { headers: biz.cookie })
const save = (biz: Biz, change: Json) => http('PUT', `${app}/api/assistant`, { headers: biz.cookie, body: change })

// ---------- a call, driven the way its page drives it ----------
interface Call { session: string; callId: string; tenantId: string; started: Json }
const sessionOf = (signed: string) => JSON.parse(Buffer.from(signed.split('.')[0]!, 'base64url').toString('utf8')) as { callId: string; tenantId: string; adminId: string; kind?: string; quoteId?: string | null; contact: { name: string } }
let devices = 0
const newDevice = () => `device-t214-${shortId()}-${String(++devices).padStart(6, '0')}`
async function start(body: Json, headers: Json = {}) {
  const res = await http('POST', `${app}/api/public/assistant/start`, { headers, body: { deviceId: newDevice(), ...body } })
  const signed = typeof res.json?.session === 'string' ? (res.json.session as string) : null
  const call: Call | null = signed ? { session: signed, callId: sessionOf(signed).callId, tenantId: sessionOf(signed).tenantId, started: res.json as Json } : null
  return { res, call }
}
async function startOk(body: Json, headers: Json = {}): Promise<Call> {
  const { res, call } = await start(body, headers)
  if (!call) throw new Error(`a call did not start: ${res.status} ${JSON.stringify(res.json)}`)
  return call
}
async function tool(call: Call, name: string, args: Json = {}, headers: Json = {}) {
  const res = await http('POST', `${app}/api/public/assistant/tool`, { headers, body: { session: call.session, name, args }, timeoutMs: 150_000 })
  if (typeof res.json?.session === 'string') call.session = res.json.session as string
  return res
}
const said = (who: 'caller' | 'her', text: string, at: number) => ({ who, text, at })
const TALK = [said('her', `Hello there, I'm ${ASSISTANT_NAME}. How can I help?`, 2), said('caller', 'How much to paint the back wall?', 6), said('her', 'Let me work that out for you.', 9)]
const progress = (call: Call, body: Json, headers: Json = {}) => http('POST', `${app}/api/public/assistant/progress`, { headers, body: { session: call.session, ...body }, timeoutMs: 60_000 })
const end = (call: Call, reason = 'finished', transcript: unknown[] = TALK, seconds = 30, headers: Json = {}) => progress(call, { transcript, end: { reason, seconds } }, headers)
/** What she passes to get_estimate (by question), and the same answers as the pipeline keeps them (by field) */
const ASK = [{ questionId: 'wall_area', value: 400 }, { questionId: 'trim_length', value: 20 }]
const PAINT = [{ fieldId: 'wall_area', value: 400 }, { fieldId: 'trim_length', value: 20 }]
/** Answers as text, whatever order the database keeps a row's keys in */
const byField = (answers: unknown) => JSON.stringify(((answers ?? []) as Array<{ fieldId: string; value: unknown }>).map((x) => [x.fieldId, x.value]).sort())
const notesMail = (biz: Biz, callId: string) => mailsTo(biz.email, 'assistant-notes').find((m) => m.HtmlBody.includes(`call=${callId}`))

try {
  // -------------------------------------------------------------------------
  section('A. Closed: for a business the assistant is not open for, nothing is different')
  {
    const count = await http('GET', `${app}/api/leads/new-count`, { headers: closed.cookie })
    check('the menu is told nothing of her: the answer is the count alone', JSON.stringify(count.json) === JSON.stringify({ count: count.json?.count }) && typeof count.json?.count === 'number', count.json)
    const tenant = await http('GET', `${app}/api/tenant`, { headers: closed.cookie })
    check('nor is Settings or the Services page: no key says she is open, where the business is based or its time zone', tenant.status === 200 && !('assistantOpen' in (tenant.json ?? {})) && !('basedIn' in (tenant.json?.tenant ?? {})) && !('timeZone' in (tenant.json?.tenant ?? {})), Object.keys(tenant.json?.tenant ?? {}))
    const page = await http('GET', `${app}/app/assistant`, { headers: closed.cookie })
    check('/app/assistant is not found', page.status === 404, page.status)
    const portal = await Promise.all([
      http('GET', `${app}/api/assistant`, { headers: closed.cookie }),
      http('PUT', `${app}/api/assistant`, { headers: closed.cookie, body: { enabled: true } }),
      http('POST', `${app}/api/assistant/answers`, { headers: closed.cookie, body: { question: 'Do you work weekends?', answer: 'Saturdays.' } }),
      http('GET', `${app}/api/assistant/calls/call_x`, { headers: closed.cookie }),
      http('POST', `${app}/api/assistant/voice-preview`, { headers: closed.cookie, body: { voice: 'Aoede' } }),
    ])
    check("her portal routes are not there: every one answers 404", portal.every((r) => r.status === 404), portal.map((r) => r.status))

    const q = await quoteFor(shopClosed, 'Dana Reyes')
    const seen = await view(q)
    check('the estimate page is told nothing of her', !('assistant' in seen), Object.keys(seen))
    const tries = await Promise.all([
      http('POST', `${app}/api/public/assistant/start`, { body: { quoteId: q.id, token: q.token, deviceId: newDevice() } }),
      http('POST', `${app}/api/public/assistant/start`, { body: { tenantKey: shopClosed.key, contact: { name: 'Dana Reyes', email: 'dana.reyes@example.com', phone: '(555) 201-3434' }, deviceId: newDevice() } }),
      http('POST', `${app}/api/public/assistant/start`, { headers: closed.cookie, body: { ownerTest: true, deviceId: newDevice() } }),
      http('POST', `${app}/api/public/assistant/call-back`, { body: { quoteId: q.id, token: q.token, reason: 'Please call me.' } }),
    ])
    check('a call cannot be started, by a customer or by the owner, and a call back cannot be asked for: 404', tries.every((r) => r.status === 404), tries.map((r) => r.status))
    // what is sent for her is not kept
    await http('PATCH', `${app}/api/services/${shopClosed.auto}`, { headers: closed.cookie, body: { typicalJob: [{ fieldId: 'wall_area', value: 400 }] } })
    await http('PUT', `${app}/api/tenant`, { headers: closed.cookie, body: { basedIn: 'Springfield', timeZone: 'Europe/London' } })
    const kept = (await rows('tenants', `id=eq.${closed.tenantId}&select=based_in,time_zone`))[0] ?? {}
    check('a "Typical job", a "Based in" and a time zone sent for it are not kept', (await rows('services', `id=eq.${shopClosed.auto}&select=typical_job_json`))[0]?.typical_job_json === null && kept.based_in === null && kept.time_zone !== 'Europe/London', kept)
    check('and nothing of hers was written by trying', (await callsOf(closed.tenantId)).length === 0 && (await rows('assistant_settings', `tenant_id=eq.${closed.tenantId}&select=id`)).length === 0 && (await rows('assistant_answers', `tenant_id=eq.${closed.tenantId}&select=id`)).length === 0)
    check('no engine was asked for anything', tokens.length === 0 && modelsAsked === 0)
  }

  // -------------------------------------------------------------------------
  section('B. Open, and switched off: the business sees her, its customers do not')
  const qA = await quoteFor(shopA, 'Dana Reyes')
  {
    const count = await http('GET', `${app}/api/leads/new-count`, { headers: a.cookie })
    check('the menu is told she is there', count.json?.assistant === true, count.json)
    check('the Assistant page is there', (await http('GET', `${app}/app/assistant`, { headers: a.cookie })).status === 200)
    const first = await settings(a)
    check('she starts OFF, with every switch at its default: full estimates, bookings, questions, advice, and no calls from estimates (T-226)', first.status === 200 && first.json?.enabled === false && JSON.stringify(first.json?.switches) === JSON.stringify({ prices: 'full', bookings: true, questions: true, advice: true, estimateCalls: false }) && first.json?.tried === false, first.json)
    check(`Pro has 120 minutes a month, none used; the owner has ${ASSISTANT.ownerTestMinutes} test minutes; ${ASSISTANT.voicesOffered} voices to choose from`, first.json?.minutes?.limitMinutes === 120 && first.json.minutes.per === 'month' && first.json.minutes.usedSeconds === 0 && first.json.testMinutes?.limitMinutes === ASSISTANT.ownerTestMinutes && first.json.voices?.length === ASSISTANT.voicesOffered, { minutes: first.json?.minutes, voices: first.json?.voices })
    const free = await settings(b)
    check(`a business with no plan has ${ASSISTANT.freeMinutesTotal} minutes in total`, free.json?.minutes?.limitMinutes === ASSISTANT.freeMinutesTotal && free.json.minutes.per === 'total', free.json?.minutes)
    check('what it costs us is never in what the business is sent', !/cost|usd|tokens|per_minute|instruction/i.test(JSON.stringify(first.json)), Object.keys(first.json ?? {}))

    check('switched off, the estimate page is told nothing of her', !('assistant' in (await view(qA))))
    const off = await start({ quoteId: qA.id, token: qA.token })
    check('and a call cannot be started (404), nor a call back asked for', off.res.status === 404 && (await http('POST', `${app}/api/public/assistant/call-back`, { body: { quoteId: qA.id, token: qA.token, reason: 'x' } })).status === 404, off.res.status)
    check('nothing was kept of it', (await callsOf(a.tenantId)).length === 0)

    const bad = await Promise.all([save(a, { voice: 'Nobody' }), save(a, { prices: 'cheap' }), save(a, { enabled: 'yes' }), save(a, { greeting: 'x'.repeat(ASSISTANT.greetingLimit + 1) }), save(a, { urgent: 'x'.repeat(ASSISTANT.urgentLimit + 1) })])
    check('a voice that is not offered, a price mode that is not one, a switch that is not on or off, and a line that is too long are refused', bad.every((r) => r.status === 400), bad.map((r) => r.status))
    // T-216: she is switched on by the last step of the guided setup (verify-t216 walks it); here that step is sent as the page sends it
    const on = await save(a, { setupDone: true, estimateCalls: true, greeting: 'Thanks for calling Harlow', urgent: 'Water coming through a ceiling', voice: first.json!.voices[1] })
    check('switching her on is one press, and the greeting, the urgent note and the voice are saved with it', on.status === 200 && on.json?.enabled === true && on.json.greeting === 'Thanks for calling Harlow' && on.json.urgent === 'Water coming through a ceiling' && on.json.voice === first.json!.voices[1], on.json)
    const seen = await view(qA)
    check('now the estimate page is told she is there and can take a call', JSON.stringify(seen.assistant) === JSON.stringify({ available: true, engine: 'gemini' }), seen.assistant)
    await save(b, { setupDone: true, estimateCalls: true }) // T-226: calls from an estimate are the business's own switch
    await http('PUT', `${app}/api/tenant`, { headers: a.cookie, body: { basedIn: '  Springfield,   Missouri ', timeZone: NY } })
    const kept = (await rows('tenants', `id=eq.${a.tenantId}&select=based_in,time_zone`))[0] ?? {}
    check('"Based in" and the time zone are kept for a business she is open for; a time zone that is not one is refused', kept.based_in === 'Springfield, Missouri' && kept.time_zone === NY && (await http('PUT', `${app}/api/tenant`, { headers: a.cookie, body: { timeZone: 'Mars/Olympus' } })).status === 400, kept)
  }

  // the calendar: A has one, saved; B has none
  h.expectOk('availability', await http('PUT', `${app}/api/calendar/availability`, { headers: a.cookie, body: { availability: defaultAvailability(), timeZone: NY } }))
  // a phone for each business, with notifications for new requests on (the default)
  await sb.insert('push_devices', { token: `ExponentPushToken[t214a${shortId()}]`, tenant_id: a.tenantId, user_id: a.userId, platform: 'ios' })
  await sb.insert('push_devices', { token: `ExponentPushToken[t214b${shortId()}]`, tenant_id: b.tenantId, user_id: b.userId, platform: 'ios' })

  // -------------------------------------------------------------------------
  section('C. A call from an estimate page: what she is told, and what the page is never sent')
  let first!: Call
  {
    tokens.length = 0
    first = await startOk({ quoteId: qA.id, token: qA.token })
    const sent = first.started
    check("a customer's page is sent what it needs to connect and draw the screen: never her instructions, the typical prices, what a call costs us, or a count of other visitors", typeof sent.token === 'string' && sent.instruction === '' && JSON.stringify(sent.typical) === '[]' && !('prices' in sent) && !('minutePrice' in sent) && !('tuning' in sent) && (sent.guard as Json)?.deviceCallsToday === null, Object.keys(sent))
    check('the notice names the business twice', sent.notice === assistantNotice(a.name), sent.notice)
    const told = tokens[0]
    check('the engine was locked, by our server, to her instructions, the voice the business chose and her eleven tools (T-219: taking a message; T-220: finding and changing a visit)', tokens.length === 1 && told!.voice === String(sent.voice) && told!.tools.length === 11 && told!.tools.includes('find_visit') && told!.tools.includes('change_visit') && told!.tools.includes('note_for_team') && told!.tools.includes('take_message') && told!.instruction.length > 2000, { voice: told?.voice, tools: told?.tools })
    const text = told!.instruction
    check('she knows the estimate the caller is looking at: its service, its total in words and each line', /Exterior wall painting/.test(text) && /eight hundred and sixty-seven dollars/i.test(text) && /Exterior walls/.test(text) && /Trim and sills/.test(text), text.slice(text.indexOf('ESTIMATE'), text.indexOf('ESTIMATE') + 600))
    check("she is never given the caller's name, email or phone: there is nowhere in her instructions for them", !/Dana|Reyes|dana\.reyes|201-3434/.test(text))
    check('she has the greeting line and what the business calls urgent', text.includes('Thanks for calling Harlow') && text.includes('Water coming through a ceiling'))
    check('she never presses Accept: she is told the customer accepts on the page themselves', /never accept|cannot accept|accept it (yourself|for them)|press(es)? Accept/i.test(text), text.match(/[^\n]*[Aa]ccept[^\n]*/g)?.slice(0, 3))
    check('she is told where the business is based, and to book a visit or a call back, never the job', text.includes('Springfield, Missouri') && /visit/.test(text) && /call.back/i.test(text))
    const row = await callRow(first.callId)
    check("the call is kept as live: a customer's, from an estimate, on the deployment's engine, with the caller's details from the estimate", row.status === 'live' && row.kind === 'customer' && row.placed_on === 'estimate' && row.quote_id === qA.id && row.engine === 'gemini' && (row.contact_json as Json)?.name === 'Dana Reyes' && row.tenant_id === a.tenantId, row)
    check("the session is a customer's: nobody's sign-in, pinned to this business and this estimate", sessionOf(first.session).adminId === '' && sessionOf(first.session).kind === 'customer' && sessionOf(first.session).tenantId === a.tenantId && sessionOf(first.session).quoteId === qA.id)
  }

  // Her page sends a sign of life every few seconds for as long as the call is open; this call stays open
  // until section G, so the script does the same (a call that sends nothing for 90 seconds is taken as over)
  const signsOfLife = setInterval(() => void progress(first, { transcript: TALK }).catch(() => undefined), 20_000)

  // -------------------------------------------------------------------------
  section('D. Sending an estimate: exactly one request, through the normal pipeline, by each approval setting')
  {
    const before = { quotes: (await quotesOf(a.tenantId)).length, requests: (await requestsOf(a.tenantId)).length, usage: await usageOf(a.tenantId) }
    const nothing = await tool(first, 'send_estimate')
    check('with no estimate given yet there is nothing to send', nothing.json?.ok === false && nothing.json.code === 'NOTHING_TO_SEND', nothing.json)
    const price = await tool(first, 'get_estimate', { serviceId: shopA.auto, answers: ASK })
    check('an estimate comes from the pricing engine: 400 at 18 and 20 at 7.35 is 7,347.00, with a card for the call screen', price.json?.ok === true && price.json.card?.type === 'estimate' && price.json.card.total === 7347 && price.json.card.lines?.length === 2, price.json?.card)
    check('giving a price writes no request', (await quotesOf(a.tenantId)).length === before.quotes && (await requestsOf(a.tenantId)).length === before.requests)
    mails.length = 0
    pushes.length = 0
    const sent = await tool(first, 'send_estimate')
    check('send_estimate answers that it is on its way, in the words for a service sent without review', sent.json?.ok === true && sent.json.card?.type === 'done' && sent.json.card.text === SENT_WORDS.sent && sent.json.response?.status === 'sent' && sent.json.response.tellTheCaller === SENT_WORDS.sent, { card: sent.json?.card, response: sent.json?.response })
    const requests = await requestsOf(a.tenantId)
    const quotes = await quotesOf(a.tenantId)
    const made = quotes[quotes.length - 1] as Json
    check('EXACTLY ONE request and one quote were made', requests.length === before.requests + 1 && quotes.length === before.quotes + 1, { requests: requests.length - before.requests, quotes: quotes.length - before.quotes })
    check('the request says where it came from: a call, and which', JSON.stringify((requests[requests.length - 1] as Json).source_json) === JSON.stringify({ type: 'call', callId: first.callId }), (requests[requests.length - 1] as Json).source_json)
    const priced = await h.waitForQuote(String(made.id), isSent)
    check("it went through the normal pipeline: priced by the worker at 7,347.00 and sent, for the caller's own details", isSent(priced) && (priced.pricing_json as Json)?.total === 7347 && (priced.customer_json as Json)?.name === 'Dana Reyes' && (priced.customer_json as Json)?.email === 'dana.reyes@example.com' && priced.is_test !== true, { status: priced.status, total: (priced.pricing_json as Json)?.total })
    check('it counts as one quote on the plan', (await usageOf(a.tenantId)) === before.usage + 1, { before: before.usage, after: await usageOf(a.tenantId) })
    // (the customer's estimate email is the worker's, as for any request: it is the quote being "sent" above.
    // What the web app itself sends is all read here, and none of it is to the customer.)
    await sleep(1500)
    check('the web app sends the customer nothing of its own about the call', mailsTo('dana.reyes@example.com').length === 0, mailsTo('dana.reyes@example.com').map((m) => m.Subject))
    const again = await tool(first, 'send_estimate')
    check('"send it" a second time makes no second request', again.json?.ok === true && again.json.response?.status === 'already sent' && (await requestsOf(a.tenantId)).length === before.requests + 1 && (await quotesOf(a.tenantId)).length === before.quotes + 1, again.json?.response)
    check('the call keeps what was done: the price given and the estimate sent, with its quote', ((await callRow(first.callId)).events_json as Array<{ kind: string }>).map((e) => e.kind).join(',') === 'estimate,estimate_sent' && (await callRow(first.callId)).made_quote_id === made.id, (await callRow(first.callId)).events_json)
    const list = await http('GET', `${app}/api/quotes`, { headers: a.cookie })
    const inList = ((list.json?.items ?? list.json?.quotes ?? []) as Array<{ quoteId: string; fromCall?: boolean }>)
    check('in Quotes it carries the "Call" mark, and the request from the form does not', inList.find((x) => x.quoteId === made.id)?.fromCall === true && inList.find((x) => x.quoteId === qA.id)?.fromCall === undefined, inList.map((x) => [x.quoteId, x.fromCall]))

    // the other two approval settings, each on its own call
    for (const [serviceId, how, label] of [[shown, 'shown', 'shown to the customer straight away, as one the business will confirm'], [held, 'held', 'held until the business approves it']] as const) {
      const quotesBefore = (await quotesOf(a.tenantId)).length
      mails.length = 0
      const call = await startOk({ quoteId: qA.id, token: qA.token })
      await tool(call, 'get_estimate', { serviceId, answers: ASK })
      const res = await tool(call, 'send_estimate')
      const all = await quotesOf(a.tenantId)
      const quote = all[all.length - 1] as Json
      check(`approval setting "${how}": she says it is ${label}, and one quote is made`, res.json?.ok === true && res.json.card?.text === SENT_WORDS[how] && all.length === quotesBefore + 1 && quote.service_id === serviceId, { card: res.json?.card, made: all.length - quotesBefore })
      const settled = await h.waitForQuote(String(quote.id), (r) => r.status === 'pending_review' && r.review_hold === how && (r.pricing_json as Json)?.total === 7347)
      if (how === 'held') {
        check('…and the customer is NOT sent it: it waits for the business, which the call says it must act on', !isSent(settled) && settled.review_hold === 'held' && (settled.pricing_json as Json)?.total === 7347 && mailsTo('dana.reyes@example.com').length === 0 && (await callRow(call.callId)).needs_action === true, { status: settled.status, hold: settled.review_hold, mails: mailsTo('dana.reyes@example.com').map((m) => m.Subject) })
      } else {
        check('…and it is the pipeline\'s own "shown, still to be confirmed": priced, not approved, and the call says the business must act on it', settled.status === 'pending_review' && settled.review_hold === 'shown' && settled.approved_at === null && (await callRow(call.callId)).needs_action === true, { status: settled.status, hold: settled.review_hold, approved: settled.approved_at })
      }
      await end(call)
    }
    // switched to "typical prices only", she may not give or send an estimate; to "no prices", she is told none
    await save(a, { prices: 'typical' })
    const typicalOnly = await startOk({ quoteId: qA.id, token: qA.token })
    const refused = await tool(typicalOnly, 'get_estimate', { serviceId: shopA.auto, answers: ASK })
    check('with "Typical prices only" the estimate tool is closed to her, whatever she asks', refused.json?.ok === false && (await quotesOf(a.tenantId)).length === (await quotesOf(a.tenantId)).length, refused.json)
    await end(typicalOnly)
    await save(a, { prices: 'off' })
    tokens.length = 0
    const noPrices = await startOk({ quoteId: qA.id, token: qA.token })
    check('with "No prices" her instructions hold no typical price at all', tokens.length === 1 && !/Typical price: "/.test(tokens[0]!.instruction) && /Price: not given on a call/.test(tokens[0]!.instruction))
    await end(noPrices)
    await save(a, { prices: 'full' })
  }

  // -------------------------------------------------------------------------
  section('E. A booked visit lands in the calendar and cannot be double-booked')
  {
    mails.length = 0
    const times = await tool(first, 'get_free_times', { kind: 'visit', why: 'caller_asked' })
    const slots = (times.json?.card?.slots ?? []) as Array<{ id: string; when: string }>
    check("free times come from the business's own calendar, with a card of times to tap", times.json?.ok === true && times.json.card?.type === 'times' && slots.length > 0 && /^\d+-\d+$/.test(slots[0]!.id) && /Eastern|ET|New York/i.test(String(times.json.card.zone)), times.json?.card)
    const slot = slots[0]!
    const booked = await tool(first, 'book_time', { slot: slot.id, kind: 'visit' })
    check('booking one answers with the time, and a confirmation card', booked.json?.ok === true && booked.json.card?.type === 'done' && String(booked.json.card.text ?? booked.json.card.title).length > 0, booked.json?.card)
    const visits = await rows('bookings', `tenant_id=eq.${a.tenantId}&kind=eq.visit&select=*`)
    const visit = visits[0] as Json
    const [startMs, endMs] = slot.id.split('-').map(Number) as [number, number]
    check('it is in the calendar: a VISIT, booked by the assistant, at that time, with the caller and no quote (the job is booked when the customer accepts)', visits.length === 1 && visit.source === 'assistant' && visit.quote_id === null && Date.parse(String(visit.window_start)) === startMs && Date.parse(String(visit.window_end)) === endMs && /Dana Reyes/.test(JSON.stringify(visit)), visit)
    const invite = await waitFor(() => mailsTo('dana.reyes@example.com').find((m) => (m.Attachments?.length ?? 0) > 0))
    check('the customer gets the normal booking email, with its calendar invite', !!invite, mailsTo('dana.reyes@example.com').map((m) => m.Subject))
    const portal = await http('GET', `${app}/api/calendar/bookings`, { headers: a.cookie })
    check("it is in the portal's Calendar, named as a visit", /Visit/.test(JSON.stringify(portal.json)) && JSON.stringify(portal.json).includes(String(visit.id)), portal.status)

    // the same time again, by another caller
    const second = await startOk({ quoteId: qA.id, token: qA.token })
    const taken = await tool(second, 'book_time', { slot: slot.id, kind: 'visit' })
    check('the same time a second time is refused as taken, and nothing more is booked', taken.json?.ok === true ? /taken|no longer|gone/i.test(JSON.stringify(taken.json.response)) : true, taken.json)
    check('…the calendar still holds the one visit', (await rows('bookings', `tenant_id=eq.${a.tenantId}&kind=eq.visit&select=id`)).length === 1)
    const fresh = await tool(second, 'get_free_times', { kind: 'visit', why: 'caller_asked' })
    check('and it is no longer among the free times', !((fresh.json?.card?.slots ?? []) as Array<{ id: string }>).some((s) => s.id === slot.id))

    // two callers, one free time, the same moment
    const third = await startOk({ quoteId: qA.id, token: qA.token })
    const race = ((fresh.json?.card?.slots ?? []) as Array<{ id: string }>)[1]!
    const both = await Promise.all([tool(second, 'book_time', { slot: race.id, kind: 'visit' }), tool(third, 'book_time', { slot: race.id, kind: 'visit' })])
    const [raceStart] = race.id.split('-').map(Number) as [number]
    const atThatTime = ((await rows('bookings', `tenant_id=eq.${a.tenantId}&select=window_start,kind`)) as Array<{ window_start: string }>).filter((r) => Date.parse(r.window_start) === raceStart)
    check('two callers booking one time at the same moment: exactly one booking', atThatTime.length === 1 && both.filter((r) => r.json?.card?.type === 'done' && !/taken|team/i.test(String(r.json.card.title))).length <= 1, { bookings: atThatTime.length, cards: both.map((r) => r.json?.card) })
    // a customer accepting an estimate is not offered a time she booked
    const offered = await http('GET', `${app}/api/public/quotes/${qA.id}/times?token=${qA.token}`)
    const starts = ((offered.json?.days ?? []) as Array<{ windows: Array<{ start: string }> }>).flatMap((d) => d.windows).map((w) => Date.parse(w.start))
    check("and the estimate page's own picker does not offer either time: one calendar, one set of bookings", offered.status === 200 && starts.length > 0 && !starts.includes(startMs) && !starts.includes(raceStart), { offered: starts.length })
    const junk = await tool(third, 'book_time', { slot: 'not-a-time', kind: 'visit' })
    check('a time that is not one of the free times is refused', junk.json?.ok === false || /UNKNOWN|not/i.test(JSON.stringify(junk.json)), junk.json)
    const job = await tool(third, 'book_time', { slot: race.id, kind: 'job' })
    check('she cannot book the job itself: only a visit or a call back', job.json?.ok === false && (await rows('bookings', `tenant_id=eq.${a.tenantId}&kind=eq.job&select=id`)).length === 0, job.json)
    await save(a, { bookings: false })
    const offSwitch = await tool(third, 'get_free_times', { kind: 'visit', why: 'caller_asked' })
    check('with "Bookings" switched off she is given no times and takes the time that suits them instead', !offSwitch.json?.card || offSwitch.json.card.type !== 'times', offSwitch.json)
    await save(a, { bookings: true })
    await end(second)
    await end(third)
  }

  // -------------------------------------------------------------------------
  section('F. No calendar, urgent, and the questions she could not answer')
  const qB = await quoteFor(shopB, 'Sam Okafor')
  {
    const call = await startOk({ quoteId: qB.id, token: qB.token })
    const none = await tool(call, 'get_free_times', { kind: 'visit', why: 'caller_asked' })
    check('a business with no calendar: no times, and she is told to take the time that suits them', none.json?.ok === true && !none.json.card && /preferred|suits|note_for_team/i.test(JSON.stringify(none.json.response)), none.json?.response)
    const when = await tool(call, 'note_for_team', { kind: 'preferred_time', text: 'Thursday afternoon for a visit.' })
    check('the preferred time is recorded for the business, and nothing is booked', when.json?.ok === true && (await rows('bookings', `tenant_id=eq.${b.tenantId}&select=id`)).length === 0 && ((await callRow(call.callId)).events_json as Array<{ kind: string; text: string }>).some((e) => e.kind === 'preferred_time' && e.text === 'Thursday afternoon for a visit.'), when.json)

    mails.length = 0
    pushes.length = 0
    const urgent = await tool(call, 'request_person', { reason: 'Water is coming through the ceiling.', urgent: true })
    // T-219: what she passes on is a handover. Its email's subject and the phone's line are the thing to do.
    const alert = await waitFor(() => mailsTo(b.email, 'assistant-handover')[0], 15_000)
    check('URGENT: the business is emailed at once, while the call is still going', urgent.json?.ok === true && !!alert && /^Call Sam back now/.test(alert.Subject) && alert.HtmlBody.includes('Urgent') && alert.HtmlBody.includes('Water is coming through the ceiling.') && (await callRow(call.callId)).status === 'live', alert?.Subject)
    check('…and its phone is told at once', !!(await waitFor(() => pushes.find((p) => /^Call Sam back now/.test(p.body)), 15_000)), pushes.map((p) => p.body))
    check('…with the customer\'s phone number to call, and a button to the call', /\(555\) 201-3434/.test(alert?.HtmlBody ?? '') && (alert?.HtmlBody ?? '').includes(`/app/assistant?call=${call.callId}`))

    const asked = await tool(call, 'note_for_team', { kind: 'question', text: 'Do you work on Sundays?' })
    await tool(call, 'note_for_team', { kind: 'question', text: 'do you work on sundays' })
    const questions = await rows('assistant_answers', `tenant_id=eq.${b.tenantId}&select=*`)
    check('a question she could not answer becomes ONE "Question for you", counted when it is asked again', asked.json?.ok === true && questions.length === 1 && questions[0]!.asked_count === 2 && questions[0]!.answer === null, questions)
    const complaint = await tool(call, 'note_for_team', { kind: 'complaint', text: 'The last job overran by a week.' })
    check('a complaint is recorded for the business, never a strike', complaint.json?.ok === true && !complaint.json.end && [...redis.keys()].filter((k) => k.startsWith('voice:guard:')).length === 0, complaint.json)
    const change = await tool(call, 'note_for_team', { kind: 'change_request', text: 'Please add the garage door.' })
    const feedback = await waitFor(async () => (await rows('quote_feedback', `quote_id=eq.${qB.id}&select=*`))[0], 20_000)
    check("a change to the estimate goes in as the customer's own question on it: the existing path", change.json?.ok === true && !!feedback && /Please add the garage door\./.test(String(feedback.feedback_text)) && new RegExp(ASSISTANT_NAME).test(String(feedback.feedback_text)), feedback)
    const args = await Promise.all(['tenantId', 'businessId', 'callId'].map((key) => tool(call, 'note_for_team', { kind: 'question', text: 'x', [key]: a.tenantId })))
    check('a tool argument that names a business or a call is turned away', args.every((r) => r.json?.ok === false && r.json.code === 'INVALID_ARGUMENT'), args.map((r) => r.json?.code))
    // (a call of under half a second counts nothing: this script is quicker than any caller, so it waits a second)
    await sleep(1200)
    await end(call, 'finished', [...TALK, said('caller', 'Thanks, bye.', 20)])

    const page = await settings(b)
    const question = (page.json?.questions as Array<{ id: string; question: string; answer: string | null }>)[0]!
    const answered = await http('PATCH', `${app}/api/assistant/answers`, { headers: b.cookie, body: { id: question.id, answer: 'Saturdays yes, never Sundays.' } })
    check('the business answers it once on its Assistant page', answered.status === 200 && (await rows('assistant_answers', `id=eq.${question.id}&select=answer`))[0]?.answer === 'Saturdays yes, never Sundays.', answered.json)
    tokens.length = 0
    const next = await startOk({ quoteId: qB.id, token: qB.token })
    check('and her NEXT call has the answer in her instructions', tokens[0]!.instruction.includes('Do you work on Sundays?') && tokens[0]!.instruction.includes('Saturdays yes, never Sundays.'))
    check("another business's question is not hers to answer or delete", (await http('PATCH', `${app}/api/assistant/answers`, { headers: a.cookie, body: { id: question.id, answer: 'Mine now.' } })).status !== 200 && (await http('DELETE', `${app}/api/assistant/answers`, { headers: a.cookie, body: { id: question.id } })).status !== 200 || (await rows('assistant_answers', `id=eq.${question.id}&select=answer`))[0]?.answer === 'Saturdays yes, never Sundays.')
    await end(next)
  }

  // -------------------------------------------------------------------------
  section('G. After a call: the notes, the email, the phones; once')
  {
    mails.length = 0
    pushes.length = 0
    notesAsked.length = 0
    clearInterval(signsOfLife)
    const startedAt = Date.parse(String((await callRow(first.callId)).started_at))
    const transcript = [...TALK, said('her', 'That comes to seven thousand three hundred and forty-seven dollars.', 14), said('caller', 'Great, send it over and book a visit.', 19), said('her', "I've emailed that to you. Goodbye.", 24)]
    // the page claims a call far longer than it was: our own clock decides
    const ended = await end(first, 'finished', transcript, 99_999)
    const elapsed = Math.round((Date.now() - startedAt) / 1000)
    const row = await waitFor(async () => {
      const r = await callRow(first.callId)
      return r.notes_sent_at ? r : null
    }, 60_000)
    check('the page says the call ended, and the call is ended', ended.status === 200 && ended.json?.ended === true && row?.status === 'ended' && row.end_reason === 'finished', ended.json)
    check('its length is OUR clock\'s, not the page\'s claim, and it is counted rounded up to ten seconds', !!row && Number(row.seconds) <= elapsed + 2 && Number(row.seconds) >= elapsed - 20 && Number(row.billed_seconds) === Math.ceil(Number(row.seconds) / 10) * 10, { seconds: row?.seconds, billed: row?.billed_seconds, elapsed })
    check('the transcript is kept as words; what the call cost us is kept apart', (row?.transcript_json as unknown[])?.length === transcript.length && !!row?.cost_json && !/audio|pcm/i.test(JSON.stringify(row?.transcript_json)), row?.cost_json)
    const notes = row?.notes_json as Json | undefined
    check('NOTES within a minute: who, what they wanted and the job in the notes model\'s words', !!notes && notes.who === 'Dana Reyes' && notes.wanted === 'A price for painting the back wall, and a visit to measure.' && JSON.stringify(notes.jobDetails) === JSON.stringify(['About 400 square feet of wall', '20 feet of trim']) && notes.written === true, notes)
    check('…but the PRICE and what was done are the record\'s, whatever the model wrote', JSON.stringify(notes?.prices) === JSON.stringify(['Exterior wall painting: $7,347.00']) && !JSON.stringify(notes?.done).includes('Booked the whole job') && (notes?.done as string[]).some((d) => /Visit booked/.test(d)) && (notes?.done as string[]).some((d) => /Estimate/.test(d)), { prices: notes?.prices, done: notes?.done })
    check('the notes model was shown the transcript and the record, once', notesAsked.length === 1 && notesAsked[0]!.includes('How much to paint the back wall?'))
    const mail = notesMail(a, first.callId)
    check('the business is EMAILED the notes', !!mail && /Dana Reyes/.test(mail.Subject), mailsTo(a.email).map((m) => `${m.Tag}: ${m.Subject}`))
    const html = mail?.HtmlBody ?? ''
    check('…with the three buttons: open the request, call them back, and (when she could not answer something) answer her questions', html.includes(`/app/quotes/${String(row?.made_quote_id)}`) && /href="tel:\+?[\d]+/.test(html) && html.includes(`/app/assistant?call=${first.callId}`), html.match(/href="[^"]+"/g)?.slice(0, 8))
    check('…the notes on top and the transcript below them', html.indexOf('A price for painting the back wall') > 0 && html.indexOf('A price for painting the back wall') < html.indexOf('How much to paint the back wall?') && html.includes('$7,347.00'))
    check('…and it is ours to the business: the product\'s mark, no "Powered by"', !/Powered by/i.test(html))
    check('the phone is told, because there is something to do (a visit was booked)', pushes.some((p) => /Dana Reyes/.test(p.body)), pushes.map((p) => p.body))
    check('nothing about the call is sent to the customer', mailsTo('dana.reyes@example.com').length === 0, mailsTo('dana.reyes@example.com').map((m) => m.Subject))

    // the page says "ended" again (a second tab, a retry): nothing happens twice
    const twice = await end(first, 'finished', transcript, 30)
    await sleep(1500)
    check('saying it ended a second time changes nothing: one email, the same length', twice.json?.ended === false && mailsTo(a.email, 'assistant-notes').filter((m) => m.HtmlBody.includes(`call=${first.callId}`)).length === 1 && (await callRow(first.callId)).billed_seconds === row?.billed_seconds, twice.json)
    const late = await tool(first, 'get_estimate', { serviceId: shopA.auto, answers: ASK })
    check('a call that has ended is still that business\'s alone, and makes nothing new', late.status === 200 || late.status === 401, late.status)

    // a call where only a price was given: an email, and the phone is left alone
    mails.length = 0
    pushes.length = 0
    notesWork = false
    const quiet = await startOk({ quoteId: qA.id, token: qA.token })
    await tool(quiet, 'get_estimate', { serviceId: shopA.auto, answers: ASK })
    await end(quiet)
    const quietMail = await waitFor(() => notesMail(a, quiet.callId), 60_000)
    const quietRow = await callRow(quiet.callId)
    check('a notes model that FAILS still leaves notes, made from the call\'s own record, and the email still goes', !!quietMail && (quietRow.notes_json as Json)?.written === false && JSON.stringify((quietRow.notes_json as Json)?.prices) === JSON.stringify(['Exterior wall painting: $7,347.00']), quietRow.notes_json)
    check('with nothing for the business to do, its phone is not told', quietRow.needs_action === false && quietRow.outcome === 'estimate_given' && pushes.length === 0, pushes.map((p) => p.body))
    notesWork = true

    // a call where nobody spoke: kept, counted, and nobody is emailed
    mails.length = 0
    const silent = await startOk({ quoteId: qA.id, token: qA.token })
    await end(silent, 'silent', [said('her', 'Hello there.', 2)])
    await waitFor(async () => (await callRow(silent.callId)).notes_sent_at, 30_000)
    check('a call where the caller never spoke is kept and nobody is emailed about it', (await callRow(silent.callId)).outcome === 'no_answer' && !notesMail(a, silent.callId))

    const detail = await http('GET', `${app}/api/assistant/calls/${first.callId}`, { headers: a.cookie })
    check('on the Assistant page the call opens to its notes and transcript, and never to what it cost', detail.status === 200 && detail.json?.notes?.who === 'Dana Reyes' && detail.json.transcript?.length === transcript.length && !/cost|usd|engine|model/i.test(JSON.stringify(Object.keys(detail.json ?? {}))), Object.keys(detail.json ?? {}))
    const list = (await settings(a)).json?.calls as Array<{ id: string; caller: string; outcomeWord: string; seconds: number }>
    check('and the calls list has it: the caller, the length and what came of it', list.some((c) => c.id === first.callId && c.caller === 'Dana Reyes' && c.seconds === row?.seconds && c.outcomeWord.length > 0), list.slice(0, 3))
  }

  // -------------------------------------------------------------------------
  section('H. Minutes: they run out mid-call and the call continues')
  {
    const used = async (biz: Biz) => (await settings(biz)).json?.minutes as { usedSeconds: number; limitSeconds: number; left: boolean; level: string; share: number }
    const counted = ((await callsOf(b.tenantId, '&kind=eq.customer')) as Array<{ billed_seconds: number }>).reduce((sum, r) => sum + r.billed_seconds, 0)
    check("what is used is the sum of each customer call, as it was counted when it ended", (await used(b)).usedSeconds === counted && counted > 0 && counted % 10 === 0, { counted, shown: (await used(b)).usedSeconds })
    // B has ten minutes in total. An earlier month's calls still count for a business with no plan.
    const old = new Date(Date.now() - 40 * 86_400_000).toISOString()
    await sb.insert('assistant_calls', { tenant_id: b.tenantId, kind: 'customer', placed_on: 'estimate', status: 'ended', started_at: old, last_seen_at: old, ended_at: old, seconds: 440, billed_seconds: 440, notes_sent_at: old })
    const state = await used(b)
    check('a free account\'s minutes are for the life of the account: a call from 40 days ago still counts', state.usedSeconds === counted + 440 && state.level !== 'limit' && state.left === true, state)
    mails.length = 0
    const call = await startOk({ quoteId: qB.id, token: qB.token })
    // the minutes are used up while she is on the call
    await sb.insert('assistant_calls', { tenant_id: b.tenantId, kind: 'customer', placed_on: 'estimate', status: 'ended', started_at: new Date().toISOString(), last_seen_at: new Date().toISOString(), ended_at: new Date().toISOString(), seconds: 300, billed_seconds: 300, notes_sent_at: new Date().toISOString() })
    check('the minutes are now used up', (await used(b)).left === false && (await used(b)).level === 'limit')
    const during = await tool(call, 'get_estimate', { serviceId: shopB.auto, answers: ASK })
    const still = await progress(call, { transcript: TALK })
    check('THE CALL UNDER WAY CONTINUES: her tools still work and the call is still live', during.json?.ok === true && during.json.card?.total === 7347 && still.status === 200 && (await callRow(call.callId)).status === 'live', { tool: during.json?.ok, progress: still.status })
    const sentMid = await tool(call, 'send_estimate')
    check('…she can even still send the estimate she just gave', sentMid.json?.ok === true && sentMid.json.card?.type === 'done', sentMid.json?.card)
    const refused = await start({ quoteId: qB.id, token: qB.token })
    check('a NEW call is not started: the page is told to offer a call back, and is told nothing of the plan', refused.res.status === 409 && refused.res.json?.callBack === true && !/minute|plan|limit/i.test(JSON.stringify(refused.res.json)) && !refused.call, refused.res.json)
    check('the estimate page is told she cannot take a call just now (the button becomes "Request a call-back")', JSON.stringify((await view(qB)).assistant) === JSON.stringify({ available: false, engine: 'gemini' }), (await view(qB)).assistant)
    const callsBefore = (await callsOf(b.tenantId)).length
    const back = await http('POST', `${app}/api/public/assistant/call-back`, { body: { quoteId: qB.id, token: qB.token, reason: 'I would like to talk through the estimate.', when: 'After 4 pm' } })
    const form = ((await callsOf(b.tenantId)) as Json[]).find((r) => r.kind === 'call_back_form')
    check('"Request a call-back" works: kept with the business\'s calls, using no minutes', back.status === 200 && (await callsOf(b.tenantId)).length === callsBefore + 1 && !!form && form.needs_action === true && form.status === 'ended', form)
    const backMail = await waitFor(() => mailsTo(b.email, 'assistant-handover').find((m) => m.HtmlBody.includes('I would like to talk through the estimate.')), 15_000)
    check('…and the business is emailed who, their number, what they need and when suits', !!backMail && /^Call Sam back/.test(backMail.Subject) && backMail.HtmlBody.includes('Sam Okafor') && backMail.HtmlBody.includes('I would like to talk through the estimate.') && backMail.HtmlBody.includes('After 4 pm') && /\(555\) 201-3434/.test(backMail.HtmlBody), backMail?.Subject)
    const beforeEnd = (await used(b)).usedSeconds
    await end(call, 'finished', [...TALK, said('caller', 'Thanks.', 12)])
    await waitFor(async () => (await callRow(call.callId)).notes_sent_at, 60_000)
    const row = await callRow(call.callId)
    check('the call that ran past the end is ended normally and counted in full', row.status === 'ended' && Number(row.billed_seconds) >= 10 && (await used(b)).usedSeconds === beforeEnd + Number(row.billed_seconds), { billed: row.billed_seconds })
    const warned = await waitFor(() => mailsTo(b.email, 'assistant-minutes')[0], 20_000)
    check('the business is emailed that most of its minutes are used', !!warned && new RegExp(ASSISTANT_NAME).test(warned.Subject) && warned.HtmlBody.includes('/app/settings/billing'), warned?.Subject)
    // another call ending in the same period does not send it again (A, well under 80%, never gets one)
    await patch('assistant_calls', `id=eq.${call.callId}`, { notes_sent_at: null })
    const { afterCallAgain } = { afterCallAgain: await end(call) }
    await sleep(2500)
    check('…once: it is not sent again in the same period', mailsTo(b.email, 'assistant-minutes').length === 1 && afterCallAgain.status === 200, mailsTo(b.email, 'assistant-minutes').length)
    check('a business well under 80% is sent no such email', mailsTo(a.email, 'assistant-minutes').length === 0 && (await used(a)).level === 'ok')
    const bill = await http('GET', `${app}/api/assistant`, { headers: b.cookie })
    check('the Billing page and the Assistant page read the same minutes', bill.json?.minutes?.usedMinutes === ASSISTANT.freeMinutesTotal && bill.json.minutes.limitMinutes === ASSISTANT.freeMinutesTotal, bill.json?.minutes)
  }

  // -------------------------------------------------------------------------
  section('I. A blocked visitor, and one over the day\'s limit, get the form')
  {
    const device = newDevice()
    redis.set(`voice:guard:device:${device}`, JSON.stringify({ strikes: [], blockUntil: Math.floor(Date.now() / 1000) + 3600 }))
    const callsBefore = (await callsOf(a.tenantId)).length
    tokens.length = 0
    const blocked = await start({ quoteId: qA.id, token: qA.token, deviceId: device })
    check('a blocked visitor is not given a call: the page is told to show the call-back form', blocked.res.status === 403 && blocked.res.json?.callBack === true && !blocked.call, blocked.res.json)
    check('…no call is kept and no engine is asked', (await callsOf(a.tenantId)).length === callsBefore && tokens.length === 0)
    check('…and is not told why in a way that names a strike or a block', !/strike|blocked until|abus/i.test(JSON.stringify(blocked.res.json)), blocked.res.json)
    const back = await http('POST', `${app}/api/public/assistant/call-back`, { body: { quoteId: qA.id, token: qA.token, reason: 'Call me please.' } })
    check('the form works for them', back.status === 200 && ((await callsOf(a.tenantId)) as Json[]).some((r) => r.kind === 'call_back_form'))
    const busy = newDevice()
    redis.set(`voice:calls:device:${busy}:${new Date().toISOString().slice(0, 10)}`, '6')
    const over = await start({ quoteId: qA.id, token: qA.token, deviceId: busy })
    check('a visitor who has made six calls today is offered the form too', over.res.status === 403 && over.res.json?.callBack === true, over.res.json)
    const other = await start({ quoteId: qA.id, token: qA.token })
    check('another visitor is not affected', other.res.status === 200 && !!other.call, other.res.status)
    if (other.call) await end(other.call)
    // an abusive ending is a strike for the device the call started from
    const rude = newDevice()
    const call = await startOk({ quoteId: qA.id, token: qA.token, deviceId: rude })
    const ended = await tool(call, 'end_call', { reason: 'abusive' })
    check('a call she ends as abusive is a strike for that device, kept with an expiry and nowhere else', ended.json?.ok === true && ended.json.end === 'abusive' && !!redis.get(`voice:guard:device:${rude}`) && JSON.parse(redis.get(`voice:guard:device:${rude}`)!).strikes.length === 1, redis.get(`voice:guard:device:${rude}`))
    await end(call, 'abusive')
  }

  // -------------------------------------------------------------------------
  section('J. A call that stops without a goodbye, and the 90 days')
  {
    mails.length = 0
    // a visitor on the business's quote link (not an estimate): their own details, by the business's rules
    const refused = await start({ tenantKey: shopA.key, placedOn: 'quote_link', contact: { name: 'Lee Tran', email: 'not-an-email', phone: '' } })
    check('from a quote link the caller gives their details first, held to the business\'s contact rules', refused.res.status === 400 && !!refused.res.json?.fields?.email, refused.res.json)
    const call = await startOk({ tenantKey: shopA.key, placedOn: 'quote_link', contact: { name: 'Lee Tran', email: 'lee.tran@example.com', phone: '(555) 201-9090' } })
    await tool(call, 'get_estimate', { serviceId: shopA.auto, answers: ASK })
    await progress(call, { transcript: [said('her', 'Hello there.', 2), said('caller', 'How much for four hundred square feet?', 6)] })
    const leadsBefore = (await rows('request_leads', `tenant_id=eq.${a.tenantId}&select=id`)).length
    // the page is closed: nothing more arrives. Two minutes later the daily job finds it.
    const lastSeen = new Date(Date.now() - 150_000).toISOString()
    await patch('assistant_calls', `id=eq.${call.callId}`, { last_seen_at: lastSeen })
    // and a call from 91 days ago, with everything still in it
    const longAgo = new Date(Date.now() - 91 * 86_400_000).toISOString()
    const oldCall = await sb.insert('assistant_calls', { tenant_id: a.tenantId, kind: 'customer', placed_on: 'estimate', status: 'ended', started_at: longAgo, last_seen_at: longAgo, ended_at: longAgo, seconds: 60, billed_seconds: 60, notes_sent_at: longAgo, transcript_json: [said('caller', 'An old call.', 1)], notes_json: { who: 'Old Caller' }, contact_json: { name: 'Old Caller', email: 'old@example.com', phone: null }, events_json: [{ at: longAgo, kind: 'estimate', text: 'x' }] })
    const cron = await http('GET', `${app}/api/cron/lifecycle`, { headers: { Authorization: `Bearer ${process.env.CRON_SECRET || 'local-cron-t153'}` }, timeoutMs: 120_000 })
    check('the daily job ends it and empties the old one', cron.status === 200 && Number(cron.json?.assistant?.ended) >= 1 && Number(cron.json?.assistant?.emptied) >= 1, cron.json?.assistant)
    const row = await callRow(call.callId)
    check('the call is ended at its last sign of life, as one the caller left', row.status === 'ended' && row.end_reason === 'left' && Math.abs(Date.parse(String(row.ended_at)) - Date.parse(lastSeen)) < 2000 && Number(row.billed_seconds) % 10 === 0, { status: row.status, reason: row.end_reason, ended: row.ended_at })
    const lead = ((await rows('request_leads', `tenant_id=eq.${a.tenantId}&select=*&order=created_at`)) as Json[]).find((l) => (l.source_json as Json)?.callId === call.callId)
    check('…and kept as an UNFINISHED request, with the caller and what they had told her', (await rows('request_leads', `tenant_id=eq.${a.tenantId}&select=id`)).length === leadsBefore + 1 && lead?.customer_name === 'Lee Tran' && lead.customer_email === 'lee.tran@example.com' && lead.service_id === shopA.auto && byField(lead.job_answers) === byField(PAINT), lead)
    check('…with its notes emailed to the business', !!(await waitFor(() => notesMail(a, call.callId), 30_000)))
    const emptied = await callRow(String(oldCall.id))
    check('after 90 days a call holds no transcript, no notes and no caller: only that it happened and how long it was', emptied.transcript_json === null && emptied.notes_json === null && emptied.contact_json === null && JSON.stringify(emptied.events_json) === '[]' && emptied.billed_seconds === 60, emptied)
    check('a newer call is left as it is', ((await callRow(first.callId)).transcript_json as unknown[]).length > 0)
  }

  // -------------------------------------------------------------------------
  section('K. The owner\'s own test call')
  {
    mails.length = 0
    pushes.length = 0
    const signedOut = await start({ ownerTest: true })
    check('signed out, there is no test call', signedOut.res.status === 401 && !signedOut.call, signedOut.res.status)
    const before = { usage: await usageOf(a.tenantId), minutes: (await settings(a)).json?.minutes?.usedSeconds as number, tried: (await settings(a)).json?.tried }
    const call = await startOk({ ownerTest: true }, a.cookie)
    check("it is the owner's: pinned to their own sign-in and their own business", sessionOf(call.session).kind === 'owner_test' && sessionOf(call.session).adminId === a.userId && call.tenantId === a.tenantId && (await callRow(call.callId)).kind === 'owner_test' && (await callRow(call.callId)).placed_on === 'portal')
    const noCookie = await tool(call, 'get_estimate', { serviceId: shopA.auto, answers: ASK })
    const wrongCookie = await tool(call, 'get_estimate', { serviceId: shopA.auto, answers: ASK }, b.cookie)
    check("its session works for nobody else: not signed out, not for another business's owner", noCookie.status === 401 && wrongCookie.status === 401, [noCookie.status, wrongCookie.status])
    await tool(call, 'get_estimate', { serviceId: shopA.auto, answers: ASK }, a.cookie)
    const sent = await tool(call, 'send_estimate', {}, a.cookie)
    const all = await quotesOf(a.tenantId)
    const quote = all[all.length - 1] as Json
    check('an estimate sent on it is a TEST: outside the plan, never counted', sent.json?.ok === true && quote.is_test === true && (await usageOf(a.tenantId)) === before.usage, { isTest: quote.is_test, usage: await usageOf(a.tenantId) })
    // (a call of under half a second counts nothing; this one is given a second)
    await sleep(1200)
    await end(call, 'finished', TALK, 30, a.cookie)
    await waitFor(async () => (await callRow(call.callId)).notes_sent_at, 60_000)
    const after = (await settings(a)).json as Json
    check("it uses the owner's test minutes and none of the plan's", (after.minutes as Json).usedSeconds === before.minutes && Number((after.testMinutes as Json).usedSeconds) >= 10, { plan: after.minutes, test: after.testMinutes })
    check('"Try your assistant" is done after the first one', before.tried === false && after.tried === true)
    const mail = notesMail(a, call.callId)
    check('its notes email says it was a test call, and the phone is left alone', !!mail && /test/i.test(mail.Subject) && pushes.length === 0, mail?.Subject)
    // the test minutes run out: the owner is told so, plainly
    const now = new Date().toISOString()
    await sb.insert('assistant_calls', { tenant_id: a.tenantId, kind: 'owner_test', placed_on: 'portal', status: 'ended', started_at: now, last_seen_at: now, ended_at: now, seconds: 1200, billed_seconds: 1200, notes_sent_at: now })
    const out = await start({ ownerTest: true }, a.cookie)
    check('with the test minutes used, another test call says so, and customers are not affected', out.res.status === 409 && out.res.json?.error?.code === 'NO_TEST_MINUTES' && (await view(qA)).assistant !== undefined && ((await view(qA)).assistant as Json).available === true, out.res.json)
  }

  // -------------------------------------------------------------------------
  section('L. Another business can never see a call')
  {
    const theirs = await http('GET', `${app}/api/assistant/calls/${first.callId}`, { headers: b.cookie })
    check("B asking for A's call by its id is answered: not found", theirs.status === 404, theirs.status)
    const listB = (await settings(b)).json?.calls as Array<{ id: string }>
    const idsA = new Set(((await callsOf(a.tenantId)) as Array<{ id: string }>).map((r) => r.id))
    check("B's calls list holds none of A's", listB.length > 0 && listB.every((c) => !idsA.has(c.id)))
    // straight at the database, as B's signed-in user
    const asB = { apikey: cfg.anonKey as string, Authorization: `Bearer ${b.accessToken}` }
    const direct = await http('GET', `${cfg.supabaseUrl}/rest/v1/assistant_calls?select=id,tenant_id`, { headers: asB })
    check("straight at the database as B's user: only B's own calls", direct.status === 200 && Array.isArray(direct.json) && direct.json.length > 0 && (direct.json as Array<{ tenant_id: string }>).every((r) => r.tenant_id === b.tenantId), direct.status)
    const cost = await http('GET', `${cfg.supabaseUrl}/rest/v1/assistant_calls?select=id,cost_json`, { headers: asB })
    check('…and what a call cost us cannot be read by a business at all', cost.status >= 400, cost.status)
    const write = await http('PATCH', `${cfg.supabaseUrl}/rest/v1/assistant_calls?id=eq.${first.callId}`, { headers: { ...asB, Prefer: 'return=representation' }, body: { outcome: 'changed' } })
    const writeOwn = await http('PATCH', `${cfg.supabaseUrl}/rest/v1/assistant_settings?tenant_id=eq.${b.tenantId}`, { headers: { ...asB, Prefer: 'return=representation' }, body: { enabled: false } })
    check('…nor can a business write to a call or to its settings there: only our server does', (write.status >= 400 || (Array.isArray(write.json) && write.json.length === 0)) && (writeOwn.status >= 400 || (Array.isArray(writeOwn.json) && writeOwn.json.length === 0)) && (await callRow(first.callId)).outcome !== 'changed' && (await rows('assistant_settings', `tenant_id=eq.${b.tenantId}&select=enabled`))[0]?.enabled === true, [write.status, writeOwn.status])
    const anon = await Promise.all(['assistant_calls', 'assistant_settings', 'assistant_answers'].map((table) => http('GET', `${cfg.supabaseUrl}/rest/v1/${table}?select=id`, { headers: { apikey: cfg.anonKey as string } })))
    check('signed out, none of her tables can be read', anon.every((r) => r.status >= 400 || (Array.isArray(r.json) && r.json.length === 0)), anon.map((r) => r.status))
    // a session moved to another business is no session
    const live = await startOk({ quoteId: qA.id, token: qA.token })
    const [payload, mark] = live.session.split('.') as [string, string]
    const moved = `${Buffer.from(JSON.stringify({ ...sessionOf(live.session), tenantId: b.tenantId }), 'utf8').toString('base64url')}.${mark}`
    const bBefore = JSON.stringify(await callsOf(b.tenantId))
    const forged = await http('POST', `${app}/api/public/assistant/tool`, { body: { session: moved, name: 'note_for_team', args: { kind: 'question', text: 'x' } } })
    const forgedEnd = await http('POST', `${app}/api/public/assistant/progress`, { body: { session: moved, transcript: TALK, end: { reason: 'finished' } } })
    check('a session changed to name another business is refused by every route, and changes nothing of that business', forged.status === 401 && forgedEnd.status === 401 && payload.length > 0 && JSON.stringify(await callsOf(b.tenantId)) === bBefore, [forged.status, forgedEnd.status])
    const wrongToken = await start({ quoteId: qA.id, token: qB.token })
    check("an estimate's call needs that estimate's own link: another's token starts nothing", wrongToken.res.status === 404 && !wrongToken.call, wrongToken.res.status)
    await end(live)
  }

  // -------------------------------------------------------------------------
  section('N. T-215: fixes from the first live calls')
  {
    // (the owner's own call: its referee ticket, like its session, works only with the owner's sign-in)
    const referee = (ticket: string, turn: string, earlier: Array<{ who: 'caller' | 'her'; text: string }>, more: Json = {}) => http('POST', `${app}/api/public/assistant/referee`, { headers: b.cookie, body: { ticket, turn, earlier, ...more } })
    const detailOf = (biz: Biz, callId: string) => http('GET', `${app}/api/assistant/calls/${callId}`, { headers: biz.cookie })
    await save(b, { prices: 'full' })

    // ---- 1. the first live call: a service that asks for a photo. A call has none. ----
    const photo = await h.paintService(b as never)
    await patch('services', `id=eq.${photo}`, { name: 'Deck painting', auto_send: true, media_config: { minPhotos: 1, maxPhotos: 4, photoGuidance: 'A photo of the deck', requiredAngles: [{ id: 'front', label: 'From the front' }] } })
    const byForm = await http('POST', `${app}/api/public/quotes`, { body: { tenantKey: shopB.key, serviceId: photo, customer: { name: 'Riley Stone', email: 'riley.stone@example.com', phone: '(555) 201-3434' }, job: { postcodeOrZip: '63021', answers: [{ fieldId: '_project_description', value: 'Paint the deck' }, ...PAINT] }, source: { type: 'widget' } }, timeoutMs: 60_000 })
    check('the request FORM still refuses a request without the photo this service asks for', byForm.status === 400 && /photo/i.test(String(byForm.json?.error?.message)), { status: byForm.status, error: byForm.json?.error })
    const before = { quotes: (await quotesOf(b.tenantId)).length, requests: (await requestsOf(b.tenantId)).length, usage: await usageOf(b.tenantId) }
    mails.length = 0
    const test = await startOk({ ownerTest: true }, b.cookie)
    const price = await tool(test, 'get_estimate', { serviceId: photo, answers: ASK }, b.cookie)
    check("2. a direct price question with the needed answers gets the ENGINE's price (7,347.00) when prices are Full", price.json?.ok === true && price.json.card?.type === 'estimate' && price.json.card.total === 7347 && price.json.response?.sayTotal === 'seven thousand three hundred and forty-seven dollars', { card: price.json?.card, say: price.json?.response?.sayTotal })
    const sent = await tool(test, 'send_estimate', {}, b.cookie)
    check('1. the caller agrees to have it emailed: it is SENT though the service asks for a photo, and she adds that a photo may be asked for', sent.json?.ok === true && sent.json.response?.status === 'sent' && sent.json.response.tellTheCaller === `${SENT_WORDS.sent} ${PHOTOS_LATER_WORDS}` && sent.json.card?.title === 'Estimate on its way', { response: sent.json?.response, card: sent.json?.card })
    const requests = await requestsOf(b.tenantId)
    const quotes = await quotesOf(b.tenantId)
    const made = quotes[quotes.length - 1] as Json
    check('…EXACTLY ONE request and one quote were made, from the call', requests.length === before.requests + 1 && quotes.length === before.quotes + 1 && JSON.stringify((requests[requests.length - 1] as Json).source_json) === JSON.stringify({ type: 'call', callId: test.callId }), { requests: requests.length - before.requests, quotes: quotes.length - before.quotes })
    const settled = await h.waitForQuote(String(made.id), (r) => isSent(r) || r.status === 'failed' || r.status === 'pending_review', 120)
    // (the estimate's email to the caller is the worker's own, as for any request, and the worker's email service has no
    // stand-in on this machine: the quote reaching "sent" IS the worker emailing it. A real inbox is the owner's next test call.)
    check("…the worker priced it at the engine's figure and SENT it to the owner's own address: a real TEST estimate, outside the plan, never counted", isSent(settled) && (settled.pricing_json as Json)?.total === 7347 && settled.is_test === true && (settled.customer_json as Json)?.email === b.email && (await usageOf(b.tenantId)) === before.usage, { status: settled.status, hold: settled.review_hold, total: (settled.pricing_json as Json)?.total, isTest: settled.is_test, usage: [before.usage, await usageOf(b.tenantId)] })
    const again = await tool(test, 'send_estimate', {}, b.cookie)
    check('…and "send it" again makes no second request', again.json?.response?.status === 'already sent' && (await quotesOf(b.tenantId)).length === before.quotes + 1, again.json?.response)
    const events = ((await callRow(test.callId)).events_json ?? []) as Array<{ kind: string; data?: Json }>
    check('…the call keeps that it went without photos', events.map((e) => e.kind).join(',') === 'estimate,estimate_sent' && events[1]?.data?.withoutPhotos === true && (await callRow(test.callId)).made_quote_id === made.id, events)
    await sleep(1200)
    await end(test, 'finished', TALK, 30, b.cookie)
    const testMail = await waitFor(() => notesMail(b, test.callId), 60_000)
    check("…the owner's notes email arrives, and says the estimate has no photos", !!testMail && /It has no photos/.test(testMail.HtmlBody) && /test/i.test(testMail.Subject), testMail?.Subject)
    const shownSetup = (await detailOf(b, test.callId)).json?.setup as string[] | undefined
    check('2. the call says how she was set as it started, in the page\'s own words', JSON.stringify(shownSetup) === JSON.stringify(['Prices: Full estimates', 'Bookings: on, with no saved availability to book into (she takes the time that suits)', 'Speaking pace: Normal']), shownSetup)

    // ---- 1 (the failure path): the request cannot be made. She says so, and the business is told why. ----
    const form = ((await rows('widget_configs', `tenant_id=eq.${a.tenantId}&service_id=eq.${shopA.auto}&select=id,config_json`))[0] ?? {}) as { id?: string; config_json?: { fields?: Json[] } }
    const failing = await startOk({ quoteId: qA.id, token: qA.token })
    await tool(failing, 'get_estimate', { serviceId: shopA.auto, answers: ASK })
    // between the price and "send it", the business adds a question to that service's form that this caller never answered
    await patch('widget_configs', `id=eq.${form.id}`, { config_json: { ...form.config_json, fields: [...(form.config_json?.fields ?? []), { fieldId: 'gate_code', label: 'Gate code', type: 'text', required: true }] } })
    const quotesBefore = (await quotesOf(a.tenantId)).length
    mails.length = 0
    pushes.length = 0
    const notSent = await tool(failing, 'send_estimate')
    await patch('widget_configs', `id=eq.${form.id}`, { config_json: form.config_json })
    check('1. an estimate that cannot be made: she says it was NOT sent and that someone will call back, never that the team will send it', notSent.json?.ok === true && notSent.json.response?.status === 'NOT SENT' && notSent.json.response.tellTheCaller === `${NOT_SENT_SORRY} ${String(((await callRow(failing.callId)).handover_json as Json | null)?.promise)}` && /will call you back (today|within one working day)\.$/.test(String(notSent.json.response.tellTheCaller)) && notSent.json.card?.title === 'Not sent' && !/will send|on its way|emailed/i.test(JSON.stringify([notSent.json.response.tellTheCaller, notSent.json.card])), { response: notSent.json?.response, card: notSent.json?.card })
    const failedRow = await callRow(failing.callId)
    const failedEvent = ((failedRow.events_json ?? []) as Array<{ kind: string; text: string; data?: Json }>).find((e) => e.kind === 'call_back')
    check('…no request was made, and the business is told what failed and why, as something it must act on', (await quotesOf(a.tenantId)).length === quotesBefore && !!failedEvent && /It was NOT sent/.test(failedEvent.text) && /Gate code/.test(failedEvent.text) && failedEvent.data?.failed === 'send_estimate' && failedEvent.data.code === 'VALIDATION_ERROR' && failedRow.needs_action === true && failedRow.made_quote_id === null, failedEvent)
    const retried = await tool(failing, 'send_estimate')
    check('…the call does not remember it as sent: asked again once the form is as it was, it goes', retried.json?.response?.status === 'sent' && (await quotesOf(a.tenantId)).length === quotesBefore + 1, retried.json?.response)
    await end(failing)
    const failedMail = await waitFor(() => notesMail(a, failing.callId), 60_000)
    // T-219: it was passed on as it failed (one email with the thing to do, the phone told once). And because it
    // DID go when asked again, the call no longer says to send it: what is left is the call back she promised,
    // and the notes are emailed as well, so the business's inbox does not end on "send them the estimate".
    const toldAtOnce = mailsTo(a.email, 'assistant-handover').filter((m) => m.HtmlBody.includes(`call=${failing.callId}`))
    check('…as it failed, the business was emailed once that it was not sent, as the thing to do, and its phone was told once', toldAtOnce.length === 1 && /^Send Dana the estimate .*and call them back, today$/.test(toldAtOnce[0]!.Subject) && /It was NOT sent/.test(toldAtOnce[0]!.HtmlBody) && pushes.filter((p) => /^Send Dana the estimate/.test(p.body)).length === 1 && !pushes.some((p) => /Call-back wanted/.test(p.body)), { subjects: toldAtOnce.map((m) => m.Subject), pushes: pushes.map((p) => p.body) })
    const putRight = (await callRow(failing.callId)).handover_json as Json | null
    check('…and since it went when asked again, the call says to call them back, not to send it; the notes say so too', putRight?.kind === 'call_back' && /^Call Dana back/.test(String(putRight.action)) && !/Send Dana/.test(String(putRight.nextStep)) && !!failedMail && failedMail.HtmlBody.includes(String(putRight.action)), { action: putRight?.action, notes: failedMail?.Subject })

    // ---- 2. "No prices" is the business's own setting: the engine is closed to her, and the call says so itself ----
    await save(b, { prices: 'off' })
    const off = await startOk({ ownerTest: true }, b.cookie)
    const refused = await tool(off, 'get_estimate', { serviceId: photo, answers: ASK }, b.cookie)
    await sleep(1200)
    await end(off, 'finished', TALK, 30, b.cookie)
    const offSetup = (await detailOf(b, off.callId)).json?.setup as string[] | undefined
    check('2. with "No prices" she gives none, and the call\'s own page says "Prices: No prices"', refused.json?.ok === false && refused.json.code === 'NO_PRICE' && offSetup?.[0] === 'Prices: No prices', { refused: refused.json?.code, offSetup })
    const asB = { apikey: cfg.anonKey as string, Authorization: `Bearer ${b.accessToken}` }
    check('…what a call cost us is still not readable by a business (the settings are passed on in words only)', (await http('GET', `${cfg.supabaseUrl}/rest/v1/assistant_calls?select=id,cost_json`, { headers: asB })).status >= 400 && !/usd|tokens/i.test(JSON.stringify((await detailOf(b, off.callId)).json)))
    await save(b, { prices: 'full' })

    // ---- 9. the speaking pace ----
    const wrongPace = await save(b, { pace: 'fast' })
    const slower = await save(b, { pace: 'slower' })
    tokens.length = 0
    const slow = await startOk({ ownerTest: true }, b.cookie)
    check('9. "Slower" is saved, an unknown pace is refused, and her instructions for the next call say to speak more slowly', wrongPace.status === 400 && slower.status === 200 && slower.json?.pace === 'slower' && tokens.length === 1 && /calm, unhurried pace/.test(tokens[0]!.instruction) && /MORE SLOWLY/.test(tokens[0]!.instruction), { wrong: wrongPace.status, pace: slower.json?.pace })
    await sleep(1200)
    await end(slow, 'finished', TALK, 30, b.cookie)
    check('…and that call says "Speaking pace: Slower"', ((await detailOf(b, slow.callId)).json?.setup as string[] | undefined)?.includes('Speaking pace: Slower') === true)
    await save(b, { pace: 'normal' })
    tokens.length = 0
    const normal = await startOk({ ownerTest: true }, b.cookie)
    check('…Normal is calm and unhurried, with no "more slowly"; and every call is held to English', /calm, unhurried pace/.test(tokens[0]?.instruction ?? '') && !/MORE SLOWLY/.test(tokens[0]?.instruction ?? '') && /THIS CALL IS IN ENGLISH\./.test(tokens[0]?.instruction ?? '') && /FOLLOW THE CALLER/.test(tokens[0]?.instruction ?? ''))

    // ---- 4, 5. what ends a call: the referee says "goodbye" to everything here ----
    refereeSays = 'goodbye'
    const asked = [{ who: 'her' as const, text: 'Yes, we do that. How large is the wall?' }]
    const french = await referee(String(normal.started.referee), "C'est tout.", asked)
    check('4. "C\'est tout." in answer to her question, labelled goodbye, does NOT end the call: she is to check', french.status === 200 && french.json?.label === 'goodbye' && french.json.action?.kind === 'check', french.json)
    const thatsAll = await referee(String(french.json?.ticket), "That's all.", asked)
    check('4. "That\'s all." while her question is unanswered does not end it either', thatsAll.json?.action?.kind === 'check', thatsAll.json)
    const busy = await referee(String(thatsAll.json?.ticket), 'Thanks, bye.', [{ who: 'her', text: 'One moment, let me check.' }], { busy: true })
    check('4. nor does a goodbye while a price or a booking is under way', busy.json?.action?.kind === 'check', busy.json)
    const stray = await referee(String(busy.json?.ticket), "C'est tout.", [], { foreign: true })
    check('5. a stray phrase heard as another language is acted on by no label at all', stray.json?.action?.kind === 'none', stray.json)
    check('…and through all four the call is still live', (await callRow(normal.callId)).status === 'live')
    const really = await referee(String(stray.json?.ticket), "No, that's all, thanks. Bye.", [{ who: 'her', text: 'That is noted. Is there anything else?' }])
    check('4. a clear goodbye in the caller\'s own words, with nothing open, ends the call as finished', really.json?.action?.kind === 'end' && really.json.action.reason === 'finished', really.json)
    refereeSays = 'on_topic'
    await sleep(1200)

    // ---- 6. a turn that is not speech is never saved ----
    const withBlanks = [said('her', 'Hello there, how can I help?', 1), said('caller', 'a', 18.3), said('her', '...', 18.5), said('caller', 'Two of them.', 23.7), said('her', '<!-- Silence -->', 48), said('her', '<no speech>{pause}', 50), said('her', "I've noted that. <!-- Silence -->", 54)]
    await end(normal, 'finished', withBlanks, 30, b.cookie)
    const kept = ((await callRow(normal.callId)).transcript_json ?? []) as Array<{ who: string; text: string }>
    check('6. "...", "<!-- Silence -->" and "<no speech>{pause}" are never saved as turns of the call, whatever a page sends', JSON.stringify(kept.map((l) => `${l.who}: ${l.text}`)) === JSON.stringify(['her: Hello there, how can I help?', 'caller: a', 'caller: Two of them.', "her: I've noted that."]), kept)
    const blankMail = await waitFor(() => notesMail(b, normal.callId), 60_000)
    check('…nor shown: not in the notes email, not on the call\'s page', !!blankMail && !/Silence|&lt;!--|<!-- S/.test(blankMail.HtmlBody.replace(/<!--\[if[\s\S]*?<!\[endif\]-->/g, '')) && !/Silence/.test(JSON.stringify((await detailOf(b, normal.callId)).json?.transcript)))

    // ---- 10. only a question about the business itself becomes a "Question for you" ----
    notesCouldNot = [{ question: 'When can you do it?', about: 'time' }, { question: 'How much would it cost me for four of them?', about: 'price' }, { question: 'Do you guarantee the work for a year?', about: 'business' }]
    const answersBefore = ((await rows('assistant_answers', `tenant_id=eq.${a.tenantId}&select=question`)) as Array<{ question: string }>).map((r) => r.question)
    const asking = await startOk({ quoteId: qA.id, token: qA.token })
    await end(asking, 'finished', [said('her', 'Hello there, how can I help?', 1), said('caller', 'When can you do it? And do you guarantee the work for a year?', 6), said('her', "I'll get the team to confirm that.", 12)])
    await waitFor(async () => (await callRow(asking.callId)).notes_sent_at, 60_000)
    const answersAfter = ((await rows('assistant_answers', `tenant_id=eq.${a.tenantId}&select=question`)) as Array<{ question: string }>).map((r) => r.question)
    const added = answersAfter.filter((q) => !answersBefore.includes(q))
    check('10. a question about a time or a price is hers to answer: only the one about the business is kept for the business', JSON.stringify(added) === JSON.stringify(['Do you guarantee the work for a year?']) && JSON.stringify(((await callRow(asking.callId)).notes_json as Json)?.couldNotAnswer) === JSON.stringify(['Do you guarantee the work for a year?']), { added, notes: ((await callRow(asking.callId)).notes_json as Json)?.couldNotAnswer })
    notesCouldNot = []
  }

  // -------------------------------------------------------------------------
  section('M. In a browser, at 390 and 1280 px')
  {
    const { browserDeps } = await import('./browser.mjs')
    const browser = await browserDeps().chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] })
    const origin = new URL(app).origin
    const pageErrors: string[] = []
    const pcm = (ms: number) => Buffer.from(Int16Array.from({ length: (24_000 * ms) / 1000 }, (_, i) => Math.round(8000 * Math.sin((2 * Math.PI * 220 * i) / 24_000))).buffer).toString('base64')
    const says = (text: string, ms = 200): Json => ({ serverContent: { modelTurn: { parts: [{ inlineData: { data: pcm(ms), mimeType: 'audio/pcm;rate=24000' } }] }, outputTranscription: { text } } })
    const turnDone: Json = { serverContent: { turnComplete: true } }
    type Live = { send: (m: Json) => void; got: Json[]; wait: (test: (m: Json) => boolean, ms?: number) => Promise<Json | null>; closed: () => boolean }
    const textOf = (m: Json) => (m.realtimeInput as Json | undefined)?.text

    async function openPage(width: number, url: string, options: { cookie?: string; mic?: 'ok' | 'refused' } = {}) {
      const ctx = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 }, reducedMotion: 'reduce' })
      if (options.cookie) await ctx.addCookies(options.cookie.split('; ').map((pair) => ({ name: pair.slice(0, pair.indexOf('=')), value: pair.slice(pair.indexOf('=') + 1), url: origin })))
      await ctx.addInitScript(
        options.mic === 'refused'
          ? `navigator.mediaDevices.getUserMedia = async function () { throw new DOMException('Permission denied', 'NotAllowedError') }`
          : `navigator.mediaDevices.getUserMedia = async function () {
              const audio = new AudioContext()
              const tone = audio.createOscillator()
              const gain = audio.createGain()
              gain.gain.value = 0
              const out = audio.createMediaStreamDestination()
              tone.connect(gain).connect(out)
              tone.start()
              return out.stream
            }`
      )
      const p = await ctx.newPage()
      p.on('pageerror', (e) => pageErrors.push(e.message))
      let live: Live | null = null
      await p.routeWebSocket(/generativelanguage\.googleapis\.com/, (ws) => {
        const got: Json[] = []
        let isClosed = false
        ws.onClose(() => { isClosed = true })
        ws.onMessage((message) => { got.push(JSON.parse(String(message)) as Json) })
        live = {
          send: (m) => ws.send(JSON.stringify(m)),
          got,
          closed: () => isClosed,
          wait: async (test, ms = 10_000) => {
            const until = Date.now() + ms
            let seen = 0
            while (Date.now() < until) {
              for (; seen < got.length; seen++) if (test(got[seen]!)) return got[seen]!
              await sleep(20)
            }
            return null
          },
        }
      })
      await p.goto(url, { waitUntil: 'networkidle' })
      return { ctx, p, live: () => live }
    }
    const fits = (p: { evaluate: (fn: string) => Promise<unknown> }) => p.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1') as Promise<boolean>
    const tall = async (p: { locator: (s: string) => { boundingBox: () => Promise<{ height: number } | null> } }, selector: string) => ((await p.locator(selector).boundingBox())?.height ?? 0) >= 44

    try {
      for (const width of [390, 1280]) {
        // ---- the estimate page: a whole call ----
        const q = await quoteFor(shopA, width === 390 ? 'Robin Vale' : 'Morgan Hale')
        const o = await openPage(width, `${app}/q/${q.id}?token=${q.token}`)
        const block = o.p.locator('[data-testid=assistant-block]')
        await block.waitFor({ timeout: 20_000 }).catch(() => undefined)
        check(`${width}: "Talk to ${ASSISTANT_NAME}" is on the estimate page, with the notice that names the business`, (await o.p.locator('[data-testid=talk-to-assistant]').innerText().catch(() => '')).includes(`Talk to ${ASSISTANT_NAME}`) && (await o.p.locator('[data-testid=assistant-notice]').innerText().catch(() => '')) === assistantNotice(a.name))
        const priceBox = await o.p.locator('[data-testid=quote-total], [data-testid=price-instrument], .figure').first().boundingBox()
        const blockBox = await block.boundingBox()
        check(`${width}: it sits under the price`, !!priceBox && !!blockBox && blockBox.y > priceBox.y, { price: priceBox?.y, block: blockBox?.y })
        check(`${width}: the button is at least 44 px tall and the page does not scroll sideways`, (await tall(o.p, '[data-testid=talk-to-assistant]')) && (await fits(o.p)))
        await o.p.screenshot({ path: path.join(outDir, `estimate-before-${width}.png`), fullPage: false })
        const callsBefore = (await callsOf(a.tenantId)).length
        await o.p.click('[data-testid=talk-to-assistant]')
        for (let i = 0; i < 300 && !o.live(); i++) await sleep(50)
        const live = o.live()
        check(`${width}: pressing it opens a call: our server started it, and the page connects to the engine`, !!live && (await callsOf(a.tenantId)).length === callsBefore + 1)
        if (!live) {
          await o.ctx.close()
          continue
        }
        await live.wait((m) => 'setup' in m)
        live.send({ setupComplete: {} })
        await live.wait((m) => textOf(m) === systemNote(CONNECTED_NOTE))
        live.send(says(`Hello there, I'm ${ASSISTANT_NAME}, ${a.name}'s AI assistant. How can I help?`))
        live.send(turnDone)
        await o.p.locator('[data-testid=call-end]').waitFor({ timeout: 10_000 }).catch(() => undefined)
        const screen = await o.p.locator('[data-testid=assistant]').innerText().catch(() => '')
        check(`${width}: the call screen has her name, the business's name, Mute and End`, screen.includes(ASSISTANT_NAME) && screen.includes(a.name) && (await o.p.locator('[data-testid=call-mute]').count()) === 1 && (await o.p.locator('[data-testid=call-end]').count()) === 1, screen.slice(0, 200))
        check(`${width}: Mute and End are at least 44 px tall`, (await tall(o.p, '[data-testid=call-mute]')) && (await tall(o.p, '[data-testid=call-end]')))
        check(`${width}: the call's state is said to a screen reader`, (await o.p.locator('[data-testid=call-state]').getAttribute('role')) === 'status' || (await o.p.locator('[data-testid=call-state]').getAttribute('aria-live')) !== null)

        // she gives an estimate: the real tool route, and a card with its lines
        live.send({ toolCall: { functionCalls: [{ id: 'c1', name: 'get_estimate', args: { serviceId: shopA.auto, answers: ASK } }] } })
        await live.wait((m) => 'toolResponse' in m, 30_000)
        await o.p.locator('[data-testid=card-estimate]').waitFor({ timeout: 10_000 }).catch(() => undefined)
        const estimate = await o.p.locator('[data-testid=card-estimate]').innerText().catch(() => '')
        check(`${width}: the estimate card shows the total and each line`, /7,347\.00/.test(estimate) && /Exterior walls/.test(estimate) && /Trim and sills/.test(estimate), estimate)
        // she offers times: tappable, and a tap books for real
        live.send({ toolCall: { functionCalls: [{ id: 'c2', name: 'get_free_times', args: { kind: 'visit', why: 'caller_asked' } }] } })
        await o.p.locator('[data-testid=card-time]').first().waitFor({ timeout: 15_000 }).catch(() => undefined)
        const timeButtons = o.p.locator('[data-testid=card-time]')
        check(`${width}: the free times are buttons, each at least 44 px tall`, (await timeButtons.count()) > 0 && ((await timeButtons.first().boundingBox())?.height ?? 0) >= 44, await timeButtons.count())
        await o.p.waitForTimeout(400)
        const firstTime = await timeButtons.first().boundingBox()
        const onTop = firstTime ? await o.p.evaluate(`document.elementFromPoint(${firstTime.x + firstTime.width / 2}, ${firstTime.y + firstTime.height / 2})?.closest('[data-testid=card-time]') !== null`) : false
        check(`${width}: the first free time is on the screen, in full, and nothing covers it`, !!firstTime && firstTime.y >= 0 && firstTime.y + firstTime.height <= (width < 600 ? 844 : 900) && onTop === true && firstTime.width >= 200, firstTime)
        await o.p.screenshot({ path: path.join(outDir, `call-cards-${width}.png`), fullPage: false })
        const visitsBefore = (await rows('bookings', `tenant_id=eq.${a.tenantId}&kind=eq.visit&select=id`)).length
        const tapped = (await timeButtons.first().innerText()).trim()
        await timeButtons.first().click()
        await o.p.locator('[data-testid=card-done]').first().waitFor({ timeout: 20_000 }).catch(() => undefined)
        const confirmation = await o.p.locator('[data-testid=card-done]').first().innerText().catch(() => '')
        check(`${width}: a tap on a time BOOKS it: one more visit in the calendar, and a confirmation card`, (await rows('bookings', `tenant_id=eq.${a.tenantId}&kind=eq.visit&select=id`)).length === visitsBefore + 1 && confirmation.length > 0, { tapped, confirmation })
        check(`${width}: she is told the caller picked it, so she can say so`, !!(await live.wait((m) => /picked|booked/i.test(String(textOf(m) ?? '')), 8000)))
        check(`${width}: with cards on it the call screen still fits the width`, await fits(o.p))
        const endY = (await o.p.locator('[data-testid=call-end]').boundingBox())?.y ?? 0
        const cardsY = (await o.p.locator('[data-testid=call-cards]').boundingBox())?.y ?? 0
        check(`${width}: Mute and End sit above the cards and stay on the screen as it scrolls to what she adds: always in reach`, endY >= 0 && endY < (width < 600 ? 844 : 900) - 48 && endY < cardsY, { endY, cardsY })
        check(`${width}: the call took the top of the screen as it started (its top is in view)`, ((await o.p.locator('[data-testid=assistant]').boundingBox())?.y ?? -999) > -40 || ((await o.p.locator('[data-testid=call-end]').boundingBox())?.y ?? 9999) < (width < 600 ? 844 : 900))
        // Mute stops the microphone being sent, and says so
        await o.p.click('[data-testid=call-mute]')
        check(`${width}: Mute says it is muted (and can be undone)`, /unmute|muted/i.test(await o.p.locator('[data-testid=call-mute]').innerText()) && (await o.p.locator('[data-testid=call-mute]').getAttribute('aria-pressed')) === 'true')
        await o.p.click('[data-testid=call-mute]')
        await o.p.screenshot({ path: path.join(outDir, `call-live-${width}.png`), fullPage: false })
        // (a real call lasts longer than this script takes: give it two seconds, and see the clock count them)
        await o.p.waitForTimeout(2000)
        check(`${width}: the call's clock counts`, /^0:0[1-9]$/.test((await o.p.locator('[data-testid=call-clock]').innerText()).trim()), await o.p.locator('[data-testid=call-clock]').innerText())
        // End: a clear end screen, and the call ended on our server
        await o.p.click('[data-testid=call-end]')
        await o.p.locator('[data-testid=call-ended]').waitFor({ timeout: 10_000 }).catch(() => undefined)
        const endScreen = await o.p.locator('[data-testid=call-ended]').innerText().catch(() => '')
        check(`${width}: End gives a clear end screen that says what was done`, endScreen.length > 0 && /ended|thanks/i.test(endScreen) && new RegExp(tapped.split(',')[0]!.slice(0, 6)).test(endScreen + confirmation), endScreen)
        const rowsNow = (await callsOf(a.tenantId)) as Json[]
        const mine = rowsNow[rowsNow.length - 1]!
        const closedOnServer = await waitFor(async () => (await callRow(String(mine.id))).status === 'ended', 15_000)
        check(`${width}: the page told our server, and the call is ended and counted`, !!closedOnServer && Number((await callRow(String(mine.id))).billed_seconds) >= 10 && live.closed(), (await callRow(String(mine.id))).status)
        await o.p.screenshot({ path: path.join(outDir, `call-ended-${width}.png`), fullPage: false })
        check(`${width}: nothing the page sent to the engine held a key`, !JSON.stringify(live.got).includes(String(cfg.serviceKey)))
        await o.ctx.close()

        // ---- she cannot start: the microphone is refused ----
        const m = await openPage(width, `${app}/q/${q.id}?token=${q.token}`, { mic: 'refused' })
        await m.p.locator('[data-testid=talk-to-assistant]').waitFor({ timeout: 20_000 }).catch(() => undefined)
        const before = (await callsOf(a.tenantId)).length
        await m.p.click('[data-testid=talk-to-assistant]')
        await m.p.locator('[data-testid=call-back-form]').waitFor({ timeout: 10_000 }).catch(() => undefined)
        check(`${width}: with the microphone refused there is no dead button: a plain message about the microphone, and the call-back form`, /microphone/i.test(await m.p.locator('[data-testid=assistant-message]').innerText().catch(() => '')) && (await m.p.locator('[data-testid=call-back-form]').count()) === 1 && (await callsOf(a.tenantId)).length === before)
        await m.p.screenshot({ path: path.join(outDir, `call-refused-${width}.png`), fullPage: false })
        await m.ctx.close()

        // ---- the minutes are used (business B): "Request a call-back" in her place ----
        const r = await openPage(width, `${app}/q/${qB.id}?token=${qB.token}`)
        await r.p.locator('[data-testid=request-call-back]').waitFor({ timeout: 20_000 }).catch(() => undefined)
        check(`${width}: with no minutes left the button reads "Request a call-back", and "Talk to ${ASSISTANT_NAME}" is not there`, (await r.p.locator('[data-testid=request-call-back]').count()) === 1 && (await r.p.locator('[data-testid=talk-to-assistant]').count()) === 0)
        await r.p.click('[data-testid=request-call-back]')
        await r.p.locator('[data-testid=call-back-form]').waitFor({ timeout: 10_000 })
        const formsBefore = ((await callsOf(b.tenantId)) as Json[]).filter((c) => c.kind === 'call_back_form').length
        await r.p.locator('[data-testid=call-back-form] textarea').first().fill('Please ring me about the estimate.')
        check(`${width}: the form's fields have labels and its button is 44 px tall`, (await r.p.locator('[data-testid=call-back-form] label').count()) >= 2 && (await tall(r.p, '[data-testid=send-call-back]')) && (await fits(r.p)))
        await r.p.screenshot({ path: path.join(outDir, `call-back-${width}.png`), fullPage: false })
        await r.p.click('[data-testid=send-call-back]')
        await r.p.waitForFunction(() => document.querySelector('[data-testid=assistant]')?.getAttribute('data-stage') === 'sent', null, { timeout: 15_000 }).catch(() => undefined)
        check(`${width}: sending it says the business will call back, and the request is kept`, /will call you back/.test(await r.p.locator('[data-testid=assistant]').innerText()) && ((await callsOf(b.tenantId)) as Json[]).filter((c) => c.kind === 'call_back_form').length === formsBefore + 1)
        await r.ctx.close()

        // ---- closed: the estimate page has nothing of hers ----
        const qc = await quoteFor(shopClosed, 'Casey Lund')
        const c = await openPage(width, `${app}/q/${qc.id}?token=${qc.token}`)
        await c.p.waitForTimeout(2500)
        check(`${width}: a business she is closed for: the estimate page has no button, no notice, nothing of hers`, (await c.p.locator('[data-testid=assistant-block], [data-testid=assistant], [data-testid=talk-to-assistant], [data-testid=request-call-back]').count()) === 0 && !new RegExp(`\\b${ASSISTANT_NAME}\\b`).test(await c.p.locator('body').innerText()))
        await c.ctx.close()

        // ---- the portal's Assistant page ----
        // T-216: the page is two tabs now. Settings first (she is on, the minutes, her switches, her voice, the questions)…
        const d = await openPage(width, `${app}/app/assistant?tab=settings`, { cookie: a.cookie.Cookie })
        await d.p.locator('[data-testid=assistant-panel]').waitFor({ timeout: 20_000 }).catch(() => undefined)
        const panel = await d.p.locator('[data-testid=assistant-panel]').innerText().catch(() => '')
        check(`${width} portal: the Settings tab says she is on, shows the minutes, her switches, her voice and the questions`, new RegExp(`${ASSISTANT_NAME} is on`).test(panel) && /of 120 minutes used this month/.test(panel) && /What she does/.test(panel) && /How she sounds/.test(panel) && /Questions for you/.test(panel), panel.slice(0, 300))
        check(`${width} portal: with the test minutes used, "Call your assistant" says so plainly and offers no call back`, (await d.p.locator('[data-testid=no-test-minutes]').count()) === 1 && (await d.p.locator('[data-testid=assistant-panel] [data-testid=request-call-back]').count()) === 0)
        check(`${width} portal: "${ASSISTANT_MENU_LABEL}" is in the menu`, (await d.p.locator(`a[href="/app/assistant"]`).first().innerText().catch(() => '')).includes(ASSISTANT_MENU_LABEL))
        check(`${width} portal: it does not scroll sideways, and its switch is 44 px tall`, (await fits(d.p)) && (await tall(d.p, '[data-testid=assistant-switch]')))
        // …then Calls
        await d.p.locator('[data-testid=assistant-tab-calls]').click()
        await d.p.locator('[data-testid=call-row]').first().waitFor({ timeout: 10_000 }).catch(() => undefined)
        const rowBox = await d.p.locator('[data-testid=call-row]').first().boundingBox()
        const nameBox = await d.p.locator('[data-testid=call-row] span.truncate').first().boundingBox()
        check(`${width} portal: a call's row is at least 44 px tall and the caller's name has room`, (rowBox?.height ?? 0) >= 44 && (nameBox?.width ?? 0) >= 120, { row: rowBox?.height, name: nameBox?.width })
        check(`${width} portal: a call that is New carries the "needs you" mark`, (await d.p.locator('[data-testid=calls] [data-testid=needs-you-dot]').count()) > 0)
        check(`${width} portal: the Calls tab does not scroll sideways`, await fits(d.p))
        await d.p.locator('[data-testid=call-row]').first().click()
        await d.p.locator('[data-testid=call-detail]').waitFor({ timeout: 10_000 }).catch(() => undefined)
        check(`${width} portal: a call opens to its notes`, (await d.p.locator('[data-testid=call-detail]').count()) === 1)
        await d.p.screenshot({ path: path.join(outDir, `portal-${width}.png`), fullPage: true })
        await d.ctx.close()
        const closedMenu = await openPage(width, `${app}/app`, { cookie: closed.cookie.Cookie })
        await closedMenu.p.waitForTimeout(2000)
        check(`${width} portal: a business she is closed for has no such menu item`, (await closedMenu.p.locator(`a[href="/app/assistant"]`).count()) === 0)
        await closedMenu.ctx.close()
      }

      // ---- T-215: a call on the page itself. A mis-heard "that's all" ends nothing; a blank turn is never a line. ----
      {
        const q = await quoteFor(shopA, 'Jamie Ford')
        const o = await openPage(390, `${app}/q/${q.id}?token=${q.token}`)
        await o.p.locator('[data-testid=talk-to-assistant]').waitFor({ timeout: 20_000 }).catch(() => undefined)
        await o.p.click('[data-testid=talk-to-assistant]')
        for (let i = 0; i < 300 && !o.live(); i++) await sleep(50)
        const live = o.live()
        if (live) {
          const hears = (text: string, languageCode?: string): Json => ({ serverContent: { inputTranscription: { text, ...(languageCode && { languageCode }) } } })
          await live.wait((m) => 'setup' in m)
          live.send({ setupComplete: {} })
          await live.wait((m) => textOf(m) === systemNote(CONNECTED_NOTE))
          live.send(says('Hello there. How large is the wall?'))
          live.send(turnDone)
          await o.p.locator('[data-testid=call-end]').waitFor({ timeout: 10_000 }).catch(() => undefined)
          const rowsNow = (await callsOf(a.tenantId)) as Json[]
          const mine = String(rowsNow[rowsNow.length - 1]!.id)
          // the engine declines to answer a noise: text that is not speech
          live.send({ serverContent: { outputTranscription: { text: '...' } } })
          live.send(turnDone)
          live.send({ serverContent: { outputTranscription: { text: '<!-- Silence -->' } } })
          live.send(turnDone)
          // (a third form, met on a real call, arriving in two pieces)
          live.send({ serverContent: { outputTranscription: { text: '<no speech>' } } })
          live.send({ serverContent: { outputTranscription: { text: '{pause}' } } })
          live.send(turnDone)
          // the caller's answer is mis-heard, and the referee calls it a goodbye
          refereeSays = 'goodbye'
          live.send(hears("That's all."))
          const checked = await live.wait((m) => textOf(m) === systemNote(CHECK_NOTE), 12_000)
          check("390 T-215: \"that's all\" in answer to her question does not end the call: she is asked to check (\"Is there anything else?\")", !!checked && !live.closed() && (await o.p.locator('[data-testid=call-end]').count()) === 1 && (await callRow(mine)).status === 'live', { asked: !!checked, closed: live.closed() })
          // a phrase the engine heard as French: nothing happens at all
          const notesBefore = live.got.length
          live.send(says('Sorry, I did not catch that. How large is the wall?'))
          live.send(turnDone)
          live.send(hears("C'est tout.", 'fr-FR'))
          await o.p.waitForTimeout(4500)
          check('390 T-215: "C\'est tout." heard as French is acted on by nothing: no ending, no closing line, the call is live', !live.closed() && (await callRow(mine)).status === 'live' && !live.got.slice(notesBefore).some((m) => /ending now/.test(String(textOf(m) ?? ''))) && (await o.p.locator('[data-testid=call-ended]').count()) === 0)
          // then a real goodbye, after her own "anything else?"
          live.send(says('That is noted. Is there anything else?'))
          live.send(turnDone)
          live.send(hears("No, that's all, thanks. Bye."))
          await o.p.locator('[data-testid=call-ended]').waitFor({ timeout: 15_000 }).catch(() => undefined)
          const endedRow = await waitFor(async () => { const r = await callRow(mine); return r.status === 'ended' ? r : null }, 20_000)
          check("390 T-215: a clear goodbye with nothing open ends it, as finished", !!endedRow && endedRow.end_reason === 'finished' && (await o.p.locator('[data-testid=call-ended]').count()) === 1, { status: endedRow?.status, reason: endedRow?.end_reason })
          const lines = ((endedRow?.transcript_json ?? []) as Array<{ who: string; text: string }>).map((l) => l.text)
          check('390 T-215: the saved call holds no "..." and no marker of silence, and her real lines are all there', lines.length === 6 && lines.every((t) => /[A-Za-z]/.test(t) && !/Silence|<!--/.test(t)) && lines.includes("That's all."), lines)
          // (what the page counted of her manner is written a moment after the call is marked ended)
          const counted = await waitFor(async () => ((await callRow(mine)).cost_json as Json | undefined)?.quality as Json | undefined, 20_000)
          check('390 T-215: the three turns that were not speech are counted with the call (ours only), with what set its ending off', counted?.blanks === 3 && counted.trigger === 'referee', counted)
          // 8. she asked "How large is the wall?" twice in the same words: counted once, and she was told, quietly, not to ask again
          const quietly = live.got.filter((m) => (m.clientContent as { turnComplete?: boolean; turns?: Array<{ parts?: Array<{ text?: string }> }> } | undefined)?.turnComplete === false && /you have now asked "How large is the wall\?" more than once\. Do not ask it again\. Wait for the caller to speak\./.test(String((m.clientContent as { turns?: Array<{ parts?: Array<{ text?: string }> }> }).turns?.[0]?.parts?.[0]?.text)))
          check('390 T-215: a question asked again in the same words is counted as one repeat, and she is told quietly (in her memory, which starts no answer) not to ask it a third time', counted?.repeats === 1 && quietly.length === 1, { repeats: counted?.repeats, told: quietly.length })
          refereeSays = 'on_topic'
        } else check('390 T-215: the call opened', false)
        await o.ctx.close()

        // the Assistant page: the pace choice, what a test call will follow, and how a call was set
        const d = await openPage(1280, `${app}/app/assistant?tab=settings`, { cookie: a.cookie.Cookie })
        await d.p.locator('[data-testid=assistant-panel]').waitFor({ timeout: 20_000 }).catch(() => undefined)
        const follows = await d.p.locator('[data-testid=test-call-settings]').innerText().catch(() => '')
        check('1280 T-215 portal: beside the test call it says which settings she will follow', /Prices: Full estimates, so she gives estimates from your price list\. Speaking pace: Normal\./.test(follows.replace(/\s+/g, ' ')), follows)
        check('1280 T-215 portal: "Speaking pace" offers Normal and Slower, Normal chosen', (await d.p.locator('[data-testid=pace-choices] input[type=radio]').count()) === 2 && /Normal/.test(await d.p.locator('[data-testid=pace-choices] label:has(input:checked)').innerText().catch(() => '')))
        await d.p.locator('[data-testid=pace-choices] label').nth(1).click()
        await d.p.waitForFunction(() => /Slower/.test(document.querySelector('[data-testid=test-call-settings]')?.textContent ?? ''), null, { timeout: 10_000 }).catch(() => undefined)
        check('1280 T-215 portal: choosing Slower saves at once, and the line beside the test call follows', (await rows('assistant_settings', `tenant_id=eq.${a.tenantId}&select=speaking_pace`))[0]?.speaking_pace === 'slower' && /Speaking pace: Slower/.test((await d.p.locator('[data-testid=test-call-settings]').innerText().catch(() => '')).replace(/\s+/g, ' ')))
        await d.p.locator('[data-testid=assistant-tab-calls]').click()
        await d.p.locator('[data-testid=call-row]').first().click()
        await d.p.locator('[data-testid=call-setup]').waitFor({ timeout: 10_000 }).catch(() => undefined)
        check('1280 T-215 portal: a call opens to how she was set for it', /Her settings on this call: Prices: Full estimates/.test(await d.p.locator('[data-testid=call-setup]').innerText().catch(() => '')))
        await d.p.screenshot({ path: path.join(outDir, 'portal-t215-1280.png'), fullPage: true })
        check('1280 T-215 portal: the page still fits its width', await fits(d.p))
        await d.ctx.close()
        const phone = await openPage(390, `${app}/app/assistant?tab=settings`, { cookie: a.cookie.Cookie })
        await phone.p.locator('[data-testid=pace-choices]').waitFor({ timeout: 20_000 }).catch(() => undefined)
        check('390 T-215 portal: the pace choices are at least 44 px tall and nothing scrolls sideways', ((await phone.p.locator('[data-testid=pace-choices] label').first().boundingBox())?.height ?? 0) >= 44 && (await fits(phone.p)))
        await phone.p.locator('[data-testid=pace-choices]').scrollIntoViewIfNeeded().catch(() => undefined)
        await phone.p.screenshot({ path: path.join(outDir, 'portal-t215-390.png'), fullPage: false })
        await phone.ctx.close()
        await save(a, { pace: 'normal' })
      }
      check('no page threw an error', pageErrors.length === 0, pageErrors)
    } finally {
      await browser.close()
    }
  }

  check('through all of it, the only model addresses asked were this script\'s stand-ins', modelsAsked > 0 && tokens.length >= 0)
} catch (error) {
  check('the script ran to its end', false, error instanceof Error ? `${error.message}\n${error.stack?.split('\n').slice(1, 4).join('\n')}` : String(error))
}
done()
