import { failed, knowledgeAnswer, refused, teachingFor } from '@/lib/assistant/knowledge-route'
import { addFact, confirmAll, deleteFact, updateFact } from '@/lib/assistant/knowledge-store'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

type Body = { id?: unknown; body?: unknown; topic?: unknown; confirmed?: unknown; confirmAll?: unknown } | null
const read = async (request: Request): Promise<Body> => (await request.json().catch(() => null)) as Body

/**
 * POST /api/assistant/knowledge/facts   { body, topic? }
 * T-216: a fact the business types itself. It is the business's own word, so it is confirmed as
 * it is added. One that looks like a price is kept and shown, and never used.
 */
async function POST(request: Request) {
  const asked = await teachingFor()
  if (!asked.ok) return asked.response
  try {
    const body = await read(request)
    const made = await addFact(asked.mine.db, asked.mine.tenantId, { body: body?.body, topic: body?.topic })
    return made.ok ? knowledgeAnswer(asked.mine) : refused(400, made.message)
  } catch (error) {
    return failed('adding a fact', error)
  }
}

/**
 * PATCH /api/assistant/knowledge/facts   { id, body?, topic?, confirmed? }  or  { confirmAll: true }
 * Edit a fact, confirm it, or confirm every fact still waiting. Only a confirmed fact reaches her.
 */
async function PATCH(request: Request) {
  const asked = await teachingFor()
  if (!asked.ok) return asked.response
  try {
    const body = await read(request)
    if (body?.confirmAll === true) {
      await confirmAll(asked.mine.db, asked.mine.tenantId)
      return knowledgeAnswer(asked.mine)
    }
    if (typeof body?.id !== 'string') return refused(400, 'Which fact?')
    const changed = await updateFact(asked.mine.db, asked.mine.tenantId, body.id, { body: body.body, topic: body.topic, confirmed: body.confirmed })
    return changed.ok ? knowledgeAnswer(asked.mine) : refused(400, changed.message)
  } catch (error) {
    return failed('changing a fact', error)
  }
}

/** DELETE /api/assistant/knowledge/facts   { id } */
async function DELETE(request: Request) {
  const asked = await teachingFor()
  if (!asked.ok) return asked.response
  try {
    const body = await read(request)
    if (typeof body?.id !== 'string') return refused(400, 'Which fact?')
    await deleteFact(asked.mine.db, asked.mine.tenantId, body.id)
    return knowledgeAnswer(asked.mine)
  } catch (error) {
    return failed('removing a fact', error)
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
const routePATCH = jsonRoute(PATCH)
const routeDELETE = jsonRoute(DELETE)
export { routePOST as POST, routePATCH as PATCH, routeDELETE as DELETE }
