import { NextResponse } from 'next/server'
import { calendarFor, calendarNotFound, portalBooking } from '@/lib/calendar/portal'
import { tellCustomer } from '@/lib/calendar/notify'
import { bookingById, cancelBooking, moveBooking } from '@/lib/calendar/store'
import { syncBooking } from '@/lib/calendar/google/sync'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

/**
 * PATCH /api/calendar/bookings/:id   { action: 'move', window: { start, end } } | { action: 'cancel' } | { action: 'keep' }
 * T-228: 'keep' answers a booking flagged as deleted or moved in Google: the booking stands as it is,
 * the flag goes, and its event is written back to Google at the booked time.
 * T-213: the business moves or cancels one of its own bookings, or removes blocked time. The
 * customer of a moved or cancelled booking gets an email with the updated or cancelling invite.
 * Cancelling frees the time and leaves the quote accepted.
 */
async function PATCH(request: Request, { params }: { params: { id: string } }) {
  const cal = await calendarFor()
  if (!cal.ok) return cal.response
  const body = (await request.json().catch(() => null)) as { action?: unknown; window?: { start?: unknown; end?: unknown } } | null
  try {
    const booking = await bookingById(cal.db, cal.tenantId, params.id)
    if (!booking || booking.status !== 'booked') return calendarNotFound()

    if (body?.action === 'cancel') {
      const done = await cancelBooking(cal.db, cal.tenantId, booking.id, 'business')
      if (!done.ok) return calendarNotFound()
      const now = (await bookingById(cal.db, cal.tenantId, booking.id)) ?? booking
      if (booking.kind !== 'block') await tellCustomer(cal.db, { kind: 'cancelled', booking: now, timeZone: cal.state.timeZone, cutoffHours: cal.state.availability.cutoffHours, by: 'business' })
      return NextResponse.json({ ok: true })
    }

    if (body?.action === 'keep') {
      await cal.db.from('bookings').update({ google_flag: null, google_flag_at: null, google_synced_change: null }).eq('id', booking.id).eq('tenant_id', cal.tenantId)
      await syncBooking(cal.db, cal.tenantId, booking.id)
      return NextResponse.json({ ok: true })
    }

    if (body?.action === 'move' && booking.kind !== 'block') {
      const start = typeof body.window?.start === 'string' ? body.window.start : ''
      const end = typeof body.window?.end === 'string' ? body.window.end : ''
      if (!Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end))) {
        return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: 'Pick a time.' } }, { status: 400 })
      }
      const moved = await moveBooking(cal.db, cal.state, booking, { start, end }, { forBusiness: true })
      if (!moved.ok) {
        if (moved.code === 'taken') return NextResponse.json({ error: { code: 'TIME_TAKEN', message: 'That time is no longer free. Pick another.' } }, { status: 409 })
        return moved.code === 'not_found' ? calendarNotFound() : NextResponse.json({ error: { code: 'CALENDAR_ERROR', message: 'Could not move it. Please try again.' } }, { status: 500 })
      }
      const now = (await bookingById(cal.db, cal.tenantId, booking.id)) ?? booking
      const emailed = await tellCustomer(cal.db, { kind: 'moved', booking: now, timeZone: cal.state.timeZone, cutoffHours: cal.state.availability.cutoffHours, by: 'business', previous: booking })
      return NextResponse.json({ ok: true, emailed, booking: portalBooking(cal.state, now) })
    }

    return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: 'Nothing to do.' } }, { status: 400 })
  } catch (error) {
    console.error('[Calendar] booking change failed:', error instanceof Error ? error.name : 'unknown error')
    return NextResponse.json({ error: { code: 'CALENDAR_ERROR', message: 'Could not do that. Please try again.' } }, { status: 500 })
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePATCH = jsonRoute(PATCH)
export { routePATCH as PATCH }
