/**
 * T-212: the referee's own signed record of a call.
 *
 * The referee's counts (how many abusive turns, how many off topic) decide when a call ends, so
 * they are kept where the page cannot change them: in a ticket the server signs, hands to the
 * page with each label, and reads back with the next turn. It is apart from the call session on
 * purpose: tool calls and referee calls overlap, and each would otherwise undo the other's change.
 *
 * It also carries what the referee is told about the business (its name and its services' names),
 * so a label needs no database read, and who a strike is counted for (the device id and the
 * address's hash, never the address).
 */
import { createHmac, timingSafeEqual } from 'crypto'
import { NO_REFEREE_STATE, type RefereeBrief, type RefereeState } from './referee'

export interface RefereeTicket {
  v: 1
  callId: string
  /** T-221: the call's business, so the public route can read the call's own row. Absent on a ticket made before T-221. */
  tenantId?: string
  adminId: string
  deviceId: string | null
  ipHash: string | null
  brief: RefereeBrief
  state: RefereeState
  exp: number
}

const sign = (payload: string, secret: string) => createHmac('sha256', secret).update(`qolumns:voice-referee:v1:${payload}`).digest('hex')

export function signTicket(ticket: RefereeTicket, secret: string): string {
  const payload = Buffer.from(JSON.stringify(ticket), 'utf8').toString('base64url')
  return `${payload}.${sign(payload, secret)}`
}

/** The ticket a signed string holds, or null: wrong signature, wrong shape, run out, or another admin's */
export function readTicket(signed: unknown, secret: string, input: { adminId: string; nowSeconds: number }): RefereeTicket | null {
  if (typeof signed !== 'string' || signed.length > 8_000) return null
  const dot = signed.indexOf('.')
  if (dot <= 0) return null
  const payload = signed.slice(0, dot)
  const given = Buffer.from(signed.slice(dot + 1), 'utf8')
  const expected = Buffer.from(sign(payload, secret), 'utf8')
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  let ticket: RefereeTicket
  try {
    ticket = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as RefereeTicket
  } catch {
    return null
  }
  if (ticket?.v !== 1 || typeof ticket.callId !== 'string' || typeof ticket.adminId !== 'string' || typeof ticket.exp !== 'number' || typeof ticket.brief?.business !== 'string' || !Array.isArray(ticket.brief.services)) return null
  if (typeof ticket.state?.abusive !== 'number' || typeof ticket.state.offTopic !== 'number') return null
  if (ticket.exp <= input.nowSeconds || ticket.adminId !== input.adminId) return null
  return ticket
}

export const newTicket = (call: Omit<RefereeTicket, 'v' | 'state'>): RefereeTicket => ({ v: 1, ...call, state: NO_REFEREE_STATE })
