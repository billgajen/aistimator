import { failed, knowledgeAnswer, refused, teachingFor } from '@/lib/assistant/knowledge-route'
import { readStoredDocument, removeSource, sourceById } from '@/lib/assistant/knowledge-store'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * POST /api/assistant/knowledge/sources/:id
 * T-216: read a document that has just been uploaded: what it really is comes from its own bytes
 * (a file that is not what its name says is turned away), then its text is kept. Another
 * business's document is not found.
 */
async function POST(_request: Request, { params }: { params: { id: string } }) {
  const asked = await teachingFor()
  if (!asked.ok) return asked.response
  const { mine } = asked
  try {
    const source = await sourceById(mine.db, mine.tenantId, params.id)
    if (!source || source.kind !== 'document') return refused(404, 'Not found', 'NOT_FOUND')
    const read = await readStoredDocument(mine.db, mine.tenantId, source)
    return knowledgeAnswer(mine, { read: read.ok })
  } catch (error) {
    return failed('reading a document', error)
  }
}

/**
 * DELETE /api/assistant/knowledge/sources/:id
 * Remove the website or a document: its file from storage, its stored text, and every fact drawn
 * only from it.
 */
async function DELETE(_request: Request, { params }: { params: { id: string } }) {
  const asked = await teachingFor()
  if (!asked.ok) return asked.response
  const { mine } = asked
  try {
    const source = await sourceById(mine.db, mine.tenantId, params.id)
    if (!source) return refused(404, 'Not found', 'NOT_FOUND')
    const removed = await removeSource(mine.db, mine.tenantId, source)
    return knowledgeAnswer(mine, { factsRemoved: removed.factsRemoved })
  } catch (error) {
    return failed('removing a source', error)
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
const routeDELETE = jsonRoute(DELETE)
export { routePOST as POST, routeDELETE as DELETE }
