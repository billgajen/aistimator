/**
 * T-214: a business's assistant, as the server reads it: whether she is open for the business,
 * how the business has set her up, and how many of its minutes are used. Server only.
 *
 * `loadAssistant` answers null for a business the assistant is not open for (ASSISTANT_OPEN),
 * before anything is read: closed means nothing here runs.
 *
 * Minutes are counted from the calls themselves (assistant_calls.billed_seconds): a customer's
 * calls this billing month for a business on a plan, every customer call ever for a free account,
 * and the owner's own test calls this month against their own 20 minutes. No counter can drift
 * from the calls it counts.
 */
import { unstable_noStore as noStore } from 'next/cache'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  ASSISTANT,
  ASSISTANT_PACES,
  DEFAULT_ASSISTANT_PACE,
  DEFAULT_ASSISTANT_SWITCHES,
  LIVE_VOICES,
  DEFAULT_LIVE_VOICE,
  assistantAllowance,
  minutesState,
  type AssistantCallKind,
  type AssistantPace,
  type AssistantPriceMode,
  type AssistantSwitches,
  type MinutesState,
  resolveVoiceEngine,
} from '@qolumns/shared'
import { assistantOpen } from '@/lib/assistant-open'
import { setupOf, type SetupState } from './setup-rules'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

export interface AssistantSettingsRow {
  tenant_id: string
  enabled: boolean
  prices_mode: string
  bookings: boolean
  questions: boolean
  advice: boolean
  voice: string | null
  greeting: string | null
  urgent_text: string | null
  tried_at: string | null
  warned_period: string | null
  /** T-215 (migration 54): 'normal' or 'slower' */
  speaking_pace?: string | null
  /** T-216 (migration 55): the guided setup's place, when it finished, the business's notes, and when it was last told of new facts */
  setup_json?: unknown
  setup_done_at?: string | null
  notes_text?: string | null
  knowledge_told_at?: string | null
  /** T-217 (migration 56): what became of the last "something to confirm" email */
  knowledge_email_json?: unknown
  /** T-226 (migration 65): customers may call her from their estimate page */
  estimate_calls?: boolean | null
}

export interface AssistantState {
  tenantId: string
  /** The business has switched her on */
  enabled: boolean
  switches: AssistantSwitches
  voice: string
  /** T-215: how fast she speaks */
  pace: AssistantPace
  greeting: string | null
  urgent: string | null
  /** The owner has made a test call */
  tried: boolean
  /** T-216: where the guided first setup has got to, and whether it is finished */
  setup: SetupState
  /** T-216: the business's own notes for her, as it typed them */
  notes: string | null
  /** What the business has answered for her, used on every call */
  answers: Array<{ question: string; answer: string }>
  /** The customer minutes: used and allowed */
  minutes: MinutesState
  /** The owner's own test minutes this month */
  testMinutes: MinutesState
  period: string
  row: AssistantSettingsRow | null
}

/** The voices a business chooses from: the first few of the engine's own list, the default first */
export function voicesOffered(): string[] {
  const rest = LIVE_VOICES.filter((voice) => voice !== DEFAULT_LIVE_VOICE)
  return [DEFAULT_LIVE_VOICE, ...rest].slice(0, ASSISTANT.voicesOffered)
}

const priceMode = (value: unknown): AssistantPriceMode => (value === 'off' || value === 'typical' || value === 'full' ? value : DEFAULT_ASSISTANT_SWITCHES.prices)

/** T-215: the pace a business has set; anything else is the normal one */
export const paceOf = (value: unknown): AssistantPace => ((ASSISTANT_PACES as readonly unknown[]).includes(value) ? (value as AssistantPace) : DEFAULT_ASSISTANT_PACE)

export function switchesOf(row: Partial<AssistantSettingsRow> | null | undefined): AssistantSwitches {
  if (!row) return { ...DEFAULT_ASSISTANT_SWITCHES }
  // T-226: estimate calls are on only when the business switched them on (a row from before migration 65 has none: off)
  return { prices: priceMode(row.prices_mode), bookings: row.bookings !== false, questions: row.questions !== false, advice: row.advice !== false, estimateCalls: row.estimate_calls === true }
}

/** This billing month, as a key ("202611") and as the instant it began (UTC) */
export function billingMonth(now: Date = new Date()): { period: string; startIso: string } {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  return { period: `${start.getUTCFullYear()}${String(start.getUTCMonth() + 1).padStart(2, '0')}`, startIso: start.toISOString() }
}

/** Seconds counted for a business's calls of one kind, since an instant (or ever) */
export async function countedSeconds(db: Db, tenantId: string, kind: AssistantCallKind, sinceIso: string | null): Promise<number> {
  let query = db.from('assistant_calls').select('billed_seconds').eq('tenant_id', tenantId).eq('kind', kind).gt('billed_seconds', 0).limit(5000)
  if (sinceIso) query = query.gte('started_at', sinceIso)
  const { data, error } = await query
  if (error) throw new Error(`assistant minutes: ${error.message}`)
  return ((data ?? []) as Array<{ billed_seconds: number }>).reduce((sum, row) => sum + (row.billed_seconds || 0), 0)
}

/** A business's assistant. Null when the assistant is not open for it: nothing is read. */
export async function loadAssistant(db: Db, tenantId: string | null | undefined, now: Date = new Date()): Promise<AssistantState | null> {
  if (!tenantId || !assistantOpen(tenantId)) return null
  // read fresh, always: a GET route would otherwise be handed an earlier read (a switch since turned, minutes since used)
  noStore()
  const month = billingMonth(now)
  const [settings, subscription, answers] = await Promise.all([
    db.from('assistant_settings').select('*').eq('tenant_id', tenantId).maybeSingle(),
    db.from('subscriptions').select('plan_id, status').eq('tenant_id', tenantId).maybeSingle(),
    db.from('assistant_answers').select('question, answer').eq('tenant_id', tenantId).not('answer', 'is', null).order('created_at', { ascending: true }).limit(60),
  ])
  if (settings.error) throw new Error(`assistant settings: ${settings.error.message}`)
  const row = (settings.data as AssistantSettingsRow | null) ?? null
  const allowance = assistantAllowance(subscription.data as { plan_id?: string | null; status?: string | null } | null)
  const [used, tested] = await Promise.all([
    countedSeconds(db, tenantId, 'customer', allowance.per === 'month' ? month.startIso : null),
    countedSeconds(db, tenantId, 'owner_test', month.startIso),
  ])
  const offered = voicesOffered()
  return {
    tenantId,
    enabled: row?.enabled === true,
    switches: switchesOf(row),
    voice: row?.voice && offered.includes(row.voice) ? row.voice : offered[0]!,
    pace: paceOf(row?.speaking_pace),
    greeting: row?.greeting?.trim() || null,
    urgent: row?.urgent_text?.trim() || null,
    tried: Boolean(row?.tried_at),
    setup: setupOf(row),
    notes: row?.notes_text?.trim() || null,
    answers: ((answers.data ?? []) as Array<{ question: string; answer: string | null }>).flatMap((a) => (a.answer?.trim() ? [{ question: a.question, answer: a.answer.trim() }] : [])),
    minutes: minutesState(used, allowance),
    testMinutes: minutesState(tested, { minutes: ASSISTANT.ownerTestMinutes, per: 'month' }),
    period: allowance.per === 'month' ? month.period : 'total',
    row,
  }
}

/** Why a customer cannot be offered a call right now; null when they can */
export type Unavailable = 'closed' | 'off' | 'no_minutes'

/**
 * T-226: `placedOn` 'estimate': a call from a customer's estimate page, which the business must have switched on
 * as well ("Let customers call Murph from their estimate"). Off, it is as if she were off there: no call option.
 */
export function customerAvailability(state: AssistantState | null, placedOn?: string | null): Unavailable | null {
  if (!state) return 'closed'
  if (!state.enabled) return 'off'
  if (placedOn === 'estimate' && !state.switches.estimateCalls) return 'off'
  if (!state.minutes.left) return 'no_minutes'
  return null
}

/**
 * T-216: she is on only for a business that has finished its setup (or had her on before there was
 * one): `setupOf` says which. Switching her on is the setup's last step; once on she stays on
 * until the business turns her off, and turning her off does not undo the setup.
 */

/** Make sure a business has a settings row (she is off in it until the business turns her on) */
export async function ensureSettings(db: Db, tenantId: string): Promise<void> {
  await db.from('assistant_settings').upsert({ tenant_id: tenantId }, { onConflict: 'tenant_id', ignoreDuplicates: true })
}

/**
 * What a customer's page is told: nothing unless she is switched on; then whether a call can start
 * now, and on which engine (the page prepares its side of the call before asking). Never throws.
 */
export async function assistantForCustomer(db: Db, tenantId: string, placedOn?: 'estimate'): Promise<{ available: boolean; engine: 'gemini' | 'openai' } | null> {
  try {
    const state = await loadAssistant(db, tenantId)
    // T-226: the estimate page asks with 'estimate': nothing there unless the business switched estimate calls on (same read)
    const why = customerAvailability(state, placedOn)
    if (why === 'closed' || why === 'off') return null
    return { available: why === null, engine: resolveVoiceEngine(process.env) === 'openai' && Boolean(process.env.OPENAI_API_KEY) ? 'openai' : 'gemini' }
  } catch (error) {
    console.error('[Assistant] availability failed:', error instanceof Error ? error.name : 'unknown error')
    return null
  }
}
