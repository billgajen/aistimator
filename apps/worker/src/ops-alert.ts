/**
 * T-189: the worker's side of the owner's alerts (packages/shared/src/ops-alerts.ts
 * has the rules: one email per kind per hour, off without ALERT_EMAIL).
 *
 * Nothing here ever throws or delays a quote's own outcome: an alert is sent
 * after the quote has been dealt with, and a fault in sending one is a log line.
 *
 * T-225 (D6): a second channel beside the email, a webhook (OPS_ALERT_WEBHOOK_URL; the body is
 * made by the shared `opsAlertWebhookBody`, the same words the web app posts). Every alert until
 * now was an email through the one email service, so on the day that service was down nothing
 * was said, the outage included. Both channels are started together and neither waits for the
 * other; the hour's limit is the same one claim for both; with only one of them set up, that
 * one is used. `sent` means at least one of them went.
 *
 * T-225 (D2): an email that did not go after its last try raises `email_failed` (the kind of
 * email and the service's answer, never an address). The sender waits for that alert, but for
 * EMAIL_ALERT_WAIT_MS at most: by then the webhook has answered or run out of its own time.
 * It is waited for, not left to the runtime, because an alert nobody waits for is dropped when
 * the invocation ends; and it is after the work: the emails of a quote job are its last step,
 * sent when the estimate is already saved and on the customer's page.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  AI_BUSY_LOOK_BACK_MINUTES,
  AI_BUSY_WINDOW_MINUTES,
  QUEUE_LOOK_BACK_HOURS,
  QUEUE_WAIT_MINUTES,
  busyAlertDue,
  countBusy,
  opsAlertWebhookBody,
  opsAlertWebhookUrl,
  postOpsAlertWebhook,
  raiseOpsAlert,
  stillWaiting,
  type BusyCount,
  type BusyRow,
  type OpsAlert,
  type OpsAlertKind,
  type OpsAlertOutcome,
} from '@qolumns/shared'
import { onEmailFailure, sendEmail, type EmailFailure } from './email/postmark'

export interface OpsAlertEnv {
  /** The owner's alert address. Not set: the email channel is off. */
  ALERT_EMAIL?: string
  /** T-225: where alerts are also posted (a chat tool's incoming webhook). Not set: that channel is off. */
  OPS_ALERT_WEBHOOK_URL?: string
  POSTMARK_API_TOKEN?: string
  POSTMARK_FROM_EMAIL?: string
  APP_URL?: string
  ENVIRONMENT?: string
}

type Send = typeof sendEmail

/** The tag of the alert's own email: a failure to send THAT is never itself an alert (it would go round for ever) */
const ALERT_TAG = 'ops-alert'

/** T-225: the longest an email's sender waits for the alert about its failure (the webhook's own limit, and a little) */
export const EMAIL_ALERT_WAIT_MS = 5500

/**
 * Tell the owner about a fault, at most once per kind per hour, by email and by webhook
 * (whichever are set up). Never throws.
 */
export async function sendOpsAlert(
  supabase: SupabaseClient | null,
  env: OpsAlertEnv,
  alert: OpsAlert,
  send: Send = sendEmail,
  memory?: Map<OpsAlertKind, number>,
  fetchImpl?: typeof fetch
): Promise<OpsAlertOutcome> {
  const apiToken = env.POSTMARK_API_TOKEN
  const fromEmail = env.POSTMARK_FROM_EMAIL
  const webhook = opsAlertWebhookUrl(env.OPS_ALERT_WEBHOOK_URL, env.ENVIRONMENT === 'production')
  const emailOn = Boolean(apiToken && fromEmail)
  // no way to send: the same as off
  if (!emailOn && !webhook) return 'off'
  // how many of this kind were held back since the last one (the claim says; the webhook's line says it too)
  let heldBack = 0
  const outcome = await raiseOpsAlert(alert, {
    to: emailOn ? env.ALERT_EMAIL : undefined,
    secondChannel: Boolean(webhook),
    appUrl: env.APP_URL,
    environment: env.ENVIRONMENT,
    memory,
    claim: async (kind, everySeconds) => {
      if (!supabase) return null
      const { data, error } = await supabase.rpc('claim_ops_alert', { p_kind: kind, p_every_seconds: everySeconds })
      const row = (Array.isArray(data) ? data[0] : data) as { send?: boolean; held_back?: number } | null
      if (error || !row || typeof row.send !== 'boolean') return null
      heldBack = typeof row.held_back === 'number' ? row.held_back : 0
      return { send: row.send, heldBack }
    },
    send: async (email) => {
      // both started now; neither waits for the other, and neither can throw
      const channels: Array<Promise<boolean>> = []
      if (email.to && apiToken && fromEmail) {
        channels.push(
          Promise.resolve()
            .then(() =>
              send(
                { apiToken, fromEmail },
                { from: { kind: 'business' }, to: email.to, subject: email.subject, htmlBody: email.html, textBody: email.text, tag: ALERT_TAG }
              )
            )
            .then(
              (result) => {
                if (!result.success) console.error('[Alert] the email channel failed')
                return result.success
              },
              (error: unknown) => {
                console.error(`[Alert] the email channel failed: ${error instanceof Error ? error.name : 'unknown error'}`)
                return false
              }
            )
        )
      }
      if (webhook) {
        channels.push(postOpsAlertWebhook(webhook, opsAlertWebhookBody(alert, { source: 'worker', environment: env.ENVIRONMENT, heldBack }), { fetchImpl }))
      }
      const went = await Promise.all(channels)
      return went.some(Boolean)
    },
  })
  if (outcome !== 'off') console.log(`[Alert] ${alert.kind}: ${outcome}`)
  return outcome
}

/** T-225 (D2): the alert for an email that did not go. The kind of email and the service's answer (the web app's labels); nothing else. */
export function emailFailedAlert(failure: EmailFailure): OpsAlert {
  return { kind: 'email_failed', details: { Email: failure.tag, Result: failure.answer, Tries: failure.tries, From: 'the worker' } }
}

/**
 * T-225 (D2): from now on an email that fails for good raises the owner's alert. Called by the
 * entry file at the start of every invocation; it only sets who listens (the settings are the
 * same for every invocation). The alert's own email is left out, the database is asked for only
 * when there is something to tell, and the wait is bounded (see the top of this file).
 */
export function watchEmailFailures(env: OpsAlertEnv, supabaseOf: () => SupabaseClient | null, send: Send = sendEmail, waitMs: number = EMAIL_ALERT_WAIT_MS): void {
  onEmailFailure(async (failure) => {
    if (failure.tag === ALERT_TAG) return
    let supabase: SupabaseClient | null = null
    try {
      supabase = supabaseOf()
    } catch {
      supabase = null
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        sendOpsAlert(supabase, env, emailFailedAlert(failure), send),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, waitMs)
        }),
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  })
}

const WATCH = 'queue_watch'

/**
 * The queue check, run on a timer. A request counts as waiting when it has
 * been queued or in progress for more than QUEUE_WAIT_MINUTES (and arrived in
 * the last QUEUE_LOOK_BACK_HOURS), AND the previous check saw it waiting too:
 * a request being priced again after an answer is "queued" for a few seconds
 * and must not raise an alarm. What this check saw is kept for the next one.
 */
export async function checkQueue(
  supabase: SupabaseClient,
  env: OpsAlertEnv,
  now: Date = new Date(),
  send: Send = sendEmail
): Promise<{ waiting: number; stuck: number; alert: OpsAlertOutcome | 'none' }> {
  const before = new Date(now.getTime() - QUEUE_WAIT_MINUTES * 60_000).toISOString()
  const after = new Date(now.getTime() - QUEUE_LOOK_BACK_HOURS * 3_600_000).toISOString()
  const { data, error } = await supabase
    .from('quotes')
    .select('id, created_at')
    .in('status', ['queued', 'generating'])
    .lt('created_at', before)
    .gt('created_at', after)
    .order('created_at', { ascending: true })
    .limit(200)
  if (error) throw new Error('the waiting requests could not be read')
  const rows = (data ?? []) as Array<{ id: string; created_at: string }>
  const ids = rows.map((r) => r.id)

  const { data: watch } = await supabase.from('ops_alerts').select('seen').eq('kind', WATCH).maybeSingle()
  const stuck = stillWaiting((watch as { seen?: unknown } | null)?.seen, ids)
  await supabase.from('ops_alerts').upsert({ kind: WATCH, seen: ids, last_sent_at: now.toISOString() }, { onConflict: 'kind' })

  if (stuck.length === 0) return { waiting: ids.length, stuck: 0, alert: 'none' }
  const oldest = rows.find((r) => stuck.includes(r.id))
  const alert = await sendOpsAlert(
    supabase,
    env,
    {
      kind: 'queue_backed_up',
      details: {
        Waiting: stuck.length,
        ...(oldest && { 'Oldest, in minutes': Math.round((now.getTime() - new Date(oldest.created_at).getTime()) / 60_000) }),
        ...(oldest && { 'Oldest quote': oldest.id }),
      },
    },
    send
  )
  return { waiting: ids.length, stuck: stuck.length, alert }
}

/**
 * T-203: the second half of the 5-minute check. It adds up the busy retries
 * and overflow calls of the last window from what each quote stored (its
 * timings, or its busy note while it waits), and emails the owner once when a
 * threshold is passed (at most one `ai_busy` email an hour, like every kind).
 * The email carries the counts and nothing else. It never throws: a count
 * that cannot be read is "nothing to report".
 */
export async function checkBusy(
  supabase: SupabaseClient,
  env: OpsAlertEnv,
  now: Date = new Date(),
  send: Send = sendEmail
): Promise<{ count: BusyCount; alert: OpsAlertOutcome | 'none' }> {
  const none: BusyCount = { busyRetries: 0, overflowCalls: 0, requeued: 0, quotes: 0 }
  try {
    const after = new Date(now.getTime() - AI_BUSY_LOOK_BACK_MINUTES * 60_000).toISOString()
    const { data, error } = await supabase
      .from('quotes')
      .select('timings:pricing_trace_json->timings, busy:content_json->busy')
      .gt('created_at', after)
      .order('created_at', { ascending: false })
      .limit(2000)
    if (error) return { count: none, alert: 'none' }
    const count = countBusy((data ?? []) as BusyRow[], now.getTime() - AI_BUSY_WINDOW_MINUTES * 60_000, now.getTime())
    if (!busyAlertDue(count)) return { count, alert: 'none' }
    const alert = await sendOpsAlert(
      supabase,
      env,
      {
        kind: 'ai_busy',
        details: {
          'Busy retries': count.busyRetries,
          'Calls sent to the overflow provider': count.overflowCalls,
          'Requests put back to wait': count.requeued,
          'Requests that met any of it': count.quotes,
          'Minutes counted': AI_BUSY_WINDOW_MINUTES,
        },
      },
      send
    )
    return { count, alert }
  } catch {
    return { count: none, alert: 'none' }
  }
}

