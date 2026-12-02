/**
 * A customer's question or review request on an estimate. Server only.
 *
 * T-225 (the 30 Nov 2026 review): this was the body of `POST /api/public/quotes/:quoteId/feedback`,
 * and Murph reached it by making an HTTP request back to our own address and ignoring what came of
 * it. A change a caller asked for could be lost with nobody told. The work is here now, moved
 * unchanged, and both call it directly: the route (whose answers are the same, byte for byte) and
 * her `note_for_team` action (`lib/assistant/actions.ts`), which reads the outcome.
 *
 * Every outcome is an answer (a status and a body); nothing of what the customer wrote is logged.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { createHash } from 'crypto'
import { isShownEarly } from '@qolumns/shared'
import type { SubmitFeedbackRequest, SubmitFeedbackResponse, TenantBranding } from '@qolumns/shared'
import { resolveBusinessEmail } from '@/lib/business-email'
import { customerQuestionEmailWords, generateFeedbackNotificationEmailHtml } from '@/lib/email-templates'
import { isPostmarkConfigured, sendEmail } from '@/lib/postmark'
import { notifyPhones } from '@/lib/push'
import { quoteTokenFilter } from '@/lib/tokens'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

export interface FeedbackAnswer {
  status: number
  json: SubmitFeedbackResponse | { error: { code: string; message: string } }
}

/** What stopped it before anything was saved: the caller's own answer (the route's rate limit), passed through untouched */
export interface FeedbackStopped<T> {
  stopped: T
}

const refused = (status: number, code: string, message: string): FeedbackAnswer => ({ status, json: { error: { code, message } } })

export const isFeedbackStopped = <T>(result: FeedbackAnswer | FeedbackStopped<T>): result is FeedbackStopped<T> => 'stopped' in result

/**
 * Check the request, save the customer's words, and tell the business (its email, its phones).
 *
 * `afterToken` runs once the estimate and its link token are known to be good, before anything is
 * saved: the route counts the request there for the estimate and for the business. When it gives
 * something back, nothing is saved and that is the result.
 */
export async function submitQuoteFeedback<T = never>(
  supabase: Db,
  quoteId: string,
  body: Partial<SubmitFeedbackRequest>,
  options: { afterToken?: (tenantId: string) => Promise<T | null> } = {}
): Promise<FeedbackAnswer | FeedbackStopped<T>> {
  if (!body.token) return refused(401, 'MISSING_TOKEN', 'Token is required')

  if (!body.feedbackType || !['feedback', 'approval_request'].includes(body.feedbackType)) {
    return refused(400, 'INVALID_TYPE', 'feedbackType must be "feedback" or "approval_request"')
  }

  if (body.feedbackType === 'feedback' && !body.feedbackText?.trim()) {
    return refused(400, 'MISSING_TEXT', 'feedbackText is required for feedback type')
  }

  // Hash the token to compare with stored hash
  const tokenHash = createHash('sha256').update(body.token).digest('hex')

  // Fetch quote with token validation
  const { data: quote, error: quoteError } = await supabase
    .from('quotes')
    .select(`
        id, status, tenant_id, quote_token_hash, token_expires_at, is_demo, is_test,
        customer_json, service_id, review_hold, pricing_json, content_json,
        tenants!tenant_id (
          id, name, branding_json
        ),
        services!service_id (
          id, name
        )
      `)
    .eq('id', quoteId)
    .or(quoteTokenFilter(tokenHash))
    .single()

  if (quoteError || !quote) return refused(404, 'QUOTE_NOT_FOUND', 'Quote not found or invalid token')

  // Check token expiry
  if (quote.token_expires_at && new Date(quote.token_expires_at) < new Date()) {
    return refused(410, 'TOKEN_EXPIRED', 'Quote link has expired')
  }

  // T-173: the token is good; the route counts it here for this quote and for the whole business
  const stopped = options.afterToken ? await options.afterToken(quote.tenant_id as string) : null
  if (stopped) return { stopped }

  // Check quote is in a valid state for feedback
  // T-147: a customer looking at an estimate shown before approval can ask a
  // question (not request a review: the business is already reviewing).
  const shownEarly = isShownEarly({
    status: quote.status,
    review_hold: quote.review_hold as string | null,
    total: (quote.pricing_json as { total?: number } | null)?.total,
    limitHold: (quote.content_json as { limitHold?: boolean } | null)?.limitHold,
  })
  const validStatuses = ['sent', 'viewed', 'revised']
  if (!validStatuses.includes(quote.status) && !(shownEarly && body.feedbackType === 'feedback')) {
    return refused(400, 'INVALID_STATUS', `Cannot submit feedback for quote with status: ${quote.status}`)
  }

  // Insert feedback
  const { data: saved, error: insertError } = await supabase
    .from('quote_feedback')
    .insert({
      quote_id: quoteId,
      tenant_id: quote.tenant_id,
      feedback_type: body.feedbackType,
      feedback_text: body.feedbackText?.trim() || null,
      status: 'pending',
    })
    .select('id')
    .single()

  if (insertError) {
    // by its code only: an error object can carry the row, and the row holds the customer's words
    console.error('[Feedback] The feedback could not be saved:', insertError.code ?? 'unknown')
    return refused(500, 'DB_ERROR', 'Failed to submit feedback')
  }

  // Update quote status to feedback_received. T-147: not while the estimate
  // awaits approval — it must stay pending_review so the business can still
  // approve it and Accept stays locked.
  if (!shownEarly) {
    await supabase
      .from('quotes')
      .update({ status: 'feedback_received' })
      .eq('id', quoteId)
  }

  // Send notification email to business owner
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const tenantRaw = quote.tenants as any
  const tenant = (Array.isArray(tenantRaw) ? tenantRaw[0] : tenantRaw) as {
    id: string; name: string; branding_json: TenantBranding | null
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const serviceRaw = quote.services as any
  const service = (Array.isArray(serviceRaw) ? serviceRaw[0] : serviceRaw) as { id: string; name: string }
  const customer = quote.customer_json as { name: string; email: string }

  // T-153: a demo quote emails no one. T-157: the one business email rule
  // (the Settings address, else the first user's account email). A failed
  // lookup never fails the customer's message, which is already saved.
  let businessEmail: string | null = null
  try {
    businessEmail =
      isPostmarkConfigured() && !(quote as { is_demo?: boolean }).is_demo
        ? await resolveBusinessEmail(supabase, quote.tenant_id)
        : null
  } catch (lookupError) {
    console.error('[Feedback] business email lookup failed:', lookupError instanceof Error ? lookupError.message : 'unknown error')
  }
  if (businessEmail) {
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'
    const dashboardUrl = `${appUrl}/app/quotes/${quoteId}`
    const branding = tenant.branding_json || { primaryColor: '#2563eb' }

    // T-204: the subject says who asked and what ("Derek asked a question about their quote"),
    // and the customer's words are in the email. A request made from the business's own test
    // is marked "[Test]", as the review email is.
    const isTest = (quote as { is_test?: boolean }).is_test === true
    const htmlBody = generateFeedbackNotificationEmailHtml({
      businessName: tenant.name,
      customerName: customer.name,
      serviceName: service.name,
      feedbackType: body.feedbackType,
      feedbackText: body.feedbackText?.trim(),
      dashboardUrl,
      primaryColor: branding.primaryColor,
      isTest,
    })

    const emailResult = await sendEmail({
      from: { kind: 'business' },
      to: businessEmail,
      subject: customerQuestionEmailWords({ customerName: customer.name, feedbackType: body.feedbackType, isTest }).subject,
      htmlBody,
      tag: 'quote-feedback',
    })

    if (!emailResult.success) {
      console.error('Failed to send feedback notification email:', emailResult.error)
    }
  }

  // T-196: a question from the "Ask a question" box reaches the business's phones too, beside the
  // email. One per question; the customer's words are never in it. Never throws.
  if (body.feedbackType === 'feedback') {
    await notifyPhones('question', quoteId, (saved as { id?: string } | null)?.id ?? null, supabase)
  }

  return {
    status: 200,
    json: {
      success: true,
      message: body.feedbackType === 'approval_request'
        ? 'Your review request has been sent.'
        : 'Your feedback has been submitted.',
    },
  }
}
