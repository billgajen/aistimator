// Shared types and utilities for the Qolumns platform

// Re-export database types
export * from './database.types'

// Re-export API types
export * from './api.types'

// Re-export outcome calibration (T-110)
export * from './calibration'
// T-204: one definition of sent / opened / accepted for every Analytics figure
export * from './quote-outcomes'

// Re-export rate benchmarks (T-115)
export * from './benchmarks'

// Re-export plausibility envelopes (T-116, Measurement Engine)
export * from './envelopes'

// Re-export estimate grading + VOI (T-120/T-121, Measurement Engine)
export * from './grading'
// T-146: customer-facing language guard (no grades / certainty words)
export * from './customer-language'
export * from './review-mode'
export * from './wording-repair'
export * from './identification'
export * from './room-scan'
export * from './room-scan-report'
export * from './scan-spec'
export * from './accuracy'

// Re-export deterministic quantity formulas (T-125)
export * from './formula'
// T-204: how an answer is compared with a line's condition (the engine's own code)
export * from './answer-compare'
// T-204: the links between a service's questions and its price lines
export * from './pricing-links'
export * from './working-price'
export * from './pricing-match'
export * from './service-readiness'
export * from './priced-steps'
export * from './photo-need'
export * from './service-form-fields'
export * from './photos-required'
export * from './setup/draft-normalize'
export * from './setup/left-out'
export * from './setup/compile'
export * from './setup/prompts'
export * from './setup/jobs'
// T-204: a quote whose photos could not be read is held, and says why
export * from './photos-unread'

// Re-export region layer, units and locale formatting (T-133, AD-025)
export * from './regions'
// T-201: the one service-area rule (postcode list, county/state)
export * from './service-area'
export * from './units'
export * from './spoken-quantity'
export * from './format'
export * from './checker'

// Re-export the AI model registry (T-135)
export * from './ai-models'

// Re-export plan definitions (T-134)
export * from './plans'
export * from './access'
export * from './own-address'
export * from './brand'
export * from './affiliate'
export * from './product-logo'
export * from './colour-contrast'
export * from './email-style'
// T-204: the one page every email is put in (fixed width, phone padding, light on purpose)
export * from './email-shell'
// T-201: the business's logo and the "Powered by" line in emails to a customer
export * from './customer-email'
export * from './review-account'
export * from './demo'
// T-156: approve from the review email
export * from './approval-link'

// Quote status groups (queue processing) and business actions (T-157)
export * from './quote-status'
// T-158: whose turn it is on a quote, and the business's next step
export * from './quote-turn'
// T-157: money rounding, label maths, the business email rule
export * from './money'
export * from './business-email'
// T-159: the From header on every email
export * from './email-from'
export * from './minimum-charge'
export * from './failed-request'
export * from './waiting-poll'
export * from './ops-alerts'
export * from './service-suggestion'
// T-179: one request, several services
export * from './quote-sections'
export * from './line-labels'
export * from './quantity-source'
// T-186: how a question on a quote is answered (buttons, then "Other")
export * from './question-choices'
export * from './approval-detail'
// T-196: won this month, and the phone's notifications
export * from './won'
export * from './push'
export * from './field-hint'
// T-197: the Help button: reports, feature requests, the AI's sorting, the support emails
export * from './support'
export * from './support-sort'
export * from './support-emails'
export * from './customer-reminder'
// T-202: "Try again" on a request that could not be priced (the dashboard and the phone app)
export * from './quote-retry'
// T-198: the help guide and the assistant that answers from it
export * from './help-guide'
export * from './help-ask'
// T-213: "Time to allow" for a service and the time a quote needs (the calendar)
export * from './time-needed'
// T-214: the assistant's name and numbers (minutes, test minutes, retention)
export * from './assistant'
// T-229: Murph answers phone calls (the Murph number, its modes, the forwarding steps)
export * from './phone'

// ID prefixes for stable, readable IDs
export const ID_PREFIXES = {
  tenant: 'tnt_',
  service: 'svc_',
  quote: 'qte_',
  quoteRequest: 'qr_',
  asset: 'ast_',
  site: 'site_',
  tenantKey: 'tkey_',
  subscription: 'sub_',
  usageCounter: 'uc_',
  servicePricingRule: 'spr_',
  widgetConfig: 'wc_',
} as const

// Utility type for branded IDs
export type TenantId = string & { readonly __brand: 'TenantId' }
export type ServiceId = string & { readonly __brand: 'ServiceId' }
export type QuoteId = string & { readonly __brand: 'QuoteId' }
export type AssetId = string & { readonly __brand: 'AssetId' }
export * from './image-size'
export * from './vision-photo'
// T-224: tax arithmetic in one place (the rate a quote keeps, the amount to the penny, which service is taxed)
export * from './tax'
// T-225 (D5, D6): the storage bucket's one name; the owner's alerts on a second channel (a webhook)
export * from './r2-bucket'
export * from './ops-alert-webhook'
// T-225 (E3): the small sender of errors to an error tracker, and its scrubber (no SDK)
export * from './error-report'
// T-225 (A3): the form could not check the service: the mark a request carries, and what the business is told
export * from './service-unmatched'
// T-225 (E1): a business's copy of its data and closing an account: the numbers, the names and the emails' words
export * from './account-data'
export * from './account-emails'
// T-225 (B1): what a measured price line is charged on (the whole of it, or less what the business takes off)
export * from './charged-on'
// T-226 (H4, review 1.17): a customer's own words in a model's prompt, fenced so they never act as an instruction
export * from './customer-text'
// T-226 (H4, review 1.15b): an address that bounced or complained is not emailed again; the Postmark webhook's reading
export * from './email-suppression'
