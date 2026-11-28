import Link from 'next/link'
import type { PortalBooking } from '@/lib/calendar/portal'

/**
 * T-213: Home's "Next up": the next booking on the business's calendar. Drawn only once the
 * business has a booking (and only for a business the calendar is open for).
 */
export function NextUp({ booking }: { booking: PortalBooking }) {
  return (
    <section className="mb-8 rounded-2xl bg-white p-6 shadow-warm-md" data-testid="next-up">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="font-display text-lg font-bold text-text-primary">Next up</h2>
        <Link href="/app/calendar" className="text-sm font-semibold text-primary underline underline-offset-4">All bookings</Link>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-6">
        <div className="shrink-0 sm:w-56">
          <p className="font-display text-base font-bold text-text-primary">{booking.day}</p>
          <p className="figure text-base text-text-primary">{booking.window}</p>
          {booking.timeNeeded && <p className="text-xs text-text-muted">{booking.timeNeeded}</p>}
        </div>
        <div className="min-w-0 flex-1 text-sm">
          {booking.quoteId ? (
            <Link href={`/app/quotes/${booking.quoteId}`} className="font-semibold text-primary underline underline-offset-2">
              {booking.customerName ?? 'Customer'}
            </Link>
          ) : (
            <p className="font-semibold text-text-primary">{booking.customerName ?? 'Customer'}</p>
          )}
          {booking.serviceName && <p className="text-text-primary">{booking.serviceName}</p>}
          {booking.address && <p className="text-text-secondary">{booking.address}</p>}
        </div>
      </div>
    </section>
  )
}
