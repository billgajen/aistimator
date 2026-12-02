// T-218: ONE REAL CALL from the START SCREEN of a quote link, on the local stack, to hear how she
// says her own name. Run by hand, never by the checks: it talks to the real voice engine (a few
// cents).
//
// It needs the web app's development server started with ASSISTANT_OPEN and CALENDAR_OPEN naming
// the business below, NO stand-in for the model (ASSISTANT_AI_BASE_URL unset), and Postmark and
// Expo pointed at this script's stand-in on port 8803 (so nothing is really sent); the worker on
// 8787; and the business left set up by verify-t217.mts (run that first).
//
// What it does: opens the quote link, presses "Talk to …" on the start screen, fills the details
// form, starts the call, and plays three recorded caller lines (made here with the Mac's `say`)
// that make her say her name more than once. It keeps (a) what the engine WROTE of what she said
// (its output transcription) and (b) the SOUND she made, saved as a WAV. Then a second, separate
// model listens to that WAV and writes down what it hears: the name as heard, and what it rhymes
// with. That second answer is the ear's: her own transcription only shows what she meant to say.
//
//   PLAYWRIGHT_DIR=$PWD/.checks/browser npx tsx scripts/hardcore-test/real-call-t218.mts
//
// T-224 (E3): THE TESTS' OWN MODEL KEY ONLY. This script stops at once unless GEMINI_API_KEY_TEST is in
// apps/web/.env.local and in apps/worker/.dev.vars. The local worker then asks with it by itself; the
// web app reads GEMINI_API_KEY, so START THE WEB APP THROUGH `node scripts/checks/with-test-key.mjs`
// (it hands the web app the tests' own key under that name). This script cannot see into a running server.
// The second model, the one that listens to her sound, is asked from here with the same key.
import nodeHttp from 'node:http'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { h } from './t201/harness.mts'
import { ROOT } from './lib.mjs'
import { ASSISTANT_NAME } from '../../packages/shared/src/assistant'
import { requireTestModelKey } from '../checks/model-key.mjs'

const testKeys = requireTestModelKey({ servers: true })
const { app, rows } = h
const TENANT = 'tnt_t217startopen0000000a'
const outDir = path.join(ROOT, 'scripts/hardcore-test/results/t218')
mkdirSync(outDir, { recursive: true })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// nothing is really sent: email and phone notifications land here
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
    res.writeHead(200, { 'Content-Type': 'application/json' })
    // the counters' store: one command or several at once, each answered "1" (nobody is over a limit here)
    if (req.url?.startsWith('/upstash')) return res.end(JSON.stringify(Array.isArray(body) && Array.isArray(body[0]) ? body.map(() => ({ result: 1 })) : { result: 1 }))
    res.end(req.url?.startsWith('/postmark') ? JSON.stringify({ ErrorCode: 0, Message: 'OK', MessageID: 'm-real' }) : JSON.stringify({ data: Array.isArray(body) ? body.map(() => ({ status: 'ok', id: 't' })) : [] }))
  })
})
await new Promise<void>((resolve) => standIn.listen(8803, '127.0.0.1', resolve))

const tenant = (await rows('tenants', `id=eq.${TENANT}&select=name,slug`))[0] as { name: string; slug: string } | undefined
if (!tenant) throw new Error('the business is not set up: run verify-t217.mts first')

// the caller's lines, made here (24 kHz, as the page's microphone would give)
const lines = ['Hi there. Sorry, who am I speaking to? What is your name?', 'Could you say your name once more, slowly, and spell it for me?', 'Thank you. That is all I needed. Goodbye.']
const wavs = lines.map((text, i) => {
  const file = path.join(outDir, `caller-${i + 1}.wav`)
  execFileSync('say', ['-o', file, '--data-format=LEI16@24000', text])
  return readFileSync(file).toString('base64')
})

const { browserDeps } = await import('./browser.mjs')
const browser = await browserDeps().chromium.launch({ channel: 'chrome', args: ['--autoplay-policy=no-user-gesture-required'] })
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } })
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
// what the engine sends: her sound (24 kHz PCM) and what it wrote of it
const sound: Buffer[] = []
let written = ''
p.on('websocket', (ws) => {
  ws.on('framereceived', (frame) => {
    try {
      const m = JSON.parse(typeof frame.payload === 'string' ? frame.payload : frame.payload.toString('utf8')) as { serverContent?: { modelTurn?: { parts?: Array<{ inlineData?: { data?: string } }> }; outputTranscription?: { text?: string } } }
      for (const part of m.serverContent?.modelTurn?.parts ?? []) if (part.inlineData?.data) sound.push(Buffer.from(part.inlineData.data, 'base64'))
      if (m.serverContent?.outputTranscription?.text) written += m.serverContent.outputTranscription.text
    } catch {
      // not one of hers
    }
  })
})

await p.goto(`${app}/quote/${tenant.slug}`, { waitUntil: 'networkidle' })
const talk = p.locator('[data-testid=start-choice][data-choice=talk]')
await talk.waitFor({ timeout: 30_000 })
console.log('the start screen says:', JSON.stringify(await talk.locator('[data-testid=start-choice-title]').innerText()))
await talk.click()
await p.locator('#call-name').fill('Jordan Avery')
await p.locator('#call-email').fill('jordan.avery@example.com')
console.log('the notice under the form:', JSON.stringify(await p.locator('[data-testid=assistant-notice]').first().innerText().catch(() => '')))
await p.getByRole('button', { name: 'Start the call' }).click()
await p.locator('[data-testid=call-end]').waitFor({ timeout: 40_000 })

const state = () => p.locator('[data-testid=call-state]').innerText().catch(() => '')
const stage = () => p.locator('[data-testid=assistant]').getAttribute('data-stage').catch(() => null)
async function herTurn(maxMs = 40_000) {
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
      if (Date.now() - quietSince > 1600) return
    }
    await sleep(80)
  }
}
await herTurn()
for (const wav of wavs) {
  if ((await stage()) !== 'live') break
  const seconds = (await p.evaluate(`window.__play(${JSON.stringify(wav)})`)) as number
  await sleep(seconds * 1000 + 200)
  await herTurn()
}
await sleep(1500)
if ((await stage()) === 'live') await p.click('[data-testid=call-end]')
await p.locator('[data-testid=call-ended]').waitFor({ timeout: 20_000 }).catch(() => undefined)
await browser.close()
standIn.close()

// ---- (a) what the engine wrote of what she said ----
console.log('\nWHAT SHE SAID, as the engine wrote it:\n ', written.replace(/\s+/g, ' ').trim())
const names = written.match(/\b[Mm][a-z]*r[a-z]*ph?[a-z]*\b|\bMurf\w*\b|\bMorph\w*\b|\bMurphy\b/g) ?? []
console.log('every word in it that could be her name:', JSON.stringify(names))
console.log(`written as "${ASSISTANT_NAME}" each time:`, names.length > 0 && names.every((n) => n === ASSISTANT_NAME))

// ---- (b) the sound she made, and what a second model hears in it ----
const pcm = Buffer.concat(sound)
const header = Buffer.alloc(44)
header.write('RIFF', 0)
header.writeUInt32LE(36 + pcm.length, 4)
header.write('WAVEfmt ', 8)
header.writeUInt32LE(16, 16)
header.writeUInt16LE(1, 20)
header.writeUInt16LE(1, 22)
header.writeUInt32LE(24000, 24)
header.writeUInt32LE(48000, 28)
header.writeUInt16LE(2, 32)
header.writeUInt16LE(16, 34)
header.write('data', 36)
header.writeUInt32LE(pcm.length, 40)
const wavFile = path.join(outDir, 'her-voice.wav')
writeFileSync(wavFile, Buffer.concat([header, pcm]))
console.log(`\nher sound: ${(pcm.length / 48000).toFixed(1)} s, kept at ${wavFile}`)

const { geminiModelFor } = await import('../../apps/web/src/lib/ai/models')
// a registry model that takes sound; it is told nothing of what the name should be
const model = geminiModelFor('knowledge_learn')
const asked = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-goog-api-key': testKeys.gemini },
  body: JSON.stringify({
    contents: [
      {
        parts: [
          { inlineData: { mimeType: 'audio/wav', data: Buffer.concat([header, pcm]).toString('base64') } },
          { text: 'Listen to this recording of one speaker on a phone call. 1. Write down, word for word, what she says. 2. She says her own first name. Listening only to the SOUND (do not guess a spelling from context), how many syllables does the name have, what common English word does it rhyme with, and how would you spell the sound you hear? 3. Does she say the name the same way each time?' },
        ],
      },
    ],
    generationConfig: { temperature: 0 },
  }),
})
const heard = (await asked.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>; error?: { message?: string } }
console.log(`\nWHAT A SECOND MODEL HEARS in that sound (${asked.status}):\n`, heard.candidates?.[0]?.content?.parts?.map((x) => x.text).join('') ?? heard.error?.message ?? 'no answer')
process.exit(0)
