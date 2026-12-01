import { NextResponse } from 'next/server'
import { PRODUCT_NAME } from '@qolumns/shared'
import { createAdminClient } from '@/lib/supabase/server'
import { checkRateLimit, getClientIp, rateLimitedResponse } from '@/lib/rate-limit'
import { INVITE_CONTENT_TYPE, INVITE_FILE_NAME, inviteFile } from '@/lib/calendar/ics'
import { bookingEvent, bookingFacts } from '@/lib/calendar/notify'
import { notFound, quoteByLink } from '@/lib/calendar/public-quote'
import { bookingOfQuote, loadCalendar } from '@/lib/calendar/store'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

/**
 * GET /api/public/quotes/:quoteId/booking/invite?token=…
 * T-213: "Add to my calendar" on the accepted page: the booking's invite (.ics), for a customer
 * who holds the quote's link. The same file as the one attached to their confirmation.
 */
async function GET(request: Request, { params }: { params: { quoteId: string } }) {
  try {
    const byAddress = await checkRateLimit('quote_times', { ip: getClientIp(request) })
    if (!byAddress.allowed) return rateLimitedResponse(byAddress)
    const supabase = createAdminClient()
    const linked = await quoteByLink(supabase, params.quoteId, new URL(request.url).searchParams.get('token'))
    if (!linked.ok) return linked.response
    const state = await loadCalendar(supabase, linked.quote.tenant_id)
    if (!state) return notFound()
    const [booking, facts] = await Promise.all([bookingOfQuote(supabase, linked.quote.tenant_id, linked.quote.id), bookingFacts(supabase, linked.quote.tenant_id, linked.quote.id)])
    if (!booking || !facts) return notFound()
    return new NextResponse(inviteFile(bookingEvent(booking, facts, 'customer', state.timeZone), PRODUCT_NAME), {
      headers: { 'Content-Type': INVITE_CONTENT_TYPE, 'Content-Disposition': `attachment; filename="${INVITE_FILE_NAME}"`, 'Cache-Control': 'private, no-store' },
    })
  } catch (error) {
    console.error('[Calendar] invite failed:', error instanceof Error ? error.name : 'unknown error')
    return NextResponse.json({ error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } }, { status: 500 })
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
export { routeGET as GET }
