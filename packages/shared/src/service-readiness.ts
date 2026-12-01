/**
 * T-222: may this service be live? One answer, from the service's own configuration, used by the
 * routes that save a service, the services page, setup's summary and the production report.
 *
 *   ready             it has a working price, and its questions and prices match
 *   not_priced        it has no working price (working-price.ts): saved switched off, labelled
 *                     "Not priced"; if the business switches it on anyway, every request is held
 *   check_questions   a price line points at a question the service does not have, or is per unit
 *                     with nothing to multiply by (pricing-match.ts, item 14): it cannot be
 *                     switched on until that is put right. (A question that changes no price is
 *                     decided on the review screens and is not a reason by itself: `undecided`.)
 *
 * "Not priced" comes first: a service with no prices has nothing for its questions to match yet.
 *
 * Pure. No trade, service name or price is known here.
 */
import { matchBlocksLive, unpricedQuestions, type MatchConfig, type MatchField, type MatchSignal, type MatchStep } from './pricing-match'
import { hasWorkingPrice, type WorkingPriceRules, NOT_PRICED_LABEL, NOT_PRICED_EXPLAINED } from './working-price'
import { CHECK_QUESTIONS_LABEL, CHECK_QUESTIONS_EXPLAINED } from './pricing-match'
import { pricedStepsOf } from './priced-steps'

export type ServiceReadiness = 'ready' | 'not_priced' | 'check_questions'

export interface ReadinessInput {
  /** The service's pricing rules (`service_pricing_rules.rules_json`) */
  rules?: (WorkingPriceRules & { multipliers?: MatchConfig['multipliers'] }) | null
  /** The service's own price lines (`services.work_steps`); when it has any, they are what the engine prices from */
  workSteps?: readonly MatchStep[] | null
  /** The service's questions: the editor's (`draft_config.suggestedFields`), or the form's (`widget_configs.config_json.fields`) */
  fields?: readonly MatchField[] | null
  expectedSignals?: readonly MatchSignal[] | null
}

export interface Readiness {
  state: ServiceReadiness
  priced: boolean
  /** Why it cannot be live, in one sentence for the business; null when it can */
  problem: string | null
  /** The questions that change no price and are not marked "information only" yet, by label (to decide at review) */
  undecided: string[]
}

/** The price lines the engine prices from: the service's own when it has any, else the rules' (priced-steps.ts, the worker's own rule) */
export function pricedSteps(input: Pick<ReadinessInput, 'rules' | 'workSteps'>): readonly MatchStep[] {
  return pricedStepsOf(input.workSteps, input.rules?.workSteps as readonly MatchStep[] | null | undefined)
}

export function serviceReadiness(input: ReadinessInput): Readiness {
  const workSteps = pricedSteps(input)
  const priced = hasWorkingPrice({ ...(input.rules ?? {}), workSteps })
  const config = { workSteps, fields: input.fields ?? [], multipliers: input.rules?.multipliers ?? [], expectedSignals: input.expectedSignals ?? [] }
  const undecided = unpricedQuestions(config).map((field) => field.label || field.fieldId)
  if (!priced) return { state: 'not_priced', priced, problem: NOT_PRICED_EXPLAINED, undecided }
  const problem = matchBlocksLive(config)
  return problem ? { state: 'check_questions', priced, problem, undecided } : { state: 'ready', priced, problem: null, undecided }
}

/** The label a service carries on the services page when it is not ready, and what it means; null when ready */
export function readinessLabel(state: ServiceReadiness): { label: string; explained: string; action: string } | null {
  if (state === 'not_priced') return { label: NOT_PRICED_LABEL, explained: NOT_PRICED_EXPLAINED, action: 'Set prices' }
  if (state === 'check_questions') return { label: CHECK_QUESTIONS_LABEL, explained: CHECK_QUESTIONS_EXPLAINED, action: 'Review' }
  return null
}
