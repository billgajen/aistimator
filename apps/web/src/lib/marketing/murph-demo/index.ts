/**
 * T-220: the website's pre-made sample call ("Hear Murph take a call").
 *
 * ONE call, made once, by hand (scripts/hardcore-test/record-demo-t220.mts), with her real voice
 * and the real engine, as the example business: she gives a price, books a visit and passes a
 * message on. It is kept as a sound file (public/murph-demo/) and, here, what was said and shown
 * with the moment of each: the words line by line, and the cards that came up. NOTHING is made
 * when a page opens: no call, no model, no cost. The player (components/marketing/murph/
 * DemoPlayer.tsx) plays the file and shows the words and cards in time with it.
 *
 * A market has its own recording (its money and dates are spoken and written its own way). A
 * market with none hears the default market's; with no recording at all the pages show the written
 * sample call instead, and never a player with nothing to play.
 *
 * The live demo (a visitor really talking to her, T-219) is still in the code, behind DEMO_LIVE
 * (lib/assistant/demo.ts), off unless a deployment switches it on.
 */
import type { RegionCode } from '@qolumns/shared'
import type { CallCard } from '@/lib/assistant/tools'
import recordings from './recordings.json'

/** What the business is sent when she passes something on: drawn in the player as her last card */
export interface HandoverCard {
  type: 'handover'
  /** "Read Alex's message about the side gate and get back to them, today" */
  action: string
  /** What she told the caller happens next */
  promise: string
}
export type DemoCard = CallCard | HandoverCard

export interface DemoLine {
  who: 'her' | 'caller'
  /** Seconds into the recording */
  start: number
  end: number
  text: string
}

export interface DemoCall {
  region: RegionCode
  /** The sound file, under public/ */
  audio: string
  /** Its length in seconds */
  duration: number
  business: string
  lines: DemoLine[]
  cards: Array<{ at: number; card: DemoCard }>
  /** How it was made: the day, the engine's model, her voice, and what the call cost us */
  made: { on: string; model: string; voice: string; costUsd: number | null }
}

/** The longest the sample call may be (the owner's limit) */
export const DEMO_MAX_SECONDS = 90

const RECORDINGS = recordings as unknown as Partial<Record<RegionCode, DemoCall>>

/** The recording a market hears: its own, else the default market's, else none */
export function demoCallFor(region: RegionCode, all: Partial<Record<RegionCode, DemoCall>> = RECORDINGS): DemoCall | null {
  return all[region] ?? all.US ?? Object.values(all)[0] ?? null
}
export const demoCalls = (): Partial<Record<RegionCode, DemoCall>> => RECORDINGS
export const hasDemoCall = (): boolean => demoCallFor('US') !== null

export interface DemoMoment {
  /** The lines that have begun, in order; the last is the one being said */
  lines: DemoLine[]
  /** Who is speaking now, or nobody (a pause between two lines) */
  speaking: 'her' | 'caller' | null
  cards: DemoCard[]
  ended: boolean
}

/** What the player shows at `t` seconds: the lines begun and the cards that have come up. Pure. */
export function demoAt(call: Pick<DemoCall, 'lines' | 'cards' | 'duration'>, t: number): DemoMoment {
  const at = Math.max(0, t)
  const lines = call.lines.filter((line) => line.start <= at)
  const now = call.lines.find((line) => line.start <= at && at < line.end)
  return { lines, speaking: now?.who ?? null, cards: call.cards.filter((c) => c.at <= at).map((c) => c.card), ended: at >= call.duration }
}

/** What is wrong with a recording's timings, in words; empty when it is sound. Pure: the unit test and the recording script both ask it. */
export function demoProblems(call: DemoCall): string[] {
  const out: string[] = []
  if (!(call.duration > 0)) out.push('it has no length')
  if (call.duration > DEMO_MAX_SECONDS) out.push(`it is ${call.duration.toFixed(1)} s long: over ${DEMO_MAX_SECONDS}`)
  if (call.lines.length < 6) out.push('it has too few lines to be a call')
  call.lines.forEach((line, i) => {
    if (!line.text.trim()) out.push(`line ${i + 1} is empty`)
    if (!(line.end > line.start)) out.push(`line ${i + 1} ends before it starts`)
    if (line.end > call.duration + 0.05) out.push(`line ${i + 1} runs past the end of the sound`)
    const before = call.lines[i - 1]
    if (before && line.start < before.end - 0.05) out.push(`line ${i + 1} starts before line ${i} has ended`)
  })
  if (call.lines[0]?.who !== 'her') out.push('she does not speak first')
  const types = call.cards.map((c) => c.card.type)
  if (!types.includes('estimate')) out.push('no estimate card: she gives no price')
  if (!types.includes('times')) out.push('no free-times card: she offers no times')
  if (!call.cards.some((c) => c.card.type === 'done')) out.push('no confirmation card: nothing is booked')
  if (!types.includes('handover')) out.push('no handover card: nothing is passed on')
  call.cards.forEach((c, i) => {
    if (c.at < 0 || c.at > call.duration) out.push(`card ${i + 1} is outside the recording`)
    if (i > 0 && c.at < call.cards[i - 1]!.at) out.push(`card ${i + 1} is out of order`)
  })
  return out
}
