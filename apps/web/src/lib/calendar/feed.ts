/**
 * T-213: a business's private calendar feed. An address with a long random secret that its own
 * calendar app (Google, Apple, Outlook) reads; it lists that business's booked and blocked time
 * and nothing else.
 *
 * Only the secret's hash is stored, so the address is shown once, when it is made. "Make a new
 * address" replaces the hash: the old address stops working at once. The secret is never logged.
 */
import { createHash, randomBytes } from 'crypto'

export const FEED_PATH = '/api/public/calendar'

/** A new secret (43 characters, 256 bits) and the hash to store */
export function newFeedSecret(): { secret: string; hash: string } {
  const secret = randomBytes(32).toString('base64url')
  return { secret, hash: hashFeedSecret(secret) }
}

export function hashFeedSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex')
}

/** The secret in a feed address's last part ("<secret>.ics"); null when it is not one */
export function feedSecretFrom(part: string): string | null {
  const secret = part.replace(/\.ics$/i, '')
  return /^[A-Za-z0-9_-]{43}$/.test(secret) ? secret : null
}

export function feedAddress(appUrl: string, secret: string): string {
  return `${appUrl.replace(/\/+$/, '')}${FEED_PATH}/${secret}.ics`
}
