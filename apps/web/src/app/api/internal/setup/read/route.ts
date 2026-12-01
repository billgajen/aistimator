import { NextResponse } from 'next/server'
import { jsonRoute } from '@/lib/api-route'
import { fromTheWorker } from '@/lib/from-the-worker'
import { readDocumentForSetup, readSiteForSetup } from '@/lib/setup-read'
import { createAdminClient } from '@/lib/supabase/server'
import { validatePublicUrl } from '@/lib/website-extract'

export const dynamic = 'force-dynamic'
// reading only (pages fetched within a 30-second budget, or one file opened): no model is asked here
export const maxDuration = 60

const fail = (status: number, code: string, message?: string) => NextResponse.json({ error: { code, ...(message && { message }) } }, { status })

/**
 * POST /api/internal/setup/read   { tenantId, what: "site", url } | { tenantId, what: "document", assetId }
 * T-222: read a business's website, or a document it uploaded, for a setup job. Asked only by the
 * worker (apps/worker/src/setup-jobs.ts), with the secret the two share: to anyone else it is not
 * there. It answers the text, page by page, or (for a scan or a picture) where the worker can
 * fetch the file for the next ten minutes. The worker then asks the model; this route never does.
 *
 * 422 with a plain sentence when the site or the file cannot be read: the job fails with that
 * sentence, and the business reads it.
 */
async function POST(request: Request) {
  if (!fromTheWorker(request)) return fail(404, 'NOT_FOUND')
  const body = (await request.json().catch(() => null)) as { tenantId?: unknown; what?: unknown; url?: unknown; assetId?: unknown } | null
  if (typeof body?.tenantId !== 'string' || !body.tenantId) return fail(400, 'INVALID_REQUEST')

  if (body.what === 'site') {
    if (typeof body.url !== 'string') return fail(400, 'INVALID_REQUEST')
    const checked = validatePublicUrl(body.url.trim())
    if (!checked.ok) return fail(422, 'unreadable', checked.reason)
    const read = await readSiteForSetup(body.url.trim())
    return read.ok ? NextResponse.json(read) : fail(422, read.code, read.message)
  }

  if (body.what === 'document') {
    if (typeof body.assetId !== 'string' || !body.assetId) return fail(400, 'INVALID_REQUEST')
    // T-221: a file is read only as the business it belongs to
    const { data: asset } = await createAdminClient().from('assets').select('r2_key, content_type').eq('id', body.assetId).eq('tenant_id', body.tenantId).maybeSingle()
    if (!asset) return fail(422, 'unreadable', 'We could not find that file. Upload it again.')
    const read = await readDocumentForSetup(asset as { r2_key: string; content_type: string | null })
    return read.ok ? NextResponse.json(read) : fail(422, read.code, read.message)
  }
  return fail(400, 'INVALID_REQUEST')
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
