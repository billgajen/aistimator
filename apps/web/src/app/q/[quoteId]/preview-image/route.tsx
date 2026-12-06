import { ImageResponse } from 'next/og'
import { createAdminClient } from '@/lib/supabase/server'
import { GENERIC_TITLE, previewNameFor } from '@/lib/quote-preview'

export const dynamic = 'force-dynamic'

/**
 * GET /q/:quoteId/preview-image?token=…  (T-235)
 * The picture a link preview shows for an estimate link when the business has no logo: a plain card with the
 * business's name. Neutral on purpose: no product name, mark or colour of ours, no price, nothing about the
 * customer. The name is shown only for the quote's own token, while the link works (lib/quote-preview.ts);
 * anything else gets the same card with "Your estimate" alone. Only preview robots ask for it.
 */
export async function GET(request: Request, { params }: { params: { quoteId: string } }) {
  let name: string | null = null
  try {
    name = await previewNameFor(createAdminClient(), params.quoteId, new URL(request.url).searchParams.get('token'))
  } catch (error) {
    console.error('[Quote preview] the name read failed:', error instanceof Error ? error.name : 'unknown error')
  }
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', background: '#FAF9F6', padding: 80 }}>
        <div style={{ display: 'flex', fontSize: 34, color: '#626C66' }}>{name ? 'Your estimate from' : ' '}</div>
        <div style={{ display: 'flex', marginTop: 20, fontSize: name && name.length > 32 ? 64 : 84, fontWeight: 700, color: '#1B2823', textAlign: 'center', lineHeight: 1.1 }}>{name ?? GENERIC_TITLE}</div>
      </div>
    ),
    { width: 1200, height: 630, headers: { 'Cache-Control': 'private, max-age=3600' } }
  )
}
