import { failed, refused, teachingFor } from '@/lib/assistant/knowledge-route'
import { addDocument } from '@/lib/assistant/knowledge-store'
import { NextResponse } from 'next/server'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

/**
 * POST /api/assistant/knowledge/documents   { name, contentType, sizeBytes }
 * T-216: a document on its way. Answers with its id and the one address its bytes may be PUT to:
 * good for exactly that many bytes of exactly that type, in private storage, under the
 * business's own folder. The file is not read here: the page sends it, then asks
 * POST …/sources/:id, where its real kind is checked from its bytes.
 */
async function POST(request: Request) {
  const asked = await teachingFor()
  if (!asked.ok) return asked.response
  try {
    const body = (await request.json().catch(() => null)) as { name?: unknown; contentType?: unknown; sizeBytes?: unknown } | null
    const made = await addDocument(asked.mine.db, asked.mine.tenantId, { name: body?.name, contentType: body?.contentType, sizeBytes: body?.sizeBytes })
    if (!made.ok) return refused(made.status, made.message, made.status === 503 ? 'NOT_CONFIGURED' : 'VALIDATION_ERROR')
    return NextResponse.json({ id: made.id, uploadUrl: made.uploadUrl, contentType: made.contentType, method: 'PUT' })
  } catch (error) {
    return failed('adding a document', error)
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
