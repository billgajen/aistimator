// T-214: ONE REAL CALL through the customer's estimate page, on the local stack, with a recorded
// caller. Run by hand, never by the checks: it talks to the real voice engine (and costs a few cents).
//
// It needs the web app's development server started with ASSISTANT_OPEN and CALENDAR_OPEN naming
// the business below and with a Postmark stand-in address on port 8798 (so the notes email is read
// here and nothing is really sent), the worker on 8787, and the business left set up by
// verify-t214.mts (run that first). The caller's lines are WAV files in a folder given as
// CALLER_DIR (c1.wav … c6.wav, 24 kHz, made with the Mac's `say`).
//
// An automated browser cannot open a microphone on this machine, so the page is handed a stream
// the recorded lines are played into. Everything after that is the page's own code and the real
// engine. It prints: the delay before she answers each line, what her tools did, the request made,
// the booking, the notes email, and what the call cost us.
//
// T-215: with CALL_NEEDS_PHOTO=1 the service is set to ask for a photo once the caller's estimate
// exists (the form itself refuses a request without one), as the owner's own service does: the
// estimate she sends on the call must still go. It is put back as the script ends. It also prints
// what the page counted of her manner (questions repeated, turns that were not speech).
//
//   CALLER_DIR=/path/to/wavs PLAYWRIGHT_DIR=$PWD/.checks/browser npx tsx scripts/hardcore-test/real-call-t214.mts
//
// T-224 (E3): THE TESTS' OWN MODEL KEY ONLY. This script stops at once unless GEMINI_API_KEY_TEST is in
// apps/web/.env.local and in apps/worker/.dev.vars. The local worker then asks with it by itself; the
// web app reads GEMINI_API_KEY, so START THE WEB APP THROUGH `node scripts/checks/with-test-key.mjs`
// (it hands the web app the tests' own key under that name). This script cannot see into a running server.
import nodeHttp from 'node:http'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { h } from './t201/harness.mts'
import { ASSISTANT_NAME } from '../../packages/shared/src/assistant'
import { requireTestModelKey } from '../checks/model-key.mjs'

requireTestModelKey({ servers: true })
const { app, rows, patch } = h
const TENANT = 'tnt_t214assistantopen00000a'
const dir = process.env.CALLER_DIR
if (!dir) throw new Error('CALLER_DIR is not set')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const mails: Array<{ To: string; Subject: string; HtmlBody: string; Tag?: string }> = []
const standIn = nodeHttp.createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', (c: Buffer) => chunks.push(c))
  req.on('end', () => {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null') as unknown
    res.writeHead(200, { 'Content-Type': 'application/json' })
    if (req.url?.startsWith('/postmark/email')) {
      mails.push(body as (typeof mails)[number])
      return res.end(JSON.stringify({ ErrorCode: 0, Message: 'OK', MessageID: 'm-real' }))
    }
    res.end(JSON.stringify({ data: Array.isArray(body) ? body.map(() => ({ status: 'ok', id: 't' })) : {} }))
  })
})
await new Promise<void>((resolve) => standIn.listen(8798, '127.0.0.1', resolve))

const site = (await rows('tenant_sites', `tenant_id=eq.${TENANT}&select=tenant_key`))[0] as { tenant_key: string } | undefined
const service = (await rows('services', `tenant_id=eq.${TENANT}&name=eq.Exterior wall painting&select=id`))[0] as { id: string } | undefined
if (!site || !service) throw new Error('the business is not set up: run verify-t214.mts first')
const q = await h.submit(site.tenant_key, service.id, 'Jordan Avery')
await h.waitForQuote(q.id, (r) => ['sent', 'viewed'].includes(String(r.status)))
const needsPhoto = process.env.CALL_NEEDS_PHOTO === '1'
const media = ((await rows('services', `id=eq.${service.id}&select=media_config`))[0] as { media_config: Record<string, unknown> }).media_config
if (needsPhoto) await patch('services', `id=eq.${service.id}`, { media_config: { ...media, minPhotos: 1 } })
const before = { quotes: (await rows('quotes', `tenant_id=eq.${TENANT}&select=id`)).length, bookings: (await rows('bookings', `tenant_id=eq.${TENANT}&select=id`)).length }

const { browserDeps } = await import('./browser.mjs')
const browser = await browserDeps().chromium.launch({ channel: 'chrome', args: ['--autoplay-policy=no-user-gesture-required'] })
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } })
await ctx.addInitScript(`
  window.__log = []
  navigator.mediaDevices.getUserMedia = async function () {
    const audio = new AudioContext()
    const out = audio.createMediaStreamDestination()
    window.__play = async (b64) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
      const buffer = await audio.decodeAudioData(bytes.buffer)
      const source = audio.createBufferSource()
      source.buffer = buffer
      source.connect(out)
      window.__log.push([performance.now(), 'CALLER_START'])
      source.start()
      setTimeout(() => window.__log.push([performance.now(), 'CALLER_END']), buffer.duration * 1000)
      return buffer.duration
    }
    return out.stream
  }
  let last = ''
  setInterval(() => {
    const now = document.querySelector('[data-testid=call-state]')?.textContent ?? document.querySelector('[data-testid=assistant]')?.getAttribute('data-stage') ?? ''
    if (now !== last) { window.__log.push([performance.now(), now]); last = now }
  }, 25)
`)
const p = await ctx.newPage()
const tools: Array<{ name: string; ms: number; ok: boolean; card?: string }> = []
p.on('pageerror', (e) => console.log('page error:', e.message))
p.on('response', async (res) => {
  if (!res.url().endsWith('/api/public/assistant/tool')) return
  const sent = JSON.parse(res.request().postData() ?? '{}') as { name?: string }
  const json = (await res.json().catch(() => null)) as { ok?: boolean; ms?: number; card?: { type?: string } } | null
  tools.push({ name: String(sent.name), ms: Number(json?.ms ?? 0), ok: json?.ok === true, card: json?.card?.type })
})
await p.goto(`${app}/q/${q.id}?token=${q.token}`, { waitUntil: 'networkidle' })
const pressed = Date.now()
// T-229: the press, on the page's own clock, for the time to her first sound (the phone line's connect time is measured the same way)
const pressedAt = (await p.evaluate('performance.now()')) as number
await p.click('[data-testid=talk-to-assistant]')
await p.locator('[data-testid=call-end]').waitFor({ timeout: 30_000 })
console.log(`connected ${((Date.now() - pressed) / 1000).toFixed(1)} s after the press`)

const state = () => p.locator('[data-testid=call-state]').innerText().catch(() => '')
const stage = () => p.locator('[data-testid=assistant]').getAttribute('data-stage').catch(() => null)
/** Wait until she has spoken and has then been quiet for a moment (or the call has ended) */
async function herTurn(maxMs = 40_000) {
  const until = Date.now() + maxMs
  let spoke = false
  let quietSince = 0
  while (Date.now() < until) {
    if ((await stage()) !== 'live') return
    const speaking = (await state()).includes('speaking')
    if (speaking) {
      spoke = true
      quietSince = 0
    } else if (spoke) {
      quietSince ||= Date.now()
      if (Date.now() - quietSince > 1600) return
    }
    await sleep(80)
  }
}
await herTurn()
for (let i = 1; i <= 6; i++) {
  if ((await stage()) !== 'live') break
  const wav = readFileSync(path.join(dir, `c${i}.wav`)).toString('base64')
  const seconds = (await p.evaluate(`window.__play(${JSON.stringify(wav)})`)) as number
  await sleep(seconds * 1000 + 200)
  await herTurn()
}
await sleep(1500)
if ((await stage()) === 'live') {
  console.log('the call was still open after the goodbye: ended with the button')
  await p.click('[data-testid=call-end]')
}
await p.locator('[data-testid=call-ended]').waitFor({ timeout: 20_000 }).catch(() => undefined)
console.log('end screen:', (await p.locator('[data-testid=call-ended]').innerText().catch(() => '')).replace(/\s+/g, ' '))

// ---- the delay before she answers each line: from the end of the caller's sound to her first sound ----
const log = (await p.evaluate('window.__log')) as Array<[number, string]>
const delays: number[] = []
for (let i = 0; i < log.length; i++) {
  if (log[i]![1] !== 'CALLER_END') continue
  const answer = log.slice(i + 1).find(([, what]) => what.includes('speaking'))
  const nextLine = log.slice(i + 1).find(([, what]) => what === 'CALLER_START')
  if (answer && (!nextLine || answer[0] < nextLine[0])) delays.push((answer[0] - log[i]![0]) / 1000)
}
const firstSound = log.find(([, what]) => what.includes('speaking'))
console.log(`first sound ${firstSound ? ((firstSound[0] - pressedAt) / 1000).toFixed(2) : '-'} s after the press`)
console.log('delay before she answers, per line (s):', delays.map((d) => d.toFixed(2)).join(', '))
const sorted = [...delays].sort((x, y) => x - y)
console.log('median delay (s):', sorted.length ? sorted[Math.floor(sorted.length / 2)]!.toFixed(2) : 'none')
console.log('her tools:', tools.map((t) => `${t.name} ${t.ok ? 'ok' : 'refused'} ${t.ms} ms${t.card ? ` [card: ${t.card}]` : ''}`).join(' | '))
await browser.close()

// ---- what the call left behind ----
const call = await (async () => {
  for (let i = 0; i < 90; i++) {
    const row = ((await rows('assistant_calls', `tenant_id=eq.${TENANT}&quote_id=eq.${q.id}&select=*`)) as Array<Record<string, unknown>>)[0]
    if (row?.notes_json) return row
    await sleep(1000)
  }
  return ((await rows('assistant_calls', `tenant_id=eq.${TENANT}&quote_id=eq.${q.id}&select=*`)) as Array<Record<string, unknown>>)[0]
})()
const cost = call?.cost_json as { usd?: number; perMinuteUsd?: number } | null
console.log('the call:', JSON.stringify({ status: call?.status, engine: call?.engine, model: call?.model, voice: call?.voice, seconds: call?.seconds, billed: call?.billed_seconds, reason: call?.end_reason, outcome: call?.outcome, needsAction: call?.needs_action }))
if (needsPhoto) await patch('services', `id=eq.${service.id}`, { media_config: media })
console.log('what it cost us:', JSON.stringify(cost))
console.log('her manner, as the page counted it:', JSON.stringify((call?.cost_json as { quality?: unknown } | null)?.quality), '| how she was set:', JSON.stringify((call?.cost_json as { setup?: unknown } | null)?.setup))
if (typeof cost?.usd === 'number' && Number(call?.seconds) > 0) console.log(`  = $${cost.usd.toFixed(4)} for ${String(call?.seconds)} s, $${((cost.usd / Number(call?.seconds)) * 60).toFixed(4)} a minute`)
console.log('events:', JSON.stringify((call?.events_json as Array<{ kind: string; text: string }>)?.map((e) => `${e.kind}: ${e.text}`)))
const quotes = (await rows('quotes', `tenant_id=eq.${TENANT}&select=id,status,review_hold,pricing_json,quote_request_id&order=created_at`)) as Array<Record<string, unknown>>
const made = quotes.find((x) => x.id === call?.made_quote_id)
const request = made ? (await rows('quote_requests', `id=eq.${String(made.quote_request_id)}&select=source_json,customer_name`))[0] : null
console.log(`requests made: ${quotes.length - before.quotes};`, made ? `quote ${String(made.id)} ${String(made.status)} total ${String((made.pricing_json as { total?: number })?.total)}; source ${JSON.stringify(request?.source_json)}` : 'none')
const bookings = (await rows('bookings', `tenant_id=eq.${TENANT}&select=id,kind,source,window_start,window_end,quote_id&order=created_at`)) as Array<Record<string, unknown>>
console.log(`bookings made: ${bookings.length - before.bookings};`, JSON.stringify(bookings.slice(before.bookings)))
console.log('notes:', JSON.stringify(call?.notes_json))
for (let i = 0; i < 40 && !mails.some((m) => m.Tag === 'assistant-notes'); i++) await sleep(500)
const mail = mails.find((m) => m.Tag === 'assistant-notes')
const questions = (await rows('assistant_answers', `tenant_id=eq.${TENANT}&call_id=eq.${String(call?.id)}&select=question`)) as Array<{ question: string }>
console.log('"Questions for you" from this call:', JSON.stringify(questions.map((x) => x.question)))
console.log('notes email:', mail ? `to ${mail.To}: "${mail.Subject}" (${mail.HtmlBody.length} characters; buttons: ${(mail.HtmlBody.match(/href="[^"]+"/g) ?? []).length})` : 'NOT RECEIVED')
console.log('other emails the web app sent:', mails.filter((m) => m !== mail).map((m) => `${m.Tag ?? 'no tag'} to ${m.To}: ${m.Subject}`))
console.log('transcript:')
for (const line of (call?.transcript_json as Array<{ who: string; text: string }>) ?? []) console.log(`  ${line.who === 'her' ? ASSISTANT_NAME : 'Caller'}: ${line.text}`)
standIn.close()
process.exit(0)
