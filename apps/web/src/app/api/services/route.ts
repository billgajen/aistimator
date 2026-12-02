import { calendarOpen } from '@/lib/calendar-open'
import { isServiceTimeNeeded, serviceReadiness, type MatchField } from '@qolumns/shared'
import { createClient } from '@/lib/supabase/server'
import { serviceInsertRow, pricingRulesRow, settleServiceBody, widgetConfigRow, type ServiceCreateBody } from '@/lib/service-rows'
import { priceLinesProblem } from '@/lib/service-questions'
import { questionsOf } from '@/lib/service-fields'
import { type NextRequest, NextResponse } from 'next/server'
import { jsonRoute } from '@/lib/api-route'
import { murphAfterSave } from '@/lib/assistant/after-save'

/**
 * GET /api/services
 * List all services for the current tenant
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
      .select('tenant_id')
      .eq('id', user.id)
      .single()

    if (!profile?.tenant_id) {
      return NextResponse.json(
        { error: { code: 'NO_TENANT', message: 'User has no tenant' } },
        { status: 404 }
      )
    }

    // Fetch services with pricing rules
    const { data: services, error: servicesError } = await supabase
      .from('services')
      .select(`
        *,
        service_pricing_rules (
          rules_json
        )
      `)
      .eq('tenant_id', profile.tenant_id)
      .order('created_at', { ascending: false })

    if (servicesError) {
      console.error('Error fetching services:', servicesError)
      return NextResponse.json(
        { error: { code: 'DB_ERROR', message: 'Failed to fetch services' } },
        { status: 500 }
      )
    }

    // T-222: each service says whether it may be live ("Not priced", "Check questions"), worked out
    // here by the one shared function, from its own rules and questions (the form's questions for a
    // service whose editor holds none)
    const { data: widgetRows } = await supabase.from('widget_configs').select('service_id, config_json').eq('tenant_id', profile.tenant_id)
    const formFields = new Map<string, MatchField[]>()
    let sharedFields: MatchField[] = []
    for (const row of (widgetRows ?? []) as Array<{ service_id: string | null; config_json: { fields?: MatchField[] } | null }>) {
      if (row.service_id) formFields.set(row.service_id, row.config_json?.fields ?? [])
      else sharedFields = row.config_json?.fields ?? []
    }

    // Transform to include pricing_rules at top level for frontend compatibility
    const servicesWithPricing = (services || []).map((service) => {
      const pricingRule = Array.isArray(service.service_pricing_rules)
        ? service.service_pricing_rules[0]
        : service.service_pricing_rules
      const readiness = serviceReadiness({
        rules: pricingRule?.rules_json ?? null,
        workSteps: service.work_steps,
        fields: questionsOf(service.id, (service.draft_config as { suggestedFields?: MatchField[] } | null)?.suggestedFields, { own: formFields.get(service.id), shared: sharedFields }),
        expectedSignals: service.expected_signals ?? [],
      })

      return {
        ...service,
        pricing_rules: pricingRule?.rules_json || null,
        service_pricing_rules: undefined, // Remove nested object
        readiness: { state: readiness.state, problem: readiness.problem, undecided: readiness.undecided },
      }
    })

    // T-223 (B2): the business-wide questions, for the editor's photo check. One of them can supply a
    // quantity the photos would otherwise measure, and the save route counts it; the editor must too.
    const sharedQuestions = sharedFields.map((field) => ({ fieldId: field.fieldId, type: field.type, mapsToSignal: field.mapsToSignal ?? null, serviceId: (field as { serviceId?: string | null }).serviceId ?? null }))
    return NextResponse.json({ services: servicesWithPricing, sharedQuestions })
  } catch (error) {
    console.error('Services GET error:', error)
    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } },
      { status: 500 }
    )
  }
}

/**
 * POST /api/services
 * Create a new service
 */
async function POST(request: NextRequest) {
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
    // Note: detectionKeywords and promptContext are auto-generated, not accepted from frontend
    const sent = (await request.json()) as ServiceCreateBody
    const { name, pricingRules, workSteps } = sent

    if (!name || typeof name !== 'string' || name.trim().length === 0) {
      return NextResponse.json(
        { error: { code: 'INVALID_INPUT', message: 'Service name is required' } },
        { status: 400 }
      )
    }

    // T-201: a fixed line ticked "Only include when condition is met" with no question could never
    // be charged, so the service is not created with one; the answer says which line
    const linesProblem = priceLinesProblem(pricingRules?.workSteps ?? workSteps)
    if (linesProblem) {
      return NextResponse.json({ error: { code: 'INVALID_INPUT', message: linesProblem } }, { status: 400 })
    }

    // T-222: the page's own name for this "create". The same request again (setup's last step tried
    // twice, a reload, a retry after a network failure) answers with the service already made.
    const createKey = typeof sent.createKey === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(sent.createKey) ? sent.createKey : null
    if (createKey) {
      const { data: made } = await supabase.from('services').select('*, service_pricing_rules ( rules_json )').eq('tenant_id', profile.tenant_id).eq('create_key', createKey).maybeSingle()
      if (made) {
        const rule = Array.isArray(made.service_pricing_rules) ? made.service_pricing_rules[0] : made.service_pricing_rules
        return NextResponse.json({ service: { ...made, pricing_rules: rule?.rules_json || null, service_pricing_rules: undefined }, alreadyCreated: true }, { status: 200 })
      }
    }

    // T-222: a service is never created live without a working price (item 12), or with a price
    // line that cannot work (item 14). It is still created: switched off, and the answer says why,
    // so the page can label it and offer "Set prices". Every question a price is worked out from is
    // saved as required (item 17); a question that changes no price is named in the answer
    // (`undecided`, item 15) for the review to hold the business at.
    const { body, readiness, photoProblem } = settleServiceBody(sent)
    // T-223 (B2): never a service that cannot be priced without a photo while its photos are optional
    if (photoProblem) {
      return NextResponse.json({ error: { code: 'PHOTO_NEEDED', message: photoProblem } }, { status: 400 })
    }

    // Create service (rows built by lib/service-rows, shared with the demo seed)
    const { data: service, error: createError } = await supabase
      .from('services')
      .insert({
        ...serviceInsertRow(profile.tenant_id, body),
        active: body.active !== false && readiness.state === 'ready',
        // T-213: "Time to allow", only for a business the calendar is open for
        ...(isServiceTimeNeeded((body as { timeNeeded?: unknown }).timeNeeded) && calendarOpen(profile.tenant_id) && { time_needed: (body as { timeNeeded?: string }).timeNeeded }),
      })
      .select()
      .single()

    if (createError) {
      console.error('Error creating service:', createError)
      return NextResponse.json(
        { error: { code: 'DB_ERROR', message: 'Failed to create service' } },
        { status: 500 }
      )
    }

    const { error: pricingError } = await supabase
      .from('service_pricing_rules')
      .insert(pricingRulesRow(profile.tenant_id, service.id, body))

    if (pricingError) {
      // T-222: a service whose prices could not be saved is not a service. It was "logged, and the
      // request not failed": the business was told it had a service, and it had one with no prices.
      console.error('Error creating pricing rules:', pricingError.code ?? 'no code')
      await supabase.from('services').delete().eq('id', service.id).eq('tenant_id', profile.tenant_id)
      return NextResponse.json({ error: { code: 'DB_ERROR', message: 'This service could not be saved. Nothing was created. Try again.' } }, { status: 500 })
    }

    // Create widget config with suggested fields if provided
    const widgetRow = widgetConfigRow(profile.tenant_id, service.id, body)
    if (widgetRow) {
      const { error: widgetError } = await supabase.from('widget_configs').insert(widgetRow)

      if (widgetError) {
        // T-222: the questions are what the prices are worked out from. A service saved without them
        // would price every request at its minimum, so it is not kept.
        console.error('Error creating widget config:', widgetError.code ?? 'no code')
        await supabase.from('services').delete().eq('id', service.id).eq('tenant_id', profile.tenant_id)
        return NextResponse.json({ error: { code: 'DB_ERROR', message: 'This service could not be saved. Nothing was created. Try again.' } }, { status: 500 })
      }
    }

    // Return service with pricing rules included
    const serviceWithPricing = {
      ...service,
      pricing_rules: pricingRules || {
        baseFee: 0,
        minimumCharge: 0,
        addons: [],
        multipliers: [],
        workSteps: workSteps || [],
      },
    }

    // T-224 (B1, B5): Murph's typical price for it is worked out after the response has gone; never waited for
    await murphAfterSave(profile.tenant_id, { serviceId: service.id })

    // `readiness` tells the page why a service it asked to be live was saved switched off
    return NextResponse.json({ service: serviceWithPricing, readiness: { state: readiness.state, problem: readiness.problem, undecided: readiness.undecided } }, { status: 201 })
  } catch (error) {
    console.error('Services POST error:', error)
    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } },
      { status: 500 }
    )
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
const routePOST = jsonRoute(POST)
export { routeGET as GET, routePOST as POST }
