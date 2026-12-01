import { NextResponse } from 'next/server'
import { ASSISTANT } from '@qolumns/shared'
import { assistantFor } from '@/lib/assistant/portal'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

const fail = (status: number, code: string, message: string) => NextResponse.json({ error: { code, message } }, { status })
const clean = (value: unknown, max: number): string => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/**
 * T-214: "Questions for you". What callers asked that she could not answer; the business answers
 * once and the answer is used on every later call.
 *   POST   { question, answer }        the business adds a question and its answer itself
 *   PATCH  { id, answer?, question? }  answer one, or edit it (an empty answer puts it back to unanswered)
 *   DELETE { id }
 * Own business only: every write names the business's own id beside the row's.
 */
async function POST(request: Request) {
  const mine = await assistantFor()
  if (!mine.ok) return mine.response
  const body = (await request.json().catch(() => null)) as { question?: unknown; answer?: unknown } | null
  const question = clean(body?.question, 300)
  const answer = clean(body?.answer, ASSISTANT.answerLimit)
  if (!question || !answer) return fail(400, 'VALIDATION_ERROR', 'Write the question and its answer.')
  const { data, error } = await mine.db.from('assistant_answers').insert({ tenant_id: mine.tenantId, question, answer, answered_at: new Date().toISOString() }).select('id').single()
  if (error || !data) return fail(500, 'DB_ERROR', 'Could not save. Please try again.')
  return NextResponse.json({ ok: true, id: (data as { id: string }).id })
}

async function PATCH(request: Request) {
  const mine = await assistantFor()
  if (!mine.ok) return mine.response
  const body = (await request.json().catch(() => null)) as { id?: unknown; question?: unknown; answer?: unknown } | null
  if (typeof body?.id !== 'string') return fail(400, 'VALIDATION_ERROR', 'Which question?')
  const change: Record<string, unknown> = {}
  if (body.answer !== undefined) {
    const answer = clean(body.answer, ASSISTANT.answerLimit)
    change.answer = answer || null
    change.answered_at = answer ? new Date().toISOString() : null
  }
  if (body.question !== undefined) {
    const question = clean(body.question, 300)
    if (!question) return fail(400, 'VALIDATION_ERROR', 'The question cannot be empty.')
    change.question = question
  }
  if (Object.keys(change).length === 0) return fail(400, 'VALIDATION_ERROR', 'Nothing to change.')
  const { data, error } = await mine.db.from('assistant_answers').update(change).eq('id', body.id).eq('tenant_id', mine.tenantId).select('id')
  if (error) return fail(500, 'DB_ERROR', 'Could not save. Please try again.')
  if (!data || data.length === 0) return fail(404, 'NOT_FOUND', 'Not found')
  return NextResponse.json({ ok: true })
}

async function DELETE(request: Request) {
  const mine = await assistantFor()
  if (!mine.ok) return mine.response
  const body = (await request.json().catch(() => null)) as { id?: unknown } | null
  if (typeof body?.id !== 'string') return fail(400, 'VALIDATION_ERROR', 'Which question?')
  const { data, error } = await mine.db.from('assistant_answers').delete().eq('id', body.id).eq('tenant_id', mine.tenantId).select('id')
  if (error) return fail(500, 'DB_ERROR', 'Could not delete. Please try again.')
  if (!data || data.length === 0) return fail(404, 'NOT_FOUND', 'Not found')
  return NextResponse.json({ ok: true })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
const routePATCH = jsonRoute(PATCH)
const routeDELETE = jsonRoute(DELETE)
export { routePOST as POST, routePATCH as PATCH, routeDELETE as DELETE }
