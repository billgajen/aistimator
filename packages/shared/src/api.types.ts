/**
 * API request/response types for the Qolumns platform
 */

import type { CustomerRoomScanView, RoomScanView } from './room-scan-report'
import type { QuoteListCounts, QuoteListGroup } from './quote-turn'
import type { ServiceSuggestion } from './service-suggestion'
import type { AskedQuestion } from './question-choices'
import type { AlsoAsked, DisplaySection } from './quote-sections'
import type {
  QuoteStatus,
  DocumentType,
  QuotePricing,
  QuoteContent,
  CrossServicePricing,
  SignalRecommendation,
  QuoteFeedback,
  AmendmentSource,
  FeedbackType,
  LearningPattern,
  ClarificationQuestion,
  TakeoffEntry,
} from './database.types'

// ============================================================================
// Common Types
// ============================================================================

export interface ApiError {
  code: string
  message: string
  details?: unknown[]
}

export interface ApiErrorResponse {
  error: ApiError
}

// ============================================================================
// Auth API Types
// ============================================================================

export interface MeResponse {
  userId: string
  tenantId: string
  role: string
  email: string
  displayName: string | null
}

export interface SetupTenantRequest {
  businessName: string
}

export interface SetupTenantResponse {
  tenantId: string
  tenantName: string
}

// ============================================================================
// Public Quote API Types
// ============================================================================

export interface CustomerInput {
  name: string
  email: string
  phone?: string
}

export interface JobInput {
  address?: string
  postcodeOrZip?: string
  answers?: Array<{ fieldId: string; value: string | number | boolean | string[] }>
}

export interface SourceInput {
  type: 'widget' | 'whatsapp' | 'api' | 'app'
  pageUrl?: string
  userAgent?: string
}

export interface CreateQuoteRequest {
  tenantKey: string
  serviceId: string
  customer: CustomerInput
  job?: JobInput
  assetIds?: string[]
  source?: SourceInput
}

export interface CreateQuoteResponse {
  quoteId: string
  status: QuoteStatus
  quoteViewUrl: string
  tokenExpiresAt: string
}

// ============================================================================
// Public Clarification API Types (Phase 4: Quality Gate)
// ============================================================================

export interface ClarifyQuoteRequest {
  token: string
  answers: Array<{ questionId: string; answer: string }>
}

export interface ClarifyQuoteResponse {
  success: boolean
  message: string
}

// ============================================================================
// Public Quote View API Types
// ============================================================================

export interface QuoteViewBusiness {
  name: string
  logoUrl?: string
  tagline?: string | null
  phone?: string | null
  email?: string | null
  website?: string | null
}

/** Tenant branding surfaced on the hosted quote page */
export interface QuoteViewBranding {
  primaryColor?: string
  footerNotes?: string | null
  /** false on white-label plans (custom_branding) — hides the Qolumns badge */
  showPoweredBy?: boolean
}

/** T-178: a request as the customer sent it, for the business (web: lib/request-details.ts) */
export interface RequestDetails {
  description: string | null
  answers: Array<{ label: string; value: string }>
  postcode: string | null
  address: string | null
  quantity: number | null
}

export interface QuoteViewCustomer {
  name: string
  /** T-151: the customer's own phone (the link holder typed it), to confirm on accept */
  phone?: string | null
  /** T-178: whether an email address was given (never the address), so the page only promises an email it can send */
  hasEmail?: boolean
}

export interface QuoteViewAsset {
  assetId: string
  type: 'image' | 'document'
  viewUrl: string
  /** T-172: a photo at its small size, for the grid; the link still opens viewUrl */
  smallUrl?: string
}

export interface QuoteViewActions {
  acceptUrl: string
  payUrl?: string
  pdfUrl?: string
}

export interface QuoteViewResponse {
  quoteId: string
  status: QuoteStatus
  documentType: DocumentType
  /** T-133: BCP 47 locale from the tenant's region (money, numbers, dates) */
  locale?: string
  /** Quote version (incremented on each business edit) */
  version?: number
  business: QuoteViewBusiness
  branding?: QuoteViewBranding
  customer: QuoteViewCustomer
  /** T-146: never carries `estimate` (grade/label/confidence are business-only) */
  pricing: Omit<QuotePricing, 'estimate'>
  /**
   * T-109 range-first: present when the quote is not yet final
   * (awaiting_clarification / pending_review). Exact pricing is withheld and
   * the customer sees this estimated range instead.
   */
  provisional?: {
    rangeLow: number
    rangeHigh: number
    reason: 'awaiting_clarification' | 'pending_review'
  }
  /**
   * T-146: the customer-facing state. 'estimate' = not yet reviewed by the
   * business ("This is an estimate based on your photos and details"),
   * 'quote' = approved ("Reviewed and confirmed by {business}"). Grades and
   * confidence never reach the customer (they stay in pricing_json).
   *
   * T-147: `confirmationPending` = the estimate is shown before the business
   * approved it (status is still pending_review). Real pricing is returned,
   * Accept is locked until the business confirms.
   */
  review: { state: 'estimate' | 'quote'; approvedAt?: string; confirmationPending?: boolean }
  /** T-146: a price range for uncertain quantities on an unreviewed estimate. No label. */
  estimateRange?: { low: number; high: number }
  /** Questions to answer when status is awaiting_clarification (T-108) */
  clarificationQuestions?: ClarificationQuestion[]
  /** T-122: quantity takeoff with measurement methods */
  takeoff?: TakeoffEntry[]
  /**
   * T-171: what was read or measured for this quote, in the customer's terms,
   * one sentence each ("From your photos: about 919 sq ft (Exterior walls)").
   * Only what is in the quote; never an amount. Absent when there is nothing.
   */
  read?: string[]
  /**
   * T-223 (B3): the request came with no photos and nothing was read or measured, so the price is
   * from the customer's own answers. The page says so where the readings would be.
   */
  pricedFromAnswers?: boolean
  /** T-122: human-facing estimate reference (EST-2026-XXXXXX) */
  reference?: string
  breakdown: Array<{
    label: string
    amount: number
    autoRecommended?: boolean
    recommendationReason?: string
    /** T-165: 'minimum' on the one entry that tops the job up to the business's minimum charge (never shown as a line) */
    kind?: 'minimum'
    /** T-165: on that entry, the business's minimum charge when the quote was priced */
    minimumCharge?: number
  }>
  notes: QuoteContent
  validUntil?: string
  assets: QuoteViewAsset[]
  actions: QuoteViewActions
  /** Pricing for additional services mentioned by the customer */
  crossServicePricing?: CrossServicePricing[]
  /**
   * T-179: a combined quote as sections (the main service first, then each
   * added one), each with its lines and subtotal. Absent on a single-service
   * quote, which renders as it always did.
   */
  sections?: DisplaySection[]
  /** T-179: what else the customer asked for in their note, and where each stands */
  alsoAsked?: AlsoAsked[]
  /** T-179: the customer can add or remove a service right now */
  canChangeSections?: boolean
  /** T-179: the main service's name (the first section's heading) */
  serviceName?: string
  /** AI-recommended additional work based on unused signals */
  signalRecommendations?: SignalRecommendation[]
  /** Whether the Accept Quote button is shown to customers */
  acceptQuoteEnabled?: boolean
  /**
   * T-157: the customer asked a question the business has not answered yet.
   * The page keeps its "Message sent" note (also after a reload) and offers no
   * second question; Accept and Decline stay available.
   */
  questionPending?: boolean
  /**
   * T-205: the business's answer to the customer's question, sent with a revised quote (T-204), and
   * the question it answers. Plain text. Shown above the price as "<Business>'s answer to your
   * question"; absent when no revision carried one, and while the price is withheld.
   */
  businessAnswer?: { answer: string; question: string }
  /** T-193: "Measured on site": each scanned room's floor and wall area, its floor plan and its 3D model */
  roomScan?: CustomerRoomScanView
  /**
   * T-201: the business's "Default Terms & Conditions" (Settings), printed
   * below the price. Absent when the business has none, and while the
   * customer is shown no price.
   */
  terms?: string
  /**
   * T-213: the calendar, only for a business it is open for and only when there is something to
   * show: a time to pick when accepting, or the time this quote is booked for. Absent otherwise,
   * and the page is then exactly what it was before the calendar.
   */
  calendar?: CustomerCalendarView
  /**
   * T-214: the assistant, only for a business she is open for AND switched on. `available` false
   * means a call cannot start now (the business has no minutes left): the page offers "Request a
   * call-back" in place of her button. Absent otherwise, and the page is then exactly what it was.
   */
  assistant?: { available: boolean; engine: 'gemini' | 'openai' }
}

/** T-213: an arrival window, as ISO instants (UTC). `busyUntil` is when the job's time ends. */
export interface CalendarWindow {
  start: string
  end: string
  busyUntil: string
}

/** T-213: what the estimate page knows of the business's calendar */
export interface CustomerCalendarView {
  /** The business's time zone (an IANA name) and how it is said, once, under the times */
  timeZone: string
  zone: string
  /** Pressing Accept opens the time picker (the business's free times are asked for then) */
  picker: boolean
  /** The time this quote is booked for */
  booking?: {
    window: CalendarWindow
    /** "Tuesday 3 December, arriving 8 to 10 am, about 2 hours" */
    line: string
    /** The same in parts: "Tuesday 3 December", "8 to 10 am", "about 2 hours" */
    day: string
    arriving: string
    about: string
    /** The customer may still change or cancel (the business's cut-off has not passed) */
    canChange: boolean
  }
}

/** T-213: GET /api/public/quotes/:id/times */
export interface QuoteTimesResponse {
  timeZone: string
  zone: string
  locale: string
  /** "about 2 hours" */
  about: string
  /** Days with free arrival windows, soonest first; days with none are left out */
  days: Array<{ date: string; windows: CalendarWindow[] }>
  /** The first and last day a time could be on (the picker's calendar runs between them) */
  from: string
  to: string
}

export interface AcceptQuoteRequest {
  token: string
  /** T-151: when suits the customer, the job address and a phone number */
  details?: {
    /** One of the three choices; left out when a time is picked (T-213) */
    timing?: 'asap' | 'two_weeks' | 'flexible'
    timingNote?: string | null
    address: string
    phone: string
    /** T-213: the arrival window the customer picked from the business's free times */
    window?: { start: string; end: string }
  }
}

export interface AcceptQuoteResponse {
  status: 'accepted'
  acceptedAt: string
  /** T-213: the time booked with the acceptance */
  booking?: CustomerCalendarView['booking']
  /** T-213: accepted, but the calendar could not book the time; the business has been told */
  timeNotBooked?: true
}

export interface DeclineQuoteRequest {
  token: string
  /** Optional reason shown to the business (max 500 chars) */
  reason?: string
}

export interface DeclineQuoteResponse {
  status: 'declined'
  declinedAt: string
}

// ============================================================================
// Upload API Types
// ============================================================================

export interface FileInput {
  fileName: string
  contentType: string
  sizeBytes: number
}

export interface InitUploadsRequest {
  tenantKey: string
  files: FileInput[]
}

export interface UploadIntent {
  assetId: string
  uploadUrl: string
  method: 'PUT'
}

export interface InitUploadsResponse {
  uploads: UploadIntent[]
  errors?: Array<{ fileName: string; error: string }>
}

// ============================================================================
// Dashboard API Types
// ============================================================================

export interface TenantSettingsResponse {
  tenantId: string
  name: string
  currency: string
  tax: {
    enabled: boolean
    label?: string
    rate?: number
  }
  serviceArea: {
    mode: 'none' | 'postcode_allowlist' | 'county_state'
    values: string[]
  }
}

export interface UpdateTenantRequest {
  name?: string
  currency?: string
  tax?: {
    enabled: boolean
    label?: string
    rate?: number
  }
  serviceArea?: {
    mode: 'none' | 'postcode_allowlist' | 'county_state'
    values: string[]
  }
}

export interface ServiceResponse {
  serviceId: string
  name: string
  active: boolean
  /** T-189: stored, never read: every quote has the one document style */
  documentTypeDefault: DocumentType
}

export interface QuoteListItem {
  quoteId: string
  serviceName: string
  customerName: string
  customerEmail: string
  status: QuoteStatus
  createdAt: string
  sentAt: string | null
  viewedAt: string | null
  acceptedAt: string | null
  paidAt: string | null
  total: number
  currency: string
  /** T-150: the owner's test request from setup (not counted toward usage) */
  isTest?: boolean
  /** T-158: for the detail line and next step (quote-turn.ts) */
  declinedAt?: string | null
  /** T-158: when the customer's link runs out */
  expiresAt?: string | null
  /** T-158: saved but not priced, because the plan limit was reached */
  held?: boolean
  /** T-169: the first photo the customer sent, as a path on our own site that needs the business's sign-in (null when there is none) */
  photoUrl?: string | null
  /** T-186: the business made this quote itself (the on-site app). Its questions are the business's to answer */
  madeByBusiness?: boolean
  /** T-186: how many questions are open on it (0 when none) */
  openQuestions?: number
  /** T-213: the day this quote is booked for, short ("3 Dec"); only for a business the calendar is open for */
  bookedDay?: string
  /** T-214: the request was made on a call with the assistant (its source is "call") */
  fromCall?: boolean
}

export interface QuotesListResponse {
  items: QuoteListItem[]
  nextCursor: string | null
  /** T-158: how many quotes are in each tab (they follow the search text) */
  counts?: QuoteListCounts
  /** T-158: the group these items are from (`group=default` resolves to one) */
  group?: QuoteListGroup
}

// ============================================================================
// Analytics API Types
// ============================================================================

/** T-201: setup tests are in none of these (apps/web/src/lib/analytics-metrics.ts has the rules) */
export interface AnalyticsMetrics {
  totalQuotes: number
  /** T-201: every quote that reached the customer, declined ones included: what the rate divides by */
  quotesSent: number
  /** Every quote the customer opened, whatever happened next */
  quotesViewed: number
  quotesAccepted: number
  /** Not shown anywhere until payments exist (PAYMENTS_LIVE) */
  quotesPaid: number
  /** accepted ÷ sent, a percentage (0-100) */
  conversionRate: number
}

export interface UsageData {
  periodYYYYMM: string
  estimatesCreated: number
  estimatesSent: number
  planLimit: number
  planName: string
  /** T-152: 'total' = the free allowance (estimatesCreated counts every month) */
  per?: 'month' | 'total'
}

export interface AnalyticsResponse {
  metrics: AnalyticsMetrics
  usage: UsageData
}

// ============================================================================
// Billing API Types
// ============================================================================

export interface PlanInfo {
  id: string
  name: string
  monthlyEstimateLimit: number
  priceCents: number
  currency: string
  /** T-102: per-quote price beyond the monthly limit (null/absent = hard block) */
  overagePriceCents?: number | null
  features: {
    pdfGeneration: boolean
    emailNotifications: boolean
    customBranding: boolean
    prioritySupport: boolean
    apiAccess: boolean
    /** T-134 */
    calibrationInsights?: boolean
    lidarScanning?: boolean
    multipleUsers?: boolean
  }
  stripePriceId?: string
  /** T-134: plan definitions in @qolumns/shared/plans */
  tagline?: string
  annualPriceCents?: number | null
  trialDays?: number | null
  channels?: string[]
  recommended?: boolean
}

export interface SubscriptionInfo {
  /** 'none' = never had a plan; 'canceled' = had one and it ended (both are "no plan": `plan` is null) */
  status: 'active' | 'past_due' | 'canceled' | 'trialing' | 'none'
  /** The plan the business has NOW. Null when it has none (never bought, or ended). */
  plan: PlanInfo | null
  currentPeriodEnd: string | null
  /** True when the plan is set to end (see `cancelAt`) */
  cancelAtPeriodEnd: boolean
  stripeCustomerId: string | null
  /** T-180: when a cancelled plan ends; it works until then */
  cancelAt?: string | null
  /** T-180: monthly or annual billing (null for a free test account or no plan) */
  interval?: 'monthly' | 'annual' | null
  /** T-180: a free test account (T-177): has its plan without paying; never offered Checkout or the portal */
  testAccount?: boolean
  /** T-180: a payment failed and is being retried; the plan still works */
  paymentFailed?: boolean
  /** T-180: the name of a plan that has ended (for "Your Pro plan has ended") */
  endedPlanName?: string | null
}

export interface BillingUsage {
  estimatesCreated: number
  estimatesSent: number
  planLimit: number
  periodStart: string
  periodEnd: string
  /** T-102: quotes beyond the plan limit this period (billed as overage when enabled) */
  overageUsed?: number
  /** T-102: per-quote overage price on the current plan (null = overage not available) */
  overagePriceCents?: number | null
  /** T-134: 'ok' < 80% ≤ 'warning' < 100% ≤ 'limit' */
  level?: 'ok' | 'warning' | 'limit'
  /** T-134: leads captured but not priced because the limit was reached */
  heldLeads?: number
  /** T-152: 'total' = the free allowance (counted across all months, never resets) */
  per?: 'month' | 'total'
}

export interface BillingResponse {
  subscription: SubscriptionInfo
  usage: BillingUsage
  availablePlans: PlanInfo[]
  /** T-150: the plan picked on the pricing page before signup (pre-selected; never starts checkout) */
  selectedPlanId?: string | null
  /**
   * T-223 (C1, C2): the mark beside the WhatsApp plan line, worked out on the server (the setting that
   * opens WhatsApp to every business is not known to the browser): its release date until the day, then
   * "Coming soon"; null once it is open (the line then has a tick).
   */
  whatsappMark?: string | null
  /** T-180: may this business start Checkout? (no plan now, and not a test account) */
  canCheckout?: boolean
  /** T-180: may it open the Stripe portal? (it has a Stripe customer) */
  canManage?: boolean
  /** T-180: "2 free quotes left. Pick a plan to keep pricing every request." Null when there is nothing to say. */
  freeQuotesLeftLine?: string | null
  /** T-180: a platform admin paused the account: new requests are saved, not priced */
  suspended?: boolean
}

export interface CreateCheckoutRequest {
  planId: string
  /** T-134: monthly (default) or annual billing */
  interval?: 'monthly' | 'annual'
}

export interface CreateCheckoutResponse {
  checkoutUrl: string
}

export interface CreatePortalResponse {
  portalUrl: string
}

// ============================================================================
// Quote Edit API Types
// ============================================================================

export interface UpdateQuoteRequest {
  /** Optimistic lock — must match current DB version */
  version: number
  /** Full updated pricing */
  pricing_json: QuotePricing
  /** Full updated content */
  content_json: QuoteContent
  /** Internal notes visible only to business */
  business_notes?: string
  /** If true, send/re-send email after saving */
  sendToCustomer?: boolean
  /** If responding to feedback, link this feedback ID */
  feedbackId?: string
  /**
   * T-204: the business's answer to the customer's pending question (plain text, optional).
   * Used only with `sendToCustomer` and only while a question is pending: the email to the
   * customer then shows it above the price, and it is kept on the amendment's record.
   */
  answerToCustomer?: string
}

export interface UpdateQuoteResponse {
  quoteId: string
  version: number
  status: QuoteStatus
  updatedAt: string
}

// ============================================================================
// Customer Feedback API Types
// ============================================================================

export interface SubmitFeedbackRequest {
  token: string
  feedbackType: FeedbackType
  feedbackText?: string
}

export interface SubmitFeedbackResponse {
  success: boolean
  message: string
}

// ============================================================================
// Quote Detail API Types (enriched response for business dashboard)
// ============================================================================

export interface AmendmentSummary {
  id: string
  version: number
  source: AmendmentSource
  changeCount: number
  createdAt: string
  amendedBy: string
}

export interface QuoteDetailResponse {
  quote: {
    id: string
    tenant_id: string
    quote_request_id: string
    service_id: string
    customer_json: { name: string; email: string; phone?: string }
    pricing_json: QuotePricing
    document_type: DocumentType
    content_json: QuoteContent
    status: QuoteStatus
    business_notes: string | null
    version: number
    last_amended_at: string | null
    last_amended_by: string | null
    created_at: string
    sent_at: string | null
    viewed_at: string | null
    accepted_at: string | null
    paid_at: string | null
    /** T-143: what the business finally invoiced (null until recorded) */
    final_invoice_amount?: number | string | null
    final_invoice_recorded_at?: string | null
    final_invoice_note?: string | null
    signals_json?: unknown
    pricing_trace_json?: unknown
    triage_json?: unknown
    quality_gate_json?: unknown
    /** T-146: when the business approved it */
    approved_at?: string | null
    /** T-158: for the tracker's final step */
    declined_at?: string | null
    token_expires_at?: string | null
    /** T-147: why a pending_review quote awaits the business: shown | held | check */
    review_hold?: 'shown' | 'held' | 'check' | null
    /** T-150: the owner's test request from setup */
    is_test?: boolean
    /** T-151: timing, job address and phone the customer gave when accepting */
    acceptance_json?: {
      timing: 'asap' | 'two_weeks' | 'flexible'
      timingNote: string | null
      address: string
      phone: string
      submittedAt: string
    } | null
  }
  /** T-204: the quote's price before the business first edited it (null when never edited). Only with ?trace=1. */
  firstPricing?: unknown
  service: {
    id: string
    name: string
    description: string | null
    work_steps: unknown[]
    expected_signals: unknown[]
  }
  amendments: AmendmentSummary[]
  feedback: QuoteFeedback[]
  /** T-157: the tenant has an active SMS number, so "Text link" can work */
  smsActive?: boolean
  /** T-226 (1.15b): the customer's address is on the suppression list (it bounced for good, or they marked our email as spam): emails to it are not sent */
  emailUndelivered?: { address: string; reason: 'bounced' | 'spam_complaint' } | null
  /** T-169: the photos the customer sent, in the order they sent them */
  photos?: QuotePhoto[]
  /** T-169: what the AI produced for this quote, worded for the business (web: lib/quote-understanding.ts) */
  understanding?: QuoteUnderstanding
  /** T-178: what the customer sent (their words, their answers to the service's questions, where the job is) */
  request?: RequestDetails
  /** T-178: the request form thought another of the business's services fits what the customer wrote */
  serviceSuggestion?: ServiceSuggestion | null
  /** T-186: the business made this quote itself (the on-site app), so no customer was asked anything about it */
  madeByBusiness?: boolean
  /** T-186: the questions the business answers on this page (only on a quote it made; empty otherwise) */
  businessQuestions?: AskedQuestion[]
  /** T-188: the customer's own open questions, so the business can answer for them (empty otherwise) */
  customerQuestions?: AskedQuestion[]
  /** T-193: what the on-site room scan measured, in the business's units, with the floor plans (room-scan-report.ts) */
  roomScan?: RoomScanView
  /** T-199: on the free start, the plan that keeps room scan ("Pro"), for the small tag beside it */
  roomScanTag?: string | null
  /** T-213: the calendar on this quote; absent for a business the calendar is not open for */
  calendar?: {
    /** "Time needed": the quote's own value or its services' times, and the choices */
    timeNeeded: { value: string; label: string; options: Array<{ key: string; label: string }> } | null
    /** The booked time, when the customer picked one */
    booking: { id: string; day: string; window: string; timeNeeded: string | null; zone: string } | null
  }
}

/**
 * T-169: one of the customer's photos. `url` is a path on our own site
 * (/api/quotes/:quoteId/photos/:assetId) that checks the business's sign-in
 * and then redirects to a short-lived signed URL. It is never a storage URL.
 */
export interface QuotePhoto {
  id: string
  url: string
  /** T-172: the same photo at its small size, for small pictures */
  smallUrl?: string
}

/** T-169: one line of "What Qolumns understood" */
export interface UnderstoodItem {
  text: string
  /** A quieter second line: the words it read, how it measured */
  detail?: string
}

export interface UnderstoodQuestion {
  question: string
  /** null while the customer has not answered */
  answer: string | null
  /** T-188: "Why (for your records)": the business's own note with its answer, when it wrote one */
  note?: string
}

/** T-169: what the AI produced for one quote. Every list can be empty; nothing is ever padded. */
export interface QuoteUnderstanding {
  photos: UnderstoodItem[]
  words: UnderstoodItem[]
  alsoNoted: UnderstoodItem[]
  asked: UnderstoodQuestion[]
  /** The quote checker's findings. Notes only: the checker changes nothing (AD-049). */
  checks: UnderstoodItem[]
  /** The quote's total has changed since the checker read it */
  checksBeforeChange: boolean
}

/** T-157: POST /api/quotes/:quoteId/feedback/:feedbackId/answered */
export interface MarkFeedbackAnsweredResponse {
  feedbackId: string
  feedbackStatus: 'acknowledged' | 'resolved'
  /** The quote's status afterwards (feedback_received → viewed once nothing is pending) */
  quoteStatus: QuoteStatus
  pendingLeft: number
}

// ============================================================================
// Learning API Types
// ============================================================================

export interface LearningContextResponse {
  serviceId: string
  serviceName: string
  patterns: LearningPattern[]
  promptContext: string | null
  totalAmendmentsAnalyzed: number
  lastAnalyzedAt: string | null
}

export interface AnalyzeLearningRequest {
  serviceId: string
}

export interface AnalyzeLearningResponse {
  success: boolean
  patternsFound: number
  message: string
}

// ============================================================================
// Business mobile app API (T-137) — bearer-authenticated, /api/app/*
// ============================================================================

export interface AppBootstrapResponse {
  tenantName: string
  /** The tenant's widget key: the app uses the widget's public form and upload endpoints */
  tenantKey: string
  currency: string
  /** T-193: `unitSystem` is the business's units (absent from an app that cached the form before T-193) */
  region: { code: string; locale: string; postalCodeLabel: string; unitSystem?: 'imperial' | 'metric' }
  /**
   * T-194: does the business's plan include room scan? Absent from a server before
   * T-194: the app then offers the scan, as it did, and the server decides.
   */
  roomScan?: boolean
  /**
   * T-199: can this business start a quote in the app (Pro, Business and the free start)? The app itself is
   * open to every business. False: "New quote" shows the "part of Pro" screen and starts nothing. Absent from
   * a server before T-199: the app then opens the form, as it did, and the server decides.
   */
  onsiteQuotes?: boolean
  /** T-199: the words of that screen, from the server so every build says the same */
  onsiteNotInPlan?: { heading: string; text: string; button: string }
  /**
   * T-196: what the business won this calendar month, as the dashboard's Home says it, already written in the
   * business's currency. Null before the first accepted estimate (the app then shows nothing); absent from a
   * server before T-196.
   */
  won?: AppWonLines | null
}

/** T-196: the home tab's lines. `headline` is null for a business that only quotes on site. */
export interface AppWonLines {
  /** "Won this month: $12,400 from 7 jobs" */
  headline: string | null
  /** "Plus $3,200 from 2 estimates you made on site." */
  onSite: string | null
}

/** T-196: GET, PUT and PATCH /api/app/push-token */
export interface AppPushPrefsResponse {
  prefs: { newRequest: boolean; accepted: boolean; question: boolean }
  /** At least one phone of this user is registered for notifications */
  registered: boolean
}

export interface AppCreateQuoteRequest {
  serviceId: string
  /** T-182: on site only the name is needed; the link goes by the phone's share sheet */
  customer: { name: string; email?: string; phone?: string }
  job?: Omit<JobInput, 'quantity'>
  assetIds?: string[]
  /** T-138: LiDAR room scan (RoomScanPayload), validated server-side */
  scan?: unknown
  /**
   * T-182: an id the app makes once for a quote it is sending. Sending the same
   * id again (the answer was lost with the signal) returns the quote that was
   * already made instead of making a second one.
   */
  clientRequestId?: string
}

/** T-182: POST /api/app/quotes. `quoteViewUrl` is absent when the request was answered from an earlier send. */
export interface AppCreateQuoteResponse {
  quoteId: string
  status: QuoteStatus | 'held'
  quoteViewUrl?: string
  tokenExpiresAt?: string
  /** true when `clientRequestId` matched a quote that already exists */
  alreadyCreated?: boolean
}

/** T-182: one priced line, as the app lists it */
export interface AppQuoteLine {
  label: string
  amount: number
  /** T-184: where the line's quantity came from, in the business's words ("Measured from photos"); absent when not known */
  source?: string
}

/** T-184: something else the customer asked for in their note (T-179), with where it stands in a sentence */
export interface AppAlsoAsked {
  words: string
  serviceName?: string
  state: 'offered' | 'added' | 'not_offered'
  stateWords: string
}

/**
 * T-184: what the app's Account tab shows. No price and no purchase link is
 * ever in here: the app must not point at a purchase outside it.
 */
export interface AppAccountResponse {
  businessName: string
  /** A short-lived signed address of the business's logo, or null */
  logoUrl: string | null
  /** "Pro", or null for a business with no plan (the free quotes, or a plan that ended) */
  planName: string | null
  usage: {
    used: number
    /** 0 when there is no limit */
    limit: number
    unlimited: boolean
    /** this calendar month, or all time (the free allowance never resets) */
    per: 'month' | 'total'
  }
  /** The business's own request page, to show a customer on site (T-149); null when it has none */
  quoteLink: string | null
  /** T-199: when `quoteLink` is the business's own address, its quote link too ("Also works"); null otherwise */
  alsoLink?: string | null
  supportEmail: string
}

/** T-182: a service added to a quote (T-179), with its own lines and subtotal */
export interface AppQuoteSection {
  serviceName: string
  addedBy: 'customer' | 'business'
  subtotal: number
  lines: AppQuoteLine[]
  /** That service's minimum charge, when it applied (AD-048: a note, never a line) */
  minimum?: { minimumCharge: number; topUp: number }
  /** The business has not approved this part yet */
  awaitingApproval?: boolean
}

export interface AppQuoteView {
  id: string
  status: QuoteStatus
  businessName: string
  serviceName: string
  customerName: string
  createdAt: string
  pricing: {
    total: number
    currency: string
    estimate?: { grade: 'A' | 'B' | 'C'; label: string; description: string; reasons?: string[]; rangeLow?: number; rangeHigh?: number }
    /** T-186: the one sentence about how sure the price is, as the dashboard shows it (grading.ts); null when there is none */
    certainty?: string | null
  }
  takeoff: Array<{ item: string; amount: number; method: string; quantity?: number; unit?: string }>
  /** T-186: the business made this quote itself, so no customer was asked anything about it */
  madeByBusiness?: boolean
  /**
   * The questions the business answers on this screen. Since T-186 only those of a quote the business
   * made: a customer's quote that waits for the customer's answers carries none here.
   */
  questions: AskedQuestion[]
  /**
   * T-188: the questions the customer was asked and has not answered (a customer's quote that waits for
   * its customer). The screen still says the customer was asked; a quiet link lets the business answer
   * for them, with the same route.
   */
  customerQuestions?: AskedQuestion[]
  // ---- T-182: what the app needs to match the dashboard -----------------------
  /** The quote's main service alone (`serviceName` lists every service on a combined quote) */
  mainServiceName?: string
  /** The business's own customer: how to reach them */
  customer?: { name: string; email: string | null; phone: string | null }
  /** Saved but not priced: the plan limit was reached, or the account is paused */
  held?: boolean
  /**
   * T-202: only on a request that could not be priced: how many times the business can still press
   * "Try again" (quote-retry.ts). 0 means the tries are used. A server from before T-202 sends none.
   */
  tryAgain?: { left: number }
  /** For the status wording (packages/shared/src/quote-turn.ts) */
  dates?: {
    sentAt: string | null
    viewedAt: string | null
    acceptedAt: string | null
    paidAt: string | null
    declinedAt: string | null
    expiresAt: string | null
    /** T-184: when the business approved it (empty on a quote sent automatically), for the progress steps */
    approvedAt?: string | null
  }
  /** The money rows under the lines. `tax` is absent when the quote has none. */
  totals?: { subtotal: number; tax?: { label: string; amount: number }; total: number }
  /** The main service's price lines, without the minimum top-up. `takeoff` says how each quantity was measured. */
  lines?: AppQuoteLine[]
  /** The main service's minimum charge, when it applied (AD-048: a note, never a line) */
  minimum?: { minimumCharge: number; topUp: number }
  /** The main service's subtotal on a combined quote (its lines and its minimum) */
  mainSubtotal?: number
  /** T-179: services added to this quote. The total above already includes them; it is one quote. */
  sections?: AppQuoteSection[]
  /** T-178: what was sent with the request, so a request that could not be priced can be quoted by hand */
  request?: RequestDetails
  /** The request's photos, each a short-lived signed address (never a storage path). `url` is the small copy; `fullUrl` the photo itself (T-184). */
  photos?: Array<{ id: string; url: string; fullUrl?: string }>
  /** T-184: how many photos the request carries, so the app can say when one could not be shown */
  photoCount?: number
  /** T-184: what else the customer asked for (T-179), as the dashboard lists it */
  alsoAsked?: AppAlsoAsked[]
  /**
   * T-193: what the room scan measured, with the floor plans. `modelUrls` per model id is a signed address
   * that lasts a few minutes (asked for again by opening the quote), opened in the 3D viewer (T-194).
   * T-194: `canScanAgain` while the quote is not yet approved ("Scan again", "Add an area").
   */
  roomScan?: RoomScanView & { modelUrls?: Record<string, string>; canScanAgain?: boolean }
}

/**
 * T-194: POST /api/app/quotes/:quoteId/scan — one area scanned again (`index`: its place in the quote's
 * scan) or added (no `index`). `area` is a RoomScanRoom (with its name, the rooms it covers, and its
 * uploaded model's id), checked like any scan.
 */
export interface AppRescanRequest {
  area: unknown
  index?: number
}
