import { cache } from 'react'
import type { Metadata } from 'next'
import { unstable_noStore as noStore } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/server'
import { readQuoteView } from '@/lib/quote-view'
import { quotePreviewMetadata } from '@/lib/quote-preview'
import { QuotePageClient, type QuoteFirstRead } from './QuotePageClient'
import type { QuoteViewResponse } from '@qolumns/shared'

/**
 * T-224 (C3): the customer's quote page reads the quote ON THE SERVER, before the page is sent, and
 * hands it to the page (QuotePageClient.tsx, which is the page as it always was). The customer no
 * longer waits for the page's script to load and then for a second request before seeing a price.
 *
 * - The read is the same function GET /api/public/quotes/:quoteId uses (lib/quote-view.ts): one
 *   set of rules for who may read a quote (its id and its token, not run out).
 * - It has NO side effects (`recordView: false`). A server render happens for every mail scanner
 *   and link-preview robot that opens the link, and none of them is the customer. The view is
 *   recorded, exactly as before, by the read the customer's own browser makes when the page runs.
 * - A link that cannot be opened (no token, a wrong one, one that has run out) is answered with the
 *   same sentence the page always showed for it.
 * - If the read fails here, the page is sent without it and reads the quote itself, as it always did.
 * - Never kept by a CDN or a browser: this is a customer's private page. It is made afresh for
 *   every request (`force-dynamic`, and nothing it reads is stored), which is also what makes the
 *   framework send it with `Cache-Control: private, no-cache, no-store`.
 * - `noindex` comes from layout.tsx beside this file (T-223), unchanged.
 * - T-235: its own link preview (generateMetadata below, lib/quote-preview.ts): the business's name and logo,
 *   from this same read. `cache` makes the metadata and the page share ONE read per request.
 */
export const dynamic = 'force-dynamic'
export const revalidate = 0

interface QuotePageProps {
  params: { quoteId: string }
  searchParams: { token?: string | string[] }
}

/** The token as the page itself reads it from the address: the first one, and none when it is empty */
function tokenOf(value: string | string[] | undefined): string | null {
  const first = Array.isArray(value) ? value[0] : value
  return typeof first === 'string' && first ? first : null
}

const firstRead = cache(async (quoteId: string, token: string | null): Promise<QuoteFirstRead | null> => {
  // the sentences are the page's own, word for word (QuotePageClient: "Missing access token", then the API's message)
  if (!token) return { error: 'Missing access token' }
  try {
    const result = await readQuoteView(createAdminClient(), { quoteId, token, recordView: false })
    if (result.status !== 200) return { error: result.body.error.message || 'Failed to load quote' }
    // exactly what the browser would have been given by the API: JSON, with nothing that JSON leaves out
    return { quote: JSON.parse(JSON.stringify(result.body)) as QuoteViewResponse }
  } catch (error) {
    console.error('[Quote page] the first read failed:', error instanceof Error ? error.name : 'unknown error')
    return null
  }
})

/** T-235: the link preview. The business only for a link that opens; otherwise "Your estimate" and nothing else. */
export async function generateMetadata({ params, searchParams }: QuotePageProps): Promise<Metadata> {
  const token = tokenOf(searchParams.token)
  const read = await firstRead(params.quoteId, token)
  const business = read && 'quote' in read ? read.quote.business : null
  return quotePreviewMetadata(business?.name ? { name: business.name, logoUrl: business.logoUrl ?? null } : null, params.quoteId, token)
}

export default async function QuotePage({ params, searchParams }: QuotePageProps) {
  noStore()
  const initial = await firstRead(params.quoteId, tokenOf(searchParams.token))
  return <QuotePageClient quoteId={params.quoteId} initial={initial} />
}
