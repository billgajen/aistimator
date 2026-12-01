import { NextResponse, type NextRequest } from 'next/server'
import { notThere, voiceTestAdmin } from '@/lib/assistant/access'
import { timelineOf, timelineRows } from '@/lib/assistant/timeline'
import { createAdminClient } from '@/lib/supabase/server'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

/**
 * GET /api/admin/voice-test/timeline            the newest calls, to choose from
 * GET /api/admin/voice-test/timeline?call=<id>  "What she did" on one call
 *
 * T-220. For the platform's admin only, and only while the voice-test page exists (the same check
 * as that page): to anyone else this address is not there. It answers names, times and outcomes
 * (lib/assistant/timeline.ts): never who called, what was said, or a tool's arguments.
 */
async function GET(request: NextRequest) {
  const admin = await voiceTestAdmin()
  if (!admin) return notThere()
  const db = createAdminClient()
  const callId = request.nextUrl.searchParams.get('call')
  if (!callId) {
    const { data } = await db.from('assistant_calls').select('id, kind, placed_on, status, started_at, seconds, end_reason, outcome, tenants!tenant_id ( name )').order('started_at', { ascending: false }).limit(40)
    const calls = ((data ?? []) as unknown as Array<{ id: string; kind: string; placed_on: string | null; status: string; started_at: string; seconds: number | null; end_reason: string | null; outcome: string | null; tenants: { name?: string } | Array<{ name?: string }> | null }>).map((c) => ({
      id: c.id,
      business: (Array.isArray(c.tenants) ? c.tenants[0]?.name : c.tenants?.name) ?? '',
      kind: c.kind,
      placedOn: c.placed_on,
      status: c.status,
      startedAt: c.started_at,
      seconds: c.seconds ?? 0,
      endReason: c.end_reason,
      outcome: c.outcome,
    }))
    return NextResponse.json({ calls })
  }
  if (!/^[\w-]{6,80}$/.test(callId)) return NextResponse.json({ error: { code: 'INVALID_INPUT', message: 'That is not a call.' } }, { status: 400 })
  const { data } = await db.from('assistant_calls').select('id, kind, status, started_at, seconds, end_reason, timeline_json').eq('id', callId).maybeSingle()
  const call = data as { id: string; kind: string; status: string; started_at: string; seconds: number | null; end_reason: string | null; timeline_json?: unknown } | null
  if (!call) return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'There is no such call.' } }, { status: 404 })
  const timeline = timelineOf(call.timeline_json)
  return NextResponse.json({ call: { id: call.id, kind: call.kind, status: call.status, startedAt: call.started_at, seconds: call.seconds ?? 0, endReason: call.end_reason }, kept: call.timeline_json != null, rows: timelineRows(timeline) })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
export { routeGET as GET }
