'use client'

import { useState } from 'react'
import { timingLabel, type AcceptanceDetails } from '@/lib/acceptance'
import { BookingAction } from '@/components/calendar/BookingsAgenda'

/** T-213: the time the customer booked, as the quote's page is told it */
export interface BookedOnQuote {
  id: string
  day: string
  window: string
  timeNeeded: string | null
  zone: string
}

/**
 * T-151: the customer's next-step answers, shown on the dashboard quote page.
 * T-213: when the customer picked a time, the booked time takes the place of "When suits them",
 * with Move and Cancel (the same two actions as on the Calendar page).
 */
export function AcceptanceCard({ details, booking, customerName, onChanged }: { details: AcceptanceDetails; booking?: BookedOnQuote | null; customerName?: string | null; onChanged?: (message: string) => void }) {
  const [open, setOpen] = useState<'move' | 'cancel' | null>(null)
  const quiet = 'inline-flex min-h-[44px] items-center justify-center rounded-lg border border-field bg-white px-4 text-sm font-semibold text-text-primary transition-colors hover:bg-surface'
  return (
    <div className="mb-6 rounded-lg border border-secondary/30 bg-secondary-light p-4" data-testid="acceptance-details">
      <p className="text-sm font-semibold text-text-primary">The customer accepted. Here&apos;s what they told you</p>
      <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto,1fr]">
        {booking ? (
          <>
            <dt className="text-text-muted">Booked time</dt>
            <dd className="text-text-primary" data-testid="quote-booked-time">
              <span className="font-semibold">{booking.day}</span>, arriving <span className="figure">{booking.window}</span>
              {booking.timeNeeded ? ` · ${booking.timeNeeded}` : ''}
              <span className="block text-xs text-text-muted">Times are in {booking.zone}.</span>
            </dd>
          </>
        ) : (
          <>
            <dt className="text-text-muted">When suits them</dt>
            <dd className="text-text-primary">{timingLabel(details.timing)}{details.timingNote ? ` · “${details.timingNote}”` : ''}</dd>
          </>
        )}
        <dt className="text-text-muted">Job address</dt>
        <dd className="text-text-primary">{details.address}</dd>
        <dt className="text-text-muted">Phone</dt>
        <dd className="text-text-primary">
          <a href={`tel:${details.phone.replace(/[^0-9+]/g, '')}`} className="font-semibold text-primary underline underline-offset-2">{details.phone}</a>
        </dd>
      </dl>
      {booking && (
        <div className="mt-3">
          <div className="flex flex-wrap gap-2">
            <button type="button" className={quiet} aria-expanded={open === 'move'} onClick={() => setOpen(open === 'move' ? null : 'move')} data-testid="quote-move-booking">Move</button>
            <button type="button" className={quiet} aria-expanded={open === 'cancel'} onClick={() => setOpen(open === 'cancel' ? null : 'cancel')} data-testid="quote-cancel-booking">Cancel this time</button>
          </div>
          {open && (
            <div className="mt-3 overflow-hidden rounded-lg border border-border">
              <BookingAction
                booking={{ id: booking.id, kind: 'job', customerName: customerName ?? null }}
                what={open}
                onClose={() => setOpen(null)}
                onDone={(message) => {
                  setOpen(null)
                  onChanged?.(message)
                }}
              />
            </div>
          )}
        </div>
      )}
    </div>
  )
}
