import { calendarOpen } from '@/lib/calendar-open'
import { assistantOpen } from '@/lib/assistant-open'
import { photoChoiceProblem, pricedStepsOf, stepsAsSaved } from '@qolumns/shared'
import { draftAsSaved } from '@/lib/service-rows'
import { cleanTypicalJob } from '@/lib/assistant/typical-job'
import { NOT_PRICED_LABEL, cleanPricingSource, isServiceTimeNeeded, requireDrivingQuestions, serviceReadiness, type MatchField } from '@qolumns/shared'
import { createClient } from '@/lib/supabase/server'
import { normalizeFieldOption } from '@/lib/field-options'
import { questionsOf } from '@/lib/service-fields'
import { priceLinesProblem } from '@/lib/service-questions'
import { photosRequired } from '@/lib/photos-required'
import { type NextRequest, NextResponse } from 'next/server'
import type {
  ServiceMediaConfig,
  WorkStepConfig,
  ExpectedSignalConfig,
  ServiceDraftConfig,
} from '@qolumns/shared'
import { jsonRoute } from '@/lib/api-route'
import { murphAfterSave } from '@/lib/assistant/after-save'

/**
 * GET /api/services/[id]
 * Get a single service by ID
 */
async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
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

    // Fetch service with pricing rules
    const { data: service, error: serviceError } = await supabase
      .from('services')
      .select(`
        *,
        service_pricing_rules (
          rules_json
        )
      `)
      .eq('id', id)
      .eq('tenant_id', profile.tenant_id)
      .single()

    if (serviceError || !service) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Service not found' } },
        { status: 404 }
      )
    }

    // Transform to include pricing_rules at top level for frontend compatibility
    const pricingRule = Array.isArray(service.service_pricing_rules)
      ? service.service_pricing_rules[0]
      : service.service_pricing_rules
    const serviceWithPricing = {
      ...service,
      pricing_rules: pricingRule?.rules_json || null,
      service_pricing_rules: undefined,
    }

    return NextResponse.json({ service: serviceWithPricing })
  } catch (error) {
    console.error('Service GET error:', error)
    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } },
      { status: 500 }
    )
  }
}

/**
 * PATCH /api/services/[id]
 * Update a service
 */
async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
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
    const body = await request.json()
    const {
      name,
      description,
      active,
      autoSend,
      holdUntilApproved,
      timeNeeded,
      typicalJob,
      scopeIncludes,
      scopeExcludes,
      defaultAssumptions,
      mediaConfig,
      workSteps,
      expectedSignals,
      pricingRules,  // BUG-003 FIX: Extract pricingRules from request body
      pricingSource,
      showUnpriced,
    } = body as {
      /** T-222: what the business told us about this service's prices, kept with the service */
      pricingSource?: unknown
      /** T-222: the business chose to switch a "Not priced" service on anyway (its requests are then held, and no price is sent) */
      showUnpriced?: boolean
      name?: string
      description?: string | null
      active?: boolean
      /** T-146: send quotes without business review */
      autoSend?: boolean
      /** T-147: hide the estimate until approved */
      holdUntilApproved?: boolean
      /** T-213: "Time to allow", a key from the shared list; kept only for a business the calendar is open for */
      timeNeeded?: string
      /** T-214: "Typical job": the answers the assistant's typical price is worked out from; kept only for a business the assistant is open for */
      typicalJob?: unknown
      scopeIncludes?: string[]
      scopeExcludes?: string[]
      defaultAssumptions?: string[]
      mediaConfig?: ServiceMediaConfig
      workSteps?: WorkStepConfig[]
      expectedSignals?: ExpectedSignalConfig[]
      draftConfig?: ServiceDraftConfig | null
      // BUG-003 FIX: Type for pricingRules
      pricingRules?: {
        baseFee?: number
        minimumCharge?: number
        addons?: Array<{
          id: string
          label: string
          price: number
          description?: string
        }>
        multipliers?: Array<{
          id: string
          label: string
          conditions: Array<{ signalKey: string; operator: string; value: string | number | boolean }>
          multiplier: number
        }>
        workSteps?: WorkStepConfig[]
        /** T-222: the business ticked "This is one flat price for every job" */
        flatPriceConfirmed?: boolean
      }
    }
    let draftConfig = (body as { draftConfig?: ServiceDraftConfig | null }).draftConfig

    // T-201: a fixed line ticked "Only include when condition is met" with no question could never
    // be charged, so it is not saved; the answer says which line and what is missing
    const linesProblem = priceLinesProblem(pricingRules?.workSteps ?? workSteps)
    if (linesProblem) {
      return NextResponse.json({ error: { code: 'INVALID_INPUT', message: linesProblem } }, { status: 400 })
    }

    // ---------------------------------------------------------------------------------------
    // T-222: what the service is now, and what it would be after this save. A live service is
    // never left without a working price (item 12), or with a price line that cannot work (item
    // 14); and every question a price is worked out from is saved as required (item 17). A question
    // that changes no price is reported back (`undecided`, item 15) for the review to hold the
    // business at; it does not by itself stop a save. Checked on every save, by the same shared
    // functions as everywhere else.
    // ---------------------------------------------------------------------------------------
    const { data: current } = await supabase
      .from('services')
      .select('id, active, work_steps, expected_signals, draft_config, media_config, service_pricing_rules ( rules_json )')
      .eq('id', id)
      .eq('tenant_id', profile.tenant_id)
      .maybeSingle()
    if (!current) {
      return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Service not found' } }, { status: 404 })
    }
    // its questions, wherever they are kept: the editor's list, its own row of the form's settings, and the business-wide row
    const { data: formRows } = await supabase.from('widget_configs').select('service_id, config_json').eq('tenant_id', profile.tenant_id).or(`service_id.eq.${id},service_id.is.null`)
    const formOf = (serviceId: string | null) => (((formRows ?? []) as Array<{ service_id: string | null; config_json: { fields?: MatchField[] } | null }>).find((row) => row.service_id === serviceId)?.config_json?.fields ?? [])
    const form = { own: formOf(id), shared: formOf(null) }
    type Rules = NonNullable<Parameters<typeof serviceReadiness>[0]['rules']>
    const ruleRow = Array.isArray(current.service_pricing_rules) ? current.service_pricing_rules[0] : current.service_pricing_rules
    const currentRules = ((ruleRow as { rules_json?: Rules } | null)?.rules_json ?? {}) as Rules
    const currentFields = questionsOf(id, (current.draft_config as ServiceDraftConfig | null)?.suggestedFields as MatchField[] | undefined, form)

    const nextRules: Rules = pricingRules
      ? ({
          baseFee: pricingRules.baseFee ?? 0,
          minimumCharge: pricingRules.minimumCharge ?? 0,
          multipliers: pricingRules.multipliers || [],
          workSteps: pricingRules.workSteps || workSteps || [],
          flatPriceConfirmed: pricingRules.flatPriceConfirmed === true,
        } as unknown as Rules)
      : currentRules
    const nextServiceSteps = workSteps !== undefined ? workSteps : (current.work_steps as WorkStepConfig[] | null)
    const nextSignals = expectedSignals !== undefined ? expectedSignals : ((current.expected_signals as ExpectedSignalConfig[] | null) ?? [])
    const stepsPricedFrom = pricedStepsOf(nextServiceSteps, nextRules.workSteps as WorkStepConfig[] | undefined)
    if (draftConfig) {
      const required = requireDrivingQuestions({ workSteps: stepsPricedFrom, fields: draftConfig.suggestedFields ?? [], multipliers: nextRules.multipliers ?? [], expectedSignals: nextSignals })
      draftConfig = { ...draftConfig, suggestedFields: required.fields }
    }
    // a draft sent with this save replaces the editor's list and the service's own row; the business-wide questions stay
    const nextFields = draftConfig !== undefined ? questionsOf(id, (draftConfig?.suggestedFields ?? []) as MatchField[], { shared: form.shared }) : currentFields
    const before = serviceReadiness({ rules: currentRules, workSteps: current.work_steps as WorkStepConfig[] | null, fields: currentFields, expectedSignals: (current.expected_signals as ExpectedSignalConfig[] | null) ?? [] })
    const after = serviceReadiness({ rules: nextRules, workSteps: nextServiceSteps, fields: nextFields, expectedSignals: nextSignals })
    const changesPricing = pricingRules !== undefined || workSteps !== undefined || draftConfig !== undefined || expectedSignals !== undefined
    const wantsActive = active !== undefined ? Boolean(active) : current.active === true
    let switchedOff = false

    if (wantsActive && after.state === 'check_questions' && (changesPricing || active === true)) {
      // the sentence names the line or the question, and says what to do
      return NextResponse.json({ error: { code: 'NOT_READY', message: after.problem } }, { status: 400 })
    }
    if (active === true && !after.priced && showUnpriced !== true) {
      return NextResponse.json(
        { error: { code: 'NOT_PRICED', message: `This service is "${NOT_PRICED_LABEL}": it has no prices yet. Set its prices to switch it on.` } },
        { status: 400 }
      )
    }

    // T-223 (B2): never a service that cannot be priced without a photo while its photos are optional.
    // Asked only of a save that touches the photo settings, the prices or the questions (renaming a
    // service or switching it off is never stopped by this). A service saved before photo settings
    // existed asks for one photo, as it always has.
    if (mediaConfig !== undefined || changesPricing) {
      const sentPhotos = mediaConfig && typeof mediaConfig === 'object' ? (mediaConfig as { minPhotos?: unknown }).minPhotos : undefined
      const nextMinPhotos = sentPhotos !== undefined ? photosRequired(sentPhotos) : photosRequired((current.media_config as { minPhotos?: unknown } | null)?.minPhotos, 1)
      const photoProblem = photoChoiceProblem({ minPhotos: nextMinPhotos, workSteps: stepsPricedFrom, fields: nextFields, expectedSignals: nextSignals })
      if (photoProblem) {
        return NextResponse.json({ error: { code: 'PHOTO_NEEDED', message: photoProblem } }, { status: 400 })
      }
    }

    // Build update object
    const updates: Record<string, unknown> = {}
    if (name !== undefined) {
      if (typeof name !== 'string' || name.trim().length === 0) {
        return NextResponse.json(
          { error: { code: 'INVALID_INPUT', message: 'Service name cannot be empty' } },
          { status: 400 }
        )
      }
      updates.name = name.trim()
    }
    if (description !== undefined) {
      updates.description = description
    }
    if (active !== undefined) {
      updates.active = Boolean(active)
    } else if (current.active === true && before.priced && !after.priced) {
      // T-222: this save took the service's last price away. It is switched off with the save, and the answer says so.
      updates.active = false
      switchedOff = true
    }
    if (pricingSource !== undefined) {
      updates.pricing_source_json = cleanPricingSource(pricingSource)
    }
    if (typeof autoSend === 'boolean') {
      updates.auto_send = autoSend
      // T-147: one mode at a time — sending automatically clears the hold
      if (autoSend) updates.hold_until_approved = false
    }
    if (typeof holdUntilApproved === 'boolean' && autoSend !== true) {
      updates.hold_until_approved = holdUntilApproved
      if (holdUntilApproved && autoSend === undefined) updates.auto_send = false
    }
    if (typicalJob !== undefined && assistantOpen(profile.tenant_id)) {
      updates.typical_job_json = cleanTypicalJob(typicalJob)
    }
    if (isServiceTimeNeeded(timeNeeded) && calendarOpen(profile.tenant_id)) {
      updates.time_needed = timeNeeded
    }
    // T-189: a `documentTypeDefault` from an older caller is ignored: there is one document style
    if (scopeIncludes !== undefined) {
      updates.scope_includes = scopeIncludes
    }
    if (scopeExcludes !== undefined) {
      updates.scope_excludes = scopeExcludes
    }
    if (defaultAssumptions !== undefined) {
      updates.default_assumptions = defaultAssumptions
    }
    // Note: detection_keywords and prompt_context are auto-generated by the worker, not updated from UI
    if (mediaConfig !== undefined) {
      // T-204: "Photos required" is 0 to 8 (0 = photos are optional), whatever was sent
      updates.media_config = mediaConfig && typeof mediaConfig === 'object' ? { ...mediaConfig, minPhotos: photosRequired((mediaConfig as { minPhotos?: unknown }).minPhotos) } : mediaConfig
    }
    if (workSteps !== undefined) {
      // T-225 (B1): what a measured line is charged on is stored cleaned, and only on a measured line
      updates.work_steps = stepsAsSaved(workSteps)
    }
    if (expectedSignals !== undefined) {
      updates.expected_signals = expectedSignals
    }
    if (draftConfig !== undefined) {
      updates.draft_config = draftAsSaved(draftConfig)
      if (draftConfig) {
        updates.draft_config_generated_at = new Date().toISOString()
      }
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json(
        { error: { code: 'INVALID_INPUT', message: 'No valid fields to update' } },
        { status: 400 }
      )
    }

    // T-222: the prices first. When they cannot be saved nothing of the service is changed, and the
    // business is told (it used to be "logged, and the request not failed").
    if (pricingRules) {
      const { error: pricingError } = await supabase
        .from('service_pricing_rules')
        .upsert({
          tenant_id: profile.tenant_id,
          service_id: id,
          rules_json: {
            baseFee: pricingRules.baseFee ?? 0,
            minimumCharge: pricingRules.minimumCharge ?? 0,
            addons: pricingRules.addons || [],
            multipliers: pricingRules.multipliers || [],
            workSteps: stepsAsSaved(pricingRules.workSteps || workSteps || []),
            ...(pricingRules.flatPriceConfirmed === true && { flatPriceConfirmed: true }),
          },
        }, { onConflict: 'service_id' })

      if (pricingError) {
        console.error('[API] Failed to update pricing rules:', pricingError.code ?? 'no code')
        return NextResponse.json({ error: { code: 'DB_ERROR', message: 'Your prices could not be saved. Nothing was changed. Try again.' } }, { status: 500 })
      }
    }

    // Update service
    const { data: service, error: updateError } = await supabase
      .from('services')
      .update(updates)
      .eq('id', id)
      .eq('tenant_id', profile.tenant_id)
      .select()
      .single()

    if (updateError) {
      console.error('Error updating service:', updateError)
      return NextResponse.json(
        { error: { code: 'DB_ERROR', message: 'Failed to update service' } },
        { status: 500 }
      )
    }

    if (!service) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Service not found' } },
        { status: 404 }
      )
    }

    // Sync widget_configs with the service's questions. T-201: whenever the draft is sent, not only
    // when it holds questions, so removing the last question takes it off the customer's form too
    // (a service with no form settings yet and no questions still gets no row).
    if (draftConfig !== undefined) {
      const widgetFields = (draftConfig?.suggestedFields ?? []).map((f) => ({
        fieldId: f.fieldId,
        label: f.label,
        type: f.type === 'dropdown' ? 'select' : f.type === 'boolean' ? 'boolean' : f.type,
        required: f.required || f.criticalForPricing || false,
        placeholder: f.helpText || undefined,
        helpText: f.helpText || undefined,
        criticalForPricing: f.criticalForPricing || false,
        mapsToSignal: f.mapsToSignal || undefined,
        // T-222: "information only" is the business's own decision about a question that changes no price
        ...(f.infoOnly === true && { infoOnly: true }),
        ...(f.options && f.options.length > 0 && {
          options: f.options.map(normalizeFieldOption),
        }),
      }))

      // Check if widget config already exists for this service
      const { data: existingConfig } = await supabase
        .from('widget_configs')
        .select('id, config_json')
        .eq('service_id', id)
        .eq('tenant_id', profile.tenant_id)
        .single()

      if (existingConfig) {
        // Update existing config, preserving files settings
        const existingJson = existingConfig.config_json as Record<string, unknown> | null
        const { error: widgetError } = await supabase
          .from('widget_configs')
          .update({
            config_json: {
              fields: widgetFields,
              files: (existingJson as { files?: unknown })?.files || { minPhotos: 1, maxPhotos: 8, maxDocs: 3 },
            },
          })
          .eq('id', existingConfig.id)

        if (widgetError) {
          console.error('[API] Failed to update widget config:', widgetError)
        }
      } else if (widgetFields.length > 0) {
        // Insert new widget config
        const { error: widgetError } = await supabase.from('widget_configs').insert({
          tenant_id: profile.tenant_id,
          service_id: id,
          config_json: {
            fields: widgetFields,
            files: mediaConfig || { minPhotos: 1, maxPhotos: 8, maxDocs: 3 },
          },
        })

        if (widgetError) {
          console.error('[API] Failed to create widget config:', widgetError)
        }
      }
    }

    // Return service with pricing rules included
    const serviceWithPricing = {
      ...service,
      pricing_rules: pricingRules || null,
    }

    // T-224 (B1, B5): Murph's typical price for it is worked out after the response has gone; never waited for
    await murphAfterSave(profile.tenant_id, { serviceId: id })

    // `readiness` is what the service is after this save; `switchedOff` says the save itself switched it off
    return NextResponse.json({ service: serviceWithPricing, readiness: { state: after.state, problem: after.problem, undecided: after.undecided }, ...(switchedOff && { switchedOff: true }) })
  } catch (error) {
    console.error('Service PATCH error:', error)
    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } },
      { status: 500 }
    )
  }
}

/**
 * DELETE /api/services/[id]
 * Delete a service
 */
async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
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

    // Check if service has quotes
    const { count: quoteCount } = await supabase
      .from('quotes')
      .select('id', { count: 'exact', head: true })
      .eq('service_id', id)

    if (quoteCount && quoteCount > 0) {
      return NextResponse.json(
        {
          error: {
            code: 'HAS_QUOTES',
            message: 'Cannot delete service with existing quotes. Disable it instead.',
          },
        },
        { status: 400 }
      )
    }

    // Delete service (pricing rules will cascade)
    const { data: deleted, error: deleteError } = await supabase
      .from('services')
      .delete()
      .eq('id', id)
      .eq('tenant_id', profile.tenant_id)
      .select('id')

    // T-221: a service that is not this business's (or is not there) was never deleted, and the answer no longer says it was
    if (!deleteError && (deleted ?? []).length === 0) {
      return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Service not found' } }, { status: 404 })
    }

    if (deleteError) {
      console.error('Error deleting service:', deleteError)
      return NextResponse.json(
        { error: { code: 'DB_ERROR', message: 'Failed to delete service' } },
        { status: 500 }
      )
    }

    // T-224 (B5): a call's tools are not given the deleted service again
    await murphAfterSave(profile.tenant_id)

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Service DELETE error:', error)
    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } },
      { status: 500 }
    )
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
const routePATCH = jsonRoute(PATCH)
const routeDELETE = jsonRoute(DELETE)
export { routeGET as GET, routePATCH as PATCH, routeDELETE as DELETE }
