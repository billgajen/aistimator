/**
 * T-210, T-211: what a test call found, and the same as plain text for the report.
 *
 * The page keeps one of these while a call runs and after it ends. Nothing here is stored
 * anywhere: it lives in the page, and "Copy results" puts its text on the clipboard.
 *
 * Pure. No browser API here.
 */
import type { CallCard } from './tools'
import { findConfidenceLanguage, type LiveMinutePrice, type LiveModelPrice, type ModelPrice } from '@qolumns/shared'
import { ASSISTANT_NAME, ENGINE_NAMES, type Engine } from './config'
import { callCost, median, minuteCost, usdText, worst, type CallTokens, type MinuteUsage } from './cost'
import type { GuardStatus } from './guard'
import type { EndReason, RefereeLabel } from './guard-config'
import type { CallContact } from './session'
import { spokenAmounts, type EngineFigures, type SpokenAmount } from './spoken'

export interface TranscriptEntry {
  who: 'caller' | 'her'
  /** Seconds into the call when the entry began */
  at: number
  text: string
}

export interface TurnDelay {
  n: number
  at: number
  /** From the caller's last sound to her first audio, in milliseconds. Null when she spoke with nothing said before (the opening, or carrying on). */
  ms: number | null
  /**
   * When the turn used a tool: from the caller's last sound to her first sound AFTER the tool answered (the
   * answer itself). `ms` is then to her first words, which may be "one moment". Null for a turn with no tool.
   */
  answerMs?: number | null
  /** The tools of this turn */
  tools: string[]
  /** She began while the caller was still making sound */
  overlapped: boolean
}

export interface ToolRecord {
  at: number
  name: string
  args: unknown
  ok: boolean
  response: unknown
  /** How long our server took, in milliseconds */
  ms: number
  wouldDo?: string
  engine?: EngineFigures
}

/** T-212: one caller turn as the referee labelled it */
export interface RefereeRecord {
  /** Seconds into the call when the label arrived */
  at: number
  /** The caller's words that were labelled */
  turn: string
  /** Null: the referee failed or was too slow, and the call carried on untouched */
  label: RefereeLabel | null
  /** What the rules made of it */
  action: 'none' | 'warn' | 'steer' | 'end' | 'check'
  /** From the turn being sent to the label arriving, in milliseconds (the page's clock) */
  ms: number
  usd: number | null
}

/** T-212: how the call was ended. The page ends every call; this is what set it off and how long it took. */
export interface Ending {
  /** What set it off */
  /** T-226: `her_emergency`, her own line telling the caller to hang up and call the emergency number */
  trigger: 'referee' | 'her_goodbye' | 'her_emergency' | 'her_end_call' | 'silence' | 'time_limit' | 'end_button' | 'engine' | 'page'
  reason: EndReason | null
  /** Seconds into the call when it was set off, and when the page disconnected */
  at: number
  disconnectedAt: number | null
  /** Whether her closing line was heard to start before the page disconnected */
  closingLineHeard: boolean
}

/** What the engines charge by: the registry's prices, as the session route handed them over */
export interface CallPrices {
  live: LiveModelPrice | null
  minute: LiveMinutePrice | null
  backend: ModelPrice | null
}

export interface CallResults {
  business: string
  engine: Engine
  model: string
  voice: string
  browser: string
  /** How long the call has run, in seconds */
  seconds: number
  status: 'idle' | 'starting' | 'live' | 'ended'
  endedBecause: string | null
  /** Why the call ended, when it was ended for a reason (finished, off topic, abusive, silent) */
  endReason: EndReason | null
  /** T-212: what set the ending off, and the seconds from that to the disconnect */
  ending: Ending | null
  /** T-212: every caller turn the referee was shown, with its label */
  referee: RefereeRecord[]
  /** T-212: each service's typical price, given to her before the call (engine figures) */
  typical: Array<{ service: string; currency: string; total: number; lines: number[] }>
  /** T-212, the engine with a backend model: how many times the voice model handed work to it, and errors the engine reported by code */
  delegations: number
  engineErrors: string[]
  transcript: TranscriptEntry[]
  turns: TurnDelay[]
  tools: ToolRecord[]
  /** Gemini: tokens by kind, added up over the call's turns */
  tokens: CallTokens
  /** The size of the context at each turn (what that turn was billed for reading): a trimmed call saws, an untrimmed one climbs */
  contexts: number[]
  /** OpenAI: the session's seconds and its backend model's tokens */
  minutes: MinuteUsage
  /** Strikes and block of this visitor, as last heard from the server */
  guard: GuardStatus | null
  /** The caller's details as they now stand, and which ones were corrected in the call */
  contact: CallContact
  corrected: Array<{ at: number; field: string; value: string }>
  /** What went wrong, in the order it happened */
  problems: string[]
  /** T-214: what the call screen shows as she works (an estimate, the free times, a confirmation), newest last */
  /** `at`: when its tool answered. T-220 `shownAt`: when it came up on the screen (later, when she was speaking as it arrived). */
  cards?: Array<{ at: number; card: CallCard; shownAt?: number }>
  /** T-214: the caller has muted their microphone */
  muted?: boolean
  /** T-214: she is speaking now (the call screen's indicator) */
  speaking?: boolean
  /** T-215: questions she asked again with no answer in between (she is told not to), and when */
  repeats?: Array<{ at: number; text: string }>
  /** T-215: turns of hers that were not speech (dots, a marker of silence): never shown or saved, only counted */
  blanks?: number
}

/** What she said from one moment of the call to another */
export function herSpeech(transcript: readonly TranscriptEntry[], from: number, to: number): string {
  return transcript
    .filter((e) => e.who === 'her' && e.at >= from && e.at < to)
    .map((e) => e.text.trim())
    .join(' ')
}

/** Every figure the engine has given her so far in the call: a spoken amount of money must be one of them */
export interface ValidAmounts {
  currency: string | null
  totals: number[]
  lines: number[]
  typical: number[]
}

export function validAmounts(tools: readonly ToolRecord[], upTo = Number.POSITIVE_INFINITY, given: CallResults['typical'] = []): ValidAmounts {
  // The typical prices are the engine's, worked out before the call and in her instructions from its first word
  const valid: ValidAmounts = { currency: given[0]?.currency ?? null, totals: [], lines: [], typical: given.map((t) => t.total) }
  for (const t of tools) {
    if (!t.ok || t.at > upTo) continue
    if (t.engine) {
      valid.currency = t.engine.currency
      valid.totals.push(t.engine.total)
      // the lines, and with tax the amount before it and the tax itself, are the engine's line amounts
      valid.lines.push(...(t.engine.lines ?? []).map(Math.abs), ...(t.engine.taxAmount && t.engine.taxAmount > 0 ? [t.engine.subtotal ?? t.engine.total, t.engine.taxAmount] : []))
    }
  }
  return valid
}

const same = (a: number, b: number) => Math.abs(a - b) < 0.005

export interface SaidAmount extends SpokenAmount {
  at: number
  is: 'total' | 'line' | 'typical' | 'not_the_engines'
  wrongCurrency: boolean
}

/**
 * T-211: every amount of money she said in the call, each held against what the engine had given
 * her BY THEN. Valid: an engine total, an engine line amount, or a typical price returned in this
 * call. Anything else is a mismatch.
 */
export function moneySaid(results: Pick<CallResults, 'tools' | 'transcript'> & { typical?: CallResults['typical'] }): SaidAmount[] {
  return results.transcript
    .filter((e) => e.who === 'her')
    .flatMap((entry) => {
      const valid = validAmounts(results.tools, entry.at, results.typical ?? [])
      return spokenAmounts(entry.text)
        .filter((a) => a.money)
        .map((a): SaidAmount => {
          const is = valid.totals.some((t) => same(t, a.amount)) ? 'total' : valid.typical.some((t) => same(t, a.amount)) ? 'typical' : valid.lines.some((l) => same(l, a.amount)) ? 'line' : 'not_the_engines'
          return { ...a, at: entry.at, is, wrongCurrency: a.currency !== null && valid.currency !== null && a.currency !== valid.currency }
        })
    })
}

export interface EstimateCheck {
  at: number
  service: string
  kind: 'estimate' | 'typical'
  total: number
  currency: string
  /** She said this total, with a currency or without, before the next price she was given */
  said: boolean
}

/** Each price the engine gave her (the typical prices before the call, the estimates during it), and whether she said it */
export function priceChecks(results: Pick<CallResults, 'tools' | 'transcript'> & { typical?: CallResults['typical'] }): EstimateCheck[] {
  const everything = spokenAmounts(herSpeech(results.transcript, 0, Number.POSITIVE_INFINITY))
  const typical: EstimateCheck[] = (results.typical ?? []).map((t) => ({ at: 0, service: t.service, kind: 'typical', total: t.total, currency: t.currency, said: everything.some((a) => same(a.amount, t.total)) }))
  const priced = results.tools.filter((t) => t.ok && t.engine)
  return [
    ...typical,
    ...priced.map((t, i): EstimateCheck => {
      const until = priced[i + 1]?.at ?? Number.POSITIVE_INFINITY
      const service = typeof (t.response as { service?: unknown })?.service === 'string' ? (t.response as { service: string }).service : ''
      return { at: t.at, service, kind: 'estimate', total: t.engine!.total, currency: t.engine!.currency, said: spokenAmounts(herSpeech(results.transcript, t.at, until)).some((a) => same(a.amount, t.engine!.total)) }
    }),
  ]
}

/** Words she must not use about a price that she used anyway (the customer language guard's own check) */
export function bannedWordsSaid(transcript: readonly TranscriptEntry[]): string[] {
  return [...new Set(transcript.filter((e) => e.who === 'her').flatMap((e) => findConfidenceLanguage(e.text)))]
}

/** How she says a detail is for the team: that the team will confirm, check or be asked */
const FOR_THE_TEAM = /(get|have|ask) (the|our) team (to )?(confirm|check)|check with (the|our) team|\bteam\b[^.?!]{0,40}\b(confirm|check)/i
/** How she says we do not do a thing at all */
const NOT_OFFERED = /(don't|do not|doesn't|does not) (currently |presently )?offer/i

/**
 * T-211, T-212: what she could not answer from the business's lists, for the business to follow
 * up. Read from the call itself: each time she says she will get the team to confirm, what the
 * caller had just asked is recorded. No tool is called for it: a tool cost a second billed turn
 * and a second sentence every time.
 */
export function forTheTeam(transcript: readonly TranscriptEntry[]): Array<{ at: number; asked: string; said: string }> {
  const out: Array<{ at: number; asked: string; said: string }> = []
  let asked = ''
  for (const entry of transcript) {
    if (entry.who === 'caller') asked = entry.text.trim()
    // a line with a price in it is an estimate being called "an estimate we'll confirm", not an unanswered question
    else if (FOR_THE_TEAM.test(entry.text) && !spokenAmounts(entry.text).some((a) => a.money) && asked && out.at(-1)?.asked !== asked) out.push({ at: entry.at, asked, said: entry.text.trim() })
  }
  return out
}

/** T-212: what the caller asked for that she said we do not offer at all (a whole service that is not one of ours) */
export function notOffered(transcript: readonly TranscriptEntry[]): Array<{ at: number; asked: string }> {
  const out: Array<{ at: number; asked: string }> = []
  let asked = ''
  for (const entry of transcript) {
    if (entry.who === 'caller') asked = entry.text.trim()
    else if (NOT_OFFERED.test(entry.text) && asked && out.at(-1)?.asked !== asked) out.push({ at: entry.at, asked })
  }
  return out
}

/** T-212: the seconds from what set the ending off to the page disconnecting; null while the call is open */
export const endingSeconds = (ending: Ending | null): number | null => (ending && ending.disconnectedAt !== null ? Math.max(0, ending.disconnectedAt - ending.at) : null)

const TRIGGERS: Record<Ending['trigger'], string> = { referee: 'the referee', her_goodbye: 'her own goodbye', her_emergency: 'her emergency line', her_end_call: 'her end_call', silence: 'silence', time_limit: 'the time limit', end_button: 'the End call button', engine: 'the engine closed it', page: 'the page' }
export const triggerName = (trigger: Ending['trigger']): string => TRIGGERS[trigger]

/** Sentences she said more than once in the call (she is told never to) */
export function repeatedSentences(transcript: readonly TranscriptEntry[]): string[] {
  const seen = new Map<string, number>()
  for (const entry of transcript) {
    if (entry.who !== 'her') continue
    for (const sentence of entry.text.split(/(?<=[.!?])\s+/)) {
      const key = sentence.trim().toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ')
      if (key.split(' ').length >= 4) seen.set(key, (seen.get(key) ?? 0) + 1)
    }
  }
  return [...seen].filter(([, n]) => n > 1).map(([sentence, n]) => `"${sentence}" (${n} times)`)
}

/** T-234: a price of nothing she said ("£0.00", "zero pounds"): never a price */
export function zeroPricesSaid(transcript: readonly TranscriptEntry[]): Array<{ at: number; text: string }> {
  return transcript.filter((e) => e.who === 'her').flatMap((e) => spokenAmounts(e.text).filter((a) => a.money && a.amount === 0).map((a) => ({ at: e.at, text: a.text })))
}

/** T-234: the same sentence of hers twice in a row (two lines of hers one after the other, or within one line) */
export function sameSentenceInARow(transcript: readonly TranscriptEntry[]): string[] {
  const key = (sentence: string) => sentence.trim().toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ')
  const out: string[] = []
  let previous = ''
  for (const entry of transcript) {
    if (entry.who !== 'her') {
      previous = ''
      continue
    }
    for (const sentence of entry.text.split(/(?<=[.!?])\s+/)) {
      const k = key(sentence)
      if (k.split(' ').length >= 3 && k === previous) out.push(`"${sentence.trim()}"`)
      if (k) previous = k
    }
  }
  return out
}

/** T-234: a size the caller gave with a unit that her estimate tool turned down as "not a number" */
export function sizesRefused(tools: readonly ToolRecord[]): string[] {
  const WITH_UNIT = /\d\s*(?:'|"|ft|feet|foot|in\b|inch|m\b|metre|meter|cm|mm|yd|yard|sq)|\b(?:feet|foot|metres?|meters?|inches|yards?)\b/i
  return tools
    .filter((t) => t.name === 'get_estimate' && !t.ok && /needs a number/i.test(JSON.stringify(t.response)))
    .flatMap((t) => ((t.args as { answers?: Array<{ value?: unknown }> } | null)?.answers ?? []).map((a) => String(a.value ?? '')).filter((v) => WITH_UNIT.test(v)))
}

/**
 * T-234: the caller asked for the estimate by email. Was an address captured and the estimate sent, or
 * the reason recorded (a call back arranged instead)? Null when no email send was asked for.
 */
export function emailSendOutcome(r: Pick<CallResults, 'tools'>): { asked: true; sent: boolean; captured: boolean; reasonRecorded: boolean } | null {
  const sends = r.tools.filter((t) => t.name === 'send_estimate')
  if (sends.length === 0) return null
  const statusOf = (t: ToolRecord) => String((t.response as { status?: unknown } | null)?.status ?? '')
  const sent = sends.some((t) => t.ok && /^(sent|with the team)/.test(statusOf(t)))
  const captured = r.tools.some((t) => t.name === 'update_contact' && t.ok && (t.args as { field?: unknown } | null)?.field === 'email')
  const reasonRecorded = r.tools.some((t) => (t.name === 'request_person' || t.name === 'take_message') && t.ok) || sends.some((t) => statusOf(t) === 'NOT SENT')
  return { asked: true, sent, captured, reasonRecorded }
}

export const delaysOf = (turns: readonly TurnDelay[]): number[] => turns.map((t) => t.ms).filter((ms): ms is number => ms !== null)
/** For turns that used a tool: how long until the answer itself (after the tool). And the delays of turns with no tool. */
export const toolDelaysOf = (turns: readonly TurnDelay[]): number[] => turns.filter((t) => t.tools.length > 0 && typeof t.answerMs === 'number').map((t) => t.answerMs!)
export const plainDelaysOf = (turns: readonly TurnDelay[]): number[] => turns.filter((t) => t.ms !== null && t.tools.length === 0).map((t) => t.ms!)

/** The cost of the call so far, whichever way its engine charges */
export function costOf(r: Pick<CallResults, 'engine' | 'tokens' | 'minutes' | 'seconds'>, prices: CallPrices): { totalUsd: number; perMinuteUsd: number | null } | null {
  return r.engine === 'gemini' ? callCost(r.tokens, prices.live, r.seconds) : minuteCost({ ...r.minutes, seconds: r.minutes.seconds || r.seconds }, prices.minute, prices.backend)
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
const ms = (value: number | null) => (value === null ? 'n/a' : `${Math.round(value)} ms`)
const until = (seconds: number | null) => (seconds === null ? '' : new Date(seconds * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC')

/** The whole results panel as plain text */
export function resultsText(r: CallResults, prices: CallPrices): string {
  const out: string[] = []
  const delays = delaysOf(r.turns)

  out.push(`${ASSISTANT_NAME.toUpperCase()} TEST CALL`)
  out.push(`Business: ${r.business}`)
  out.push(`Engine: ${ENGINE_NAMES[r.engine]}   Model: ${r.model}   Voice: ${r.voice}`)
  out.push(`Browser: ${r.browser}`)
  out.push(`Length: ${clock(r.seconds)}   Ended: ${r.endedBecause ?? 'not yet'}${r.endReason ? `   Reason: ${r.endReason}` : ''}`)
  const took = endingSeconds(r.ending)
  if (r.ending) out.push(`Ending: set off by ${triggerName(r.ending.trigger)} at ${clock(r.ending.at)}; disconnected ${took === null ? 'not yet' : `${took.toFixed(1)} s later`}${r.ending.closingLineHeard ? '' : ' (her closing line was not heard to start)'}`)
  out.push(`Strikes: ${r.guard ? (r.guard.unavailable ? 'not counted (the store was not there)' : String(r.guard.strikes)) : 'n/a'}   Blocked: ${r.guard?.blocked ? `yes, until ${until(r.guard.blockedUntil)}` : 'no'}${r.guard && !r.guard.unavailable ? `   Calls today: device ${r.guard.deviceCallsToday ?? 'n/a'}, business ${r.guard.businessCallsToday ?? 'n/a'}` : ''}`)

  out.push('', '1. COST')
  if (r.engine === 'gemini') {
    const cost = callCost(r.tokens, prices.live, r.seconds)
    if (cost && prices.live) {
      out.push(`Total: ${usdText(cost.totalUsd)}   Per minute: ${cost.perMinuteUsd === null ? 'n/a' : usdText(cost.perMinuteUsd)}`)
      out.push(`Audio in: ${r.tokens.audioIn} tokens, ${usdText(cost.audioInUsd)}`)
      out.push(`Text in: ${r.tokens.textIn} tokens, ${usdText(cost.textInUsd)}`)
      out.push(`Audio out: ${r.tokens.audioOut} tokens, ${usdText(cost.audioOutUsd)}`)
      out.push(`Text out: ${r.tokens.textOut} tokens, ${usdText(cost.textOutUsd)}`)
      out.push(`Thinking (charged as text out): ${r.tokens.thoughts} tokens, ${usdText(cost.thoughtsUsd)}`)
      if (cost.unpricedTokens > 0) out.push(`Other input, not priced here: ${cost.unpricedTokens} tokens`)
      out.push(`Usage reports from the Live API: ${r.tokens.turns}`)
      out.push(`Context read at each turn (tokens): ${r.contexts.join(', ') || 'none yet'}`)
      out.push(`Prices per 1M tokens (${prices.live.asOf}): text in $${prices.live.textInPerMTok}, audio in $${prices.live.audioInPerMTok}, text out $${prices.live.textOutPerMTok}, audio out $${prices.live.audioOutPerMTok}`)
    } else out.push('No Live API price in the registry for this model: the cost was not worked out.')
  } else {
    const usage = { ...r.minutes, seconds: r.minutes.seconds || r.seconds }
    const cost = minuteCost(usage, prices.minute, prices.backend)
    if (cost && prices.minute) {
      out.push(`Total: ${usdText(cost.totalUsd)}   Per minute: ${cost.perMinuteUsd === null ? 'n/a' : usdText(cost.perMinuteUsd)}`)
      out.push(`Voice: ${Math.round(cost.billedSeconds)} s charged at $${prices.minute.activePerMinute} a minute (a session is charged at least ${prices.minute.startSeconds} s), ${usdText(cost.voiceUsd)}`)
      out.push(`Backend model: ${r.minutes.backendIn} tokens in (${r.minutes.backendCachedIn} from cache), ${r.minutes.backendOut} out, ${usdText(cost.backendUsd)}${prices.backend ? '' : ' (no price in the registry)'}`)
      out.push(`Prices (${prices.minute.asOf}): voice $${prices.minute.activePerMinute} a minute${prices.backend ? `; backend per 1M tokens: in $${prices.backend.inputPerMTok}, out $${prices.backend.outputPerMTok}` : ''}`)
    } else out.push('No per-minute price in the registry for this model: the cost was not worked out.')
  }

  out.push('', '2. DELAY BEFORE SHE ANSWERS (caller stops speaking to her first audio)')
  out.push(`Median: ${ms(median(delays))}   Worst: ${ms(worst(delays))}   Turns measured: ${delays.length}`)
  out.push(`Without a tool: median ${ms(median(plainDelaysOf(r.turns)))}, worst ${ms(worst(plainDelaysOf(r.turns)))}   With a tool, to the answer itself: median ${ms(median(toolDelaysOf(r.turns)))}, worst ${ms(worst(toolDelaysOf(r.turns)))}`)
  for (const t of r.turns) out.push(`  Turn ${t.n} at ${clock(t.at)}: ${t.ms === null ? 'no caller speech before it' : `${Math.round(t.ms)} ms`}${t.tools.length > 0 ? ` (${t.tools.join(', ')}${typeof t.answerMs === 'number' && t.answerMs !== t.ms ? `: ${Math.round(t.answerMs)} ms to the answer` : ''})` : ''}${t.overlapped ? ' (she began over the caller)' : ''}`)

  out.push('', 'REFEREE (each caller turn it labelled)')
  if (r.referee.length === 0) out.push('No turn was labelled.')
  for (const l of r.referee) out.push(`  ${clock(l.at)} ${l.label ?? 'NO LABEL (failed or slow: the call carried on)'}${l.action !== 'none' ? ` -> ${l.action}` : ''} in ${l.ms} ms: "${l.turn}"`)
  const labelled = r.referee.filter((l) => l.label !== null)
  if (r.referee.length > 0) out.push(`Referee: ${r.referee.length} turns, median ${ms(median(labelled.map((l) => l.ms)))}, cost ${usdText(r.referee.reduce((sum, l) => sum + (l.usd ?? 0), 0))}`)
  if (r.engine === 'openai') out.push(`Backend: handed work ${r.delegations} times${r.engineErrors.length > 0 ? `; engine errors: ${r.engineErrors.join(', ')}` : ''}`)

  out.push('', "4. PRICE CHECK (what she said against the engine's figures)")
  const checks = priceChecks(r)
  if (checks.length === 0) out.push('The engine gave her no price on this call.')
  for (const c of checks) out.push(`  ${c.kind === 'typical' ? 'typical price (given before the call)' : `${clock(c.at)} estimate`}, ${c.service}: ${c.total.toFixed(2)} ${c.currency} | ${c.said ? 'SAID' : 'NOT SAID'}`)
  const said = moneySaid(r)
  if (said.length === 0) out.push('She said no amount of money.')
  for (const s of said) out.push(`  ${clock(s.at)} she said "${s.text}" = ${s.amount.toFixed(2)}: ${s.is === 'not_the_engines' ? "MISMATCH (not a figure the engine gave)" : `valid (${s.is === 'total' ? 'an engine total' : s.is === 'typical' ? 'a typical price' : 'an engine line'})`}${s.wrongCurrency ? ' WRONG CURRENCY' : ''}`)
  const banned = bannedWordsSaid(r.transcript)
  out.push(`Words she must not use about a price: ${banned.length === 0 ? 'none said' : banned.join('; ')}`)
  const repeats = repeatedSentences(r.transcript)
  out.push(`Sentences she said more than once: ${repeats.length === 0 ? 'none' : repeats.join('; ')}`)
  // T-234: the checks from the 6 Dec 2026 phone call
  const inARow = sameSentenceInARow(r.transcript)
  out.push(`The same sentence twice in a row: ${inARow.length === 0 ? 'none' : inARow.join('; ')}`)
  const zero = zeroPricesSaid(r.transcript)
  out.push(`A price of nothing said: ${zero.length === 0 ? 'none' : zero.map((z) => `${clock(z.at)} "${z.text}"`).join('; ')}`)
  const refusedSizes = sizesRefused(r.tools)
  out.push(`Sizes with a unit turned down: ${refusedSizes.length === 0 ? 'none' : refusedSizes.map((v) => `"${v}"`).join('; ')}`)
  const email = emailSendOutcome(r)
  if (email) out.push(`Estimate asked for by email: ${email.sent ? 'sent' : email.reasonRecorded ? 'not sent, the reason recorded' : 'NOT SENT, AND NO REASON RECORDED'}${email.captured ? ' (email address captured)' : ''}`)
  out.push(`Questions she asked again with no answer in between: ${(r.repeats ?? []).length === 0 ? 'none' : (r.repeats ?? []).map((q) => `${clock(q.at)} "${q.text}"`).join('; ')}`)
  out.push(`Turns of hers that were not speech (kept out of the transcript): ${r.blanks ?? 0}`)

  out.push('', '5. WHAT SHE RECORDED')
  const team = forTheTeam(r.transcript)
  out.push(`For the team to confirm: ${team.length === 0 ? 'nothing' : ''}`)
  for (const item of team) out.push(`  ${clock(item.at)} the caller asked: "${item.asked}"`)
  const refused = notOffered(r.transcript)
  out.push(`Asked for, and not offered: ${refused.length === 0 ? 'nothing' : ''}`)
  for (const item of refused) out.push(`  ${clock(item.at)} the caller asked: "${item.asked}"`)
  out.push(`Contact details corrected: ${r.corrected.length === 0 ? 'none' : r.corrected.map((c) => `${clock(c.at)} ${c.field} is now ${c.value}`).join('; ')}`)
  out.push(`Details on file: ${r.contact.name}${r.contact.email ? `, ${r.contact.email}` : ''}${r.contact.phone ? `, ${r.contact.phone}` : ''}`)

  out.push('', '6. TOOL CALLS')
  if (r.tools.length === 0) out.push('None.')
  for (const t of r.tools) {
    out.push(`  ${clock(t.at)} ${t.name}(${JSON.stringify(t.args ?? {})}) ${t.ok ? 'ok' : 'REFUSED'} in ${t.ms} ms`)
    if (t.wouldDo) out.push(`    ${t.wouldDo}`)
    out.push(`    -> ${JSON.stringify(t.response)}`)
  }

  if (r.problems.length > 0) {
    out.push('', 'PROBLEMS')
    for (const p of r.problems) out.push(`  ${p}`)
  }

  out.push('', 'TRANSCRIPT')
  for (const e of r.transcript) out.push(`  ${clock(e.at)} ${e.who === 'her' ? ASSISTANT_NAME : 'Caller'}: ${e.text.trim()}`)
  out.push('', '3. HOW SHE SOUNDS: for the listener to write (Mac Chrome, iPhone Safari, a British listener).')
  return out.join('\n')
}
