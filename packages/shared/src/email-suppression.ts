/**
 * T-226 (H4, review 1.15b): an address that bounced for good, or whose owner marked our email as spam,
 * is not emailed again, and the business sees why on the quote.
 *
 * The email service (Postmark) tells us through a webhook (apps/web/src/app/api/webhooks/postmark).
 * The address is kept in `email_suppressions` (migration 65, server only). Each send looks it up
 * first, ONE read by the address, held to `SUPPRESSION_CHECK_MS`: when the read fails or is slow the
 * email goes as before (the email service itself refuses an address it has switched off, T-217), so a
 * slow database never holds an email back and never makes a send slower than that.
 *
 * Pure parts here, shared by the web app and the worker; each reads its own database client.
 */

export type SuppressionReason = 'bounced' | 'spam_complaint'

/** The longest a send waits for the suppression read before it goes ahead as before */
export const SUPPRESSION_CHECK_MS = 400

/** The key an address is kept under: trimmed, lower case. Null for something that is not an address. */
export function suppressionKey(address: string | null | undefined): string | null {
  if (typeof address !== 'string') return null
  const key = address.trim().toLowerCase()
  return key.length >= 3 && key.length <= 320 && /^[^\s@]+@[^\s@]+$/.test(key) ? key : null
}

/** What one webhook event asks of us */
export type PostmarkEventAction =
  | { kind: 'suppress'; email: string; reason: SuppressionReason; detail: string | null }
  | { kind: 'reactivate'; email: string }
  | { kind: 'ignore'; why: string }

/** Postmark's bounce types that mean the address will not take mail (its "Type" field) */
const LASTING_BOUNCES = new Set(['HardBounce', 'BadEmailAddress', 'ManuallyDeactivated'])

const text = (v: unknown, max = 60): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)

/**
 * Read one Postmark webhook body. Pure. Postmark's own shapes:
 *   Bounce             { RecordType: 'Bounce', Type: 'HardBounce' | 'SoftBounce' | …, Email, Inactive }
 *   SpamComplaint      { RecordType: 'SpamComplaint', Email }
 *   SubscriptionChange { RecordType: 'SubscriptionChange', Recipient, SuppressSending, SuppressionReason }
 * A bounce counts when Postmark switched the address off (`Inactive`) or its type is a lasting one; a
 * soft bounce (a full mailbox, a server away) is ignored: the next email may well arrive.
 */
export function readPostmarkEvent(body: unknown): PostmarkEventAction {
  if (!body || typeof body !== 'object') return { kind: 'ignore', why: 'not an event' }
  const event = body as Record<string, unknown>
  const record = text(event.RecordType)
  if (record === 'SpamComplaint') {
    const email = suppressionKey(text(event.Email, 320))
    return email ? { kind: 'suppress', email, reason: 'spam_complaint', detail: 'SpamComplaint' } : { kind: 'ignore', why: 'no address' }
  }
  if (record === 'Bounce') {
    const email = suppressionKey(text(event.Email, 320))
    if (!email) return { kind: 'ignore', why: 'no address' }
    const type = text(event.Type)
    if (event.Inactive === true || (type !== null && LASTING_BOUNCES.has(type))) return { kind: 'suppress', email, reason: 'bounced', detail: type }
    return { kind: 'ignore', why: 'a passing bounce' }
  }
  if (record === 'SubscriptionChange') {
    const email = suppressionKey(text(event.Recipient, 320))
    if (!email) return { kind: 'ignore', why: 'no address' }
    if (event.SuppressSending === false) return { kind: 'reactivate', email }
    const why = text(event.SuppressionReason)
    if (why === 'SpamComplaint') return { kind: 'suppress', email, reason: 'spam_complaint', detail: why }
    if (why === 'HardBounce') return { kind: 'suppress', email, reason: 'bounced', detail: why }
    // switched off by hand in Postmark: Postmark refuses it anyway (T-217); nothing of ours to say
    return { kind: 'ignore', why: 'switched off by hand' }
  }
  return { kind: 'ignore', why: 'not a bounce or a complaint' }
}

/** The one line the business sees on the quote. Plain words. */
export function undeliveredLine(address: string, reason: SuppressionReason): string {
  return reason === 'spam_complaint'
    ? `Emails to ${address} are not sent any more: the customer marked one of our emails as spam. Reach them another way.`
    : `Emails to ${address} are not delivered: it bounced. Check the address with the customer, or reach them another way.`
}

/**
 * Is this address suppressed? `read` is the app's own one-row read (null when there is no row). Held
 * to `ms`: a read that fails or is slow answers null, and the email goes as before. Never throws.
 */
export async function suppressedReason(
  address: string | null | undefined,
  read: (key: string) => Promise<SuppressionReason | null>,
  ms: number = SUPPRESSION_CHECK_MS
): Promise<SuppressionReason | null> {
  const key = suppressionKey(address)
  if (!key) return null
  // the runtime's own timer and console (this package is built without a DOM or Node library)
  const host = globalThis as unknown as Timers
  let timer: unknown
  try {
    return await Promise.race([
      read(key).catch((error: unknown) => {
        host.console.warn(`[Email] the suppression list could not be read (${error instanceof Error ? error.name : 'unknown error'}); the email goes as before`)
        return null
      }),
      new Promise<null>((resolve) => {
        timer = host.setTimeout(() => resolve(null), ms)
      }),
    ])
  } finally {
    if (timer !== undefined) host.clearTimeout(timer)
  }
}

interface Timers {
  setTimeout(run: () => void, ms: number): unknown
  clearTimeout(timer: unknown): void
  console: { warn(...line: unknown[]): void }
}

/** A stored reason, or null for anything else */
export const suppressionReasonOf = (value: unknown): SuppressionReason | null => (value === 'bounced' || value === 'spam_complaint' ? value : null)
