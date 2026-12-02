import { createAdminClient } from '@/lib/supabase/server'
import { checkPublicRateLimit, getClientIp, rateLimitedResponse } from '@/lib/rate-limit'
import { NextResponse } from 'next/server'
import { jsonRoute } from '@/lib/api-route'
import { WIDGET_CONFIG_CACHE, readWidgetConfig } from '@/lib/widget-config'

/**
 * GET /api/public/widget/config
 * Returns widget configuration for a tenant.
 * Used by the embeddable widget to load services and form fields.
 * The reading itself is lib/widget-config.ts (shared with the pages that read it on the server).
 */
async function GET(request: Request) {
  try {
    const url = new URL(request.url)
    const tenantKey = url.searchParams.get('tenantKey')

    if (!tenantKey) {
      return NextResponse.json(
        { error: { code: 'MISSING_TENANT_KEY', message: 'tenantKey is required' } },
        { status: 400 }
      )
    }

    // T-173: by address and by business, before the database is read
    const rate = await checkPublicRateLimit('widget_config', { ip: getClientIp(request), tenantKey })
    if (!rate.allowed) return rateLimitedResponse(rate)

    const result = await readWidgetConfig(createAdminClient(), tenantKey)
    if (result.status !== 200) return NextResponse.json(result.body, { status: result.status })

    // T-224 (C3): a success answer may be reused for a minute (lib/widget-config.ts says why that is safe).
    // Never an error, a refusal or a rate-limited answer, and never one asked for with `fresh=1`.
    const fresh = url.searchParams.get('fresh') === '1'
    return NextResponse.json(result.body, fresh ? undefined : { headers: { 'Cache-Control': WIDGET_CONFIG_CACHE } })
  } catch (error) {
    console.error('Widget config error:', error)
    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } },
      { status: 500 }
    )
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
export { routeGET as GET }
