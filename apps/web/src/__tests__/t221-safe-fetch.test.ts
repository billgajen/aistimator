/**
 * T-221: lib/safe-fetch.ts, the one place a typed address is fetched from.
 *   - which addresses are the public internet, and which are not;
 *   - a name is refused when ANY address it resolves to is not public, and then nothing is asked;
 *   - the connection is made to the addresses that were checked, never to a second answer of the
 *     name service (shown against a server on this machine: the name used does not exist at all);
 *   - a body is read as it arrives and counted, and let go of past the limit.
 * No network is used: the only connections are to a server this file starts on this machine.
 */
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { gzipSync } from 'node:zlib'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { AddressRefusedError, isPublicAddress, publicAddressesOf, readBodyCapped, requestPinned, safeFetch, type ResolvedAddress } from '@/lib/safe-fetch'

const v4 = (address: string): ResolvedAddress => ({ address, family: 4 })
const v6 = (address: string): ResolvedAddress => ({ address, family: 6 })
const INIT = { headers: { 'User-Agent': 'a-test-reader', Accept: 'text/html' } }

describe('T-221 which addresses are public', () => {
  it('IPv4: private, loopback, link-local (the metadata address), carrier-grade NAT, unspecified, multicast and reserved are not', () => {
    const inside = ['127.0.0.1', '127.255.255.254', '10.0.0.1', '10.255.255.255', '172.16.0.1', '172.31.255.255', '192.168.0.1', '192.168.255.255', '169.254.169.254', '169.254.0.1', '100.64.0.0', '100.100.100.100', '100.127.255.255', '0.0.0.0', '0.1.2.3', '224.0.0.1', '239.255.255.250', '240.0.0.1', '255.255.255.255', '192.0.0.8', '192.0.2.1', '198.18.0.1', '198.19.255.255', '198.51.100.7', '203.0.113.9']
    for (const address of inside) expect(isPublicAddress(address), address).toBe(false)
  })

  it('IPv4: the addresses next to each of those ranges are public', () => {
    const outside = ['93.184.216.34', '8.8.8.8', '1.1.1.1', '9.255.255.255', '11.0.0.1', '126.255.255.255', '128.0.0.1', '172.15.255.255', '172.32.0.1', '192.167.255.255', '192.169.0.1', '169.253.255.255', '169.255.0.1', '100.63.255.255', '100.128.0.1', '198.17.255.255', '198.20.0.1', '223.255.255.255']
    for (const address of outside) expect(isPublicAddress(address), address).toBe(true)
  })

  it('IPv6: loopback, unspecified, unique local, link-local, multicast, documentation and an address tied to an interface are not', () => {
    const inside = ['::1', '::', '0:0:0:0:0:0:0:1', 'fc00::1', 'fd12:3456:789a::1', 'fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff', 'fe80::1', 'febf::1', 'fec0::1', 'ff02::1', 'ff0e::1', '2001:db8::1', '3fff:0:1::1', '2001:0:1::1', 'fe80::1%lo0', '100::1', '::2']
    for (const address of inside) expect(isPublicAddress(address), address).toBe(false)
  })

  it('IPv6: an IPv4 address inside one is judged as that IPv4 address, however it is written', () => {
    const inside = ['::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:169.254.169.254', '::ffff:a9fe:a9fe', '::ffff:10.0.0.1', '::ffff:192.168.1.1', '::ffff:100.64.0.1', '0:0:0:0:0:ffff:7f00:1', '::ffff:0:127.0.0.1', '64:ff9b::7f00:1', '64:ff9b::10.0.0.1', '2002:7f00:1::1', '2002:a00:1::1', '2002:a9fe:a9fe::1', '::127.0.0.1', '::10.0.0.1']
    for (const address of inside) expect(isPublicAddress(address), address).toBe(false)
    for (const address of ['::ffff:93.184.216.34', '::ffff:5db8:d822', '64:ff9b::5db8:d822', '2002:5db8:d822::1']) expect(isPublicAddress(address), address).toBe(true)
  })

  it('IPv6: a global address is public', () => {
    for (const address of ['2606:4700:4700::1111', '2a00:1450:4009:81f::200e', '2001:4860:4860::8888', '3ffe::1', '3fff:1000::1']) expect(isPublicAddress(address), address).toBe(true)
  })

  it('what is not an address is not public', () => {
    for (const text of ['', 'site.example', 'localhost', '127.1', '0x7f.0.0.1', '1.2.3.4.5', '256.1.1.1', '[::1]', ' 8.8.8.8', '8.8.8.8 ', '::ffff:999.1.1.1']) expect(isPublicAddress(text), JSON.stringify(text)).toBe(false)
  })
})

describe('T-221 a name is resolved, and every address it has must be public', () => {
  it('an address written as numbers is judged as it is, and no name service is asked', async () => {
    const lookup = vi.fn(async () => [v4('93.184.216.34')])
    expect(await publicAddressesOf('93.184.216.34', lookup)).toEqual([v4('93.184.216.34')])
    expect(await publicAddressesOf('[2606:4700:4700::1111]', lookup)).toEqual([v6('2606:4700:4700::1111')])
    for (const host of ['127.0.0.1', '169.254.169.254', '[::1]', '[::ffff:7f00:1]', '[fd00::1]']) expect(await publicAddressesOf(host, lookup), host).toBeNull()
    expect(lookup).not.toHaveBeenCalled()
  })

  it('a name: all public is its addresses; one that is not, or none, is a refusal', async () => {
    const both = [v4('93.184.216.34'), v6('2606:4700:4700::1111')]
    expect(await publicAddressesOf('site.example', async () => both)).toEqual(both)
    expect(await publicAddressesOf('site.example', async () => [v4('93.184.216.34'), v4('10.0.0.5')])).toBeNull()
    expect(await publicAddressesOf('site.example', async () => [v6('2606:4700:4700::1111'), v6('::1')])).toBeNull()
    expect(await publicAddressesOf('site.example', async () => [v4('169.254.169.254')])).toBeNull()
    expect(await publicAddressesOf('site.example', async () => [])).toBeNull()
    expect(await publicAddressesOf('site.example', async () => [{ address: 'not-an-address', family: 4 }])).toBeNull()
  })
})

describe('T-221 safeFetch', () => {
  const answering = () => vi.fn(async () => new Response('<p>a page</p>', { status: 200, headers: { 'content-type': 'text/html' } })) as unknown as typeof fetch

  it('a public name is asked once, by its address as given, and a redirect is never followed for the caller', async () => {
    const fetchImpl = answering()
    const response = await safeFetch(new URL('https://site.example/prices?x=1'), INIT, { lookup: async () => [v4('93.184.216.34')], fetchImpl })
    expect(response.status).toBe(200)
    const calls = (fetchImpl as unknown as { mock: { calls: Array<[string, RequestInit]> } }).mock.calls
    expect(calls).toHaveLength(1)
    expect(calls[0]![0]).toBe('https://site.example/prices?x=1')
    expect(calls[0]![1].redirect).toBe('manual')
    expect(calls[0]![1].headers).toEqual(INIT.headers)
  })

  it('a name that resolves inside is refused with AddressRefusedError, and nothing is asked', async () => {
    for (const addresses of [[v4('127.0.0.1')], [v4('169.254.169.254')], [v4('10.1.1.1')], [v6('::1')], [v6('fe80::1')], [v6('::ffff:a9fe:a9fe')], [v4('93.184.216.34'), v4('192.168.1.1')], []]) {
      const fetchImpl = answering()
      await expect(safeFetch(new URL('https://site.example/'), INIT, { lookup: async () => addresses, fetchImpl }), JSON.stringify(addresses)).rejects.toBeInstanceOf(AddressRefusedError)
      expect(fetchImpl).not.toHaveBeenCalled()
    }
  })

  it('an internal address written as numbers, and anything that is not http(s), is refused without a name service', async () => {
    const lookup = vi.fn(async () => [v4('93.184.216.34')])
    const fetchImpl = answering()
    for (const address of ['http://127.0.0.1/', 'http://169.254.169.254/latest/meta-data', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://100.64.1.1/', 'file:///etc/hosts', 'ftp://site.example/x']) {
      await expect(safeFetch(new URL(address), INIT, { lookup, fetchImpl }), address).rejects.toBeInstanceOf(AddressRefusedError)
    }
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(lookup).not.toHaveBeenCalled()
  })

  it('a name service that fails is a failure, never a pass; and a signal that fires while it is asked ends the wait', async () => {
    const fetchImpl = answering()
    await expect(safeFetch(new URL('https://site.example/'), INIT, { lookup: async () => Promise.reject(new Error('ENOTFOUND')), fetchImpl })).rejects.toThrow('ENOTFOUND')
    const controller = new AbortController()
    const never = safeFetch(new URL('https://site.example/'), { ...INIT, signal: controller.signal }, { lookup: () => new Promise(() => undefined), fetchImpl })
    controller.abort(new Error('timed out'))
    await expect(never).rejects.toThrow('timed out')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('the refusal says nothing of the address', () => {
    expect(new AddressRefusedError().message).not.toMatch(/\d/)
  })
})

describe('T-221 a body is read as it arrives, counted, and let go of past the limit', () => {
  function pieces(total: number, piece: number) {
    const state = { taken: 0, cancelled: false }
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          if (state.taken >= total) return controller.close()
          state.taken += piece
          controller.enqueue(new Uint8Array(piece).fill(0x62))
        },
        cancel() {
          state.cancelled = true
        },
      },
      { highWaterMark: 0 }
    )
    return { state, response: new Response(body) }
  }

  it('a body within the limit comes back whole', async () => {
    const { response, state } = pieces(5_000, 1_000)
    const bytes = await readBodyCapped(response, 5_000)
    expect(bytes?.byteLength).toBe(5_000)
    expect(bytes?.every((byte) => byte === 0x62)).toBe(true)
    expect(state.cancelled).toBe(false)
  })

  it('one byte more is null, and the reading stops there', async () => {
    const { response, state } = pieces(1_000_000, 1_000)
    expect(await readBodyCapped(response, 4_999)).toBeNull()
    expect(state.taken).toBeLessThanOrEqual(6_000)
    expect(state.cancelled).toBe(true)
  })

  it('no body is an empty one', async () => {
    expect((await readBodyCapped(new Response(null, { status: 204 }), 10))?.byteLength).toBe(0)
    expect(new TextDecoder().decode((await readBodyCapped(new Response('hello'), 10)) ?? undefined)).toBe('hello')
  })
})

describe('T-221 the connection is tied to the addresses that were checked', () => {
  type Seen = { url: string; host: string; agent: string }
  const seen: Seen[] = []
  let closedEarly = 0
  let server: http.Server
  let port = 0

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      seen.push({ url: req.url ?? '', host: String(req.headers.host ?? ''), agent: String(req.headers['user-agent'] ?? '') })
      if (req.url === '/page') {
        res.writeHead(200, { 'Content-Type': 'text/html' })
        return res.end('<p>the page that was asked for</p>')
      }
      if (req.url === '/packed') {
        res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Encoding': 'gzip' })
        return res.end(gzipSync('<p>a packed page</p>'.repeat(100)))
      }
      if (req.url === '/moved') {
        res.writeHead(302, { Location: '/page' })
        return res.end()
      }
      if (req.url === '/endless') {
        // a body with no length and no end: pieces until the reader lets go
        res.writeHead(200, { 'Content-Type': 'text/html' })
        const piece = Buffer.alloc(16 * 1024, 0x63)
        const timer = setInterval(() => res.write(piece), 1)
        res.on('close', () => {
          clearInterval(timer)
          closedEarly += 1
        })
        return
      }
      res.writeHead(404)
      res.end()
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    port = (server.address() as AddressInfo).port
  })
  afterAll(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  // a name that no name service has: only the address given can be where the request went
  const at = (path: string) => new URL(`http://a-name-that-does-not-exist.invalid:${port}${path}`)
  const HERE = [v4('127.0.0.1')]

  it('the request goes to the address it is given, asking for the name, without the name ever being resolved', async () => {
    const response = await requestPinned(at('/page'), INIT, HERE)
    expect(response.status).toBe(200)
    expect(new TextDecoder().decode((await readBodyCapped(response, 10_000)) ?? undefined)).toBe('<p>the page that was asked for</p>')
    const asked = seen.at(-1)!
    expect(asked.url).toBe('/page')
    expect(asked.host).toBe(`a-name-that-does-not-exist.invalid:${port}`)
    expect(asked.agent).toBe('a-test-reader')
  })

  it('with no checked address of the family the socket wants, nothing is connected', async () => {
    await expect(requestPinned(at('/page'), INIT, [])).rejects.toThrow()
  })

  it('a packed page is unpacked as it arrives, so the count is of the page itself', async () => {
    const response = await requestPinned(at('/packed'), INIT, HERE)
    const whole = '<p>a packed page</p>'.repeat(100)
    expect(new TextDecoder().decode((await readBodyCapped(response, 10_000)) ?? undefined)).toBe(whole)
    const again = await requestPinned(at('/packed'), INIT, HERE)
    expect(await readBodyCapped(again, whole.length - 1)).toBeNull()
  })

  it('a redirect is answered as it is, not followed', async () => {
    const before = seen.length
    const response = await requestPinned(at('/moved'), INIT, HERE)
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('/page')
    expect(seen.length).toBe(before + 1)
  })

  it('a body with no end is cut at the limit, and the server sees the connection let go', async () => {
    const before = closedEarly
    const response = await requestPinned(at('/endless'), INIT, HERE)
    expect(await readBodyCapped(response, 200_000)).toBeNull()
    await vi.waitFor(() => expect(closedEarly).toBe(before + 1), { timeout: 5_000 })
  })

  it('a signal ends a request that is under way', async () => {
    const before = closedEarly
    const controller = new AbortController()
    const response = await requestPinned(at('/endless'), { ...INIT, signal: controller.signal }, HERE)
    const reading = readBodyCapped(response, Number.MAX_SAFE_INTEGER)
    controller.abort()
    await expect(reading).rejects.toThrow()
    await vi.waitFor(() => expect(closedEarly).toBe(before + 1), { timeout: 5_000 })
  })

  it('safeFetch itself, with the real connection: a name that resolves to this machine is refused and this machine is never asked', async () => {
    const before = seen.length
    await expect(safeFetch(at('/page'), INIT, { lookup: async () => HERE })).rejects.toBeInstanceOf(AddressRefusedError)
    await expect(safeFetch(new URL(`http://127.0.0.1:${port}/page`), INIT)).rejects.toBeInstanceOf(AddressRefusedError)
    await expect(safeFetch(new URL(`http://localhost:${port}/page`), INIT, { lookup: async () => [v4('127.0.0.1'), v6('::1')] })).rejects.toBeInstanceOf(AddressRefusedError)
    expect(seen.length).toBe(before)
  })
})
