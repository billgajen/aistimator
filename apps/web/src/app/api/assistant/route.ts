import { NextResponse } from 'next/server'
import { assistantFor, assistantPage, checkSettings } from '@/lib/assistant/portal'
import { ensureSettings, loadAssistant } from '@/lib/assistant/settings'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * GET /api/assistant
 * T-214: everything the Assistant page shows: whether she is on, her switches, voice, greeting,
 * what counts as urgent, the minutes used, the business's "Questions for you" and its calls.
 * Own business only; 404 when the assistant is not open for it.
 */
export async function GET() {
  const mine = await assistantFor()
  if (!mine.ok) return mine.response
  try {
    return NextResponse.json(await assistantPage(mine.db, mine.state))
  } catch (error) {
    console.error('[Assistant] page failed:', error instanceof Error ? error.name : 'unknown error')
    return NextResponse.json({ error: { code: 'DB_ERROR', message: 'Failed to load' } }, { status: 500 })
  }
}

/**
 * PUT /api/assistant   { enabled?, prices?, bookings?, questions?, advice?, voice?, pace?, greeting?, urgent? }
 * Changes what was sent and nothing else. She is OFF until the business turns her on.
 */
export async function PUT(request: Request) {
  const mine = await assistantFor()
  if (!mine.ok) return mine.response
  const check = checkSettings(((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>)
  if (!check.ok) return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: check.message } }, { status: 400 })
  await ensureSettings(mine.db, mine.tenantId)
  if (Object.keys(check.row).length > 0) {
    const { error } = await mine.db.from('assistant_settings').update(check.row).eq('tenant_id', mine.tenantId)
    if (error) return NextResponse.json({ error: { code: 'DB_ERROR', message: 'Could not save. Please try again.' } }, { status: 500 })
  }
  const state = await loadAssistant(mine.db, mine.tenantId)
  return NextResponse.json(state ? await assistantPage(mine.db, state) : { ok: true })
}
