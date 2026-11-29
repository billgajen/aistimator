/**
 * T-217: the monthly re-read of a business's website, as a job on the queue.
 *
 * The web app's daily job lists the websites that are due and hands each to the worker as one
 * job (one job a business). The queue gives what a single daily function could not: each site has
 * its own time (a slow site holds nobody up), a job that fails is tried again later, and the jobs
 * are spread out so they never arrive together. The READING itself is the web app's: this job only
 * asks the web app to read that one site (`/api/internal/assistant/reread`), with the secret the
 * two already share. So there is one implementation of reading a site, and nothing about any
 * business's website is held or logged here.
 */

export interface AssistantRereadJob {
  kind: 'assistant_reread'
  tenantId: string
  sourceId: string
}

export interface AssistantJobEnv {
  APP_URL?: string
  CLOUDFLARE_WORKER_TOKEN?: string
}

const ID = /^[A-Za-z0-9_-]{6,80}$/

export function isAssistantJob(body: unknown): body is AssistantRereadJob {
  const job = body as Partial<AssistantRereadJob> | null
  return !!job && job.kind === 'assistant_reread' && typeof job.tenantId === 'string' && ID.test(job.tenantId) && typeof job.sourceId === 'string' && ID.test(job.sourceId)
}

/** Jobs are spread out: one every this many seconds, and none later than the queue's longest wait */
export const REREAD_SPACING_SECONDS = 20
export const REREAD_LONGEST_WAIT_SECONDS = 12 * 60 * 60

/** How long the job at this place in the day's list waits before it runs. Pure. */
export const rereadDelay = (index: number): number => Math.min(Math.max(0, index) * REREAD_SPACING_SECONDS, REREAD_LONGEST_WAIT_SECONDS)

/** A job that failed is tried again this many times, this far apart */
export const REREAD_TRIES = 3
export const REREAD_RETRY_SECONDS = 15 * 60

export type RereadResult = { ok: true; read: boolean; changed: boolean; told: boolean } | { ok: false; status: number }

/** Ask the web app to read one business's website again. Never throws. */
export async function runAssistantJob(env: AssistantJobEnv, job: AssistantRereadJob, fetchImpl: typeof fetch = fetch): Promise<RereadResult> {
  const base = (env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '')
  try {
    const response = await fetchImpl(`${base}/api/internal/assistant/reread`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(env.CLOUDFLARE_WORKER_TOKEN && { Authorization: `Bearer ${env.CLOUDFLARE_WORKER_TOKEN}` }) },
      body: JSON.stringify({ tenantId: job.tenantId, sourceId: job.sourceId }),
      signal: AbortSignal.timeout(75_000),
    })
    if (!response.ok) return { ok: false, status: response.status }
    const answer = (await response.json().catch(() => ({}))) as { read?: boolean; changed?: boolean; told?: boolean }
    return { ok: true, read: answer.read === true, changed: answer.changed === true, told: answer.told === true }
  } catch {
    return { ok: false, status: 0 }
  }
}

/**
 * What to do with a job that failed. A site the web app says is not there to read (404: removed
 * since, or the assistant is no longer open for that business) is finished; anything else is
 * tried again later, a few times. Pure.
 */
export function afterFailure(status: number, attempts: number): 'done' | 'retry' {
  if (status === 404 || status === 400) return 'done'
  return attempts < REREAD_TRIES ? 'retry' : 'done'
}
