/**
 * Shared utilities for AI draft validation and normalization.
 *
 * T-222: the normalising itself lives in the shared package now
 * (packages/shared/src/setup/draft-normalize.ts): the AI work of setup runs in
 * the worker, as a job. This file re-exports it for the code and tests that
 * import it from here, and keeps the one thing that is the web app's own: the
 * business's region as a prompt block.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { regionPromptBlock, resolveRegionContext } from '@qolumns/shared'

export {
  validateAndNormalizeDraft,
  validateAndNormalizeDraftBulk,
  truncateArray,
  normalizeWorkSteps,
  normalizeAddons,
  normalizeExpectedSignals,
  carryOverSignalSpecs,
  normalizeSuggestedFields,
  parseGeminiJson,
} from '@qolumns/shared'

/**
 * T-133: the tenant's region as a prompt block, so every AI-draft path writes
 * in the right language variant, currency and units. Never throws — a lookup
 * failure falls back to the legacy region's conventions.
 */
export async function loadTenantRegionBlock(
  supabase: SupabaseClient,
  tenantId: string
): Promise<string> {
  try {
    const { data } = await supabase
      .from('tenants')
      .select('region, currency, unit_system, tax_label')
      .eq('id', tenantId)
      .single()
    const row = (data ?? {}) as {
      region?: string | null
      currency?: string | null
      unit_system?: string | null
      tax_label?: string | null
    }
    return regionPromptBlock(resolveRegionContext(row))
  } catch {
    return regionPromptBlock(resolveRegionContext({}))
  }
}
