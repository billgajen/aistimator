import { createServerClient, type CookieOptions } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { PLATFORM_ADMIN_ROLE } from '@/lib/roles'
import { addressProxyCaller } from '@qolumns/shared'
import { quotePageLimit, tooManyPageResponse } from '@/lib/rate-limit-edge'
import { needsCookieConsent } from '@qolumns/shared/src/countries'
import { planCurrencyForCountry } from '@qolumns/shared'
import { VISITOR_COUNTRY_COOKIE, VISITOR_COUNTRY_HEADER, cleanVisitorCountry } from '@/lib/visitor-country'
import { CONSENT_ASK_COOKIE } from '@/lib/cookie-consent'
import { isHeroKey } from '@/lib/marketing/home-copy'

// Routes that require authentication
const PROTECTED_ROUTES = ['/app', '/setup']
// Routes that require admin role
const ADMIN_ROUTES = ['/admin']
// Routes that should redirect to /app if already authenticated
const AUTH_ROUTES = ['/login', '/signup', '/forgot-password']
// T-173: choosing a new password needs the session the reset link gives
const RESET_ROUTE = '/reset-password'

/** `/app` and `/app/...`, never `/approve` or `/apple` */
export function underRoute(pathname: string, route: string): boolean {
  return pathname === route || pathname.startsWith(`${route}/`)
}

/**
 * T-224 (C1): the API families that never read a dashboard cookie here. `/api/public` is the widget's, the
 * customer's quote page's and Murph's calls; the others are called by a machine (Stripe and the other
 * webhooks, the daily cron, the worker) or by a public marketing page. Every OTHER `/api/...` path belongs
 * to the signed-in dashboard or the app and keeps its session check, so a new API family is checked until
 * it is named here.
 */
const SESSION_FREE_API = ['/api/public', '/api/webhooks', '/api/cron', '/api/internal', '/api/marketing', '/api/partner-clicks']

/**
 * T-224 (C1): does this path need the session looked up (and its cookie refreshed) before it is served?
 *
 * Only these do: the dashboard and setup pages, the admin area, the three sign-in pages, the
 * choose-a-new-password page, and the signed-in API. Everything else is public and is served without a
 * call to Supabase Auth: the marketing site, a customer's quote page (/q), the quote link (/quote), the
 * form's frame (/embed), the public API, the widget's scripts and every file.
 *
 * Why skipping the refresh on a public path cannot sign a business out: no public PAGE reads the session
 * on the server (so none can use up a refresh token without being able to store the new one), and the two
 * public API routes that look for a signed-in business (POST /api/public/quotes and /api/public/leads, to
 * mark its own test) are route handlers, which store a refreshed session themselves. The next protected
 * page or dashboard API call refreshes the cookie here exactly as before.
 */
export function checksSession(pathname: string): boolean {
  if (PROTECTED_ROUTES.some((route) => underRoute(pathname, route))) return true
  if (ADMIN_ROUTES.some((route) => underRoute(pathname, route))) return true
  if (AUTH_ROUTES.includes(pathname) || pathname === RESET_ROUTE) return true
  if (underRoute(pathname, '/api')) return !SESSION_FREE_API.some((family) => underRoute(pathname, family))
  return false
}

/**
 * T-226 (B4): the pages that show plan prices, and their twin for UK visitors. The twin is the same page,
 * statically built, with the prices in pounds (`data-plan-currency="GBP"`), so a UK visitor sees £ in the
 * first paint, with no script and no flash of $. Everyone else gets the page as it is.
 */
export const PLAN_PRICE_PAGES: Readonly<Record<string, string>> = { '/': '/gb', '/pricing': '/pricing/gb' }

/** T-226 (B4): the rewrite to the pounds twin of a price page, for a UK visitor (null: serve as it is) */
export function planPricesRewrite(request: NextRequest, country: string | null): NextResponse | null {
  const twin = PLAN_PRICE_PAGES[request.nextUrl.pathname]
  if (!twin || planCurrencyForCountry(country) !== 'GBP' || (request.method !== 'GET' && request.method !== 'HEAD')) return null
  const url = request.nextUrl.clone()
  url.pathname = twin
  return NextResponse.rewrite(url)
}

/**
 * Home with the hero matched to a Meta ad: `/?h=<key>` is served from its prebuilt twin (app/h/[h], or app/gb/h/[h]
 * for a UK visitor); the address bar keeps the ad's address. Any other value: null (Home as it is).
 */
export function adHeroRewrite(request: NextRequest, country: string | null): NextResponse | null {
  const h = request.nextUrl.searchParams.get('h')
  if (request.nextUrl.pathname !== '/' || !isHeroKey(h) || (request.method !== 'GET' && request.method !== 'HEAD')) return null
  const url = request.nextUrl.clone()
  url.pathname = `${planCurrencyForCountry(country) === 'GBP' ? '/gb' : ''}/h/${h}`
  return NextResponse.rewrite(url)
}

/**
 * T-226 (A3, G): hand the visitor's country to the page's own code in two small first-party cookies, so a
 * static page can read it without becoming dynamic: `q_cc` (two letters, for the sign-up form) and `q_ask`
 * (1 = from the UK, the EU/EEA or Switzerland: ask before any marketing cookie). Written only when they
 * change, and only when Vercel told us the country (never locally): no personal data, readable by script.
 */
export function withVisitorCookies(request: NextRequest, response: NextResponse, country: string | null): NextResponse {
  if (!country) return response
  const options = { path: '/', sameSite: 'lax' as const, httpOnly: false, maxAge: 24 * 60 * 60, secure: request.nextUrl.protocol === 'https:' }
  if (request.cookies.get(VISITOR_COUNTRY_COOKIE)?.value !== country) response.cookies.set(VISITOR_COUNTRY_COOKIE, country, options)
  const ask = needsCookieConsent(country)
  const askNow = request.cookies.get(CONSENT_ASK_COOKIE)?.value === '1'
  if (ask && !askNow) response.cookies.set(CONSENT_ASK_COOKIE, '1', options)
  if (!ask && askNow) response.cookies.set(CONSENT_ASK_COOKIE, '', { ...options, maxAge: 0 })
  return response
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl
  // T-226: Vercel's header (absent locally): only ever preselects or picks a page's twin
  const visitorCountry = cleanVisitorCountry(request.headers.get(VISITOR_COUNTRY_HEADER))

  // T-178: the quote link page's rate limit is checked here, before anything
  // renders, so a blocked visitor gets a real 429 (the page could only answer
  // 200 with the words). Fails open like every public limit (AD-055).
  if (request.method === 'GET' && pathname.startsWith('/quote/')) {
    let limit
    try {
      // T-199: a visit through a business's own address is counted against the customer's own address
      const caller = addressProxyCaller(request.headers, process.env.ADDRESS_PROXY_KEY) ?? request.headers.get('x-forwarded-for')
      limit = await quotePageLimit(pathname, caller, request.headers.get('x-real-ip'))
    } catch {
      limit = null // a slug that cannot be decoded: the page itself answers "not found"
    }
    if (limit && !limit.allowed) return tooManyPageResponse(limit)
  }

  // T-224 (C1): a public path is served as it is, with no call to Supabase Auth
  if (!checksSession(pathname)) {
    return withVisitorCookies(request, adHeroRewrite(request, visitorCountry) ?? planPricesRewrite(request, visitorCountry) ?? NextResponse.next({ request }), visitorCountry)
  }

  // Create Supabase client
  let response = NextResponse.next({ request })

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

  if (!supabaseUrl || !supabaseAnonKey) {
    // Allow request to proceed without Supabase if not configured
    return response
  }

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll()
      },
      setAll(cookiesToSet: Array<{ name: string; value: string; options: CookieOptions }>) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
        response = NextResponse.next({ request })
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options)
        )
      },
    },
  })

  // Refresh session
  const {
    data: { user },
  } = await supabase.auth.getUser()

  // Check if route is protected
  // T-156: match whole path segments, so /approve (public) isn't caught by /app
  const isProtectedRoute = PROTECTED_ROUTES.some((route) => underRoute(pathname, route))
  const isAdminRoute = ADMIN_ROUTES.some((route) => underRoute(pathname, route))
  const isAuthRoute = AUTH_ROUTES.some((route) => pathname === route)

  // Redirect unauthenticated users from protected routes to login
  if ((isProtectedRoute || isAdminRoute) && !user) {
    const loginUrl = new URL('/login', request.url)
    loginUrl.searchParams.set('next', pathname)
    return NextResponse.redirect(loginUrl)
  }

  // T-173: without a session there is no password to change: ask for a new link
  if (pathname === RESET_ROUTE && !user) {
    return NextResponse.redirect(new URL('/forgot-password?notice=link-expired', request.url))
  }

  // Check admin role for admin routes
  if (isAdminRoute && user) {
    const { data: profile } = await supabase
      .from('user_profiles')
      .select('role')
      .eq('id', user.id)
      .single()

    if (!profile || profile.role !== PLATFORM_ADMIN_ROLE) {
      // Redirect non-admin users to dashboard
      return NextResponse.redirect(new URL('/app', request.url))
    }
  }

  // Redirect authenticated users from auth routes to dashboard
  if (isAuthRoute && user) {
    return NextResponse.redirect(new URL('/app', request.url))
  }

  return withVisitorCookies(request, response, visitorCountry)
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - public folder assets (T-207: and the guide videos, so a video's requests are never held up by a sign-in check)
     * - T-224 (C1): the public API, Murph's sample audio (.m4a) and the widget's two scripts (.js): nothing
     *   here is for them, so they are not sent through at all. (`checksSession` says "no" for each as well.)
     */
    '/((?!_next/static|_next/image|favicon.ico|api/public/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|m4a|js|mp4)$).*)',
  ],
}
