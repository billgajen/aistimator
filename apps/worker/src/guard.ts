/**
 * T-225 (E3, D2): what every invocation of the worker gets, whatever started it (a request, a
 * queue batch, the timer). The entry file's three handlers are wrapped once, at its last line.
 *
 *   - An error nothing caught is reported to the error tracker (SENTRY_DSN; packages/shared/
 *     src/error-report.ts: the error's name, its scrubbed message, its stack and where it
 *     happened; never a request's body, a customer or a business) and then thrown on exactly
 *     as before, so the runtime does with it what it always did (a queue batch is delivered
 *     again; a request gets the runtime's own error answer). The report is handed to
 *     `ctx.waitUntil`: it is sent after the answer and holds nothing up.
 *   - An email that fails for good raises the owner's alert (ops-alert.ts, watchEmailFailures).
 *     Setting that up is one assignment: nothing is asked of anyone until an email has failed.
 *
 * Nothing here is in front of a quote job's work: no request is made, and nothing is waited
 * for, unless something has already gone wrong.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { reportError, scrubPath } from '@qolumns/shared'
import { watchEmailFailures, type OpsAlertEnv } from './ops-alert'
import { watchSuppressions } from './email/suppression'

export interface GuardEnv extends OpsAlertEnv {
  /** The error tracker's address (a public key only, not a secret). Not set: no reports. */
  SENTRY_DSN?: string
}

interface WaitUntil {
  waitUntil(work: Promise<unknown>): void
}

/**
 * Report one error (it never throws). With a `ctx` the report is left to finish after the
 * answer; without one (a test, or a caller that has none) it is waited for, 3 s at most.
 */
export async function reportFault(env: GuardEnv, ctx: WaitUntil | undefined, where: string, error: unknown, tags?: Record<string, string>): Promise<void> {
  try {
    const reported = reportError(env.SENTRY_DSN, error, { where, environment: env.ENVIRONMENT, ...(tags && { tags }) }).catch(() => undefined)
    if (ctx) ctx.waitUntil(reported)
    else await reported
  } catch {
    /* a fault in reporting a fault is not a second fault */
  }
}

export interface WorkerHandlers<E, Body> {
  fetch(request: Request, env: E, ctx?: ExecutionContext): Promise<Response>
  queue(batch: MessageBatch<Body>, env: E): Promise<void>
  scheduled(event: ScheduledEvent, env: E): Promise<void>
}

export interface GuardedHandlers<E, Body> {
  fetch(request: Request, env: E, ctx?: ExecutionContext): Promise<Response>
  queue(batch: MessageBatch<Body>, env: E, ctx?: ExecutionContext): Promise<void>
  scheduled(event: ScheduledEvent, env: E, ctx?: ExecutionContext): Promise<void>
}

export function guarded<E extends GuardEnv, Body>(handlers: WorkerHandlers<E, Body>, supabaseOf: (env: E) => SupabaseClient | null): GuardedHandlers<E, Body> {
  async function run<T>(env: E, ctx: ExecutionContext | undefined, where: () => string, work: () => Promise<T>): Promise<T> {
    try {
      watchEmailFailures(env, () => supabaseOf(env))
      // T-226 (1.15b): an address on the suppression list is not emailed (one read beside each send)
      watchSuppressions(() => supabaseOf(env))
      return await work()
    } catch (error) {
      let place = 'worker'
      try {
        place = where()
      } catch {
        /* the place is only a label */
      }
      await reportFault(env, ctx, place, error)
      throw error
    }
  }
  return {
    fetch: (request, env, ctx) => run(env, ctx, () => `${request.method} ${scrubPath(new URL(request.url).pathname)}`, () => handlers.fetch(request, env, ctx)),
    queue: (batch, env, ctx) => run(env, ctx, () => `queue ${typeof batch.queue === 'string' ? batch.queue : 'unknown'}`, () => handlers.queue(batch, env)),
    scheduled: (event, env, ctx) => run(env, ctx, () => 'scheduled', () => handlers.scheduled(event, env)),
  }
}
