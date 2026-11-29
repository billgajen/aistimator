/**
 * T-216: which files she may be given, and what a file really is. Pure.
 *
 * A business uploads a PDF, a Word document (.docx) or a text file. What a file IS is read from
 * its own first bytes, on the server, after it has reached storage: the name and the type a
 * browser declares are only a claim, and a file that is not what it claims is turned away.
 */
import { ASSISTANT_KNOWLEDGE } from '@qolumns/shared'
import { withoutControls } from './knowledge-rules'

export type DocumentKind = 'pdf' | 'docx' | 'text'

export const DOCUMENT_TYPES: Record<DocumentKind, { contentTypes: string[]; extensions: string[]; words: string }> = {
  pdf: { contentTypes: ['application/pdf'], extensions: ['pdf'], words: 'a PDF' },
  docx: { contentTypes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'], extensions: ['docx'], words: 'a Word document (.docx)' },
  text: { contentTypes: ['text/plain', 'text/markdown'], extensions: ['txt', 'md', 'text'], words: 'a text file' },
}

/** What the page's file picker accepts */
export const DOCUMENT_ACCEPT = '.pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown'

const extensionOf = (name: string): string => /\.([a-z0-9]{1,8})$/i.exec(name.trim())?.[1]?.toLowerCase() ?? ''

/** What a file claims to be, from its declared type and its name; null when it is none of the three */
export function claimedKind(name: string, contentType: string): DocumentKind | null {
  const type = contentType.split(';')[0]!.trim().toLowerCase()
  const ext = extensionOf(name)
  for (const kind of Object.keys(DOCUMENT_TYPES) as DocumentKind[]) {
    if (DOCUMENT_TYPES[kind].contentTypes.includes(type) && (DOCUMENT_TYPES[kind].extensions.includes(ext) || ext === '')) return kind
  }
  // a browser that declares no type for a file (a .md, often): the name decides the claim
  if (!type || type === 'application/octet-stream') return (Object.keys(DOCUMENT_TYPES) as DocumentKind[]).find((kind) => DOCUMENT_TYPES[kind].extensions.includes(ext)) ?? null
  return null
}

/** The type a file is stored under, for its kind */
export const storedType = (kind: DocumentKind): string => DOCUMENT_TYPES[kind].contentTypes[0]!

export function checkUpload(file: { name: unknown; contentType: unknown; sizeBytes: unknown }, already: number): { ok: true; name: string; kind: DocumentKind; sizeBytes: number } | { ok: false; message: string } {
  const name = typeof file.name === 'string' ? withoutControls(file.name, false).trim().slice(0, 160) : ''
  const size = typeof file.sizeBytes === 'number' && Number.isInteger(file.sizeBytes) ? file.sizeBytes : 0
  if (!name) return { ok: false, message: 'That file has no name.' }
  if (already >= ASSISTANT_KNOWLEDGE.documents) return { ok: false, message: `You can upload up to ${ASSISTANT_KNOWLEDGE.documents} documents. Remove one to add another.` }
  const kind = claimedKind(name, typeof file.contentType === 'string' ? file.contentType : '')
  if (!kind) return { ok: false, message: `"${name}" is not a PDF, a Word document (.docx) or a text file.` }
  if (size <= 0) return { ok: false, message: `"${name}" is empty.` }
  if (size > ASSISTANT_KNOWLEDGE.documentBytes) return { ok: false, message: `"${name}" is larger than ${Math.round(ASSISTANT_KNOWLEDGE.documentBytes / 1024 / 1024)} MB.` }
  return { ok: true, name, kind, sizeBytes: size }
}

const startsWith = (bytes: Uint8Array, text: string, from = 0): boolean => [...text].every((char, i) => bytes[from + i] === char.charCodeAt(0))

/**
 * What a file really is, from its first bytes: a PDF begins "%PDF-" (a few stray bytes before it
 * are allowed, as readers allow them); a .docx is a zip ("PK"); a text file is text that decodes,
 * with nothing in it that text never holds. Anything else is none of the three.
 */
export function sniffKind(head: Uint8Array): DocumentKind | null {
  for (let at = 0; at < Math.min(head.length - 5, 1024); at++) {
    if (head[at] === 0x25 && startsWith(head, '%PDF-', at)) return 'pdf'
    // only white space or a byte-order mark may come before it
    if (![0x09, 0x0a, 0x0d, 0x20, 0xef, 0xbb, 0xbf].includes(head[at]!)) break
  }
  if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) return 'docx'
  if (head.length === 0) return null
  const sample = head.subarray(0, 8192)
  if (sample.some((byte) => byte === 0 || (byte < 0x09) || (byte > 0x0d && byte < 0x20 && byte !== 0x1b))) return null
  try {
    // a sample may end part-way through a character: the last few bytes are not held against it
    new TextDecoder('utf-8', { fatal: true }).decode(sample.subarray(0, Math.max(0, sample.length - 4)))
    return 'text'
  } catch {
    return null
  }
}

/** The words for a file that is not what it claims */
export const notWhatItSays = (claimed: DocumentKind): string => `This file is not ${DOCUMENT_TYPES[claimed].words}, whatever its name says.`

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" }

/**
 * The text of a Word document, from its main part (word/document.xml): each paragraph a line,
 * a tab and a line break as themselves, and nothing but the words (no field codes, no deleted text).
 */
export function docxText(xml: string): string {
  const body = xml
    .replace(/<w:del\b[\s\S]*?<\/w:del>/g, '')
    .replace(/<w:instrText\b[\s\S]*?<\/w:instrText>/g, '')
    .replace(/<w:tab\b[^>]*\/>/g, '\t')
    .replace(/<w:(br|cr)\b[^>]*\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<\/w:tc>/g, '\t')
    .replace(/<[^>]+>/g, '')
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&(amp|lt|gt|quot|apos);/g, (entity) => ENTITIES[entity] ?? ' ')
  return tidyText(body)
}

/** Text as it is kept: lines trimmed, no run of empty lines, no stray control characters */
export function tidyText(text: string): string {
  return withoutControls(text.replace(/\r\n?/g, '\n'))
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** A document's text, cut to what is kept of one document; `cut` says that some was left off */
export function keptText(text: string, max: number = ASSISTANT_KNOWLEDGE.documentChars): { text: string; cut: boolean } {
  const tidy = tidyText(text)
  return tidy.length > max ? { text: tidy.slice(0, max), cut: true } : { text: tidy, cut: false }
}

/** Too little text to be a document's words: a scan, or a file of pictures */
export const tooThin = (text: string, pages = 1): boolean => text.replace(/\s+/g, '').length < Math.max(40, Math.min(pages, 5) * 30)
