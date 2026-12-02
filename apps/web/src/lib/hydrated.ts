/**
 * T-224 (C3): for a page that is now drawn on the server first and then taken over by the browser.
 *
 * A few things can only be right in the browser: a date is written in the reader's own time zone,
 * which the server does not know. Such a thing is drawn one way until the page is running in the
 * browser and the browser's way after, and the two must not be mixed up while the browser takes
 * the page over (React compares what it draws then with what the server sent).
 */
import { useSyncExternalStore } from 'react'

const never = () => () => undefined

/** False on the server and while the browser takes the server's page over; true from then on (and at once on a page drawn in the browser) */
export function useHydrated(): boolean {
  return useSyncExternalStore(never, () => true, () => false)
}

/**
 * A moment's calendar day as it is stored (UTC), as a date that reads as that same day in ANY time
 * zone (its noon, local). The server and the browser write the same words for it wherever each
 * one is. An unreadable value is returned as it came.
 */
export function dayInAnyZone(value: string): string | Date {
  const at = new Date(value)
  if (Number.isNaN(at.getTime())) return value
  return new Date(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate(), 12)
}
