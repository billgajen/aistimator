/**
 * T-214: the assistant as the business sees it in the portal. Server only.
 *
 * Every read is the business's own rows (`tenant_id` is in every question), and every route asks
 * `assistantFor` first: for a business the assistant is not open for, the routes are not there.
 * What a call cost us is never read here.
 */
import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ASSISTANT, ASSISTANT_PACES, ASSISTANT_PACE_WORDS, ASSISTANT_PRICE_MODES, ASSISTANT_PRICE_WORDS, resolveVoiceEngine, type AssistantPace, type AssistantPriceMode } from '@qolumns/shared'
import { requireTenant } from '@/lib/auth-tenant'
import { createAdminClient } from '@/lib/supabase/server'
import { CALL_COLUMNS_FOR_BUSINESS, OUTCOME_WORDS, abandonedCalls, endCall, type CallRow, type CallSetupRecord } from './calls'
import { afterCall } from './notify'
import { loadAssistant, voicesOffered, type AssistantState } from './settings'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

export const assistantNotFound = () => NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Not found' } }, { status: 404 })

/** The signed-in business and its assistant; a 404 when the assistant is not open for it */
export async function assistantFor(): Promise<{ ok: true; db: Db; tenantId: string; userId: string; state: AssistantState } | { ok: false; response: NextResponse }> {
  const auth = await requireTenant()
  if (!auth.ok) return auth
  const db = createAdminClient()
  const state = await loadAssistant(db, auth.tenantId)
  if (!state) return { ok: false, response: assistantNotFound() }
  return { ok: true, db, tenantId: auth.tenantId, userId: auth.userId, state }
}

/** One line of the calls list */
export interface PortalCall {
  id: string
  kind: CallRow['kind']
  startedAt: string
  seconds: number
  caller: string
  outcome: string
  outcomeWord: string
  needsAction: boolean
  quoteId: string | null
  live: boolean
}

export function portalCall(row: Pick<CallRow, 'id' | 'kind' | 'started_at' | 'seconds' | 'contact_json' | 'outcome' | 'needs_action' | 'made_quote_id' | 'quote_id' | 'status'>): PortalCall {
  const outcome = row.kind === 'call_back_form' ? 'call_back' : (row.outcome ?? (row.status === 'live' ? 'live' : 'talked'))
  return {
    id: row.id,
    kind: row.kind,
    startedAt: row.started_at,
    seconds: row.seconds,
    caller: row.kind === 'owner_test' ? 'You (a test call)' : row.contact_json?.name?.trim() || 'A caller',
    outcome,
    outcomeWord: row.status === 'live' ? 'On the call now' : row.kind === 'call_back_form' ? 'Call-back wanted (the form)' : (OUTCOME_WORDS[outcome] ?? 'Call'),
    needsAction: row.needs_action === true,
    quoteId: row.made_quote_id ?? row.quote_id,
    live: row.status === 'live',
  }
}

/**
 * A business's calls, newest first. Calls that stopped sending anything (a page that was closed)
 * are ended here first, at their last sign of life, so the list and the minutes are right.
 */
export async function recentCalls(db: Db, tenantId: string, limit = 60): Promise<PortalCall[]> {
  for (const stale of await abandonedCalls(db, new Date(), tenantId)) {
    const ended = await endCall(db, tenantId, stale.id, { reason: 'left', at: new Date(stale.last_seen_at) })
    if (ended) await afterCall(db, ended)
  }
  const { data, error } = await db.from('assistant_calls').select(CALL_COLUMNS_FOR_BUSINESS).eq('tenant_id', tenantId).order('started_at', { ascending: false }).limit(limit)
  if (error) throw new Error(`assistant calls: ${error.message}`)
  return ((data ?? []) as unknown as CallRow[]).map(portalCall)
}

export interface SettingsInput {
  enabled?: unknown
  prices?: unknown
  bookings?: unknown
  questions?: unknown
  advice?: unknown
  voice?: unknown
  greeting?: unknown
  urgent?: unknown
  /** T-215 */
  pace?: unknown
}

/**
 * T-215: how she was set for one call, in the words the Assistant page uses. Shown on the call, so
 * that a call in which she gave no price says "Prices: No prices" itself. Pure.
 */
export function setupWords(setup: Partial<CallSetupRecord> | null | undefined): string[] {
  if (!setup || typeof setup !== 'object') return []
  const out: string[] = []
  if (typeof setup.prices === 'string' && setup.prices in ASSISTANT_PRICE_WORDS) out.push(`Prices: ${ASSISTANT_PRICE_WORDS[setup.prices as AssistantPriceMode]}`)
  if (typeof setup.bookings === 'boolean') out.push(!setup.bookings ? 'Bookings: off' : setup.canBook ? 'Bookings: on' : 'Bookings: on, with no saved availability to book into (she takes the time that suits)')
  if (setup.questions === false) out.push('Answering questions: off')
  if (setup.advice === false) out.push('General advice: off')
  if (typeof setup.pace === 'string' && setup.pace in ASSISTANT_PACE_WORDS) out.push(`Speaking pace: ${ASSISTANT_PACE_WORDS[setup.pace as AssistantPace]}`)
  return out
}

/** Check what the Assistant page sends. Only what was sent is changed. Pure. */
export function checkSettings(input: SettingsInput): { ok: true; row: Record<string, unknown> } | { ok: false; message: string } {
  const row: Record<string, unknown> = {}
  const flag = (key: keyof SettingsInput, column: string): string | null => {
    if (input[key] === undefined) return null
    if (typeof input[key] !== 'boolean') return `${String(key)} must be on or off.`
    row[column] = input[key]
    return null
  }
  for (const [key, column] of [['enabled', 'enabled'], ['bookings', 'bookings'], ['questions', 'questions'], ['advice', 'advice']] as const) {
    const problem = flag(key, column)
    if (problem) return { ok: false, message: problem }
  }
  if (input.prices !== undefined) {
    if (!(ASSISTANT_PRICE_MODES as readonly unknown[]).includes(input.prices)) return { ok: false, message: 'Choose what she does with prices.' }
    row.prices_mode = input.prices
  }
  if (input.pace !== undefined) {
    if (!(ASSISTANT_PACES as readonly unknown[]).includes(input.pace)) return { ok: false, message: 'Choose a speaking pace.' }
    row.speaking_pace = input.pace
  }
  if (input.voice !== undefined) {
    if (typeof input.voice !== 'string' || !voicesOffered().includes(input.voice)) return { ok: false, message: 'Choose one of the listed voices.' }
    row.voice = input.voice
  }
  const text = (key: 'greeting' | 'urgent', column: string, max: number, what: string): string | null => {
    if (input[key] === undefined) return null
    if (input[key] !== null && typeof input[key] !== 'string') return `${what} must be text.`
    const value = typeof input[key] === 'string' ? (input[key] as string).replace(/\s+/g, ' ').trim() : ''
    if (value.length > max) return `${what} can be at most ${max} characters.`
    row[column] = value || null
    return null
  }
  const greeting = text('greeting', 'greeting', ASSISTANT.greetingLimit, 'The greeting')
  if (greeting) return { ok: false, message: greeting }
  const urgent = text('urgent', 'urgent_text', ASSISTANT.urgentLimit, 'What counts as urgent')
  if (urgent) return { ok: false, message: urgent }
  return { ok: true, row }
}

/** Everything the Assistant page shows, in one answer */
export async function assistantPage(db: Db, state: AssistantState) {
  const [{ data: answers }, calls] = await Promise.all([db.from('assistant_answers').select('id, question, answer, asked_count, created_at, answered_at').eq('tenant_id', state.tenantId).order('created_at', { ascending: false }).limit(100), recentCalls(db, state.tenantId)])
  return {
    enabled: state.enabled,
    switches: state.switches,
    voice: state.voice,
    voices: voicesOffered(),
    pace: state.pace,
    greeting: state.greeting,
    urgent: state.urgent,
    tried: state.tried,
    minutes: state.minutes,
    testMinutes: state.testMinutes,
    engine: resolveVoiceEngine(process.env) === 'openai' && Boolean(process.env.OPENAI_API_KEY) ? ('openai' as const) : ('gemini' as const),
    questions: (answers ?? []) as Array<{ id: string; question: string; answer: string | null; asked_count: number; created_at: string; answered_at: string | null }>,
    calls,
    limits: { greeting: ASSISTANT.greetingLimit, urgent: ASSISTANT.urgentLimit, answer: ASSISTANT.answerLimit, keepDays: ASSISTANT.keepDays },
  }
}
