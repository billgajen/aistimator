/**
 * T-225 (A3): the request form could not check the service, and says so.
 *
 * When a request's only content is its description, the form asks a model
 * whether the description belongs to the service the customer chose (T-178).
 * Until now, when the model gave no answer in time the form carried on as if
 * it had said "it matches": the request was priced on the chosen service and
 * could go to the customer with nobody having checked. A guess.
 *
 * Now nothing is guessed. The request is still made on the service the
 * customer chose (a customer is never stopped at submit), and it carries this
 * mark; the worker prices it and HOLDS the quote for the business, with the
 * reason below, exactly as it holds a quote that carries a suggestion of
 * another service (`service-suggestion.ts`).
 *
 * The mark is kept on the request (`quote_requests.source_json`), which the
 * web app writes and the worker reads. Nothing here knows a trade.
 */

/** Where the mark lives on a request's source_json */
export const SERVICE_UNMATCHED_KEY = 'serviceUnmatched'

/** The request's source with the mark put on it. Pure: the given source is not changed. */
export function withServiceUnmatched<T extends Record<string, unknown>>(source: T): T & { serviceUnmatched: true } {
  return { ...source, [SERVICE_UNMATCHED_KEY]: true } as T & { serviceUnmatched: true }
}

/** Does this request carry the mark? Anything but an exact `true` is no. */
export function serviceUnmatchedOf(source: unknown): boolean {
  return typeof source === 'object' && source !== null && (source as Record<string, unknown>)[SERVICE_UNMATCHED_KEY] === true
}

/** What the business is told, on the quote ("Held because: …") and in the review email */
export function serviceUnmatchedReason(chosenServiceName: string): string {
  const chosen = chosenServiceName.replace(/\s+/g, ' ').trim()
  return `We couldn't match the service: what the customer wrote could not be checked against ${chosen ? `"${chosen}"` : 'the service they chose'}. This price is for the service they chose. Check it is the right one before you send it.`
}
