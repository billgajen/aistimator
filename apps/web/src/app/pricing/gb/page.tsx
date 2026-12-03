import type { Metadata } from 'next'
import PricingPage from '../page'
import { pageMetadata } from '@/lib/marketing/site-pages'
import { setPagePlanCurrency } from '@/lib/marketing/plan-currency'

/**
 * T-226 (B4): Pricing for a visitor from the United Kingdom, with the plan prices in pounds and the small
 * print "Prices for UK businesses". The middleware rewrites `/pricing` here for them (the address bar keeps
 * `/pricing`); it is the same page, built once more, so a UK visitor sees £ in the first paint. Its
 * canonical address is Pricing's.
 */
export const metadata: Metadata = pageMetadata('/pricing')

// the same as Pricing's (WhatsApp's mark changes with the day)
export const revalidate = 3600

export default function PricingPageForUk() {
  setPagePlanCurrency('GBP')
  return <PricingPage />
}
