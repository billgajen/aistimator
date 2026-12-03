/**
 * T-223 (D5): the direct questions of Pricing, Features and the assistant's
 * page. Five to seven short questions a page, each answered in two or three
 * plain sentences, the way a person (or a search engine's or an AI's answer)
 * would ask them: what it costs, the free estimates, who sets the price, how
 * photos are used, what the assistant does and does not do, when quotes inside
 * WhatsApp are released.
 *
 * NOTHING HERE IS NEW. Every answer is a fact the site already states, and
 * where the site already has the question, the entry IS that one (Pricing's
 * own questions, Home's, the assistant's three). A figure is never typed: a
 * price, a number of quotes or of minutes comes from the plan definitions
 * (packages/shared/src/plans.ts), the free offer from `FREE_ALLOWANCE`, and
 * WhatsApp's date from its one config value (lib/marketing/whatsapp-release.ts).
 * No customer numbers. Nothing says quotes inside WhatsApp are live before they
 * are, and nothing says the assistant answers a phone: customers talk to her on
 * the web.
 *
 * A sentence about what the product reads or works out is written through
 * `says`, like every claim on the site (lib/marketing/ai-claims.ts).
 *
 * The same lists are the pages' FAQPage structured data
 * (lib/marketing/structured-data.ts) and the questions in /llms.txt, so the
 * page, the structured data and the text file cannot say different things.
 */
import { ASSISTANT, ASSISTANT_NAME, PRODUCT_NAME, formatMoney, planTaxNote, type PlanCurrency, type PlanDefinition } from '@qolumns/shared'
import { pagePlanCurrency } from './plan-currency'
import type { FaqItem } from '@/components/marketing/Faq'
import { says } from './ai-claims'
import { FAQ as HOME_FAQ } from './home-copy'
import { minutesSentence } from './launch'
import { MURPH_FAQ, murphMinutes } from './murph-copy'
import { PLUS_TAX, quotesLine, sitePlans, upcomingFaq } from './plan-claims'
import { PRICING_FAQ } from './pricing-copy'

/** A page has at least this many direct questions, and at most this many */
export const ANSWERS_MIN = 5
export const ANSWERS_MAX = 7

/** "$49": whole dollars when there are no cents */
export const planDollars = (cents: number, currency = 'USD'): string => formatMoney(cents / 100, currency, 'en-US', { decimals: cents % 100 === 0 ? 0 : 2 })

/** "a, b and c" */
const list = (parts: string[]): string => (parts.length <= 1 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`)

/** "$49 a month or $490 a year": one plan's prices, from its definition */
export function planPriceWords(plan: PlanDefinition, currency = 'USD'): string {
  const yearly = plan.annualPrice?.[currency]
  return `${planDollars(plan.monthlyPrice[currency] ?? 0, currency)} a month${typeof yearly === 'number' ? ` or ${planDollars(yearly, currency)} a year` : ''}`
}

/**
 * What it costs, in three sentences, from the plans the site shows. T-226 (B4): in the page's plan currency
 * (pounds on the UK twin of Pricing, with no tax words: plans.ts PLAN_TAX).
 */
export function costAnswer(plans: PlanDefinition[] = sitePlans(), currency: PlanCurrency = pagePlanCurrency()): string {
  const tax = planTaxNote(currency, PLUS_TAX)
  const prices = `${list(plans.map((plan) => `${plan.name} is ${planPriceWords(plan, currency)}`))}${tax ? `, ${tax}` : ''}.`
  const quotes = `That covers ${list(plans.map((plan) => `${quotesLine(plan).replace(/^No limit/, 'no limit')} on ${plan.name}`))}.`
  return `${prices} ${quotes} Subscription only: no commission, no per-lead fees.`
}

/** Home's own questions, by what they ask (a test holds that each is still there) */
const homeQuestion = (q: string): FaqItem[] => HOME_FAQ.filter((item) => item.q === q).map((item) => ({ q: item.q, a: item.a }))
export const HOME_QUESTIONS = { website: 'Do I need a website?', approve: 'Can I approve before the customer accepts?' } as const

/**
 * Pricing: what it costs, then the page's own five questions, then WhatsApp (Home's own question
 * about it, which carries the release date until the day).
 */
export function pricingAnswers(today: Date = new Date(), plans: PlanDefinition[] = sitePlans(), currency: PlanCurrency = pagePlanCurrency()): FaqItem[] {
  return [{ q: `How much does ${PRODUCT_NAME} cost?`, a: costAnswer(plans, currency) }, ...PRICING_FAQ, ...upcomingFaq(today).slice(0, 1)]
}

/** Features: what it does, who sets the price, how photos are used, then Home's questions on approving, a website, WhatsApp and the app */
export function featuresAnswers(today: Date = new Date()): FaqItem[] {
  return [
    {
      q: `What does ${PRODUCT_NAME} do?`,
      a: says(
        ['photo-notes', 'pricing-engine'],
        `${PRODUCT_NAME} gives your customers an instant estimate in your own prices. They answer a few questions and send photos, on your website or through your quote link, and see the price straight away. The AI works out the job, and the price comes from your own price list.`
      ),
    },
    {
      q: 'Who sets the price?',
      a: says(['photo-notes', 'pricing-engine'], 'You do. Every price is calculated from the prices you set, and the same job always gets the same price. The AI works out the job and never decides a price.'),
    },
    {
      q: 'How are my customer’s photos used?',
      a: says(
        ['label-reading', 'confirm-question', 'photo-measurement'],
        'To work out the job. It reads the size off a tank label, a rating plate or a panel and checks the reading with your customer, and for exterior painting it works out the wall area from their photos. Photos are stored privately and used only to prepare the estimate.'
      ),
    },
    ...homeQuestion(HOME_QUESTIONS.approve),
    ...homeQuestion(HOME_QUESTIONS.website),
    ...upcomingFaq(today),
  ]
}

/**
 * The assistant's page: her three questions from Home (without the link to the page they are now
 * on), then what she does not do, how she learns a business, whether calls are recorded, and her
 * minutes. Shown, like the page, only once she is open to every business.
 */
export function murphAnswers(plans: PlanDefinition[] = sitePlans()): FaqItem[] {
  return [
    ...MURPH_FAQ.map((item) => ({ q: item.q, a: item.a })),
    {
      q: `What does ${ASSISTANT_NAME} not do?`,
      a: says(
        ['assistant-call', 'pricing-engine'],
        'She never works a price out herself, and she does not guess or promise for you. What she cannot find she does not make up: she says the team will confirm it, and it comes to you with what to do next. Calls with her happen on the web, so your own phone number is untouched.'
      ),
    },
    {
      q: `How does ${ASSISTANT_NAME} learn my business?`,
      a: says(
        ['assistant-call'],
        'You give her your website address, your documents and notes in your own words. She shows you what she learned as short facts, and you change or delete anything that is wrong. Nothing is used on a call until you confirm it.'
      ),
    },
    {
      q: 'Are calls recorded?',
      a: `No audio is kept: calls are transcribed, not recorded. The written call and her notes are yours to see, and are deleted after ${ASSISTANT.keepDays} days.`,
    },
    {
      q: `How many minutes of ${ASSISTANT_NAME} do I get?`,
      a: `${minutesSentence(plans)} ${murphMinutes(plans).free} A minute is counted only while she is on a call.`,
    },
  ]
}

/** The headings over the questions (Pricing keeps its own: PRICING_FAQ_HEADING) */
export const ANSWERS_HEADING = {
  features: 'Questions, answered plainly',
  murph: `Questions about ${ASSISTANT_NAME}`,
} as const
