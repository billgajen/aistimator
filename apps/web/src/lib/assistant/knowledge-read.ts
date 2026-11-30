/**
 * T-216: reading what a business gives her: its website, and its documents. Server only.
 *
 * THE WEBSITE. One site: the address the business gave and pages on that same host. Every address
 * is checked before it is fetched (public, http or https, default ports: lib/website-extract.ts),
 * and so is every redirect, which must also stay on the site. robots.txt is read first and obeyed
 * (site-rules.ts). At most ASSISTANT_KNOWLEDGE.websitePages pages, a few at a time, each within a
 * time and a size.
 * T-221: "public" is also checked of what the name RESOLVES to, at every hop, and the connection
 * is made to the addresses that were checked (lib/safe-fetch.ts); a page is read as it arrives and
 * counted, so nothing past its size is ever held.
 *
 * A DOCUMENT. Its real kind is read from its bytes (file-rules.ts), and must be what it claims.
 * A PDF's text is taken out by a PDF reader, a Word document's from its own XML (a .docx is a
 * zip), a text file's by decoding it. A PDF with no text of its own (a scan) is read once by the
 * registry model, when it is small enough to send.
 *
 * Nothing here writes a row or logs a page's or a file's text.
 */
import { inflateRawSync } from 'node:zlib'
import { ASSISTANT_KNOWLEDGE } from '@qolumns/shared'
import { dropBody, readBodyCapped, safeFetch, type HostLookup, type SafeFetchInit } from '@/lib/safe-fetch'
import { htmlToText, validatePublicUrl } from '@/lib/website-extract'
import { siteAddress } from './ai-endpoint'
import { docxText, keptText, notWhatItSays, sniffKind, tooThin, type DocumentKind } from './file-rules'
import { readScan } from './knowledge-model'
import { hashOf, pageLabel } from './knowledge-rules'
import { READER_USER_AGENT, linksIn, pageKey, pickPages, robotsAllows, sameSite } from './site-rules'

const PAGE_TIMEOUT_MS = 8_000
const ROBOTS_TIMEOUT_MS = 5_000
const MAX_PAGE_BYTES = 1_500_000
const MAX_REDIRECTS = 3
const AT_ONCE = 4
/** The whole read of a site ends by this, with whatever it has */
const SITE_BUDGET_MS = 38_000
/** A page with less text than this says nothing */
const PAGE_MIN_CHARS = 80

export interface SitePage {
  url: string
  label: string
  text: string
  hash: string
}

export type SiteRead = { ok: true; pages: SitePage[]; found: number } | { ok: false; reason: string }

type Fetched = { status: number; type: string; body: Uint8Array | null; url: URL } | null

/** What reaches the network: both are a test's to give; the product gives neither */
interface Network {
  fetchImpl?: typeof fetch
  lookup?: HostLookup
}

/**
 * One request to the site (T-221). The product's goes through `safeFetch`: the name is resolved,
 * every address it has must be public (or it throws, and nothing is asked), and the connection is
 * made to those addresses. Two cases have no name service to ask, and neither exists in a
 * production build: a local check's stand-in for made-up sites (`siteAddress` then gives another
 * address than the page's own, and gives the page's own in production: ai-endpoint.ts), and a unit
 * test that gives a `fetchImpl` and no `lookup`, which is that test's whole network.
 */
function ask(url: URL, init: SafeFetchInit, { fetchImpl, lookup }: Network): Promise<Response> {
  const address = siteAddress(url)
  if (address !== url.toString() || (fetchImpl && !lookup)) return (fetchImpl ?? fetch)(address, { redirect: 'manual', ...init })
  return safeFetch(url, init, { fetchImpl, lookup })
}

/** One address of the site, fetched: redirects are followed by hand, each checked and kept on the site */
async function fetchOnSite(start: URL, site: URL, accept: string, timeoutMs: number, network: Network): Promise<Fetched> {
  let current = start
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    try {
      const response = await ask(current, { signal: AbortSignal.timeout(timeoutMs), headers: { 'User-Agent': READER_USER_AGENT, Accept: accept } }, network)
      if (response.status >= 300 && response.status < 400) {
        dropBody(response)
        const location = response.headers.get('location')
        if (!location) return null
        const next = validatePublicUrl(new URL(location, current).toString())
        // a redirect off the site, or into private space, is not followed
        if (!next.ok || !sameSite(next.url, site)) return null
        current = next.url
        continue
      }
      const length = Number(response.headers.get('content-length') ?? 0)
      if (length > MAX_PAGE_BYTES || !response.ok) {
        dropBody(response)
        return { status: response.status, type: length > MAX_PAGE_BYTES ? '' : (response.headers.get('content-type') ?? ''), body: null, url: current }
      }
      // read as it arrives and counted: past the size the rest is never read (null, as a page too large always was)
      return { status: response.status, type: response.headers.get('content-type') ?? '', body: await readBodyCapped(response, MAX_PAGE_BYTES), url: current }
    } catch {
      return null
    }
  }
  return null
}

const decode = (bytes: Uint8Array): string => new TextDecoder('utf-8', { fatal: false }).decode(bytes)

/**
 * What the site's robots.txt says. As the standard has it: no such file (a 4xx) means everything
 * may be read; a server that is failing (a 5xx), or that cannot be reached, means nothing may.
 */
async function robotsOf(site: URL, network: Network): Promise<{ text: string | null; blocked: boolean }> {
  const got = await fetchOnSite(new URL('/robots.txt', site), site, 'text/plain,*/*', ROBOTS_TIMEOUT_MS, network)
  if (!got) return { text: null, blocked: true }
  if (got.status >= 500) return { text: null, blocked: true }
  if (got.status >= 400 || !got.body) return { text: null, blocked: false }
  return { text: decode(got.body).slice(0, 200_000), blocked: false }
}

async function pageOf(url: URL, site: URL, network: Network): Promise<{ html: string; url: URL } | null> {
  const got = await fetchOnSite(url, site, 'text/html,application/xhtml+xml', PAGE_TIMEOUT_MS, network)
  if (!got || got.status !== 200 || !got.body || !/text\/html|xhtml/i.test(got.type)) return null
  return { html: decode(got.body), url: got.url }
}

/**
 * Read a business's website. `onProgress` is told how many pages are read of how many are to be,
 * as it goes. Never throws: a site that cannot be read is answered with the reason, in words for
 * the business. `fetchImpl` and `lookup` are for tests only (see `ask`).
 */
export async function readSite(input: string, { onProgress, fetchImpl, lookup, now = Date.now, budgetMs = SITE_BUDGET_MS }: { onProgress?: (done: number, total: number) => void | Promise<void>; fetchImpl?: typeof fetch; lookup?: HostLookup; now?: () => number; budgetMs?: number } = {}): Promise<SiteRead> {
  const checked = validatePublicUrl(input.trim())
  if (!checked.ok) return { ok: false, reason: 'That does not look like a website address. Type it as it appears in a browser, such as www.yourbusiness.com.' }
  const site = checked.url
  const network: Network = { fetchImpl, lookup }
  const started = now()
  const robots = await robotsOf(site, network)
  if (robots.blocked) return { ok: false, reason: 'We could not reach your website. Check the address, and that the site is up, then try again.' }
  const allowed = (url: URL) => robotsAllows(robots.text, `${url.pathname}${url.search}`)
  if (!allowed(site)) return { ok: false, reason: 'Your website asks robots not to read it (its robots.txt), so we have not. You can upload documents or type notes instead.' }

  const first = await pageOf(site, site, network)
  if (!first) return { ok: false, reason: 'We could not read that page. Check the address is right and that anyone can open it, then try again.' }

  const pages: SitePage[] = []
  const seen = new Set<string>([pageKey(site), pageKey(first.url)])
  const hashes = new Set<string>()
  const keep = (url: URL, html: string) => {
    const text = htmlToText(html).slice(0, ASSISTANT_KNOWLEDGE.pageChars)
    const hash = hashOf(text)
    if (text.length < PAGE_MIN_CHARS || hashes.has(hash)) return
    hashes.add(hash)
    pages.push({ url: `${url.origin}${url.pathname}`, label: pageLabel(url.toString()), text, hash })
  }
  keep(first.url, first.html)

  // the first page's links, then (while there is room and time) the links of what they led to
  let links = linksIn(first.html)
  let total = 1
  for (let round = 0; round < 2 && pages.length < ASSISTANT_KNOWLEDGE.websitePages; round++) {
    const wanted = pickPages(links, site, seen, ASSISTANT_KNOWLEDGE.websitePages - pages.length).filter((url) => allowed(new URL(url)))
    if (wanted.length === 0) break
    total = pages.length + wanted.length
    await onProgress?.(pages.length, total)
    const next: ReturnType<typeof linksIn> = []
    for (let at = 0; at < wanted.length; at += AT_ONCE) {
      if (now() - started > budgetMs) break
      const batch = wanted.slice(at, at + AT_ONCE)
      for (const url of batch) seen.add(pageKey(new URL(url)))
      const got = await Promise.all(batch.map((url) => pageOf(new URL(url), site, network)))
      for (const page of got) {
        if (!page || pages.length >= ASSISTANT_KNOWLEDGE.websitePages) continue
        seen.add(pageKey(page.url))
        keep(page.url, page.html)
        next.push(...linksIn(page.html))
      }
      await onProgress?.(pages.length, total)
    }
    links = next
  }
  if (pages.length === 0) return { ok: false, reason: 'We found no text we could read on that site. If it is drawn by scripts, upload a document or type notes instead.' }
  await onProgress?.(pages.length, pages.length)
  return { ok: true, pages, found: total }
}

// ---------- documents ----------

/** The most a zip's part may open to: a small file that unpacks to a huge one is refused */
const MAX_PART_BYTES = 40_000_000

/** One part of a zip file by its name, or null. Reads the zip's own directory; opens nothing else. */
export function zipPart(zip: Uint8Array, name: string): Uint8Array | null {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  // the end-of-directory record is at the end, before an optional comment
  let end = -1
  for (let at = zip.length - 22; at >= Math.max(0, zip.length - 22 - 65_535); at--) {
    if (view.getUint32(at, true) === 0x06054b50) {
      end = at
      break
    }
  }
  if (end < 0) return null
  const entries = view.getUint16(end + 10, true)
  let at = view.getUint32(end + 16, true)
  for (let i = 0; i < entries && at + 46 <= zip.length; i++) {
    if (view.getUint32(at, true) !== 0x02014b50) return null
    const method = view.getUint16(at + 10, true)
    const packed = view.getUint32(at + 20, true)
    const size = view.getUint32(at + 24, true)
    const nameLength = view.getUint16(at + 28, true)
    const extraLength = view.getUint16(at + 30, true)
    const commentLength = view.getUint16(at + 32, true)
    const local = view.getUint32(at + 42, true)
    const entryName = new TextDecoder().decode(zip.subarray(at + 46, at + 46 + nameLength))
    if (entryName === name) {
      if (size > MAX_PART_BYTES || local + 30 > zip.length || view.getUint32(local, true) !== 0x04034b50) return null
      const from = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
      const data = zip.subarray(from, from + packed)
      if (method === 0) return data
      if (method !== 8) return null
      try {
        return new Uint8Array(inflateRawSync(data, { maxOutputLength: MAX_PART_BYTES }))
      } catch {
        return null
      }
    }
    at += 46 + nameLength + extraLength + commentLength
  }
  return null
}

/** The most pages of a PDF that are read, and the largest scan sent to the model */
const MAX_PDF_PAGES = 300
const MAX_SCAN_BYTES = 7_000_000

async function pdfText(bytes: Uint8Array): Promise<{ text: string; pages: number } | null> {
  try {
    const { extractText, getDocumentProxy } = await import('unpdf')
    // the reader takes the bytes for its own: it is given a copy
    const pdf = await getDocumentProxy(new Uint8Array(bytes))
    if (pdf.numPages > MAX_PDF_PAGES) return { text: '', pages: pdf.numPages }
    const { text, totalPages } = await extractText(pdf, { mergePages: true })
    return { text: typeof text === 'string' ? text : (text as string[]).join('\n\n'), pages: totalPages }
  } catch {
    return null
  }
}

export type DocumentRead = { ok: true; text: string; cut: boolean; byModel: boolean } | { ok: false; reason: string }

/**
 * A document's text. `claimed` is the kind its name and declared type gave; the bytes decide.
 * Never throws: a file that cannot be read is answered with the reason, in words for the business.
 */
export async function readDocument(bytes: Uint8Array, claimed: DocumentKind, deps: { scan?: typeof readScan } = {}): Promise<DocumentRead> {
  if (bytes.length === 0) return { ok: false, reason: 'The file is empty.' }
  if (bytes.length > ASSISTANT_KNOWLEDGE.documentBytes) return { ok: false, reason: `The file is larger than ${Math.round(ASSISTANT_KNOWLEDGE.documentBytes / 1024 / 1024)} MB.` }
  const real = sniffKind(bytes.subarray(0, 8192))
  if (real !== claimed) return { ok: false, reason: notWhatItSays(claimed) }

  if (real === 'text') {
    const kept = keptText(new TextDecoder('utf-8', { fatal: false }).decode(bytes))
    return kept.text ? { ok: true, ...kept, byModel: false } : { ok: false, reason: 'The file has no text in it.' }
  }
  if (real === 'docx') {
    const part = zipPart(bytes, 'word/document.xml')
    if (!part) return { ok: false, reason: 'This is not a Word document we can open. Save it again as .docx, or as a PDF, and upload that.' }
    const kept = keptText(docxText(new TextDecoder('utf-8', { fatal: false }).decode(part)))
    return kept.text ? { ok: true, ...kept, byModel: false } : { ok: false, reason: 'The document has no text in it.' }
  }
  const read = await pdfText(bytes)
  if (!read) return { ok: false, reason: 'We could not open this PDF. If it has a password, remove it and upload it again.' }
  if (read.pages > MAX_PDF_PAGES) return { ok: false, reason: `This PDF has more than ${MAX_PDF_PAGES} pages. Upload the part your customers ask about.` }
  if (!tooThin(read.text, read.pages)) return { ok: true, ...keptText(read.text), byModel: false }
  // no text of its own: a scan. Read once by the model, when it is small enough to send.
  if (bytes.length > MAX_SCAN_BYTES) return { ok: false, reason: 'This PDF is a scan (pictures of pages, with no text), and it is too large for us to read. Upload a smaller one, or type what it says into your notes.' }
  const scanned = await (deps.scan ?? readScan)({ bytes, contentType: 'application/pdf' })
  if (!scanned || tooThin(scanned)) return { ok: false, reason: 'This PDF is a scan (pictures of pages, with no text), and we could not read it. Type what it says into your notes instead.' }
  return { ok: true, ...keptText(scanned), byModel: true }
}
