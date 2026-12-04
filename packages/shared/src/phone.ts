/**
 * T-229: Murph answers phone calls. What is fixed about a business's Murph number, in one place:
 * where it is offered, the ways a business sends calls to it, which of them ring the business's
 * own phone first, and the forwarding steps a business is shown. Pure and client-safe.
 *
 * A business keeps its own number; its customers keep dialling it. The phone company forwards the
 * calls the business chooses to the Murph number (a Twilio number we hold for it), and Murph
 * answers. A business with no number of its own can give out the Murph number itself.
 */
import { ASSISTANT_NAME } from './assistant'
import { PRODUCT_NAME } from './brand'

const M = ASSISTANT_NAME

/** The countries a Murph number is offered in (the business's country, ISO 3166-1). Everywhere else: "coming next". */
export const PHONE_COUNTRIES = ['US', 'CA'] as const
export type PhoneCountry = (typeof PHONE_COUNTRIES)[number]

export const isPhoneCountry = (country: string | null | undefined): country is PhoneCountry => (PHONE_COUNTRIES as readonly string[]).includes(String(country ?? '').toUpperCase())

/**
 * Which calls Murph takes. The first three are for a business that keeps its own number and
 * forwards calls; the last two for one that gives out the Murph number itself.
 *   unanswered   "Calls I don't answer" (the default): the phone company forwards a call nobody picks up, or when the line is busy
 *   all          "All calls": every call is forwarded
 *   after_hours  "Only after hours": every call is forwarded; during opening hours we ring the business's phone first
 *   ring_first   the Murph number is the business number: we ring the business's phone first, then Murph
 *   murph_first  the Murph number is the business number: Murph answers straight away
 */
export const PHONE_MODES = ['unanswered', 'all', 'after_hours', 'ring_first', 'murph_first'] as const
export type PhoneMode = (typeof PHONE_MODES)[number]
export const DEFAULT_PHONE_MODE: PhoneMode = 'unanswered'

export const isPhoneMode = (value: unknown): value is PhoneMode => (PHONE_MODES as readonly unknown[]).includes(value)

/** The modes in which the business's own number forwards to Murph (forwarding steps are shown; "Test it" applies) */
export const FORWARDING_MODES: readonly PhoneMode[] = ['unanswered', 'all', 'after_hours']

export const PHONE_MODE_WORDS: Record<PhoneMode, { label: string; hint: string }> = {
  unanswered: { label: "Calls I don't answer", hint: `Your phone rings as usual. A call you miss, or that comes while you are on another, goes to ${M}.` },
  all: { label: 'All calls', hint: `Every call goes straight to ${M}. Your phone does not ring.` },
  after_hours: { label: 'Only after hours', hint: `In your opening hours we ring your phone first, and ${M} answers if you do not pick up. Outside them, ${M} answers.` },
  ring_first: { label: `Ring my phone first, then ${M}`, hint: `Give out your ${M} number. We ring your phone first; ${M} answers if you do not pick up.` },
  murph_first: { label: `${M} answers straight away`, hint: `Give out your ${M} number. ${M} answers every call.` },
}

/** How long we ring the business's phone before Murph answers (seconds). Under most voicemail's own wait, so voicemail does not take the call. */
export const RING_FIRST_SECONDS = 18

/**
 * Whether a call is put through to the business's phone before Murph, and only that. Pure.
 * `openNow`: the business is within its opening hours (from Settings) at the moment of the call.
 * `hasRingPhone`: the business has saved a phone for us to ring. With none, Murph answers.
 */
export function ringsFirst(mode: PhoneMode, input: { openNow: boolean; hasRingPhone: boolean }): boolean {
  if (!input.hasRingPhone) return false
  if (mode === 'ring_first') return true
  if (mode === 'after_hours') return input.openNow
  return false
}

/** A US or Canadian number as E.164 ("+14155550100"), or null. Ten digits, or eleven starting with 1. */
export function northAmericanE164(value: unknown): string | null {
  if (typeof value !== 'string') return null
  if (!/^\+?[\d\s().-]+$/.test(value.trim())) return null
  const digits = value.replace(/\D/g, '')
  const ten = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits.length === 10 ? digits : null
  // the area code and the exchange never start with 0 or 1 (the North American Numbering Plan)
  if (!ten || !/^[2-9]\d{2}[2-9]\d{6}$/.test(ten)) return null
  return `+1${ten}`
}

/** The area code of a North American number, or null */
export const phoneAreaCode = (value: unknown): string | null => northAmericanE164(value)?.slice(2, 5) ?? null

/** "+14155550100" → "(415) 555-0100" */
export function phoneDisplay(e164: string | null | undefined): string {
  const n = northAmericanE164(e164 ?? '')
  if (!n) return e164 ?? ''
  return `(${n.slice(2, 5)}) ${n.slice(5, 8)}-${n.slice(8)}`
}

/** Two numbers are the same line (the business's own number arriving as the caller: its phone hides the caller's number) */
export function sameNumber(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = northAmericanE164(a ?? '')
  const y = northAmericanE164(b ?? '')
  return !!x && x === y
}

/**
 * The phone companies we give exact steps for. Each `code` takes the Murph number as ten digits
 * (`{n}`), or with the leading 1 (`{1n}`). GSM companies (AT&T, T-Mobile, Rogers) use the standard
 * GSM codes; the others publish star codes of their own (Bell and Telus from their support pages,
 * Dec 2026). A code that does not work on a particular plan is the phone company's to answer, and
 * "Test it" shows whether forwarding works.
 */
export interface CarrierSteps {
  id: string
  name: string
  country: PhoneCountry
  /** Forward calls that are not answered, or when busy */
  unanswered: { on: string; off: string }
  /** Forward every call */
  all: { on: string; off: string }
}

export const CARRIERS: readonly CarrierSteps[] = [
  { id: 'att', name: 'AT&T', country: 'US', unanswered: { on: '**004*{1n}#', off: '##004#' }, all: { on: '**21*{1n}#', off: '##21#' } },
  { id: 'verizon', name: 'Verizon', country: 'US', unanswered: { on: '*71{n}', off: '*73' }, all: { on: '*72{n}', off: '*73' } },
  { id: 'tmobile', name: 'T-Mobile', country: 'US', unanswered: { on: '**004*{1n}#', off: '##004#' }, all: { on: '**21*{1n}#', off: '##21#' } },
  { id: 'rogers', name: 'Rogers', country: 'CA', unanswered: { on: '**004*{1n}#', off: '##004#' }, all: { on: '**21*{1n}#', off: '##21#' } },
  { id: 'bell', name: 'Bell', country: 'CA', unanswered: { on: '*92{n}', off: '*93' }, all: { on: '*72{n}', off: '*73' } },
  { id: 'telus', name: 'Telus', country: 'CA', unanswered: { on: '*92{n}', off: '*93' }, all: { on: '*72{n}', off: '*73' } },
]

/** A carrier's code with the Murph number in it */
export function carrierCode(template: string, murphNumber: string): string {
  const n = northAmericanE164(murphNumber)
  if (!n) return template
  return template.replace('{1n}', n.slice(1)).replace('{n}', n.slice(2))
}

/** The forwarding a mode needs from the phone company: calls not answered, or every call */
export const forwardingOf = (mode: PhoneMode): 'unanswered' | 'all' | null => (mode === 'unanswered' ? 'unanswered' : mode === 'all' || mode === 'after_hours' ? 'all' : null)

/** The plans a Murph number comes with (the owner's decision, T-229: Starter and Pro; a business still on Business keeps Pro's) */
export const PHONE_PLAN_IDS: readonly string[] = ['plan_us_starter', 'plan_us_pro', 'plan_us_business']

/** What "Test it" found (T-229 C1) */
export type PhoneTestResult = 'waiting' | 'ok' | 'hidden' | 'not_reached' | 'failed'
/** How long a test call is given to reach Murph before it is "not reached" (seconds) */
export const PHONE_TEST_SECONDS = 60

/** What Murph tells a caller when the business's minutes are used up, before taking their reason */
export const NO_MINUTES_SAY = (business: string) => `Thanks for calling ${business}. No one can take your call right now. After the tone, please say your name and what your call is about, and we'll pass it on with your number so someone can call you back.`
export const NO_MINUTES_THANKS = "Thank you. We've passed that on. Goodbye."
/** A call to a number that is not taking calls (released, Murph off, the assistant not open) */
export const NOT_TAKING_CALLS_SAY = "Sorry, this number isn't taking calls right now. Please try again later. Goodbye."
/** What a test call hears */
export const TEST_CALL_SAY = `This is your ${PRODUCT_NAME} test call. Your forwarding works. You can hang up now.`
