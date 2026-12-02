import { NextResponse } from 'next/server'
import { unstable_noStore as noStore } from 'next/cache'
import { jsonRoute } from '@/lib/api-route'
import { readHealth } from './checks'

export const dynamic = 'force-dynamic'

/**
 * GET /api/health — T-225 (E4). For an uptime monitor: no sign-in, no secret in the answer.
 *
 *   200  { "ok": true,  "checks": { "database": "ok", "queue": "ok", "storage": "ok", "email": "ok" }, "at": "…" }
 *   503  { "ok": false, "checks": { …, "email": "fail" }, "at": "…" }
 *
 * The four checks, their two-second limit and the 30 seconds an answer is kept are in ./checks.ts.
 * No rate limit of its own: an answer is worked out at most once in 30 seconds on a server, and
 * every other request is answered from memory without leaving it.
 */
async function GET(): Promise<Response> {
  noStore()
  const answer = await readHealth()
  return NextResponse.json(answer, { status: answer.ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
export { routeGET as GET }
