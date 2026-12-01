import type { Metadata } from 'next'

/**
 * T-223 (D2): a customer's own estimate is never for a search engine. The page
 * is drawn in the browser and cannot say so itself, so this says it for the
 * page and for the question page under it: noindex, and no link on it is
 * followed. (robots.txt also keeps crawlers away from /q/.) It draws nothing.
 */
export const metadata: Metadata = { robots: { index: false, follow: false } }

export default function QuoteLayout({ children }: { children: React.ReactNode }) {
  return children
}
