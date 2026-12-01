import { createAdminClient } from '@/lib/supabase/server'
import { quoteTokenFilter } from '@/lib/tokens'
import { NextResponse } from 'next/server'
import { checkRateLimit, getClientIp, rateLimitedResponse } from '@/lib/rate-limit'
import { createHash } from 'crypto'
import { generateDownloadUrl, isR2Configured } from '@/lib/r2'
import { photoKeyToServe, photoSizeOf } from '@/lib/small-photo-server'
import { jsonRoute } from '@/lib/api-route'

/**
 * GET /api/public/assets/:assetId
 * Returns asset file for viewing in quote page.
 * Requires valid token that matches the quote containing this asset.
 *
 * If R2 is configured, redirects to a signed download URL.
 * Otherwise returns asset metadata (for development).
 */
async function GET(
  request: Request,
  { params }: { params: { assetId: string } }
) {
  try {
    const { assetId } = params
    const url = new URL(request.url)
    const token = url.searchParams.get('token')

    // T-221: one answer for "no such file", "no token" and "not your token": which ids exist is not something
    // this route says. (It used to answer 404 for a file that is not there and 403 for one that is.)
    const notFound = () => NextResponse.json({ error: { code: 'ASSET_NOT_FOUND', message: 'Asset not found' } }, { status: 404 })

    // T-221: counted for the address before anything is read, and for the file once it is known
    const ip = getClientIp(request)
    const byAddress = await checkRateLimit('public_asset', { ip })
    if (!byAddress.allowed) return rateLimitedResponse(byAddress)

    if (!token) return notFound()

    // Hash the token to compare with stored hash
    const tokenHash = createHash('sha256').update(token).digest('hex')

    const supabase = createAdminClient()

    // Fetch asset
    const { data: asset, error: assetError } = await supabase
      .from('assets')
      .select('id, tenant_id, quote_request_id, type, file_name, content_type, r2_key')
      .eq('id', assetId)
      .maybeSingle()

    if (assetError || !asset || !asset.quote_request_id) return notFound()

    // Validate token by checking if there's a quote with this token that references this asset.
    // T-221: and that quote is the same business's as the file.
    const { data: quote, error: quoteError } = await supabase
      .from('quotes')
      .select('id, quote_request_id')
      .or(quoteTokenFilter(tokenHash))
      .eq('tenant_id', asset.tenant_id)
      .eq('quote_request_id', asset.quote_request_id)
      .maybeSingle()

    if (quoteError || !quote) return notFound()

    const byFile = await checkRateLimit('public_asset', { key: asset.id })
    if (!byFile.allowed) return rateLimitedResponse(byFile)

    // If R2 is configured, redirect to signed download URL
    if (isR2Configured()) {
      // T-172: ?size=small serves a photo's checked small copy, or the original when it has none
      const size = asset.type === 'image' ? photoSizeOf(url.searchParams.get('size')) : 'full'
      const downloadUrl = await generateDownloadUrl(await photoKeyToServe(asset.r2_key, size), 3600) // 1 hour expiry
      return NextResponse.redirect(downloadUrl)
    }

    // Fallback for development: return asset metadata
    return NextResponse.json({
      assetId: asset.id,
      fileName: asset.file_name,
      contentType: asset.content_type,
      r2Key: asset.r2_key,
      message: 'R2 not configured - configure R2 environment variables to serve files',
    })
  } catch (error) {
    console.error('Asset view error:', error instanceof Error ? error.name : 'unknown error')
    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } },
      { status: 500 }
    )
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
export { routeGET as GET }
