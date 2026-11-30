/**
 * T-221: the worker's Gemini client sends its key in a header, never in the address.
 * An address is what a proxy, a log line or an error message keeps; a header is not.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveModelRoute } from '@qolumns/shared'
import { GeminiClient } from '../ai/gemini'

const KEY = 'the-secret-key-0123456789'

type Asked = { url: string; headers: Record<string, string> }

function standIn(status = 200): Asked[] {
  const asked: Asked[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown, init?: RequestInit) => {
      asked.push({ url: String(input), headers: Object.fromEntries(new Headers(init?.headers).entries()) })
      const body = status === 200 ? { candidates: [{ content: { parts: [{ text: 'an answer' }], role: 'model' }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } } : { error: { status: 'INVALID_ARGUMENT' } }
      return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    })
  )
  return asked
}

describe('T-221 the worker asks Gemini with its key in a header', () => {
  afterEach(() => vi.unstubAllGlobals())
  const client = () => new GeminiClient({ apiKey: KEY, model: resolveModelRoute('wording').model })

  it('the address carries no key; the header does', async () => {
    const asked = standIn()
    expect(await client().generateText('a prompt')).toBe('an answer')
    expect(asked).toHaveLength(1)
    expect(asked[0]!.url).not.toContain(KEY)
    expect(asked[0]!.url).not.toContain('key=')
    expect(asked[0]!.url.endsWith(':generateContent')).toBe(true)
    expect(asked[0]!.headers['x-goog-api-key']).toBe(KEY)
    expect(asked[0]!.headers['content-type']).toBe('application/json')
  })

  it('a refused request is reported without the key', async () => {
    standIn(400)
    const failure = await client().generateText('a prompt').then(() => null, (error: unknown) => error as Error)
    expect(failure).toBeInstanceOf(Error)
    expect(String(failure?.message)).not.toContain(KEY)
  })
})
