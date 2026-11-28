/**
 * T-214: "Questions for you". A question a caller asked that she could not answer is kept for the
 * business to answer once; she then uses the answer on every later call. Server only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

const oneLine = (text: string, max: number) => text.replace(/\s+/g, ' ').trim().slice(0, max)

/** Keep a question she could not answer for the business to answer once. The same question asked again is counted, not added. */
export async function keepQuestion(db: Db, tenantId: string, callId: string, question: string): Promise<void> {
  const asked = oneLine(question, 300)
  if (!asked) return
  const { data } = await db.from('assistant_answers').select('id, question, asked_count').eq('tenant_id', tenantId).order('created_at', { ascending: false }).limit(200)
  const key = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  const same = ((data ?? []) as Array<{ id: string; question: string; asked_count: number }>).find((row) => key(row.question) === key(asked))
  if (same) await db.from('assistant_answers').update({ asked_count: (same.asked_count || 1) + 1 }).eq('id', same.id).eq('tenant_id', tenantId)
  else await db.from('assistant_answers').insert({ tenant_id: tenantId, question: asked, call_id: callId })
}
