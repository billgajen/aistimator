/**
 * T-189: the web app's side of the owner's alerts (the rules are in
 * packages/shared/src/ops-alerts.ts). Never throws.
 *
 * T-225 (D6): two channels, tried side by side. The email (ALERT_EMAIL, through the email
 * service) and a webhook (OPS_ALERT_WEBHOOK_URL: a small JSON post, see
 * packages/shared/src/ops-alert-webhook.ts). Until now the email was the only one, so the day the
 * email service was down every alert was silent, the one about the email service included.
 * Neither waits for the other, either may fail without stopping the other, and a failure of one is
 * logged by the channel's name. Off only when neither is set up. A caller that awaits an alert
 * waits no longer than it did when there was only the email: the webhook's answer is waited for
 * only when the email did not go.
 *
 * The same hour limit covers both (one alert per kind per hour, claimed in the database): the
 * webhook is posted when the email would be sent, not more often.
 *
 * An alert must never make a customer wait. A caller on a customer's path uses
 * `alertInBackground`, which is not awaited and finishes after the response has gone.
 */
import { opsAlertWebhookBody, opsAlertWebhookUrl, postOpsAlertWebhook, raiseOpsAlert, type OpsAlert, type OpsAlertOutcome } from '@qolumns/shared'
import type { createAdminClient } from '@/lib/supabase/server'
import { afterResponse } from '@/lib/assistant/after-response'
import { isPostmarkConfigured, sendEmail } from '@/lib/postmark'

type Admin = ReturnType<typeof createAdminClient>
type Env = Record<string, string | undefined>

export interface OpsAlertOptions {
  /**
   * What the hour limit is kept by, when one kind covers several things that must each be heard
   * (a daily job is claimed as `cron_failed:<job>`, so one job's failure does not hold back
   * another's). Left out, it is the kind.
   */
  claimAs?: string
  /** Tests only */
  fetchImpl?: typeof fetch
}

const isProduction = (env: Env): boolean => env.VERCEL_ENV === 'production'

/** Which channels are set up here. No value of any setting is in the answer. */
export function opsAlertChannels(env: Env = process.env): { email: boolean; webhook: boolean } {
  return { email: isPostmarkConfigured() && Boolean((env.ALERT_EMAIL ?? '').trim()), webhook: opsAlertWebhookUrl(env.OPS_ALERT_WEBHOOK_URL, isProduction(env)) !== null }
}

/**
 * Raise one alert on every channel that is set up. `supabase` may be null (the email and PDF
 * clients have none at hand): the hour limit is then kept by this server instance's own memory.
 */
export async function sendOpsAlert(supabase: Admin | null, alert: OpsAlert, env: Env = process.env, options: OpsAlertOptions = {}): Promise<OpsAlertOutcome> {
  try {
    const channels = opsAlertChannels(env)
    if (!channels.email && !channels.webhook) return 'off'
    const environment = env.VERCEL_ENV ?? env.NODE_ENV
    const webhook = opsAlertWebhookUrl(env.OPS_ALERT_WEBHOOK_URL, isProduction(env))
    const outcome = await raiseOpsAlert(alert, {
      to: env.ALERT_EMAIL,
      secondChannel: channels.webhook,
      appUrl: env.NEXT_PUBLIC_APP_URL,
      environment,
      claim: async (kind, everySeconds) => {
        if (!supabase) return null
        const { data, error } = await supabase.rpc('claim_ops_alert', { p_kind: options.claimAs ?? kind, p_every_seconds: everySeconds })
        const row = (Array.isArray(data) ? data[0] : data) as { send?: boolean; held_back?: number } | null
        if (error || !row || typeof row.send !== 'boolean') return null
        return { send: row.send, heldBack: typeof row.held_back === 'number' ? row.held_back : 0 }
      },
      send: async (email) => {
        const byEmail = async (): Promise<boolean> => {
          try {
            // `alertOnFailure: false`: an alert email that fails must not raise an alert about itself
            const result = await sendEmail({ from: { kind: 'business' }, to: email.to, subject: email.subject, htmlBody: email.html, textBody: email.text, tag: 'ops-alert' }, { alertOnFailure: false })
            return result.success
          } catch {
            return false
          }
        }
        // Both are started now, side by side; neither can throw. The webhook never adds to what a caller
        // waits: once the email has gone the answer is given, and the post finishes by itself (the host is
        // told it is still running). Its answer is waited for only when the email did not go.
        const posting = webhook ? postOpsAlertWebhook(webhook, opsAlertWebhookBody(alert, { source: 'web', environment }), { fetchImpl: options.fetchImpl }) : null
        if (posting) afterResponse(posting)
        const emailed = channels.email && email.to ? await byEmail() : null
        if (emailed === true) return true
        const posted = posting ? await posting : null
        if (emailed === false) console.error(`[Alert] the email channel failed for ${alert.kind}${posted ? '; the webhook channel carried it' : ''}`)
        return posted === true
      },
    })
    if (outcome !== 'off') console.log(`[Alert] ${alert.kind}: ${outcome}`)
    return outcome
  } catch {
    return 'failed'
  }
}

/**
 * Raise an alert from code that has no database client and whose caller may be a customer's
 * request: nothing is awaited, the work finishes after the response has gone, and nothing it
 * throws reaches the caller. When no channel is set up it does nothing at all.
 */
export function alertInBackground(alert: OpsAlert, options: OpsAlertOptions = {}): void {
  try {
    const channels = opsAlertChannels()
    if (!channels.email && !channels.webhook) return
    afterResponse(
      (async () => {
        let supabase: Admin | null = null
        try {
          supabase = (await import('@/lib/supabase/server')).createAdminClient()
        } catch {
          supabase = null
        }
        await sendOpsAlert(supabase, alert, process.env, options)
      })()
    )
  } catch {
    /* an alert never fails its caller */
  }
}
