import { timingSafeEqual } from 'crypto'
import { NextResponse } from 'next/server'
import { assistantOpen } from '@/lib/assistant-open'
import { sourceById } from '@/lib/assistant/knowledge-store'
import { rereadWebsite } from '@/lib/assistant/notify'
import { createAdminClient } from '@/lib/supabase/server'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'
// one site: its pages, then (only when something changed) its facts
export const maxDuration = 60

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
 * POST /api/internal/assistant/reread   { tenantId, sourceId }
 * T-217: read ONE business's website again. Asked only by the worker, one queue job a business
 * (apps/worker/src/assistant-jobs.ts), with the secret the two share: to anyone else it is not
 * there. The reading is the same as "Read again" on the business's own page; what is new is kept
 * unconfirmed, and the business is emailed once when there is something to confirm.
 *
 * 404 for a site that is no longer there to read (removed since it was queued, not a website, or
 * the assistant no longer open for that business): the worker then finishes the job.
 */
async function POST(request: Request) {
  if (!fromTheWorker(request)) return fail(404, 'NOT_FOUND')
  const body = (await request.json().catch(() => null)) as { tenantId?: unknown; sourceId?: unknown } | null
  if (typeof body?.tenantId !== 'string' || typeof body.sourceId !== 'string') return fail(400, 'INVALID_REQUEST')
  if (!assistantOpen(body.tenantId)) return fail(404, 'NOT_FOUND')
  try {
    const db = createAdminClient()
    const source = await sourceById(db, body.tenantId, body.sourceId)
    if (!source || source.kind !== 'website') return fail(404, 'NOT_FOUND')
    return NextResponse.json(await rereadWebsite(db, source))
  } catch (error) {
    console.error('[Assistant] a queued re-read failed:', error instanceof Error ? error.name : 'unknown error')
    return fail(500, 'INTERNAL_ERROR')
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
