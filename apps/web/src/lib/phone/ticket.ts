/**
 * T-229: the ticket a phone call carries from our webhook to the worker's stream (a Twilio
 * `<Parameter>`, which must stay short) and back to our start route. It is signed here and read
 * here: the worker only passes it on. It names the business, Twilio's id of the call, and the
 * number it came from (null when that was hidden), and it runs out two minutes after it is made:
 * a stream that never connected cannot be opened later. Server only.
 */
import { createHmac, timingSafeEqual } from 'crypto'

export interface PhoneTicket {
  tenantId: string
  callSid: string
  /** The caller's number, E.164; null when the call arrived as the business's own number or with none */
  from: string | null
  /** When it stops working, seconds since 1970 */
  exp: number
}

const TICKET_LIFE_SECONDS = 120

const sign = (payload: string, secret: string) => createHmac('sha256', secret).update(`qolumns:phone-ticket:v1:${payload}`).digest('base64url').slice(0, 32)

export function signPhoneTicket(ticket: Omit<PhoneTicket, 'exp'>, secret: string, nowSeconds = Math.floor(Date.now() / 1000)): string {
  const payload = Buffer.from(JSON.stringify({ t: ticket.tenantId, s: ticket.callSid, f: ticket.from, e: nowSeconds + TICKET_LIFE_SECONDS }), 'utf8').toString('base64url')
  return `${payload}.${sign(payload, secret)}`
}

export function readPhoneTicket(signed: unknown, secret: string, nowSeconds = Math.floor(Date.now() / 1000)): PhoneTicket | null {
  if (typeof signed !== 'string' || signed.length > 600) return null
  const dot = signed.indexOf('.')
  if (dot <= 0) return null
  const payload = signed.slice(0, dot)
  const given = Buffer.from(signed.slice(dot + 1))
  const expected = Buffer.from(sign(payload, secret))
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  try {
    const raw = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { t?: unknown; s?: unknown; f?: unknown; e?: unknown }
    if (typeof raw.t !== 'string' || typeof raw.s !== 'string' || typeof raw.e !== 'number' || (raw.f !== null && typeof raw.f !== 'string')) return null
    if (raw.e <= nowSeconds) return null
    return { tenantId: raw.t, callSid: raw.s, from: raw.f, exp: raw.e }
  } catch {
    return null
  }
}
