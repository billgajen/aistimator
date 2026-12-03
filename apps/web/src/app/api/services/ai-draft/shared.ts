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
import { regionPromptBlock } from '@qolumns/shared'
import { resolveCountryContext } from '@qolumns/shared/src/countries'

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
 * failure falls back to the legacy region's conventions, and (T-225) says so in a log line.
 */
export async function loadTenantRegionBlock(
  supabase: SupabaseClient,
  tenantId: string
): Promise<string> {
  try {
    const { data, error } = await supabase
      .from('tenants')
      .select('region, country, currency, unit_system, tax_label')
      .eq('id', tenantId)
      .single()
    // T-225: a fallback is said, by the failure's code only (the draft is then written in the legacy region's conventions)
    if (error) console.error(`[AI draft] the business's region could not be read: ${error.code ?? 'unknown'}; the legacy region's conventions are used`)
    const row = (data ?? {}) as {
      region?: string | null
      country?: string | null
      currency?: string | null
      unit_system?: string | null
      tax_label?: string | null
    }
    return regionPromptBlock(resolveCountryContext(row))
  } catch (error) {
    console.error(`[AI draft] the business's region could not be read: ${error instanceof Error ? error.name : 'unknown error'}; the legacy region's conventions are used`)
    return regionPromptBlock(resolveCountryContext({}))
  }
}
