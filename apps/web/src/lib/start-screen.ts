/**
 * T-217, T-218: the start screen of the quote link and the website form: which choices a business's
 * visitors are offered, and whether there is a start screen at all.
 *
 * The rule (the owner's decisions, 29 Nov 2026): the form opens with a screen of large choices only
 * when the business has MORE THAN ONE of these to offer:
 *
 *   estimate   always
 *   talk       the assistant is open for the business, switched on (so set up), and has minutes
 *   visit      the calendar is open, availability is saved, and the business lets customers book
 *              a visit without an estimate
 *
 * "Get an instant estimate" is always the first. A business with only the form goes straight to
 * the form, exactly as before.
 *
 * T-218: "Ask about my quote" is NOT one of the choices and never puts a screen in front of the
 * form. A business that has sent at least one quote offers it as a small link ("Already have a
 * quote?"), under the choices when there is a screen and under the form itself.
 *
 * This file is pure and safe for the page. What a business offers is read by `startFor`
 * (start-screen-server.ts), which never throws: anything it cannot read is simply not offered.
 */
export const START_CHOICES = ['estimate', 'talk', 'visit'] as const
export type StartChoice = (typeof START_CHOICES)[number]

/** What a visitor can pick, and what is counted: a choice, or the "Already have a quote?" link */
export type StartPick = StartChoice | 'ask'

export interface StartFacts {
  /** She can take a call now: open, switched on, set up, with minutes left */
  assistant: boolean
  /** A visit can be booked: the calendar is open, availability saved, and the business allows it */
  visit: boolean
}

/** The choices a visitor is offered, in the order they are shown. The estimate is always first. */
export function startChoices(facts: StartFacts): StartChoice[] {
  return START_CHOICES.filter((choice) => choice === 'estimate' || (choice === 'talk' && facts.assistant) || (choice === 'visit' && facts.visit))
}

/** A start screen is shown only when there are at least two things to choose between */
export const hasStartScreen = (choices: readonly StartChoice[]): boolean => choices.length >= 2

export const isStartChoice = (value: unknown): value is StartChoice => (START_CHOICES as readonly unknown[]).includes(value)
/** What the form's count accepts: one of the choices, or the link */
export const isStartPick = (value: unknown): value is StartPick => value === 'ask' || isStartChoice(value)

/**
 * What the page is told. The key is ABSENT for a business with nothing but the form and no quote
 * sent yet (its page and its settings answer are what they always were). It is there when the
 * business has a start screen (two or more choices), or has only the "Already have a quote?" link
 * to offer (`choices` is then the estimate alone, and no screen is shown).
 */
export interface StartScreen {
  choices: StartChoice[]
  /** The business has sent at least one quote: the "Already have a quote?" link is offered */
  ask?: true
  /** The engine her call runs on (the page prepares its side before asking) */
  assistant?: { engine: 'gemini' | 'openai' }
  /** How long a visit is, in minutes */
  visit?: { minutes: number }
}

/** What the server found, as what the page is told: null when there is nothing to tell */
export function startAnswer(facts: StartFacts & { sentQuotes: boolean }, parts: Pick<StartScreen, 'assistant' | 'visit'> = {}): StartScreen | null {
  const choices = startChoices(facts)
  if (!hasStartScreen(choices) && !facts.sentQuotes) return null
  return { choices, ...(facts.sentQuotes && { ask: true as const }), ...(facts.assistant && parts.assistant && { assistant: parts.assistant }), ...(facts.visit && parts.visit && { visit: parts.visit }) }
}

interface PageFacts {
  serviceId?: string | null
  mode?: string | null
  demo?: boolean
  ownTest?: boolean
}

/**
 * Where the form opens. Straight at the form (false) when there is no start screen, when the
 * address names a service or asks for the conversation (the business linked to one thing on
 * purpose), on the demo, and when the business is trying its own form. Pure.
 */
export function opensOnStart(start: StartScreen | null | undefined, page: PageFacts): boolean {
  if (!start || !hasStartScreen(start.choices)) return false
  return !page.serviceId && page.mode !== 'conversational' && !page.demo && !page.ownTest
}

/**
 * Whether the "Already have a quote?" link is offered on this page: the business has sent a quote,
 * and the page is a real visitor's form (never the demo, a business trying its own form, or the
 * conversation, which has no form to put it under). Pure.
 */
export function offersAsk(start: StartScreen | null | undefined, page: PageFacts): boolean {
  return start?.ask === true && !page.demo && !page.ownTest && page.mode !== 'conversational'
}

// ---------------------------------------------------------------------------
// The words of the start screen and its flows. Nothing here is any one business's.
// ---------------------------------------------------------------------------
/** The line under the business's name, in its own voice. Fixed for now; a business will be able to change it later. */
export const START_LINE = 'How can we help today?'

export const START_WORDS: Record<StartChoice, { title: (assistantName: string) => string; line: string }> = {
  estimate: { title: () => 'Get an instant estimate', line: 'Answer a few questions and see your price straight away.' },
  talk: { title: (name) => `Talk to ${name}`, line: 'Our AI assistant answers your questions and gives prices, by voice.' },
  visit: { title: () => 'Book a visit', line: 'Pick a time for us to come and look at the job.' },
}

/** The small link, and the heading of what it opens */
export const ASK_WORDS = { link: 'Already have a quote?', title: 'Ask about my quote' } as const

/** What "Ask about my quote" answers, whoever asks and whatever was found */
export const ASK_ANSWER = 'If we have quotes for that email address, we have just emailed you their links. Check your inbox, and your junk folder, in a minute or two.'

/** A quote the customer has been sent (so there is a link to email them) */
export const SENT_STATUSES = ['sent', 'viewed', 'accepted', 'paid', 'declined', 'expired'] as const
