import { failed, knowledgeAnswer, teachingFor } from '@/lib/assistant/knowledge-route'
import { learnFrom, listSources } from '@/lib/assistant/knowledge-store'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** Stop starting another source once this much of the function's time is used */
const BUDGET_MS = 30_000

/**
 * POST /api/assistant/knowledge/learn
 * T-216: draw the facts from every source that has been read and not yet learned from. Each new
 * fact is kept UNCONFIRMED: nothing here is used on a call until the business confirms it. One
 * source at a time, within the function's time; the answer's `toLearn` says how many are left
 * (the page asks again).
 */
async function POST() {
  const asked = await teachingFor()
  if (!asked.ok) return asked.response
  const { mine } = asked
  try {
    const started = Date.now()
    const { data: tenant } = await mine.db.from('tenants').select('name').eq('id', mine.tenantId).maybeSingle()
    const name = (tenant as { name?: string } | null)?.name || 'the business'
    let added = 0
    let couldNot = 0
    for (const source of (await listSources(mine.db, mine.tenantId)).filter((s) => s.state === 'done' && !s.learned_at)) {
      if (Date.now() - started > BUDGET_MS) break
      const learned = await learnFrom(mine.db, mine.tenantId, source, name)
      if (learned.ok) added += learned.added
      else couldNot += 1
    }
    return knowledgeAnswer(mine, { added, couldNot })
  } catch (error) {
    return failed('learning', error)
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
