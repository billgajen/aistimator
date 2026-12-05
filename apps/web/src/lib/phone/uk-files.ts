/**
 * T-231: a sole trader's photo ID and proof of address, asked for only when a registration was
 * refused for want of identity. The browser uploads each straight to our private storage (an
 * address good for exactly that file's size and type, for ten minutes), under the business's own
 * folder; the server then reads them back, checks what they are, and sends them to the phone
 * company. Deleted once approved, and with the account. Nobody else ever sees them. Server only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { UK_ID_MAX_BYTES, UK_ID_TYPES } from '@qolumns/shared'
import { generateUploadUrl, isR2Configured } from '@/lib/r2'
import { loadRegistration, type IdFile } from './uk-register'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

/** The kinds of proof of address the UK rules accept for a person, as the provider names them */
export const ADDRESS_PROOF_TYPES = ['utility_bill', 'tax_document', 'rental_receipt', 'government_issued_document'] as const
/** A photo ID: a passport, or another government document such as a driving licence */
export const IDENTITY_TYPES = ['passport', 'government_issued_document'] as const

const KINDS = ['proof_of_identity', 'proof_of_address'] as const
type Kind = (typeof KINDS)[number]

export const idKeyPrefix = (tenantId: string) => `${tenantId}/phone-id/`

/** Where the browser may put the two files: one address each */
export async function idUploadUrls(db: Db, tenantId: string, files: unknown): Promise<{ ok: true; uploads: Array<{ kind: Kind; key: string; url: string; contentType: string }> } | { ok: false; message: string }> {
  const row = await loadRegistration(db, tenantId)
  if (!row || row.status !== 'rejected' || !row.needs_id) return { ok: false, message: 'Your documents are not needed.' }
  if (!isR2Configured()) return { ok: false, message: 'Files cannot be sent just now. Try again later.' }
  const list = Array.isArray(files) ? files : []
  const uploads: Array<{ kind: Kind; key: string; url: string; contentType: string }> = []
  for (const kind of KINDS) {
    const f = list.find((x) => (x as { kind?: unknown })?.kind === kind) as { contentType?: unknown; size?: unknown } | undefined
    const type = typeof f?.contentType === 'string' ? f.contentType : ''
    const size = typeof f?.size === 'number' ? f.size : 0
    if (!UK_ID_TYPES[type]) return { ok: false, message: 'Use a PDF, JPG or PNG file.' }
    if (size <= 0 || size > UK_ID_MAX_BYTES) return { ok: false, message: 'Each file can be up to 5 MB.' }
    const key = `${idKeyPrefix(tenantId)}${crypto.randomUUID()}.${UK_ID_TYPES[type]}`
    uploads.push({ kind, key, url: await generateUploadUrl(key, type, 600, size), contentType: type })
  }
  return { ok: true, uploads }
}

/** The files the browser says it uploaded, held to this business's own folder and to what is accepted; null when they are not two good ones */
export function idFilesOf(tenantId: string, files: unknown): Array<{ key: string; kind: IdFile['kind']; documentType: string; contentType: string }> | null {
  const list = Array.isArray(files) ? files : []
  const out: Array<{ key: string; kind: IdFile['kind']; documentType: string; contentType: string }> = []
  for (const kind of KINDS) {
    const f = list.find((x) => (x as { kind?: unknown })?.kind === kind) as { key?: unknown; documentType?: unknown; contentType?: unknown } | undefined
    const key = typeof f?.key === 'string' ? f.key : ''
    const contentType = typeof f?.contentType === 'string' ? f.contentType : ''
    const allowed: readonly string[] = kind === 'proof_of_identity' ? IDENTITY_TYPES : ADDRESS_PROOF_TYPES
    const documentType = typeof f?.documentType === 'string' && allowed.includes(f.documentType) ? f.documentType : (allowed[kind === 'proof_of_identity' ? 1 : 0] ?? '')
    if (!key.startsWith(idKeyPrefix(tenantId)) || key.includes('..') || !/^[\w/-]+\.(pdf|jpg|png)$/.test(key) || !UK_ID_TYPES[contentType]) return null
    out.push({ key, kind, documentType, contentType })
  }
  return out
}
