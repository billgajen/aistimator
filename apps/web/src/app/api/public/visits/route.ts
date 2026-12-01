import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/server'
import { quoteTimes, customerBooking } from '@/lib/calendar/customer'
import { tellBusiness, tellCustomer } from '@/lib/calendar/notify'
import { bookTime, bookingById } from '@/lib/calendar/store'
import { fail, notThere, visitBusiness } from '@/lib/calendar/visit-route'
import { bookingToken, checkVisit, visitNeeded, visitNote } from '@/lib/calendar/visits'
import { checkContact } from '@/lib/contact-rules'
import { checkPublicRateLimit, getClientIp, rateLimitedResponse } from '@/lib/rate-limit'
import { HUMAN_CHECK_FAILED_MESSAGE, verifyTurnstileToken } from '@/lib/turnstile'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

/**
 * GET /api/public/visits?tenantKey=…
 * T-217: a business's free times for a visit of its own length. Times only: nothing about any
 * other customer. Not there for a business that does not offer visits.
 */
async function GET(request: Request) {
  const tenantKey = new URL(request.url).searchParams.get('tenantKey') ?? ''
  const rate = await checkPublicRateLimit('visit_times', { ip: getClientIp(request), tenantKey })
  if (!rate.allowed) return rateLimitedResponse(rate)
  try {
    const db = createAdminClient()
    const business = await visitBusiness(db, tenantKey)
    if (!business) return notThere()
    return NextResponse.json({ ...(await quoteTimes(db, business.state, visitNeeded(business.state))), minutes: business.minutes })
  } catch (error) {
    console.error('[Visits] times failed:', error instanceof Error ? error.name : 'unknown error')
    return fail(500, 'INTERNAL_ERROR', 'Internal server error')
  }
}

/**
 * POST /api/public/visits   { tenantKey, serviceId?, note?, name, email, phone, address, window, turnstileToken?, website? }
 * T-217: a customer books a visit without an estimate first. The same engine as every booking
 * (`bookTime`): the window is found again in what is free, and the database refuses a time that
 * overlaps anything, however close together two customers press. Kind "visit", source "customer".
 * The customer gets the confirmation with the invite and the link to change it; the business gets
 * its email and its phones.
 */
async function POST(request: Request) {
  const ip = getClientIp(request)
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  if (!body) return fail(400, 'INVALID_REQUEST', 'Something is missing. Please try again.')
  // the form's hidden field no person fills in: answered as if it worked, and nothing is done
  if (typeof body.website === 'string' && body.website.trim() !== '') return NextResponse.json({ ok: true })
  const tenantKey = typeof body.tenantKey === 'string' ? body.tenantKey : ''
  const rate = await checkPublicRateLimit('visit_book', { ip, tenantKey })
  if (!rate.allowed) return rateLimitedResponse(rate)
  try {
    const turnstile = await verifyTurnstileToken(typeof body.turnstileToken === 'string' ? body.turnstileToken : undefined, ip)
    if (!turnstile.ok) return fail(403, 'HUMAN_CHECK_FAILED', HUMAN_CHECK_FAILED_MESSAGE)
    const db = createAdminClient()
    const business = await visitBusiness(db, tenantKey)
    if (!business) return notThere()
    const check = checkVisit(body, (contact) => checkContact(contact, 'both'))
    if (!check.ok) return fail(400, 'VALIDATION_ERROR', Object.values(check.errors)[0] ?? 'Please check your details.', { fields: check.errors })
    const visit = check.value
    // what it is about: one of this business's own services, by its name (an id that is not its own is left out)
    let serviceName: string | null = null
    if (visit.serviceId) {
      const { data } = await db.from('services').select('name').eq('tenant_id', business.tenantId).eq('id', visit.serviceId).eq('active', true).maybeSingle()
      serviceName = (data as { name?: string } | null)?.name ?? null
    }
    const booked = await bookTime(db, business.state, {
      kind: 'visit',
      source: 'customer',
      window: visit.window,
      needed: visitNeeded(business.state),
      quoteId: null,
      contact: { name: visit.name, email: visit.email, phone: visit.phone, address: visit.address, note: visitNote(serviceName, visit.note) },
    })
    if (!booked.ok) {
      if (booked.code === 'taken') return fail(409, 'TIME_TAKEN', 'That time has just been taken. Please pick another.')
      return fail(500, 'CALENDAR_ERROR', 'We could not book the visit just now. Please try again.')
    }
    const row = await bookingById(db, business.tenantId, booked.bookingId)
    if (row) {
      // a visit that is booked stays booked whatever becomes of its emails (neither of these throws)
      await tellCustomer(db, { kind: 'booked', booking: row, timeZone: business.state.timeZone, cutoffHours: business.state.availability.cutoffHours })
      await tellBusiness(db, { kind: 'booked', booking: row, timeZone: business.state.timeZone })
    }
    return NextResponse.json({ ok: true, bookingId: booked.bookingId, token: bookingToken(booked.bookingId), booking: row ? customerBooking(business.state, row) : null, email: visit.email })
  } catch (error) {
    console.error('[Visits] booking failed:', error instanceof Error ? error.name : 'unknown error')
    return fail(500, 'INTERNAL_ERROR', 'Internal server error')
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
const routePOST = jsonRoute(POST)
export { routeGET as GET, routePOST as POST }
