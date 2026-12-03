/**
 * T-226 (part C): the service area in every country. Postcodes by each country's shape, a distance
 * from the business's base, inside either counts as inside, and the verdicts businesses had before.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import {
  distanceBetween,
  distanceOfTenant,
  distanceVerdict,
  getRegion,
  normalisePostcode,
  outwardOf,
  postcodeCovers,
  serviceAreaIsSet,
  serviceAreaSentence,
  serviceAreaVerdict,
  type ServiceAreaDistance,
} from '@qolumns/shared'
import { countryOptions, postalOf } from '@qolumns/shared/src/countries'
import { cleanAreaValues, postcodeListExample, postcodeListHint, readDistance } from '@/lib/service-area-input'
import { CUSTOMER_LOOKUP_MS, customerPointFor, distanceCheckable, lookUpPlace, placeLookup, type PlaceLookup } from '@/lib/place-lookup'
import { forgetPostcodes, postcodeLookupCovers, postcodePoint, zippopotamCode } from '@/lib/postcode-lookup'
import { OUTBOUND_HOSTS, SUB_PROCESSORS, outboundHostFamily } from '@/lib/legal/sub-processors'

const read = (path: string) => readFileSync(join(__dirname, '../../../..', path), 'utf8')
const GB = postalOf('GB')
const US = postalOf('US')
const covers = (country: string, entry: string, code: string) => postcodeCovers(entry, code, postalOf(country))
const list = (country: string, values: string[], postcode: string) => serviceAreaVerdict({ mode: 'postcode_allowlist', values, postcode, postal: postalOf(country) })

describe('T-226: postcodes by the country', () => {
  it('normalises case, spaces and hyphens', () => {
    expect(normalisePostcode('  me16  9ah ')).toBe('ME169AH')
    expect(normalisePostcode('11201-1234')).toBe('112011234')
    expect(normalisePostcode(null)).toBe('')
  })

  it('finds the outward code from the country example, and only when a whole inward code is there', () => {
    expect(outwardOf('ME169AH', GB)).toBe('ME16')
    expect(outwardOf('ME16AB', GB)).toBe('ME1')
    expect(outwardOf('ME16', GB)).toBe('ME16')
    expect(outwardOf('K1A0B1', postalOf('CA'))).toBe('K1A')
    expect(outwardOf('1234AB', postalOf('NL'))).toBe('1234')
    expect(outwardOf('1234', postalOf('NL'))).toBe('1234')
    expect(outwardOf('11201', US)).toBe('11201')
  })

  it('UK: an outward code covers its own district only ("ME1" is not "ME16")', () => {
    expect(covers('GB', 'ME16', 'ME16 9AH')).toBe(true)
    expect(covers('GB', 'ME1', 'ME16 9AH')).toBe(false)
    expect(covers('GB', 'ME1', 'ME1 6AB')).toBe(true)
    expect(covers('GB', 'ME1', 'me16ab')).toBe(true)
    expect(covers('GB', 'ME16', 'ME1 6AB')).toBe(false)
    // a sector, and a whole postcode however it is spaced
    expect(covers('GB', 'ME16 9', 'ME16 9AH')).toBe(true)
    expect(covers('GB', 'ME16 9', 'ME16 8AA')).toBe(false)
    expect(covers('GB', 'me169ah', 'ME16 9AH')).toBe(true)
    // an area (letters) covers its districts, but "E" is not "EC" and "S" is not "SW"
    expect(covers('GB', 'ME', 'ME16 9AH')).toBe(true)
    expect(covers('GB', 'E', 'EC1Y 8SY')).toBe(false)
    expect(covers('GB', 'E', 'E1 6AN')).toBe(true)
    expect(covers('GB', 'S', 'SW1A 1AA')).toBe(false)
    // London's split districts: "EC1" covers EC1Y, "W1" covers W1A
    expect(covers('GB', 'EC1', 'EC1Y 8SY')).toBe(true)
    expect(covers('GB', 'W1', 'W1A 1AA')).toBe(true)
    expect(covers('GB', 'SW1A', 'SW1A 1AA')).toBe(true)
    // the customer gave only an outward code
    expect(covers('GB', 'ME16', 'ME16')).toBe(true)
    expect(covers('GB', 'ME1', 'ME16')).toBe(false)
  })

  it('UK: an entry with a space is an outward code and the start of an inward one', () => {
    expect(covers('GB', 'ME1 6', 'ME1 6AB')).toBe(true)
    expect(covers('GB', 'ME1 6', 'ME16 9AH')).toBe(false)
    expect(covers('GB', 'ME16 9AH', 'ME16')).toBe(false)
    expect(covers('GB', 'ME169AH', 'ME16 9AH')).toBe(true)
    // an Eircode's inward part has no one shape: the space the customer typed is used
    expect(covers('IE', 'D02', 'D02 X285')).toBe(true)
    expect(covers('IE', 'D02 X2', 'D02 X285')).toBe(true)
    expect(covers('IE', 'D02 X285', 'd02x285')).toBe(true)
  })

  it('US: a ZIP code, a ZIP+4 and the start of one', () => {
    expect(covers('US', '112', '11201')).toBe(true)
    expect(covers('US', '11201', '11201-1234')).toBe(true)
    expect(covers('US', '112', '11201 1234')).toBe(true)
    expect(covers('US', '11201-1234', '112011234')).toBe(true)
    expect(covers('US', '112', '90210')).toBe(false)
    expect(covers('US', '11201', '1120')).toBe(false)
  })

  it('Canada: the first three characters (FSA)', () => {
    expect(covers('CA', 'K1A', 'K1A 0B1')).toBe(true)
    expect(covers('CA', 'k1a', 'k1a0b1')).toBe(true)
    expect(covers('CA', 'K1A', 'K1B 0B1')).toBe(false)
    expect(covers('CA', 'K1A 0B1', 'K1A0B1')).toBe(true)
  })

  it('Europe: plain numbers, a prefix of digits covers the codes that start with it', () => {
    expect(covers('NL', '12', '1234 AB')).toBe(true)
    expect(covers('NL', '1234', '1234ab')).toBe(true)
    expect(covers('NL', '1234 AB', '1234AB')).toBe(true)
    expect(covers('NL', '1235', '1234 AB')).toBe(false)
    expect(covers('DE', '10', '10115')).toBe(true)
    expect(covers('DE', '101', '10247')).toBe(false)
    expect(covers('FR', '75', '75 001')).toBe(true)
    expect(covers('FR', '75', '69001')).toBe(false)
    expect(covers('BE', '10', '1000')).toBe(true)
    expect(covers('ES', '280', '28013')).toBe(true)
    expect(covers('IE', 'D02', 'D02 X285')).toBe(true)
    expect(covers('IE', 'D0', 'D02 X285')).toBe(false)
  })

  it('works for a country with no postcode data, by plain starts-with on the cleaned code', () => {
    expect(covers('JM', 'KN', 'KN 5')).toBe(true)
    expect(covers('JM', '', 'anything')).toBe(false)
  })

  it('uses the country data, and names no country, place or code in the rule', () => {
    // the code itself (the comments explain with examples)
    const rule = read('packages/shared/src/service-area.ts').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    for (const word of ['ME16', 'SW1A', 'K1A', "'GB'", "'US'", "'CA'", "'NL'", 'United Kingdom', 'Canada']) expect(rule.includes(word), word).toBe(false)
  })
})

/** The rule as it was before T-226, for the comparison below */
const before = (values: string[], postcode: string): string => {
  const code = postcode.trim().toUpperCase()
  if (!code) return 'not_checked'
  return values.some((prefix) => code.startsWith(prefix.trim().toUpperCase())) ? 'inside' : 'outside'
}

describe('T-226: the lists businesses saved before give the verdicts they gave', () => {
  const usLists = [['112'], ['11201', '11215'], ['902', '100'], ['90210'], ['630', '631', '77002']]
  const usCodes = ['11201', '11215', '11301', '90210', '90211', '10001', '63011', '77002', '77003', '11201-1234', '1120', 'abc', '']
  const gbLists = [['ME16'], ['SW1A', 'W1A', 'EC1Y'], ['ME16 9AH'], ['ME', 'TN'], ['BR1', 'BR2'], ['EC1A 1BB', 'SE1']]
  const gbCodes = ['ME16 9AH', 'ME16 0AA', 'ME1 6AB', 'SW1A 1AA', 'W1A 1AA', 'EC1Y 8SY', 'TN1 1AA', 'BR1 1AA', 'BR2 9AA', 'SE1 7PB', 'EC1A 1BB', 'N1 9GU', 'me16 9ah', 'ME16', '']

  it('US: every list and code the same as before', () => {
    for (const values of usLists) for (const code of usCodes) expect(list('US', values, code), `${values} ${code}`).toBe(before(values, code))
  })

  it('UK: every list and code the same as before', () => {
    for (const values of gbLists) for (const code of gbCodes) expect(list('GB', values, code), `${values} ${code}`).toBe(before(values, code))
  })

  it('the only changes are the ones the ticket asks for: an entry that cut a district in two, and spacing', () => {
    // before: "ME1" let "ME16 9AH" through, "E" let "EC1Y" through; now they do not
    expect(before(['ME1'], 'ME16 9AH')).toBe('inside')
    expect(list('GB', ['ME1'], 'ME16 9AH')).toBe('outside')
    expect(before(['E'], 'EC1Y 8SY')).toBe('inside')
    expect(list('GB', ['E'], 'EC1Y 8SY')).toBe('outside')
    // before: a code typed without its space missed a whole-postcode entry; now it is found
    expect(before(['ME16 9AH'], 'ME169AH')).toBe('outside')
    expect(list('GB', ['ME16 9AH'], 'ME169AH')).toBe('inside')
  })

  it('a caller that does not give the country shape gets exactly the rule as before', () => {
    expect(serviceAreaVerdict({ mode: 'postcode_allowlist', values: ['ME1'], postcode: 'ME16 9AH' })).toBe('inside')
    expect(serviceAreaVerdict({ mode: 'postcode_allowlist', values: ['112'], postcode: '' })).toBe('not_checked')
  })

  it('counties and states work exactly as in T-201', () => {
    const areas = getRegion('US').areas
    expect(serviceAreaVerdict({ mode: 'county_state', values: ['Texas'], postcode: '90210', areas })).toBe('outside')
    expect(serviceAreaVerdict({ mode: 'county_state', values: ['Texas'], postcode: '77002', areas })).toBe('inside')
    expect(serviceAreaVerdict({ mode: 'county_state', values: ['Harris County'], postcode: '90210', areas })).toBe('not_checked')
    expect(serviceAreaVerdict({ mode: 'county_state', values: ['Texas'], postcode: '90210', areas, postal: US })).toBe('outside')
  })
})

describe('T-226: distance from the base', () => {
  const london = { lat: 51.5074, lng: -0.1278 }
  const maidstone = { lat: 51.2704, lng: 0.5227 }
  const within = (radius: number, unit: 'mi' | 'km', base: typeof london | null = london): ServiceAreaDistance => ({ radius, unit, base })

  it('measures in the unit asked for', () => {
    const km = distanceBetween(london, maidstone, 'km')
    expect(km).toBeGreaterThan(50)
    expect(km).toBeLessThan(55)
    expect(distanceBetween(london, maidstone, 'mi')).toBeCloseTo(km / 1.609344, 6)
    expect(distanceBetween(london, london, 'km')).toBe(0)
  })

  it('inside, outside, or not checked without a base or a customer point', () => {
    expect(distanceVerdict(within(40, 'mi'), maidstone)).toBe('inside')
    expect(distanceVerdict(within(20, 'mi'), maidstone)).toBe('outside')
    expect(distanceVerdict(within(60, 'km'), maidstone)).toBe('inside')
    expect(distanceVerdict(within(40, 'km'), maidstone)).toBe('outside')
    expect(distanceVerdict(within(40, 'mi', null), maidstone)).toBe('not_checked')
    expect(distanceVerdict(within(40, 'mi'), null)).toBe('not_checked')
    expect(distanceVerdict(null, maidstone)).toBe('not_checked')
  })

  it('inside either the list or the distance is inside; outside only when both say so', () => {
    const base = { mode: 'postcode_allowlist', values: ['ME16'], postal: GB }
    // list outside, distance inside
    expect(serviceAreaVerdict({ ...base, postcode: 'TN1 1AA', distance: within(40, 'mi'), point: maidstone })).toBe('inside')
    // list inside, distance outside
    expect(serviceAreaVerdict({ ...base, postcode: 'ME16 9AH', distance: within(20, 'mi'), point: maidstone })).toBe('inside')
    // both outside
    expect(serviceAreaVerdict({ ...base, postcode: 'TN1 1AA', distance: within(20, 'mi'), point: maidstone })).toBe('outside')
    // list outside, the place could not be found: never refused on a guess
    expect(serviceAreaVerdict({ ...base, postcode: 'TN1 1AA', distance: within(20, 'mi'), point: null })).toBe('not_checked')
    expect(serviceAreaVerdict({ ...base, postcode: 'TN1 1AA', distance: within(20, 'mi', null), point: maidstone })).toBe('not_checked')
    // no distance set: the list alone, as before
    expect(serviceAreaVerdict({ ...base, postcode: 'TN1 1AA', distance: null })).toBe('outside')
  })

  it('a distance on its own', () => {
    expect(serviceAreaVerdict({ mode: 'none', values: [], distance: within(40, 'mi'), point: maidstone })).toBe('inside')
    expect(serviceAreaVerdict({ mode: 'none', values: [], distance: within(20, 'mi'), point: maidstone })).toBe('outside')
    expect(serviceAreaVerdict({ mode: 'none', values: [], distance: within(20, 'mi'), point: null })).toBe('not_checked')
    expect(serviceAreaVerdict({ mode: 'none', values: [], postcode: 'TN1 1AA' })).toBe('not_checked')
  })

  it('reads the tenant columns, and says whether any area is set', () => {
    expect(distanceOfTenant({ service_area_radius: '25', service_area_radius_unit: 'mi', service_area_base_lat: 51.5, service_area_base_lng: -0.1 })).toEqual({ radius: 25, unit: 'mi', base: { lat: 51.5, lng: -0.1 } })
    expect(distanceOfTenant({ service_area_radius: 25, service_area_radius_unit: 'km', service_area_base_lat: null, service_area_base_lng: null })).toEqual({ radius: 25, unit: 'km', base: null })
    expect(distanceOfTenant({ service_area_radius: null, service_area_radius_unit: null })).toBeNull()
    expect(distanceOfTenant({ service_area_radius: 25, service_area_radius_unit: 'leagues' })).toBeNull()
    expect(distanceOfTenant({ service_area_radius: 0, service_area_radius_unit: 'mi' })).toBeNull()
    expect(distanceOfTenant({ service_area_radius: 5, service_area_radius_unit: 'mi', service_area_base_lat: 200, service_area_base_lng: 0 })?.base).toBeNull()
    expect(distanceOfTenant(null)).toBeNull()
    expect(serviceAreaIsSet({ mode: 'none' })).toBe(false)
    expect(serviceAreaIsSet({ mode: 'none', distance: within(5, 'km', null) })).toBe(true)
    expect(serviceAreaIsSet({ mode: 'postcode_allowlist' })).toBe(true)
    expect(serviceAreaIsSet({ mode: 'county_state' })).toBe(true)
  })
})

describe('T-226: looking a place up never holds a request up', () => {
  const point = { lat: 1, lng: 2 }
  const found: PlaceLookup = async () => point
  const slow: PlaceLookup = (_t, _c, signal) => new Promise((resolve) => signal.addEventListener('abort', () => resolve(point)))
  const broken: PlaceLookup = async () => {
    throw new Error('down')
  }
  const distance: ServiceAreaDistance = { radius: 10, unit: 'km', base: { lat: 0, lng: 0 } }

  it('no lookup, no text, a failure or a slow answer: null', async () => {
    expect(await lookUpPlace('10 High St', 'GB', 100, null)).toBeNull()
    expect(await lookUpPlace('  ', 'GB', 100, found)).toBeNull()
    expect(await lookUpPlace('10 High St', 'GB', 100, broken)).toBeNull()
    const started = Date.now()
    expect(await lookUpPlace('10 High St', 'GB', 30, slow)).toBeNull()
    expect(Date.now() - started).toBeLessThan(500)
    expect(await lookUpPlace('10 High St', 'GB', 100, found)).toEqual(point)
  })

  it('the customer is looked up only for a business with a distance whose base was found', async () => {
    let asked = 0
    const counting: PlaceLookup = async () => {
      asked++
      return point
    }
    expect(await customerPointFor(null, { postcode: 'ME16 9AH', country: 'GB' }, counting)).toBeNull()
    expect(await customerPointFor({ ...distance, base: null }, { postcode: 'ME16 9AH', country: 'GB' }, counting)).toBeNull()
    expect(asked).toBe(0)
    expect(await customerPointFor(distance, { postcode: 'ME16 9AH', country: 'GB' }, counting)).toEqual(point)
    expect(asked).toBe(1)
    // no postcode: nothing is looked up (an address is never sent)
    expect(await customerPointFor(distance, { postcode: '', country: 'GB' }, counting)).toBeNull()
    expect(asked).toBe(1)
    expect(CUSTOMER_LOOKUP_MS).toBe(1500)
  })

  it('the form starts the lookup beside its other steps and reads it only where the area is checked', () => {
    const intake = read('apps/web/src/lib/quote-intake.ts')
    const started = intake.indexOf('const areaPoint = customerPointFor(')
    const awaited = intake.indexOf('point: await areaPoint')
    expect(started).toBeGreaterThan(0)
    expect(awaited).toBeGreaterThan(intake.indexOf('// 5. Validate service area'))
    expect(started).toBeLessThan(intake.indexOf('const planLimit = await checkPlanLimit('))
    expect(intake).toContain('postal: postalOf(areaCountry)')
  })
})

describe('T-226: what Murph says with no list set', () => {
  it('says where the business is based and that the team confirms anything further out', () => {
    expect(serviceAreaSentence({ basedIn: 'Maidstone' })).toBe("We're based in Maidstone. The team will confirm anything further out.")
    expect(serviceAreaSentence({ basedIn: 'Maidstone', distance: { radius: 25, unit: 'mi' } })).toBe('We work within about 25 miles of Maidstone. The team will confirm anything further out.')
    expect(serviceAreaSentence({ basedIn: 'Utrecht', distance: { radius: 40, unit: 'km' } })).toContain('40 kilometres of Utrecht')
    expect(serviceAreaSentence({ distance: { radius: 1, unit: 'mi' } })).toContain('1 mile of our base')
    expect(serviceAreaSentence({})).toBe('The team will confirm whether we cover the place.')
  })

  it('never names a country', () => {
    const names = countryOptions(['en']).map((c) => c.name)
    for (const input of [{ basedIn: 'Leeds' }, { basedIn: 'Leeds', distance: { radius: 5, unit: 'mi' as const } }, {}, { distance: { radius: 9, unit: 'km' as const } }]) {
      const said = serviceAreaSentence(input)
      for (const name of names) expect(said.includes(name), name).toBe(false)
      expect(said).not.toMatch(/country|abroad/i)
    }
  })
})

describe('T-226: the Settings card and its route', () => {
  it('keeps the list as before and reads the distance', () => {
    expect(cleanAreaValues([' me16 ', 'sw1a  1aa', ''], 'postcode_allowlist')).toEqual(['ME16', 'SW1A 1AA'])
    expect(cleanAreaValues(['Harris County, TX'], 'county_state')).toEqual(['Harris County, TX'])
    expect(cleanAreaValues('ME16', 'postcode_allowlist')).toBeNull()
    expect(cleanAreaValues([3], 'postcode_allowlist')).toBeNull()
    expect(cleanAreaValues(['x'.repeat(101)], 'postcode_allowlist')).toBeNull()
    expect(readDistance(null)).toBeNull()
    expect(readDistance({ base: ' me16  9ah ', radius: '25' })).toEqual({ base: 'ME16 9AH', radius: 25 })
    expect(readDistance({ base: '', radius: 25 }, 'ZIP code')).toBe('Enter the ZIP code the distance is measured from')
    expect(readDistance({ base: 'x'.repeat(21), radius: 25 })).toMatch(/too long/)
    expect(readDistance({ base: '1 High St', radius: 0 })).toMatch(/distance/)
    expect(readDistance({ base: '1 High St', radius: 5000 })).toMatch(/distance/)
    expect(readDistance({ base: '1 High St', radius: 'far' })).toMatch(/distance/)
  })

  it('says it in the country words', () => {
    expect(postcodeListExample(GB.example)).toBe('SW1A, SW1A 1AA')
    expect(postcodeListExample(US.example)).toBe('902, 90210')
    expect(postcodeListExample('')).toBe('')
    expect(postcodeListHint(GB.noun)).toContain('postcode')
    expect(postcodeListHint(US.noun)).toContain('ZIP code')
  })

  it('the card lives in its own component, saved through its own route', () => {
    const page = read('apps/web/src/app/(dashboard)/app/settings/page.tsx')
    expect(page).toContain('<ServiceAreaSettings')
    expect(page).not.toContain('SERVICE_AREA_MODES')
    const card = read('apps/web/src/components/settings/ServiceAreaSettings.tsx')
    expect(card).toContain("apiFetch<Answer>('/api/tenant/service-area'")
    expect(card).not.toMatch(/bg-accent|bg-yellow/)
    const route = read('apps/web/src/app/api/tenant/service-area/route.ts')
    expect(route).toContain('export { routeGET as GET, routePUT as PUT }')
    expect(route).toContain('distanceUnitOf(country)')
    expect(route).toContain('murphAfterSave(auth.tenantId, { settings: true })')
  })

  it('the migration adds the five columns with a way back', () => {
    const sql = read('supabase/migrations/00000000000065_t226.sql')
    const part = sql.slice(sql.indexOf('-- ===== PART C (service area): begin'), sql.indexOf('-- ===== PART C: end'))
    for (const column of ['service_area_base', 'service_area_base_lat', 'service_area_base_lng', 'service_area_radius', 'service_area_radius_unit']) expect(part).toContain(`ADD COLUMN IF NOT EXISTS ${column} `)
    expect(part).toContain('TO GO BACK')
  })
})

describe('T-226: the free postcode lookup (postcodes.io, Zippopotam.us)', () => {
  const calls: string[] = []
  const answer = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response
  const stub = (respond: (url: string) => Response | Promise<Response>) =>
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(url)
      return respond(url)
    }))
  const signal = () => new AbortController().signal
  afterEach(() => {
    vi.unstubAllGlobals()
    forgetPostcodes()
    calls.length = 0
    delete process.env.POSTCODE_LOOKUP
  })

  it('shapes the code the way Zippopotam.us takes it, from its own examples', () => {
    expect(zippopotamCode('NL', '1234 AB')).toBe('1234')
    expect(zippopotamCode('CA', 'k1a 0b1')).toBe('K1A')
    expect(zippopotamCode('US', '11201-1234')).toBe('11201')
    expect(zippopotamCode('US', '112')).toBeNull()
    expect(zippopotamCode('DE', '10115')).toBe('10115')
    expect(zippopotamCode('CZ', '10000')).toBe('100 00')
    expect(zippopotamCode('PL', '00950')).toBe('00-950')
    expect(zippopotamCode('PT', '2725-079')).toBe('2725-079')
    expect(zippopotamCode('LU', '4750')).toBe('L-4750')
    expect(zippopotamCode('LU', 'L-4750')).toBe('L-4750')
    expect(zippopotamCode('AR', 'C1070AAM')).toBe('1070')
    expect(zippopotamCode('IE', 'D02 X285')).toBeNull()
    expect(postcodeLookupCovers('GB')).toBe(true)
    expect(postcodeLookupCovers('NL')).toBe(true)
    expect(postcodeLookupCovers('IE')).toBe(false)
  })

  it('UK: a whole postcode at postcodes.io, else its district; only the postcode is in the request', async () => {
    stub((url) => (url.endsWith('/postcodes/ME169AH') ? answer(200, { status: 200, result: { latitude: 51.27, longitude: 0.49 } }) : answer(404, {})))
    expect(await postcodePoint('me16 9ah', 'GB', signal())).toEqual({ lat: 51.27, lng: 0.49 })
    expect(calls).toEqual(['https://api.postcodes.io/postcodes/ME169AH'])
    stub((url) => (url.endsWith('/outcodes/ME16') ? answer(200, { result: { latitude: 51.28, longitude: 0.48 } }) : answer(404, {})))
    expect(await postcodePoint('ME16', 'GB', signal())).toEqual({ lat: 51.28, lng: 0.48 })
    expect(calls.at(-1)).toBe('https://api.postcodes.io/outcodes/ME16')
    // a whole postcode the service does not know: its district
    calls.length = 0
    expect(await postcodePoint('ME16 0ZZ', 'GB', signal())).toEqual({ lat: 51.28, lng: 0.48 })
    expect(calls).toEqual(['https://api.postcodes.io/postcodes/ME160ZZ'])
  })

  it('elsewhere at Zippopotam.us, in the country’s shape', async () => {
    stub(() => answer(200, { places: [{ latitude: '52.3667', longitude: '4.9' }] }))
    expect(await postcodePoint('1012 AB', 'NL', signal())).toEqual({ lat: 52.3667, lng: 4.9 })
    expect(calls).toEqual(['https://api.zippopotam.us/nl/1012'])
    expect(await postcodePoint('90210', 'US', signal())).toEqual({ lat: 52.3667, lng: 4.9 })
    expect(calls.at(-1)).toBe('https://api.zippopotam.us/us/90210')
    // a country neither covers: nothing is asked
    expect(await postcodePoint('D02 X285', 'IE', signal())).toBeNull()
    expect(calls).toHaveLength(2)
  })

  it('keeps answers (an unknown code too), but not a failure', async () => {
    stub(() => answer(200, { places: [{ latitude: '40.7', longitude: '-74' }] }))
    await postcodePoint('10001', 'US', signal())
    await postcodePoint('10001-1234', 'US', signal())
    expect(calls).toHaveLength(1)
    stub(() => answer(404, {}))
    expect(await postcodePoint('99999', 'US', signal())).toBeNull()
    expect(await postcodePoint('99999', 'US', signal())).toBeNull()
    expect(calls).toHaveLength(2)
    stub(() => answer(500, {}))
    expect(await postcodePoint('60601', 'US', signal())).toBeNull()
    expect(await postcodePoint('60601', 'US', signal())).toBeNull()
    expect(calls).toHaveLength(4)
    stub(() => {
      throw new Error('offline')
    })
    expect(await postcodePoint('60602', 'US', signal())).toBeNull()
  })

  it('a slow service is given up after the limit: not checked, never refused', async () => {
    stub((url) => new Promise<Response>(() => void url))
    const started = Date.now()
    expect(await lookUpPlace('90210', 'US', 40)).toBeNull()
    expect(Date.now() - started).toBeLessThan(500)
    const verdict = serviceAreaVerdict({ mode: 'none', values: [], distance: { radius: 5, unit: 'mi', base: { lat: 34, lng: -118 } }, point: null })
    expect(verdict).toBe('not_checked')
  })

  it('the whole way: a customer inside and outside the radius, measured in the country’s unit', async () => {
    stub((url) => answer(200, { places: [{ latitude: url.endsWith('/90210') ? '34.0901' : '40.7484', longitude: url.endsWith('/90210') ? '-118.4065' : '-73.9967' }] }))
    const base = { lat: 34.0522, lng: -118.2437 } // the business's base, kept when it was saved
    const distance: ServiceAreaDistance = { radius: 25, unit: 'mi', base }
    const near = await customerPointFor(distance, { postcode: '90210', country: 'US' })
    const far = await customerPointFor(distance, { postcode: '10001', country: 'US' })
    expect(serviceAreaVerdict({ mode: 'none', values: [], distance, point: near })).toBe('inside')
    expect(serviceAreaVerdict({ mode: 'none', values: [], distance, point: far })).toBe('outside')
  })

  it('one setting switches it off', () => {
    expect(placeLookup()).not.toBeNull()
    expect(distanceCheckable('NL')).toBe(true)
    expect(distanceCheckable('IE')).toBe(false)
    process.env.POSTCODE_LOOKUP = 'off'
    expect(placeLookup()).toBeNull()
    expect(distanceCheckable('GB')).toBe(false)
    expect(read('apps/web/.env.example')).toMatch(/^# POSTCODE_LOOKUP=off$/m)
  })

  it('both services are on the list of companies that receive data, with what they receive', () => {
    for (const name of ['postcodes.io', 'Zippopotam.us']) {
      const p = SUB_PROCESSORS.find((s) => s.name === name)
      expect(p?.does, name).toBe('a postcode, and nothing else, to work out distance for the service area')
    }
    expect(OUTBOUND_HOSTS[outboundHostFamily('api.postcodes.io')!]).toEqual({ provider: 'postcodes.io' })
    expect(OUTBOUND_HOSTS[outboundHostFamily('api.zippopotam.us')!]).toEqual({ provider: 'Zippopotam.us' })
    // only a postcode is sent: the lookup is never given an address
    expect(read('apps/web/src/lib/quote-intake.ts')).toContain('customerPointFor(areaDistance, { postcode: input.job?.postcodeOrZip, country: areaCountry })')
    expect(read('apps/web/src/lib/place-lookup.ts')).not.toMatch(/address\?:/)
  })
})
