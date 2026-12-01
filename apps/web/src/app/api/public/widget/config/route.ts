import { createAdminClient } from '@/lib/supabase/server'
import { checkPublicRateLimit, getClientIp, rateLimitedResponse } from '@/lib/rate-limit'
import { pricedStepsOf } from '@qolumns/shared'
import { getRegion, DEMO_LOGO_PATH } from '@qolumns/shared'
import { menuQuestions, type MatchField, type MatchStep } from '@qolumns/shared'
import { generateDownloadUrl, isR2Configured } from '@/lib/r2'
import { hasCustomBranding } from '@/lib/plan-features'
import { startFor } from '@/lib/start-screen-server'
import { NextResponse } from 'next/server'
import type { TenantBranding } from '@qolumns/shared'
import { ownLogoKey } from '@/lib/tenant-assets'
import { jsonRoute } from '@/lib/api-route'

/**
 * GET /api/public/widget/config
 * Returns widget configuration for a tenant.
 * Used by the embeddable widget to load services and form fields.
 */
async function GET(request: Request) {
  try {
    const url = new URL(request.url)
    const tenantKey = url.searchParams.get('tenantKey')

    if (!tenantKey) {
      return NextResponse.json(
        { error: { code: 'MISSING_TENANT_KEY', message: 'tenantKey is required' } },
        { status: 400 }
      )
    }

    // T-173: by address and by business, before the database is read
    const rate = await checkPublicRateLimit('widget_config', { ip: getClientIp(request), tenantKey })
    if (!rate.allowed) return rateLimitedResponse(rate)

    const supabase = createAdminClient()

    // Validate tenantKey and get tenant
    const { data: tenantSite, error: siteError } = await supabase
      .from('tenant_sites')
      .select('tenant_id, is_active')
      .eq('tenant_key', tenantKey)
      .single()

    if (siteError || !tenantSite) {
      return NextResponse.json(
        { error: { code: 'INVALID_TENANT_KEY', message: 'Invalid or unknown tenant key' } },
        { status: 400 }
      )
    }

    if (!tenantSite.is_active) {
      return NextResponse.json(
        { error: { code: 'TENANT_INACTIVE', message: 'This tenant is not active' } },
        { status: 403 }
      )
    }

    const tenantId = tenantSite.tenant_id

    // Fetch tenant info
    const { data: tenant, error: tenantError } = await supabase
      .from('tenants')
      .select('name, region, branding_json, contact_requirement, is_demo')
      .eq('id', tenantId)
      .single()

    if (tenantError || !tenant) {
      return NextResponse.json(
        { error: { code: 'TENANT_NOT_FOUND', message: 'Tenant not found' } },
        { status: 404 }
      )
    }

    // Fetch active services with their media config and expected signals
    const { data: services, error: servicesError } = await supabase
      .from('services')
      .select('id, name, media_config, expected_signals, work_steps')
      .eq('tenant_id', tenantId)
      .eq('active', true)
      .order('name')

    if (servicesError) {
      console.error('Failed to fetch services:', servicesError)
      return NextResponse.json(
        { error: { code: 'INTERNAL_ERROR', message: 'Failed to load services' } },
        { status: 500 }
      )
    }

    // Fetch pricing rules for all active services to get measurementModel
    const serviceIds = (services || []).map((s) => s.id)
    const { data: pricingRules } = await supabase
      .from('service_pricing_rules')
      .select('service_id, rules_json')
      .in('service_id', serviceIds.length > 0 ? serviceIds : ['__none__'])

    // Map pricing rules by service_id
    const pricingByService: Record<string, { measurementModel?: unknown }> = {}
    // T-222 (item 17): the price lines of each service, to work out its "menu" below
    const stepsByService: Record<string, MatchStep[]> = {}
    for (const rule of pricingRules || []) {
      stepsByService[rule.service_id] = ((rule.rules_json as { workSteps?: MatchStep[] } | null)?.workSteps ?? []) as MatchStep[]
      const rulesJson = rule.rules_json as { measurementModel?: unknown } | null
      if (rulesJson?.measurementModel) {
        pricingByService[rule.service_id] = {
          measurementModel: rulesJson.measurementModel,
        }
      }
    }

    // Fetch ALL widget configs (global + per-service)
    const { data: widgetConfigs } = await supabase
      .from('widget_configs')
      .select('service_id, config_json')
      .eq('tenant_id', tenantId)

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

    for (const cfg of widgetConfigs || []) {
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
    const enhancedServices = (services || []).map((service) => {
      const mediaConfig = (service.media_config as MediaConfig) || {}
      // T-222 (item 17): where every price of a service is an optional count, the form requires at
      // least one of them (a customer who answered none asked for nothing). The key is absent for
      // every other service, so their answer is what it always was.
      const ownSteps = (service as { work_steps?: MatchStep[] | null }).work_steps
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

    // Tenant branding for the widget: primary colour + a short-lived logo URL
    const brandingJson = (tenant.branding_json || {}) as Partial<TenantBranding>
    let logoUrl: string | null = null
    if ((tenant as { is_demo?: boolean }).is_demo) {
      // T-153: the example business's logo is a file shipped with the app
      logoUrl = DEMO_LOGO_PATH
    } else if (brandingJson.logoAssetId && isR2Configured()) {
      // T-221: the logo is looked up by this business as well as by its id
      const logoKey = await ownLogoKey(supabase, tenantId, brandingJson.logoAssetId)
      if (logoKey) logoUrl = await generateDownloadUrl(logoKey)
    }

    const whiteLabel = await hasCustomBranding(supabase, tenantId)

    // T-217: the start screen, only for a business with more than one thing to offer. For every other
    // business the key is ABSENT and this answer is, key for key, what it always was.
    const start = await startFor(supabase, tenantId, tenant as { is_demo?: boolean | null })

    // T-133: customer-facing regional copy (ZIP code vs Postcode) and locale
    const region = getRegion(tenant.region)
    return NextResponse.json({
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
        primaryColor: brandingJson.primaryColor || null,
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
    })
  } catch (error) {
    console.error('Widget config error:', error)
    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } },
      { status: 500 }
    )
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
export { routeGET as GET }
