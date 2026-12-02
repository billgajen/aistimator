/**
 * Pricing Module Exports
 *
 * Deterministic pricing calculation from rules and signals.
 */

export {
  calculatePricingWithTrace,
  getDefaultPricingRules,
  calculateCrossServicePricing,
  findLookalikeUnconditionedSteps,
  // T-224: a price is never below zero; what the pipeline needs to hold such a quote with the reason
  CREDIT_LIMIT_STEP_ID,
  CREDIT_LIMIT_LABEL,
  creditsOverPriceReason,
  // T-224: a line priced at one unit because its quantity was never given
  pricedAtPlaceholder,
} from './rules-engine'

export type {
  PricingRules,
  FormAnswer,
  JobData,
  PricingResult,
  PricingResultWithTrace,
  TaxConfig,
  CrossServicePricingResult,
  ServiceContext,
} from './rules-engine'
