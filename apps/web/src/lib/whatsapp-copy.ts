/**
 * T-176: words about WhatsApp that are said in more than one place — pure.
 * Kept here so the page, the help text and the checks read the same sentence.
 */
import { PRODUCT_NAME } from '@qolumns/shared'
import { META_ERROR } from './whatsapp-graph'

/**
 * T-177: the personal number warning. One short line, said once on the page,
 * in the text that introduces Meta's window. (T-176 asked a three-answer
 * question before the window; the owner replaced it with this line.)
 */
export const PERSONAL_NUMBER_LINE = 'Use your business WhatsApp number. Don’t connect a personal number, it can stop working in the normal WhatsApp app.'

/** T-177: said before the test-message button, so nobody presses it expecting a message WhatsApp will not deliver */
export const TEST_MESSAGE_LINE = 'Send “Hi” to your business number from your phone first. WhatsApp only lets businesses reply within 24 hours of a customer’s last message.'

/**
 * Payment: a note, not a step (T-176). Meta's pricing page (read 2026-11-17):
 * 1,000 free service messages a month per number, delivered without a payment
 * method; nothing past that, and no template, without one.
 */
export const PAYMENT_NOTE_TITLE = 'You don’t need a card to start'
export const PAYMENT_NOTE = `Meta delivers your first 1,000 replies to customers each month without a card. It asks for one only when you go past that, or for messages your business starts, such as the message template below. Meta bills you directly for WhatsApp; a card is never shared with ${PRODUCT_NAME}.`

/** Meta's review of the name shown on the number */
export const NAME_REVIEW_DAYS = 'up to five working days'

/**
 * Is this one of Meta's own "555" numbers (a US number with the 555 area
 * code, given out inside Meta's window)? Meta does not let one send any
 * message until its display name is approved (its error 131037); an ordinary
 * number can send while its name is in review.
 */
export function isMetaIssuedNumber(displayPhoneNumber: string): boolean {
  return /^1555\d{7}$/.test(displayPhoneNumber.replace(/\D/g, ''))
}

/** T-235: the test message's section. Optional: customers never need it. */
export const TEST_SECTION_TITLE = 'Check your connection (optional)'
export const TEST_SECTION_NOTE = `Customers don’t need this. When a customer messages your number, ${PRODUCT_NAME} can reply to them.`

/** A refusal from Meta, as the page says it: the API's code for it, the sentence, and the HTTP status */
export interface MetaRefusal {
  code: string
  message: string
  status: number
}

/**
 * T-235: Meta's error codes in plain words. ONE mapping, read in two places: the send route, when Meta refuses
 * at once, and the delivery check (GET /api/whatsapp/send?messageId=), when Meta accepted the message and
 * reported the failure later through the webhook (it did so for 131047 on 6 December 2026). Null: a code
 * with no sentence of its own.
 */
export function metaRefusal(errorCode: number | null | undefined): MetaRefusal | null {
  switch (errorCode) {
    case META_ERROR.PAYMENT:
      return { code: 'PAYMENT_NEEDED', status: 402, message: 'Meta did not send it: the WhatsApp account needs a payment method. Add one in WhatsApp Manager, then try again.' }
    case META_ERROR.OUTSIDE_WINDOW:
      return { code: 'OUTSIDE_WINDOW', status: 422, message: 'WhatsApp only lets a business message someone who has messaged it in the last 24 hours. Send “Hi” from that phone to your business number first, then try again within 24 hours.' }
    case META_ERROR.NAME_NOT_APPROVED:
      return { code: 'NAME_IN_REVIEW', status: 422, message: 'Meta has not approved the name on this number yet, and does not let it send until it has. Nothing is broken: try again once the name is approved.' }
    case META_ERROR.TOKEN:
      return { code: 'RECONNECT', status: 422, message: 'The connection has expired or was removed. Reconnect WhatsApp, then try again.' }
    default:
      return null
  }
}

/** T-235: why a message Meta accepted was not delivered, from the code its webhook reported */
export function deliveryFailureMessage(errorCode: number | null | undefined): string {
  const known = metaRefusal(errorCode)
  if (known) return known.message
  return typeof errorCode === 'number' ? `Meta did not deliver the message (code ${errorCode}).` : 'Meta did not deliver the message.'
}
