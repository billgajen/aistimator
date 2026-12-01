/**
 * T-222: the web app's side of a setup job (server only).
 *
 * A route that used to wait for a model now does three quick things and answers: it writes the
 * job's row (`startSetupJob`), hands the job's id to the worker, and returns the job as the page
 * will read it. No model is asked here, by anything.
 *
 *   - One press of a button is one job: the page names each press (`requestKey`), and the same
 *     name again (a double click, a request the browser sent twice) returns the job already made.
 *   - If the worker cannot be reached the job is failed there and then, in plain words, so the page
 *     says so at once instead of waiting for a job nobody is doing.
 *   - `jobView` is the ONLY shape a page is given. It carries the result or a code and a plain
 *     sentence: never the run's own figures, an error's text, or another business's row (every
 *     read is by the signed-in business's own id).
 */
import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { SETUP_JOB_MESSAGES, cleanSlot, isRequestKey, isSetupJobKind, settledStatus, type SetupJobErrorCode, type SetupJobInputs, type SetupJobKind, type SetupJobStatus, type SetupJobView } from '@qolumns/shared'
import { askWorker, isSyncProcessing } from '@/lib/queue'
import { createAdminClient } from '@/lib/supabase/server'

type Db = SupabaseClient

interface JobRow {
  id: string
  tenant_id: string
  kind: string
  status: SetupJobStatus
  slot: string | null
  result_json: unknown
  error_code: string | null
  error_message: string | null
  created_at: string
}

const COLUMNS = 'id, tenant_id, kind, status, slot, result_json, error_code, error_message, created_at'

const isErrorCode = (code: unknown): code is SetupJobErrorCode => typeof code === 'string' && code in SETUP_JOB_MESSAGES

/** A job as a page reads it. A job still unfinished long after it was made is answered as failed ("lost"). */
export function jobView(row: JobRow, now: number = Date.now()): SetupJobView {
  const status = settledStatus(row.status, row.created_at, now)
  const lost = status === 'failed' && row.status !== 'failed'
  const code: SetupJobErrorCode = lost ? 'lost' : isErrorCode(row.error_code) ? row.error_code : 'ai_failed'
  return {
    id: row.id,
    kind: (isSetupJobKind(row.kind) ? row.kind : 'compile') as SetupJobKind,
    status,
    slot: row.slot,
    result: status === 'done' ? (row.result_json as SetupJobView['result']) : null,
    // the sentence is one of ours: the worker writes only its own plain sentences into the row
    error: status === 'failed' ? { code, message: lost ? SETUP_JOB_MESSAGES.lost : row.error_message?.slice(0, 400) || SETUP_JOB_MESSAGES[code] } : null,
    createdAt: row.created_at,
  }
}

export interface StartJob<K extends SetupJobKind> {
  tenantId: string
  userId: string
  kind: K
  input: SetupJobInputs[K]
  /** The page's own name for this press of the button */
  requestKey: unknown
  /** Where the job belongs on the page, so a reload finds it again */
  slot?: unknown
}

/** A random name for a request that sent none (an older page): the job is then simply never found again by name */
const freshKey = () => `srv_${crypto.randomUUID().replace(/-/g, '')}`

/** Write the job and hand it to the worker. Never waits for the work. */
export async function startSetupJob<K extends SetupJobKind>(job: StartJob<K>, db: Db = createAdminClient()): Promise<SetupJobView> {
  const requestKey = isRequestKey(job.requestKey) ? job.requestKey : freshKey()
  const existing = await db.from('setup_jobs').select(COLUMNS).eq('tenant_id', job.tenantId).eq('request_key', requestKey).maybeSingle()
  if (existing.data) return jobView(existing.data as JobRow)

  const inserted = await db
    .from('setup_jobs')
    .insert({ tenant_id: job.tenantId, created_by: job.userId, kind: job.kind, request_key: requestKey, slot: cleanSlot(job.slot), input_json: job.input })
    .select(COLUMNS)
    .single()
  if (inserted.error || !inserted.data) {
    // two requests with the same name at the same moment: the other one's row is the job
    const again = await db.from('setup_jobs').select(COLUMNS).eq('tenant_id', job.tenantId).eq('request_key', requestKey).maybeSingle()
    if (again.data) return jobView(again.data as JobRow)
    throw new Error(`setup job not written (${inserted.error?.code ?? 'no row'})`)
  }
  const row = inserted.data as JobRow

  // production: the queue. Local development: the worker runs it after it has answered (as quotes run directly there).
  // The worker only has to TAKE the job (it answers in well under a second); five seconds is the most this
  // request waits for that, so the route stays far inside the web host's own time limit.
  const taken = await askWorker<{ success?: boolean }>('/setup/job', { jobId: row.id, tenantId: job.tenantId, mode: isSyncProcessing() ? 'direct' : 'queue' }, 5000)
  if (taken?.success === true) return jobView(row)

  // The id only: nothing of the request
  console.error(`[Setup] the worker did not take job ${row.id} (${job.kind}); it is failed at once`)
  const failed = await db
    .from('setup_jobs')
    .update({ status: 'failed', error_code: 'ai_not_configured', error_message: SETUP_JOB_MESSAGES.ai_not_configured, finished_at: new Date().toISOString() })
    .eq('id', row.id)
    .eq('tenant_id', job.tenantId)
    .eq('status', 'queued')
    .select(COLUMNS)
    .maybeSingle()
  // (if that write found nothing, the worker did take it after all and is at work: the row says so)
  if (failed.data) return jobView(failed.data as JobRow)
  const now = await db.from('setup_jobs').select(COLUMNS).eq('id', row.id).eq('tenant_id', job.tenantId).maybeSingle()
  return jobView((now.data as JobRow | null) ?? row)
}

/** The answer of a route that started a job: 202, and the job */
export const jobStarted = (job: SetupJobView) => NextResponse.json({ job }, { status: 202 })

/** One job of this business, or null */
export async function readSetupJob(tenantId: string, jobId: string, db: Db = createAdminClient()): Promise<SetupJobView | null> {
  if (!/^[A-Za-z0-9_-]{6,80}$/.test(jobId)) return null
  const { data } = await db.from('setup_jobs').select(COLUMNS).eq('tenant_id', tenantId).eq('id', jobId).maybeSingle()
  return data ? jobView(data as JobRow) : null
}

/** How long after it was made a job is still offered to a page that reloads */
export const SLOT_OFFER_MS = 30 * 60_000

/**
 * The newest job in a place on a page that the page has not used or put aside yet (a reload picks
 * it up from here), or null. Only jobs of the last half hour: an older result belongs to an older
 * state of the page.
 */
export async function openJobInSlot(tenantId: string, slot: string, db: Db = createAdminClient(), now: number = Date.now()): Promise<SetupJobView | null> {
  const clean = cleanSlot(slot)
  if (!clean) return null
  const { data } = await db
    .from('setup_jobs')
    .select(COLUMNS)
    .eq('tenant_id', tenantId)
    .eq('slot', clean)
    .is('seen_at', null)
    .gte('created_at', new Date(now - SLOT_OFFER_MS).toISOString())
    .order('created_at', { ascending: false })
    .limit(1)
  const row = (data as JobRow[] | null)?.[0]
  return row ? jobView(row, now) : null
}

/**
 * The page has used the job's result, or put it aside: it is not offered again after a reload.
 * False when there is no such job of THIS business (another business's id, or a made-up one): the
 * route then answers "not found", never a success.
 */
export async function markSetupJobSeen(tenantId: string, jobId: string, db: Db = createAdminClient()): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]{6,80}$/.test(jobId)) return false
  const { data: own } = await db.from('setup_jobs').select('id').eq('tenant_id', tenantId).eq('id', jobId).maybeSingle()
  if (!own) return false
  await db.from('setup_jobs').update({ seen_at: new Date().toISOString() }).eq('tenant_id', tenantId).eq('id', jobId).is('seen_at', null)
  return true
}

/** T-222 (item 3): rows are deleted after 7 days. Returns how many went. For the daily job. */
export async function deleteOldSetupJobs(db: Db, keepDays: number, now: Date = new Date()): Promise<number> {
  const before = new Date(now.getTime() - keepDays * 86_400_000).toISOString()
  const { data, error } = await db.from('setup_jobs').delete().lt('created_at', before).select('id')
  if (error) {
    console.error(`[Setup] old jobs could not be deleted (${error.code ?? 'no code'})`)
    return 0
  }
  return data?.length ?? 0
}
