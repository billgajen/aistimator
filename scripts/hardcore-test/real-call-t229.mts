// T-229 (Part C): ONE REAL CALL on a stand-in PHONE LINE, on the local stack, with a recorded caller. Run by hand,
// never by the checks: it talks to the real voice engine through the worker (a few cents a call).
//
// This script is Twilio: it sends the signed "a call has arrived" webhook to the web app, opens the Media Stream to
// the worker and plays the caller's lines into it as 8 kHz μ-law, 20 ms a frame, in real time, with silence between
// them as a phone line has. Everything after that is our own code and the real engine. It prints the same two figures
// real-call-t214.mts prints for a web call, measured the same way:
//   first sound   from the call arriving (the webhook) to her first sound reaching the line
//   reply delay   from the end of each caller line to her first sound after it
//
// Servers (the same as for real-call-t214.mts, with these added):
// THE TESTS' OWN MODEL KEY ONLY (GEMINI_API_KEY_TEST in apps/web/.env.local and apps/worker/.dev.vars). The worker's
// call engine is opened with a token the web app mints, so START THE WEB APP THROUGH `node scripts/checks/with-test-key.mjs`.
//   web:    node scripts/checks/with-test-key.mjs pnpm dev:web, with ASSISTANT_OPEN and CALENDAR_OPEN naming the
//           business below, POSTMARK_API_BASE_URL=http://127.0.0.1:8798/postmark, TWILIO_ACCOUNT_SID=ACt229timing,
//           TWILIO_AUTH_TOKEN=local-twilio-timing, TWILIO_WEBHOOK_BASE_URL=http://localhost:3000,
//           CLOUDFLARE_WORKER_URL=http://127.0.0.1:8787, CLOUDFLARE_WORKER_TOKEN=local-worker-timing
//   worker: wrangler dev --port 8787 --var APP_URL:http://localhost:3000 --var CLOUDFLARE_WORKER_TOKEN:local-worker-timing
// The business needs an active phone_lines row (LOCAL database) with the number below, mode murph_first.
//
//   CALLER_DIR=/path/to/wavs npx tsx scripts/hardcore-test/real-call-t229.mts
import nodeHttp from 'node:http'
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { h } from './t201/harness.mts'
import { requireTestModelKey } from '../checks/model-key.mjs'
import { downsample24toMulaw } from '../../apps/worker/src/phone/audio'

requireTestModelKey({ servers: true })
const { app, rows } = h
const TENANT = 'tnt_t214assistantopen00000a'
const NUMBER = '+14155550188'
const CALLER = '+12125550123'
const BASE = 'http://localhost:3000'
const AUTH_TOKEN = 'local-twilio-timing'
const dir = process.env.CALLER_DIR
if (!dir) throw new Error('CALLER_DIR is not set')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// the notes email and any push are read here: nothing leaves this machine but the engine's own traffic
const standIn = nodeHttp.createServer((req, res) => {
  req.resume()
  req.on('end', () => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(req.url?.startsWith('/postmark') ? { ErrorCode: 0, Message: 'OK', MessageID: 'm-real' } : { data: [] }))
  })
})
await new Promise<void>((resolve) => standIn.listen(8798, '127.0.0.1', resolve))

/** A caller line (24 kHz 16-bit WAV from `say`) as 20 ms frames of 8 kHz μ-law, base64 */
function framesOf(file: string): string[] {
  const wav = readFileSync(file)
  let at = 12
  while (at < wav.length - 8 && wav.toString('ascii', at, at + 4) !== 'data') at += 8 + wav.readUInt32LE(at + 4)
  const pcm = new Uint8Array(wav.subarray(at + 8, at + 8 + wav.readUInt32LE(at + 4)))
  const { mulaw } = downsample24toMulaw(pcm)
  const frames: string[] = []
  for (let i = 0; i + 160 <= mulaw.length; i += 160) frames.push(Buffer.from(mulaw.subarray(i, i + 160)).toString('base64'))
  return frames
}
const SILENCE = Buffer.alloc(160, 0xff).toString('base64')

// ---- the call arrives ----
const sid = `CAtiming${Date.now()}`
const form = { CallSid: sid, From: CALLER, To: NUMBER, Direction: 'inbound' }
const signature = createHmac('sha1', AUTH_TOKEN).update(`${BASE}/api/phone/voice` + Object.keys(form).sort().map((k) => k + form[k as keyof typeof form]).join('')).digest('base64')
const arrived = performance.now()
const answer = await (await fetch(`${app}/api/phone/voice`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Twilio-Signature': signature }, body: new URLSearchParams(form).toString() })).text()
const streamUrl = /<Stream url="([^"]+)"/.exec(answer)?.[1]
const ticket = (/<Parameter name="ticket" value="([^"]+)"/.exec(answer)?.[1] ?? '').replace(/&amp;/g, '&')
if (!streamUrl || !ticket) throw new Error(`the call was not put through to her: ${answer}`)
console.log(`answered in ${(performance.now() - arrived).toFixed(0)} ms: the stream`)

const ws = new WebSocket(streamUrl)
const log: Array<[number, string]> = []
let playEnd = 0
let closed = false
ws.addEventListener('message', (event) => {
  const m = JSON.parse(String(event.data)) as { event?: string; media?: { payload?: string } }
  if (m.event !== 'media') return
  const now = performance.now()
  log.push([now, 'her'])
  // what the caller hears: her sound plays out in real time from when it arrives
  playEnd = Math.max(playEnd, now) + Buffer.from(m.media?.payload ?? '', 'base64').length / 8
})
ws.addEventListener('close', () => { closed = true })
await new Promise<void>((resolve, reject) => { ws.addEventListener('open', () => resolve()); ws.addEventListener('error', () => reject(new Error('the stream did not open'))) })
const streamSid = `MZtiming${Date.now()}`
ws.send(JSON.stringify({ event: 'connected', protocol: 'Call', version: '1.0.0' }))
ws.send(JSON.stringify({ event: 'start', streamSid, start: { streamSid, callSid: sid, tracks: ['inbound'], customParameters: { ticket }, mediaFormat: { encoding: 'audio/x-mulaw', sampleRate: 8000, channels: 1 } } }))

// the line: a frame every 20 ms, always (silence unless a caller line is playing)
let playing: string[] = []
const line = setInterval(() => {
  if (closed) return
  const frame = playing.shift()
  if (frame && playing.length === 0) log.push([performance.now(), 'CALLER_END'])
  ws.send(JSON.stringify({ event: 'media', streamSid, media: { track: 'inbound', payload: frame ?? SILENCE } }))
}, 20)

/** Wait until she has spoken and her sound has played out, then a moment of quiet */
async function herTurn(maxMs = 40_000) {
  const until = Date.now() + maxMs
  const from = log.length
  while (Date.now() < until && !closed) {
    const spoke = log.slice(from).some(([, what]) => what === 'her')
    if (spoke && performance.now() > playEnd + 1600) return
    await sleep(50)
  }
}
await herTurn()
for (let i = 1; i <= 6 && !closed; i++) {
  const frames = framesOf(path.join(dir, `c${i}.wav`))
  log.push([performance.now(), 'CALLER_START'])
  playing = frames
  await sleep(frames.length * 20 + 200)
  await herTurn()
}
await sleep(1500)
clearInterval(line)
if (!closed) {
  console.log('the call was still open after the goodbye: the caller hung up')
  ws.send(JSON.stringify({ event: 'stop', streamSid }))
  ws.close()
}

// ---- the two figures, as real-call-t214.mts prints them ----
const first = log.find(([, what]) => what === 'her')
console.log(`first sound ${first ? ((first[0] - arrived) / 1000).toFixed(2) : '-'} s after the call arrived`)
const delays: number[] = []
for (let i = 0; i < log.length; i++) {
  if (log[i]![1] !== 'CALLER_END') continue
  const reply = log.slice(i + 1).find(([, what]) => what === 'her')
  const nextLine = log.slice(i + 1).find(([, what]) => what === 'CALLER_START')
  if (reply && (!nextLine || reply[0] < nextLine[0])) delays.push((reply[0] - log[i]![0]) / 1000)
}
console.log('delay before she answers, per line (s):', delays.map((d) => d.toFixed(2)).join(', '))
const sorted = [...delays].sort((x, y) => x - y)
console.log('median delay (s):', sorted.length ? sorted[Math.floor(sorted.length / 2)]!.toFixed(2) : 'none')

await sleep(4000)
const call = (await rows('assistant_calls', `tenant_id=eq.${TENANT}&placed_on=eq.phone&select=*&order=started_at.desc&limit=1`))[0] ?? {}
console.log('the call:', { status: call.status, end: call.end_reason, seconds: call.seconds, timing: (call.cost_json as { timing?: unknown } | null)?.timing })
console.log('transcript:', ((call.transcript_json ?? []) as Array<{ who: string; text: string }>).map((t) => `${t.who}: ${t.text}`).join(' | ').slice(0, 1500))
const events = ((call.events_json ?? []) as Array<{ kind: string }>).map((e) => e.kind)
console.log('what she did:', events.join(', ') || 'nothing')
standIn.close()
process.exit(0)
