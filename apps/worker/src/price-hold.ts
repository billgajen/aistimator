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

/**
 * T-223 (B3): a third reason, decided after pricing. A price line multiplies by a size the photos
 * would measure, and nobody gave it: the customer sent no photo (photos are optional since T-223)
 * or the photos did not give it, and the customer did not type it. The engine can only put 1, or
 * a typical figure, in its place.
 *
 * With a model the quality gate asks the customer for it first (T-127), and this is never
 * reached. Without one (the model down, a busy provider, the checks' stand-in) nothing asked, and
 * the quote went out priced at one unit: a request for "some walls" was sent a price of one
 * square foot. Now it waits for the business, with the reason, and no price is sent.
 */
export function missingSizeHoldReason(missing: ReadonlyArray<{ stepName: string }>, hasPhotos: boolean): string | null {
  const names = [...new Set(missing.map((m) => m.stepName.trim()).filter(Boolean))]
  if (names.length === 0) return null
  const what = names.length === 1 ? `"${names[0]}"` : `${names.slice(0, -1).map((n) => `"${n}"`).join(', ')} and "${names[names.length - 1]}"`
  const why = hasPhotos ? 'could not be measured from the photos, and the customer did not give it' : 'was not given: the customer sent no photo and no number'
  return `The size for ${what} ${why}. No price was sent. Ask the customer for it, or price this request yourself, then approve.`
}
