import { NextResponse } from 'next/server'
import { readPostmarkEvent } from '@qolumns/shared'
import { jsonRoute } from '@/lib/api-route'
import { sameSecret } from '@/lib/secret-compare'
import { applyPostmarkEvent, givenSecret } from '@/lib/email-suppression'

export const dynamic = 'force-dynamic'

/**
 * POST /api/webhooks/postmark (T-226, review 1.15b)
 *
 * Postmark's Bounce, Spam Complaint and Subscription Change webhooks. A bounce for good, or a spam
 * complaint, puts the address on the suppression list (email_suppressions): it is not emailed again,
 * and the business sees one line on the quote. A soft bounce changes nothing. When Postmark reports the
 * address reactivated, it comes off the list.
 *
 * Secret: POSTMARK_WEBHOOK_SECRET, as the password of the webhook's basic auth or in the
 * `X-Postmark-Webhook-Secret` header, compared in constant time. None or a wrong one: 401, and the body
 * is not read. Not set up: 503 (Postmark retries later). A database failure: 500 (Postmark retries).
 * Nothing about the address or the message is logged.
 */
async function POST(request: Request) {
  const secret = process.env.POSTMARK_WEBHOOK_SECRET?.trim()
  if (!secret) {
    console.error('[Postmark webhook] Not configured (POSTMARK_WEBHOOK_SECRET missing)')
    return NextResponse.json({ error: { code: 'NOT_CONFIGURED', message: 'Not configured' } }, { status: 503 })
  }
  if (!sameSecret(givenSecret(request.headers), secret)) {
    return NextResponse.json({ error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } }, { status: 401 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    // a body that is not JSON is not an event: said to the caller
    return NextResponse.json({ error: { code: 'INVALID_REQUEST', message: 'Not JSON' } }, { status: 400 })
  }

  const action = readPostmarkEvent(body)
  if (action.kind === 'ignore') return NextResponse.json({ ok: true, done: 'ignored', why: action.why })

  try {
    await applyPostmarkEvent(action)
  } catch (error) {
    console.error(`[Postmark webhook] the suppression list could not be written (${error instanceof Error ? error.name : 'unknown error'}); Postmark will try again`)
    return NextResponse.json({ error: { code: 'INTERNAL_ERROR', message: 'Try again' } }, { status: 500 })
  }
  console.log(`[Postmark webhook] ${action.kind === 'reactivate' ? 'an address came off the suppression list' : `an address was put on the suppression list (${action.reason})`}`)
  return NextResponse.json({ ok: true, done: action.kind })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
