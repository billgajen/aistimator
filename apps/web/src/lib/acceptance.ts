/**
 * T-151: what the customer tells the business when accepting — when suits
 * them, the job address and a phone number. Pure, client-safe. Only what the
 * customer typed is kept.
 */
import { isPlausiblePhone } from '@/lib/contact-rules'

export const TIMING_CHOICES = [
  { value: 'asap', label: 'As soon as possible' },
  { value: 'two_weeks', label: 'Within the next two weeks' },
  { value: 'flexible', label: "I'm flexible" },
] as const
export type Timing = (typeof TIMING_CHOICES)[number]['value']

/**
 * T-213: with the calendar, a customer who accepts can pick a real arrival window instead of one
 * of the three choices. `booked` is that; `no_time` is a customer who picked a time the calendar
 * then could not book (their yes is kept, and the business arranges the time). Neither is ever
 * offered as a choice: the three above are still the whole list a customer chooses from.
 */
export const BOOKED_TIMING = 'booked'
export const NO_TIME_TIMING = 'no_time'
const CALENDAR_TIMINGS: Record<string, string> = {
  [BOOKED_TIMING]: 'Picked a time',
  [NO_TIME_TIMING]: 'Could not pick a time online. Please arrange one with them.',
}

export interface AcceptanceDetails {
  timing: Timing | typeof BOOKED_TIMING | typeof NO_TIME_TIMING
  timingNote: string | null
  address: string
  phone: string
  submittedAt: string
  /** T-213: the arrival window picked (ISO instants), when one was */
  window?: { start: string; end: string }
}

export function timingLabel(value: string): string {
  return TIMING_CHOICES.find((c) => c.value === value)?.label ?? CALENDAR_TIMINGS[value] ?? value
}

const isInstant = (value: unknown): value is string => typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value))

/**
 * T-213: accepting with a picked time. The address and phone are held to the same rules; the
 * window must be two instants in order (whether it is FREE is the calendar's question, asked by
 * the accept route).
 */
export function checkAcceptanceWithTime(
  input: { window?: unknown; address?: unknown; phone?: unknown },
  now = new Date()
): { ok: true; value: AcceptanceDetails & { window: { start: string; end: string } } } | { ok: false; errors: Partial<Record<'window' | 'address' | 'phone', string>> } {
  const errors: Partial<Record<'window' | 'address' | 'phone', string>> = {}
  const address = typeof input.address === 'string' ? input.address.trim() : ''
  const phone = typeof input.phone === 'string' ? input.phone.trim() : ''
  const raw = (input.window ?? {}) as { start?: unknown; end?: unknown }
  const window = isInstant(raw.start) && isInstant(raw.end) && Date.parse(raw.end) > Date.parse(raw.start) ? { start: new Date(raw.start).toISOString(), end: new Date(raw.end).toISOString() } : null
  if (!window) errors.window = 'Please pick a time.'
  if (address.length < 5) errors.address = 'Please enter the address of the job.'
  else if (address.length > 300) errors.address = 'Please shorten the address.'
  if (!isPlausiblePhone(phone)) errors.phone = 'Please enter a phone number we can reach you on.'
  if (!window || Object.keys(errors).length > 0) return { ok: false, errors }
  return { ok: true, value: { timing: BOOKED_TIMING, timingNote: null, address, phone, submittedAt: now.toISOString(), window } }
}

export function checkAcceptance(
  input: { timing?: unknown; timingNote?: unknown; address?: unknown; phone?: unknown },
  now = new Date()
): { ok: true; value: AcceptanceDetails } | { ok: false; errors: Partial<Record<'timing' | 'address' | 'phone' | 'timingNote', string>> } {
  const errors: Partial<Record<'timing' | 'address' | 'phone' | 'timingNote', string>> = {}
  const timing = typeof input.timing === 'string' ? input.timing : ''
  const address = typeof input.address === 'string' ? input.address.trim() : ''
  const phone = typeof input.phone === 'string' ? input.phone.trim() : ''
  const note = typeof input.timingNote === 'string' ? input.timingNote.trim() : ''
  if (!TIMING_CHOICES.some((c) => c.value === timing)) errors.timing = 'Please choose when suits you.'
  if (address.length < 5) errors.address = 'Please enter the address of the job.'
  else if (address.length > 300) errors.address = 'Please shorten the address.'
  if (!isPlausiblePhone(phone)) errors.phone = 'Please enter a phone number we can reach you on.'
  if (note.length > 500) errors.timingNote = 'Please shorten the note.'
  if (Object.keys(errors).length > 0) return { ok: false, errors }
  return { ok: true, value: { timing: timing as Timing, timingNote: note || null, address, phone, submittedAt: now.toISOString() } }
}
