import { NextResponse } from 'next/server'
import { assistantFor, assistantPage, checkSettings, settleSetup } from '@/lib/assistant/portal'
import { ensureSettings, loadAssistant } from '@/lib/assistant/settings'
import { murphAfterSave } from '@/lib/assistant/after-save'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * GET /api/assistant
 * T-214: everything the Assistant page shows: whether she is on, her switches, voice, greeting,
 * what counts as urgent, the minutes used, the business's "Questions for you" and its calls.
 * Own business only; 404 when the assistant is not open for it.
 */
async function GET() {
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
 * PUT /api/assistant   { enabled?, prices?, bookings?, questions?, advice?, voice?, pace?, greeting?, urgent?,
 *                        notes?, setupStep?, setupNone?, setupDone? }
 * Changes what was sent and nothing else. T-216: she is switched on by the last step of the guided
 * setup (`setupDone`), or by a business that has finished it; then she stays on until it turns her off.
 */
async function PUT(request: Request) {
  const mine = await assistantFor()
  if (!mine.ok) return mine.response
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
  const check = checkSettings(body)
  if (!check.ok) return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: check.message } }, { status: 400 })
  const settled = settleSetup(body, check.row, mine.state)
  if (!settled.ok) return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: settled.message } }, { status: 400 })
  await ensureSettings(mine.db, mine.tenantId)
  if (Object.keys(settled.row).length > 0) {
    const { error } = await mine.db.from('assistant_settings').update(settled.row).eq('tenant_id', mine.tenantId)
    if (error) return NextResponse.json({ error: { code: 'DB_ERROR', message: 'Could not save. Please try again.' } }, { status: 500 })
    // T-224 (B5): what a call's tools were given of this business is not used again
    await murphAfterSave(mine.tenantId, { settings: true })
  }
  const state = await loadAssistant(mine.db, mine.tenantId)
  return NextResponse.json(state ? await assistantPage(mine.db, state) : { ok: true })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
const routePUT = jsonRoute(PUT)
export { routeGET as GET, routePUT as PUT }
