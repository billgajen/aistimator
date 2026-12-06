/**
 * Quote intake (T-137): everything between "this request belongs to tenant X"
 * and "the job is queued", shared by the website widget route
 * (/api/public/quotes, tenant from the public key + bot checks) and the
 * business app route (/api/app/quotes, tenant from the signed-in user).
 *
 * Moved verbatim from the public route; the only behaviour switches are
 * `skipServiceMatch` (the business picked the service on site) and the
 * caller-supplied `source`.
 */

import { descriptionRequired } from '@/lib/contact-rules'
import { generateQuoteToken, getTokenExpiry } from '@/lib/tokens'
import { enqueueQuoteJob } from '@/lib/queue'
import { checkPlanLimit, claimPlanQuote, maybeNotifyLimitReached, maybeWarnFreeQuotesLeft, recordOverageQuote, releasePlanQuote } from '@/lib/plan-limits'
import type { PlanClaim } from '@/lib/plan-limits'
import { leadHoldContent, leadHeldMessage, notifyLeadHeld } from '@/lib/lead-hold'
import { markQuoteFailed } from '@/lib/failed-quote'
import { validateServiceMatch } from '@/lib/ai/service-matcher'
import type { MatchService } from '@/lib/ai/service-matcher'
import { DESCRIPTION_FIELD, decideServiceMatch, requestHasOwnContent } from '@/lib/service-match'
import { distanceOfTenant, getRegion, readNumberAnswers, resolveRegionContext, withServiceUnmatched, withinServiceArea } from '@qolumns/shared'
import { cleanCountryCode, countryOfMarket, postalOf } from '@qolumns/shared/src/countries'
import { customerPointFor } from '@/lib/place-lookup'
import type { ServiceSuggestion } from '@qolumns/shared'
import type { createAdminClient } from '@/lib/supabase/server'
import { checkRequestAssets } from './request-assets'

export interface CustomerInput {
  name: string
  /** T-151: optional when the business requires a phone number instead */
  email?: string
  phone?: string
}

export interface JobInput {
  address?: string
  postcodeOrZip?: string
  quantity?: number
  answers?: Array<{ fieldId: string; value: string | number | boolean | string[] }>
}

export interface QuoteIntakeInput {
  tenantId: string
  serviceId: string
  customer: CustomerInput
  job?: JobInput
  assetIds?: string[]
  source: Record<string, unknown>
  /** Business-created on site: the business chose the service, skip the AI service match */
  skipServiceMatch?: boolean
  /**
   * T-150: the owner's test request from setup (decided by the caller from a
   * server-issued token). Not limited by the plan and never counted.
   */
  isTest?: boolean
  /** T-153: a visitor's request to the public example business (outside any plan, never counted) */
  isDemo?: boolean
  /**
   * T-151 (public widget only): when the service asks no questions of its
   * own, the free-text description is required. WhatsApp/SMS don't set it.
   */
  requireDescriptionWithoutQuestions?: boolean
  /**
   * T-215 (a voice call only): the request cannot carry a photo, so the service's photo minimum is
   * not asked of it. Every other check is the same as for the form.
   */
  photosNotPossible?: boolean
}

export interface QuoteIntakeResult {
  status: number
  json: Record<string, unknown>
}

/** Same call shape as NextResponse.json, so the moved code reads unchanged */
function respond(json: Record<string, unknown>, init?: { status?: number }): QuoteIntakeResult {
  return { status: init?.status ?? 200, json }
}

export async function createQuoteSubmission(
  supabase: ReturnType<typeof createAdminClient>,
  input: QuoteIntakeInput
): Promise<QuoteIntakeResult> {
  const tenantId = input.tenantId

  // 2. Validate serviceId belongs to this tenant and is active
  const { data: service, error: serviceError } = await supabase
    .from('services')
    .select('id, name, document_type_default')
    .eq('id', input.serviceId)
    .eq('tenant_id', tenantId)
    .eq('active', true)
    .single()

  if (serviceError || !service) {
    return respond(
      { error: { code: 'INVALID_SERVICE', message: 'Service not found or not available' } },
      { status: 400 }
    )
  }

  // 3. Get tenant details for quote (moved up for service matching settings)
  const { data: tenant, error: tenantError } = await supabase
    .from('tenants')
    .select(
      'id, name, region, country, currency, unit_system, tax_enabled, tax_label, tax_rate, service_area_mode, service_area_values, service_area_base_lat, service_area_base_lng, service_area_radius, service_area_radius_unit'
    )
    .eq('id', tenantId)
    .single()

  if (tenantError || !tenant) {
    return respond(
      { error: { code: 'TENANT_NOT_FOUND', message: 'Tenant not found' } },
      { status: 500 }
    )
  }

  // T-226: the service area's distance part. Only for a business that set one (and whose base was
  // found), the customer's place is looked up, started now beside the steps below and read at step 5.
  // For every other business this is an answered promise: nothing waits.
  const areaCountry = cleanCountryCode((tenant as { country?: string | null }).country) ?? countryOfMarket((tenant as { region?: string | null }).region)
  const areaDistance = distanceOfTenant(tenant as Parameters<typeof distanceOfTenant>[0])
  const areaPoint = customerPointFor(areaDistance, { postcode: input.job?.postcodeOrZip, country: areaCountry })

  // 3b. The plan limit (T-101/T-102), read early. This first look only decides
  // which of the cheap steps below to skip for a request that will be held; the
  // decision that counts is the claim at step 9b (T-180), made and counted in
  // one step inside the database. Customer-facing wording stays neutral: the
  // business's billing state is never shown.
  const planLimit = await checkPlanLimit(supabase, tenantId)
  // T-150: a test request is outside the plan: never held, never metered.
  // T-153: so is a demo request (it also never counts as usage)
  const isTest = input.isTest === true
  const outsidePlan = isTest || input.isDemo === true
  // T-134 (AD-026): over the limit with overage off → capture as an unpriced
  // lead (never lose a submission); no AI runs, the business is told to upgrade.
  // T-180: the same for a business a platform admin has suspended.
  const expectHold = !outsidePlan && !planLimit.allowed && !planLimit.overageAvailable
  if (expectHold) {
    console.warn(
      planLimit.suspended
        ? '[Quotes] Business is suspended — capturing as held lead'
        : `[Quotes] Plan limit reached for tenant (${planLimit.used}/${planLimit.limit}) — capturing as held lead`
    )
  }

  // Get service matching settings (may not exist if migration not applied)
  const { data: tenantSettings } = await supabase
    .from('tenants')
    .select('service_match_mode, general_inquiry_enabled')
    .eq('id', tenantId)
    .single()

  // Use defaults if columns don't exist yet
  const serviceMatchMode = (tenantSettings?.service_match_mode as string) || 'medium'
  const generalInquiryEnabled = tenantSettings?.general_inquiry_enabled ?? true

  // 4. Service match (T-178): never a reason to stop a customer at submit.
  // The matcher is asked only when the description is the request's whole
  // content; a request with any answer, quantity or photo for the chosen
  // service goes ahead untouched. See lib/service-match.ts.
  let isGeneralInquiry = false
  let serviceSuggestion: ServiceSuggestion | null = null
  // T-225: the matcher was asked and gave no answer: nothing is guessed, the worker holds the quote for the business
  let serviceUnmatched = false
  const projectDescription = input.job?.answers?.find((a) => a.fieldId === DESCRIPTION_FIELD)
    ?.value as string | undefined
  const descriptionOnly = !requestHasOwnContent({
    answers: input.job?.answers,
    quantity: input.job?.quantity,
    assetIds: input.assetIds,
  })

  if (!expectHold && !input.skipServiceMatch && serviceMatchMode !== 'off' && projectDescription && descriptionOnly) {
    // Every active service, with what each covers, so the matcher judges on the business's own words
    const { data: allServices } = await supabase
      .from('services')
      .select('id, name, description, scope_includes, scope_excludes')
      .eq('tenant_id', tenantId)
      .eq('active', true)

    const offered: MatchService[] = ((allServices ?? []) as Array<{ id: string; name: string; description?: string | null; scope_includes?: string[] | null; scope_excludes?: string[] | null }>).map((s) => ({
      id: s.id,
      name: s.name,
      description: s.description,
      scopeIncludes: s.scope_includes,
      scopeExcludes: s.scope_excludes,
    }))
    const chosen = offered.find((s) => s.id === service.id)
    if (process.env.GEMINI_API_KEY && chosen) {
      const matchResult = await validateServiceMatch(projectDescription, chosen, offered, process.env.GEMINI_API_KEY)
      const decision = decideServiceMatch(matchResult, { mode: serviceMatchMode, generalInquiryEnabled })
      if (decision.kind === 'hold') {
        // Made on the service the customer chose; the worker holds the priced quote for the business
        serviceSuggestion = decision.suggestion
        console.log('[QuoteAPI] Description reads like another offered service: request kept on the chosen service and held for review')
      } else if (decision.kind === 'unmatched') {
        // Made on the service the customer chose, and held: "it matches" was never said (the failure is logged and alerted by the matcher)
        serviceUnmatched = true
        console.warn(`[QuoteAPI] The service could not be checked (${decision.why}): request kept on the chosen service and held for the business`)
      } else if (decision.kind === 'general_inquiry') {
        isGeneralInquiry = true
        console.log('[QuoteAPI] Description matches no offered service: saved as a general inquiry')
      } else if (decision.kind === 'not_available') {
        return respond(
          {
            error: {
              code: 'SERVICE_NOT_AVAILABLE',
              message: `Sorry, we don't currently offer services matching your description: '${projectDescription.slice(0, 100)}${projectDescription.length > 100 ? '...' : ''}'.`,
              reason: decision.reason,
            },
          },
          { status: 400 }
        )
      }
    }
  }

  // 5. Validate service area if configured
  // T-201: one rule for both kinds of area (@qolumns/shared, service-area.ts). "County/State" was
  // saved and never checked until then. A request is refused only when it is certainly outside;
  // no postal code and no address, or a place the rule cannot tell, is never refused.
  const outsideArea = !withinServiceArea({
    mode: tenant.service_area_mode as string,
    values: tenant.service_area_values as string[] | null,
    postcode: input.job?.postcodeOrZip,
    address: input.job?.address,
    areas: getRegion((tenant as { region?: string | null }).region).areas,
    // T-226: postcodes by the country's shape; inside the distance OR the list is inside
    postal: postalOf(areaCountry),
    distance: areaDistance,
    point: await areaPoint,
  })
  if (outsideArea) {
    return respond(
      { error: { code: 'OUTSIDE_SERVICE_AREA', message: 'Location is outside service area' } },
      { status: 400 }
    )
  }

  // 6. Validate required form fields from widget config.
  // T-129 (hardcore-test F4): fields live in TWO places — the global row
  // (service_id NULL, fields optionally scoped via a serviceId property) AND
  // a per-service row created by /api/services from compiled suggestedFields.
  // Validating only the global row let every per-service required field
  // through unanswered, which the engine then priced at quantity 1.
  type WidgetField = {
    fieldId: string
    label: string
    type?: string
    required: boolean
    serviceId?: string | null
    criticalForPricing?: boolean
  }
  const { data: widgetConfigRows } = await supabase
    .from('widget_configs')
    .select('service_id, config_json')
    .eq('tenant_id', tenantId)

  // General inquiries aren't bound to the selected service's form
  if (widgetConfigRows && widgetConfigRows.length > 0 && !isGeneralInquiry) {
    const fieldsToValidate: WidgetField[] = []
    for (const row of widgetConfigRows) {
      const fields = (row.config_json as { fields?: WidgetField[] } | null)?.fields
      if (!fields?.length) continue
      if (row.service_id === null) {
        // Global row: fields apply when unscoped or scoped to this service
        fieldsToValidate.push(
          ...fields.filter((f) => !f.serviceId || f.serviceId === input.serviceId)
        )
      } else if (row.service_id === input.serviceId) {
        fieldsToValidate.push(...fields)
      }
    }

    // T-234: a number answer given in words or with a unit is read by the shared converter into the question's unit
    if (input.job?.answers?.length) {
      const t = tenant as { region?: string | null; unit_system?: string | null }
      input.job.answers = readNumberAnswers(input.job.answers, fieldsToValidate, { system: resolveRegionContext(t).unitSystem, ukGallon: getRegion(t.region).code === 'GB' })
    }

    // Required fields OR criticalForPricing fields must be validated (dedupe by fieldId)
    const seen = new Set<string>()
    const requiredFields = fieldsToValidate.filter((f) => {
      if (!(f.required || f.criticalForPricing) || seen.has(f.fieldId)) return false
      seen.add(f.fieldId)
      return true
    })
    const answers = input.job?.answers || []
    const answerMap = new Map(answers.map((a) => [a.fieldId, a.value]))

    const missingFields: string[] = []
    const missingCriticalFields: string[] = []
    for (const field of requiredFields) {
      const value = answerMap.get(field.fieldId)
      const isEmpty =
        value === undefined ||
        value === null ||
        value === '' ||
        (Array.isArray(value) && value.length === 0) ||
        // a number field answered with non-numeric text is not an answer —
        // the engine would silently fall back to quantity 1
        (field.type === 'number' && !Number.isFinite(Number(value)))

      if (isEmpty) {
        if (field.criticalForPricing) {
          missingCriticalFields.push(field.label)
        } else if (field.required) {
          missingFields.push(field.label)
        }
      }
    }

    if (missingFields.length > 0 || missingCriticalFields.length > 0) {
      const allMissing = [...missingFields, ...missingCriticalFields]
      return respond(
        {
          error: {
            code: 'VALIDATION_ERROR',
            message:
              missingCriticalFields.length > 0
                ? `Missing critical fields for accurate pricing: ${missingCriticalFields.join(', ')}`
                : `Missing required fields: ${allMissing.join(', ')}`,
          },
        },
        { status: 400 }
      )
    }
  }

  // 6a. T-151: a service with no questions of its own needs the free-text
  // description (the business has nothing else to go on); with questions it
  // is optional. Counted from the same rows the widget shows.
  if (input.requireDescriptionWithoutQuestions && !isGeneralInquiry && !expectHold) {
    const questionIds = new Set<string>()
    for (const row of widgetConfigRows || []) {
      const fields = (row.config_json as { fields?: WidgetField[] } | null)?.fields || []
      for (const f of fields) {
        if (row.service_id === null ? !f.serviceId || f.serviceId === input.serviceId : row.service_id === input.serviceId) {
          questionIds.add(f.fieldId)
        }
      }
    }
    if (descriptionRequired(questionIds.size) && !(projectDescription || '').trim()) {
      return respond(
        { error: { code: 'VALIDATION_ERROR', message: 'Please describe the job.' } },
        { status: 400 }
      )
    }
  }

  // 6b. Validate photo requirements from service media config
  const { data: serviceWithMedia } = await supabase
    .from('services')
    .select('media_config')
    .eq('id', input.serviceId)
    .single()

  // T-215: a request made on a voice call cannot carry a photo, so the photo minimum is not asked
  // of it (the first live call's estimate was refused here, silently). The worker already prices a
  // request that came without the photos its service expects, and says so on the quote.
  if (serviceWithMedia?.media_config && !input.photosNotPossible) {
    const mediaConfig = serviceWithMedia.media_config as {
      minPhotos?: number
      requiredAngles?: Array<{ id: string; label: string }>
    }

    const assetCount = input.assetIds?.length || 0
    const minPhotos = mediaConfig.minPhotos || 0
    const requiredAngles = mediaConfig.requiredAngles || []

    if (assetCount < minPhotos) {
      return respond(
        {
          error: {
            code: 'VALIDATION_ERROR',
            message: `Please provide at least ${minPhotos} photo${minPhotos > 1 ? 's' : ''} for an accurate quote`,
          },
        },
        { status: 400 }
      )
    }

    // Note: We can't validate specific angles server-side without metadata
    // Only enforce requiredAngles if minPhotos > 0 (respects the business setting)
    if (minPhotos > 0 && requiredAngles.length > 0 && assetCount === 0) {
      return respond(
        {
          error: {
            code: 'VALIDATION_ERROR',
            message: `Please provide required photos: ${requiredAngles.map((a) => a.label).join(', ')}`,
          },
        },
        { status: 400 }
      )
    }
  }

  // 7. The files of a request (T-221). Each must be this business's own, a photo or a document, and
  // held by no request yet: a file that another customer's request already holds is theirs, and an id
  // sent again must not move it. When the check itself cannot be made the request is refused (it used
  // to go ahead unchecked).
  const assetCheck = await checkRequestAssets(supabase, tenantId, input.assetIds)
  if (!assetCheck.ok) {
    if (assetCheck.why === 'unavailable') {
      console.error('[Quotes] The files of a request could not be checked:', assetCheck.code)
      return respond({ error: { code: 'ASSETS_UNAVAILABLE', message: 'Your files could not be checked. Please try again.' } }, { status: 503 })
    }
    return respond(
      { error: { code: 'INVALID_ASSETS', message: 'One or more asset IDs are invalid' } },
      { status: 400 }
    )
  }
  const assetIds = assetCheck.ids

  // T-223 (F2): the demo business's "one photo at most" is cost control, and it was never checked
  // here: verify-t153 sent the same file twice, which the file check above used to refuse for
  // another reason. A demo request with more files than its service takes is refused. (Only the
  // demo: a business's own form already stops at its most, and its WhatsApp chat may bring more.)
  if (input.isDemo === true) {
    const most = Number((serviceWithMedia?.media_config as { maxPhotos?: unknown } | null | undefined)?.maxPhotos)
    if (Number.isFinite(most) && most > 0 && assetIds.length > most) {
      return respond({ error: { code: 'VALIDATION_ERROR', message: `This example takes ${most} photo${most === 1 ? '' : 's'} at most.` } }, { status: 400 })
    }
  }

  // 8. Create quote_request record
  const { data: quoteRequest, error: qrError } = await supabase
    .from('quote_requests')
    .insert({
      tenant_id: tenantId,
      service_id: input.serviceId,
      customer_name: input.customer.name,
      customer_email: input.customer.email,
      customer_phone: input.customer.phone || null,
      job_postcode: input.job?.postcodeOrZip || null,
      job_address: input.job?.address || null,
      job_quantity: input.job?.quantity || null,
      job_answers: input.job?.answers || [],
      asset_ids: assetIds,
      // T-178: a suggested service travels with the request; the worker reads it and holds the quote
      // T-225: so does the mark that the service could not be checked
      source_json: serviceSuggestion ? { ...input.source, serviceSuggestion } : serviceUnmatched ? withServiceUnmatched(input.source) : input.source,
    })
    .select()
    .single()

  if (qrError || !quoteRequest) {
    // by its code only (T-221): an error object can carry the row, and the row has the customer's details
    console.error('Failed to create quote request:', qrError?.code ?? 'unknown')
    return respond(
      { error: { code: 'CREATE_FAILED', message: 'Failed to create quote request' } },
      { status: 500 }
    )
  }

  // 9. Generate token for quote view URL
  const { token, hash } = generateQuoteToken()
  const tokenExpiry = getTokenExpiry(30) // 30 days

  // 9b. T-180 (AD-063): is this a priced quote? Decided AND counted in one step
  // inside the database, so requests arriving together cannot pass a limit that
  // has one place left, and none is lost from the count. One request is one
  // quote, however many services it comes to carry (T-179).
  let claim: PlanClaim | null = null
  if (!outsidePlan && !expectHold) claim = await claimPlanQuote(supabase, tenantId)
  const limitHold = !outsidePlan && (expectHold || claim?.claimed === false)
  const holdStatus = claim?.status ?? planLimit
  if (limitHold && !expectHold) {
    console.warn(`[Quotes] Limit reached at the claim (${holdStatus.used}/${holdStatus.limit}) — capturing as held lead`)
  }

  // 10. Create quote record with status 'queued'
  // For general inquiries, use the selected service's document type but mark status as ready
  const { data: quote, error: quoteError } = await supabase
    .from('quotes')
    .insert({
      tenant_id: tenantId,
      quote_request_id: quoteRequest.id,
      service_id: input.serviceId,
      customer_json: {
        name: input.customer.name,
        email: input.customer.email,
        phone: input.customer.phone,
      },
      pricing_json: {
        currency: tenant.currency,
        subtotal: 0,
        taxLabel: tenant.tax_enabled ? tenant.tax_label : undefined,
        // DB stores rate as decimal (0.20 = 20%), display expects whole number (20 = 20%)
        taxRate: tenant.tax_enabled ? (tenant.tax_rate || 0) * 100 : undefined,
        taxAmount: 0,
        total: 0,
        breakdown: isGeneralInquiry
          ? [{ description: 'General Inquiry - Manual review required', amount: 0 }]
          : [],
      },
      document_type: service.document_type_default,
      is_general_inquiry: isGeneralInquiry,
      is_test: isTest,
      content_json: limitHold
        ? leadHoldContent(tenant.name)
        : isGeneralInquiry
          ? {
              title: 'General Inquiry',
              intro: `Thank you for your inquiry. Our team will review your request and get back to you shortly.`,
              scope: projectDescription || 'No description provided',
            }
          : {},
      status: limitHold ? 'pending_review' : isGeneralInquiry ? 'sent' : 'queued',
      quote_token_hash: hash,
      token_expires_at: tokenExpiry.toISOString(),
    })
    .select('id')
    .single()

  if (quoteError || !quote) {
    console.error('Failed to create quote:', quoteError?.code ?? 'unknown')
    // The quote was counted but could not be saved: give the count back
    if (claim) await releasePlanQuote(supabase, tenantId, claim)
    // Clean up quote request
    await supabase.from('quote_requests').delete().eq('id', quoteRequest.id)
    return respond(
      { error: { code: 'CREATE_FAILED', message: 'Failed to create quote' } },
      { status: 500 }
    )
  }

  // 11. Update assets to link to this quote request. T-221: only this business's own files, and only
  // ones no request holds yet (a file linked in the moment since the check stays where it is).
  if (assetIds.length > 0) {
    const { error: linkError } = await supabase
      .from('assets')
      .update({ quote_request_id: quoteRequest.id })
      .eq('tenant_id', tenantId)
      .is('quote_request_id', null)
      .in('id', assetIds)

    if (linkError) {
      // by its code only: an error object can carry the row
      console.error(`[Quotes] Failed to link assets to quote request ${quoteRequest.id}:`, linkError.code ?? 'unknown')
      // Don't fail the request — asset_ids are also stored on quote_request as a fallback
    }
  }

  // 12. Held leads (T-134) are not priced, so they don't consume the plan
  if (limitHold) {
    // A suspended business is not told to "pick a plan": the hold is ours, not its plan's
    if (!holdStatus.suspended) {
      await notifyLeadHeld({
        tenantId,
        businessName: tenant.name,
        customerName: input.customer.name,
        serviceName: service.name,
        quoteId: quote.id,
        used: holdStatus.used,
        limit: holdStatus.limit,
        per: holdStatus.per,
      })
    }
    const appUrlHeld = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'
    return respond({
      quoteId: quote.id,
      status: 'held',
      isGeneralInquiry: false,
      message: leadHeldMessage(tenant.name),
      quoteViewUrl: `${appUrlHeld}/q/${quote.id}?token=${token}`,
      tokenExpiresAt: tokenExpiry.toISOString(),
    })
  }

  // 12a. The quote was counted by the claim at 9b (T-150: never for tests; T-180: no
  // separate "add one" step). Tell the business, once each: two free quotes left, and
  // the last quote of the allowance or the month used (T-101).
  if (claim?.claimed) {
    await maybeWarnFreeQuotesLeft(supabase, tenantId, tenant.name, claim.status)
    await maybeNotifyLimitReached(supabase, tenantId, tenant.name)
  }

  // 12c. Meter this quote to Stripe when it's beyond the plan limit (T-102).
  // Uses the quote ID as the idempotency identifier — retries can't double-bill.
  if (claim?.overage) {
    await recordOverageQuote(claim.status, quote.id)
  }

  // 13. Enqueue job for processing (skip for general inquiries - they need manual review)
  let queueFailed = false
  if (!isGeneralInquiry) {
    try {
      await enqueueQuoteJob({
        quoteId: quote.id,
        quoteRequestId: quoteRequest.id,
        tenantId: tenantId,
        timestamp: Date.now(),
        quoteToken: token, // Pass token for email links
      })
    } catch (queueError) {
      console.error(`[Quotes] Failed to enqueue quote ${quote.id}:`, queueError)
      queueFailed = true
      // T-178: marked failed and the business emailed. (This used to write a
      // column that does not exist, so the quote stayed "queued" for ever.)
      await markQuoteFailed(supabase, quote.id, 'The request was saved but could not be handed to the pricing worker')
    }
  } else {
    // For general inquiries, mark as ready (no AI processing needed)
    await supabase.from('quotes').update({ status: 'sent' }).eq('id', quote.id)
  }

  // 14. Build response
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'
  const quoteViewUrl = `${appUrl}/q/${quote.id}?token=${token}`

  return respond({
    quoteId: quote.id,
    status: isGeneralInquiry ? 'sent' : queueFailed ? 'failed' : 'queued',
    isGeneralInquiry,
    quoteViewUrl,
    tokenExpiresAt: tokenExpiry.toISOString(),
    ...(queueFailed && { warning: 'Your request is saved. The business will be in touch about your estimate.' }),
  })
}
