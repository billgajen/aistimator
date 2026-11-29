/**
 * T-211: the bot check before a call. The check itself is the site's own (lib/turnstile.ts).
 *
 * A request form lets a request through when the check could not be run (AD-060): a lost request
 * costs a business a customer. A call is different: it costs money by the minute from its first
 * second, so **a call does not start without a passed check**. Where the check is not set up at
 * all (no keys: a local machine, the checks) there is no check to pass, and the call starts.
 *
 * Pure.
 */
import type { TurnstileVerification } from '@/lib/turnstile'
// a relative path: the check scripts read this file too, and they know nothing of the app's own '@/' paths
import { noTokenReasonOf } from '../turnstile-why'

export type HumanCheck = 'passed' | 'not_set_up' | 'failed' | 'not_run'

export function humanCheckOf(verification: TurnstileVerification): HumanCheck {
  if (!verification.ok) return 'failed'
  if (verification.unchecked === undefined) return 'passed'
  // 'off': the site has no check. Anything else: the check exists and did not give a yes (no token, no answer).
  return verification.unchecked === 'off' ? 'not_set_up' : 'not_run'
}

export const mayStartCall = (check: HumanCheck): boolean => check === 'passed' || check === 'not_set_up'

/** How long the check is given to answer before a call: it has to say yes, so it is given longer than a form gives it */
export const HUMAN_CHECK_TIMEOUT_MS = 3_000

export const HUMAN_CHECK_MESSAGE = 'We could not confirm you are a person, so the call was not started. Please try again.'

/**
 * T-218b: what a visitor is told when the check could not be run at all (its script did not load, it
 * gave no answer, Cloudflare could not be reached). Nobody failed anything, so nothing here says so.
 */
export const CHECK_NOT_RUN_MESSAGE = 'The call could not be started just now. Please try again, or ask for a call back.'

/**
 * T-218b: Cloudflare sometimes asks a visitor to tick a box. The box is drawn under the call's card and says
 * little, so the page says what to do, in words: before Start is pressed, and while a press is waiting on it.
 */
export const CHECK_ASK_MESSAGE = {
  before: 'Please tick the box below to confirm you are a person, then start the call.',
  starting: 'One more step: tick the box below to confirm you are a person. Your call starts as soon as you do.',
} as const

/** The two refusals, told apart: the page may say "we could not confirm you are a person" only for Cloudflare's own no */
export const refusalCodeOf = (check: HumanCheck): 'HUMAN_CHECK' | 'HUMAN_CHECK_NOT_RUN' => (check === 'failed' ? 'HUMAN_CHECK' : 'HUMAN_CHECK_NOT_RUN')

/**
 * T-218b: one line for the log when the check refuses a call, saying which of the three it was.
 * Names only: no address, no token, nothing a visitor typed. What the page says of its own missing
 * token is logged only as a word from the fixed list (lib/turnstile-why.ts).
 */
export function refusalLogLine(verification: TurnstileVerification, where: string, pageNote: unknown): string {
  const why = !verification.ok
    ? 'Cloudflare said no'
    : verification.unchecked === 'no-token'
      ? 'no token'
      : verification.unchecked === 'no-answer'
        ? 'Cloudflare unreachable'
        : 'Cloudflare gave no clear answer'
  const note = verification.unchecked === 'no-token' ? noTokenReasonOf(pageNote) : null
  const place = /^[a-z_]{1,24}$/.test(where) ? where : 'unknown'
  return `[Assistant] the human check refused a call: ${why} (placed on: ${place}${note ? `; the page said: ${note}` : ''})`
}
