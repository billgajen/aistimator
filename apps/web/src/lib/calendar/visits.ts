/**
 * T-217: a visit a customer books WITHOUT an estimate first, from the quote link or the website
 * form. Server only.
 *
 * One calendar, one engine (AD-104): the visit is booked by `bookTime`, the function every booking
 * goes through, so it can never overlap a job, another visit or blocked time, however close
 * together two customers press. It is kind "visit", source "customer", with no quote: who it is
 * for is kept on the booking itself.
 *
 * The customer has no quote page, so they change or cancel from THEIR BOOKING'S OWN LINK, in the
 * confirmation email: the booking's id and a signature of it made with a value only the server
 * holds. Nothing is stored for it, the same link is in every email about that booking, and a
 * link for one booking opens no other. The cut-off before the visit is the business's own, as for
 * every booking.
 *
 * Everything here answers "not there" for a business the calendar is not open for, that has not
 * saved its availability, or that has switched visits off.
 */
import { createHmac, timingSafeEqual } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { TimeNeeded } from '@qolumns/shared'
import { CALENDAR } from './availability'
import { loadCalendar, type BookingRow, type CalendarState } from './store'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

/** Can a customer of this business book a visit without an estimate? */
export function visitsAllowed(state: CalendarState | null): state is CalendarState {
  return Boolean(state && state.saved && state.availability.visitsBookable)
}

/** How long a visit is given */
export const visitNeeded = (state: CalendarState): TimeNeeded => ({ kind: 'minutes', minutes: (CALENDAR.visitLengths as readonly number[]).includes(state.availability.visitMinutes) ? state.availability.visitMinutes : CALENDAR.defaultVisitMinutes })

/** For the start screen: the visit a business offers, or null when it offers none. Never throws. */
export async function visitsFor(db: Db, tenantId: string): Promise<{ minutes: number; state: CalendarState } | null> {
  try {
    const state = await loadCalendar(db, tenantId)
    if (!visitsAllowed(state)) return null
    const needed = visitNeeded(state)
    return { minutes: needed.kind === 'minutes' ? needed.minutes : CALENDAR.defaultVisitMinutes, state }
  } catch (error) {
    console.error('[Calendar] visits could not be read:', error instanceof Error ? error.name : 'unknown error')
    return null
  }
}

// ---------- the booking's own link ----------

const secret = (env: Record<string, string | undefined> = process.env): string | null => env.SUPABASE_SERVICE_ROLE_KEY || null
const sign = (bookingId: string, key: string) => createHmac('sha256', key).update(`qolumns:booking-link:v1:${bookingId}`).digest('base64url')

/** The token of a booking's link; null when the server cannot sign (no link is then made) */
export function bookingToken(bookingId: string, env: Record<string, string | undefined> = process.env): string | null {
  const key = secret(env)
  return key && /^[A-Za-z0-9_-]{6,80}$/.test(bookingId) ? sign(bookingId, key) : null
}

/** Is this the token of that booking? Compared without stopping at the first wrong character. */
export function bookingTokenMatches(bookingId: string, token: unknown, env: Record<string, string | undefined> = process.env): boolean {
  const right = bookingToken(bookingId, env)
  if (!right || typeof token !== 'string' || token.length !== right.length) return false
  return timingSafeEqual(Buffer.from(token), Buffer.from(right))
}

/** Where the customer changes or cancels a booking that has no quote */
export function bookingUrl(bookingId: string, appUrl: string = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'): string | null {
  const token = bookingToken(bookingId)
  return token ? `${appUrl.replace(/\/+$/, '')}/visit/${bookingId}?token=${token}` : null
}

/** A booking a customer may open by its own link: one with no quote, booked for a person (never blocked time) */
export const hasOwnLink = (booking: Pick<BookingRow, 'quote_id' | 'kind'>): boolean => !booking.quote_id && (booking.kind === 'visit' || booking.kind === 'call_back')

// ---------- what a customer sends to book one ----------

export interface VisitInput {
  serviceId?: unknown
  note?: unknown
  name?: unknown
  email?: unknown
  phone?: unknown
  address?: unknown
  window?: { start?: unknown; end?: unknown } | null
}

export interface VisitRequest {
  serviceId: string | null
  note: string
  name: string
  email: string
  phone: string
  address: string
  window: { start: string; end: string }
}

export type VisitErrors = Partial<Record<'name' | 'email' | 'phone' | 'address' | 'note' | 'window', string>>

const text = (value: unknown, max: number): string => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/**
 * Check what the visit form sends. Every detail is needed: the business is coming to an address,
 * at a time, to see a person it may have to ring; and the email is where the confirmation and the
 * link to change it go. The name, email and phone are held to the request form's own rules
 * (`checkContact`, given in). Pure.
 */
export function checkVisit(input: VisitInput, checkContact: (contact: { name: string; email: string; phone: string }) => { errors: Partial<Record<'name' | 'email' | 'phone', string>>; clean: { name: string; email: string | null; phone: string | null } }): { ok: true; value: VisitRequest } | { ok: false; errors: VisitErrors } {
  const errors: VisitErrors = {}
  const contact = checkContact({ name: text(input.name, 200), email: text(input.email, 254).replace(/\s+/g, ''), phone: text(input.phone, 40) })
  Object.assign(errors, contact.errors)
  if (!contact.clean.email && !errors.email) errors.email = 'Please enter your email address.'
  if (!contact.clean.phone && !errors.phone) errors.phone = 'Please enter your phone number.'
  const address = text(input.address, 300)
  if (address.length < 5) errors.address = 'Please enter the address we should come to.'
  const rawNote = typeof input.note === 'string' ? input.note.replace(/\s+/g, ' ').trim() : ''
  if (rawNote.length > CALENDAR.visitNoteLimit) errors.note = `Please keep this to ${CALENDAR.visitNoteLimit} characters.`
  const start = typeof input.window?.start === 'string' ? input.window.start : ''
  const end = typeof input.window?.end === 'string' ? input.window.end : ''
  if (!Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end))) errors.window = 'Please pick a time.'
  if (Object.keys(errors).length > 0) return { ok: false, errors }
  return {
    ok: true,
    value: { serviceId: typeof input.serviceId === 'string' && input.serviceId ? input.serviceId.slice(0, 80) : null, note: rawNote, name: contact.clean.name, email: contact.clean.email!, phone: contact.clean.phone!, address, window: { start, end } },
  }
}

/** What is kept on the booking as its note: what the visit is about, in the customer's own words */
export function visitNote(serviceName: string | null, note: string): string | null {
  const about = [serviceName, note].filter(Boolean).join(': ')
  return about ? about.slice(0, 600) : null
}
