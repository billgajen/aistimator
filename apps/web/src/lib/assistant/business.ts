/**
 * T-210: the business a test call is about, read from its own configuration.
 *
 * Everything she can say about a business comes from here: its services (name, description,
 * what is and is not included, the questions its request form asks), its service area, its
 * standard terms, its region and time zone. Nothing about any trade is written in this file.
 *
 * Read only. The service rows, rules and questions kept beside each service are what the pricing
 * worker is sent for an estimate (the same three things "Test your pricing" sends); they are
 * never given to the model.
 */
import { distanceOfTenant, readAreaEntry, type ServiceAreaDistanceRow } from '@qolumns/shared'
import { emergencyNumberOf, regionFor } from '@qolumns/shared/src/countries'
import { formFieldsOfService, pricedStepsOf } from '@qolumns/shared'
import type { ExpectedSignalConfig, RegionCode, WidgetField, WorkStepConfig } from '@qolumns/shared'
import type { createAdminClient } from '@/lib/supabase/server'
import { businessPhoneOf } from '../business-phone'
import { contactRequirementOf, type ContactRequirement } from '../contact-rules'
import { knownTimeZone } from './slots'

type Admin = ReturnType<typeof createAdminClient>

/** The columns of a service the pricing worker prices from (its own list, apps/worker quote-processor) */
const SERVICE_COLUMNS =
  'id, name, description, scope_includes, scope_excludes, default_assumptions, media_config, prompt_context, expected_signals, work_steps, low_confidence_mode, confidence_threshold, high_value_threshold, draft_config, tax_exempt, auto_send, hold_until_approved, typical_job_json'
/** T-224 (B1): the stored typical price (migration 63). Read beside the row, never part of it: the worker is not sent it. */
export const TYPICAL_STORED_COLUMN = 'typical_price_json'
/** T-224 (B1): what a price depends on that is the business's and not the service's (the worker's own list, apps/worker preview-pricing) */
const TENANT_PRICING_COLUMNS = ['region', 'unit_system', 'currency', 'tax_enabled', 'tax_label', 'tax_rate', 'is_demo'] as const

export interface VoiceQuestion {
  id: string
  question: string
  type: WidgetField['type']
  required: boolean
  /** For a choice: what the customer can pick, as [value, label] */
  choices: Array<{ value: string; label: string }>
  help: string | null
}

export interface VoiceService {
  id: string
  name: string
  description: string | null
  included: string[]
  notIncluded: string[]
  assumptions: string[]
  /** The questions this service's request form asks */
  questions: VoiceQuestion[]
  /** Sizes the customer's photos normally give: there are no photos on a call, so a customer can state one */
  measurements: Array<{ id: string; what: string; unit: string | null }>
  /**
   * T-214: the business's "Typical job" for this service: the answers a typical price is worked
   * out from. Null: none set (the smallest answers are used, unless those would mislead).
   */
  typicalJob: Array<{ fieldId: string; value: number | string | boolean }> | null
  /** For the pricing worker only */
  row: Record<string, unknown>
  rules: unknown
  fields: WidgetField[]
  /** T-224 (B1): the typical price as stored on the service, exactly as read. Never trusted before its fingerprint is checked (typical-store.ts). */
  typicalStored?: unknown
}

export interface VoiceBusiness {
  id: string
  name: string
  region: RegionCode
  locale: string
  languageVariant: string
  emergencyNumber: string
  /** T-226: the ambulance's own number, where the business's country has a different one (else absent) */
  emergencyAmbulance?: string | null
  /** The language a call is held in, as a BCP 47 tag ("en-US") */
  speechLanguage: string
  /** The country the business works in ("United States"): a job in another country is never covered */
  country: string
  /** Which contact details a customer must give (the request form's own rule) */
  contactRequirement: ContactRequirement
  timeZone: string
  currency: string
  /** T-226 (C): `distance`, the distance from the business's base it set (null: none); `everywhere` is the LIST only */
  serviceArea: { everywhere: boolean; areas: string[]; postalCodeLabel: string; distance?: { radius: number; unit: 'mi' | 'km' } | null }
  /** The business's standard terms, as it wrote them. Null when it wrote none. */
  terms: string | null
  /** T-214: the town or city the business is based in (Settings); empty when it has not said */
  basedIn: string
  /** T-220: the business's own phone number (Settings); null when it has given none */
  phone: string | null
  services: VoiceService[]
  /** T-224 (B1): the business's own settings a price depends on (tax, currency, region, units). For the stored typical price's fingerprint only: never given to the model. */
  pricedWith?: Record<string, unknown>
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map((v) => v.trim()) : [])

/** The sizes a service prices from that no question asks for (the request's photos give them) */
export function measurementsOf(steps: readonly WorkStepConfig[], signals: readonly ExpectedSignalConfig[], fields: readonly WidgetField[]): VoiceService['measurements'] {
  const asked = new Set<string>()
  for (const f of fields) {
    asked.add(f.fieldId)
    if (f.mapsToSignal) asked.add(f.mapsToSignal)
  }
  const out: VoiceService['measurements'] = []
  for (const step of steps) {
    const key = step.quantitySource?.type === 'ai_signal' ? step.quantitySource.signalKey : undefined
    if (!key || asked.has(key) || out.some((m) => m.id === key)) continue
    const signal = signals.find((s) => s.signalKey === key)
    out.push({ id: key, what: signal?.description || step.name, unit: signal?.unit ?? step.unitLabel ?? null })
  }
  return out
}

/**
 * T-214: a service's "Typical job" as stored, held to that service's own questions: an answer to a
 * question the service does not ask is dropped, and a number question keeps only a number above 0.
 * Null when nothing usable is left.
 */
export function typicalJobOf(stored: unknown, fields: readonly WidgetField[]): VoiceService['typicalJob'] {
  if (!Array.isArray(stored)) return null
  const out: NonNullable<VoiceService['typicalJob']> = []
  for (const item of stored.slice(0, 40)) {
    const entry = item as { fieldId?: unknown; value?: unknown } | null
    const field = fields.find((f) => f.fieldId === entry?.fieldId)
    if (!field || out.some((a) => a.fieldId === field.fieldId)) continue
    if (field.type === 'number') {
      const n = typeof entry!.value === 'number' ? entry!.value : Number(entry!.value)
      if (Number.isFinite(n) && n > 0 && n <= 1_000_000) out.push({ fieldId: field.fieldId, value: n })
    } else if (typeof entry!.value === 'string' || typeof entry!.value === 'boolean') {
      const options = field.options ?? []
      if (options.length === 0 || options.some((o) => String(o.value) === String(entry!.value))) out.push({ fieldId: field.fieldId, value: entry!.value })
    }
  }
  return out.length > 0 ? out : null
}

/**
 * T-215: a question she must have an answer to before an estimate: one the form marks required, OR
 * one it marks as needed for the price. The request pipeline refuses a request missing either, so
 * an estimate she gave without one could never be sent.
 */
export const neededForAnEstimate = (f: Pick<WidgetField, 'required'> & { criticalForPricing?: boolean }): boolean => f.required === true || f.criticalForPricing === true

/**
 * T-215: the questions of one service as the REQUEST PIPELINE counts them (lib/quote-intake.ts): the
 * business's shared form's questions (those for every service, or for this one) and the service's
 * own, each once. Before, she was given the service's own form alone, and a required question on
 * the shared form would have refused every estimate she tried to send.
 */
export function fieldsOfService(rows: ReadonlyArray<{ service_id: string | null; config_json: { fields?: WidgetField[] } | null }>, serviceId: string): WidgetField[] {
  // T-223: the one shared rule (packages/shared/src/service-form-fields.ts)
  return formFieldsOfService(rows, serviceId)
}

export const questionsOf = (fields: readonly WidgetField[]): VoiceQuestion[] =>
  fields.map((f) => ({ id: f.fieldId, question: f.label, type: f.type, required: neededForAnEstimate(f), choices: (f.options ?? []).map((o) => ({ value: String(o.value), label: String(o.label ?? o.value) })), help: f.helpText ?? null }))

/**
 * One business with its active services, or null when there is no such business.
 *
 * T-224 (B5): `services: false` reads the business alone (one row): for a tool that prices nothing,
 * which needs none of the services, their rules or their questions. Its `services` is then empty.
 */
export async function loadVoiceBusiness(admin: Admin, tenantId: string, { services: withServices = true }: { services?: boolean } = {}): Promise<VoiceBusiness | null> {
  const none = Promise.resolve({ data: [] as unknown[] })
  // T-224 (B1): the stored typical price is read with the row. A database that does not have the column yet
  // (migration 63 not applied) answers with an error: the services are then read as they always were.
  const readServices = async (): Promise<{ data: unknown[] | null }> => {
    const withStored = await admin.from('services').select(`${SERVICE_COLUMNS}, ${TYPICAL_STORED_COLUMN}`).eq('tenant_id', tenantId).eq('active', true).order('name')
    if (!withStored.error) return { data: withStored.data as unknown[] | null }
    return { data: (await admin.from('services').select(SERVICE_COLUMNS).eq('tenant_id', tenantId).eq('active', true).order('name')).data as unknown[] | null }
  }
  const [{ data: tenant }, { data: services }, { data: rules }, { data: configs }] = await Promise.all([
    admin.from('tenants').select(`id, name, region, country, currency, time_zone, service_area_mode, service_area_values, service_area_base_lat, service_area_base_lng, service_area_radius, service_area_radius_unit, default_terms_text, contact_requirement, based_in, business_phone, ${TENANT_PRICING_COLUMNS.filter((c) => c !== 'region' && c !== 'currency').join(', ')}`).eq('id', tenantId).maybeSingle(),
    withServices ? readServices() : none,
    withServices ? admin.from('service_pricing_rules').select('service_id, rules_json').eq('tenant_id', tenantId) : none,
    withServices ? admin.from('widget_configs').select('service_id, config_json').eq('tenant_id', tenantId) : none,
  ])
  const t = tenant as { id: string; name: string; region?: string | null; country?: string | null; currency?: string | null; time_zone?: string | null; service_area_mode?: string | null; service_area_values?: unknown[] | null; default_terms_text?: string | null; contact_requirement?: string | null; based_in?: string | null } | null
  if (!t) return null
  // T-226: the business's country (its emergency number, money, dates, postcode word and name), on its market
  const region = regionFor(t.region, t.country)
  const fieldsFor = (serviceId: string): WidgetField[] => fieldsOfService((configs ?? []) as Array<{ service_id: string | null; config_json: { fields?: WidgetField[] } | null }>, serviceId)
  const everywhere = !t.service_area_mode || t.service_area_mode === 'none'
  // T-226 (C): the distance part of the area, from the same row (no new read)
  const distance = distanceOfTenant(t as ServiceAreaDistanceRow)
  return {
    id: t.id,
    name: t.name,
    region: region.code,
    locale: region.locale,
    languageVariant: region.copy.languageVariant,
    emergencyNumber: region.emergencyNumber,
    emergencyAmbulance: emergencyNumberOf(t.country || region.code).ambulance ?? null,
    speechLanguage: region.speechLanguage,
    country: region.name,
    contactRequirement: contactRequirementOf(t.contact_requirement),
    timeZone: knownTimeZone(t.time_zone) ? t.time_zone : region.timeZone,
    currency: t.currency || region.currency,
    serviceArea: {
      everywhere,
      distance: distance ? { radius: distance.radius, unit: distance.unit } : null,
      areas: everywhere ? [] : (t.service_area_values ?? []).map((entry) => readAreaEntry(entry, region.areas)?.text).filter((text): text is string => !!text),
      postalCodeLabel: region.copy.postalCodeLabel,
    },
    terms: t.default_terms_text?.trim() || null,
    basedIn: t.based_in?.trim().slice(0, 80) || '',
    phone: businessPhoneOf((t as { business_phone?: string | null }).business_phone).phone,
    pricedWith: Object.fromEntries(TENANT_PRICING_COLUMNS.map((column) => [column, (t as unknown as Record<string, unknown>)[column] ?? null])),
    services: ((services ?? []) as unknown as Array<Record<string, unknown>>).map((read) => {
      // the stored typical price is kept beside the row, never in it: the row is what the pricing worker is sent
      const { [TYPICAL_STORED_COLUMN]: typicalStored, ...row } = read
      const fields = fieldsFor(String(row.id))
      const ownRules = ((rules ?? []) as Array<{ service_id: string; rules_json: unknown }>).find((r) => r.service_id === row.id)?.rules_json ?? null
      return {
        id: String(row.id),
        name: String(row.name),
        description: typeof row.description === 'string' && row.description.trim() ? row.description.trim() : null,
        included: strings(row.scope_includes),
        notIncluded: strings(row.scope_excludes),
        assumptions: strings(row.default_assumptions),
        questions: questionsOf(fields),
        measurements: measurementsOf(pricedStepsOf(row.work_steps as WorkStepConfig[] | null, (ownRules as { workSteps?: WorkStepConfig[] } | null)?.workSteps), (row.expected_signals as ExpectedSignalConfig[] | null) ?? [], fields),
        typicalJob: typicalJobOf(row.typical_job_json, fields),
        row,
        rules: ownRules,
        fields,
        typicalStored: typicalStored ?? null,
      }
    }),
  }
}
