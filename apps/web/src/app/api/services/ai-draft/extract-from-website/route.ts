import { createClient, createAdminClient } from '@/lib/supabase/server'
import { type NextRequest, NextResponse } from 'next/server'
import { SETUP_INPUT_LIMITS } from '@qolumns/shared'
import { jsonRoute } from '@/lib/api-route'
import { limitAiSetup } from '@/lib/ai-setup-limit'
import { jobStarted, startSetupJob } from '@/lib/setup-jobs'
import { validatePublicUrl } from '@/lib/website-extract'

/**
 * POST /api/services/ai-draft/extract-from-website (T-105)
 *
 * "Paste your website URL" in setup: the business's site is read, page by page, and a full set of
 * services is drafted. Or `text`: the business described its services itself (T-106).
 *
 * T-222: this route asks no model. It checks the request, writes a setup job and answers at once
 * (202, `{ job }`); the worker does the AI work, and the page reads the job's state from
 * GET /api/setup-jobs/{id}. See packages/shared/src/setup/jobs.ts.
 */
interface ExtractWebsiteRequest {
  /** Website URL to read */
  url?: string
  /** Or: a plain description of the business's services */
  text?: string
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
  const body = (await request.json().catch(() => null)) as (ExtractWebsiteRequest & { requestKey?: unknown; slot?: unknown }) | null
  if (!body || typeof body !== 'object') return invalid('The request could not be read')

  const url = typeof body.url === 'string' ? body.url.trim() : ''
  const text = typeof body.text === 'string' ? body.text.trim() : ''
  if (!url && !text) return invalid('url or text is required')
  if (text.length > SETUP_INPUT_LIMITS.descriptionChars) return invalid(`text is too long (max ${SETUP_INPUT_LIMITS.descriptionChars.toLocaleString('en')} characters)`)
  if (text && text.length < 30) return invalid('Tell us a little more about what you offer.')
  if (!text) {
    // an address that is not a public website is refused here, in plain words, before any job is made
    const checked = validatePublicUrl(url)
    if (!checked.ok) return NextResponse.json({ error: { code: 'FETCH_FAILED', message: checked.reason } }, { status: 400 })
    // T-216: the business's own website is kept (when it has none kept yet), so the assistant's setup can fill it in
    await createAdminClient().from('tenants').update({ website_url: url.slice(0, 300) }).eq('id', profile.tenant_id).is('website_url', null)
  }
  return jobStarted(await startSetupJob({ tenantId: profile.tenant_id, userId: user.id, kind: 'site_services', input: text ? { text } : { url }, requestKey: body.requestKey, slot: body.slot }))
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
