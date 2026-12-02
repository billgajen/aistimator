import { createAdminClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'
import { jsonRoute } from '@/lib/api-route'
import { readQuoteView } from '@/lib/quote-view'

/**
 * GET /api/public/quotes/:quoteId
 * Returns quote view data for the hosted quote page.
 * Requires valid token in query param.
 *
 * T-224 (C3): the reading itself, and the rules for who may read, are lib/quote-view.ts, which the
 * page's own first read on the server shares. This route is the read a customer's BROWSER makes, so
 * it is the one that records the view (never on `?poll=1`, as before).
 */
async function GET(
  request: Request,
  { params }: { params: { quoteId: string } }
) {
  try {
    const { quoteId } = params
    const url = new URL(request.url)
    const token = url.searchParams.get('token')

    if (!token) {
      return NextResponse.json(
        { error: { code: 'MISSING_TOKEN', message: 'Token is required' } },
        { status: 401 }
      )
    }

    const result = await readQuoteView(createAdminClient(), {
      quoteId,
      token,
      poll: url.searchParams.get('poll') === '1',
      recordView: true,
    })
    return NextResponse.json(result.body, result.status === 200 ? undefined : { status: result.status })
  } catch (error) {
    console.error('Quote view error:', error)
    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } },
      { status: 500 }
    )
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
export { routeGET as GET }
