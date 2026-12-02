/**
 * T-225 (E4): the worker's own health answer, `GET /health`.
 *
 * It was a list of which settings exist. Now it also looks:
 *   database   one small read, with a time limit (the row the 5-minute check keeps)
 *   queue      the queue is bound to this worker
 *   storage    the file store is bound and answers (a look for a file that need not exist)
 *   scheduled  the 5-minute check of waiting requests ran in the last SCHEDULED_LATE_MINUTES
 *              (production only: no other environment has the timer). The database read above
 *              IS that check's own note, so this costs nothing more.
 *
 * `200 { ok: true, … }` when every check passes, `503 { ok: false, failed: [names] }` when one
 * does not. No sign-in (an uptime monitor asks), so:
 *   - the answer holds names and states only: no setting's value, no address, no id, nothing
 *     of a customer or a business, and never an error's words;
 *   - it is cheap: one answer is kept in memory and given to everyone for HEALTH_KEEP_MS (a
 *     failing one for HEALTH_KEEP_FAILING_MS, so a recovery shows quickly), the looks have
 *     HEALTH_CHECK_TIMEOUT_MS each and run side by side, and no AI model is ever asked.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

export const HEALTH_KEEP_MS = 30_000
export const HEALTH_KEEP_FAILING_MS = 5_000
export const HEALTH_CHECK_TIMEOUT_MS = 2_000
/** The check runs every 5 minutes: three missed runs is "late" */
export const SCHEDULED_LATE_MINUTES = 15

/** The row the 5-minute check writes at every run (ops-alert.ts, checkQueue) */
const WATCH_KIND = 'queue_watch'
/** A file that need not exist: the look only has to come back */
const STORAGE_PROBE_KEY = 'health/probe'

export type HealthCheck = 'database' | 'queue' | 'storage' | 'scheduled'
export type HealthState = 'ok' | 'failed' | 'missing' | 'late' | 'not_checked'

export interface HealthAnswer {
  ok: boolean
  /** 'ok' or 'failing' (the older key, kept: the check runner and DEPLOY.md read it) */
  status: 'ok' | 'failing'
  checks: Record<HealthCheck, HealthState>
  /** The names of the checks that did not pass */
  failed: HealthCheck[]
  /** When the 5-minute check last ran (ISO), or null when that is not known */
  scheduledLastRunAt: string | null
  checkedAt: string
}

export interface HealthEnv {
  ENVIRONMENT?: string
  QUOTE_JOBS?: unknown
  ASSETS?: { head(key: string): Promise<unknown> }
}

export interface HealthDeps {
  now?: () => number
  timeoutMs?: number
}

class TooSlow extends Error {}

/** `work`, or a rejection after `ms`. The work itself is given a signal to stop by where it can take one. */
async function within<T>(ms: number, work: (signal: AbortSignal) => PromiseLike<T>): Promise<T> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      Promise.resolve(work(controller.signal)),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort()
          reject(new TooSlow())
        }, ms)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** The looks themselves, not kept. Never throws. */
export async function checkHealth(env: HealthEnv, supabase: SupabaseClient | null, deps: HealthDeps = {}): Promise<HealthAnswer> {
  const now = (deps.now ?? Date.now)()
  const timeoutMs = deps.timeoutMs ?? HEALTH_CHECK_TIMEOUT_MS
  const production = env.ENVIRONMENT === 'production'

  const database = (async (): Promise<{ state: HealthState; lastRunAt: string | null }> => {
    if (!supabase) return { state: 'missing', lastRunAt: null }
    try {
      const { data, error } = await within(timeoutMs, (signal) => supabase.from('ops_alerts').select('last_sent_at').eq('kind', WATCH_KIND).abortSignal(signal).maybeSingle())
      if (error) return { state: 'failed', lastRunAt: null }
      const at = (data as { last_sent_at?: unknown } | null)?.last_sent_at
      return { state: 'ok', lastRunAt: typeof at === 'string' && !Number.isNaN(Date.parse(at)) ? new Date(at).toISOString() : null }
    } catch {
      return { state: 'failed', lastRunAt: null }
    }
  })()

  const storage = (async (): Promise<HealthState> => {
    const bucket = env.ASSETS
    if (!bucket || typeof bucket.head !== 'function') return 'missing'
    try {
      await within(timeoutMs, () => bucket.head(STORAGE_PROBE_KEY))
      return 'ok'
    } catch {
      return 'failed'
    }
  })()

  const [db, store] = await Promise.all([database, storage])
  const queue: HealthState = env.QUOTE_JOBS ? 'ok' : 'missing'
  // only where the timer exists, and only when the database could say
  let scheduled: HealthState = 'not_checked'
  if (production && db.state === 'ok') {
    scheduled = db.lastRunAt !== null && now - Date.parse(db.lastRunAt) <= SCHEDULED_LATE_MINUTES * 60_000 ? 'ok' : 'late'
  }

  const checks: Record<HealthCheck, HealthState> = { database: db.state, queue, storage: store, scheduled }
  const failed = (Object.keys(checks) as HealthCheck[]).filter((name) => checks[name] !== 'ok' && checks[name] !== 'not_checked')
  return { ok: failed.length === 0, status: failed.length === 0 ? 'ok' : 'failing', checks, failed, scheduledLastRunAt: db.lastRunAt, checkedAt: new Date(now).toISOString() }
}

let kept: { at: number; answer: HealthAnswer } | null = null

/** For tests: forget the kept answer */
export function forgetHealth(): void {
  kept = null
}

/**
 * The answer to give now: the kept one while it is fresh, otherwise a new look. So however
 * often it is asked, the database and the file store are asked about once in HEALTH_KEEP_MS
 * (HEALTH_KEEP_FAILING_MS while something is failing). Only the finished answer is kept, never
 * a look still under way: a request must not wait on work another request started.
 */
export async function healthNow(env: HealthEnv, supabaseOf: () => SupabaseClient | null, deps: HealthDeps = {}): Promise<HealthAnswer> {
  const clock = deps.now ?? Date.now
  if (kept && clock() - kept.at < (kept.answer.ok ? HEALTH_KEEP_MS : HEALTH_KEEP_FAILING_MS)) return kept.answer
  let supabase: SupabaseClient | null = null
  try {
    supabase = supabaseOf()
  } catch {
    supabase = null
  }
  const answer = await checkHealth(env, supabase, deps)
  kept = { at: clock(), answer }
  return answer
}
