import { NextResponse } from 'next/server'
import { unstable_noStore as noStore } from 'next/cache'
import { APP_DOMAIN, PRODUCT_NAME } from '@qolumns/shared'
import { createAdminClient } from '@/lib/supabase/server'
import { checkRateLimit, getClientIp, rateLimitedResponse } from '@/lib/rate-limit'
import { feedSecretFrom, hashFeedSecret } from '@/lib/calendar/feed'
import { INVITE_CONTENT_TYPE, feedFile, type CalendarEvent } from '@/lib/calendar/ics'
import { upcomingBookings } from '@/lib/calendar/portal'
import { loadCalendar } from '@/lib/calendar/store'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

/**
 * GET /api/public/calendar/:secret.ics
 * T-213: a business's private calendar feed, read by its own calendar app. The secret in the
 * address is the only key: its hash finds the one business, and the feed lists that business's
 * booked and blocked time and nothing else. A wrong, replaced or closed address is a plain 404.
 * The secret is never logged.
 */
async function GET(request: Request, { params }: { params: { secret: string } }) {
  noStore()
  try {
    const limited = await checkRateLimit('quote_times', { ip: getClientIp(request) })
    if (!limited.allowed) return rateLimitedResponse(limited)
    const secret = feedSecretFrom(params.secret)
    if (!secret) return new NextResponse('Not found', { status: 404 })
    const db = createAdminClient()
    const { data } = await db.from('calendar_settings').select('tenant_id').eq('feed_secret_hash', hashFeedSecret(secret)).maybeSingle()
    const tenantId = (data as { tenant_id?: string } | null)?.tenant_id
    const state = tenantId ? await loadCalendar(db, tenantId) : null
    if (!state) return new NextResponse('Not found', { status: 404 })
    const { data: tenant } = await db.from('tenants').select('name').eq('id', state.tenantId).maybeSingle()
    const bookings = await upcomingBookings(db, state, { now: new Date(Date.now() - 30 * 86_400_000), limit: 500 })
    const stamp = new Date().toISOString()
    const events: CalendarEvent[] = bookings.map((b) => ({
      uid: `${b.id}@${APP_DOMAIN}`,
      sequence: 0,
      start: b.start,
      end: b.busyUntil,
      summary: b.kind === 'block' ? (b.note ? `Blocked: ${b.note}` : 'Blocked') : [b.customerName, b.serviceName].filter(Boolean).join(': ') || 'Booking',
      ...(b.kind !== 'block' && { description: [`Arriving ${b.window}`, b.timeNeeded ? `Time needed: ${b.timeNeeded}` : '', b.phone ? `Phone: ${b.phone}` : ''].filter(Boolean).join('\n') }),
      ...(b.address && { location: b.address }),
      stamp,
    }))
    return new NextResponse(feedFile(events, PRODUCT_NAME, `${(tenant as { name?: string } | null)?.name ?? PRODUCT_NAME} bookings`), {
      headers: { 'Content-Type': INVITE_CONTENT_TYPE, 'Cache-Control': 'private, max-age=300' },
    })
  } catch (error) {
    console.error('[Calendar] feed failed:', error instanceof Error ? error.name : 'unknown error')
    return new NextResponse('Not found', { status: 404 })
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
export { routeGET as GET }
