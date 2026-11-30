/**
 * T-221: a business's own stored file, looked up BY ITS BUSINESS as well as by its id.
 *
 * Several routes hold the service client (which no database rule holds back) and read a file's
 * storage key from an id that somebody else chose: the logo's id in a business's branding, the
 * PDF's id on a quote. Read by id alone, an id pointing at ANOTHER business's file was answered
 * with a signed address for that file: a customer's photo, a document, an estimate's PDF. Every
 * such read goes through here, and a file that is not this business's own is simply not found.
 *
 * Server only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the service client is not typed with the schema
type Db = SupabaseClient<any, any, any>

export type AssetKind = 'image' | 'document' | 'pdf'

/** The storage key of one of THIS business's files of this kind; null when it is not theirs, not that kind, or not there */
export async function ownAssetKey(db: Db, tenantId: string | null | undefined, assetId: unknown, kind: AssetKind): Promise<string | null> {
  if (!tenantId || typeof assetId !== 'string' || !assetId) return null
  const { data } = await db.from('assets').select('r2_key').eq('id', assetId).eq('tenant_id', tenantId).eq('type', kind).maybeSingle()
  const key = (data as { r2_key?: string | null } | null)?.r2_key
  return typeof key === 'string' && key ? key : null
}

/** A business's logo: an image of its own */
export const ownLogoKey = (db: Db, tenantId: string | null | undefined, logoAssetId: unknown): Promise<string | null> => ownAssetKey(db, tenantId, logoAssetId, 'image')
