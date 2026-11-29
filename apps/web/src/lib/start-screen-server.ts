/**
 * T-217: what a business offers on its start screen, read. Server only.
 *
 * Each part is asked of the module that owns it: whether she can take a call is the assistant's
 * answer (`assistantForCustomer`: open, switched on, with minutes), whether a visit can be booked
 * is the calendar's (`visitsFor`: open, availability saved, visits allowed). Nothing here decides
 * either. The rule that turns the facts into choices is start-screen.ts.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { assistantForCustomer } from '@/lib/assistant/settings'
import { visitsFor } from '@/lib/calendar/visits'
import { SENT_STATUSES, startAnswer, type StartScreen } from './start-screen'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

/**
 * What a business's page is told of its start screen, or null when there is nothing to tell (no
 * screen and no quote sent yet: it then gets the form and the answer it always got).
 * Each part is asked of the module that owns it: nothing here decides whether she is on or whether
 * a visit can be booked. Never throws.
 */
export async function startFor(db: Db, tenantId: string, tenant: { is_demo?: boolean | null } | null): Promise<StartScreen | null> {
  // the example business shows the form itself: it is what the demo is of
  if (tenant?.is_demo) return null
  try {
    const [assistant, visit, sent] = await Promise.all([
      assistantForCustomer(db, tenantId),
      visitsFor(db, tenantId),
      db.from('quotes').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId).in('status', [...SENT_STATUSES]).neq('is_test', true).limit(1),
    ])
    // T-218: two of estimate, talk and visit make a screen; a sent quote alone only offers the small link
    return startAnswer(
      { assistant: assistant?.available === true, visit: visit !== null, sentQuotes: (sent.count ?? 0) > 0 },
      { ...(assistant?.available && { assistant: { engine: assistant.engine } }), ...(visit && { visit: { minutes: visit.minutes } }) }
    )
  } catch (error) {
    console.error('[Start] the start screen could not be read:', error instanceof Error ? error.name : 'unknown error')
    return null
  }
}
