import { NextResponse } from 'next/server'
import { unstable_noStore as noStore } from 'next/cache'
import { verifyAdmin } from '@/lib/admin'
import { jsonRoute } from '@/lib/api-route'
import { createAdminClient } from '@/lib/supabase/server'
import { customerRequestFilter, signupListItem, type AdminSignupsResponse, type SignupDbRow } from '@/lib/signup-steps'

export const dynamic = 'force-dynamic'

const PAGE = 50
const PAGE_MAX = 100
/** The cursor is a row's own created_at, as the database prints it. Nothing else is taken (a loose date parser accepts almost anything). */
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/

/**
 * GET /api/admin/signups?cursor=&limit=   (T-223, E4)
 * Platform admin only. The newest businesses first: when each signed up, where it came from
 * (the first-visit source, T-189), its answer to "How did you hear about us?", and which of the
 * four steps it has done. Every step is worked out from rows already held (lib/signup-steps.ts);
 * nothing is recorded for this page. No customer's details are read or returned.
 */
async function GET(request: Request) {
  const admin = await verifyAdmin()
  if (!admin) {
    return NextResponse.json({ error: { code: 'FORBIDDEN', message: 'Admin access required' } }, { status: 403 })
  }
  // a fresh read every time (a GET that reads with the service client is otherwise kept and reused)
  noStore()

  const url = new URL(request.url)
  const asked = Number.parseInt(url.searchParams.get('limit') ?? '', 10)
  const limit = Number.isFinite(asked) && asked > 0 ? Math.min(asked, PAGE_MAX) : PAGE
  const cursor = url.searchParams.get('cursor')
  if (cursor && (!TIMESTAMP.test(cursor) || Number.isNaN(Date.parse(cursor)))) {
    return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: 'That page of sign-ups could not be found.' } }, { status: 400 })
  }

  // One read. For each business: its subscription, whether it has a service (one row is enough),
  // and one request that is not a test and was not made by the business itself, if it has any.
  let query = createAdminClient()
    .from('tenants')
    .select(
      `id, name, created_at, signup_source, signup_heard_from, prices_checked_at, quote_link_copied_at, quote_link_first_visit_at,
      subscriptions!tenant_id (status, stripe_customer_id, stripe_subscription_id),
      services!tenant_id (id),
      quotes!tenant_id (is_test, quote_requests!quote_request_id!inner (source_json))`
    )
    // the public demo business is not a sign-up (as on the business list)
    .eq('is_demo', false)
    .eq('quotes.is_test', false)
    .or(customerRequestFilter(), { referencedTable: 'quotes.quote_requests' })
    .limit(1, { referencedTable: 'services' })
    .limit(1, { referencedTable: 'quotes' })
    .order('created_at', { ascending: false })
    .limit(limit + 1)
  if (cursor) query = query.lt('created_at', cursor)

  const { data, error } = await query
  if (error) {
    console.error(`[Admin] Sign-ups could not be read (${error.code ?? 'unknown'})`)
    return NextResponse.json({ error: { code: 'DB_ERROR', message: 'The sign-ups could not be read. Try again.' } }, { status: 500 })
  }

  const rows = (data ?? []) as unknown as SignupDbRow[]
  const shown = rows.slice(0, limit)
  const last = shown[shown.length - 1]
  const body: AdminSignupsResponse = {
    items: shown.map(signupListItem),
    nextCursor: rows.length > limit && last ? last.created_at : null,
  }
  return NextResponse.json(body)
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
export { routeGET as GET }
