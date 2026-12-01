import { NextResponse } from 'next/server'
import { currentTenant } from '@/lib/current-tenant'
import { countUnfinished } from '@/lib/unfinished-leads'
import { calendarOpen } from '@/lib/calendar-open'
import { assistantOpen } from '@/lib/assistant-open'
import { newCallsCount } from '@/lib/assistant/portal'
import { createAdminClient } from '@/lib/supabase/server'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

/**
 * GET /api/leads/new-count
 * T-160: how many unfinished requests the business has not seen yet — the
 * number on the menu's "Unfinished requests" item. Own tenant only.
 */
async function GET() {
  const auth = await currentTenant()
  if (!auth.ok) return auth.response
  // T-204: counted as the list shows them, one per person per service
  const count = await countUnfinished(auth.supabase, auth.tenantId, { newOnly: true })
  if (count === null) {
    return NextResponse.json({ error: { code: 'DB_ERROR', message: 'Failed to load' } }, { status: 500 })
  }
  // T-213: the menu's Calendar item, only for a business the calendar is open for (the key is absent otherwise)
  // T-214: and the Assistant item, only for a business the assistant is open for
  // T-216: and beside it, how many of the business's calls are New (asked only when she is open for it)
  const assistantNew = assistantOpen(auth.tenantId) ? await newCallsCount(createAdminClient(), auth.tenantId).catch(() => 0) : 0
  return NextResponse.json({ count, ...(calendarOpen(auth.tenantId) && { calendar: true }), ...(assistantOpen(auth.tenantId) && { assistant: true, assistantNew }) })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
export { routeGET as GET }
