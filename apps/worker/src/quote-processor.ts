/**
 * Quote Processor
 *
 * Orchestrates the quote generation pipeline:
 * 1. Load quote and related data
 * 2. Fetch images from R2
 * 3. Extract signals using Gemini
 * 4. Calculate pricing using rules engine
 * 5. Generate wording using Gemini
 * 6. Update quote record
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import {
  extractSignals,
  extractStructuredSignals,
  getSignalsWithoutImages,
  getSignalsWithoutImagesV2,
  getSignalsWithoutImagesPhotoOptional,
  getSignalsWithoutImagesV2PhotoOptional,
  generateWording,
  generateWordingFallback,
  detectAddonsFromDescription,
  extractInventoryItems,
  matchItemsToCatalog,
  prefillSectionAnswers,
  detectServicesFromDescription,
  autoGeneratePromptContext,
  generateSignalRecommendations,
  findUnusedSignals,
  validateQuote,
  determineValidationOutcome,
  getDefaultValidationSettings,
} from './ai'
import type {
  ExtractedSignals,
  QuoteContent,
  AddonForMatching,
  InventoryDetectionContext,
  ServiceForMatching,
  SignalExtractionContext,
  CustomerRequestContext,
  ServiceConfigForValidation,
  GeneratedQuoteForValidation,
} from './ai'
import type { MatchedItem, ExtractedSignalsV2, PricingTrace, ExpectedSignalConfig, LowConfidenceMode, SignalRecommendation, WorkStepConfig, ValidationSettings, ValidationResult, ValidationOutcome, ServiceDraftConfig } from '@qolumns/shared'
import { classify as triageClassify, queryPreviousQuoteCount } from './agents/triage'
import { initializeFusionFromStructuredSignals } from './agents/signal-fusion'
import { evaluateQualityGate } from './agents/quality-gate'
import type { TriageDecision, TriageInput, FusedSignals } from './agents/types'
import type { QualityGateResult, ClarificationQuestion } from '@qolumns/shared'
import { AiUsageMeter, CHECKER_SETTINGS_VERSION, approvalDetail, serviceSuggestionOf, suggestedServiceReason, alsoAskedOf, MAX_ADDED_SECTIONS, sectionPriceWaits } from '@qolumns/shared'
import type { AlsoAsked } from '@qolumns/shared'
import { priceSection, withoutMentionsOf, namedWithoutACard } from './section-pricing'
import { declinedOrOnlyAsked, coveredByMainService, sentenceAround } from './ai/service-detection'
import type { MainServiceContext } from './ai/service-detection'
import type { WordingContext } from './ai/wording'
import { withAiTimeout, aiCallTimeoutMs } from './ai/timeouts'
import { createAiClient } from './ai/factory'
import { AiBusyLog } from './ai/busy'
import { PhotoReadLog, failureKind } from './ai/photo-read'
import { aiStandInOn } from './ai/client'
import { photosUnreadReason, pricedStepsOf, criticalFindings, criticalHoldReason, formFieldsOfService, type FormFieldsRow, type MatchField } from '@qolumns/shared'
import { priceHold, missingSizeHoldReason, missingQuantityHoldReason, implausibleAnswerHoldReason, type ImplausibleAnswer } from './price-hold'
import type { BusyState } from './queue-consumer'
import type { AiClient } from './ai/client'
import type { QuantityProvenance } from '@qolumns/shared'
import type { QuestionField } from './agents/question-choices'
import { formatMoney, taxRatePercent, visionCopyReads, visionPhotoBytesOk, visionPhotoKey, computeEnvelope, enforceEnvelope, computeEstimateGrade, capFlatRateGrade, priceDependsOnJobFacts, isQuestionWorthAsking, extractFormulaIdentifiers, resolveRegionContext, resolveReferenceObjects, regionPromptBlock, matchPossibleValue, parseRoomScan, scanAnswers, scanEvidence, summarizeRoomScan, mergeScanAnswers, ROOM_SCAN_FIELD, type ScanMeasure, decideReviewHold, reviewModeOf, customerEstimateRange, isMadeByBusiness, repairCustomerWording, businessPhrasesFrom } from '@qolumns/shared'
import { measureQuantities, decideAdjudication, adjudicateMeasurements, seniorReviewOn, computeCalibrationFactor, CONFIRMED_EXAMPLE_SOURCES, DEFAULT_ADJUDICATION_VALUE_THRESHOLD, DEFAULT_ADJUDICATION_TIMEOUT_MS, type CalibrationUsed, type AdjudicationItem, type MeasuredQuantity } from './ai/measurement'
import { formatScopeAnswers } from './ai/scope-answers'
import { fieldOptions, snapToOption, answersOutsideOptions, type OptionField } from './answer-options'
import { identificationTargets, identifyFromLabels, applyIdentifications, weakenUnreadGuesses, pricingReferencedKeys, checkIdentifications, identificationProvenance, identificationQuestion, DEFAULT_IDENTIFICATION_TIMEOUT_MS, type IdentificationOutcome } from './ai/identification'
import { buildTakeoff, buildReference, withLineSources } from './takeoff'
import { calculatePricingWithTrace, getDefaultPricingRules, findLookalikeUnconditionedSteps, creditsOverPriceReason, pricedAtPlaceholder } from './pricing'
import type { PricingRules, PricingResult } from './pricing'
import type { CrossServicePricing } from '@qolumns/shared'
import { createSentenceRewriter } from './ai/wording-repair'
import { sendQuoteEmails, sendReviewRequestEmail, sendEstimateShownEmail, isEmailConfigured } from './email'
import { customerEmailBrand } from './customer-email-brand'
import { issueApprovalLink } from './approval-link'
import { loadBusinessEmail } from './business-email'
import { notifyPhones } from './push'
import { incrementUsageCounter } from './usage'

/** T-153: photos a demo request reads at most (matches DEMO_MAX_PHOTOS in shared) */
const DEMO_PHOTO_CAP = 1
import type { Env } from './index'
import { StageTimer } from './stage-timer'
import { humanStatedQuantityKeys } from './quantity-sources'
import { readRepriceInputs, withRepriceSnapshot } from './reprice-snapshot'
import { VISION_CHECKPOINT_VERSION, clearVisionCheckpoint, readVisionCheckpoint, saveVisionCheckpoint, visionFingerprint } from './vision-checkpoint'

/**
 * Cross-service recommendation
 */
interface CrossServiceRecommendation {
  serviceId: string
  serviceName: string
  reason: string
  matchedKeyword: string
  /** T-179: the customer's own words asking for it */
  words: string
}

/** T-179: what the first pass found the customer also asked for */
interface AlsoAskedDetection {
  services: CrossServiceRecommendation[]
  notOffered: Array<{ words: string }>
}

/**
 * Quote data from database
 */
interface WidgetField {
  fieldId: string
  type: string
  label: string
  required: boolean
  options?: Array<{ value: string; label: string }>
  /** Explicit mapping to a signal key for pricing */
  mapsToSignal?: string
  /** Whether this field is critical for accurate pricing */
  criticalForPricing?: boolean
}

type SignalTypeSource = 'expected_signals' | 'widget_field' | 'draft_config' | 'inference' | 'default'

interface ResolvedSignalType {
  type: 'string' | 'number' | 'boolean' | 'enum'
  source: SignalTypeSource
}

export interface QuoteData {
  quote: {
    id: string
    tenant_id: string
    quote_request_id: string
    service_id: string
    document_type: string
    customer_json: {
      name: string
      email: string
      phone?: string
    }
    /** Clarification round tracking (T-108) — previously not projected, so the
     * gate's loop cap and answer merging never saw these fields */
    clarification_count?: number
    clarification_questions_json?: Array<{ id: string; targetSignalKey: string }> | null
    clarification_answers_json?: Array<{ questionId: string; answer: string }> | null
    /** T-150: owner's test request from setup — not counted toward usage */
    is_test?: boolean
    /** T-153: a visitor's request to the public demo — no emails, no usage, cheap models only */
    is_demo?: boolean
    /** First-pass signals (+ reprice snapshot) and provisional content */
    signals_json?: unknown
    content_json?: unknown
    /** T-224 (A8): what the photo stage of an earlier run of this job produced (vision-checkpoint.ts) */
    vision_stage_json?: unknown
  }
  quoteRequest: {
    id: string
    customer_name: string
    /** T-151: null when the business requires a phone number instead */
    customer_email: string | null
    customer_phone?: string
    job_address?: string
    job_postcode?: string
    job_quantity?: number
    job_answers: Array<{ fieldId: string; value: string | number | boolean | string[] }>
    asset_ids?: string[]
    /** Where the request came from ({ type: 'widget' | 'app' | … }) */
    source_json?: { type?: string } | null
  }
  tenant: {
    id: string
    name: string
    /** T-133: region code (null only on pre-migration rows → legacy GB) */
    region?: string | null
    /** T-133: unit-system override */
    unit_system?: string | null
    currency: string
    tax_enabled: boolean
    tax_label?: string
    tax_rate?: number
    branding_json?: {
      primaryColor?: string
    }
  }
  service: {
    id: string
    name: string
    description?: string
    scope_includes?: string[]
    scope_excludes?: string[]
    default_assumptions?: string[]
    media_config?: {
      minPhotos: number
      maxPhotos: number
      photoGuidance: string | null
    }
    prompt_context?: string | null
    /** Expected signals for structured extraction */
    expected_signals?: ExpectedSignalConfig[]
    /** Work steps for pricing (also passed to pricing rules) */
    work_steps?: PricingRules['workSteps']
    /** How to handle low confidence estimates */
    low_confidence_mode?: 'show_range' | 'require_review' | 'request_more_info' | 'recommend_site_visit'
    /** Confidence threshold for triggering fallback (0-1) */
    confidence_threshold?: number
    /** High value threshold for triggering fallback */
    high_value_threshold?: number | null
    /** T-146: send without business review (default false) */
    auto_send?: boolean
    /** T-147: hide the estimate until the business approves (default false = show, then confirm) */
    hold_until_approved?: boolean
    /** AI-generated draft configuration with suggestedFields containing mapsToSignal */
    draft_config?: ServiceDraftConfig | null
    /** T-133: service is not subject to sales tax / VAT */
    tax_exempt?: boolean
  }
  /** Other services from this tenant (for cross-service detection) */
  otherServices?: Array<{
    id: string
    name: string
    description?: string
    detection_keywords?: string[]
    scope_includes?: string[] | null
    scope_excludes?: string[] | null
    /** T-180 follow-up: the labels of its options and add-ons (from its pricing rules) */
    addons?: string[] | null
  }>
  businessOwnerEmail?: string
  pricingRules?: PricingRules
  widgetFields?: WidgetField[]
  assets: Array<{
    id: string
    type: string
    content_type: string
    r2_key: string
  }>
}

/**
 * Quote processing result
 */
/**
 * T-179: what the pipeline returns in section mode — another of the business's
 * services priced for this quote from answers alone (no AI, no photos, nothing
 * written). `section-pricing.ts` turns it into a section or a list of questions.
 */
export interface SectionRun {
  service: QuoteData['service']
  widgetFields: WidgetField[]
  rules: PricingRules
  answers: Array<{ fieldId: string; value: string | number | boolean | string[] }>
  pricing: PricingResult
  pricingTrace: PricingTrace
  /** Quantities the service prices by that have no usable value (it would have measured them from photos) */
  missingQuantitySignals: Array<{ signalKey: string; stepName: string }>
}

export interface ProcessingResult {
  success: boolean
  error?: string
  /** T-179: set in section mode instead of everything below */
  sectionRun?: SectionRun
  /** `repriceOnly` was requested but the quote has no reprice snapshot */
  notRepriceable?: boolean
  signals?: ExtractedSignals
  structuredSignals?: ExtractedSignalsV2
  pricing?: PricingResult
  pricingTrace?: PricingTrace
  content?: QuoteContent
}

/**
 * Fallback evaluation result
 */
interface FallbackResult {
  /** Whether fallback mode was triggered */
  triggered: boolean
  /** The fallback mode that was applied */
  mode?: LowConfidenceMode
  /** Reason for triggering fallback */
  reason?: string
  /** Signals with low confidence */
  lowConfidenceSignals?: string[]
  /** Recommended status override */
  statusOverride?: 'pending_review' | 'sent'
  /** Additional notes to add to pricing */
  additionalNotes?: string[]
}

/**
 * Get set of signal keys that are actually used by work steps
 * FIX-4: Only signals referenced by work steps should trigger fallback
 */
function getUsedSignalKeys(workSteps: WorkStepConfig[] | undefined): Set<string> {
  const usedKeys = new Set<string>()

  if (!workSteps) return usedKeys

  for (const step of workSteps) {
    // Check triggerSignal
    if (step.triggerSignal) {
      usedKeys.add(step.triggerSignal)
    }
    // Check quantitySource.signalKey
    if (step.quantitySource?.type === 'ai_signal' && step.quantitySource.signalKey) {
      usedKeys.add(step.quantitySource.signalKey)
    }
  }

  // Also include common signals that affect pricing globally
  usedKeys.add('condition_rating')
  usedKeys.add('complexity_level')
  usedKeys.add('access_difficulty')

  return usedKeys
}

/**
 * Evaluate whether fallback mode should be triggered
 */
function evaluateFallback(
  service: QuoteData['service'],
  signals: ExtractedSignals | null,
  structuredSignals: ExtractedSignalsV2 | null,
  totalAmount: number
): FallbackResult {
  const mode = service.low_confidence_mode || 'show_range'
  const confidenceThreshold = service.confidence_threshold || 0.7
  const highValueThreshold = service.high_value_threshold

  // FIX-4: Get signals actually used by work steps
  const usedSignalKeys = getUsedSignalKeys(service.work_steps)

  const lowConfidenceSignals: string[] = []
  let overallConfidence = 1.0

  // Check structured signals for low confidence
  if (structuredSignals) {
    overallConfidence = structuredSignals.overallConfidence
    for (const signal of structuredSignals.signals) {
      if (signal.confidence < confidenceThreshold) {
        // FIX-4: Only include if signal is actually used by a work step
        if (usedSignalKeys.has(signal.key)) {
          lowConfidenceSignals.push(signal.key)
        } else {
          console.log(`[Processor] Ignoring low-confidence signal "${signal.key}" - not used by any work step`)
        }
      }
    }
    // Also include any marked as low confidence (if used)
    if (structuredSignals.lowConfidenceSignals) {
      for (const key of structuredSignals.lowConfidenceSignals) {
        // FIX-4: Only include if signal is actually used
        if (usedSignalKeys.has(key) && !lowConfidenceSignals.includes(key)) {
          lowConfidenceSignals.push(key)
        }
      }
    }
  } else if (signals) {
    // Use legacy confidence
    overallConfidence = signals.confidence || 0.5
  }

  // Determine if fallback should trigger
  const lowConfidenceTrigger = overallConfidence < confidenceThreshold || lowConfidenceSignals.length > 0
  const highValueTrigger = highValueThreshold ? totalAmount > highValueThreshold : false
  const triggered = lowConfidenceTrigger || highValueTrigger

  if (!triggered) {
    return { triggered: false }
  }

  // Determine reason
  let reason = ''
  if (lowConfidenceTrigger && highValueTrigger) {
    reason = `Low confidence signals (${lowConfidenceSignals.join(', ') || 'overall'}) and high value ($${totalAmount})`
  } else if (lowConfidenceTrigger) {
    reason = lowConfidenceSignals.length > 0
      ? `Low confidence for: ${lowConfidenceSignals.join(', ')}`
      : `Overall confidence (${(overallConfidence * 100).toFixed(0)}%) below threshold`
  } else {
    reason = `Estimate exceeds $${highValueThreshold} threshold`
  }

  // Apply fallback mode behavior
  const additionalNotes: string[] = []
  let statusOverride: 'pending_review' | 'sent' | undefined

  switch (mode) {
    case 'require_review':
      // Set to pending_review status - business owner must approve
      statusOverride = 'pending_review'
      // (T-146: no customer note — the review state is shown by the page itself)
      break

    case 'recommend_site_visit':
      // Send but strongly recommend site visit
      statusOverride = 'sent'
      additionalNotes.push(
        'We recommend a site visit for a more accurate assessment.',
        'This estimate is based on limited information and actual costs may vary.'
      )
      break

    case 'request_more_info':
      // For now, treat as recommend_site_visit (actual implementation would need UI support)
      statusOverride = 'sent'
      additionalNotes.push(
        'Additional information may be needed for a precise quote.',
        'Please contact us to discuss your specific requirements.'
      )
      break

    case 'show_range':
    default:
      // Note: Price range feature not yet implemented, so only show confirmation note
      statusOverride = 'sent'
      if (lowConfidenceSignals.length > 0) {
        additionalNotes.push(
          'Final price will be confirmed upon assessment.'
        )
      }
      break
  }

  console.log(`[Processor] Fallback triggered: ${mode} - ${reason}`)

  return {
    triggered: true,
    mode,
    reason,
    lowConfidenceSignals: lowConfidenceSignals.length > 0 ? lowConfidenceSignals : undefined,
    statusOverride,
    additionalNotes: additionalNotes.length > 0 ? additionalNotes : undefined,
  }
}

/**
 * Process a quote - main entry point
 */
export async function processQuote(
  quoteId: string,
  _quoteRequestId: string, // Used for logging/tracking, actual data loaded from DB
  supabase: SupabaseClient,
  env: Env,
  quoteToken?: string, // Plain text token for email links
  options: {
    queueWaitMs?: number
    /** T-203: what earlier runs of this job met with busy models (the queue consumer reads it off the quote) */
    busyBefore?: BusyState
    /** Only run the deterministic reprice; return `notRepriceable` instead of the full pipeline */
    repriceOnly?: boolean
    /**
     * T-179 section mode: price ANOTHER of the business's services for this
     * quote, from these answers only. The same code path as a request for
     * that service alone, with every AI client off and no photos, and it
     * returns straight after the rules engine: nothing is written, sent or
     * counted. (Like the reprice path, it is deterministic.)
     */
    section?: { serviceId: string; answers: Array<{ fieldId: string; value: string | number | boolean | string[] }> }
    /**
     * T-204 preview mode: price a service AS GIVEN (the editor's unsaved form
     * on "Test & Publish") from sample answers. It is section mode with the
     * data handed in instead of loaded: the same pipeline as a real request,
     * every AI client off, no photos, and it returns straight after the rules
     * engine. Nothing is read for a quote, and nothing is written, sent or
     * counted. See preview-pricing.ts.
     */
    preview?: { data: QuoteData }
  } = {}
): Promise<ProcessingResult> {
  console.log(`[Processor] Starting quote processing: ${quoteId}`)
  const timer = new StageTimer()
  timer.queueWaitMs = options.queueWaitMs
  // T-203: one log of busy answers for this run, shared by every AI client it makes. The
  // checkpoints below (the log's "throw if exhausted") stop the run before anything is saved or
  // sent when a call ended busy on every provider; the queue puts the job back.
  const busy = new AiBusyLog()
  timer.busy = { log: busy, before: options.busyBefore }
  // T-204 (item 29): what this run could not read from the customer's photos. A step that fails
  // (error, timeout, unusable answer) still falls back as it always did, but the quote is then
  // held for the business with "Photos could not be read" and is never sent by itself.
  const photoRead = new PhotoReadLog()
  // T-223 (A3): the calibration factor used for each quantity the photos measured (1 = none)
  const calibrationUsed: CalibrationUsed[] = []

  // 1. Load all quote data
  const quoteData = options.preview
    ? options.preview.data
    : await timer.time('load', () => loadQuoteData(supabase, quoteId, options.section?.serviceId))
  if (!quoteData) {
    return { success: false, error: 'Failed to load quote data' }
  }
  // T-204: a preview is a section run over data that was handed in
  const section = options.section ?? (options.preview ? { serviceId: quoteData.service.id, answers: quoteData.quoteRequest.job_answers } : undefined)
  if (section) {
    // T-179: the added service is priced from its own answers alone. The main
    // request's answers, note, quantity, photos and clarification round are
    // not its inputs.
    const sectionAnswers = section.answers.filter((a) => a.fieldId !== SECTION_QUANTITY_KEY)
    const quantity = Number(section.answers.find((a) => a.fieldId === SECTION_QUANTITY_KEY)?.value)
    quoteData.quoteRequest = {
      ...quoteData.quoteRequest,
      job_answers: sectionAnswers as typeof quoteData.quoteRequest.job_answers,
      job_quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : undefined,
    } as typeof quoteData.quoteRequest
    quoteData.assets = []
    quoteData.quote.clarification_questions_json = undefined as never
    quoteData.quote.clarification_answers_json = undefined as never
    quoteData.quote.signals_json = null as never
  }

  const { quoteRequest, tenant, pricingRules, assets } = quoteData
  // T-223 (A1): from here on the service carries the price lines it is PRICED from: its own when
  // it has any, else its rules' (an empty list counts as none). Every step below that looks at
  // the service's lines (triage, measurement, the low-confidence check, recommendations, the
  // checker, pricing) therefore reads the same list (packages/shared/src/priced-steps.ts).
  const service = { ...quoteData.service, work_steps: pricedStepsOf(quoteData.service.work_steps, pricingRules?.workSteps) }
  // T-133 (AD-025): currency, locale, units, tax label and reference sizes for this tenant
  const regionCtx = resolveRegionContext(tenant)

  // 1.1 T-138 (AD-028): LiDAR room scan taken on site by the business. Code
  // turns the geometry into the quantities the pack maps (scanAnswers); they
  // merge as answers, so they count as confirmed and are never re-measured.
  // Honoured only on quotes the business app created: a website customer
  // can't claim "scanned on site". The raw scan never reaches a prompt.
  const scannedFieldIds = new Set<string>()
  // T-194: which size the scan gave each of them (the takeoff records it on the line)
  const scannedMeasures = new Map<string, ScanMeasure>()
  let scanEvidenceText: string | null = null
  {
    const rawScanIndex = (quoteRequest.job_answers || []).findIndex((a) => a.fieldId === ROOM_SCAN_FIELD)
    if (rawScanIndex >= 0) {
      const rawScan = (quoteRequest.job_answers[rawScanIndex] as { value: unknown }).value
      quoteRequest.job_answers = quoteRequest.job_answers.filter((_, i) => i !== rawScanIndex)
      const parsedScan = quoteRequest.source_json?.type === 'app' ? parseRoomScan(rawScan) : null
      if (!parsedScan) {
        console.warn('[Processor] Room scan ignored: not an app-created quote')
      } else if (!parsedScan.ok) {
        console.warn(`[Processor] Room scan ignored: ${parsedScan.error}`)
      } else {
        // Every quantity the scan can give (ignoring what's answered), then the
        // order of trust (T-194, mergeScanAnswers): unanswered → fill; answered
        // with the scan's own value (the app route pre-fills for validation) →
        // credit the scan; a different typed value → the person wins and the
        // line isn't called scanned
        const filled = scanAnswers({
          scan: parsedScan.scan,
          expectedSignals: service.expected_signals || [],
          fields: [...(quoteData.widgetFields || []), ...(service.draft_config?.suggestedFields || [])],
          existingAnswers: [],
        })
        const merged = mergeScanAnswers(quoteRequest.job_answers, filled)
        quoteRequest.job_answers = merged.answers as typeof quoteRequest.job_answers
        for (const [fieldId, measure] of merged.scanned) {
          scannedFieldIds.add(fieldId)
          scannedMeasures.set(fieldId, measure)
        }
        // and by the signal each fills, for a line that prices from the signal
        for (const a of filled) if (merged.scanned.has(a.fieldId)) scannedMeasures.set(a.signalKey, a.measure)
        scanEvidenceText = scanEvidence(summarizeRoomScan(parsedScan.scan), parsedScan.scan.device)
        console.log(`[Processor] Room scan: ${[...scannedFieldIds].join(', ') || 'no mapped quantities'}`)
      }
    }
  }

  // 1.2 Merge clarification answers as customer-provided form answers (T-108).
  // On reprocess after clarification, each answer maps (via its question's
  // targetSignalKey) to a synthetic form answer — inheriting the full AD-002
  // override path: confidence 1.0, form-wins fusion, lowConfidence regeneration.
  // Previously answers were stored but never read — reprocessing ignored them.
  const clarQuestions = quoteData.quote.clarification_questions_json || []
  const clarAnswers = quoteData.quote.clarification_answers_json || []
  // Field ids that came from the clarification round. They are signal keys,
  // not form fields, so they have no label to show the customer.
  const clarifiedFieldIds = new Set<string>()
  const unmatchedClarifications: string[] = []
  if (clarAnswers.length > 0 && clarQuestions.length > 0) {
    const questionById = new Map(clarQuestions.map((q) => [q.id, q]))
    for (const answer of clarAnswers) {
      const question = questionById.get(answer.questionId)
      const raw = String(answer.answer ?? '').trim()
      if (!question?.targetSignalKey || raw === '') continue
      // Numeric answers become numbers (comma-separator aware — see "1,500" lesson)
      const numeric = raw.replace(/,(?=\d{3}\b)/g, '')
      let value: string | number = /^\d+(\.\d+)?$/.test(numeric) ? parseFloat(numeric) : raw
      // T-139: an answer about identified equipment snaps onto the allowed
      // value it names ("natural gas" → "Natural gas") so step triggers match
      const idSignal = (service.expected_signals || []).find(
        (es) => es.signalKey === question.targetSignalKey && es.identify && es.possibleValues?.length
      )
      if (idSignal) value = matchPossibleValue(value, idSignal.possibleValues) ?? value
      // US gauntlet S39: an answer to an OPTION field must be one of its
      // options. Prose ("pretty sure it's 40 gallons") replaced a select
      // value, matched no priced option and the quote sent at $95. Snap to
      // the option it names; if it names none, keep the original answer and
      // hold the quote for the business
      const options = fieldOptions(
        question.targetSignalKey,
        quoteData.widgetFields as OptionField[] | undefined,
        service.draft_config?.suggestedFields as OptionField[] | undefined
      )
      if (options.length > 0) {
        const snapped = snapToOption(value, options)
        if (snapped === null) {
          const fieldLabel = [...((quoteData.widgetFields as OptionField[] | undefined) || []), ...((service.draft_config?.suggestedFields as OptionField[] | undefined) || [])]
            .find((f) => f.fieldId === question.targetSignalKey)?.label
          unmatchedClarifications.push(fieldLabel || question.targetSignalKey)
          console.log(`[Processor] Clarification answer for ${question.targetSignalKey} matches no option; keeping the original answer`)
          continue
        }
        value = snapped
      }
      quoteRequest.job_answers = quoteRequest.job_answers || []
      // Clarification is the customer's most recent statement — replace any prior answer for the same key
      quoteRequest.job_answers = quoteRequest.job_answers.filter(
        (a) => a.fieldId !== question.targetSignalKey
      )
      quoteRequest.job_answers.push({ fieldId: question.targetSignalKey, value })
      clarifiedFieldIds.add(question.targetSignalKey)
      console.log(
        `[Processor] Clarification answer merged: ${question.targetSignalKey} = ${value}`
      )
    }
  }

  // Reprice after clarification: deterministic, from the first pass's saved
  // AI outputs (null → full pipeline, e.g. quotes saved before snapshots)
  const reprice = readRepriceInputs(quoteData.quote)
  if (reprice) timer.repriceOnly = true
  else if (options.repriceOnly) {
    return { success: false, notRepriceable: true, error: 'Quote has no reprice snapshot' }
  }

  // 1.5 Triage: classify request complexity and optimize processing
  const imageAssetCount = assets.filter((a) => a.type === 'image').length
  const triageDescriptionAnswer = quoteRequest.job_answers?.find(
    (a) => a.fieldId === '_project_description' || a.fieldId === 'notes' || a.fieldId === 'description'
  )
  const descriptionText = triageDescriptionAnswer ? String(triageDescriptionAnswer.value) : ''

  // Count work steps that source quantity from AI signals
  const aiSignalWorkStepCount = service.work_steps.filter(
    (ws: WorkStepConfig) => ws.quantitySource?.type === 'ai_signal'
  ).length

  // T-151: a phone-only request has no email to look up.
  // T-224 (C5): the count is only written down with the quote (returning customer, how many before):
  // it decides nothing about the photos or the price. So it is asked for here and read after the
  // photo work, instead of holding the photos back. It never fails (it answers 0).
  const previousQuoteCountPromise: Promise<number> = quoteRequest.customer_email
    ? queryPreviousQuoteCount(supabase, quoteRequest.customer_email, tenant.id)
    : Promise.resolve(0)

  const triageInput: TriageInput = {
    photoCount: imageAssetCount,
    description: descriptionText,
    customerEmail: quoteRequest.customer_email ?? '',
    tenantId: tenant.id,
    tenantServiceCount: (quoteData.otherServices?.length ?? 0) + 1,
    hasOtherServices: (quoteData.otherServices?.length ?? 0) > 0,
    aiSignalWorkStepCount,
  }

  const triageDecision: TriageDecision = triageClassify(triageInput, 0)
  console.log(`[Processor] Triage: ${triageDecision.classification}`)
  console.log(`[Processor] Triage reasons: ${triageDecision.reasons.join('; ')}`)
  console.log(`[Processor] Photo strategy: skip=${triageDecision.photoStrategy.skipVision}, max=${triageDecision.photoStrategy.maxPhotos}`)

  // 2. Extract signals from images
  let signals: ExtractedSignals
  let structuredSignals: ExtractedSignalsV2 | null = null

  // Apply triage photo strategy: limit which images to process
  const allImageAssets = assets.filter((a) => a.type === 'image')
  // T-153: a demo request reads one photo at most (cost control)
  const photoCap = quoteData.quote.is_demo === true ? Math.min(DEMO_PHOTO_CAP, triageDecision.photoStrategy.maxPhotos) : triageDecision.photoStrategy.maxPhotos
  const imageAssets = triageDecision.photoStrategy.skipVision
    ? []
    : allImageAssets.slice(0, photoCap)
  // T-135: model per task from the registry (env-overridable); every call's
  // tokens are metered for the per-quote AI cost estimate in the trace
  const aiUsage = new AiUsageMeter()
  // T-179: section mode makes no AI call at all (both clients off; every AI step below is gated on them)
  const gemini = section ? null : createAiClient('extraction_pass', env, aiUsage, { busy }) // vision: signals, measurement, inventory
  const textAi = section ? null : createAiClient('wording', env, aiUsage, { busy }) // text: wording, addons, gate, validator, cross-service

  // Extract customer notes for context
  const notesAnswer = quoteRequest.job_answers?.find(
    (a) => a.fieldId === '_project_description' || a.fieldId === 'notes' || a.fieldId === 'description'
  )
  const customerNotes = notesAnswer ? String(notesAnswer.value) : undefined

  // Auto-generate AI prompt context from business configuration
  // This replaces manual prompt_context - businesses configure pricing rules,
  // and AI guidance is derived automatically
  const autoPromptContext = autoGeneratePromptContext(
    {
      name: service.name,
      description: service.description,
      scopeIncludes: service.scope_includes,
      scopeExcludes: service.scope_excludes,
    },
    pricingRules
  )

  // Build rich context for signal extraction
  // The measurement model is the key signal that tells AI what to measure
  const signalContext: SignalExtractionContext = {
    serviceName: service.name,
    serviceDescription: service.description,
    scopeIncludes: service.scope_includes,
    scopeExcludes: service.scope_excludes,
    jobAddress: quoteRequest.job_address,
    customerNotes,
    // Pass measurement model so AI knows what to measure (sqft, items, rooms, etc.)
    measurementModel: pricingRules?.measurementModel?.unit
      ? { unit: pricingRules.measurementModel.unit, unitLabel: pricingRules.measurementModel.unitLabel || pricingRules.measurementModel.unit }
      : undefined,
    // Pass catalog items so AI knows what specific items to look for
    catalogItems: pricingRules?.itemCatalog?.map((i) => i.name),
    catalogCategories: [...new Set(pricingRules?.itemCatalog?.map((i) => i.category).filter((c): c is string => Boolean(c)))],
    // Pass form field labels so AI understands what the business cares about
    formFieldLabels: quoteData.widgetFields?.map((f) => f.label).filter(Boolean),
    // Use auto-generated prompt context from pricing rules (replaces manual input)
    promptContext: autoPromptContext,
    // Pass expected signals for structured extraction (if configured)
    expectedSignals: service.expected_signals,
  }

  // 3.5 (started early) AI add-on detection reads only the description, so it
  // runs in parallel with the photo work instead of after it
  const addonRules = pricingRules || getDefaultPricingRules()
  const descriptionAddonsPromise: Promise<Awaited<ReturnType<typeof detectAddonsFromDescription>> | null> =
    !reprice && textAi && customerNotes && addonRules.addons && addonRules.addons.length > 0
      ? timer
          .time('addons', () =>
            // T-172: capped; on a timeout the catch below gives "no AI add-ons", as for any failure
            withAiTimeout('addons', aiCallTimeoutMs('addons', env), (signal) =>
              detectAddonsFromDescription(
                textAi,
                service.name,
                customerNotes,
                addonRules.addons.map((a) => ({ id: a.id, label: a.label })),
                { signal }
              )
            )
          )
          .catch((error) => {
            console.error('[Processor] AI addon detection failed:', error)
            return null
          })
      : Promise.resolve(null)

  // 4.5 (started early) Cross-service detection reads only the customer's note and the business's
  // services, so it runs beside the photo work. T-224 (A6): until now its comment said "started
  // early" but it was started, and waited for, just before the wording: its whole time was added
  // to every quote of a business with more than one service. The same call, the same model, the
  // same inputs; only when it starts has changed. (A failure here must not surface as an unhandled
  // rejection while the photo work is still running: it is kept and re-thrown where it is awaited.)
  const crossServiceDetectionPromise: Promise<AlsoAskedDetection> =
    !reprice && triageDecision.crossServiceCheck
      ? timer.time('cross_service', () => detectCrossServiceMentionsWithAI(
          // T-179: outside production a check can stand in for the model that reads the note (never in production)
          sectionStandInAi(env) ?? textAi,
          customerNotes || '',
          {
            name: service.name,
            description: service.description,
            scopeIncludes: service.scope_includes,
            scopeExcludes: service.scope_excludes,
            addons: (pricingRules?.addons ?? []).map((a) => a.label),
          },
          quoteData.otherServices || []
        ))
      : Promise.resolve<AlsoAskedDetection>({ services: [], notOffered: [] })
  crossServiceDetectionPromise.catch(() => undefined)

  // T-224 (C5): the business's learning context is only read by the wording step. It is asked for
  // here, beside the photo work, and read there. Optional: any failure means "none", as before.
  const learningContextPromise: Promise<string | undefined> = (async () => {
    try {
      const { data: learningData } = await supabase
        .from('tenant_learning_context')
        .select('prompt_context')
        .eq('tenant_id', quoteData.quote.tenant_id)
        .eq('service_id', quoteData.quote.service_id)
        .single()
      return (learningData?.prompt_context as string | undefined) || undefined
    } catch {
      return undefined
    }
  })()

  let fetchedImages: Array<{ mimeType: string; base64: string }> = []
  // T-224 (A8): did an earlier delivery of this job already read these photos? (vision-checkpoint.ts)
  // Only for a real request being priced: never a reprice, a preview or an added section.
  const visionPrint =
    !reprice && !options.preview && !section && gemini && imageAssets.length > 0
      ? visionFingerprint({
          assetIds: imageAssets.map((a) => a.id),
          serviceId: service.id,
          measured: service.work_steps
            .filter((s) => s.quantitySource?.type === 'ai_signal' && s.quantitySource.signalKey)
            .map((s) => ({ signalKey: s.quantitySource!.signalKey!, unit: s.unitLabel || '' })),
          expectedSignalKeys: (service.expected_signals || []).map((e) => e.signalKey),
          answers: quoteRequest.job_answers || [],
        })
      : null
  const keptVision = visionPrint ? readVisionCheckpoint(quoteData.quote.vision_stage_json, visionPrint) : null
  let visionResumed = false
  /** T-224 (A3): how many photos were read from their vision copy (0 = the originals) */
  let visionCopiesRead = 0
  /** A checkpoint is on the quote (kept by this run or an earlier one) and is removed when the quote is stored */
  let visionKept = Boolean(keptVision)
  if (reprice) {
    // Reprice after clarification: the customer's answers merge below as form
    // answers (AD-002) over the first pass's signals and measurements. No
    // photos are re-read and no AI runs, so the reprice is deterministic.
    console.log('[Processor] Reprice after clarification: reusing first-pass signals (no AI calls)')
    signals = reprice.legacySignals
    structuredSignals = reprice.structuredSignals
  } else if (keptVision) {
    // T-224 (A8): this job was delivered before and its photo stage finished. Its results are used
    // as they were kept: no photo is opened, no model reads one. What that stage cost and how long
    // it took stay on the quote's record.
    console.log(`[Processor] Photo stage: using the results an earlier delivery kept (${keptVision.imagesRead} photos were read then; none is read again)`)
    visionResumed = true
    signals = keptVision.legacySignals
    structuredSignals = keptVision.structuredSignals
    calibrationUsed.push(...keptVision.measurementCalibration)
    aiUsage.seed(keptVision.aiUsage)
    for (const [stage, ms] of Object.entries(keptVision.stages)) timer.add(stage, ms)
    timer.setMeasurementPasses(keptVision.measurementPassesMs)
  } else if (imageAssets.length > 0 && gemini) {
    console.log(`[Processor] Extracting signals from ${imageAssets.length} images`)
    // T-224 (A3): what is read and measured is the photo's vision copy where there is one and the
    // setting says so; labels are always read from the originals (photoSet.originals()).
    const photoSet = await timer.time('images', () => fetchPhotoSet(imageAssets, env, visionCopyReads(env)))
    fetchedImages = photoSet.reading
    visionCopiesRead = photoSet.copies

    // Measurement Engine M2+M3 (T-117/T-118): for quantities priced from AI
    // signals, replace the single-shot guess with a reference-anchored
    // ensemble. Runs BEFORE form merge (customer answers still win, AD-002)
    // and BEFORE envelopes (implausible medians still get caught). It needs
    // only the photos, so it runs in parallel with signal extraction.
    const measurementSteps = service.work_steps.filter(
      (s) => s.quantitySource?.type === 'ai_signal' && s.quantitySource.signalKey
    )
    // A quantity the customer already stated is never measured: their number
    // wins anyway, so measuring it is pure latency and cost
    const statedKeys = humanStatedQuantityKeys(
      measurementSteps.map((s) => s.quantitySource!.signalKey!),
      quoteRequest.job_answers || [],
      [...(quoteData.widgetFields || []), ...(service.draft_config?.suggestedFields || [])]
    )
    if (statedKeys.size > 0) {
      console.log(`[Processor] Not measuring customer-stated quantities: ${[...statedKeys].join(', ')}`)
    }
    const targets = measurementSteps
      .filter((step) => !statedKeys.has(step.quantitySource!.signalKey!))
      .map((step) => {
        const es = (service.expected_signals || []).find(
          (e) => e.signalKey === step.quantitySource!.signalKey
        )
        return {
          signalKey: step.quantitySource!.signalKey!,
          description: es?.description || `Quantity for "${step.name}"`,
          // T-133: the signal's declared unit wins; the step's billing label is the fallback
          unit: es?.unit || step.unitLabel || 'unit',
        }
      })
    const images = fetchedImages
    const covThreshold = Number(env.MEASUREMENT_COV_THRESHOLD || 0.15)

    const runMeasurement = async () => {
      calibrationUsed.length = 0
      // T-123 Measurement memory: load this business's confirmed-job history
      // for these signals — used as prompt calibration AND a deterministic
      // correction factor applied by code (AD-024).
      const calibrationBySignal = new Map<string, { factor: number; sample: number }>()
      const calibrationHints: string[] = []
      try {
        const { data: exampleRows } = await supabase
          .from('measurement_examples')
          .select('signal_key, measured_value, confirmed_value')
          .eq('tenant_id', tenant.id)
          .eq('service_id', service.id)
          .in('signal_key', targets.map((t) => t.signalKey))
          // T-223 (A3): only what the business itself confirmed. A customer's own answer is
          // never learned from, neither as a factor nor as an example shown to the model.
          .in('source', [...CONFIRMED_EXAMPLE_SOURCES])
          .order('created_at', { ascending: false })
          .limit(30)

        for (const target of targets) {
          const examples = (exampleRows || [])
            .filter((r) => r.signal_key === target.signalKey)
            .map((r) => ({ measured: Number(r.measured_value), confirmed: Number(r.confirmed_value) }))
          // T-223 (A3): the factor this quote's measurement of the quantity is multiplied by, kept
          // on the quote (pricing_trace_json.measurementCalibration). 1 until enough is confirmed.
          calibrationUsed.push({ signalKey: target.signalKey, factor: computeCalibrationFactor(examples)?.factor ?? 1, confirmedExamples: examples.length })
          if (examples.length === 0) continue
          for (const ex of examples.slice(0, 5)) {
            calibrationHints.push(
              `- ${target.signalKey}: AI measured ${ex.measured}, confirmed true value was ${ex.confirmed}`
            )
          }
          const calibration = computeCalibrationFactor(examples)
          if (calibration) {
            calibrationBySignal.set(target.signalKey, calibration)
            console.log(
              `[Processor] Calibration for ${target.signalKey}: ×${calibration.factor} from ${calibration.sample} confirmed jobs`
            )
          }
        }
      } catch (memoryError) {
        console.error('[Processor] Measurement memory lookup failed:', memoryError)
      }

      const passTimingsMs: number[] = []
      const measured = await measureQuantities({
        gemini,
        images,
        targets,
        passes: Number(env.MEASUREMENT_PASSES || 3),
        calibrationHints,
        // T-133: reference sizes from the tenant's region, pack overrides on top
        referenceObjects: resolveReferenceObjects(
          regionCtx.region,
          service.draft_config?.referenceObjects
        ),
        passTimingsMs,
        earlyStopCov: covThreshold,
        // T-204: every pass failed, so nothing was measured
        onAllPassesFailed: (lastError) => photoRead.missed('measurement', failureKind(lastError)),
      })
      timer.setMeasurementPasses(passTimingsMs)
      return { measured, calibrationBySignal }
    }

    // T-139 (AD-029): equipment identified from labels and nameplates, for
    // expected signals that carry an identify spec (pack data)
    const idTargets = identificationTargets(service.expected_signals)
    const runIdentification = (): Promise<IdentificationOutcome> =>
      idTargets.length > 0 && images.length > 0
        ? timer.time('identification', async () =>
            identifyFromLabels({
              ai: createAiClient('identification', env, aiUsage, { busy }),
              // T-224 (A3): small print is read from the original, never from a copy
              images: await photoSet.originals(),
              targets: idTargets,
              timeoutMs: Number(env.IDENTIFICATION_TIMEOUT_MS ?? DEFAULT_IDENTIFICATION_TIMEOUT_MS) || 0,
            })
          )
        : Promise.resolve({ resolved: [], readings: [] })

    const [extractionResult, measurement, identification] = await Promise.all([
      timer.time('signals', () => extractSignalsFromImages(gemini, images, { ...signalContext, onUnread: (why) => photoRead.missed('photos', why) })),
      targets.length > 0 && images.length > 0
        ? timer.time('measurement', runMeasurement).catch((measureError) => {
            // Measurement is an accuracy upgrade, never a blocker — the envelope
            // and clarification guards still protect the quote downstream
            console.error('[Processor] Measurement ensemble failed:', measureError)
            // T-204: but a quote whose sizes could not be read is held for the business
            photoRead.missed('measurement', failureKind(measureError))
            return null
          })
        : Promise.resolve(null),
      runIdentification(),
    ])
    // T-203: a photo read that found the model busy everywhere is not priced around
    busy.throwIfExhausted()
    // T-204: the photos exist and none could be opened, or the label reading failed
    if (images.length === 0) photoRead.missed('photos', 'not_loaded')
    if (identification.failed) photoRead.missed('label', identification.failed)
    signals = extractionResult.signals
    structuredSignals = extractionResult.structuredSignals

    if (structuredSignals && idTargets.length > 0) {
      applyIdentifications(structuredSignals.signals, identification.resolved)
      const weakened = weakenUnreadGuesses(structuredSignals.signals, idTargets, identification.resolved)
      for (const id of identification.resolved) {
        console.log(`[Processor] Identified ${id.signalKey} = ${id.value} (${id.method}, confidence ${id.confidence})`)
      }
      if (weakened.length > 0) console.log(`[Processor] Label not readable, guess kept as weak: ${weakened.join(', ')}`)
      const unread = idTargets.filter((t) => !identification.resolved.some((r) => r.signalKey === t.signalKey))
      if (unread.length > 0) console.log(`[Processor] Not identified from labels: ${unread.map((t) => t.signalKey).join(', ')}`)
    }

    if (measurement && structuredSignals) {
      // T-119 M4: stakes-based adjudication, one senior review per quantity,
      // all quantities in parallel. The reviewer sees the customer's answers
      // (they define the scope) and is capped in time; past the cap the pass
      // median stands and the customer confirms it in the clarification round.
      const customerScope = formatScopeAnswers(quoteRequest.job_answers || [], [
        ...(quoteData.widgetFields || []),
        ...(service.draft_config?.suggestedFields || []),
      ])
      const adjudicationTimeoutMs = Number(env.ADJUDICATION_TIMEOUT_MS ?? DEFAULT_ADJUDICATION_TIMEOUT_MS)
      // T-224 (A5): first decide which quantities need the senior review, then ONE review for all
      // of them (the same photos sent once), then the calibration of each.
      const toAdjudicate: AdjudicationItem[] = []
      for (const m of measurement.measured) {
        console.log(
          `[Processor] Measured ${m.signalKey} = ${m.value} (cov ${m.cov}, confidence ${m.confidence}, ${m.passesUsed} passes)`
        )

        // Escalate to the senior model when the ensemble disagrees, evidence
        // is thin, or the number is worth real money (provisional step value ≥ threshold).
        const step = measurementSteps.find(
          (s) => s.quantitySource?.signalKey === m.signalKey
        )
        const provisionalValue = m.value * (step?.defaultCost ?? 0)
        const decision = decideAdjudication({
          cov: m.cov,
          passesUsed: m.passesUsed,
          provisionalValue,
          covThreshold,
          valueThreshold: Number(env.ADJUDICATION_VALUE_THRESHOLD || DEFAULT_ADJUDICATION_VALUE_THRESHOLD),
        })
        // T-224: the senior review is not called unless the deployment switches it on (the owner's
        // decision; the reasons are beside `SENIOR_REVIEW_DEFAULT`). The passes' median stands, and a
        // quantity whose passes disagree is still put to the customer by the quality gate.
        if (decision.shouldAdjudicate && !seniorReviewOn(env)) {
          console.log(`[Processor] ${m.signalKey}: a senior review would have been asked for (${decision.reason}); it is switched off, the passes' median stands`)
        } else if (decision.shouldAdjudicate && quoteData.quote.is_demo === true) {
          console.log(`[Processor] Demo request: adjudication skipped for ${m.signalKey}`)
        } else if (decision.shouldAdjudicate) {
          console.log(
            `[Processor] Adjudicating ${m.signalKey} (${decision.reason}, provisional ${provisionalValue.toFixed(0)})`
          )
          toAdjudicate.push({ target: targets.find((t) => t.signalKey === m.signalKey)!, measured: m })
        }
      }
      // T-135: senior model from the registry ('adjudication' route;
      // ADJUDICATION_MODEL / AI_MODEL_ADJUDICATION override, Claude pluggable)
      const adjudicatedByKey =
        toAdjudicate.length > 0
          ? await timer.time('adjudication', () =>
              adjudicateMeasurements({
                adjudicator: createAiClient('adjudication', env, aiUsage, { busy }),
                images,
                items: toAdjudicate,
                customerScope,
                timeoutMs: Number.isFinite(adjudicationTimeoutMs) ? adjudicationTimeoutMs : DEFAULT_ADJUDICATION_TIMEOUT_MS,
              })
            )
          : new Map<string, MeasuredQuantity | null>()

      const finals = measurement.measured.map((measuredQuantity) => {
        let m = measuredQuantity
        const adjudicated = adjudicatedByKey.get(m.signalKey)
        if (adjudicated) {
          console.log(
            `[Processor] Adjudicated ${m.signalKey}: ${m.value} -> ${adjudicated.value} (${adjudicated.evidence})`
          )
          m = adjudicated
        }

        // T-123: apply the learned calibration factor deterministically
        const calibration = measurement.calibrationBySignal.get(m.signalKey)
        if (calibration) {
          const corrected = Math.round(m.value * calibration.factor * 10) / 10
          console.log(
            `[Processor] Calibrated ${m.signalKey}: ${m.value} -> ${corrected} (×${calibration.factor})`
          )
          m = {
            ...m,
            value: corrected,
            band: {
              low: Math.round(m.band.low * calibration.factor * 10) / 10,
              high: Math.round(m.band.high * calibration.factor * 10) / 10,
            },
            evidence: `${m.evidence}; calibrated ×${calibration.factor} from ${calibration.sample} confirmed jobs`,
          }
        }
        return m
      })

      for (const m of finals) {
        const existing = structuredSignals.signals.find((s) => s.key === m.signalKey)
        if (existing) {
          existing.value = m.value
          existing.confidence = m.confidence
          existing.evidence = m.evidence
          existing.source = 'vision'
          existing.quantityBand = m.band
          existing.basis = m.basis
        } else {
          structuredSignals.signals.push({
            key: m.signalKey,
            value: m.value,
            confidence: m.confidence,
            source: 'vision',
            evidence: m.evidence,
            quantityBand: m.band,
            basis: m.basis,
          })
        }
      }
    }

    // T-224 (A8): the photo stage is done. Keep its results on the quote, so that if a later step
    // of this run meets a busy model and the job is delivered again, the photos are not read (and
    // paid for) a second time. Only a clean stage is kept: one in which a step could not be read,
    // or the senior review found the model busy, is read again by the next delivery as before.
    if (visionPrint && !photoRead.failed && busy.exhaustedTasks.length === 0) {
      const stageTasks = new Set(['extraction_pass', 'identification', 'adjudication'])
      const stageNames = ['images', 'signals', 'measurement', 'identification', 'adjudication']
      const stagesSoFar = timer.stagesSoFar
      visionKept = await timer.time('checkpoint', () =>
        saveVisionCheckpoint(supabase, quoteId, {
          version: VISION_CHECKPOINT_VERSION,
          fingerprint: visionPrint,
          legacySignals: signals,
          structuredSignals,
          photoFailures: [],
          measurementCalibration: [...calibrationUsed],
          aiUsage: aiUsage.summary().byTask.filter((entry) => stageTasks.has(entry.task)),
          stages: Object.fromEntries(stageNames.filter((name) => stagesSoFar[name] !== undefined).map((name) => [name, stagesSoFar[name]!])),
          measurementPassesMs: timer.measurementPasses,
          imagesRead: images.length,
          savedAt: new Date().toISOString(),
        })
      )
    }
  } else if (imageAssets.length > 0 && !gemini) {
    console.warn('[Processor] Gemini not configured, skipping signal extraction')
    // T-204: photos were sent and there is no model to read them (a missing key). Not the local
    // checks' stand-in, which asks no model on purpose.
    if (!aiStandInOn(env)) photoRead.missed('photos', 'no_model')
    signals = getSignalsWithoutImages()
    structuredSignals = getSignalsWithoutImagesV2()
    signals.warnings.push('AI image analysis not available')
  } else {
    // FIX-2: Check if photos are optional for this service
    const minPhotos = service.media_config?.minPhotos ?? 1
    const isPhotoOptional = minPhotos === 0

    console.log(`[Processor] No images provided (photo-optional: ${isPhotoOptional})`)

    if (isPhotoOptional) {
      // Photos are optional - no warnings needed
      signals = getSignalsWithoutImagesPhotoOptional()
      structuredSignals = getSignalsWithoutImagesV2PhotoOptional()
    } else {
      // Photos expected but not provided - add appropriate warnings
      signals = getSignalsWithoutImages()
      structuredSignals = getSignalsWithoutImagesV2()
    }
  }

  console.log(`[Processor] Signals extracted, confidence: ${signals.confidence}`)

  // T-224 (C5): the count asked for before the photo work, written down with the quote as before
  const previousQuoteCount = await previousQuoteCountPromise
  triageDecision.returningCustomer = previousQuoteCount > 0
  triageDecision.previousQuoteCount = previousQuoteCount
  console.log(`[Processor] Returning customer: ${triageDecision.returningCustomer} (${previousQuoteCount} earlier requests)`)

  // 2.3 Convert form inputs to signals - ALWAYS merge form signals regardless of expected_signals config
  // AD-007: Form signals must ALWAYS override AI-extracted signals
  // This ensures form-provided values (like leak_count=2) are used in pricing even if expected_signals is empty
  // Form inputs OVERRIDE low-confidence vision signals (user knows better than AI guessing)
  let fusionResult: FusedSignals | null = null
  if (structuredSignals) {
    // Initialize signal fusion recorder to capture provenance and conflicts
    const fusionRecorder = initializeFusionFromStructuredSignals(structuredSignals)

    const formAnswers = quoteRequest.job_answers || []
    const widgetFields = quoteData.widgetFields || []

    console.log(`[Processor] Processing ${formAnswers.length} form answers for signal merge`)
    console.log(`[Processor] Form fieldIds: ${formAnswers.map(a => a.fieldId).join(', ')}`)

    // Build explicit mapping from fieldId -> signalKey using widget config
    // FIX-1: Fall back to draft_config.suggestedFields and expected_signals
    // when widget config_json doesn't include mapsToSignal
    const fieldToSignalMap = new Map<string, string>()
    for (const field of widgetFields) {
      if (field.mapsToSignal) {
        fieldToSignalMap.set(field.fieldId, field.mapsToSignal)
        console.log(`[Processor] Explicit mapping: ${field.fieldId} -> ${field.mapsToSignal}`)
      }
    }

    // Fallback 1: draft_config.suggestedFields (has mapsToSignal from AI generation)
    if (service.draft_config?.suggestedFields) {
      for (const suggested of service.draft_config.suggestedFields) {
        if (suggested.mapsToSignal && !fieldToSignalMap.has(suggested.fieldId)) {
          fieldToSignalMap.set(suggested.fieldId, suggested.mapsToSignal)
          console.log(`[Processor] Draft config mapping: ${suggested.fieldId} -> ${suggested.mapsToSignal}`)
        }
      }
    }

    // Fallback 2: expected_signals matched by fieldId similarity
    if (service.expected_signals && service.expected_signals.length > 0) {
      for (const answer of formAnswers) {
        if (answer.fieldId.startsWith('_')) continue
        if (fieldToSignalMap.has(answer.fieldId)) continue
        // Try to match fieldId to an expected signal key
        const normalizedFieldId = answer.fieldId.toLowerCase().replace(/[_\s-]/g, '')
        for (const es of service.expected_signals) {
          const normalizedSignalKey = es.signalKey.toLowerCase().replace(/[_\s-]/g, '')
          if (normalizedFieldId === normalizedSignalKey) {
            fieldToSignalMap.set(answer.fieldId, es.signalKey)
            console.log(`[Processor] Expected signal mapping: ${answer.fieldId} -> ${es.signalKey}`)
            break
          }
        }
      }
    }

    // Process EACH form answer, not just expected_signals
    for (const answer of formAnswers) {
      // Skip internal fields like _project_description
      if (answer.fieldId.startsWith('_')) continue
      if (answer.value === undefined || answer.value === null || answer.value === '') continue

      // Determine the signal key: use explicit mapsToSignal, fieldToSignalMap fallback, or derive from fieldId
      const field = widgetFields.find(f => f.fieldId === answer.fieldId)
      let signalKey = field?.mapsToSignal || fieldToSignalMap.get(answer.fieldId) || answer.fieldId

      // Canonical signal key matching
      // With deriveSignalKey(), form fields and AI should use identical keys
      // This matching handles legacy services or minor variations
      const existingIndex = structuredSignals.signals.findIndex(s => s.key === signalKey)
      if (existingIndex < 0) {
        // No exact match - try matching with mapsToSignal
        const matchedKey = findSemanticSignalMatch(
          answer.fieldId,
          structuredSignals.signals.map(s => s.key),
          field?.mapsToSignal
        )
        if (matchedKey) {
          console.log(`[Processor] Signal match: form "${answer.fieldId}" -> AI signal "${matchedKey}"`)
          signalKey = matchedKey
        }
      }

      // Resolve signal type using metadata-first priority cascade (v6 ISSUE-1 fix)
      const resolved = resolveSignalType(
        signalKey,
        answer.fieldId,
        answer.value,
        service.expected_signals,
        field,
        service.draft_config
      )
      const signalType = resolved.type

      // Convert to appropriate type with support for comma-separated values
      const value = convertFormValueToSignal(answer.value, signalType)

      if (value === null) continue

      // Customer-facing (it becomes the takeoff "method" line): never a raw signal key
      const scanned = scannedFieldIds.has(answer.fieldId) && scanEvidenceText !== null
      const formEvidence = scanned
        ? scanEvidenceText!
        : clarifiedFieldIds.has(answer.fieldId)
          ? 'Confirmed by the customer'
          : field?.label
            ? `Customer-provided: ${field.label}`
            : 'Customer-provided'
      const formSignal = {
        key: signalKey,
        value,
        confidence: 1.0,
        source: 'form' as const,
        evidence: formEvidence,
        ...(scanned && { basis: 'scanned' as const }),
      }

      // Check if we already have this signal
      const existingSignalIndex = structuredSignals.signals.findIndex(s => s.key === signalKey)
      const existingSignal = existingSignalIndex >= 0 ? structuredSignals.signals[existingSignalIndex] : null

      if (existingSignal) {
        // ALWAYS override non-form signals with form input (AD-007)
        // User-provided form data is the source of truth - they know their project better than AI vision
        if (existingSignal.source !== 'form' || existingSignal.value === null) {
          console.log(`[Processor] Form override: ${signalKey} = ${value} (was: ${existingSignal.value} from ${existingSignal.source})`)
          // Record override with provenance
          fusionRecorder.recordFormOverride(
            signalKey,
            value,
            formEvidence,
            existingSignal
          )
          structuredSignals.signals[existingSignalIndex] = formSignal
        } else if (reprice && existingSignal.value !== value) {
          // T-194: a reprice starts from the first pass's signals, which hold the answers as they were then.
          // An answer changed since (the area scanned again on site, T-194) is the answer now.
          console.log(`[Processor] Reprice: ${signalKey} = ${value} (was ${existingSignal.value})`)
          structuredSignals.signals[existingSignalIndex] = formSignal
        } else {
          console.log(`[Processor] Keeping existing form signal "${signalKey}" = ${existingSignal.value}`)
        }
      } else {
        // Add new form signal
        fusionRecorder.recordNewFormSignal(signalKey, value, formEvidence)
        structuredSignals.signals.push(formSignal)
        console.log(`[Processor] Added form signal: ${signalKey} = ${value}`)
      }
    }

    // Recalculate overall confidence if we have signals
    if (structuredSignals.signals.length > 0) {
      const avgConfidence = structuredSignals.signals.reduce((sum, s) => sum + s.confidence, 0) / structuredSignals.signals.length
      structuredSignals.overallConfidence = Math.max(structuredSignals.overallConfidence, avgConfidence)
    }

    // Bug fix: Regenerate lowConfidenceSignals after form signals are merged
    // Form signals have confidence: 1.0, so they should NOT appear in lowConfidenceSignals
    const confidenceThreshold = service.confidence_threshold || 0.7
    structuredSignals.lowConfidenceSignals = structuredSignals.signals
      .filter(s => s.confidence < confidenceThreshold)
      .map(s => s.key)
    console.log(`[Processor] Regenerated lowConfidenceSignals after form merge: [${structuredSignals.lowConfidenceSignals.join(', ')}]`)

    // FIX-8: Form/description overrides vision for access difficulty (inside same block for recorder access)
    if (customerNotes) {
      const accessOverride = detectAccessOverrideFromDescription(customerNotes)
      if (accessOverride) {
        const existingSignal = structuredSignals.signals.find(s => s.key === 'access_difficulty')
        const accessSignal = {
          key: 'access_difficulty',
          value: accessOverride.value,
          confidence: 1.0,
          source: 'inferred' as const,
          evidence: `Customer stated: "${accessOverride.matchedPhrase}"`
        }

        if (existingSignal?.source === 'form') {
          // T-223 (A4): the customer ANSWERED the business's own question about access. A phrase
          // found in their note never overrides that answer (the 30 Nov 2026 review: a note
          // saying where the job is "accessible from" turned an answer of difficult into easy).
          console.log('[Processor] Access phrase in the note ignored: the form answer stands')
        } else if (existingSignal) {
          if (existingSignal.value !== accessOverride.value) {
            console.log(`[Processor] FIX-8: Access override from description: "${accessOverride.value}" (was: "${existingSignal.value}" from ${existingSignal.source})`)
            fusionRecorder.recordTextOverride('access_difficulty', accessOverride.value, accessOverride.matchedPhrase, existingSignal)
            const index = structuredSignals.signals.indexOf(existingSignal)
            structuredSignals.signals[index] = accessSignal
          }
        } else {
          structuredSignals.signals.push(accessSignal)
          fusionRecorder.recordNewFormSignal('access_difficulty', accessOverride.value, `Customer stated: "${accessOverride.matchedPhrase}"`)
          console.log(`[Processor] FIX-8: Access set from description: "${accessOverride.value}"`)
        }

        // Also update legacy signals
        if (signals) {
          signals.access = { difficulty: accessOverride.value as 'easy' | 'moderate' | 'difficult' | 'unknown' }
        }
      }
    }

    // Finalize signal fusion — captures all provenance and conflicts
    fusionResult = fusionRecorder.finalize()
    console.log(`[Processor] Signal fusion: ${fusionResult.signals.length} signals tracked, ${fusionResult.conflicts.length} conflicts recorded`)
  }

  // 2.5 Extract inventory items if catalog is configured (works for any industry)
  let matchedItems: MatchedItem[] = reprice?.matchedItems ?? []

  if (!reprice && gemini && pricingRules?.itemCatalog && pricingRules.itemCatalog.length > 0 && imageAssets.length > 0) {
    console.log(`[Processor] Extracting inventory items (catalog has ${pricingRules.itemCatalog.length} items)`)

    // Build context for AI from service and catalog (works for any industry)
    const inventoryContext: InventoryDetectionContext = {
      serviceName: service.name,
      serviceDescription: service.description,
      catalogCategories: signalContext.catalogCategories,
      catalogItems: signalContext.catalogItems,
      customerNotes,
    }

    try {
      // Same photos the signal pass fetched (fetched once per quote). T-224 (A8): a run that took
      // its photo stage from an earlier delivery has not opened them yet, and opens them here.
      if (visionResumed && fetchedImages.length === 0) fetchedImages = await timer.time('images', () => fetchImages(imageAssets, env))
      const images = fetchedImages

      if (images.length > 0) {
        // Step 1: Detect items from images using service context
        const detectedItems = await timer.time('inventory', () => extractInventoryItems(gemini, images, inventoryContext))

        if (detectedItems.length > 0) {
          // Step 2: Match detected items to catalog
          matchedItems = await matchItemsToCatalog(gemini, detectedItems, pricingRules!.itemCatalog!)

          // Store detected items in signals for reference
          signals.detectedItems = detectedItems

          console.log(`[Processor] Matched ${matchedItems.length}/${detectedItems.length} items to catalog`)
        }
      }
    } catch (error) {
      console.error('[Processor] Inventory detection failed:', error)
      // Continue without inventory items. T-204: the items in the photos were not counted, so the
      // quote is held for the business.
      if (fetchedImages.length > 0) photoRead.missed('photos', failureKind(error))
    }
  }

  // 3. Calculate pricing using rules engine
  const rules = pricingRules || getDefaultPricingRules()
  const formAnswers = (quoteRequest.job_answers || []).map((a) => ({
    fieldId: a.fieldId,
    value: a.value,
  }))

  // Extract project description for addon detection
  const descriptionAnswer = quoteRequest.job_answers?.find(
    (a) => a.fieldId === '_project_description' || a.fieldId === 'description' || a.fieldId === 'notes'
  )
  const projectDescription = descriptionAnswer ? String(descriptionAnswer.value) : undefined

  // Track AI-detected addon IDs so we can mark them as autoRecommended in pricing
  const aiDetectedAddonIds = new Set<string>()
  /** T-188: the extras among them that the photos called for (the rest came from what was written) */
  const photoAddonIds = new Set<string>()
  let aiAddonDetectionRan = false

  // 3.5 AI-powered addon detection from customer description (started above,
  // in parallel with the photo work)
  const detectedDescriptionAddons = await descriptionAddonsPromise
  if (reprice) {
    // The first pass's add-on decisions stand: re-apply them, no AI
    aiAddonDetectionRan = reprice.aiAddonDetectionRan
    for (const addonId of reprice.aiDetectedAddonIds) {
      if (!formAnswers.some((a) => a.fieldId === addonId && a.value === true)) {
        formAnswers.push({ fieldId: addonId, value: true })
      }
      aiDetectedAddonIds.add(addonId)
    }
    for (const addonId of reprice.photoAddonIds ?? []) photoAddonIds.add(addonId)
  } else if (detectedDescriptionAddons && projectDescription && rules.addons && rules.addons.length > 0) {
    console.log('[Processor] Running AI addon detection on customer description')
    try {
      const detectedAddons = detectedDescriptionAddons
      // R2-6: AI detection completed — it is now the authority on which
      // addons the description implies; bare keyword matches must not charge
      aiAddonDetectionRan = true

      // Add detected addons as form answers so they get applied by pricing engine
      for (const detected of detectedAddons) {
        // Get the addon config to access label
        const addonConfig = rules.addons.find(a => a.id === detected.addonId)
        const addonLabel = addonConfig?.label || detected.addonId

        // FIX-2: Skip if addon conflicts with scope_excludes
        if (isAddonConflictingWithExcludes(detected.addonId, addonLabel, service.scope_excludes)) {
          console.log(`[Processor] Skipping addon ${detected.addonId} - conflicts with scope_excludes`)
          continue
        }

        // Skip if addon functionality is already part of the core service
        if (isAddonCoveredByService(detected.addonId, service.name, service.scope_includes, addonLabel)) {
          console.log(`[Processor] Skipping addon ${detected.addonId} - already part of core service "${service.name}"`)
          continue
        }

        // Only add if not already selected by customer
        const alreadySelected = formAnswers.some(
          (a) => a.fieldId === detected.addonId && a.value === true
        )
        if (!alreadySelected) {
          formAnswers.push({
            fieldId: detected.addonId,
            value: true,
          })
          // Track as AI-detected so pricing engine marks it as autoRecommended
          aiDetectedAddonIds.add(detected.addonId)
          console.log(`[Processor] Auto-applying addon: ${detected.addonId} - ${detected.reason}`)
        }
      }
    } catch (error) {
      console.error('[Processor] AI addon detection failed:', error)
      // Continue without AI addon detection
    }
  }

  // 3.6 AI-powered addon detection from IMAGE-detected conditions
  if (!reprice && textAi && signals.detectedConditions && signals.detectedConditions.length > 0 && rules.addons && rules.addons.length > 0) {
    console.log('[Processor] Running AI addon detection on image-detected conditions:', signals.detectedConditions)
    try {
      const availableAddons: AddonForMatching[] = rules.addons.map((a) => ({
        id: a.id,
        label: a.label,
      }))

      // Convert detected conditions to descriptive text for AI matching
      const conditionsText = signals.detectedConditions
        .map((c) => c.replace(/_/g, ' '))
        .join(', ') + ' detected in photos'

      // T-172: capped; a timeout lands in the catch below (no AI add-ons from the photos)
      const detectedAddons = await timer.time('addons', () => withAiTimeout('addons', aiCallTimeoutMs('addons', env), (signal) => detectAddonsFromDescription(
        textAi,
        service.name,
        conditionsText,
        availableAddons,
        { signal }
      )))

      // Add detected addons as form answers so they get applied by pricing engine
      for (const detected of detectedAddons) {
        // Get the addon config to access label
        const addonConfig = rules.addons.find(a => a.id === detected.addonId)
        const addonLabel = addonConfig?.label || detected.addonId

        // FIX-2: Skip if addon conflicts with scope_excludes
        if (isAddonConflictingWithExcludes(detected.addonId, addonLabel, service.scope_excludes)) {
          console.log(`[Processor] Skipping addon ${detected.addonId} from image - conflicts with scope_excludes`)
          continue
        }

        // Skip if addon functionality is already part of the core service
        if (isAddonCoveredByService(detected.addonId, service.name, service.scope_includes, addonLabel)) {
          console.log(`[Processor] Skipping addon ${detected.addonId} from image - already part of core service "${service.name}"`)
          continue
        }

        // Only add if not already selected
        const alreadySelected = formAnswers.some(
          (a) => a.fieldId === detected.addonId && a.value === true
        )
        if (!alreadySelected) {
          formAnswers.push({
            fieldId: detected.addonId,
            value: true,
          })
          // Track as AI-detected so pricing engine marks it as autoRecommended
          aiDetectedAddonIds.add(detected.addonId)
          // T-188: and that it was the photos that called for it, for the line's source
          photoAddonIds.add(detected.addonId)
          console.log(`[Processor] Auto-applying addon from image: ${detected.addonId} - ${detected.reason}`)
        }
      }
    } catch (error) {
      console.error('[Processor] AI image addon detection failed:', error)
      // Continue without AI addon detection. T-204: an extra the photos call for may be missing
      // from the price, so the quote is held for the business.
      photoRead.missed('extras', failureKind(error))
    }
  }

  // Build job data with optional quantity and matched inventory items
  const jobData = {
    ...(quoteRequest.job_quantity && { quantity: quoteRequest.job_quantity }),
    ...(matchedItems.length > 0 && { matchedItems }),
  }

  // T-223 (A1): the service's own price lines when it has any, else the rules' (an empty list is
  // none). One rule, shared with every other reader (packages/shared/src/priced-steps.ts).
  const rulesWithWorkSteps: PricingRules = {
    ...rules,
    workSteps: pricedStepsOf(service.work_steps, rules.workSteps),
  }

  // Bug #10 guard: work steps that price per-unit from an AI signal the AI
  // could NOT extract fall back to quantity 1 — structurally wrong pricing.
  // A MISSING signal is never in lowConfidenceSignals, so these previously
  // bypassed every guard (found live: 3-storey exterior priced as "1 sqm × £18").
  // Collected here (pre-pricing) and routed to customer clarification at the gate.
  const aiQuantitySteps = (rulesWithWorkSteps.workSteps || []).filter(
    (step) => step.quantitySource?.type === 'ai_signal' && step.quantitySource.signalKey
  )
  const missingQuantitySignals = aiQuantitySteps
    .filter((step) => {
      const signal = structuredSignals?.signals.find(
        (s) => s.key === step.quantitySource!.signalKey
      )
      if (!signal) return true
      const numeric = Number(String(signal.value).replace(/,/g, ''))
      return !Number.isFinite(numeric) || numeric <= 0
    })
    .map((step) => ({ signalKey: step.quantitySource!.signalKey!, stepName: step.name }))
  // T-223 (B3): exactly these, kept apart: the sizes NOBODY gave (no measurement, no answer). The list
  // above goes on to collect sizes that are only uncertain; those are a question, not a missing size.
  const sizesNobodyGave = [...missingQuantitySignals]
  /** T-224 (F1): the customer's own numbers that are outside the usual range (kept, and a reason to hold) */
  const implausibleAnswers: ImplausibleAnswer[] = []

  // T-116 Measurement Engine M5: enforce plausibility envelopes on AI-measured
  // quantities BEFORE pricing. Implausible measurements are clamped; missing
  // ones get the envelope midpoint injected (Grade-C fallback) so pricing
  // produces a sane provisional figure instead of quantity-1 — but both cases
  // still go to clarification: the envelope makes the quote sane, the customer
  // makes it exact.
  if (structuredSignals) {
    const quantityKeys = new Set(aiQuantitySteps.map((s) => s.quantitySource!.signalKey!))
    const getKnown = (key: string) =>
      structuredSignals.signals.find((s) => s.key === key)?.value

    for (const es of service.expected_signals || []) {
      if (!es.envelope || !quantityKeys.has(es.signalKey)) continue
      const envelope = computeEnvelope(es.envelope, getKnown)
      const existing = structuredSignals.signals.find((s) => s.key === es.signalKey)
      const finding = enforceEnvelope(es.signalKey, existing?.value, envelope)

      if (finding.action === 'accepted') continue

      const stepName =
        aiQuantitySteps.find((s) => s.quantitySource?.signalKey === es.signalKey)?.name ||
        es.signalKey

      // T-224 (F1): the plausibility range is for what the PHOTOS gave. A number the customer
      // gave themselves (on the form, in answer to a question, or by scanning the room) is never
      // cut to the usual range: it is priced as given (AD-002), and the quote waits for the
      // business with the reason (step 4.758). Until T-224 it was clamped like a measurement.
      if (finding.action === 'clamped' && existing && (existing.source === 'form' || existing.basis === 'scanned' || existing.basis === 'confirmed')) {
        console.log(`[Processor] ${es.signalKey}: the customer's own answer is outside the usual range (${envelope.min}-${envelope.max}); it is kept, and the quote is held for the business`)
        implausibleAnswers.push({ stepName, value: finding.originalValue ?? Number(existing.value), min: envelope.min, max: envelope.max, unit: es.unit })
        continue
      }
      console.log(
        `[Processor] Envelope ${finding.action} for ${es.signalKey}: ` +
          `${finding.originalValue ?? 'missing'} -> ${finding.effectiveValue} ` +
          `(plausible ${envelope.min}-${envelope.max})`
      )

      if (existing) {
        existing.value = finding.effectiveValue
        existing.confidence = Math.min(existing.confidence, 0.4)
        existing.evidence = `${finding.action === 'clamped' ? 'Adjusted to' : 'Estimated from'} typical range ${envelope.min}-${envelope.max} for this property`
        existing.quantityBand = { low: envelope.min, high: envelope.max }
        existing.basis = 'envelope'
      } else {
        structuredSignals.signals.push({
          key: es.signalKey,
          value: finding.effectiveValue,
          confidence: 0.4,
          source: 'inferred',
          evidence: `Estimated from typical range ${envelope.min}-${envelope.max} for this property`,
          quantityBand: { low: envelope.min, high: envelope.max },
          basis: 'envelope',
        })
      }

      // Both clamped and fallback quantities still need the customer's number
      if (!missingQuantitySignals.some((m) => m.signalKey === es.signalKey)) {
        missingQuantitySignals.push({ signalKey: es.signalKey, stepName })
      }
    }
  }

  // Calculate pricing with full trace for transparency. Wrapped in a closure so
  // T-120 interval pricing can re-run deterministically with band values.
  const priceWithSignals = (ss: ExtractedSignalsV2 | null) =>
    calculatePricingWithTrace(
      rulesWithWorkSteps,
      signals,
      ss,
      formAnswers,
      {
        // T-133: tax-exempt services skip the tax line; label defaults from region
        enabled: tenant.tax_enabled && !service.tax_exempt,
        label: regionCtx.taxLabel,
        // DB stores rate as decimal (0.20 = 20%), pricing engine expects whole number (20 = 20%)
        rate: (tenant.tax_rate || 0) * 100,
      },
      tenant.currency,
      // Pass job data with quantity and/or matched items
      Object.keys(jobData).length > 0 ? jobData : undefined,
      // Pass addon detection context
      {
        projectDescription,
        formAnswers,
      },
      // Pass AI-detected addon IDs so they get marked as autoRecommended
      aiDetectedAddonIds.size > 0 ? aiDetectedAddonIds : undefined,
      // Pass service context for addon filtering
      {
        name: service.name,
        scopeIncludes: service.scope_includes,
        // T-183: the form's own questions, so an adjustment line is named in the business's words
        fields: [...(quoteData.widgetFields || []), ...((service.draft_config?.suggestedFields as WidgetField[] | undefined) || [])],
      },
      // Config version for trace
      'v1',
      // R2-6: whether AI addon detection ran (keyword auto-apply defers to it)
      aiAddonDetectionRan
    )
  const { result: pricing, trace: pricingTrace } = priceWithSignals(structuredSignals)

  // T-183: each line says where its quantity came from (photos, the
  // customer's answer, a fixed price). Worked out once here, from the same
  // trace the takeoff is built from, and stored on the line, so the main
  // service and a section added later both carry it.
  const takeoffEntries = buildTakeoff({
    trace: pricingTrace,
    structuredSignals,
    workSteps: rulesWithWorkSteps.workSteps || [],
    ...(scanEvidenceText && { scanned: { fieldIds: scannedFieldIds, evidence: scanEvidenceText, measures: scannedMeasures } }),
    // the engine's own photo-condition extras, and the ones the photo pass added
    photoAddonIds: new Set([...photoAddonIds, ...(pricing.recommendedAddons ?? []).filter((a) => a.source === 'image_signal').map((a) => a.id)]),
  })
  pricing.breakdown = withLineSources(pricing.breakdown, takeoffEntries)

  if (section) {
    // T-179: priced by the rules engine from the service's full rules. Stop
    // here: no wording, no checks, no writes, no emails, no usage.
    return {
      success: true,
      sectionRun: {
        service,
        widgetFields: quoteData.widgetFields || [],
        rules: rulesWithWorkSteps,
        answers: formAnswers,
        pricing,
        pricingTrace,
        missingQuantitySignals: [...missingQuantitySignals],
      },
    }
  }

  console.log(`[Processor] Pricing calculated: ${pricing.currency} ${pricing.total}`)
  if (pricingTrace.trace.length > 0) {
    console.log(`[Processor] Pricing trace has ${pricingTrace.trace.length} steps`)
  }

  // T-139: state of every identification the price depends on
  const identificationChecks = structuredSignals
    ? checkIdentifications(
        identificationTargets(service.expected_signals),
        pricingReferencedKeys(rulesWithWorkSteps.workSteps, extractFormulaIdentifiers),
        structuredSignals.signals
      )
    : []
  const identificationQuestions: ClarificationQuestion[] = []
  // Unknown or weakly-guessed equipment: the provisional range spans every
  // allowed value (otherwise the customer sees only the lines that don't
  // depend on it, e.g. $300 of a $2,300–$4,100 job)
  const identificationSpread = { low: 0, high: 0 }
  for (const check of identificationChecks) {
    if (check.state === 'confirmed') continue
    let ask = check.state !== 'identified'
    if (check.target.possibleValues && check.target.possibleValues.length > 1 && structuredSignals) {
      // VOI: price every allowed value; ask only if the choice moves real money
      const totals = check.target.possibleValues.map(
        (v) =>
          priceWithSignals({
            ...structuredSignals,
            signals: [
              ...structuredSignals.signals.filter((s) => s.key !== check.target.signalKey),
              { key: check.target.signalKey, value: v, confidence: 1, source: 'inferred' as const },
            ],
          }).result.total
      )
      if (check.state !== 'identified') {
        identificationSpread.low += Math.min(...totals) - pricing.total
        identificationSpread.high += Math.max(...totals) - pricing.total
      }
      ask = ask || isQuestionWorthAsking({
        priceAtLow: Math.min(...totals),
        priceAtHigh: Math.max(...totals),
        bestTotal: pricing.total,
      }).ask
    }
    console.log(`[Processor] Identification ${check.target.signalKey}: ${check.state}${ask ? ' — asking' : ''}`)
    if (ask) {
      const question = identificationQuestion(check, identificationQuestions.length)
      if (question) identificationQuestions.push(question)
    }
  }

  // T-120 (M6): interval pricing + declared estimate grade.
  // T-121 (M7): value-of-information — ask about a quantity only when its
  // uncertainty moves real money, not when an abstract threshold trips.
  if (structuredSignals) {
    const provenance = aiQuantitySteps
      .map((step) => {
        const s = structuredSignals.signals.find(
          (x) => x.key === step.quantitySource!.signalKey
        )
        if (!s) return null
        const confirmed = s.source === 'form' || s.confidence >= 1
        return {
          signalKey: s.key,
          basis: (confirmed ? 'confirmed' : (s.basis ?? 'measured')) as QuantityProvenance['basis'],
          confidence: s.confidence,
          band: confirmed ? undefined : s.quantityBand,
          stepName: step.name,
        }
      })
      .filter((p): p is NonNullable<typeof p> => p !== null)

    // T-128 (hardcore F6): the trace knows about quantity trust the signal
    // provenance can't see — placeholder ×1 fallbacks cap the grade at C
    // ('defaulted'), and AI-operand derived quantities cap at B. Without this,
    // form/derived/legacy steps were invisible to grading and every such
    // quote claimed Grade A "this price is exact".
    const seenKeys = new Set(provenance.map((p) => p.signalKey))
    for (const t of pricingTrace.trace) {
      if (t.type !== 'work_step' || t.quantityTrusted !== false) continue
      const key = t.id || 'work_step'
      if (seenKeys.has(key)) continue
      seenKeys.add(key)
      const isDefaulted = t.quantitySource === 'legacy_fallback' || t.quantitySource === 'derived_unresolved'
      provenance.push({
        signalKey: key,
        basis: isDefaulted ? 'defaulted' : 'measured',
        confidence: isDefaulted ? 0.2 : 0.7,
        band: undefined,
        stepName: key,
      })
    }

    // T-131 (F2b): steps priced on a from-price with a stated cost band carry
    // RATE uncertainty — widen the customer-facing interval and cap the grade
    // at B (the anchor is stated, the final figure is not confirmed).
    const costBandSpread = { low: 0, high: 0 }
    for (const t of pricingTrace.trace) {
      if (t.type !== 'work_step') continue
      const bandStep = rulesWithWorkSteps.workSteps?.find((ws) => ws.id === t.id)
      const band = bandStep?.costBand
      if (!band || !(band.high > band.low) || bandStep.defaultCost <= 0) continue
      const qty = Math.abs(t.amount) / bandStep.defaultCost
      costBandSpread.low += Math.max(0, (bandStep.defaultCost - band.low) * qty)
      costBandSpread.high += Math.max(0, (band.high - bandStep.defaultCost) * qty)
      const rateKey = `${t.id}_rate`
      if (!seenKeys.has(rateKey)) {
        seenKeys.add(rateKey)
        // T-186: a price range is its own reason, not a measurement (the grade it gives is the same)
        provenance.push({ signalKey: rateKey, basis: 'rate', confidence: 0.7, band: undefined, stepName: bandStep.name })
      }
    }

    // T-139 (AD-029): equipment the price depends on, identified from labels.
    // Identified-but-unconfirmed ranks like measured (B); weak or unknown → C.
    for (const check of identificationChecks) {
      if (seenKeys.has(check.target.signalKey)) continue
      seenKeys.add(check.target.signalKey)
      provenance.push({ ...identificationProvenance(check), band: undefined, stepName: check.target.description })
    }

    const gradeResult = computeEstimateGrade(provenance)
    const banded = provenance.filter((p) => p.band && p.basis !== 'confirmed')

    let rangeLow: number | undefined
    let rangeHigh: number | undefined
    if (banded.length > 0) {
      const withValues = (overrides: Record<string, number>): ExtractedSignalsV2 => ({
        ...structuredSignals,
        signals: structuredSignals.signals.map((s) =>
          overrides[s.key] !== undefined ? { ...s, value: overrides[s.key]! } : s
        ),
      })
      const lowOverrides: Record<string, number> = {}
      const highOverrides: Record<string, number> = {}
      for (const b of banded) {
        lowOverrides[b.signalKey] = b.band!.low
        highOverrides[b.signalKey] = b.band!.high
      }
      rangeLow = priceWithSignals(withValues(lowOverrides)).result.total
      rangeHigh = priceWithSignals(withValues(highOverrides)).result.total

      for (const b of banded) {
        if (missingQuantitySignals.some((m) => m.signalKey === b.signalKey)) continue
        const lowTotal = priceWithSignals(withValues({ [b.signalKey]: b.band!.low })).result.total
        const highTotal = priceWithSignals(withValues({ [b.signalKey]: b.band!.high })).result
          .total
        const voi = isQuestionWorthAsking({
          priceAtLow: lowTotal,
          priceAtHigh: highTotal,
          bestTotal: pricing.total,
        })
        if (voi.ask) {
          console.log(
            `[Processor] VOI: asking about ${b.signalKey} — price spread ${voi.spread} clears the bar`
          )
          missingQuantitySignals.push({ signalKey: b.signalKey, stepName: b.stepName })
        } else {
          console.log(
            `[Processor] VOI: not asking about ${b.signalKey} — spread ${voi.spread} below bar`
          )
        }
      }
    }

    // T-131 (F2b): rate bands widen whatever interval quantity bands produced
    if (costBandSpread.low > 0 || costBandSpread.high > 0) {
      rangeLow = Math.max(0, Math.round(((rangeLow ?? pricing.total) - costBandSpread.low) * 100) / 100)
      rangeHigh = Math.round(((rangeHigh ?? pricing.total) + costBandSpread.high) * 100) / 100
    }
    // T-139: unidentified equipment widens it across the allowed values
    if (identificationSpread.low !== 0 || identificationSpread.high !== 0) {
      rangeLow = Math.max(0, Math.round(((rangeLow ?? pricing.total) + identificationSpread.low) * 100) / 100)
      rangeHigh = Math.round(((rangeHigh ?? pricing.total) + identificationSpread.high) * 100) / 100
    }

    pricing.estimate = {
      grade: gradeResult.grade,
      label: gradeResult.label,
      description: gradeResult.description,
      // T-186: why it is not confirmed, so the sentence under the price is built from what is true
      reasons: gradeResult.reasons ?? [],
      ...(rangeLow !== undefined &&
        rangeHigh !== undefined &&
        rangeLow !== rangeHigh && {
          rangeLow: Math.round(rangeLow * 100) / 100,
          rangeHigh: Math.round(rangeHigh * 100) / 100,
        }),
    }
    console.log(
      `[Processor] Estimate grade: ${gradeResult.grade} (${gradeResult.label})` +
        (rangeLow !== undefined ? ` range ${rangeLow}-${rangeHigh}` : '')
    )
  }

  // 3.5 Check for image vs form condition discrepancy
  const conditionDiscrepancy = detectConditionDiscrepancy(signals, quoteRequest.job_answers || [])
  if (conditionDiscrepancy) {
    pricing.notes.push(conditionDiscrepancy.note)
    console.log(`[Processor] Condition discrepancy detected: ${conditionDiscrepancy.note}`)
  }

  // 3.5.1 ISSUE-1 FIX: Detect form vs description conflicts
  // When form says "Urgent" but description says "3-4 weeks", flag it for business review
  // Note: Form value is still used (AD-007) but we surface the conflict
  if (structuredSignals) {
    const formDescriptionConflicts = detectFormDescriptionConflicts(
      quoteRequest.job_answers || [],
      structuredSignals.signals,
      quoteData.widgetFields || []
    )
    if (formDescriptionConflicts.length > 0) {
      for (const conflict of formDescriptionConflicts) {
        pricing.notes.push(conflict.warning)
        console.log(`[Processor] Form/description conflict detected: ${conflict.fieldId} - form="${conflict.formValue}", description="${conflict.inferredValue}"`)
      }
    }
  }

  // 3.6 Detect unused signals and generate AI recommendations. Runs in
  // parallel with wording and cross-service detection (independent inputs);
  // awaited before validation, which reviews all three.
  const recommendationsPromise = (async (): Promise<SignalRecommendation[]> => {
    if (reprice) return reprice.signalRecommendations
    if (!structuredSignals || structuredSignals.signals.length === 0 || !textAi) return []
    // Find signals extracted by AI but not used in pricing
    // Pass form answers and widget fields to filter out numeric signals that customer already provided
    const unusedSignals = findUnusedSignals(
      structuredSignals.signals,
      pricingTrace,
      quoteRequest.job_answers || [],
      quoteData.widgetFields || []
    )
    if (unusedSignals.length === 0) {
      console.log('[Processor] All extracted signals were used in pricing')
      return []
    }
    console.log(`[Processor] Found ${unusedSignals.length} unused signals: ${unusedSignals.map(s => s.key).join(', ')}`)
    try {
      const recommendations = await timer.time('recommendations', () => generateSignalRecommendations(
        textAi,
        unusedSignals,
        service.name,
        {
          workSteps: service.work_steps,
          serviceDescription: service.description,
        }
      ))
      console.log(`[Processor] Generated ${recommendations.length} signal recommendations`)
      return recommendations
    } catch (error) {
      console.error('[Processor] Failed to generate signal recommendations:', error)
      // Continue without recommendations
      return []
    }
  })()

  // 4. Generate wording
  let content: QuoteContent

  // Build form answers with labels for wording context
  const formAnswersForWording = buildFormAnswersWithLabels(
    quoteRequest.job_answers,
    quoteData.widgetFields || []
  )

  // FIX-6: Extract error code from structured signals if present
  // Common error code signal keys: error_code, boiler_error_code, fault_code, display_code
  let errorCode: string | undefined
  if (structuredSignals?.signals) {
    const errorCodeSignal = structuredSignals.signals.find(s =>
      s.key === 'error_code' ||
      s.key === 'boiler_error_code' ||
      s.key === 'fault_code' ||
      s.key === 'display_code' ||
      s.key.includes('error') && typeof s.value === 'string'
    )
    if (errorCodeSignal && typeof errorCodeSignal.value === 'string') {
      errorCode = errorCodeSignal.value
      console.log(`[Processor] Error code detected: ${errorCode}`)
    }
  }

  // Learning context if available (for AI wording improvement). Asked for early (T-224, C5).
  const learningContext = await learningContextPromise
  if (learningContext) console.log('[Processor] Including learning context from business editing patterns')

  // Build wording context with service profile data
  const wordingContext: WordingContext = {
    businessName: tenant.name,
    serviceName: service.name,
    serviceDescription: service.description,
    scopeIncludes: service.scope_includes,
    scopeExcludes: service.scope_excludes,
    defaultAssumptions: service.default_assumptions,
    customerName: quoteRequest.customer_name,
    jobAddress: quoteRequest.job_address,
    signals,
    pricing,
    formAnswers: formAnswersForWording,
    projectDescription, // Customer's detailed project description
    errorCode, // FIX-6: Pass error code to wording for contextual notes
    learningContext, // Learning context from amendment patterns
    regionGuidance: regionPromptBlock(regionCtx), // T-133
  }

  // 4.5 Cross-service detection was started early (T-224, A6): see `crossServiceDetectionPromise`
  // above, beside the add-on detection. It reads only the customer's note.

  // T-179: what else the customer asked for is known before the wording is
  // written (the detection started earlier and reads only the note), so the
  // wording can leave it out: it is offered on the page, not excluded.
  if (!reprice) {
    const early = await crossServiceDetectionPromise
    const mentioned = [
      ...early.services.map((rec) => ({ words: rec.words, serviceName: rec.serviceName })),
      ...early.notOffered.map((item) => ({ words: item.words })),
    ]
    if (mentioned.length > 0) wordingContext.alsoAsked = mentioned
  }

  if (reprice) {
    // The provisional wording shown with the range stands; prices in it come
    // from the pricing block, which is rebuilt below
    content = reprice.content
  } else if (textAi) {
    console.log('[Processor] Generating wording with Gemini')
    try {
      // T-172: capped; a timeout uses the template wording, as any failure does
      content = await timer.time('wording', () => withAiTimeout('wording', aiCallTimeoutMs('wording', env), (signal) => generateWording(textAi, wordingContext, { signal })))
    } catch (error) {
      console.error('[Processor] Wording generation failed, using fallback:', error)
      content = generateWordingFallback(wordingContext)
    }
  } else {
    console.log('[Processor] Generating wording without AI')
    content = generateWordingFallback(wordingContext)
  }

  // T-122: attach the quantity takeoff (measurement audit trail, customer-facing)
  // and the human-facing estimate reference to the document content
  content.takeoff = takeoffEntries
  content.reference = buildReference(quoteId, new Date().getFullYear())

  // 4.5 Detect cross-service mentions and calculate pricing (with AI + keyword fallback)
  // Skip if triage says no cross-service check needed
  const crossServiceRecommendations = await crossServiceDetectionPromise
  let signalRecommendations = await recommendationsPromise

  if (!reprice && !triageDecision.crossServiceCheck) {
    console.log('[Processor] Cross-service detection skipped by triage')
  }

  // Quotes made before T-179 carried a rough estimate for each other service
  // ("Other services you mentioned"). A reprice of one keeps what it had;
  // new quotes carry `alsoAsked` instead and this stays empty.
  const crossServicePricing: CrossServicePricing[] = reprice ? [...reprice.crossServicePricing] : []

  // T-179 (AD-061): what else the customer asked for. Each other service
  // they asked for is priced as a section the customer can add: by the rules
  // engine, from that service's own rules, with no AI. Here we only work out
  // where each stands: a price when nothing more needs asking, or the
  // service's own questions (pre-filled from the note for the customer to
  // confirm). Nothing is added to this quote's price.
  const alsoAsked: AlsoAsked[] = reprice ? alsoAskedOf(reprice.content) : []
  if (!reprice && (crossServiceRecommendations.services.length > 0 || crossServiceRecommendations.notOffered.length > 0)) {
    console.log(`[Processor] The customer also asked for ${crossServiceRecommendations.services.length} other services and ${crossServiceRecommendations.notOffered.length} things the business does not offer`)
    const noteAi = sectionStandInAi(env) ?? textAi
    // T-224 (C5): each other service is prepared beside the others (its price from its own rules,
    // then its questions pre-filled from the note), not one after another. The order the customer
    // sees is the order they were found in, as before.
    const prepared = await Promise.all(
      crossServiceRecommendations.services.slice(0, MAX_ADDED_SECTIONS).map(async (rec): Promise<AlsoAsked | null> => {
        try {
          const priced = await priceSection(supabase, env, { quoteId, serviceId: rec.serviceId })
          // KC-002: a service with no price configured (or a price of nothing) is never offered
          if (!priced.ok) {
            console.log(`[Processor] Not offering ${rec.serviceName} as a section: ${priced.reason}`)
            return null
          }
          let questions = priced.ready ? [] : priced.questions
          const waits = sectionPriceWaits(reviewModeOf(service), priced.reviewMode)
          if (questions.length > 0 && noteAi && projectDescription) {
            const prefill = await prefillSectionAnswers(noteAi, priced.serviceName, questions, projectDescription)
            questions = questions.map((q) => (prefill[q.key] !== undefined ? { ...q, prefill: prefill[q.key] } : q))
          }
          return {
            id: `also_${rec.serviceId}`,
            words: rec.words,
            serviceId: rec.serviceId,
            serviceName: priced.serviceName,
            state: 'offered',
            // a service the business approves first shows the customer no price, on the card or once added
            ...(waits ? { priceOnApproval: true } : priced.ready ? { price: priced.section.subtotal } : {}),
            ...(!priced.ready && { questions }),
          }
        } catch (error) {
          console.error(`[Processor] Could not prepare ${rec.serviceName} as a section:`, error instanceof Error ? error.name : 'unknown error')
          return null
        }
      })
    )
    for (const offer of prepared) if (offer) alsoAsked.push(offer)
    // Something the business does not offer: never a price, only the customer's words
    crossServiceRecommendations.notOffered.forEach((item, i) => {
      alsoAsked.push({ id: `also_other_${i + 1}`, words: item.words, serviceId: null, state: 'not_offered' })
    })
  }
  // On the content, so the clarification round and the final store both carry it
  if (alsoAsked.length > 0) content.alsoAsked = alsoAsked
  // … and the main service's wording never says a service the customer can add here is "not included"
  if (!reprice) {
    const offered = alsoAsked.filter((a) => a.state === 'offered' && a.serviceName)
    if (offered.length > 0) content = withoutMentionsOf(content, offered.map((a) => a.serviceName as string), offered.map((a) => a.words))
  }

  // 4.6 Evaluate confidence-based fallbacks
  const fallbackResult = evaluateFallback(service, signals, structuredSignals, pricing.total)

  // Add fallback notes to pricing
  if (fallbackResult.additionalNotes && fallbackResult.additionalNotes.length > 0) {
    pricing.notes.push(...fallbackResult.additionalNotes)
  }

  // Determine initial status based on fallback
  let finalStatus: 'pending_review' | 'sent' = fallbackResult.statusOverride || 'sent'

  if (fallbackResult.triggered) {
    console.log(`[Processor] Fallback mode: ${fallbackResult.mode}, status: ${finalStatus}`)
  }

  // 4.7 Check the quote. T-166 (AD-049): the checker flags, it never corrects.
  // It is handed a copy of the priced quote, and the only thing its answer
  // can change is whether the quote is held for the business to review
  // (`finalStatus`). The price, the lines, the notes and the wording are what
  // the engine and the wording step produced.
  let validationResult: ValidationResult | undefined
  let validationOutcome: ValidationOutcome = 'passed'

  // Get validation settings from tenant (or use defaults)
  const validationSettings: ValidationSettings = (tenant as unknown as { validation_settings?: ValidationSettings }).validation_settings
    || getDefaultValidationSettings()

  // Reprice: the first pass already validated this quote's scope and wording;
  // only its review demand carries over (no AI on the reprice path)
  let validationRequiresReview = reprice?.validationRequiresReview ?? false
  // T-223 (A2): a critical finding holds the quote, and this is the sentence the business reads
  let checkerHoldReason: string | null = reprice?.checkerHoldReason ?? null
  if (validationRequiresReview) finalStatus = 'pending_review'

  if (!reprice && textAi && validationSettings.enabled) {
    console.log('[Processor] Running quote validation')

    try {
      // Build customer request context
      const customerRequestContext: CustomerRequestContext = {
        formAnswers: quoteRequest.job_answers || [],
        customerDescription: projectDescription,
        photoCount: quoteData.assets.filter(a => a.type === 'image').length,
      }

      // Build service config for validation
      const serviceConfigForValidation: ServiceConfigForValidation = {
        serviceName: service.name,
        serviceDescription: service.description,
        scopeIncludes: service.scope_includes,
        scopeExcludes: service.scope_excludes,
        defaultAssumptions: service.default_assumptions,
        workSteps: service.work_steps,
        addons: rules.addons,
        multipliers: rules.multipliers,
        // T-172: the money settings the engine priced with, so a correct quote
        // is not flagged for its base fee, minimum charge, tax or currency.
        // The same values the engine was given above; nothing is set here.
        pricingSettings: {
          currency: pricing.currency,
          locale: regionCtx.locale,
          baseFee: rules.baseFee || 0,
          minimumCharge: rules.minimumCharge || 0,
          tax: {
            enabled: Boolean(tenant.tax_enabled && !service.tax_exempt),
            label: regionCtx.taxLabel,
            ratePercent: taxRatePercent(tenant.tax_rate),
          },
        },
      }

      // Build quote data for validation
      // A copy: nothing the checker does can reach the quote that is stored
      const quoteForValidation: GeneratedQuoteForValidation = structuredClone({
        pricing,
        content,
        signalRecommendations,
        crossServicePricing,
        structuredSignals: structuredSignals || undefined,
      })

      // Run validation
      // T-172: capped. A timeout lands in the catch below: the quote goes on as
      // priced, unchecked, and no log row is written for a check that did not finish.
      validationResult = await timer.time('validation', () => withAiTimeout('checker', aiCallTimeoutMs('checker', env), (signal) => validateQuote(
        textAi,
        quoteForValidation,
        customerRequestContext,
        serviceConfigForValidation,
        quoteData.widgetFields,
        { signal }
      )))

      console.log(`[Processor] Validation result: ${validationResult.overallStatus}, ${validationResult.issues.length} issues found`)

      if (validationResult.issues.length > 0) {
        console.log(`[Processor] Validation issues: ${validationResult.summary.criticalCount} critical, ${validationResult.summary.highCount} high, ${validationResult.summary.mediumCount} medium, ${validationResult.summary.lowCount} low`)

        // Determine outcome. T-223 (A2): only a critical finding holds a quote, and only one that
        // stands (a finding the quote itself proves wrong is neither shown nor a reason to hold).
        const critical = criticalFindings(validationResult.issues, pricing.breakdown)
        const outcomeDecision = determineValidationOutcome(validationResult, validationSettings, pricing.total, critical.length)
        validationOutcome = outcomeDecision.outcome
        checkerHoldReason = criticalHoldReason(critical)

        // Override status if validation requires review
        if (outcomeDecision.statusOverride) {
          finalStatus = outcomeDecision.statusOverride
          validationRequiresReview = outcomeDecision.statusOverride === 'pending_review'
          console.log(`[Processor] Status overridden by validation: ${finalStatus}`)
        }
      }

      // Log validation to database (async, don't block)
      logValidationResult(supabase, {
        quoteId,
        tenantId: quoteData.quote.tenant_id,
        serviceId: quoteData.quote.service_id,
        inputSnapshot: {
          formAnswers: Object.fromEntries((quoteRequest.job_answers || []).map(a => [a.fieldId, a.value])),
          customerDescription: projectDescription || '',
          photoCount: quoteData.assets.filter(a => a.type === 'image').length,
          // T-172: marks a check made with the business's money settings; the
          // dashboard shows findings only from rows that carry it
          serviceConfigVersion: CHECKER_SETTINGS_VERSION,
        },
        originalQuoteSnapshot: {
          total: pricing.total,
          breakdown: pricing.breakdown,
          scopeSummary: content.scopeSummary || '',
          assumptions: content.assumptions || [],
          exclusions: content.exclusions || [],
          notes: pricing.notes || [],
          potentialWork: signalRecommendations,
          crossServices: crossServicePricing,
        },
        validationResult,
        outcome: validationOutcome,
      }).catch(err => {
        console.error('[Processor] Failed to log validation result:', err)
      })
    } catch (error) {
      // The error is the call's name and cap, or the provider's error: never the customer's text
      console.error('[Processor] Quote validation failed:', error instanceof Error ? error.message : 'unknown error')
      // Continue without validation - don't block the quote
    }
  }

  // 4.7 T-148: repair banned customer words in the generated wording, before
  // anything is stored for the customer (clarification round, shown-early
  // estimate, auto-send). The guard is pure, so a clean quote costs nothing;
  // only when it trips does the first pass make ONE rewrite call (the
  // reprice path runs no AI and goes straight to removing the sentence).
  // Text the business typed itself is masked and never touched.
  const wordingRepair = await timer.time('wording_repair', () => repairCustomerWording(
    { ...content, signalRecommendations, crossServicePricing },
    {
      businessPhrases: businessPhrasesFrom({
        serviceName: service.name,
        serviceDescription: service.description,
        scopeIncludes: service.scope_includes,
        scopeExcludes: service.scope_excludes,
        defaultAssumptions: service.default_assumptions,
        addonLabels: (rules.addons || []).map((a) => a.label),
        workStepNames: (rulesWithWorkSteps.workSteps || []).map((ws) => ws.name),
      }),
      path: reprice ? 'reprice' : 'generation',
      ...(!reprice && textAi && { rewrite: createSentenceRewriter(textAi) }),
    }
  ))
  const { signalRecommendations: repairedRecs, crossServicePricing: repairedCross, ...repairedContent } = wordingRepair.wording
  Object.assign(content, repairedContent)
  signalRecommendations = repairedRecs ?? signalRecommendations
  crossServicePricing.length = 0
  crossServicePricing.push(...(repairedCross ?? []))
  const wordingUnresolved = wordingRepair.unresolved

  // T-180 follow-up: the wording names another offered service, yet the quote has no card for it.
  // The wording model read the note as asking for that service and detection returned nothing.
  // Logged and kept on the trace (business-only); the quote itself is not changed. No customer
  // words are logged, only the ids.
  if (!section) {
    const missed = namedWithoutACard(content, quoteData.otherServices ?? [], content.alsoAsked ?? [])
    if (missed.length > 0) {
      pricingTrace.detectionMiss = { serviceIds: missed.map((s) => s.id) }
      console.warn(`[Processor] DETECTION MISS on ${quoteId}: the wording names ${missed.map((s) => s.id).join(', ')} but the quote has no card for it`)
    }
  }
  if (wordingRepair.record.found > 0) {
    // Business-only: the dashboard trace page shows it; the public API never reads the trace
    pricingTrace.wordingRepair = wordingRepair.record
    console.log(
      `[Processor] T-148 wording repair: ${wordingRepair.record.found} sentence(s), ` +
      `${wordingRepair.record.rewritten.length} rewritten, ${wordingRepair.record.removed.length} removed, ` +
      `${wordingUnresolved.length} unresolved`
    )
  }

  // 4.75 Quality Gate: evaluate quote quality and decide on next action
  let qualityGateResult: QualityGateResult | undefined
  const clarificationCount = (quoteData.quote as unknown as { clarification_count?: number }).clarification_count ?? 0

  // R3-1: the wording layer flagged that photos/description contradict a
  // customer-stated price driver (e.g. 2 hours booked, photos show a 4-hour
  // job). A stated-but-doubted quantity must never carry Grade A "exact".
  // Once the customer has answered the clarification round, a doubt about a
  // stated quantity is resolved: their confirmed number must not be capped
  // back to Grade B (production smoke test 2026-11-08, US quote).
  const quantityConcern = clarAnswers.length > 0 ? undefined : (content.quantityConcern || '').trim() || undefined
  const quantityConcernFieldId = quantityConcern ? (content.quantityConcernFieldId || '').trim() || undefined : undefined
  if (quantityConcern && pricing.estimate && pricing.estimate.grade === 'A') {
    // T-186: entered as what it is, a typed quantity that is doubted. It was entered as a
    // measurement, so the business read "measured from the photos" about a number it typed.
    const capped = computeEstimateGrade([
      { signalKey: 'stated_quantity_concern', basis: 'doubted', confidence: 0.7 },
    ])
    pricing.estimate = {
      ...pricing.estimate,
      grade: capped.grade,
      label: capped.label,
      description: capped.description,
      reasons: capped.reasons ?? [],
    }
    console.log(`[Processor] R3-1: grade capped to ${capped.grade} — ${quantityConcern}`)
  }

  // Grade A requires confirmed price-driving facts. An all-fixed-amount price
  // confirms nothing about this job, so with a site visit still recommended it
  // is capped at B (production test 2026-11-09: flat $4,550 AC replacement
  // shown as "Grade A, this price is exact").
  if (pricing.estimate && pricing.estimate.grade === 'A') {
    const flatCapped = capFlatRateGrade(pricing.estimate, {
      priceDependsOnJobFacts: priceDependsOnJobFacts(pricingTrace.trace, rulesWithWorkSteps.workSteps || []),
      siteVisitRecommended: Boolean(signals.siteVisitRecommended),
    })
    if (flatCapped.grade !== pricing.estimate.grade) {
      pricing.estimate = { ...pricing.estimate, ...flatCapped }
      console.log('[Processor] Flat-rate price with a site visit recommended: grade capped to B')
    }
  }

  if (missingQuantitySignals.length > 0) {
    console.log(
      `[Processor] Unpriceable quantity signals (missing/unusable): ${missingQuantitySignals
        .map((m) => `${m.signalKey} (for "${m.stepName}")`)
        .join(', ')}`
    )
  }

  // T-127 (hardcore F3): work-step lines whose quantity DEFAULTED to 1 —
  // unanswered form field, unresolvable derived formula, or legacy fallback.
  // These prices are placeholders (the £85 "fence" that should be £1,700), so
  // they feed the clarification gate like missing AI-signal quantities do.
  // VOI bar: worth asking if a plausible quantity (up to ~10 units) would move
  // the total past max(£75, 10%).
  const defaultedQuantitySteps: Array<{ askKey: string; stepName: string; leftOut?: boolean }> = []
  /** T-224 (F1): lines priced at one unit because the quantity their own configuration names was never given */
  const quantitiesNobodyGave: Array<{ stepName: string }> = []
  for (const traceStep of pricingTrace.trace) {
    if (traceStep.type !== 'work_step') continue
    if (traceStep.quantitySource !== 'legacy_fallback' && traceStep.quantitySource !== 'derived_unresolved') continue
    const step = rulesWithWorkSteps.workSteps?.find((ws) => ws.id === traceStep.id)
    if (!step) continue
    let askKey: string | undefined
    if (step.quantitySource?.type === 'form_field' && step.quantitySource.fieldId) {
      askKey = step.quantitySource.fieldId
    } else if (step.quantitySource?.type === 'derived' && step.quantitySource.formula) {
      const idents = extractFormulaIdentifiers(step.quantitySource.formula) || []
      askKey = idents.find((id) => !formAnswers.some((a) => a.fieldId === id)) ?? idents[0]
    } else {
      // Legacy step (no quantitySource): the engine honours a direct form
      // answer keyed by the step id, so the clarify round can close the loop
      askKey = step.id
    }
    if (!askKey) continue
    // T-224 (F1): the bar below assumes a quantity of at most ten, so a rate under about 8.34 a unit was
    // never asked about and the quote went out priced at ONE unit. A line whose own quantity was never
    // given is always asked about. The bar stays for a line with no quantity source of its own.
    const placeholder = pricedAtPlaceholder(traceStep, step)
    const { ask } = placeholder
      ? { ask: true }
      : isQuestionWorthAsking({ priceAtLow: pricing.total, priceAtHigh: pricing.total + step.defaultCost * 9, bestTotal: pricing.total })
    if (ask) defaultedQuantitySteps.push({ askKey, stepName: step.name })
    if (placeholder) quantitiesNobodyGave.push({ stepName: step.name })
  }
  // T-204: an optional number question left empty counts as 0, never 1, so such a line is not in the
  // trace at all. It is still asked about on the same terms as a placeholder was (T-127): worth asking
  // if a plausible quantity would move the total. A line marked "empty means none" is never asked about.
  for (const unanswered of pricing.unansweredOptional ?? []) {
    if (defaultedQuantitySteps.some((d) => d.askKey === unanswered.fieldId)) continue
    const step = rulesWithWorkSteps.workSteps?.find((ws) => ws.id === unanswered.stepId)
    if (!step) continue
    const { ask } = isQuestionWorthAsking({
      priceAtLow: pricing.total,
      priceAtHigh: pricing.total + step.defaultCost * 10,
      bestTotal: pricing.total,
    })
    if (ask) defaultedQuantitySteps.push({ askKey: unanswered.fieldId, stepName: step.name, leftOut: true })
  }
  if (defaultedQuantitySteps.length > 0) {
    console.log(
      `[Processor] Defaulted-quantity steps (priced at placeholder ×1): ${defaultedQuantitySteps
        .map((d) => `${d.stepName} (ask: ${d.askKey})`)
        .join(', ')}`
    )
  }

  // T-148: wording the repair could not clean goes to the business, never to
  // a clarification round the customer would read it in
  const wordingReason = wordingUnresolved.length > 0 ? `The estimate's wording uses a word customers should not see (${wordingUnresolved[0]}). Edit the wording, then approve.` : null
  // T-222 (items 13, 17): a request for a service without a working price, or for a "menu" service
  // with none of its counts answered, is never sent by itself: it is held for the business with
  // the reason, the customer is not asked anything and sees no price (price-hold.ts). Decided from
  // the rules and the answers alone, so a service saved before these rules existed is held too.
  const held = priceHold({
    rules: rulesWithWorkSteps,
    fields: [...(quoteData.widgetFields || []), ...((service.draft_config?.suggestedFields as WidgetField[] | undefined) || [])] as MatchField[],
    answers: formAnswers,
  })
  if (held) {
    finalStatus = 'pending_review'
    qualityGateResult = {
      action: 'require_review',
      reason: [held.reason, photoRead.failed ? photosUnreadReason(photoRead.record(), wordingReason) : wordingReason].filter(Boolean).join(' '),
      evaluatedAt: new Date().toISOString(),
    }
    console.log(`[Processor] Held for the business: ${held.why === 'not_priced' ? 'the service has no working price' : "none of the service's optional counts was answered"}`)
  } else if (photoRead.failed) {
    // T-204 (item 29): the photos could not be read. The price was worked out without them, so it
    // goes to the business and nowhere else: no clarification round, no "shown early", no send.
    finalStatus = 'pending_review'
    qualityGateResult = {
      action: 'require_review',
      reason: photosUnreadReason(photoRead.record(), wordingReason),
      evaluatedAt: new Date().toISOString(),
    }
  } else if (wordingReason) {
    finalStatus = 'pending_review'
    qualityGateResult = {
      action: 'require_review',
      reason: wordingReason,
      evaluatedAt: new Date().toISOString(),
    }
  } else if (pricing.creditsOverPrice) {
    // T-224 (F1): the credits came to more than the price. The engine held every figure at zero
    // (never below) and says by how much. The quote waits for the business with that reason, and
    // with what else explains it: a line priced at one unit because nobody gave its size or
    // quantity can be why the credit is the larger.
    finalStatus = 'pending_review'
    qualityGateResult = {
      action: 'require_review',
      reason: [
        creditsOverPriceReason(formatMoney(pricing.creditsOverPrice.by, pricing.currency, regionCtx.locale)),
        missingSizeHoldReason(sizesNobodyGave, allImageAssets.length > 0),
        missingQuantityHoldReason(quantitiesNobodyGave),
      ].filter(Boolean).join(' '),
      evaluatedAt: new Date().toISOString(),
    }
    console.log('[Processor] Held for the business: credits came to more than the price')
  } else if (structuredSignals && textAi) {
    try {
      qualityGateResult = await timer.time('quality_gate', () => evaluateQualityGate(
        {
          structuredSignals,
          fusionResult,
          pricing,
          clarificationCount,
          serviceName: service.name,
          hasPhotos: allImageAssets.length > 0,
          missingQuantitySignals,
          // T-127: placeholder ×1 quantities that must be clarified in-flow
          defaultedQuantitySteps,
          // T-139: equipment identification to confirm or ask (built by code)
          identificationQuestions,
          // R3-1: stated-quantity doubt from the wording layer. T-188: asked with choices the gate builds
          // from the doubted answer's own field and the line it prices (agents/question-choices.ts)
          quantityConcern: quantityConcern
            ? {
                reason: quantityConcern,
                fieldId: quantityConcernFieldId,
                suggested: (content.quantityConcernSuggestedValue || '').trim() || undefined,
                // T-204: the same doubt as the customer is asked it, in plain words (checked by the gate before use)
                customerQuestion: (content.quantityConcernQuestion || '').trim() || undefined,
              }
            : undefined,
          // T-188: who answers (a quote the business made asks the business), and what choices are built from
          audience: isMadeByBusiness(quoteRequest.source_json) ? 'business' : 'customer',
          choiceContext: {
            fields: [
              ...((quoteData.widgetFields as QuestionField[] | undefined) || []),
              ...((service.draft_config?.suggestedFields as QuestionField[] | undefined) || []),
            ],
            workSteps: rulesWithWorkSteps.workSteps || [],
            addons: (rules.addons || []).map((a) => ({ id: a.id, label: a.label })),
            answers: formAnswers,
            allowedValues: Object.fromEntries((service.expected_signals || []).filter((es) => es.possibleValues?.length).map((es) => [es.signalKey, es.possibleValues!])),
          },
          // T-126 send-guard inputs
          workStepsConfigured: rulesWithWorkSteps.workSteps?.length ?? 0,
          workStepLinesPriced: pricingTrace.trace.filter((t) => t.type === 'work_step').length,
          // R2-3: mandatory steps the compiler priced at £0 (inexpressible)
          zeroCostSteps: (rulesWithWorkSteps.workSteps || [])
            .filter((ws) => !ws.optional && ws.costType !== 'percent' && (ws.defaultCost ?? 0) <= 0)
            .map((ws) => ws.name),
        },
        textAi
      ))

      console.log(`[Processor] Quality gate: ${qualityGateResult.action}`)

      if (qualityGateResult.action === 'ask_clarification' && qualityGateResult.questions) {
        // T-203: nothing is saved from a run in which a model was busy on every provider
        busy.throwIfExhausted()
        // Set status to awaiting_clarification, store questions, return early
        const { error: clarifyError } = await supabase
          .from('quotes')
          .update({
            status: 'awaiting_clarification',
            clarification_questions_json: qualityGateResult.questions,
            quality_gate_json: qualityGateResult,
            // Signals + the first pass's AI outputs, so the reprice after the
            // customer's answer is deterministic (no AI, no photos)
            signals_json: withRepriceSnapshot(structuredSignals, {
              version: 1,
              legacySignals: signals,
              matchedItems,
              aiDetectedAddonIds: [...aiDetectedAddonIds],
              photoAddonIds: [...photoAddonIds],
              aiAddonDetectionRan,
              signalRecommendations,
              crossServicePricing,
              validationRequiresReview,
              ...(checkerHoldReason && { checkerHoldReason }),
              firstPass: { aiUsage: aiUsage.summary(), timings: timer.summary(), ...(calibrationUsed.length > 0 && { measurementCalibration: calibrationUsed }) },
            }),
            pricing_trace_json: { ...pricingTrace, aiUsage: aiUsage.summary(), timings: timer.summary(), ...(calibrationUsed.length > 0 && { measurementCalibration: calibrationUsed }), ...(visionResumed && { photoStageReused: true }) }, // T-135, T-223, T-224
            triage_json: triageDecision,
            // T-109 range-first: store provisional pricing + content so the
            // customer sees an estimated range immediately instead of nothing
            pricing_json: pricing,
            content_json: content,
          })
          .eq('id', quoteId)

        if (clarifyError) {
          console.error('[Processor] Failed to set clarification status:', clarifyError)
        } else {
          console.log(`[Processor] Quote ${quoteId} awaiting clarification (${qualityGateResult.questions.length} questions)`)
          // T-224 (A8): stored; the reprice snapshot carries the photo results from here
          if (visionKept) await clearVisionCheckpoint(supabase, quoteId)
          // TODO: Send clarification email when email integration is configured
          return { success: true, signals, structuredSignals, pricing, pricingTrace, content }
        }
      } else if (qualityGateResult.action === 'require_review') {
        finalStatus = 'pending_review'
        console.log(`[Processor] Quality gate requires review: ${qualityGateResult.reason}`)
      }
    } catch (error) {
      console.error('[Processor] Quality gate evaluation failed:', error)
      // Continue without quality gate — don't block the quote
    }
  }

  // 4.755 T-223 (A2): a critical finding of the checker. The quote is held for the business with
  // the finding in one sentence, whatever the service's send setting is (a held quote is never
  // shown early either: decideReviewHold below). The price is the engine's; nothing was changed.
  if (checkerHoldReason && qualityGateResult?.action !== 'ask_clarification') {
    finalStatus = 'pending_review'
    qualityGateResult = {
      action: 'require_review',
      reason: [qualityGateResult?.action === 'require_review' ? qualityGateResult.reason : null, checkerHoldReason].filter(Boolean).join(' '),
      evaluatedAt: new Date().toISOString(),
    }
    console.log('[Processor] Held for the business: the checker found a critical problem')
  }

  // 4.757 T-223 (B3): a size nobody gave. The quality gate asks the customer for it when there is
  // a model to ask with; when nothing asked (no model, a busy provider, a gate that failed), the
  // quote must not go out priced at one unit or a typical figure. It waits for the business.
  if (finalStatus === 'sent' && qualityGateResult?.action !== 'ask_clarification' && sizesNobodyGave.length > 0) {
    const sizeReason = missingSizeHoldReason(sizesNobodyGave, allImageAssets.length > 0)
    if (sizeReason) {
      finalStatus = 'pending_review'
      qualityGateResult = { action: 'require_review', reason: sizeReason, evaluatedAt: new Date().toISOString() }
      console.log(`[Processor] Held for the business: ${sizesNobodyGave.length} size(s) nobody gave`)
    }
  }

  // 4.7575 T-224 (F1): a quantity nobody gave, on a line that takes it from a question or a formula.
  // Asked of the customer when there is a model to ask with; when nothing asked, the quote must not
  // go out priced at one unit. It waits for the business.
  if (finalStatus === 'sent' && qualityGateResult?.action !== 'ask_clarification' && quantitiesNobodyGave.length > 0) {
    const quantityReason = missingQuantityHoldReason(quantitiesNobodyGave)
    if (quantityReason) {
      finalStatus = 'pending_review'
      qualityGateResult = { action: 'require_review', reason: quantityReason, evaluatedAt: new Date().toISOString() }
      console.log(`[Processor] Held for the business: ${quantitiesNobodyGave.length} quantity(ies) nobody gave`)
    }
  }

  // 4.758 T-224 (F1): the customer's own number is outside the usual range. It was priced as given;
  // the quote waits for the business with the reason, whatever the service's send setting is.
  if (implausibleAnswers.length > 0 && qualityGateResult?.action !== 'ask_clarification') {
    const implausibleReason = implausibleAnswerHoldReason(implausibleAnswers)
    if (implausibleReason) {
      finalStatus = 'pending_review'
      qualityGateResult = {
        action: 'require_review',
        reason: [qualityGateResult?.action === 'require_review' ? qualityGateResult.reason : null, implausibleReason].filter(Boolean).join(' '),
        evaluatedAt: new Date().toISOString(),
      }
      console.log(`[Processor] Held for the business: ${implausibleAnswers.length} answer(s) outside the usual range`)
    }
  }

  // 4.76 T-126 structural send-guard — runs even when the AI quality gate
  // didn't (no gemini / no structured signals / gate error). A £0 quote, or a
  // quote where every configured work step failed to bind, must never
  // auto-send (hardcore F7: a £0 piano-move quote reached the customer).
  if (finalStatus === 'sent' && qualityGateResult?.action !== 'ask_clarification') {
    const stepsConfigured = rulesWithWorkSteps.workSteps?.length ?? 0
    const stepLinesPriced = pricingTrace.trace.filter((t) => t.type === 'work_step').length
    let guardReason: string | null = null
    // T-178: the request form no longer refuses a request whose description
    // reads like another of the business's services. It is priced for the
    // service the customer chose and held here, with the suggestion, for the
    // business to decide.
    const serviceSuggestion = serviceSuggestionOf(quoteRequest.source_json)
    if (serviceSuggestion) {
      guardReason = suggestedServiceReason(serviceSuggestion, service.name)
    } else if (content.serviceMismatch) {
      // R2-1: the wording layer detected the request is for a different trade
      // entirely — never send a priced quote with an apology attached
      guardReason = `Request appears to be for a service this business does not offer${content.mismatchReason ? ` — ${content.mismatchReason}` : ''}`
    } else if (pricing.total <= 0) {
      guardReason = 'Pricing calculated to £0 or below — nothing could be priced from the configuration'
    } else if (stepsConfigured > 0 && stepLinesPriced === 0) {
      guardReason = `None of the ${stepsConfigured} configured work steps applied — conditional charges may have failed to bind`
    } else if (unmatchedClarifications.length > 0 || answersOutsideOptions(
      quoteRequest.job_answers || [],
      quoteData.widgetFields as OptionField[] | undefined,
      service.draft_config?.suggestedFields as OptionField[] | undefined
    ).length > 0) {
      // US gauntlet S39: a choice the price depends on isn't one of its options
      const outside = answersOutsideOptions(
        quoteRequest.job_answers || [],
        quoteData.widgetFields as OptionField[] | undefined,
        service.draft_config?.suggestedFields as OptionField[] | undefined
      )
      guardReason = `The answer to ${[...new Set([...unmatchedClarifications, ...outside])].map((f) => `"${f}"`).join(', ')} doesn't match any option the price is set up for; check what the customer needs`
    } else if (identificationChecks.some((c) => c.state === 'unknown')) {
      // T-139: the price depends on what the equipment is and nobody could
      // say (label unreadable, answer not one of the options) — the right
      // line may be missing entirely
      guardReason = `Could not identify ${identificationChecks
        .filter((c) => c.state === 'unknown')
        .map((c) => `"${c.target.description}"`)
        .join(', ')}, which decides the price`
    } else {
      // R2-3: a mandatory £0-cost step = the compiler could not establish the
      // primary price (block packages, from-prices) — surcharges must not
      // ship without the service itself (the £16 personal-training quote)
      const zeroCost = (rulesWithWorkSteps.workSteps || [])
        .filter((ws) => !ws.optional && ws.costType !== 'percent' && (ws.defaultCost ?? 0) <= 0)
        .map((ws) => ws.name)
      if (zeroCost.length > 0) {
        guardReason = `The price for ${zeroCost.map((n) => `"${n}"`).join(', ')} could not be established from the pricing configuration`
      } else {
        // R2-7: package alternatives both priced (compile emitted them
        // without when-binding to the choice field) — £873 for online AND
        // in-home tutoring for one student
        const pricedIds = new Set(
          pricingTrace.trace.filter((t) => t.type === 'work_step' && t.id).map((t) => t.id as string)
        )
        const lookalikes = findLookalikeUnconditionedSteps(rulesWithWorkSteps.workSteps || [], pricedIds)
        if (lookalikes.length > 0) {
          guardReason = `Steps that look like mutually-exclusive options were ALL priced (${lookalikes
            .map(([a, b]) => `"${a}" + "${b}"`)
            .join('; ')}) — the customer may be charged for alternatives`
        }
      }
    }
    if (guardReason) {
      finalStatus = 'pending_review'
      console.log(`[Processor] Structural send-guard: ${guardReason}`)
      qualityGateResult = {
        action: 'require_review',
        reason: guardReason,
        evaluatedAt: new Date().toISOString(),
      }
    }
  }

  // 4.8 Collect available (untriggered) addons for upsell display
  const availableAddons: Array<{ id: string; label: string; price: number }> = []
  if (rules.addons && rules.addons.length > 0) {
    const triggeredAddonIds = new Set(
      formAnswers.filter(a => a.value === true).map(a => a.fieldId)
    )
    for (const addon of rules.addons) {
      if (!triggeredAddonIds.has(addon.id)) {
        // Skip addons that conflict with scope_excludes or are covered by core service
        if (isAddonConflictingWithExcludes(addon.id, addon.label, service.scope_excludes)) continue
        if (isAddonCoveredByService(addon.id, service.name, service.scope_includes, addon.label)) continue
        availableAddons.push({ id: addon.id, label: addon.label, price: addon.price })
      }
    }
    if (availableAddons.length > 0) {
      console.log(`[Processor] ${availableAddons.length} available addons for upsell: ${availableAddons.map(a => a.label).join(', ')}`)
    }
  }

  // 4.9 T-146 / T-147: business review by default. A quote that would go
  // straight to the customer waits for the business to approve it unless the
  // service is set to send automatically. T-147: by default the customer sees
  // the estimate meanwhile ("shown"); a service set to hold, a quote the
  // business created itself, and any quote a check above held stay hidden.
  // Clarification rounds and the AI quality gate still run first; this only
  // changes the final step.
  // (T-148: wording that could not be repaired was already held as a check at 4.7)
  const reviewDecision = decideReviewHold({
    statusAfterChecks: finalStatus,
    mode: reviewModeOf(service),
    businessCreated: isMadeByBusiness(quoteRequest.source_json),
  })
  const awaitingBusinessReview = reviewDecision.reviewHold === 'shown' || reviewDecision.reviewHold === 'held'
  const shownEarly = reviewDecision.reviewHold === 'shown'
  finalStatus = reviewDecision.status
  if (awaitingBusinessReview) {
    console.log(`[Processor] Held for business review (${shownEarly ? 'estimate shown to the customer' : 'hidden until approved'})`)
  }

  // T-203: the last checkpoint. A call that ended busy on every provider left its caller
  // on a fallback (no photo reading, template wording, no check): that result is not
  // saved or sent. The job goes back on the queue (queue-consumer.ts).
  busy.throwIfExhausted()

  // 5. Update quote record with signals and pricing trace
  const { error: updateError } = await supabase
    .from('quotes')
    .update({
      pricing_json: {
        currency: pricing.currency,
        subtotal: pricing.subtotal,
        taxLabel: pricing.taxLabel,
        taxRate: pricing.taxRate,
        taxAmount: pricing.taxAmount,
        total: pricing.total,
        breakdown: pricing.breakdown,
        // T-120: estimate grade + interval (AD-016: enumerated store — new
        // pricing fields MUST be added here or they silently vanish)
        ...(pricing.estimate && { estimate: pricing.estimate }),
        // Include pricing notes (warnings, site visit recommendations) — deduplicated
        ...(pricing.notes && pricing.notes.length > 0 && {
          notes: deduplicateNotes(pricing.notes),
        }),
        // Include recommended addons info
        ...(pricing.recommendedAddons && {
          recommendedAddons: pricing.recommendedAddons,
        }),
        // Include available addons for upsell
        ...(availableAddons.length > 0 && {
          availableAddons,
        }),
        // Include fallback info if triggered
        ...(fallbackResult.triggered && {
          _fallback: {
            mode: fallbackResult.mode,
            reason: fallbackResult.reason,
            lowConfidenceSignals: fallbackResult.lowConfidenceSignals,
          },
        }),
      },
      content_json: {
        scopeSummary: content.scopeSummary,
        assumptions: content.assumptions,
        exclusions: content.exclusions,
        notes: content.notes,
        validityDays: content.validityDays,
        // T-122: takeoff + reference (AD-016: this store enumerates fields —
        // new content fields MUST be added here or they silently vanish)
        takeoff: content.takeoff,
        reference: content.reference,
        // T-179: what else the customer asked for (other services they can add; things not offered)
        ...(content.alsoAsked && content.alsoAsked.length > 0 && { alsoAsked: content.alsoAsked }),
        // T-204: which photo reading failed (the quote is held; the business is told why)
        ...(photoRead.failed && { photosUnread: photoRead.record() }),
        // Store signals for reference (not displayed to customer)
        _signals: {
          confidence: signals.confidence,
          siteVisitRecommended: signals.siteVisitRecommended,
          complexity: signals.complexity.level,
          materials: signals.materials,
          detectedConditions: signals.detectedConditions,
          assessedCondition: signals.assessedCondition,
        },
        // Store condition discrepancy if detected
        ...(conditionDiscrepancy && {
          _conditionDiscrepancy: {
            formCondition: conditionDiscrepancy.formCondition,
            imageCondition: conditionDiscrepancy.imageCondition,
          },
        }),
        // Store cross-service pricing (with calculated estimates)
        ...(crossServicePricing.length > 0 && {
          crossServicePricing,
        }),
        // Store range if available
        ...(pricing.range && {
          priceRange: pricing.range,
        }),
        // Store AI-recommended additional work based on unused signals
        ...(signalRecommendations.length > 0 && {
          signalRecommendations,
        }),
      },
      // Store full signals for debugging and learning
      signals_json: structuredSignals,
      // Store pricing trace for transparency. A reprice made no AI calls: the
      // quote's AI cost is the first pass's (T-135)
      pricing_trace_json: {
        ...pricingTrace,
        aiUsage: reprice?.firstPass?.aiUsage ?? aiUsage.summary(),
        timings: timer.summary(),
        ...(reprice?.firstPass && { firstPassTimings: reprice.firstPass.timings }),
        // T-223 (A3): the calibration factor used for each measured quantity (a reprice measures nothing: the first pass's)
        ...((reprice?.firstPass?.measurementCalibration ?? calibrationUsed).length > 0 && { measurementCalibration: reprice?.firstPass?.measurementCalibration ?? calibrationUsed }),
        // T-224 (A8): the photo stage was taken from an earlier delivery of this job (its cost and times are in the figures above)
        ...(visionResumed && { photoStageReused: true }),
        // T-224 (A3): how the photos were read
        ...(visionCopiesRead > 0 && { visionCopy: `${visionCopiesRead} of ${fetchedImages.length} photos read from the vision copy` }),
      },
      // Store triage decision for analytics
      triage_json: triageDecision,
      // Store signal conflicts for auditing (Phase 3: Signal Fusion)
      ...(fusionResult && fusionResult.conflicts.length > 0 && {
        signal_conflicts_json: fusionResult.conflicts,
      }),
      // Store quality gate result (Phase 4)
      ...(qualityGateResult && {
        quality_gate_json: qualityGateResult,
      }),
      status: finalStatus,
      // T-147: why it awaits the business (null when it goes straight out)
      review_hold: reviewDecision.reviewHold,
      // Only set sent_at if actually sending (not pending_review)
      ...(finalStatus === 'sent' && {
        sent_at: new Date().toISOString(),
      }),
    })
    .eq('id', quoteId)

  if (updateError) {
    console.error('[Processor] Failed to update quote:', updateError)
    return { success: false, error: `Database error: ${updateError.message}` }
  }
  // T-224 (A8): the quote is stored with its price; the photo stage's kept results are removed
  if (visionKept) await clearVisionCheckpoint(supabase, quoteId)

  // 6. Increment usage counter for estimates_sent (T-150: the owner's test
  // requests from setup are never counted)
  if (quoteData.quote.is_test !== true && quoteData.quote.is_demo !== true) {
    await incrementUsageCounter(supabase, quoteData.quote.tenant_id, 'estimates_sent')
  }

  // 7. Send notification emails. Pending review: the business gets a link to
  // review and approve, and the "Your quote from…" email goes on approval.
  // T-147: when the estimate is shown early the customer gets an estimate
  // email now. A quote the business created in its own app needs no email to
  // itself.
  // T-153: a demo request sends no email to anyone (not even the from-address
  // fallback the business email uses when there's no owner)
  const emailOn = quoteData.quote.is_demo !== true && isEmailConfigured(env.POSTMARK_API_TOKEN, env.POSTMARK_FROM_EMAIL)
  // T-201: a customer's email carries the business's logo, and "Powered by" by the estimate page's own rule
  // T-224 (D5): only when a customer's email is about to be sent. A quote held for the business that
  // is not shown early sends the customer nothing now (their email goes on approval, from the web
  // app), and a customer who left only a phone number gets no email: neither needs the lookup.
  const customerEmailGoes = Boolean(emailOn && quoteToken && quoteRequest.customer_email && (finalStatus !== 'pending_review' || shownEarly))
  const emailBrand = customerEmailGoes ? await customerEmailBrand(supabase, env.APP_URL, tenant.id, tenant.branding_json) : undefined
  // T-196: the business's phones hear of a customer's new request here, where its email is sent: once per
  // request (a reprice claims nothing), never for a quote the business made itself, a setup test or the
  // demo, and never the customer's details. It never throws and does not depend on the email.
  await notifyPhones(supabase, env, 'new_request', quoteId)
  if (quoteData.quote.is_demo === true) console.log('[Processor] Demo request: no emails')
  if (finalStatus === 'pending_review') {
    if (shownEarly && quoteToken && quoteRequest.customer_email && emailOn) {
      try {
        const result = await sendEstimateShownEmail(
          {
            postmarkApiToken: env.POSTMARK_API_TOKEN!,
            fromEmail: env.POSTMARK_FROM_EMAIL!,
            appUrl: env.APP_URL || 'http://localhost:3000',
          },
          {
            quoteId,
            quoteToken,
            customerName: quoteRequest.customer_name,
            customerEmail: quoteRequest.customer_email,
            businessName: tenant.name,
            replyTo: quoteData.businessOwnerEmail || undefined,
            serviceName: service.name,
            total: pricing.total,
            range: customerEstimateRange(pricing.estimate),
            currency: pricing.currency,
            locale: regionCtx.locale,
            scopeSummary: content.scopeSummary,
            primaryColor: tenant.branding_json?.primaryColor,
            brand: emailBrand,
          }
        )
        if (!result.success) console.error('[Processor] Estimate email failed:', result.error)
      } catch (emailError) {
        console.error('[Processor] Estimate email error:', emailError)
      }
    } else {
      console.log('[Processor] Quote pending review - customer email will be sent after approval')
    }
    if (
      !isMadeByBusiness(quoteRequest.source_json) &&
      emailOn
    ) {
      const range = pricing.estimate?.rangeLow !== undefined && pricing.estimate?.rangeHigh !== undefined
        ? { low: pricing.estimate.rangeLow, high: pricing.estimate.rangeHigh }
        : undefined
      try {
        // T-156: the one-tap Approve & send link (test requests get one too;
        // demo requests never reach here)
        const approveUrl = await issueApprovalLink(supabase, {
          quoteId,
          tenantId: quoteData.quote.tenant_id,
          appUrl: env.APP_URL || 'http://localhost:3000',
        })
        const result = await sendReviewRequestEmail(
          {
            postmarkApiToken: env.POSTMARK_API_TOKEN!,
            fromEmail: env.POSTMARK_FROM_EMAIL!,
            appUrl: env.APP_URL || 'http://localhost:3000',
          },
          {
            quoteId,
            ownerEmail: quoteData.businessOwnerEmail || env.POSTMARK_FROM_EMAIL!,
            businessName: tenant.name,
            customerName: quoteRequest.customer_name,
            customerEmail: quoteRequest.customer_email ?? '',
            customerPhone: quoteRequest.customer_phone,
            serviceName: service.name,
            jobAddress: quoteRequest.job_address,
            total: pricing.total,
            range,
            currency: pricing.currency,
            locale: regionCtx.locale,
            reason: awaitingBusinessReview ? undefined : qualityGateResult?.reason,
            primaryColor: tenant.branding_json?.primaryColor,
            reviewHold: reviewDecision.reviewHold,
            approveUrl,
            isTest: quoteData.quote.is_test === true,
            // T-183: the warnings, each line with its source, and the photo count,
            // from the same builder the approval page uses
            detail: approvalDetail({
              pricing,
              content,
              mainServiceName: service.name,
              requestSource: quoteRequest.source_json,
              checkerIssues: validationResult?.issues,
              photoCount: allImageAssets.length,
              currency: pricing.currency,
              locale: regionCtx.locale,
            }),
          }
        )
        if (!result.success) console.error('[Processor] Review request email failed:', result.error)
      } catch (emailError) {
        console.error('[Processor] Review request email error:', emailError)
      }
    }
  } else if (emailOn) {
    const businessOwnerEmail = quoteData.businessOwnerEmail || env.POSTMARK_FROM_EMAIL!

    if (quoteToken) {
      console.log('[Processor] Sending notification emails')

      try {
        const emailResult = await sendQuoteEmails(
          {
            postmarkApiToken: env.POSTMARK_API_TOKEN!,
            fromEmail: env.POSTMARK_FROM_EMAIL!,
            appUrl: env.APP_URL || 'http://localhost:3000',
          },
          {
            quoteId,
            quoteToken,
            customer: {
              name: quoteRequest.customer_name,
              email: quoteRequest.customer_email ?? '',
              phone: quoteRequest.customer_phone,
            },
            business: {
              name: tenant.name,
              ownerEmail: businessOwnerEmail,
              primaryColor: tenant.branding_json?.primaryColor,
              brand: emailBrand,
            },
            service: {
              name: service.name,
            },
            job: {
              address: quoteRequest.job_address,
            },
            pricing: {
              total: pricing.total,
              currency: pricing.currency,
            },
            locale: regionCtx.locale,
            content: {
              scopeSummary: content.scopeSummary,
              validityDays: content.validityDays,
            },
          }
        )

        if (!emailResult.customerEmail.success) {
          console.error('[Processor] Failed to send customer email:', emailResult.customerEmail.error)
        }
        if (!emailResult.businessEmail.success) {
          console.error('[Processor] Failed to send business email:', emailResult.businessEmail.error)
        }
      } catch (emailError) {
        // Don't fail the whole process if email fails
        console.error('[Processor] Email sending error:', emailError)
      }
    } else {
      console.warn('[Processor] No quote token available, skipping emails')
    }
  } else if (quoteData.quote.is_demo !== true) {
    // T-153: a demo quote has already logged "Demo request: no emails"
    console.log('[Processor] Email not configured, skipping notifications')
  }

  console.log(`[Processor] Quote ${quoteId} processed successfully`, JSON.stringify(timer.summary()))

  return {
    success: true,
    signals,
    structuredSignals: structuredSignals || undefined,
    pricing,
    pricingTrace,
    content,
  }
}

/**
 * Load all data needed for quote processing
 */
/** T-179: the key a section's answers use for "how many" when the service asks the customer for a quantity */
export const SECTION_QUANTITY_KEY = '_quantity'

/** The service columns the pipeline reads (one list, so a section's service is loaded exactly as the main one is) */
const SERVICE_COLUMNS = `
        id,
        name,
        description,
        scope_includes,
        scope_excludes,
        default_assumptions,
        media_config,
        prompt_context,
        expected_signals,
        work_steps,
        low_confidence_mode,
        confidence_threshold,
        high_value_threshold,
        draft_config,
        tax_exempt,
        auto_send,
        hold_until_approved`

async function loadQuoteData(
  supabase: SupabaseClient,
  quoteId: string,
  /** T-179 section mode: load THIS service (one of the same business's active services) in place of the quote's own */
  sectionServiceId?: string
): Promise<QuoteData | null> {
  // Load quote with joins
  const { data: quote, error: quoteError } = await supabase
    .from('quotes')
    .select(`
      *,
      quote_requests!quote_request_id (*),
      tenants!tenant_id (
        id,
        name,
        region,
        unit_system,
        currency,
        tax_enabled,
        tax_label,
        tax_rate,
        branding_json,
        notification_email,
        is_demo
      ),
      services!service_id (${SERVICE_COLUMNS}
      )
    `)
    .eq('id', quoteId)
    .single()

  if (quoteError || !quote) {
    console.error('[Processor] Failed to load quote:', quoteError)
    return null
  }

  // T-179: in section mode everything below is read for the added service
  let serviceRow: unknown = quote.services
  const serviceId: string = sectionServiceId ?? quote.service_id
  if (sectionServiceId) {
    const { data: other } = await supabase
      .from('services')
      .select(SERVICE_COLUMNS)
      .eq('id', sectionServiceId)
      .eq('tenant_id', quote.tenant_id)
      .eq('active', true)
      .single()
    if (!other) {
      console.error(`[Processor] Section service ${sectionServiceId} is not an active service of this business`)
      return null
    }
    serviceRow = other
  }

  // Load pricing rules for service
  const { data: pricingRule } = await supabase
    .from('service_pricing_rules')
    .select('rules_json')
    .eq('service_id', serviceId)
    .single()

  // Load assets for quote request (primary: by quote_request_id foreign key)
  // T-221: every read of a request's files is held to the quote's own business
  let { data: assets } = await supabase
    .from('assets')
    .select('id, type, content_type, r2_key')
    .eq('tenant_id', quote.tenant_id)
    .eq('quote_request_id', quote.quote_request_id)

  // Fallback: if no assets found via foreign key, try using asset_ids stored on quote_request
  // This handles the case where the asset linking step (UPDATE assets SET quote_request_id) failed
  const quoteReq = quote.quote_requests as { asset_ids?: string[] } | null
  if ((!assets || assets.length === 0) && quoteReq?.asset_ids && quoteReq.asset_ids.length > 0) {
    console.warn(`[Processor] No assets found via quote_request_id, falling back to asset_ids: ${quoteReq.asset_ids.join(', ')}`)
    // T-221: the ids on a request are only a list somebody wrote: a file is read from it only when it is
    // this business's own and no other request holds it. (Read by id alone, an id of another business's
    // photo was priced from, and then linked to this request for its customer to open.)
    const { data: fallbackAssets } = await supabase
      .from('assets')
      .select('id, type, content_type, r2_key')
      .eq('tenant_id', quote.tenant_id)
      .is('quote_request_id', null)
      .in('id', quoteReq.asset_ids)

    if (fallbackAssets && fallbackAssets.length > 0) {
      assets = fallbackAssets
      console.log(`[Processor] Recovered ${fallbackAssets.length} assets via asset_ids fallback`)

      // Fix the broken link so future retries work via the primary path
      await supabase
        .from('assets')
        .update({ quote_request_id: quote.quote_request_id })
        .eq('tenant_id', quote.tenant_id)
        .is('quote_request_id', null)
        .in('id', fallbackAssets.map((asset) => asset.id as string))
    }
  }

  // T-157: where emails to the business go, and the reply-to on customer
  // emails: the notification email from Settings when set, otherwise the
  // first user's account email (the rule the web app applies too)
  const businessOwnerEmail = await loadBusinessEmail(
    supabase,
    quote.tenant_id,
    quote.tenants as { notification_email?: string | null; is_demo?: boolean | null } | null
  )

  // Load widget config to get field labels and mapsToSignal mappings
  // First try service-specific config, then fall back to tenant default
  let widgetFields: WidgetField[] = []

  // T-223 (A4): the service's own questions AND the shared ones that apply to it, by the one
  // rule the form and the web app use (formFieldsOfService). Until T-223 this read the service's
  // row or the shared row, never both, so a shared question lost its link to a price here.
  const { data: widgetConfigRows } = await supabase
    .from('widget_configs')
    .select('service_id, config_json')
    .eq('tenant_id', quote.tenant_id)
    .or(`service_id.eq.${serviceId},service_id.is.null`)
  widgetFields = formFieldsOfService((widgetConfigRows ?? []) as Array<FormFieldsRow<WidgetField>>, serviceId)
  console.log(`[Processor] Loaded ${widgetFields.length} form questions for the service`)

  // Load other services for cross-service detection (include description for AI matching)
  const { data: otherServiceRows } = await supabase
    .from('services')
    .select('id, name, description, detection_keywords, scope_includes, scope_excludes')
    .eq('tenant_id', quote.tenant_id)
    .eq('active', true)
    .neq('id', serviceId)
  // T-180 follow-up: … and the labels of their options and add-ons. They are part of what each
  // service does, and the model that reads the customer's note is given them (a customer may ask
  // for an add-on's work in words that are in neither the service's name nor its description).
  const addonLabels = new Map<string, string[]>()
  if (otherServiceRows && otherServiceRows.length > 0) {
    const { data: otherRules } = await supabase
      .from('service_pricing_rules')
      .select('service_id, rules_json')
      .in('service_id', otherServiceRows.map((s) => s.id))
    for (const row of (otherRules ?? []) as Array<{ service_id: string; rules_json: PricingRules | null }>) {
      const labels = (row.rules_json?.addons ?? []).map((a) => a.label).filter((label): label is string => typeof label === 'string' && label.trim().length > 0)
      if (labels.length > 0) addonLabels.set(row.service_id, labels)
    }
  }
  const otherServices = (otherServiceRows ?? []).map((s) => ({ ...s, ...(addonLabels.has(s.id) && { addons: addonLabels.get(s.id) }) }))

  return {
    quote: {
      id: quote.id,
      tenant_id: quote.tenant_id,
      quote_request_id: quote.quote_request_id,
      service_id: quote.service_id,
      document_type: quote.document_type,
      customer_json: quote.customer_json as QuoteData['quote']['customer_json'],
      clarification_count: quote.clarification_count ?? 0,
      clarification_questions_json:
        quote.clarification_questions_json as QuoteData['quote']['clarification_questions_json'],
      clarification_answers_json:
        quote.clarification_answers_json as QuoteData['quote']['clarification_answers_json'],
      // Reprice snapshot + provisional wording (enumerated projection: a field
      // left out here is invisible to the processor — the T-108 trap again)
      signals_json: quote.signals_json,
      content_json: quote.content_json,
      // T-224 (A8): what an earlier delivery's photo stage kept (the same projection trap: left out
      // here, a later delivery would never see it and would read the photos again)
      vision_stage_json: quote.vision_stage_json,
      // T-150: test requests from setup are not counted (same projection trap)
      is_test: quote.is_test === true,
      // T-153: the public demo (same projection trap)
      is_demo: quote.is_demo === true,
    },
    quoteRequest: quote.quote_requests as unknown as QuoteData['quoteRequest'],
    tenant: quote.tenants as unknown as QuoteData['tenant'],
    service: serviceRow as QuoteData['service'],
    otherServices: (otherServices || []) as QuoteData['otherServices'],
    businessOwnerEmail,
    pricingRules: pricingRule?.rules_json as PricingRules | undefined,
    widgetFields,
    assets: (assets || []) as QuoteData['assets'],
  }
}

/**
 * Result of signal extraction including both legacy and structured formats
 */
interface SignalExtractionResult {
  signals: ExtractedSignals
  structuredSignals: ExtractedSignalsV2 | null
  /** Fetched images, returned so the measurement ensemble can reuse them (T-117) */
  images?: Array<{ mimeType: string; base64: string }>
}

/**
 * Extract signals from R2 assets using rich context
 * Returns both legacy ExtractedSignals and new ExtractedSignalsV2 for trace support
 */
/**
 * T-224 (A3): the photos of a quote as each reader needs them.
 *
 *   reading     what the signals call, the measurement passes and the senior review are sent: a
 *               photo's vision copy (1,280 px, vision-photo.ts) when `useCopies` is on and a
 *               usable copy is in storage, else the original
 *   originals() the originals of the same photos, for reading labels and nameplates (small print
 *               is never read from a copy). Fetched only when asked for, and only those that were
 *               not already fetched as originals.
 *   copies      how many of `reading` are vision copies
 *
 * A copy is never trusted because it is there: its first bytes must say WebP or JPEG and it must
 * be within the size limit, or the original is read. Unreadable photos are skipped, as before.
 */
export interface PhotoSet {
  reading: Array<{ mimeType: string; base64: string }>
  originals: () => Promise<Array<{ mimeType: string; base64: string }>>
  copies: number
}

export async function fetchPhotoSet(
  assets: QuoteData['assets'],
  env: Env,
  useCopies: boolean,
  fetchOne: (r2Key: string, contentType: string, env: Env, quiet?: boolean) => Promise<{ mimeType: string; base64: string } | null> = fetchImageFromR2
): Promise<PhotoSet> {
  const chosen = assets.slice(0, 5)
  const fetched = await Promise.all(
    chosen.map(async (asset) => {
      try {
        if (useCopies) {
          const copy = await fetchOne(visionPhotoKey(asset.r2_key), asset.content_type, env, true).catch(() => null)
          const type = copy ? visionCopyType(copy.base64) : null
          if (copy && type) return { image: { mimeType: type, base64: copy.base64 }, copy: true, asset }
        }
        const original = await fetchOne(asset.r2_key, asset.content_type, env)
        return original ? { image: original, copy: false, asset } : null
      } catch (error) {
        console.error(`[Processor] Failed to fetch image ${asset.id}:`, error)
        return null
      }
    })
  )
  const present = fetched.filter((f): f is NonNullable<typeof f> => Boolean(f))
  const copies = present.filter((f) => f.copy).length
  if (copies > 0) console.log(`[Processor] Reading the vision copy of ${copies} of ${present.length} photos`)
  let originals: Promise<Array<{ mimeType: string; base64: string }>> | undefined
  return {
    reading: present.map((f) => f.image),
    copies,
    originals: () =>
      (originals ??= Promise.all(
        present.map(async (f) => {
          if (!f.copy) return f.image
          try {
            return await fetchOne(f.asset.r2_key, f.asset.content_type, env)
          } catch (error) {
            console.error(`[Processor] Failed to fetch image ${f.asset.id}:`, error)
            return null
          }
        })
      ).then((list) => list.filter((img): img is { mimeType: string; base64: string } => Boolean(img)))),
  }
}

/** The type of a stored vision copy, read from its first bytes; null when it is not a usable copy */
export function visionCopyType(base64: string): 'image/webp' | 'image/jpeg' | null {
  try {
    const head = Uint8Array.from(atob(base64.slice(0, 16)), (ch) => ch.charCodeAt(0))
    const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0
    return visionPhotoBytesOk(head, Math.floor((base64.length * 3) / 4) - padding)
  } catch {
    return null
  }
}

/** Fetch up to 5 photos from R2 in parallel; unreadable ones are skipped. */
async function fetchImages(
  assets: QuoteData['assets'],
  env: Env
): Promise<Array<{ mimeType: string; base64: string }>> {
  const fetched = await Promise.all(
    assets.slice(0, 5).map(async (asset) => {
      try {
        return await fetchImageFromR2(asset.r2_key, asset.content_type, env)
      } catch (error) {
        console.error(`[Processor] Failed to fetch image ${asset.id}:`, error)
        return null
      }
    })
  )
  return fetched.filter((img): img is { mimeType: string; base64: string } => Boolean(img))
}

async function extractSignalsFromImages(
  gemini: AiClient | null,
  images: Array<{ mimeType: string; base64: string }>,
  signalContext: SignalExtractionContext
): Promise<SignalExtractionResult> {
  if (!gemini) {
    return {
      signals: getSignalsWithoutImages(),
      structuredSignals: getSignalsWithoutImagesV2(),
    }
  }

  if (images.length === 0) {
    console.warn('[Processor] No images could be fetched from R2')
    return {
      signals: getSignalsWithoutImages(),
      structuredSignals: getSignalsWithoutImagesV2(),
    }
  }

  // Try to extract signals with Gemini using rich context
  try {
    // Use structured extraction when expected signals are configured
    // Single Gemini call returns both legacy and structured formats
    if (signalContext.expectedSignals && signalContext.expectedSignals.length > 0) {
      console.log(`[Processor] Using structured signal extraction with ${signalContext.expectedSignals.length} expected signals`)
      const result = await extractStructuredSignals(gemini, images, signalContext)

      return { signals: result.legacy, structuredSignals: result.structured, images }
    }

    // Default: extract legacy signals and convert to structured format
    const signals = await extractSignals(gemini, images, signalContext)

    // Convert legacy signals to structured format for trace support
    const structuredSignals: ExtractedSignalsV2 = {
      extractedAt: new Date().toISOString(),
      overallConfidence: signals.confidence,
      signals: [], // Will be populated from legacy fields by pricing engine
      dimensions: signals.dimensions,
      condition: signals.condition,
      complexity: signals.complexity,
      siteVisitRecommended: signals.siteVisitRecommended,
      siteVisitReason: signals.siteVisitReason,
      lowConfidenceSignals: [],
    }

    return { signals, structuredSignals, images }
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : 'Unknown error'
    console.error(`[Processor] Signal extraction failed: ${errorMsg}`)

    // Check if it's a rate limit error
    if (errorMsg.includes('429') || errorMsg.includes('quota') || errorMsg.includes('rate limit')) {
      console.warn('[Processor] Gemini rate limited, using fallback signals')
      // T-204: said to the business on the held quote ("Photos could not be read"), never in the
      // quote's own notes, which the customer reads
      signalContext.onUnread?.('error')
      const signals = getSignalsWithoutImages()
      return {
        signals,
        structuredSignals: getSignalsWithoutImagesV2(),
      }
    }

    // For other errors, use default signals. T-204: the quote is held for the business and says
    // why there; the provider's words never go into the quote's notes (the customer reads those,
    // and an error message can repeat the request).
    signalContext.onUnread?.(failureKind(error))
    const signals = getSignalsWithoutImages()
    return {
      signals,
      structuredSignals: getSignalsWithoutImagesV2(),
    }
  }
}

/**
 * Fetch image from R2 and convert to base64
 * Uses native R2 binding first, falls back to S3 API for dev mode
 */
async function fetchImageFromR2(
  r2Key: string,
  contentType: string,
  env: Env,
  /** T-224: a missing object is expected (a photo with no vision copy) and is not logged */
  quiet: boolean = false
): Promise<{ mimeType: string; base64: string } | null> {
  // Try native R2 binding first (works in production)
  if (env.ASSETS) {
    const object = await env.ASSETS.get(r2Key)
    if (object) {
      const arrayBuffer = await object.arrayBuffer()
      const base64 = arrayBufferToBase64(arrayBuffer)
      return { mimeType: contentType, base64 }
    }
    if (!quiet) console.log(`[Processor] R2 binding didn't find object, trying S3 API fallback`)
  }

  // Fallback to S3-compatible API (for dev mode where binding is simulated)
  if (env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && env.R2_BUCKET_NAME) {
    try {
      const result = await fetchImageFromR2ViaS3(r2Key, contentType, env, quiet)
      if (result) return result
    } catch (error) {
      if (!quiet) console.error(`[Processor] S3 API fallback failed:`, error)
    }
  }

  if (!quiet) console.warn(`[Processor] R2 object not found: ${r2Key}`)
  return null
}

/**
 * Fetch image from R2 using S3-compatible API
 */
async function fetchImageFromR2ViaS3(
  r2Key: string,
  contentType: string,
  env: Env,
  quiet: boolean = false
): Promise<{ mimeType: string; base64: string } | null> {
  const endpoint = `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`
  const bucket = env.R2_BUCKET_NAME!
  const accessKeyId = env.R2_ACCESS_KEY_ID!
  const secretAccessKey = env.R2_SECRET_ACCESS_KEY!

  // Build the request
  const url = `${endpoint}/${bucket}/${r2Key}`

  // Simple AWS Signature Version 4 for GET request
  const response = await fetch(url, {
    method: 'GET',
    headers: await generateAwsHeaders('GET', bucket, r2Key, accessKeyId, secretAccessKey, env.R2_ACCOUNT_ID!),
  })

  if (!response.ok) {
    if (!quiet) console.warn(`[Processor] S3 API returned ${response.status} for ${r2Key}`)
    return null
  }

  const arrayBuffer = await response.arrayBuffer()
  const base64 = arrayBufferToBase64(arrayBuffer)

  console.log(`[Processor] Successfully fetched image via S3 API: ${r2Key}`)
  return { mimeType: contentType, base64 }
}

/**
 * Generate AWS Signature V4 headers for S3 request
 */
async function generateAwsHeaders(
  method: string,
  bucket: string,
  key: string,
  accessKeyId: string,
  secretAccessKey: string,
  accountId: string
): Promise<Record<string, string>> {
  const region = 'auto'
  const service = 's3'
  const host = `${accountId}.r2.cloudflarestorage.com`

  const now = new Date()
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
  const dateStamp = amzDate.slice(0, 8)

  const canonicalUri = `/${bucket}/${key}`
  const canonicalQueryString = ''
  const canonicalHeaders = `host:${host}\nx-amz-content-sha256:UNSIGNED-PAYLOAD\nx-amz-date:${amzDate}\n`
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date'
  const payloadHash = 'UNSIGNED-PAYLOAD'

  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQueryString,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n')

  const algorithm = 'AWS4-HMAC-SHA256'
  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`

  const encoder = new TextEncoder()
  const canonicalRequestHash = await crypto.subtle.digest('SHA-256', encoder.encode(canonicalRequest))
  const canonicalRequestHashHex = Array.from(new Uint8Array(canonicalRequestHash))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('')

  const stringToSign = [
    algorithm,
    amzDate,
    credentialScope,
    canonicalRequestHashHex,
  ].join('\n')

  // Calculate signature
  const kDate = await hmacSha256(encoder.encode(`AWS4${secretAccessKey}`), dateStamp)
  const kRegion = await hmacSha256(kDate, region)
  const kService = await hmacSha256(kRegion, service)
  const kSigning = await hmacSha256(kService, 'aws4_request')
  const signature = await hmacSha256Hex(kSigning, stringToSign)

  const authorization = `${algorithm} Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`

  return {
    'Host': host,
    'x-amz-date': amzDate,
    'x-amz-content-sha256': payloadHash,
    'Authorization': authorization,
  }
}

async function hmacSha256(key: ArrayBuffer | Uint8Array, data: string): Promise<ArrayBuffer> {
  const encoder = new TextEncoder()
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    key,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  return crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(data))
}

async function hmacSha256Hex(key: ArrayBuffer, data: string): Promise<string> {
  const result = await hmacSha256(key, data)
  return Array.from(new Uint8Array(result))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('')
}

/**
 * Convert ArrayBuffer to base64
 */
function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary)
}

/**
 * Build form answers with labels for wording context
 */
function buildFormAnswersWithLabels(
  answers: Array<{ fieldId: string; value: string | number | boolean | string[] }>,
  fields: WidgetField[]
): Array<{ question: string; answer: string; fieldId: string; value: string | number | boolean | string[] }> {
  if (!answers || answers.length === 0) return []

  const fieldMap = new Map(fields.map((f) => [f.fieldId, f]))

  return answers
    .filter((a) => {
      // Skip internal/system fields
      if (a.fieldId.startsWith('_')) return false
      // Skip empty values
      if (a.value === undefined || a.value === null || a.value === '') return false
      return true
    })
    .map((a) => {
      const field = fieldMap.get(a.fieldId)
      const question = field?.label || a.fieldId

      // Format the answer value based on field type
      let answerText: string
      if (Array.isArray(a.value)) {
        // For checkbox multi-select, join the selected values
        // Try to find option labels if available
        if (field?.options) {
          const labels = a.value.map((v) => {
            const opt = field.options?.find((o) => o.value === v)
            return opt?.label || v
          })
          answerText = labels.join(', ')
        } else {
          answerText = a.value.join(', ')
        }
      } else if (typeof a.value === 'boolean') {
        answerText = a.value ? 'Yes' : 'No'
      } else if (field?.options) {
        // For select/radio, try to find the option label
        const opt = field.options.find((o) => o.value === String(a.value))
        answerText = opt?.label || String(a.value)
      } else {
        answerText = String(a.value)
      }

      return {
        question,
        answer: answerText,
        fieldId: a.fieldId,
        value: a.value,
      }
    })
}

/**
 * Condition discrepancy result
 */
interface ConditionDiscrepancy {
  formCondition: string
  imageCondition: string
  note: string
}

/**
 * Condition mapping from various form values to normalized levels
 */
const CONDITION_LEVELS: Record<string, number> = {
  // Excellent = 4
  excellent: 4,
  new: 4,
  'like new': 4,
  perfect: 4,
  // Good = 3
  good: 3,
  fine: 3,
  okay: 3,
  ok: 3,
  decent: 3,
  // Fair = 2
  fair: 2,
  average: 2,
  moderate: 2,
  used: 2,
  // Poor = 1
  poor: 1,
  bad: 1,
  damaged: 1,
  worn: 1,
  deteriorated: 1,
  terrible: 1,
}

/**
 * Detect discrepancy between form-selected condition and image-assessed condition
 */
function detectConditionDiscrepancy(
  signals: ExtractedSignals,
  formAnswers: Array<{ fieldId: string; value: string | number | boolean | string[] }>
): ConditionDiscrepancy | null {
  // Only check if we have an image-assessed condition
  if (!signals.assessedCondition) {
    return null
  }

  // Find condition-related form answers
  const conditionAnswer = formAnswers.find((a) => {
    const fieldId = a.fieldId.toLowerCase()
    return (
      fieldId.includes('condition') ||
      fieldId.includes('state') ||
      fieldId.includes('quality')
    )
  })

  if (!conditionAnswer || typeof conditionAnswer.value !== 'string') {
    return null
  }

  const formConditionStr = conditionAnswer.value.toLowerCase()
  const imageCondition = signals.assessedCondition

  // Get numeric levels for comparison
  const formLevel = CONDITION_LEVELS[formConditionStr]
  const imageLevel = CONDITION_LEVELS[imageCondition]

  if (formLevel === undefined || imageLevel === undefined) {
    return null
  }

  // Check for significant discrepancy (difference of 2 or more levels)
  const levelDifference = formLevel - imageLevel

  if (Math.abs(levelDifference) < 2) {
    // Minor or no discrepancy - don't flag
    return null
  }

  // Generate appropriate note
  const imageConditionDisplay = imageCondition.charAt(0).toUpperCase() + imageCondition.slice(1)
  const formConditionDisplay = formConditionStr.charAt(0).toUpperCase() + formConditionStr.slice(1)

  if (levelDifference > 0) {
    // Form says worse than images show (customer pessimistic)
    return {
      formCondition: formConditionStr,
      imageCondition,
      note: `Note: Based on the photos provided, the condition appears to be ${imageConditionDisplay.toLowerCase()}, which differs from the "${formConditionDisplay}" condition selected. Price is based on actual condition observed in photos.`,
    }
  } else {
    // Form says better than images show (customer optimistic)
    return {
      formCondition: formConditionStr,
      imageCondition,
      note: `Note: Based on the photos provided, the condition appears to be ${imageConditionDisplay.toLowerCase()} rather than "${formConditionDisplay}" as indicated. Additional work may be required and has been factored into the quote.`,
    }
  }
}

/**
 * ISSUE-1 FIX: Detect conflicts between form inputs and AI-inferred signals from description
 *
 * When the customer selects a value on the form but their description suggests otherwise,
 * this function flags the conflict so the business can follow up. The form value is still
 * used for pricing (AD-007 compliance), but a warning note is added.
 *
 * Example: Form says "Urgent (<7 Days)" but description says "ideally in 3-4 weeks"
 */
interface FormDescriptionConflict {
  fieldId: string
  formValue: string
  inferredValue: string
  confidence: number
  warning: string
}

function detectFormDescriptionConflicts(
  formAnswers: Array<{ fieldId: string; value: string | number | boolean | string[] }>,
  signals: Array<{ key: string; value: string | number | boolean | null; confidence: number; source: string }>,
  widgetFields: WidgetField[]
): FormDescriptionConflict[] {
  const conflicts: FormDescriptionConflict[] = []

  // Define semantic mappings for conflict detection
  const conflictChecks = [
    {
      category: 'timeline',
      formFieldPatterns: ['timeline', 'urgency', 'when', 'schedule'],
      signalKeys: ['work_timeline', 'work_timeline_type', 'urgency', 'timeline'],
      // Values that indicate urgency
      urgentValues: ['urgent', 'asap', 'emergency', '<7', 'within 3', 'immediate', 'rush'],
      // Values that indicate flexibility
      flexibleValues: ['flexible', '2-4 weeks', '3-4 weeks', 'no rush', 'next month', 'standard', 'whenever'],
    },
    {
      category: 'condition',
      formFieldPatterns: ['condition', 'prep', 'state', 'quality'],
      signalKeys: ['condition_prep', 'condition_rating', 'condition_prep_level', 'condition'],
      // Good condition values
      goodValues: ['good', 'excellent', 'new', 'perfect', 'great'],
      // Poor condition values
      poorValues: ['poor', 'bad', 'damaged', 'average', 'fair', 'needs work', 'worn'],
    },
  ]

  for (const check of conflictChecks) {
    // Find form answer matching this category
    const formAnswer = formAnswers.find(a => {
      const fieldIdLower = a.fieldId.toLowerCase()
      return check.formFieldPatterns.some(p => fieldIdLower.includes(p))
    })

    if (!formAnswer) continue

    // Find AI signal with high confidence (from description/vision, not form)
    const aiSignal = signals.find(s =>
      check.signalKeys.some(k => s.key.toLowerCase().includes(k.toLowerCase())) &&
      s.source !== 'form' &&
      s.confidence >= 0.8
    )

    if (!aiSignal) continue

    const formValueStr = String(formAnswer.value).toLowerCase()
    const aiValueStr = String(aiSignal.value).toLowerCase()

    // Get the widget field for better labeling
    const widgetField = widgetFields.find(f => f.fieldId === formAnswer.fieldId)
    const fieldLabel = widgetField?.label || formAnswer.fieldId

    // Check for timeline conflicts
    if (check.category === 'timeline') {
      const formIsUrgent = check.urgentValues?.some(v => formValueStr.includes(v)) ?? false
      const aiIsFlexible = check.flexibleValues?.some(v => aiValueStr.includes(v)) ?? false

      if (formIsUrgent && aiIsFlexible) {
        conflicts.push({
          fieldId: formAnswer.fieldId,
          formValue: String(formAnswer.value),
          inferredValue: String(aiSignal.value),
          confidence: aiSignal.confidence,
          warning: `Note: Form selected "${formAnswer.value}" for ${fieldLabel}, but description mentions "${aiSignal.value}". Quote uses form selection. Please confirm timeline with customer.`,
        })
      }

      const formIsFlexible = check.flexibleValues?.some(v => formValueStr.includes(v)) ?? false
      const aiIsUrgent = check.urgentValues?.some(v => aiValueStr.includes(v)) ?? false

      if (formIsFlexible && aiIsUrgent) {
        conflicts.push({
          fieldId: formAnswer.fieldId,
          formValue: String(formAnswer.value),
          inferredValue: String(aiSignal.value),
          confidence: aiSignal.confidence,
          warning: `Note: Form selected "${formAnswer.value}" for ${fieldLabel}, but description suggests urgency ("${aiSignal.value}"). Quote uses form selection.`,
        })
      }
    }

    // Check for condition conflicts
    if (check.category === 'condition') {
      const formIsGood = check.goodValues?.some(v => formValueStr.includes(v)) ?? false
      const aiIsPoor = check.poorValues?.some(v => aiValueStr.includes(v)) ?? false

      if (formIsGood && aiIsPoor) {
        conflicts.push({
          fieldId: formAnswer.fieldId,
          formValue: String(formAnswer.value),
          inferredValue: String(aiSignal.value),
          confidence: aiSignal.confidence,
          warning: `Note: Form indicated "${formAnswer.value}" for ${fieldLabel}, but description suggests "${aiSignal.value}". Quote uses form selection - additional work may be needed.`,
        })
      }

      const formIsPoor = check.poorValues?.some(v => formValueStr.includes(v)) ?? false
      const aiIsGood = check.goodValues?.some(v => aiValueStr.includes(v)) ?? false

      if (formIsPoor && aiIsGood) {
        conflicts.push({
          fieldId: formAnswer.fieldId,
          formValue: String(formAnswer.value),
          inferredValue: String(aiSignal.value),
          confidence: aiSignal.confidence,
          warning: `Note: Form indicated "${formAnswer.value}" for ${fieldLabel}, but description suggests better condition ("${aiSignal.value}"). Quote uses form selection.`,
        })
      }
    }
  }

  return conflicts
}

/**
 * Find what else the customer asked for: AI first (more intelligent), then
 * keywords for any of the business's services the AI did not find.
 */
async function detectCrossServiceMentionsWithAI(
  gemini: AiClient | null,
  projectDescription: string,
  main: MainServiceContext,
  otherServices: Array<{ id: string; name: string; description?: string; detection_keywords?: string[]; scope_includes?: string[] | null; scope_excludes?: string[] | null; addons?: string[] | null }>
): Promise<AlsoAskedDetection> {
  console.log(`[CrossService] Description length: ${projectDescription?.length || 0}`)
  console.log(`[CrossService] Available services: ${otherServices.map((s) => s.name).join(', ') || 'none'}`)

  if (!projectDescription || projectDescription.trim().length < 10) {
    console.log('[CrossService] SKIP: Description too short or empty')
    return { services: [], notOffered: [] }
  }

  if (otherServices.length === 0) {
    console.log('[CrossService] SKIP: No other services configured for this tenant')
    return { services: [], notOffered: [] }
  }

  const recommendations: CrossServiceRecommendation[] = []
  const notOffered: Array<{ words: string }> = []
  const detectedServiceIds = new Set<string>()

  // Try AI detection first (if available)
  if (gemini) {
    console.log('[CrossService] Attempting AI-powered service detection')
    try {
      const servicesForMatching: ServiceForMatching[] = otherServices.map((s) => ({
        id: s.id,
        name: s.name,
        description: s.description,
        detection_keywords: s.detection_keywords,
        scopeIncludes: s.scope_includes,
        scopeExcludes: s.scope_excludes,
        addons: s.addons,
      }))

      const aiDetected = await detectServicesFromDescription(gemini, main, projectDescription, servicesForMatching)

      for (const detected of aiDetected.services) {
        recommendations.push({
          serviceId: detected.serviceId,
          serviceName: detected.serviceName,
          reason: detected.reason,
          matchedKeyword: detected.matchedPhrase,
          words: detected.matchedPhrase,
        })
        detectedServiceIds.add(detected.serviceId)
        console.log(`[CrossService] AI detected: ${detected.serviceName} (conf: ${detected.confidence})`)
      }
      notOffered.push(...aiDetected.notOffered)
    } catch (error) {
      console.error('[CrossService] AI detection failed, falling back to keywords:', error)
    }
  } else {
    console.log('[CrossService] Gemini not available, using keyword-only matching')
  }

  // Fall back to keyword matching for services not detected by AI
  const keywordMatches = detectCrossServiceMentionsKeywords(
    projectDescription,
    otherServices.filter((s) => !detectedServiceIds.has(s.id))
  )

  for (const match of keywordMatches) {
    // T-179: the same plain-language checks the AI's answers get
    if (declinedOrOnlyAsked(projectDescription, match.matchedKeyword) || coveredByMainService(match.words, main)) {
      console.log(`[CrossService] Skipping keyword match for "${match.serviceName}": declined, only asked about, or covered by the chosen service`)
      continue
    }
    recommendations.push(match)
    console.log(`[CrossService] Keyword detected: ${match.serviceName} (keyword: "${match.matchedKeyword}")`)
  }

  console.log(`[CrossService] Total detected: ${recommendations.length} services`)
  return { services: recommendations, notOffered }
}

/**
 * T-179, checks only: a stand-in for the model that reads the customer's
 * note for other services (detection and the pre-fill). A live model's
 * answers vary from run to run, so the checks script one. Honoured in local
 * development only (ENVIRONMENT=development); in production it is ignored.
 */
function sectionStandInAi(env: Env): AiClient | null {
  const base = env.ENVIRONMENT === 'development' ? env.SECTION_AI_BASE_URL : undefined
  if (!base) return null
  const generateText = async (prompt: string) => {
    const response = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }) })
    return response.text()
  }
  return { generateText } as unknown as AiClient
}

/**
 * Keyword-based service detection (fallback)
 * BUG-002 FIX: Now includes phrase verification to prevent false positives
 * Keyword matches must be genuine service requests, not incidental mentions
 */
function detectCrossServiceMentionsKeywords(
  projectDescription: string,
  otherServices: Array<{ id: string; name: string; detection_keywords?: string[] }>
): CrossServiceRecommendation[] {
  if (!projectDescription || otherServices.length === 0) {
    return []
  }

  const textLower = projectDescription.toLowerCase()
  const recommendations: CrossServiceRecommendation[] = []

  for (const service of otherServices) {
    // Check service name first
    const serviceNameLower = service.name.toLowerCase()
    if (textLower.includes(serviceNameLower)) {
      // BUG-002: Verify this is a genuine request, not just a mention
      const phraseContext = extractPhraseContext(projectDescription, service.name)
      if (isGenuineServiceRequest(phraseContext)) {
        recommendations.push({
          serviceId: service.id,
          serviceName: service.name,
          reason: `You mentioned "${service.name}" in your description`,
          matchedKeyword: service.name,
          words: sentenceAround(projectDescription, service.name).slice(0, 160),
        })
      } else {
        console.log(`[CrossService] Skipping "${service.name}" - not a genuine request (${phraseContext.length} chars of context)`)
      }
      continue
    }

    // Check detection keywords (only if they exist and have content)
    if (service.detection_keywords && service.detection_keywords.length > 0) {
      let matched = false
      for (const keyword of service.detection_keywords) {
        const keywordLower = keyword.toLowerCase().trim()
        if (!keywordLower) continue

        // Use word boundary matching
        const regex = new RegExp(`\\b${escapeRegExp(keywordLower)}\\b`, 'i')
        const match = regex.exec(projectDescription.toLowerCase())

        if (match) {
          // BUG-002 FIX: Extract actual phrase context and verify it's a genuine request
          const phraseContext = extractPhraseContext(projectDescription, keyword)

          if (!isGenuineServiceRequest(phraseContext)) {
            console.log(`[CrossService] Skipping keyword "${keyword}" for "${service.name}" - not a request (${phraseContext.length} chars of context)`)
            continue
          }

          recommendations.push({
            serviceId: service.id,
            serviceName: service.name,
            reason: `Based on: "${phraseContext}"`,
            matchedKeyword: keyword,
            words: sentenceAround(projectDescription, keyword).slice(0, 160),
          })
          matched = true
          break // Only one match per service
        }
      }

      if (!matched) {
        // Log when keywords exist but didn't match
        console.log(`[CrossService] Keywords for "${service.name}" didn't match or weren't requests: [${service.detection_keywords.join(', ')}]`)
      }
    } else {
      // Log when no keywords configured
      console.log(`[CrossService] No detection keywords configured for "${service.name}"`)
    }
  }

  return recommendations
}

/**
 * BUG-002 FIX: Extract context around a matched keyword/phrase
 * Returns ~60 chars of context centered on the match
 */
function extractPhraseContext(text: string, keyword: string): string {
  const textLower = text.toLowerCase()
  const keywordLower = keyword.toLowerCase()
  const index = textLower.indexOf(keywordLower)

  if (index < 0) return keyword

  const contextRadius = 30
  const start = Math.max(0, index - contextRadius)
  const end = Math.min(text.length, index + keyword.length + contextRadius)

  let context = text.substring(start, end).trim()

  // Add ellipsis if truncated
  if (start > 0) context = '...' + context
  if (end < text.length) context = context + '...'

  return context
}

/**
 * BUG-002 FIX: Verify that a phrase context indicates a genuine service request
 * Returns true if the customer is actively requesting/needing the service
 * Returns false if it's just an incidental mention or description
 */
function isGenuineServiceRequest(phraseContext: string): boolean {
  const contextLower = phraseContext.toLowerCase()

  // Patterns that indicate a genuine request
  const requestPatterns = [
    /\b(need|needs|needed)\b/i,
    /\b(want|wants|wanted)\b/i,
    /\b(require|requires|required)\b/i,
    /\b(looking for|looking to)\b/i,
    /\b(interested in)\b/i,
    /\b(please|could you|can you|would you)\b/i,
    /\b(also|as well|too|additionally)\b/i,
    /\b(might need|may need|probably need)\b/i,
    /\b(should|must|have to)\b/i,
    /\b(quote for|estimate for|price for)\b/i,
    /\b(help with|assist with)\b/i,
    /\b(clean|cleaning|repair|fix|install|replace|service)\b/i,  // Action verbs
  ]

  // Patterns that indicate it's NOT a request (just describing a problem or situation)
  // ISSUE-5 FIX: Added explicit negation patterns to prevent false positives
  const nonRequestPatterns = [
    /\b(overflow|overflows|overflowing)\b/i,  // "gutters overflow" ≠ "need gutter cleaning"
    /\b(sometimes|occasionally)\b/i,  // Describing occasional issues
    /\b(used to|in the past)\b/i,  // Historical context
    /\b(because of|due to|caused by)\b/i,  // Explaining root cause
    /\b(near|next to|beside|by the)\b/i,  // Describing location
    // ISSUE-5: Explicit negation patterns - customer explicitly declined this service
    /\b(not for this|not for now|not this time)\b/i,  // "not for this quote"
    /\b(don'?t need|won'?t need|no need)\b/i,  // "don't need", "won't need"
    /\b(not needed|not required|not necessary)\b/i,  // "not needed"
    /\b(don'?t want|won'?t want)\b/i,  // "don't want"
    /\b(just mentioning|for context|for reference)\b/i,  // "just mentioning for context"
    /\b(thinking of|considering|might|maybe)\b.*\b(but not|but later|another time)\b/i,  // "thinking of X but not for this"
    /\b(separate|different|another)\s+(quote|job|project)\b/i,  // "separate quote"
  ]

  // Check for non-request patterns first (more specific)
  for (const pattern of nonRequestPatterns) {
    if (pattern.test(contextLower)) {
      // This looks like a situational description, not a request
      // But check if there's also a request pattern (e.g., "gutters overflow, need cleaning")
      const hasRequestPattern = requestPatterns.some(p => p.test(contextLower))
      if (!hasRequestPattern) {
        return false
      }
    }
  }

  // Check for request patterns
  return requestPatterns.some(p => p.test(contextLower))
}

/**
 * Escape special regex characters
 */
function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * FIX-8: Detect if customer explicitly mentioned access difficulty in their description
 * Returns override value if found, null otherwise
 */
export function detectAccessOverrideFromDescription(description: string): { value: string; matchedPhrase: string } | null {
  // Easy access patterns
  const easyPatterns = [
    /access\s+is\s+easy/i,
    /easy\s+access/i,
    /readily\s+accessible/i,
    /good\s+access/i,
    /easy\s+to\s+access/i,
    /easily\s+accessible/i,
    /no\s+access\s+issues/i,
    // T-223 (A4): "accessible from" was here. It says WHERE the access is, not that it is easy
    // ("only accessible from the back lane"), so it is not read as either.
  ]

  // Difficult access patterns
  const difficultPatterns = [
    /access\s+is\s+difficult/i,
    /difficult\s+access/i,
    /hard\s+to\s+access/i,
    /limited\s+access/i,
    /restricted\s+access/i,
    /tight\s+space/i,
    /confined\s+space/i,
  ]

  // Check easy patterns first
  for (const pattern of easyPatterns) {
    const match = pattern.exec(description)
    if (match) {
      return { value: 'easy', matchedPhrase: match[0] }
    }
  }

  // Check difficult patterns
  for (const pattern of difficultPatterns) {
    const match = pattern.exec(description)
    if (match) {
      return { value: 'difficult', matchedPhrase: match[0] }
    }
  }

  return null
}

/**
 * Stop words to exclude when extracting significant words from addon/service text.
 * Used by isAddonCoveredByService() and isAddonConflictingWithExcludes().
 */
const ADDON_STOP_WORDS = new Set([
  'and', 'the', 'for', 'with', 'from', 'into', 'onto', 'upon',
  'unit', 'setup', 'service', 'new', 'old', 'per', 'each', 'all',
  'any', 'our', 'your', 'this', 'that', 'will', 'can', 'may',
])

/**
 * Extract significant words (>3 chars, excluding stop words) from text.
 * Used for generic word-overlap matching between addons, services, and scope items.
 */
function extractSignificantWords(text: string): string[] {
  return text.toLowerCase()
    .split(/[\s_\-/&,()]+/)
    .filter(word => word.length > 3 && !ADDON_STOP_WORDS.has(word))
}

/**
 * Check if an addon's functionality is already part of the core service.
 * Uses generic word-overlap matching — no hardcoded keywords.
 * Returns true if the addon should be filtered out (not recommended).
 */
function isAddonCoveredByService(
  _addonId: string,
  serviceName: string,
  scopeIncludes: string[] = [],
  addonLabel: string = ''
): boolean {
  if (!addonLabel) return false

  const addonWords = extractSignificantWords(addonLabel)
  if (addonWords.length === 0) return false

  const serviceText = [serviceName, ...scopeIncludes].join(' ').toLowerCase()

  // Check if any significant word from the addon label appears in the service text
  return addonWords.some(word => serviceText.includes(word))
}

/**
 * Check if an addon conflicts with scope_excludes.
 * Uses minimum-overlap approach to avoid false positives from single-word matches.
 *
 * Matching rules:
 * 1. Direct substring match (addon label contains exclusion or vice versa) → blocked
 * 2. Significant word overlap: ≥2 words overlap OR Jaccard similarity >0.4 → blocked
 *
 * Returns true if the addon should be filtered out (conflicts with exclusion).
 */
function isAddonConflictingWithExcludes(
  _addonId: string,
  addonLabel: string,
  scopeExcludes: string[] = []
): boolean {
  if (!scopeExcludes || scopeExcludes.length === 0) return false

  const addonLabelLower = addonLabel.toLowerCase()
  const addonWords = extractSignificantWords(addonLabel)

  for (const exclude of scopeExcludes) {
    const excludeLower = exclude.toLowerCase()

    // Check 1: Direct substring match (addon label contains exclusion or vice versa)
    if (addonLabelLower.includes(excludeLower) || excludeLower.includes(addonLabelLower)) {
      console.log(`[Processor] Addon "${addonLabel}" conflicts with exclusion "${exclude}" (direct match)`)
      return true
    }

    // Check 2: Minimum-overlap approach using significant words
    const excludeWords = extractSignificantWords(exclude)
    if (addonWords.length === 0 || excludeWords.length === 0) continue

    const overlap = addonWords.filter(w => excludeWords.includes(w))
    const overlapCount = overlap.length

    // Require ≥2 overlapping words OR Jaccard similarity >0.4
    if (overlapCount >= 2) {
      console.log(`[Processor] Addon "${addonLabel}" conflicts with exclusion "${exclude}" (${overlapCount} word overlap: ${overlap.join(', ')})`)
      return true
    }

    const union = new Set([...addonWords, ...excludeWords])
    const jaccard = overlapCount / union.size
    if (jaccard > 0.4) {
      console.log(`[Processor] Addon "${addonLabel}" conflicts with exclusion "${exclude}" (Jaccard: ${jaccard.toFixed(2)})`)
      return true
    }
  }

  return false
}

/**
 * Categorize a pricing note by priority for deduplication.
 * Higher priority notes are kept when deduplicating.
 */
function getNotePriority(note: string): number {
  const lower = note.toLowerCase()
  if (lower.includes('validation') || lower.includes('corrected') || lower.includes('adjusted')) return 4
  if (lower.includes('discrepanc') || lower.includes('conflict') || lower.includes('mismatch')) return 3
  if (lower.includes('recommend') || lower.includes('suggest') || lower.includes('note:')) return 2
  return 1 // informational / fallback
}

/**
 * Deduplicate pricing notes using 3 strategies:
 * 1. Exact dedup (Set)
 * 2. Semantic dedup: >50% significant word overlap → keep longer/more specific note
 * 3. Limit to max 3, keeping highest priority
 */
function deduplicateNotes(notes: string[]): string[] {
  if (!notes || notes.length <= 1) return notes

  // Step 1: Exact dedup
  const unique = [...new Set(notes)]
  if (unique.length <= 1) return unique

  // Step 2: Semantic dedup — remove notes with >50% word overlap (keep longer)
  const deduped: string[] = []
  for (const note of unique) {
    const noteWords = extractSignificantWords(note)
    let isDuplicate = false

    for (let i = 0; i < deduped.length; i++) {
      const existing = deduped[i]!
      const existingWords = extractSignificantWords(existing)
      if (noteWords.length === 0 || existingWords.length === 0) continue

      const overlap = noteWords.filter(w => existingWords.includes(w)).length
      const smallerLen = Math.min(noteWords.length, existingWords.length)
      const overlapRatio = overlap / smallerLen

      if (overlapRatio > 0.5) {
        // Keep the longer/more specific note
        if (note.length > existing.length) {
          deduped[i] = note
        }
        isDuplicate = true
        break
      }
    }

    if (!isDuplicate) {
      deduped.push(note)
    }
  }

  if (deduped.length <= 3) return deduped

  // Step 3: Limit to 3, keeping highest priority
  return deduped
    .sort((a, b) => getNotePriority(b) - getNotePriority(a))
    .slice(0, 3)
}

/**
 * Find matching form answer with flexible matching
 * Supports exact match, normalized match, and semantic matching for common patterns
 *
 * NOTE: Kept for potential backward compatibility but unused after AD-007 refactor.
 * The new approach iterates form answers directly instead of matching expected signals.
 * Exported for potential use by other modules.
 */
export function findMatchingFormAnswer(
  formAnswers: Array<{ fieldId: string; value: string | number | boolean | string[] }>,
  signalKey: string
): { fieldId: string; value: string | number | boolean | string[] } | undefined {
  // 1. Exact match
  let match = formAnswers.find(a => a.fieldId === signalKey)
  if (match) return match

  // 2. Normalized match (remove underscores, spaces, case insensitive)
  const normalizedKey = signalKey.toLowerCase().replace(/[_\s]/g, '')
  match = formAnswers.find(a =>
    a.fieldId.toLowerCase().replace(/[_\s]/g, '') === normalizedKey
  )
  if (match) return match

  // 3. Semantic matching for common patterns
  // Maps signal keys to possible form field ID patterns
  // This handles cases where AI generates different IDs for signals vs form fields
  // IMPORTANT: Patterns are checked in order - put more specific patterns first
  // IMPORTANT: Avoid overly broad patterns that could match wrong fields
  const semanticPatterns: Record<string, string[]> = {
    // Area/size signals - these should match "room_sizes", "area", "sqft" fields
    'total_area': ['room_sizes', 'total_area', 'area_sqft', 'sqft', 'square_footage'],
    'total_area_sqft': ['room_sizes', 'room_sizes_sqft', 'area_sqft', 'square_footage', 'total_sqft', 'total_area'],
    'surface_area': ['room_sizes', 'area_sqft', 'sqft', 'square_footage', 'total_area'],
    // Stair signals
    'has_stairs': ['staircase_present', 'has_staircase', 'stairs_present'],
    'stair_count': ['stair_count', 'number_of_stairs', 'stairs_count', 'stair_quantity', 'num_stairs'],
    // Furniture signals
    'requires_furniture_moving': ['furniture_moving', 'furniture_moving_required', 'move_furniture', 'furniture_moving_needed'],
    'furniture_moving_needed': ['furniture_moving', 'furniture_moving_required', 'move_furniture', 'requires_furniture_moving'],
    'furniture_moving_required': ['furniture_moving', 'furniture_moving_needed', 'move_furniture'],
    // Count signals - be specific to avoid matching "room_sizes" for "room_count"
    'item_count': ['number_of_items', 'item_quantity', 'num_items', 'total_items'],
    'room_count': ['number_of_rooms', 'room_count', 'num_rooms', 'total_rooms', 'how_many_rooms'],
    'window_count': ['number_of_windows', 'window_count', 'num_windows', 'total_windows'],
    // Condition signals
    'subfloor_condition': ['subfloor_material', 'subfloor', 'floor_condition', 'subfloor_state'],
    'condition_rating': ['condition', 'state', 'quality'],
    // Type signals
    'floor_type': ['flooring_type', 'flooring', 'floor'],
    'carpet_type': ['carpet_style', 'carpet_grade', 'carpet'],
  }

  const patterns = semanticPatterns[signalKey.toLowerCase()] || []
  for (const pattern of patterns) {
    // Match against normalized pattern - require EXACT match to avoid false positives
    // e.g., "room_sizes" should NOT match "room_count" just because both contain "room"
    const normalizedPattern = pattern.toLowerCase().replace(/[_\s]/g, '')
    match = formAnswers.find(a => {
      const normalizedFieldId = a.fieldId.toLowerCase().replace(/[_\s]/g, '')
      // Exact match only - no substring matching to avoid false positives
      return normalizedFieldId === normalizedPattern
    })
    if (match) {
      console.log(`[Processor] Semantic match: signal "${signalKey}" matched form field "${match.fieldId}"`)
      return match
    }
  }

  return undefined
}

/**
 * Find signal match between form field ID and AI signal keys
 *
 * With the canonical signal key system (deriveSignalKey), form fields
 * and AI signals should use identical keys. This function handles:
 * 1. Direct match via mapsToSignal (primary mechanism)
 * 2. Exact fieldId match (fallback)
 * 3. Simple normalized match for minor variations (legacy support)
 *
 * NO hardcoded synonym maps - the canonical key system eliminates the need.
 *
 * @param formFieldId - The field ID from the form (e.g., "paper_count")
 * @param aiSignalKeys - Array of signal keys extracted by AI
 * @param mapsToSignal - Optional explicit signal mapping from widget config
 * @returns The matching AI signal key, or undefined if no match
 */
function findSemanticSignalMatch(
  formFieldId: string,
  aiSignalKeys: string[],
  mapsToSignal?: string
): string | undefined {
  if (aiSignalKeys.length === 0) return undefined

  // 1. Primary: If explicit mapsToSignal exists and matches an AI key, use it
  if (mapsToSignal && aiSignalKeys.includes(mapsToSignal)) {
    console.log(`[Processor] Direct mapsToSignal match: ${mapsToSignal}`)
    return mapsToSignal
  }

  // 2. Check if fieldId directly matches an AI signal key
  if (aiSignalKeys.includes(formFieldId)) {
    return formFieldId
  }

  // 3. Simple normalized matching for minor variations (backward compatibility)
  // This handles cases like underscores vs spaces, case differences
  const normalizeKey = (key: string): string => {
    return key
      .toLowerCase()
      .replace(/[_\s-]/g, '')  // Remove separators
  }

  const normalizedFieldId = normalizeKey(formFieldId)
  const normalizedMapsTo = mapsToSignal ? normalizeKey(mapsToSignal) : null

  for (const aiKey of aiSignalKeys) {
    const normalizedAi = normalizeKey(aiKey)

    // Check normalized match against fieldId
    if (normalizedAi === normalizedFieldId) {
      console.log(`[Processor] Normalized match: "${formFieldId}" -> "${aiKey}"`)
      return aiKey
    }

    // Check normalized match against mapsToSignal
    if (normalizedMapsTo && normalizedAi === normalizedMapsTo) {
      console.log(`[Processor] Normalized mapsToSignal match: "${mapsToSignal}" -> "${aiKey}"`)
      return aiKey
    }
  }

  // 4. Handle singular/plural variations
  const singularize = (s: string): string => {
    if (s.endsWith('ies')) return s.slice(0, -3) + 'y'
    if (s.endsWith('es') && !s.endsWith('ss')) return s.slice(0, -2)
    if (s.endsWith('s') && !s.endsWith('ss')) return s.slice(0, -1)
    return s
  }

  const singularFieldId = singularize(normalizedFieldId)
  for (const aiKey of aiSignalKeys) {
    const singularAi = singularize(normalizeKey(aiKey))
    if (singularAi === singularFieldId) {
      console.log(`[Processor] Singular match: "${formFieldId}" -> "${aiKey}"`)
      return aiKey
    }
  }

  // No match found - this is fine, form field creates a new signal
  return undefined
}

/**
 * ISSUE-6 FIX: Detect ambiguous values that shouldn't be included in firm pricing
 * Returns the ambiguity type or null if the value is definitive
 */
function detectAmbiguousValue(value: string | number | boolean | string[]): 'maybe' | 'quote_option' | null {
  if (typeof value !== 'string') return null

  const valueLower = value.toLowerCase().trim()

  // Values that indicate uncertainty
  const maybePatterns = [
    'possibly', 'possible', 'maybe', 'perhaps', 'might',
    'not sure', 'unsure', 'uncertain', 'depends',
    'tbd', 'to be determined', 'to be decided',
  ]

  // Values that indicate the customer wants it as an option/add-on
  const quoteOptionPatterns = [
    'quote_option', 'quote option', 'optional', 'as option',
    'if possible', 'if available', 'if needed',
  ]

  if (maybePatterns.some(p => valueLower === p || valueLower.includes(p))) {
    return 'maybe'
  }

  if (quoteOptionPatterns.some(p => valueLower === p || valueLower.includes(p))) {
    return 'quote_option'
  }

  return null
}

// ============================================================================
// SIGNAL TYPE RESOLUTION
// ============================================================================

/**
 * Map widget/suggestedField type to signal type.
 * text/textarea → string, number → number, boolean/checkbox → boolean, select/radio/dropdown → enum
 */
function mapFieldTypeToSignalType(fieldType: string): ResolvedSignalType['type'] | null {
  switch (fieldType) {
    case 'text':
    case 'textarea':
      return 'string'
    case 'number':
      return 'number'
    case 'boolean':
    case 'checkbox':
      return 'boolean'
    case 'select':
    case 'radio':
    case 'dropdown':
      return 'enum'
    default:
      return null
  }
}

/**
 * Strict last-resort type inference from value alone.
 * Only returns 'number' if the ENTIRE cleaned string matches a numeric pattern.
 * Returns null (not 'string') when uncertain — null means "I don't know", falls to default.
 */
function inferSignalTypeFromValue(value: string | number | boolean | string[]): ResolvedSignalType['type'] | null {
  if (typeof value === 'number') return 'number'
  if (typeof value === 'boolean') return 'boolean'
  if (Array.isArray(value)) return null
  if (typeof value === 'string') {
    const cleaned = value.replace(/,/g, '').trim()
    // Only treat as number if the ENTIRE string is a valid number
    if (cleaned && /^-?\d+(\.\d+)?$/.test(cleaned)) return 'number'
  }
  return null
}

/**
 * Resolve signal type using metadata-first priority cascade.
 * Consults all metadata sources before falling back to value inference.
 *
 * Priority:
 * 1. expected_signals config (authoritative, explicitly configured)
 * 2. Widget field type (text/textarea → string, number → number, etc.)
 * 3. draft_config.suggestedFields type (same mapping as widget field)
 * 4. Strict inference (last resort, only if ENTIRE string matches numeric regex)
 * 5. Default → string
 *
 * Key rule: If ANY metadata source declares a type, inference is skipped entirely.
 */
export function resolveSignalType(
  signalKey: string,
  fieldId: string,
  value: string | number | boolean | string[],
  expectedSignals?: Array<{ signalKey: string; type: string }>,
  widgetField?: { type: string } | null,
  draftConfig?: { suggestedFields?: Array<{ fieldId: string; type: string }> } | null,
): ResolvedSignalType {
  // Priority 1: expected_signals config
  if (expectedSignals && expectedSignals.length > 0) {
    const expectedSignal = expectedSignals.find(s => s.signalKey === signalKey)
    if (expectedSignal) {
      const type = expectedSignal.type as ResolvedSignalType['type']
      console.log(`[Processor] Signal type resolved: ${signalKey} = ${type} (source: expected_signals)`)
      return { type, source: 'expected_signals' }
    }
  }

  // Priority 2: Widget field type
  if (widgetField) {
    const mapped = mapFieldTypeToSignalType(widgetField.type)
    if (mapped) {
      console.log(`[Processor] Signal type resolved: ${signalKey} = ${mapped} (source: widget_field, fieldType: ${widgetField.type})`)
      return { type: mapped, source: 'widget_field' }
    }
  }

  // Priority 3: draft_config.suggestedFields type
  if (draftConfig?.suggestedFields) {
    const suggested = draftConfig.suggestedFields.find(f => f.fieldId === fieldId)
    if (suggested) {
      const mapped = mapFieldTypeToSignalType(suggested.type)
      if (mapped) {
        console.log(`[Processor] Signal type resolved: ${signalKey} = ${mapped} (source: draft_config, fieldType: ${suggested.type})`)
        return { type: mapped, source: 'draft_config' }
      }
    }
  }

  // Priority 4: Strict inference (no metadata found)
  const inferred = inferSignalTypeFromValue(value)
  if (inferred) {
    console.log(`[Processor] Signal type resolved: ${signalKey} = ${inferred} (source: inference)`)
    return { type: inferred, source: 'inference' }
  }

  // Priority 5: Default
  console.log(`[Processor] Signal type resolved: ${signalKey} = string (source: default)`)
  return { type: 'string', source: 'default' }
}

/**
 * Convert form value to signal type
 * Handles comma-separated numeric values by summing them (e.g., "130,120,95,80" → 425)
 * ISSUE-6 FIX: Returns null for ambiguous values (e.g., "possibly", "maybe")
 */
export function convertFormValueToSignal(
  value: string | number | boolean | string[],
  expectedType: string
): string | number | boolean | null {
  // ISSUE-6 FIX: Skip ambiguous values - they shouldn't affect firm pricing
  const ambiguity = detectAmbiguousValue(value)
  if (ambiguity) {
    console.log(`[Processor] Skipping ambiguous value "${value}" (type: ${ambiguity}) - not included in firm pricing`)
    return null
  }
  if (expectedType === 'number') {
    // Handle array of values (sum them)
    if (Array.isArray(value)) {
      const nums = value.map(v => parseFloat(String(v))).filter(n => !isNaN(n))
      return nums.length > 0 ? nums.reduce((sum, n) => sum + n, 0) : null
    }

    // Handle comma-containing values
    if (typeof value === 'string') {
      if (value.includes(',')) {
        // Detect thousands-separator pattern (e.g., "1,500" or "12,000")
        // Thousands separators: digits then comma then exactly 3 digits (possibly repeated)
        const thousandsSepPattern = /^\d{1,3}(,\d{3})+(\.\d+)?$/
        if (thousandsSepPattern.test(value.trim())) {
          // Remove commas — "1,500" → 1500, "1,200,000" → 1200000
          const parsed = parseFloat(value.replace(/,/g, ''))
          console.log(`[Processor] Parsed thousands-separated value "${value}" → ${parsed}`)
          return isNaN(parsed) ? null : parsed
        }

        // Otherwise comma-separated measurements of ONE thing (e.g., "130,120,95" → sum).
        // T-223 (A4): only when every part is a number, with the same unit word or none. Parts
        // that name different things ("3 rooms, 200 sqft") are not one quantity: until T-223
        // they were added up (203). Such an answer is not a number we can price from, so it is
        // left out and the quantity is asked for.
        const parts = value.split(',').map((part) => /^\s*(\d+(?:\.\d+)?)\s*([^\d\s][^\d]*)?$/.exec(part))
        const units = new Set(parts.map((part) => (part?.[2] ?? '').trim().toLowerCase()))
        if (parts.length > 0 && parts.every((part) => part !== null) && units.size === 1) {
          const total = parts.reduce((sum, part) => sum + parseFloat(part![1]!), 0)
          console.log(`[Processor] Parsed comma-separated values → total: ${total}`)
          return total
        }
        console.log('[Processor] A comma-separated answer with mixed parts is not one quantity: left out')
        return null
      }
      // Single number
      const parsed = parseFloat(value)
      return isNaN(parsed) ? null : parsed
    }

    if (typeof value === 'number') return value
    return null
  }

  if (expectedType === 'boolean') {
    if (typeof value === 'boolean') return value
    if (typeof value === 'string') {
      const lower = value.toLowerCase()
      return ['true', 'yes', '1', 'on'].includes(lower)
    }
    return null
  }

  // String or enum - convert to string
  if (Array.isArray(value)) {
    return value.join(', ')
  }
  return String(value)
}

// ============================================================================
// VALIDATION LOGGING
// ============================================================================

import type {
  ValidationInputSnapshot,
  ValidationQuoteSnapshot,
} from '@qolumns/shared'

/**
 * Log parameters for validation result
 */
interface LogValidationParams {
  quoteId: string
  tenantId: string
  serviceId: string
  inputSnapshot: ValidationInputSnapshot
  originalQuoteSnapshot: ValidationQuoteSnapshot
  validationResult: ValidationResult
  outcome: ValidationOutcome
}

/**
 * Log validation result to database for learning and analytics
 * This is called asynchronously to not block the quote processing
 */
async function logValidationResult(
  supabase: SupabaseClient,
  params: LogValidationParams
): Promise<void> {
  const {
    quoteId,
    tenantId,
    serviceId,
    inputSnapshot,
    originalQuoteSnapshot,
    validationResult,
    outcome,
  } = params

  // Extract config suggestions from issues
  const configSuggestions = validationResult.issues
    .filter(issue => issue.suggestedConfigFix)
    .map(issue => ({
      type: 'update_config' as const,
      target: issue.category,
      suggestion: issue.suggestedConfigFix!,
      wouldPrevent: 1,
    }))

  const { error } = await supabase
    .from('quote_validation_logs')
    .insert({
      quote_id: quoteId,
      tenant_id: tenantId,
      service_id: serviceId,
      input_snapshot: inputSnapshot,
      original_quote_snapshot: originalQuoteSnapshot,
      validation_result: validationResult,
      // corrections_applied stays null: the checker never corrects (T-166, AD-049)
      outcome,
      config_suggestions: configSuggestions.length > 0 ? configSuggestions : null,
    })

  if (error) {
    console.error('[Processor] Failed to log validation result:', error)
    // Don't throw - this is non-critical
  } else {
    console.log(`[Processor] Validation logged for quote ${quoteId}: outcome=${outcome}, issues=${validationResult.issues.length}`)
  }
}
