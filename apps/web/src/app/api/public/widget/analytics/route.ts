import { createAdminClient } from '@/lib/supabase/server'
import { checkPublicRateLimit, getClientIp, rateLimitedResponse } from '@/lib/rate-limit'
import { NextResponse } from 'next/server'
import { isStartPick } from '@/lib/start-screen'
import { jsonRoute } from '@/lib/api-route'

/**
 * POST /api/public/widget/analytics
 *
 * Records widget analytics events for A/B testing.
 * Events: widget_opened, widget_completed, widget_abandoned
 * T-217: and start_choice, which of the start screen's choices a visitor picked (metadata.choice):
 * the same table, no new tracker. Nothing about the visitor is kept with it.
 */

interface AnalyticsEvent {
  tenantKey: string
  event: 'widget_opened' | 'widget_completed' | 'widget_abandoned' | 'start_choice'
  mode: 'form' | 'conversational'
  metadata?: Record<string, string | number | boolean>
}

async function POST(request: Request) {
  try {
    const body: AnalyticsEvent = await request.json()

    if (!body.tenantKey || !body.event || !body.mode) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'tenantKey, event, and mode are required' } },
        { status: 400 }
      )
    }

    const validEvents = ['widget_opened', 'widget_completed', 'widget_abandoned', 'start_choice']
    if (!validEvents.includes(body.event)) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid event type' } },
        { status: 400 }
      )
    }

    const validModes = ['form', 'conversational']
    if (!validModes.includes(body.mode)) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid widget mode' } },
        { status: 400 }
      )
    }

    // T-217: which choice was picked is one of the four, and nothing else is kept with it
    if (body.event === 'start_choice' && !isStartPick(body.metadata?.choice)) {
      return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid choice' } }, { status: 400 })
    }

    // T-173: by address and by business, before any row is written
    const rate = await checkPublicRateLimit('widget_analytics', { ip: getClientIp(request), tenantKey: body.tenantKey })
    if (!rate.allowed) return rateLimitedResponse(rate)

    const supabase = createAdminClient()

    // Resolve tenant from tenantKey
    const { data: tenantSite, error: siteError } = await supabase
      .from('tenant_sites')
      .select('tenant_id')
      .eq('tenant_key', body.tenantKey)
      .single()

    if (siteError || !tenantSite) {
      return NextResponse.json(
        { error: { code: 'INVALID_TENANT_KEY', message: 'Invalid tenant key' } },
        { status: 400 }
      )
    }

    // Insert analytics event
    const { error: insertError } = await supabase
      .from('widget_analytics')
      .insert({
        tenant_id: tenantSite.tenant_id,
        event: body.event,
        widget_mode: body.mode,
        metadata_json: body.event === 'start_choice' ? { choice: body.metadata!.choice, ...(typeof body.metadata?.place === 'string' && { place: body.metadata.place.slice(0, 20) }) } : body.metadata || null,
        page_url: (body.metadata?.pageUrl as string) || null,
      })

    if (insertError) {
      console.error('[WidgetAnalytics] Failed to insert event:', insertError)
      // Don't fail the request for analytics — it's non-critical
      return NextResponse.json({ ok: true })
    }

    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('[WidgetAnalytics] Error:', error)
    // Analytics should never block the user experience
    return NextResponse.json({ ok: true })
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
