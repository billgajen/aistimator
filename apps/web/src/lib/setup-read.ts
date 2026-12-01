/**
 * T-222: what a setup job needs READ before the worker asks a model about it: a business's
 * website, or a document it uploaded. Server only, and no model is asked here.
 *
 * Both readers already existed and are used as they are: the website reader of T-216 (same-site
 * pages only, the address guard of T-221, robots.txt, a time budget) and the PDF reader the web
 * app already carries. What is new is the SHAPE: text page by page, so the worker can send a long
 * input in parts and join the answers in code.
 *
 * Every failure is a sentence for the business. Nothing here throws.
 */
import { SETUP_INPUT_LIMITS, type PageText } from '@qolumns/shared'
import { readSite } from '@/lib/assistant/knowledge-read'
import { docxText, sniffKind, tidyText } from '@/lib/assistant/file-rules'
import { zipPart } from '@/lib/assistant/knowledge-read'
import { generateDownloadUrl, isR2Configured, readObject } from '@/lib/r2'

export type SetupRead =
  | { ok: true; pages: PageText[] }
  /** a document with no text of its own: where the worker can fetch its bytes for the next few minutes */
  | { ok: true; file: { url: string; mimeType: string } }
  | { ok: false; code: 'unreadable' | 'nothing_found'; message: string }

/** The site's own pages, the first ones first, as text. At most `sitePages`. */
export async function readSiteForSetup(url: string, deps: Parameters<typeof readSite>[1] = {}): Promise<SetupRead> {
  const read = await readSite(url, { budgetMs: 30_000, ...deps })
  if (!read.ok) return { ok: false, code: 'unreadable', message: read.reason }
  const pages = read.pages.slice(0, SETUP_INPUT_LIMITS.sitePages).map((page) => ({ url: page.url, text: page.text.slice(0, SETUP_INPUT_LIMITS.sitePageChars) }))
  const chars = pages.reduce((sum, page) => sum + page.text.length, 0)
  if (chars < 200) return { ok: false, code: 'nothing_found', message: 'Not enough readable text was found on that site. Try describing your services in your own words instead.' }
  return { ok: true, pages }
}

/** The largest document read at all (the upload's own limit for a document) */
export const SETUP_DOCUMENT_MAX_BYTES = 25 * 1024 * 1024
/** Fewer characters than this a page, on average, and a PDF is pictures of pages, not text */
const THIN_CHARS_A_PAGE = 40
/** A text or Word file has no pages: it is cut into runs of this many characters, at line ends */
const PSEUDO_PAGE_CHARS = 3_000

/** A PDF's text, page by page; null when it cannot be opened */
export async function pdfPages(bytes: Uint8Array): Promise<{ pages: string[]; total: number } | null> {
  try {
    const { extractText, getDocumentProxy } = await import('unpdf')
    // the reader takes the bytes for its own: it is given a copy
    const pdf = await getDocumentProxy(new Uint8Array(bytes))
    const { text, totalPages } = await extractText(pdf, { mergePages: false })
    const pages = (Array.isArray(text) ? text : [text]).map((page) => tidyText(String(page ?? '')))
    return { pages, total: totalPages }
  } catch {
    return null
  }
}

/** Text with no pages of its own, cut into runs at line ends */
export function pseudoPages(text: string, size: number = PSEUDO_PAGE_CHARS): string[] {
  const out: string[] = []
  let run = ''
  for (const line of text.split('\n')) {
    if (run.length > 0 && run.length + line.length + 1 > size) {
      out.push(run)
      run = ''
    }
    run += (run ? '\n' : '') + line.slice(0, size)
  }
  if (run.trim()) out.push(run)
  return out
}

const named = (pages: readonly string[], word: string): PageText[] => pages.map((text, index) => ({ url: `${word} ${index + 1}`, text })).filter((page) => page.text.trim().length > 0)

/**
 * A document's text in pages, from its bytes and declared type. A PDF with no text of its own (a
 * scan) and a picture are answered as "send the file itself": `asFile` says where.
 */
export async function readDocumentBytes(bytes: Uint8Array, contentType: string, asFile: () => Promise<{ url: string; mimeType: string } | null>): Promise<SetupRead> {
  if (bytes.length === 0) return { ok: false, code: 'unreadable', message: 'That file is empty. Upload it again.' }
  const whole = async (tooLarge: string): Promise<SetupRead> => {
    if (bytes.length > SETUP_INPUT_LIMITS.documentScanBytes) return { ok: false, code: 'unreadable', message: tooLarge }
    const file = await asFile()
    return file ? { ok: true, file } : { ok: false, code: 'unreadable', message: 'We could not open that file. Upload it again.' }
  }
  if (contentType.startsWith('image/')) return whole('That picture is too large for us to read. Upload a smaller one.')

  const kind = sniffKind(bytes.subarray(0, 8192))
  if (kind === 'pdf') {
    const read = await pdfPages(bytes)
    if (!read) return { ok: false, code: 'unreadable', message: 'We could not open that PDF. If it has a password, remove it and upload it again.' }
    const pages = read.pages.slice(0, SETUP_INPUT_LIMITS.documentPages)
    const chars = pages.reduce((sum, page) => sum + page.length, 0)
    if (chars < THIN_CHARS_A_PAGE * Math.max(1, pages.length)) return whole('That PDF is a scan (pictures of pages, with no text), and it is too large for us to read. Upload a smaller one, or type your prices instead.')
    return { ok: true, pages: named(pages, 'page') }
  }
  if (kind === 'docx') {
    const part = zipPart(bytes, 'word/document.xml')
    const text = part ? tidyText(docxText(new TextDecoder('utf-8', { fatal: false }).decode(part))) : ''
    if (!text) return { ok: false, code: 'unreadable', message: 'We could not open that Word document. Save it again as .docx or as a PDF, and upload that.' }
    return { ok: true, pages: named(pseudoPages(text).slice(0, SETUP_INPUT_LIMITS.documentPages), 'part') }
  }
  if (kind === 'text') {
    const text = tidyText(new TextDecoder('utf-8', { fatal: false }).decode(bytes))
    if (!text) return { ok: false, code: 'nothing_found', message: 'That file has no text in it.' }
    return { ok: true, pages: named(pseudoPages(text).slice(0, SETUP_INPUT_LIMITS.documentPages), 'part') }
  }
  // anything else is sent as it is, as it always was: the model reads what it can
  return whole('That file is too large for us to read. Upload a PDF, or type your prices instead.')
}

/** One of the business's own uploaded files, read. `asset` has already been checked to be this business's. */
export async function readDocumentForSetup(asset: { r2_key: string; content_type: string | null }): Promise<SetupRead> {
  if (!isR2Configured()) return { ok: false, code: 'unreadable', message: 'File storage is not available right now. Try again.' }
  const got = await readObject(asset.r2_key, SETUP_DOCUMENT_MAX_BYTES)
  if (!got) return { ok: false, code: 'unreadable', message: 'We could not find that file. Upload it again.' }
  if ('tooLarge' in got) return { ok: false, code: 'unreadable', message: 'That file is too large for us to read. Upload a smaller one.' }
  const contentType = asset.content_type || 'application/octet-stream'
  return readDocumentBytes(got.bytes, contentType, async () => {
    try {
      // a link that works for ten minutes, for our own worker only (it is never given to a page)
      return { url: await generateDownloadUrl(asset.r2_key, 600), mimeType: contentType }
    } catch {
      return null
    }
  })
}
