import { NextResponse } from 'next/server'
import { currentTenant } from '@/lib/current-tenant'
import { LEAD_ROW_COLUMNS, UNFINISHED_READ_LIMIT, collapseLeads, unfinishedFilter, type LeadRow } from '@/lib/unfinished-leads'
import { PULSE_LATEST_QUOTES, pulseStamp, type PulseAnswer, type PulseParts } from '@/lib/dashboard-pulse'
import { assistantOpen } from '@/lib/assistant-open'
import { unreadReplies } from '@/lib/support'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

/**
 * GET /api/quotes/pulse
 * T-204: "has anything changed for this business?" The dashboard asks while its
 * tab is on screen and reads its data again only when the stamp differs
 * (lib/dashboard-pulse.ts). Own tenant only: the signed-in session's client,
 * with the row rules, and an explicit tenant filter.
 *
 * T-224: the quotes are asked about once, from the index on
 * (tenant_id, updated_at): the times of the few that changed last, and how
 * many there are. The database sets `updated_at` on every new quote and every
 * change, so a quote priced, sent, opened, accepted, declined or edited is in
 * it, however old the quote. The menu's two numbers come with the answer.
 *
 * It returns a stamp and the menu's counts. No quote, no name, no figure.
 */
async function GET() {
  const auth = await currentTenant()
  if (!auth.ok) return auth.response
  const { supabase, tenantId } = auth

  const [quotes, leads, questions, helpUnread, calls] = await Promise.all([
    supabase
      .from('quotes')
      .select('updated_at', { count: 'exact' })
      .eq('tenant_id', tenantId)
      .not('updated_at', 'is', null)
      .order('updated_at', { ascending: false })
      .limit(PULSE_LATEST_QUOTES),
    unfinishedFilter(supabase.from('request_leads').select(LEAD_ROW_COLUMNS), tenantId).limit(UNFINISHED_READ_LIMIT),
    supabase.from('quote_feedback').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId).eq('status', 'pending'),
    // the Help item's dot. A count that cannot be read is zero: the dot must never break the answer
    unreadReplies(supabase, tenantId).catch(() => 0),
    // The count on the menu's assistant item is read again by the menu when a finished call changed.
    // Asked only for a business the assistant is open for; a call still under way is not looked at.
    assistantOpen(tenantId)
      ? supabase.from('assistant_calls').select('updated_at', { count: 'exact' }).eq('tenant_id', tenantId).eq('status', 'ended').order('updated_at', { ascending: false }).limit(1)
      : null,
  ])
  if (quotes.error || leads.error) {
    return NextResponse.json({ error: { code: 'DB_ERROR', message: 'Failed to load' } }, { status: 500 })
  }

  const entries = collapseLeads((leads.data ?? []) as LeadRow[])
  const changed = (quotes.data ?? []) as Array<{ updated_at: string | null }>
  const parts: PulseParts = {
    quotes: {
      count: quotes.count ?? 0,
      latest: changed.map((row) => row.updated_at).filter((at): at is string => typeof at === 'string'),
    },
    unfinished: {
      listed: entries.length,
      fresh: entries.filter((entry) => entry.isNew).length,
      lastActiveAt: entries[0]?.lastActiveAt ?? null,
    },
    // A failed count is "none": it must not stop the rest of the answer
    questions: questions.count ?? 0,
    ...(calls && !calls.error && { calls: { ended: calls.count ?? 0, latest: ((calls.data ?? []) as Array<{ updated_at: string | null }>)[0]?.updated_at ?? null } }),
  }
  const answer: PulseAnswer = { stamp: pulseStamp(parts), newUnfinished: parts.unfinished.fresh, helpUnread }
  return NextResponse.json(answer, { headers: { 'Cache-Control': 'no-store' } })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
export { routeGET as GET }
