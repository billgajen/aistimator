/**
 * What a business's request form is told about the business: its services, questions, look and
 * start screen. ONE reader, for GET /api/public/widget/config and for the two pages that hand the
 * form its first data from the server (T-224, C3): /embed/[tenantKey] and /quote/[slug].
 *
 * T-224 (C3): the reads no longer wait for each other. The business is found first (one read);
 * then everything that needs only its id is read at once (the business's row, its services, its
 * form settings, its plan), and then what needs those rows (the price lines of its services, the
 * check that its logo is its own, the start screen). Three steps in place of eight. The answer is
 * put together by the same code as before, in the same order, so for the same data it is the same
 * answer, key for key. Which failure is answered when two reads fail is unchanged too: the
 * business's row is looked at before its services.
 *
 * Nothing here looks at who is asking (no cookie, no address): the answer depends only on the
 * business's key and what is stored. That is what lets the route's success answer be reused for a
 * minute by the CDN.
 *
 * Server only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { pricedStepsOf } from '@qolumns/shared'
import { DEMO_LOGO_PATH, chosenBrandColor } from '@qolumns/shared'
import { regionFor } from '@qolumns/shared/src/countries'
import { menuQuestions, type MatchField, type MatchStep } from '@qolumns/shared'
import type { TenantBranding } from '@qolumns/shared'
import { hasCustomBranding } from '@/lib/plan-features'
import { startFor } from '@/lib/start-screen-server'
import { isR2Configured } from '@/lib/r2'
import { ownLogoKey } from '@/lib/tenant-assets'
import { logoAddress } from '@/lib/logo-address'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

/**
 * T-224 (C3): a success answer may be reused by the CDN for a minute, and served once more while a
 * fresh one is fetched for up to five. Safe because nothing in the answer depends on who asks (no
 * cookie is read, and the visitor's address is used only for the rate limit). The cost: a business
 * that saves a change can see its old form for up to a minute through this route. Its own quote
 * link and the form's frame read the settings on the server instead and are always fresh, and a
 * business trying its own form asks with `fresh=1`, which is never reused.
 * Never on an error, a refusal or a rate-limited answer.
 */
export const WIDGET_CONFIG_CACHE = 'public, s-maxage=60, stale-while-revalidate=300'

/** The answer and its status: 200 with the settings, or an error in the API's usual shape */
export type WidgetConfigResult =
  | { status: 200; body: Record<string, unknown> }
  | { status: 400 | 403 | 404 | 500; body: { error: { code: string; message: string } } }

const failed = (status: 400 | 403 | 404 | 500, code: string, message: string): WidgetConfigResult => ({ status, body: { error: { code, message } } })

/** Read a business's form settings by its key. Throws only what a read throws (the route answers that as a 500). */
export async function readWidgetConfig(supabase: Db, tenantKey: string): Promise<WidgetConfigResult> {
  // Validate tenantKey and get tenant
  const { data: tenantSite, error: siteError } = await supabase
    .from('tenant_sites')
    .select('tenant_id, is_active')
    .eq('tenant_key', tenantKey)
    .single()

  if (siteError || !tenantSite) {
    return failed(400, 'INVALID_TENANT_KEY', 'Invalid or unknown tenant key')
  }

  if (!tenantSite.is_active) {
    return failed(403, 'TENANT_INACTIVE', 'This tenant is not active')
  }

  const tenantId = tenantSite.tenant_id as string

  // T-224: the four reads that need only the business's id, at once
  const [tenantRead, servicesRead, widgetConfigsRead, planRead] = await Promise.all([
    // Fetch tenant info
    supabase
      .from('tenants')
      .select('name, region, country, branding_json, contact_requirement, is_demo')
      .eq('id', tenantId)
      .single(),
    // Fetch active services with their media config and expected signals
    supabase
      .from('services')
      .select('id, name, media_config, expected_signals, work_steps')
      .eq('tenant_id', tenantId)
      .eq('active', true)
      .order('name'),
    // Fetch ALL widget configs (global + per-service)
    supabase
      .from('widget_configs')
      .select('service_id, config_json')
      .eq('tenant_id', tenantId),
    // (a failure here is held, and raised only where this read used to be made: after the business and its
    // services have been looked at, so which failure is answered is what it always was)
    hasCustomBranding(supabase, tenantId).then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error })
    ),
  ])

  const { data: tenant, error: tenantError } = tenantRead
  if (tenantError || !tenant) {
    return failed(404, 'TENANT_NOT_FOUND', 'Tenant not found')
  }

  const { data: services, error: servicesError } = servicesRead
  if (servicesError) {
    console.error('Failed to fetch services:', servicesError)
    return failed(500, 'INTERNAL_ERROR', 'Failed to load services')
  }

  const { data: widgetConfigs } = widgetConfigsRead
  if (!planRead.ok) throw planRead.error
  const whiteLabel = planRead.value

  // T-224: and the three that need those rows, at once
  const serviceIds = ((services || []) as Array<{ id: string }>).map((s) => s.id)
  const brandingJson = (tenant.branding_json || {}) as Partial<TenantBranding>
  const isDemo = Boolean((tenant as { is_demo?: boolean }).is_demo)
  const [pricingRulesRead, ownLogo, start] = await Promise.all([
    // Fetch pricing rules for all active services to get measurementModel
    supabase
      .from('service_pricing_rules')
      .select('service_id, rules_json')
      .in('service_id', serviceIds.length > 0 ? serviceIds : ['__none__']),
    // T-221: the logo is looked up by this business as well as by its id. (T-153: the example business's
    // logo is a file shipped with the app, so nothing is looked up for it.)
    !isDemo && brandingJson.logoAssetId && isR2Configured() ? ownLogoKey(supabase, tenantId, brandingJson.logoAssetId) : Promise.resolve(null),
    // T-217: the start screen, only for a business with more than one thing to offer. For every other
    // business the key is ABSENT and this answer is, key for key, what it always was.
    startFor(supabase, tenantId, tenant as { is_demo?: boolean | null }),
  ])
  const { data: pricingRules } = pricingRulesRead

  // Map pricing rules by service_id
  const pricingByService: Record<string, { measurementModel?: unknown }> = {}
  // T-222 (item 17): the price lines of each service, to work out its "menu" below
  const stepsByService: Record<string, MatchStep[]> = {}
  for (const rule of (pricingRules || []) as Array<{ service_id: string; rules_json: unknown }>) {
    stepsByService[rule.service_id] = ((rule.rules_json as { workSteps?: MatchStep[] } | null)?.workSteps ?? []) as MatchStep[]
    const rulesJson = rule.rules_json as { measurementModel?: unknown } | null
    if (rulesJson?.measurementModel) {
      pricingByService[rule.service_id] = {
        measurementModel: rulesJson.measurementModel,
      }
    }
  }

  // Separate global config from service-specific configs
  type FieldConfig = { fieldId: string; serviceId?: string | null; [key: string]: unknown }
  type ConfigJson = { fields?: FieldConfig[]; files?: unknown }
  let globalConfig: ConfigJson = {
    fields: [],
    files: {
      minPhotos: 0,
      maxPhotos: 8,
      maxDocs: 3,
    },
  }
  const serviceFieldsMap: Record<string, FieldConfig[]> = {}

  for (const cfg of (widgetConfigs || []) as Array<{ service_id: string | null; config_json: unknown }>) {
    const configJson = cfg.config_json as ConfigJson | null
    if (!configJson) continue

    if (cfg.service_id === null) {
      // Global config - but fields may have individual serviceId properties
      globalConfig = configJson
    } else {
      // Service-specific config - extract fields
      if (configJson.fields && Array.isArray(configJson.fields)) {
        serviceFieldsMap[cfg.service_id] = configJson.fields
      }
    }
  }

  // Process global config fields - filter by serviceId property
  const allFields = globalConfig.fields || []
  const globalFields: FieldConfig[] = []

  for (const field of allFields) {
    if (!field.serviceId) {
      // Field has no serviceId - it's truly global
      globalFields.push(field)
    } else {
      // Field is scoped to a specific service
      const serviceId = field.serviceId
      if (!serviceFieldsMap[serviceId]) {
        serviceFieldsMap[serviceId] = []
      }
      serviceFieldsMap[serviceId].push(field)
    }
  }

  // Enhance services with pricing info and photo requirements
  interface MediaConfig {
    minPhotos?: number
    maxPhotos?: number
    photoGuidance?: string | null
    requiredAngles?: Array<{ id: string; label: string; guidance?: string }>
  }
  type ServiceRow = { id: string; name: string; media_config: unknown; expected_signals: unknown; work_steps?: MatchStep[] | null }
  const enhancedServices = ((services || []) as ServiceRow[]).map((service) => {
    const mediaConfig = (service.media_config as MediaConfig) || {}
    // T-222 (item 17): where every price of a service is an optional count, the form requires at
    // least one of them (a customer who answered none asked for nothing). The key is absent for
    // every other service, so their answer is what it always was.
    const ownSteps = service.work_steps
    const requireOneOf = menuQuestions({
      workSteps: pricedStepsOf(ownSteps, stepsByService[service.id]),
      fields: [...globalFields, ...(serviceFieldsMap[service.id] ?? [])] as unknown as MatchField[],
    })
    return {
      ...(requireOneOf.length > 0 && { requireOneOf }),
      id: service.id,
      name: service.name,
      mediaConfig: {
        minPhotos: mediaConfig.minPhotos ?? 1,
        maxPhotos: mediaConfig.maxPhotos ?? 8,
        photoGuidance: mediaConfig.photoGuidance || null,
        requiredAngles: mediaConfig.requiredAngles || [],
      },
      measurementModel: pricingByService[service.id]?.measurementModel || null,
      expectedSignals: service.expected_signals || [],
    }
  })

  // Tenant branding for the widget: primary colour + the logo's address. T-224 (D4): the logo's own lasting
  // address (lib/logo-address.ts), given only when the check above found the picture to be this business's own.
  // It used to be a freshly signed storage address, different on every request, which no browser could keep.
  const logoUrl: string | null = isDemo ? DEMO_LOGO_PATH : ownLogo ? logoAddress(brandingJson.logoAssetId) : null

  // T-133: customer-facing regional copy (ZIP code vs Postcode) and locale; T-226: by the business's country
  const region = regionFor(tenant.region, (tenant as { country?: string | null }).country)
  return {
    status: 200,
    body: {
      tenantName: tenant.name,
      region: {
        code: region.code,
        locale: region.locale,
        postalCodeLabel: region.copy.postalCodeLabel,
        postalCodeExample: region.copy.postalCodeExample,
        // T-151: phone wording from the region, never a hardcoded example
        phoneExample: region.copy.phoneExample,
        phoneHint: region.copy.phoneHint,
      },
      // T-151: which contact details this business requires
      contactRequirement: (tenant as { contact_requirement?: string }).contact_requirement ?? 'email',
      branding: {
        // T-226: only a colour the business chose; none (or the old blue default) leaves the form juniper
        primaryColor: chosenBrandColor(brandingJson.primaryColor),
        logoUrl,
        tagline: brandingJson.tagline || null,
        showPoweredBy: !whiteLabel,
      },
      services: enhancedServices,
      // Keep 'fields' for backwards compatibility (contains global fields only)
      fields: globalFields,
      // New structured response
      globalFields: globalFields,
      serviceFields: serviceFieldsMap,
      files: globalConfig.files || {
        minPhotos: 0,
        maxPhotos: 8,
        maxDocs: 3,
      },
      ...(start && { start }),
    },
  }
}
