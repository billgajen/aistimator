/**
 * T-221: the files a request for a quote may carry.
 *
 * A request names its photos and documents by id, and the ids come from the visitor's page. Each
 * must be:
 *   - this business's own (never another business's file);
 *   - a photo or a document (never a logo, an estimate's PDF or something the assistant was given
 *     to read: those live in folders of their own);
 *   - held by NO request yet. A file another customer's request already holds is theirs: before
 *     this, sending its id again moved it to the new request, and its new "owner" could open it.
 * And when the check cannot be made at all (the database did not answer) the request is refused.
 * It used to go ahead unchecked.
 *
 * Server only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the service client is not typed with the schema
type Db = SupabaseClient<any, any, any>

/** The most files one request may name (an upload is started ten at a time; a request has a few) */
export const MAX_REQUEST_ASSETS = 40
/** Folders under a business's own that are never a customer's upload */
const NOT_AN_UPLOAD = ['branding', 'pdfs', 'assistant']

export type AssetCheck = { ok: true; ids: string[] } | { ok: false; why: 'invalid' } | { ok: false; why: 'unavailable'; code: string }

/** Is this storage key a customer's or the business's own upload, and not one of our own folders? Pure. */
export function isUploadKey(tenantId: string, key: unknown): boolean {
  if (typeof key !== 'string' || !key) return false
  const own = `${tenantId}/`
  if (!key.startsWith(own)) return true // a messaging channel's own folder: its files are linked by that channel
  return !NOT_AN_UPLOAD.includes(key.slice(own.length).split('/')[0] ?? '')
}

export async function checkRequestAssets(db: Db, tenantId: string, assetIds: unknown): Promise<AssetCheck> {
  if (assetIds === undefined || assetIds === null) return { ok: true, ids: [] }
  if (!Array.isArray(assetIds) || assetIds.some((id) => typeof id !== 'string' || !id || id.length > 80)) return { ok: false, why: 'invalid' }
  const ids = [...new Set(assetIds as string[])]
  if (ids.length === 0) return { ok: true, ids: [] }
  if (ids.length > MAX_REQUEST_ASSETS) return { ok: false, why: 'invalid' }
  const { data, error } = await db.from('assets').select('id, r2_key').eq('tenant_id', tenantId).is('quote_request_id', null).in('type', ['image', 'document']).in('id', ids)
  // fail closed: a check that could not be made is not a check that passed
  if (error) return { ok: false, why: 'unavailable', code: error.code ?? 'unknown' }
  const rows = (data ?? []) as Array<{ id: string; r2_key: string | null }>
  if (rows.length !== ids.length || rows.some((row) => !isUploadKey(tenantId, row.r2_key))) return { ok: false, why: 'invalid' }
  return { ok: true, ids }
}
