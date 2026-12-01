import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/server'
import { limitQuoteAction, limitQuoteAndBusinessActions } from '@/lib/quote-action-limit'
import { customerBooking } from '@/lib/calendar/customer'
import { tellBusiness, tellCustomer } from '@/lib/calendar/notify'
import { notFound, quoteByLink } from '@/lib/calendar/public-quote'
import { bookingById, bookingOfQuote, cancelBooking, customerCanChange, loadCalendar, moveBooking } from '@/lib/calendar/store'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

const TOO_LATE = (business: string) => `It is too close to the time to change it here. Please contact ${business}.`

async function load(request: Request, quoteId: string) {
  const limited = await limitQuoteAction(request)
  if (limited) return { ok: false as const, response: limited }
  const body = (await request.json().catch(() => null)) as { token?: unknown; window?: { start?: unknown; end?: unknown } } | null
  const supabase = createAdminClient()
  const linked = await quoteByLink(supabase, quoteId, body?.token)
  if (!linked.ok) return { ok: false as const, response: linked.response }
  const busy = await limitQuoteAndBusinessActions(quoteId, linked.quote.tenant_id)
  if (busy) return { ok: false as const, response: busy }
  const state = await loadCalendar(supabase, linked.quote.tenant_id)
  if (!state) return { ok: false as const, response: notFound() }
  const booking = await bookingOfQuote(supabase, linked.quote.tenant_id, quoteId)
  if (!booking) return { ok: false as const, response: notFound() }
  if (!customerCanChange(booking, state.availability.cutoffHours)) {
    const { data } = await supabase.from('tenants').select('name').eq('id', linked.quote.tenant_id).maybeSingle()
    return { ok: false as const, response: NextResponse.json({ error: { code: 'TOO_LATE', message: TOO_LATE((data as { name?: string } | null)?.name || 'the business') } }, { status: 409 }) }
  }
  return { ok: true as const, supabase, state, booking, body, token: body?.token as string }
}

/**
 * PATCH /api/public/quotes/:quoteId/booking   { token, window: { start, end } }
 * T-213: the customer moves their booking to another free window, up to the business's cut-off.
 * The same all-or-nothing rule as booking: a time taken a moment ago changes nothing.
 */
async function PATCH(request: Request, { params }: { params: { quoteId: string } }) {
  try {
    const found = await load(request, params.quoteId)
    if (!found.ok) return found.response
    const { supabase, state, booking, body, token } = found
    const start = typeof body?.window?.start === 'string' ? body.window.start : ''
    const end = typeof body?.window?.end === 'string' ? body.window.end : ''
    if (!Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end))) {
      return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: 'Please pick a time.' } }, { status: 400 })
    }
    const moved = await moveBooking(supabase, state, booking, { start, end })
    if (!moved.ok) {
      if (moved.code === 'taken') return NextResponse.json({ error: { code: 'TIME_TAKEN', message: 'That time has just been taken. Please pick another.' } }, { status: 409 })
      if (moved.code === 'not_found') return notFound()
      return NextResponse.json({ error: { code: 'CALENDAR_ERROR', message: 'We could not change the time just now. Please try again.' } }, { status: 500 })
    }
    const now = (await bookingById(supabase, state.tenantId, booking.id)) ?? booking
    await tellBusiness(supabase, { kind: 'moved', booking: now, timeZone: state.timeZone, previous: booking })
    await tellCustomer(supabase, { kind: 'moved', booking: now, timeZone: state.timeZone, cutoffHours: state.availability.cutoffHours, by: 'customer', previous: booking, token })
    return NextResponse.json({ booking: customerBooking(state, now) })
  } catch (error) {
    console.error('[Calendar] change failed:', error instanceof Error ? error.name : 'unknown error')
    return NextResponse.json({ error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } }, { status: 500 })
  }
}

/**
 * DELETE /api/public/quotes/:quoteId/booking   { token }
 * T-213: the customer cancels their booked time. The time is free again; the quote stays accepted.
 */
async function DELETE(request: Request, { params }: { params: { quoteId: string } }) {
  try {
    const found = await load(request, params.quoteId)
    if (!found.ok) return found.response
    const { supabase, state, booking, token } = found
    const cancelled = await cancelBooking(supabase, state.tenantId, booking.id, 'customer')
    if (!cancelled.ok) return cancelled.code === 'not_found' ? notFound() : NextResponse.json({ error: { code: 'CALENDAR_ERROR', message: 'We could not cancel the time just now. Please try again.' } }, { status: 500 })
    const now = (await bookingById(supabase, state.tenantId, booking.id)) ?? booking
    await tellBusiness(supabase, { kind: 'cancelled', booking: now, timeZone: state.timeZone })
    await tellCustomer(supabase, { kind: 'cancelled', booking: now, timeZone: state.timeZone, cutoffHours: state.availability.cutoffHours, by: 'customer', token })
    return NextResponse.json({ cancelled: true })
  } catch (error) {
    console.error('[Calendar] cancel failed:', error instanceof Error ? error.name : 'unknown error')
    return NextResponse.json({ error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } }, { status: 500 })
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePATCH = jsonRoute(PATCH)
const routeDELETE = jsonRoute(DELETE)
export { routePATCH as PATCH, routeDELETE as DELETE }
