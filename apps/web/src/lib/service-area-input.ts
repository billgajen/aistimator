/**
 * T-201: the service-area box in Settings, to and from the saved list. Pure.
 *
 * Postal codes are separated by commas or new lines. A "County/State" entry
 * can hold a comma of its own ("Harris County, TX": the county, then its
 * state), so those are one to a line (a semicolon also separates two).
 */
export function parseAreaInput(text: string, mode: string): string[] {
  const separator = mode === 'county_state' ? /[;\n]/ : /[,\n]/
  return text
    .split(separator)
    .map((value) => value.replace(/\s+/g, ' ').trim().replace(/,$/, '').trim())
    .filter((value) => value.length > 0)
}

export function formatAreaInput(values: readonly string[] | null | undefined, mode: string): string {
  return (values ?? []).join(mode === 'county_state' ? '\n' : ', ')
}

/** The line under the box */
export function areaInputHint(mode: string): string {
  return mode === 'county_state'
    ? 'Put each on its own line. Write a county with its state, like "Harris County, TX". A ZIP code tells us the state, not the county: a request from another state is turned away, and one we cannot place is let through.'
    : 'Separate multiple values with commas or put each on a new line'
}

/** T-226: what the service-area route accepts */
export const MAX_AREA_ENTRIES = 500
export const MAX_AREA_ENTRY = 100
/** The base is a postcode (T-226: distance works from postcode centres) */
export const MAX_AREA_BASE = 20
export const MAX_AREA_RADIUS = 1000

/** The list as it is kept: postal codes in capitals; a state or county as written (T-201) */
export function cleanAreaValues(values: unknown, mode: string): string[] | null {
  if (!Array.isArray(values) || values.length > MAX_AREA_ENTRIES) return null
  const kept: string[] = []
  for (const value of values) {
    if (typeof value !== 'string') return null
    const text = value.replace(/\s+/g, ' ').trim()
    if (!text) continue
    if (text.length > MAX_AREA_ENTRY) return null
    kept.push(mode === 'county_state' ? text : text.toUpperCase())
  }
  return kept
}

/** `{ base, radius }` → the two kept values (the base postcode in capitals), or a sentence saying what is wrong */
export function readDistance(value: unknown, postcodeNoun = 'postcode'): { base: string; radius: number } | null | string {
  if (value === null || value === undefined) return null
  if (typeof value !== 'object') return 'The distance could not be read'
  const { base, radius } = value as { base?: unknown; radius?: unknown }
  const text = typeof base === 'string' ? base.replace(/\s+/g, ' ').trim().toUpperCase() : ''
  if (!text) return `Enter the ${postcodeNoun} the distance is measured from`
  if (text.length > MAX_AREA_BASE) return `That ${postcodeNoun} is too long`
  const figure = typeof radius === 'string' ? Number(radius) : radius
  if (typeof figure !== 'number' || !Number.isFinite(figure) || figure < 1 || figure > MAX_AREA_RADIUS) return `Enter a distance between 1 and ${MAX_AREA_RADIUS}`
  return { base: text, radius: Math.round(figure * 10) / 10 }
}

/**
 * T-226: the example under the postcode box, from the country's own example: "SW1A, SW1A 1AA" (an
 * outward code, then a whole one), "902, 90210" (the start of one, then a whole one).
 */
export function postcodeListExample(example: string | null | undefined): string {
  const whole = (example ?? '').trim()
  if (!whole) return ''
  const space = whole.indexOf(' ')
  const part = space > 0 ? whole.slice(0, space) : whole.slice(0, Math.min(3, whole.length - 1))
  return part && part !== whole ? `${part}, ${whole}` : whole
}

/** T-226: the line under the postcode box, in the country's word for it ("postcode", "ZIP code") */
export function postcodeListHint(noun: string): string {
  const word = noun.trim() || 'postal code'
  return `Separate them with commas or put each on a new line. The first part of a ${word} covers every ${word} in that area.`
}

/** T-226: "miles" or "km", beside the distance box */
export const unitWord = (unit: 'mi' | 'km'): string => (unit === 'mi' ? 'miles' : 'km')
