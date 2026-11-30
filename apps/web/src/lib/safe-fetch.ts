/**
 * T-221: fetching an address somebody typed (a business's website). Server only.
 *
 * Two things the readers of a website must never do, and so do here, in one place:
 *
 * 1. REACH INSIDE OUR OWN NETWORK. A public-looking name can resolve to a private address, or to
 *    the cloud's metadata address. So a name is resolved first and EVERY address it resolves to
 *    must be public (`isPublicAddress`); then the connection is made to those very addresses and
 *    to no other: the name is not resolved a second time, so a name service that answers
 *    differently the second time gains nothing. `safeFetch` never follows a redirect: the reader
 *    follows it by calling again, so every hop is resolved and checked the same way.
 *
 * 2. READ WITHOUT END. `readBodyCapped` takes a body as it arrives and counts it; past the limit
 *    it stops and lets go of the connection, where reading the whole body first would hold
 *    whatever a server chose to send.
 *
 * The name service and the fetch can be given (`SafeFetchDeps`), so the rules are tested without a
 * network. A given `fetchImpl` is a test's: it is asked after the same check, by name (it cannot be
 * tied to an address); the product gives none, and gets the connection tied to what was checked.
 */
import { lookup as dnsLookup } from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import { isIP, type LookupFunction } from 'node:net'
import { Readable, pipeline } from 'node:stream'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'

export interface ResolvedAddress {
  address: string
  family: 4 | 6
}

/** Every address a name resolves to */
export type HostLookup = (hostname: string) => Promise<ResolvedAddress[]>

export interface SafeFetchDeps {
  lookup?: HostLookup
  fetchImpl?: typeof fetch
}

export interface SafeFetchInit {
  headers: Record<string, string>
  signal?: AbortSignal
}

/** The address was not asked: it is not public, or its name resolves to one that is not */
export class AddressRefusedError extends Error {
  constructor() {
    super('The address is not a public one')
    this.name = 'AddressRefusedError'
  }
}

// ---------- which addresses are public ----------

function ipv4Bytes(text: string): number[] | null {
  const parts = text.split('.')
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part))) return null
  const bytes = parts.map(Number)
  return bytes.every((byte) => byte <= 255) ? bytes : null
}

function publicV4(bytes: number[]): boolean {
  const [a = 0, b = 0, c = 0] = bytes
  if (a === 0 || a === 10 || a === 127) return false // "this network" and unspecified, private, loopback
  if (a === 100 && b >= 64 && b <= 127) return false // carrier-grade NAT (100.64/10)
  if (a === 169 && b === 254) return false // link-local, with the cloud metadata address
  if (a === 172 && b >= 16 && b <= 31) return false // private
  if (a === 192 && b === 168) return false // private
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false // protocol assignments, documentation
  if (a === 198 && (b === 18 || b === 19)) return false // benchmarking
  if ((a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113)) return false // documentation
  return a < 224 // multicast (224/4), reserved (240/4) and broadcast are not
}

/** The sixteen bytes of an IPv6 address (one `isIP` has accepted), or null */
function ipv6Bytes(address: string): number[] | null {
  if (address.includes('%')) return null // an address tied to a network interface is never public
  let text = address
  if (text.includes('.')) {
    // the last 32 bits written as an IPv4 address
    const at = text.lastIndexOf(':')
    const tail = ipv4Bytes(text.slice(at + 1))
    if (!tail) return null
    text = `${text.slice(0, at + 1)}${(((tail[0] ?? 0) << 8) | (tail[1] ?? 0)).toString(16)}:${(((tail[2] ?? 0) << 8) | (tail[3] ?? 0)).toString(16)}`
  }
  const halves = text.split('::')
  if (halves.length > 2) return null
  const groups = (part: string | undefined): string[] => (part ? part.split(':') : [])
  const left = groups(halves[0])
  const right = groups(halves[1])
  const missing = 8 - left.length - right.length
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null
  const bytes: number[] = []
  for (const group of [...left, ...Array<string>(missing).fill('0'), ...right]) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(group)) return null
    const value = parseInt(group, 16)
    bytes.push(value >> 8, value & 255)
  }
  return bytes
}

function publicV6(b: number[]): boolean {
  const zero = (from: number, to: number) => b.slice(from, to).every((byte) => byte === 0)
  const last = b.slice(12)
  // an IPv4 address inside an IPv6 one is judged as the IPv4 address it reaches:
  // IPv4-mapped (::ffff:a.b.c.d), IPv4-translated (::ffff:0:a.b.c.d), NAT64 (64:ff9b::a.b.c.d)
  if (zero(0, 10) && b[10] === 0xff && b[11] === 0xff) return publicV4(last)
  if (zero(0, 8) && b[8] === 0xff && b[9] === 0xff && b[10] === 0 && b[11] === 0) return publicV4(last)
  if (b[0] === 0 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && zero(4, 12)) return publicV4(last)
  // only 2000::/3 is the public internet: this leaves out unspecified (::), loopback (::1),
  // unique local (fc00::/7), link-local (fe80::/10), multicast (ff00::/8) and all that is reserved
  if (((b[0] ?? 0) & 0xe0) !== 0x20) return false
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x0d && b[3] === 0xb8) return false // documentation (2001:db8::/32)
  if (b[0] === 0x3f && b[1] === 0xff && ((b[2] ?? 0) & 0xf0) === 0) return false // documentation (3fff::/20)
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0 && b[3] === 0) return false // Teredo: a tunnel to an IPv4 address
  if (b[0] === 0x20 && b[1] === 0x02) return publicV4(b.slice(2, 6)) // 6to4: the IPv4 address it tunnels to
  return true
}

/** Is this address (IPv4 or IPv6, as text) one on the public internet? Anything that is not an address is not. */
export function isPublicAddress(address: string): boolean {
  const kind = isIP(address)
  if (kind === 4) {
    const bytes = ipv4Bytes(address)
    return bytes !== null && publicV4(bytes)
  }
  if (kind === 6) {
    const bytes = ipv6Bytes(address)
    return bytes !== null && publicV6(bytes)
  }
  return false
}

// ---------- resolving a name ----------

const systemLookup: HostLookup = async (hostname) => (await dnsLookup(hostname, { all: true })).map(({ address, family }) => ({ address, family: family === 6 ? 6 : 4 }))

/** A URL's host as a name service or `isIP` reads it: no brackets round an IPv6 address */
export function bareHost(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname
}

/**
 * The addresses a host may be reached at, or null when it must not be reached: an address that is
 * not public, a name with no address, or a name with even one address that is not public.
 */
export async function publicAddressesOf(hostname: string, lookup: HostLookup = systemLookup): Promise<ResolvedAddress[] | null> {
  const host = bareHost(hostname)
  const kind = isIP(host)
  if (kind !== 0) return isPublicAddress(host) ? [{ address: host, family: kind === 6 ? 6 : 4 }] : null
  const addresses = await lookup(host)
  if (addresses.length === 0 || !addresses.every((one) => isPublicAddress(one.address))) return null
  return addresses
}

// ---------- the request, tied to the addresses that were checked ----------

/** The work, or the signal's reason as soon as the signal fires (a name service cannot be stopped; waiting for it can) */
function unlessAborted<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return work
  if (signal.aborted) return Promise.reject(signal.reason)
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason)
    signal.addEventListener('abort', stop, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop))
  })
}

const NO_BODY = new Set([204, 205, 304])

function toResponse(incoming: http.IncomingMessage): Response {
  const headers = new Headers()
  for (const [name, value] of Object.entries(incoming.headers)) {
    for (const one of Array.isArray(value) ? value : value === undefined ? [] : [value]) headers.append(name, one)
  }
  const status = incoming.statusCode ?? 0
  if (NO_BODY.has(status)) {
    incoming.resume()
    return new Response(null, { status, headers })
  }
  const encoding = String(incoming.headers['content-encoding'] ?? '').trim().toLowerCase()
  const unpack = encoding === 'gzip' || encoding === 'x-gzip' ? createGunzip() : encoding === 'deflate' ? createInflate() : encoding === 'br' ? createBrotliDecompress() : null
  // unpacked as it arrives, so the reader's count is of what the page really is, not of what was sent
  const body = unpack ? pipeline(incoming, unpack, () => undefined) : incoming
  return new Response(Readable.toWeb(body) as unknown as ReadableStream<Uint8Array>, { status, headers })
}

/**
 * One GET, connected only to `addresses` (the ones that were checked): the socket is handed them
 * in place of asking the name service again, on a connection of its own. The name is still what
 * the server is asked for and what its certificate must match. Redirects are not followed.
 */
export function requestPinned(url: URL, init: SafeFetchInit, addresses: ResolvedAddress[]): Promise<Response> {
  return new Promise<Response>((resolve, reject) => {
    const lookup: LookupFunction = (_hostname, options, callback) => {
      const wanted = options.family === 4 || options.family === 6 ? addresses.filter((one) => one.family === options.family) : addresses
      if (options.all) return callback(null, wanted)
      const first = wanted.find((one) => one.family === 4) ?? wanted[0]
      if (!first) return callback(Object.assign(new Error('No checked address of that family'), { code: 'ENOTFOUND' }), '', 0)
      callback(null, first.address, first.family)
    }
    const options: https.RequestOptions = { method: 'GET', headers: { 'Accept-Encoding': 'gzip, deflate, br', ...init.headers }, signal: init.signal, agent: false, lookup }
    const request = (url.protocol === 'https:' ? https : http).request(url, options, (incoming) => {
      try {
        resolve(toResponse(incoming))
      } catch (error) {
        incoming.destroy()
        reject(error)
      }
    })
    request.on('error', reject)
    request.end()
  })
}

/**
 * Fetch one http(s) address that must be public. Throws `AddressRefusedError` when it is not (and
 * asks nothing); otherwise answers as `fetch` does with `redirect: 'manual'`. A redirect is the
 * caller's to follow, by calling again with the new address.
 */
export async function safeFetch(url: URL, init: SafeFetchInit, deps: SafeFetchDeps = {}): Promise<Response> {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new AddressRefusedError()
  const addresses = await unlessAborted(publicAddressesOf(url.hostname, deps.lookup), init.signal)
  if (!addresses) throw new AddressRefusedError()
  if (deps.fetchImpl) return deps.fetchImpl(url.toString(), { redirect: 'manual', headers: init.headers, signal: init.signal })
  return requestPinned(url, init, addresses)
}

// ---------- reading a body, counted ----------

/** Let go of an answer whose body is not going to be read, so its connection does not wait for one */
export function dropBody(response: Response): void {
  void response.body?.cancel().catch(() => undefined)
}

/**
 * The body, read as it arrives and counted. Null as soon as it is more than `maxBytes`: the rest
 * is not read and the connection is let go.
 */
export async function readBodyCapped(response: Response, maxBytes: number): Promise<Uint8Array | null> {
  if (!response.body) return new Uint8Array(0)
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined)
      return null
    }
    chunks.push(value)
  }
  const whole = new Uint8Array(total)
  let at = 0
  for (const chunk of chunks) {
    whole.set(chunk, at)
    at += chunk.byteLength
  }
  return whole
}
