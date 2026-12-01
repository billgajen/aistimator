import { timingSafeEqual } from 'crypto'
import { NextResponse } from 'next/server'
import { assistantOpen } from '@/lib/assistant-open'
import { remindIfStillNew } from '@/lib/assistant/handover-store'
import { createAdminClient } from '@/lib/supabase/server'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

const fail = (status: number, code: string) => NextResponse.json({ error: { code } }, { status })

/** The worker's own secret, the one the web app already sends IT. Outside production an unset secret is let through, as the worker does. */
function fromTheWorker(request: Request): boolean {
  const expected = process.env.CLOUDFLARE_WORKER_TOKEN?.trim()
  if (!expected) return process.env.NODE_ENV !== 'production'
  const header = request.headers.get('authorization') ?? ''
  const given = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  return given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected))
}

/**
 * POST /api/internal/assistant/nudge   { tenantId, callId }
 * T-219: the one reminder about something the assistant passed on. Asked only by the worker's
 * queue job (apps/worker/src/assistant-jobs.ts), with the secret the two share: to anyone else it
 * is not there. Everything is decided here: it is sent only when the call is still New and its
 * four working hours have passed, and only once (a write claims it, so the daily job and a queue
 * job can never both send it).
 *
 * The answer: { sent: true }, or { sent: false, why } where `not_due` carries `waitSeconds` (the
 * job waits and asks again). 404 for a business the assistant is no longer open for.
 */
async function POST(request: Request) {
  if (!fromTheWorker(request)) return fail(404, 'NOT_FOUND')
  const body = (await request.json().catch(() => null)) as { tenantId?: unknown; callId?: unknown } | null
  if (typeof body?.tenantId !== 'string' || typeof body.callId !== 'string') return fail(400, 'INVALID_REQUEST')
  if (!assistantOpen(body.tenantId)) return fail(404, 'NOT_FOUND')
  return NextResponse.json(await remindIfStillNew(createAdminClient(), body.tenantId, body.callId))
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
