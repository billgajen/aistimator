import { NextResponse } from 'next/server'
import type { ServiceAreaMode } from '@qolumns/shared'
import { SERVICE_AREA_DISTANCE_COLUMNS, distanceOfTenant } from '@qolumns/shared'
import { cleanCountryCode, countryOfMarket, distanceUnitOf, postalOf } from '@qolumns/shared/src/countries'
import { requireTenant } from '@/lib/auth-tenant'
import { murphAfterSave } from '@/lib/assistant/after-save'
import { BASE_LOOKUP_MS, distanceCheckable, lookUpPlace } from '@/lib/place-lookup'
import { MAX_AREA_ENTRIES, MAX_AREA_ENTRY, cleanAreaValues, readDistance } from '@/lib/service-area-input'
import { jsonRoute } from '@/lib/api-route'

/**
 * GET /api/tenant/service-area
 * PUT /api/tenant/service-area  { mode, values, distance: { base, radius } | null }
 *
 * T-226: where a business works: a postcode list (or counties/states, as since T-201), a distance from
 * its base, or both. The answer to both:
 *
 *   { serviceArea: { mode, values, distance: { base, radius, unit, found } | null },
 *     country: { postalLabel, postalNoun, postalExample, unit }, lookupAvailable }
 *
 * The distance's unit is the business's country's ('mi' US and UK, else 'km'), taken when it is
 * saved. `base` is the business's base POSTCODE: it is looked up once, when it is saved or changed,
 * by the free postcode lookup (lib/place-lookup.ts; only the postcode is sent). `found` false means it
 * was not found, and then the distance turns nobody away. `lookupAvailable`: the lookup is on and
 * covers the business's country.
 */

const MODES: readonly ServiceAreaMode[] = ['none', 'postcode_allowlist', 'county_state']

const TENANT_COLUMNS = `region, country, service_area_mode, service_area_values, ${SERVICE_AREA_DISTANCE_COLUMNS}`

type Row = {
  region?: string | null
  country?: string | null
  service_area_mode?: string | null
  service_area_values?: string[] | null
  service_area_base?: string | null
  service_area_base_lat?: number | null
  service_area_base_lng?: number | null
  service_area_radius?: number | string | null
  service_area_radius_unit?: string | null
}

const invalid = (message: string) => NextResponse.json({ error: { code: 'INVALID_INPUT', message } }, { status: 400 })

function countryOf(row: Row): string {
  return cleanCountryCode(row.country) ?? countryOfMarket(row.region)
}

function answer(row: Row) {
  const country = countryOf(row)
  const postal = postalOf(country)
  const distance = distanceOfTenant(row)
  return {
    serviceArea: {
      mode: (MODES as readonly string[]).includes(row.service_area_mode ?? '') ? row.service_area_mode : 'none',
      values: row.service_area_values ?? [],
      distance: distance ? { base: row.service_area_base ?? '', radius: distance.radius, unit: distance.unit, found: distance.base !== null } : null,
    },
    country: { postalLabel: postal.label, postalNoun: postal.noun, postalExample: postal.example, unit: distanceUnitOf(country) },
    lookupAvailable: distanceCheckable(country),
  }
}

async function GET() {
  const auth = await requireTenant()
  if (!auth.ok) return auth.response
  const { data, error } = await auth.supabase.from('tenants').select(TENANT_COLUMNS).eq('id', auth.tenantId).single()
  if (error || !data) {
    console.error('[ServiceArea] The settings could not be read')
    return NextResponse.json({ error: { code: 'DB_ERROR', message: 'Your service area could not be loaded. Try again.' } }, { status: 500 })
  }
  return NextResponse.json(answer(data as Row))
}

async function PUT(request: Request) {
  const auth = await requireTenant()
  if (!auth.ok) return auth.response
  const body = (await request.json().catch(() => null)) as { mode?: unknown; values?: unknown; distance?: unknown } | null
  if (!body) return invalid('The request could not be read')

  const mode = body.mode as ServiceAreaMode
  if (!MODES.includes(mode)) return invalid('Invalid service area mode')
  const values = cleanAreaValues(body.values ?? [], mode)
  if (!values) return invalid(`Service area values must be a list of at most ${MAX_AREA_ENTRIES} entries, each up to ${MAX_AREA_ENTRY} characters`)

  const { data: before, error: readError } = await auth.supabase.from('tenants').select(TENANT_COLUMNS).eq('id', auth.tenantId).single()
  if (readError || !before) {
    console.error('[ServiceArea] The settings could not be read before saving')
    return NextResponse.json({ error: { code: 'DB_ERROR', message: 'Your service area could not be saved. Try again.' } }, { status: 500 })
  }
  const row = before as Row
  const country = countryOf(row)
  const distance = readDistance(body.distance, postalOf(country).noun)
  if (typeof distance === 'string') return invalid(distance)

  const updates: Record<string, unknown> = { service_area_mode: mode, service_area_values: values }
  if (!distance) {
    Object.assign(updates, { service_area_base: null, service_area_base_lat: null, service_area_base_lng: null, service_area_radius: null, service_area_radius_unit: null })
  } else {
    // The same base keeps where it was found; a new one is looked up once, now
    const sameBase = (row.service_area_base ?? '').trim() === distance.base && row.service_area_base_lat != null && row.service_area_base_lng != null
    const point = sameBase ? { lat: Number(row.service_area_base_lat), lng: Number(row.service_area_base_lng) } : await lookUpPlace(distance.base, country, BASE_LOOKUP_MS)
    Object.assign(updates, {
      service_area_base: distance.base,
      service_area_base_lat: point?.lat ?? null,
      service_area_base_lng: point?.lng ?? null,
      service_area_radius: distance.radius,
      service_area_radius_unit: distanceUnitOf(country),
    })
  }

  const { data: saved, error } = await auth.supabase.from('tenants').update(updates).eq('id', auth.tenantId).select(TENANT_COLUMNS).single()
  if (error || !saved) {
    console.error('[ServiceArea] The settings could not be saved')
    return NextResponse.json({ error: { code: 'DB_ERROR', message: 'Your service area could not be saved. Try again.' } }, { status: 500 })
  }
  // Murph reads the area: what a call's tools kept of the business is cleared (T-224, B5)
  await murphAfterSave(auth.tenantId, { settings: true })
  return NextResponse.json(answer(saved as Row))
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
const routePUT = jsonRoute(PUT)
export { routeGET as GET, routePUT as PUT }
