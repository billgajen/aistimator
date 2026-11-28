/**
 * T-213: the quote behind a customer's link, for the calendar's public routes. The same checks as
 * accepting: the link's token (any link issued for the quote), and its expiry. Server only.
 */
import { createHash } from 'crypto'
import { NextResponse } from 'next/server'
import { unstable_noStore as noStore } from 'next/cache'
import type { SupabaseClient } from '@supabase/supabase-js'
import { quoteTokenFilter } from '@/lib/tokens'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

export interface LinkedQuote {
  id: string
  tenant_id: string
  status: string
  service_id: string | null
  pricing_json: unknown
  token_expires_at: string | null
  is_demo: boolean | null
}

const fail = (status: number, code: string, message: string) => NextResponse.json({ error: { code, message } }, { status })

/** Nothing here says whether a quote, a booking or a calendar exists to someone without the link */
export const notFound = () => fail(404, 'NOT_FOUND', 'Not found')

export async function quoteByLink(db: Db, quoteId: string, token: unknown): Promise<{ ok: true; quote: LinkedQuote } | { ok: false; response: NextResponse }> {
  if (typeof token !== 'string' || !token) return { ok: false, response: fail(401, 'MISSING_TOKEN', 'Token is required') }
  // read fresh, always (a GET route is otherwise handed an earlier read of the quote)
  noStore()
  const tokenHash = createHash('sha256').update(token).digest('hex')
  const { data, error } = await db
    .from('quotes')
    .select('id, tenant_id, status, service_id, pricing_json, token_expires_at, is_demo')
    .eq('id', quoteId)
    .or(quoteTokenFilter(tokenHash))
    .maybeSingle()
  if (error || !data) return { ok: false, response: fail(404, 'QUOTE_NOT_FOUND', 'Quote not found or invalid token') }
  const quote = data as LinkedQuote
  if (quote.token_expires_at && new Date(quote.token_expires_at) < new Date()) return { ok: false, response: fail(410, 'TOKEN_EXPIRED', 'Quote link has expired') }
  return { ok: true, quote }
}
