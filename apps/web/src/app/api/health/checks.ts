/**
 * T-225 (E4): is the web app able to do its work? Four questions, asked side by side, each given
 * two seconds, and the answer kept in memory for 30 seconds so that a monitor (or anybody else)
 * asking often costs nothing.
 *
 *   database  one row of a six-row table read through the server's own client
 *   queue     the worker that puts every job on the queue answers its own health route. (The queue
 *             itself cannot be asked anything without sending it a job, which this never does.)
 *   storage   a read of one fixed key that is not there: "no such object" is the healthy answer
 *             (storage was reached and knew the key was absent); nothing is written
 *   email     Postmark's "which server is this token for" read. No email is sent
 *
 * The answer names each check and says "ok" or "fail". Nothing else: no error's text, no host, no
 * setting's name or value. A check that is not set up on this server is a "fail" (it could not do
 * its work), and the reason is not said.
 */
import { createAdminClient } from '@/lib/supabase/server'
import { isR2Configured, readObjectStart } from '@/lib/r2'

export const HEALTH_NAMES = ['database', 'queue', 'storage', 'email'] as const
export type HealthName = (typeof HEALTH_NAMES)[number]
export type HealthState = 'ok' | 'fail'
export interface HealthAnswer {
  ok: boolean
  checks: Record<HealthName, HealthState>
  /** When the checks were run (an answer from memory keeps the time of its run) */
  at: string
}
/** One question: true when the thing answered as it should. It may throw, and it may take for ever */
export type HealthProbe = (signal: AbortSignal) => Promise<boolean>

export const HEALTH_TIMEOUT_MS = 2000
export const HEALTH_KEEP_MS = 30_000
/** The key the storage check reads. Nothing is ever stored under it */
export const HEALTH_STORAGE_KEY = 'health/not-a-file'

/** One probe, held to its time: "ok" only for a true in time; a false, a throw or a late answer is "fail" */
export async function settle(probe: HealthProbe, timeoutMs: number = HEALTH_TIMEOUT_MS): Promise<HealthState> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const late = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => {
        controller.abort()
        resolve(false)
      }, timeoutMs)
    })
    const answered = await Promise.race([probe(controller.signal).catch(() => false), late])
    return answered === true ? 'ok' : 'fail'
  } catch {
    return 'fail'
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/** All four, side by side */
export async function runHealthChecks(probes: Record<HealthName, HealthProbe>, now: Date = new Date(), timeoutMs: number = HEALTH_TIMEOUT_MS): Promise<HealthAnswer> {
  const states = await Promise.all(HEALTH_NAMES.map((name) => settle(probes[name], timeoutMs)))
  const checks = Object.fromEntries(HEALTH_NAMES.map((name, i) => [name, states[i]])) as Record<HealthName, HealthState>
  return { ok: states.every((state) => state === 'ok'), checks, at: now.toISOString() }
}

let kept: { answer: HealthAnswer; until: number } | null = null
let running: Promise<HealthAnswer> | null = null

/** The answer, from memory when it is under 30 seconds old; requests that arrive during a run share that run */
export async function readHealth(probes: Record<HealthName, HealthProbe> = HEALTH_PROBES, nowMs: number = Date.now()): Promise<HealthAnswer> {
  if (kept && nowMs < kept.until) return kept.answer
  if (!running) {
    running = runHealthChecks(probes, new Date(nowMs))
      .then((answer) => {
        kept = { answer, until: nowMs + HEALTH_KEEP_MS }
        return answer
      })
      .finally(() => {
        running = null
      })
  }
  return running
}

export function forgetHealthForTesting(): void {
  kept = null
  running = null
}

async function databaseAnswers(signal: AbortSignal): Promise<boolean> {
  const { error } = await createAdminClient().from('plans').select('id').limit(1).abortSignal(signal)
  return !error
}

async function workerAnswers(signal: AbortSignal): Promise<boolean> {
  const base = process.env.CLOUDFLARE_WORKER_URL?.trim().replace(/\/+$/, '')
  if (!base) return false
  // the worker's health route is open: no secret is sent
  const response = await fetch(`${base}/health`, { signal, cache: 'no-store' })
  await response.body?.cancel().catch(() => undefined)
  return response.ok
}

async function storageAnswers(): Promise<boolean> {
  if (!isR2Configured()) return false
  // null ("no such object") and an object are both an answer from storage; a refusal or no answer throws
  await readObjectStart(HEALTH_STORAGE_KEY, 1)
  return true
}

async function emailAnswers(signal: AbortSignal): Promise<boolean> {
  const token = process.env.POSTMARK_API_TOKEN
  if (!token) return false
  // as lib/postmark.ts: outside production a check can point email at a stand-in
  const override = process.env.POSTMARK_API_BASE_URL
  const base = override && process.env.NODE_ENV !== 'production' ? override.replace(/\/+$/, '') : 'https://api.postmarkapp.com'
  const response = await fetch(`${base}/server`, { headers: { Accept: 'application/json', 'X-Postmark-Server-Token': token }, signal, cache: 'no-store' })
  await response.body?.cancel().catch(() => undefined)
  return response.ok
}

export const HEALTH_PROBES: Record<HealthName, HealthProbe> = {
  database: databaseAnswers,
  queue: workerAnswers,
  storage: storageAnswers,
  email: emailAnswers,
}
