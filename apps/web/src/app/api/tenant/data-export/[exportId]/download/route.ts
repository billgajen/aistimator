import { unstable_noStore as noStore } from 'next/cache'
import { NextResponse } from 'next/server'
import { exportDownloadUrl } from '@/lib/account/export'
import { requireAccountOwner } from '@/lib/account/route-auth'
import { jsonRoute } from '@/lib/api-route'
import { createAdminClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

const STATUS = { not_found: 404, expired: 410, not_ready: 409, storage: 503 } as const

/**
 * GET /api/tenant/data-export/:exportId/download  (T-225, E1)
 * An address for one finished copy of the signed-in business's data. It works for five minutes
 * and saves the zip as a file. Another business's copy, or a made-up id, is "not found".
 *   200 { url, expiresInSeconds }
 *   404 NOT_FOUND · 410 EXPIRED (the file was deleted on its date) · 409 NOT_READY · 503 STORAGE
 */
async function GET(request: Request, { params }: { params: { exportId: string } }) {
  noStore()
  const auth = await requireAccountOwner(request)
  if (!auth.ok) return auth.response
  const result = await exportDownloadUrl(createAdminClient(), auth.tenantId, params.exportId)
  if (result.ok) return NextResponse.json({ url: result.url, expiresInSeconds: result.expiresInSeconds }, { headers: { 'Cache-Control': 'no-store' } })
  return NextResponse.json({ error: { code: result.why.toUpperCase(), message: result.message } }, { status: STATUS[result.why] })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
export { routeGET as GET }
