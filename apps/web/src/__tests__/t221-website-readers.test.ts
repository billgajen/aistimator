/**
 * T-221: the two readers of a business's website (service setup, and what the assistant knows)
 * refuse an address inside our own network, and stop reading a page at their size limit.
 *   - a name is resolved, and EVERY address it resolves to must be public, before anything is asked;
 *   - so is the name of every redirect, each time (a name that answers differently the second time
 *     is refused the second time);
 *   - a page is read as it arrives and counted: past the limit the rest is never read.
 * No network: the name service and the fetch are stand-ins. Site names are made up.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readSite } from '@/lib/assistant/knowledge-read'
import { fetchWebsiteContent, validatePublicUrl } from '@/lib/website-extract'

type Resolved = { address: string; family: 4 | 6 }
const v4 = (address: string): Resolved => ({ address, family: 4 })
const v6 = (address: string): Resolved => ({ address, family: 6 })
const PUBLIC = [v4('93.184.216.34')]
const MAX_PAGE_BYTES = 1_500_000

/** Names and what they resolve to; a name with a list of answers gives the next one each time it is asked */
function nameService(names: Record<string, Resolved[] | Resolved[][]>) {
  const asked: string[] = []
  const turn = new Map<string, number>()
  const lookup = vi.fn(async (hostname: string): Promise<Resolved[]> => {
    asked.push(hostname)
    const answer = names[hostname]
    if (!answer) throw Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' })
    if (answer.length > 0 && Array.isArray(answer[0])) {
      const at = turn.get(hostname) ?? 0
      turn.set(hostname, at + 1)
      const list = answer as Resolved[][]
      return list[Math.min(at, list.length - 1)]!
    }
    return answer as Resolved[]
  })
  return { lookup, asked }
}

const page = (words: string) => `<html><body><main><p>${words.repeat(6)}</p></main></body></html>`
const htmlAnswer = (body: string) => new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })

/** A site as a `fetch`: what each address answers, and every address that was asked */
function site(pages: Record<string, () => Response>) {
  const asked: string[] = []
  const fetchImpl = vi.fn(async (input: unknown) => {
    const url = String(input)
    asked.push(url)
    return (pages[url] ?? (() => new Response('', { status: 404 })))()
  }) as unknown as typeof fetch
  // the reader of service setup asked the world's `fetch` before T-221: a stand-in there too, so nothing here ever reaches a network
  vi.stubGlobal('fetch', fetchImpl)
  return { fetchImpl, asked }
}

/** A page that never ends by itself: `total` bytes in pieces, and how much of it was really taken */
function longPage(total: number, piece = 64 * 1024) {
  const state = { taken: 0, cancelled: false }
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (state.taken >= total) return controller.close()
        state.taken += piece
        controller.enqueue(new Uint8Array(piece).fill(0x61))
      },
      cancel() {
        state.cancelled = true
      },
    },
    { highWaterMark: 0 }
  )
  return { state, answer: () => new Response(body, { status: 200, headers: { 'content-type': 'text/html' } }) }
}

const INTERNAL: Array<[string, Resolved[]]> = [
  ['loopback', [v4('127.0.0.1')]],
  ['private 10/8', [v4('10.0.0.5')]],
  ['private 172.16/12', [v4('172.20.1.1')]],
  ['private 192.168/16', [v4('192.168.1.10')]],
  ['the cloud metadata address', [v4('169.254.169.254')]],
  ['carrier-grade NAT', [v4('100.64.0.1')]],
  ['unspecified', [v4('0.0.0.0')]],
  ['multicast', [v4('224.0.0.1')]],
  ['IPv6 loopback', [v6('::1')]],
  ['IPv6 unique local', [v6('fd00::1')]],
  ['IPv6 link-local', [v6('fe80::1')]],
  ['IPv4-mapped loopback', [v6('::ffff:127.0.0.1')]],
  ['IPv4-mapped metadata, in hex', [v6('::ffff:a9fe:a9fe')]],
  ['one public address and one internal', [v4('93.184.216.34'), v4('10.0.0.5')]],
  ['no address at all', []],
]

afterEach(() => vi.unstubAllGlobals())

describe('T-221 service setup reads a website (lib/website-extract.ts)', () => {
  const HOME = 'https://site.example/'
  const read = (names: Parameters<typeof nameService>[0], pages: Parameters<typeof site>[0]) => {
    const dns = nameService(names)
    const web = site(pages)
    return { dns, web, result: fetchWebsiteContent('https://site.example', { lookup: dns.lookup, fetchImpl: web.fetchImpl }).then((content) => ({ ok: true as const, content }), (error: Error) => ({ ok: false as const, error })) }
  }

  it('a public site is read as before: the page, and the pages it links to about services and prices', async () => {
    const { result, web, dns } = read({ 'site.example': PUBLIC }, { [HOME]: () => htmlAnswer(`<html><body><a href="/services">Our services</a><p>${'Welcome to our made-up business. '.repeat(5)}</p></body></html>`), 'https://site.example/services': () => htmlAnswer(page('What we do, and what it costs. ')) })
    const got = await result
    expect(got.ok).toBe(true)
    if (!got.ok) return
    expect(got.content.pages.map((p) => p.url)).toEqual([HOME, 'https://site.example/services'])
    expect(got.content.combinedText).toContain('What we do, and what it costs.')
    expect(web.asked).toEqual([HOME, 'https://site.example/services'])
    expect(dns.asked.every((name) => name === 'site.example')).toBe(true)
  })

  it.each(INTERNAL)('a name that resolves to %s is refused, and nothing is asked of it', async (_what, addresses) => {
    const { result, web } = read({ 'site.example': addresses }, { [HOME]: () => htmlAnswer(page('The inside of our own network. ')) })
    const got = await result
    expect(got.ok).toBe(false)
    if (!got.ok) expect(got.error.message).toContain('Could not fetch that page')
    expect(web.asked).toEqual([])
  })

  it('a name that does not resolve is "could not fetch", and nothing is asked', async () => {
    const { result, web } = read({}, { [HOME]: () => htmlAnswer(page('x ')) })
    expect((await result).ok).toBe(false)
    expect(web.asked).toEqual([])
  })

  it('a redirect to a name that resolves inside is not followed', async () => {
    const { result, web, dns } = read({ 'site.example': PUBLIC, 'inside.example': [v4('169.254.169.254')] }, { [HOME]: () => new Response('', { status: 302, headers: { location: 'https://inside.example/latest/meta-data' } }), 'https://inside.example/latest/meta-data': () => htmlAnswer(page('secret ')) })
    expect((await result).ok).toBe(false)
    expect(web.asked).toEqual([HOME])
    expect(dns.asked).toEqual(['site.example', 'inside.example'])
  })

  it('a name is resolved again at every hop: public first and internal the second time is refused the second time', async () => {
    const { result, web, dns } = read({ 'site.example': [PUBLIC, [v4('127.0.0.1')]] }, { [HOME]: () => new Response('', { status: 301, headers: { location: '/home' } }), 'https://site.example/home': () => htmlAnswer(page('secret ')) })
    expect((await result).ok).toBe(false)
    expect(web.asked).toEqual([HOME])
    expect(dns.asked).toEqual(['site.example', 'site.example'])
  })

  it('a redirect to a public name is still followed', async () => {
    const { result, web } = read({ 'site.example': PUBLIC, 'www.site.example': PUBLIC }, { [HOME]: () => new Response('', { status: 301, headers: { location: 'https://www.site.example/' } }), 'https://www.site.example/': () => htmlAnswer(page('The same business, at its other name. ')) })
    const got = await result
    expect(got.ok).toBe(true)
    expect(web.asked).toEqual([HOME, 'https://www.site.example/'])
  })

  it('a page past the size limit is refused, and the rest of it is never read', async () => {
    const long = longPage(8 * MAX_PAGE_BYTES)
    const { result } = read({ 'site.example': PUBLIC }, { [HOME]: long.answer })
    expect((await result).ok).toBe(false)
    expect(long.state.taken).toBeGreaterThan(MAX_PAGE_BYTES)
    expect(long.state.taken).toBeLessThanOrEqual(MAX_PAGE_BYTES + 2 * 64 * 1024)
    expect(long.state.cancelled).toBe(true)
  })

  it('a page at the limit is read whole', async () => {
    const whole = longPage(MAX_PAGE_BYTES - (MAX_PAGE_BYTES % (64 * 1024)))
    const { result } = read({ 'site.example': PUBLIC }, { [HOME]: whole.answer })
    expect((await result).ok).toBe(true)
    expect(whole.state.cancelled).toBe(false)
  })

  it('an address written as a number is refused before any name is asked, in every range', () => {
    for (const address of ['http://127.0.0.1', 'http://10.1.2.3', 'http://192.168.0.1', 'http://172.16.0.1', 'http://169.254.169.254/latest', 'http://100.64.0.1', 'http://100.127.255.254', 'http://0.0.0.0', 'http://0.1.2.3', 'http://224.0.0.1', 'http://239.255.255.250', 'http://255.255.255.255', 'http://2130706433', 'http://0x7f.0.0.1', 'http://[::1]', 'http://[::ffff:127.0.0.1]', 'http://[fd00::1]', 'http://[fe80::1]', 'http://localhost']) {
      expect(validatePublicUrl(address).ok, address).toBe(false)
    }
    for (const address of ['https://site.example', 'site.example/prices', 'http://93.184.216.34', 'http://100.63.0.1', 'http://100.128.0.1', 'http://172.32.0.1']) expect(validatePublicUrl(address).ok, address).toBe(true)
  })
})

describe('T-221 the assistant reads a website (lib/assistant/knowledge-read.ts)', () => {
  const ROBOTS = 'https://site.example/robots.txt'
  const HOME = 'https://site.example/'
  const noRobots = () => new Response('', { status: 404 })
  const read = (names: Parameters<typeof nameService>[0], pages: Parameters<typeof site>[0]) => {
    const dns = nameService(names)
    const web = site(pages)
    return { dns, web, result: readSite('site.example', { fetchImpl: web.fetchImpl, lookup: dns.lookup } as Parameters<typeof readSite>[1]) }
  }

  it('a public site is read as before', async () => {
    const { result, web } = read({ 'site.example': PUBLIC }, { [ROBOTS]: noRobots, [HOME]: () => htmlAnswer(page('We have worked in the county since 2009. ')) })
    const got = await result
    expect(got.ok).toBe(true)
    if (got.ok) expect(got.pages.map((p) => p.label)).toEqual(['Home page'])
    expect(web.asked).toEqual([ROBOTS, HOME])
  })

  it.each(INTERNAL)('a name that resolves to %s is refused, and nothing is asked of it', async (_what, addresses) => {
    const { result, web } = read({ 'site.example': addresses }, { [ROBOTS]: noRobots, [HOME]: () => htmlAnswer(page('The inside of our own network. ')) })
    expect(await result).toMatchObject({ ok: false, reason: expect.stringContaining('could not reach') })
    expect(web.asked).toEqual([])
  })

  it('a redirect on the same site is resolved again, and refused when the name now answers with an internal address', async () => {
    // robots.txt, then the page (which redirects), then the page it redirects to: the third answer is internal
    const { result, web, dns } = read({ 'site.example': [PUBLIC, PUBLIC, [v4('10.0.0.5')]] }, { [ROBOTS]: noRobots, [HOME]: () => new Response('', { status: 302, headers: { location: '/welcome' } }), 'https://site.example/welcome': () => htmlAnswer(page('secret ')) })
    expect((await result).ok).toBe(false)
    expect(web.asked).toEqual([ROBOTS, HOME])
    expect(dns.asked).toEqual(['site.example', 'site.example', 'site.example'])
  })

  it('a page past the size limit is not kept, and the rest of it is never read', async () => {
    const long = longPage(8 * MAX_PAGE_BYTES)
    const { result } = read({ 'site.example': PUBLIC }, { [ROBOTS]: noRobots, [HOME]: long.answer })
    expect(await result).toMatchObject({ ok: false, reason: expect.stringContaining('could not read that page') })
    expect(long.state.taken).toBeGreaterThan(MAX_PAGE_BYTES)
    expect(long.state.taken).toBeLessThanOrEqual(MAX_PAGE_BYTES + 2 * 64 * 1024)
    expect(long.state.cancelled).toBe(true)
  })

  it('a robots.txt with no end does not hold the read up: it is cut at the limit and the site is read', async () => {
    const long = longPage(8 * MAX_PAGE_BYTES)
    const { result } = read({ 'site.example': PUBLIC }, { [ROBOTS]: () => new Response(long.answer().body, { status: 200, headers: { 'content-type': 'text/plain' } }), [HOME]: () => htmlAnswer(page('We have worked in the county since 2009. ')) })
    expect((await result).ok).toBe(true)
    expect(long.state.taken).toBeLessThanOrEqual(MAX_PAGE_BYTES + 2 * 64 * 1024)
  })
})

describe('T-221 the readers: one shared guard, and no way round it in the product', () => {
  const ROOT = join(__dirname, '../../../..')
  const source = (path: string) => readFileSync(join(ROOT, path), 'utf8')

  it('both readers fetch through lib/safe-fetch.ts, and neither buffers a whole body', () => {
    for (const file of ['apps/web/src/lib/website-extract.ts', 'apps/web/src/lib/assistant/knowledge-read.ts']) {
      const text = source(file)
      expect(text, file).toContain("from '@/lib/safe-fetch'")
      expect(text, file).toContain('readBodyCapped(')
      expect(text, file).not.toContain('.arrayBuffer()')
    }
  })

  it('nothing in the product hands a reader its own fetch: only a test does', () => {
    for (const file of ['apps/web/src/app/api/assistant/knowledge/website/route.ts', 'apps/web/src/app/api/internal/assistant/reread/route.ts', 'apps/web/src/app/api/services/ai-draft/extract-from-website/route.ts', 'apps/web/src/lib/assistant/notify.ts']) {
      expect(source(file), file).not.toContain('fetchImpl')
    }
    // the one place that passes options on passes on what it was given, and the product gives it a time budget only
    expect(source('apps/web/src/lib/assistant/knowledge-store.ts')).toContain('readSite(source.url ?? source.name, { ...deps, onProgress: progress })')
  })
})
