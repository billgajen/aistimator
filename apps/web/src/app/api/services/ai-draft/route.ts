import { createClient } from '@/lib/supabase/server'
import { type NextRequest, NextResponse } from 'next/server'
import { SETUP_INPUT_LIMITS } from '@qolumns/shared'
import { jsonRoute } from '@/lib/api-route'
import { limitAiSetup } from '@/lib/ai-setup-limit'
import { jobStarted, startSetupJob } from '@/lib/setup-jobs'

/**
 * POST /api/services/ai-draft
 * A draft configuration for a new service, from its name and description.
 *
 * T-222: there is no "fallback draft" any more. When the model failed, this route used to answer
 * with a made-up service (one line at 100, a minimum of 50) as if it were the draft: a failure
 * nobody was told about, with prices nobody had stated. A failed job now says so, and offers
 * "Try again".
 *
 * T-222: this route asks no model. It checks the request, writes a setup job and answers at once
 * (202, `{ job }`); the worker does the AI work, and the page reads the job's state from
 * GET /api/setup-jobs/{id}. See packages/shared/src/setup/jobs.ts.
 */
interface DraftRequest {
  serviceName: string
  description: string
}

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
  const body = (await request.json().catch(() => null)) as (DraftRequest & { requestKey?: unknown; slot?: unknown }) | null
  if (!body || typeof body !== 'object') return invalid('The request could not be read')

  if (typeof body.serviceName !== 'string' || !body.serviceName.trim()) return invalid('Service name is required')
  if (typeof body.description !== 'string' || !body.description.trim()) return invalid('Service description is required')

  const input = { serviceName: body.serviceName.trim().slice(0, SETUP_INPUT_LIMITS.nameChars), description: body.description.trim().slice(0, SETUP_INPUT_LIMITS.serviceDescriptionChars) }
  return jobStarted(await startSetupJob({ tenantId: profile.tenant_id, userId: user.id, kind: 'draft', input, requestKey: body.requestKey, slot: body.slot }))
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
