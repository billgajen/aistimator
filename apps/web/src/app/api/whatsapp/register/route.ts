import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/server'
import { currentTenant } from '@/lib/current-tenant'
import { finishRegistration } from '@/lib/whatsapp-connect'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

/**
 * POST /api/whatsapp/register  { pin? }
 * T-175: finish registering a number Meta did not accept at connect time.
 * `pin` is the number's own two-step PIN when it already has one; left out,
 * a new one is set. The PIN is never logged or returned.
 */
async function POST(request: Request) {
  const auth = await currentTenant()
  if (!auth.ok) return auth.response
  const body = (await request.json().catch(() => null)) as { pin?: unknown } | null
  const result = await finishRegistration(createAdminClient(), auth.tenantId, body?.pin)
  if (!result.ok) return NextResponse.json({ error: { code: result.code, message: result.message } }, { status: result.status })
  return NextResponse.json({ ok: true, config: result.connection })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
