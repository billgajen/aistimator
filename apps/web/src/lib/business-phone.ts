/**
 * T-220: a business's own phone number (Settings, optional). Kept as the business typed it, tidied:
 * it is shown to its customers (the confirmation of something passed on, the booking emails) and
 * given to the assistant to say when a caller asks for it. With none saved, nothing anywhere
 * mentions a phone. Pure and client-safe.
 */
export const BUSINESS_PHONE_MAX = 30

export type BusinessPhone = { ok: true; phone: string | null } | { ok: false; phone: null }

/** Empty is "none". Otherwise digits with the usual marks (+, spaces, brackets, dashes, dots), and at least seven digits. */
export function businessPhoneOf(value: unknown): BusinessPhone {
  if (value === undefined || value === null) return { ok: true, phone: null }
  if (typeof value !== 'string') return { ok: false, phone: null }
  const text = value.replace(/\s+/g, ' ').trim()
  if (!text) return { ok: true, phone: null }
  const digits = text.replace(/\D/g, '').length
  if (text.length > BUSINESS_PHONE_MAX || digits < 7 || digits > 15 || !/^\+?[\d\s().-]+$/.test(text)) return { ok: false, phone: null }
  return { ok: true, phone: text }
}

export const BUSINESS_PHONE_ERROR = 'Enter a phone number, such as 020 7946 0000 or +1 415 555 0100, or leave it empty.'
