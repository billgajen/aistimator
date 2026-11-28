/**
 * T-213: is the calendar open for this business?
 *
 * The calendar (availability, a time picked on the estimate page, bookings in the portal) is built
 * but opened business by business: CALENDAR_OPEN is a comma-separated list of business ids, or
 * "all". Unset means closed for everyone.
 *
 * Closed means CLOSED: no Calendar item in the portal, no availability settings, no picker on the
 * estimate page, nothing new in any email. Every page, route and email then behaves as it did
 * before the calendar existed. The same shape as lib/whatsapp-open.ts.
 *
 * Pure, with its input given in, so every case is a unit test.
 */

export function calendarOpenFor(tenantId: string | null | undefined, openFor: string | null | undefined): boolean {
  if (!tenantId) return false
  const names = (openFor ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean)
  return names.includes('all') || names.includes(tenantId)
}

/** The answer for this deployment */
export function calendarOpen(tenantId: string | null | undefined): boolean {
  return calendarOpenFor(tenantId, process.env.CALENDAR_OPEN)
}
