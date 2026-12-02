/**
 * Rules Engine
 *
 * Computes deterministic pricing from:
 * - Tenant pricing configuration (base fee, addons, multipliers)
 * - Extracted AI signals
 * - Customer form answers
 *
 * IMPORTANT: AI does NOT set prices. All pricing is computed from rules.
 */

import { adjustmentLineLabel, quantityLineLabel, currencySymbol, roundMoney, MINIMUM_ENTRY_KIND, MINIMUM_ENTRY_LABEL, minimumChargeNote, minimumTopUp } from '@qolumns/shared'
import type { ExtractedSignals } from '../ai/signals'
import { customerSafeModelNote } from './model-notes'
import type {
  MeasurementModel,
  SiteVisitRules,
  AddonConfig,
  ItemCatalogEntry,
  MatchedItem,
  WorkStepConfig,
  PricingTrace,
  PricingTraceStep,
  ExtractedSignalsV2,
  ExtractedSignal,
  LabelField,
  LineSource,
} from '@qolumns/shared'
import { evaluateFormula, compareAnswerValue, coerceToNumber, optionalNumberQuestions, taxAmountOn, cleanTaxPercent } from '@qolumns/shared'
import type { LinkField } from '@qolumns/shared'
import type { CertaintyReason } from '@qolumns/shared'
import type { CrossServiceEstimate } from '../ai/cross-service'

/**
 * Pricing rules from tenant configuration
 */
export interface PricingRules {
  baseFee: number
  minimumCharge: number
  addons: Array<AddonConfig & {
    /** Optional: only apply if signal matches (legacy) */
    signalMatch?: {
      field: 'category' | 'materials' | 'complexity' | 'condition'
      contains?: string
      equals?: string
    }
  }>
  multipliers: Array<{
    when: {
      /** 'field' (default) tests a form answer; 'subtotal' tests the running subtotal (T-125) */
      subject?: 'field' | 'subtotal'
      fieldId?: string
      operator?: 'equals' | 'contains' | 'gt' | 'lt' | 'gte' | 'lte'
      equals?: string | number | boolean
      value?: string | number
    }
    multiplier: number
    label?: string
  }>
  /** Measurement model for per-unit pricing */
  measurementModel?: MeasurementModel
  /** Site visit recommendation rules */
  siteVisitRules?: SiteVisitRules
  /** Item catalog for inventory-based pricing (rentals, events, etc.) */
  itemCatalog?: ItemCatalogEntry[]
  /** Work steps for the new work-step pricing model */
  workSteps?: WorkStepConfig[]
  /** @deprecated Use measurementModel instead. Per-unit pricing (e.g., per sqft) */
  unitPricing?: {
    pricePerUnit: number
    unit: string
  }
}

/**
 * Form answer from customer
 */
export interface FormAnswer {
  fieldId: string
  value: string | number | boolean | string[]
}

/**
 * Customer-provided job data
 */
export interface JobData {
  /** Customer-provided quantity (for per-unit pricing) */
  quantity?: number
  /** Matched inventory items (from AI detection + catalog matching) */
  matchedItems?: MatchedItem[]
}

/**
 * Recommended addon with reason
 */
export interface RecommendedAddon {
  id: string
  label: string
  price: number
  reason: string
  source: 'keyword' | 'image_signal' | 'signal_match'
}

/**
 * Pricing calculation result
 */
export interface PricingResult {
  currency: string
  subtotal: number
  taxLabel?: string
  taxRate?: number
  taxAmount: number
  total: number
  breakdown: Array<{
    label: string
    amount: number
    /** Whether this addon was auto-recommended */
    autoRecommended?: boolean
    /** Reason for auto-recommendation */
    recommendationReason?: string
    /** T-165: 'minimum' on the one entry that tops the job up to the minimum charge */
    kind?: 'minimum'
    /** T-165: on that entry, the business's minimum charge */
    minimumCharge?: number
    /** T-183: where the line's quantity came from (set by the processor from the takeoff) */
    source?: LineSource
  }>
  /** Confidence level (0-1), affects whether range is shown */
  confidence: number
  /** T-120 Measurement Engine: declared estimate grade + interval */
  estimate?: {
    grade: 'A' | 'B' | 'C'
    label: string
    description: string
    /** T-186: why the price is not confirmed, most important first (shared grading.ts) */
    reasons?: CertaintyReason[]
    rangeLow?: number
    rangeHigh?: number
  }
  /** If confidence is low, show a range */
  range?: {
    low: number
    high: number
  }
  /**
   * T-204: lines left out because an optional number question was left empty and nothing on the
   * line says "empty means none". They count as 0 (never 1); the pipeline may still ask the customer
   * for the number (T-127), as it did when such a line was priced at a placeholder of 1.
   */
  unansweredOptional?: Array<{ stepId: string; stepName: string; fieldId: string }>
  /**
   * T-224: the credits (and any other line that takes money off) came to more than everything
   * else on the price, and no minimum charge applies. A price is never below zero: the subtotal,
   * the tax and the total are 0, and `by` is the amount that could not be taken off (it is also
   * one entry of the breakdown, `CREDIT_LIMIT_LABEL`, so the lines still add up to the subtotal).
   * Absent on every other price. The engine cannot hold a quote; the pipeline holds this one for
   * the business with the reason (`creditsOverPriceReason`).
   */
  creditsOverPrice?: { by: number }
  /** Notes about the calculation */
  notes: string[]
  /** Addons that were auto-recommended based on keywords/signals */
  recommendedAddons?: RecommendedAddon[]
}

/** T-224: the id and the label of the one entry that brings a price back up to zero (see `creditsOverPrice`) */
export const CREDIT_LIMIT_STEP_ID = '_credit_limit'
export const CREDIT_LIMIT_LABEL = 'Credit not applied (more than the price)'

/**
 * T-224: the sentence the business reads on a quote held because its credits came to more than
 * its price. `amount` is `creditsOverPrice.by`, already formatted in the quote's currency.
 */
export function creditsOverPriceReason(amount: string): string {
  return `The credits on this estimate came to ${amount} more than everything else on it, so the total would have been below zero. It was set to zero and no price was sent. Check the credit lines, or price this request yourself, then approve.`
}

/**
 * Tenant tax configuration
 */
export interface TaxConfig {
  enabled: boolean
  label?: string
  rate?: number
}

/**
 * Context for keyword-based addon detection
 */
export interface AddonDetectionContext {
  /** Customer's project description */
  projectDescription?: string
  /** Form answers that may contain description */
  formAnswers?: FormAnswer[]
}

/**
 * The service a price is worked out for, as far as the engine needs it: its
 * questions, so a line is named in the business's words. (The name and the
 * scope are passed by every caller and no longer read here: T-224 removed the
 * trade-word filter that used them.)
 */
export interface ServiceContext {
  /** Service name */
  name: string
  /** What's included in the service scope */
  scopeIncludes?: string[]
  /** T-183: the questions of the service's request form, so a line is named in the business's words */
  fields?: LabelField[]
}

/**
 * Result of addon matching check
 */
interface AddonMatchResult {
  apply: boolean
  autoRecommended?: boolean
  reason?: string
  source?: 'keyword' | 'image_signal' | 'signal_match'
}

/**
 * Build searchable text from addon detection context
 */
function buildSearchableText(context?: AddonDetectionContext): string {
  if (!context) return ''

  const parts: string[] = []

  if (context.projectDescription) {
    parts.push(context.projectDescription)
  }

  if (context.formAnswers) {
    for (const answer of context.formAnswers) {
      // Look for description-like fields
      const isDescriptionField =
        answer.fieldId.includes('description') ||
        answer.fieldId.includes('notes') ||
        answer.fieldId.includes('details') ||
        answer.fieldId === '_project_description'

      if (isDescriptionField && typeof answer.value === 'string') {
        parts.push(answer.value)
      }
    }
  }

  return parts.join(' ').toLowerCase()
}

/**
 * Check if text contains any of the trigger keywords
 * Returns the matched keyword if found
 *
 * IMPORTANT: This function now checks for negation context.
 * If a keyword appears after negation words (e.g., "no polish", "don't want extras"),
 * it will be skipped and not returned as a match.
 */
function findMatchingKeyword(text: string, keywords: string[]): string | null {
  const textLower = text.toLowerCase()

  for (const keyword of keywords) {
    const keywordLower = keyword.toLowerCase().trim()
    if (!keywordLower) continue

    // Check for word boundary matching to avoid false positives
    // e.g., "oil" shouldn't match "boiling"
    const regex = new RegExp(`\\b${escapeRegExp(keywordLower)}\\b`, 'i')
    if (regex.test(textLower)) {
      // Check if keyword is negated (e.g., "no polish", "don't want staining")
      if (isKeywordNegated(text, keyword)) {
        console.log(`[Pricing] Keyword "${keyword}" found but negated in context, skipping`)
        continue  // Skip this keyword, try next one
      }
      return keyword
    }
  }

  return null
}

/**
 * Escape special regex characters
 */
function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// ============================================================================
// KEYWORD NEGATION DETECTION
// ============================================================================

/**
 * Global phrases that suppress ALL addon recommendations
 * These indicate the customer explicitly doesn't want extras
 */
const GLOBAL_ADDON_SUPPRESSORS = [
  /\b(no extras?)\b/i,
  /\b(please no extras?)\b/i,
  /\b(don'?t (want|need|add) (any )?extras?)\b/i,
  /\b(budget (only|focused|conscious))\b/i,
  /\b(keep it (simple|basic|minimal))\b/i,
  /\b(nothing extra)\b/i,
  /\b(just the basics?)\b/i,
  /\b(no add[- ]?ons?)\b/i,
  /\b(no additional)\b/i,
]

/**
 * Check if text contains global addon suppressor phrases
 * When detected, ALL keyword-triggered addons should be suppressed
 */
function hasGlobalAddonSuppressor(text: string): boolean {
  return GLOBAL_ADDON_SUPPRESSORS.some(pattern => pattern.test(text))
}

/**
 * Check if a keyword appears in a negation context
 * e.g., "no polish" or "don't want staining" should return true
 *
 * Checks if a negation word appears within 3 words before the keyword
 */
function isKeywordNegated(text: string, keyword: string): boolean {
  const textLower = text.toLowerCase()
  const keywordLower = keyword.toLowerCase()

  // Negation words to check for
  const negationWords = ['no', "don't", 'dont', "won't", 'wont', 'not', 'without', 'skip', 'avoid', 'exclude', 'never']

  // Build pattern: negation word, then 0-2 words, then the keyword
  // e.g., "no concrete", "don't want polish", "without the spur"
  const negationPattern = new RegExp(
    `\\b(${negationWords.join('|')})\\s+(\\w+\\s+){0,2}${escapeRegExp(keywordLower)}\\b`,
    'i'
  )
  return negationPattern.test(textLower)
  // R2-6 note: possession phrases ("I have logo files") are NOT suppressible
  // by regex — "we have a dog" (cause: needs the addon) and "we have a logo"
  // (deliverable: doesn't) are grammatically identical. Intent reading is the
  // AI addon detector's job; when it runs, bare keyword matches never charge.
}

// T-224: a list of ten trade words used to live here (`getAddonKeyword`, `isAddonCoveredByService`).
// An add-on whose id held one of them was never applied by its own trigger when the service's name
// or scope held the same word. It broke the rule that nothing in code knows a trade, and it read the
// add-on's ID, which the editor and the drafts generate ("addon_1784561134841_0"), so on real
// configurations it matched nothing. It is gone: an add-on the business gave a trigger is applied
// when that trigger is met. Whether a description asks for an add-on is the AI add-on detector's
// job when it runs (R2-6); the business's own triggers are its configuration.

/**
 * Check if an addon should be applied
 */
function shouldApplyAddon(
  addon: PricingRules['addons'][0],
  signals: ExtractedSignals,
  answers: FormAnswer[],
  searchableText: string,
  aiDetectedAddonIds?: Set<string>,
  aiAddonDetectionRan?: boolean
): AddonMatchResult {
  // 1. Check if addon is explicitly selected in form answers
  const answer = answers.find((a) => a.fieldId === addon.id)
  if (answer?.value === true || answer?.value === addon.id) {
    // Check if this was AI-detected (added to formAnswers by quote-processor)
    const wasAiDetected = aiDetectedAddonIds?.has(addon.id) ?? false
    if (wasAiDetected) {
      return {
        apply: true,
        autoRecommended: true,
        reason: 'Detected from your description',
        source: 'keyword',
      }
    }
    return { apply: true, autoRecommended: false }
  }

  // 2. Check keyword triggers in project description.
  // R2-6: when AI addon detection RAN, it is the authority on description
  // intent — it reads context ("I have logo files" = owns one, not wants
  // one). Anything it did not detect must not be auto-charged off a bare
  // keyword; the addon still surfaces in the availableAddons upsell list.
  if (aiAddonDetectionRan) {
    // skip keyword auto-apply entirely
  } else if (addon.triggerKeywords && addon.triggerKeywords.length > 0 && searchableText) {
    // Check for global addon suppressor phrases first (e.g., "no extras", "budget only")
    // If customer explicitly says they don't want extras, skip all keyword-based addons
    if (hasGlobalAddonSuppressor(searchableText)) {
      console.log(`[Pricing] Addon "${addon.id}" skipped - global suppressor phrase detected`)
      return { apply: false }
    }

    const matchedKeyword = findMatchingKeyword(searchableText, addon.triggerKeywords)
    if (matchedKeyword) {
      return {
        apply: true,
        autoRecommended: true,
        reason: `Recommended based on "${matchedKeyword}" in your description`,
        source: 'keyword',
      }
    }
  }

  // 3. Check image condition triggers
  if (addon.triggerConditions && addon.triggerConditions.length > 0) {
    // Check against detected conditions from image analysis
    const detectedConditions: string[] = signals.detectedConditions || []
    for (const condition of addon.triggerConditions) {
      if (detectedConditions.includes(condition)) {
        return {
          apply: true,
          autoRecommended: true,
          reason: `Detected in photos: ${formatConditionName(condition)}`,
          source: 'image_signal',
        }
      }
    }

    // Also check against observations (for backward compatibility)
    for (const condition of addon.triggerConditions) {
      const conditionLower = condition.toLowerCase().replace(/_/g, ' ')
      const matchInObservations = signals.observations.some((obs) =>
        obs.toLowerCase().includes(conditionLower)
      )
      if (matchInObservations) {
        return {
          apply: true,
          autoRecommended: true,
          reason: `Observed in photos: ${formatConditionName(condition)}`,
          source: 'image_signal',
        }
      }
    }
  }

  // 4. Legacy signal match (for backward compatibility)
  if (addon.signalMatch) {
    const { field, contains, equals } = addon.signalMatch

    let matched = false
    switch (field) {
      case 'category':
        if (equals && signals.category) {
          matched = signals.category.toLowerCase() === equals.toLowerCase()
        } else if (contains && signals.category) {
          matched = signals.category.toLowerCase().includes(contains.toLowerCase())
        }
        break

      case 'materials':
        if (contains) {
          matched = signals.materials.some((m) =>
            m.toLowerCase().includes(contains.toLowerCase())
          )
        }
        break

      case 'complexity':
        if (equals) {
          matched = signals.complexity.level === equals
        }
        break

      case 'condition':
        if (equals && signals.condition) {
          matched = signals.condition.rating === equals
        }
        break
    }

    if (matched) {
      return {
        apply: true,
        autoRecommended: true,
        reason: `Based on ${field} analysis`,
        source: 'signal_match',
      }
    }
  }

  return { apply: false }
}

/**
 * Format condition name for display
 */
function formatConditionName(condition: string): string {
  return condition
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

/**
 * Check if a multiplier should be applied
 */
function shouldApplyMultiplier(
  mult: PricingRules['multipliers'][0],
  answers: FormAnswer[],
  currentSubtotal?: number
): boolean {
  // T-125: subtotal-conditional multipliers ("10% off jobs over £5,000" → ×0.9)
  if (mult.when.subject === 'subtotal') {
    if (currentSubtotal === undefined) return false
    const compareNum = coerceToNumber(mult.when.equals ?? mult.when.value)
    if (compareNum === null) return false
    switch (mult.when.operator || 'gt') {
      case 'gt': return currentSubtotal > compareNum
      case 'gte': return currentSubtotal >= compareNum
      case 'lt': return currentSubtotal < compareNum
      case 'lte': return currentSubtotal <= compareNum
      case 'equals': return currentSubtotal === compareNum
      default: return false
    }
  }

  const answer = answers.find((a) => a.fieldId === mult.when.fieldId)
  if (!answer) return false

  return compareAnswerValue(answer.value, mult.when.operator || 'equals', mult.when.equals ?? mult.when.value)
}

// T-204: `compareAnswerValue` and `coerceToNumber` live in @qolumns/shared (answer-compare.ts), so the
// dashboard reads a condition and a typed number exactly as this engine does.

// Note: getComplexityMultiplier() was removed - automatic complexity multiplier is no longer applied.
// If a business wants complexity-based pricing, they can configure it as a multiplier rule with trigger conditions.

// Note: getAccessMultiplier() was removed - automatic global access multiplier is no longer applied.
// If a business wants access-based pricing, they can configure it as a work step with trigger conditions.

/**
 * Format currency for display
 */
function formatCurrency(amount: number, currency: string): string {
  const symbol = getCurrencySymbol(currency)
  return `${symbol}${amount.toFixed(2)}`
}

/**
 * Get currency symbol (T-133: from Intl, so any ISO currency works)
 */
function getCurrencySymbol(currency: string): string {
  const symbol = currencySymbol(currency)
  return symbol === currency ? `${currency} ` : symbol
}

/**
 * Get default unit label for measurement model
 */
function getDefaultUnitLabel(unit: string | null): string {
  const labels: Record<string, string> = {
    sqft: 'sqft',
    sqm: 'sqm',
    room: 'rooms',
    item: 'items',
    hour: 'hours',
    linear_ft: 'linear ft',
    linear_m: 'linear m',
  }
  return unit ? (labels[unit] || unit) : 'units'
}

/**
 * Evaluate site visit rules to determine if a site visit should be recommended
 */
function evaluateSiteVisitRules(
  rules: SiteVisitRules | undefined,
  signals: ExtractedSignals,
  totalEstimate: number
): boolean {
  if (!rules) return false

  // Always recommend if configured
  if (rules.alwaysRecommend) {
    return true
  }

  // Recommend if confidence is below threshold
  if (
    rules.recommendWhenConfidenceBelow !== null &&
    rules.recommendWhenConfidenceBelow !== undefined &&
    signals.confidence < rules.recommendWhenConfidenceBelow
  ) {
    return true
  }

  // Recommend if estimate exceeds threshold
  if (
    rules.recommendWhenEstimateAbove !== null &&
    rules.recommendWhenEstimateAbove !== undefined &&
    totalEstimate > rules.recommendWhenEstimateAbove
  ) {
    return true
  }

  return false
}

/**
 * Get default pricing rules
 */
export function getDefaultPricingRules(): PricingRules {
  return {
    baseFee: 0,
    minimumCharge: 0,
    addons: [],
    multipliers: [],
  }
}

// ============================================================================
// WORK-STEP PRICING WITH TRACE
// ============================================================================

/**
 * Extended pricing result with trace
 */
export interface PricingResultWithTrace {
  result: PricingResult
  trace: PricingTrace
}

/**
 * Get signal value from structured signals or legacy signals
 */
function getSignalValue(
  signalKey: string,
  structuredSignals: ExtractedSignal[] | undefined,
  legacySignals: ExtractedSignals
): { value: string | number | boolean | undefined; confidence: number; customerConfirmed?: boolean } {
  // First check structured signals
  if (structuredSignals) {
    const signal = structuredSignals.find(s => s.key === signalKey)
    if (signal) {
      return {
        value: signal.value,
        confidence: signal.confidence,
        // Same rule as the processor's grade provenance: a form answer or a
        // clarification answer (confidence 1) is a human-stated quantity.
        customerConfirmed: signal.source === 'form' || signal.confidence >= 1,
      }
    }
  }

  // Fall back to legacy signals mapping
  switch (signalKey) {
    case 'item_count':
    case 'surface_area':
    case 'linear_distance':
      if (legacySignals.dimensions) {
        return {
          value: legacySignals.dimensions.value,
          confidence: legacySignals.dimensions.isEstimate ? 0.6 : 0.8
        }
      }
      break
    case 'condition_rating':
      if (legacySignals.condition) {
        return {
          value: legacySignals.condition.rating,
          confidence: legacySignals.condition.rating === 'unknown' ? 0.3 : 0.75
        }
      }
      break
    case 'complexity_level':
      if (legacySignals.complexity) {
        return {
          value: legacySignals.complexity.level,
          confidence: legacySignals.complexity.level === 'unknown' ? 0.3 : 0.7
        }
      }
      break
    case 'access_difficulty':
      if (legacySignals.access) {
        return {
          value: legacySignals.access.difficulty,
          confidence: legacySignals.access.difficulty === 'unknown' ? 0.3 : 0.7
        }
      }
      break
  }

  // Check for boolean condition signals (has_oil_stains, has_rust_stains, etc.)
  if (signalKey.startsWith('has_')) {
    const condition = signalKey.replace('has_', '')
    if (legacySignals.detectedConditions?.includes(condition as never)) {
      return { value: true, confidence: 0.8 }
    }
    return { value: false, confidence: 0.8 }
  }

  return { value: undefined, confidence: 0 }
}

/**
 * Evaluate if a work step should be triggered based on signals
 */
function shouldTriggerWorkStep(
  step: WorkStepConfig,
  structuredSignals: ExtractedSignal[] | undefined,
  legacySignals: ExtractedSignals,
  formAnswers?: FormAnswer[]
): { trigger: boolean; signalValue?: string | number | boolean } {
  // T-126: explicit form-bound condition governs the step outright —
  // conditional charges ("SUV +£25", "weekend +£20") bind to form answers
  // with the same comparison semantics as multiplier conditions.
  if (step.when?.fieldId) {
    const answer = formAnswers?.find((a) => a.fieldId === step.when!.fieldId)
    if (!answer || answer.value == null) {
      console.log(`[Pricing] Work step "${step.name}": when-condition field "${step.when.fieldId}" unanswered - skipping`)
      return { trigger: false }
    }
    const matched = compareAnswerValue(
      answer.value,
      step.when.operator || 'equals',
      step.when.equals ?? step.when.value
    )
    console.log(`[Pricing] Work step "${step.name}": when ${step.when.fieldId} ${step.when.operator || 'equals'} ${step.when.equals ?? step.when.value} -> ${matched}`)
    return {
      trigger: matched,
      signalValue: typeof answer.value === 'object' ? String(answer.value) : (answer.value as string | number | boolean),
    }
  }

  // Non-optional steps always trigger
  if (!step.optional) {
    return { trigger: true }
  }

  // If explicit trigger signal is configured, use that
  if (step.triggerSignal) {
    const { value } = getSignalValue(step.triggerSignal, structuredSignals, legacySignals)

    if (value === undefined) {
      return { trigger: false }
    }

    // If no condition specified, trigger if signal exists and is truthy
    if (!step.triggerCondition) {
      return {
        trigger: Boolean(value),
        signalValue: value
      }
    }

    const { operator, value: conditionValue } = step.triggerCondition
    const conditionResult = evaluateTriggerCondition(operator, value, conditionValue)
    return { trigger: conditionResult, signalValue: value }
  }

  // SMART DEFAULT: If no triggerSignal but has quantitySource, trigger when quantity > 0
  // This handles the common case where business configures "Tile Installation uses bathroom_size"
  // but forgets to set a trigger - we infer they want it when bathroom_size is provided
  if (step.quantitySource) {
    const quantity = getQuantityFromSource(step.quantitySource, structuredSignals, legacySignals, formAnswers)
    if (quantity > 0) {
      console.log(`[Pricing] Work step "${step.name}": no triggerSignal but quantitySource has value ${quantity} - triggering`)
      return { trigger: true, signalValue: quantity }
    }
  }

  // No trigger signal and no valid quantity source - don't trigger
  console.log(`[Pricing] Work step "${step.name}": optional with no trigger configuration - skipping`)
  return { trigger: false }
}

/**
 * Evaluate a trigger condition
 */
function evaluateTriggerCondition(
  operator: string | undefined,
  value: string | number | boolean,
  conditionValue: string | number | boolean | undefined
): boolean {
  // T-139: identified values and customer answers arrive as numbers or
  // strings ("3" / 3, "Natural gas" / "natural gas"); compare them by meaning
  const num = (v: unknown): number | null => {
    if (typeof v === 'number') return Number.isFinite(v) ? v : null
    if (typeof v === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(v)) return Number(v)
    return null
  }
  const same = (a: unknown, b: unknown): boolean => {
    if (a === b) return true
    const na = num(a)
    const nb = num(b)
    if (na !== null && nb !== null) return na === nb
    if (typeof a === 'string' && typeof b === 'string') return a.trim().toLowerCase() === b.trim().toLowerCase()
    return false
  }
  const nv = num(value)
  const nc = num(conditionValue)
  switch (operator) {
    case 'exists':
      return value !== undefined && value !== null
    case 'not_exists':
      return value === undefined || value === null
    case 'equals':
      return same(value, conditionValue)
    case 'not_equals':
      return !same(value, conditionValue)
    case 'gt':
      return nv !== null && nc !== null && nv > nc
    case 'gte':
      return nv !== null && nc !== null && nv >= nc
    case 'lt':
      return nv !== null && nc !== null && nv < nc
    case 'lte':
      return nv !== null && nc !== null && nv <= nc
    case 'contains':
      return typeof value === 'string' && typeof conditionValue === 'string' && value.toLowerCase().includes(conditionValue.toLowerCase())
    default:
      return Boolean(value)
  }
}

/**
 * T-224: the number an answer or a reading gives: a number, or text that is one ("50", "2,400").
 * Null for anything else (a tick, a list, words, an empty answer). The reading rule is the shared
 * one (`coerceToNumber`), the same the cost of a line is worked out with.
 */
function numberGiven(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  return typeof value === 'string' ? coerceToNumber(value) : null
}

/**
 * Get quantity from a configured source
 */
function getQuantityFromSource(
  source: WorkStepConfig['quantitySource'],
  structuredSignals: ExtractedSignal[] | undefined,
  legacySignals: ExtractedSignals,
  formAnswers?: FormAnswer[]
): number {
  if (!source) return 0

  switch (source.type) {
    case 'constant':
      return source.value || 1

    case 'form_field': {
      // Try form answers first (most trusted)
      if (formAnswers && source.fieldId) {
        const answer = formAnswers.find(a => a.fieldId === source.fieldId)
        // T-224: a number that arrives as text ("50", "2,400") is that number, as it already is
        // where the line's cost is worked out (calculateWorkStepCost). Before, only a JS number
        // counted here, so the same answer priced a line there and failed to switch it on here.
        const typed = answer ? numberGiven(answer.value) : null
        if (typed !== null) return typed
      }
      // Fall back to signals
      const { value } = getSignalValue(source.fieldId || '', structuredSignals, legacySignals)
      return numberGiven(value) ?? 0
    }

    case 'ai_signal': {
      const { value } = getSignalValue(source.signalKey || '', structuredSignals, legacySignals)
      return numberGiven(value) ?? 0
    }

    case 'derived': {
      const result = resolveDerivedQuantity(source.formula, structuredSignals, legacySignals, formAnswers || [])
      return result.resolved ? result.quantity : 0
    }

    default:
      return 0
  }
}

/**
 * Resolve a derived-quantity formula (T-125). Identifiers resolve from form
 * answers first (trusted), then AI signals (untrusted). Any unresolvable
 * identifier or evaluation error fails the whole formula — the caller falls
 * back explicitly instead of pricing on garbage. Result clamps to >= 0.
 */
function resolveDerivedQuantity(
  formula: string | undefined,
  structuredSignals: ExtractedSignal[] | undefined,
  legacySignals: ExtractedSignals,
  formAnswers: FormAnswer[],
  zeroDefaultFields?: Set<string>,
  /** T-204: of those, the ones that are 0 only because the question is optional (no explicit "empty = none") */
  askableZeroFields?: Set<string>
): {
  resolved: boolean
  quantity: number
  trusted: boolean
  error?: string
  signalsUsed: Array<{ key: string; value: string | number | boolean }>
  /** T-204: an optional question counted as 0 that the customer may still be asked */
  unansweredField?: string
} {
  const signalsUsed: Array<{ key: string; value: string | number | boolean }> = []
  if (!formula) {
    return { resolved: false, quantity: 0, trusted: false, error: 'No formula configured', signalsUsed }
  }

  let allTrusted = true
  let unansweredField: string | undefined
  const result = evaluateFormula(formula, (name) => {
    const answer = formAnswers.find((a) => a.fieldId === name)
    if (answer?.value != null) {
      const n = typeof answer.value === 'number' ? answer.value : coerceToNumber(answer.value)
      if (n !== null) {
        signalsUsed.push({ key: name, value: n })
        return n
      }
    }
    const signal = getSignalValue(name, structuredSignals, legacySignals)
    const n = typeof signal.value === 'number' ? signal.value : coerceToNumber(String(signal.value ?? ''))
    if (n !== null && signal.value !== undefined) {
      allTrusted = false // AI-sourced operand — lower trust
      signalsUsed.push({ key: name, value: n })
      return n
    }
    // T-131 (R2-2): identifiers backed by missingMeansZero catalogue fields
    // resolve to a TRUSTED zero when unanswered ("not requested") — the
    // formula stays resolvable and T-127 asks no spurious catalogue question
    if (zeroDefaultFields?.has(name)) {
      signalsUsed.push({ key: name, value: 0 })
      if (askableZeroFields?.has(name)) unansweredField ??= name
      return 0
    }
    return undefined
  })

  if (!result.ok) {
    return { resolved: false, quantity: 0, trusted: false, error: result.error, signalsUsed }
  }
  return { resolved: true, quantity: Math.max(0, result.value), trusted: allTrusted && !unansweredField, signalsUsed, ...(unansweredField && { unansweredField }) }
}



/**
 * R2-7: detect mutually-exclusive-looking steps that ALL priced. When a
 * compile run emits package alternatives ("Online Tutoring (Block of 10)" /
 * "In-home Tutoring (Block of 10)") without when-binding them to the choice
 * field, the customer gets charged for both. Heuristic: two priced FIXED
 * steps with no conditions whose names share >=60% of their tokens.
 */
export function findLookalikeUnconditionedSteps(
  steps: WorkStepConfig[],
  pricedStepIds: Set<string>
): Array<[string, string]> {
  const candidates = steps.filter(
    (st) =>
      st.costType === 'fixed' &&
      !st.when &&
      !st.triggerSignal &&
      !st.quantitySource &&
      pricedStepIds.has(st.id)
  )
  const tokens = (name: string): Set<string> =>
    new Set(name.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1))
  const jaccard = (nameA: string, nameB: string): number => {
    const a = tokens(nameA)
    const b = tokens(nameB)
    if (a.size === 0 || b.size === 0) return 0
    let inter = 0
    for (const t of a) if (b.has(t)) inter++
    const union = a.size + b.size - inter
    return union > 0 ? inter / union : 0
  }

  const pairs: Array<[string, string]> = []
  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      const stepA = candidates[i]
      const stepB = candidates[j]
      if (!stepA || !stepB) continue
      if (jaccard(stepA.name, stepB.name) >= 0.6) {
        pairs.push([stepA.name, stepB.name])
      }
    }
  }

  // (b) Two priced steps drawing their quantity from the SAME form field,
  // neither when-bound, with similar names — one "hours" field cannot buy
  // both "Online (per hour)" AND "In-home (per hour)". Derived formulas are
  // exempt (tier splits legitimately share a field via min/max).
  const byField = new Map<string, WorkStepConfig[]>()
  for (const st of steps) {
    if (st.when || st.triggerSignal) continue
    if (!pricedStepIds.has(st.id)) continue
    if (st.quantitySource?.type === 'form_field' && st.quantitySource.fieldId) {
      const group = byField.get(st.quantitySource.fieldId) || []
      group.push(st)
      byField.set(st.quantitySource.fieldId, group)
    }
  }
  for (const group of byField.values()) {
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const stepA = group[i]
        const stepB = group[j]
        if (!stepA || !stepB) continue
        if (jaccard(stepA.name, stepB.name) >= 0.4 && !pairs.some(([x, y]) => x === stepA.name && y === stepB.name)) {
          pairs.push([stepA.name, stepB.name])
        }
      }
    }
  }
  return pairs
}

/**
 * T-224: was this line priced at ONE unit only because the quantity its own configuration names
 * was never given? True for a line that takes its quantity from a question nobody answered (or
 * answered with something that is not a number), and for a formula a part of which nobody gave.
 * The engine can only put 1 in its place, which is no price at all for a per-foot rate.
 *
 * False for a line with no quantity source of its own (the editor tells the business that such a
 * line "defaults to 1"), and for a quantity the photos measure (the pipeline already knows a
 * missing one: it asks for it, or holds the quote, T-223).
 */
export function pricedAtPlaceholder(
  traceStep: Pick<PricingTraceStep, 'type' | 'quantitySource'>,
  step: Pick<WorkStepConfig, 'quantitySource'> | null | undefined
): boolean {
  if (traceStep.type !== 'work_step') return false
  if (traceStep.quantitySource === 'derived_unresolved') return true
  return traceStep.quantitySource === 'legacy_fallback' && step?.quantitySource?.type === 'form_field'
}

/**
 * Result of work step cost calculation with explicit source tracking
 */
interface WorkStepCostResult {
  cost: number
  calculation: string
  signalsUsed: Array<{ key: string; value: string | number | boolean }>
  quantitySource: 'form_field' | 'constant' | 'ai_signal' | 'legacy_fallback' | 'derived' | 'derived_unresolved'
  quantityTrusted: boolean
  /** The resolved quantity (for per_unit) or hours (for per_hour). undefined for fixed cost. */
  quantity?: number
  /** The unit label (e.g., "Rooms", "Hrs") for display in breakdown. */
  unitLabel?: string
  /** T-204: the optional number question whose empty answer made this quantity 0 (not an explicit "empty = none") */
  unansweredField?: string
}

/**
 * Calculate work step cost based on cost type and explicit quantity sources
 *
 * IMPORTANT: This function now uses explicit quantitySource (AD-005).
 * Form data (100% confidence) is always preferred over AI guesses (60% confidence).
 */
function calculateWorkStepCost(
  step: WorkStepConfig,
  structuredSignals: ExtractedSignal[] | undefined,
  legacySignals: ExtractedSignals,
  formAnswers: FormAnswer[],
  zeroDefaultFields?: Set<string>,
  askableZeroFields?: Set<string>
): WorkStepCostResult {
  const signalsUsed: Array<{ key: string; value: string | number | boolean }> = []
  const unitLabel = step.unitLabel || 'units'

  switch (step.costType) {
    case 'fixed':
      return {
        cost: step.defaultCost,
        calculation: `Fixed: ${step.defaultCost}`,
        signalsUsed,
        quantitySource: 'constant',
        quantityTrusted: true,
      }

    case 'per_unit': {
      let quantity = 1
      let quantitySource: WorkStepCostResult['quantitySource'] = 'legacy_fallback'
      let quantityTrusted = false
      let unansweredField: string | undefined

      // 1. EXPLICIT SOURCE (new, preferred - AD-005)
      if (step.quantitySource) {
        switch (step.quantitySource.type) {
          case 'form_field': {
            // Get value from customer's form answer
            const formAnswer = formAnswers.find(a => a.fieldId === step.quantitySource!.fieldId)
            // T-204: an empty box is "not answered", whatever the channel sent for it
            const answered = formAnswer?.value != null && !(typeof formAnswer.value === 'string' && formAnswer.value.trim() === '')
            // ISSUE-2: comma-separated numbers ("2,400") are read too
            const typed = answered && (typeof formAnswer!.value === 'number' || typeof formAnswer!.value === 'string') ? coerceToNumber(formAnswer!.value) : null
            if (typed !== null) {
              // T-204: a typed "0" is 0 (as text it used to fall through to the placeholder 1), and a
              // negative number is 0 too: an answer never becomes a quantity of 1 by itself
              quantity = Math.max(0, typed)
              quantitySource = 'form_field'
              quantityTrusted = true  // Form = 100% trusted
              signalsUsed.push({ key: step.quantitySource.fieldId || 'form_field', value: quantity })
            } else if (answered) {
              console.warn(`[Pricing] "${step.name}": Form field "${step.quantitySource.fieldId}" has a non-numeric value`)
            } else if (step.quantitySource.missingMeansZero || (step.quantitySource.fieldId && zeroDefaultFields?.has(step.quantitySource.fieldId))) {
              // T-131 (R2-2): catalogue semantics — unanswered means "not
              // requested", a TRUSTED zero, not an untrusted ×1 placeholder.
              // The zero-cost skip drops the line; T-127 must not ask about it.
              // T-204: the same for any optional number question left empty.
              console.log(`[Pricing] "${step.name}": not requested (the question was left empty) - quantity 0`)
              // An explicit "empty means none" is a trusted zero. A question that is merely optional is
              // 0 as well, but the pipeline may still ask the customer for it (T-127).
              const askable = !step.quantitySource.missingMeansZero && !!step.quantitySource.fieldId && !!askableZeroFields?.has(step.quantitySource.fieldId)
              return {
                cost: 0,
                calculation: 'Not requested (0)',
                signalsUsed,
                quantitySource: 'form_field',
                quantityTrusted: !askable,
                quantity: 0,
                unitLabel,
                ...(askable && { unansweredField: step.quantitySource.fieldId }),
              }
            } else {
              console.warn(`[Pricing] "${step.name}": Form field "${step.quantitySource.fieldId}" not answered, using default quantity 1`)
            }
            break
          }

          case 'constant': {
            // Use the configured fixed quantity
            quantity = step.quantitySource.value || 1
            quantitySource = 'constant'
            quantityTrusted = true  // Explicit = trusted
            signalsUsed.push({ key: 'constant', value: quantity })
            break
          }

          case 'ai_signal': {
            // Use AI-extracted signal value (lower trust).
            // Bug #10 (found live): Gemini frequently returns numeric signals as
            // STRINGS ("50") — apply the same coercion as form fields (ISSUE-2),
            // or a valid extraction silently priced as quantity 1.
            const signal = getSignalValue(step.quantitySource.signalKey || '', structuredSignals, legacySignals)
            const aiQuantity =
              typeof signal.value === 'number'
                ? signal.value
                : coerceToNumber(String(signal.value ?? ''))
            if (aiQuantity !== null && aiQuantity > 0) {
              quantity = aiQuantity
              quantitySource = 'ai_signal'
              // AI = lower trust, unless the customer stated or confirmed it
              quantityTrusted = signal.customerConfirmed === true
              signalsUsed.push({ key: step.quantitySource.signalKey || 'ai_signal', value: quantity })
            } else {
              console.warn(`[Pricing] "${step.name}": AI signal "${step.quantitySource.signalKey}" not found or invalid, using default quantity 1`)
            }
            break
          }

          case 'derived': {
            // T-125: deterministic formula over form fields / signals
            const derived = resolveDerivedQuantity(step.quantitySource.formula, structuredSignals, legacySignals, formAnswers, zeroDefaultFields, askableZeroFields)
            if (derived.resolved) {
              quantity = derived.quantity
              quantitySource = 'derived'
              quantityTrusted = derived.trusted
              unansweredField = derived.unansweredField
              signalsUsed.push(...derived.signalsUsed)
            } else {
              quantitySource = 'derived_unresolved'
              quantityTrusted = false
              console.warn(`[Pricing] "${step.name}": derived formula failed (${derived.error}), using default quantity 1`)
            }
            break
          }
        }
      }
      // 2. LEGACY FALLBACK (deprecated, for backward compatibility only)
      else {
        // T-127: a clarification answer for a legacy step merges back as a
        // form answer keyed by the STEP ID — honour it before heuristics so
        // the ask→answer→reprocess loop actually fixes the price
        const directAnswer = formAnswers.find((a) => a.fieldId === step.id)
        const directQty = directAnswer
          ? (typeof directAnswer.value === 'number' ? directAnswer.value : coerceToNumber(directAnswer.value))
          : null
        if (directQty !== null && directQty > 0) {
          const cost = directQty * step.defaultCost
          const displayUnit = unitLabel.charAt(0).toUpperCase() + unitLabel.slice(1)
          signalsUsed.push({ key: step.id, value: directQty })
          return {
            cost,
            calculation: `${directQty} ${unitLabel} × ${step.defaultCost}/${unitLabel.replace(/s$/, '')} = ${cost}`,
            signalsUsed,
            quantitySource: 'form_field',
            quantityTrusted: true,
            quantity: directQty,
            unitLabel: displayUnit,
          }
        }

        console.warn(`[Pricing] "${step.name}": No quantitySource configured, using legacy fallback (DEPRECATED - please configure explicit quantitySource)`)

        // Try triggerSignal first (if set)
        if (step.triggerSignal) {
          const triggerValue = getSignalValue(step.triggerSignal, structuredSignals, legacySignals)
          if (typeof triggerValue.value === 'number' && triggerValue.value > 0) {
            quantity = triggerValue.value
            signalsUsed.push({ key: step.triggerSignal, value: quantity })
          }
        }

        // If still default, try to find any numeric signal that looks like a quantity
        if (quantity === 1 && structuredSignals) {
          const quantitySignals = ['sqft', 'area', 'count', 'quantity', 'size', 'footage']
          for (const signal of structuredSignals) {
            if (typeof signal.value === 'number' && signal.value > 0) {
              const keyLower = signal.key.toLowerCase()
              if (quantitySignals.some(q => keyLower.includes(q))) {
                quantity = signal.value
                signalsUsed.push({ key: signal.key, value: quantity })
                break
              }
            }
          }
        }

        // Final fallback to item_count
        if (quantity === 1) {
          const itemCountSignal = getSignalValue('item_count', structuredSignals, legacySignals)
          if (typeof itemCountSignal.value === 'number' && itemCountSignal.value > 0) {
            quantity = itemCountSignal.value
            signalsUsed.push({ key: 'item_count', value: quantity })
          }
        }

        quantitySource = 'legacy_fallback'
        quantityTrusted = false
      }

      const cost = quantity * step.defaultCost
      // Capitalize unitLabel for display (e.g., "rooms" → "Rooms")
      const displayUnitLabel = unitLabel.charAt(0).toUpperCase() + unitLabel.slice(1)
      return {
        cost,
        calculation: `${quantity} ${unitLabel} × ${step.defaultCost}/${unitLabel.replace(/s$/, '')} = ${cost}`,
        signalsUsed,
        quantitySource,
        quantityTrusted,
        quantity,
        unitLabel: displayUnitLabel,
        ...(unansweredField && { unansweredField }),
      }
    }

    case 'per_hour': {
      let hours = 1
      let quantitySource: WorkStepCostResult['quantitySource'] = 'legacy_fallback'
      let quantityTrusted = false
      let unansweredField: string | undefined

      // 1. EXPLICIT SOURCE (AD-005)
      if (step.quantitySource) {
        switch (step.quantitySource.type) {
          case 'form_field': {
            const formAnswer = formAnswers.find(a => a.fieldId === step.quantitySource!.fieldId)
            // T-204: a typed number arrives as a string from some channels; read it as the per-unit branch does
            const hoursAnswered = formAnswer?.value != null && !(typeof formAnswer.value === 'string' && formAnswer.value.trim() === '')
            const typedHours = hoursAnswered ? coerceToNumber(formAnswer!.value) : null
            if (typedHours !== null) {
              hours = Math.max(0, typedHours)
              quantitySource = 'form_field'
              quantityTrusted = true
              signalsUsed.push({ key: step.quantitySource.fieldId || 'form_field', value: hours })
            } else if (!hoursAnswered && (step.quantitySource.missingMeansZero || (step.quantitySource.fieldId && zeroDefaultFields?.has(step.quantitySource.fieldId)))) {
              // T-204: an optional number left empty is 0 hours, never 1
              const askable = !step.quantitySource.missingMeansZero && !!step.quantitySource.fieldId && !!askableZeroFields?.has(step.quantitySource.fieldId)
              return { cost: 0, calculation: 'Not requested (0)', signalsUsed, quantitySource: 'form_field', quantityTrusted: !askable, quantity: 0, unitLabel: step.unitLabel || 'hours', ...(askable && { unansweredField: step.quantitySource.fieldId }) }
            }
            break
          }

          case 'constant': {
            hours = step.quantitySource.value || 1
            quantitySource = 'constant'
            quantityTrusted = true
            signalsUsed.push({ key: 'constant', value: hours })
            break
          }

          case 'ai_signal': {
            const signal = getSignalValue(step.quantitySource.signalKey || '', structuredSignals, legacySignals)
            // Bug #10: coerce string-typed AI values (same as the per_unit path)
            const aiHours =
              typeof signal.value === 'number'
                ? signal.value
                : coerceToNumber(String(signal.value ?? ''))
            if (aiHours !== null && aiHours > 0) {
              hours = aiHours
              quantitySource = 'ai_signal'
              quantityTrusted = signal.customerConfirmed === true
              signalsUsed.push({ key: step.quantitySource.signalKey || 'ai_signal', value: hours })
            }
            break
          }

          case 'derived': {
            // T-125: deterministic formula over form fields / signals
            const derived = resolveDerivedQuantity(step.quantitySource.formula, structuredSignals, legacySignals, formAnswers, zeroDefaultFields, askableZeroFields)
            if (derived.resolved) {
              hours = derived.quantity
              quantitySource = 'derived'
              quantityTrusted = derived.trusted
              unansweredField = derived.unansweredField
              signalsUsed.push(...derived.signalsUsed)
            } else {
              quantitySource = 'derived_unresolved'
              quantityTrusted = false
              console.warn(`[Pricing] "${step.name}": derived formula failed (${derived.error}), using default hours 1`)
            }
            break
          }
        }
      }
      // 2. LEGACY FALLBACK - estimate hours based on complexity
      else {
        // T-127: honour a clarification answer keyed by the step id (see per_unit)
        const directAnswer = formAnswers.find((a) => a.fieldId === step.id)
        const directHours = directAnswer
          ? (typeof directAnswer.value === 'number' ? directAnswer.value : coerceToNumber(directAnswer.value))
          : null
        if (directHours !== null && directHours > 0) {
          const cost = directHours * step.defaultCost
          signalsUsed.push({ key: step.id, value: directHours })
          return {
            cost,
            calculation: `${directHours} hours × ${step.defaultCost}/hour = ${cost}`,
            signalsUsed,
            quantitySource: 'form_field',
            quantityTrusted: true,
            quantity: directHours,
            unitLabel: 'Hrs',
          }
        }

        console.warn(`[Pricing] "${step.name}": No quantitySource for per_hour, using complexity-based estimation (DEPRECATED)`)
        const complexitySignal = getSignalValue('complexity_level', structuredSignals, legacySignals)

        if (complexitySignal.value === 'low') hours = 0.5
        else if (complexitySignal.value === 'medium') hours = 1
        else if (complexitySignal.value === 'high') hours = 2

        if (complexitySignal.value !== undefined) {
          signalsUsed.push({ key: 'complexity_level', value: complexitySignal.value })
        }

        quantitySource = 'legacy_fallback'
        quantityTrusted = false
      }

      const cost = hours * step.defaultCost
      return {
        cost,
        calculation: `${hours} hours × ${step.defaultCost}/hour = ${cost}`,
        signalsUsed,
        quantitySource,
        quantityTrusted,
        quantity: hours,
        unitLabel: 'Hrs',
        ...(unansweredField && { unansweredField }),
      }
    }

    case 'credit': {
      // T-131 (R2-5): a deduction line (trade-in/resale offset). Quantity
      // resolves like per_unit when a source is configured, else ×1.
      let creditQty = 1
      const quantityTrusted = true
      let quantitySource: WorkStepCostResult['quantitySource'] = 'constant'
      if (step.quantitySource) {
        const q = getQuantityFromSource(step.quantitySource, structuredSignals, legacySignals, formAnswers)
        if (q > 0) {
          creditQty = q
          quantitySource = step.quantitySource.type === 'derived' ? 'derived' : step.quantitySource.type
        } else {
          creditQty = 0
        }
      }
      const credit = -(creditQty * step.defaultCost)
      return {
        cost: credit,
        calculation: `Credit: -${creditQty * step.defaultCost}`,
        signalsUsed,
        quantitySource,
        quantityTrusted,
        quantity: creditQty,
        unitLabel: step.unitLabel,
      }
    }

    default:
      return {
        cost: step.defaultCost,
        calculation: `Default: ${step.defaultCost}`,
        signalsUsed,
        quantitySource: 'constant',
        quantityTrusted: true,
      }
  }
}

/**
 * Calculate pricing with full trace for transparency
 *
 * This is the new pricing function that supports work-step model
 * and returns a complete trace of the calculation.
 */
export function calculatePricingWithTrace(
  rules: PricingRules,
  signals: ExtractedSignals,
  structuredSignals: ExtractedSignalsV2 | null,
  answers: FormAnswer[],
  taxConfig: TaxConfig,
  currency: string,
  jobData?: JobData,
  addonContext?: AddonDetectionContext,
  aiDetectedAddonIds?: Set<string>,
  serviceContext?: ServiceContext,
  configVersion?: string,
  aiAddonDetectionRan?: boolean
): PricingResultWithTrace {
  const traceSteps: PricingTraceStep[] = []
  const notes: string[] = []
  let runningTotal = 0

  // Summary accumulators
  let workStepsTotal = 0
  let addonsTotal = 0
  let inventoryTotal = 0
  let measurementTotal = 0
  let multiplierAdjustment = 0
  let minimumApplied = false

  // T-157: every line amount is rounded where it is created (18 x 34.6 is
  // 622.8000000000001 in floating point), and the running total only ever
  // adds rounded lines. So the subtotal is the sum of the lines the customer
  // sees, to the penny. Prices still come only from the business's
  // configuration (AD-001); rounding is the only thing done to a number here.
  const addLine = (amount: number) => {
    runningTotal = roundMoney(runningTotal + amount)
  }

  // 1. Base fee
  if (rules.baseFee > 0) {
    const baseFee = roundMoney(rules.baseFee)
    addLine(baseFee)
    traceSteps.push({
      type: 'base_fee',
      description: 'Base service fee',
      signalsUsed: [],
      calculation: `Base fee: ${rules.baseFee}`,
      amount: baseFee,
      runningTotal,
    })
  }

  // 2. Work steps (new model with explicit quantity sources - AD-005)
  // T-125: percent steps are deferred — they apply to amounts priced by the
  // other steps, so they evaluate after every non-percent step has run.
  const percentSteps: WorkStepConfig[] = []
  const stepAmountsById = new Map<string, number>()
  // T-131: catalogue fields whose absence means quantity zero (for derived formulas)
  const zeroDefaultFields = new Set(
    (rules.workSteps || [])
      .filter((ws) => ws.quantitySource?.missingMeansZero && ws.quantitySource.fieldId)
      .map((ws) => ws.quantitySource!.fieldId!)
  )
  // T-204: an optional number question left empty counts as 0, never 1, in a line's quantity and in
  // a formula. The rule is the shared one (pricing-links.ts); it needs the form's questions, so it
  // applies wherever the caller passes them (the quote pipeline always does).
  // A question a line marks "empty means none" is a plain 0. One that is only optional is 0 too, and
  // is also reported (`unansweredOptional`), so the pipeline can still ask the customer for it.
  const askableZeroFields = new Set<string>()
  for (const fieldId of optionalNumberQuestions(serviceContext?.fields as LinkField[] | undefined, rules.workSteps)) {
    if (!zeroDefaultFields.has(fieldId)) askableZeroFields.add(fieldId)
    zeroDefaultFields.add(fieldId)
  }
  const unansweredOptional: NonNullable<PricingResult['unansweredOptional']> = []
  if (rules.workSteps && rules.workSteps.length > 0) {
    const signalsArray = structuredSignals?.signals

    for (const step of rules.workSteps) {
      if (step.costType === 'percent') {
        percentSteps.push(step)
        continue
      }
      const { trigger, signalValue } = shouldTriggerWorkStep(step, signalsArray, signals, answers)

      console.log(`[Pricing] Work step "${step.name}": optional=${step.optional}, triggerSignal=${step.triggerSignal}, trigger=${trigger}, signalValue=${signalValue}`)

      if (!trigger) {
        console.log(`[Pricing] Skipping work step "${step.name}" - trigger not satisfied`)
        continue
      }

      const stepResult = calculateWorkStepCost(step, signalsArray, signals, answers, zeroDefaultFields, askableZeroFields)
      // T-157: the line amount, rounded where the line is created
      stepResult.cost = roundMoney(stepResult.cost)
      if (stepResult.unansweredField && !unansweredOptional.some((u) => u.stepId === step.id)) {
        unansweredOptional.push({ stepId: step.id, stepName: step.name, fieldId: stepResult.unansweredField })
      }

      // ISSUE-3 FIX: Skip zero-cost line items (e.g., "0 sockets × £25 = £0")
      // This prevents unprofessional-looking quotes with $0 line items
      if (stepResult.cost === 0) {
        console.log(`[Pricing] Skipping work step "${step.name}" - zero cost`)
        continue
      }

      // Add trigger signal to signalsUsed if different
      if (step.triggerSignal && signalValue !== undefined && !stepResult.signalsUsed.find(s => s.key === step.triggerSignal)) {
        stepResult.signalsUsed.unshift({ key: step.triggerSignal, value: signalValue })
      }

      addLine(stepResult.cost)
      workStepsTotal += stepResult.cost

      // Build descriptive label showing unit math for per_unit/per_hour steps
      let stepLabel = step.name
      if (stepResult.quantity !== undefined && stepResult.quantity > 1 && stepResult.unitLabel) {
        const symbol = getCurrencySymbol(currency).trim()
        // T-185: "$375 × 2 rooms", written by the one shared function that also reads it back
        stepLabel = quantityLineLabel(step.name, `${symbol}${step.defaultCost}`, stepResult.quantity, stepResult.unitLabel)
      }

      traceSteps.push({
        type: 'work_step',
        id: step.id,
        description: stepLabel,
        signalsUsed: stepResult.signalsUsed,
        calculation: stepResult.calculation,
        amount: stepResult.cost,
        runningTotal,
        quantitySource: stepResult.quantitySource,
        quantityTrusted: stepResult.quantityTrusted,
      })

      // Track priced amount by step id so percent steps can reference it
      stepAmountsById.set(step.id, stepResult.cost)

      // Add note if using legacy fallback (no explicit quantitySource)
      // T-146: notes reach the customer, so no configuration advice and no
      // confidence language; the trace keeps quantitySource for the business
      if (stepResult.quantitySource === 'legacy_fallback') {
        console.log(`[Pricing] "${step.name}" uses legacy quantity estimation (no explicit quantity source configured)`)
      } else if (stepResult.quantitySource === 'ai_signal' && !stepResult.quantityTrusted) {
        notes.push(`"${step.name}" quantity estimated from your photos and details`)
      }
    }

    // T-125: percent steps — defaultCost is the percentage; percentOf names
    // the step ids it applies to, or 'subtotal' for the running total so far.
    for (const step of percentSteps) {
      const { trigger } = shouldTriggerWorkStep(step, signalsArray, signals, answers)
      if (!trigger) {
        console.log(`[Pricing] Skipping percent step "${step.name}" - trigger not satisfied`)
        continue
      }
      let base: number
      let baseDescription: string
      if (Array.isArray(step.percentOf)) {
        base = step.percentOf.reduce((sum, id) => sum + (stepAmountsById.get(id) ?? 0), 0)
        baseDescription = step.percentOf.join(' + ')
      } else {
        base = runningTotal
        baseDescription = 'subtotal'
      }
      const amount = roundMoney(base * (step.defaultCost / 100))
      if (amount === 0) {
        console.log(`[Pricing] Skipping percent step "${step.name}" - zero amount`)
        continue
      }
      addLine(amount)
      workStepsTotal += amount
      stepAmountsById.set(step.id, amount)
      traceSteps.push({
        type: 'work_step',
        id: step.id,
        description: step.name,
        signalsUsed: [],
        calculation: `${step.defaultCost}% of ${baseDescription} (${Math.round(base * 100) / 100}) = ${amount}`,
        amount,
        runningTotal,
        quantitySource: 'derived',
        quantityTrusted: true,
      })
    }
  }

  // 3. Inventory items (for rental/event businesses)
  if (jobData?.matchedItems && jobData.matchedItems.length > 0) {
    for (const item of jobData.matchedItems) {
      const lineAmount = roundMoney(item.quantity * item.pricePerUnit)
      addLine(lineAmount)
      inventoryTotal += lineAmount

      traceSteps.push({
        type: 'inventory',
        id: item.catalogId,
        description: `${item.quantity} × ${item.catalogName}`,
        signalsUsed: [
          { key: 'detected_item', value: item.itemType },
          { key: 'quantity', value: item.quantity }
        ],
        calculation: `${item.quantity} × ${item.pricePerUnit} = ${lineAmount}`,
        amount: lineAmount,
        runningTotal,
      })
    }

    if (jobData.matchedItems.some((item) => item.confidence < 0.8)) {
      notes.push('Some item quantities are estimated from photos')
    }
  }

  // 4. Measurement model (per-unit pricing)
  const measurementModel = rules.measurementModel
  if (measurementModel?.type === 'per_unit' && measurementModel.pricePerUnit > 0) {
    let quantity: number | undefined
    let quantitySource: string | undefined

    // T-224 (AD-002): the quantity the customer typed in the form's own quantity question wins
    // over a number the AI read in their note. Before, the AI's reading of the note came first,
    // so "3" in the form and "the 5 windows at the back too" in the note was priced as 5.
    if (jobData?.quantity && jobData.quantity > 0) {
      quantity = jobData.quantity
      quantitySource = 'form'
    } else if (signals.customerStatedQuantity && signals.customerStatedQuantity > 0) {
      quantity = signals.customerStatedQuantity
      quantitySource = 'customer_notes'
    } else if (signals.dimensions?.value) {
      quantity = signals.dimensions.value
      quantitySource = 'ai'
    }

    // Said only when the note's count is the one that was used
    if (quantitySource === 'customer_notes' && signals.customerStatedQuantity && signals.dimensions?.value) {
      if (signals.customerStatedQuantity !== signals.dimensions.value) {
        notes.push(`Customer mentioned ${signals.customerStatedQuantity} items, photos show ${signals.dimensions.value} - using customer's count`)
      }
    }

    if (quantity) {
      const unitAmount = roundMoney(quantity * measurementModel.pricePerUnit)
      addLine(unitAmount)
      measurementTotal += unitAmount

      const unitLabel = measurementModel.unitLabel || getDefaultUnitLabel(measurementModel.unit)

      traceSteps.push({
        type: 'measurement',
        description: `${unitLabel} pricing`,
        signalsUsed: [
          { key: 'quantity', value: quantity },
          { key: 'source', value: quantitySource || 'unknown' }
        ],
        calculation: `${quantity} ${unitLabel} × ${measurementModel.pricePerUnit} = ${unitAmount}`,
        amount: unitAmount,
        runningTotal,
      })

      if (quantitySource === 'ai' && signals.dimensions?.isEstimate) {
        notes.push('Quantity is estimated from photos')
      }
    } else {
      notes.push('Per-unit pricing requires quantity - using base fee only')
    }
  }

  // 5. Addons
  const recommendedAddons: RecommendedAddon[] = []
  const searchableText = buildSearchableText(addonContext)

  for (const addon of rules.addons) {
    const addonMatch = shouldApplyAddon(addon, signals, answers, searchableText, aiDetectedAddonIds, aiAddonDetectionRan)
    if (addonMatch.apply) {
      const addonAmount = roundMoney(addon.price)
      addLine(addonAmount)
      addonsTotal += addonAmount

      traceSteps.push({
        type: 'addon',
        id: addon.id,
        description: addon.label,
        signalsUsed: addonMatch.source === 'keyword'
          ? [{ key: 'matched_keyword', value: addonMatch.reason || '' }]
          : addonMatch.source === 'image_signal'
            ? [{ key: 'detected_condition', value: addonMatch.reason || '' }]
            : [],
        calculation: `Addon: ${addon.price}`,
        amount: addonAmount,
        runningTotal,
      })

      if (addonMatch.autoRecommended) {
        recommendedAddons.push({
          id: addon.id,
          label: addon.label,
          price: addon.price,
          reason: addonMatch.reason || 'Recommended based on project details',
          source: addonMatch.source || 'keyword',
        })
      }
    }
  }

  // 6. Multipliers
  for (const mult of rules.multipliers) {
    if (shouldApplyMultiplier(mult, answers, runningTotal)) {
      // T-224: what this adjustment multiplies is the price so far (adjustments apply one after
      // another, each shown to the business as "×N"). The trace used to print the price before
      // ANY adjustment here, so a second adjustment's sum did not add up ("1000 × 1.1 = 1320").
      const beforeThisAdjustment = runningTotal
      // The adjustment is a line of its own: round it, then add the rounded line
      const adjustmentAmount = roundMoney(runningTotal * (mult.multiplier - 1))
      if (adjustmentAmount !== 0) {
        // T-183: named from the business's own labels (its rule's, or its question's and option's), never from the answer text
        const label = adjustmentLineLabel(mult, serviceContext?.fields ?? [])
        const conditionKey = mult.when.subject === 'subtotal' ? 'subtotal' : mult.when.fieldId || 'condition'
        addLine(adjustmentAmount)
        multiplierAdjustment += adjustmentAmount

        traceSteps.push({
          type: 'multiplier',
          id: conditionKey,
          description: label,
          signalsUsed: [{ key: conditionKey, value: mult.when.equals ?? mult.when.value ?? '' }],
          calculation: `${beforeThisAdjustment} × ${mult.multiplier} = ${runningTotal}`,
          amount: adjustmentAmount,
          runningTotal,
        })
      }
    }
  }

  // Note: Automatic complexity multiplier was removed.
  // If a business wants complexity-based pricing, they can configure it as a multiplier rule with trigger conditions.

  // Note: Automatic access difficulty multiplier was removed.
  // Businesses can configure access-based pricing as work steps with trigger conditions if needed.

  // 7. Minimum charge: a floor, not an item (T-165). It applies only when the
  // job's own lines total less than it. The lines stay as they are; the
  // difference is one entry, marked as the minimum, so the lines and that
  // entry still add up to the subtotal. Renderers show it as a note
  // (shared/minimum-charge.ts), never as a line, so it is not put among the
  // quote's notes as well.
  let subtotal = runningTotal
  const topUp = minimumTopUp(subtotal, rules.minimumCharge)
  if (topUp > 0) {
    minimumApplied = true
    const minimumCharge = roundMoney(rules.minimumCharge)
    traceSteps.push({
      type: 'minimum',
      description: MINIMUM_ENTRY_LABEL,
      signalsUsed: [],
      calculation: `Subtotal ${subtotal} < minimum ${rules.minimumCharge}`,
      amount: topUp,
      runningTotal: minimumCharge,
    })

    subtotal = minimumCharge
    runningTotal = minimumCharge
  }

  // 7b. T-224: a price is never below zero. A credit line (T-131), or any other line that takes
  // money off, can come to more than everything else; with no minimum charge to bring it back
  // up, the subtotal, the tax and the total all went negative. Now the lines stay exactly as the
  // business configured them, and the amount that could not be taken off is one entry of its
  // own, so the lines still add up to the subtotal (the T-157 rule), which is 0. The result says
  // so (`creditsOverPrice`), and the pipeline holds the quote for the business.
  let creditsOverPrice: PricingResult['creditsOverPrice']
  if (subtotal < 0) {
    const notTakenOff = roundMoney(-subtotal)
    creditsOverPrice = { by: notTakenOff }
    workStepsTotal += notTakenOff
    traceSteps.push({
      type: 'work_step',
      id: CREDIT_LIMIT_STEP_ID,
      description: CREDIT_LIMIT_LABEL,
      signalsUsed: [],
      calculation: `The lines total ${subtotal}; a price is never below 0, so ${notTakenOff} is not taken off`,
      amount: notTakenOff,
      runningTotal: 0,
    })
    subtotal = 0
    runningTotal = 0
  }

  // 8. Tax
  // T-224: the rate without floating-point dust (0.07 × 100 arrives as 7.000000000000001 and was
  // stored and shown like that), and the amount to the penny with a half rounded up, by the one
  // shared function (packages/shared/src/tax.ts). `Math.round(x * 100) / 100` gave 1.03 for 10%
  // of 10.35. Never below zero.
  const taxRate = cleanTaxPercent(taxConfig.rate)
  let taxAmount = 0
  if (taxConfig.enabled && taxRate > 0) {
    taxAmount = taxAmountOn(subtotal, taxRate)

    traceSteps.push({
      type: 'tax',
      description: taxConfig.label || 'Tax',
      signalsUsed: [],
      calculation: `${subtotal} × ${taxRate}% = ${taxAmount}`,
      amount: taxAmount,
      runningTotal: roundMoney(subtotal + taxAmount),
    })
  }

  // 9. Final total
  const total = roundMoney(subtotal + taxAmount)

  // 10. Confidence and range
  // FIX-1: Use structuredSignals.overallConfidence when available
  // This reflects accurate confidence after form signals are merged (1.0 for form data)
  // Legacy signals.confidence defaults to 0.5 when no images, which incorrectly triggers range mode
  const confidence = structuredSignals?.overallConfidence ?? signals.confidence
  let range: PricingResult['range'] | undefined

  if (confidence < 0.7) {
    const variancePercent = confidence < 0.4 ? 0.3 : 0.15
    range = {
      low: Math.round(total * (1 - variancePercent) * 100) / 100,
      high: Math.round(total * (1 + variancePercent) * 100) / 100,
    }
    notes.push('Price shown as range due to limited information')
  }

  // 11. Site visit recommendation
  const shouldRecommendSiteVisit = evaluateSiteVisitRules(rules.siteVisitRules, signals, total)
  if (shouldRecommendSiteVisit || signals.siteVisitRecommended) {
    // T-225: the reason is the model's own sentence. One that carries a web address, a price or a
    // give-away is not shown to the customer; the plain recommendation is (pricing/model-notes.ts).
    notes.push(customerSafeModelNote(signals.siteVisitReason) || 'Site visit recommended for accurate quote')
  }

  // Add warnings from signals (T-225: never one that carries a web address, a price or a give-away)
  for (const warning of signals.warnings) {
    const note = customerSafeModelNote(warning)
    if (note) notes.push(note)
    else console.log('[Pricing] A warning from the photo reading was left out of the notes (it is not one a customer should read)')
  }

  // Build breakdown from trace steps (for backwards compatibility)
  const breakdown: PricingResult['breakdown'] = traceSteps
    .filter(step => step.type !== 'tax')
    .map(step => {
      const addon = recommendedAddons.find(a => a.id === step.id)
      return {
        label: step.description,
        amount: step.amount,
        autoRecommended: addon ? true : undefined,
        recommendationReason: addon?.reason,
        // T-165: the minimum top-up is marked, and carries the minimum it tops up to
        ...(step.type === 'minimum' ? { kind: MINIMUM_ENTRY_KIND, minimumCharge: roundMoney(rules.minimumCharge) } : {}),
      }
    })

  // Build the result
  const result: PricingResult = {
    currency,
    subtotal,
    taxLabel: taxConfig.enabled ? taxConfig.label : undefined,
    taxRate: taxConfig.enabled && taxConfig.rate !== undefined ? taxRate : undefined,
    taxAmount,
    total,
    breakdown,
    confidence,
    range,
    notes,
    recommendedAddons: recommendedAddons.length > 0 ? recommendedAddons : undefined,
    ...(unansweredOptional.length > 0 && { unansweredOptional }),
    ...(creditsOverPrice && { creditsOverPrice }),
  }

  // ISSUE-2 FIX: Detect form fields that were provided but not used in pricing
  // This helps identify service configuration issues (e.g., bathroom_size provided but no per-sqft work steps)
  if (rules.workSteps && rules.workSteps.length > 0) {
    const usedFormFields = new Set(
      rules.workSteps
        .filter(s => s.quantitySource?.type === 'form_field' && s.quantitySource.fieldId)
        .map(s => s.quantitySource!.fieldId!)
    )

    // Also track fields used in multipliers (subtotal-conditioned ones have none)
    for (const mult of rules.multipliers) {
      if (mult.when.fieldId) usedFormFields.add(mult.when.fieldId)
    }

    // Find numeric form fields that were provided but not used
    const unusedNumericFields = answers.filter(a => {
      // Only check numeric fields
      const value = typeof a.value === 'number' ? a.value :
        (typeof a.value === 'string' ? coerceToNumber(a.value) : null)

      if (value === null || value <= 0) return false

      // Skip internal fields
      if (a.fieldId.startsWith('_')) return false

      // Check if field is used
      return !usedFormFields.has(a.fieldId)
    })

    if (unusedNumericFields.length > 0) {
      const unusedFieldList = unusedNumericFields.map(f => `${f.fieldId}=${f.value}`).join(', ')
      console.warn(`[Pricing] Numeric form fields provided but unused in pricing: ${unusedFieldList}`)
      // Note: We log but don't add to customer-facing notes as this is a configuration issue for business owners
    }
  }

  // Build the trace
  const trace: PricingTrace = {
    calculatedAt: new Date().toISOString(),
    configVersion: configVersion || 'v1',
    trace: traceSteps,
    summary: {
      baseFee: rules.baseFee,
      workStepsTotal: Math.round(workStepsTotal * 100) / 100,
      addonsTotal: Math.round(addonsTotal * 100) / 100,
      inventoryTotal: inventoryTotal > 0 ? Math.round(inventoryTotal * 100) / 100 : undefined,
      measurementTotal: measurementTotal > 0 ? Math.round(measurementTotal * 100) / 100 : undefined,
      multiplierAdjustment: Math.round(multiplierAdjustment * 100) / 100,
      minimumApplied,
      taxAmount,
      total,
    },
  }

  return { result, trace }
}

/**
 * Cross-service pricing result (internal)
 */
export interface CrossServicePricingResult {
  baseFee: number
  estimatedTotal: number
  breakdown: string[]
  isEstimate: boolean
  note: string
}

/**
 * Calculate pricing for a cross-service using AI-extracted signals
 */
export function calculateCrossServicePricing(
  rules: PricingRules,
  crossServiceEstimate: CrossServiceEstimate,
  taxConfig: TaxConfig,
  currency: string
): CrossServicePricingResult {
  let subtotal = rules.baseFee
  const breakdown: string[] = []

  // Add base fee to breakdown
  if (rules.baseFee > 0) {
    breakdown.push(`Base fee: ${formatCurrency(rules.baseFee, currency)}`)
  }

  // Apply per-unit pricing if we have quantity estimate and measurement model is configured
  const measurementModel = rules.measurementModel
  if (
    crossServiceEstimate.estimatedQuantity &&
    crossServiceEstimate.estimatedQuantity > 0 &&
    measurementModel?.type === 'per_unit' &&
    measurementModel.pricePerUnit > 0
  ) {
    const unitAmount = crossServiceEstimate.estimatedQuantity * measurementModel.pricePerUnit
    subtotal += unitAmount

    const unitLabel = measurementModel.unitLabel || getDefaultUnitLabel(measurementModel.unit)
    breakdown.push(
      `${crossServiceEstimate.estimatedQuantity} ${unitLabel} × ${formatCurrency(measurementModel.pricePerUnit, currency)}`
    )
  }

  // The minimum charge is a floor (T-165), as on the main path: the lines
  // stay, and the note says the minimum was applied. Nothing when the lines
  // total the minimum or more.
  if (minimumTopUp(subtotal, rules.minimumCharge) > 0) {
    subtotal = rules.minimumCharge
    breakdown.push(minimumChargeNote(formatCurrency(rules.minimumCharge, currency)))
  }

  // Round subtotal
  subtotal = Math.round(subtotal * 100) / 100

  // Calculate tax (ISSUE-8 FIX: proper rounding)
  let taxAmount = 0
  if (taxConfig.enabled && taxConfig.rate) {
    const rawTax = subtotal * (taxConfig.rate / 100)
    taxAmount = Math.round(rawTax * 100) / 100
    if (taxAmount > 0) {
      breakdown.push(`${taxConfig.label || 'Tax'} (${taxConfig.rate}%): ${formatCurrency(taxAmount, currency)}`)
    }
  }

  // Calculate total
  const total = Math.round((subtotal + taxAmount) * 100) / 100

  // Determine if this is an estimate (low confidence)
  const isEstimate = crossServiceEstimate.confidence < 0.8

  // Build contextual note
  const note = isEstimate
    ? 'Estimate based on your description. Final price confirmed after assessment.'
    : 'Based on details provided.'

  return {
    baseFee: rules.baseFee,
    estimatedTotal: total,
    breakdown,
    isEstimate,
    note,
  }
}
