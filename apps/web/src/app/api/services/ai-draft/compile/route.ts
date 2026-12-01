import { createClient } from '@/lib/supabase/server'
import { type NextRequest, NextResponse } from 'next/server'
import { SETUP_INPUT_LIMITS, type CompileRequest } from '@qolumns/shared'
import { jsonRoute } from '@/lib/api-route'
import { limitAiSetup } from '@/lib/ai-setup-limit'
import { jobStarted, startSetupJob } from '@/lib/setup-jobs'

/**
 * POST /api/services/ai-draft/compile (T-104, AD-021/AD-024)
 *
 * "Describe your pricing": a business's own words compiled into the deterministic pricing
 * configuration. The AI writes the configuration ONCE; the review the business reads is rendered
 * by code from the compiled output (lib/pricing-describe.ts), never by the AI. Where the words are
 * ambiguous the compiler must ASK, never invent a number. The prompt and everything done to the
 * answer live in packages/shared/src/setup/compile.ts.
 *
 * T-222: this route asks no model. It checks the request, writes a setup job and answers at once
 * (202, `{ job }`); the worker does the AI work, and the page reads the job's state from
 * GET /api/setup-jobs/{id}. See packages/shared/src/setup/jobs.ts.
 */

/** The names of this business's services (and of the drafts setup is holding, which are not saved yet), for the overlap note */
async function otherServiceNames(supabase: Awaited<ReturnType<typeof createClient>>, tenantId: string, drafts: unknown[]): Promise<string[]> {
  const { data } = await supabase.from('services').select('name').eq('tenant_id', tenantId).limit(200)
  const saved = ((data ?? []) as Array<{ name: string | null }>).map((row) => row.name ?? '')
  const typed = drafts.filter((name): name is string => typeof name === 'string').slice(0, 60)
  return [...new Set([...saved, ...typed].map((name) => name.trim().slice(0, SETUP_INPUT_LIMITS.nameChars)).filter(Boolean))]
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
  const body = (await request.json().catch(() => null)) as (CompileRequest & { requestKey?: unknown; slot?: unknown }) | null
  if (!body || typeof body !== 'object') return invalid('The request could not be read')

  if (typeof body.description !== 'string' || !body.description.trim()) return invalid('description is required')
  if (body.description.length > SETUP_INPUT_LIMITS.descriptionChars) return invalid(`description is too long (max ${SETUP_INPUT_LIMITS.descriptionChars.toLocaleString('en')} characters)`)
  if (JSON.stringify(body.currentConfig ?? {}).length > SETUP_INPUT_LIMITS.configChars) return invalid('This service is too large to change this way')

  const input: CompileRequest = {
    description: body.description,
    ...(typeof body.serviceName === 'string' && { serviceName: body.serviceName.slice(0, SETUP_INPUT_LIMITS.nameChars) }),
    ...(typeof body.serviceDescription === 'string' && { serviceDescription: body.serviceDescription.slice(0, SETUP_INPUT_LIMITS.serviceDescriptionChars) }),
    ...(body.currentConfig && typeof body.currentConfig === 'object' && { currentConfig: body.currentConfig }),
    ...(Array.isArray(body.currentAddons) && { currentAddons: body.currentAddons }),
    ...(Array.isArray(body.currentMultipliers) && { currentMultipliers: body.currentMultipliers }),
    ...(typeof body.currency === 'string' && { currency: body.currency.slice(0, 8) }),
    // T-222 (item 19): the business's other services, by name, for the overlap note. Read here, never taken from the page.
    otherServiceNames: await otherServiceNames(supabase, profile.tenant_id, Array.isArray(body.otherServiceNames) ? body.otherServiceNames : []),
  }
  return jobStarted(await startSetupJob({ tenantId: profile.tenant_id, userId: user.id, kind: 'compile', input, requestKey: body.requestKey, slot: body.slot }))
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
