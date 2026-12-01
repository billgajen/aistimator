import type { Metadata } from 'next'
import { IOS_APP_ID } from '@/lib/app-stores'

/**
 * T-220: the business portal's own head. On an iPhone or iPad, Safari shows its Smart App Banner
 * for the app ("Open" when it is installed, "View" in the App Store when it is not). The portal
 * only: the marketing site has the stores' badges, and a customer's pages (a quote link, the
 * website form, an estimate) say nothing of the app, which is for businesses.
 */
export const metadata: Metadata = {
  itunes: { appId: IOS_APP_ID },
  // T-223: the dashboard is never for a search engine (robots.txt also keeps crawlers away from /app)
  robots: { index: false, follow: false },
}

export default function PortalLayout({ children }: { children: React.ReactNode }) {
  return children
}
