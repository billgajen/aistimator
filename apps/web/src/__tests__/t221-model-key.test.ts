/**
 * T-221: the model's key is sent in a header, never in the address.
 * An address is what a proxy, a log line or an error message keeps; a header is not.
 * Each client is run against a stand-in `fetch` and the request it made is read; the one client
 * that is not exported (a route's own) is read as text.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { validateServiceMatch } from '@/lib/ai/service-matcher'
import { classifyPriceIntent } from '@/lib/ai/whatsapp-intent'

const ROOT = join(__dirname, '../../../..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')
const KEY = 'the-secret-key-0123456789'
const HEADER = 'x-goog-api-key'

type Asked = { url: string; headers: Record<string, string> }

/** A `fetch` that answers as the model would, and keeps what it was asked */
function standIn(answer: string): Asked[] {
  const asked: Asked[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown, init?: RequestInit) => {
      asked.push({ url: String(input), headers: Object.fromEntries(new Headers(init?.headers).entries()) })
      return new Response(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: answer }] } }] }), { status: 200, headers: { 'content-type': 'application/json' } })
    })
  )
  return asked
}

function expectKeyInHeaderOnly(asked: Asked[]): void {
  expect(asked.length).toBeGreaterThan(0)
  for (const one of asked) {
    expect(one.url).not.toContain(KEY)
    expect(one.url).not.toContain('key=')
    expect(one.headers[HEADER]).toBe(KEY)
  }
}

describe('T-221 the model key travels in a header', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('service drafting asks no model from the web app at all since T-222: it is a job in the worker, whose client sends the key in a header', () => {
    // (the worker's own test, setup-jobs-t222.test.ts, reads the request its client makes)
    const folder = 'apps/web/src/app/api/services/ai-draft'
    const files = [`${folder}/route.ts`, `${folder}/shared.ts`, ...readdirSync(join(ROOT, folder), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => `${folder}/${d.name}/route.ts`)]
    expect(files.length).toBeGreaterThanOrEqual(7)
    for (const file of files) {
      const text = read(file)
      expect(text, file).not.toContain('generativelanguage')
      expect(text, file).not.toContain('GEMINI_API_KEY')
      expect(text, file).not.toContain(HEADER)
      expect(text, file).not.toContain('fetch(')
    }
    expect(read('apps/worker/src/ai/gemini.ts')).toContain(`'${HEADER}': this.apiKey`)
  })

  it('the service-match check', async () => {
    const asked = standIn(JSON.stringify({ isMatch: true, confidence: 0.9, suggestedServiceId: null, reason: 'Fits.' }))
    const service = { id: 'svc_a', name: 'Service A', description: 'The first service of a made-up business.' }
    await validateServiceMatch('A made-up job, described in enough words to be judged.', service, [service], KEY)
    expectKeyInHeaderOnly(asked)
  })

  it('the WhatsApp price-request check', async () => {
    const asked = standIn(JSON.stringify({ wants_price: false, service_id: null, confidence: 0 }))
    await classifyPriceIntent({ name: 'A made-up business', services: [{ id: 'svc_a', name: 'Service A' }] } as Parameters<typeof classifyPriceIntent>[0], 'How much would it be?', KEY)
    expectKeyInHeaderOnly(asked)
  })

  /**
   * Files that still put the key in the address when this test was written, and were not this
   * test's author's to change (the other half of T-221). The list empties itself: a file on it that
   * no longer does so fails the test until it is taken off, so no file stays excused by mistake.
   */
  const STILL_IN_THE_ADDRESS: string[] = []

  it('no source file of the web app, the worker or the shared package writes a key into an address', () => {
    const inAddress = (text: string) => text.includes('?key=') || text.includes('&key=')
    const found: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name)
        if (name === 'node_modules' || name === '__tests__') continue
        if (statSync(full).isDirectory()) walk(full)
        else if (/\.(ts|tsx|mts|mjs|js)$/.test(name) && inAddress(readFileSync(full, 'utf8'))) found.push(relative(ROOT, full))
      }
    }
    for (const dir of ['apps/web/src', 'apps/worker/src', 'packages/shared/src']) walk(join(ROOT, dir))
    expect(found.sort()).toEqual([...STILL_IN_THE_ADDRESS].sort())
  })

  it('the test customer of the terminal harness, as text', () => {
    for (const file of ['scripts/hardcore-test/customer-sim.mjs']) {
      const text = read(file)
      expect(text, file).not.toContain('?key=')
      expect(text, file).toContain(`'${HEADER}'`)
    }
  })
})
