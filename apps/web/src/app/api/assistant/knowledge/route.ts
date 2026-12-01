import { NextResponse } from 'next/server'
import { knowledgeView } from '@/lib/assistant/knowledge-portal'
import { assistantFor } from '@/lib/assistant/portal'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

/**
 * GET /api/assistant/knowledge
 * T-216: what she knows, as the business sees it: its website and documents with their state
 * (asked again every moment while one is being read, to show progress), every fact with whether
 * it is used, and how much stored text a look-up has. Own business only; 404 when the assistant
 * is not open for it.
 */
async function GET() {
  const mine = await assistantFor()
  if (!mine.ok) return mine.response
  try {
    return NextResponse.json(await knowledgeView(mine.db, mine.tenantId, mine.state.notes))
  } catch (error) {
    console.error('[Assistant] knowledge failed:', error instanceof Error ? error.name : 'unknown error')
    return NextResponse.json({ error: { code: 'DB_ERROR', message: 'Failed to load' } }, { status: 500 })
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
export { routeGET as GET }
