import { calendarOpen } from '@/lib/calendar-open'
import { bookedMarks } from '@/lib/calendar/portal'
import { createClient, createAdminClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'
import { QUOTE_LIST_GROUPS, businessIsAsked, defaultQuoteListGroup, isMadeByBusiness } from '@qolumns/shared'
import { applyGroupFilter, businessAskedQuoteIds, groupFilter, questionCountOf, requestSourceOf } from '@/lib/business-asked'
import { countUnfinished as countUnfinishedEntries } from '@/lib/unfinished-leads'
import { assetIdsOf, firstPhotoUrls } from '@/lib/quote-photos'
import type { QuoteGroup, QuoteListCounts, QuoteListGroup, QuoteListItem, QuotesListResponse, QuoteStatus } from '@qolumns/shared'
import { jsonRoute } from '@/lib/api-route'

const VALID_STATUSES: QuoteStatus[] = [
  'queued',
  'generating',
  'pending_review',
  'awaiting_clarification',
  'sent',
  'viewed',
  'feedback_received',
  'revised',
  'accepted',
  'declined', // T-158: was missing, so a declined filter returned everything
  'paid',
  'expired',
  'failed',
]

type Supabase = Awaited<ReturnType<typeof createClient>>

/**
 * Customer name or email contains the search text.
 * T-158: the filter read the JSON value (`->`), which Postgres cannot match
 * with ilike, so every search answered 500. It reads the text (`->>`) now, and
 * the value is quoted so a comma or a bracket in the search stays part of it.
 */
function searchFilter(search: string): string {
  const value = `"%${search.replace(/["\\]/g, '\\$&')}%"`
  return `customer_json->>name.ilike.${value},customer_json->>email.ilike.${value}`
}

/**
 * T-186: one group's quotes. A status belongs to one group, except that a
 * quote the business made, with open questions, is under "Needs you" and not
 * under "Waiting for customer" (the shared rule; lib/business-asked.ts).
 */
function inGroup<Q>(query: Q, group: QuoteGroup, businessAsked: readonly string[]): Q {
  return applyGroupFilter(query, groupFilter(group, businessAsked))
}

/**
 * T-158: how many quotes each tab holds, for this tenant only. The quote
 * counts follow the search text so a tab's number matches what it lists.
 */
async function countTabs(supabase: Supabase, tenantId: string, search: string, businessAsked: readonly string[]): Promise<QuoteListCounts | null> {
  const countQuotes = async (group: QuoteGroup | null) => {
    let query = supabase.from('quotes').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId)
    if (group) query = inGroup(query, group, businessAsked)
    if (search) query = query.or(searchFilter(search))
    const { count, error } = await query
    // A failed count has no body to read, so a missing number is a failure too
    if (error || count === null) throw error ?? new Error('count failed')
    return count
  }
  const countUnfinished = async () => {
    // T-160: the same rule as the Unfinished list (not finished, not marked done, last 30 days);
    // T-204: one per person per service, as the list shows them
    const count = await countUnfinishedEntries(supabase, tenantId)
    if (count === null) throw new Error('count failed')
    return count
  }

  try {
    const [needsYou, waiting, accepted, closed, all, unfinished] = await Promise.all([
      countQuotes('needs_you'),
      countQuotes('waiting'),
      countQuotes('accepted'),
      countQuotes('closed'),
      countQuotes(null),
      countUnfinished(),
    ])
    return { needs_you: needsYou, waiting, accepted, closed, all, unfinished }
  } catch (error) {
    console.error('Error counting quotes:', error)
    return null
  }
}

/**
 * GET /api/quotes
 * List quotes for the current tenant.
 *
 * Query: search, status, limit, cursor, and (T-158) group:
 *   needs_you | waiting | accepted | closed | all  filter by whose turn it is
 *   default                                        needs_you when it has any, otherwise all
 * With `group` the response also carries the tab counts and the group used.
 * Without it the route behaves as before (every quote; the mobile app's call).
 */
async function GET(request: Request) {
  try {
    const supabase = await createClient()

    // Verify authentication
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
    const tenantId: string = profile.tenant_id

    // Parse query parameters
    const url = new URL(request.url)
    const search = url.searchParams.get('search')?.trim() || ''
    const status = url.searchParams.get('status') as QuoteStatus | null
    const limit = Math.min(parseInt(url.searchParams.get('limit') || '50', 10), 100)
    const cursor = url.searchParams.get('cursor')
    const groupParam = url.searchParams.get('group')

    if (groupParam !== null && groupParam !== 'default' && !(QUOTE_LIST_GROUPS as readonly string[]).includes(groupParam)) {
      return NextResponse.json(
        { error: { code: 'INVALID_GROUP', message: 'Unknown group' } },
        { status: 400 }
      )
    }

    // T-158: the counts come back in the same request as the list
    let counts: QuoteListCounts | null = null
    let group: QuoteListGroup | null = null
    // T-186: the quotes whose questions are the business's (read once, used by the counts and the list)
    const businessAsked = groupParam !== null ? await businessAskedQuoteIds(supabase, tenantId) : []
    if (groupParam !== null) {
      counts = await countTabs(supabase, tenantId, search, businessAsked)
      if (!counts) {
        return NextResponse.json(
          { error: { code: 'DB_ERROR', message: 'Failed to fetch quotes' } },
          { status: 500 }
        )
      }
      group = groupParam === 'default' ? defaultQuoteListGroup(counts) : (groupParam as QuoteListGroup)
    }

    // Build query
    let query = supabase
      .from('quotes')
      .select(`
        id,
        status,
        created_at,
        sent_at,
        viewed_at,
        accepted_at,
        paid_at,
        declined_at,
        token_expires_at,
        customer_json,
        pricing_json,
        is_test,
        held:content_json->limitHold,
        clarification_questions_json,
        services!service_id (
          id,
          name
        ),
        request:quote_requests!quote_request_id (asset_ids, source_json)
      `)
      .eq('tenant_id', tenantId)
      .order('created_at', { ascending: false })
      .limit(limit + 1) // Fetch one extra to check for more

    // T-158: filter by whose turn it is
    if (group && group !== 'all') {
      query = inGroup(query, group, businessAsked)
    }

    // Apply status filter
    if (status && VALID_STATUSES.includes(status)) {
      query = query.eq('status', status)
    }

    // Apply cursor for pagination
    if (cursor) {
      query = query.lt('created_at', cursor)
    }

    // Apply search filter (customer name or email)
    if (search) {
      query = query.or(searchFilter(search))
    }

    const { data: quotes, error: quotesError } = await query

    if (quotesError) {
      console.error('Error fetching quotes:', quotesError)
      return NextResponse.json(
        { error: { code: 'DB_ERROR', message: 'Failed to fetch quotes' } },
        { status: 500 }
      )
    }

    // Check if there are more results
    const hasMore = quotes && quotes.length > limit
    const items = quotes?.slice(0, limit) || []

    // T-169: one small photo per row, when the customer sent any (one query for the page)
    const photoUrls = await firstPhotoUrls(
      supabase,
      tenantId,
      items.map((quote) => ({ quoteId: quote.id, assetIds: assetIdsOf((quote as { request?: unknown }).request) }))
    )

    // T-213: a small "Booked {date}" mark on booked quotes; nothing is read for a business the calendar is not open for
    const booked = calendarOpen(tenantId) ? await bookedMarks(createAdminClient(), tenantId, items.map((quote) => quote.id)) : {}

    // Transform to response format
    const responseItems: QuoteListItem[] = items.map((quote) => {
      const customer = quote.customer_json as { name: string; email: string } | null
      const pricing = quote.pricing_json as { total: number; currency: string } | null
      // Supabase returns single relation as object, not array
      const service = quote.services as unknown as { id: string; name: string } | null
      const row = quote as unknown as { is_test?: boolean; declined_at?: string | null; token_expires_at?: string | null; held?: unknown }

      return {
        quoteId: quote.id,
        serviceName: service?.name || 'Unknown Service',
        customerName: customer?.name || 'Unknown',
        customerEmail: customer?.email || '',
        status: quote.status as QuoteStatus,
        isTest: row.is_test === true,
        createdAt: quote.created_at,
        sentAt: quote.sent_at,
        viewedAt: quote.viewed_at,
        acceptedAt: quote.accepted_at,
        paidAt: quote.paid_at,
        declinedAt: row.declined_at ?? null,
        expiresAt: row.token_expires_at ?? null,
        held: row.held === true,
        photoUrl: photoUrls.get(quote.id) ?? null,
        // T-186: who made it, and how many questions it has open, for the shared status wording
        madeByBusiness: isMadeByBusiness(requestSourceOf(quote)),
        openQuestions: businessIsAsked(quote.status, isMadeByBusiness(requestSourceOf(quote))) ? questionCountOf(quote) : 0,
        total: pricing?.total || 0,
        currency: pricing?.currency || 'GBP',
        ...(booked[quote.id] && { bookedDay: booked[quote.id] }),
        // T-214: a request made on a call with the assistant (absent for every other)
        ...((requestSourceOf(quote) as { type?: unknown } | null | undefined)?.type === 'call' && { fromCall: true }),
      }
    })

    // Get next cursor if there are more results
    const lastItem = items[items.length - 1]
    const nextCursor = hasMore && lastItem ? lastItem.created_at : null

    const response: QuotesListResponse = {
      items: responseItems,
      nextCursor,
      ...(counts && group && { counts, group }),
    }

    return NextResponse.json(response)
  } catch (error) {
    console.error('Quotes list error:', error)
    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } },
      { status: 500 }
    )
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
export { routeGET as GET }
