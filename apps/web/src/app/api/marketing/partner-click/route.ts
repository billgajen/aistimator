import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/server'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { cleanLandingPage, cleanPartnerCode, looksLikeRobot } from '@/lib/partner-click'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

const BODY_MAX = 1024
const nothing = () => new NextResponse(null, { status: 204 })

/**
 * POST /api/marketing/partner-click  (T-238)
 * Sent by the browser (`navigator.sendBeacon`, a text body) after a page opened with `?p=<code>` has loaded:
 * `{ "code": "<4-6 of a-hjkmnp-z2-9>", "page": "/pricing" }`. Writes one row: the code, the path, the time (the
 * database's clock). Nothing about the visitor is kept: the network address only counts against the limit.
 *
 * Answers 204 whether or not the click was written (a robot, over the limit, from another site, a failed write: the
 * browser never acts on the answer); 400 only for a body that is not a click.
 */
async function POST(request: Request) {
  // only from our own pages: a beacon carries the page's origin
  const origin = request.headers.get('origin')
  if (origin && origin !== new URL(request.url).origin) return nothing()
  if (looksLikeRobot(request.headers.get('user-agent'))) return nothing()

  const text = await request.text().catch(() => '')
  if (text.length > BODY_MAX) return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: 'Not a click.' } }, { status: 400 })
  let body: { code?: unknown; page?: unknown } = {}
  try {
    body = JSON.parse(text) as typeof body
  } catch {
    body = {}
  }
  const code = cleanPartnerCode(body?.code)
  const page = cleanLandingPage(body?.page)
  if (!code || !page) return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: 'Not a click.' } }, { status: 400 })

  const limit = await checkRateLimit('partnerClick', { ip: getClientIp(request), key: code })
  if (!limit.allowed) return nothing()

  const { error } = await createAdminClient().from('partner_clicks').insert({ code, landing_page: page })
  if (error) console.warn('[Partner click] not recorded:', error.code ?? 'unknown')
  return nothing()
}

// T-222: every outcome of this route is JSON or empty, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
