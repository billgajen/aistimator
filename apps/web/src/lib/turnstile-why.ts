/**
 * T-218b: why a page had no human-check token to send. A fixed list, so what a page says about it
 * can be logged as it is (a word from this list, never the page's own text).
 *
 * Pure: the page's hook (components/embed/useTurnstile.ts) and the server both read it.
 */
export const NO_TOKEN_REASONS = [
  /** this site has no check (no key) */
  'not-set-up',
  /** the page had nowhere to draw the check: its element was not on the page */
  'no-container',
  /** Cloudflare's script did not load (blocked, offline, or slower than the page waits) */
  'no-script',
  /** the script loaded and gave no answer in time */
  'timeout',
  /** Cloudflare's own answer: the visitor failed its challenge */
  'challenge-failed',
  /** anything else that is not the visitor's doing (a setting, the browser, Cloudflare itself) */
  'error',
] as const

export type NoTokenReason = (typeof NO_TOKEN_REASONS)[number]

export const noTokenReasonOf = (value: unknown): NoTokenReason | null => (NO_TOKEN_REASONS as readonly unknown[]).includes(value) ? (value as NoTokenReason) : null

/**
 * Cloudflare's error codes that mean "this visitor failed the challenge" (its 300 and 600 families).
 * Every other code is about a setting, the browser, the network or Cloudflare itself.
 */
export const cloudflareSaidNo = (code: unknown): boolean => /^(300|600)\d{3}$/.test(String(code ?? ''))

/** One more try is worth making unless Cloudflare itself said no, or there is no check at all */
export const worthAnotherTry = (why: NoTokenReason | null): boolean => why !== null && why !== 'not-set-up' && why !== 'challenge-failed'
