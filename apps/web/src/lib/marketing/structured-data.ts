/**
 * T-223 (D4): the site's structured data (JSON-LD), built and never typed.
 *
 *   Home      Organization and WebSite
 *   Pricing   SoftwareApplication, with one offer for each price of each plan
 *             the site shows, and the free start
 *   Pricing, Features, the assistant's page   FAQPage, from the questions the
 *             page itself shows (lib/marketing/answers.ts)
 *
 * Every plan name and price is read from the plan definitions
 * (packages/shared/src/plans.ts) through `sitePlans`, the same plans the
 * Pricing page draws, so a price here cannot differ from the price on the page.
 * There is no rating and no review: we have none to state.
 */
import { OPERATOR, PRODUCT_NAME, SUPPORT_EMAIL, freeOfferLabel, type PlanDefinition } from '@qolumns/shared'
import type { FaqItem } from '@/components/marketing/Faq'
import { FOOTER } from './site-copy'
import { PRICING_DESCRIPTION, UPCOMING, isLive, quotesLine, sitePlans } from './plan-claims'
import { siteOrigin, siteUrl } from './site-pages'

type Env = Record<string, string | undefined>
export type JsonLdObject = Record<string, unknown>

const CONTEXT = 'https://schema.org'
/** The product's wordmark, served by the web app (public/brand) */
const LOGO_PATH = '/brand/qolumns-wordmark.svg'
/** The currency the site's prices are in (the launch market's) */
export const SITE_CURRENCY = 'USD'

/** "49.00": a price as structured data writes it */
export const ldPrice = (cents: number): string => (cents / 100).toFixed(2)

/** Who runs the site */
export function organizationLd(env: Env = process.env): JsonLdObject {
  return {
    '@context': CONTEXT,
    '@type': 'Organization',
    '@id': `${siteOrigin(env)}/#organization`,
    name: PRODUCT_NAME,
    legalName: OPERATOR.name,
    url: siteOrigin(env),
    logo: `${siteOrigin(env)}${LOGO_PATH}`,
    email: SUPPORT_EMAIL,
    description: FOOTER.line,
  }
}

/** The site itself */
export function websiteLd(env: Env = process.env): JsonLdObject {
  return {
    '@context': CONTEXT,
    '@type': 'WebSite',
    '@id': `${siteOrigin(env)}/#website`,
    name: PRODUCT_NAME,
    url: siteOrigin(env),
    description: FOOTER.line,
    publisher: { '@id': `${siteOrigin(env)}/#organization` },
    inLanguage: 'en',
  }
}

interface Offer {
  '@type': 'Offer'
  name: string
  description: string
  price: string
  priceCurrency: string
  url: string
  category?: string
  priceSpecification?: { '@type': 'UnitPriceSpecification'; price: string; priceCurrency: string; billingDuration: string }
}

/** One plan's offers: its monthly price, and its yearly price when it has one */
export function planOffers(plan: PlanDefinition, env: Env = process.env, currency: string = SITE_CURRENCY): Offer[] {
  const url = siteUrl('/pricing', env)
  const offer = (label: string, cents: number, duration: string): Offer => ({
    '@type': 'Offer',
    name: `${plan.name}, ${label}`,
    description: quotesLine(plan),
    price: ldPrice(cents),
    priceCurrency: currency,
    url,
    category: 'subscription',
    priceSpecification: { '@type': 'UnitPriceSpecification', price: ldPrice(cents), priceCurrency: currency, billingDuration: duration },
  })
  const yearly = plan.annualPrice?.[currency]
  return [offer('monthly', plan.monthlyPrice[currency] ?? 0, 'P1M'), ...(typeof yearly === 'number' ? [offer('yearly', yearly, 'P1Y')] : [])]
}

/** The product, with the real plans and prices */
export function softwareLd(plans: PlanDefinition[] = sitePlans(), env: Env = process.env): JsonLdObject {
  const free: Offer = {
    '@type': 'Offer',
    name: 'Free start',
    // the free offer in the site's own words: its number of quotes comes from the plan definitions
    description: freeOfferLabel(),
    price: ldPrice(0),
    priceCurrency: SITE_CURRENCY,
    url: siteUrl('/signup', env),
  }
  return {
    '@context': CONTEXT,
    '@type': 'SoftwareApplication',
    name: PRODUCT_NAME,
    url: siteOrigin(env),
    description: PRICING_DESCRIPTION,
    applicationCategory: 'BusinessApplication',
    // the web always; the phone app's two stores once the app is out
    operatingSystem: isLive('app') ? `Web, ${UPCOMING.app.platform.replace(' and ', ', ')}` : 'Web',
    publisher: { '@id': `${siteOrigin(env)}/#organization` },
    offers: [free, ...plans.flatMap((plan) => planOffers(plan, env))],
  }
}

/** A page's questions, as the page shows them */
export function faqLd(items: readonly FaqItem[]): JsonLdObject {
  return {
    '@context': CONTEXT,
    '@type': 'FAQPage',
    mainEntity: items.map((item) => ({ '@type': 'Question', name: item.q, acceptedAnswer: { '@type': 'Answer', text: item.a } })),
  }
}

/** As it is written into a page: "<" is escaped, so no text can close the script element */
export function ldJson(data: JsonLdObject): string {
  return JSON.stringify(data).replace(/</g, '\\u003c')
}
