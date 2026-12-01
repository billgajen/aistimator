/**
 * T-222 (items 13 and 17): the two reasons a priced request is never sent by itself, whatever the
 * service's own "send automatically" setting says. Decided from the service's configuration and
 * the customer's answers alone, by the shared rules, before any of the pipeline's other checks:
 *
 *   1. The service has no working price (packages/shared/src/working-price.ts): no price line,
 *      and no flat price the business confirmed. Its figure could only be a minimum charge or a
 *      base fee, whatever the customer asked for.
 *   2. Every price of the service is an optional count (a "menu"), and the customer gave none of
 *      them. The form requires one; a request that came another way may not have.
 *
 * Either way the quote is held for the business with the reason, the customer is asked nothing
 * and sees no price. Pure: the caller sets the status.
 */
import { MENU_UNANSWERED_HOLD_REASON, NOT_PRICED_HOLD_REASON, hasWorkingPrice, menuAnswered, menuQuestions, type MatchField, type MatchStep, type WorkingPriceRules } from '@qolumns/shared'

export interface PriceHoldInput {
  /** The rules the engine prices from, with the price lines it uses */
  rules: WorkingPriceRules & { workSteps?: readonly MatchStep[] | null }
  /** The service's questions (the form's and the editor's) */
  fields: readonly MatchField[]
  /** The customer's answers */
  answers: ReadonlyArray<{ fieldId: string; value: unknown }>
}

export type PriceHold = { why: 'not_priced' | 'menu_unanswered'; reason: string } | null

export function priceHold(input: PriceHoldInput): PriceHold {
  if (!hasWorkingPrice(input.rules)) return { why: 'not_priced', reason: NOT_PRICED_HOLD_REASON }
  const menu = menuQuestions({ workSteps: input.rules.workSteps ?? [], fields: input.fields })
  if (!menuAnswered(menu, input.answers)) return { why: 'menu_unanswered', reason: MENU_UNANSWERED_HOLD_REASON }
  return null
}
