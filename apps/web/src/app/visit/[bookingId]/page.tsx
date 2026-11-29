import type { Metadata } from 'next'
import { VisitPage } from '@/components/calendar/VisitPage'

export const dynamic = 'force-dynamic'

// a customer's own booking: never for a search engine
export const metadata: Metadata = { title: 'Your booking', robots: { index: false, follow: false } }

/**
 * T-217: a customer's own booking, opened from the link in its confirmation email: a visit (or a
 * call back) that has no quote behind it, so no quote page to change it from. The link is the
 * booking's id with a signature only the server can make; without it there is nothing here.
 */
export default function Page({ params, searchParams }: { params: { bookingId: string }; searchParams: { token?: string } }) {
  return <VisitPage bookingId={params.bookingId} token={typeof searchParams.token === 'string' ? searchParams.token : ''} />
}
