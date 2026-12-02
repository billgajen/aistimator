// T-220: MAKE THE SITE'S SAMPLE CALL, ONCE, BY HAND. Never run by the checks: it talks to the real
// voice engine (about 15 to 25 cents a run; the run prints what it cost).
//
// What it makes: ONE call with her real voice and the real engine, as the example business, in
// which she gives a price, books a visit and passes a message on. It is a real demo call on the
// LOCAL stack (kind "demo": her tools answer as on a real call and do nothing, lib/assistant/demo.ts),
// with a scripted caller. Out of it come the two things the site's player needs:
//   apps/web/public/murph-demo/<market>.m4a            the sound: her and the caller, in order
//   apps/web/src/lib/marketing/murph-demo/recordings.json   what was said and shown, with the moment of each
// Nothing is made when a page opens: the site plays these files.
//
// T-220b: the recording is played for months, so NOTHING IN IT MAY GO OUT OF DATE. While it is
// recorded (DEMO_RECORDING=true, below) her demo tools give a time as a day and a time ("Tuesday,
// 8 to 10 am"), never a date, and three of them; and once the message is passed on she asks whether
// there is anything else, so the caller's last line answers a question. The run says "NOT USABLE"
// if a date is said or shown anywhere, or if that question is missing (demoProblems).
//
// The caller's lines are spoken by the same engine in another of its voices (told to read the
// line exactly), so the caller sounds like a person and not like a computer's reading voice. The
// call's sound is then put together from the pieces in order (her turn, a short gap, the caller's
// line, a short gap, ...): the waits of a live call are not kept, so the file is as short as it
// can honestly be, and every time in the JSON is the piece's own place in the file, exactly.
//
// Before running it, start the web app with the LIVE demo on, no stand-in for the model, and the
// tests' own model key (T-224: through with-test-key.mjs):
//   DEMO_LIVE=true DEMO_RECORDING=true ASSISTANT_OPEN=all CALENDAR_OPEN=all \
//   NEXT_PUBLIC_TURNSTILE_SITE_KEY=1x00000000000000000000AA TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA \
//   node scripts/checks/with-test-key.mjs pnpm dev:web
// T-224 (E3): THE TESTS' OWN MODEL KEY ONLY. This script stops at once unless GEMINI_API_KEY_TEST is in
// apps/web/.env.local and in apps/worker/.dev.vars. The local worker then asks with it by itself; the
// web app reads GEMINI_API_KEY, so START THE WEB APP THROUGH `node scripts/checks/with-test-key.mjs`
// (it hands the web app the tests' own key under that name). This script cannot see into a running server.
// The caller's voice is asked for from here with the same key.
// Then:
//   PLAYWRIGHT_DIR=$PWD/.checks/browser npx tsx scripts/hardcore-test/record-demo-t220.mts us
//   PLAYWRIGHT_DIR=$PWD/.checks/browser npx tsx scripts/hardcore-test/record-demo-t220.mts gb
// (gb sets the LOCAL example business to the United Kingdom for the run and puts it back after.)
// Add --dry to keep the files in results/t220 only and leave the site's own untouched.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { h } from './t201/harness.mts'
import { ROOT } from './lib.mjs'
import { DEMO_TENANT_ID } from '../../packages/shared/src/demo'
import { DEMO_BUSINESS_NAME } from '../../packages/shared/src/demo'
import { getRegion, type RegionCode } from '../../packages/shared/src/regions'
import { resolveModelRoute, getLivePrice } from '../../packages/shared/src/ai-models'
import { LIVE_TOKEN_URL, liveSocketUrl } from '../../apps/web/src/lib/assistant/config'
import { aboutOf, actionLine } from '../../apps/web/src/lib/assistant/handover'
import { spokenText } from '../../apps/web/src/lib/assistant/turn-rules'
import { DEMO_CARD_TIMES, demoProblems, type DemoCall, type DemoCard, type DemoLine } from '../../apps/web/src/lib/marketing/murph-demo/index'
import { DEMO_SAMPLE } from '../../apps/web/src/lib/assistant/demo'
import { requireTestModelKey } from '../checks/model-key.mjs'

const testKeys = requireTestModelKey({ servers: true })
const { app, rows, patch } = h
const market = (process.argv[2] ?? 'us').toLowerCase()
const region: RegionCode = market === 'gb' || market === 'uk' ? 'GB' : 'US'
const dry = process.argv.includes('--dry')
const outDir = path.join(ROOT, 'scripts/hardcore-test/results/t220')
mkdirSync(outDir, { recursive: true })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const RATE = 24_000
const bytesToSeconds = (bytes: number) => bytes / (RATE * 2)

// the tests' own key, or nothing at all (T-224: there is no falling back to the main key)
const apiKey = testKeys.gemini
const model = resolveModelRoute('voice_call', process.env).model
/** The caller's voice: one of the engine's own, and not hers */
const CALLER_VOICE = process.env.DEMO_CALLER_VOICE || 'Charon'

// ---- the caller's side of the call ----
const CALLER_LINES = [
  "Hi. Could I get a price for interior painting? It's three rooms, with standard height ceilings.",
  "That sounds good. No need to email it. Could someone come round this week to take a look?",
  'The first one works for me.',
  "One more thing. Could you let the team know the side gate is locked, so they'll need to ring the bell?",
  "No, that's everything. Thanks, bye.",
]

const wav = (pcm: Buffer): Buffer => {
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(RATE, 24)
  header.writeUInt32LE(RATE * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([header, pcm])
}
const silence = (seconds: number) => Buffer.alloc(Math.round(seconds * RATE) * 2)
/** Quiet at the two ends of a piece is cut down to a breath, so the gaps in the file are the ones put there on purpose */
function trimmed(pcm: Buffer, keep = 0.06): Buffer {
  const loud = (i: number) => Math.abs(pcm.readInt16LE(i)) > 500
  let a = 0
  let b = pcm.length - 2
  while (a < b && !loud(a)) a += 2
  while (b > a && !loud(b)) b -= 2
  const pad = Math.round(keep * RATE) * 2
  return pcm.subarray(Math.max(0, a - pad), Math.min(pcm.length, b + 2 + pad))
}

/** One line in the caller's voice: the engine, told to read it exactly, with no tools and no microphone */
async function callerSays(text: string): Promise<{ pcm: Buffer; heard: string }> {
  const at = (s: number) => new Date(Date.now() + s * 1000).toISOString()
  const minted = await fetch(LIVE_TOKEN_URL, {
    method: 'POST',
    headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      uses: 1,
      newSessionExpireTime: at(60),
      expireTime: at(120),
      bidiGenerateContentSetup: {
        model: `models/${model}`,
        generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: CALLER_VOICE } } } },
        systemInstruction: { parts: [{ text: `You are recording one line for a sample phone call. You are a homeowner ringing a local business. When you are told to speak, say exactly this, word for word, in a natural, relaxed, everyday voice, and nothing before or after it: "${text}"` }] },
        outputAudioTranscription: {},
      },
    }),
  })
  const token = ((await minted.json().catch(() => null)) as { name?: string } | null)?.name
  if (!minted.ok || !token) throw new Error(`the engine gave no token for the caller's line (status ${minted.status})`)
  return await new Promise((resolve, reject) => {
    const socket = new WebSocket(liveSocketUrl(token))
    socket.binaryType = 'arraybuffer'
    const sound: Buffer[] = []
    let heard = ''
    const limit = setTimeout(() => { socket.close(); reject(new Error('the caller\'s line took too long')) }, 40_000)
    socket.onopen = () => socket.send(JSON.stringify({ setup: { model: `models/${model}` } }))
    socket.onerror = () => reject(new Error('the caller\'s line could not be made'))
    socket.onclose = (e) => { if (sound.length === 0) reject(new Error(`the engine closed (${e.code} ${e.reason})`)) }
    socket.onmessage = (e: MessageEvent<ArrayBuffer | string>) => {
      const m = JSON.parse(typeof e.data === 'string' ? e.data : Buffer.from(e.data).toString('utf8')) as { setupComplete?: unknown; serverContent?: { modelTurn?: { parts?: Array<{ inlineData?: { data?: string } }> }; outputTranscription?: { text?: string }; turnComplete?: boolean } }
      if (m.setupComplete !== undefined) socket.send(JSON.stringify({ realtimeInput: { text: '[System note: say your line now.]' } }))
      for (const part of m.serverContent?.modelTurn?.parts ?? []) if (part.inlineData?.data) sound.push(Buffer.from(part.inlineData.data, 'base64'))
      if (m.serverContent?.outputTranscription?.text) heard += m.serverContent.outputTranscription.text
      if (m.serverContent?.turnComplete) {
        clearTimeout(limit)
        socket.close()
        resolve({ pcm: trimmed(Buffer.concat(sound)), heard: heard.replace(/\s+/g, ' ').trim() })
      }
    }
  })
}

// ---- the market: the local example business as that market's, for this run ----
const tenantBefore = (await rows('tenants', `id=eq.${DEMO_TENANT_ID}&select=region,currency,time_zone`))[0] as { region: string; currency: string; time_zone: string | null } | undefined
if (!tenantBefore) throw new Error('the example business is not in the local database')
const def = getRegion(region)
await patch('tenants', `id=eq.${DEMO_TENANT_ID}`, { region, currency: def.currency, time_zone: region === 'GB' ? 'Europe/London' : 'America/New_York' })
// the demo calls the checks made today count toward the day's limit of the demo on this machine
await fetch(`${h.cfg.supabaseUrl}/rest/v1/assistant_calls?tenant_id=eq.${DEMO_TENANT_ID}&kind=eq.demo`, { method: 'DELETE', headers: { apikey: h.cfg.serviceKey, Authorization: `Bearer ${h.cfg.serviceKey}` } })

let callerSeconds = 0
try {
  console.log(`market ${region} (${def.currency}); engine ${model}; the caller's voice ${CALLER_VOICE}`)
  const caller: Array<{ text: string; pcm: Buffer }> = []
  for (const text of CALLER_LINES) {
    let made = await callerSays(text)
    // read wrongly (words added or left out): once more
    const close = (a: string, b: string) => a.toLowerCase().replace(/[^a-z0-9 ]/g, '') === b.toLowerCase().replace(/[^a-z0-9 ]/g, '')
    for (let i = 0; i < 3 && !close(made.heard, text); i++) made = await callerSays(text)
    console.log(`  caller (${bytesToSeconds(made.pcm.length).toFixed(1)} s): ${made.heard}${close(made.heard, text) ? '' : '   <-- NOT the line as written'}`)
    caller.push({ text, pcm: made.pcm })
    callerSeconds += bytesToSeconds(made.pcm.length)
  }

  // ---- the call, in a browser, on the local stack ----
  const { browserDeps } = await import('./browser.mjs')
  const browser = await browserDeps().chromium.launch({ channel: 'chrome', args: ['--autoplay-policy=no-user-gesture-required'] })
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  await ctx.addInitScript(`
    navigator.mediaDevices.getUserMedia = async function () {
      const audio = new AudioContext()
      const out = audio.createMediaStreamDestination()
      window.__play = async (b64) => {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
        const buffer = await audio.decodeAudioData(bytes.buffer)
        const source = audio.createBufferSource()
        source.buffer = buffer
        source.connect(out)
        source.start()
        return buffer.duration
      }
      return out.stream
    }
  `)
  const p = await ctx.newPage()
  p.on('pageerror', (e) => console.log('page error:', e.message))

  /** Everything of hers, in the order it came, each marked with the turn of the call it belongs to */
  type Piece = { seg: number; kind: 'sound'; pcm: Buffer } | { seg: number; kind: 'words'; text: string } | { seg: number; kind: 'tool'; name: string } | { seg: number; kind: 'card'; card: DemoCard }
  const pieces: Piece[] = []
  let seg = 0
  /** How many of the caller's lines were played into the call */
  let played = 0
  p.on('websocket', (ws) => {
    if (!ws.url().includes('generativelanguage')) return
    ws.on('framereceived', (frame) => {
      try {
        const m = JSON.parse(typeof frame.payload === 'string' ? frame.payload : frame.payload.toString('utf8')) as { serverContent?: { modelTurn?: { parts?: Array<{ inlineData?: { data?: string } }> }; outputTranscription?: { text?: string } }; toolCall?: { functionCalls?: Array<{ name?: string }> } }
        for (const part of m.serverContent?.modelTurn?.parts ?? []) if (part.inlineData?.data) pieces.push({ seg, kind: 'sound', pcm: Buffer.from(part.inlineData.data, 'base64') })
        if (m.serverContent?.outputTranscription?.text) pieces.push({ seg, kind: 'words', text: m.serverContent.outputTranscription.text })
        for (const call of m.toolCall?.functionCalls ?? []) pieces.push({ seg, kind: 'tool', name: String(call.name) })
      } catch {
        // not one of hers
      }
    })
  })
  const toolAnswers: Array<{ name: string; response: Record<string, unknown>; card: unknown }> = []
  p.on('response', async (r) => {
    if (!new URL(r.url()).pathname.endsWith('/api/public/assistant/tool')) return
    const sent = JSON.parse(r.request().postData() ?? '{}') as { name?: string; args?: Record<string, unknown> }
    const json = (await r.json().catch(() => null)) as { response?: Record<string, unknown>; card?: DemoCard } | null
    toolAnswers.push({ name: String(sent.name), response: json?.response ?? {}, card: json?.card ?? null })
    // (a message's own small confirmation is left out: what the business is sent is shown in its place, below)
    // (a free time's id is the made-up slot's date: the file keeps a plain one, so that it holds no date at all)
    const shown = (card: DemoCard): DemoCard => (card.type === 'times' ? { ...card, slots: card.slots.slice(0, DEMO_CARD_TIMES).map((slot, i) => ({ id: `time-${i + 1}`, when: slot.when })) } : card)
    if (json?.card && sent.name !== 'take_message') pieces.push({ seg, kind: 'card', card: shown(json.card) })
    // what she passes on is drawn in the player as the thing the business is sent
    if (sent.name === 'take_message' && json?.response) {
      const promise = String((json.response as { tellTheCaller?: unknown; whatHappensNext?: unknown }).tellTheCaller ?? (json.response as { whatHappensNext?: unknown }).whatHappensNext ?? '')
      pieces.push({ seg, kind: 'card', card: { type: 'handover', action: actionLine({ kind: 'message', // (a demo call's promise is always "today": the line the business reads says the same)
          urgency: 'today', about: aboutOf(sent.args?.about), who: { name: '' } }), promise: promise.replace(/^.*?(Someone from)/, '$1').replace(DEMO_SAMPLE.anythingElse, '').trim() } })
    }
  })

  await p.goto(`${app}/murph`, { waitUntil: 'networkidle' })
  await p.locator('[data-testid=murph-demo] [data-testid=talk-to-assistant]').first().click()
  await p.locator('[data-testid=call-end]').waitFor({ timeout: 60_000 })
  const state = () => p.locator('[data-testid=call-state]').innerText().catch(() => '')
  const stage = () => p.locator('[data-testid=assistant]').first().getAttribute('data-stage').catch(() => null)
  async function herTurn(maxMs = 45_000) {
    const until = Date.now() + maxMs
    let spoke = false
    let quietSince = 0
    while (Date.now() < until) {
      if ((await stage()) !== 'live') return
      if ((await state()).includes('speaking')) {
        spoke = true
        quietSince = 0
      } else if (spoke) {
        quietSince ||= Date.now()
        if (Date.now() - quietSince > 1800) return
      }
      await sleep(80)
    }
  }
  await herTurn()
  for (const line of caller) {
    if ((await stage()) !== 'live') break
    seg += 1
    played += 1
    const seconds = (await p.evaluate(`window.__play(${JSON.stringify(wav(line.pcm).toString('base64'))})`)) as number
    await sleep(seconds * 1000 + 200)
    await herTurn()
  }
  await sleep(1500)
  if ((await stage()) === 'live') await p.locator('[data-testid=call-end]').click().catch(() => undefined)
  await sleep(2500)
  await browser.close()

  // ---- put the file together, and time everything by its own place in it ----
  const GAP_AFTER_HER = 0.35
  const GAP_AFTER_CALLER = 0.55
  const TOOL_PAUSE = 0.45
  const out: Buffer[] = []
  let clock = 0
  const add = (pcm: Buffer) => { out.push(pcm); clock += bytesToSeconds(pcm.length) }
  const lines: DemoLine[] = []
  const cards: DemoCall['cards'] = []
  const turns = Math.max(played, ...pieces.map((x) => x.seg), 0)
  for (let s = 0; s <= turns; s++) {
    const mine = pieces.filter((x) => x.seg === s)
    const turnStart = clock
    // each run of her words is placed where the sound stood when it arrived
    const said: Array<{ at: number; text: string }> = []
    let soundSoFar = false
    for (const piece of mine) {
      if (piece.kind === 'sound') { add(piece.pcm); soundSoFar = true }
      else if (piece.kind === 'words') said.push({ at: clock, text: piece.text })
      else if (piece.kind === 'tool' && soundSoFar) add(silence(TOOL_PAUSE))
      else if (piece.kind === 'card') cards.push({ at: Math.round((clock + 0.15) * 100) / 100, card: piece.card })
    }
    const turnEnd = clock
    // her words as sentences, each beginning where its first word arrived
    const whole = said.map((x) => x.text).join('')
    const starts: number[] = []
    for (const x of said) for (let i = 0; i < x.text.length; i++) starts.push(x.at)
    const sentences = whole.match(/[^.?!]+[.?!]+["']?\s*|[^.?!]+$/g) ?? []
    let index = 0
    const mineLines: DemoLine[] = []
    for (const sentence of sentences) {
      const text = spokenText(sentence).replace(/\s+/g, ' ').trim()
      const at = starts[Math.min(index, starts.length - 1)] ?? turnStart
      index += sentence.length
      if (!text) continue
      const last = mineLines[mineLines.length - 1]
      // a short sentence joins the one before it: a line of the player is a breath, not a word
      if (last && (last.text.length < 40 || text.length < 22)) last.text = `${last.text} ${text}`
      else mineLines.push({ who: 'her', start: at, end: turnEnd, text })
    }
    mineLines.forEach((line, i) => {
      line.start = Math.round(Math.max(i === 0 ? turnStart : mineLines[i - 1]!.start + 0.4, Math.min(line.start, turnEnd - 0.3)) * 100) / 100
      if (i > 0) mineLines[i - 1]!.end = line.start
    })
    if (mineLines.length > 0) {
      mineLines[0]!.start = Math.round(turnStart * 100) / 100
      mineLines[mineLines.length - 1]!.end = Math.round(turnEnd * 100) / 100
      lines.push(...mineLines)
      add(silence(GAP_AFTER_HER))
    }
    const next = caller[s]
    if (next && s < played) {
      const start = clock
      add(next.pcm)
      lines.push({ who: 'caller', start: Math.round(start * 100) / 100, end: Math.round(clock * 100) / 100, text: next.text })
      add(silence(GAP_AFTER_CALLER))
    }
  }
  // the file ends on her last word, not on a gap
  while (out.length > 0 && out[out.length - 1]!.every((b) => b === 0)) clock -= bytesToSeconds(out.pop()!.length)
  const duration = Math.round(clock * 100) / 100
  for (const line of lines) {
    line.end = Math.min(line.end, duration)
    line.start = Math.min(line.start, line.end - 0.2)
  }
  cards.sort((a, b) => a.at - b.at)

  // ---- what it cost: the call's own record, and the caller's lines at the engine's price for sound ----
  const kept = (await rows('assistant_calls', `tenant_id=eq.${DEMO_TENANT_ID}&kind=eq.demo&select=cost_json,voice,seconds&order=started_at.desc&limit=1`))[0] as { cost_json?: { usd?: number | null }; voice?: string; seconds?: number } | undefined
  const price = getLivePrice(model)
  // about 25 tokens of sound a second (the engine's own figure): the caller's lines are sound out
  const callerUsd = price ? (callerSeconds * 25 * price.audioOutPerMTok) / 1_000_000 : 0
  const costUsd = kept?.cost_json?.usd != null ? Math.round((kept.cost_json.usd + callerUsd) * 1000) / 1000 : null

  const call: DemoCall = { region, audio: `/murph-demo/${region.toLowerCase()}.m4a`, duration, business: DEMO_BUSINESS_NAME, lines, cards, made: { on: new Date().toISOString().slice(0, 10), model, voice: kept?.voice ?? '', costUsd } }
  console.log(`\nTHE CALL (${duration.toFixed(1)} s; the live call took ${kept?.seconds ?? '?'} s; it cost about $${costUsd ?? '?'}):`)
  for (const line of lines) console.log(`  ${line.start.toFixed(1).padStart(5)}  ${line.who === 'her' ? 'her   ' : 'caller'}  ${line.text}`)
  console.log('\nCARDS:')
  for (const c of cards) console.log(`  ${c.at.toFixed(1).padStart(5)}  ${c.card.type}  ${JSON.stringify(c.card).slice(0, 160)}`)
  console.log('\nHER TOOLS:', toolAnswers.map((t) => t.name).join(', '))
  const problems = demoProblems(call)
  console.log(problems.length === 0 ? '\nThe recording is sound.' : `\nNOT USABLE:\n  - ${problems.join('\n  - ')}`)

  const wavFile = path.join(outDir, `${region.toLowerCase()}.wav`)
  writeFileSync(wavFile, wav(Buffer.concat(out)))
  writeFileSync(path.join(outDir, `${region.toLowerCase()}.json`), JSON.stringify(call, null, 2))
  writeFileSync(path.join(outDir, `${region.toLowerCase()}-tools.json`), JSON.stringify(toolAnswers, null, 2))
  if (problems.length === 0 && !dry) {
    const m4a = path.join(ROOT, 'apps/web/public/murph-demo', `${region.toLowerCase()}.m4a`)
    // the Mac's own encoder: AAC in an MPEG-4 file, which every current browser plays
    execFileSync('afconvert', ['-f', 'm4af', '-d', 'aac', '-b', '64000', wavFile, m4a])
    const file = path.join(ROOT, 'apps/web/src/lib/marketing/murph-demo/recordings.json')
    const all = JSON.parse(readFileSync(file, 'utf8')) as Record<string, DemoCall>
    all[region] = call
    writeFileSync(file, `${JSON.stringify(all, null, 2)}\n`)
    console.log(`\nwritten: ${m4a} and recordings.json (${region})`)
  } else console.log(`\nkept only in ${outDir} (${dry ? '--dry' : 'not usable'}): the site's own files are untouched`)
} finally {
  await patch('tenants', `id=eq.${DEMO_TENANT_ID}`, tenantBefore)
}
process.exit(0)
