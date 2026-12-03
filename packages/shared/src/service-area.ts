/**
 * T-201: is a job inside the places a business works? THE one rule, read by
 * the request form's server, the WhatsApp assistant and on-site quotes.
 *
 * A request is turned away only when we can tell it is outside. Anything we
 * cannot tell is let through: a customer is never refused on a guess.
 *
 *   - "Postcode/ZIP allowlist": the code must start with one of the business's
 *     entries (unchanged since T-133). No code given: not checked.
 *   - "County/State" (until T-201 this was saved and never checked): each
 *     entry is a state ("Texas", "TX") or a place with its state after a
 *     comma ("Harris County, TX"). The customer's ZIP code says which state
 *     the job is in (the region's own table, regions/us-areas.ts):
 *       · a state among the entries: inside;
 *       · every entry names a state and none is the job's: outside;
 *       · an entry with no state we know ("Harris County"): the ZIP code
 *         cannot place a county, so the request is let through, unless the
 *         customer wrote an address that names the entry (then it is inside
 *         for certain).
 *     No ZIP code and no address: not checked. A region with no table of
 *     areas (GB): only an address that names an entry can be matched, so
 *     nothing is turned away there.
 *   - T-226, a distance from the business's base (on its own, or beside
 *     either list): inside the radius is inside. The customer is inside when
 *     inside EITHER the list or the distance; outside only when both say
 *     outside. A place we could not find on a map is not checked.
 *   - T-226, postcodes in every country (`postcodeCovers`): case, spaces and
 *     hyphens are ignored. A code of digits only ("11201", "1234 AB"'s digits)
 *     is covered by any start of it ("112"). Where letters and digits mix
 *     (UK, Canada, Ireland), an entry may not stop in the middle of a run of
 *     digits or of letters inside the outward code: "ME16" covers "ME16 9AH",
 *     "ME1" does not (ME1 and ME16 are two districts), "ME16 9" (a sector)
 *     does. Where the outward code ends comes from the country's own example
 *     (`postalOf(country).example`, "SW1A 1AA": the part after the space).
 *
 * Pure. No place is named in this file: the states come from the region, the
 * postcode shape from the country.
 */
import type { RegionAreas } from './regions/types'

export type ServiceAreaVerdict = 'inside' | 'outside' | 'not_checked'

export interface ServiceAreaInput {
  mode: string | null | undefined
  values: readonly unknown[] | null | undefined
  /** the customer's postal code, as typed */
  postcode?: string | null
  /** the address the customer wrote, when there is one (WhatsApp, an on-site quote) */
  address?: string | null
  /** the business's region's areas (`getRegion(tenant.region).areas`) */
  areas?: RegionAreas | null
  /**
   * T-226: the business's country's postcode shape (`postalOf(country)`). When given, postcodes are
   * matched by the country's structure (`postcodeCovers`); when absent, by plain "starts with" as
   * before T-226.
   */
  postal?: PostalShape | null
  /** T-226: the distance part of the area (`distanceOfTenant(row)`), null when the business set none */
  distance?: ServiceAreaDistance | null
  /** T-226: where the customer's address was found on a map; null when it was not looked up or not found */
  point?: GeoPoint | null
}

/** T-226: what the rule needs of a country's postcode: its example ("SW1A 1AA", "1234 AB", "95014") */
export interface PostalShape {
  example?: string | null
}

export type DistanceUnit = 'mi' | 'km'

export interface GeoPoint {
  lat: number
  lng: number
}

/** T-226: "within this far of the base". `base` null: the base could not be found on a map yet. */
export interface ServiceAreaDistance {
  radius: number
  unit: DistanceUnit
  base: GeoPoint | null
}

const clean = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const lower = (value: string): string => value.toLowerCase().replace(/\s+/g, ' ').trim()

/** The area (state) a postal code is in, by the region's table. Null when the table does not say. */
export function areaOfPostalCode(postcode: string | null | undefined, areas: RegionAreas | null | undefined): string | null {
  if (!areas) return null
  const digits = clean(postcode).slice(0, areas.prefixLength)
  if (digits.length !== areas.prefixLength || !/^\d+$/.test(digits)) return null
  const prefix = Number(digits)
  return areas.prefixRanges.find(([from, to]) => prefix >= from && prefix <= to)?.[2] ?? null
}

/** "Texas" or "tx" → "TX". Null when it is not one of the region's areas. */
export function areaCodeOf(text: string, areas: RegionAreas | null | undefined): string | null {
  const wanted = lower(text).replace(/\.$/, '')
  if (!areas || !wanted) return null
  return areas.areas.find((a) => a.code.toLowerCase() === wanted || a.name.toLowerCase() === wanted)?.code ?? null
}

/**
 * One entry of the business's list: the state it is, or is in, when it says.
 * "Texas" → TX; "Harris County, TX" → TX; "Harris County" → no state.
 */
export function readAreaEntry(entry: unknown, areas: RegionAreas | null | undefined): { text: string; area: string | null; whole: boolean } | null {
  const text = clean(entry)
  if (!text) return null
  const whole = areaCodeOf(text, areas)
  if (whole) return { text, area: whole, whole: true }
  const last = text.split(',').pop() ?? ''
  return { text, area: text.includes(',') ? areaCodeOf(last, areas) : null, whole: false }
}

/** Does the address name this entry? Whole words, any case; a two-letter state code only in capitals. */
function addressNames(address: string, entry: { text: string; area: string | null; whole: boolean }, areas: RegionAreas | null | undefined): boolean {
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const has = (phrase: string, flags: string) => phrase.length >= 2 && new RegExp(`(^|[^\\p{L}\\p{N}])${escape(phrase)}($|[^\\p{L}\\p{N}])`, `u${flags}`).test(address)
  if (entry.whole && entry.area) {
    const name = areas?.areas.find((a) => a.code === entry.area)?.name
    return has(entry.area, '') || (name ? has(name, 'i') : false)
  }
  // "Harris County, TX": the part before the comma is the place
  const place = entry.text.split(',')[0]?.trim() ?? ''
  return place.length >= 3 && has(place, 'i')
}

/** T-226: "me16  9ah" → "ME169AH"; "11201-1234" → "112011234" */
export function normalisePostcode(text: unknown): string {
  return clean(text).toUpperCase().replace(/[\s-]+/g, '')
}

const shapeOf = (text: string): string => text.replace(/[A-Z]/g, 'A').replace(/\d/g, '9')

/** The country's inward code as its example shows it ("SW1A 1AA" → "1AA"), '' when the example has no space */
function inwardExample(postal: PostalShape | null | undefined): string {
  const example = clean(postal?.example).toUpperCase()
  const space = example.lastIndexOf(' ')
  return space > 0 ? normalisePostcode(example.slice(space + 1)) : ''
}

/**
 * T-226: the outward code of a (normalised) postcode: "ME169AH" → "ME16", "K1A0B1" → "K1A", "1234AB" →
 * "1234". The inward part is cut off only when the code ends in one shaped like the country's example's
 * ("9AH" like "1AA"), so a code typed without it ("ME16") is its own outward code.
 */
export function outwardOf(code: string, postal: PostalShape | null | undefined): string {
  const inward = inwardExample(postal)
  if (!inward || code.length <= inward.length) return code
  return shapeOf(code.slice(-inward.length)) === shapeOf(inward) ? code.slice(0, -inward.length) : code
}

/**
 * The customer's code as outward and inward parts. By the country's shape first; else by the space
 * the customer typed; else unknown (`split` false: the whole code is read as one).
 */
function splitCode(postcode: unknown, postal: PostalShape | null | undefined): { outward: string; inward: string; split: boolean } {
  const code = normalisePostcode(postcode)
  const outward = outwardOf(code, postal)
  if (outward !== code) return { outward, inward: code.slice(outward.length), split: true }
  const typed = clean(postcode).toUpperCase().replace(/\s+/g, ' ')
  const space = typed.lastIndexOf(' ')
  if (inwardExample(postal) && space > 0) {
    return { outward: normalisePostcode(typed.slice(0, space)), inward: normalisePostcode(typed.slice(space + 1)), split: true }
  }
  return { outward: code, inward: '', split: false }
}

/**
 * T-226: does one entry of a business's postcode list cover the customer's postcode? See the head of
 * this file. Pure; the country's shape is the only thing it is told.
 *
 *   an entry with a space ("ME16 9", "1234 AB"), in a country whose codes have one: its first part is
 *     a whole outward code, the rest the start of the inward code
 *   a whole code without its space ("ME169AH"): the same code
 *   anything else ("ME16", "ME", "112", "K1A"): the outward code or the start of one
 */
export function postcodeCovers(entry: unknown, postcode: unknown, postal: PostalShape | null | undefined): boolean {
  const e = normalisePostcode(entry)
  const code = normalisePostcode(postcode)
  if (!e || !code.startsWith(e)) return false
  const { outward, inward, split } = splitCode(postcode, postal)
  const written = clean(entry).toUpperCase().replace(/\s+/g, ' ')
  const space = written.lastIndexOf(' ')
  if (inwardExample(postal) && space > 0) {
    // a code we could not split: it starts with the entry, which is all we can tell (never refused on a guess)
    if (!split) return true
    return normalisePostcode(written.slice(0, space)) === outward && inward.startsWith(normalisePostcode(written.slice(space + 1)))
  }
  const entryOutward = outwardOf(e, postal)
  if (entryOutward !== e) return entryOutward === outward
  if (!outward.startsWith(e)) return false
  if (e.length === outward.length) return true
  // digits only: a number read from the left, so any start of it is an area of its own
  if (/^\d+$/.test(outward)) return true
  // letters and digits mixed: the entry may not cut a run of digits or of letters in two
  const isDigit = (ch: string) => ch >= '0' && ch <= '9'
  return isDigit(e.charAt(e.length - 1)) !== isDigit(outward.charAt(e.length))
}

/** T-226: distance on the earth's surface (haversine), in the unit asked for */
export function distanceBetween(a: GeoPoint, b: GeoPoint, unit: DistanceUnit): number {
  const rad = (deg: number) => (deg * Math.PI) / 180
  const dLat = rad(b.lat - a.lat)
  const dLng = rad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  const km = 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)))
  return unit === 'mi' ? km / 1.609344 : km
}

const isPoint = (p: GeoPoint | null | undefined): p is GeoPoint =>
  !!p && Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180

/** T-226: has the business set a distance? (a radius above nought, whether or not its base was found on a map) */
export function distanceIsSet(distance: ServiceAreaDistance | null | undefined): distance is ServiceAreaDistance {
  return !!distance && Number.isFinite(distance.radius) && distance.radius > 0 && (distance.unit === 'mi' || distance.unit === 'km')
}

/** T-226: inside the radius, outside it, or not checked (no base on the map, or no customer point) */
export function distanceVerdict(distance: ServiceAreaDistance | null | undefined, point: GeoPoint | null | undefined): ServiceAreaVerdict {
  if (!distanceIsSet(distance) || !isPoint(distance.base) || !isPoint(point)) return 'not_checked'
  return distanceBetween(distance.base, point, distance.unit) <= distance.radius ? 'inside' : 'outside'
}

/** T-226: the tenant columns the distance part is read from (migration 65) */
export const SERVICE_AREA_DISTANCE_COLUMNS = 'service_area_base, service_area_base_lat, service_area_base_lng, service_area_radius, service_area_radius_unit'

export interface ServiceAreaDistanceRow {
  service_area_base?: string | null
  service_area_base_lat?: number | string | null
  service_area_base_lng?: number | string | null
  service_area_radius?: number | string | null
  service_area_radius_unit?: string | null
}

/** T-226: a tenant row's distance part, null when none is set */
export function distanceOfTenant(row: ServiceAreaDistanceRow | null | undefined): ServiceAreaDistance | null {
  if (!row) return null
  const num = (value: unknown): number | null => (value === null || value === undefined || value === '' ? null : Number(value))
  const radius = num(row.service_area_radius)
  const unit = row.service_area_radius_unit === 'km' ? 'km' : row.service_area_radius_unit === 'mi' ? 'mi' : null
  if (radius === null || !unit) return null
  const lat = num(row.service_area_base_lat)
  const lng = num(row.service_area_base_lng)
  const base = lat !== null && lng !== null ? { lat, lng } : null
  const distance: ServiceAreaDistance = { radius, unit, base: isPoint(base) ? base : null }
  return distanceIsSet(distance) ? distance : null
}

/** T-226: has the business set any area at all (a list, a distance, or both)? */
export function serviceAreaIsSet(input: { mode: string | null | undefined; distance?: ServiceAreaDistance | null }): boolean {
  return input.mode === 'postcode_allowlist' || input.mode === 'county_state' || distanceIsSet(input.distance)
}

/**
 * The verdict for the whole area: the list (postcodes or counties/states) and the distance. Inside
 * either is inside; outside only when every part that is set says outside.
 */
export function serviceAreaVerdict(input: ServiceAreaInput): ServiceAreaVerdict {
  const list = listVerdict(input)
  if (!distanceIsSet(input.distance)) return list
  const distance = distanceVerdict(input.distance, input.point)
  if (input.mode !== 'postcode_allowlist' && input.mode !== 'county_state') return distance
  if (list === 'inside' || distance === 'inside') return 'inside'
  return list === 'outside' && distance === 'outside' ? 'outside' : 'not_checked'
}

/** The postcode or county/state list's own verdict (as before T-226, with T-226's postcode shapes) */
function listVerdict(input: ServiceAreaInput): ServiceAreaVerdict {
  const postcode = clean(input.postcode)
  const values = (input.values ?? []).map(clean).filter(Boolean)

  if (input.mode === 'postcode_allowlist') {
    if (!postcode) return 'not_checked'
    if (input.postal) return values.some((entry) => postcodeCovers(entry, postcode, input.postal)) ? 'inside' : 'outside'
    const code = postcode.toUpperCase()
    return values.some((prefix) => code.startsWith(prefix.toUpperCase())) ? 'inside' : 'outside'
  }
  if (input.mode !== 'county_state') return 'not_checked'

  const entries = values.map((value) => readAreaEntry(value, input.areas)).filter((e): e is NonNullable<typeof e> => e !== null)
  if (entries.length === 0) return 'not_checked'
  const address = clean(input.address)
  if (address && entries.some((entry) => addressNames(address, entry, input.areas))) return 'inside'

  const area = areaOfPostalCode(postcode, input.areas)
  if (!area) return 'not_checked'
  if (entries.some((entry) => entry.area === area)) return 'inside'
  // Outside only when every entry says which state it is in, and none is this one
  return entries.every((entry) => entry.area !== null) ? 'outside' : 'not_checked'
}

/** May this request go ahead? Everything but a certain "outside". */
export function withinServiceArea(input: ServiceAreaInput): boolean {
  return serviceAreaVerdict(input) !== 'outside'
}

/** The code the form's server answers with when a request is certainly outside the area (lib/quote-intake.ts) */
export const OUTSIDE_SERVICE_AREA_CODE = 'OUTSIDE_SERVICE_AREA'

/** "ZIP code" stays "ZIP code"; "Postcode" reads "postcode" inside a sentence */
function inSentence(label: string): string {
  const text = clean(label) || 'postcode'
  return /^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text
}

/**
 * T-204: what the customer reads, beside the ZIP or postcode field, when the
 * business does not cover the place they gave. The form goes straight back to
 * that field with everything else they entered still there, so the line says
 * what to do next and never suggests starting again.
 */
export function outsideAreaLine(input: { businessName?: string | null; postalCodeLabel?: string | null; postcode?: string | null }): string {
  const business = clean(input.businessName) || 'This business'
  const label = inSentence(input.postalCodeLabel ?? '')
  const place = clean(input.postcode)
  return `${business} doesn’t cover ${place || `that ${label}`}. If the ${label} isn’t right, change it and send again. Everything else you entered is still here.`
}

/** The same, said in the chat form: there is no field to go back to, so the customer types the right one */
export function outsideAreaChatLine(input: { businessName?: string | null; postalCodeLabel?: string | null }): string {
  const business = clean(input.businessName) || 'This business'
  const label = inSentence(input.postalCodeLabel ?? '')
  return `Sorry, ${business} doesn’t cover that ${label}. If it isn’t right, tell me the correct one and I’ll send your request again. Everything else you told me is kept.`
}

/** T-226: "25 miles", "1 mile", "40 kilometres": a distance as it is said */
export function distanceWords(radius: number, unit: DistanceUnit): string {
  const figure = Number.isInteger(radius) ? String(radius) : String(Math.round(radius * 10) / 10)
  const one = radius === 1
  return `${figure} ${unit === 'mi' ? (one ? 'mile' : 'miles') : one ? 'kilometre' : 'kilometres'}`
}

/**
 * T-226: what Murph says about where the business works when it has set no postcode or county/state
 * list: where it is based (and how far it goes, when it set a distance), and that the team will confirm
 * anything further out. It never names a country, and never says a place is or is not covered.
 *
 *   basedIn  the town the business gave (Settings, "Where you're based"), else its base address
 *   distance the radius it set, when it set one
 */
export function serviceAreaSentence(input: { basedIn?: string | null; distance?: Pick<ServiceAreaDistance, 'radius' | 'unit'> | null }): string {
  const place = clean(input.basedIn)
  const distance = input.distance && Number.isFinite(input.distance.radius) && input.distance.radius > 0 ? input.distance : null
  if (place && distance) return `We work within about ${distanceWords(distance.radius, distance.unit)} of ${place}. The team will confirm anything further out.`
  if (place) return `We're based in ${place}. The team will confirm anything further out.`
  if (distance) return `We work within about ${distanceWords(distance.radius, distance.unit)} of our base. The team will confirm anything further out.`
  return 'The team will confirm whether we cover the place.'
}
