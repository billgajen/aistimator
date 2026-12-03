import type { Metadata } from 'next'
import HomePage from '../../../page'
import { pageMetadata } from '@/lib/marketing/site-pages'
import { setPagePlanCurrency } from '@/lib/marketing/plan-currency'
import { HERO_KEYS } from '@/lib/marketing/home-copy'

/** The UK twin of app/h/[h]: the ad's hero, with the plan prices in pounds (as app/gb/page.tsx). Canonical: Home's. */
export const metadata: Metadata = pageMetadata('/')
export const revalidate = 3600
export const dynamicParams = false

export function generateStaticParams() {
  return HERO_KEYS.map((h) => ({ h }))
}

export default function HomeForAdUk({ params }: { params: { h: string } }) {
  setPagePlanCurrency('GBP')
  return <HomePage params={{ h: params.h }} />
}
