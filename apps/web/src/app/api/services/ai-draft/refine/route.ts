import { createClient } from '@/lib/supabase/server'
import { type NextRequest, NextResponse } from 'next/server'
import { SETUP_INPUT_LIMITS, REFINE_HISTORY_TURNS, type RefineInput } from '@qolumns/shared'
import { jsonRoute } from '@/lib/api-route'
import { limitAiSetup } from '@/lib/ai-setup-limit'
import { jobStarted, startSetupJob } from '@/lib/setup-jobs'

/**
 * POST /api/services/ai-draft/refine
 * A service draft changed by a typed instruction.
 *
 * T-222: this route asks no model. It checks the request, writes a setup job and answers at once
 * (202, `{ job }`); the worker does the AI work, and the page reads the job's state from
 * GET /api/setup-jobs/{id}. See packages/shared/src/setup/jobs.ts.
 */

const invalid = (message: string) => NextResponse.json({ error: { code: 'INVALID_REQUEST', message } }, { status: 400 })

async function POST(request: NextRequest) {
  const supabase = await createClient()

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser()

  if (userError || !user) {
    return NextResponse.json({ error: { code: 'UNAUTHORIZED', message: 'Not authenticated' } }, { status: 401 })
  }

  const { data: profile } = await supabase.from('user_profiles').select('tenant_id').eq('id', user.id).single()

  if (!profile?.tenant_id) {
    return NextResponse.json({ error: { code: 'NO_TENANT', message: 'User has no tenant' } }, { status: 404 })
  }

  // T-221: every call here asks a model (now through a job): counted for the business and the address, with a day's number for an account with no paid plan
  const limited = await limitAiSetup(request, profile.tenant_id)
  if (limited) return limited

  // the guard: a body that is not JSON is a bad request, said plainly
  const body = (await request.json().catch(() => null)) as (RefineInput & { requestKey?: unknown; slot?: unknown }) | null
  if (!body || typeof body !== 'object') return invalid('The request could not be read')

  if (typeof body.message !== 'string' || !body.message.trim()) return invalid('message is required')
  if (body.message.length > SETUP_INPUT_LIMITS.refineMessageChars) return invalid(`That message is too long (max ${SETUP_INPUT_LIMITS.refineMessageChars.toLocaleString('en')} characters)`)
  if (!body.currentConfig || typeof body.currentConfig !== 'object') return invalid('currentConfig is required')
  if (JSON.stringify(body.currentConfig).length > SETUP_INPUT_LIMITS.configChars) return invalid('This service is too large to change this way')

  const input: RefineInput = {
    message: body.message,
    currentConfig: body.currentConfig,
    conversationHistory: (Array.isArray(body.conversationHistory) ? body.conversationHistory : [])
      .filter((turn) => turn && (turn.role === 'user' || turn.role === 'assistant') && typeof turn.content === 'string')
      .slice(-REFINE_HISTORY_TURNS)
      .map((turn) => ({ role: turn.role, content: turn.content.slice(0, SETUP_INPUT_LIMITS.refineMessageChars) })),
  }
  return jobStarted(await startSetupJob({ tenantId: profile.tenant_id, userId: user.id, kind: 'refine', input, requestKey: body.requestKey, slot: body.slot }))
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
