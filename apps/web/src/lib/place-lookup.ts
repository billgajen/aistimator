/**
 * T-226: finding a postcode on a map, for the "within this distance of our base" service area.
 *
 * ONE place for it: the base postcode is looked up when the business saves it (api/tenant/service-area),
 * the customer's postcode when a request has one (`customerPointFor`). Server only.
 *
 * The lookup is the free postcode lookup (the owner's choice, 2 Dec 2026; lib/postcode-lookup.ts):
 * postcodes.io for the UK, Zippopotam.us elsewhere. Only a postcode is ever sent; never an address.
 * A postcode that is not found, a country neither covers, a failure or a slow answer: no point, and
 * the distance is "not checked" (lib/quote-intake.ts: never refuse on a guess).
 *
 * POSTCODE_LOOKUP=off (apps/web/.env.example) switches it off: nothing is looked up and no distance
 * is checked.
 */
import type { GeoPoint, ServiceAreaDistance } from '@qolumns/shared'
import { distanceIsSet } from '@qolumns/shared'
import { postcodeLookupCovers, postcodePoint } from '@/lib/postcode-lookup'

/** One lookup: a postcode in a country → its centre, or null when not found */
export type PlaceLookup = (postcode: string, country: string, signal: AbortSignal) => Promise<GeoPoint | null>

/** The lookup in use; null when it is switched off */
export function placeLookup(): PlaceLookup | null {
  return process.env.POSTCODE_LOOKUP === 'off' ? null : postcodePoint
}

/** Can a distance be checked for a business in this country? */
export function distanceCheckable(country: string): boolean {
  return placeLookup() !== null && postcodeLookupCovers(country)
}

/** How long a customer's request waits for its postcode at most (it runs beside the other checks) */
export const CUSTOMER_LOOKUP_MS = 1500
/** How long saving the base in Settings waits for it */
export const BASE_LOOKUP_MS = 4000

/** A point for this postcode, or null: not found, no lookup, too slow or failed. Never throws. */
export async function lookUpPlace(postcode: string | null | undefined, country: string, timeoutMs: number, lookup: PlaceLookup | null = placeLookup()): Promise<GeoPoint | null> {
  const wanted = (postcode ?? '').trim()
  if (!lookup || !wanted) return null
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      controller.abort()
      resolve(null)
    }, timeoutMs)
  })
  try {
    return await Promise.race([lookup(wanted.slice(0, 20), country, controller.signal).catch(() => null), late])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The customer's point, from the request's postcode only, for a business that set a distance and whose
 * base was found. Start it beside the request's other work and await it where the area is checked:
 * for every other business it is an answered promise, so nothing waits.
 */
export function customerPointFor(
  distance: ServiceAreaDistance | null,
  place: { postcode?: string | null; country: string },
  lookup: PlaceLookup | null = placeLookup()
): Promise<GeoPoint | null> {
  if (!lookup || !distanceIsSet(distance) || !distance.base) return Promise.resolve(null)
  return lookUpPlace(place.postcode, place.country, CUSTOMER_LOOKUP_MS, lookup)
}
