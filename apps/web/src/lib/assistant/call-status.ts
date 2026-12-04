/**
 * T-216: the status of a call, as the business keeps it, and the page's two tabs. Pure.
 *
 * A call's status is the business's own once it has set one. Until then it is the call's own
 * record: "Estimate sent" when she emailed the customer an estimate, "Booked" when she booked a
 * visit or a call back, otherwise "New". An estimate that is waiting for the business to check
 * has NOT been sent, so that call stays "New". Opening a call changes nothing.
 *
 * T-219: a call that PASSED SOMETHING ON to the business is New until the business says otherwise,
 * whatever else she did on it (a visit she booked does not settle a message she took). Its
 * handover has no status of its own: it is the call's, in three words (New, Called back, Done).
 */
import { ASSISTANT_CALL_STATUSES, type AssistantCallStatus } from '@qolumns/shared'

export interface StatusRecord {
  business_status?: string | null
  booking_id?: string | null
  events_json?: ReadonlyArray<{ kind: string; data?: Record<string, unknown> }> | null
  /** T-219: what she passed on from this call, when she did */
  handover_json?: unknown
}

export const isCallStatus = (value: unknown): value is AssistantCallStatus => (ASSISTANT_CALL_STATUSES as readonly unknown[]).includes(value)

/** The status a call has by its own record, with nothing set by the business */
export function automaticStatus(call: StatusRecord): AssistantCallStatus {
  const events = call.events_json ?? []
  // something was passed to the business: it is theirs to settle
  if (call.handover_json && typeof call.handover_json === 'object') return 'new'
  if (call.booking_id || events.some((e) => e.kind === 'visit_booked' || e.kind === 'call_back_booked')) return 'booked'
  // sent to the customer: straight away, or marked as one the business will confirm. Held for approval is not sent.
  if (events.some((e) => e.kind === 'estimate_sent' && (e.data?.how === 'sent' || e.data?.how === 'shown'))) return 'estimate_sent'
  return 'new'
}

export const statusOf = (call: StatusRecord): AssistantCallStatus => (isCallStatus(call.business_status) ? call.business_status : automaticStatus(call))

/** The list's order: New first, then the rest; newest first within each */
export function newFirst<T extends { status: AssistantCallStatus; startedAt: string; handover?: { urgency: string } | null }>(calls: readonly T[]): T[] {
  // T-219: among the New, what was passed on comes first, the most urgent at the top
  const press = (call: T) => (call.status !== 'new' ? 9 : !call.handover ? 3 : call.handover.urgency === 'urgent' ? 0 : call.handover.urgency === 'today' ? 1 : 2)
  return [...calls].sort((a, b) => press(a) - press(b) || b.startedAt.localeCompare(a.startedAt))
}

/** How many of the listed calls are New: the number on the menu item. A call still under way is not counted. */
export const countNew = (calls: ReadonlyArray<StatusRecord & { status?: string | null }>): number => calls.filter((call) => call.status !== 'live' && statusOf(call) === 'new').length

/** T-229: and Phone, the Murph number */
export type AssistantTab = 'calls' | 'settings' | 'phone'

/**
 * Which tab the page opens on: Calls once the business has had at least one call (its own test
 * calls count), Settings before that. A tab named in the address wins, and so does a call named there.
 */
export function defaultTab(calls: number, asked?: { tab?: string | null; call?: string | null }): AssistantTab {
  if (asked?.call) return 'calls'
  if (asked?.tab === 'calls' || asked?.tab === 'settings' || asked?.tab === 'phone') return asked.tab
  return calls > 0 ? 'calls' : 'settings'
}
