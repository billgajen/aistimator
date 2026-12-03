// T-218b: what its two check scripts share (verify-t218b: Cloudflare's test keys that always pass;
// verify-t218bno: its test keys that always fail). Stand-ins for everything but Cloudflare, the one
// business the two server sets open the assistant for, and a page that records what it asked of
// Cloudflare and what it sent to our own routes.
import nodeHttp from 'node:http'
import { readFileSync } from 'node:fs'
import { h, finish } from './t201/harness.mts'
import { http, sessionCookieHeader, shortId } from './lib.mjs'
import type { browserDeps } from './browser.mjs'
import { ASSISTANT_NAME } from '../../packages/shared/src/assistant'
import { defaultAvailability } from '../../apps/web/src/lib/calendar/availability'

const { app, cfg, sb, rows, patch } = h
const DEFAULT_OPEN = 'tnt_t218bhumancheck00000a'
export const OPEN = DEFAULT_OPEN
export const PORT = 8804
export const CLOUDFLARE = 'challenges.cloudflare.com'
const admin = { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` }
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
export type Json = Record<string, unknown>
const pcm = (ms: number) => Buffer.from(Int16Array.from({ length: (24_000 * ms) / 1000 }, (_, i) => Math.round(8000 * Math.sin((2 * Math.PI * 220 * i) / 24_000))).buffer).toString('base64')

// ---------------------------------------------------------------------------
// Stand-ins (never Cloudflare): the Live token and helper models, email, phones, the strike store, an outside page
// ---------------------------------------------------------------------------
/** T-219: what the stand-in was asked to send (the email service and the phones), for the scripts that count them */
export interface Mail { From: string; To: string; Subject: string; HtmlBody: string; Tag?: string; ReplyTo?: string }
export const mails: Mail[] = []
export const pushes: Array<{ to: string; body: string }> = []
/** T-221: what the chat form's model was sent, and what it answers next */
export const chatAsked: Json[] = []
export const chatAnswer = { text: JSON.stringify({ reply: 'Thanks. What is your name?', extractedFields: {}, isComplete: false }) }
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
    const model = (text: string) => send(200, { candidates: [{ content: { parts: [{ text }] } }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 10 } })
    if (url.startsWith('/postmark/email')) {
      mails.push(body as Mail)
      return send(200, { ErrorCode: 0, Message: 'OK', MessageID: `m-${shortId()}` })
    }
    if (url.startsWith('/outside')) {
      // a business's own page, on another origin than the app, with the form in a frame
      const src = new URL(url, 'http://x').searchParams.get('src') ?? ''
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      return res.end(`<!doctype html><html><body><h1>A business's own page</h1><iframe id="form" src="${src.replace(/"/g, '')}" allow="microphone" style="display:block;width:100%;max-width:640px;height:1400px;border:0"></iframe></body></html>`)
    }
    if (url.endsWith('/getReceipts')) return send(200, { data: {} })
    if (url.startsWith('/push') && url.endsWith('/send')) {
      pushes.push(...(body as Array<{ to: string; body: string }>))
      return send(200, { data: (body as unknown[]).map(() => ({ status: 'ok', id: `t-${shortId()}` })) })
    }
    if (url.startsWith('/ai/auth_tokens')) return send(200, { name: `auth_tokens/stand-in-${shortId()}` })
    if (url.startsWith('/ai/call_notes')) return model(JSON.stringify({ wanted: 'To ask a question.', jobDetails: [], promised: [], couldNotAnswer: [], complaints: [], nextStep: 'Nothing to do.' }))
    // T-221: a caller's turn that carries this mark is labelled abusive (to check where the referee's counts are kept)
    if (url.startsWith('/ai/call_referee') && JSON.stringify(body).includes('[[t221 abusive turn]]')) return model('abusive')
    // T-221: the chat form's model: what it was sent is kept for the script to read, and a scripted answer comes back
    if (url.startsWith('/ai/chat_widget')) {
      chatAsked.push(body as Json)
      return model(chatAnswer.text)
    }
    if (url.startsWith('/ai/')) return model('on_topic')
    if (url.startsWith('/upstash')) {
      if (!Array.isArray(body)) return send(400, { error: 'ERR not a command' })
      return Array.isArray(body[0]) ? send(200, (body as unknown[][]).map((command) => ({ result: redisCommand(command) }))) : send(200, { result: redisCommand(body) })
    }
    send(404, {})
  })
})
await new Promise<void>((resolve, reject) => standIn.once('error', reject).listen(PORT, '127.0.0.1', resolve))
export function done(): never {
  standIn.close()
  process.exit(finish())
}

// ---------------------------------------------------------------------------
// The business: her, visits, and one quote sent (so "Already have a quote?" is offered)
// ---------------------------------------------------------------------------
export async function openBusiness(OPEN: string = DEFAULT_OPEN) {
  await http('DELETE', `${cfg.supabaseUrl}/rest/v1/tenants?id=eq.${OPEN}`, { headers: admin })
  const id = shortId()
  const email = `owner+t218b-${id}@hardcore.test`
  const password = `Hardcore-${id}-Aa1!`
  const name = `Harlow check ${id}`
  const user = await sb.createUser(email, password, name)
  await sb.insert('tenants', { id: OPEN, name, slug: `harlow-t218b-${id}` })
  const made = (await rows('user_profiles', `id=eq.${user.id}&select=tenant_id`))[0]?.tenant_id as string | undefined
  if (made) {
    h.expectOk('profile', await patch('user_profiles', `id=eq.${user.id}`, { tenant_id: OPEN }))
    await http('DELETE', `${cfg.supabaseUrl}/rest/v1/tenants?id=eq.${made}`, { headers: admin })
  } else await sb.insert('user_profiles', { id: user.id, tenant_id: OPEN, role: 'owner', display_name: 'Owner' })
  const cookie = { Cookie: sessionCookieHeader(cfg, await sb.signIn(email, password)) }
  h.expectOk('region', await http('PUT', `${app}/api/tenant`, { headers: cookie, body: { region: 'US', currency: 'USD', taxEnabled: false, taxRate: 0, serviceAreaMode: 'none', serviceAreaValues: [] } }))
  const biz = { cookie, tenantId: OPEN, email, name }
  const service = await h.paintService(biz as never)
  await patch('services', `id=eq.${service}`, { auto_send: true })
  const key = await h.siteKey(biz as never)
  const slug = String((await rows('tenants', `id=eq.${OPEN}&select=slug`))[0]?.slug)
  h.expectOk('availability', await http('PUT', `${app}/api/calendar/availability`, { headers: cookie, body: { availability: { ...defaultAvailability(), notice: '2d' }, timeZone: 'America/New_York' } }))
  h.expectOk('her setup', await http('PUT', `${app}/api/assistant`, { headers: cookie, body: { setupDone: true, estimateCalls: true } })) // T-226: calls from an estimate are the business's own switch
  return { cookie, tenantId: OPEN, userId: user.id as string, email, name, service, key, slug }
}
export const callsOf = (tenantId: string = DEFAULT_OPEN) => rows('assistant_calls', `tenant_id=eq.${tenantId}&select=id,status,placed_on&order=created_at.asc`)

/** What the web app wrote to its log about refusing a call (the runner says where its log is) */
export const refusalLines = (): string[] | null => {
  const file = process.env.WEB_LOG
  if (!file) return null
  try {
    return readFileSync(file, 'utf8').split('\n').filter((line) => line.includes('the human check refused a call'))
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// A page: a made-up microphone, the engine's socket, and a record of what it asked and sent
// ---------------------------------------------------------------------------
export type Browser = Awaited<ReturnType<ReturnType<typeof browserDeps>['chromium']['launch']>>
export async function openPage(browser: Browser, pageErrors: string[], width: number, url: string, options: { mic?: 'ok' | 'refused'; blockCloudflare?: boolean } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 }, reducedMotion: 'reduce' })
  // an automated browser cannot open a microphone: a silent stream stands in for one (or a refusal)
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
  /** Every request the page (or a frame in it) made to Cloudflare, and when */
  const cloudflare: Array<{ url: string; at: number }> = []
  /** What the page sent to our own routes, and what came back */
  const sent: Array<{ path: string; body: Json; status: number | null; at: number }> = []
  p.on('request', (request) => {
    const url = new URL(request.url())
    if (url.hostname === CLOUDFLARE) cloudflare.push({ url: url.pathname, at: Date.now() })
    if (request.method() === 'POST' && url.pathname.startsWith('/api/public/')) {
      let body: Json = {}
      try {
        body = JSON.parse(request.postData() ?? '{}') as Json
      } catch {
        body = {}
      }
      const entry = { path: url.pathname, body, status: null as number | null, at: Date.now() }
      sent.push(entry)
      void request.response().then((response) => { entry.status = response?.status() ?? null }).catch(() => undefined)
    }
  })
  if (options.blockCloudflare) await ctx.route(`**://${CLOUDFLARE}/**`, (route) => route.abort())
  // the engine's socket: it says the call is set up, and she says one line
  // T-219: a script can also speak as the engine (`send`: a tool call of hers) and read what the page sent it (`got`)
  let socket: { closed: boolean; send: (message: Json) => void; got: Json[] } | null = null
  await p.routeWebSocket(/generativelanguage\.googleapis\.com/, (ws) => {
    const state = { closed: false, send: (message: Json) => ws.send(JSON.stringify(message)), got: [] as Json[] }
    socket = state
    ws.onClose(() => { state.closed = true })
    ws.onMessage((message) => {
      const got = JSON.parse(String(message)) as Json
      state.got.push(got)
      if ('setup' in got) {
        ws.send(JSON.stringify({ setupComplete: {} }))
        setTimeout(() => {
          ws.send(JSON.stringify({ serverContent: { modelTurn: { parts: [{ inlineData: { data: pcm(200), mimeType: 'audio/pcm;rate=24000' } }] }, outputTranscription: { text: `Hello, I'm ${ASSISTANT_NAME}.` } } }))
          ws.send(JSON.stringify({ serverContent: { turnComplete: true } }))
        }, 300)
      }
    })
  })
  await p.goto(url, { waitUntil: 'domcontentloaded' })
  const posted = async (pathName: string, ms = 40_000) => {
    const until = Date.now() + ms
    for (;;) {
      const one = sent.filter((s) => s.path === pathName && s.status !== null).pop()
      if (one) return one
      if (Date.now() > until) return null
      await sleep(100)
    }
  }
  return { ctx, p, cloudflare, sent, posted, socket: () => socket }
}
