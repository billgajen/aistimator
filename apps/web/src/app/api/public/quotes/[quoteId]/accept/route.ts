import { sectionsEmailHtml } from '@/lib/sections-email'
import { createAdminClient } from '@/lib/supabase/server'
import { limitQuoteAction, limitQuoteAndBusinessActions } from '@/lib/quote-action-limit'
import { quoteTokenFilter } from '@/lib/tokens'
import { formatMoney } from '@qolumns/shared'
import { resolveCountryContext } from '@qolumns/shared/src/countries'
import { NextResponse } from 'next/server'
import { createHash } from 'crypto'
import { sendEmail, isPostmarkConfigured } from '@/lib/postmark'
import { generateQuoteAcceptedEmailHtml } from '@/lib/email-templates'
import { NO_TIME_TIMING, checkAcceptance, checkAcceptanceWithTime, timingLabel, type AcceptanceDetails } from '@/lib/acceptance'
import { calendarOpen } from '@/lib/calendar-open'
import { acceptWithTime, type AcceptWithTime } from '@/lib/calendar/accept'
import { customerBooking } from '@/lib/calendar/customer'
import { acceptedPushWithTime, bookingFacts, inviteAttachment, tellCustomer } from '@/lib/calendar/notify'
import { bookedLine } from '@/lib/calendar/words'
import { resolveBusinessEmail } from '@/lib/business-email'
import { notifyPhones } from '@/lib/push'
import { canCustomerDecide } from '@qolumns/shared'
import type { AcceptQuoteResponse, QuotePricing, TenantBranding } from '@qolumns/shared'
import { jsonRoute } from '@/lib/api-route'

/**
 * POST /api/public/quotes/:quoteId/accept
 * Accept a quote. Requires valid token in body.
 */
async function POST(
  request: Request,
  { params }: { params: { quoteId: string } }
) {
  try {
    const { quoteId } = params

    // T-173: by address, before anything is read
    const limited = await limitQuoteAction(request)
    if (limited) return limited

    const body = await request.json()
    const token = body.token

    if (!token) {
      return NextResponse.json(
        { error: { code: 'MISSING_TOKEN', message: 'Token is required' } },
        { status: 401 }
      )
    }

    // Hash the token to compare with stored hash
    const tokenHash = createHash('sha256').update(token).digest('hex')

    const supabase = createAdminClient()

    // Fetch quote with token validation
    const { data: quote, error: quoteError } = await supabase
      .from('quotes')
      .select(`
        id, tenant_id, service_id, status, quote_token_hash, token_expires_at, accepted_at, is_demo,
        customer_json, pricing_json,
        tenants!tenant_id ( id, name, region, country, currency, branding_json ),
        services!service_id ( id, name )
      `)
      .eq('id', quoteId)
      .or(quoteTokenFilter(tokenHash))
      .single()

    if (quoteError || !quote) {
      return NextResponse.json(
        { error: { code: 'QUOTE_NOT_FOUND', message: 'Quote not found or invalid token' } },
        { status: 404 }
      )
    }

    // Check token expiry
    if (quote.token_expires_at && new Date(quote.token_expires_at) < new Date()) {
      return NextResponse.json(
        { error: { code: 'TOKEN_EXPIRED', message: 'Quote link has expired' } },
        { status: 410 }
      )
    }

    // T-173: the token is good; count it for this quote and for the whole business
    const busy = await limitQuoteAndBusinessActions(quoteId, (Array.isArray(quote.tenants) ? quote.tenants[0] : quote.tenants)?.id)
    if (busy) return busy

    // Check if already accepted
    if (quote.accepted_at) {
      return NextResponse.json(
        { error: { code: 'ALREADY_ACCEPTED', message: 'Quote has already been accepted' } },
        { status: 409 }
      )
    }

    // Check if quote is in a valid state to accept
    // (T-157: an open customer question never blocks accepting)
    if (!canCustomerDecide(quote.status)) {
      return NextResponse.json(
        { error: { code: 'INVALID_STATUS', message: `Cannot accept quote with status: ${quote.status}` } },
        { status: 400 }
      )
    }

    // T-151: the next step — when suits them, the job address and a phone
    // number. The quote page always sends these; a page opened before this
    // change accepts without them, as before.
    let acceptance: AcceptanceDetails | null = null
    // T-213: a time picked from the business's free times. Only for a business the calendar is
    // open for; for every other, a body with a window is checked as it always was (and refused
    // for having no timing). The booking and the acceptance happen in one step: a time taken a
    // moment ago accepts nothing; a calendar that fails accepts the quote without a time.
    let withTime: AcceptWithTime | null = null
    if (body.details?.window !== undefined && calendarOpen(quote.tenant_id as string)) {
      const check = checkAcceptanceWithTime(body.details)
      if (!check.ok) {
        return NextResponse.json(
          { error: { code: 'VALIDATION_ERROR', message: Object.values(check.errors)[0] ?? 'Check your details', fields: check.errors } },
          { status: 400 }
        )
      }
      withTime = await acceptWithTime(supabase, {
        quote: { id: quote.id, tenant_id: quote.tenant_id as string, status: quote.status, service_id: quote.service_id as string | null, pricing_json: quote.pricing_json },
        details: check.value,
        customer: quote.customer_json as { name?: string; email?: string } | null,
      })
      if (withTime.outcome === 'taken') {
        return NextResponse.json({ error: { code: 'TIME_TAKEN', message: 'That time has just been taken. Please pick another.' } }, { status: 409 })
      }
      if (withTime.outcome === 'not_acceptable') {
        return NextResponse.json({ error: { code: 'ALREADY_ACCEPTED', message: 'Quote has already been accepted' } }, { status: 409 })
      }
      acceptance = withTime.outcome === 'booked' ? check.value : { timing: NO_TIME_TIMING, timingNote: null, address: check.value.address, phone: check.value.phone, submittedAt: check.value.submittedAt }
    } else if (body.details !== undefined) {
      const check = checkAcceptance(body.details ?? {})
      if (!check.ok) {
        return NextResponse.json(
          { error: { code: 'VALIDATION_ERROR', message: Object.values(check.errors)[0] ?? 'Check your details', fields: check.errors } },
          { status: 400 }
        )
      }
      acceptance = check.value
    }

    // Update quote status to accepted (T-213: with a booked time, the database did it in the booking's own step)
    const booked = withTime?.outcome === 'booked' ? withTime : null
    const acceptedAt = booked ? booked.acceptedAt : new Date().toISOString()
    const { error: updateError } = booked
      ? { error: null }
      : await supabase
          .from('quotes')
          .update({
            status: 'accepted',
            accepted_at: acceptedAt,
            ...(acceptance && { acceptance_json: acceptance }),
          })
          .eq('id', quoteId)

    if (updateError) {
      console.error('Failed to accept quote:', updateError)
      return NextResponse.json(
        { error: { code: 'UPDATE_FAILED', message: 'Failed to accept quote' } },
        { status: 500 }
      )
    }

    // Notify the business — never fail the acceptance if email fails
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const tenantRaw = quote.tenants as any
      const tenant = (Array.isArray(tenantRaw) ? tenantRaw[0] : tenantRaw) as {
        id: string; name: string; region?: string | null; country?: string | null; currency?: string | null; branding_json: TenantBranding | null
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const serviceRaw = quote.services as any
      const service = (Array.isArray(serviceRaw) ? serviceRaw[0] : serviceRaw) as { id: string; name: string }
      const customer = quote.customer_json as { name: string; email: string }
      const pricing = quote.pricing_json as QuotePricing | null

      // T-153: a demo quote emails no one. T-157: the one business email rule
      // (the Settings address, else the first user's account email).
      const businessEmail =
        tenant?.id && isPostmarkConfigured() && !(quote as { is_demo?: boolean }).is_demo
          ? await resolveBusinessEmail(supabase, tenant.id)
          : null
      if (businessEmail) {
        const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'
        const totalFormatted = pricing
          ? (() => {
              // T-133: tenant region decides locale + currency fallback
              const regionCtx = resolveCountryContext(tenant ?? {})
              return formatMoney(pricing.total, pricing.currency || regionCtx.currency, regionCtx.locale)
            })()
          : ''
        const htmlBody = generateQuoteAcceptedEmailHtml({
          businessName: tenant.name,
          customerName: customer?.name || 'A customer',
          serviceName: service?.name || 'your service',
          totalFormatted,
          sectionsHtml: sectionsEmailHtml(pricing, service?.name || 'Service', resolveCountryContext(tenant ?? {}).locale),
          dashboardUrl: `${appUrl}/app/quotes/${quoteId}`,
          primaryColor: tenant.branding_json?.primaryColor,
          ...(acceptance && {
            nextStep: {
              timing: timingLabel(acceptance.timing),
              timingNote: acceptance.timingNote,
              address: acceptance.address,
              phone: acceptance.phone,
              // T-213: the time the customer booked
              ...(booked && { booked: bookedLine({ start: booked.booking.window_start, end: booked.booking.window_end }, booked.state.timeZone, booked.state.locale, booked.booking.time_needed) }),
            },
          }),
        })
        // T-213: the invite for the business's own calendar, attached
        const facts = booked ? await bookingFacts(supabase, tenant.id, quoteId) : null
        await sendEmail({
          from: { kind: 'business' },
          to: businessEmail,
          subject: `Quote accepted: ${customer?.name || 'Customer'} - ${service?.name || ''}`,
          htmlBody,
          ...(booked && facts && { attachments: [inviteAttachment(booked.booking, facts, 'business', booked.state.timeZone)] }),
        })
      }
    } catch (emailError) {
      console.error('[Accept] Failed to send business notification:', emailError)
    }
    // T-196: and the business's phones, beside the email. Never throws; a demo quote notifies no one.
    await notifyPhones('accepted', quoteId, null, supabase, booked ? { say: acceptedPushWithTime(booked.booking, booked.state.timeZone, booked.state.locale) } : undefined)
    // T-213: the customer's one confirmation, with the invite. Never fails the acceptance.
    if (booked) {
      await tellCustomer(supabase, { kind: 'booked', booking: booked.booking, timeZone: booked.state.timeZone, cutoffHours: booked.state.availability.cutoffHours, token })
    }

    const response: AcceptQuoteResponse = {
      status: 'accepted',
      acceptedAt,
      ...(booked && { booking: customerBooking(booked.state, booked.booking) }),
      ...(withTime?.outcome === 'failed' && { timeNotBooked: true as const }),
    }

    return NextResponse.json(response)
  } catch (error) {
    console.error('Accept quote error:', error)
    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } },
      { status: 500 }
    )
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
