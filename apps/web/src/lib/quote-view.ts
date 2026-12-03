import type { SupabaseClient } from '@supabase/supabase-js'
import { quoteTokenFilter } from '@/lib/tokens'
import { answerNamedLineLabel, answerToCustomerOf, localMoneyInLabel, chosenBrandColor, type AnswerToCustomer } from '@qolumns/shared'
import { businessIsAsked, isMadeByBusiness, isQuoteProcessing, isShownEarly, customerEstimateRange, customerRangeAllowed, customerSeesNoFigure, reviewModeOf, canCustomerDecide, displaySectionsForCustomer, alsoAskedOf, alsoAskedWithStates, addedSections, roomScanOfAnswers, customerRoomScanView, customerCanDownloadPdf } from '@qolumns/shared'
import { resolveCountryContext } from '@qolumns/shared/src/countries'
import { createHash } from 'crypto'
import { isR2Configured } from '@/lib/r2'
import { hasCustomBranding } from '@/lib/plan-features'
import { customerReadLines } from '@/lib/customer-read'
import { customerTerms } from '@/lib/quote-terms'
import { quotePdfCanBeMade } from '@/lib/quote-pdf'
import { pricingForCustomerView } from '@/lib/quote-sections-service'
import { calendarOpen } from '@/lib/calendar-open'
import { assistantOpen } from '@/lib/assistant-open'
import { assistantForCustomer } from '@/lib/assistant/settings'
import { customerCalendarView } from '@/lib/calendar/customer'
import type {
  QuoteViewResponse,
  QuoteViewBusiness,
  QuoteViewCustomer,
  QuoteViewAsset,
  CombinedPricing,
  QuoteContent,
  CrossServicePricing,
  SignalRecommendation,
} from '@qolumns/shared'
import { ownLogoKey } from '@/lib/tenant-assets'
import { logoAddress } from '@/lib/logo-address'

/**
 * What a customer is shown of their quote. ONE reader, with ONE set of rules for who may read it
 * (the quote's id AND its token, and a token that has not run out): GET /api/public/quotes/:quoteId
 * uses it, and so does the page itself for its first read on the server (T-224, C3:
 * app/q/[quoteId]/page.tsx). Moved here unchanged from the route.
 *
 * It does ONE thing besides reading: it records that the customer has seen the quote (`viewed_at`,
 * and `sent` becomes `viewed`). That is done only when the reader asks for it (`recordView`) and
 * the read is not a quiet status check (`poll`). The route asks for it, exactly as before. The
 * page's read on the server never does: a server render happens for every mail scanner and
 * link-preview robot that opens the link without running the page, and none of them is the
 * customer. Nothing else here writes, sends or counts anything.
 *
 * Server only.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

export interface QuoteViewRead {
  quoteId: string
  token: string
  /** A quiet status check (`?poll=1`): never a view, and no answer from the business is looked up */
  poll?: boolean
  /** Record that the customer has seen it. True for the browser's own read; false for the server's first read. */
  recordView: boolean
}

export type QuoteViewResult =
  | { status: 200; body: QuoteViewResponse }
  | { status: 404 | 410; body: { error: { code: string; message: string } } }

const failed = (status: 404 | 410, code: string, message: string): QuoteViewResult => ({ status, body: { error: { code, message } } })

/** Read a quote for its customer. Throws only what a read throws (the route answers that as a 500). */
export async function readQuoteView(supabase: Db, options: QuoteViewRead): Promise<QuoteViewResult> {
  const { quoteId, token } = options

  // Hash the token to compare with stored hash
  const tokenHash = createHash('sha256').update(token).digest('hex')

  // Fetch quote with token validation
  const { data: quote, error: quoteError } = await supabase
    .from('quotes')
    .select(`
      *,
      pdf_asset_id,
      tenants!tenant_id (
        id,
        name,
        region,
        country,
        currency,
        unit_system,
        template_json,
        branding_json,
        default_terms_text
      ),
      services!service_id (
        id,
        name,
        auto_send,
        hold_until_approved
      ),
      quote_requests!quote_request_id (
        id,
        asset_ids,
        source_json,
        job_answers
      )
    `)
    .eq('id', quoteId)
    .or(quoteTokenFilter(tokenHash))
    .single()

  if (quoteError || !quote) {
    return failed(404, 'QUOTE_NOT_FOUND', 'Quote not found or invalid token')
  }

  // Check token expiry
  if (quote.token_expires_at && new Date(quote.token_expires_at) < new Date()) {
    return failed(410, 'TOKEN_EXPIRED', 'Quote link has expired')
  }

  // Update viewed_at if not already set.
  // Skip when this is a background status poll (T-108) — the widget polls
  // after submission and must not count as the customer viewing the quote.
  // T-224 (C3): and skip when the reader says so (`recordView: false`): the page's first read on the
  // server. That read happens for every email scanner and link-preview robot that opens the link, none
  // of which is the customer; the view is recorded, as it always was, by the read the customer's own
  // browser makes once the page is running.
  const isStatusPoll = options.poll === true
  // Queue path: opening the page before the worker has priced the quote is
  // not a view of the estimate (it would also block the later sent → viewed).
  // T-147: a view never moves a quote off pending_review (only `sent` moves,
  // to `viewed`). A customer who opened the estimate before approval already
  // has viewed_at, so the first view after approval must still record
  // sent → viewed.
  if (options.recordView && !isStatusPoll && !isQuoteProcessing(quote.status) && (!quote.viewed_at || quote.status === 'sent')) {
    await supabase
      .from('quotes')
      .update({
        ...(!quote.viewed_at && { viewed_at: new Date().toISOString() }),
        status: quote.status === 'sent' ? 'viewed' : quote.status
      })
      .eq('id', quoteId)
  }

  // Fetch assets if any
  const assetIds = (quote.quote_requests as { asset_ids: string[] })?.asset_ids || []
  let assets: QuoteViewAsset[] = []

  if (assetIds.length > 0) {
    // T-221: only this business's own files are ever listed on its quote
    const { data: assetRecords } = await supabase
      .from('assets')
      .select('id, type, file_name')
      .eq('tenant_id', quote.tenant_id)
      .in('id', assetIds)

    if (assetRecords) {
      const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'
      assets = assetRecords.map((asset) => ({
        assetId: asset.id,
        type: asset.type === 'image' ? 'image' : 'document',
        viewUrl: `${appUrl}/api/public/assets/${asset.id}?token=${token}`,
        ...(asset.type === 'image' && { smallUrl: `${appUrl}/api/public/assets/${asset.id}?token=${token}&size=small` }),
      }))
    }
  }

  // Build response
  const tenant = quote.tenants as {
    id: string
    name: string
    region?: string | null
    country?: string | null
    currency?: string | null
    unit_system?: string | null
    template_json: Record<string, unknown> | null
    default_terms_text?: string | null
    branding_json: {
      logoAssetId?: string | null
      primaryColor?: string
      footerNotes?: string | null
      tagline?: string | null
      phone?: string | null
      email?: string | null
      website?: string | null
    } | null
  }
  // T-179: a part the customer added whose service holds until approved has
  // no price for them yet. It is left out of every figure below, so the rest
  // of the quote reads exactly as it did before they added it.
  const fullPricing = quote.pricing_json as CombinedPricing
  const { pricing, awaiting: awaitingParts } = await pricingForCustomerView(supabase, {
    tenant_id: quote.tenant_id as string,
    service_id: quote.service_id as string,
    status: quote.status,
    pricing_json: fullPricing,
  })
  const content = quote.content_json as QuoteContent & {
    validityDays?: number
    crossServicePricing?: CrossServicePricing[]
    signalRecommendations?: SignalRecommendation[]
  }
  const customer = quote.customer_json as { name: string; email?: string | null; phone?: string | null }

  // Tenant branding: logo, colour, footer notes. T-224 (D4): the logo's own lasting address
  // (lib/logo-address.ts), which a browser can keep; it used to be a freshly signed storage address.
  const brandingJson = tenant.branding_json || {}
  let logoUrl: string | undefined
  if (brandingJson.logoAssetId && isR2Configured()) {
    // T-221: the logo is looked up by this business as well as by its id
    const logoKey = await ownLogoKey(supabase, quote.tenant_id, brandingJson.logoAssetId)
    if (logoKey) logoUrl = logoAddress(brandingJson.logoAssetId) ?? undefined
  }

  const business: QuoteViewBusiness = {
    name: tenant.name,
    logoUrl,
    tagline: brandingJson.tagline ?? null,
    phone: brandingJson.phone ?? null,
    email: brandingJson.email ?? null,
    website: brandingJson.website ?? null,
  }

  // White-label: Growth/Pro (custom_branding) drop the Qolumns badge
  const whiteLabel = await hasCustomBranding(supabase, tenant.id)

  const customerView: QuoteViewCustomer = {
    name: customer.name,
    phone: customer.phone ?? null,
    hasEmail: Boolean(customer.email && customer.email.trim()),
  }

  // Calculate validity date
  let validUntil: string | undefined
  if (content.validityDays && quote.sent_at) {
    const sentDate = new Date(quote.sent_at)
    sentDate.setDate(sentDate.getDate() + content.validityDays)
    validUntil = sentDate.toISOString()
  }

  const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'

  // Build actions object
  const actions: QuoteViewResponse['actions'] = {
    acceptUrl: `${appUrl}/api/public/quotes/${quoteId}/accept`,
    // payUrl would be added when Stripe is integrated
  }

  // T-204: "Download PDF" once the quote has gone to the customer as final (customerCanDownloadPdf:
  // never while it waits for the business, T-201 item 18). The customer no longer depends on the
  // business having made the document: with none yet, the PDF's own address makes it on the first
  // download. So the link is given when a PDF exists or one can be made here.
  if (customerCanDownloadPdf(quote.status) && awaitingParts.length === 0 && (quote.pdf_asset_id || quotePdfCanBeMade())) {
    actions.pdfUrl = `${appUrl}/api/public/quotes/${quoteId}/pdf?token=${token}`
  }

  // T-109 range-first: while the quote is provisional (awaiting customer
  // confirmation or business review), withhold exact pricing and expose an
  // estimated range instead — the final price may still change.
  // T-147: a quote held only for the default business review, on a service
  // set to "show, then confirm", is shown now with its real figures. Anything
  // a check held (or an older / held row) stays provisional and hidden.
  const shownEarly = isShownEarly({
    status: quote.status,
    review_hold: (quote as { review_hold?: string | null }).review_hold,
    total: (quote.pricing_json as { total?: number } | null)?.total,
    limitHold: (quote.content_json as { limitHold?: boolean } | null)?.limitHold,
  })
  // T-186: a quote the business made never asks the customer anything. While the business has its
  // own questions to answer, the customer's page reads as a quote the business is still preparing.
  const requestOfQuote = ((r: unknown) => (Array.isArray(r) ? r[0] : r))((quote as { quote_requests?: unknown }).quote_requests) as { source_json?: unknown } | null | undefined
  const customerStatus: typeof quote.status = businessIsAsked(quote.status, isMadeByBusiness(requestOfQuote?.source_json)) ? 'pending_review' : quote.status
  const isProvisional =
    (customerStatus === 'awaiting_clarification' || customerStatus === 'pending_review') && !shownEarly
  let provisional: QuoteViewResponse['provisional']
  const storedRange = (pricing as { range?: { low?: number; high?: number } }).range
  const measuredLow = storedRange?.low ?? pricing.estimate?.rangeLow
  const measuredHigh = storedRange?.high ?? pricing.estimate?.rangeHigh
  // T-201: a quote waiting for the business that the customer was not shown
  // ("Hold until I approve", or one a check held) gives the customer no
  // figure at all: no price, no low and no high, here or in the PDF. Until
  // T-201 it showed the engine's measured range (T-146), which is a price by
  // another name. A range is now shown only while the customer is confirming
  // a detail, and not even then for a service that holds until approved.
  const serviceRow = quote.services as { auto_send?: boolean | null; hold_until_approved?: boolean | null } | null
  const showRange = customerRangeAllowed({ status: customerStatus, mode: reviewModeOf(serviceRow ?? {}) })
  // No figure of any kind: also none hidden in a note or a sentence the pipeline wrote, and no PDF
  // (a PDF carries every price). Both the held quote and the detail still to confirm on a holding service.
  const noFigures = customerSeesNoFigure({ status: customerStatus, shownEarly }) || (isProvisional && !showRange)
  // (the PDF route refuses these too; a range is not a PDF's worth of prices either)
  if (isProvisional) delete actions.pdfUrl
  if (isProvisional && (pricing.total || 0) > 0 && showRange) {
    const total = pricing.total || 0
    // Prefer the engine's measured range; fall back to ±12%, rounded to 10s
    const low = measuredLow ?? Math.floor((total * 0.88) / 10) * 10
    const high = measuredHigh ?? Math.ceil((total * 1.12) / 10) * 10
    provisional = {
      rangeLow: low,
      rangeHigh: high,
      reason: customerStatus as 'awaiting_clarification' | 'pending_review',
    }
  }

  // T-146: the customer sees exactly two states. "quote" once the business
  // approved it; otherwise an "estimate". Grades/confidence never leave the
  // server. An unreviewed estimate with uncertain quantities shows its range,
  // unlabelled; once the business confirms it, the price is the price.
  const approvedAt = (quote as { approved_at?: string | null }).approved_at ?? null
  const review: QuoteViewResponse['review'] = approvedAt
    ? { state: 'quote', approvedAt }
    : { state: 'estimate', ...(shownEarly && { confirmationPending: true }) }
  const estimateRange = !isProvisional && !approvedAt ? customerEstimateRange(pricing.estimate) : undefined
  // Takeoff for the customer: plain-words method only (technical evidence is business-only)
  const customerTakeoff = (content.takeoff || []).map((row) => ({
    item: row.item,
    ...(row.quantity !== undefined && { quantity: row.quantity }),
    ...(row.unit !== undefined && { unit: row.unit }),
    ...(row.rate !== undefined && { rate: row.rate }),
    amount: row.amount,
    method: row.method,
  }))

  // T-157: is a question from the customer still waiting for the business?
  // The page keeps its "Message sent" note while one is (also after a
  // reload) and offers no second question. Only looked up where a question
  // can exist: a quote the customer can decide on, or an estimate shown early.
  let questionPending = false
  if (canCustomerDecide(quote.status) || shownEarly) {
    const { count } = await supabase
      .from('quote_feedback')
      .select('id', { count: 'exact', head: true })
      .eq('quote_id', quoteId)
      .eq('tenant_id', quote.tenant_id)
      .eq('status', 'pending')
    questionPending = (count ?? 0) > 0
  }

  // T-205: the business's answer to the customer's question, from the newest revision that carried
  // one (T-204 keeps it in that revision's list of changes; the updated-quote email already shows
  // it). Only on a quote that has been revised, and never while its price is withheld: an answer
  // travels with the quote it was sent with.
  let businessAnswer: AnswerToCustomer | null = null
  if (!isProvisional && !isStatusPoll && (quote.version ?? 1) > 1) {
    const { data: revisions } = await supabase
      .from('quote_amendments')
      .select('changes_json, created_at')
      .eq('quote_id', quoteId)
      .eq('tenant_id', quote.tenant_id)
      .order('created_at', { ascending: false })
      .limit(20)
    for (const revision of (revisions ?? []) as Array<{ changes_json?: unknown }>) {
      businessAnswer = answerToCustomerOf(revision.changes_json)
      if (businessAnswer) break
    }
  }

  // T-133: locale + currency fallback come from the tenant's region; T-226: and its country
  const regionCtx = resolveCountryContext(tenant)
  const scanOfRequest = roomScanOfAnswers((requestOfQuote as { job_answers?: unknown } | null | undefined)?.job_answers)
  // T-226 (F2): a percentage line stored before T-183 ("<answer> <word> (+15%)") reads from its question
  const answersOfRequest = (requestOfQuote as { job_answers?: unknown } | null | undefined)?.job_answers
  const shownBreakdown = (pricing.breakdown || []).map((line) => {
    // T-226 (F3): and its rate is written by the page's one money format (the business's currency and locale)
    const label = typeof line.label === 'string'
      ? localMoneyInLabel(answerNamedLineLabel(line.label, Array.isArray(answersOfRequest) ? answersOfRequest : null), pricing.currency || regionCtx.currency, regionCtx.locale)
      : line.label
    return label === line.label ? line : { ...line, label }
  })
  // T-194: only the sizes that priced the quote (not known while the price is still a range)
  const customerScan = scanOfRequest ? customerRoomScanView(scanOfRequest, regionCtx.unitSystem, regionCtx.locale, { takeoff: isProvisional ? [] : content.takeoff }) : null
  // T-171: what was read or measured, in the customer's terms (no amounts, no label text).
  // Withheld with the takeoff while the price is still a range.
  const read = isProvisional
    ? []
    : customerReadLines({
        signals: (quote as { signals_json?: unknown }).signals_json,
        questions: quote.clarification_questions_json,
        answers: (quote as { clarification_answers_json?: unknown }).clarification_answers_json,
        takeoff: content.takeoff,
        locale: regionCtx.locale,
      })

  // T-179: a combined quote's sections, and what else the customer asked for
  const mainServiceName = (quote.services as { name?: string } | null)?.name ?? ''
  const combinedSections = displaySectionsForCustomer({ ...pricing, breakdown: shownBreakdown }, awaitingParts, { serviceId: quote.service_id as string, serviceName: mainServiceName })
  // (from the full quote: a part waiting for approval is still on it, so it is no longer a card)
  const alsoAsked = alsoAskedWithStates(alsoAskedOf(content), addedSections(fullPricing))

  const response: QuoteViewResponse = {
    quoteId: quote.id,
    status: customerStatus,
    documentType: quote.document_type,
    locale: regionCtx.locale,
    version: quote.version ?? 1,
    business,
    branding: {
      // T-226: only a colour the business chose; none (or the old blue default) leaves the page juniper
      primaryColor: chosenBrandColor(brandingJson.primaryColor) ?? undefined,
      footerNotes: brandingJson.footerNotes ?? null,
      showPoweredBy: !whiteLabel,
    },
    customer: customerView,
    review,
    ...(estimateRange && { estimateRange }),
    ...(provisional && { provisional }),
    // T-108: surface stored questions so the clarify page can render them
    // (previously never returned — the clarify page could not load questions)
    ...(customerStatus === 'awaiting_clarification' &&
      quote.clarification_questions_json && {
        clarificationQuestions: quote.clarification_questions_json,
      }),
    // T-122: takeoff (withheld while provisional — exact amounts) + reference
    ...(!isProvisional && customerTakeoff.length > 0 && { takeoff: customerTakeoff }),
    ...(read.length > 0 && { read }),
    // T-223 (B3): no photos came with the request, and a price is shown: it is from the answers
    ...(read.length === 0 && !isProvisional && !noFigures && !assets.some((asset) => asset.type === 'image') && !isMadeByBusiness(requestOfQuote?.source_json) && { pricedFromAnswers: true }),
    ...(content.reference && { reference: content.reference }),
    pricing: isProvisional
      ? {
          // Exact figures withheld while provisional — range shown instead
          currency: pricing.currency || regionCtx.currency,
          subtotal: 0,
          taxAmount: 0,
          total: 0,
          breakdown: [],
          notes: noFigures ? [] : pricing.notes || [],
        }
      : {
          currency: pricing.currency || regionCtx.currency,
          subtotal: pricing.subtotal || 0,
          taxLabel: pricing.taxLabel,
          taxRate: pricing.taxRate,
          taxAmount: pricing.taxAmount || 0,
          total: pricing.total || 0,
          breakdown: shownBreakdown,
          notes: pricing.notes || [],
          ...(pricing.availableAddons && pricing.availableAddons.length > 0 && {
            availableAddons: pricing.availableAddons,
          }),
          // T-146: no `estimate` (grade/label/description) — business-only
        },
    breakdown: isProvisional ? [] : shownBreakdown,
    // T-201: nothing the pipeline wrote is sent while the customer may see no figure (a sentence can name one)
    notes: noFigures
      ? { validityDays: content.validityDays }
      : {
          scopeSummary: content.scopeSummary,
          assumptions: content.assumptions,
          exclusions: content.exclusions,
          notes: content.notes,
          validityDays: content.validityDays,
        },
    validUntil,
    assets,
    actions,
    // Include cross-service pricing if available (quotes made before T-179)
    ...(!noFigures && content.crossServicePricing && content.crossServicePricing.length > 0 && {
      crossServicePricing: content.crossServicePricing,
    }),
    // T-179: one request, several services. Only once the customer can see
    // a price: the sections of a combined quote, and what else they asked for.
    serviceName: mainServiceName,
    ...(!isProvisional && combinedSections && { sections: combinedSections }),
    ...(!isProvisional && alsoAsked.length > 0 && { alsoAsked }),
    ...(!isProvisional && alsoAsked.some((a) => a.state !== 'not_offered') && {
      canChangeSections: canCustomerDecide(quote.status) || shownEarly,
    }),
    // Include AI-recommended additional work if available
    ...(!noFigures && content.signalRecommendations && content.signalRecommendations.length > 0 && {
      signalRecommendations: content.signalRecommendations,
    }),
    // Accept quote toggle — defaults to true for backward compatibility.
    // Never accept-able while provisional (price isn't final yet), nor
    // (T-147) while an estimate shown early awaits the business's approval.
    acceptQuoteEnabled: !isProvisional && !shownEarly && tenant.template_json?.acceptQuoteEnabled !== false,
    ...(questionPending && { questionPending: true }),
    ...(businessAnswer && { businessAnswer }),
    // T-201: the business's "Default Terms & Conditions" (Settings), printed below the price. Only when
    // filled in, and only on a page that shows a price (a held quote shows no document at all).
    ...(!isProvisional && customerTerms(tenant.default_terms_text) && { terms: customerTerms(tenant.default_terms_text)! }),
    // T-193: what the room scan measured, the plans and the models (asked for when the customer opens one)
    ...(customerScan && !isQuoteProcessing(quote.status) && { roomScan: customerScan }),
  }
  // T-213: the calendar. Asked for only when it is open for this business (nothing is read
  // otherwise), and the key is left out unless there is a time to pick or a booked time to show.
  if (calendarOpen(quote.tenant_id)) {
    const calendar = await customerCalendarView(
      supabase,
      { id: quote.id, tenant_id: quote.tenant_id, status: quote.status, service_id: quote.service_id as string | null, pricing_json: fullPricing },
      response.acceptQuoteEnabled === true && canCustomerDecide(quote.status)
    )
    if (calendar) response.calendar = calendar
  }
  // T-214: the assistant. Asked for only when she is open for this business (nothing is read otherwise),
  // and the key is left out unless the business has switched her on.
  if (assistantOpen(quote.tenant_id) && !isQuoteProcessing(quote.status)) {
    const assistant = await assistantForCustomer(supabase, quote.tenant_id, 'estimate')
    if (assistant) response.assistant = assistant
  }

  return { status: 200, body: response }
}
