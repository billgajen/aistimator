/**
 * T-224 (C3): the request form's first data, read on the server by the page that shows the form
 * (/embed/[tenantKey] and /quote/[slug]) and handed to the form, so the form no longer waits for
 * its script to load and then for a second request before it can draw.
 *
 * The read is the one GET /api/public/widget/config makes (lib/widget-config.ts). Anything but a
 * good answer gives null, and the form then asks the API itself and says what it always said (a
 * key that is not known, a business that is not active, a fault of ours). So nothing a visitor can
 * be shown is decided here.
 *
 * `limit` holds the read to the API's own rate limit (`widget_config`: by address and by business),
 * for a page that has no limit of its own: the form's frame. A visitor over it is not read for
 * here; the form asks the API and is answered as it always was. The quote link page is already
 * counted in the middleware (`quote_page`) and must not be counted twice.
 *
 * Server only. Never throws.
 */
import { createAdminClient } from '@/lib/supabase/server'
import { checkPublicRateLimit, getClientIp } from '@/lib/rate-limit'
import { readWidgetConfig } from '@/lib/widget-config'
import type { WidgetData } from '@/components/embed/EstimateWidget'

export async function firstWidgetConfig(tenantKey: string, limit?: { headers: Headers }): Promise<WidgetData | null> {
  try {
    if (limit) {
      const rate = await checkPublicRateLimit('widget_config', { ip: getClientIp(limit), tenantKey })
      if (!rate.allowed) return null
    }
    const result = await readWidgetConfig(createAdminClient(), tenantKey)
    if (result.status !== 200) return null
    // exactly what the form would have been given by the API: JSON, with nothing that JSON leaves out
    return JSON.parse(JSON.stringify(result.body)) as WidgetData
  } catch (error) {
    console.error('[Form] the first read of the settings failed:', error instanceof Error ? error.name : 'unknown error')
    return null
  }
}
