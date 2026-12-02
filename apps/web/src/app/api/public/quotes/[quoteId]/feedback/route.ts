import { createAdminClient } from '@/lib/supabase/server'
import { limitQuoteAction, limitQuoteAndBusinessActions } from '@/lib/quote-action-limit'
import { NextResponse } from 'next/server'
import { isFeedbackStopped, submitQuoteFeedback } from '@/lib/quote-feedback'
import type { SubmitFeedbackRequest } from '@qolumns/shared'
import { jsonRoute } from '@/lib/api-route'

/**
 * POST /api/public/quotes/:quoteId/feedback
 * Customer submits feedback or review request on a quote.
 *
 * T-225: the work is `submitQuoteFeedback` (lib/quote-feedback.ts), which the assistant's
 * `note_for_team` calls directly as well. This route's answers are what they were.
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

    const body = (await request.json()) as SubmitFeedbackRequest

    const result = await submitQuoteFeedback(createAdminClient(), quoteId, body, {
      // T-173: the token is good; count it for this quote and for the whole business
      afterToken: (tenantId) => limitQuoteAndBusinessActions(quoteId, tenantId),
    })
    if (isFeedbackStopped(result)) return result.stopped
    return result.status === 200 ? NextResponse.json(result.json) : NextResponse.json(result.json, { status: result.status })
  } catch (error) {
    // by its name only: an error object can carry what the customer wrote
    console.error('Feedback submission error:', error instanceof Error ? error.name : 'unknown error')
    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } },
      { status: 500 }
    )
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
