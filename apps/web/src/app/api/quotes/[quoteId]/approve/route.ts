import { NextResponse } from 'next/server'
import { requireTenant } from '@/lib/auth-tenant'
import { approveQuote } from '@/lib/quote-approval'
import { bearerToken } from '@/lib/supabase/server'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

/**
 * POST /api/quotes/:quoteId/approve (T-146) — the business approves a quote
 * that is awaiting its review; the customer gets the quote page and email.
 * Works from the dashboard (cookie) and the mobile app (Bearer, AD-033).
 */
async function POST(request: Request, { params }: { params: { quoteId: string } }) {
  const auth = await requireTenant()
  if (!auth.ok) return auth.response
  // T-213: the quote page sends "Time needed"; the app and Home's one-tap approve send no body
  const body = (await request.json().catch(() => null)) as { timeNeeded?: unknown } | null
  const result = await approveQuote({
    timeNeeded: body?.timeNeeded,
    supabase: auth.supabase,
    quoteId: params.quoteId,
    tenantId: auth.tenantId,
    userId: auth.userId,
    // T-156: the app signs in with a Bearer token, the dashboard with a cookie
    via: bearerToken(request.headers.get('authorization')) ? 'app' : 'dashboard',
  })
  if (!result.ok) {
    return NextResponse.json({ error: { code: result.code, message: result.message } }, { status: result.httpStatus })
  }
  return NextResponse.json({
    status: result.status,
    emailed: result.emailed,
    ...(result.emailError && { emailError: result.emailError }),
    // T-176: 'message' or 'template' when the customer was also told on WhatsApp
    ...(result.whatsapp && { whatsapp: result.whatsapp }),
  })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
