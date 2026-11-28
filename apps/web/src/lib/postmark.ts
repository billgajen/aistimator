/**
 * Postmark Email Client for Web App
 *
 * Used for resending quote emails from the dashboard.
 */
import { brandColourForEmail, businessAnswerHtml, businessLogoBlock, customerPricePanel, emailFromHeader, emailShell, poweredByRow, redactEmails, textColourOnCardForEmail, textOnColourForEmail } from '@qolumns/shared'
import type { CustomerEmailBrand, CustomerQuoteState, EmailSender } from '@qolumns/shared'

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

interface PostmarkResponse {
  success: boolean
  messageId?: string
  error?: string
}

/**
 * Check if Postmark is configured
 */
export function isPostmarkConfigured(): boolean {
  return !!(process.env.POSTMARK_API_TOKEN && process.env.POSTMARK_FROM_EMAIL)
}

/**
 * Send an email via Postmark
 */
export async function sendEmail(message: EmailMessage): Promise<PostmarkResponse> {
  const apiToken = process.env.POSTMARK_API_TOKEN
  const fromEmail = process.env.POSTMARK_FROM_EMAIL

  if (!apiToken || !fromEmail) {
    return {
      success: false,
      error: 'Postmark not configured',
    }
  }

  try {
    const response = await fetch(postmarkUrl(), {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-Postmark-Server-Token': apiToken,
      },
      body: JSON.stringify({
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
      }),
    })

    if (!response.ok) {
      const errorData = (await response.json().catch(() => ({}))) as { Message?: string }
      // T-157: the provider's message can name the recipient; no addresses in logs
      const errorMessage = redactEmails(errorData.Message || `HTTP ${response.status}`)
      console.error('[Postmark] API error:', errorMessage)
      return {
        success: false,
        error: errorMessage,
      }
    }

    const data = (await response.json()) as { MessageID?: string }
    return {
      success: true,
      messageId: data.MessageID,
    }
  } catch (error) {
    const errorMessage = redactEmails(error instanceof Error ? error.message : 'Unknown error')
    console.error('[Postmark] Request failed:', errorMessage)
    return {
      success: false,
      error: errorMessage,
    }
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

  const content = `${businessLogoBlock(data.brand?.logoUrl, data.businessName)}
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
