import type { AlsoAsked } from './quote-sections'
import type { RegionCode, UnitSystem, ReferenceObject } from './regions/types'
import type { AiUsageSummary } from './ai-models'
import type { IdentificationSpec } from './identification'
import type { ScanMeasure, ScanSpec } from './room-scan'
import type { WordingRepairRecord } from './wording-repair'
import type { LineSource } from './quantity-source'
import type { CertaintyReason } from './grading'

/**
 * Database types for the Qolumns platform
 * These types correspond to the Supabase schema
 */

// ============================================================================
// ENUMS
// ============================================================================

export type ServiceAreaMode = 'none' | 'postcode_allowlist' | 'county_state'
/**
 * T-189: the choice is gone and every quote is written in one style. The two
 * columns that carry this (`services.document_type_default`,
 * `quotes.document_type`) keep whatever they hold and are read by nothing.
 */
export type DocumentType = 'instant_estimate' | 'formal_quote' | 'proposal' | 'sow'
export type QuoteStatus =
  | 'queued'
  | 'generating'
  | 'pending_review'
  | 'awaiting_clarification'
  | 'sent'
  | 'viewed'
  | 'feedback_received'
  | 'revised'
  | 'accepted'
  | 'declined'
  | 'paid'
  | 'expired'
  | 'failed'
export type AssetType = 'image' | 'document' | 'pdf'
export type SubscriptionStatus = 'active' | 'past_due' | 'canceled' | 'trialing'

// ============================================================================
// TABLE TYPES
// ============================================================================

export interface TenantBranding {
  logoAssetId: string | null
  primaryColor: string
  footerNotes: string | null
  /** Short strapline shown under the business name (quote, widget, PDF) */
  tagline?: string | null
  /** Contact details shown on the quote document and PDF */
  phone?: string | null
  email?: string | null
  website?: string | null
}

export interface TenantTemplate {
  showLineItems: boolean
  includeAssumptions: boolean
  includeExclusions: boolean
  validityDays: number
  acceptQuoteEnabled?: boolean
}

export interface Tenant {
  id: string
  name: string
  /** T-133 (AD-025): market region — drives currency, units, tax wording, reference sizes */
  region: RegionCode
  /** T-133: unit-system override; null = region default */
  unit_system: UnitSystem | null
  currency: string
  tax_enabled: boolean
  tax_label: string | null
  tax_rate: number
  service_area_mode: ServiceAreaMode
  service_area_values: string[]
  branding_json: TenantBranding
  template_json: TenantTemplate
  notification_email: string | null
  default_terms_text: string | null
  /** T-201: the one automatic reminder to a customer (migration 50); absent or true = on */
  customer_reminder_enabled?: boolean
  /** T-202: when each test estimate of the last 24 hours was started (migration 51); written by the server only */
  test_estimate_times?: string[]
  /** T-149: public quote page address /quote/{slug} (migration 32) */
  slug: string
  /** T-149: set when the business changed its slug (allowed once) */
  slug_changed_at?: string | null
  /** T-149: first time the quote link was copied / the quote page was visited */
  quote_link_copied_at?: string | null
  quote_link_first_visit_at?: string | null
  /** T-150: setup answer — a vertical pack id, or 'other' (+ trade_other) */
  trade?: string | null
  trade_other?: string | null
  /** T-150: plan picked on the pricing page before signup (billing pre-select) */
  selected_plan?: string | null
  /** T-189: first-visit source at sign-up ({ utm, referrer, landing, at }); server-only, null when none */
  signup_source?: Record<string, unknown> | null
  /** T-150: the business skipped guided setup */
  onboarding_skipped_at?: string | null
  /** T-152: when the business confirmed its prices (setup or the Prices page) */
  prices_checked_at?: string | null
  created_at: string
  updated_at: string
  /** T-226: where the business is (ISO 3166-1 alpha-2); money, dates, postcode and tax word follow it. Null on rows before migration 65 */
  country: string | null
  /** T-226: the currency the business pays its plan in ('USD' | 'GBP'); server-only */
  billing_currency: string | null
}

export interface UserProfile {
  id: string // UUID from auth.users
  tenant_id: string
  role: string
  display_name: string | null
  created_at: string
  updated_at: string
}

export interface TenantSite {
  id: string
  tenant_id: string
  domain: string
  tenant_key: string
  is_active: boolean
  created_at: string
  updated_at: string
}

export interface ServiceMediaConfig {
  minPhotos: number
  maxPhotos: number
  photoGuidance: string | null
  /** Required photo angles with guidance (e.g., "full view", "close-up of damage") */
  requiredAngles?: Array<{
    id: string
    label: string
    guidance?: string
  }>
}

// ============================================================================
// WORK-STEP PRICING MODEL TYPES
// ============================================================================

/**
 * Quantity source for per-unit/per-hour pricing
 * Explicitly declares where the quantity comes from for deterministic pricing
 */
export interface QuantitySource {
  /** Source type for the quantity */
  type: 'form_field' | 'constant' | 'ai_signal' | 'derived'
  /** For form_field: which question provides the quantity */
  fieldId?: string
  /** For constant: fixed quantity (e.g., 1 for "Kitchen" which is always 1 per house) */
  value?: number
  /** For ai_signal: which AI signal to use (use with caution - lower trust) */
  signalKey?: string
  /**
   * For derived (T-125): deterministic expression over form fieldIds / signal
   * keys, e.g. "ceil(max(0, num_transactions - 1000) / 500)". Evaluated by
   * packages/shared/src/formula.ts — arithmetic, ceil/floor/round/abs/min/max.
   */
  formula?: string
  /**
   * T-131 (R2-2, catalogue semantics): when true, an unanswered form field
   * means quantity ZERO ("the customer didn't ask for this item") — the line
   * is dropped as a trusted non-selection, instead of the untrusted ×1
   * placeholder fallback. Use for price-list/menu items.
   */
  missingMeansZero?: boolean
}

/**
 * Work step configuration - a standard operation with cost rules
 */
export interface WorkStepConfig {
  id: string
  name: string
  description: string
  /**
   * 'credit' (T-131, R2-5): a deduction — trade-in/resale offsets. Priced
   * like fixed/per_unit but SUBTRACTED, rendered as a negative line.
   */
  costType: 'fixed' | 'per_unit' | 'per_hour' | 'percent' | 'credit'
  /**
   * Default cost (fixed amount, or per-unit/hour rate).
   * For costType 'percent' (T-125): the percentage, e.g. 10 for 10%.
   * For costType 'credit' (T-131): the deduction amount (positive number).
   */
  defaultCost: number
  /**
   * T-131 (F2b, bounded pricing): honest uncertainty band for from-prices and
   * stated ranges ("from £4,800", "£40 to £120"). defaultCost carries the
   * from/low anchor; the band widens the customer-facing estimate interval
   * and caps the grade at B. Never AI-invented — only from stated figures.
   */
  costBand?: { low: number; high: number }
  /**
   * For costType 'percent' (T-125): what the percentage applies to —
   * 'subtotal' (running total when evaluated, after all non-percent steps) or
   * an array of work-step ids whose priced amounts are summed.
   */
  percentOf?: string[] | 'subtotal'
  /** Optional steps only apply when trigger condition is met */
  optional: boolean
  /** Signal key that determines if this step is needed */
  triggerSignal?: string
  /** Condition for triggering this step */
  triggerCondition?: {
    operator: 'equals' | 'gt' | 'gte' | 'lt' | 'lte' | 'exists' | 'not_exists'
    value?: string | number | boolean
  }
  /**
   * T-126: form-bound condition — the step applies only when the customer's
   * answer matches (same shape as multiplier conditions). Use for conditional
   * fixed charges like "SUV +£25" or "weekend +£20". Takes precedence over
   * triggerSignal when both are present.
   */
  when?: {
    fieldId: string
    operator?: 'equals' | 'contains' | 'gt' | 'lt' | 'gte' | 'lte'
    equals?: string | number | boolean
    value?: string | number
  }
  /**
   * Explicit quantity source (required for per_unit/per_hour)
   * - form_field: Use value from customer's form answer (most trusted)
   * - constant: Fixed quantity (e.g., always 1)
   * - ai_signal: Use AI-extracted signal (legacy, lower trust)
   */
  quantitySource?: QuantitySource
  /** Display label for quantity (e.g., "bedrooms", "sq ft", "hours") */
  unitLabel?: string
  /**
   * T-225 (B1): what a line priced from a measurement of the customer's photos is charged on.
   * The business's own setting; the measurement measures exactly that (charged-on.ts).
   * Absent: the line is measured as it always was.
   */
  chargedOn?: ChargedOn
  /**
   * T-225 (B2): the two options as they are put to the business, in its trade's plain words, and
   * the words for what is taken off. Data (a template's, or the AI draft's); shown on the
   * dashboard only, never read by pricing or by a measurement.
   */
  chargedOnChoice?: { whole: string; less: string; takenOff: string }
}

/**
 * T-225 (B1): what a measured price line is charged on.
 *  - 'whole': the whole of what is measured, with nothing taken off;
 *  - 'less':  what is measured less what the business takes off, named in `less` in its own
 *             words (for a wall: "windows and doors").
 */
export interface ChargedOn {
  basis: 'whole' | 'less'
  /** For 'less': what is taken off, in the business's own words */
  less?: string
}

/**
 * Expected signal configuration - what AI should extract
 */
export interface ExpectedSignalConfig {
  /** Unique key for this signal (e.g., "item_count", "surface_area") */
  signalKey: string
  /** Data type of the signal value */
  type: 'number' | 'enum' | 'boolean' | 'string'
  /** For enum type: possible values */
  possibleValues?: string[]
  /** Human-readable description of what this signal represents */
  description: string
  /**
   * T-133: unit of a numeric quantity signal (e.g. 'sqft', 'sqm', 'ft', 'gal').
   * Measurement geometry runs in metric and converts into this unit; envelope
   * bounds are expressed in it. Absent = taken from the pricing step's unit label.
   */
  unit?: string
  /**
   * Plausibility envelope (T-116, Measurement Engine M5) for quantity signals:
   * deterministic bounds computed from known facts. Rides expected_signals
   * persistence end-to-end — pack data, never hardcoded.
   */
  envelope?: {
    driverKey?: string
    minPerUnit?: number
    maxPerUnit?: number
    defaultDriver?: number
    absoluteMin: number
    absoluteMax: number
  }
  /**
   * T-139 (AD-029): this signal is IDENTIFIED from a label or nameplate
   * (capacity, fuel, model) rather than measured. Vision transcribes the
   * label verbatim; the pack's decode rules turn it into the value. Pack
   * data, never hardcoded.
   */
  identify?: IdentificationSpec
  /**
   * T-138 (AD-028): this quantity can come from the business's on-site LiDAR
   * room scan (geometry computed by code, converted into `unit`). Pack data.
   */
  scan?: ScanSpec
}

/**
 * AI draft configuration - complete starter blueprint
 */
export interface ServiceDraftConfig {
  /**
   * T-201: 'manual' marks a draft the service editor wrote for a service made
   * by hand, so that its questions are saved. Absent on a draft that came from
   * an AI draft, a template or an import (the ones marked "AI Draft").
   */
  source?: 'manual'
  scope: {
    included: string[]
    excluded: string[]
    assumptions: string[]
  }
  media: {
    minPhotos: number
    maxPhotos: number
    photoGuidance: string
    requiredAngles?: Array<{
      id: string
      label: string
      guidance?: string
    }>
  }
  pricing: {
    pricingModel: 'fixed' | 'per_unit' | 'tiered' | 'inspection_first'
    unitType: string | null
    baseFee: number
    minimumCharge: number
    workSteps: WorkStepConfig[]
    addOns: Array<{
      name: string
      price: number
      description: string
    }>
    siteVisit: {
      alwaysRecommend: boolean
      confidenceBelowPct: number
      estimateAbove: number
    }
  }
  expectedSignals: ExpectedSignalConfig[]
  suggestedFields: SuggestedField[]
  /**
   * T-133: pack-level reference-object overrides for anchored measurement.
   * Entries replace the region's object of the same id (or add new ones).
   */
  referenceObjects?: ReferenceObject[]
}

/**
 * A customer question/form field configuration
 */
export interface SuggestedField {
  label: string
  fieldId: string
  type: 'text' | 'textarea' | 'number' | 'dropdown' | 'radio' | 'checkbox' | 'boolean'
  required: boolean
  options?: string[]
  helpText?: string
  /** Whether this field is critical for accurate pricing */
  criticalForPricing?: boolean
  /**
   * Explicit mapping to a signal key.
   * For criticalForPricing fields, this MUST match a signalKey from expectedSignals.
   */
  mapsToSignal?: string
  /** T-222: the business marked this question "information only": it changes no price, by its own choice */
  infoOnly?: boolean
}

/**
 * Low confidence fallback mode
 */
export type LowConfidenceMode = 'show_range' | 'require_review' | 'request_more_info' | 'recommend_site_visit'

export interface Service {
  id: string
  tenant_id: string
  name: string
  description: string | null
  scope_includes: string[]
  scope_excludes: string[]
  default_assumptions: string[]
  media_config: ServiceMediaConfig
  active: boolean
  document_type_default: DocumentType
  /** Keywords that identify this service for cross-service detection */
  detection_keywords?: string[]
  /** Custom AI guidance for this service (industry-specific counting rules, etc.) */
  prompt_context?: string | null
  /** AI-generated draft configuration (complete starter blueprint) */
  draft_config?: ServiceDraftConfig | null
  /** Version number for tracking draft config updates */
  draft_config_version: number
  /** Timestamp when the draft config was generated */
  draft_config_generated_at?: string | null
  /** Work steps configuration - standard operations with cost rules */
  work_steps: WorkStepConfig[]
  /** Expected signals - what AI should extract from photos/form */
  expected_signals: ExpectedSignalConfig[]
  /** How to handle low confidence estimates */
  low_confidence_mode: LowConfidenceMode
  /** Confidence threshold for triggering fallback (0-1) */
  confidence_threshold: number
  /** High value threshold for triggering fallback */
  high_value_threshold?: number | null
  /** Pricing rules (base fee, add-ons, multipliers) - consolidated from standalone pricing table */
  pricing_rules?: PricingRules
  /** T-133: service is not subject to sales tax / VAT — the tenant tax line is skipped */
  tax_exempt?: boolean
  /** T-146: send quotes to the customer without business review (default false = review first) */
  auto_send?: boolean
  /** T-147: hide the estimate from the customer until the business approves (default false = show, then confirm) */
  hold_until_approved?: boolean
  created_at: string
  updated_at: string
}

export type MeasurementUnit = 'sqft' | 'sqm' | 'room' | 'item' | 'hour' | 'linear_ft' | 'linear_m'

export interface MeasurementModel {
  type: 'fixed' | 'per_unit'
  unit: MeasurementUnit | null
  unitLabel: string | null
  pricePerUnit: number
  askCustomerForQuantity: boolean
}

export interface SiteVisitRules {
  alwaysRecommend: boolean
  recommendWhenConfidenceBelow: number | null  // 0-1 scale
  recommendWhenEstimateAbove: number | null    // dollar amount
}

/**
 * Item catalog entry for inventory-based pricing (rentals, events, etc.)
 */
export interface ItemCatalogEntry {
  id: string
  name: string                 // "Chiavari Chair"
  aliases?: string[]           // ["tiffany chair", "ballroom chair"]
  pricePerUnit: number         // 8.50
  category?: string            // "seating", "tables", "decor"
}

/**
 * Detected item from AI image analysis
 */
export interface DetectedItem {
  itemType: string             // "round table", "chiavari chair", "chandelier"
  quantity: number             // 8, 64, 2
  confidence: number           // 0.0-1.0
  description?: string         // "silver chiavari chairs with cushions"
}

/**
 * Matched item - detected item linked to catalog entry
 */
export interface MatchedItem extends DetectedItem {
  catalogId: string            // ID of matched catalog item
  catalogName: string          // Name from catalog
  pricePerUnit: number         // Price from catalog
  matchConfidence: number      // How confident the match is (0-1)
}

/**
 * Cross-service pricing - pricing for additional services mentioned by customer
 */
export interface CrossServicePricing {
  serviceId: string
  serviceName: string
  reason: string               // Why this service was detected (e.g., "You mentioned wall painting")
  baseFee: number
  estimatedTotal: number
  breakdown: string[]
  extractedDetails: string[]   // Details extracted by AI from description
  isEstimate: boolean          // True if low confidence
  note: string                 // Contextual note about the estimate
}

/**
 * AI-generated recommendation for unused signals
 * When AI extracts signals that aren't used by any pricing work step,
 * this captures the AI's recommendation for potential additional work
 *
 * NOTE (AD-001 Compliance): Prices are NOT included in recommendations.
 * AI cannot set prices - all pricing must come from business configuration.
 * Recommendations only suggest WHAT might be needed, not how much it costs.
 */
export interface SignalRecommendation {
  /** The signal key that triggered this recommendation */
  signalKey: string
  /** The value of the signal (e.g., true, "poor", 5) */
  signalValue: string | number | boolean
  /** AI-generated description of recommended work (3-5 words) */
  workDescription: string
  /**
   * @deprecated No longer used - violates AD-001 (AI cannot set prices).
   * Kept for backward compatibility with existing stored quotes.
   */
  estimatedCost?: number
  /**
   * Brief description of what the work entails (no prices).
   * E.g., "May require component replacement" instead of "£150 for parts"
   */
  costBreakdown: string
  /** Confidence from the original signal extraction (0-1) */
  confidence: number
  /** Evidence from original signal (why AI thinks this is needed) */
  evidence: string
  /** Always true - these are AI suggestions, not configured pricing */
  isEstimate: boolean
}

export interface AddonConfig {
  id: string
  label: string
  price: number
  /** Keywords that trigger automatic inclusion of this addon */
  triggerKeywords?: string[]
  /** Conditions detected from images that trigger this addon (e.g., 'oil_stains', 'weed_growth') */
  triggerConditions?: string[]
}

export interface MultiplierConfig {
  when: {
    /**
     * What the condition tests (T-125): 'field' (default) compares a form
     * answer; 'subtotal' compares the running subtotal at multiplier time —
     * enables order-value rules like "10% off jobs over £5,000" (× 0.9).
     */
    subject?: 'field' | 'subtotal'
    /** Required unless subject is 'subtotal' */
    fieldId?: string
    operator?: string
    equals?: string | number | boolean
    value?: string | number
  }
  multiplier: number
}

export interface PricingRules {
  baseFee: number
  minimumCharge: number
  addons: AddonConfig[]
  multipliers: MultiplierConfig[]
  measurementModel?: MeasurementModel
  siteVisitRules?: SiteVisitRules
  /** Item catalog for inventory-based pricing (rentals, events, etc.) */
  itemCatalog?: ItemCatalogEntry[]
  /** Work-step pricing — persisted in rules_json by the services API (T-115: now typed) */
  workSteps?: WorkStepConfig[]
  /**
   * T-222: the business ticked "This is one flat price for every job". Only with it does a base
   * fee or a minimum charge alone count as a working price (packages/shared/src/working-price.ts).
   */
  flatPriceConfirmed?: boolean
}

export interface ServicePricingRule {
  id: string
  tenant_id: string
  service_id: string
  rules_json: PricingRules
  created_at: string
  updated_at: string
}

export interface WidgetField {
  fieldId: string
  type: 'text' | 'number' | 'select' | 'multiselect' | 'boolean'
  label: string
  required: boolean
  options?: Array<{ value: string; label: string }>
  placeholder?: string
  helpText?: string
  /**
   * Explicit mapping to a signal key for pricing.
   * When set, the form value will be used as this signal in pricing calculations.
   * This is the source of truth for form-to-signal mapping.
   */
  mapsToSignal?: string
  /** Whether this field is critical for accurate pricing */
  criticalForPricing?: boolean
  /** T-222: the business marked this question "information only": it changes no price, by its own choice */
  infoOnly?: boolean
}

export interface WidgetFileConfig {
  minPhotos: number
  maxPhotos: number
  maxDocs: number
}

export interface WidgetConfigJson {
  fields: WidgetField[]
  files: WidgetFileConfig
}

export interface WidgetConfig {
  id: string
  tenant_id: string
  service_id: string | null
  config_json: WidgetConfigJson
  created_at: string
  updated_at: string
}

export interface Asset {
  id: string
  tenant_id: string
  quote_request_id: string | null
  type: AssetType
  file_name: string
  content_type: string
  size_bytes: number
  r2_key: string
  created_at: string
}

export interface QuoteRequestAnswer {
  fieldId: string
  value: string | number | boolean | string[]
}

export interface QuoteRequestSource {
  type: 'widget' | 'whatsapp' | 'api'
  pageUrl?: string
  userAgent?: string
}

export interface QuoteRequest {
  id: string
  tenant_id: string
  service_id: string
  customer_name: string
  customer_email: string
  customer_phone: string | null
  job_postcode: string | null
  job_address: string | null
  job_answers: QuoteRequestAnswer[]
  asset_ids: string[]
  source_json: QuoteRequestSource
  created_at: string
}

export interface QuoteCustomer {
  name: string
  email: string
  phone?: string
}

export interface QuotePricing {
  currency: string
  subtotal: number
  taxLabel?: string
  taxRate?: number
  taxAmount: number
  total: number
  breakdown: Array<{
    label: string
    amount: number
    /** Whether this addon was auto-recommended by AI */
    autoRecommended?: boolean
    /** Reason for auto-recommendation */
    recommendationReason?: string
    /** T-165: 'minimum' on the one entry that tops the job up to the business's minimum charge (never shown as a line) */
    kind?: 'minimum'
    /** T-165: on that entry, the business's minimum charge when the quote was priced */
    minimumCharge?: number
    /** T-183: where the line's quantity came from (quantity-source.ts); absent on a line the business typed */
    source?: LineSource
  }>
  /** Pricing notes - warnings, site visit recommendations, etc. */
  notes?: string[]
  /** Available addons that weren't triggered — shown as optional extras */
  availableAddons?: Array<{ id: string; label: string; price: number }>
  /** T-120 Measurement Engine: declared estimate grade + interval */
  estimate?: {
    grade: 'A' | 'B' | 'C'
    label: string
    description: string
    /** T-186: why the price is not confirmed, most important first (grading.ts); absent on a quote priced before */
    reasons?: CertaintyReason[]
    rangeLow?: number
    rangeHigh?: number
  }
}

/**
 * T-122: one line of the quantity takeoff — what was priced, how much, and
 * HOW the quantity was established (the measurement audit trail, customer-facing)
 */
export interface TakeoffEntry {
  item: string
  quantity?: number
  unit?: string
  rate?: number
  amount: number
  /** How the quantity/price was established, in plain words for the customer: "From your photos" */
  method: string
  /** T-183: the same fact as a code, so the business can be told it in its own words (quantity-source.ts) */
  source?: LineSource
  /**
   * T-146: the technical evidence behind `method` (passes, spread, decoded
   * model number). Business-facing only; the public quote API strips it.
   */
  evidence?: string
  /**
   * T-194: on a line whose quantity the room scan gave, which size it was (the room scan card says
   * which sizes priced the quote). Lines priced before T-194 have none.
   */
  scanMeasure?: ScanMeasure
}

export interface QuoteContent {
  scopeSummary?: string
  /** T-122: quantity takeoff with measurement methods */
  takeoff?: TakeoffEntry[]
  /** T-122: human-facing estimate reference, e.g. EST-2026-4F2A1C */
  reference?: string
  assumptions?: string[]
  exclusions?: string[]
  notes?: string
  validityDays?: number
  /** T-179: what else the customer asked for (shape in quote-sections.ts) */
  alsoAsked?: AlsoAsked[]
}

// ============================================================================
// STRUCTURED SIGNAL EXTRACTION TYPES
// ============================================================================

/**
 * Individual extracted signal with confidence and provenance
 */
export interface ExtractedSignal {
  /** Signal key matching expectedSignals.signalKey */
  key: string
  /** Extracted value (number, string, boolean) */
  value: number | string | boolean
  /** Confidence for this specific signal (0-1) */
  confidence: number
  /** Source of the signal */
  source: 'vision' | 'form' | 'nlp' | 'inferred'
  /** Brief explanation or photo reference */
  evidence?: string
  /**
   * T-120 Measurement Engine: plausible band for quantity signals.
   * Set by ensemble (±cov), adjudication (senior band) or envelope (bounds).
   * Absent for confirmed/exact values.
   */
  quantityBand?: { low: number; high: number }
  /** T-120: how this quantity was established — drives the estimate grade */
  basis?: 'confirmed' | 'measured' | 'adjudicated' | 'envelope' | 'identified' | 'scanned'
}

/**
 * Complete extracted signals with structured array
 */
export interface ExtractedSignalsV2 {
  extractedAt: string
  overallConfidence: number

  /** Structured signals array matching service's expectedSignals */
  signals: ExtractedSignal[]

  /** Legacy fields for backwards compatibility */
  dimensions?: {
    type: 'area' | 'linear' | 'count' | 'room'
    value: number
    unit: string
    isEstimate: boolean
  }
  condition?: {
    rating: 'good' | 'fair' | 'poor' | 'unknown'
    notes?: string
  }
  complexity?: {
    level: 'low' | 'medium' | 'high' | 'unknown'
    factors: string[]
  }

  /** Flags */
  siteVisitRecommended: boolean
  siteVisitReason?: string
  lowConfidenceSignals: string[]
}

// ============================================================================
// SIGNAL PROVENANCE TYPES (Phase 3: Signal Fusion)
// ============================================================================

/** Source of a signal value */
export type SignalSource = 'form' | 'vision' | 'text' | 'inferred'

/** Provenance tracking for a single signal */
export interface SignalProvenance {
  key: string
  value: string | number | boolean
  confidence: number
  source: SignalSource
  evidence?: string
  overrideReason?: string
}

/** Conflict between two sources for the same signal */
export interface SignalConflict {
  key: string
  formValue?: string | number | boolean
  visionValue?: string | number | boolean
  resolvedSource: SignalSource
  resolution: string
}

// ============================================================================
// QUALITY GATE TYPES (Phase 4)
// ============================================================================

/** A clarification question targeting a low-confidence signal */
export interface ClarificationQuestion {
  /** Unique ID for this question */
  id: string
  /** The signal key this question targets */
  targetSignalKey: string
  /** Human-readable question text */
  question: string
  /** Optional suggested answer options */
  options?: string[]
  /**
   * Question style (T-108). 'confirm_value' renders as one-tap confirmation of
   * the AI's extracted value; 'text' (or absent) renders as a free-text/options question.
   */
  type?: 'confirm_value' | 'text'
  /** The AI-extracted value being confirmed (confirm_value questions) */
  aiValue?: string | number
  /** What the AI saw that produced this value — shown to build customer trust */
  evidence?: string
  /**
   * T-188: the answers to press, built in code from the business's own rules (the doubted answer's field
   * and the line it prices), never written by a model. `value` is what is saved as the answer; `label`
   * is what the button says. When present, they are the question's choices (`options` is the older,
   * words-only form and is still read).
   */
  choices?: Array<{ label: string; value: string }>
  /** T-188: the choices are every possible answer (a field's own options, or yes and no): no typed answer is offered */
  closed?: boolean
  /** T-188: a typed answer to this question is a number (a quantity nobody gave) */
  answerKind?: 'number'
}

/** Customer's answer to a clarification question */
export interface ClarificationAnswer {
  questionId: string
  answer: string
  /**
   * T-188: "Why (for your records)": a note the business may add when it answers. Kept with the answer
   * and shown on the dashboard quote page. It is the business's own record: no prompt is given it and
   * no pricing rule reads it (a unit test holds the worker to that).
   */
  note?: string
}

/** Quality gate evaluation result */
export interface QualityGateResult {
  action: 'send' | 'ask_clarification' | 'require_review'
  /** Questions to ask (when action = ask_clarification) */
  questions?: ClarificationQuestion[]
  /** Review reason (when action = require_review) */
  reason?: string
  /** Timestamp of evaluation */
  evaluatedAt: string
}

// ============================================================================
// PRICING TRACE TYPES
// ============================================================================

/**
 * Individual step in the pricing calculation trace
 */
export interface PricingTraceStep {
  type: 'base_fee' | 'work_step' | 'addon' | 'multiplier' | 'minimum' | 'tax' | 'inventory' | 'measurement'
  /** ID of the work step, addon, or multiplier */
  id?: string
  /** Human-readable description of this step */
  description: string
  /** Signals that influenced this calculation */
  signalsUsed: Array<{ key: string; value: string | number | boolean }>
  /** Formula or calculation explanation (e.g., "5 items × $50/item") */
  calculation: string
  /** Amount added/subtracted in this step */
  amount: number
  /** Running total after this step */
  runningTotal: number
  /** For per-unit steps: where the quantity came from */
  quantitySource?: 'form_field' | 'constant' | 'ai_signal' | 'legacy_fallback' | 'derived' | 'derived_unresolved'
  /** Whether the quantity is fully trusted (form/constant) vs estimated (AI) */
  quantityTrusted?: boolean
}

/**
 * Complete pricing trace for a quote
 */
export interface PricingTrace {
  calculatedAt: string
  /** Version of the pricing config used */
  configVersion: string

  /** Step-by-step calculation trace */
  trace: PricingTraceStep[]

  /** Summary of pricing components */
  summary: {
    baseFee: number
    workStepsTotal: number
    addonsTotal: number
    inventoryTotal?: number
    measurementTotal?: number
    multiplierAdjustment: number
    minimumApplied: boolean
    taxAmount: number
    total: number
  }

  /** T-135: tokens and estimated AI cost for this quote, by task + model */
  aiUsage?: AiUsageSummary
  /** T-148: banned customer words found in the generated wording and how they were repaired (business-only) */
  wordingRepair?: WordingRepairRecord
  /**
   * T-180 follow-up: the wording named these other offered services, but the quote carries no card
   * for them (the detection step missed what the wording model read). Business-only; ids, no words.
   */
  detectionMiss?: { serviceIds: string[] }
}

export interface Quote {
  id: string
  tenant_id: string
  quote_request_id: string
  service_id: string
  customer_json: QuoteCustomer
  pricing_json: QuotePricing
  document_type: DocumentType
  content_json: QuoteContent
  status: QuoteStatus
  quote_token_hash: string | null
  token_expires_at: string | null
  pdf_asset_id: string | null
  /** Complete extracted signals from AI analysis */
  signals_json?: ExtractedSignalsV2 | null
  /** Step-by-step pricing calculation trace */
  pricing_trace_json?: PricingTrace | null
  /** Triage agent decision: classification, photo strategy, returning customer info */
  triage_json?: {
    classification: 'simple' | 'standard' | 'complex'
    photoStrategy: { skipVision: boolean; maxPhotos: number }
    crossServiceCheck: boolean
    returningCustomer: boolean
    previousQuoteCount: number
    reasons: string[]
  } | null
  /** Signal conflicts recorded during fusion (when vision and form disagree) */
  signal_conflicts_json?: SignalConflict[] | null
  /** Quality gate evaluation result */
  quality_gate_json?: QualityGateResult | null
  /** Clarification questions for customer */
  clarification_questions_json?: ClarificationQuestion[] | null
  /** Customer answers to clarification questions */
  clarification_answers_json?: ClarificationAnswer[] | null
  /** Number of clarification rounds (capped at 1) */
  clarification_count?: number
  /** Internal notes visible only to business */
  business_notes?: string | null
  /** Optimistic locking counter */
  version: number
  /** Last amendment timestamp */
  last_amended_at?: string | null
  /** User who last amended the quote */
  last_amended_by?: string | null
  created_at: string
  sent_at: string | null
  viewed_at: string | null
  accepted_at: string | null
  /** Set when the customer declines via the hosted quote page */
  declined_at?: string | null
  /** Optional reason the customer gave when declining */
  decline_reason?: string | null
  /** Set once the lifecycle cron has sent the single follow-up reminder */
  reminder_sent_at?: string | null
  /** T-146: when the business approved / confirmed the quote ("Quote" vs "Estimate" for the customer) */
  approved_at?: string | null
  approved_by?: string | null
  /** T-146: the pre-approval customer link, still accepted after approval */
  previous_token_hash?: string | null
  /**
   * T-157: every earlier customer link of this quote (sha256, newest first, at
   * most 10). Kept by a database trigger whenever quote_token_hash changes, so
   * a link the customer already has keeps working until the quote expires.
   */
  link_token_hashes?: string[]
  /** T-150: the owner's test request from setup (never counted toward usage) */
  is_test?: boolean
  /** T-147: why a pending_review quote awaits the business: shown | held | check */
  review_hold?: 'shown' | 'held' | 'check' | null
  /** T-156: how the business approved it (approved_at is when) */
  approved_via?: 'dashboard' | 'app' | 'email_link' | null
  paid_at: string | null
}

/** T-156: a link in the review email that approves one quote (service role only; hash only) */
export interface QuoteApprovalToken {
  id: string
  tenant_id: string
  quote_id: string
  token_hash: string
  expires_at: string
  used_at: string | null
  invalidated_at: string | null
  invalidated_reason: 'replaced' | 'quote_changed' | null
  attempts: number
  created_at: string
}

export interface PlanFeatures {
  pdf_generation: boolean
  email_notifications: boolean
  custom_branding: boolean
  priority_support: boolean
  api_access: boolean
}

export interface Plan {
  id: string
  name: string
  monthly_estimate_limit: number
  price_cents: number
  features_json: PlanFeatures
  is_active: boolean
  created_at: string
}

export interface Subscription {
  id: string
  tenant_id: string
  plan_id: string
  stripe_customer_id: string | null
  stripe_subscription_id: string | null
  status: SubscriptionStatus
  current_period_start: string | null
  current_period_end: string | null
  created_at: string
  updated_at: string
}

export interface UsageCounter {
  id: string
  tenant_id: string
  period_yyyymm: string
  estimates_created: number
  estimates_sent: number
  /** T-201: of estimates_created, the quotes counted against a monthly limit (a plan); the rest were free quotes */
  plan_estimates_created?: number
  created_at: string
  updated_at: string
}

// ============================================================================
// WHATSAPP TYPES
// ============================================================================

export interface WhatsAppConfig {
  id: string
  tenant_id: string
  phone_number_id: string
  display_phone_number: string
  access_token_encrypted: string
  is_active: boolean
  /** T-175 (migration 42): how the number was connected */
  connection_method: 'manual' | 'embedded'
  /** T-175: the WhatsApp Business Account (always set for an embedded connection) */
  waba_id: string | null
  business_id: string | null
  verified_name: string | null
  /** T-175: 'business_app' = the number also stays on the WhatsApp Business app */
  number_kind: 'new_number' | 'business_app' | null
  /** T-175: when the stored token expires; null = it does not */
  token_expires_at: string | null
  expiry_warned_at: string | null
  /** T-175: manual connections only; the business's own Meta app secret, encrypted */
  app_secret_encrypted: string | null
  registered_at: string | null
  registration_pin_encrypted: string | null
  /** T-175: Meta reports a payment method, or a message has gone out */
  messages_ready_at: string | null
  connected_at: string | null
  created_at: string
  updated_at: string
}

export type WhatsAppMessageDirection = 'inbound' | 'outbound'
export type WhatsAppMessageType = 'text' | 'image' | 'document' | 'template'

export interface WhatsAppMessage {
  id: string
  tenant_id: string
  conversation_id: string
  wa_message_id: string | null
  direction: WhatsAppMessageDirection
  message_type: WhatsAppMessageType
  from_phone: string
  to_phone: string
  content: string | null
  media_url: string | null
  status: string
  created_at: string
}

export type WhatsAppIntakeState =
  | 'idle'
  | 'awaiting_service'
  | 'awaiting_description'
  | 'awaiting_name'
  | 'awaiting_email'
  | 'awaiting_phone'
  | 'awaiting_address'
  | 'awaiting_photos'
  | 'awaiting_confirmation'
  | 'processing'
  | 'completed'

export interface WhatsAppIntakeData {
  serviceId?: string
  serviceName?: string
  customerName?: string
  customerEmail?: string
  customerPhone?: string
  jobAddress?: string
  jobPostcode?: string
  assetIds?: string[]
  photoCount?: number
  /** T-111: the customer's job description — feeds AI signal extraction */
  projectDescription?: string
}

export interface WhatsAppConversation {
  id: string
  tenant_id: string
  customer_phone: string
  customer_name: string | null
  quote_request_id: string | null
  status: 'active' | 'completed' | 'expired'
  intake_state: WhatsAppIntakeState
  intake_data: WhatsAppIntakeData | null
  created_at: string
  updated_at: string
}

// ============================================================================
// QUOTE VALIDATION TYPES
// ============================================================================

/**
 * Issue category for validation
 */
export type ValidationIssueCategory =
  | 'pricing'
  | 'scope'
  | 'potential_work'
  | 'cross_service'
  | 'addons'
  | 'notes'
  | 'discounts'
  | 'logic'

/**
 * Severity level for validation issues
 */
export type ValidationIssueSeverity = 'critical' | 'high' | 'medium' | 'low'

/**
 * Individual validation issue found during quote validation
 */
export interface ValidationIssue {
  /** Unique identifier for the issue */
  id: string
  /** Category of the issue */
  category: ValidationIssueCategory
  /** Severity level */
  severity: ValidationIssueSeverity
  /** Which check detected this issue (e.g., CHECK_1a, CHECK_2b) */
  check: string
  /** Human-readable description of the issue */
  description: string
  /** What was found in the quote */
  found: string
  /** What was expected based on config/request */
  expected: string
  /**
   * The checker's own opinion that the issue could be fixed mechanically. It is
   * only logged: nothing acts on it, and the checker never corrects a quote
   * (T-166, AD-049). Kept because the checker's reply format still asks for it.
   */
  autoFixable: boolean
  /** Suggested config fix if this is a configuration issue */
  suggestedConfigFix?: string
}

/**
 * Summary of validation issues by severity
 */
export interface ValidationSummary {
  criticalCount: number
  highCount: number
  mediumCount: number
  lowCount: number
  autoFixableCount: number
  configIssueCount: number
}

/**
 * Overall validation status
 */
export type ValidationStatus = 'PASS' | 'FAIL' | 'REVIEW_NEEDED'

/**
 * Complete validation result
 */
export interface ValidationResult {
  /** Overall status */
  overallStatus: ValidationStatus
  /** Confidence score (0-1) */
  confidenceScore: number
  /** List of issues found */
  issues: ValidationIssue[]
  /** Summary counts */
  summary: ValidationSummary
  /** Expected total based on configuration */
  calculatedExpectedTotal: number
  /** Actual total from the quote */
  actualTotal: number
  /** Percentage gap between expected and actual */
  pricingGapPercent: number
}

/**
 * Configuration suggestion for business learning
 */
export interface ConfigSuggestion {
  /** Type of suggestion */
  type: 'add_trigger' | 'add_work_step' | 'update_scope' | 'add_exclusion'
  /** Target of the suggestion (e.g., work_step:tile_installation) */
  target: string
  /** Human-readable suggestion */
  suggestion: string
  /** How many similar issues this would prevent */
  wouldPrevent: number
}

/**
 * Input snapshot for validation logging
 */
export interface ValidationInputSnapshot {
  formAnswers: Record<string, unknown>
  customerDescription: string
  photoCount: number
  serviceConfigVersion: string
}

/**
 * Original quote snapshot before corrections
 */
export interface ValidationQuoteSnapshot {
  total: number
  breakdown: Array<{ label: string; amount: number }>
  scopeSummary: string
  assumptions: string[]
  exclusions: string[]
  notes: string[]
  potentialWork?: SignalRecommendation[]
  crossServices?: CrossServicePricing[]
  recommendedAddons?: Array<{ id: string; label: string; price: number }>
}

/**
 * What the checker's findings led to (T-166, AD-049: it flags, it never corrects).
 * - `passed`: no issue, or only issues the settings let through.
 * - `passed_with_issues`: issues were found and logged, and the quote went on
 *   as priced, not held. (Called `auto_corrected` before T-166. Nothing was
 *   ever corrected under that name; migration 41 renames the old log rows.)
 * - `sent_for_review`, `blocked`: the quote is held for the business to review.
 */
export type ValidationOutcome = 'passed_with_issues' | 'sent_for_review' | 'passed' | 'blocked'

/**
 * Review outcome types
 */
export type ReviewOutcome = 'approved' | 'modified' | 'rejected'

/**
 * Complete validation log entry
 */
export interface QuoteValidationLog {
  id: string
  quoteId: string
  tenantId: string
  serviceId: string
  createdAt: string
  inputSnapshot: ValidationInputSnapshot
  originalQuoteSnapshot: ValidationQuoteSnapshot
  validationResult: ValidationResult
  outcome: ValidationOutcome
  reviewedBy?: string
  reviewOutcome?: ReviewOutcome
  reviewNotes?: string
  reviewedAt?: string
  configSuggestions?: ConfigSuggestion[]
}

/**
 * Validation action when issues are found.
 *
 * `auto_correct` is a stored name, kept because it is in every business's
 * `tenants.validation_settings` (the database default since migration 12).
 * Nothing is corrected (T-166, AD-049): it means "log the issues and let the
 * quote go on as priced" (outcome `passed_with_issues`).
 */
export type ValidationAction = 'auto_correct' | 'flag_for_review' | 'block' | 'pass_with_warning' | 'ignore'

/**
 * Enabled checks configuration
 */
export interface ValidationEnabledChecks {
  pricingCompleteness: boolean
  scopeValidation: boolean
  potentialWorkValidation: boolean
  crossServiceValidation: boolean
  addonValidation: boolean
  notesValidation: boolean
  discountValidation: boolean
  logicValidation: boolean
}

/**
 * Tenant-level validation settings
 */
export interface ValidationSettings {
  /** Whether validation is enabled */
  enabled: boolean
  /** Action to take on critical issues */
  onCriticalIssue: ValidationAction
  /** Action to take on high severity issues */
  onHighIssue: ValidationAction
  /** Action to take on medium severity issues */
  onMediumIssue: ValidationAction
  /** Action to take on low severity issues */
  onLowIssue: ValidationAction
  /** Flag if actual total is below expected by this percentage */
  pricingGapThresholdPercent: number
  /** Require manual review for quotes above this amount */
  requireManualReviewAbove: number
  /** Which checks are enabled */
  enabledChecks: ValidationEnabledChecks
  /** Email addresses to notify on flagged quotes */
  notifyOnFlaggedQuote?: string[]
}

// ============================================================================
// QUOTE FEEDBACK & AMENDMENT TYPES
// ============================================================================

export type FeedbackType = 'feedback' | 'approval_request'
export type FeedbackStatus = 'pending' | 'acknowledged' | 'resolved'
export type AmendmentSource = 'manual' | 'feedback_response'

export interface QuoteFeedback {
  id: string
  quote_id: string
  tenant_id: string
  feedback_type: FeedbackType
  feedback_text: string | null
  status: FeedbackStatus
  created_at: string
}

export interface AmendmentChange {
  field: string
  path: string
  before: unknown
  after: unknown
  type: 'added' | 'removed' | 'modified'
}

export interface QuoteAmendment {
  id: string
  quote_id: string
  tenant_id: string
  version: number
  amended_by: string
  before_pricing: QuotePricing
  after_pricing: QuotePricing
  before_content: QuoteContent
  after_content: QuoteContent
  changes_json: AmendmentChange[]
  source: AmendmentSource
  feedback_id: string | null
  created_at: string
}

// ============================================================================
// LEARNING CONTEXT TYPES
// ============================================================================

export type LearningPatternType =
  | 'price_increase'
  | 'price_decrease'
  | 'item_removal'
  | 'item_addition'
  | 'scope_edit'
  | 'note_addition'

export interface LearningPattern {
  type: LearningPatternType
  field: string
  direction?: 'increase' | 'decrease'
  frequency: number
  avgMagnitude?: number
  description: string
}

export interface TenantLearningContext {
  id: string
  tenant_id: string
  service_id: string
  patterns_json: LearningPattern[]
  prompt_context: string | null
  total_amendments_analyzed: number
  last_analyzed_at: string
}

// ============================================================================
// INSERT TYPES (for creating new records)
// ============================================================================

export type TenantInsert = Omit<Tenant, 'id' | 'created_at' | 'updated_at'> & {
  id?: string
}

export type ServiceInsert = Omit<
  Service,
  | 'id'
  | 'created_at'
  | 'updated_at'
  | 'draft_config_version'
  | 'work_steps'
  | 'expected_signals'
  | 'low_confidence_mode'
  | 'confidence_threshold'
> & {
  id?: string
  draft_config_version?: number
  work_steps?: WorkStepConfig[]
  expected_signals?: ExpectedSignalConfig[]
  low_confidence_mode?: LowConfidenceMode
  confidence_threshold?: number
}

export type QuoteRequestInsert = Omit<QuoteRequest, 'id' | 'created_at'> & {
  id?: string
}

export type QuoteInsert = Omit<Quote, 'id' | 'created_at'> & {
  id?: string
}

export type AssetInsert = Omit<Asset, 'id' | 'created_at'> & {
  id?: string
}
