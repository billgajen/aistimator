import { createClient, createAdminClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'
import { generateQuoteToken, getTokenExpiry } from '@/lib/tokens'
import { canCopyQuoteLink } from '@qolumns/shared'
import { jsonRoute } from '@/lib/api-route'

/**
 * POST /api/quotes/:quoteId/link
 * Generate a quote link. Only regenerates token if expired or force=true
 *
 * T-157: the statuses are the rule the Copy link button reads
 * (QUOTE_LINK_STATUSES). Raw tokens are never stored, so a link to copy is
 * always a new token; the links the customer already has keep working (the
 * database trigger keeps each replaced token in quotes.link_token_hashes).
 */
async function POST(
  request: Request,
  { params }: { params: { quoteId: string } }
) {
  try {
    const { quoteId } = params
    const supabase = await createClient()

    // Check if force regenerate is requested
    let forceRegenerate = false
    try {
      const body = await request.json()
      forceRegenerate = body?.force === true
    } catch {
      // No body or invalid JSON - that's fine
    }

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

    // Fetch quote with token info
    const { data: quote, error: quoteError } = await supabase
      .from('quotes')
      .select('id, status, quote_token_hash, token_expires_at')
      .eq('id', quoteId)
      .eq('tenant_id', profile.tenant_id)
      .single()

    if (quoteError || !quote) {
      return NextResponse.json(
        { error: { code: 'QUOTE_NOT_FOUND', message: 'Quote not found' } },
        { status: 404 }
      )
    }

    // Check if quote is in a viewable status (the rule the button reads)
    if (!canCopyQuoteLink(quote.status)) {
      return NextResponse.json(
        { error: { code: 'INVALID_STATUS', message: `Quote is still ${quote.status}` } },
        { status: 400 }
      )
    }

    const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'

    // Check if existing token is still valid
    const tokenExpired = quote.token_expires_at && new Date(quote.token_expires_at) < new Date()
    const needsNewToken = !quote.quote_token_hash || tokenExpired || forceRegenerate

    if (!needsNewToken) {
      // Return URL without token (user must use existing token)
      // This prevents token regeneration on every "Copy Link" click
      return NextResponse.json({
        quoteId,
        quoteViewUrl: `${appUrl}/q/${quoteId}`,
        expiresAt: quote.token_expires_at,
        note: 'Use existing token. Add ?regenerate=true to force new token.',
      })
    }

    // Generate new token
    const { token, hash } = generateQuoteToken()
    const tokenExpiry = getTokenExpiry(30) // 30 days

    // Update quote with new token
    // T-221: a quote's system columns (its status, its link, who approved it) are written by the server's own client:
    // the database refuses them to a signed-in account, so nothing but this code can set them. The business was checked above.
    const { error: updateError } = await createAdminClient()
      .from('quotes')
      .update({
        quote_token_hash: hash,
        token_expires_at: tokenExpiry.toISOString(),
      })
      .eq('id', quoteId)
      .eq('tenant_id', profile.tenant_id)

    if (updateError) {
      console.error('Failed to update quote token:', updateError)
      return NextResponse.json(
        { error: { code: 'DB_ERROR', message: 'Failed to generate link' } },
        { status: 500 }
      )
    }

    // Build quote URL with new token
    const quoteViewUrl = `${appUrl}/q/${quoteId}?token=${token}`

    return NextResponse.json({
      quoteId,
      quoteViewUrl,
      expiresAt: tokenExpiry.toISOString(),
    })
  } catch (error) {
    console.error('Generate link error:', error)
    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } },
      { status: 500 }
    )
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
