/**
 * T-226: a postcode → the point at its centre, from two free, keyless open services (the owner's
 * choice, 2 Dec 2026). ONLY the postcode goes to them: never an address, a name or anything else.
 *
 *   United Kingdom      postcodes.io      api.postcodes.io/postcodes/<full>, else /outcodes/<outward>
 *   the countries below Zippopotam.us     api.zippopotam.us/<cc>/<code>, in the code shape it expects
 *
 * Answers are kept in memory on this server (a small LRU), a code that is not known too, so a repeat
 * postcode costs nothing. A failure or a timeout is not kept. Never throws. Server only.
 */
import type { GeoPoint } from '@qolumns/shared'
import { normalisePostcode, outwardOf } from '@qolumns/shared'
import { postalOf } from '@qolumns/shared/src/countries'

const POSTCODES_IO = 'https://api.postcodes.io'
const ZIPPOPOTAM = 'https://api.zippopotam.us'

/**
 * Zippopotam.us's countries and the example of the code it takes for each, as its own page lists
 * them (zippopotam.us, "Countries Supported", read 2 Dec 2026). The example sets the shape we send:
 * its length, its separator, a letter prefix ("L-1009"). GB goes to postcodes.io instead; Sri Lanka
 * is left out (its page gives no example).
 */
const ZIPPOPOTAM_EXAMPLES: Readonly<Record<string, string>> = {
  AD: 'AD100', AR: '1601', AS: '96799', AT: '1010', AU: '0200', BD: '1000', BE: '1000', BG: '1000', BR: '01000-000',
  CA: 'A0A', CH: '1000', CZ: '100 00', DE: '01067', DK: '0800', DO: '10101', ES: '01001', FI: '00002', FO: '100',
  FR: '01000', GF: '97300', GG: 'GY1', GL: '2412', GP: '97100', GT: '01001', GU: '96910', GY: '97312', HR: '10000',
  HU: '1011', IM: 'IM1', IN: '110001', IS: '101', IT: '00010', JE: 'JE1', JP: '100-0001', LI: '9485', LT: '00001',
  LU: 'L-1009', MC: '98000', MD: 'MD-2000', MH: '96960', MK: '1000', MP: '96950', MQ: '97200', MX: '01000',
  MY: '01000', NL: '1000', NO: '0001', NZ: '0110', PH: '0400', PK: '10010', PL: '00-001', PM: '97500', PR: '00601',
  PT: '1000-001', RE: '97400', RU: '101000', SE: '10005', SI: '1000', SJ: '8099', SK: '010 01', SM: '47890',
  TH: '10100', TR: '01000', US: '00210', VA: '00120', VI: '00801', YT: '97600', ZA: '0002',
}

/** Can a postcode in this country be found on a map? */
export function postcodeLookupCovers(country: string): boolean {
  return country === 'GB' || country in ZIPPOPOTAM_EXAMPLES
}

/**
 * The code as Zippopotam.us takes it for this country, from what was typed; null when it cannot be
 * put in that shape. "1234 AB" (NL) → "1234"; "K1A 0B1" (CA) → "K1A"; "11201-1234" (US) → "11201";
 * "4750" (LU) → "L-4750"; "10000" (CZ) → "100 00"; "C1070AAM" (AR) → "1070".
 */
export function zippopotamCode(country: string, postcode: string): string | null {
  const example = ZIPPOPOTAM_EXAMPLES[country]
  if (!example) return null
  const prefix = /^([A-Z]+)-/.exec(example)?.[1] ?? ''
  const body = prefix ? example.slice(prefix.length + 1) : example
  const template = normalisePostcode(body)
  let code = normalisePostcode(postcode)
  if (prefix && code.startsWith(prefix)) code = code.slice(prefix.length)
  let core: string
  if (/^\d+$/.test(template)) {
    // a number: the first run of digits long enough, cut to the example's length
    const run = code.match(/\d+/g)?.find((digits) => digits.length >= template.length)
    if (!run) return null
    core = run.slice(0, template.length)
  } else {
    // letters and digits (Canada's first three, the islands' outward codes): the outward code
    core = outwardOf(code, postalOf(country))
    if (core.length < 2 || core.length > template.length + 1) return null
  }
  // put the example's separator back where it has one ("100 00", "01000-000")
  const gap = /[ -]/.exec(body)
  const shaped = gap && /^\d+$/.test(template) ? `${core.slice(0, gap.index)}${gap[0]}${core.slice(gap.index)}` : core
  return prefix ? `${prefix}-${shaped}` : shaped
}

/** A small LRU: the most recent answers, a code that is not known included */
const KEEP = 1000
const kept = new Map<string, GeoPoint | null>()

function remember(key: string, point: GeoPoint | null): GeoPoint | null {
  kept.delete(key)
  kept.set(key, point)
  if (kept.size > KEEP) kept.delete(kept.keys().next().value as string)
  return point
}

function recall(key: string): GeoPoint | null | undefined {
  if (!kept.has(key)) return undefined
  const point = kept.get(key) ?? null
  kept.delete(key)
  kept.set(key, point)
  return point
}

/** For tests */
export function forgetPostcodes(): void {
  kept.clear()
}

const pointOf = (lat: unknown, lng: unknown): GeoPoint | null => {
  const point = { lat: Number(lat), lng: Number(lng) }
  return lat !== null && lat !== undefined && lng !== null && lng !== undefined && Number.isFinite(point.lat) && Number.isFinite(point.lng) ? point : null
}

/** One GET: the point it gives, null for "not known" (kept), undefined for a failure (not kept) */
async function ask(url: string, signal: AbortSignal, read: (body: unknown) => GeoPoint | null): Promise<GeoPoint | null | undefined> {
  const cached = recall(url)
  if (cached !== undefined) return cached
  try {
    const response = await fetch(url, { signal, headers: { Accept: 'application/json' }, cache: 'no-store' })
    if (response.status === 404) return remember(url, null)
    if (!response.ok) return undefined
    return remember(url, read(await response.json()))
  } catch {
    return undefined
  }
}

const fromPostcodesIo = (body: unknown) => {
  const result = (body as { result?: { latitude?: unknown; longitude?: unknown } | null } | null)?.result
  return result ? pointOf(result.latitude, result.longitude) : null
}

const fromZippopotam = (body: unknown) => {
  const place = (body as { places?: Array<{ latitude?: unknown; longitude?: unknown }> } | null)?.places?.[0]
  return place ? pointOf(place.latitude, place.longitude) : null
}

/** The centre of a postcode, or null (not known, not covered, failed, too slow) */
export async function postcodePoint(postcode: string, country: string, signal: AbortSignal): Promise<GeoPoint | null> {
  const code = normalisePostcode(postcode)
  if (!code || code.length > 12) return null
  if (country === 'GB') {
    const outward = outwardOf(code, postalOf('GB'))
    if (outward !== code) {
      const whole = await ask(`${POSTCODES_IO}/postcodes/${encodeURIComponent(code)}`, signal, fromPostcodesIo)
      if (whole) return whole
      if (whole === undefined) return null
    }
    // a code given without its last part, or a whole one the service does not know (a new or retired one): its district
    return (await ask(`${POSTCODES_IO}/outcodes/${encodeURIComponent(outward)}`, signal, fromPostcodesIo)) ?? null
  }
  const shaped = zippopotamCode(country, code)
  if (!shaped) return null
  return (await ask(`${ZIPPOPOTAM}/${country.toLowerCase()}/${encodeURIComponent(shaped)}`, signal, fromZippopotam)) ?? null
}
