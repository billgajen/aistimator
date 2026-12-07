import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/server'
import { sameSecret } from '@/lib/secret-compare'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store' }
/** ISO 8601 in UTC: a date and a time, then Z (or +00:00) */
const UTC_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|\+00:?00)$/

export interface PartnerClicksAnswer {
  until: string
  clicks: Array<{ code: string; first_clicked_at: string; last_clicked_at: string; count: number }>
}

const iso = (value: unknown) => new Date(String(value)).toISOString()

/**
 * GET /api/partner-clicks?since=<ISO 8601 UTC>  (T-238), for the partners pipeline.
 * `Authorization: Bearer <PARTNER_CLICKS_TOKEN>` (compared in constant time). Wrong or missing: 401. A bad or missing
 * `since`: 400. Not switched on (no token on the server): 503. GET only. Never cached.
 *
 * 200: `{ until, clicks: [{ code, first_clicked_at, last_clicked_at, count }] }`: every code with at least one click at or
 * after `since` (and before `until`, the server's time when it answered: the next call's `since`); its first and last
 * click and its count are of all time. No pagination.
 */
async function GET(request: Request) {
  const held = process.env.PARTNER_CLICKS_TOKEN?.trim()
  if (!held) return NextResponse.json({ error: { code: 'NOT_CONFIGURED', message: 'Partner clicks are not switched on.' } }, { status: 503, headers: NO_STORE })
  const given = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)\s*$/i)?.[1] ?? null
  if (!sameSecret(given, held)) return NextResponse.json({ error: { code: 'UNAUTHORIZED', message: 'A valid token is required.' } }, { status: 401, headers: NO_STORE })

  const since = new URL(request.url).searchParams.get('since') ?? ''
  if (!UTC_TIME.test(since) || Number.isNaN(Date.parse(since))) {
    return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: 'since must be a time in ISO 8601, UTC (e.g. 2026-12-07T00:00:00Z).' } }, { status: 400, headers: NO_STORE })
  }

  const { data, error } = await createAdminClient().rpc('partner_clicks_since', { p_since: new Date(since).toISOString() })
  if (error || !data) {
    console.error('[Partner clicks] read failed:', error?.code ?? 'no data')
    return NextResponse.json({ error: { code: 'INTERNAL_ERROR', message: 'Could not read the clicks.' } }, { status: 500, headers: NO_STORE })
  }
  const read = data as { until: string; clicks: Array<{ code: string; first_clicked_at: string; last_clicked_at: string; count: number | string }> }
  const answer: PartnerClicksAnswer = {
    until: iso(read.until),
    clicks: (read.clicks ?? []).map((c) => ({ code: c.code, first_clicked_at: iso(c.first_clicked_at), last_clicked_at: iso(c.last_clicked_at), count: Number(c.count) })),
  }
  return NextResponse.json(answer, { headers: NO_STORE })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
export { routeGET as GET }
