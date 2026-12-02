/**
 * T-221: the daily clean-up of uploads that were never linked to a request.
 *
 * Starting an upload makes a row and hands out a signed address to put the file at; a request for
 * a quote then links its files. A file whose request never came (a visitor who left, or somebody
 * starting uploads for the sake of it) stayed for ever: the row and the stored object. After 24
 * hours it is removed.
 *
 * WHICH files is decided in the database (`stale_unlinked_uploads`, migration 59), where every
 * reference can be seen at once: only a photo or a document made by one of the two "start an
 * upload" routes, with no request, and never one that a request, a held request, a problem
 * report's screenshot, a business's logo or an estimate's PDF points at.
 *
 * The object goes first and the row after it: if storage fails, the row stays and tomorrow's run
 * tries again. Server only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { smallPhotoKey } from './small-photo'
import { visionPhotoKey } from '@qolumns/shared'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the service client is not typed with the schema
type Db = SupabaseClient<any, any, any>

/** An upload with no request is removed after this long */
export const UNLINKED_UPLOAD_HOURS = 24
/** The most removed in one run (the job has a minute; what is left goes tomorrow) */
export const UNLINKED_UPLOAD_BATCH = 300

const ROWS_PER_DELETE = 100

export interface StaleUploadsResult {
  found: number
  rows: number
  objects: number
}

export const staleUploadCutoff = (now: Date, hours: number = UNLINKED_UPLOAD_HOURS): string => new Date(now.getTime() - hours * 3_600_000).toISOString()

export async function cleanUpStaleUploads(db: Db, opts: { now?: Date; deleteObjects: ((keys: string[]) => Promise<number>) | null; batch?: number }): Promise<StaleUploadsResult> {
  const out: StaleUploadsResult = { found: 0, rows: 0, objects: 0 }
  const { data, error } = await db.rpc('stale_unlinked_uploads', { p_before: staleUploadCutoff(opts.now ?? new Date()), p_limit: opts.batch ?? UNLINKED_UPLOAD_BATCH })
  if (error) throw new Error(`stale uploads: ${error.code ?? 'could not be listed'}`)
  const rows = ((data ?? []) as Array<{ id: string; tenant_id: string; r2_key: string; kind: string }>).filter((row) => typeof row.id === 'string' && typeof row.r2_key === 'string')
  out.found = rows.length
  if (rows.length === 0) return out
  if (opts.deleteObjects) {
    const keys = rows.map((row) => row.r2_key)
    out.objects = await opts.deleteObjects(keys)
    // a photo's small copy sits beside it under a derived key and has no row of its own
    await opts.deleteObjects(rows.filter((row) => row.kind === 'image').map((row) => smallPhotoKey(row.r2_key)))
    // T-225 (A2): a 1,280 px "vision copy" was uploaded beside each photo for one day (T-224, 2 Dec 2026). None is
    // made any more; the ones made then still go with their photo here.
    await opts.deleteObjects(rows.filter((row) => row.kind === 'image').map((row) => visionPhotoKey(row.r2_key)))
  }
  // still unlinked, said again at the moment of deleting: a request that linked one in the meantime keeps its file's row.
  // A hundred ids at a time: the ids travel in the request's address, and three hundred of them are too long for one.
  for (let i = 0; i < rows.length; i += ROWS_PER_DELETE) {
    const ids = rows.slice(i, i + ROWS_PER_DELETE).map((row) => row.id)
    const { data: gone, error: deleteError } = await db.from('assets').delete().in('id', ids).is('quote_request_id', null).select('id')
    if (deleteError) throw new Error(`stale uploads: ${deleteError.code ?? 'failed'}`)
    out.rows += (gone ?? []).length
  }
  return out
}
