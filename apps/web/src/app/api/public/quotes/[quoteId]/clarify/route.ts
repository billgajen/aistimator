import { createAdminClient } from '@/lib/supabase/server'
import { limitQuoteAction, limitQuoteAndBusinessActions } from '@/lib/quote-action-limit'
import { enqueueQuoteJob, repriceQuoteNow } from '@/lib/queue'
import { quoteTokenMatches } from '@/lib/tokens'
import { NextResponse } from 'next/server'
import { createHash } from 'crypto'
import type { ClarifyQuoteRequest } from '@qolumns/shared'
import { isMadeByBusiness } from '@qolumns/shared'
import { jsonRoute } from '@/lib/api-route'

// Vercel function budget: this route runs the full AI pipeline synchronously
// (Cloudflare Queues needs the paid Workers plan - revisit post-launch)
export const maxDuration = 60

/**
 * POST /api/public/quotes/:quoteId/clarify
 * Accepts customer answers to clarification questions.
 * Validates token + quote status, stores answers, re-enqueues for processing.
 */
async function POST(
  request: Request,
  { params }: { params: { quoteId: string } }
) {
  try {
    const { quoteId } = params

    // T-173: by address, before anything is read
    const limited = await limitQuoteAction(request)
    if (limited) return limited

    const body: ClarifyQuoteRequest = await request.json()

    if (!body.token) {
      return NextResponse.json(
        { error: { code: 'MISSING_TOKEN', message: 'Token is required' } },
        { status: 401 }
      )
    }

    if (!body.answers || body.answers.length === 0) {
      return NextResponse.json(
        { error: { code: 'INVALID_REQUEST', message: 'Answers are required' } },
        { status: 400 }
      )
    }

    const tokenHash = createHash('sha256').update(body.token).digest('hex')
    const supabase = createAdminClient()

    // Fetch quote and validate token + status
    const { data: quote, error: quoteError } = await supabase
      .from('quotes')
      .select(
        'id, tenant_id, service_id, status, quote_token_hash, previous_token_hash, link_token_hashes, token_expires_at, quote_request_id, signals_json, clarification_questions_json, is_demo, request:quote_requests!quote_request_id (source_json)'
      )
      .eq('id', quoteId)
      .single()

    if (quoteError || !quote) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Quote not found' } },
        { status: 404 }
      )
    }

    // Validate token (T-157: any link issued for this quote, like the other public routes)
    if (!quoteTokenMatches(quote, tokenHash)) {
      return NextResponse.json(
        { error: { code: 'INVALID_TOKEN', message: 'Invalid token' } },
        { status: 401 }
      )
    }

    // Check token expiry
    if (quote.token_expires_at && new Date(quote.token_expires_at) < new Date()) {
      return NextResponse.json(
        { error: { code: 'TOKEN_EXPIRED', message: 'Token has expired' } },
        { status: 401 }
      )
    }

    // T-173: the token is good; count it for this quote and for the whole business
    const busy = await limitQuoteAndBusinessActions(quoteId, quote.tenant_id)
    if (busy) return busy

    // Validate status is awaiting_clarification. T-186: and that the customer is the one who was
    // asked. The questions of a quote the business made are the business's (answered in the app or
    // the dashboard, signed in); a customer's link cannot answer them.
    const requestOfQuote = ((r: unknown) => (Array.isArray(r) ? r[0] : r))((quote as { request?: unknown }).request) as { source_json?: unknown } | null | undefined
    if (quote.status !== 'awaiting_clarification' || isMadeByBusiness(requestOfQuote?.source_json)) {
      return NextResponse.json(
        { error: { code: 'INVALID_STATUS', message: `Quote is not awaiting clarification (status: ${quote.status})` } },
        { status: 400 }
      )
    }

    // Store answers and update status to re-process
    const { error: updateError } = await supabase
      .from('quotes')
      .update({
        // only what a customer's answer is: the question and the answer (T-188: a note is the business's alone)
        clarification_answers_json: body.answers
          .filter((a) => a && typeof a.questionId === 'string' && typeof a.answer === 'string')
          .map((a) => ({ questionId: a.questionId, answer: a.answer })),
        clarification_count: 1,
        status: 'queued', // Re-enqueue for processing
      })
      .eq('id', quoteId)

    if (updateError) {
      console.error('[Clarify] Failed to update quote:', updateError)
      return NextResponse.json(
        { error: { code: 'UPDATE_FAILED', message: 'Failed to save answers' } },
        { status: 500 }
      )
    }

    // T-223 (A3): a customer's answer prices THIS estimate and teaches nothing. It is not
    // recorded as a calibration example (only the signed-in business's own confirmation is): this route is public, and
    // three answers here could skew every later measurement of the service.

    // Reprice straight away (deterministic, ~1 s, no AI). Quotes without a
    // reprice snapshot go through the queue as before.
    // Bug #11 (found live): status='queued' alone re-queues NOTHING — the job
    // must be dispatched explicitly or answered clarifications sit forever.
    const job = {
      quoteId,
      quoteRequestId: quote.quote_request_id,
      tenantId: quote.tenant_id,
      timestamp: Date.now(),
      quoteToken: body.token,
    }
    try {
      if (!(await repriceQuoteNow(job))) await enqueueQuoteJob(job)
    } catch (queueError) {
      console.error('[Clarify] Failed to re-enqueue quote for reprocessing:', queueError)
      // Leave status='queued' — visible in the dashboard rather than silently lost
    }

    // On re-processing, clarification_count >= 1 means the quality gate is skipped.

    return NextResponse.json({
      success: true,
      message: 'Thank you! Your answers have been received. Your updated quote will be ready shortly.',
    })
  } catch (error) {
    console.error('[Clarify] Error:', error)
    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } },
      { status: 500 }
    )
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
