/**
 * T-221: comparing a secret someone sent with the one we hold, in the same time whatever they
 * sent. A plain `===` stops at the first character that differs, and how long it took says how
 * much of a guess was right. Both sides are hashed first, so the two are always the same length
 * (the comparison needs that) and the secret's own length is not given away either.
 */
import { createHash, timingSafeEqual } from 'node:crypto'

const digest = (value: string): Buffer => createHash('sha256').update(value, 'utf8').digest()

export function sameSecret(given: string | null | undefined, held: string | null | undefined): boolean {
  if (typeof given !== 'string' || typeof held !== 'string' || !held) return false
  return timingSafeEqual(digest(given), digest(held))
}
