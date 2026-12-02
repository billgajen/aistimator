/**
 * T-225 (E1): "Download my data", the web app's side (server only).
 *
 * A press of the button does three quick things and answers: it writes a row in `data_exports`,
 * hands its id to the worker (the queue in production, directly in local development: the way a
 * setup job travels, lib/setup-jobs.ts), and returns the copy as the page will read it. The copy
 * itself is made by the worker (apps/worker/src/data-export.ts).
 *
 *   - One copy at a time for a business (the database refuses a second open row), and
 *     `ACCOUNT_DATA.exportsPerDay` in 24 hours. A copy that never finished stops counting as open
 *     after half an hour, so it can never block the next one for good.
 *   - The file is never sent and its place in storage is never told. Download is asked for signed
 *     in, by the business the copy belongs to; the answer is an address that works for five
 *     minutes. After `ACCOUNT_DATA.exportLinkDays` days the file is deleted (`purgeExpiredExports`,
 *     run by the daily clean-up job).
 *   - `exportView` is the ONLY shape a page is given: a state, dates, a size and a plain sentence.
 *
 * Every read and write is by the business's own id.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { ACCOUNT_DATA, accountDate, exportFileName, tenantFilePrefixes, type AccountActor, type DataExportStatus } from '@qolumns/shared'
import { EXPORT_COPY, type ExportView } from './copy'
import { askWorker, isSyncProcessing } from '@/lib/queue'
import { deleteFromR2, generateDownloadUrl, isR2Configured } from '@/lib/r2'

export { EXPORT_COPY }
export type { ExportView }

type Db = Pick<SupabaseClient, 'from'>

interface ExportRow {
  id: string
  tenant_id: string
  requested_via: string | null
  status: DataExportStatus
  r2_key: string | null
  size_bytes: number | null
  error_code: string | null
  expires_at: string | null
  finished_at: string | null
  created_at: string
}

const COLUMNS = 'id, tenant_id, requested_via, status, r2_key, size_bytes, error_code, expires_at, finished_at, created_at'
const OPEN: DataExportStatus[] = ['queued', 'working']
/** The codes of a copy that was asked for and never begun */
const NEVER_STARTED = ['not_started', 'lost']

/** A copy still open long after it was asked for is answered as failed */
function settled(row: ExportRow, now: number): DataExportStatus {
  if (OPEN.includes(row.status) && now - new Date(row.created_at).getTime() > ACCOUNT_DATA.exportLostAfterMs) return 'failed'
  if (row.status === 'ready' && (!row.expires_at || new Date(row.expires_at).getTime() <= now)) return 'expired'
  return row.status
}

/** A copy as a page reads it. Pure. */
export function exportView(row: ExportRow, now: number = Date.now()): ExportView {
  const status = settled(row, now)
  const message =
    status === 'queued' || status === 'working'
      ? EXPORT_COPY.working
      : status === 'failed'
        ? row.error_code === 'too_large'
          ? EXPORT_COPY.tooLarge
          : EXPORT_COPY.failed
        : status === 'expired'
          ? EXPORT_COPY.expired
          : null
  return {
    id: row.id,
    status,
    by: row.requested_via === 'admin' ? 'admin' : 'owner',
    createdAt: row.created_at,
    keptUntil: status === 'ready' ? accountDate(row.expires_at) : null,
    sizeBytes: status === 'ready' ? row.size_bytes : null,
    canDownload: status === 'ready',
    message,
  }
}

/** This business's latest copies, newest first */
export async function listExports(db: Db, tenantId: string, now: number = Date.now()): Promise<ExportView[]> {
  const { data } = await db.from('data_exports').select(COLUMNS).eq('tenant_id', tenantId).order('created_at', { ascending: false }).limit(5)
  return ((data ?? []) as ExportRow[]).filter((row) => row.tenant_id === tenantId).map((row) => exportView(row, now))
}

export type StartExportResult = { ok: true; export: ExportView } | { ok: false; why: 'in_progress' | 'too_many' | 'not_started'; message: string }

export interface StartExportDeps {
  /** Hands the job to the worker: true when the worker took it */
  hand: (job: { exportId: string; tenantId: string }) => Promise<boolean>
  now: () => number
}

const startDeps = (): StartExportDeps => ({
  hand: async (job) => (await askWorker<{ success?: boolean }>('/data-export/job', { ...job, mode: isSyncProcessing() ? 'direct' : 'queue' }, 5000))?.success === true,
  now: () => Date.now(),
})

/** Write the row and hand it to the worker. Never waits for the copy. */
export async function startDataExport(db: Db, input: { tenantId: string; userId: string; via: AccountActor }, deps: StartExportDeps = startDeps()): Promise<StartExportResult> {
  const now = deps.now()
  const { tenantId } = input

  // a copy that never finished no longer counts as open (the worker never took it, or stopped half way)
  await db
    .from('data_exports')
    .update({ status: 'failed', error_code: 'lost', finished_at: new Date(now).toISOString() })
    .eq('tenant_id', tenantId)
    .in('status', OPEN)
    .lt('created_at', new Date(now - ACCOUNT_DATA.exportLostAfterMs).toISOString())

  const recent = await db.from('data_exports').select('id, tenant_id, status, requested_via, error_code').eq('tenant_id', tenantId).gte('created_at', new Date(now - 86_400_000).toISOString())
  const rows = (recent.data ?? []) as Array<{ status: DataExportStatus; requested_via: string | null; error_code: string | null }>
  if (rows.some((row) => OPEN.includes(row.status))) return { ok: false, why: 'in_progress', message: EXPORT_COPY.inProgress }
  // The day's number is the business's own: a copy our support team made for it does not use one up,
  // and neither does a copy that was never started (the worker could not be reached).
  const counted = rows.filter((row) => row.requested_via !== 'admin' && !(row.status === 'failed' && NEVER_STARTED.includes(row.error_code ?? '')))
  if (input.via === 'owner' && counted.length >= ACCOUNT_DATA.exportsPerDay) return { ok: false, why: 'too_many', message: EXPORT_COPY.tooMany }

  const inserted = await db.from('data_exports').insert({ tenant_id: tenantId, requested_by: input.userId, requested_via: input.via }).select(COLUMNS).single()
  if (inserted.error || !inserted.data) {
    // two presses at the same moment: the database let one row through, and that one is the copy
    if (inserted.error?.code === '23505') return { ok: false, why: 'in_progress', message: EXPORT_COPY.inProgress }
    throw new Error(`data export not written (${inserted.error?.code ?? 'no row'})`)
  }
  const row = inserted.data as ExportRow

  if (await deps.hand({ exportId: row.id, tenantId })) return { ok: true, export: exportView(row, now) }

  // The id only: nothing of the business
  console.error(`[Export] the worker did not take ${row.id}; it is failed at once`)
  await db.from('data_exports').update({ status: 'failed', error_code: 'not_started', finished_at: new Date(deps.now()).toISOString() }).eq('id', row.id).eq('tenant_id', tenantId).eq('status', 'queued')
  return { ok: false, why: 'not_started', message: EXPORT_COPY.notStarted }
}

export type DownloadResult = { ok: true; url: string; expiresInSeconds: number } | { ok: false; why: 'not_found' | 'expired' | 'not_ready' | 'storage'; message: string }

/** Is this key a copy of THIS business's data? The key is ours, but it is checked before an address is made for it. */
export function isOwnExportKey(tenantId: string, key: unknown): key is string {
  if (typeof key !== 'string' || key.includes('..') || !key.endsWith('.zip')) return false
  try {
    return key.startsWith(`${tenantFilePrefixes(tenantId)[0]}exports/`)
  } catch {
    return false
  }
}

/**
 * A short-lived address for one finished copy of this business's. Asked for signed in; another
 * business's copy, or a made-up id, is "not there".
 */
export async function exportDownloadUrl(
  db: Db,
  tenantId: string,
  exportId: string,
  deps: { sign: (key: string, seconds: number, fileName: string) => Promise<string>; now: () => number } = { sign: generateDownloadUrl, now: () => Date.now() }
): Promise<DownloadResult> {
  if (!/^[A-Za-z0-9_-]{6,80}$/.test(exportId)) return { ok: false, why: 'not_found', message: EXPORT_COPY.notThere }
  const { data } = await db.from('data_exports').select(COLUMNS).eq('tenant_id', tenantId).eq('id', exportId).maybeSingle()
  const row = data as ExportRow | null
  if (!row || row.tenant_id !== tenantId) return { ok: false, why: 'not_found', message: EXPORT_COPY.notThere }
  const status = settled(row, deps.now())
  if (status === 'expired') return { ok: false, why: 'expired', message: EXPORT_COPY.expired }
  if (status !== 'ready' || !isOwnExportKey(tenantId, row.r2_key)) return { ok: false, why: 'not_ready', message: status === 'failed' ? EXPORT_COPY.failed : EXPORT_COPY.working }
  try {
    const url = await deps.sign(row.r2_key, ACCOUNT_DATA.downloadUrlSeconds, exportFileName(row.created_at))
    return { ok: true, url, expiresInSeconds: ACCOUNT_DATA.downloadUrlSeconds }
  } catch (error) {
    console.error(`[Export] no address could be made for ${row.id} (${error instanceof Error ? error.name : 'unknown error'})`)
    return { ok: false, why: 'storage', message: EXPORT_COPY.storage }
  }
}

/** A row is kept this long after its copy is gone (so the page can say "deleted"), then the row goes too */
export const EXPORT_ROW_KEEP_DAYS = 90
const PURGE_BATCH = 200
const IDS_PER_WRITE = 100

/** (a type, not an interface, so a daily job can hand it on as its counts) */
export type PurgeExportsResult = {
  /** Copies past their date whose file was deleted and whose row now says so */
  expired: number
  objects: number
  /** Old rows removed */
  rows: number
  stoppedForBudget: boolean
}

/**
 * The daily clean-up of copies: a finished copy past its date has its file deleted from storage
 * and its row marked expired; rows older than 90 days are removed. The object goes first and the
 * row after it: if storage fails, the row stays "ready but past its date" (which no page offers
 * and no download accepts) and tomorrow's run tries again. For the daily job (api/cron).
 */
export async function purgeExpiredExports(
  supabase: Db,
  options: { budgetMs: number; now?: Date; deleteObjects?: ((keys: string[]) => Promise<number>) | null }
): Promise<PurgeExportsResult> {
  const started = Date.now()
  const now = options.now ?? new Date()
  const deleteObjects = options.deleteObjects !== undefined ? options.deleteObjects : isR2Configured() ? deleteFromR2 : null
  const out: PurgeExportsResult = { expired: 0, objects: 0, rows: 0, stoppedForBudget: false }
  const timeLeft = () => options.budgetMs - (Date.now() - started)

  for (;;) {
    if (timeLeft() <= 0) {
      out.stoppedForBudget = true
      return out
    }
    const { data, error } = await supabase.from('data_exports').select('id, tenant_id, r2_key').eq('status', 'ready').lt('expires_at', now.toISOString()).order('expires_at', { ascending: true }).limit(PURGE_BATCH)
    if (error) throw new Error(`expired exports: ${error.code ?? 'could not be listed'}`)
    const due = (data ?? []) as Array<{ id: string; tenant_id: string; r2_key: string | null }>
    if (due.length === 0) break
    // only a key that is a copy in its own business's folder is ever deleted here
    const keys = due.filter((row) => isOwnExportKey(row.tenant_id, row.r2_key)).map((row) => row.r2_key as string)
    if (deleteObjects && keys.length > 0) out.objects += await deleteObjects(keys)
    for (let at = 0; at < due.length; at += IDS_PER_WRITE) {
      const ids = due.slice(at, at + IDS_PER_WRITE).map((row) => row.id)
      const { error: writeError } = await supabase.from('data_exports').update({ status: 'expired', r2_key: null }).in('id', ids).eq('status', 'ready')
      if (writeError) throw new Error(`expired exports: ${writeError.code ?? 'could not be marked'}`)
      out.expired += ids.length
    }
    if (due.length < PURGE_BATCH) break
  }

  const before = new Date(now.getTime() - EXPORT_ROW_KEEP_DAYS * 86_400_000).toISOString()
  const { data: gone, error: deleteError } = await supabase.from('data_exports').delete().in('status', ['failed', 'expired']).lt('created_at', before).select('id')
  if (deleteError) console.error(`[Export] old rows could not be deleted (${deleteError.code ?? 'no code'})`)
  out.rows = gone?.length ?? 0
  return out
}
