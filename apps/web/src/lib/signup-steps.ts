/**
 * T-223 (E4): how far a new business has got, for the admin's Sign-ups page.
 *
 * Four steps, each worked out from what is already held. There is no event table and nothing
 * new is recorded:
 *
 *   1. Setup finished      the "Get set up" list's first two steps are both done: a service
 *                          exists, and the business confirmed its prices (lib/setup-checklist.ts)
 *   2. Quote link copied   that list's "Share your quote link" step, by its own one rule
 *                          (`quoteLinkShared`): the business pressed Copy or Share or downloaded
 *                          its QR code, or a real request has arrived
 *   3. First real request  a request that is not a test and was not made by the business itself
 *                          (`is_test`, and `isMadeByBusiness` on the request's own source)
 *   4. Plan bought         a live subscription that Stripe holds. A free test account (a live
 *                          row Stripe has never heard of, `isFreeTestAccount`) has bought nothing
 *
 * Pure, so every case is a unit test. The route that reads the rows is app/api/admin/signups.
 */
import { BUSINESS_REQUEST_SOURCES, isFreeTestAccount, isMadeByBusiness, subscriptionLive } from '@qolumns/shared'
import { buildChecklist } from '@/lib/setup-checklist'
import { signupSourceLine } from '@/lib/signup-source'
import { heardFromLabel } from '@/lib/signup-heard'

export const SIGNUP_STEPS = [
  { id: 'setup', label: 'Setup finished' },
  { id: 'link', label: 'Quote link copied' },
  { id: 'request', label: 'First real request' },
  { id: 'plan', label: 'Plan bought' },
] as const

export type SignupStepId = (typeof SIGNUP_STEPS)[number]['id']
export type SignupStepsDone = Record<SignupStepId, boolean>

export interface SubscriptionFacts {
  status?: string | null
  stripe_customer_id?: string | null
  stripe_subscription_id?: string | null
}

/** A quote as far as this page needs it: was it a test, and who made its request */
export interface RequestFacts {
  isTest: boolean | null | undefined
  /** `quote_requests.source_json` */
  source: unknown
}

export interface SignupFacts {
  hasService: boolean
  pricesCheckedAt: string | null | undefined
  quoteLinkCopiedAt: string | null | undefined
  quoteLinkFirstVisitAt: string | null | undefined
  /** The quotes read for this business (the route reads one candidate; any number may be given) */
  requests: readonly RequestFacts[]
  subscription: SubscriptionFacts | null | undefined
}

/** A customer's own request: not a test, and not entered by the business */
export function isRealRequest(request: RequestFacts): boolean {
  return request.isTest !== true && !isMadeByBusiness(request.source)
}

/** A plan paid for: the subscription is live and Stripe holds it */
export function planBought(subscription: SubscriptionFacts | null | undefined): boolean {
  return Boolean(subscription && subscriptionLive(subscription.status) && subscription.stripe_subscription_id)
}

export function signupSteps(facts: SignupFacts): SignupStepsDone {
  const hasRealRequest = facts.requests.some(isRealRequest)
  // the business's own "Get set up" list decides the first three, so this page and Home cannot differ
  const { steps } = buildChecklist({
    hasService: facts.hasService,
    pricesCheckedAt: facts.pricesCheckedAt,
    quoteLinkCopiedAt: facts.quoteLinkCopiedAt,
    quoteLinkFirstVisitAt: facts.quoteLinkFirstVisitAt,
    hasRealRequest,
  })
  const done = (id: (typeof steps)[number]['id']) => steps.find((step) => step.id === id)?.completed === true
  return {
    setup: done('service') && done('prices'),
    link: done('share'),
    request: done('first_request'),
    plan: planBought(facts.subscription),
  }
}

/** How many of the four are done */
export function signupStepCount(done: SignupStepsDone): number {
  return SIGNUP_STEPS.filter((step) => done[step.id]).length
}

/**
 * The database's side of "not made by the business": the filter for the request's own source,
 * written from the one list of business sources. (Each row that comes back is still judged by
 * `isRealRequest`.)
 */
export function customerRequestFilter(): string {
  return `source_json->>type.is.null,source_json->>type.not.in.(${BUSINESS_REQUEST_SOURCES.join(',')})`
}

/** Is this business a free test account, marked as the admin's business list marks it */
export function isTestBusiness(subscription: SubscriptionFacts | null | undefined): boolean {
  return isFreeTestAccount(subscription)
}

// ---------------------------------------------------------------------------------------------
// One business as the Sign-ups page shows it
// ---------------------------------------------------------------------------------------------

/** A business's row as the admin route reads it (the embedded lists hold at most one row each) */
export interface SignupDbRow {
  id: string
  name: string
  created_at: string
  signup_source?: unknown
  signup_heard_from?: unknown
  prices_checked_at?: string | null
  quote_link_copied_at?: string | null
  quote_link_first_visit_at?: string | null
  subscriptions?: SubscriptionFacts | SubscriptionFacts[] | null
  services?: Array<{ id: string }> | null
  quotes?: Array<{ is_test: boolean | null; quote_requests: { source_json?: unknown } | Array<{ source_json?: unknown }> | null }> | null
}

/** What the page is given for one business. Nothing of a customer's is in it. */
export interface SignupListItem {
  tenantId: string
  name: string
  signedUpAt: string
  /** Where it came from, in one line (the first-visit source, T-189) */
  cameFrom: string
  /** Its answer to "How did you hear about us?", as the choice's words; null when it gave none */
  heardFrom: string | null
  /** A free test account, as the admin's business list marks one */
  testAccount: boolean
  steps: SignupStepsDone
  stepsDone: number
}

/** What GET /api/admin/signups answers */
export interface AdminSignupsResponse {
  items: SignupListItem[]
  /** Pass back as `cursor` for the next, older page; null when there is none */
  nextCursor: string | null
}

const one = <T>(value: T | T[] | null | undefined): T | null => (Array.isArray(value) ? (value[0] ?? null) : (value ?? null))

/** The facts of one row, for `signupSteps` */
export function signupFactsOf(row: SignupDbRow): SignupFacts {
  return {
    hasService: (row.services?.length ?? 0) > 0,
    pricesCheckedAt: row.prices_checked_at,
    quoteLinkCopiedAt: row.quote_link_copied_at,
    quoteLinkFirstVisitAt: row.quote_link_first_visit_at,
    requests: (row.quotes ?? []).map((quote) => ({ isTest: quote.is_test, source: one(quote.quote_requests)?.source_json })),
    subscription: one(row.subscriptions),
  }
}

export function signupListItem(row: SignupDbRow): SignupListItem {
  const steps = signupSteps(signupFactsOf(row))
  return {
    tenantId: row.id,
    name: row.name,
    signedUpAt: row.created_at,
    cameFrom: signupSourceLine(row.signup_source),
    heardFrom: heardFromLabel(row.signup_heard_from),
    testAccount: isTestBusiness(one(row.subscriptions)),
    steps,
    stepsDone: signupStepCount(steps),
  }
}
