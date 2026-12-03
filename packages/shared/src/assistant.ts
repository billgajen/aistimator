/**
 * T-214: the assistant, in one place.
 *
 * Her NAME is this one constant. Every page, email, prompt and help entry reads it from here (the
 * help guide writes `{{assistant}}`), so changing her name is a one-line edit.
 *
 * Her numbers are here too: the minutes a business gets, the owner's own test minutes, how a
 * call's length is rounded, and how long a transcript is kept. A plan's minutes are on the plan
 * itself (plans.ts, `assistantMinutes`). Nothing about any business or trade is in this file.
 */
import { getPlan, subscriptionLive } from './plans'

/**
 * Her name. Change it here and nowhere else. (T-218: Murph. Always spelled so; said as one
 * syllable, to rhyme with "surf".)
 */
export const ASSISTANT_NAME = 'Murph'

/**
 * What the menu item and her page are called. One label, here and nowhere else, and built from her
 * name (T-218: "Assistant Murph"), so a change of name is still one edit.
 */
export const ASSISTANT_MENU_LABEL = `Assistant ${ASSISTANT_NAME}`

export const ASSISTANT = {
  /** A business with no plan (the free start): this many minutes IN TOTAL, never renewed */
  freeMinutesTotal: 10,
  /** A plan that names no minutes of its own (a legacy plan) */
  otherPlanMinutes: 30,
  /** The owner's own test calls from the portal: this many minutes a month, never counted against the plan */
  ownerTestMinutes: 20,
  /** A call's length is rounded UP to this many seconds */
  roundToSeconds: 10,
  /** The business is emailed once when this share of the month's minutes is used */
  warnAtShare: 0.8,
  /** Transcripts and notes are deleted after this many days. Audio is never kept. */
  keepDays: 90,
  /** A call that sent nothing for this long is taken as over (the caller closed the page) */
  abandonedAfterSeconds: 90,
  /** A visit she books is given this long; a call-back this long (time-needed keys) */
  visitTimeNeeded: '1h',
  callBackTimeNeeded: '30m',
  /** How many voices a business chooses from */
  voicesOffered: 5,
  /** The most a greeting line or an urgent note may be */
  greetingLimit: 160,
  urgentLimit: 400,
  answerLimit: 600,
  /** T-221: calls one business can have live at once (a customer's, or the owner's own test) */
  callsAtOnce: 2,
  /** T-221: calls one estimate page can start in a day */
  callsPerQuotePerDay: 3,
} as const

/**
 * T-221: the most of each thing ONE call can do. Counted on the call's own row in the database and
 * enforced there, so a page that sends an old session again cannot have a second estimate made,
 * another visit booked or more passed on. The first four are the owner's (30 Nov 2026); the rest
 * keep a script that holds one session from filling a business's lists.
 */
export const ASSISTANT_CALL_CAPS = {
  /** send_estimate: real requests made from one call */
  estimatesSent: 1,
  /** book_time: visits or call-backs booked */
  bookings: 2,
  /** request_person and take_message: things passed to the business */
  passOns: 3,
  /** look_up: questions put to the business's own material (each asks a model) */
  lookUps: 15,
  /** note_for_team */
  notes: 8,
  /** change_visit */
  visitChanges: 2,
  /** get_estimate (each asks the pricing engine) */
  estimates: 15,
  /** every tool call of the call, whatever it is */
  tools: 90,
} as const
export type AssistantCallCounter = keyof typeof ASSISTANT_CALL_CAPS

/**
 * T-216: what she may be given to learn from, and how much of it she is given on a call. Every
 * number a business is told about is read from here (the page, the help guide, the checks).
 */
export const ASSISTANT_KNOWLEDGE = {
  /** The most pages of the business's website she reads */
  websitePages: 15,
  /** The most documents, and the most each may weigh */
  documents: 10,
  documentBytes: 10 * 1024 * 1024,
  /** The most the business's own notes may be */
  notesLimit: 2000,
  /** The most one fact may be */
  factLimit: 300,
  /** In her instructions: at most this many confirmed facts, and this many characters of them */
  factsUsed: 40,
  factsChars: 4000,
  /** The most kept of one website page and of one document */
  pageChars: 20_000,
  documentChars: 60_000,
  /** The most stored text one look-up is given, for a business */
  lookupChars: 240_000,
  /** The most a look-up's answer may be */
  answerChars: 320,
  /** The website is read again after this many days */
  rereadDays: 30,
} as const

/** T-216: the kinds of fact she is taught, in the order the page shows them */
export const ASSISTANT_FACT_TOPICS = ['hours', 'areas', 'guarantee', 'payment', 'policy', 'question', 'other'] as const
export type AssistantFactTopic = (typeof ASSISTANT_FACT_TOPICS)[number]
export const ASSISTANT_FACT_TOPIC_WORDS: Record<AssistantFactTopic, string> = {
  hours: 'Opening hours',
  areas: 'Areas covered',
  guarantee: 'Guarantees',
  payment: 'Payment',
  policy: 'Policies',
  question: 'Common questions',
  other: 'Other',
}

/** T-216: what a business has made of a call */
export const ASSISTANT_CALL_STATUSES = ['new', 'called_back', 'estimate_sent', 'booked', 'done'] as const
export type AssistantCallStatus = (typeof ASSISTANT_CALL_STATUSES)[number]
export const ASSISTANT_CALL_STATUS_WORDS: Record<AssistantCallStatus, string> = {
  new: 'New',
  called_back: 'Called back',
  estimate_sent: 'Estimate sent',
  booked: 'Booked',
  done: 'Done',
}

/** T-216: the steps of the guided first setup, in order */
export const ASSISTANT_SETUP_STEPS = ['meet', 'knows', 'learned', 'does', 'sounds', 'try', 'on'] as const
export type AssistantSetupStep = (typeof ASSISTANT_SETUP_STEPS)[number]
export const ASSISTANT_SETUP_STEP_WORDS: Record<AssistantSetupStep, string> = {
  meet: 'Meet her',
  knows: 'What she knows',
  learned: 'What she learned',
  does: 'What she does',
  sounds: 'How she sounds',
  try: 'Try her',
  on: 'Switch her on',
}

/** What a call was: a customer's, the owner trying her, or the platform's own test page */
export type AssistantCallKind = 'customer' | 'owner_test' | 'admin_test'

/**
 * T-219: a HANDOVER is what she passes to the business when she cannot finish something herself:
 * a call back, a message, an urgent problem, a complaint, a question the caller needs answered,
 * an estimate that could not be sent. Every number and word of it that a business or a customer
 * meets is here.
 */
export const HANDOVER_KINDS = ['call_back', 'message', 'urgent', 'complaint', 'question', 'estimate_not_sent'] as const
export type HandoverKind = (typeof HANDOVER_KINDS)[number]
export const HANDOVER_URGENCIES = ['urgent', 'today', 'when_convenient'] as const
export type HandoverUrgency = (typeof HANDOVER_URGENCIES)[number]
export const HANDOVER_URGENCY_WORDS: Record<HandoverUrgency, string> = { urgent: 'Urgent', today: 'Today', when_convenient: 'When convenient' }
export const HANDOVER_KIND_WORDS: Record<HandoverKind, string> = {
  call_back: 'Call back wanted',
  message: 'Message',
  urgent: 'Urgent',
  complaint: 'Complaint',
  question: 'Question to answer',
  estimate_not_sent: 'Estimate not sent',
}
/** A handover's status is the call's own status, in three words */
export const HANDOVER_STATUSES = ['new', 'called_back', 'done'] as const
export type HandoverStatus = (typeof HANDOVER_STATUSES)[number]

export const HANDOVER = {
  /** A handover still New after this many WORKING hours brings the business one reminder, and never a second */
  nudgeAfterWorkingHours: 4,
  /** "Today" is promised only when at least this many working minutes are left in the day */
  todayNeedsMinutesLeft: 60,
  /** A business that has not saved its availability is taken to work these hours, in its own time zone */
  defaultHours: { start: 9 * 60, end: 17 * 60, weekdays: [1, 2, 3, 4, 5] as readonly number[] },
  /** The most a message, its one line and its subject may be */
  messageLimit: 600,
  wantsLimit: 240,
  aboutLimit: 60,
} as const

/** T-219: what she is: said this way wherever a business or a customer reads about her */
export const ASSISTANT_ROLE = 'always-on assistant'
/** T-219: her line (the owner's words, 29 Nov 2026) */
export const ASSISTANT_LINE = `${ASSISTANT_NAME} doesn't just take messages. She takes care of them.`

/** What she may do with prices */
export const ASSISTANT_PRICE_MODES = ['off', 'typical', 'full'] as const
export type AssistantPriceMode = (typeof ASSISTANT_PRICE_MODES)[number]

/** T-215: how fast she speaks. Normal is calm and unhurried already; slower is for a business whose callers want more time. */
export const ASSISTANT_PACES = ['normal', 'slower'] as const
export type AssistantPace = (typeof ASSISTANT_PACES)[number]
export const DEFAULT_ASSISTANT_PACE: AssistantPace = 'normal'
/** The words of each, as the Assistant page and a call's record say them */
export const ASSISTANT_PACE_WORDS: Record<AssistantPace, string> = { normal: 'Normal', slower: 'Slower' }
/** The words of each price setting, the same on the Assistant page and on a call's record */
export const ASSISTANT_PRICE_WORDS: Record<AssistantPriceMode, string> = { full: 'Full estimates', typical: 'Typical prices only', off: 'No prices' }

/** What a business switches on and off. The defaults are what a business that changed nothing gets. */
export interface AssistantSwitches {
  prices: AssistantPriceMode
  bookings: boolean
  questions: boolean
  advice: boolean
  /** T-226: "Let customers call Murph from their estimate". Off unless the business switches it on (migration 65). */
  estimateCalls: boolean
}
export const DEFAULT_ASSISTANT_SWITCHES: AssistantSwitches = { prices: 'full', bookings: true, questions: true, advice: true, estimateCalls: false }
/** T-226: the words of that switch, the same in Settings and in the help */
export const ESTIMATE_CALLS_WORDS = { title: `Let customers call ${ASSISTANT_NAME} from their estimate`, note: `A "Talk to ${ASSISTANT_NAME}" button on each estimate page. "Ask a question" stays there either way. Your website form and quote link are not changed by this.` } as const

export interface AssistantAllowance {
  minutes: number
  /** 'month' = this billing month; 'total' = for the life of the account (a free account) */
  per: 'month' | 'total'
}

/** The minutes a business has: its plan's while the plan is live, else the free total */
export function assistantAllowance(subscription: { plan_id?: string | null; status?: string | null } | null | undefined): AssistantAllowance {
  const plan = subscription && subscriptionLive(subscription.status) ? getPlan(subscription.plan_id) : null
  if (!plan) return { minutes: ASSISTANT.freeMinutesTotal, per: 'total' }
  return { minutes: plan.assistantMinutes ?? ASSISTANT.otherPlanMinutes, per: 'month' }
}

/** A call's seconds as they are counted: rounded up to the nearest ten. A call that never connected counts nothing. */
export function billedSeconds(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0
  return Math.ceil(seconds / ASSISTANT.roundToSeconds) * ASSISTANT.roundToSeconds
}

export interface MinutesState {
  usedSeconds: number
  limitSeconds: number
  /** Whole minutes used (rounded up) and allowed, for a line of text */
  usedMinutes: number
  limitMinutes: number
  per: 'month' | 'total'
  /** 0 to 1 */
  share: number
  /** ok; warning from 80%; limit when none are left */
  level: 'ok' | 'warning' | 'limit'
  /** A new call may start */
  left: boolean
}

export function minutesState(usedSeconds: number, allowance: AssistantAllowance): MinutesState {
  const limitSeconds = allowance.minutes * 60
  const used = Math.max(0, usedSeconds)
  const share = limitSeconds > 0 ? Math.min(1, used / limitSeconds) : 1
  return {
    usedSeconds: used,
    limitSeconds,
    usedMinutes: Math.min(allowance.minutes, Math.ceil(used / 60)),
    limitMinutes: allowance.minutes,
    per: allowance.per,
    share,
    level: used >= limitSeconds ? 'limit' : share >= ASSISTANT.warnAtShare ? 'warning' : 'ok',
    left: used < limitSeconds,
  }
}

/** "12 of 30 minutes used this month" / "4 of 10 free minutes used" */
export function minutesLine(state: Pick<MinutesState, 'usedMinutes' | 'limitMinutes' | 'per'>): string {
  return state.per === 'total' ? `${state.usedMinutes} of ${state.limitMinutes} free minutes used` : `${state.usedMinutes} of ${state.limitMinutes} minutes used this month`
}

/** A plan line for the pricing page: "30 minutes a month of Murph, who answers your customers' calls on the web" */
export function assistantPlanLine(minutes: number): string {
  return `${minutes} minutes a month of ${ASSISTANT_NAME}, who answers your customers' calls on the web`
}

/** What is said under the button that starts a call, on every page that has one */
export const assistantNotice = (businessName: string) => `${ASSISTANT_NAME} is ${businessName}'s AI assistant. Calls are transcribed so ${businessName} can follow up.`

/** The emergency line of what she is told when someone may be in danger is the business's COUNTRY'S own (T-226: countries `emergencyNumberOf`; the call then ends) */
export const ASSISTANT_CALL_BACK_LINE = "I'll ask someone to call you back."
