import { NextResponse } from 'next/server'
import { refreshAll } from '@/lib/calendar/google/sync'
import { sameSecret } from '@/lib/secret-compare'
import { createAdminClient } from '@/lib/supabase/server'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** The worker's own secret, the one the web app already sends IT. Outside production an unset secret is let through, as the worker does. */
function fromTheWorker(request: Request): boolean {
  const expected = process.env.CLOUDFLARE_WORKER_TOKEN?.trim()
  if (!expected) return process.env.NODE_ENV !== 'production'
  const header = request.headers.get('authorization') ?? ''
  return sameSecret(header.startsWith('Bearer ') ? header.slice(7).trim() : '', expected)
}

/**
 * POST /api/internal/calendar/google-refresh
 * T-228: the worker's five-minute timer. Every business connected to Google: busy-times cache,
 * bookings written, deleted/moved events flagged (lib/calendar/google/sync.ts). Counts only.
 */
async function POST(request: Request) {
  if (!fromTheWorker(request)) return NextResponse.json({ error: { code: 'NOT_FOUND' } }, { status: 404 })
  return NextResponse.json(await refreshAll(createAdminClient()))
}

const routePOST = jsonRoute(POST)
export { routePOST as POST }
