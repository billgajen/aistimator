import type { Metadata } from 'next'
import HomePage from '../../page'
import { pageMetadata } from '@/lib/marketing/site-pages'
import { HERO_KEYS } from '@/lib/marketing/home-copy'

/**
 * Home with the hero matched to a Meta ad (`/?h=<key>`, lib/marketing/home-copy.ts HERO_VARIANTS). The middleware
 * rewrites `/?h=<key>` here (the address bar keeps it); one page per key, built ahead like Home. Canonical: Home's.
 */
export const metadata: Metadata = pageMetadata('/')
export const revalidate = 3600
export const dynamicParams = false

export function generateStaticParams() {
  return HERO_KEYS.map((h) => ({ h }))
}

export default function HomeForAd({ params }: { params: { h: string } }) {
  return <HomePage params={{ h: params.h }} />
}
