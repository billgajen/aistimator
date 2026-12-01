import { NextResponse } from 'next/server'
import { canCustomerDecide, parseTimeNeeded, quoteTimeNeeded } from '@qolumns/shared'
import { createAdminClient } from '@/lib/supabase/server'
import { checkRateLimit, getClientIp, rateLimitedResponse } from '@/lib/rate-limit'
import { neededOf, quoteTimes } from '@/lib/calendar/customer'
import { notFound, quoteByLink } from '@/lib/calendar/public-quote'
import { bookingOfQuote, customerCanChange, customersCanPick, loadCalendar } from '@/lib/calendar/store'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

/**
 * GET /api/public/quotes/:quoteId/times?token=…
 * T-213: the business's free arrival windows for this quote, for a customer who holds its link.
 *
 * - Before accepting: the times the job fits in, when the business lets customers pick.
 * - After accepting with a time (`change=1`): the same, with the customer's own booking not
 *   counted against them, until the business's cut-off.
 *
 * It answers TIMES ONLY: instants and the business's time zone. Nothing about what fills the
 * other times, and never another customer's name, address or booking. For a business the calendar
 * is not open for, the route is not there (404).
 */
async function GET(request: Request, { params }: { params: { quoteId: string } }) {
  try {
    const byAddress = await checkRateLimit('quote_times', { ip: getClientIp(request) })
    if (!byAddress.allowed) return rateLimitedResponse(byAddress)
    const url = new URL(request.url)
    const supabase = createAdminClient()
    const linked = await quoteByLink(supabase, params.quoteId, url.searchParams.get('token'))
    if (!linked.ok) return linked.response
    const { quote } = linked
    const byQuote = await checkRateLimit('quote_times', { key: quote.id })
    if (!byQuote.allowed) return rateLimitedResponse(byQuote)

    const state = await loadCalendar(supabase, quote.tenant_id)
    if (!state || !state.saved) return notFound()

    if (url.searchParams.get('change') === '1') {
      const booking = await bookingOfQuote(supabase, quote.tenant_id, quote.id)
      if (!booking || !customerCanChange(booking, state.availability.cutoffHours)) return notFound()
      const needed = parseTimeNeeded(booking.time_needed) ?? quoteTimeNeeded(null, [])
      return NextResponse.json(await quoteTimes(supabase, state, needed, { ignoreBookingId: booking.id }))
    }

    if (!customersCanPick(state) || !canCustomerDecide(quote.status)) return notFound()
    const needed = await neededOf(supabase, quote)
    if (needed.kind === 'longer') return notFound()
    return NextResponse.json(await quoteTimes(supabase, state, needed))
  } catch (error) {
    console.error('[Calendar] times failed:', error instanceof Error ? error.name : 'unknown error')
    return NextResponse.json({ error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } }, { status: 500 })
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
export { routeGET as GET }
