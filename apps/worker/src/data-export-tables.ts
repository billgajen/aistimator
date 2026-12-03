/**
 * T-225 (E1): WHAT goes into a business's copy of its data. One list, read by the job and by a
 * unit test.
 *
 * Every table is read with exactly the columns named here and nothing else: a column that is not
 * in this list cannot be in a copy, whatever the table gains later. Two rules the test holds:
 *   - no column here is a secret or one of our own workings (`SECRET_COLUMN`): no token or link
 *     hash, no feed secret, no storage key, no Stripe id, no encrypted token, no call state;
 *   - every table is read by the business's own id (`scope`), and a row that comes back with
 *     another business's id is thrown away before anything is written (data-export.ts).
 *
 * IN the copy: the business's settings; its services with their prices and form settings; its
 * quotes with the request each came from and the customer's details; its customers (worked out
 * from the requests); bookings; unfinished requests; customers' messages on a quote; the
 * assistant's settings, what it was taught, and its calls (notes and transcripts).
 *
 * NOT in the copy, and why:
 *   - photos, documents and PDFs (`assets`): files, not rows; the page and the email say so;
 *   - how a price was worked out inside (`signals_json`, `pricing_trace_json`, `triage_json`,
 *     `quality_gate_json`, `vision_stage_json`, validation logs, measurement examples, learning
 *     context): our workings, large, and not something the business gave us or was shown as its own;
 *   - link and approval tokens' hashes, the calendar feed's secret, WhatsApp's encrypted access
 *     token, Stripe's customer and subscription ids: secrets;
 *   - WhatsApp and SMS message logs: the request that came out of a conversation is in the copy
 *     (its answers, its customer); the chat's own back-and-forth is not;
 *   - what is ours about the account: usage counts, sign-up source, an admin's notes, support
 *     messages (the business has those by email), setup jobs, push tokens, view counts.
 */

export interface ExportTable {
  table: string
  /** How the business's rows are found: its id is the row's own id (`tenants`) or the row's `tenant_id` */
  scope: 'id' | 'tenant_id'
  /** The only columns ever read (and so the only ones that can be written out) */
  columns: readonly string[]
}

/** A column name that must never be in a copy */
export const SECRET_COLUMN = /hash|secret|token|stripe|encrypt|password|r2_key|_key$|state_json|cost_json|events_json|trace|signals_json|triage|suspended|signup|admin/i

const table = (name: string, scope: ExportTable['scope'], columns: string[]): ExportTable => ({ table: name, scope, columns })

export const EXPORT_TABLES = {
  business: table('tenants', 'id', [
    'id', 'name', 'created_at', 'currency', 'region', 'unit_system', 'time_zone', 'trade', 'trade_other', 'based_in', 'website_url', 'business_phone',
    'notification_email', 'tax_enabled', 'tax_label', 'tax_rate', 'service_area_mode', 'service_area_values', 'branding_json', 'template_json',
    'default_terms_text', 'contact_requirement', 'service_match_mode', 'general_inquiry_enabled', 'customer_reminder_enabled', 'benchmarks_opt_in',
    'validation_settings', 'slug', 'own_address',
    // T-226: where the business is, what it pays its plan in, its cookie choice, its service area by distance
    'country', 'billing_currency', 'marketing_consent', 'marketing_consent_at',
    'service_area_base', 'service_area_base_lat', 'service_area_base_lng', 'service_area_radius', 'service_area_radius_unit',
  ]),
  plan: table('subscriptions', 'tenant_id', ['plan_id', 'status', 'billing_interval', 'current_period_start', 'current_period_end', 'cancel_at']),
  calendar: table('calendar_settings', 'tenant_id', [
    'week_json', 'window_kind', 'notice', 'horizon_weeks', 'gap_minutes', 'max_per_day', 'days_off_json', 'customers_pick', 'remind_customers', 'cutoff_hours', 'visits_bookable', 'visit_minutes',
  ]),
  assistant: table('assistant_settings', 'tenant_id', ['enabled', 'prices_mode', 'bookings', 'questions', 'advice', 'voice', 'greeting', 'urgent_text', 'speaking_pace', 'notes_text', 'estimate_calls']),
  assistantFacts: table('assistant_facts', 'tenant_id', ['id', 'topic', 'body', 'origin', 'is_price', 'confirmed', 'confirmed_at', 'dismissed_at', 'created_at', 'updated_at']),
  assistantAnswers: table('assistant_answers', 'tenant_id', ['id', 'question', 'answer', 'asked_count', 'answered_at', 'created_at']),
  assistantSources: table('assistant_sources', 'tenant_id', ['id', 'kind', 'name', 'url', 'state', 'pages_done', 'pages_total', 'read_at', 'learned_at', 'created_at']),
  services: table('services', 'tenant_id', [
    'id', 'name', 'active', 'description', 'document_type_default', 'scope_includes', 'scope_excludes', 'default_assumptions', 'media_config', 'work_steps',
    'expected_signals', 'detection_keywords', 'prompt_context', 'time_needed', 'tax_exempt', 'auto_send', 'hold_until_approved', 'low_confidence_mode',
    'confidence_threshold', 'high_value_threshold', 'typical_job_json', 'pricing_source_json', 'created_at', 'updated_at',
  ]),
  pricingRules: table('service_pricing_rules', 'tenant_id', ['id', 'service_id', 'rules_json', 'updated_at']),
  formSettings: table('widget_configs', 'tenant_id', ['id', 'service_id', 'config_json', 'updated_at']),
  quotes: table('quotes', 'tenant_id', [
    'id', 'quote_request_id', 'service_id', 'status', 'document_type', 'is_test', 'is_general_inquiry', 'version', 'created_at', 'sent_at', 'viewed_at', 'accepted_at',
    'declined_at', 'decline_reason', 'paid_at', 'customer_json', 'pricing_json', 'content_json', 'clarification_questions_json', 'clarification_answers_json',
    'acceptance_json', 'business_notes', 'time_needed', 'final_invoice_amount', 'final_invoice_recorded_at', 'final_invoice_note',
  ]),
  requests: table('quote_requests', 'tenant_id', [
    'id', 'service_id', 'customer_name', 'customer_email', 'customer_phone', 'job_postcode', 'job_address', 'job_answers', 'job_quantity', 'source_json', 'created_at',
  ]),
  bookings: table('bookings', 'tenant_id', [
    'id', 'quote_id', 'kind', 'source', 'status', 'window_start', 'window_end', 'time_needed', 'cancelled_by', 'cancelled_at', 'contact_name', 'contact_email',
    'contact_phone', 'address', 'note', 'created_at',
  ]),
  leads: table('request_leads', 'tenant_id', [
    'id', 'service_id', 'customer_name', 'customer_email', 'customer_phone', 'job_postcode', 'progress', 'quote_id', 'completed_at', 'created_at', 'updated_at',
  ]),
  messages: table('quote_feedback', 'tenant_id', ['id', 'quote_id', 'feedback_type', 'feedback_text', 'status', 'created_at']),
  calls: table('assistant_calls', 'tenant_id', [
    'id', 'kind', 'placed_on', 'quote_id', 'made_quote_id', 'booking_id', 'status', 'business_status', 'started_at', 'ended_at', 'seconds', 'end_reason', 'outcome',
    'needs_action', 'contact_json', 'notes_json', 'transcript_json', 'handover_json', 'created_at',
  ]),
} as const satisfies Record<string, ExportTable>

export type ExportTableName = keyof typeof EXPORT_TABLES

/** The parts of an estimate's document a customer was shown. Our own working keys in `content_json` are left behind. */
export const DOCUMENT_KEYS = ['title', 'intro', 'scopeSummary', 'scope', 'assumptions', 'exclusions', 'notes', 'validityDays', 'reference', 'takeoff', 'priceRange'] as const

/** Of where a request came from: the channel and the page. Not a visitor's address or our own ids. */
export const SOURCE_KEYS = ['type', 'pageUrl'] as const

/** The files of a copy, and what each one is (the README in the zip is written from this) */
export const EXPORT_FILES: ReadonlyArray<{ name: string; what: string }> = [
  { name: 'README.txt', what: 'This list.' },
  { name: 'settings.json', what: 'Your business details and settings, your calendar settings, your plan, and your assistant’s settings and what it was taught.' },
  { name: 'services.csv', what: 'Your services, one row each.' },
  { name: 'services.json', what: 'Your services in full: what each covers, its prices and its form questions.' },
  { name: 'quotes.csv', what: 'Your quotes, one row each: the customer, the service, the total, and what happened to it.' },
  { name: 'quotes.json', what: 'Your quotes in full: the request and its answers, the price lines, the wording, questions and answers, and the customer’s acceptance.' },
  { name: 'customers.csv', what: 'Everyone who asked you for a quote, one row each, with how many requests they made.' },
  { name: 'bookings.csv', what: 'Visits and jobs booked in your calendar.' },
  { name: 'unfinished-requests.csv', what: 'Requests a customer started and did not finish.' },
  { name: 'customer-messages.csv', what: 'Questions and messages customers sent from an estimate.' },
  { name: 'calls.csv', what: 'Your assistant’s calls, one row each.' },
  { name: 'calls.json', what: 'Your assistant’s calls in full: her notes and the written transcript.' },
]
