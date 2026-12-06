/**
 * T-221: what has happened on a call, kept on the call's own row (assistant_calls.state_json,
 * migration 59) and enforced THERE.
 *
 * Until now a call's state travelled in the signed session the caller's page holds: an estimate
 * given, an estimate sent, a detail corrected, the referee's counts. The signature stopped a page
 * changing it, but not sending an OLDER one again: an old session said "nothing has been sent
 * yet", and a second real estimate was made; an old referee ticket said "no warnings yet".
 *
 * Now the session only says WHICH call it is. Everything else is read from the row and written
 * back to it, by the server:
 *   notes     what her tools have answered so far (given back to her with every answer)
 *   contact   the caller's details, as corrected on the call
 *   counts    how many of each thing the call has done (ASSISTANT_CALL_CAPS), counted atomically
 *             in the database: two requests at once cannot both take the last one
 *   referee   the referee's counts of abusive and off-topic turns
 * and a session works only while its call is live: an ended call's session opens nothing.
 *
 * Server only. The rules that read a row's state are pure and are tested without a database.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { ASSISTANT_CALL_CAPS, type AssistantCallCounter } from '@qolumns/shared'
import { NO_REFEREE_STATE, type RefereeState } from './referee'
import { NO_NOTES, type CallContact, type CallNotes } from './session'
import type { ToolName } from './tools'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

export interface CallState {
  notes: CallNotes
  /** Null: nothing was corrected, the details the call started with stand */
  contact: CallContact | null
  counts: Partial<Record<AssistantCallCounter, number>>
  referee: RefereeState
}

/** The state a call starts with */
export const startingState = (contact: CallContact | null): CallState => ({ notes: NO_NOTES, contact, counts: {}, referee: NO_REFEREE_STATE })

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const whole = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0)
const textOrNull = (value: unknown, max: number): string | null => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null)

function notesOf(raw: unknown): CallNotes {
  if (!isRecord(raw)) return NO_NOTES
  const estimates = Array.isArray(raw.estimates) ? raw.estimates.flatMap((e) => (isRecord(e) && typeof e.service === 'string' && typeof e.total === 'number' && typeof e.say === 'string' ? [{ service: e.service, total: e.total, say: e.say }] : [])) : []
  const changed = Array.isArray(raw.contactChanged) ? raw.contactChanged.filter((f): f is 'name' | 'email' | 'phone' => f === 'name' || f === 'email' || f === 'phone') : []
  const last = isRecord(raw.last) && typeof raw.last.serviceId === 'string' && Array.isArray(raw.last.answers) ? (raw.last as unknown as NonNullable<CallNotes['last']>) : null
  return {
    estimates,
    visit: typeof raw.visit === 'string' ? raw.visit : null,
    estimateSent: raw.estimateSent === true,
    contactChanged: changed,
    ...(last && { last }),
    ...(raw.callBack === true && { callBack: true }),
    ...(raw.message === true && { message: true }),
    ...(Array.isArray(raw.needsPrice) && { needsPrice: raw.needsPrice.filter((n): n is string => typeof n === 'string').slice(-6) }),
    ...(raw.sendPending === true && { sendPending: true }),
    ...(raw.emailToConfirm === true && { emailToConfirm: true }),
    ...(isRecord(raw.lastPriced) && typeof raw.lastPriced.key === 'string' && isRecord(raw.lastPriced.result) && { lastPriced: { key: raw.lastPriced.key, result: raw.lastPriced.result } }),
  }
}

function contactOf(raw: unknown): CallContact | null {
  if (!isRecord(raw) || typeof raw.name !== 'string') return null
  return { name: raw.name.slice(0, 200), email: textOrNull(raw.email, 300), phone: textOrNull(raw.phone, 60) }
}

/** A row's state, read: anything that is not what the server writes is the starting value. Pure. */
export function readState(raw: unknown): CallState {
  const state = isRecord(raw) ? raw : {}
  const counts: CallState['counts'] = {}
  if (isRecord(state.counts)) for (const name of Object.keys(ASSISTANT_CALL_CAPS) as AssistantCallCounter[]) if (whole(state.counts[name]) > 0) counts[name] = whole(state.counts[name])
  const referee = isRecord(state.referee) ? { abusive: whole(state.referee.abusive), offTopic: whole(state.referee.offTopic) } : NO_REFEREE_STATE
  // "sent" is what the count says, whatever the notes say: the count is the one two requests cannot both take
  const notes = notesOf(state.notes)
  return { notes: (counts.estimatesSent ?? 0) > 0 && !notes.estimateSent ? { ...notes, estimateSent: true } : notes, contact: contactOf(state.contact), counts, referee }
}

/** Which count each tool is held to; a tool that is not here is held only to the call's total */
export const TOOL_COUNTER: Partial<Record<ToolName, AssistantCallCounter>> = {
  get_estimate: 'estimates',
  send_estimate: 'estimatesSent',
  book_time: 'bookings',
  change_visit: 'visitChanges',
  request_person: 'passOns',
  take_message: 'passOns',
  note_for_team: 'notes',
  look_up: 'lookUps',
}

/** What she is told when a call has had its share of something: a line she can act on, never a reason about limits */
export const CAP_WORDS: Record<AssistantCallCounter, string> = {
  estimatesSent: "The estimate has already been sent on this call. Say it's on its way, and that the team will send anything more.",
  bookings: 'No more can be booked on this call. Say the team will be in touch to arrange anything else.',
  passOns: 'That has already been passed to the team on this call. Say so, and that they will be in touch.',
  lookUps: "Nothing more can be looked up on this call. Say the team will confirm it.",
  notes: 'That has been noted for the team. Say so, and carry on.',
  visitChanges: 'No more changes can be made to a visit on this call. Offer to have someone call them back.',
  estimates: 'No more estimates can be worked out on this call. Offer to have the team send one.',
  tools: 'Nothing more can be done on this call. Say the team will be in touch, say goodbye, and end the call.',
}

export interface LiveCall {
  kind: string
  quoteId: string | null
  state: CallState
  /** The details the call started with */
  startedContact: CallContact | null
}

/** The call a session names, if it is this business's and still LIVE; null for anything else */
export async function liveCall(db: Db, tenantId: string, callId: string): Promise<LiveCall | null> {
  const { data, error } = await db.from('assistant_calls').select('kind, quote_id, status, contact_json, state_json').eq('id', callId).eq('tenant_id', tenantId).maybeSingle()
  if (error) throw new Error(`call state: ${error.message}`)
  const row = data as { kind: string; quote_id: string | null; status: string; contact_json: unknown; state_json: unknown } | null
  if (!row || row.status !== 'live') return null
  return { kind: row.kind, quoteId: row.quote_id, state: readState(row.state_json), startedContact: contactOf(row.contact_json) }
}

/** Count one more of something on the call. False: the call has had its share, or is no longer live. */
export async function claim(db: Db, tenantId: string, callId: string, counter: AssistantCallCounter, limit: number = ASSISTANT_CALL_CAPS[counter]): Promise<boolean> {
  const { data, error } = await db.rpc('assistant_call_claim', { p_call_id: callId, p_tenant_id: tenantId, p_counter: counter, p_limit: limit })
  if (error) throw new Error(`call state: ${error.message}`)
  return data === true
}

/** Give one back: what was counted did not happen */
export async function release(db: Db, tenantId: string, callId: string, counter: AssistantCallCounter): Promise<void> {
  const { error } = await db.rpc('assistant_call_release', { p_call_id: callId, p_tenant_id: tenantId, p_counter: counter })
  if (error) console.error('[Assistant] a count could not be given back:', error.code ?? 'unknown')
}

/** Keep one part of the call's state. False: the call is no longer live (nothing was kept). */
export async function keep(db: Db, tenantId: string, callId: string, part: 'notes' | 'contact' | 'referee', value: CallNotes | CallContact | RefereeState): Promise<boolean> {
  const { data, error } = await db.rpc('assistant_call_keep', { p_call_id: callId, p_tenant_id: tenantId, p_key: part, p_value: value })
  if (error) throw new Error(`call state: ${error.message}`)
  return data === true
}
