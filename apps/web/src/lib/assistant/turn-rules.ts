/**
 * T-215: small rules about the turns of a call, found in the first live calls. Each is pure, and
 * the page and the server both use them, so what is shown, what is saved and what a check proves
 * are the same thing. No browser API, no server import. Nothing about any trade.
 *
 *   spokenText       her words as they are kept: never a marker of silence, never bare dots
 *   silenceDue       when she is asked whether the caller is still there
 *   repeatedQuestion a question of hers that she has already asked
 *   clearGoodbye     the caller's own words are a goodbye
 *   somethingOpen    the conversation has something open, so nothing is a goodbye yet
 *   sameLanguage     a piece of the caller's speech was heard in the call's own language
 */

// ---------- 6. no blank or marker turns ----------

/**
 * The engine may decline to answer a sound that was not meant for her. That comes back as text
 * that is not speech. Seen so far: three dots; "<!-- Silence -->"; "<no speech>{pause}". Its form
 * changes from call to call, so the rule is about the whole family, not a list: speech has no
 * angle brackets, no braces and no square brackets, so anything written inside them is a marker,
 * and so is one still arriving (its pieces come one at a time). None of it is ever spoken, saved
 * or shown.
 */
// T-220: and a fenced block (three backticks, with whatever is inside): on a real call she once wrote a tool's
// arguments into her speech as a block of code. Code is never speech.
const MARKERS = /```[\s\S]*?(```|$)|<!--[\s\S]*?(-->|$)|<[^<>]*(>|$)|\{[^{}]*(\}|$)|\[[^[\]]*(\]|$)/g
/** A whole line that only describes silence, written in round brackets, stars or bare: "(pause)", "*no response*", "silence" */
const STAGE_DIRECTION = /^[\s(*_-]*(silence|silent|pause|pausing|no speech|no response|no reply|no answer|nothing|inaudible|noise|waiting)[\s)*_.!-]*$/i

/** Her words, without anything that is not speech. May be empty. */
export function spokenText(raw: string): string {
  const text = raw.replace(MARKERS, ' ').replace(/[ \t]{2,}/g, ' ')
  if (!hasWords(text) || STAGE_DIRECTION.test(text)) return ''
  return text.replace(/^\s+/, '')
}

/**
 * T-220: the caller's words as they are kept and shown. The engine's speech recognition sometimes
 * writes a punctuation mark as a word in braces ("yes{comma} two bedrooms{period}", seen on a real
 * call on 29 Nov 2026). A mark it names becomes the mark; anything else in braces is not speech and
 * goes. Nothing else of what the caller said is touched.
 */
const SPOKEN_MARKS: Record<string, string> = { comma: ',', period: '.', 'full stop': '.', fullstop: '.', dot: '.', 'question mark': '?', questionmark: '?', 'exclamation mark': '!', 'exclamation point': '!', exclamationmark: '!', colon: ':', semicolon: ';', dash: ' - ', hyphen: '-' }
export function heardText(raw: string): string {
  return raw
    .replace(/\{([^{}]*)(\}|$)/g, (_all, name: string) => SPOKEN_MARKS[name.trim().toLowerCase().replace(/[_-]+/g, ' ')] ?? ' ')
    .replace(/\s+([,.?!:;])/g, '$1')
    // (a mark between two figures is part of a number: "12.5", "3,575")
    .replace(/([,.?!:;])(?=[^\s,.?!:;'")\]\d])/g, '$1 ')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

/** Does the text hold a word or a figure? Dots, dashes and spaces are not a turn of the call. */
export function hasWords(text: string): boolean {
  return /[\p{L}\p{N}]/u.test(text)
}

// ---------- 7. the silence check-in ----------

export interface SilenceState {
  /** Now, and every instant below, on one clock (milliseconds) */
  now: number
  /** When the call began */
  startedAt: number
  /** The caller's last sound, as the page heard it; null when there has been none */
  lastVoiceAt: number | null
  /** The caller's last transcribed word */
  lastWordAt: number
  /** When her last turn began, and when her voice last stopped being heard */
  lastTurnAt: number
  herStoppedAt: number
  /** When her last tool answered */
  toolEndedAt: number
  /** She is being heard now */
  herPlaying: boolean
  /** Tools of hers still running */
  waiting: number
  /** The caller muted their microphone on purpose */
  muted: boolean
}

/**
 * Is it time to ask whether the caller is still there? Only after `askAfterMs` of real silence
 * counted from the END of what she last said: never while she is speaking, never while one of her
 * tools is running, never while the caller is muted, and any sound or word of the caller's starts
 * the count again.
 */
export function silenceDue(s: SilenceState, askAfterMs: number): boolean {
  if (s.muted || s.herPlaying || s.waiting > 0) return false
  const since = Math.max(s.lastVoiceAt ?? s.startedAt, s.lastWordAt, s.lastTurnAt, s.herStoppedAt, s.toolEndedAt)
  return s.now - since >= askAfterMs
}

// ---------- 8. no repeats ----------

const keyOf = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim()
const sentencesOf = (text: string) => text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean)
/** Words that carry a question's meaning: the small joining words are left out, so a reworded repeat is still a repeat */
const SMALL = new Set(['a', 'an', 'the', 'to', 'of', 'for', 'and', 'or', 'do', 'does', 'did', 'is', 'are', 'be', 'would', 'could', 'can', 'will', 'you', 'your', 'us', 'we', 'our', 'me', 'i', 'it', 'that', 'this', 'so', 'please', 'by', 'in', 'on', 'at', 'with', 'just', 'let', 'know'])
/** T-224: the same small joining words, for the referee's short-turn rule (referee-skip.ts) */
export const SMALL_WORDS: ReadonlySet<string> = SMALL
const meaningOf = (question: string) => new Set(keyOf(question).split(' ').filter((w) => w && !SMALL.has(w)))

/** Her questions in a piece of what she said */
export function questionsIn(text: string): string[] {
  return sentencesOf(text).filter((s) => /\?\s*$/.test(s) && keyOf(s).split(' ').length >= 3)
}

/** How alike two questions are, from 0 to 1, by the words that carry their meaning */
export function alike(a: string, b: string): number {
  const one = meaningOf(a)
  const two = meaningOf(b)
  if (one.size === 0 || two.size === 0) return keyOf(a) === keyOf(b) ? 1 : 0
  let shared = 0
  for (const word of one) if (two.has(word)) shared += 1
  return shared / Math.min(one.size, two.size)
}

/** With nothing from the caller in between, a question this alike is the one she has just asked, reworded or not */
export const REPEAT_ALIKE = 0.5
/** With an answer from the caller in between, only the same words again are a repeat */
export const SAME_WORDS = 0.9

/** Did the caller say something? One stray letter or a noise on the line is not an answer. */
const realWords = (text: string) => keyOf(text).replace(/\s/g, '').length >= 2

/**
 * A question in what she has just said that she had already asked. `earlier` is the call so far
 * (oldest first) without her latest line. Null when she repeated nothing.
 *
 *   - Nothing real from the caller since she asked (a blank turn, a noise): asking it again, in the
 *     same words or others, is a repeat. She should have waited.
 *   - The caller said something in between: asking again in other words is fair (they did not
 *     answer); only the same words again are a repeat.
 *   - The caller asked her to say it again ("sorry?", "say that again"): never a repeat.
 */
export function repeatedQuestion(earlier: ReadonlyArray<{ who: 'caller' | 'her'; text: string }>, latest: string, callerAsked = false): string | null {
  if (callerAsked) return null
  const lastHers = earlier.map((line) => line.who).lastIndexOf('her')
  if (lastHers < 0) return null
  const answered = earlier.slice(lastHers + 1).some((line) => line.who === 'caller' && realWords(line.text))
  const asked = earlier.filter((line) => line.who === 'her').slice(-6).flatMap((line) => questionsIn(line.text))
  const justAsked = questionsIn(earlier[lastHers]!.text)
  for (const question of questionsIn(latest)) {
    if (!answered && justAsked.some((before) => alike(before, question) >= REPEAT_ALIKE)) return question
    if (asked.some((before) => alike(before, question) >= SAME_WORDS)) return question
  }
  return null
}

/** The caller asking her to say it again: then a repeat is an answer, not a fault */
export const ASKED_AGAIN = /\b(sorry|pardon|say (that|it) again|repeat (that|it)|come again|didn'?t (catch|hear|get) (that|you)|what was that|can you repeat|could you repeat|one more time)\b|^\s*(what|huh|eh)\s*\??\s*$/i

// ---------- 4. a goodbye, and what keeps a call open ----------

/**
 * The caller's own words are a goodbye: a plain word of leaving, or plainly saying they are done.
 * English, like the call (rule 5). A phrase in another language, or a word that only sounds like
 * leaving, is not clear and ends nothing.
 */
const GOODBYE_WORDS =
  /\b(good ?bye|bye(-| )bye|bye for now|bye now|bye|see you( later| soon)?|talk (to you )?(soon|later)|speak (to you )?(soon|later)|take care|have a (great|good|nice|lovely|wonderful) (day|evening|afternoon|night|weekend|one)|that'?s (all|everything|it for (now|today))|that is (all|everything)|that will be all|that'?ll be all|nothing else|no,? (that'?s|that is) (all|everything|it)|i'?m (all )?(done|finished|set)|we'?re (all )?(done|finished|set)|all done|i have (all|everything) i need|i'?ve got (all|everything|what) i need(ed)?|got what i need(ed)?)\b/i

/** Words that may follow a goodbye and ask for nothing ("bye, thanks a lot", "bye then, take care") */
const AFTER_GOODBYE = /\b(thanks?( (you|a lot|very much|so much))?|thank you( (very|so) much)?|cheers|ta|then|now|again|for (now|today|everything|that|your help)|mate|love|all|bye|good ?bye|see you( later| soon)?|take care|have a (great|good|nice|lovely|wonderful) (day|evening|afternoon|night|weekend|one)|ok(ay)?|right|lovely|great|brilliant|perfect|oh|so|and)\b/gi

/**
 * T-234: a goodbye that a request follows is not a goodbye ("Bye. Send me an email."): the caller is
 * still asking for something. Only words of thanks and leaving may come after it.
 */
export function clearGoodbye(turn: string): boolean {
  const all = [...turn.matchAll(new RegExp(GOODBYE_WORDS.source, 'gi'))]
  const last = all[all.length - 1]
  if (!last) return false
  const after = turn.slice((last.index ?? 0) + last[0].length).replace(AFTER_GOODBYE, ' ')
  return after.replace(/[^a-z0-9' ]/gi, ' ').trim().split(/\s+/).filter(Boolean).length < 2
}

/**
 * T-234: her line stops part way ("To email you the estimate,"): it ends on a comma, a dash or a word
 * with no full stop, question or exclamation mark. Her turn is not finished, so the call is not ended on it.
 */
/** T-234: what she is told when she asked to end the call on a line that stopped part way */
export const CUT_OFF_NOTE = 'You stopped part way through a sentence. Finish what you were saying. The call has not ended.'

export function endsCutOff(text: string): boolean {
  const said = text.trim()
  return hasWords(said) && !/[.!?…]["'”’)]*$/.test(said)
}

/** Her own question that asks only whether the caller is finished: answering it with a goodbye is a goodbye */
export const ANYTHING_ELSE = /\b(anything|something) else\b|\belse (i|we) can\b|\b(is|was) that (all|everything)\b|\ball for (today|now)\b|\bstill there\b/i

/**
 * Is something open in the conversation? Then nothing the caller says is taken as a goodbye yet:
 *   - one of her tools is running (a price or a booking is in progress);
 *   - she has just asked the caller something and it is not answered. Her question whether there
 *     is anything else is the one exception: "no, that's all" answers it.
 * `earlier` is what came before the caller's turn, oldest first.
 */
export function somethingOpen(earlier: ReadonlyArray<{ who: 'caller' | 'her'; text: string }>, busy = false): boolean {
  if (busy) return true
  const hers = [...earlier].reverse().find((line) => line.who === 'her' && hasWords(line.text))
  if (!hers) return false
  // T-234: a line of hers that stopped part way is an unfinished turn
  if (endsCutOff(hers.text)) return true
  const sentences = sentencesOf(hers.text)
  const last = sentences[sentences.length - 1] ?? ''
  return /\?\s*$/.test(last) && !ANYTHING_ELSE.test(last)
}

// ---------- 5. the call's language ----------

/** The language part of a tag: "en" of "en-US" */
const baseOf = (tag: string) => tag.trim().toLowerCase().split(/[-_]/)[0] ?? ''

/**
 * Was this piece of the caller's speech heard in the call's own language? The engine may say
 * which language it took a piece to be; when it does not, the piece is taken as the call's own.
 */
export function sameLanguage(heardAs: string | null | undefined, expected: string): boolean {
  if (!heardAs) return true
  return baseOf(heardAs) === baseOf(expected)
}
