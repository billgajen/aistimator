import { NextResponse } from 'next/server'
import { unstable_noStore as noStore } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/server'
import { customerBooking, quoteTimes } from '@/lib/calendar/customer'
import { tellBusiness, tellCustomer } from '@/lib/calendar/notify'
import { bookingById, cancelBooking, customerCanChange, loadCalendar, moveBooking, type BookingRow, type CalendarState } from '@/lib/calendar/store'
import { fail, notThere } from '@/lib/calendar/visit-route'
import { bookingTokenMatches, hasOwnLink } from '@/lib/calendar/visits'
import { hasCustomBranding } from '@/lib/plan-features'
import { checkRateLimit, getClientIp, rateLimitedResponse } from '@/lib/rate-limit'
import { parseTimeNeeded } from '@qolumns/shared'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

const TOO_LATE = (business: string) => `It is too close to the time to change it here. Please contact ${business}.`

/**
 * The booking behind a customer's link. The link is the booking's id with a signature of it only
 * the server can make: a wrong or missing one is answered "not found", exactly like a booking that
 * does not exist, and a link for one booking opens no other. Only a booking with no quote has such
 * a link (one with a quote is changed from its quote page).
 */
async function byLink(request: Request, bookingId: string, token: unknown): Promise<{ ok: true; db: ReturnType<typeof createAdminClient>; booking: BookingRow; state: CalendarState; business: string } | { ok: false; response: NextResponse }> {
  const limited = await checkRateLimit('visit_actions', { ip: getClientIp(request), key: bookingId })
  if (!limited.allowed) return { ok: false, response: rateLimitedResponse(limited) as NextResponse }
  if (!bookingTokenMatches(bookingId, token)) return { ok: false, response: notThere() }
  noStore()
  const db = createAdminClient()
  const { data } = await db.from('bookings').select('tenant_id').eq('id', bookingId).maybeSingle()
  const tenantId = (data as { tenant_id?: string } | null)?.tenant_id
  if (!tenantId) return { ok: false, response: notThere() }
  const [booking, state, tenant] = await Promise.all([bookingById(db, tenantId, bookingId), loadCalendar(db, tenantId), db.from('tenants').select('name').eq('id', tenantId).maybeSingle()])
  if (!booking || !state || !hasOwnLink(booking)) return { ok: false, response: notThere() }
  return { ok: true, db, booking, state, business: (tenant.data as { name?: string } | null)?.name || 'the business' }
}

/**
 * GET /api/public/visits/:bookingId?token=…
 * T-217: a customer's own booking: when it is, whether it can still be changed, and (while it can)
 * the business's free times to move it to.
 */
async function GET(request: Request, { params }: { params: { bookingId: string } }) {
  try {
    const found = await byLink(request, params.bookingId, new URL(request.url).searchParams.get('token'))
    if (!found.ok) return found.response
    const { db, booking, state, business } = found
    const view = customerBooking(state, booking)
    const needed = parseTimeNeeded(booking.time_needed)
    return NextResponse.json({
      business,
      kind: booking.kind,
      cancelled: booking.status === 'cancelled',
      booking: view,
      address: booking.address,
      cutoffHours: state.availability.cutoffHours,
      // the badge follows the business's plan, as on its estimate page
      showPoweredBy: !(await hasCustomBranding(db, state.tenantId).catch(() => false)),
      times: view.canChange && needed ? await quoteTimes(db, state, needed, { ignoreBookingId: booking.id }) : null,
    })
  } catch (error) {
    console.error('[Visits] view failed:', error instanceof Error ? error.name : 'unknown error')
    return fail(500, 'INTERNAL_ERROR', 'Internal server error')
  }
}

async function changeable(request: Request, bookingId: string) {
  const body = (await request.json().catch(() => null)) as { token?: unknown; window?: { start?: unknown; end?: unknown } } | null
  const found = await byLink(request, bookingId, body?.token)
  if (!found.ok) return found
  if (found.booking.status !== 'booked') return { ok: false as const, response: notThere() }
  // the same cut-off as every booking: the business's own
  if (!customerCanChange(found.booking, found.state.availability.cutoffHours)) return { ok: false as const, response: fail(409, 'TOO_LATE', TOO_LATE(found.business)) }
  return { ...found, body }
}

/** PATCH /api/public/visits/:bookingId   { token, window }: move it to another free time, up to the cut-off */
async function PATCH(request: Request, { params }: { params: { bookingId: string } }) {
  try {
    const found = await changeable(request, params.bookingId)
    if (!found.ok) return found.response
    const { db, state, booking, body } = found
    const start = typeof body?.window?.start === 'string' ? body.window.start : ''
    const end = typeof body?.window?.end === 'string' ? body.window.end : ''
    if (!Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end))) return fail(400, 'VALIDATION_ERROR', 'Please pick a time.')
    const moved = await moveBooking(db, state, booking, { start, end })
    if (!moved.ok) {
      if (moved.code === 'taken') return fail(409, 'TIME_TAKEN', 'That time has just been taken. Please pick another.')
      if (moved.code === 'not_found') return notThere()
      return fail(500, 'CALENDAR_ERROR', 'We could not change the time just now. Please try again.')
    }
    const now = (await bookingById(db, state.tenantId, booking.id)) ?? booking
    await tellBusiness(db, { kind: 'moved', booking: now, timeZone: state.timeZone, previous: booking })
    await tellCustomer(db, { kind: 'moved', booking: now, timeZone: state.timeZone, cutoffHours: state.availability.cutoffHours, by: 'customer', previous: booking })
    return NextResponse.json({ booking: customerBooking(state, now) })
  } catch (error) {
    console.error('[Visits] change failed:', error instanceof Error ? error.name : 'unknown error')
    return fail(500, 'INTERNAL_ERROR', 'Internal server error')
  }
}

/** DELETE /api/public/visits/:bookingId   { token }: cancel it; the time is free again */
async function DELETE(request: Request, { params }: { params: { bookingId: string } }) {
  try {
    const found = await changeable(request, params.bookingId)
    if (!found.ok) return found.response
    const { db, state, booking } = found
    const cancelled = await cancelBooking(db, state.tenantId, booking.id, 'customer')
    if (!cancelled.ok) return cancelled.code === 'not_found' ? notThere() : fail(500, 'CALENDAR_ERROR', 'We could not cancel it just now. Please try again.')
    const now = (await bookingById(db, state.tenantId, booking.id)) ?? booking
    await tellBusiness(db, { kind: 'cancelled', booking: now, timeZone: state.timeZone })
    await tellCustomer(db, { kind: 'cancelled', booking: now, timeZone: state.timeZone, cutoffHours: state.availability.cutoffHours, by: 'customer' })
    return NextResponse.json({ cancelled: true })
  } catch (error) {
    console.error('[Visits] cancel failed:', error instanceof Error ? error.name : 'unknown error')
    return fail(500, 'INTERNAL_ERROR', 'Internal server error')
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
const routePATCH = jsonRoute(PATCH)
const routeDELETE = jsonRoute(DELETE)
export { routeGET as GET, routePATCH as PATCH, routeDELETE as DELETE }
