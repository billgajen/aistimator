/**
 * T-225 (A3, D2): Murph's three model calls.
 *
 *   - the notes of a call and the two knowledge models are asked at most twice inside the limit
 *     each already had, and a final failure is logged and the owner alerted (never swallowed);
 *   - a caller on a live call never waits longer than before (the look-up's 8 seconds);
 *   - the referee keeps its one request in two seconds, and a failure is no longer silent;
 *   - a handover's reminder that could not be scheduled is said.
 * When the model answers the first time, nothing changes: one request, the same one.
 *
 * No model is asked here: every request is a scripted `fetch`.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const alerts: Array<{ alert: { kind: string; details: Record<string, string | number> }; options?: { claimAs?: string } }> = []
vi.mock('@/lib/ops-alert', () => ({
  alertInBackground: (alert: { kind: string; details: Record<string, string | number> }, options?: { claimAs?: string }) => void alerts.push({ alert, options }),
}))

import { BUSY_PAUSE_MS, LABEL_SECOND_ASK_MS } from '@/lib/ai/ask'
import type { CallEvent } from '@/lib/assistant/calls'
import { FACTS_TIMEOUT_MS, LOOKUP_SECOND_ASK_MS, LOOKUP_TIMEOUT_MS, SCAN_TIMEOUT_MS, drawFacts, lookUp, readScan } from '@/lib/assistant/knowledge-model'
import { corpusFor } from '@/lib/assistant/knowledge-rules'
import { NOTES_SECOND_ASK_MS, NOTES_TIMEOUT_MS, notesFromRecord, writeNotes } from '@/lib/assistant/notes'
import { askReferee } from '@/lib/assistant/referee-model'
import { VOICE_GUARD } from '@/lib/assistant/guard-config'

const ROOT = join(__dirname, '..', '..', '..', '..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')

type Init = RequestInit & { headers: Record<string, string>; body: string }
const says = (text: string, usage: Record<string, number> = {}) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }], usageMetadata: usage }), { status: 200 })
/** A scripted `fetch`: each call takes the next step; the last step repeats */
function scripted(...steps: Array<() => Response | Promise<Response>>) {
  const calls: Array<{ url: string; init: Init }> = []
  const fetchImpl = (async (url: string, init: Init) => {
    calls.push({ url, init })
    return steps[Math.min(calls.length - 1, steps.length - 1)]!()
  }) as unknown as typeof fetch
  return { fetchImpl, calls }
}
/** A request that never answers, and stops when it is told to */
function never() {
  const seen = { asked: 0, stopped: 0 }
  const fetchImpl = ((_url: string, init: RequestInit) => {
    seen.asked++
    return new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => {
        seen.stopped++
        reject(Object.assign(new Error('stopped'), { name: 'AbortError' }))
      })
    })
  }) as unknown as typeof fetch
  return { fetchImpl, seen }
}
const busy = () => new Response('{"error":"busy"}', { status: 503 })

let errors: string[] = []
beforeEach(() => {
  alerts.length = 0
  errors = []
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void errors.push(args.map(String).join(' ')))
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

// ---------------------------------------------------------------------------------------------
describe('the notes of a call (call_notes)', () => {
  const money = { currency: 'USD', locale: 'en-US' }
  const events: CallEvent[] = [{ at: 't1', kind: 'estimate', text: 'Service A', data: { total: 450 } }]
  const input = { business: 'Harlow Works', transcript: [{ who: 'caller' as const, text: 'How much for the zebra-striped back wall?', at: 4 }], events, contact: null, ...money }
  const WRITTEN = JSON.stringify({ wanted: 'A price for the back wall.', jobDetails: ['About 400 square feet'], promised: [], couldNotAnswer: [], complaints: [], nextStep: 'Nothing to do.' })

  it('the model answers the first time: one request, the same one as before, and nothing is logged', async () => {
    const model = scripted(() => says(WRITTEN))
    const notes = await writeNotes(input, { apiKey: 'test-key', fetchImpl: model.fetchImpl })
    expect(notes.written).toBe(true)
    expect(notes.wanted).toBe('A price for the back wall.')
    expect(model.calls).toHaveLength(1)
    const { init } = model.calls[0]!
    expect(init.method).toBe('POST')
    expect(init.headers).toEqual({ 'Content-Type': 'application/json', 'x-goog-api-key': 'test-key' })
    const body = JSON.parse(init.body) as { contents: Array<{ role: string; parts: Array<{ text: string }> }>; generationConfig: { maxOutputTokens: number; responseMimeType: string } }
    expect(body.contents).toHaveLength(1)
    expect(body.contents[0]!.role).toBe('user')
    expect(body.generationConfig).toMatchObject({ maxOutputTokens: 1500, responseMimeType: 'application/json' })
    expect(errors).toEqual([])
    expect(alerts).toEqual([])
  })

  it('a busy answer, or one that cannot be read, is asked once more, and the second answer is used', async () => {
    const afterBusy = scripted(busy, () => says(WRITTEN))
    expect((await writeNotes(input, { apiKey: 'k', fetchImpl: afterBusy.fetchImpl })).written).toBe(true)
    expect(afterBusy.calls).toHaveLength(2)
    expect(afterBusy.calls[1]!.init.body).toBe(afterBusy.calls[0]!.init.body)
    const afterJunk = scripted(() => says('Here are your notes, I hope they help'), () => says(WRITTEN))
    expect((await writeNotes(input, { apiKey: 'k', fetchImpl: afterJunk.fetchImpl })).written).toBe(true)
    expect(afterJunk.calls).toHaveLength(2)
    expect(errors).toEqual([])
    expect(alerts).toEqual([])
  })

  it('no answer after the second try: the notes are the record\'s alone, as before, and that is now said', async () => {
    const model = scripted(busy)
    const notes = await writeNotes(input, { apiKey: 'k', fetchImpl: model.fetchImpl })
    expect(notes).toEqual(notesFromRecord(events, null, money))
    expect(notes.written).toBe(false)
    // never a third request
    expect(model.calls).toHaveLength(2)
    expect(errors).toEqual(["[Assistant] no answer from the model: ModelStatus503; the notes were made from the call's record alone"])
    expect(alerts).toHaveLength(1)
    expect(alerts[0]!.options).toEqual({ claimAs: 'ai_no_answer:call_notes' })
    // nothing the caller said is in the line or the alert
    expect(JSON.stringify([errors, alerts])).not.toContain('zebra')
  })

  it('a refused key is not asked again; no key or nothing said asks no model at all', async () => {
    const refused = scripted(() => new Response('{}', { status: 403 }))
    expect((await writeNotes(input, { apiKey: 'k', fetchImpl: refused.fetchImpl })).written).toBe(false)
    expect(refused.calls).toHaveLength(1)
    expect(errors[0]).toContain('ModelStatus403')
    const none = scripted(() => says(WRITTEN))
    expect((await writeNotes(input, { apiKey: '', fetchImpl: none.fetchImpl })).written).toBe(false)
    expect((await writeNotes({ ...input, transcript: [] }, { apiKey: 'k', fetchImpl: none.fetchImpl })).written).toBe(false)
    expect(none.calls).toHaveLength(0)
    expect(alerts).toHaveLength(1)
  })

  it('never longer than before: a model that never answers is given up on at the old 20 seconds, both requests stopped', async () => {
    vi.useFakeTimers()
    expect(NOTES_TIMEOUT_MS).toBe(20_000)
    const model = never()
    let done = false
    const run = writeNotes(input, { apiKey: 'k', fetchImpl: model.fetchImpl }).then((notes) => {
      done = true
      return notes
    })
    await vi.advanceTimersByTimeAsync(NOTES_SECOND_ASK_MS - 1)
    expect(model.seen.asked).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(model.seen.asked).toBe(2)
    await vi.advanceTimersByTimeAsync(NOTES_TIMEOUT_MS - NOTES_SECOND_ASK_MS - 1)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect((await run).written).toBe(false)
    expect(model.seen).toEqual({ asked: 2, stopped: 2 })
    expect(errors).toHaveLength(1)
  })
})

// ---------------------------------------------------------------------------------------------
describe('the knowledge models (knowledge_lookup on a call, knowledge_learn in setup)', () => {
  const corpus = corpusFor([{ sourceId: 'src_doc', kind: 'document' as const, label: 'Warranty.pdf', body: 'All work is guaranteed for two years.' }])
  const FOUND = JSON.stringify({ found: true, answer: 'All our work is guaranteed for two years.', section: 1, about: 'business' })

  it('the limits are the ones each call had, and the second request of a look-up comes at 3.5 seconds', () => {
    expect([LOOKUP_TIMEOUT_MS, FACTS_TIMEOUT_MS, SCAN_TIMEOUT_MS]).toEqual([8_000, 40_000, 45_000])
    expect(LOOKUP_SECOND_ASK_MS).toBe(LABEL_SECOND_ASK_MS)
    expect(LOOKUP_SECOND_ASK_MS).toBe(3_500)
  })

  it('a look-up that is answered the first time is one request, and its use is counted as before', async () => {
    const model = scripted(() => says(FOUND, { promptTokenCount: 5000, cachedContentTokenCount: 4000, candidatesTokenCount: 40, thoughtsTokenCount: 10 }))
    const looked = await lookUp(corpus, 'How long is the guarantee?', { apiKey: 'k', fetchImpl: model.fetchImpl })
    expect(looked.asked).toBe(true)
    expect(looked.answer).toMatchObject({ found: true })
    expect(looked.use).toMatchObject({ tokensIn: 5000, cachedIn: 4000, tokensOut: 50 })
    expect(model.calls).toHaveLength(1)
    expect(model.calls[0]!.init.headers).toEqual({ 'Content-Type': 'application/json', 'x-goog-api-key': 'k' })
    expect(errors).toEqual([])
  })

  it('a busy provider is given a moment and asked once more: the caller gets the answer where she used to hear "the team will confirm"', async () => {
    vi.useFakeTimers()
    const model = scripted(busy, () => says(FOUND))
    const run = lookUp(corpus, 'How long is the guarantee?', { apiKey: 'k', fetchImpl: model.fetchImpl })
    await vi.advanceTimersByTimeAsync(BUSY_PAUSE_MS)
    const looked = await run
    expect(looked.asked).toBe(true)
    expect(looked.answer).toMatchObject({ found: true })
    expect(model.calls).toHaveLength(2)
    expect(model.calls[1]!.init.body).toBe(model.calls[0]!.init.body)
    expect(errors).toEqual([])
    expect(alerts).toEqual([])
  })

  it('a caller never waits longer than the old 8 seconds: asked again at 3.5 s, given up on at 8 s, both stopped, and it is said', async () => {
    vi.useFakeTimers()
    const model = never()
    let done = false
    const run = lookUp(corpus, 'Do you fit zebra-striped units?', { apiKey: 'k', fetchImpl: model.fetchImpl }).then((looked) => {
      done = true
      return looked
    })
    await vi.advanceTimersByTimeAsync(LOOKUP_SECOND_ASK_MS)
    expect(model.seen.asked).toBe(2)
    await vi.advanceTimersByTimeAsync(LOOKUP_TIMEOUT_MS - LOOKUP_SECOND_ASK_MS - 1)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    const looked = await run
    // nothing is asserted to the caller: "not found", and she says the team will confirm
    expect(looked).toMatchObject({ asked: false, answer: { found: false, why: 'not_found' } })
    expect(model.seen).toEqual({ asked: 2, stopped: 2 })
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch(/^\[Assistant\] no answer from the model: \w+; the caller was told the team will confirm$/)
    expect(alerts[0]!.options).toEqual({ claimAs: 'ai_no_answer:knowledge_lookup' })
    expect(JSON.stringify([errors, alerts])).not.toContain('zebra')
  })

  it('drawing facts and reading a scan: one more try on a failure, and a final failure is said, not swallowed', async () => {
    const sections = corpus.sections
    const facts = scripted(busy)
    const drawn = await drawFacts({ business: 'Harlow Works', what: 'the document Warranty.pdf', sections }, { apiKey: 'k', fetchImpl: facts.fetchImpl })
    expect(drawn).toMatchObject({ ok: false, facts: [] })
    expect(facts.calls).toHaveLength(2)
    const scan = scripted(() => {
      throw new TypeError('fetch failed')
    })
    expect(await readScan({ bytes: new Uint8Array([1, 2, 3]), contentType: 'application/pdf' }, { apiKey: 'k', fetchImpl: scan.fetchImpl })).toBeNull()
    expect(scan.calls).toHaveLength(2)
    expect(errors).toEqual([
      '[Assistant] no answer from the model: ModelStatus503; no facts were drawn from the source; it keeps its text and can be tried again',
      '[Assistant] no answer from the model: TypeError; the scanned document was not read',
    ])
    expect(alerts.map((a) => a.options?.claimAs)).toEqual(['ai_no_answer:knowledge_learn', 'ai_no_answer:knowledge_learn'])
    // the second try can answer
    const second = scripted(busy, () => says('The text of the scanned page.'))
    expect(await readScan({ bytes: new Uint8Array([1, 2, 3]), contentType: 'application/pdf' }, { apiKey: 'k', fetchImpl: second.fetchImpl })).toBe('The text of the scanned page.')
    // nothing to read, or no key: no model is asked, and nothing is reported
    const none = scripted(() => says('[]'))
    expect((await drawFacts({ business: 'Harlow Works', what: 'x', sections: [] }, { apiKey: 'k', fetchImpl: none.fetchImpl })).ok).toBe(true)
    expect((await lookUp(corpus, 'x', { apiKey: '', fetchImpl: none.fetchImpl })).asked).toBe(false)
    expect(none.calls).toHaveLength(0)
    expect(alerts).toHaveLength(2)
  })
})

// ---------------------------------------------------------------------------------------------
describe('the referee (call_referee): two seconds on a live call', () => {
  const PROMPT = 'The caller said: zebra-striped words'

  it('a failure is still "no label" after ONE request, and is no longer silent', async () => {
    expect(VOICE_GUARD.refereeTimeoutMs).toBe(2_000)
    const down = scripted(() => new Response('{}', { status: 500 }))
    expect((await askReferee(PROMPT, 'k', { fetchImpl: down.fetchImpl })).label).toBeNull()
    expect(down.calls).toHaveLength(1)
    const broken = scripted(() => {
      throw new TypeError('fetch failed')
    })
    expect((await askReferee(PROMPT, 'k', { fetchImpl: broken.fetchImpl })).label).toBeNull()
    expect(broken.calls).toHaveLength(1)
    const slow = never()
    expect((await askReferee(PROMPT, 'k', { fetchImpl: slow.fetchImpl, timeoutMs: 40 })).label).toBeNull()
    expect(slow.seen.asked).toBe(1)
    expect(errors).toEqual(['[Assistant] the referee gave no label: 500', '[Assistant] the referee gave no label: TypeError', '[Assistant] the referee gave no label: AbortError'])
    expect(errors.join('\n')).not.toContain('zebra')
    // no alert from a live call's protection: it fails open on purpose (AD-060)
    expect(alerts).toEqual([])
  })

  it('an answer is read as before, and nothing is logged for it', async () => {
    const model = scripted(() => says(' Abusive.\n', { promptTokenCount: 100, candidatesTokenCount: 2 }))
    const answer = await askReferee(PROMPT, 'k', { fetchImpl: model.fetchImpl })
    expect(answer.label).toBe('abusive')
    expect(answer.tokensIn).toBe(100)
    expect(model.calls).toHaveLength(1)
    expect(errors).toEqual([])
    const source = read('apps/web/src/lib/assistant/referee-model.ts')
    expect(source).toContain('signal: AbortSignal.timeout(timeoutMs)')
    expect(source).not.toMatch(/askTwice|firstAnswer/)
  })
})

// ---------------------------------------------------------------------------------------------
describe('a handover\'s reminder that could not be scheduled', () => {
  it('is said (the worker\'s refusal used to be dropped without a word)', () => {
    const source = read('apps/web/src/lib/assistant/handover-store.ts')
    expect(source).toMatch(/if \(asked === null\) console\.error\("\[Assistant\] a handover's reminder could not be scheduled: the worker did not take it"\)/)
    expect(source).not.toMatch(/scheduleReminder\([^\n]*\)\.catch\(\(\) => undefined\)/)
  })
})
