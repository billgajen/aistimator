/**
 * T-213: the calendar's emails. Each is put in the one shared page (`emailShell`: a fixed 600 px
 * card, less padding on a phone, light colours declared so a dark-mode reader does not turn it
 * muddy), with the same colours and type as every other email.
 *
 * To the CUSTOMER (the business's logo, its brand colour on the button, "Powered by" by the plan's
 * rule): booked, moved, cancelled, and the reminder the day before.
 * To the BUSINESS (the product's logo, no "Powered by"): a customer moved or cancelled a booking.
 * The email a business gets when a customer accepts is the existing one (lib/email-templates.ts),
 * which now carries the booked time.
 */
import { EMAIL_COLOR, brandColourForEmail, businessLogoBlock, emailShell, poweredByRow, productLogoRow, textOnColourForEmail } from '@qolumns/shared'
import type { CustomerEmailBrand } from '@qolumns/shared'

const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch)

export type BookingEmailKind = 'booked' | 'moved' | 'cancelled' | 'reminder'

export interface BookingEmailTime {
  /** "Tuesday 3 December" */
  day: string
  /** "8 to 10 am" */
  window: string
  /** "about 2 hours" */
  about?: string | null
  /** "Eastern Time" */
  zone: string
}

const row = (label: string, value: string) =>
  `<tr><td style="padding: 6px 0; color: ${EMAIL_COLOR.muted}; font-size: 14px; width: 110px; vertical-align: top;">${escapeHtml(label)}</td><td style="padding: 6px 0; color: ${EMAIL_COLOR.ink}; font-size: 14px;">${escapeHtml(value)}</td></tr>`

/** The booked time as a quiet panel: the day large, the arrival window under it */
function timePanel(time: BookingEmailTime, options: { struck?: boolean; address?: string | null } = {}): string {
  const strike = options.struck ? ' text-decoration: line-through;' : ''
  return `<table role="presentation" data-role="booking-time" style="width: 100%; margin: 0 0 24px; background-color: ${options.struck ? EMAIL_COLOR.surface : EMAIL_COLOR.mint}; border-radius: 8px;">
                <tr>
                  <td style="padding: 20px;">
                    <p style="margin: 0 0 4px; font-size: 20px; font-weight: 700; color: ${EMAIL_COLOR.ink};${strike}">${escapeHtml(time.day)}</p>
                    <p style="margin: 0; font-size: 16px; color: ${EMAIL_COLOR.ink};${strike}">Arriving ${escapeHtml(time.window)}${time.about ? `<span style="color: ${EMAIL_COLOR.textSecondary};">, ${escapeHtml(time.about)}</span>` : ''}</p>
                    <p style="margin: 8px 0 0; font-size: 13px; color: ${EMAIL_COLOR.muted};">${escapeHtml(time.zone)}${options.address ? ` &middot; ${escapeHtml(options.address)}` : ''}</p>
                  </td>
                </tr>
              </table>`
}

function button(href: string, label: string, colour: string): string {
  return `<table role="presentation" style="width: 100%; margin: 28px 0 8px;">
                <tr>
                  <td style="text-align: center;">
                    <a href="${escapeHtml(href)}" style="display: inline-block; padding: 16px 32px; background-color: ${colour}; color: ${textOnColourForEmail(colour)}; text-decoration: none; font-weight: 600; font-size: 16px; border-radius: 8px;">
                      ${escapeHtml(label)}
                    </a>
                  </td>
                </tr>
              </table>`
}

const CUSTOMER_WORDS: Record<BookingEmailKind, { title: string; heading: (business: string) => string; lead: (business: string) => string }> = {
  booked: {
    title: 'Your booking',
    heading: () => 'Your time is booked',
    lead: (business) => `${business} has this time set aside for you.`,
  },
  moved: {
    title: 'Your booking has moved',
    heading: () => 'Your booking has a new time',
    lead: () => 'The time below replaces the one you had.',
  },
  cancelled: {
    title: 'Your booking is cancelled',
    heading: () => 'Your booking is cancelled',
    lead: () => 'This time is no longer booked.',
  },
  reminder: {
    title: 'A reminder of your booking',
    heading: (business) => `${business} is coming soon`,
    lead: () => 'A reminder of the time you booked.',
  },
}

/** The subject of a customer's booking email */
export function bookingEmailSubject(kind: BookingEmailKind, businessName: string, day: string): string {
  if (kind === 'booked') return `Booked with ${businessName}: ${day}`
  if (kind === 'moved') return `Your booking with ${businessName} has moved to ${day}`
  if (kind === 'cancelled') return `Your booking with ${businessName} is cancelled`
  return `Reminder: ${businessName}, ${day}`
}

export function generateBookingEmailHtml(data: {
  kind: BookingEmailKind
  businessName: string
  customerName: string
  serviceName: string
  time: BookingEmailTime
  /** The time it had before it was moved */
  previous?: BookingEmailTime | null
  address?: string | null
  /** Who moved or cancelled it */
  by?: 'customer' | 'business'
  /** "You can change or cancel this time up to 24 hours before." Left out once it is too late. */
  changeNote?: string | null
  quoteViewUrl?: string | null
  /** T-217: a booking with no quote (a visit booked from the quote link): its own page, where it is changed or cancelled */
  bookingUrl?: string | null
  primaryColor?: string
  brand?: CustomerEmailBrand
  /** An invite is attached to this email */
  invite?: boolean
  /** T-220: the business's own phone number, when it has given one: it joins the contact line */
  businessPhone?: string | null
}): string {
  const colour = brandColourForEmail(data.primaryColor)
  const words = CUSTOMER_WORDS[data.kind]
  const lead =
    data.kind === 'cancelled'
      ? data.by === 'business'
        ? `${data.businessName} has cancelled this time. They will be in touch to arrange another.`
        : data.bookingUrl || !data.quoteViewUrl
          ? // T-217: a visit with no quote behind it: there is nothing that "stands"
            `You cancelled this time. To arrange another, reply to this email or book again with ${data.businessName}.`
          : `You cancelled this time. Your accepted quote stands, and ${data.businessName} will be in touch to arrange another.`
      : data.kind === 'moved' && data.by === 'business'
        ? `${data.businessName} has moved your booking. The time below replaces the one you had.`
        : words.lead(data.businessName)
  const invite =
    data.invite === false
      ? ''
      : data.kind === 'cancelled'
        ? 'The calendar file attached removes it from your calendar.'
        : data.kind === 'moved'
          ? 'The calendar file attached updates it in your calendar.'
          : data.kind === 'booked'
            ? 'The calendar file attached adds it to your calendar.'
            : ''
  const content = `${businessLogoBlock(data.brand, data.businessName)}
              <h1 style="margin: 0 0 8px; font-size: 20px; font-weight: 700; color: ${EMAIL_COLOR.ink};">
                ${escapeHtml(words.heading(data.businessName))}
              </h1>
              <p style="margin: 0 0 24px; color: ${EMAIL_COLOR.muted}; font-size: 14px;">
                ${escapeHtml(data.businessName)} &middot; ${escapeHtml(data.serviceName)}
              </p>
              <p style="margin: 0 0 16px; color: ${EMAIL_COLOR.textSecondary}; font-size: 16px; line-height: 1.5;">
                Hi ${escapeHtml(data.customerName)},
              </p>
              <p style="margin: 0 0 20px; color: ${EMAIL_COLOR.textSecondary}; font-size: 16px; line-height: 1.5;">
                ${escapeHtml(lead)}
              </p>
              ${timePanel(data.time, { struck: data.kind === 'cancelled', address: data.address })}
              ${data.previous ? `<p style="margin: -8px 0 24px; color: ${EMAIL_COLOR.muted}; font-size: 14px; line-height: 1.5;">It was ${escapeHtml(data.previous.day)}, arriving ${escapeHtml(data.previous.window)}.</p>` : ''}
              ${invite ? `<p style="margin: 0 0 8px; color: ${EMAIL_COLOR.textSecondary}; font-size: 14px; line-height: 1.5;">${escapeHtml(invite)}</p>` : ''}
              ${data.changeNote && data.kind !== 'cancelled' ? `<p style="margin: 0 0 8px; color: ${EMAIL_COLOR.textSecondary}; font-size: 14px; line-height: 1.5;">${escapeHtml(data.changeNote)}</p>` : ''}
              ${data.quoteViewUrl ? button(data.quoteViewUrl, data.kind === 'cancelled' ? 'View your quote' : 'View your booking', colour) : ''}
              ${!data.quoteViewUrl && data.bookingUrl && data.kind !== 'cancelled' ? button(data.bookingUrl, data.changeNote ? 'Change or cancel' : 'View your booking', colour) : ''}
              <p style="margin: 24px 0 0; color: ${EMAIL_COLOR.muted}; font-size: 14px; line-height: 1.5;">
                ${data.businessPhone ? `Reply to this email, or call ${escapeHtml(data.businessPhone)}, to reach ${escapeHtml(data.businessName)}.` : `Reply to this email to reach ${escapeHtml(data.businessName)}.`}
              </p>`
  return emailShell({ title: words.title, content, below: poweredByRow(data.brand?.showPoweredBy) })
}

/** To the business: a customer moved or cancelled a booking from their quote page */
export function generateBookingChangedEmailHtml(data: {
  kind: 'moved' | 'cancelled'
  customerName: string
  serviceName: string
  time: BookingEmailTime
  previous?: BookingEmailTime | null
  address?: string | null
  phone?: string | null
  dashboardUrl: string
  /** T-217: false for a visit with no quote behind it (nothing is "still accepted") */
  hasQuote?: boolean
}): string {
  const colour: string = EMAIL_COLOR.juniper
  const moved = data.kind === 'moved'
  const details = [data.address ? row(data.hasQuote === false ? 'Address' : 'Job address', data.address) : '', data.phone ? row('Phone', data.phone) : ''].join('')
  const content = `<div style="margin: 0 0 24px; padding: 8px 16px; display: inline-block; background-color: ${moved ? EMAIL_COLOR.mist : EMAIL_COLOR.surface}; border-radius: 6px;">
                <span style="font-weight: 600; font-size: 14px; color: ${EMAIL_COLOR.ink};">${moved ? 'Booking moved' : 'Booking cancelled'}</span>
              </div>
              <h1 style="margin: 0 0 8px; font-size: 20px; font-weight: 700; color: ${EMAIL_COLOR.ink};">
                ${escapeHtml(data.customerName)} ${moved ? 'moved their booking' : 'cancelled their booking'}
              </h1>
              <p style="margin: 0 0 24px; color: ${EMAIL_COLOR.muted}; font-size: 14px;">
                ${escapeHtml(data.serviceName)}
              </p>
              ${timePanel(data.time, { struck: !moved })}
              ${data.previous ? `<p style="margin: -8px 0 24px; color: ${EMAIL_COLOR.muted}; font-size: 14px; line-height: 1.5;">It was ${escapeHtml(data.previous.day)}, arriving ${escapeHtml(data.previous.window)}.</p>` : ''}
              ${details ? `<table role="presentation" style="width: 100%; margin: 0 0 24px; padding: 16px; background-color: ${EMAIL_COLOR.surface}; border-radius: 8px;">${details}</table>` : ''}
              <p style="margin: 0 0 8px; color: ${EMAIL_COLOR.textSecondary}; font-size: 14px; line-height: 1.6;">
                ${moved ? 'Your calendar shows the new time. The calendar file attached updates your own calendar.' : data.hasQuote === false ? 'The time is free again. The calendar file attached removes it from your own calendar.' : 'The time is free again, and their quote is still accepted. The calendar file attached removes it from your own calendar.'}
              </p>
              ${button(data.dashboardUrl, 'View in dashboard', colour)}`
  return emailShell({ title: moved ? 'Booking moved' : 'Booking cancelled', content, above: productLogoRow() })
}

/**
 * T-217: to the business: a customer booked a visit from its quote link or website form, with no
 * estimate first. Everything the business needs to turn up: when, where, who, and what it is about.
 */
export function generateVisitBookedEmailHtml(data: { customerName: string; about: string | null; time: BookingEmailTime; address: string | null; phone: string | null; email: string | null; dashboardUrl: string }): string {
  const colour: string = EMAIL_COLOR.juniper
  const details = [data.address ? row('Address', data.address) : '', data.phone ? row('Phone', data.phone) : '', data.email ? row('Email', data.email) : '', data.about ? row('About', data.about) : ''].join('')
  const content = `<div style="margin: 0 0 24px; padding: 8px 16px; display: inline-block; background-color: ${EMAIL_COLOR.successLight}; border-radius: 6px;">
                <span style="font-weight: 600; font-size: 14px; color: ${EMAIL_COLOR.success};">Visit booked</span>
              </div>
              <h1 style="margin: 0 0 8px; font-size: 20px; font-weight: 700; color: ${EMAIL_COLOR.ink};">
                ${escapeHtml(data.customerName)} booked a visit
              </h1>
              <p style="margin: 0 0 24px; color: ${EMAIL_COLOR.muted}; font-size: 14px;">
                From your quote link or your website form, without an estimate first.
              </p>
              ${timePanel(data.time)}
              ${details ? `<table role="presentation" style="width: 100%; margin: 0 0 24px; padding: 16px; background-color: ${EMAIL_COLOR.surface}; border-radius: 8px;">${details}</table>` : ''}
              <p style="margin: 0 0 8px; color: ${EMAIL_COLOR.textSecondary}; font-size: 14px; line-height: 1.6;">
                It is in your calendar, and the calendar file attached adds it to your own. They can change or cancel it from their confirmation email, up to your cut-off.
              </p>
              ${button(data.dashboardUrl, 'View in calendar', colour)}`
  return emailShell({ title: 'Visit booked', content, above: productLogoRow() })
}
