/**
 * T-229: a request for a call back that used no minutes, kept with the business's calls and passed
 * on like any other handover (handover-store.ts). Moved out of the call-back route unchanged, so
 * the phone line's "no minutes left" answer is the same request: the web form's call-back, and a
 * phone caller's reason in their own words with the number they called from. Server only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { createCall, endCall, type PlacedOn } from './calls'
import { passOn, type PassedOn } from './handover-store'
import type { CallContact } from './session'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

export async function recordCallBack(db: Db, input: { tenantId: string; placedOn: PlacedOn; quoteId?: string | null; contact: CallContact; reason: string; when?: string | null }): Promise<{ callId: string; passed: PassedOn | null }> {
  const at = new Date().toISOString()
  const callId = await createCall(db, { tenantId: input.tenantId, kind: 'call_back_form', placedOn: input.placedOn, quoteId: input.quoteId ?? null, contact: input.contact })
  await db
    .from('assistant_calls')
    .update({ events_json: [{ at, kind: 'call_back', text: input.reason || 'Asked for a call back.' }, ...(input.when ? [{ at, kind: 'preferred_time', text: input.when }] : [])], outcome: 'call_back', needs_action: true, notes_sent_at: at })
    .eq('id', callId)
    .eq('tenant_id', input.tenantId)
  await endCall(db, input.tenantId, callId, { reason: 'form' })
  const passed = await passOn(db, { tenantId: input.tenantId, callId, add: { kind: 'call_back', text: [input.reason || 'Asked for a call back.', input.when ? `Best time: ${input.when}.` : ''].filter(Boolean).join(' ') } })
  return { callId, passed }
}
