/**
 * T-213: who is told about a booking, and with what. Server only.
 *
 *   booked     the customer gets one confirmation with the invite; the business's "accepted" email
 *              and push (the accept route's own) carry the time
 *   moved      by the customer: the business gets an email and a push, the customer a confirmation
 *              by the business: the customer gets the updated invite
 *   cancelled  the same two ways, with the cancelling invite
 *   reminder   the customer, once, the day before (the daily job)
 *
 * Nothing here ever throws: a booking that is made stays made whatever happens to its email. A
 * demo quote emails no one, as everywhere else.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { APP_DOMAIN, PRODUCT_NAME, type TenantBranding } from '@qolumns/shared'
import { regionFor } from '@qolumns/shared/src/countries'
import { businessReplyTo, resolveBusinessEmail } from '@/lib/business-email'
import { businessPhoneOf } from '@/lib/business-phone'
import { customerEmailBrand } from '@/lib/customer-email-brand'
import { isPostmarkConfigured, sendEmail, type EmailAttachment } from '@/lib/postmark'
import { notifyPhones, notifyPhonesOfBooking } from '@/lib/push'
import { generateQuoteToken, getTokenExpiry } from '@/lib/tokens'
import { CALENDAR } from './availability'
import { bookingEmailSubject, generateBookingChangedEmailHtml, generateBookingEmailHtml, generateVisitBookedEmailHtml, type BookingEmailKind, type BookingEmailTime } from './email-templates'
import { INVITE_CONTENT_TYPE, INVITE_FILE_NAME, inviteFile, type CalendarEvent } from './ics'
import type { BookingRow } from './store'
import { bookingUrl, hasOwnLink } from './visits'
import { aboutLabel, dayLabel, windowDate, windowLabel, zoneLabel } from './words'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

type Slot = Pick<BookingRow, 'window_start' | 'window_end'>

export interface BookingFacts {
  /** Empty for a booking with no quote (a visit or a call back booked by the assistant, T-214) */
  quoteId: string
  tenantId: string
  businessName: string
  branding: TenantBranding | null
  locale: string
  customerName: string
  customerEmail: string | null
  serviceName: string
  address: string | null
  phone: string | null
  isDemo: boolean
  /** T-220: the business's own phone number (Settings), when it has given one */
  businessPhone?: string | null
}

const one = <T>(value: T | T[] | null | undefined): T | null => (Array.isArray(value) ? (value[0] ?? null) : (value ?? null))

/** What an email about a quote's booking needs to know */
export async function bookingFacts(db: Db, tenantId: string, quoteId: string): Promise<BookingFacts | null> {
  const { data } = await db
    .from('quotes')
    .select('id, tenant_id, customer_json, acceptance_json, is_demo, tenants!tenant_id ( id, name, region, country, branding_json, is_demo, business_phone ), services!service_id ( name )')
    .eq('id', quoteId)
    .eq('tenant_id', tenantId)
    .maybeSingle()
  if (!data) return null
  const row = data as unknown as {
    id: string
    tenant_id: string
    customer_json: { name?: string; email?: string; phone?: string } | null
    acceptance_json: { address?: string; phone?: string } | null
    is_demo?: boolean | null
    tenants: unknown
    services: unknown
  }
  const tenant = one(row.tenants as { name?: string; region?: string | null; country?: string | null; branding_json?: TenantBranding | null; is_demo?: boolean | null; business_phone?: string | null } | null)
  return {
    quoteId: row.id,
    tenantId: row.tenant_id,
    businessName: tenant?.name || 'the business',
    branding: tenant?.branding_json ?? null,
    locale: regionFor(tenant?.region, tenant?.country).locale,
    customerName: row.customer_json?.name || 'there',
    customerEmail: row.customer_json?.email || null,
    serviceName: one(row.services as { name?: string } | null)?.name || 'your job',
    address: row.acceptance_json?.address || null,
    phone: row.acceptance_json?.phone || row.customer_json?.phone || null,
    isDemo: row.is_demo === true || tenant?.is_demo === true,
    businessPhone: businessPhoneOf(tenant?.business_phone).phone,
  }
}

/**
 * T-214: what an email about a booking with NO quote needs to know (a visit or a call back the
 * assistant booked): the business from its own row, the customer from the booking's contact fields.
 */
export async function bookingFactsWithoutQuote(db: Db, booking: BookingRow): Promise<BookingFacts | null> {
  const { data } = await db.from('tenants').select('id, name, region, country, branding_json, is_demo, business_phone').eq('id', booking.tenant_id).maybeSingle()
  const tenant = data as { id: string; name?: string; region?: string | null; country?: string | null; branding_json?: TenantBranding | null; is_demo?: boolean | null; business_phone?: string | null } | null
  if (!tenant) return null
  return {
    quoteId: '',
    tenantId: tenant.id,
    businessName: tenant.name || 'the business',
    branding: tenant.branding_json ?? null,
    locale: regionFor(tenant.region, tenant.country).locale,
    customerName: booking.contact_name || 'there',
    customerEmail: booking.contact_email || null,
    serviceName: booking.kind === 'call_back' ? 'A call back' : 'A visit',
    address: booking.address || null,
    phone: booking.contact_phone || null,
    isDemo: tenant.is_demo === true,
    businessPhone: businessPhoneOf(tenant.business_phone).phone,
  }
}

/** A booked time in the words every email uses */
export function emailTime(slot: Slot, timeZone: string, locale: string, timeNeeded?: string | null): BookingEmailTime {
  const window = { start: slot.window_start, end: slot.window_end }
  return {
    day: dayLabel(windowDate(window, timeZone), locale),
    window: windowLabel(window, timeZone),
    about: timeNeeded === undefined ? null : aboutLabel(timeNeeded),
    zone: zoneLabel(timeZone, locale, new Date(slot.window_start)),
  }
}

/** The invite for a booking, as the customer or as the business keeps it */
export function bookingEvent(booking: BookingRow, facts: Pick<BookingFacts, 'businessName' | 'customerName' | 'serviceName' | 'address' | 'phone' | 'locale'>, audience: 'customer' | 'business', timeZone: string): CalendarEvent {
  const time = emailTime(booking, timeZone, facts.locale, booking.time_needed)
  const arriving = `Arriving ${time.window} (${time.zone})${time.about ? `, ${time.about}` : ''}.`
  return {
    uid: `${booking.id}@${APP_DOMAIN}`,
    sequence: booking.change_count,
    start: booking.window_start,
    end: booking.busy_until,
    summary: audience === 'customer' ? `${facts.businessName}: ${facts.serviceName}` : `${facts.customerName}: ${facts.serviceName}`,
    description: audience === 'customer' ? arriving : [arriving, facts.phone ? `Phone: ${facts.phone}` : ''].filter(Boolean).join('\n'),
    ...(facts.address && { location: facts.address }),
    cancelled: booking.status === 'cancelled',
    stamp: booking.updated_at,
  }
}

export function inviteAttachment(booking: BookingRow, facts: BookingFacts, audience: 'customer' | 'business', timeZone: string): EmailAttachment {
  return { name: INVITE_FILE_NAME, content: inviteFile(bookingEvent(booking, facts, audience, timeZone), PRODUCT_NAME), contentType: INVITE_CONTENT_TYPE }
}

/** "You can change or cancel this time up to 24 hours before." T-217: a booking with no quote is changed from its own link, in this email. */
export function changeNote(cutoffHours: number, from: 'quote_page' | 'link' = 'quote_page'): string {
  const until = cutoffHours % 24 === 0 && cutoffHours >= 24 ? `${cutoffHours / 24 === 1 ? '24 hours' : `${cutoffHours / 24} days`}` : `${cutoffHours} hours`
  return from === 'link' ? `You can change or cancel this time with the button below, up to ${until} before.` : `You can change or cancel this time from your quote page up to ${until} before.`
}

/**
 * A link to the customer's quote page. With the customer's own token (they are on the page) that
 * link; otherwise a new one, as the reminder of an unanswered quote makes (the links the customer
 * already has keep working: the database keeps every earlier token, T-157).
 */
async function quoteLink(db: Db, quoteId: string, token?: string | null): Promise<string | null> {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'
  if (token) return `${appUrl}/q/${quoteId}?token=${encodeURIComponent(token)}`
  const made = generateQuoteToken()
  const { error } = await db.from('quotes').update({ quote_token_hash: made.hash, token_expires_at: getTokenExpiry().toISOString() }).eq('id', quoteId)
  return error ? null : `${appUrl}/q/${quoteId}?token=${made.token}`
}

export interface TellInput {
  kind: BookingEmailKind
  booking: BookingRow
  timeZone: string
  cutoffHours: number
  /** Who moved or cancelled it */
  by?: 'customer' | 'business'
  /** The time before a move */
  previous?: Slot | null
  /** The customer's own link token, when they did this from their quote page */
  token?: string | null
  facts?: BookingFacts | null
}

/** The customer's email about their booking. Never throws; answers whether one was sent. */
export async function tellCustomer(db: Db, input: TellInput): Promise<boolean> {
  try {
    const { booking } = input
    if (!isPostmarkConfigured()) return false
    const facts = input.facts ?? (booking.quote_id ? await bookingFacts(db, booking.tenant_id, booking.quote_id) : await bookingFactsWithoutQuote(db, booking))
    if (!facts || facts.isDemo || !facts.customerEmail) return false
    const time = emailTime(booking, input.timeZone, facts.locale, booking.time_needed)
    const stillChangeable = Date.parse(booking.window_start) - Date.now() > input.cutoffHours * 3_600_000
    // the sender's name is the tenant record's own name
    const tenant = { name: facts.businessName }
    const htmlBody = generateBookingEmailHtml({
      kind: input.kind,
      businessName: facts.businessName,
      customerName: facts.customerName,
      serviceName: facts.serviceName,
      time,
      previous: input.previous ? emailTime(input.previous, input.timeZone, facts.locale) : null,
      address: facts.address,
      by: input.by,
      // T-217: a booking with no quote has its own page, opened by its own link
      changeNote: stillChangeable ? changeNote(input.cutoffHours, hasOwnLink(booking) ? 'link' : 'quote_page') : null,
      quoteViewUrl: booking.quote_id ? await quoteLink(db, booking.quote_id, input.token) : null,
      bookingUrl: hasOwnLink(booking) ? bookingUrl(booking.id) : null,
      primaryColor: facts.branding?.primaryColor,
      brand: await customerEmailBrand(db, facts.tenantId, facts.branding),
      invite: input.kind !== 'reminder',
      businessPhone: facts.businessPhone ?? null,
    })
    const result = await sendEmail({
      from: { kind: 'customer', businessName: tenant.name },
      to: facts.customerEmail,
      subject: bookingEmailSubject(input.kind, facts.businessName, time.day),
      htmlBody,
      tag: `booking-${input.kind}`,
      replyTo: await businessReplyTo(facts.tenantId),
      ...(input.kind !== 'reminder' && { attachments: [inviteAttachment(booking, facts, 'customer', input.timeZone)] }),
    })
    return result.success
  } catch (error) {
    console.error('[Calendar] customer email failed:', error instanceof Error ? error.name : 'unknown error')
    return false
  }
}

/**
 * T-217: the business's email and push about a VISIT WITH NO QUOTE that a customer booked, moved or
 * cancelled from the quote link. "Like an accepted booking": an email with the invite, and the
 * phones on the "Accepted estimates" switch. Never throws.
 */
async function tellBusinessOfVisit(db: Db, input: { kind: 'booked' | 'moved' | 'cancelled'; booking: BookingRow; timeZone: string; previous?: Slot | null }): Promise<void> {
  const { booking } = input
  let facts: BookingFacts | null = null
  try {
    facts = await bookingFactsWithoutQuote(db, booking)
    if (!facts || facts.isDemo) return
    const to = isPostmarkConfigured() ? await resolveBusinessEmail(db, facts.tenantId) : null
    if (to) {
      const dashboardUrl = `${process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'}/app/calendar`
      const time = emailTime(booking, input.timeZone, facts.locale, booking.time_needed)
      await sendEmail({
        from: { kind: 'business' },
        to,
        subject: input.kind === 'booked' ? `Visit booked: ${facts.customerName}, ${time.day}` : input.kind === 'moved' ? `Visit moved: ${facts.customerName}, now ${time.day}` : `Visit cancelled: ${facts.customerName}, ${time.day}`,
        htmlBody:
          input.kind === 'booked'
            ? generateVisitBookedEmailHtml({ customerName: facts.customerName, about: booking.note, time, address: facts.address, phone: facts.phone, email: facts.customerEmail, dashboardUrl })
            : generateBookingChangedEmailHtml({ kind: input.kind, customerName: facts.customerName, serviceName: facts.serviceName, time, previous: input.previous ? emailTime(input.previous, input.timeZone, facts.locale) : null, address: facts.address, phone: facts.phone, dashboardUrl, hasQuote: false }),
        tag: `visit-${input.kind}-business`,
        attachments: [inviteAttachment(booking, facts, 'business', input.timeZone)],
      })
    }
  } catch (error) {
    console.error('[Calendar] business email failed:', error instanceof Error ? error.name : 'unknown error')
  }
  try {
    if (!facts || facts.isDemo) return
    const time = emailTime(booking, input.timeZone, facts.locale)
    const name = facts.customerName === 'there' ? 'A customer' : facts.customerName
    const sentence = input.kind === 'booked' ? `${name} booked a visit: ${time.day}, ${time.window}` : input.kind === 'moved' ? `${name} moved their visit to ${time.day}, ${time.window}` : `${name} cancelled their visit for ${time.day}`
    await notifyPhonesOfBooking(booking.tenant_id, sentence, booking.id, db as never)
  } catch {
    // a notification is a courtesy
  }
}

/** The business's email and push when a CUSTOMER moved or cancelled a booking (T-217: or booked a visit with no quote). Never throws. */
export async function tellBusiness(db: Db, input: { kind: 'booked' | 'moved' | 'cancelled'; booking: BookingRow; timeZone: string; previous?: Slot | null; facts?: BookingFacts | null }): Promise<void> {
  const { booking } = input
  if (!booking.quote_id) {
    // only a booking the customer holds a link to: never blocked time
    if (hasOwnLink(booking)) await tellBusinessOfVisit(db, input)
    return
  }
  // a booking with a quote is "booked" by accepting: the accept route's own email and push say so
  if (input.kind === 'booked') return
  let facts: BookingFacts | null = null
  try {
    facts = input.facts ?? (await bookingFacts(db, booking.tenant_id, booking.quote_id))
    if (!facts || facts.isDemo) return
    const to = isPostmarkConfigured() ? await resolveBusinessEmail(db, facts.tenantId) : null
    if (to) {
      const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'
      const time = emailTime(booking, input.timeZone, facts.locale, booking.time_needed)
      await sendEmail({
        from: { kind: 'business' },
        to,
        subject: input.kind === 'moved' ? `Booking moved: ${facts.customerName}, now ${time.day}` : `Booking cancelled: ${facts.customerName}, ${time.day}`,
        htmlBody: generateBookingChangedEmailHtml({
          kind: input.kind,
          customerName: facts.customerName,
          serviceName: facts.serviceName,
          time,
          previous: input.previous ? emailTime(input.previous, input.timeZone, facts.locale) : null,
          address: facts.address,
          phone: facts.phone,
          dashboardUrl: `${appUrl}/app/quotes/${facts.quoteId}`,
        }),
        tag: `booking-${input.kind}-business`,
        attachments: [inviteAttachment(booking, facts, 'business', input.timeZone)],
      })
    }
  } catch (error) {
    console.error('[Calendar] business email failed:', error instanceof Error ? error.name : 'unknown error')
  }
  // and the business's phones, beside the email: on the "Accepted estimates" switch, once per change
  try {
    if (!facts || facts.isDemo) return
    const time = emailTime(booking, input.timeZone, facts.locale)
    const name = facts.customerName === 'there' ? 'A customer' : facts.customerName
    const sentence = input.kind === 'moved' ? `${name} moved their booking to ${time.day}, ${time.window}` : `${name} cancelled their booking for ${time.day}`
    await notifyPhones('accepted', booking.quote_id, null, db as never, { say: () => sentence, eventKey: `booking_${input.kind}:${booking.id}:${booking.change_count}` })
  } catch {
    // a notification is a courtesy
  }
}

/** The booked time added to the "accepted" notification: "…. Booked Tue 3 Dec, 8 to 10 am" */
export function acceptedPushWithTime(slot: Slot, timeZone: string, locale: string): (body: string) => string {
  const window = { start: slot.window_start, end: slot.window_end }
  return (body) => `${body}. Booked ${dayLabel(windowDate(window, timeZone), locale, { short: true })}, ${windowLabel(window, timeZone)}`
}

/**
 * Is a booking due its one reminder? Booked, a job or a visit, not reminded for this time yet, and
 * starting within the next 36 hours. Pure.
 */
export function reminderDue(booking: Pick<BookingRow, 'status' | 'kind' | 'reminder_sent_at' | 'window_start'>, now: Date, withinHours: number = CALENDAR.reminderWithinHours): boolean {
  if (booking.status !== 'booked' || booking.kind === 'block' || booking.kind === 'call_back' || booking.reminder_sent_at) return false
  const until = Date.parse(booking.window_start) - now.getTime()
  return until > 0 && until <= withinHours * 3_600_000
}
