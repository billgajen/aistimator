/**
 * Postmark Email Client for Web App
 *
 * Used for resending quote emails from the dashboard.
 */
import { brandColourForEmail, businessAnswerHtml, businessLogoBlock, customerPricePanel, emailFromHeader, emailShell, poweredByRow, redactEmails, textColourOnCardForEmail, textOnColourForEmail } from '@qolumns/shared'
import type { CustomerEmailBrand, CustomerQuoteState, EmailSender } from '@qolumns/shared'
import { isSuppressed } from './email-suppression' // relative: scripts load this file without the @ alias

const POSTMARK_API_URL = 'https://api.postmarkapp.com/email'

/**
 * Where emails are posted. T-173: outside production a test can point this at
 * a stand-in (POSTMARK_API_BASE_URL) to read what would have been sent; in
 * production it is always Postmark.
 */
function postmarkUrl(): string {
  const override = process.env.POSTMARK_API_BASE_URL
  if (override && process.env.NODE_ENV !== 'production') return `${override.replace(/\/+$/, '')}/email`
  return POSTMARK_API_URL
}

interface EmailMessage {
  /**
   * T-159: who the email is for decides the sender name. To a customer it is
   * "<business name> via <product>", to the business the product name. The
   * address is always POSTMARK_FROM_EMAIL.
   */
  from: EmailSender
  to: string
  subject: string
  htmlBody: string
  textBody?: string
  tag?: string
  replyTo?: string
  /**
   * T-213: files sent with the email (a calendar invite). Left out, the request to the provider
   * is exactly what it was before attachments existed.
   */
  attachments?: EmailAttachment[]
}

export interface EmailAttachment {
  name: string
  /** The file's text; it is sent base64-encoded */
  content: string
  contentType: string
}

export interface PostmarkResponse {
  success: boolean
  messageId?: string
  error?: string
  /**
   * T-217: the email service REFUSED the address: it has it marked inactive (an earlier hard
   * bounce, a spam complaint, or the address switched off by hand), or it is not an address it
   * will send to. Nothing was sent, and sending again changes nothing until the address is put
   * right. Other failures (the service down, a time-out) leave this unset.
   */
  refused?: 'inactive' | 'invalid'
}

/**
 * T-217: what the email service's own answer says about the address. Its code 406 is "inactive
 * recipient" (it will not send there until the address is reactivated); 300 is an address it cannot
 * send to at all. Anything else is not about the address. Pure.
 */
export function refusalOf(errorCode: unknown): PostmarkResponse['refused'] | undefined {
  return errorCode === 406 ? 'inactive' : errorCode === 300 ? 'invalid' : undefined
}

/**
 * T-217: what became of an email we owed a business, as it is kept beside the thing it was about
 * (a call's notes, "something to confirm"). A refused email is never "sent".
 */
export interface EmailOutcome {
  state: 'sent' | 'refused' | 'failed'
  why?: 'inactive' | 'invalid'
  at: string
  /** When it was tried once more (a refused email is tried again once, later) */
  retried_at?: string
}

export function emailOutcome(result: PostmarkResponse, now: Date = new Date(), before?: EmailOutcome | null): EmailOutcome {
  const base = result.success ? { state: 'sent' as const } : result.refused ? { state: 'refused' as const, why: result.refused } : { state: 'failed' as const }
  return { ...base, at: before?.at ?? now.toISOString(), ...(before && { retried_at: now.toISOString() }) }
}

/**
 * What a business is shown of an email to it that did not go: null when it went (or nothing was
 * kept). The words say what happened and what puts it right; a second refusal says so.
 */
export function emailProblem(outcome: unknown, what: string): { state: 'refused' | 'failed'; words: string } | null {
  const o = outcome as EmailOutcome | null
  if (!o || typeof o !== 'object' || (o.state !== 'refused' && o.state !== 'failed')) return null
  if (o.state === 'failed') return { state: 'failed', words: `${what} could not be emailed to you: the email service did not answer. It is all on this page.` }
  const again = o.retried_at ? ' We tried once more and it was refused again: it will not be tried a third time.' : ''
  return { state: 'refused', words: `${what} could not be emailed to you. ${REFUSED_WORDS[o.why ?? 'inactive']}${again}` }
}

/** Is this email owed one more try? Refused, and not tried again yet. Pure. */
export const retryDue = (outcome: unknown): outcome is EmailOutcome => typeof outcome === 'object' && outcome !== null && (outcome as EmailOutcome).state === 'refused' && !(outcome as EmailOutcome).retried_at

/** What a business is told when an email to it was refused: what happened, and what puts it right */
export const REFUSED_WORDS = {
  inactive: 'The email service has your address marked as inactive, so it would not send to it. This happens after an email to it bounced or was marked as spam. Check the address in Settings (or set another "Notification email" there). We try once more the next day.',
  invalid: 'The email service would not send to your address. Check it in Settings, or set another "Notification email" there. We try once more the next day.',
} as const

/**
 * Check if Postmark is configured
 */
export function isPostmarkConfigured(): boolean {
  return !!(process.env.POSTMARK_API_TOKEN && process.env.POSTMARK_FROM_EMAIL)
}

/**
 * T-225 (D2): how long the email service has to answer one request, and how long is waited before
 * the one second try. Before this a request had no limit at all: an email service that hung held
 * the request (and whoever was waiting on it) until the host stopped the function, and the email
 * was lost without a word. Now the longest a send can take is two tries and the wait between them
 * (16.3 seconds); the service normally answers in well under a second, so nothing that works
 * today is slower.
 */
export const POSTMARK_TIMEOUT_MS = 8000
export const POSTMARK_RETRY_WAIT_MS = 300

/** One try's answer, and whether trying again could help */
interface SendTry {
  result: PostmarkResponse
  /** The service was busy, down or did not answer: worth one more try. Never set for a refusal. */
  transient: boolean
  /** What went wrong, with no address in it: `HTTP 503`, or an error's name */
  what: string
}

async function sendOnce(apiToken: string, body: string): Promise<SendTry> {
  try {
    const response = await fetch(postmarkUrl(), {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-Postmark-Server-Token': apiToken,
      },
      body,
      signal: AbortSignal.timeout(POSTMARK_TIMEOUT_MS),
    })

    if (!response.ok) {
      const errorData = (await response.json().catch(() => ({}))) as { Message?: string; ErrorCode?: number }
      // T-157: the provider's message can name the recipient; no addresses in logs
      const errorMessage = redactEmails(errorData.Message || `HTTP ${response.status}`)
      const refused = refusalOf(errorData.ErrorCode)
      console.error(`[Postmark] API error${refused ? ` (the address was refused: ${refused})` : ''}:`, errorMessage)
      return {
        result: { success: false, error: errorMessage, ...(refused && { refused }) },
        // busy (429) or a fault of the service's own (5xx). Any other answer is a refusal of this request: asking again changes nothing.
        transient: !refused && (response.status === 429 || response.status >= 500),
        what: `HTTP ${response.status}`,
      }
    }

    const data = (await response.json()) as { MessageID?: string }
    return { result: { success: true, messageId: data.MessageID }, transient: false, what: 'sent' }
  } catch (error) {
    // the request never got an answer (no connection, or the time limit above)
    const errorMessage = redactEmails(error instanceof Error ? error.message : 'Unknown error')
    console.error('[Postmark] Request failed:', errorMessage)
    return { result: { success: false, error: errorMessage }, transient: true, what: error instanceof Error && error.name ? error.name : 'unknown error' }
  }
}

/**
 * Send an email via Postmark.
 *
 * T-225 (D2): each request has a time limit, and a send that met a busy or failing service (no
 * answer, 429, 5xx) is tried once more. A refusal is never tried again: an address the service
 * will not send to (406, 300) keeps its own handling (T-217), and any other 4xx is a fault in the
 * request that a second try would only repeat. A send that still has not gone is logged
 * (`[Email] send failed: <kind of email> <status or error name>`, never an address) and the owner
 * is alerted, whatever the caller does with the answer: several callers do not look at it, and
 * until now such an email was lost silently. The alert is not awaited (lib/ops-alert.ts).
 * `alertOnFailure: false` is for the alert's own email, which must not raise an alert about
 * itself.
 */
export async function sendEmail(message: EmailMessage, options: { alertOnFailure?: boolean } = {}): Promise<PostmarkResponse> {
  const apiToken = process.env.POSTMARK_API_TOKEN
  const fromEmail = process.env.POSTMARK_FROM_EMAIL

  if (!apiToken || !fromEmail) {
    return {
      success: false,
      error: 'Postmark not configured',
    }
  }

  // T-226 (1.15b): an address that bounced for good or complained is not emailed again. One read,
  // held to 400 ms; a failed or slow read lets the email go as before. Answered as the email service's
  // own refusal of an inactive address, so every caller already says it (T-217).
  const suppressed = await isSuppressed(message.to)
  if (suppressed) {
    console.warn(`[Email] ${(message.tag ?? 'untagged').slice(0, 60)} not sent: the address is on the suppression list (${suppressed})`)
    return { success: false, error: 'The address is on the suppression list', refused: 'inactive' }
  }

  let last: SendTry
  let tries = 0
  try {
    const body = JSON.stringify({
      From: emailFromHeader(message.from, fromEmail),
      To: message.to,
      Subject: message.subject,
      HtmlBody: message.htmlBody,
      TextBody: message.textBody || stripHtml(message.htmlBody),
      Tag: message.tag,
      ReplyTo: message.replyTo,
      MessageStream: 'outbound',
      ...(message.attachments && message.attachments.length > 0 && {
        Attachments: message.attachments.map((file) => ({ Name: file.name, Content: Buffer.from(file.content, 'utf8').toString('base64'), ContentType: file.contentType })),
      }),
    })
    tries = 1
    last = await sendOnce(apiToken, body)
    if (!last.result.success && last.transient) {
      console.warn(`[Email] ${message.tag ?? 'untagged'} did not go (${last.what}); trying once more`)
      await new Promise((resolve) => setTimeout(resolve, POSTMARK_RETRY_WAIT_MS))
      tries = 2
      last = await sendOnce(apiToken, body)
    }
  } catch (error) {
    const errorMessage = redactEmails(error instanceof Error ? error.message : 'Unknown error')
    console.error('[Postmark] Request failed:', errorMessage)
    last = { result: { success: false, error: errorMessage }, transient: false, what: error instanceof Error && error.name ? error.name : 'unknown error' }
  }

  // An address the service refused is not a fault of ours or of the service: the business is told on its own page (T-217)
  if (!last.result.success && !last.result.refused) {
    const kind = (message.tag ?? 'untagged').slice(0, 60)
    console.error(`[Email] send failed: ${kind} ${last.what}${tries > 1 ? ' (after a second try)' : ''}`)
    if (options.alertOnFailure !== false) await raiseEmailAlert(kind, last.what, tries)
  }
  return last.result
}

/** The owner's alert for an email that did not go. Started, never waited for; never throws. */
async function raiseEmailAlert(kind: string, what: string, tries: number): Promise<void> {
  try {
    // loaded here, not at the top: the alert module sends its own email through this one
    const { alertInBackground } = await import('./ops-alert')
    alertInBackground({ kind: 'email_failed', details: { Email: kind, Result: what, Tries: tries } })
  } catch {
    /* an alert never fails a send */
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

/**
 * Generate customer quote email HTML
 */
export function generateCustomerEmailHtml(data: {
  customerName: string
  businessName: string
  serviceName: string
  quoteViewUrl: string
  total: string
  validUntil?: string
  primaryColor?: string
  /** T-179: the services of a combined quote, as rows (lib/sections-email.ts); nothing for a single-service quote */
  sectionsHtml?: string
  /** T-201: the business's logo and whether "Powered by" shows (lib/customer-email-brand.ts) */
  brand?: CustomerEmailBrand
  /**
   * T-204: where the quote stands, said beside the price. This email is sent when the business
   * approves a quote or edits and sends it, so left out it is 'confirmed'; "Send again" passes
   * what is true of the quote (one that went out automatically was never reviewed).
   */
  state?: CustomerQuoteState
  /** T-204: the business's answer to the customer's question, shown above the price (plain text; escaped here) */
  answer?: { text: string; question?: string | null } | null
}): string {
  const primaryColor = brandColourForEmail(data.primaryColor)

  const validitySection = data.validUntil
    ? `<p style="margin: 0 0 24px; color: #626C66; font-size: 14px;">This quote is valid until <strong>${escapeHtml(data.validUntil)}</strong>.</p>`
    : ''

  const content = `${businessLogoBlock(data.brand, data.businessName)}
              <h1 style="margin: 0 0 8px; font-size: 24px; font-weight: 700; color: ${textColourOnCardForEmail(primaryColor)};">
                ${escapeHtml(data.businessName)}
              </h1>
              <p style="margin: 0 0 32px; color: #626C66; font-size: 14px;">
                Your quote for ${escapeHtml(data.serviceName)}
              </p>

              <p style="margin: 0 0 16px; color: #4F5D57; font-size: 16px; line-height: 1.5;">
                Hi ${escapeHtml(data.customerName)},
              </p>
              <p style="margin: 0 0 24px; color: #4F5D57; font-size: 16px; line-height: 1.5;">
                Here's your quote:
              </p>

              ${businessAnswerHtml({ businessName: data.businessName, answer: data.answer?.text, question: data.answer?.question })}
              ${customerPricePanel({ label: 'Quoted total', total: data.total, colour: textColourOnCardForEmail(primaryColor), state: data.state ?? 'confirmed', businessName: data.businessName })}

              ${data.sectionsHtml ?? ''}

              ${validitySection}

              <table role="presentation" style="width: 100%; margin: 32px 0;">
                <tr>
                  <td style="text-align: center;">
                    <a href="${escapeHtml(data.quoteViewUrl)}" style="display: inline-block; padding: 16px 32px; background-color: ${primaryColor}; color: ${textOnColourForEmail(primaryColor)}; text-decoration: none; font-weight: 600; font-size: 16px; border-radius: 8px;">
                      View full quote
                    </a>
                  </td>
                </tr>
              </table>

              <p style="margin: 24px 0 0; color: #626C66; font-size: 14px; line-height: 1.5;">
                If you have any questions, simply reply to this email and we'll get back to you.
              </p>

              <p style="margin: 24px 0 0; color: #4F5D57; font-size: 14px;">
                Best regards,<br>
                <strong>${escapeHtml(data.businessName)}</strong>
              </p>`

  // T-204: the page is the one every email uses (fixed 600 px card, phone padding): emailShell
  return emailShell({ title: 'Your quote', content, below: poweredByRow(data.brand?.showPoweredBy) })
}

function escapeHtml(text: string): string {
  const htmlEntities: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }
  return text.replace(/[&<>"']/g, (char) => htmlEntities[char] || char)
}
