/**
 * T-225 (D1): the one wrapper every daily job runs through.
 *
 * Until now there was one daily job: a single function with 60 seconds that expired quotes, sent
 * reminders, cleaned up, renewed connections, wrote the notes of calls nobody ended, queued
 * websites and more, one after the other. A slow step used up the time of every step after it
 * (the 90-day emptying of old calls among them), a step that threw in the wrong place stopped the
 * rest, and nobody was told either way.
 *
 * Now each job is its own route with its own time (app/api/cron/<job>/route.ts, scheduled in
 * vercel.json), and each job is a short list of steps ("passes", app/api/cron/jobs.ts) run by
 * `runCronJob`:
 *   - a pass that throws does not stop the next one;
 *   - a job has a time budget, kept under its route's limit. A pass still running when the budget
 *     ends is no longer waited for, and the passes after it are not started: all are reported;
 *   - one log line per pass: the job, the pass, how it went, how long it took and its counts.
 *     Counts only: never a name, an address or an error's message (only its name);
 *   - when any pass failed or was not reached, the owner is alerted once for the job, naming the
 *     job and each such pass (lib/ops-alert.ts, both channels; one alert per job per hour).
 *
 * Every job route is authorised the same way, here: the host sends
 * `Authorization: Bearer ${CRON_SECRET}`; without the setting the route refuses to run.
 */
import { unstable_noStore as noStore } from 'next/cache'
import { NextResponse } from 'next/server'
import { errorNameOf, type OpsAlert } from '@qolumns/shared'
import { sendOpsAlert, type OpsAlertOptions } from '@/lib/ops-alert'
import { sameSecret } from '@/lib/secret-compare'
import { createAdminClient } from '@/lib/supabase/server'

export type CronAdmin = ReturnType<typeof createAdminClient>

/** What a pass is given */
export interface CronContext {
  supabase: CronAdmin
  now: Date
  nowIso: string
  /** Milliseconds of the job's budget left (a very large number for a job with no budget). A pass that loops checks it. */
  timeLeftMs(): number
}

/** What a pass did, as counts. null: there was nothing for it to do here (its part of the product is not switched on). */
export type PassResult = Record<string, unknown> | null

export interface CronPass {
  name: string
  run(ctx: CronContext): Promise<PassResult>
}

export interface CronJob {
  /** The job's name: its route is /api/cron/<name> */
  name: string
  /** The time its passes have together, in milliseconds: under the route's `maxDuration`, with room left for the alert */
  budgetMs: number
  passes: readonly CronPass[]
}

export interface PassReport {
  ok: boolean
  ms: number
  /** A pass that failed: the error's name, or 'out of time' (it was still running, or was never started, when the budget ended) */
  error?: string
  result?: PassResult
}

export interface JobReport {
  job: string
  ok: boolean
  ms: number
  passes: Record<string, PassReport>
}

export interface CronDeps {
  supabase: CronAdmin
  /** false: no budget (the old all-in-one address, which the checks call on a machine with no time limit) */
  budget?: boolean
  alert?: (alert: OpsAlert, options: OpsAlertOptions) => Promise<unknown>
  clock?: () => number
  log?: (line: string, failed: boolean) => void
}

const OUT_OF_TIME = 'out of time'
const NO_LIMIT = Number.MAX_SAFE_INTEGER

/** A pass's counts as one short piece of a log line: numbers, true/false and short words, one level down at most */
export function countsLine(result: PassResult): string {
  if (!result) return 'nothing to do'
  const parts: string[] = []
  const add = (label: string, value: unknown): void => {
    if (typeof value === 'number' || typeof value === 'boolean') parts.push(`${label}=${value}`)
    else if (typeof value === 'string' && /^[a-z_ ]{1,24}$/.test(value)) parts.push(`${label}=${value}`)
  }
  for (const [label, value] of Object.entries(result)) {
    if (value && typeof value === 'object' && !Array.isArray(value)) for (const [inner, innerValue] of Object.entries(value)) add(`${label}.${inner}`, innerValue)
    else add(label, value)
  }
  return parts.join(' ') || 'done'
}

/** Run one job's passes, in order. Never throws. */
export async function runCronJob(job: CronJob, deps: CronDeps): Promise<JobReport> {
  const clock = deps.clock ?? Date.now
  const log = deps.log ?? ((line: string, failed: boolean) => (failed ? console.error(line) : console.log(line)))
  const started = clock()
  const budgetMs = deps.budget === false ? NO_LIMIT : job.budgetMs
  const timeLeftMs = (): number => (budgetMs === NO_LIMIT ? NO_LIMIT : Math.max(0, budgetMs - (clock() - started)))
  const now = new Date(started)
  const ctx: CronContext = { supabase: deps.supabase, now, nowIso: now.toISOString(), timeLeftMs }
  const passes: Record<string, PassReport> = {}

  for (const pass of job.passes) {
    const passStarted = clock()
    const left = timeLeftMs()
    if (left <= 0) {
      passes[pass.name] = { ok: false, ms: 0, error: OUT_OF_TIME }
      log(`[Cron] ${job.name}/${pass.name} NOT STARTED: the job was out of time`, true)
      continue
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const work = pass.run(ctx)
      // a pass no longer waited for may still fail later: that must not surface as an unhandled rejection
      work.catch(() => undefined)
      const result =
        budgetMs === NO_LIMIT
          ? await work
          : await Promise.race([
              work,
              new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(Object.assign(new Error(OUT_OF_TIME), { name: OUT_OF_TIME })), left)
              }),
            ])
      const ms = clock() - passStarted
      passes[pass.name] = { ok: true, ms, result }
      log(`[Cron] ${job.name}/${pass.name} ok in ${ms} ms: ${countsLine(result)}`, false)
    } catch (error) {
      const ms = clock() - passStarted
      // the name only: a message can carry a customer's row
      const name = errorNameOf(error)
      passes[pass.name] = { ok: false, ms, error: name }
      log(`[Cron] ${job.name}/${pass.name} FAILED in ${ms} ms: ${name}`, true)
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  const failed = Object.entries(passes).filter(([, report]) => !report.ok)
  const report: JobReport = { job: job.name, ok: failed.length === 0, ms: clock() - started, passes }
  log(`[Cron] ${job.name} done in ${report.ms} ms: ${job.passes.length - failed.length} of ${job.passes.length} passes ok`, failed.length > 0)
  if (failed.length > 0) {
    try {
      const alert = deps.alert ?? ((raised: OpsAlert, options: OpsAlertOptions) => sendOpsAlert(deps.supabase, raised, process.env, options))
      await alert(
        { kind: 'cron_failed', details: { Job: job.name, Failed: failed.map(([name, pass]) => `${name} (${pass.error ?? 'failed'})`).join(', '), Passes: `${job.passes.length - failed.length} of ${job.passes.length} ran to their end` } },
        // each job is heard for itself: one job's failure does not hold back another's inside the hour
        { claimAs: `cron_failed:${job.name}` }
      )
    } catch {
      /* an alert that cannot be raised never fails the job */
    }
  }
  return report
}

/**
 * Is this request the host's scheduler? Null when it is; otherwise the answer to give. The
 * secret is compared in the same time whatever was sent (T-221), and with no CRON_SECRET set
 * nothing runs.
 */
export function refuseUnlessCron(request: Request): NextResponse | null {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret) {
    console.error('[Cron] CRON_SECRET not configured — refusing to run')
    return NextResponse.json({ error: { code: 'NOT_CONFIGURED', message: 'CRON_SECRET is not set' } }, { status: 503 })
  }
  // T-221: compared in the same time whatever was sent
  if (!sameSecret(request.headers.get('authorization'), `Bearer ${cronSecret}`)) {
    return NextResponse.json({ error: { code: 'UNAUTHORIZED', message: 'Invalid cron secret' } }, { status: 401 })
  }
  return null
}

/**
 * A job route's whole handler: authorise, run, answer. 200 with the report when every pass ran to
 * its end; 500 with the same report when one did not, so the host's own list of runs shows it too.
 */
export async function answerCronJob(request: Request, job: CronJob): Promise<NextResponse> {
  const refused = refuseUnlessCron(request)
  if (refused) return refused
  // a GET handler's database reads are otherwise kept and reused by the framework (found in T-183): every run reads afresh
  noStore()
  const report = await runCronJob(job, { supabase: createAdminClient() })
  return NextResponse.json(report, { status: report.ok ? 200 : 500 })
}
