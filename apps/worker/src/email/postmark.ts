/**
 * Postmark Email Client
 *
 * Simple client for sending transactional emails via Postmark API.
 * https://postmarkapp.com/developer/api/email-api
 *
 * T-225 (D2): every request has a time limit, and a request that failed for a passing reason
 * (the network, no answer in time, the service's 429 or a 5xx) is made ONCE more after a short
 * wait. A refusal is never tried again: the service's answer about the address (its codes 406
 * and 300, the web app's `refusalOf`) or about the request itself (any other 4xx) would be the
 * same the second time. The numbers, so that an email at the end of a quote job can never hold
 * the job long: POSTMARK_TIMEOUT_MS for each try and POSTMARK_RETRY_WAIT_MS between the two, so
 * 5 s + 0.5 s + 5 s = 10.5 s at the very worst (the service silent twice); an email that goes
 * the first time, which is every email on a normal day, costs exactly what it did before. Until
 * now a request had no limit at all: a silent service held the job until the queue stopped it.
 *
 * A last failure is logged (never the address) and told to whoever listens with
 * `onEmailFailure` (ops-alert.ts raises the owner's `email_failed` alert, and is waited for
 * 5.5 s at most, so the very worst for one email is 16 s, on a day the email service is silent).
 * An address the service refuses is not an alert: it is one customer's mistyped or switched-off
 * address, not a fault of ours, and it comes back to the caller as `refused`.
 */

import { emailFromHeader, redactEmails, suppressedReason, type SuppressionReason } from '@qolumns/shared'
import type { EmailSender } from '@qolumns/shared'

const POSTMARK_API_URL = 'https://api.postmarkapp.com/email'

/** T-225: how long one request to the email service may take */
export const POSTMARK_TIMEOUT_MS = 5000
/** T-225: the wait before the one retry */
export const POSTMARK_RETRY_WAIT_MS = 500
/** T-225: a request is made at most this many times (the first, and one retry) */
export const POSTMARK_TRIES = 2

export interface PostmarkConfig {
  apiToken: string
  fromEmail: string
}

export interface EmailMessage {
  /**
   * T-159: who the email is for decides the sender name. To a customer it is
   * "<business name> via <product>", to the business the product name. The
   * address is always the configured sending address.
   */
  from: EmailSender
  to: string
  subject: string
  htmlBody: string
  textBody?: string
  tag?: string
  replyTo?: string
}

export interface PostmarkResponse {
  success: boolean
  messageId?: string
  error?: string
  /**
   * T-225: the email service REFUSED the address (the web app's rule, lib/postmark.ts): it has
   * it marked inactive (an earlier hard bounce, a spam complaint), or it is not an address it
   * will send to. Nothing was sent, and sending again changes nothing.
   */
  refused?: 'inactive' | 'invalid'
}

/** T-225: the service's code 406 is "inactive recipient", 300 an address it cannot send to. Anything else is not about the address. Pure. */
export function refusalOf(errorCode: unknown): PostmarkResponse['refused'] | undefined {
  return errorCode === 406 ? 'inactive' : errorCode === 300 ? 'invalid' : undefined
}

/** T-225: is this answer worth one more try? Too many requests, or a fault on the service's side. Pure. */
export function isTransientStatus(status: number): boolean {
  return status === 429 || status >= 500
}

/** T-225: what is told of an email that did not go after its last try. Never the address, the subject or the body. */
export interface EmailFailure {
  /** The kind of email (its tag): 'quote-customer', 'quote-failed' … */
  tag: string
  /** 'HTTP 503', or the error's name ('TimeoutError' = no answer in time; 'TypeError' = the network). The web app says the same. */
  answer: string
  tries: number
}

type FailureListener = (failure: EmailFailure) => void | Promise<void>
let failureListener: FailureListener | null = null

/**
 * T-225: who is told of a last failure. One listener for the whole worker, set by the entry
 * file at the start of every invocation (the settings are the same for all of them). The
 * sender waits for it, so it must bound its own time.
 */
export function onEmailFailure(listener: FailureListener | null): void {
  failureListener = listener
}

type SuppressionRead = (key: string) => Promise<SuppressionReason | null>
let suppressionRead: SuppressionRead | null = null

/**
 * T-226 (1.15b): who answers "is this address on the suppression list?" (email_suppressions). One
 * reader for the whole worker, set by the entry file at the start of every invocation, as
 * `onEmailFailure` is. Not set (a test, a script): nothing is read and every email goes as before.
 */
export function onSuppressionCheck(read: SuppressionRead | null): void {
  suppressionRead = read
}

/** For tests: no real wait, another `fetch` */
export interface SendDeps {
  fetchImpl?: typeof fetch
  wait?: (ms: number) => Promise<void>
  timeoutMs?: number
}

type Attempt =
  | { sent: true; messageId?: string }
  | { sent: false; transient: boolean; error: string; answer: string; refused?: PostmarkResponse['refused'] }

async function attempt(body: string, apiToken: string, deps: SendDeps): Promise<Attempt> {
  try {
    const response = await (deps.fetchImpl ?? fetch)(POSTMARK_API_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-Postmark-Server-Token': apiToken,
      },
      body,
      signal: AbortSignal.timeout(deps.timeoutMs ?? POSTMARK_TIMEOUT_MS),
    })

    if (!response.ok) {
      const errorData = (await response.json().catch(() => ({}))) as { Message?: string; ErrorCode?: number }
      const refused = refusalOf(errorData.ErrorCode)
      return {
        sent: false,
        transient: !refused && isTransientStatus(response.status),
        // T-157: the provider's message can name the recipient; no addresses in logs
        error: redactEmails(errorData.Message || `HTTP ${response.status}`),
        answer: `HTTP ${response.status}`,
        ...(refused && { refused }),
      }
    }

    const data = (await response.json().catch(() => ({}))) as { MessageID?: string }
    return { sent: true, messageId: data.MessageID }
  } catch (error) {
    return {
      sent: false,
      transient: true,
      error: redactEmails(error instanceof Error ? error.message : 'Unknown error'),
      // the name only: 'TimeoutError' is the time limit above, anything else the network
      answer: error instanceof Error && error.name ? error.name.slice(0, 60) : 'unknown error',
    }
  }
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Send an email via Postmark: one try, and one more when the first failed for a passing reason
 */
export async function sendEmail(
  config: PostmarkConfig,
  message: EmailMessage,
  deps: SendDeps = {}
): Promise<PostmarkResponse> {
  // T-226 (1.15b): an address that bounced for good or complained is not emailed again. One read,
  // held to 400 ms (SUPPRESSION_CHECK_MS); a failed or slow read lets the email go as before. Answered
  // as the email service's own refusal of an inactive address, which every caller already handles.
  if (suppressionRead) {
    const suppressed = await suppressedReason(message.to, suppressionRead)
    if (suppressed) {
      console.warn(`[Postmark] ${message.tag ?? 'email'} not sent: the address is on the suppression list (${suppressed})`)
      return { success: false, error: 'The address is on the suppression list', refused: 'inactive' }
    }
  }
  const body = JSON.stringify({
    From: emailFromHeader(message.from, config.fromEmail),
    To: message.to,
    Subject: message.subject,
    HtmlBody: message.htmlBody,
    TextBody: message.textBody || stripHtml(message.htmlBody),
    Tag: message.tag,
    ReplyTo: message.replyTo,
    MessageStream: 'outbound',
  })

  let tries = 1
  let result = await attempt(body, config.apiToken, deps)
  if (!result.sent && result.transient) {
    console.warn(`[Postmark] ${message.tag ?? 'email'}: ${result.answer}; one more try in ${POSTMARK_RETRY_WAIT_MS} ms`)
    await (deps.wait ?? pause)(POSTMARK_RETRY_WAIT_MS)
    tries = POSTMARK_TRIES
    result = await attempt(body, config.apiToken, deps)
  }
  if (result.sent) return { success: true, messageId: result.messageId }

  const failure = result
  // the service's own message with every address taken out; never the recipient
  console.error(
    `[Postmark] ${failure.refused ? `API error (the address was refused: ${failure.refused})` : failure.answer.startsWith('HTTP') ? 'API error' : 'Request failed'} after ${tries} ${tries === 1 ? 'try' : 'tries'}:`,
    failure.error
  )
  if (!failure.refused && failureListener) {
    try {
      await failureListener({ tag: message.tag ?? 'email', answer: failure.answer, tries })
    } catch (listenerError) {
      /* telling of a failure never becomes a second one */
      // T-225 (A3): but an alert that was lost is said. The name only: a message can carry an address.
      console.error(`[Postmark] the failure could not be passed on (${listenerError instanceof Error ? listenerError.name : 'unknown error'}); no alert was sent for it`)
    }
  }
  return {
    success: false,
    error: failure.error,
    ...(failure.refused && { refused: failure.refused }),
  }
}

/**
 * Strip HTML tags to create plain text version
 */
function stripHtml(html: string): string {
  return html
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}
