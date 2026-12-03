import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/server'
import { checkPublicRateLimit, getClientIp } from '@/lib/rate-limit'
import { jsonRoute } from '@/lib/api-route'

/**
 * GET /api/public/widget/status?tenantKey=…  (T-227)
 *
 * Asked by public/qolumns-app.js on a business's website before it shows anything: can this key's form be
 * shown? `{ "available": true }` only for a known key of an active business with at least one active
 * service. Anything else (a wrong key, a business that is gone or switched off) is `false`, and the script
 * then shows nothing and writes one console warning: a visitor never sees an error.
 *
 * Read from any website (`Access-Control-Allow-Origin: *`), never with cookies, and it says nothing but yes
 * or no. A yes may be reused for a minute; a no for ten seconds (a business that has just been set up should
 * not wait long). Over the rate limit the answer is "unknown" (503), which the script treats as no for now.
 */
const CORS = { 'Access-Control-Allow-Origin': '*', Vary: 'Origin' }

function answer(available: boolean | null, cache: string) {
  return NextResponse.json(available === null ? { available: false, unknown: true } : { available }, {
    status: available === null ? 503 : 200,
    headers: { ...CORS, 'Cache-Control': cache },
  })
}

async function GET(request: Request) {
  const tenantKey = new URL(request.url).searchParams.get('tenantKey') ?? ''
  if (!/^[A-Za-z0-9_-]{4,80}$/.test(tenantKey)) return answer(false, 'public, max-age=10')

  const rate = await checkPublicRateLimit('widget_config', { ip: getClientIp(request), tenantKey })
  if (!rate.allowed) return answer(null, 'no-store')

  const db = createAdminClient()
  const { data: site } = await db.from('tenant_sites').select('tenant_id, is_active').eq('tenant_key', tenantKey).maybeSingle()
  if (!site?.is_active) return answer(false, 'public, max-age=10')
  const { count } = await db
    .from('services')
    .select('id', { count: 'exact', head: true })
    .eq('tenant_id', site.tenant_id as string)
    .eq('active', true)
  const available = (count ?? 0) > 0
  return answer(available, available ? 'public, max-age=60, s-maxage=60' : 'public, max-age=10')
}

const routeGET = jsonRoute(GET)
export { routeGET as GET }
