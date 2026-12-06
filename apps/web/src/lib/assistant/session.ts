/**
 * T-210, T-211: the call session. It is what pins a test call to one business, and (T-211) what
 * carries the call's own small state from one tool call to the next.
 *
 * Starting a call makes one of these on the server and hands it to the page, signed. Each of her
 * tool calls comes back through the page with it, and the tool route takes the business from the
 * session and from nowhere else: nothing in a tool's arguments can name another business, and the
 * page cannot change what it was given without breaking the signature.
 *
 * T-211: the session also holds the caller's details from the form, who is counted for strikes
 * (the device id and the address's hash, never the address), and a short record of what the
 * tools have answered so far. A tool that changes any of it (a corrected email, an estimate
 * given) gets a new signed session back, and the page sends the newest one next time. A page that
 * sends an older one only makes her forget; it cannot invent a price.
 *
 * Nothing is stored: the session is its own record, and it runs out with the call.
 */
import { createHmac, timingSafeEqual } from 'crypto'

export interface CallContact {
  name: string
  email: string | null
  phone: string | null
}

/** What her tools have answered so far in this call: kept short, and given back to her with every tool answer */
export interface CallNotes {
  estimates: Array<{ service: string; total: number; say: string }>
  visit: string | null
  estimateSent: boolean
  contactChanged: Array<'name' | 'email' | 'phone'>
  /**
   * T-214: the last estimate given, as the pricing path was asked for it: what "send it to me"
   * turns into a real request. Only the newest is kept (a session is small).
   */
  last?: { serviceId: string; answers: Array<{ fieldId: string; value: string | number | boolean | string[] }> } | null
  /** T-214: a call-back has been asked for in this call */
  callBack?: boolean
  /** T-219: a message has been taken and passed on in this call */
  message?: boolean
  /** T-226: a change to the caller's estimate has been asked for in this call (a later one is said in a few words) */
  changes?: number
  /** T-234: services she took the details for but could give no price (none set, or the engine came to nothing): the team prices them */
  needsPrice?: string[]
  /** T-234: the caller asked for the estimate by email and it has not gone yet (no email address on file): the call is not ended until it has, or a call back is arranged */
  sendPending?: boolean
  /** T-235: an email address was taken on this call and has not been read back to the caller yet: send_estimate reads it back first */
  emailToConfirm?: boolean
  /** T-235: the last priced estimate, by its service and answers: the same answers again are answered from here, not the engine */
  lastPriced?: { key: string; result: Record<string, unknown> } | null
}

export const NO_NOTES: CallNotes = { estimates: [], visit: null, estimateSent: false, contactChanged: [] }

/**
 * T-214: whose call it is.
 *   customer     a customer's call: the session itself is the key (it is signed, names one call of
 *                one business, and runs out with the call); `adminId` is empty
 *   owner_test   the owner trying the assistant from the portal: only that signed-in user's requests
 *   admin_test   the platform's own test page (T-210): only that admin's requests, and every tool
 *                only says what it WOULD do
 *   demo         T-219: the website's demo call with the example business: every tool answers as on a
 *                real call and DOES NOTHING (lib/assistant/demo.ts); nobody is told of anything
 * A session with no kind is an admin test (the test page's sessions before T-214).
 */
export type SessionKind = 'customer' | 'owner_test' | 'admin_test' | 'demo'

export interface CallSession {
  v: 2
  callId: string
  tenantId: string
  /** The signed-in user who started the call (an admin test, the owner's test): only that user's requests can use it. Empty for a customer's call. */
  adminId: string
  kind?: SessionKind
  /** T-214: the estimate the caller is looking at (a call from an estimate page) */
  quoteId?: string | null
  /** T-214: that estimate's own link token (the caller's page already holds it): a change they ask for goes in as their own question */
  quoteToken?: string | null
  engine: string
  voice: string
  contact: CallContact
  /** Who is counted for strikes: the page's device id and a salted hash of the address. Either can be null. */
  deviceId: string | null
  ipHash: string | null
  notes: CallNotes
  /** When it stops working, in seconds since 1970 */
  exp: number
}

const sign = (payload: string, secret: string) => createHmac('sha256', secret).update(`qolumns:voice-test:v2:${payload}`).digest('hex')

/** The secret sessions are signed with: a server-only value every deployment already has. Null = cannot sign. */
export function sessionSecret(env: Record<string, string | undefined> = process.env): string | null {
  return env.SUPABASE_SERVICE_ROLE_KEY || null
}

export function signSession(session: CallSession, secret: string): string {
  const payload = Buffer.from(JSON.stringify(session), 'utf8').toString('base64url')
  return `${payload}.${sign(payload, secret)}`
}

/** The session a signed string holds, or null: wrong signature, wrong shape, run out, or another admin's */
export function readSession(signed: unknown, secret: string, input: { adminId: string; nowSeconds: number }): CallSession | null {
  if (typeof signed !== 'string' || signed.length > 12_000) return null
  const dot = signed.indexOf('.')
  if (dot <= 0) return null
  const payload = signed.slice(0, dot)
  const given = Buffer.from(signed.slice(dot + 1), 'utf8')
  const expected = Buffer.from(sign(payload, secret), 'utf8')
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  let session: CallSession
  try {
    session = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as CallSession
  } catch {
    return null
  }
  if (session?.v !== 2 || typeof session.tenantId !== 'string' || !session.tenantId || typeof session.callId !== 'string' || typeof session.adminId !== 'string' || typeof session.exp !== 'number') return null
  if (typeof session.contact?.name !== 'string' || typeof session.notes !== 'object' || session.notes === null) return null
  if (session.exp <= input.nowSeconds || session.adminId !== input.adminId) return null
  // a visitor's session (a customer's call, or the website's demo call) is never a signed-in user's, and the other way round
  const visitor = kindOf(session) === 'customer' || kindOf(session) === 'demo'
  if (visitor !== (session.adminId === '')) return null
  return session
}

export const kindOf = (session: Pick<CallSession, 'kind'>): SessionKind => session.kind ?? 'admin_test'
