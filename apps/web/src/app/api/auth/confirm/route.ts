import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import type { AuthLinkType } from '@/lib/auth-flow'
import { saveSignupSource } from '@/lib/signup-choices'
import { jsonRoute } from '@/lib/api-route'
import { AFFONSO_ID, JOINED_COOKIE, JOINED_MAX_AGE_SECONDS, joinedAllowed, trackingAllowedBy } from '@/lib/affonso'
import { reportRegistration } from '@/lib/meta-registration'
import { REGISTERED_COOKIE, REGISTERED_MAX_AGE_SECONDS } from '@/lib/meta-registered'

export const dynamic = 'force-dynamic'

const AFTER: Record<AuthLinkType, { ok: string; failed: string }> = {
  signup: { ok: '/app', failed: '/login?notice=link-expired' },
  recovery: { ok: '/reset-password', failed: '/forgot-password?notice=link-expired' },
}

/**
 * POST /api/auth/confirm  (T-173)
 * Use the link from an account email. It is a POST from the button on
 * /auth/confirm, never a GET: mail scanners open every link in an email, and
 * a link that worked on being opened would be used up before the person saw it.
 * Where it sends the person next is fixed here; nothing in the request picks it.
 */
async function POST(request: Request) {
  const form = await request.formData().catch(() => null)
  const type = form?.get('type')
  const tokenHash = form?.get('token_hash')
  const kind: AuthLinkType | null = type === 'signup' || type === 'recovery' ? type : null
  const to = (path: string) => NextResponse.redirect(new URL(path, request.url), { status: 303 })

  if (!kind || typeof tokenHash !== 'string' || !/^[A-Za-z0-9_-]{16,200}$/.test(tokenHash)) {
    return to('/login?notice=link-expired')
  }

  // By address only: the link itself is single-use
  const rate = await checkRateLimit('login', { ip: getClientIp(request) })
  if (!rate.allowed) return to('/login?notice=too-many')

  const supabase = await createClient()
  const { data, error } = await supabase.auth.verifyOtp({ type: kind, token_hash: tokenHash })
  if (error) return to(AFTER[kind].failed)
  // T-189: the business now exists (the database made it as the address was confirmed):
  // keep where it came from. Never stops the sign-in.
  if (kind === 'signup' && data.user) await saveSignupSource(data.user.id, data.user.user_metadata)
  const done = to(AFTER[kind].ok)
  // T-233: a sign-up from a partner's link: the dashboard tells Affonso once the business exists (lib/affonso.ts)
  if (kind === 'signup' && AFFONSO_ID && joinedAllowed(request.headers.get('cookie') ?? '', request.headers.get('sec-gpc') === '1')) {
    done.cookies.set(JOINED_COOKIE, '1', { path: '/', maxAge: JOINED_MAX_AGE_SECONDS, sameSite: 'lax', secure: new URL(request.url).protocol === 'https:' })
  }
  // T-239: Meta's CompleteRegistration, once, for a new account's first confirmation (lib/meta-registration.ts);
  // when this browser may run the pixel, the dashboard fires its half with the same id
  if (kind === 'signup' && data.user) {
    const eventId = reportRegistration(request, data.user)
    const cookies = request.headers.get('cookie') ?? ''
    if (eventId && process.env.NEXT_PUBLIC_META_PIXEL_ID && trackingAllowedBy(cookies, request.headers.get('sec-gpc') === '1')) {
      done.cookies.set(REGISTERED_COOKIE, eventId, { path: '/', maxAge: REGISTERED_MAX_AGE_SECONDS, sameSite: 'lax', secure: new URL(request.url).protocol === 'https:' })
    }
  }
  return done
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
