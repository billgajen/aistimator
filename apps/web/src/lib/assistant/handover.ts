/**
 * T-219: a proper handover. Pure: what one is, how urgent it is, what the caller is promised, and
 * the words the business reads.
 *
 * She does not just take messages: when she cannot finish something herself she PASSES IT ON, and
 * what she passes on is enough for a person to act on without listening to anything: who it was,
 * what they want in one line, how urgent it is, what she already did, and the exact next step.
 * The caller is told what happens next, specifically, and that is the promise the business then
 * has to keep, so it is written down with the handover.
 *
 * A call has at most ONE handover. A second thing on the same call (a message, then a complaint)
 * is added to it: the business is told once, and acts on the most pressing.
 *
 * Words for a business are plain and start with what to do: "Call Megan back about the boiler, today".
 */
import { HANDOVER, HANDOVER_KINDS, HANDOVER_URGENCIES, formatMoney, type HandoverKind, type HandoverStatus, type HandoverUrgency } from '@qolumns/shared'
import { minutesLeftToday, type WorkingHours } from './working-hours'

export interface HandoverWho {
  name: string
  phone: string | null
  email: string | null
}

export interface HandoverItem {
  kind: HandoverKind
  /** What they want, in one line */
  text: string
  at: string
}

/** What became of an email (lib/postmark `emailOutcome`), or why none was sent */
export type HandoverEmail = { state: string; at?: string } | { state: 'none'; why: 'no_address' | 'not_set_up' | 'test' }

export interface Handover {
  /** The most pressing of its items */
  kind: HandoverKind
  urgency: HandoverUrgency
  who: HandoverWho
  /** What they want, in one line */
  wants: string
  /** Its subject in a few words ("the boiler"), when she gave one */
  about: string | null
  /** What she already did on the call, in the business's words */
  did: string[]
  /** The action-first line: "Call Megan back about the boiler, today" */
  action: string
  /** The exact next step, with how to reach them */
  nextStep: string
  /** What the caller was told happens next */
  promise: string
  /** Everything that was passed on in this call, oldest first */
  items: HandoverItem[]
  /** T-226: how many of `items` the business's email listed (a call that passed on more after it has its notes emailed too) */
  emailedItems?: number
  at: string
  /** The owner's own test call: shown, never emailed and never reminded about */
  test?: boolean
  /** What became of the business's email, the customer's confirmation and the phones */
  businessEmail?: HandoverEmail | null
  customerEmail?: HandoverEmail | null
  pushed?: boolean
}

export const isHandoverKind = (value: unknown): value is HandoverKind => (HANDOVER_KINDS as readonly unknown[]).includes(value)
export const isHandoverUrgency = (value: unknown): value is HandoverUrgency => (HANDOVER_URGENCIES as readonly unknown[]).includes(value)

const oneLine = (text: unknown, max: number): string => (typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/** Which kind leads when a call passes on more than one thing: the most pressing first */
const RANK: Record<HandoverKind, number> = { urgent: 0, complaint: 1, estimate_not_sent: 2, call_back: 3, question: 4, message: 5 }
const URGENCY_RANK: Record<HandoverUrgency, number> = { urgent: 0, today: 1, when_convenient: 2 }
export const morePressing = (a: HandoverUrgency, b: HandoverUrgency): HandoverUrgency => (URGENCY_RANK[a] <= URGENCY_RANK[b] ? a : b)

/**
 * How urgent a handover is. An urgent problem is urgent whatever was asked. Otherwise it is what
 * the caller said (she passes it on: "today", or "when convenient" for a caller in no hurry), and
 * "today" when nothing was said: a person who was passed on is waiting.
 */
export function urgencyOf(kind: HandoverKind, asked?: unknown): HandoverUrgency {
  if (kind === 'urgent' || asked === 'urgent') return 'urgent'
  // a complaint and an estimate that did not go are never left for "when convenient"
  if (kind === 'complaint' || kind === 'estimate_not_sent') return 'today'
  return asked === 'when_convenient' ? 'when_convenient' : 'today'
}

/** Its subject in a few words, as it goes into a sentence: "the boiler", never "The boiler." */
export function aboutOf(text: unknown): string | null {
  const said = oneLine(text, HANDOVER.aboutLimit).replace(/^(about|regarding|re:?)\s+/i, '').replace(/[.!?,;:\s]+$/, '')
  if (!said) return null
  // a leading capital is kept only where it is a name's or an acronym's ("HVAC", "Megan's")
  return /^[A-Z][a-z]/.test(said) && !/^[A-Z][a-z]+'s\b/.test(said) ? said.charAt(0).toLowerCase() + said.slice(1) : said
}

export const firstNameOf = (name: string | null | undefined): string | null => {
  const first = (name ?? '').trim().split(/\s+/)[0] ?? ''
  return first && first.toLowerCase() !== 'a' ? first : null
}

const WHEN: Record<HandoverUrgency, string> = { urgent: 'now', today: 'today', when_convenient: 'when convenient' }

/**
 * The action-first line a business reads, in its portal, its emails and on its phone:
 * "Call Megan back about the boiler, today".
 */
export function actionLine(input: Pick<Handover, 'kind' | 'urgency' | 'about'> & { who: Pick<HandoverWho, 'name'> }): string {
  const first = firstNameOf(input.who.name)
  const them = first ?? 'the caller'
  const whose = first ? `${first}'s` : "the caller's"
  const about = input.about ? ` about ${input.about}` : ''
  const when = WHEN[input.urgency]
  switch (input.kind) {
    case 'urgent':
      return `Call ${them} back now${about}`
    case 'call_back':
      return `Call ${them} back${about}, ${when}`
    case 'complaint':
      return `Call ${them} back about ${input.about ?? 'a complaint'}, ${when}`
    case 'message':
      return `Read ${whose} message${about} and get back to them, ${when}`
    case 'question':
      return `Answer ${whose} question${about}, ${when}`
    case 'estimate_not_sent':
      return `Send ${them} the estimate${input.about ? ` for ${input.about}` : ''} and call them back, ${when}`
  }
}

/** The exact next step: the action, and how to reach them */
export function nextStepOf(input: Pick<Handover, 'kind' | 'urgency' | 'about' | 'who'>): string {
  const reach = input.who.phone ? `Their number is ${input.who.phone}.` : input.who.email ? `Their email is ${input.who.email}.` : 'They left no number or email: see the call.'
  return `${actionLine(input)}. ${reach}`
}

/**
 * What the caller is told happens next, specifically. It is a promise the business has to keep, so
 * it follows the business's own hours: "today" is said only while there is working time left today.
 *   urgent           "as soon as they can"
 *   today            "today" while at least an hour of the working day is left, otherwise "within one working day"
 *   when convenient  "within one working day"
 */
export function promiseOf(input: { kind: HandoverKind; urgency: HandoverUrgency; business: string; hours: WorkingHours; now: Date }): string {
  const verb = input.kind === 'message' || input.kind === 'question' ? 'get back to you' : 'call you back'
  const when = input.urgency === 'urgent' ? 'as soon as they can' : input.urgency === 'today' && minutesLeftToday(input.hours, input.now) >= HANDOVER.todayNeedsMinutesLeft ? 'today' : 'within one working day'
  return `Someone from ${input.business.replace(/\s+/g, ' ').trim() || 'the team'} will ${verb} ${when}.`
}

/**
 * T-225 (the 30 Nov 2026 review): the promise for a business that has saved NO hours of its own.
 * Nine to five on weekdays was assumed for it, so a caller was told "today", and sent it in
 * writing, on a day the business was closed. Such a business is promised nothing about when: "as
 * soon as they are next available". An urgent problem is unchanged (it never named a time).
 *
 * The same sentence as `promiseOf`, and kept apart from it on purpose: `promiseOf` is also used by
 * the website's sample call, and stays as it was, so no page carries anything new.
 */
export const WHEN_NO_HOURS = 'as soon as they are next available'
export function promiseWithNoHours(input: { kind: HandoverKind; urgency: HandoverUrgency; business: string }): string {
  const verb = input.kind === 'message' || input.kind === 'question' ? 'get back to you' : 'call you back'
  const when = input.urgency === 'urgent' ? 'as soon as they can' : WHEN_NO_HOURS
  return `Someone from ${input.business.replace(/\s+/g, ' ').trim() || 'the team'} will ${verb} ${when}.`
}

interface EventLike {
  kind: string
  text: string
  at?: string
  data?: Record<string, unknown>
}

/** What she already did on the call, from the call's own record: priced X, booked Y, sent Z */
export function didFromEvents(events: readonly EventLike[], money: { currency: string; locale: string }): string[] {
  const out: string[] = []
  const priced = new Map<string, string>()
  // T-234: details taken with no price (none set, or the engine came to nothing) are never "priced at £0.00"
  for (const e of events) if (e.kind === 'estimate') priced.set(e.text, e.data?.needsPrice !== true && typeof e.data?.total === 'number' && e.data.total > 0 ? `Priced ${e.text} at ${formatMoney(e.data.total, money.currency, money.locale)}` : `Took the details for ${e.text}: the price is to be confirmed by the team`)
  out.push(...priced.values())
  for (const e of events) {
    if (e.kind === 'estimate_sent') out.push(e.data?.how === 'held' ? `Made the estimate for ${e.text}: it is waiting for you to check and send` : `Emailed them the estimate for ${e.text}`)
    if (e.kind === 'visit_booked') out.push(`Booked a visit: ${e.text}`)
    if (e.kind === 'call_back_booked') out.push(`Booked a call back: ${e.text}`)
    if (e.kind === 'visit_moved') out.push(`Moved their visit: ${e.text}`)
    if (e.kind === 'visit_cancelled') out.push(`Cancelled their visit: ${e.text}`)
    if (e.kind === 'preferred_time') out.push(`Asked when would suit them: ${e.text}`)
  }
  const answered = events.filter((e) => e.kind === 'looked_up').length
  if (answered > 0) out.push(answered === 1 ? 'Answered a question from what you gave her' : `Answered ${answered} questions from what you gave her`)
  return out.slice(0, 8)
}

/**
 * An estimate that could not be sent, and then DID go later in the same call (the caller asked again and
 * it went). The business must not read "send them the estimate" for one its customer already has: what
 * is left is the call back the caller was promised. Null when there is nothing to put right.
 */
export function afterLaterSend(handover: Handover, events: readonly EventLike[]): Handover | null {
  if (handover.kind !== 'estimate_not_sent') return null
  let failedAt = -1
  let sentAt = -1
  events.forEach((e, n) => {
    if (e.data?.failed === 'send_estimate') failedAt = n
    if (e.kind === 'estimate_sent') sentAt = n
  })
  if (sentAt < 0 || sentAt < failedAt) return null
  const next = { ...handover, kind: 'call_back' as const, wants: 'The estimate did not go at the first try, and went later in the same call. They were told someone would call them back.' }
  return { ...next, action: actionLine(next), nextStep: nextStepOf(next) }
}

export interface HandoverAddition {
  kind: HandoverKind
  text: string
  about?: string | null
  urgency?: unknown
}

/**
 * T-226 (the 1 Dec call): every change to the estimate the caller asked for on this call, from the call's own
 * record. A change reaches the estimate's own "ask a question" when it can; when it cannot, it is passed on.
 * Either way the handover lists them ALL, not only the one that made it.
 */
export function changeAsksOf(events: readonly EventLike[]): HandoverItem[] {
  const out: HandoverItem[] = []
  for (const e of events) {
    const text = oneLine(e.text, HANDOVER.wantsLimit)
    if (e.kind === 'change_request' && text && !out.some((i) => i.text === text)) out.push({ kind: 'message', text, at: e.at ?? '' })
  }
  return out
}

/** `items` with each of `more` that is not already among them (by its words), in order; at most twelve, the newest kept */
export function withItems(items: readonly HandoverItem[], more: readonly HandoverItem[]): HandoverItem[] {
  const out = [...items]
  for (const item of more) if (!out.some((i) => i.text === item.text)) out.push(item)
  return out.slice(-12)
}

/**
 * Build a call's handover, or add one more thing to the one it has. The promise is made by the caller of this (it needs the hours).
 * T-226 `earlier`: what the call asked for before this and that is not on the handover yet (`changeAsksOf`): listed before it.
 */
export function withAddition(existing: Handover | null, add: HandoverAddition, who: HandoverWho, did: string[], at: Date, earlier: readonly HandoverItem[] = []): Omit<Handover, 'promise'> & { promise?: string } {
  const item: HandoverItem = { kind: add.kind, text: oneLine(add.text, HANDOVER.wantsLimit) || 'They did not say what it is about.', at: at.toISOString() }
  const items = withItems(withItems(existing?.items ?? [], earlier.filter((e) => e.text !== item.text)), [item])
  const urgency = existing ? morePressing(existing.urgency, urgencyOf(add.kind, add.urgency)) : urgencyOf(add.kind, add.urgency)
  // the most pressing thing leads: its line is what they want, and its subject is the handover's
  const leads = !existing || RANK[add.kind] < RANK[existing.kind]
  const kind = leads ? add.kind : existing.kind
  const about = leads ? aboutOf(add.about) : existing.about
  const wants = leads ? item.text : existing.wants
  const shaped = { kind, urgency, about, who }
  return { ...(existing ?? {}), ...shaped, wants, did, action: actionLine(shaped), nextStep: nextStepOf(shaped), items, at: existing?.at ?? at.toISOString() }
}

/** A handover's status is the call's: New until the business says it called back or is done with it */
export function handoverStatusOf(callStatus: string | null | undefined): HandoverStatus {
  return callStatus === 'called_back' ? 'called_back' : callStatus && callStatus !== 'new' ? 'done' : 'new'
}

/** Read a stored handover; null for anything that is not one */
export function handoverOf(value: unknown): Handover | null {
  const h = value as Partial<Handover> | null
  if (!h || typeof h !== 'object' || !isHandoverKind(h.kind) || !isHandoverUrgency(h.urgency) || typeof h.action !== 'string') return null
  return h as Handover
}
