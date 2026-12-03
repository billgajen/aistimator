import type { Metadata } from 'next'
import HomePage from '../page'
import { pageMetadata } from '@/lib/marketing/site-pages'
import { setPagePlanCurrency } from '@/lib/marketing/plan-currency'

/**
 * T-226 (B4): Home for a visitor from the United Kingdom, with the plan prices in pounds. The middleware
 * rewrites `/` here for them (the address bar keeps `/`); it is the same page, built once more, so a UK
 * visitor sees £ in the first paint. Its canonical address is Home's.
 */
export const metadata: Metadata = pageMetadata('/')

// the same as Home's (a mark on it changes with the day)
export const revalidate = 3600

export default function HomePageForUk() {
  setPagePlanCurrency('GBP')
  return <HomePage />
}
