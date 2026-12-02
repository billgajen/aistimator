/**
 * T-225 (D4): the dead-letter queue has a consumer. No job is ever lost silently.
 *
 * The queue gives a message up after `max_retries` deliveries (wrangler.toml) and moves it to
 * `quote-jobs-dlq`. The code's own rules never let that happen to a job it is handling: a quote
 * job is marked failed and acknowledged on its last allowed delivery (queue-consumer.ts, and
 * `max_retries` equals MAX_DELIVERY_RETRIES). A message lands here only when deliveries were used
 * up OUTSIDE those rules: the worker died mid-run (memory, time), the consumer itself threw, or
 * the worker had no database. Until now nothing read this queue, so such a quote stayed
 * "generating" for ever, known only to the 5-minute check of waiting requests.
 *
 * For each dead message, by what it was:
 *   - a quote job      the quote is marked failed with the plain sentence below, through the
 *                      one existing way (failed-quote.ts: the business is emailed and its phones
 *                      told, once), and ONLY while it is still waiting for its price. A quote
 *                      that was priced, sent or already marked in the meantime is not touched.
 *   - a setup job      its row is finished as failed ("lost", the words the page already has),
 *                      only while it is still queued or working.
 *   - anything else    (a support job, a website re-read, a reminder, a copy of a business's
 *                      data, a kind added later): nothing to mark.
 * Always: ONE alert to the owner for the message (the job's kind and ids, never a customer's
 * details or words), one error report, and the message is acknowledged so it cannot go round.
 * The one exception to "acknowledged at once": when the mark could not be WRITTEN (the database
 * did not answer, which may be why the job died), the message is put back for five minutes, at
 * most twice, and the alert goes with the delivery that ends it.
 *
 * Nothing here is on a quote's own path: it runs in its own invocation, for a job that has
 * already been given up.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { DEAD_QUOTE_SENTENCE, SETUP_JOB_MESSAGES, isSetupQueueJob, reportError, type OpsAlertKind } from '@qolumns/shared'
import { isAssistantJob, isNudgeJob } from './assistant-jobs'
import { sendEmail } from './email/postmark'
import { markQuoteFailed, type FailedQuoteEnv } from './failed-quote'
import { sendOpsAlert } from './ops-alert'
import { isSupportJob } from './support'

/** What is stored as the reason on a quote whose job was given up by the queue (the owner's words; shown to the business by quote-turn.ts) */
export { DEAD_QUOTE_SENTENCE }

/** A dead message whose mark could not be written is delivered this many times in all */
export const DEAD_LETTER_TRIES = 3
/** …and waits this long between them */
export const DEAD_LETTER_RETRY_SECONDS = 300

/** `batch.queue` of a batch from a dead-letter queue (production's `quote-jobs-dlq`, the local `quote-jobs-local-dlq`) */
export function isDeadLetterQueue(name: unknown): boolean {
  return typeof name === 'string' && name.endsWith('-dlq')
}

export interface DeadJob {
  /** The job's kind: 'quote', 'setup_job', 'support_sort', 'assistant_reread' …, or 'unknown' */
  job: string
  /** Its ids, as the alert names them. Ids only. */
  ids: Record<string, string>
  quoteId?: string
  setup?: { jobId: string; tenantId: string }
}

const SAFE_ID = /^[A-Za-z0-9_-]{6,80}$/
const SAFE_KIND = /^[a-z][a-z0-9_]{1,39}$/

/** What a dead message was. Nothing but its kind and its ids is ever taken from it. Pure. */
export function deadJobOf(body: unknown): DeadJob {
  if (isSetupQueueJob(body)) return { job: body.kind, ids: { 'Setup job': body.jobId, Business: body.tenantId }, setup: { jobId: body.jobId, tenantId: body.tenantId } }
  if (isNudgeJob(body)) return { job: body.kind, ids: { Call: body.callId, Business: body.tenantId } }
  if (isAssistantJob(body)) return { job: body.kind, ids: { Source: body.sourceId, Business: body.tenantId } }
  if (isSupportJob(body)) return { job: body.kind, ids: { [body.kind === 'support_sort' ? 'Report' : 'Request']: body.id } }
  const fields = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const id = (value: unknown): string | undefined => (typeof value === 'string' && SAFE_ID.test(value) ? value : undefined)
  const quoteId = id(fields.quoteId)
  // a quote job has no `kind` of its own: it is the message with a quote's id (index.ts, QuoteJobMessage)
  if (quoteId && fields.kind === undefined) {
    const tenantId = id(fields.tenantId)
    return { job: 'quote', ids: { Quote: quoteId, ...(tenantId && { Business: tenantId }) }, quoteId }
  }
  // a kind added after this was written (a copy of a business's data, T-225) is named, with its ids when it
  // carries them under the usual names; nothing else of it is read. Anything that is not a job at all is "unknown".
  if (typeof fields.kind !== 'string' || !SAFE_KIND.test(fields.kind)) return { job: 'unknown', ids: {} }
  const ids: Record<string, string> = {}
  for (const [field, label] of [['exportId', 'Export'], ['jobId', 'Job id'], ['id', 'Id'], ['tenantId', 'Business']] as const) {
    const value = id(fields[field])
    if (value) ids[label] = value
  }
  return { job: fields.kind, ids }
}

export interface DeadLetterEnv extends FailedQuoteEnv {
  SENTRY_DSN?: string
}

/** The parts of a queue message the consumer uses */
export interface DeadMessage {
  body: unknown
  attempts: number
  ack(): void
  retry(options?: { delaySeconds?: number }): void
}

export interface DeadLetterDeps {
  send?: typeof sendEmail
  markFailed?: typeof markQuoteFailed
  alert?: typeof sendOpsAlert
  report?: typeof reportError
}

export interface DeadLetterResult {
  job: string
  /** What was done about it, as the alert says it */
  done: string
  /** 'acked', or 'again' when it was put back because the mark could not be written */
  then: 'acked' | 'again'
  marked: boolean
}

/** One dead message. Never throws. */
export async function handleDeadLetter(message: DeadMessage, env: DeadLetterEnv, supabase: SupabaseClient | null, deps: DeadLetterDeps = {}): Promise<DeadLetterResult> {
  let dead: DeadJob = { job: 'unknown', ids: {} }
  let done = 'nothing to mark'
  let marked = false
  /** the mark was due and could not be written */
  let notWritten = false
  try {
    dead = deadJobOf(message.body)
    if (dead.quoteId) {
      if (!supabase) notWritten = true
      else {
        const result = await (deps.markFailed ?? markQuoteFailed)(supabase, env, dead.quoteId, DEAD_QUOTE_SENTENCE, deps.send ?? sendEmail, { onlyIfWaiting: true, ownerAlert: false })
        marked = result.marked
        if (result.marked) done = `the quote was marked failed${result.emailed ? ' and the business emailed' : ''}`
        else if (result.left) done = `the quote was left as it is (${result.left})`
        else notWritten = true
      }
    } else if (dead.setup) {
      if (!supabase) notWritten = true
      else {
        // the way setup-jobs.ts finishes a job it could not do, with the "lost" words the page already shows
        const { data, error } = await supabase
          .from('setup_jobs')
          .update({ status: 'failed', result_json: null, error_code: 'lost', error_message: SETUP_JOB_MESSAGES.lost, finished_at: new Date().toISOString() })
          .eq('id', dead.setup.jobId)
          .eq('tenant_id', dead.setup.tenantId)
          .in('status', ['queued', 'working'])
          .select('id')
        if (error) notWritten = true
        else if (data && data.length > 0) {
          marked = true
          done = 'the setup job was marked failed'
        } else done = 'the setup job was left as it is (already finished, or not there)'
      }
    }
  } catch (error) {
    console.error(`[DeadLetter] error with a ${dead.job} job: ${error instanceof Error ? error.name : 'unknown error'}`)
    notWritten = Boolean(dead.quoteId || dead.setup)
  }

  const ids = Object.entries(dead.ids).map(([label, value]) => `${label} ${value}`).join(', ')
  if (notWritten && message.attempts < DEAD_LETTER_TRIES) {
    console.error(`[DeadLetter] a ${dead.job} job${ids ? ` (${ids})` : ''} could not be marked; put back for ${DEAD_LETTER_RETRY_SECONDS}s (delivery ${message.attempts} of ${DEAD_LETTER_TRIES})`)
    try {
      message.retry({ delaySeconds: DEAD_LETTER_RETRY_SECONDS })
      return { job: dead.job, done: 'could not be marked yet', then: 'again', marked: false }
    } catch {
      /* it cannot be put back: it is told and acknowledged below */
    }
  }
  if (notWritten) done = 'it could NOT be marked failed: the database did not take the write. Mark it by hand.'
  console.error(`[DeadLetter] a ${dead.job} job ended in the dead-letter queue${ids ? ` (${ids})` : ''}: ${done}`)

  // one alert for the message, and one error report beside it (started together; neither throws).
  // A kind of its own (T-225): the worker's other errors in the same hour cannot hold it back.
  const kind: OpsAlertKind = 'dead_letter'
  const tags: Record<string, string> = { job: dead.job }
  for (const [label, value] of Object.entries(dead.ids)) tags[label.toLowerCase().replace(/[^a-z]+/g, '_')] = value
  try {
    const reported = (deps.report ?? reportError)(env.SENTRY_DSN, { name: 'DeadLetter', message: `a ${dead.job} job ended in the dead-letter queue: ${done}` }, { where: 'queue dead letters', environment: env.ENVIRONMENT, tags }).catch(() => undefined)
    await (deps.alert ?? sendOpsAlert)(supabase, env, { kind, details: { Where: 'a job ended in the dead-letter queue', Job: dead.job, ...dead.ids, 'What was done': done } }, deps.send ?? sendEmail)
    await reported
  } catch {
    /* neither throws; a stand-in might */
  }
  try {
    message.ack()
  } catch {
    /* nothing more can be done with it */
  }
  return { job: dead.job, done, then: 'acked', marked }
}

/** A batch from the dead-letter queue: each message in turn. Never throws. */
export async function handleDeadLetters(batch: { messages: readonly DeadMessage[] }, env: DeadLetterEnv, supabase: SupabaseClient | null, deps: DeadLetterDeps = {}): Promise<DeadLetterResult[]> {
  const results: DeadLetterResult[] = []
  for (const message of batch.messages) results.push(await handleDeadLetter(message, env, supabase, deps))
  return results
}
