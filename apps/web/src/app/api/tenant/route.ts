import { calendarOpen } from '@/lib/calendar-open'
import { murphAfterSave } from '@/lib/assistant/after-save'
import { assistantOpen } from '@/lib/assistant-open'
import { isTimeZone } from '@/lib/calendar/zone'
import { BUSINESS_PHONE_ERROR, businessPhoneOf } from '@/lib/business-phone'
import { CONTACT_REQUIREMENTS, type ContactRequirement } from '@/lib/contact-rules'
import { getPack } from '@/lib/vertical-packs'
import { OTHER_TRADE, tradeIds, tradeValue, tradesProblem } from '@/lib/trades'
import { mergeTemplate } from '@/lib/tenant-template'
import { createClient } from '@/lib/supabase/server'
import { customerReminderOn, getRegion, isRegionCode, isUnitSystem } from '@qolumns/shared'
import { cleanCountryCode, countryOfMarket, isCurrencyCode, marketOf } from '@qolumns/shared/src/countries'
import { type NextRequest, NextResponse } from 'next/server'
import type { ServiceAreaMode, TenantTemplate } from '@qolumns/shared'
import { jsonRoute } from '@/lib/api-route'

/**
 * GET /api/tenant
 * Get the current tenant's settings
 */
async function GET() {
  try {
    const supabase = await createClient()

    // Get current user
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser()

    if (userError || !user) {
      return NextResponse.json(
        { error: { code: 'UNAUTHORIZED', message: 'Not authenticated' } },
        { status: 401 }
      )
    }

    // Get user's tenant
    const { data: profile } = await supabase
      .from('user_profiles')
      .select('tenant_id, display_name')
      .eq('id', user.id)
      .single()

    if (!profile?.tenant_id) {
      return NextResponse.json(
        { error: { code: 'NO_TENANT', message: 'User has no tenant' } },
        { status: 404 }
      )
    }

    // Fetch tenant
    const { data: tenant, error: tenantError } = await supabase
      .from('tenants')
      .select('*')
      .eq('id', profile.tenant_id)
      .single()

    if (tenantError || !tenant) {
      console.error('Error fetching tenant:', tenantError)
      return NextResponse.json(
        { error: { code: 'DB_ERROR', message: 'Failed to fetch tenant' } },
        { status: 500 }
      )
    }

    return NextResponse.json({
      // T-213: only for a business the calendar is open for (the key is absent otherwise)
      ...(calendarOpen(tenant.id) && { calendarOpen: true }),
      // T-214: the same for the assistant
      ...(assistantOpen(tenant.id) && { assistantOpen: true }),
      tenant: {
        id: tenant.id,
        name: tenant.name,
        // T-214: the business's time zone (the calendar and the assistant read it) and where it is based
        // (the assistant says it when no area is set). Only for a business either is open for.
        ...((calendarOpen(tenant.id) || assistantOpen(tenant.id)) && { timeZone: (tenant as { time_zone?: string | null }).time_zone ?? null }),
        ...(assistantOpen(tenant.id) && { basedIn: (tenant as { based_in?: string | null }).based_in ?? '' }),
        // T-220: the business's own phone number (optional)
        businessPhone: (tenant as { business_phone?: string | null }).business_phone ?? '',
        // T-133: region + unit-system override (null = region default)
        region: getRegion(tenant.region).code,
        // T-226: where the business is (ISO 3166); region is its market
        country: cleanCountryCode((tenant as { country?: string | null }).country) ?? countryOfMarket(tenant.region),
        unitSystem: tenant.unit_system ?? null,
        currency: tenant.currency,
        taxEnabled: tenant.tax_enabled,
        taxLabel: tenant.tax_label,
        taxRate: tenant.tax_rate,
        serviceAreaMode: tenant.service_area_mode,
        serviceAreaValues: tenant.service_area_values || [],
        notificationEmail: tenant.notification_email,
        // T-201: the one automatic reminder to a customer, on unless switched off
        customerReminder: customerReminderOn(tenant.customer_reminder_enabled),
        defaultTermsText: tenant.default_terms_text,
        // T-151: which contact details customers must give
        contactRequirement: tenant.contact_requirement ?? 'email',
        // T-201: sharing rates, without a name, in "Market Benchmarks" (Settings has the switch)
        benchmarksOptIn: tenant.benchmarks_opt_in === true,
        templateJson: tenant.template_json || {
          showLineItems: true,
          includeAssumptions: true,
          includeExclusions: true,
          validityDays: 30,
        },
      },
      user: {
        email: user.email,
        displayName: profile.display_name,
      },
    })
  } catch (error) {
    console.error('Tenant GET error:', error)
    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } },
      { status: 500 }
    )
  }
}

/**
 * PUT /api/tenant
 * Update the current tenant's settings
 */
async function PUT(request: NextRequest) {
  try {
    const supabase = await createClient()

    // Get current user
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser()

    if (userError || !user) {
      return NextResponse.json(
        { error: { code: 'UNAUTHORIZED', message: 'Not authenticated' } },
        { status: 401 }
      )
    }

    // Get user's tenant
    const { data: profile } = await supabase
      .from('user_profiles')
      .select('tenant_id')
      .eq('id', user.id)
      .single()

    if (!profile?.tenant_id) {
      return NextResponse.json(
        { error: { code: 'NO_TENANT', message: 'User has no tenant' } },
        { status: 404 }
      )
    }

    // Parse request body
    const body = await request.json()
    const {
      name,
      region,
      country,
      unitSystem,
      currency,
      taxEnabled,
      taxLabel,
      taxRate,
      serviceAreaMode,
      serviceAreaValues,
      notificationEmail,
      defaultTermsText,
      templateJson,
      benchmarksOptIn,
      customerReminder,
      trade,
      tradeOther,
      contactRequirement,
      pricesChecked,
      basedIn,
      timeZone,
    } = body as {
      /** T-214: the town or city the business is based in; kept only for a business the assistant is open for */
      basedIn?: string | null
      /** T-214: the business's time zone (an IANA name); kept only for a business the calendar or the assistant is open for */
      timeZone?: string
      /** T-152: the business confirmed its prices (setup or the Services page) */
      pricesChecked?: boolean
      /** T-151: 'email' | 'phone' | 'both' — which contact details customers must give */
      contactRequirement?: string
      /** T-150: setup answer — a vertical pack id, or 'other' */
      trade?: string | null
      /** T-150: the business's own words when trade is 'other' */
      tradeOther?: string | null
      name?: string
      region?: string
      /** T-226: ISO 3166-1 alpha-2; sets the market (region) too */
      country?: string
      unitSystem?: string | null
      currency?: string
      taxEnabled?: boolean
      taxLabel?: string
      taxRate?: number
      serviceAreaMode?: ServiceAreaMode
      serviceAreaValues?: string[]
      notificationEmail?: string | null
      defaultTermsText?: string | null
      templateJson?: Partial<TenantTemplate>
      benchmarksOptIn?: boolean
      customerReminder?: boolean
    }

    // Build update object
    const updates: Record<string, unknown> = {}

    if (name !== undefined) {
      if (typeof name !== 'string' || name.trim().length === 0) {
        return NextResponse.json(
          { error: { code: 'INVALID_INPUT', message: 'Business name cannot be empty' } },
          { status: 400 }
        )
      }
      updates.name = name.trim()
    }

    if (region !== undefined) {
      if (!isRegionCode(region)) {
        return NextResponse.json(
          { error: { code: 'INVALID_INPUT', message: 'Unsupported region' } },
          { status: 400 }
        )
      }
      updates.region = region
      // a caller that only knows the two markets (an older page): the market's own country
      if (country === undefined) updates.country = countryOfMarket(region)
    }

    // T-226: the country decides the market (GB for the United Kingdom, US for everyone else)
    if (country !== undefined) {
      const code = cleanCountryCode(country)
      if (!code) {
        return NextResponse.json({ error: { code: 'INVALID_INPUT', message: 'Choose your country from the list' } }, { status: 400 })
      }
      updates.country = code
      updates.region = marketOf(code)
    }

    if (unitSystem !== undefined) {
      if (unitSystem !== null && !isUnitSystem(unitSystem)) {
        return NextResponse.json(
          { error: { code: 'INVALID_INPUT', message: 'Unit system must be imperial or metric' } },
          { status: 400 }
        )
      }
      updates.unit_system = unitSystem
    }

    if (currency !== undefined) {
      // T-226: a currency from the list (ISO 4217), never one typed
      if (typeof currency !== 'string' || !isCurrencyCode(currency.toUpperCase())) {
        return NextResponse.json(
          { error: { code: 'INVALID_INPUT', message: 'Choose your currency from the list' } },
          { status: 400 }
        )
      }
      updates.currency = currency.toUpperCase()
    }

    if (taxEnabled !== undefined) {
      updates.tax_enabled = Boolean(taxEnabled)
    }

    if (taxLabel !== undefined) {
      updates.tax_label = taxLabel ? taxLabel.trim() : null
    }

    if (taxRate !== undefined) {
      const rate = Number(taxRate)
      if (isNaN(rate) || rate < 0 || rate > 1) {
        return NextResponse.json(
          { error: { code: 'INVALID_INPUT', message: 'Tax rate must be between 0 and 1' } },
          { status: 400 }
        )
      }
      updates.tax_rate = rate
    }

    if (benchmarksOptIn !== undefined) {
      updates.benchmarks_opt_in = Boolean(benchmarksOptIn)
    }

    // T-201: the reminder switch. Only a plain true or false is taken.
    if (customerReminder !== undefined) {
      if (typeof customerReminder !== 'boolean') {
        return NextResponse.json(
          { error: { code: 'INVALID_INPUT', message: 'The reminder setting must be on or off' } },
          { status: 400 }
        )
      }
      updates.customer_reminder_enabled = customerReminder
    }

    if (serviceAreaMode !== undefined) {
      const validModes: ServiceAreaMode[] = ['none', 'postcode_allowlist', 'county_state']
      if (!validModes.includes(serviceAreaMode)) {
        return NextResponse.json(
          { error: { code: 'INVALID_INPUT', message: 'Invalid service area mode' } },
          { status: 400 }
        )
      }
      updates.service_area_mode = serviceAreaMode
    }

    if (serviceAreaValues !== undefined) {
      if (!Array.isArray(serviceAreaValues)) {
        return NextResponse.json(
          { error: { code: 'INVALID_INPUT', message: 'Service area values must be an array' } },
          { status: 400 }
        )
      }
      // Filter empty strings and trim values. Postal codes are kept in capitals; T-201: a state or a
      // county is kept as the business wrote it ("Harris County, TX"; the rule itself ignores case).
      const asWritten = serviceAreaMode === 'county_state'
      updates.service_area_values = serviceAreaValues
        .filter((v) => typeof v === 'string' && v.trim().length > 0)
        .map((v) => (asWritten ? v.trim() : v.trim().toUpperCase()))
    }

    if (notificationEmail !== undefined) {
      if (notificationEmail === null || notificationEmail === '') {
        updates.notification_email = null
      } else {
        // Validate email format
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
        if (!emailRegex.test(notificationEmail)) {
          return NextResponse.json(
            { error: { code: 'INVALID_INPUT', message: 'Invalid notification email format' } },
            { status: 400 }
          )
        }
        updates.notification_email = notificationEmail.trim()
      }
    }

    if (defaultTermsText !== undefined) {
      updates.default_terms_text = defaultTermsText ? defaultTermsText.trim() : null
    }

    // T-151: at least one way to reach the customer is always required
    // T-152: only ever true from the business's own action; stamps the time
    if (pricesChecked === true) {
      updates.prices_checked_at = new Date().toISOString()
    }

    // T-214: where the business is based, and its time zone. Stored times stay in UTC: changing the zone
    // changes how every booked time is SHOWN, and which hours of the day its working hours mean.
    // T-220: the business's own phone number: optional, and emptied by sending it empty
    if (body.businessPhone !== undefined) {
      const phone = businessPhoneOf(body.businessPhone)
      if (!phone.ok) return NextResponse.json({ error: { code: 'INVALID_INPUT', message: BUSINESS_PHONE_ERROR } }, { status: 400 })
      updates.business_phone = phone.phone
    }
    if (basedIn !== undefined && assistantOpen(profile.tenant_id)) {
      updates.based_in = typeof basedIn === 'string' && basedIn.trim() ? basedIn.replace(/\s+/g, ' ').trim().slice(0, 80) : null
    }
    if (timeZone !== undefined && (calendarOpen(profile.tenant_id) || assistantOpen(profile.tenant_id))) {
      if (!isTimeZone(timeZone)) {
        return NextResponse.json({ error: { code: 'INVALID_INPUT', message: 'Choose a time zone from the list.' } }, { status: 400 })
      }
      updates.time_zone = timeZone
    }

    if (contactRequirement !== undefined) {
      if (!CONTACT_REQUIREMENTS.includes(contactRequirement as ContactRequirement)) {
        return NextResponse.json(
          { error: { code: 'INVALID_INPUT', message: 'contactRequirement must be email, phone or both' } },
          { status: 400 }
        )
      }
      updates.contact_requirement = contactRequirement
    }

    // T-150: "What kind of work do you do?" — a known pack, or 'other' + free text.
    // T-204: more than one pack can be picked (`trades`, or a comma-separated `trade`); they are
    // stored in the one column, in the order picked (lib/trades.ts).
    const tradesSent = (body as { trades?: unknown }).trades
    if (trade !== undefined || tradesSent !== undefined) {
      const picked = tradeIds(Array.isArray(tradesSent) ? (tradesSent as string[]) : trade)
      const problem = tradesProblem(picked, (id) => Boolean(getPack(id)))
      if (problem) {
        return NextResponse.json(
          { error: { code: 'INVALID_INPUT', message: problem } },
          { status: 400 }
        )
      }
      updates.trade = tradeValue(picked)
      const other = typeof tradeOther === 'string' ? tradeOther.trim().slice(0, 200) : ''
      updates.trade_other = picked[0] === OTHER_TRADE && other ? other : null
    }

    if (templateJson !== undefined) {
      // Fetch current template_json to merge with updates
      const { data: currentTenant } = await supabase
        .from('tenants')
        .select('template_json')
        .eq('id', profile.tenant_id)
        .single()

      // T-200: only what this save sends is changed. Everything else in the template is kept, so
      // "Allow customers to accept quotes directly" (set on the Branding tab) is not lost (lib/tenant-template.ts).
      const mergedTemplate: TenantTemplate = mergeTemplate(currentTenant?.template_json as Partial<TenantTemplate> | null, templateJson)

      updates.template_json = mergedTemplate
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json(
        { error: { code: 'INVALID_INPUT', message: 'No valid fields to update' } },
        { status: 400 }
      )
    }

    // Update tenant
    const { data: tenant, error: updateError } = await supabase
      .from('tenants')
      .update(updates)
      .eq('id', profile.tenant_id)
      .select()
      .single()

    if (updateError) {
      console.error('Error updating tenant:', updateError)
      return NextResponse.json(
        { error: { code: 'DB_ERROR', message: 'Failed to update tenant' } },
        { status: 500 }
      )
    }

    // T-224 (B5): the business's settings changed (name, region, tax, contact rule…). What a call's tools
    // kept of the business is cleared; tax, currency and region are part of a typical price too.
    await murphAfterSave(profile.tenant_id, { settings: true, services: true })

    return NextResponse.json({
      tenant: {
        id: tenant.id,
        name: tenant.name,
        // T-214: the business's time zone (the calendar and the assistant read it) and where it is based
        // (the assistant says it when no area is set). Only for a business either is open for.
        ...((calendarOpen(tenant.id) || assistantOpen(tenant.id)) && { timeZone: (tenant as { time_zone?: string | null }).time_zone ?? null }),
        ...(assistantOpen(tenant.id) && { basedIn: (tenant as { based_in?: string | null }).based_in ?? '' }),
        // T-220: the business's own phone number (optional)
        businessPhone: (tenant as { business_phone?: string | null }).business_phone ?? '',
        // T-133: region + unit-system override (null = region default)
        region: getRegion(tenant.region).code,
        // T-226: where the business is (ISO 3166); region is its market
        country: cleanCountryCode((tenant as { country?: string | null }).country) ?? countryOfMarket(tenant.region),
        unitSystem: tenant.unit_system ?? null,
        currency: tenant.currency,
        taxEnabled: tenant.tax_enabled,
        taxLabel: tenant.tax_label,
        taxRate: tenant.tax_rate,
        serviceAreaMode: tenant.service_area_mode,
        serviceAreaValues: tenant.service_area_values || [],
        notificationEmail: tenant.notification_email,
        // T-201: the one automatic reminder to a customer, on unless switched off
        customerReminder: customerReminderOn(tenant.customer_reminder_enabled),
        defaultTermsText: tenant.default_terms_text,
        // T-151: which contact details customers must give
        contactRequirement: tenant.contact_requirement ?? 'email',
        // T-201: sharing rates, without a name, in "Market Benchmarks" (Settings has the switch)
        benchmarksOptIn: tenant.benchmarks_opt_in === true,
        templateJson: tenant.template_json || {
          showLineItems: true,
          includeAssumptions: true,
          includeExclusions: true,
          validityDays: 30,
        },
      },
    })
  } catch (error) {
    console.error('Tenant PUT error:', error)
    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } },
      { status: 500 }
    )
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
const routePUT = jsonRoute(PUT)
export { routeGET as GET, routePUT as PUT }
