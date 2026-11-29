/**
 * T-217: the start screen of the quote link and the website form: which choices a business's
 * visitors are offered, and whether there is a start screen at all.
 *
 * The rule (the owner's decision, 29 Nov 2026): the form opens with a screen of large choices only
 * when the business has MORE THAN ONE thing to offer. "Get an instant estimate" is always the
 * first. A business with only the form goes straight to the form, exactly as before: its
 * visitors are told nothing new, and the page they are sent is the one they were always sent.
 *
 *   estimate   always
 *   talk       the assistant is open for the business, switched on (so set up), and has minutes
 *   visit      the calendar is open, availability is saved, and the business lets customers book
 *              a visit without an estimate
 *   ask        the business has sent at least one quote
 *
 * This file is pure and safe for the page. What a business offers is read by `startFor`
 * (start-screen-server.ts), which never throws: anything it cannot read is simply not offered.
 */
export const START_CHOICES = ['estimate', 'talk', 'visit', 'ask'] as const
export type StartChoice = (typeof START_CHOICES)[number]

export interface StartFacts {
  /** She can take a call now: open, switched on, set up, with minutes left */
  assistant: boolean
  /** A visit can be booked: the calendar is open, availability saved, and the business allows it */
  visit: boolean
  /** The business has sent at least one quote */
  sentQuotes: boolean
}

/** The choices a visitor is offered, in the order they are shown. The estimate is always first. */
export function startChoices(facts: StartFacts): StartChoice[] {
  return START_CHOICES.filter((choice) => choice === 'estimate' || (choice === 'talk' && facts.assistant) || (choice === 'visit' && facts.visit) || (choice === 'ask' && facts.sentQuotes))
}

/** A start screen is shown only when there are at least two things to choose between */
export const hasStartScreen = (choices: readonly StartChoice[]): boolean => choices.length >= 2

export const isStartChoice = (value: unknown): value is StartChoice => (START_CHOICES as readonly unknown[]).includes(value)

/** What the page is told, and only for a business that has a start screen: the key is absent otherwise */
export interface StartScreen {
  choices: StartChoice[]
  /** The engine her call runs on (the page prepares its side before asking) */
  assistant?: { engine: 'gemini' | 'openai' }
  /** How long a visit is, in minutes */
  visit?: { minutes: number }
}

/**
 * Where the form opens. Straight at the form (null) when there is no start screen, when the
 * address names a service or asks for the conversation (the business linked to one thing on
 * purpose), on the demo, and when the business is trying its own form. Pure.
 */
export function opensOnStart(start: StartScreen | null | undefined, page: { serviceId?: string | null; mode?: string | null; demo?: boolean; ownTest?: boolean }): boolean {
  if (!start || !hasStartScreen(start.choices)) return false
  return !page.serviceId && page.mode !== 'conversational' && !page.demo && !page.ownTest
}

// ---------------------------------------------------------------------------
// The words of the start screen and its flows. Nothing here is any one business's.
// ---------------------------------------------------------------------------
export const START_WORDS: Record<StartChoice, { title: (assistantName: string) => string; line: string }> = {
  estimate: { title: () => 'Get an instant estimate', line: 'Answer a few questions and see your price straight away.' },
  talk: { title: (name) => `Talk to ${name}`, line: 'Our AI assistant answers your questions and gives prices, by voice.' },
  visit: { title: () => 'Book a visit', line: 'Pick a time for us to come and look at the job.' },
  ask: { title: () => 'Ask about my quote', line: 'Already have a quote from us? We will email you its link.' },
}

/** What "Ask about my quote" answers, whoever asks and whatever was found */
export const ASK_ANSWER = 'If we have quotes for that email address, we have just emailed you their links. Check your inbox, and your junk folder, in a minute or two.'

/** A quote the customer has been sent (so there is a link to email them) */
export const SENT_STATUSES = ['sent', 'viewed', 'accepted', 'paid', 'declined', 'expired'] as const
