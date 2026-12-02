/**
 * The rows POST /api/services writes for a new service — pure. Pulled out of
 * the route (T-153) so the demo seed script creates its services exactly the
 * way the dashboard does. Relative imports only: scripts load this with tsx.
 */
import type { ServiceMediaConfig, WorkStepConfig, ExpectedSignalConfig, ServiceDraftConfig, AddonConfig, MultiplierConfig } from '@qolumns/shared'
import { cleanPricingSource, decideMinPhotos, photoChoiceProblem, requireDrivingQuestions, serviceReadiness, stepsAsSaved, type MatchField, type Readiness } from '@qolumns/shared'
import { normalizeFieldOption } from './field-options'
import { photosRequired } from './photos-required'

export interface ServiceCreateBody {
  /** T-146: send quotes without business review (default false) */
  autoSend?: boolean
  /** T-147: hide the estimate until approved (default false = show, then confirm) */
  holdUntilApproved?: boolean
  name: string
  /** T-201: `false` creates the service switched off (a template's service, until its prices are checked). Default on. */
  active?: boolean
  description?: string | null
  /** T-189: accepted from older callers and ignored: every quote has the one style */
  documentTypeDefault?: unknown
  scopeIncludes?: string[]
  scopeExcludes?: string[]
  defaultAssumptions?: string[]
  mediaConfig?: ServiceMediaConfig
  workSteps?: WorkStepConfig[]
  expectedSignals?: ExpectedSignalConfig[]
  draftConfig?: ServiceDraftConfig | null
  suggestedFields?: Array<{
    fieldId: string
    label: string
    type: string
    required: boolean
    options?: string[]
    helpText?: string
    criticalForPricing?: boolean
    mapsToSignal?: string
    /** T-222: the business marked this question "information only" */
    infoOnly?: boolean
  }>
  /** T-222: what the business told us about this service's prices (its own words, or the website or document), kept with the service */
  pricingSource?: unknown
  /** T-222: the page's own name for this "create": the same one again returns the service already made */
  createKey?: string
  // BUG-003 FIX: Type for pricingRules
  pricingRules?: {
    baseFee?: number
    minimumCharge?: number
    addons?: AddonConfig[]
    multipliers?: MultiplierConfig[]
    workSteps?: WorkStepConfig[]
    /** T-222: the business ticked "This is one flat price for every job" */
    flatPriceConfirmed?: boolean
  }
}

/**
 * T-222: a service as it must be saved, and whether it may be live.
 *   - every question a price is worked out from is marked required (item 17), in the body's own
 *     lists, so the form and the editor both hold it;
 *   - `readiness` says whether it has a working price and whether its questions and prices match.
 * The routes that save a service use this and nothing else to decide `active`.
 */
export function settleServiceBody<B extends ServiceCreateBody>(body: B): { body: B; readiness: Readiness; photoProblem: string | null } {
  const workSteps = body.pricingRules?.workSteps ?? body.workSteps ?? []
  const multipliers = body.pricingRules?.multipliers ?? []
  const expectedSignals = body.expectedSignals ?? body.draftConfig?.expectedSignals ?? []
  const settle = <F extends { fieldId: string; label: string; type: string; required: boolean }>(fields: F[] | undefined): F[] | undefined =>
    fields ? (requireDrivingQuestions({ workSteps, fields, multipliers, expectedSignals }).fields as F[]) : fields
  const suggestedFields = settle(body.suggestedFields)
  const draftFields = settle(body.draftConfig?.suggestedFields)
  // T-223 (B1, B2): photos. With no photo settings sent, the rule decides (0 unless a price can come
  // from nowhere but a photo). With "optional" (0) sent for a service that needs a photo, the service
  // is not saved: `photoProblem` is the sentence the business reads.
  const photoConfig = { workSteps, fields: (suggestedFields ?? draftFields ?? []) as unknown as MatchField[], expectedSignals }
  const photoProblem = body.mediaConfig ? photoChoiceProblem({ ...photoConfig, minPhotos: photosRequired(body.mediaConfig.minPhotos) }) : null
  const mediaConfig: ServiceMediaConfig = body.mediaConfig
    ? { ...body.mediaConfig, minPhotos: photosRequired(body.mediaConfig.minPhotos) }
    : ({ minPhotos: decideMinPhotos(photoConfig), maxPhotos: 8, photoGuidance: null } as unknown as ServiceMediaConfig)
  const settled: B = {
    ...body,
    mediaConfig,
    ...(suggestedFields && { suggestedFields }),
    ...(body.draftConfig && draftFields && { draftConfig: { ...body.draftConfig, suggestedFields: draftFields } }),
  }
  const readiness = serviceReadiness({
    rules: { baseFee: body.pricingRules?.baseFee, minimumCharge: body.pricingRules?.minimumCharge, flatPriceConfirmed: body.pricingRules?.flatPriceConfirmed, multipliers },
    workSteps,
    fields: suggestedFields ?? draftFields ?? [],
    expectedSignals,
  })
  return { body: settled, readiness, photoProblem }
}

/**
 * T-225 (B1): a draft as it is saved: its price lines carry what a measured line is charged on only
 * in the cleaned form (`stepsAsSaved`), like the service's own lines and its rules' lines.
 */
export function draftAsSaved<D extends ServiceDraftConfig | null | undefined>(draft: D): D {
  if (!draft || !Array.isArray(draft.pricing?.workSteps)) return draft
  return { ...draft, pricing: { ...draft.pricing, workSteps: stepsAsSaved(draft.pricing.workSteps) } }
}

/** The services row (detection_keywords and prompt_context are generated by the worker) */
export function serviceInsertRow(tenantId: string, body: ServiceCreateBody, now = new Date()) {
  const { mediaConfig } = body
  const draftConfig = draftAsSaved(body.draftConfig)
  return {
    tenant_id: tenantId,
    name: body.name.trim(),
    description: body.description || null,
    active: body.active !== false,
    // T-189: there is one document style. The column keeps the database's own default and is not read.
    auto_send: body.autoSend === true,
    hold_until_approved: body.holdUntilApproved === true && body.autoSend !== true,
    scope_includes: body.scopeIncludes || [],
    scope_excludes: body.scopeExcludes || [],
    default_assumptions: body.defaultAssumptions || [],
    // T-204: "Photos required" is 0 to 8 (0 = photos are optional), whatever was sent
    // T-223 (B1): a body that was not settled first (settleServiceBody decides) and names no photo settings asks for none
    media_config: mediaConfig ? { ...mediaConfig, minPhotos: photosRequired(mediaConfig.minPhotos) } : { minPhotos: 0, maxPhotos: 8, photoGuidance: null },
    // T-225 (B1): what a measured line is charged on is stored cleaned, and only on a measured line
    work_steps: stepsAsSaved(body.workSteps || []),
    expected_signals: body.expectedSignals || [],
    draft_config: draftConfig || null,
    draft_config_version: draftConfig ? 1 : 0,
    draft_config_generated_at: draftConfig ? now.toISOString() : null,
    // T-222: the business's own words about its prices, and the name of the request that made the service
    ...(cleanPricingSource(body.pricingSource) && { pricing_source_json: cleanPricingSource(body.pricingSource) }),
    ...(typeof body.createKey === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(body.createKey) && { create_key: body.createKey }),
  }
}

/** BUG-003 FIX: pricing rules with the actual values from the request (not hardcoded zeros) */
export function pricingRulesRow(tenantId: string, serviceId: string, body: ServiceCreateBody) {
  const p = body.pricingRules
  return {
    tenant_id: tenantId,
    service_id: serviceId,
    rules_json: {
      baseFee: p?.baseFee || 0,
      minimumCharge: p?.minimumCharge || 0,
      addons: p?.addons || [],
      multipliers: p?.multipliers || [],
      workSteps: stepsAsSaved(p?.workSteps || body.workSteps || []),
      // T-222: only with this does a base fee or a minimum alone count as a working price
      ...(p?.flatPriceConfirmed === true && { flatPriceConfirmed: true }),
    },
  }
}

/** The widget config with the suggested fields, or null when there are none */
export function widgetConfigRow(tenantId: string, serviceId: string, body: ServiceCreateBody) {
  // Fields can be in suggestedFields directly or inside draftConfig
  const fieldsToSave = body.suggestedFields || body.draftConfig?.suggestedFields
  if (!fieldsToSave || fieldsToSave.length === 0) return null
  const widgetFields = fieldsToSave.map((f) => ({
    fieldId: f.fieldId,
    label: f.label,
    type: f.type === 'dropdown' ? 'select' : f.type === 'boolean' ? 'boolean' : f.type,
    required: f.required || f.criticalForPricing || false,
    // T-196: the hint is shown once, under the box; it is no longer copied into the box
    helpText: f.helpText || undefined,
    criticalForPricing: f.criticalForPricing || false,
    mapsToSignal: f.mapsToSignal || undefined,
    // T-222: "information only" is the business's own decision about a question that changes no price
    ...(f.infoOnly === true && { infoOnly: true }),
    // Convert options to {value, label} — the compiler sometimes emits
    // {label, value} objects instead of strings (hardcore-test finding: 500)
    ...(f.options && f.options.length > 0 && {
      options: f.options.map(normalizeFieldOption),
    }),
  }))
  return {
    tenant_id: tenantId,
    service_id: serviceId,
    config_json: {
      fields: widgetFields,
      files: body.mediaConfig || { minPhotos: 0, maxPhotos: 8, maxDocs: 3 },
    },
  }
}
