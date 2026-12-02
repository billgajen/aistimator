/**
 * T-224 (B1, B5): what Murph needs done when a business saves a service or her settings. ONE call,
 * for every route that saves one:
 *
 *   await murphAfterSave(tenantId, { serviceId })     a service, its prices or its questions
 *   await murphAfterSave(tenantId, { settings: true }) her settings
 *
 *   1. what a call's tools were given of the business is no longer used (business-cache.ts): the
 *      next tool call reads the database. Waited for, briefly: it must be so before the save answers.
 *   2. for a service: its typical price is worked out and kept (typical-store.ts), AFTER the
 *      response has gone. The save does not wait for it and cannot fail because of it.
 *
 * Only for a business she is open for and that has set her up (a row in assistant_settings): no
 * other business's save does any of this work. Never throws.
 */
import { assistantOpen } from '@/lib/assistant-open'
import { createAdminClient } from '@/lib/supabase/server'
import { afterResponse } from './after-response'
import { clearCallBusiness } from './business-cache'
import { refreshTypicalPrices } from './typical-store'

export interface SavedWhat {
  /** The service that was saved (its row, its prices or its questions). Left out with `services`: every service (a shared question changed). */
  serviceId?: string
  /** Every service of the business may have changed */
  services?: boolean
  /** Her settings were saved */
  settings?: boolean
}

export async function murphAfterSave(tenantId: string | null | undefined, what: SavedWhat = {}): Promise<void> {
  try {
    if (!tenantId || !assistantOpen(tenantId)) return
    await clearCallBusiness(tenantId)
    if (!what.serviceId && !what.services) return
    afterResponse(
      (async () => {
        const db = createAdminClient()
        // only a business that has set her up: nobody else's save asks the pricing worker for anything
        const { data } = await db.from('assistant_settings').select('tenant_id').eq('tenant_id', tenantId).maybeSingle()
        if (!data) return
        await refreshTypicalPrices(db, tenantId, { ...(what.serviceId && { serviceId: what.serviceId }) })
      })()
    )
  } catch (error) {
    console.error('[Assistant] after a save:', error instanceof Error ? error.name : 'unknown error')
  }
}
