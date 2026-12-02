/**
 * T-224 (B4): the turns the referee's model is not asked about.
 *
 * The referee read every caller turn with a model, "yes" and "three" included. A turn is now
 * answered WITHOUT the model only when it is all of these, and the model is asked about every
 * other turn exactly as before (its prompt is not changed by a word):
 *
 *   1. nothing has been counted against the call: no abusive turn and no off-topic turn so far.
 *      After a warning or a steer, every turn is read by the model.
 *   2. it is an ANSWER TO A QUESTION OF HERS: the last thing she said ends with a question, and
 *      not the one that asks whether the caller is finished ("Is there anything else?"). This is
 *      the referee's own rule for "something is open" (turn-rules.ts `somethingOpen`), and the
 *      referee's prompt says of exactly this case that the turn is never a goodbye.
 *   3. it is short: `refereeSkipMaxWords` words or fewer, and it has words.
 *   4. it was heard in the call's own language (the page did not mark it as another).
 *   5. it holds no link, and nothing but letters, figures and plain punctuation.
 *   6. it is no goodbye by either of the referee's own two lists (the caller's `clearGoodbye`,
 *      and the phrases of a spoken goodbye in referee.ts), and no request to say it again.
 *   7. EVERY word of it is plainly harmless: "yes" or "no" (the words her tools take for them), a
 *      number in figures or words, a day or a month, one of the small joining words, one of the
 *      plain words listed in guard-config.ts, or a word of the question she has just asked (the
 *      caller picking one of the things she offered).
 *
 * Rule 7 lets words IN rather than keeping bad words out: there is no list of swear words here to
 * be incomplete. A turn with one word that is not known to be harmless goes to the model. So
 * abuse, a link, a new subject or a goodbye can never be made of the words this passes.
 *
 * A skipped turn is given the label `on_topic` and goes through the SAME rules (`refereeStep`) as
 * a model's label would: under rule 1 that leaves the call's counts as they were, does nothing, and
 * hands back the same ticket, which is exactly what a model's "on_topic" leaves.
 *
 * Pure. English, as the call is.
 */
import { VOICE_GUARD, type GuardConfig } from './guard-config'
import { GOODBYE_PHRASES, type RefereeState, type RefereeTurn } from './referee'
import type { RefereeAnswer } from './referee-model'
import { wordsToNumber } from './spoken'
import { YES_NO_WORDS } from './tools'
import { ANYTHING_ELSE, ASKED_AGAIN, SMALL_WORDS, clearGoodbye, hasWords, somethingOpen } from './turn-rules'

/** The names of the days and the months, long and short, as the calendar's own formatter gives them: none is typed here */
const CALENDAR_WORDS: ReadonlySet<string> = (() => {
  const words = new Set<string>()
  const add = (options: Intl.DateTimeFormatOptions, dates: Date[]) => {
    const format = new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' })
    for (const date of dates) words.add(format.format(date).toLowerCase().replace(/[^a-z]/g, ''))
  }
  const days = Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(2024, 0, 1 + i)))
  const months = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2024, i, 1)))
  add({ weekday: 'long' }, days)
  add({ weekday: 'short' }, days)
  add({ month: 'long' }, months)
  add({ month: 'short' }, months)
  return words
})()

/** A link, or something written like one */
const LINK = /https?:|www\.|:\/\/|\b[a-z0-9-]+\.(com|net|org|io|co|uk|us|ca|au|app|dev|info|biz|me|ly|gg|tv|xyz|site|online|link)\b|@/i
/** Letters, figures, spaces and the punctuation of plain speech. Anything else is not a plain answer. */
const PLAIN_TEXT = /^[\p{L}\p{N}\s.,!?'’-]+$/u
const FIGURE = /^\d[\d.,]*$/

const trimmed = (word: string) => word.replace(/^[.,!?'’-]+|[.,!?'’-]+$/g, '')
/** The words of a line, lower case, a hyphened word as its parts ("twenty-five") */
const wordsOf = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/\s+/)
    .map(trimmed)
    .filter(Boolean)
    .flatMap((word) => (FIGURE.test(word) ? [word] : word.split('-').filter(Boolean)))

const isNumber = (word: string): boolean => FIGURE.test(word) || wordsToNumber([word]) !== null

/** Is this word plainly harmless in an answer to `asked` (the words of her question)? */
function plainWord(word: string, asked: ReadonlySet<string>, cfg: GuardConfig): boolean {
  return YES_NO_WORDS.has(word) || isNumber(word) || CALENDAR_WORDS.has(word) || SMALL_WORDS.has(word) || cfg.refereePlainWords.includes(word) || asked.has(word)
}

export interface SkipContext {
  /** The engine heard the turn as another language than the call's */
  foreign?: boolean
}

/** May the referee's model be left unasked about this turn? Pure. See the rules at the top of this file. */
export function skipsReferee(turn: string, earlier: readonly RefereeTurn[], state: RefereeState, ctx: SkipContext = {}, cfg: GuardConfig = VOICE_GUARD): boolean {
  // 1. nothing counted against the call
  if (state.abusive !== 0 || state.offTopic !== 0) return false
  // 4. the call's own language
  if (ctx.foreign) return false
  // 2. an answer to a question of hers that is still open
  const hers = [...earlier].reverse().find((line) => line.who === 'her' && hasWords(line.text))
  if (!hers || !somethingOpen(earlier, false) || ANYTHING_ELSE.test(hers.text)) return false
  // 3. short
  const said = turn.trim()
  if (!said || !hasWords(said) || said.split(/\s+/).length > cfg.refereeSkipMaxWords) return false
  // 5. no link, plain text
  if (LINK.test(said) || !PLAIN_TEXT.test(said)) return false
  // 6. no goodbye, and no "say that again"
  if (clearGoodbye(said) || GOODBYE_PHRASES.test(said) || ASKED_AGAIN.test(said)) return false
  // 7. every word plainly harmless
  const words = wordsOf(said)
  if (words.length === 0) return false
  const asked = new Set(wordsOf(hers.text).filter((word) => word.length >= 3))
  return words.every((word) => plainWord(word, asked, cfg))
}

/** What stands in for the model's answer on a skipped turn: its "on topic", which cost nothing */
export const SKIPPED_ANSWER: RefereeAnswer = { label: 'on_topic', ms: 0, tokensIn: 0, tokensOut: 0, usd: 0 }
