import type { Metadata } from 'next'
import { getTrade, tradeHref } from '@/lib/marketing/trades'
import { pageMetadata } from '@/lib/marketing/site-pages'
import { TradeLanding } from '@/components/marketing/TradeLanding'

// T-144: the painting page now uses the US trade template (AD-025: US first)
const trade = getTrade('painting')!

// T-223: the trade's own title and description, with its canonical address and social tags (the one list of pages)
export const metadata: Metadata = pageMetadata(tradeHref(trade))

export default function PaintingLandingPage() {
  return <TradeLanding trade={trade} />
}
