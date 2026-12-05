/**
 * T-229: Murph answers phone calls. What is fixed about a business's Murph number: where it is
 * offered, the plans it comes with, what a caller hears when Murph cannot answer. T-230: numbers
 * (phone-numbers.ts), which calls she takes (phone-rules.ts) and the phone companies' codes
 * (phone-carriers.ts) are modules of their own, exported from here. Pure and client-safe.
 *
 * A business keeps its own number; its customers keep dialling it. The phone company forwards the
 * calls the business chooses to the Murph number (a Twilio number we hold for it), and Murph
 * answers. A business with no number of its own can give out the Murph number itself.
 */
import { PRODUCT_NAME } from './brand'

export * from './phone-numbers'
export * from './phone-rules'
export * from './phone-carriers'
export * from './phone-uk'

/**
 * The countries a Murph number is offered in (the business's country, ISO 3166-1). Everywhere else:
 * "coming next". T-230: the UK joined, under our approved UK regulatory bundle (see lines.ts).
 */
export const PHONE_COUNTRIES = ['US', 'CA', 'GB'] as const
export type PhoneCountry = (typeof PHONE_COUNTRIES)[number]

export const isPhoneCountry = (country: string | null | undefined): country is PhoneCountry => (PHONE_COUNTRIES as readonly string[]).includes(String(country ?? '').toUpperCase())

/**
 * The five modes a line was saved with before T-230 (the `mode` column, kept for reading the table;
 * the rules themselves are `rules_json`, phone-rules.ts).
 */
export const PHONE_MODES = ['unanswered', 'all', 'after_hours', 'ring_first', 'murph_first'] as const
export type PhoneMode = (typeof PHONE_MODES)[number]
export const isPhoneMode = (value: unknown): value is PhoneMode => (PHONE_MODES as readonly unknown[]).includes(value)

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
