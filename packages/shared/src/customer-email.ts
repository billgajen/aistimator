/**
 * T-201: what every email to a CUSTOMER carries of the business and of us.
 * One place, read by the web app's emails and the worker's, so the two cannot
 * drift.
 *
 *   - The business's logo, when it has one, at the top of the card (above its
 *     name). Until T-201 no email carried it. The picture is the business's
 *     own upload, kept private; an email needs an address that still works
 *     when it is opened weeks later, so it points at the web app
 *     (`/api/public/logo/<asset id>`), which sends the reader on to the
 *     picture. That address serves only a picture that is some business's
 *     logo today.
 *   - "Powered by <product>" under the card: shown or not by THE SAME RULE as
 *     the "Prepared with" line on the estimate page: `canUse(access,
 *     'no_badge')` (access.ts). Each app asks that rule through its own small
 *     loader and passes the answer here as `showPoweredBy`; nothing in this
 *     file decides it. Until T-201 every customer email said "Powered by",
 *     whatever the plan.
 *
 * Emails to a business are the product's own (productLogoRow) and never use
 * this.
 *
 * Pure.
 */
import { PRODUCT_NAME } from './brand'
import { EMAIL_COLOR, EMAIL_FONT } from './email-style'
import { customerStatusLine } from './quote-turn'
import type { CustomerQuoteState } from './quote-turn'

/** Where the web app serves a business's logo for its emails */
export const BUSINESS_LOGO_PATH = '/api/public/logo'

/**
 * T-217: the logo is shown this tall at most, and this wide at most. Its shape is always kept,
 * and it is never drawn larger than the picture itself (a small logo stays small and sharp).
 */
export const BUSINESS_LOGO_EMAIL_HEIGHT = 80 // T-226: was 56
export const BUSINESS_LOGO_EMAIL_MAX_WIDTH = 320 // T-226: was 240

/**
 * The size a logo is drawn at in an email. Pure.
 *   - its own size known: scaled DOWN to fit 80 px tall and 320 px wide (T-226; 56 and 240 before), shape kept, never up;
 *   - not known (a logo set before sizes were kept): 80 px tall, the width left to the picture.
 */
export function logoEmailSize(natural: { width?: unknown; height?: unknown } | null | undefined): { height: number; width: number | null } {
  const width = typeof natural?.width === 'number' && natural.width > 0 ? natural.width : null
  const height = typeof natural?.height === 'number' && natural.height > 0 ? natural.height : null
  if (width === null || height === null) return { height: BUSINESS_LOGO_EMAIL_HEIGHT, width: null }
  const scale = Math.min(1, BUSINESS_LOGO_EMAIL_HEIGHT / height, BUSINESS_LOGO_EMAIL_MAX_WIDTH / width)
  return { height: Math.max(1, Math.round(height * scale)), width: Math.max(1, Math.round(width * scale)) }
}

const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch)

/** The logo's address for an email, or null when the business has no logo (or the web app's address is not known) */
export function businessLogoUrl(appUrl: string | null | undefined, logoAssetId: unknown): string | null {
  const base = (appUrl ?? '').trim().replace(/\/+$/, '')
  if (!base || typeof logoAssetId !== 'string' || !/^[A-Za-z0-9_-]{6,80}$/.test(logoAssetId)) return null
  return `${base}${BUSINESS_LOGO_PATH}/${logoAssetId}`
}

/**
 * The logo, for the top of the card. Empty when there is none, so the card
 * starts with the business's name as it always has. With pictures blocked the
 * alt text is the business's name.
 *
 * T-217: 56 px tall (it was 48; T-226: 80), never larger than the picture itself, and on
 * its own white plate. Our emails are light (email-shell.ts), but some programs
 * darken an email anyway: they change background COLOURS and leave pictures
 * alone, so a dark logo with a clear background would vanish into a darkened
 * card. The plate is white twice over, as a colour and as a picture (a
 * gradient of one colour), and the second is left alone. On a light card the
 * plate cannot be seen. Give it the brand (`CustomerEmailBrand`) so it knows
 * the logo's own size; an address alone still works, at 80 px tall (T-226; 56 before).
 */
export function businessLogoBlock(logo: string | Pick<CustomerEmailBrand, 'logoUrl' | 'logoSize'> | null | undefined, businessName: string): string {
  const logoUrl = typeof logo === 'string' ? logo : logo?.logoUrl
  if (!logoUrl) return ''
  const size = logoEmailSize(typeof logo === 'string' ? null : logo?.logoSize)
  const width = size.width === null ? 'auto' : `${size.width}px`
  return `<table role="presentation" data-role="business-logo" cellpadding="0" cellspacing="0" style="margin: 0 0 12px -8px; border-collapse: separate;"><tr><td style="padding: 8px; background-color: #FFFFFF; background-image: linear-gradient(#FFFFFF, #FFFFFF); border-radius: 8px;"><img src="${escapeHtml(logoUrl)}" height="${size.height}"${size.width === null ? '' : ` width="${size.width}"`} alt="${escapeHtml(businessName)}" style="display: block; height: ${size.height}px; width: ${width}; max-width: 100%; border: 0; outline: none; text-decoration: none; color: ${EMAIL_COLOR.ink}; font-size: 16px; font-weight: 700;"></td></tr></table>`
}

/** The logo's own size as it is kept with the business's branding, or null when none is kept (or it does not read) */
export function logoSizeOf(branding: unknown): { width: number; height: number } | null {
  const size = (branding as { logoSize?: { width?: unknown; height?: unknown } | null } | null | undefined)?.logoSize
  const ok = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0 && n <= 30_000
  return size && ok(size.width) && ok(size.height) ? { width: size.width, height: size.height } : null
}

/** The line under the card. `show` is the access rule's answer (true unless the plan removes the badge). */
export function poweredByRow(show: boolean | null | undefined): string {
  if (show === false) return ''
  return `<table role="presentation" width="600" align="center" style="width: 100%; max-width: 600px; margin: 20px auto 0;">
          <tr>
            <td data-role="powered-by" style="text-align: center; color: ${EMAIL_COLOR.muted}; font-size: 12px;">
              Powered by ${PRODUCT_NAME}
            </td>
          </tr>
        </table>`
}

/** What a customer email is given about the business and the badge */
export interface CustomerEmailBrand {
  /** the logo's address (`businessLogoUrl`), or null */
  logoUrl?: string | null
  /** T-217: the logo's own size in pixels, when it is known (kept with the logo when it is uploaded) */
  logoSize?: { width: number; height: number } | null
  /** false when the business's plan removes the badge; anything else shows it */
  showPoweredBy?: boolean
}

// ---------------------------------------------------------------------------
// T-204: the price, and where the quote stands, in every email to a customer
// ---------------------------------------------------------------------------

/** The mark and colour of each state: text colours only, on the price panel (`mist`) */
const STATUS_LOOK: Record<CustomerQuoteState, { mark: string; color: string }> = {
  confirmed: { mark: '&#10003; ', color: EMAIL_COLOR.success },
  waiting: { mark: '&#9679; ', color: EMAIL_COLOR.warning },
  estimate: { mark: '', color: EMAIL_COLOR.textSecondary },
}

/**
 * Where the quote stands, as one clear line: "Waiting for <business> to
 * confirm", "Reviewed and confirmed by <business>", or, for a quote that went
 * out automatically, that it is an estimate (no review is claimed). The words
 * are `customerStatusLine` (quote-turn.ts).
 */
export function customerStatusHtml(state: CustomerQuoteState, businessName: string, options: { bare?: boolean } = {}): string {
  const look = STATUS_LOOK[state]
  const frame = options.bare ? 'margin: 0 0 24px;' : `margin: 14px 0 0; padding-top: 12px; border-top: 1px solid ${EMAIL_COLOR.borderStrong};`
  return `<p data-role="quote-status" data-state="${state}" style="${frame} font-size: 14px; font-weight: 600; line-height: 1.4; color: ${look.color};">${look.mark}${escapeHtml(customerStatusLine(state, businessName))}</p>`
}

/**
 * The price panel of a customer email: a small label, the figure in the
 * business's colour, and the status line under it. One block, so the three
 * emails that state a price (estimate or quote, updated quote) cannot differ.
 * `total` is already formatted; `colour` is `textColourOnCardForEmail(...)`.
 */
export function customerPricePanel(input: { label: string; total: string; colour: string; state: CustomerQuoteState; businessName: string }): string {
  return `<div data-role="price-panel" style="margin: 24px 0; padding: 24px; background-color: ${EMAIL_COLOR.mist}; border-radius: 8px; text-align: center;">
      <p style="margin: 0 0 4px; color: ${EMAIL_COLOR.muted}; font-size: 14px;">${escapeHtml(input.label)}</p>
      <p data-role="price" style="margin: 0; font-size: 36px; font-weight: 700; font-family: ${EMAIL_FONT.figure}; font-variant-numeric: tabular-nums; color: ${input.colour};">
        ${escapeHtml(input.total)}
      </p>
      ${customerStatusHtml(input.state, input.businessName)}
    </div>`
}

/**
 * The `field` of the entry an answer is kept under, in the list of changes of the amendment it was
 * sent with (`quote_amendments.changes_json`): `{ field, path: <the question's id>, before: <the
 * question>, after: <the answer>, type: 'added' }`. No column holds an answer.
 */
export const ANSWER_CHANGE_FIELD = 'answer_to_customer'

export interface AnswerToCustomer {
  /** The business's answer, plain text */
  answer: string
  /** The customer's own question it answers, plain text ('' when it was not kept) */
  question: string
}

/**
 * T-205: the business's answer, read back from the changes of the revision it was sent with. Null
 * when that revision carried none. Plain text, cleaned again on the way out: whoever shows it
 * escapes it (the customer's page prints it as text).
 */
export function answerToCustomerOf(changes: unknown): AnswerToCustomer | null {
  if (!Array.isArray(changes)) return null
  for (const change of changes as Array<Record<string, unknown> | null>) {
    if (!change || change.field !== ANSWER_CHANGE_FIELD) continue
    const answer = cleanAnswerToCustomer(change.after)
    if (!answer) continue
    const asked = typeof change.before === 'string' ? change.before.replace(/\s+/g, ' ').trim() : ''
    return { answer, question: asked.length > 240 ? `${asked.slice(0, 239)}…` : asked }
  }
  return null
}

/** "<Business>'s answer to your question": the heading over an answer, in an email and on the customer's page */
export function answerHeading(businessName: string): string {
  const name = businessName.trim()
  return `${/s$/i.test(name) ? `${name}’` : `${name}’s`} answer to your question`
}

/** How long a business's answer to a customer's question may be, in an email (characters) */
export const ANSWER_TO_CUSTOMER_MAX = 2000

/**
 * A business's typed answer, made safe to keep and to send: no control
 * characters, runs of blank lines closed up, trimmed, and cut at the limit.
 * Empty when there is nothing left. It is still plain text: whoever puts it in
 * HTML escapes it (`businessAnswerHtml` does).
 */
export function cleanAnswerToCustomer(answer: unknown): string {
  if (typeof answer !== 'string') return ''
  const text = answer
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return text.length > ANSWER_TO_CUSTOMER_MAX ? `${text.slice(0, ANSWER_TO_CUSTOMER_MAX - 1).trimEnd()}…` : text
}

/**
 * "<Business>'s answer to your question", for an email to the customer: above
 * the price. The customer's own question is quoted first (shortened), so the
 * answer reads without the customer having to remember what was asked.
 * Empty when there is no answer.
 */
export function businessAnswerHtml(input: { businessName: string; answer: string | null | undefined; question?: string | null }): string {
  const answer = cleanAnswerToCustomer(input.answer)
  if (!answer) return ''
  const asked = (input.question ?? '').replace(/\s+/g, ' ').trim()
  const question = asked ? (asked.length > 240 ? `${asked.slice(0, 239)}…` : asked) : ''
  return `<div data-role="business-answer" style="margin: 0 0 24px; padding: 16px; background-color: ${EMAIL_COLOR.surface}; border-left: 4px solid ${EMAIL_COLOR.juniper}; border-radius: 0 8px 8px 0;">
      <p style="margin: 0 0 8px; font-weight: 600; color: ${EMAIL_COLOR.ink}; font-size: 14px;">${escapeHtml(answerHeading(input.businessName))}</p>
      ${question ? `<p data-role="your-question" style="margin: 0 0 8px; color: ${EMAIL_COLOR.muted}; font-size: 13px; line-height: 1.5;">You asked: “${escapeHtml(question)}”</p>` : ''}
      <p data-role="answer-text" style="margin: 0; color: ${EMAIL_COLOR.ink}; font-size: 15px; line-height: 1.5; white-space: pre-wrap;">${escapeHtml(answer)}</p>
    </div>`
}
