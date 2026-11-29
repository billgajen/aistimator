/**
 * T-217: what the public site may say about the AI Assistant and the calendar, and WHEN.
 *
 * The owner's decision (29 Nov 2026): both stay open only for the test businesses until launch,
 * and the site says nothing of either until a new business can use it. So each is on the site
 * only when its switch is "all": ASSISTANT_OPEN=all, CALENDAR_OPEN=all. A list of business ids
 * (what the switches hold before launch) shows nothing, and there is no "coming soon" for either:
 * a section is there or it is not.
 *
 * `launched` is the ONE place that rule is read. Home, Features, the plan cards and the trade
 * pages all ask it, so the day the switch is set to "all" (and the site is deployed with it) every
 * one of them changes together, and none of them can describe something a new business cannot use.
 *
 * The words themselves are below. Every sentence about what the assistant does is written through
 * `says` and rests on the inventory's `assistant-call` row (Docs/design/ai-capabilities.md). Her
 * name is the one shared constant; her minutes are the plans' own figures.
 */
import { ASSISTANT, ASSISTANT_NAME, type PlanDefinition } from '@qolumns/shared'
import { says } from './ai-claims'

export type LaunchFeature = 'assistant' | 'calendar'

type Env = Record<string, string | undefined>

/** Is a switch set to everyone? Exactly "all" (as one of its comma-separated names): a list of business ids is not. */
export function openToAll(value: string | null | undefined): boolean {
  return (value ?? '')
    .split(',')
    .map((name) => name.trim())
    .includes('all')
}

/** May the public site describe this? Only when a business that signs up today can use it. */
export function launched(feature: LaunchFeature, env: Env = process.env): boolean {
  return openToAll(feature === 'assistant' ? env.ASSISTANT_OPEN : env.CALENDAR_OPEN)
}

/** The features the site may describe today, in the order it shows them */
export const launchedFeatures = (env: Env = process.env): LaunchFeature[] => (['assistant', 'calendar'] as const).filter((feature) => launched(feature, env))

export interface LaunchSection {
  id: LaunchFeature
  title: string
  /** Two or three plain lines */
  lines: readonly string[]
  /** What a screen reader hears for the section's picture */
  screen: string
}

/** "Starter includes 30 minutes a month and Pro 120." From the plans' own figures. */
export function minutesSentence(plans: readonly PlanDefinition[]): string {
  const parts = plans.map((plan) => `${plan.name} ${plans.indexOf(plan) === 0 ? 'includes ' : ''}${plan.assistantMinutes ?? ASSISTANT.otherPlanMinutes}${plans.indexOf(plan) === 0 ? ' minutes a month' : ''}`)
  return parts.length === 0 ? '' : `${parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`}.`
}

export const LAUNCH_COPY: Record<LaunchFeature, { title: string; lines: (plans: readonly PlanDefinition[]) => string[]; screen: string; planLine: string; tradeLine: string }> = {
  assistant: {
    title: says(['assistant-call'], `${ASSISTANT_NAME}, your AI assistant, answers your customers when you cannot.`),
    lines: (plans) => [
      says(['assistant-call', 'pricing-engine'], 'Your customers talk to her by voice from your quote link, your website form or their estimate. Every price she gives comes from your own price list.'),
      says(['assistant-call'], 'She books a visit into your calendar or takes a message, and tells you at once when something is urgent.'),
      `After each call her notes arrive by email. ${minutesSentence(plans)}`.trim(),
    ],
    screen: 'A business’s quote link, opening on three large choices: get an instant estimate, talk to the assistant, book a visit.',
    planLine: '',
    tradeLine: `${ASSISTANT_NAME} answers your customers’ calls on the web, in your prices, and books visits into your calendar.`,
  },
  calendar: {
    title: 'Your customer picks the time when they accept.',
    lines: () => [
      'You set your working hours once. A customer who accepts an estimate chooses an arrival time from what is free.',
      'Two customers can never be given the same time, and each gets a calendar invite and a reminder the day before.',
      'They can book a visit before any estimate too, and change or cancel up to the cut-off you choose.',
    ],
    screen: 'The time picker a customer sees: the three soonest free arrival times as large choices, and “More dates” under them.',
    planLine: 'Customers pick a time from your calendar when they accept',
    tradeLine: 'When a customer accepts, they pick an arrival time from your calendar.',
  },
}

/** The sections the site shows today, with their words */
export function launchSections(plans: readonly PlanDefinition[], env: Env = process.env): LaunchSection[] {
  return launchedFeatures(env).map((id) => ({ id, title: LAUNCH_COPY[id].title, lines: LAUNCH_COPY[id].lines(plans), screen: LAUNCH_COPY[id].screen }))
}

/** One line for a trade page: what is launched, said once each. Empty until something is. */
export const tradeLines = (env: Env = process.env): string[] => launchedFeatures(env).map((feature) => LAUNCH_COPY[feature].tradeLine)

/** Home's heading over the launched sections */
export const LAUNCH_HEADING = 'Open when you are not'
