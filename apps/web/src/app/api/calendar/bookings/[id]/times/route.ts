import { NextResponse } from 'next/server'
import { parseTimeNeeded, quoteTimeNeeded } from '@qolumns/shared'
import { quoteTimes } from '@/lib/calendar/customer'
import { calendarFor, calendarNotFound } from '@/lib/calendar/portal'
import { bookingById } from '@/lib/calendar/store'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

/**
 * GET /api/calendar/bookings/:id/times
 * T-213: where one of the business's bookings could move to: its free arrival windows, with the
 * booking's own time not counted against it. The business needs no notice from itself and may
 * look further ahead than its customers can.
 */
async function GET(_request: Request, { params }: { params: { id: string } }) {
  const cal = await calendarFor()
  if (!cal.ok) return cal.response
  try {
    const booking = await bookingById(cal.db, cal.tenantId, params.id)
    if (!booking || booking.status !== 'booked' || booking.kind === 'block') return calendarNotFound()
    const needed = parseTimeNeeded(booking.time_needed) ?? quoteTimeNeeded(null, [])
    return NextResponse.json(await quoteTimes(cal.db, cal.state, needed, { ignoreBookingId: booking.id, forBusiness: true }))
  } catch (error) {
    console.error('[Calendar] move times failed:', error instanceof Error ? error.name : 'unknown error')
    return NextResponse.json({ error: { code: 'CALENDAR_ERROR', message: 'Failed to load' } }, { status: 500 })
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
export { routeGET as GET }
