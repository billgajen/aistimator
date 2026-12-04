/**
 * T-230: which calls Murph takes, as a business chooses them, and what each choice really needs.
 * Pure and client-safe: the Phone tab draws from it, the server saves through it, and a call is put
 * through by it.
 *
 * Two paths:
 *   keep  the business keeps its own number. Its phone company forwards calls to the Murph number.
 *   own   the Murph number is the business number. Every call arrives at it.
 *
 * What phone forwarding can do, honestly: "not answered", "busy" and "phone off" are decided by the
 * phone company (conditional forwarding), on its own. It knows nothing of the time of day. So a rule
 * by time needs EVERY call forwarded, and then we decide: in the business's own time we ring its
 * other phone first, and Murph answers only what that phone does not take; in Murph's time she
 * answers straight away. A choice that cannot work is never offered (`takeStates`).
 */
import { ASSISTANT_NAME } from './assistant'

const M = ASSISTANT_NAME

export const PHONE_PATHS = ['keep', 'own'] as const
export type PhonePath = (typeof PHONE_PATHS)[number]

/** What can be ticked under "Which calls Murph takes" */
export const PHONE_TAKES = ['unanswered', 'busy', 'after_hours', 'custom', 'all'] as const
export type PhoneTake = (typeof PHONE_TAKES)[number]

/** Times as "HH:MM", every day. `from` later than `to` runs over midnight (22:00–07:00). */
export interface CustomTimes {
  from: string
  to: string
}

export interface PhoneRules {
  path: PhonePath
  takes: PhoneTake[]
  custom: CustomTimes | null
}

export const DEFAULT_PHONE_RULES: PhoneRules = { path: 'keep', takes: ['unanswered', 'busy'], custom: null }

export const PHONE_PATH_WORDS: Record<PhonePath, { title: string; hint: string }> = {
  keep: { title: 'Keep your own number', hint: `Your customers call the number they know. Your phone company sends the calls you choose to ${M}.` },
  own: { title: `Use your ${M} number`, hint: `Give out your ${M} number as your business number. Every call comes to it, and we follow your choices below.` },
}

export const PHONE_TAKE_WORDS: Record<PhoneTake, { label: string; hint: string }> = {
  unanswered: { label: "Calls I don't answer", hint: `Your phone rings as usual. A call you do not pick up, or when your phone is off, goes to ${M}.` },
  busy: { label: "Calls when I'm busy on another call", hint: `A call that comes while you are on the phone goes to ${M} instead of your voicemail.` },
  after_hours: { label: 'After my opening hours', hint: `Outside your opening hours (your availability in the calendar) ${M} answers every call.` },
  custom: { label: 'Custom times', hint: `${M} answers every call between the times you set, every day. For example 22:00 to 07:00.` },
  all: { label: 'All calls', hint: `${M} answers every call. Your phone does not ring.` },
}

const TIME_TAKES: readonly PhoneTake[] = ['after_hours', 'custom']
export const hasTimeRule = (rules: Pick<PhoneRules, 'takes'>): boolean => rules.takes.some((t) => TIME_TAKES.includes(t))

/** What the business's phone company must forward (the keep path), or null (the own path: nothing to forward) */
export type ForwardingNeed = 'all' | 'conditional' | 'noAnswer' | 'busy'

export interface RulesPlan {
  forwarding: ForwardingNeed | null
  /** When we ring the business's other phone before Murph: never, on every call, or only outside Murph's times */
  ringFirst: 'never' | 'always' | 'outside_murph_times'
  /** How long we ring it. Long enough for its own voicemail to answer when "Calls I don't answer" is not ticked. */
  ringSeconds: number
  /** A phone for us to ring is needed (and it may not be one that forwards to Murph) */
  needsRingPhone: boolean
}

/** How long we ring the business's phone before Murph answers: under most voicemail's own wait */
export const RING_FIRST_SECONDS = 18
/** How long we ring it when Murph should not take the unanswered call: its voicemail answers first */
export const RING_LONG_SECONDS = 30

export function planOf(rules: PhoneRules): RulesPlan {
  const takes = new Set(rules.takes)
  const ringSeconds = takes.has('unanswered') ? RING_FIRST_SECONDS : RING_LONG_SECONDS
  if (takes.has('all')) return { forwarding: rules.path === 'keep' ? 'all' : null, ringFirst: 'never', ringSeconds, needsRingPhone: false }
  const timed = hasTimeRule(rules)
  if (rules.path === 'keep') {
    if (timed) return { forwarding: 'all', ringFirst: 'outside_murph_times', ringSeconds, needsRingPhone: true }
    const forwarding: ForwardingNeed | null = takes.has('unanswered') && takes.has('busy') ? 'conditional' : takes.has('unanswered') ? 'noAnswer' : takes.has('busy') ? 'busy' : null
    return { forwarding, ringFirst: 'never', ringSeconds, needsRingPhone: false }
  }
  return { forwarding: null, ringFirst: timed ? 'outside_murph_times' : 'always', ringSeconds, needsRingPhone: true }
}

/** Whether each choice can be ticked now, and if not, the one plain line saying why */
export interface TakeState {
  checked: boolean
  enabled: boolean
  why: string | null
}

export function takeStates(rules: PhoneRules, context: { hasRingPhone: boolean }): Record<PhoneTake, TakeState> {
  const takes = new Set(rules.takes)
  const all = takes.has('all')
  const state = (take: PhoneTake): TakeState => {
    const checked = takes.has(take)
    if (take === 'all') return { checked, enabled: true, why: null }
    if (all) return { checked: false, enabled: false, why: '"All calls" already includes these.' }
    const needsPhone = rules.path === 'own' || TIME_TAKES.includes(take)
    if (needsPhone && !context.hasRingPhone && !checked) {
      return {
        checked,
        enabled: false,
        why:
          rules.path === 'own'
            ? `Add the phone we ring first, below. Every call comes to your ${M} number, so we ring you before ${M} answers.`
            : 'Needs a second phone for us to ring in your hours, such as your mobile. A rule by time needs every call sent to ' + M + ', because your phone company cannot forward by time.',
      }
    }
    return { checked, enabled: true, why: null }
  }
  return Object.fromEntries(PHONE_TAKES.map((t) => [t, state(t)])) as Record<PhoneTake, TakeState>
}

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/
export const minutesOfTime = (time: string): number | null => {
  const m = TIME.exec(time)
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

/** Rules as saved: held to what can work. Answers the reason when they cannot. */
export function checkRules(rules: unknown, context: { hasRingPhone: boolean }): { ok: true; rules: PhoneRules } | { ok: false; message: string } {
  const r = (rules ?? {}) as { path?: unknown; takes?: unknown; custom?: unknown }
  if (!(PHONE_PATHS as readonly unknown[]).includes(r.path)) return { ok: false, message: 'Choose how customers reach you.' }
  const path = r.path as PhonePath
  const list = Array.isArray(r.takes) ? r.takes.filter((t): t is PhoneTake => (PHONE_TAKES as readonly unknown[]).includes(t)) : []
  let takes = PHONE_TAKES.filter((t) => list.includes(t))
  if (takes.includes('all')) takes = ['all']
  if (takes.length === 0) return { ok: false, message: `Choose at least one kind of call for ${M}.` }
  let custom: CustomTimes | null = null
  if (takes.includes('custom')) {
    const c = (r.custom ?? {}) as { from?: unknown; to?: unknown }
    const from = typeof c.from === 'string' ? c.from : ''
    const to = typeof c.to === 'string' ? c.to : ''
    if (minutesOfTime(from) === null || minutesOfTime(to) === null) return { ok: false, message: 'Enter the custom times as hours and minutes, such as 22:00 and 07:00.' }
    if (from === to) return { ok: false, message: 'The custom times must start and end at different times.' }
    custom = { from, to }
  }
  const next: PhoneRules = { path, takes, custom }
  if (planOf(next).needsRingPhone && !context.hasRingPhone) {
    return { ok: false, message: path === 'own' ? 'Add the phone we ring first.' : 'Add a second phone for us to ring in your hours, such as your mobile.' }
  }
  return { ok: true, rules: next }
}

/** Whether a moment (minutes past midnight, the business's own time) is inside the custom times */
export function inCustomTimes(custom: CustomTimes | null, minuteOfDay: number): boolean {
  if (!custom) return false
  const from = minutesOfTime(custom.from)
  const to = minutesOfTime(custom.to)
  if (from === null || to === null || from === to) return false
  return from < to ? minuteOfDay >= from && minuteOfDay < to : minuteOfDay >= from || minuteOfDay < to
}

/**
 * A call that has reached the Murph number: does Murph answer now, or do we ring the business's
 * other phone first (and for how long)? `openNow`: within the business's opening hours.
 * `minuteOfDay`: the time in the business's time zone. With no phone to ring, Murph answers.
 */
export function callDecision(rules: PhoneRules, input: { openNow: boolean; minuteOfDay: number; hasRingPhone: boolean }): { kind: 'murph' } | { kind: 'ring_first'; seconds: number } {
  const plan = planOf(rules)
  if (plan.ringFirst === 'never' || !input.hasRingPhone) return { kind: 'murph' }
  if (plan.ringFirst === 'outside_murph_times') {
    const takes = new Set(rules.takes)
    const murphTime = (takes.has('after_hours') && !input.openNow) || (takes.has('custom') && inCustomTimes(rules.custom, input.minuteOfDay))
    if (murphTime) return { kind: 'murph' }
  }
  return { kind: 'ring_first', seconds: plan.ringSeconds }
}

/** The rules of a line saved before T-230 (one mode of five) */
export function rulesOfMode(mode: string | null | undefined): PhoneRules {
  switch (mode) {
    case 'all':
      return { path: 'keep', takes: ['all'], custom: null }
    case 'after_hours':
      return { path: 'keep', takes: ['unanswered', 'busy', 'after_hours'], custom: null }
    case 'ring_first':
      return { path: 'own', takes: ['unanswered', 'busy'], custom: null }
    case 'murph_first':
      return { path: 'own', takes: ['all'], custom: null }
    default:
      return DEFAULT_PHONE_RULES
  }
}

/** The nearest of the five old modes, kept on the row beside the rules for anyone reading the table */
export function modeOfRules(rules: PhoneRules): 'unanswered' | 'all' | 'after_hours' | 'ring_first' | 'murph_first' {
  const all = rules.takes.includes('all')
  if (rules.path === 'own') return all ? 'murph_first' : 'ring_first'
  if (all) return 'all'
  return hasTimeRule(rules) ? 'after_hours' : 'unanswered'
}

/** Rules read from a row: its saved rules when they hold together, else its old mode's */
export function rulesOfRow(row: { rules_json?: unknown; mode?: string | null }): PhoneRules {
  const r = row.rules_json as Partial<PhoneRules> | null | undefined
  if (r && (PHONE_PATHS as readonly unknown[]).includes(r.path) && Array.isArray(r.takes) && r.takes.length > 0) {
    const takes = PHONE_TAKES.filter((t) => (r.takes as unknown[]).includes(t))
    if (takes.length > 0) return { path: r.path as PhonePath, takes, custom: r.custom && typeof r.custom.from === 'string' && typeof r.custom.to === 'string' ? { from: r.custom.from, to: r.custom.to } : null }
  }
  return rulesOfMode(row.mode)
}

/** One line under the choices, in plain words: what will happen */
export function rulesSummary(rules: PhoneRules): string {
  const takes = new Set(rules.takes)
  if (takes.has('all')) return rules.path === 'keep' ? `Every call goes to ${M}. Your phone does not ring.` : `${M} answers every call to your ${M} number.`
  const plan = planOf(rules)
  const notTaken = takes.has('unanswered') ? `if you do not pick up, ${M} answers` : 'if you do not pick up, your own voicemail answers'
  if (plan.ringFirst === 'never') {
    const what = takes.has('unanswered') && takes.has('busy') ? "Calls you don't answer, and calls while you're on another call," : takes.has('unanswered') ? "Calls you don't answer" : "Calls while you're on another call"
    return `${what} go to ${M}. Every other call rings your phone as usual.`
  }
  const when = [takes.has('after_hours') ? 'outside your opening hours' : null, takes.has('custom') && rules.custom ? `between ${rules.custom.from} and ${rules.custom.to}` : null].filter(Boolean).join(' and ')
  if (plan.ringFirst === 'outside_murph_times') return `${M} answers every call ${when}. At other times we ring your other phone first: ${notTaken}${takes.has('busy') ? `, and ${M} answers when you are on another call` : ''}.`
  return `We ring your phone first: ${notTaken}${takes.has('busy') ? `, and ${M} answers when you are on another call` : ''}.`
}
