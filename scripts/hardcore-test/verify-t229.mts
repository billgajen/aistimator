// T-229 check: Murph answers phone calls. Everything outside this machine is stood in for on port 8812: Twilio's REST
// API (numbers, calls), the Gemini Live socket the worker opens (a WebSocket), the Live token and helper models
// (ASSISTANT_AI_BASE_URL), Postmark, Expo and Upstash. No number is bought, no call is made, no model is asked.
// Twilio's side of a call is played by this script: signed webhooks to the web app, and the Media Stream to the worker.
// Run (local stack up: supabase; the runner starts the web app and the worker with the set's settings):
//   pnpm check:quick --only t229 --sets t229
//
//   A  a UK business sees "coming next" and no number; a US business without a plan is offered none
//   B  "Get my Murph number": a local number in the business's area code, bought once, kept
//   C  the options: which way each call goes (Murph, ring first, opening hours), the loop guard, Murph off
//   D  "Test it": the caller's number arrives (ok), or arrives as the business's own (hidden)
//   E  a call on the stream: the opening, a booking by phone, the call on the list with the caller's number
//   F  a hidden caller number: she is told to ask for it, and what she takes is kept
//   G  the caller hangs up mid-booking: the booking that was running is whole, the one queued never happens
//   H  silence: she asks once, then the call ends
//   I  the minutes run out: before the call (the short line and the reason) and as the stream opens (redirected)
//   J  the number is released when the plan ends; K screenshots (T229_SCREENS=<dir>)
import nodeHttp from 'node:http'
import { createHmac } from 'node:crypto'
import { h, finish } from './t201/harness.mts'
import { http, sessionCookieHeader, shortId } from './lib.mjs'
import { defaultAvailability } from '../../apps/web/src/lib/calendar/availability'
import { browserDeps } from './browser.mjs'
import { acceptSocket, type Peer } from './t229/ws.mts'

const { app, cfg, sb, check, section, rows, patch } = h
const PORT = 8812
/** What Twilio signs against: the set's TWILIO_WEBHOOK_BASE_URL (scripts/checks/manifest.mjs) */
const BASE = 'http://localhost:3000'
const AUTH_TOKEN = 'local-twilio-t229'
const WORKER = 'ws://127.0.0.1:8787/phone/stream'
const US = 'tnt_t229phoneus0000000000a'
const UK = 'tnt_t229phoneuk0000000000a'
const FREE = 'tnt_t229phonefree00000000a'
const MURPH = '+14155550100'
const OWN = '+14155550177'
const MOBILE = '+14155550142'
const CALLER = '+12125550123'
const NY = 'America/New_York'
const admin = { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
type Json = Record<string, unknown>

// ---------------------------------------------------------------------------
// The stand-in
// ---------------------------------------------------------------------------
interface TwilioAsk { method: string; path: string; form: Record<string, string>; auth: string }
const twilio: TwilioAsk[] = []
const tokens: Array<{ instruction: string; tools: string[] }> = []
const mails: Array<{ To: string; Subject: string; TextBody?: string; HtmlBody?: string; Tag?: string }> = []
let nextNumber = 0
interface Live { peer: Peer; got: Json[]; wait: (test: (m: Json) => boolean, ms?: number) => Promise<Json | null>; send: (m: Json) => void }
const lives: Live[] = []
const redis = new Map<string, string>()
/** G: the rate-limit store answers slowly, so a tool that has started is surely still running when the caller hangs up (the limiter gives up after 500 ms and lets it through) */
let slowStore = false

/** 100 ms of her voice: a 24 kHz tone, 16-bit PCM, base64 */
const herAudio = (() => {
  const pcm = new Int16Array(2400)
  for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(8000 * Math.sin((2 * Math.PI * 300 * i) / 24000))
  return Buffer.from(pcm.buffer).toString('base64')
})()
const herLine = (text: string) => ({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: herAudio } }] }, outputTranscription: { text } } })

const standIn = nodeHttp.createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', (c: Buffer) => chunks.push(c))
  req.on('end', () => {
    const raw = Buffer.concat(chunks).toString('utf8')
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`)
    const send = (status: number, json: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(json))
    }
    if (url.pathname.startsWith('/twilio/')) {
      const form = Object.fromEntries(new URLSearchParams(raw)) as Record<string, string>
      const path = url.pathname.replace(/^\/twilio\/2010-04-01\/Accounts\/[^/]+/, '')
      twilio.push({ method: req.method ?? 'GET', path: `${path}${url.search}`, form, auth: req.headers.authorization ?? '' })
      if (path.startsWith('/AvailablePhoneNumbers/')) {
        const area = url.searchParams.get('AreaCode')
        // the business's own area code has numbers; asked for none, the country has others
        const numbers = area === '415' || area === null ? [`+1${area ?? '646'}555010${nextNumber}`, `+1${area ?? '646'}555019${nextNumber}`] : []
        return send(200, { available_phone_numbers: numbers.map((phone_number) => ({ phone_number })) })
      }
      // T-230: the numbers we already hold: none here, so a number is bought (the pool is verify-t230's)
      if (path.startsWith('/IncomingPhoneNumbers.json') && req.method === 'GET') return send(200, { incoming_phone_numbers: [] })
      if (path === '/IncomingPhoneNumbers.json' && req.method === 'POST') return send(201, { sid: `PN${shortId()}${shortId()}`, phone_number: form.PhoneNumber })
      if (path.startsWith('/IncomingPhoneNumbers/') && req.method === 'DELETE') return send(204, {})
      if (path === '/Calls.json' && req.method === 'POST') return send(201, { sid: `CA${shortId()}${shortId()}` })
      if (path.startsWith('/Calls/') && req.method === 'POST') return send(200, { sid: path.slice(7, -5) })
      return send(404, {})
    }
    let body: unknown = null
    try { body = JSON.parse(raw || 'null') } catch { body = null }
    if (url.pathname.startsWith('/ai/auth_tokens')) {
      const setup = (body as { bidiGenerateContentSetup?: { systemInstruction?: { parts?: Array<{ text?: string }> }; tools?: Array<{ functionDeclarations?: Array<{ name: string }> }> } } | null)?.bidiGenerateContentSetup
      tokens.push({ instruction: setup?.systemInstruction?.parts?.[0]?.text ?? '', tools: (setup?.tools?.[0]?.functionDeclarations ?? []).map((t) => t.name) })
      return send(200, { name: `auth_tokens/stand-in-${tokens.length}` })
    }
    if (url.pathname.startsWith('/ai/call_notes')) return send(200, { candidates: [{ content: { parts: [{ text: JSON.stringify({ wanted: 'A visit to measure.', jobDetails: [], prices: [], done: [], promised: [], couldNotAnswer: [], complaints: [], nextStep: 'Nothing to do.' }) }] } }] })
    if (url.pathname.startsWith('/ai/call_referee')) return send(200, { candidates: [{ content: { parts: [{ text: 'on_topic' }] } }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 1 } })
    if (url.pathname.startsWith('/ai/')) return send(200, { candidates: [{ content: { parts: [{ text: '{}' }] } }] })
    if (url.pathname.startsWith('/postmark')) {
      mails.push(body as (typeof mails)[number])
      return send(200, { ErrorCode: 0, Message: 'OK', MessageID: `m-${shortId()}` })
    }
    if (url.pathname.endsWith('/getReceipts')) return send(200, { data: {} })
    if (url.pathname.startsWith('/push')) return send(200, { data: (Array.isArray(body) ? body : []).map(() => ({ status: 'ok', id: `t-${shortId()}` })) })
    if (url.pathname.startsWith('/upstash') && slowStore) {
      setTimeout(() => send(500, { error: 'slow' }), 1500)
      return
    }
    if (url.pathname.startsWith('/upstash')) {
      const one = ([name, key, ...rest]: unknown[]): unknown => {
        const k = String(key)
        if (String(name).toUpperCase() === 'INCR') { const n = Number(redis.get(k) ?? 0) + 1; redis.set(k, String(n)); return n }
        if (String(name).toUpperCase() === 'GET') return redis.get(k) ?? null
        if (String(name).toUpperCase() === 'SET') { redis.set(k, String(rest[0])); return 'OK' }
        return 1
      }
      if (!Array.isArray(body)) return send(400, { error: 'ERR' })
      return Array.isArray(body[0]) ? send(200, (body as unknown[][]).map((c) => ({ result: one(c) }))) : send(200, { result: one(body) })
    }
    send(404, {})
  })
})
// The Live API: the worker opens it with the token in the address. It answers the setup, greets on "connected",
// and is then driven by the script.
standIn.on('upgrade', (req, socket) => {
  if (!(req.url ?? '').startsWith('/live')) return socket.destroy()
  const got: Json[] = []
  let live: Live
  const peer = acceptSocket(req, socket, {
    onMessage: (text) => {
      const m = JSON.parse(text) as Json
      got.push(m)
      if (m.setup) peer.send(JSON.stringify({ setupComplete: {} }))
      const note = (m.realtimeInput as { text?: string } | undefined)?.text ?? ''
      if (note.includes('the call has connected')) {
        live.send(herLine('Hello, thanks for calling. I am the AI assistant, and calls are transcribed. How can I help?'))
        live.send({ serverContent: { turnComplete: true } })
      }
    },
  })
  live = {
    peer,
    got,
    send: (m) => peer.send(JSON.stringify(m)),
    wait: async (test, ms = 15_000) => {
      const until = Date.now() + ms
      let seen = 0
      while (Date.now() < until) {
        for (; seen < got.length; seen++) if (test(got[seen]!)) return got[seen]!
        await sleep(20)
      }
      return null
    },
  }
  lives.push(live)
})
await new Promise<void>((resolve, reject) => standIn.once('error', reject).listen(PORT, '127.0.0.1', resolve))

async function waitFor<T>(read: () => T | undefined | null | false | Promise<T | undefined | null | false>, ms = 20_000): Promise<T | null> {
  const until = Date.now() + ms
  for (;;) {
    const value = await read()
    if (value) return value
    if (Date.now() > until) return null
    await sleep(250)
  }
}
function done(): never {
  standIn.close()
  process.exit(finish())
}

// ---------------------------------------------------------------------------
// Twilio's side: signed webhooks, and the Media Stream
// ---------------------------------------------------------------------------
const sign = (fullUrl: string, form: Record<string, string>) => createHmac('sha1', AUTH_TOKEN).update(fullUrl + Object.keys(form).sort().map((k) => k + form[k]).join('')).digest('base64')
async function webhook(path: string, form: Record<string, string>, signature: 'good' | 'bad' | 'none' = 'good') {
  const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' }
  if (signature !== 'none') headers['X-Twilio-Signature'] = signature === 'good' ? sign(`${BASE}${path}`, form) : 'not-a-signature'
  const res = await fetch(`${app}${path}`, { method: 'POST', headers, body: new URLSearchParams(form).toString() })
  return { status: res.status, text: await res.text() }
}
let sids = 0
const callSid = () => `CA${shortId()}${String(++sids).padStart(4, '0')}`
const voice = (from: string, to = MURPH, sid = callSid()) => webhook('/api/phone/voice', { CallSid: sid, From: from, To: to, Direction: 'inbound' })
const unescape = (s: string) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
const ticketOf = (twiml: string) => unescape(/<Parameter name="ticket" value="([^"]+)"\/>/.exec(twiml)?.[1] ?? '')
const streams = (twiml: string) => twiml.includes('<Connect><Stream url="ws://127.0.0.1:8787/phone/stream">')

interface Line { ws: WebSocket; media: number; closed: () => boolean; frames: (n: number, loud: boolean) => Promise<void>; stop: () => void }
const SILENT = Buffer.alloc(160, 0xff).toString('base64')
const LOUD = Buffer.from(Array.from({ length: 160 }, (_, i) => (i % 2 ? 0x10 : 0x90))).toString('base64')
async function openStream(ticket: string, sid: string): Promise<Line> {
  const ws = new WebSocket(WORKER)
  let media = 0
  let isClosed = false
  ws.addEventListener('message', (event) => {
    const m = JSON.parse(String(event.data)) as { event?: string }
    if (m.event === 'media') media++
  })
  ws.addEventListener('close', () => { isClosed = true })
  await new Promise<void>((resolve, reject) => { ws.addEventListener('open', () => resolve()); ws.addEventListener('error', () => reject(new Error('the worker stream did not open'))) })
  const streamSid = `MZ${shortId()}`
  ws.send(JSON.stringify({ event: 'connected', protocol: 'Call', version: '1.0.0' }))
  ws.send(JSON.stringify({ event: 'start', sequenceNumber: '1', start: { streamSid, callSid: sid, tracks: ['inbound'], customParameters: { ticket }, mediaFormat: { encoding: 'audio/x-mulaw', sampleRate: 8000, channels: 1 } }, streamSid }))
  const line: Line = {
    ws,
    get media() { return media },
    closed: () => isClosed,
    frames: async (n, loud) => {
      for (let i = 0; i < n && !isClosed; i++) {
        ws.send(JSON.stringify({ event: 'media', streamSid, media: { track: 'inbound', payload: loud ? LOUD : SILENT } }))
        await sleep(20)
      }
    },
    stop: () => {
      if (isClosed) return
      ws.send(JSON.stringify({ event: 'stop', streamSid }))
      ws.close()
    },
  }
  return line
}
/** A call from `from` that Murph answers: the webhook, the stream, and the Live socket the worker opened for it */
async function murphCall(from: string) {
  const sid = callSid()
  const answer = await voice(from, MURPH, sid)
  const ticket = ticketOf(answer.text)
  const before = lives.length
  const line = await openStream(ticket, sid)
  const live = await waitFor(() => lives[before] ?? null, 20_000)
  if (!live) throw new Error(`the worker did not open the engine (answer: ${answer.text.slice(0, 200)})`)
  await live.wait((m) => JSON.stringify(m).includes('the call has connected'))
  const call = await waitFor(async () => (await rows('assistant_calls', `tenant_id=eq.${US}&placed_on=eq.phone&status=eq.live&select=*&order=started_at.desc&limit=1`))[0] ?? null)
  return { sid, line, live, call: call!, answer }
}
let toolIds = 0
async function herTool(live: Live, name: string, args: Json) {
  const id = `fc-${++toolIds}`
  live.send({ toolCall: { functionCalls: [{ id, name, args }] } })
  const response = await live.wait((m) => JSON.stringify(m).includes(`"id":"${id}"`) && 'toolResponse' in m, 30_000)
  return (response?.toolResponse as { functionResponses?: Array<{ response?: Json }> } | undefined)?.functionResponses?.[0]?.response ?? null
}
const slotsIn = (response: unknown) => JSON.stringify(response ?? {}).match(/\d{12,14}-\d{12,14}/g) ?? []
const callRow = async (id: string) => (await rows('assistant_calls', `id=eq.${id}&select=*`))[0] ?? {}
const ended = (id: string, ms = 30_000) => waitFor(async () => { const r = await callRow(id); return r.status === 'ended' ? r : null }, ms)

// ---------------------------------------------------------------------------
// The businesses: the ids the web app was started with (ASSISTANT_OPEN, CALENDAR_OPEN)
// ---------------------------------------------------------------------------
async function openBusiness(label: string, tenantId: string, region: 'US' | 'GB') {
  await http('DELETE', `${cfg.supabaseUrl}/rest/v1/tenants?id=eq.${tenantId}`, { headers: admin })
  const id = shortId()
  const email = `owner+t229-${label}-${id}@hardcore.test`
  const password = `Hardcore-${id}-Aa1!`
  const name = `Harlow ${label} ${id}`
  const user = await sb.createUser(email, password, name)
  await sb.insert('tenants', { id: tenantId, name, slug: `t229-${label}-${id}` })
  const made = (await rows('user_profiles', `id=eq.${user.id}&select=tenant_id`))[0]?.tenant_id as string | undefined
  if (made) {
    h.expectOk('profile', await patch('user_profiles', `id=eq.${user.id}`, { tenant_id: tenantId }))
    await http('DELETE', `${cfg.supabaseUrl}/rest/v1/tenants?id=eq.${made}`, { headers: admin })
  } else await sb.insert('user_profiles', { id: user.id, tenant_id: tenantId, role: 'owner', display_name: 'Owner' })
  const session = await sb.signIn(email, password)
  const cookie = { Cookie: sessionCookieHeader(cfg, session) }
  h.expectOk(`${label} region`, await http('PUT', `${app}/api/tenant`, { headers: cookie, body: { region, currency: region === 'US' ? 'USD' : 'GBP', taxEnabled: false, taxRate: 0, serviceAreaMode: 'none', serviceAreaValues: [] } }))
  h.expectOk(`${label} on`, await http('PUT', `${app}/api/assistant`, { headers: cookie, body: { setupDone: true, enabled: true } }))
  return { cookie, tenantId, email, name }
}
const us = await openBusiness('us', US, 'US')
const uk = await openBusiness('uk', UK, 'GB')
const free = await openBusiness('free', FREE, 'US')
await patch('tenants', `id=eq.${US}`, { business_phone: '(415) 555-0177', time_zone: NY })
await sb.insert('subscriptions', { tenant_id: US, plan_id: 'plan_us_starter', status: 'active', stripe_customer_id: null, stripe_subscription_id: null })
await sb.insert('subscriptions', { tenant_id: UK, plan_id: 'plan_gb_starter', status: 'active', stripe_customer_id: null, stripe_subscription_id: null }).catch(() => undefined)
const phone = (biz: { cookie: { Cookie: string } }, method = 'GET', body?: Json) => http(method, `${app}/api/assistant/phone`, { headers: biz.cookie, ...(body && { body }) })
const allDay = defaultAvailability().week.map(() => ({ open: true, start: 0, end: 24 * 60 }))
const availability = (week: unknown) => http('PUT', `${app}/api/calendar/availability`, { headers: us.cookie, body: { availability: { ...defaultAvailability(), week, notice: '2h', window: 'one_hour', gapMinutes: 0, horizonWeeks: 2, visitsBookable: true, visitMinutes: 60 }, timeZone: NY } })
h.expectOk('availability', await availability(allDay))

try {
  // -------------------------------------------------------------------------
  section('A. Who is offered a number')
  {
    const before = twilio.length
    const ukView = await phone(uk)
    check('a UK business is told phone calls are coming next: no number is offered', ukView.status === 200 && ukView.json?.offer === 'not_country' && ukView.json?.line === null, ukView.json)
    const ukTry = await phone(uk, 'POST', { action: 'get_number' })
    check('and asking for one anyway is refused, with nothing asked of Twilio', ukTry.status === 403 && twilio.length === before, { status: ukTry.status, asked: twilio.slice(before) })
    const freeView = await phone(free)
    // T-230: a business on the free plan is offered a trial number (taken and released in verify-t230)
    check('a US business without Starter or Pro is offered a trial number', freeView.json?.offer === 'offered' && freeView.json?.trial === true, freeView.json)
  }

  // -------------------------------------------------------------------------
  section('B. "Get my Murph number"')
  {
    const view = await phone(us)
    check('a US business on Starter is offered a number', view.json?.offer === 'offered' && view.json?.line === null && view.json?.country === 'US', view.json)
    const got = await phone(us, 'POST', { action: 'get_number' })
    const search = twilio.find((t) => t.path.startsWith('/AvailablePhoneNumbers/US/Local.json'))
    const buy = twilio.find((t) => t.path === '/IncomingPhoneNumbers.json')
    check('it searches in the business\'s own area code first (415, from its phone number)', !!search && search.path.includes('AreaCode=415'), search?.path)
    check('and buys the first one, pointing its calls at our voice webhook', buy?.form.PhoneNumber === MURPH && buy.form.VoiceUrl === `${BASE}/api/phone/voice` && buy.form.VoiceMethod === 'POST', buy?.form)
    check('every Twilio request carries the account\'s credentials (Basic)', twilio.every((t) => t.auth.startsWith('Basic ')))
    const line = (await rows('phone_lines', `tenant_id=eq.${US}&select=*`))[0] ?? {}
    check('the number is kept for the business: active, "Calls I don\'t answer", forwarding from its own number', got.status === 200 && line.number === MURPH && line.status === 'active' && line.mode === 'unanswered' && line.own_number === OWN && typeof line.provider_sid === 'string', line)
    check('the page shows it, written for reading', got.json?.line?.number === MURPH && got.json?.line?.display === '+1 415 555 0100', got.json?.line)
    const again = await phone(us, 'POST', { action: 'get_number' })
    check('one number a business: asking again buys nothing', again.status === 409 && twilio.filter((t) => t.path === '/IncomingPhoneNumbers.json').length === 1, again.status)
  }

  // -------------------------------------------------------------------------
  section('C. Which way a call goes')
  {
    const unsigned = await voice(CALLER).then(() => webhook('/api/phone/voice', { CallSid: callSid(), From: CALLER, To: MURPH }, 'none'))
    const forged = await webhook('/api/phone/voice', { CallSid: callSid(), From: CALLER, To: MURPH }, 'bad')
    check('a request not signed by Twilio is not answered: 404', unsigned.status === 404 && forged.status === 404, [unsigned.status, forged.status])
    const set = (body: Json) => phone(us, 'PUT', body)
    for (const mode of ['unanswered', 'all']) {
      await set({ mode })
      const a = await voice(CALLER)
      check(`"${mode}": Murph answers on the stream, with a signed ticket`, a.status === 200 && streams(a.text) && ticketOf(a.text).length > 20, a.text.slice(0, 300))
    }
    check('"Only after hours" needs the phone to ring: one that forwards to Murph is refused', (await set({ mode: 'after_hours', ringPhone: OWN })).json?.field === 'ringPhone')
    check('so is the Murph number itself', (await set({ ringPhone: MURPH })).json?.field === 'ringPhone')
    check('a phone that is not a US or Canadian number is refused', (await set({ ringPhone: '+44 20 7946 0000' })).json?.field === 'ringPhone')
    check('an unknown option is refused', (await set({ mode: 'sometimes' })).status === 400)
    const saved = await set({ mode: 'after_hours', ringPhone: '(415) 555-0142' })
    check('a mobile is taken, written as one number', saved.status === 200 && saved.json?.line?.ringPhone === MOBILE && saved.json?.line?.rules?.takes?.includes('after_hours'), saved.json?.line)
    let a = await voice(CALLER)
    check('"Only after hours", in opening hours: the business\'s phone rings first, showing the caller\'s number', a.text.includes(`<Dial timeout="18" answerOnBridge="true" action="${BASE}/api/phone/after-dial" method="POST" callerId="${CALLER}"><Number>${MOBILE}</Number></Dial>`), a.text)
    const noAnswer = await webhook('/api/phone/after-dial', { CallSid: callSid(), From: CALLER, To: MURPH, DialCallStatus: 'no-answer' })
    check('not answered: Murph takes it, and the phone is not rung again', streams(noAnswer.text) && !noAnswer.text.includes('<Dial'), noAnswer.text.slice(0, 200))
    const answered = await webhook('/api/phone/after-dial', { CallSid: callSid(), From: CALLER, To: MURPH, DialCallStatus: 'completed' })
    check('answered: the call was the business\'s, and it ends with theirs', answered.text.includes('<Hangup/>') && !streams(answered.text))
    // closed now: open one hour a day, three hours from now in New York
    const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: NY, hour: 'numeric', hourCycle: 'h23' }).format(new Date()))
    const start = ((hour + 3) % 22) * 60
    h.expectOk('closed hours', await availability(defaultAvailability().week.map(() => ({ open: true, start, end: start + 60 }))))
    a = await voice(CALLER)
    check('"Only after hours", outside opening hours: Murph answers straight away', streams(a.text) && !a.text.includes('<Dial'), a.text.slice(0, 200))
    h.expectOk('open hours', await availability(allDay))
    await set({ mode: 'ring_first' })
    a = await voice(CALLER)
    check('"Ring my phone first, then Murph": the phone rings first, whatever the hour', a.text.includes(`<Number>${MOBILE}</Number>`))
    await set({ mode: 'murph_first' })
    check('"Murph answers straight away": the stream at once', streams((await voice(CALLER)).text))
    await set({ mode: 'unanswered' })
    h.expectOk('off', await http('PUT', `${app}/api/assistant`, { headers: us.cookie, body: { enabled: false } }))
    a = await voice(CALLER)
    check('Murph switched off: a short line, and the call ends', a.text.includes('<Say') && a.text.includes('<Hangup/>') && !streams(a.text), a.text)
    h.expectOk('on', await http('PUT', `${app}/api/assistant`, { headers: us.cookie, body: { enabled: true } }))
    const stranger = await voice(CALLER, '+14155559999')
    check('a number that is nobody\'s: the same short line', stranger.text.includes('<Hangup/>') && !streams(stranger.text))
  }

  // -------------------------------------------------------------------------
  section('D. "Test it"')
  {
    redis.clear() // "Test it" is limited to a few a minute: each press here starts from no count
    const before = twilio.length
    const started = await phone(us, 'POST', { action: 'test' })
    const placed = twilio.slice(before).find((t) => t.path === '/Calls.json')
    check('it calls the business\'s own number FROM the Murph number', started.status === 200 && placed?.form.From === MURPH && placed.form.To === OWN, placed?.form)
    check('the page waits for the result', started.json?.line?.test?.result === 'waiting', started.json?.line?.test)
    const leg = await webhook(new URL(placed!.form.Url!).pathname + new URL(placed!.form.Url!).search, { CallSid: 'CAleg', From: MURPH, To: OWN })
    check('our own leg waits, then hangs up', leg.text.includes('<Pause') && leg.text.includes('<Hangup/>'), leg.text)
    // the business's phone forwards it to Murph: the caller's number (ours) comes through
    const forwarded = await voice(MURPH)
    check('forwarded with the caller\'s number: she is told it works, and no call is opened', forwarded.text.includes('test call') && !streams(forwarded.text), forwarded.text)
    const ok = await phone(us)
    check('"Forwarding works"', ok.json?.line?.test?.result === 'ok', ok.json?.line?.test)
    redis.clear()
    await phone(us, 'POST', { action: 'test' })
    await voice(OWN)
    const hidden = await phone(us)
    check('forwarded showing the business\'s own number: "Your phone is hiding the caller\'s number"', hidden.json?.line?.test?.result === 'hidden', hidden.json?.line?.test)
    redis.clear()
    await phone(us, 'POST', { action: 'test' })
    const third = twilio.filter((t) => t.path === '/Calls.json').at(-1)!
    await webhook(new URL(third.form.StatusCallback!).pathname + new URL(third.form.StatusCallback!).search, { CallSid: 'CAleg3', From: MURPH, To: OWN, CallStatus: 'completed' })
    check('the test call ended without reaching Murph: "did not reach"', (await phone(us)).json?.line?.test?.result === 'not_reached')
    // the screenshot shows the hidden result: put it back
    redis.clear()
    await phone(us, 'POST', { action: 'test' })
    await voice(OWN)
  }

  // -------------------------------------------------------------------------
  section('E. A call on the phone: the opening, a booking, the list')
  let bookedCallId = ''
  {
    const minutesBefore = (await http('GET', `${app}/api/assistant`, { headers: us.cookie })).json?.minutes?.usedSeconds as number | undefined
    const tokensBefore = tokens.length
    const c = await murphCall(CALLER)
    const instruction = tokens[tokensBefore]?.instruction ?? ''
    check('the worker opened the call through the web app, and the engine with its token', !!c.call.id && c.live.got.some((m) => 'setup' in m))
    check('her opening line on the phone: she is the business\'s AI assistant, and calls are transcribed for it', instruction.includes("AI assistant, that calls are transcribed for"), instruction.slice(0, 400))
    check('she knows it is a phone call with the caller\'s number: never asks for one', instruction.includes('This is a phone call.') && instruction.includes('never ask for a phone number') && !instruction.includes(CALLER))
    check('the row: a phone call, from the caller\'s number', c.call.placed_on === 'phone' && (c.call.contact_json as Json | null)?.phone === CALLER, { placed: c.call.placed_on, contact: c.call.contact_json })
    await c.line.frames(30, true)
    await c.line.frames(30, false)
    check('her voice reaches the caller (μ-law frames on the stream)', (await waitFor(() => c.line.media > 0, 5_000)) !== null, c.line.media)
    const named = await herTool(c.live, 'update_contact', { field: 'name', value: 'Jordan Pike' })
    const times = await herTool(c.live, 'get_free_times', { kind: 'visit', why: 'caller_asked' })
    const slots = slotsIn(times)
    check('she takes their name, and finds free times', !!named && slots.length > 1, { named, times: JSON.stringify(times).slice(0, 300) })
    const booked = await herTool(c.live, 'book_time', { slot: slots[0], kind: 'visit' })
    c.live.send(herLine('You are booked in. Goodbye.'))
    c.live.send({ serverContent: { turnComplete: true } })
    await sleep(500)
    c.line.stop()
    const row = await ended(c.call.id as string)
    bookedCallId = c.call.id as string
    const booking = row?.booking_id ? (await rows('bookings', `id=eq.${row.booking_id}&select=*`))[0] : null
    check('she booked a visit by phone, for the caller, with their number', !!booked && !!booking && JSON.stringify(booking).includes(CALLER), { booked, booking })
    check('the call ended when the caller hung up, and was written up', row?.status === 'ended' && Array.isArray(row?.transcript_json) && (row?.events_json as Array<{ kind: string }>).some((e) => e.kind === 'visit_booked'), { status: row?.status, reason: row?.end_reason })
    const timing = (row?.cost_json as { timing?: { connectMs?: number } } | null)?.timing
    check('connect time is measured for the call (Part C)', typeof timing?.connectMs === 'number' && timing.connectMs >= 0, row?.cost_json)
    const page = (await http('GET', `${app}/api/assistant`, { headers: us.cookie })).json
    const listed = (page?.calls as Array<Json> | undefined)?.find((x) => x.id === c.call.id)
    check('on the calls list with the web calls: a phone call, the caller\'s number shown', listed?.phone === true && listed?.callerNumber === '(212) 555-0123', listed)
    check('its minutes are the plan\'s, with the web calls\'', typeof minutesBefore === 'number' && (page?.minutes?.usedSeconds as number) > minutesBefore, { before: minutesBefore, after: page?.minutes })
  }

  // -------------------------------------------------------------------------
  section('F. A caller whose number is hidden')
  {
    const tokensBefore = tokens.length
    const c = await murphCall(OWN)
    const instruction = tokens[tokensBefore]?.instruction ?? ''
    check('the business\'s own number is not taken for the caller\'s: the row has none', !(c.call.contact_json as Json | null)?.phone, c.call.contact_json)
    check('she is told to ask for it once before the end, say it back, and keep it', instruction.includes("We do NOT have the caller's phone number"))
    await herTool(c.live, 'update_contact', { field: 'phone', value: '(212) 555-0199' })
    c.line.stop()
    const row = await ended(c.call.id as string)
    check('what she took is the call\'s contact', JSON.stringify(row?.contact_json ?? {}).includes('555') && JSON.stringify(row?.contact_json ?? {}).includes('0199'), row?.contact_json)
  }

  // -------------------------------------------------------------------------
  section('G. The caller hangs up mid-booking: no half bookings')
  {
    const c = await murphCall(CALLER)
    await herTool(c.live, 'update_contact', { field: 'name', value: 'Sam Lee' })
    const slots = slotsIn(await herTool(c.live, 'get_free_times', { kind: 'visit', why: 'caller_asked' }))
    const bookingsBefore = (await rows('bookings', `tenant_id=eq.${US}&select=id`)).length
    // two at once: the first starts at once, the second waits behind it; the caller hangs up straight away
    slowStore = true
    c.live.send({ toolCall: { functionCalls: [{ id: 'fc-g1', name: 'book_time', args: { slot: slots[2], kind: 'visit' } }, { id: 'fc-g2', name: 'book_time', args: { slot: slots[4], kind: 'visit' } }] } })
    await sleep(150)
    c.line.stop()
    const row = await ended(c.call.id as string)
    slowStore = false
    const made = (await rows('bookings', `tenant_id=eq.${US}&select=id,window_start`)).length - bookingsBefore
    check('the call ended as hung up', row?.status === 'ended', row?.end_reason)
    check('the booking that was running when they hung up is whole: booked, and on the call', made >= 1 && !!row?.booking_id && (row?.events_json as Array<{ kind: string }>).some((e) => e.kind === 'visit_booked'), { made, booking: row?.booking_id })
    check('the one queued behind it was never run: exactly one booking', made === 1, made)
  }

  // -------------------------------------------------------------------------
  section('H. Silence on the line')
  {
    const c = await murphCall(CALLER)
    const asked = await c.live.wait((m) => JSON.stringify(m).includes('the caller has been silent'), 16_000)
    check('a silent caller is asked once if they are still there', !!asked)
    c.live.send(herLine('Are you still there?'))
    c.live.send({ serverContent: { turnComplete: true } })
    const row = await ended(c.call.id as string, 30_000)
    check('still nothing: the call ends by itself', row?.status === 'ended', { status: row?.status, reason: row?.end_reason })
  }

  // -------------------------------------------------------------------------
  section('I. The minutes run out')
  {
    // between the answer and the stream: the call is told the other answer at Twilio
    const a = await voice(CALLER)
    const used = await sb.insert('assistant_calls', { tenant_id: US, kind: 'customer', placed_on: 'widget', status: 'ended', seconds: 1800, billed_seconds: 1800, ended_at: new Date().toISOString(), end_reason: 'finished' })
    const usedId = (Array.isArray(used) ? used[0]?.id : (used as Json | null)?.id) as string | undefined
    const before = twilio.length
    const line = await openStream(ticketOf(a.text), 'CAstream-late')
    const redirected = await waitFor(() => twilio.slice(before).find((t) => t.path.startsWith('/Calls/')) ?? null, 15_000)
    check('as the stream opens with no minutes left: the live call is given the "no minutes" answer at Twilio', !!redirected && (redirected.form.Twiml ?? '').includes('<Gather input="speech"'), redirected?.form)
    check('and the worker lets the stream go', (await waitFor(() => line.closed(), 10_000)) !== null)
    // before the call: the short line, and the caller's reason
    const sidB = callSid()
    const b = await voice(CALLER, MURPH, sidB)
    const action = unescape(/<Gather[^>]* action="([^"]+)"/.exec(b.text)?.[1] ?? '')
    check('a new call: a short line asking for their reason, not Murph', b.text.includes('<Gather input="speech"') && !streams(b.text) && action.includes('/api/phone/no-minutes?t='), b.text)
    const path = action.slice(BASE.length)
    const left = await webhook(path, { CallSid: sidB, From: CALLER, To: MURPH, SpeechResult: 'The kitchen tap is leaking, please call me back' })
    check('the caller is thanked and the call ends', left.text.includes('<Hangup/>'), left.text)
    const passed = await waitFor(async () => (await rows('assistant_calls', `tenant_id=eq.${US}&kind=eq.call_back_form&placed_on=eq.phone&select=*`))[0] ?? null)
    check('the business gets the caller\'s number and reason', !!passed && (passed.contact_json as Json | null)?.phone === CALLER && JSON.stringify(passed.events_json).includes('kitchen tap'), passed)
    const forged = await webhook(path.replace(/t=[^&]+/, 't=forged'), { CallSid: sidB, From: CALLER, To: MURPH, SpeechResult: 'x' })
    check('a reason with a made-up ticket is not taken', (await rows('assistant_calls', `tenant_id=eq.${US}&kind=eq.call_back_form&placed_on=eq.phone&select=id`)).length === 1, forged.status)
    if (usedId) await http('DELETE', `${cfg.supabaseUrl}/rest/v1/assistant_calls?id=eq.${usedId}`, { headers: admin })
  }

  // -------------------------------------------------------------------------
  section('K. Screenshots')
  if (process.env.T229_SCREENS) {
    const { chromium } = browserDeps()
    const browser = await chromium.launch()
    const cookies = us.cookie.Cookie.split('; ').map((pair) => ({ name: pair.slice(0, pair.indexOf('=')), value: pair.slice(pair.indexOf('=') + 1), domain: 'localhost', path: '/' }))
    const ukCookies = uk.cookie.Cookie.split('; ').map((pair) => ({ name: pair.slice(0, pair.indexOf('=')), value: pair.slice(pair.indexOf('=') + 1), domain: 'localhost', path: '/' }))
    for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
      const ctx = await browser.newContext({ viewport, reducedMotion: 'reduce' })
      await ctx.addCookies(cookies)
      const page = await ctx.newPage()
      await page.goto(`${app}/app/assistant?tab=phone`, { waitUntil: 'networkidle' })
      await page.waitForSelector('[data-testid="phone-line"]', { timeout: 30_000 }).catch(() => undefined)
      check(`${label}: the Phone tab shows the number, the options, the steps and the test result`, (await page.locator('[data-testid="phone-number"]').count()) === 1 && (await page.locator('[data-testid="phone-steps"]').count()) === 1 && (await page.locator('[data-testid="phone-test-result"][data-result="hidden"]').count()) === 1)
      check(`${label}: nothing scrolls sideways`, (await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1')) as boolean)
      await page.screenshot({ path: `${process.env.T229_SCREENS}/t229-phone-${label}.png`, fullPage: true })
      await page.locator('[data-testid="phone-test-result"]').screenshot({ path: `${process.env.T229_SCREENS}/t229-test-hidden-${label}.png` })
      await page.goto(`${app}/app/assistant?tab=calls`, { waitUntil: 'networkidle' })
      await page.waitForSelector('[data-testid="call-phone"]', { timeout: 30_000 }).catch(() => undefined)
      check(`${label}: the calls list marks the phone calls, with the caller's number`, (await page.locator('[data-testid="call-phone"]').count()) > 0 && (await page.locator('[data-testid="calls"]').innerText()).includes('+1 212 555 0123'))
      await page.screenshot({ path: `${process.env.T229_SCREENS}/t229-calls-${label}.png`, fullPage: true })
      if (label === 'desktop') {
        const item = page.locator('[data-testid=nav-item][data-key=assistant]:visible').first()
        check('the menu item: no ground of its own; its icon sits in the small yellow circle', (await item.locator('[data-testid="nav-mark"]').count()) === 1 && !(await item.getAttribute('class'))?.includes('danger'))
        await page.goto(`${app}/app`, { waitUntil: 'networkidle' })
        await page.locator('[data-testid=nav-item][data-key=assistant]:visible').first().screenshot({ path: `${process.env.T229_SCREENS}/t229-menu-item.png` })
        await page.goto(`${app}/app/get-it-live`, { waitUntil: 'networkidle' })
        check('Get it live shows the Murph number to copy', (await page.locator('[data-testid="live-murph-number"]').innerText().catch(() => '')).includes('+1 415 555 0100'))
        await page.locator('[data-testid="live-murph-number"]').screenshot({ path: `${process.env.T229_SCREENS}/t229-get-it-live.png` })
      }
      await ctx.close()
      const ukCtx = await browser.newContext({ viewport, reducedMotion: 'reduce' })
      await ukCtx.addCookies(ukCookies)
      const ukPage = await ukCtx.newPage()
      await ukPage.goto(`${app}/app/assistant?tab=phone`, { waitUntil: 'networkidle' })
      await ukPage.waitForSelector('[data-testid="phone-coming"]', { timeout: 30_000 }).catch(() => undefined)
      check(`${label}: the UK business sees "Phone calls are coming next"`, (await ukPage.locator('[data-testid="phone-coming"]').innerText().catch(() => '')).includes('Phone calls are coming next'))
      await ukPage.screenshot({ path: `${process.env.T229_SCREENS}/t229-uk-${label}.png`, fullPage: false })
      await ukCtx.close()
    }
    await browser.close()
  } else console.log('(set T229_SCREENS=<dir> for the pictures)')

  // -------------------------------------------------------------------------
  section('J. The number is released when the plan ends')
  {
    await patch('subscriptions', `tenant_id=eq.${US}`, { status: 'canceled' })
    const before = twilio.length
    const job = await http('GET', `${app}/api/cron/closures`, { headers: { Authorization: 'Bearer local-cron-t153' }, timeoutMs: 120_000 })
    const line = (await rows('phone_lines', `tenant_id=eq.${US}&select=*`))[0] ?? {}
    check('the daily job releases it at Twilio and keeps the record', job.status === 200 && twilio.slice(before).some((t) => t.method === 'DELETE' && t.path.startsWith('/IncomingPhoneNumbers/')) && line.status === 'released' && !!line.released_at, { status: job.status, line })
    const a = await voice(CALLER)
    check('a call to it now: the short line, no Murph', a.text.includes('<Hangup/>') && !streams(a.text))
    check('the business\'s calls are all still there', (await rows('assistant_calls', `id=eq.${bookedCallId}&select=id`)).length === 1)
  }
} catch (error) {
  check(`the script ran to the end (${error instanceof Error ? error.message : String(error)})`, false)
}
done()
