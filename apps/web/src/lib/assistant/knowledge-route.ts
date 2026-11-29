/**
 * T-216: what every route that teaches her asks first. Server only.
 *
 * The signed-in business, with the assistant open for it (a 404 otherwise, as if the route were
 * not there), and within the limit on teaching: each of these routes asks another server or a
 * model for something. The business is the session's own: no route reads it from what is sent.
 */
import { NextResponse } from 'next/server'
import { checkRateLimit, rateLimitedResponse } from '@/lib/rate-limit'
import { knowledgeView } from './knowledge-portal'
import { assistantFor } from './portal'

type Mine = Extract<Awaited<ReturnType<typeof assistantFor>>, { ok: true }>

export async function teachingFor(): Promise<{ ok: true; mine: Mine } | { ok: false; response: NextResponse }> {
  const mine = await assistantFor()
  if (!mine.ok) return mine
  const limit = await checkRateLimit('assistant_knowledge', { key: mine.tenantId })
  if (!limit.allowed) return { ok: false, response: rateLimitedResponse(limit) as NextResponse }
  return { ok: true, mine }
}

export const refused = (status: number, message: string, code = 'VALIDATION_ERROR') => NextResponse.json({ error: { code, message } }, { status })

/** The answer of every teaching route: what she knows now */
export async function knowledgeAnswer(mine: Mine, more: Record<string, unknown> = {}) {
  return NextResponse.json({ ...(await knowledgeView(mine.db, mine.tenantId, mine.state.notes)), ...more })
}

/** A route's own failure, said without anything of the business's text */
export function failed(what: string, error: unknown) {
  console.error(`[Assistant] ${what} failed:`, error instanceof Error ? error.name : 'unknown error')
  return refused(500, 'That could not be done. Please try again.', 'INTERNAL_ERROR')
}
