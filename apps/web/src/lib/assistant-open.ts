/**
 * T-214: is the assistant open for this business?
 *
 * The assistant (a web call answered by an AI assistant for the business) is built and opened
 * business by business: ASSISTANT_OPEN is a comma-separated list of business ids, or "all".
 * Unset means closed for everyone.
 *
 * Closed means CLOSED: no button for customers, no Assistant page in the portal, nothing new in
 * any email or in the menu. Every page, route and email then behaves as it did before the
 * assistant existed. The same shape as lib/calendar-open.ts.
 *
 * Open is not ON: a business the assistant is open for sees its Assistant page with her switched
 * off, and its customers see her only once the business turns her on and has minutes left
 * (lib/assistant/settings.ts).
 *
 * Pure, with its input given in, so every case is a unit test.
 */

export function assistantOpenFor(tenantId: string | null | undefined, openFor: string | null | undefined): boolean {
  if (!tenantId) return false
  const names = (openFor ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean)
  return names.includes('all') || names.includes(tenantId)
}

/** The answer for this deployment */
export function assistantOpen(tenantId: string | null | undefined): boolean {
  return assistantOpenFor(tenantId, process.env.ASSISTANT_OPEN)
}
