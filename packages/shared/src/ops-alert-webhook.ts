/**
 * T-225 (D6): the owner's alerts on a second channel.
 *
 * Until now every alert was an email through the one email service, so the day that service was
 * down nothing was said about anything, the outage included. Beside the email the same alert is
 * now posted to a webhook the owner sets (OPS_ALERT_WEBHOOK_URL; unset, this channel is off).
 *
 * The body is three plain strings: `text` is what a chat tool's incoming webhook shows (Slack
 * reads `text`; Discord takes the same body at its Slack-compatible address, the webhook's URL
 * with `/slack` on the end), and `source` and `at` are for a receiver of the owner's own. Like the
 * email it carries ids, counts, a job's name and an error's NAME only: never a customer's name,
 * contact details or words. Pure, shared by the web app and the worker so both say the same.
 */
import { opsAlertEmail, type OpsAlert } from './ops-alerts'

/** The setting's name (web: Vercel; worker: a secret). Its value is never logged. */
export const OPS_ALERT_WEBHOOK_ENV = 'OPS_ALERT_WEBHOOK_URL'
/** How long the webhook has to answer */
export const OPS_ALERT_WEBHOOK_TIMEOUT_MS = 5000
/** The longest `text` sent */
export const OPS_ALERT_WEBHOOK_TEXT_MAX = 1000

export interface OpsAlertWebhookBody {
  text: string
  source: string
  at: string
}

export function opsAlertWebhookBody(alert: OpsAlert, opts: { source: 'web' | 'worker'; environment?: string; heldBack?: number; now?: Date }): OpsAlertWebhookBody {
  const { subject } = opsAlertEmail(alert, { environment: opts.environment })
  const facts = Object.entries(alert.details).map(([label, value]) => `${label}: ${String(value).slice(0, 200)}`)
  const held = opts.heldBack && opts.heldBack > 0 ? [`${opts.heldBack} more of this kind in the last hour`] : []
  return { text: [subject, ...facts, ...held].join(' | ').slice(0, OPS_ALERT_WEBHOOK_TEXT_MAX), source: opts.source, at: (opts.now ?? new Date()).toISOString() }
}

/**
 * The address to post to, or null when the channel is off: unset, not an address, or not https
 * (plain http is taken only outside production, for a stand-in on a developer's machine).
 */
export function opsAlertWebhookUrl(value: string | undefined, production: boolean): string | null {
  const raw = (value ?? '').trim()
  // an address with a host and nothing a browser would not take: no spaces, no quotes
  const match = /^(https?):\/\/[^\s/?#"'<>]+(?:[/?#][^\s"'<>]*)?$/i.exec(raw)
  if (!match) return null
  const scheme = match[1]!.toLowerCase()
  return scheme === 'https' || (scheme === 'http' && !production) ? raw : null
}

/** What this file needs of the platform it runs on (the web server and the worker both have these; this package is typed for neither) */
export type WebhookFetch = (url: string, init: { method: 'POST'; headers: Record<string, string>; body: string; signal?: never }) => Promise<{ ok: boolean; status: number }>
const platform = globalThis as unknown as { fetch?: WebhookFetch; AbortSignal?: { timeout?: (ms: number) => unknown }; console?: { error(line: string): void } }

/**
 * Post one alert. True when the receiver answered 2xx. Never throws; what went wrong is said to
 * `log` as the status or the error's name only (an address can carry a secret, so it is never
 * logged).
 */
export async function postOpsAlertWebhook(url: string, body: OpsAlertWebhookBody, deps: { fetchImpl?: WebhookFetch; log?: (line: string) => void; timeoutMs?: number } = {}): Promise<boolean> {
  const log = deps.log ?? ((line: string) => platform.console?.error(line))
  try {
    const send = deps.fetchImpl ?? platform.fetch
    if (!send) throw Object.assign(new Error('no fetch here'), { name: 'NoFetch' })
    const response = await send(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: platform.AbortSignal?.timeout?.(deps.timeoutMs ?? OPS_ALERT_WEBHOOK_TIMEOUT_MS) as never,
    })
    if (response.ok) return true
    log(`[Alert] the webhook channel failed: HTTP ${response.status}`)
    return false
  } catch (error) {
    log(`[Alert] the webhook channel failed: ${error instanceof Error ? error.name : 'unknown error'}`)
    return false
  }
}
