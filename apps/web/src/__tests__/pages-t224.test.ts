/**
 * T-224, the pages' part: faster, with nothing a visitor sees changed.
 *   C1  the middleware asks Supabase Auth about a session only where a session matters
 *   C3  the customer's quote page and the request form get their first data from the server;
 *       the first read of a quote records no view; the form's settings are read in parallel and
 *       answered key for key as before; the call screen is fetched only where the assistant is on
 *   C4  the two embed scripts may be kept by a browser; the pixel waits for an idle page; the
 *       marketing pages stay static; the fonts stay where they are used
 *   D4  a logo is given by its own lasting address, after the check that it is the business's own
 *   F4  /get-app (a redirect) is out of the sitemap, and so out of /llms.txt
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEMO_LOGO_PATH, formatDate, type QuoteViewResponse } from '@qolumns/shared'
import type * as RateLimit from '@/lib/rate-limit'

// ---------------------------------------------------------------------------
// Stand-ins. One database for every reader, set by each test (`use(db)`).
// ---------------------------------------------------------------------------

type Answer = { data?: unknown; error?: unknown; count?: number | null }
interface Read {
  table: string
  op: 'select' | 'update' | 'insert' | 'upsert' | 'delete'
  steps: Array<[string, ...unknown[]]>
  values?: unknown
}
const WRITES = ['update', 'insert', 'upsert', 'delete'] as const

/** A database that answers each read from one function, and keeps what was asked and in what order */
function fakeDb(answer: (read: Read) => Answer, waitMs: (read: Read) => number = () => 0) {
  const reads: Read[] = []
  const order: string[] = []
  const from = (table: string) => {
    const read: Read = { table, op: 'select', steps: [] }
    const chain: unknown = new Proxy(
      {},
      {
        get(_target, name: string) {
          if (name === 'then') {
            return (done: (value: Answer) => unknown, failed: (error: unknown) => unknown) => {
              reads.push(read)
              order.push(`start ${read.table}`)
              return new Promise<Answer>((settle) => setTimeout(() => settle(answer(read)), waitMs(read)))
                .then((value) => {
                  order.push(`end ${read.table}`)
                  return value
                })
                .then(done, failed)
            }
          }
          return (...args: unknown[]) => {
            if ((WRITES as readonly string[]).includes(name)) {
              read.op = name as Read['op']
              read.values = args[0]
            } else read.steps.push([name, ...args])
            return chain
          }
        },
      }
    )
    return chain
  }
  return { db: { from } as never, reads, order }
}

const state = vi.hoisted(() => ({
  db: null as unknown,
  rate: { allowed: true, retryAfterSeconds: 0 } as { allowed: boolean; retryAfterSeconds: number },
  rateCalls: [] as unknown[][],
  whiteLabel: false as boolean | Error,
  start: null as unknown,
  token: 'tok_ok',
  user: null as { id: string } | null,
  role: 'user',
  authClients: 0,
  authCalls: 0,
}))
const use = (db: unknown) => {
  state.db = db
}

vi.mock('@/lib/supabase/server', () => ({ createAdminClient: () => state.db, createClient: async () => state.db }))
vi.mock('@/lib/r2', () => ({ isR2Configured: () => true, generateDownloadUrl: async () => 'https://signed.example/must-not-be-used' }))
vi.mock('@/lib/plan-features', () => ({
  hasCustomBranding: async () => {
    if (state.whiteLabel instanceof Error) throw state.whiteLabel
    return state.whiteLabel
  },
}))
vi.mock('@/lib/start-screen-server', () => ({ startFor: async () => state.start }))
vi.mock('@/lib/rate-limit', async (actual) => ({
  ...(await actual<typeof RateLimit>()),
  checkPublicRateLimit: async (...args: unknown[]) => {
    state.rateCalls.push(args)
    return state.rate
  },
}))
// T-236: the pixel also watches the path (a PageView on each page change)
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(`token=${state.token}`), usePathname: () => '/' }))
vi.mock('next/cache', () => ({ unstable_noStore: () => undefined }))
vi.mock('@supabase/ssr', () => ({
  createServerClient: () => {
    state.authClients += 1
    return {
      auth: {
        getUser: async () => {
          state.authCalls += 1
          return { data: { user: state.user } }
        },
      },
      from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { role: state.role } }) }) }) }),
    }
  },
}))

import { checksSession, config as middlewareConfig, middleware } from '@/middleware'
import { PLATFORM_ADMIN_ROLE } from '@/lib/roles'
import { readQuoteView } from '@/lib/quote-view'
import { WIDGET_CONFIG_CACHE, readWidgetConfig } from '@/lib/widget-config'
import { firstWidgetConfig } from '@/lib/widget-config-first'
import { logoAddress } from '@/lib/logo-address'
import { dayInAnyZone } from '@/lib/hydrated'
import { GET as widgetConfigGET } from '@/app/api/public/widget/config/route'
import { GET as quoteGET } from '@/app/api/public/quotes/[quoteId]/route'
import { GET as brandingGET } from '@/app/api/tenant/branding/route'
import { QuotePageClient } from '@/app/q/[quoteId]/QuotePageClient'
import { AssistantCall } from '@/components/assistant/AssistantCall'
import { IDLE_TIMEOUT_MS, LazyAssistantCall, NO_IDLE_WAIT_MS, forgetAssistantCallForTesting, loadAssistantCall, whenIdle } from '@/components/assistant/LazyAssistantCall'
import { MetaPixel } from '@/components/marketing/MetaPixel'
import { ROBOTS_DISALLOW, sitePages, sitemapUrls } from '@/lib/marketing/site-pages'
import { llmsText } from '@/lib/marketing/llms'
import sitemap from '@/app/sitemap'

const WEB = resolve(__dirname, '../..')
const SRC = join(WEB, 'src')
const APP = join(SRC, 'app')
const read = (path: string) => readFileSync(join(SRC, path), 'utf8')
/** A file with its comments taken out, so a rule about the code is not met by a sentence about it */
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1')

beforeEach(() => {
  state.rate = { allowed: true, retryAfterSeconds: 0 }
  state.rateCalls = []
  state.whiteLabel = false
  state.start = null
  state.token = 'tok_ok'
  state.user = null
  state.role = 'user'
  state.authClients = 0
  state.authCalls = 0
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

// ===========================================================================
// C1: the middleware
// ===========================================================================

/** Every page and route handler of the app, as the address it answers (a route group's folder is not part of it) */
function appAddresses(dir = APP, at = ''): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) return appAddresses(full, /^\(.+\)$/.test(name) ? at : `${at}/${name}`)
    return /^(page\.tsx|route\.tsx?)$/.test(name) ? [at || '/'] : []
  })
}
/** An address with something real in each `[placeholder]` */
const filled = (address: string) => address.replace(/\[[^\]]+\]/g, 'x1')

// What the ticket says, written out. A session is looked up for these and for nothing else.
const SESSION_PAGES = ['/app', '/app/quotes', '/app/quotes/qte_1', '/app/quotes/qte_1/trace', '/app/services', '/app/settings/billing', '/app/settings/branding', '/app/try-it', '/app/assistant', '/app/calendar/availability', '/setup', '/setup/anything', '/admin', '/admin/tenants', '/admin/support/problems/7', '/admin/voice-test', '/login', '/signup', '/forgot-password', '/reset-password']
const SESSION_API = ['/api/quotes', '/api/quotes/pulse', '/api/quotes/qte_1/approve', '/api/tenant/branding', '/api/tenant/logo', '/api/services', '/api/services/svc_1', '/api/billing/checkout', '/api/me', '/api/leads/new-count', '/api/support/unread', '/api/analytics', '/api/widget/config', '/api/admin/tenants', '/api/app/quotes', '/api/app/account', '/api/assistant', '/api/calendar', '/api/auth/login', '/api/auth/confirm', '/api/uploads', '/api/test-estimates', '/api/whatsapp/status', '/api/sms/config', '/api/setup-jobs', '/api/onboarding/skip', '/api/learning']
const NO_SESSION = [
  // the marketing site
  '/', '/pricing', '/features', '/murph', '/painting', '/trades', '/trades/plumbing', '/support', '/privacy', '/terms', '/data-deletion', '/demo', '/design', '/get-app', '/llms.txt', '/sitemap.xml', '/robots.txt', '/indexnow-key.txt', '/opengraph-image.png',
  // a customer's pages, the quote link and the form's frame
  '/q/qte_1', '/q/qte_1/clarify', '/quote/harbor-lane-painting', '/embed/tk_1', '/approve/tok_1', '/visit/bkg_1', '/room-model',
  // sign-in's own machinery that makes a session itself
  '/auth/callback', '/auth/confirm',
  // the public API, and the API a machine calls
  '/api/public/widget/config', '/api/public/quotes', '/api/public/quotes/qte_1', '/api/public/quotes/qte_1/accept', '/api/public/leads', '/api/public/logo/ast_123456', '/api/public/assets/ast_1', '/api/public/assistant/start', '/api/public/visits', '/api/public/uploads/init', '/api/public/approval/tok_1',
  '/api/webhooks/stripe', '/api/cron/lifecycle', '/api/internal/setup/read', '/api/marketing/event',
  // files
  '/widget.js', '/iframe-loader.js', '/murph-demo/us.m4a', '/murph-demo/gb.m4a', '/murph-demo/clip.mp4', '/brand/qolumns-wordmark.svg', '/favicon.ico', '/_next/static/chunks/main.js',
  // look-alikes of a protected name are not protected
  '/approve', '/apple-icon.png', '/application', '/administrator', '/login/extra', '/signup/extra', '/setups', '/apis',
]

describe('T-224 C1: which paths have their session looked up', () => {
  it('only the dashboard, setup, admin, the three sign-in pages, the new-password page and the signed-in API', () => {
    for (const path of [...SESSION_PAGES, ...SESSION_API]) expect(checksSession(path), path).toBe(true)
    for (const path of NO_SESSION) expect(checksSession(path), path).toBe(false)
  })

  it('every page and route of the app is decided by that rule, read from the app itself', () => {
    const addresses = [...new Set(appAddresses())].sort()
    // (the walk found the app: this many addresses at least, some of each kind)
    expect(addresses.length).toBeGreaterThan(180)
    const publicApi = ['/api/public', '/api/webhooks', '/api/cron', '/api/internal', '/api/marketing', '/api/partner-clicks']
    const under = (path: string, root: string) => path === root || path.startsWith(`${root}/`)
    const expected = (path: string) =>
      under(path, '/app') || under(path, '/setup') || under(path, '/admin') || ['/login', '/signup', '/forgot-password', '/reset-password'].includes(path) || (under(path, '/api') && !publicApi.some((root) => under(path, root)))
    const decided = { session: 0, none: 0 }
    for (const address of addresses) {
      const path = filled(address)
      expect(checksSession(path), path).toBe(expected(path))
      decided[expected(path) ? 'session' : 'none'] += 1
    }
    expect(decided.session).toBeGreaterThan(100)
    expect(decided.none).toBeGreaterThan(50)
    // every public API route there is, and both customer pages, are on the "no session" side
    for (const address of addresses.filter((a) => a.startsWith('/api/public/') || a.startsWith('/q/') || a.startsWith('/quote/') || a.startsWith('/embed/'))) expect(checksSession(filled(address)), address).toBe(false)
    // every dashboard and admin page there is, is on the other
    for (const address of addresses.filter((a) => under(a, '/app') || under(a, '/admin'))) expect(checksSession(filled(address)), address).toBe(true)
  })

  it('no public API family reads the dashboard cookie except in a route handler, which can store a refreshed session itself', () => {
    const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? files(join(dir, name)) : [join(dir, name)]))
    const readsSession = /from '@\/lib\/(supabase\/server|auth-tenant|current-tenant|admin)'[\s\S]*\b(createClient|requireTenant|currentTenant|requireAdmin)\(/
    // the machine-called families and the marketing one: none reads a session at all
    for (const family of ['webhooks', 'cron', 'internal', 'marketing']) {
      for (const file of files(join(APP, 'api', family))) expect(/\b(createClient|requireTenant|currentTenant)\(/.test(readFileSync(file, 'utf8')), file).toBe(false)
    }
    // the public API: two routes look for a signed-in business (its own test request), and they are route handlers
    const publicReaders = files(join(APP, 'api/public'))
      .filter((file) => readsSession.test(readFileSync(file, 'utf8')))
      .map((file) => file.slice(APP.length + 1))
      .sort()
    expect(publicReaders).toEqual(['api/public/leads/route.ts', 'api/public/quotes/route.ts'])
    // and no public PAGE reads a session on the server (a page cannot store a refreshed one)
    const pages = files(APP).filter((file) => /page\.tsx$|layout\.tsx$/.test(file) && !/\/app\/(\(dashboard\)|\(try\)|admin|api)\//.test(file))
    expect(pages.length).toBeGreaterThan(20)
    for (const file of pages) expect(/\b(createClient|requireTenant|currentTenant|requireAdmin)\(/.test(readFileSync(file, 'utf8')), file).toBe(false)
  })

  it('the matcher does not send the public API, audio or the two embed scripts through at all; every page still goes through', () => {
    const [matcher] = middlewareConfig.matcher
    const pattern = new RegExp(`^${matcher}$`)
    for (const path of ['/api/public/widget/config', '/api/public/quotes/qte_1', '/murph-demo/us.m4a', '/widget.js', '/iframe-loader.js', '/murph-demo/clip.mp4', '/brand/mark.svg', '/_next/static/chunks/main.js', '/_next/image', '/favicon.ico']) expect(pattern.test(path), path).toBe(false)
    for (const path of ['/', '/pricing', '/app', '/app/services', '/admin', '/login', '/signup', '/reset-password', '/quote/harlow', '/q/qte_1', '/embed/tk_1', '/api/quotes', '/api/quotes/pulse', '/api/tenant/branding', '/api/publicity']) expect(pattern.test(path), path).toBe(true)
  })
})

describe('T-224 C1: the middleware itself', () => {
  const go = (path: string, cookie = false) => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://db.example')
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-fixture')
    vi.stubEnv('RATE_LIMITS_OFF', 'true')
    return middleware(new NextRequest(`https://site.example${path}`, cookie ? { headers: { cookie: 'sb-fixture-auth-token=fixture' } } : undefined))
  }
  const where = (response: Response) => (response.headers.get('location') ? new URL(response.headers.get('location')!).pathname + new URL(response.headers.get('location')!).search : null)

  it('a public path is served with no Supabase client made and no call to Supabase Auth, signed in or not', async () => {
    for (const path of ['/', '/pricing', '/q/qte_1?token=t', '/quote/harbor-lane', '/embed/tk_1', '/api/public/widget/config?tenantKey=tk_1', '/widget.js', '/murph-demo/us.m4a', '/approve/tok_1', '/auth/callback?code=c']) {
      state.user = { id: 'usr_1' }
      const response = await go(path, true)
      expect(where(response), path).toBeNull()
      expect(response.headers.get('set-cookie'), path).toBeNull()
    }
    expect(state.authClients).toBe(0)
    expect(state.authCalls).toBe(0)
  })

  it('a protected page without a session goes to login with where it was going; with one it is served', async () => {
    expect(where(await go('/app/quotes'))).toBe('/login?next=%2Fapp%2Fquotes')
    expect(where(await go('/admin/tenants'))).toBe('/login?next=%2Fadmin%2Ftenants')
    state.user = { id: 'usr_1' }
    expect(where(await go('/app/quotes'))).toBeNull()
    expect(state.authCalls).toBe(3)
  })

  it('the admin area is for the platform admin only; anyone else signed in goes to the dashboard', async () => {
    state.user = { id: 'usr_1' }
    expect(where(await go('/admin'))).toBe('/app')
    state.role = PLATFORM_ADMIN_ROLE
    expect(where(await go('/admin'))).toBeNull()
  })

  it('a signed-in user is sent away from the sign-in pages; a signed-out one stays', async () => {
    for (const path of ['/login', '/signup', '/forgot-password']) expect(where(await go(path)), path).toBeNull()
    state.user = { id: 'usr_1' }
    for (const path of ['/login', '/signup', '/forgot-password']) expect(where(await go(path)), path).toBe('/app')
  })

  it('choosing a new password needs the session the reset link gave', async () => {
    expect(where(await go('/reset-password'))).toBe('/forgot-password?notice=link-expired')
    state.user = { id: 'usr_1' }
    expect(where(await go('/reset-password'))).toBeNull()
  })

  it('the signed-in API still has its session looked up (and so refreshed) on the way in', async () => {
    state.user = { id: 'usr_1' }
    await go('/api/quotes/pulse', true)
    await go('/api/tenant/branding', true)
    expect(state.authCalls).toBe(2)
  })

  it('the quote link page is still counted before anything else, and nothing here rewrites a path or looks at the host', () => {
    const source = code('middleware.ts')
    expect(source.indexOf('quotePageLimit(')).toBeGreaterThan(0)
    // T-226: a public path is served with the visitor's country cookies, and a UK visitor's Home or Pricing
    // is rewritten to its pounds twin (the only rewrite; pages-t226.test.ts holds it)
    expect(source.indexOf('quotePageLimit(')).toBeLessThan(source.indexOf('if (!checksSession(pathname)) {'))
    expect(source.indexOf('if (!checksSession(pathname)) {')).toBeLessThan(source.indexOf('createServerClient('))
    // (3 Dec: and the second, /?h=<key> to Home's prebuilt twin for a Meta ad; t221-headers holds that both carry Home's headers)
    expect(source.match(/NextResponse\.rewrite/g)).toHaveLength(2)
    expect(source).not.toMatch(/headers\.get\('host'\)|nextUrl\.host/)
  })
})

// ===========================================================================
// C3: the customer's quote page
// ===========================================================================

const future = new Date(Date.now() + 30 * 86_400_000).toISOString()
const quoteRow = (over: Record<string, unknown> = {}) => ({
  id: 'qte_1',
  tenant_id: 'tnt_a',
  service_id: 'svc_1',
  quote_request_id: 'req_1',
  status: 'sent',
  document_type: 'quote',
  version: 1,
  viewed_at: null,
  sent_at: '2026-11-20T23:30:00.000Z',
  approved_at: null,
  token_expires_at: future,
  pdf_asset_id: null,
  pricing_json: { currency: 'USD', subtotal: 480, taxAmount: 0, total: 480, breakdown: [{ label: 'Two rooms', amount: 480 }], notes: [] },
  content_json: { scopeSummary: 'Walls and ceilings of two rooms.', validityDays: 30 },
  customer_json: { name: 'Dana Reyes', email: 'dana.reyes@example.com', phone: null },
  clarification_questions_json: null,
  tenants: { id: 'tnt_a', name: 'Harlow Works', region: 'US', currency: 'USD', unit_system: 'imperial', template_json: null, branding_json: { logoAssetId: 'ast_logo_1', primaryColor: '#205E56', tagline: 'Since 1998' }, default_terms_text: null },
  services: { id: 'svc_1', name: 'Interior work', auto_send: true, hold_until_approved: false },
  quote_requests: { id: 'req_1', asset_ids: [], source_json: null, job_answers: null },
  ...over,
})
/** A database holding one quote. `logoOwn`: the logo's id is an image of this business's own. */
function quoteDb(row: Record<string, unknown> | null, logoOwn = true) {
  return fakeDb((asked) => {
    if (asked.table === 'quotes' && asked.op === 'select') return row ? { data: row, error: null } : { data: null, error: { message: 'no rows' } }
    if (asked.table === 'assets') return { data: logoOwn ? { r2_key: 'logos/tnt_a/logo.png' } : null, error: null }
    if (asked.table === 'quote_feedback') return { count: 0, data: null, error: null }
    return { data: null, error: null }
  })
}
const writes = (reads: Read[]) => reads.filter((r) => r.op !== 'select')

describe('T-224 C3: the first read of a quote, on the server, changes nothing', () => {
  it('the page’s read records no view; the browser’s read records it, exactly once, as before', async () => {
    const server = quoteDb(quoteRow())
    const first = await readQuoteView(server.db, { quoteId: 'qte_1', token: 'tok_ok', recordView: false })
    expect(first.status).toBe(200)
    expect(writes(server.reads)).toEqual([])

    const browser = quoteDb(quoteRow())
    const second = await readQuoteView(browser.db, { quoteId: 'qte_1', token: 'tok_ok', recordView: true })
    const written = writes(browser.reads)
    expect(written).toHaveLength(1)
    expect(written[0]!.table).toBe('quotes')
    expect(written[0]!.op).toBe('update')
    expect(Object.keys(written[0]!.values as object).sort()).toEqual(['status', 'viewed_at'])
    expect((written[0]!.values as { status: string }).status).toBe('viewed')
    expect(written[0]!.steps).toEqual([['eq', 'id', 'qte_1']])
    // and the two are given the same answer, to the letter
    expect(JSON.stringify(first.body)).toBe(JSON.stringify(second.body))
  })

  it('a quiet status check never records a view, whoever asks', async () => {
    const polled = quoteDb(quoteRow())
    await readQuoteView(polled.db, { quoteId: 'qte_1', token: 'tok_ok', poll: true, recordView: true })
    expect(writes(polled.reads)).toEqual([])
  })

  it('nothing is recorded while the quote is still being priced, or once it has been seen and is no longer "sent"', async () => {
    for (const row of [quoteRow({ status: 'queued' }), quoteRow({ status: 'viewed', viewed_at: '2026-11-21T10:00:00.000Z' }), quoteRow({ status: 'accepted', viewed_at: '2026-11-21T10:00:00.000Z' })]) {
      const db = quoteDb(row)
      await readQuoteView(db.db, { quoteId: 'qte_1', token: 'tok_ok', recordView: true })
      expect(writes(db.reads), String(row.status)).toEqual([])
    }
  })

  it('who may read is one rule: the quote’s id AND its token, not run out; the answers for a bad link are the API’s own', async () => {
    const missing = quoteDb(null)
    expect(await readQuoteView(missing.db, { quoteId: 'qte_1', token: 'wrong', recordView: false })).toEqual({ status: 404, body: { error: { code: 'QUOTE_NOT_FOUND', message: 'Quote not found or invalid token' } } })
    const lookedUp = missing.reads[0]!
    expect(lookedUp.steps.some(([step, column, value]) => step === 'eq' && column === 'id' && value === 'qte_1')).toBe(true)
    // the token goes in hashed, through the one filter every token route uses
    const or = lookedUp.steps.find(([step]) => step === 'or')
    expect(String(or?.[1])).toMatch(/quote_token_hash\.eq\.[0-9a-f]{64}/)
    expect(String(or?.[1])).not.toContain('wrong')

    const expired = quoteDb(quoteRow({ token_expires_at: '2026-01-01T00:00:00.000Z' }))
    expect(await readQuoteView(expired.db, { quoteId: 'qte_1', token: 'tok_ok', recordView: true })).toEqual({ status: 410, body: { error: { code: 'TOKEN_EXPIRED', message: 'Quote link has expired' } } })
    // a link that has run out is never a view
    expect(writes(expired.reads)).toEqual([])
  })

  it('the route is the browser’s read: it records the view, not on ?poll=1, and answers as it always did', async () => {
    const open = quoteDb(quoteRow())
    use(open.db)
    const answer = await quoteGET(new Request('https://site.example/api/public/quotes/qte_1?token=tok_ok'), { params: { quoteId: 'qte_1' } })
    expect(answer.status).toBe(200)
    expect(((await answer.json()) as QuoteViewResponse).business.name).toBe('Harlow Works')
    expect(writes(open.reads)).toHaveLength(1)
    // a customer's quote is never kept by a CDN: the route sets no header that would allow it
    expect(answer.headers.get('cache-control')).toBeNull()

    const quiet = quoteDb(quoteRow())
    use(quiet.db)
    await quoteGET(new Request('https://site.example/api/public/quotes/qte_1?token=tok_ok&poll=1'), { params: { quoteId: 'qte_1' } })
    expect(writes(quiet.reads)).toEqual([])

    const none = await quoteGET(new Request('https://site.example/api/public/quotes/qte_1'), { params: { quoteId: 'qte_1' } })
    expect(none.status).toBe(401)
    expect(await none.json()).toEqual({ error: { code: 'MISSING_TOKEN', message: 'Token is required' } })
    use(quoteDb(null).db)
    expect((await quoteGET(new Request('https://site.example/api/public/quotes/qte_1?token=bad'), { params: { quoteId: 'qte_1' } })).status).toBe(404)
  })

  it('in the code: one write in the reader, behind `recordView`; the page asks with it off, the route with it on', () => {
    const reader = code('lib/quote-view.ts')
    expect(reader.match(/\.(update|insert|upsert|delete|rpc)\(/g)).toEqual(['.update(', '.update('])
    // (the first `.update(` is the hash of the token; the second is the view)
    expect(reader).toContain("createHash('sha256').update(token)")
    expect(reader).toMatch(/if \(options\.recordView && !isStatusPoll && !isQuoteProcessing\(quote\.status\) && \(!quote\.viewed_at \|\| quote\.status === 'sent'\)\) \{\s+await supabase\s+\.from\('quotes'\)\s+\.update\(/)
    const page = code('app/q/[quoteId]/page.tsx')
    expect(page).not.toContain("'use client'")
    expect(page).toContain("readQuoteView(createAdminClient(), { quoteId, token, recordView: false })")
    expect(page).not.toMatch(/recordView: true|fetch\(/)
    const route = code('app/api/public/quotes/[quoteId]/route.ts')
    expect(route).toMatch(/readQuoteView\(createAdminClient\(\), \{\s+quoteId,\s+token,\s+poll: url\.searchParams\.get\('poll'\) === '1',\s+recordView: true,\s+\}\)/)
    // the rules for who may read are in one file: neither the page nor the route asks the database itself
    for (const file of [page, route]) expect(file).not.toMatch(/\.from\(/)
  })
})

describe('T-224 C3: the quote page is drawn with the server’s data', () => {
  const page = (initial: unknown) => renderToStaticMarkup(createElement(QuotePageClient, { quoteId: 'qte_1', initial } as never))
  const view = async (over: Record<string, unknown> = {}) => {
    const db = quoteDb(quoteRow(over))
    const result = await readQuoteView(db.db, { quoteId: 'qte_1', token: 'tok_ok', recordView: false })
    return JSON.parse(JSON.stringify(result.body)) as QuoteViewResponse
  }

  it('with the quote: the estimate itself, and no "Preparing your estimate…" screen', async () => {
    const markup = page({ quote: await view() })
    expect(markup).toContain('data-testid="business-name"')
    expect(markup).toContain('Harlow Works')
    expect(markup).toContain('Price breakdown')
    expect(markup).toContain('Two rooms')
    expect(markup).toContain('480')
    expect(markup).not.toContain('Preparing your estimate…')
    // the accept button is there from the first paint (nothing has been accepted)
    expect(markup).toContain('Accept')
    expect(markup).not.toContain('data-testid="accepted"')
  })

  it('an accepted or declined quote opens as that, as it did after the page’s own read', async () => {
    expect(page({ quote: await view({ status: 'accepted', viewed_at: '2026-11-21T10:00:00.000Z' }) })).toContain('data-testid="accepted"')
    expect(page({ quote: await view({ status: 'declined', viewed_at: '2026-11-21T10:00:00.000Z' }) })).not.toContain('data-testid="accepted"')
  })

  it('a quote still being priced shows the same waiting document as before', async () => {
    const markup = page({ quote: await view({ status: 'queued', pricing_json: { currency: 'USD', subtotal: 0, taxAmount: 0, total: 0, breakdown: [], notes: [] } }) })
    expect(markup).toContain('data-testid="preparing"')
    expect(markup).toContain('Preparing your estimate')
  })

  it('a link that cannot be opened says the same sentence at once; no data means the page reads it itself, as before', () => {
    const bad = page({ error: 'Quote not found or invalid token' })
    expect(bad).toContain('This estimate can&#x27;t be opened')
    expect(bad).toContain('Quote not found or invalid token')
    const alone = page(null)
    expect(alone).toContain('Preparing your estimate…')
    expect(alone).toContain('tape-measuring')
  })

  it('the server page: the same token the page reads, the page’s own sentences, never stored, and a failed read hands over nothing', () => {
    const source = code('app/q/[quoteId]/page.tsx')
    expect(source).toContain("export const dynamic = 'force-dynamic'")
    expect(source).toContain('noStore()')
    expect(source).toContain("if (!token) return { error: 'Missing access token' }")
    expect(source).toContain("return { error: result.body.error.message || 'Failed to load quote' }")
    expect(source).toMatch(/catch \(error\) \{[\s\S]+return null\s+\}/)
    // nothing of the customer or the token is logged
    expect(source).toMatch(/console\.error\('\[Quote page\] the first read failed:', error instanceof Error \? error\.name : 'unknown error'\)/)
    // what is handed over is what the API would have sent: JSON
    expect(source).toContain('JSON.parse(JSON.stringify(result.body))')
    // noindex is still the layout's (T-223), and the layout is untouched
    expect(read('app/q/[quoteId]/layout.tsx')).toContain('robots: { index: false, follow: false }')
    const client = code('app/q/[quoteId]/QuotePageClient.tsx')
    expect(client.trimStart().startsWith("'use client'")).toBe(true)
    // the page still makes its own read when it runs (that read is the view), and its later reads are unchanged
    expect(client.match(/fetch\(`\/api\/public\/quotes\/\$\{quoteId\}\?token=\$\{token\}`\)/g)?.length).toBe(3)
    expect(client.match(/fetch\(`\/api\/public\/quotes\/\$\{quoteId\}\?token=\$\{token\}&poll=1`\)/g)?.length).toBe(3)
    expect(client).toContain('if (firstError) return')
    // a failed refresh never takes a quote that is on the page off it
    expect(client).toContain("if (!first) setError(data.error?.message || 'Failed to load quote')")
    expect(client).toContain("if (!first) setError('Failed to load quote')")
    // an older answer is never put over what the customer has just done
    expect(client).toContain('if (newerShown.current) return')
  })

  it('a date is the stored calendar day until the browser has the page, in every time zone the server or a reader may be in', async () => {
    const zone = process.env.TZ
    try {
      for (const tz of ['UTC', 'America/Los_Angeles', 'Pacific/Auckland', 'Asia/Kolkata']) {
        process.env.TZ = tz
        expect(formatDate(dayInAnyZone('2026-12-12T23:30:00.000Z'), 'en-US'), tz).toBe('Dec 12, 2026')
        expect(formatDate(dayInAnyZone('2026-12-12T00:10:00.000Z'), 'en-US'), tz).toBe('Dec 12, 2026')
      }
      // on the server (and while the browser takes the page over) "Valid until" is that day: sent 20 Nov 23:30 UTC, 30 days
      process.env.TZ = 'America/Los_Angeles'
      expect(page({ quote: await view() })).toContain('Dec 20, 2026')
    } finally {
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
    }
    expect(dayInAnyZone('not a date')).toBe('not a date')
    // once the page is the browser's, the date is the browser's own, as it always was
    expect(code('app/q/[quoteId]/QuotePageClient.tsx')).toContain("formatDate(hydrated ? validUntil : dayInAnyZone(validUntil), locale)")
  })
})

// ===========================================================================
// C3: the request form's settings
// ===========================================================================

const fieldsConfig = { fields: [{ fieldId: 'rooms', label: 'How many rooms?', type: 'number' }, { fieldId: 'gate', label: 'Is there a side gate?', type: 'boolean', serviceId: 'svc_b' }], files: { minPhotos: 0, maxPhotos: 6, maxDocs: 2 } }
interface FormData {
  site?: Record<string, unknown> | null
  tenant?: Record<string, unknown> | null
  services?: Array<Record<string, unknown>>
  servicesError?: unknown
  rules?: Array<Record<string, unknown>>
  configs?: Array<Record<string, unknown>>
  logoOwn?: boolean
}
function formDb(data: FormData = {}, waitMs?: (read: Read) => number) {
  const set: Required<FormData> = {
    site: { tenant_id: 'tnt_a', is_active: true },
    tenant: { name: 'Harlow Works', region: 'US', branding_json: { logoAssetId: 'ast_logo_1', primaryColor: '#205E56', tagline: 'Since 1998' }, contact_requirement: 'both', is_demo: false },
    services: [
      { id: 'svc_a', name: 'Deck staining', media_config: { minPhotos: 2, maxPhotos: 5, photoGuidance: 'The whole deck', requiredAngles: [] }, expected_signals: ['deck'], work_steps: null },
      { id: 'svc_b', name: 'Fence repair', media_config: null, expected_signals: null, work_steps: null },
    ],
    servicesError: null,
    rules: [{ service_id: 'svc_a', rules_json: { measurementModel: { type: 'per_unit', unit: 'sqft' }, workSteps: [] } }],
    configs: [
      { service_id: null, config_json: fieldsConfig },
      { service_id: 'svc_a', config_json: { fields: [{ fieldId: 'age', label: 'How old is the deck?', type: 'text' }] } },
    ],
    logoOwn: true,
    ...data,
  }
  return fakeDb((asked) => {
    switch (asked.table) {
      case 'tenant_sites':
        return set.site ? { data: set.site, error: null } : { data: null, error: { message: 'no rows' } }
      case 'tenants':
        return set.tenant ? { data: set.tenant, error: null } : { data: null, error: { message: 'no rows' } }
      case 'services':
        return set.servicesError ? { data: null, error: set.servicesError } : { data: set.services, error: null }
      case 'service_pricing_rules':
        return { data: set.rules, error: null }
      case 'widget_configs':
        return { data: set.configs, error: null }
      case 'assets':
        return { data: set.logoOwn ? { r2_key: 'logos/tnt_a/logo.png' } : null, error: null }
      default:
        return { data: null, error: null }
    }
  }, waitMs)
}

/** The answer for the fixture above, as one string: every key, in its order, exactly as the route gave it before T-224 (the logo's address aside) */
const FORM_ANSWER =
  '{"tenantName":"Harlow Works","region":{"code":"US","locale":"en-US","postalCodeLabel":"ZIP code","postalCodeExample":"e.g., 78701","phoneExample":"e.g., (512) 555-0123","phoneHint":"Include your area code."},' +
  '"contactRequirement":"both","branding":{"primaryColor":"#205E56","logoUrl":"/api/public/logo/ast_logo_1","tagline":"Since 1998","showPoweredBy":true},' +
  '"services":[{"id":"svc_a","name":"Deck staining","mediaConfig":{"minPhotos":2,"maxPhotos":5,"photoGuidance":"The whole deck","requiredAngles":[]},"measurementModel":{"type":"per_unit","unit":"sqft"},"expectedSignals":["deck"]},' +
  '{"id":"svc_b","name":"Fence repair","mediaConfig":{"minPhotos":1,"maxPhotos":8,"photoGuidance":null,"requiredAngles":[]},"measurementModel":null,"expectedSignals":[]}],' +
  '"fields":[{"fieldId":"rooms","label":"How many rooms?","type":"number"}],"globalFields":[{"fieldId":"rooms","label":"How many rooms?","type":"number"}],' +
  '"serviceFields":{"svc_a":[{"fieldId":"age","label":"How old is the deck?","type":"text"}],"svc_b":[{"fieldId":"gate","label":"Is there a side gate?","type":"boolean","serviceId":"svc_b"}]},' +
  '"files":{"minPhotos":0,"maxPhotos":6,"maxDocs":2}}'

describe('T-224 C3: the form’s settings are read in parallel and answered as before', () => {
  it('the same answer, key for key and in the same order', async () => {
    const { db } = formDb()
    const result = await readWidgetConfig(db, 'tk_1')
    expect(result.status).toBe(200)
    const body = JSON.parse(JSON.stringify(result.body)) as { region: Record<string, string> }
    // (the region's own words are the region's: taken from the answer so this test is about shape and order)
    const expected = JSON.parse(FORM_ANSWER) as { region: Record<string, string> }
    expected.region = { ...expected.region, postalCodeExample: body.region.postalCodeExample!, phoneExample: body.region.phoneExample!, phoneHint: body.region.phoneHint!, postalCodeLabel: body.region.postalCodeLabel! }
    expect(JSON.stringify(body)).toBe(JSON.stringify(expected))
    expect(Object.keys(body)).toEqual(['tenantName', 'region', 'contactRequirement', 'branding', 'services', 'fields', 'globalFields', 'serviceFields', 'files'])
    expect(Object.keys(body.region)).toEqual(['code', 'locale', 'postalCodeLabel', 'postalCodeExample', 'phoneExample', 'phoneHint'])
  })

  it('the start screen is the last key when there is one, and absent when there is none; the badge follows the plan', async () => {
    state.start = { choices: ['estimate', 'talk'], ask: true, assistant: { engine: 'gemini' } }
    state.whiteLabel = true
    const result = await readWidgetConfig(formDb().db, 'tk_1')
    const body = result.body as { start?: unknown; branding: { showPoweredBy: boolean } }
    expect(Object.keys(body).at(-1)).toBe('start')
    expect(body.start).toEqual(state.start)
    expect(body.branding.showPoweredBy).toBe(false)
    state.start = null
    expect('start' in (await readWidgetConfig(formDb().db, 'tk_1')).body).toBe(false)
  })

  it('three steps, not eight: the business; then everything that needs only its id, at once; then what needs those rows, at once', async () => {
    const { db, order } = formDb({}, () => 5)
    await readWidgetConfig(db, 'tk_1')
    const at = (event: string) => order.indexOf(event)
    // the business is found before anything else is asked
    expect(order[0]).toBe('start tenant_sites')
    expect(order[1]).toBe('end tenant_sites')
    // its row, its services and its form settings are all asked before any of them has answered
    const firstAnswer = Math.min(at('end tenants'), at('end services'), at('end widget_configs'))
    for (const table of ['tenants', 'services', 'widget_configs']) expect(at(`start ${table}`), table).toBeLessThan(firstAnswer)
    // the price lines need the services, and the logo's check needs the business's row: both are asked together, after
    const lastOfFirst = Math.max(at('end tenants'), at('end services'), at('end widget_configs'))
    expect(at('start service_pricing_rules')).toBeGreaterThan(lastOfFirst)
    expect(at('start assets')).toBeGreaterThan(lastOfFirst)
    expect(at('start assets')).toBeLessThan(at('end service_pricing_rules'))
    expect(order.filter((event) => event.startsWith('start'))).toHaveLength(6)
  })

  it('each read asks what it asked before', async () => {
    const { db, reads } = formDb()
    await readWidgetConfig(db, 'tk_1')
    const of = (table: string) => reads.find((r) => r.table === table)!.steps
    expect(of('tenant_sites')).toEqual([['select', 'tenant_id, is_active'], ['eq', 'tenant_key', 'tk_1'], ['single']])
    expect(of('tenants')).toEqual([['select', 'name, region, country, branding_json, contact_requirement, is_demo'], ['eq', 'id', 'tnt_a'], ['single']])
    expect(of('services')).toEqual([['select', 'id, name, media_config, expected_signals, work_steps'], ['eq', 'tenant_id', 'tnt_a'], ['eq', 'active', true], ['order', 'name']])
    expect(of('service_pricing_rules')).toEqual([['select', 'service_id, rules_json'], ['in', 'service_id', ['svc_a', 'svc_b']]])
    expect(of('widget_configs')).toEqual([['select', 'service_id, config_json'], ['eq', 'tenant_id', 'tnt_a']])
    // a business with no services still asks for no rule at all
    const none = formDb({ services: [] })
    await readWidgetConfig(none.db, 'tk_1')
    expect(none.reads.find((r) => r.table === 'service_pricing_rules')!.steps[1]).toEqual(['in', 'service_id', ['__none__']])
  })

  it('which failure is answered is unchanged, whatever else failed beside it', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(await readWidgetConfig(formDb({ site: null }).db, 'nope')).toEqual({ status: 400, body: { error: { code: 'INVALID_TENANT_KEY', message: 'Invalid or unknown tenant key' } } })
    const inactive = formDb({ site: { tenant_id: 'tnt_a', is_active: false } })
    expect(await readWidgetConfig(inactive.db, 'tk_1')).toEqual({ status: 403, body: { error: { code: 'TENANT_INACTIVE', message: 'This tenant is not active' } } })
    // a business that is not active is told so before anything else of it is read
    expect(inactive.reads.map((r) => r.table)).toEqual(['tenant_sites'])
    // the business's row is looked at before its services, as it was when one was read after the other
    expect(await readWidgetConfig(formDb({ tenant: null, servicesError: { message: 'down' } }).db, 'tk_1')).toEqual({ status: 404, body: { error: { code: 'TENANT_NOT_FOUND', message: 'Tenant not found' } } })
    expect(await readWidgetConfig(formDb({ servicesError: { message: 'down' } }).db, 'tk_1')).toEqual({ status: 500, body: { error: { code: 'INTERNAL_ERROR', message: 'Failed to load services' } } })
    // a plan read that throws is raised only after those two have been looked at
    state.whiteLabel = new Error('plan read failed')
    expect((await readWidgetConfig(formDb({ tenant: null }).db, 'tk_1')).status).toBe(404)
    expect((await readWidgetConfig(formDb({ servicesError: { message: 'down' } }).db, 'tk_1')).status).toBe(500)
    await expect(readWidgetConfig(formDb().db, 'tk_1')).rejects.toThrow('plan read failed')
    quiet.mockRestore()
  })

  it('nothing in the reader looks at who is asking', () => {
    const reader = code('lib/widget-config.ts')
    expect(reader).not.toMatch(/cookies\(|headers\(|getClientIp|request\b|auth\.getUser|createClient\(/)
    expect(reader.match(/await Promise\.all\(/g)?.length).toBe(2)
  })
})

describe('T-224 C3: the settings’ route may be reused for a minute, on success only', () => {
  const ask = (query: string) => widgetConfigGET(new Request(`https://site.example/api/public/widget/config${query}`))

  it('a good answer carries the header, and is the reader’s answer', async () => {
    use(formDb().db)
    const answer = await ask('?tenantKey=tk_1')
    expect(answer.status).toBe(200)
    expect(answer.headers.get('cache-control')).toBe('public, s-maxage=60, stale-while-revalidate=300')
    expect(WIDGET_CONFIG_CACHE).toBe('public, s-maxage=60, stale-while-revalidate=300')
    expect(JSON.stringify(await answer.json())).toBe(JSON.stringify((await readWidgetConfig(formDb().db, 'tk_1')).body))
    // the limit is still asked first, by address and by business
    expect(state.rateCalls).toHaveLength(1)
    expect(state.rateCalls[0]![0]).toBe('widget_config')
    expect((state.rateCalls[0]![1] as { tenantKey: string }).tenantKey).toBe('tk_1')
  })

  it('no error, refusal or rate-limited answer is ever reusable', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const reusable = (answer: Response) => /public|s-maxage/.test(answer.headers.get('cache-control') ?? '')
    const missing = await ask('')
    expect(missing.status).toBe(400)
    expect(reusable(missing)).toBe(false)
    use(formDb({ site: null }).db)
    const unknown = await ask('?tenantKey=nope')
    expect(unknown.status).toBe(400)
    expect(reusable(unknown)).toBe(false)
    use(formDb({ site: { tenant_id: 'tnt_a', is_active: false } }).db)
    const inactive = await ask('?tenantKey=tk_1')
    expect(inactive.status).toBe(403)
    expect(reusable(inactive)).toBe(false)
    use(formDb({ tenant: null }).db)
    expect(reusable(await ask('?tenantKey=tk_1'))).toBe(false)
    use(formDb({ servicesError: { message: 'down' } }).db)
    const down = await ask('?tenantKey=tk_1')
    expect(down.status).toBe(500)
    expect(reusable(down)).toBe(false)
    state.whiteLabel = new Error('plan read failed')
    use(formDb().db)
    const threw = await ask('?tenantKey=tk_1')
    expect(threw.status).toBe(500)
    expect(reusable(threw)).toBe(false)
    state.whiteLabel = false
    state.rate = { allowed: false, retryAfterSeconds: 30 }
    const limited = await ask('?tenantKey=tk_1')
    expect(limited.status).toBe(429)
    expect(reusable(limited)).toBe(false)
    quiet.mockRestore()
  })

  it('a business trying its own form asks for an answer nobody has kept', async () => {
    use(formDb().db)
    const fresh = await ask('?tenantKey=tk_1&fresh=1')
    expect(fresh.status).toBe(200)
    expect(fresh.headers.get('cache-control')).toBeNull()
    // (read whole: the form's source has an `image/*` in it, which a comment-stripper would take for a comment)
    const widget = read('components/embed/EstimateWidget.tsx')
    // the browser keeps no copy of its own (`no-store`): only the CDN in front of the route may hold the answer
    expect(widget).toContain("fetch(`/api/public/widget/config?tenantKey=${tenantKey}${ownTest ? '&fresh=1' : ''}`, { cache: 'no-store' })")
    expect(widget.match(/api\/public\/widget\/config/g)?.length).toBe(1)
  })
})

describe('T-224 C3: the form is handed its settings by the page', () => {
  it('a good read is handed over as the API would have sent it; anything else hands over nothing and the form asks for itself', async () => {
    use(formDb().db)
    expect(JSON.stringify(await firstWidgetConfig('tk_1'))).toBe(JSON.stringify((await readWidgetConfig(formDb().db, 'tk_1')).body))
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    use(formDb({ site: null }).db)
    expect(await firstWidgetConfig('nope')).toBeNull()
    use(formDb({ site: { tenant_id: 'tnt_a', is_active: false } }).db)
    expect(await firstWidgetConfig('tk_1')).toBeNull()
    use(formDb({ servicesError: { message: 'down' } }).db)
    expect(await firstWidgetConfig('tk_1')).toBeNull()
    state.whiteLabel = new Error('plan read failed')
    use(formDb().db)
    expect(await firstWidgetConfig('tk_1')).toBeNull()
    // only the error's name is logged
    expect(quiet.mock.calls.flat().join(' ')).not.toContain('plan read failed')
    quiet.mockRestore()
  })

  it('the form’s frame is held to the settings’ own rate limit; the quote link page is not counted a second time', async () => {
    use(formDb().db)
    const headers = new Headers({ 'x-forwarded-for': '203.0.113.9' })
    expect(await firstWidgetConfig('tk_1', { headers })).not.toBeNull()
    expect(state.rateCalls).toEqual([['widget_config', { ip: '203.0.113.9', tenantKey: 'tk_1' }]])
    // over the limit: nothing is read here, and the form's own request is answered by the API as it always was
    state.rate = { allowed: false, retryAfterSeconds: 30 }
    const limited = formDb()
    use(limited.db)
    expect(await firstWidgetConfig('tk_1', { headers })).toBeNull()
    expect(limited.reads).toEqual([])
    state.rate = { allowed: true, retryAfterSeconds: 0 }
    state.rateCalls = []
    await firstWidgetConfig('tk_1')
    expect(state.rateCalls).toEqual([])
    const quotePage = code('app/quote/[slug]/page.tsx')
    expect(quotePage).toContain('await firstWidgetConfig(result.tenantKey)')
    expect(quotePage).not.toContain('checkPublicRateLimit')
    const embed = code('app/embed/[tenantKey]/page.tsx')
    expect(embed).toContain('await firstWidgetConfig(params.tenantKey, { headers: headers() })')
    expect(embed).toContain("export const dynamic = 'force-dynamic'")
    expect(embed).not.toContain("'use client'")
    // T-227: and it tells the form it is in a frame (it then posts to the parent's origin only)
    expect(embed).toContain('<EstimateWidget tenantKey={params.tenantKey} initialConfig={initialConfig} framed />')
  })

  it('the quote link is looked up once for a request, and afresh for every visit', () => {
    const page = code('app/quote/[slug]/page.tsx')
    expect(page).toContain("import { cache } from 'react'")
    expect(page).toContain('const resolve = cache(async (slug: string) => resolveQuoteLink(supabaseQuoteLinkStore(createAdminClient()), slug))')
    expect(page.match(/await resolve\(params\.slug\)/g)?.length).toBe(2)
    expect(page).toContain("export const dynamic = 'force-dynamic'")
    expect(page).toMatch(/^\s*headers\(\)$/m)
  })

  it('the form uses what it was handed once, for its first read, and asks the API for any later one', () => {
    const widget = read('components/embed/EstimateWidget.tsx')
    expect(widget).toContain('const firstConfig = useRef<WidgetData | null>(initialConfig)')
    expect(widget).toMatch(/let data = firstConfig\.current\s+firstConfig\.current = null\s+if \(!data\) \{\s+(\/\/ [^\n]+\n\s+)+const response = await fetch\(/)
    // the loading screen and the error screen are the ones it always had
    expect(widget).toContain("setError(answer.error?.message || 'Failed to load widget')")
    expect(widget).toContain("{step === 'loading' && <LoadingState />}")
  })
})

// ===========================================================================
// D4: the logo's address
// ===========================================================================

describe('T-224 D4: a logo is given by its own lasting address, only when it is the business’s own', () => {
  it('the address is the logo route’s, and only for an id that route accepts', () => {
    expect(logoAddress('ast_logo_1')).toBe('/api/public/logo/ast_logo_1')
    expect(logoAddress('4b0f6a52-1c7e-4d7f-9a57-0d1f2c3b4a59')).toBe('/api/public/logo/4b0f6a52-1c7e-4d7f-9a57-0d1f2c3b4a59')
    for (const bad of [null, undefined, '', 'ab', 'has space', '../assets/x', 'a/b/c/d/e', { id: 'ast_logo_1' }, 'x'.repeat(81)]) expect(logoAddress(bad), String(bad)).toBeNull()
    // the same shape the route itself checks
    expect(read('app/api/public/logo/[assetId]/route.ts')).toContain('/^[A-Za-z0-9_-]{6,80}$/.test(assetId)')
    expect(read('lib/logo-address.ts')).toContain('/^[A-Za-z0-9_-]{6,80}$/')
  })

  it('the form’s settings: the address when the picture is the business’s own image, nothing when it is not', async () => {
    const own = formDb()
    expect(((await readWidgetConfig(own.db, 'tk_1')).body as { branding: { logoUrl: string | null } }).branding.logoUrl).toBe('/api/public/logo/ast_logo_1')
    // T-221's check, unchanged: by this business as well as by the id, and an image
    expect(own.reads.find((r) => r.table === 'assets')!.steps).toEqual([['select', 'r2_key'], ['eq', 'id', 'ast_logo_1'], ['eq', 'tenant_id', 'tnt_a'], ['eq', 'type', 'image'], ['maybeSingle']])
    const other = formDb({ logoOwn: false })
    expect(((await readWidgetConfig(other.db, 'tk_1')).body as { branding: { logoUrl: string | null } }).branding.logoUrl).toBeNull()
    const none = formDb({ tenant: { name: 'Harlow Works', region: 'us', branding_json: {}, contact_requirement: 'email', is_demo: false } })
    expect(((await readWidgetConfig(none.db, 'tk_1')).body as { branding: { logoUrl: string | null } }).branding.logoUrl).toBeNull()
    expect(none.reads.some((r) => r.table === 'assets')).toBe(false)
  })

  it('the example business keeps its own file, and nothing is looked up for it', async () => {
    const demo = formDb({ tenant: { name: 'Example Home Services', region: 'us', branding_json: { logoAssetId: 'ast_logo_1' }, contact_requirement: 'email', is_demo: true } })
    expect(((await readWidgetConfig(demo.db, 'tk_demo')).body as { branding: { logoUrl: string | null } }).branding.logoUrl).toBe(DEMO_LOGO_PATH)
    expect(demo.reads.some((r) => r.table === 'assets')).toBe(false)
  })

  it('the customer’s quote: the same address, the same check; another business’s picture is given no address', async () => {
    const own = quoteDb(quoteRow())
    const answered = await readQuoteView(own.db, { quoteId: 'qte_1', token: 'tok_ok', recordView: false })
    expect((answered.body as QuoteViewResponse).business.logoUrl).toBe('/api/public/logo/ast_logo_1')
    expect(own.reads.find((r) => r.table === 'assets')!.steps).toEqual([['select', 'r2_key'], ['eq', 'id', 'ast_logo_1'], ['eq', 'tenant_id', 'tnt_a'], ['eq', 'type', 'image'], ['maybeSingle']])
    const other = quoteDb(quoteRow(), false)
    expect(((await readQuoteView(other.db, { quoteId: 'qte_1', token: 'tok_ok', recordView: false })).body as QuoteViewResponse).business.logoUrl).toBeUndefined()
  })

  it('the branding settings: the same address for the saved logo, after the same check', async () => {
    const answers = (logoOwn: boolean) =>
      fakeDb((asked) => {
        if (asked.table === 'user_profiles') return { data: { tenant_id: 'tnt_a' }, error: null }
        if (asked.table === 'tenants') return { data: { id: 'tnt_a', name: 'Harlow Works', branding_json: { logoAssetId: 'ast_logo_1' }, template_json: null, region: 'us', currency: 'USD', unit_system: 'imperial', tax_enabled: false, tax_label: null, tax_rate: 0 }, error: null }
        if (asked.table === 'assets') return { data: logoOwn ? { r2_key: 'logos/tnt_a/logo.png' } : null, error: null }
        if (asked.table === 'services') return { data: [], error: null }
        return { data: null, error: null }
      })
    const withAuth = (db: unknown) => Object.assign(db as object, { auth: { getUser: async () => ({ data: { user: { id: 'usr_1' } }, error: null }) } })
    const own = answers(true)
    use(withAuth(own.db))
    const answer = await brandingGET()
    expect(answer.status).toBe(200)
    expect(((await answer.json()) as { logoUrl: string | null }).logoUrl).toBe('/api/public/logo/ast_logo_1')
    const other = answers(false)
    use(withAuth(other.db))
    expect(((await (await brandingGET()).json()) as { logoUrl: string | null }).logoUrl).toBeNull()
  })

  it('none of the three signs a storage address for a logo any more; emails and PDFs are untouched', () => {
    for (const file of ['lib/widget-config.ts', 'lib/quote-view.ts', 'app/api/tenant/branding/route.ts', 'app/api/public/widget/config/route.ts', 'app/api/public/quotes/[quoteId]/route.ts']) expect(code(file), file).not.toContain('generateDownloadUrl')
    for (const file of ['lib/widget-config.ts', 'lib/quote-view.ts', 'app/api/tenant/branding/route.ts']) {
      const source = code(file)
      expect(source, file).toMatch(/ownLogoKey\(supabase, [\w.]+, (branding|brandingJson)\.logoAssetId\)/)
      expect(source, file).toMatch(/logoAddress\((branding|brandingJson)\.logoAssetId\)/)
    }
    // a PDF still embeds the file by a signed address, and an email still carries the whole address
    expect(read('lib/quote-pdf.ts')).toContain('if (logoKey) logoUrl = await generateDownloadUrl(logoKey)')
    expect(read('lib/customer-email-brand.ts')).toContain('businessLogoUrl(process.env.NEXT_PUBLIC_APP_URL, logoAssetId)')
  })

  it('the logo route enforces its own rule: only the logo that picture’s own business has set today, and it may be kept', () => {
    const route = code('app/api/public/logo/[assetId]/route.ts')
    expect(route).toContain("if (!row || row.type !== 'image' || !row.r2_key) return notFound()")
    expect(route).toContain(".eq('id', row.tenant_id)")
    expect(route).toContain('if (current !== row.id) return notFound()')
    expect(route).toMatch(/'Cache-Control': `public, max-age=\$\{REUSE_SECONDS\}`/)
    // every page that shows the address serves /api/public/ itself, a business's own address included
    expect(read('../../../packages/shared/src/own-address.ts')).toMatch(/SERVED_PREFIXES = \[[^\]]*'\/api\/public\/'/)
  })
})

// ===========================================================================
// C3: the call screen is fetched only where the assistant is on
// ===========================================================================

/** Every file a file pulls into its own script: its imports that are not types and not fetched later */
function bundleOf(entry: string): Set<string> {
  const seen = new Set<string>()
  const at = (from: string, spec: string): string | null => {
    const base = spec.startsWith('@/') ? join(SRC, spec.slice(2)) : spec.startsWith('.') ? join(dirname(from), spec) : null
    if (!base) return null
    for (const tail of ['', '.ts', '.tsx', '/index.ts', '/index.tsx']) if (existsSync(base + tail) && statSync(base + tail).isFile()) return base + tail
    return null
  }
  const walk = (file: string) => {
    if (seen.has(file)) return
    seen.add(file)
    const source = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    for (const found of source.matchAll(/^\s*(?:import|export)\s+(type\s+)?[^'"]*?from\s+['"]([^'"]+)['"]|^\s*import\s+['"]([^'"]+)['"]/gm)) {
      if (found[1]) continue // `import type`: nothing at run time
      const next = at(file, found[2] ?? found[3] ?? '')
      if (next) walk(next)
    }
  }
  walk(join(SRC, entry))
  return seen
}
const inBundle = (entry: string, file: string) => bundleOf(entry).has(join(SRC, file))

describe('T-224 C3: the call screen and the voice engine are not in the first script', () => {
  it('neither the quote page nor the request form pulls them in; both fetch them through one small file', () => {
    for (const entry of ['app/q/[quoteId]/QuotePageClient.tsx', 'components/embed/EstimateWidget.tsx', 'components/embed/StartScreen.tsx', 'components/assistant/LazyAssistantCall.tsx']) {
      expect(inBundle(entry, 'components/assistant/AssistantCall.tsx'), entry).toBe(false)
      expect(inBundle(entry, 'lib/assistant/call-client.ts'), entry).toBe(false)
    }
    // (the walk works: it does find them from the files that do import them, and it finds the small file)
    expect(inBundle('components/assistant/AssistantCall.tsx', 'lib/assistant/call-client.ts')).toBe(true)
    expect(inBundle('components/assistant/SettingsSections.tsx', 'lib/assistant/call-client.ts')).toBe(true)
    expect(inBundle('app/q/[quoteId]/QuotePageClient.tsx', 'components/assistant/LazyAssistantCall.tsx')).toBe(true)
    expect(inBundle('components/embed/EstimateWidget.tsx', 'components/assistant/LazyAssistantCall.tsx')).toBe(true)
    const lazy = read('components/assistant/LazyAssistantCall.tsx')
    expect(lazy).toContain("import type { AssistantCall } from './AssistantCall'")
    expect(code('components/assistant/LazyAssistantCall.tsx').match(/import\('\.\/AssistantCall'\)/g)?.length).toBe(1)
    expect(code('components/assistant/LazyAssistantCall.tsx')).not.toMatch(/call-client|useTurnstile/)
  })

  it('only where the business has her on: the quote page draws her block for `quote.assistant`, the form fetches for `start.assistant`', () => {
    const page = code('app/q/[quoteId]/QuotePageClient.tsx')
    expect(page).toMatch(/\{quote\.assistant && token && \(\s+<div className="mb-8" data-testid="assistant-block">\s+(\{\}\s+)?<LazyAssistantCall/)
    expect(page).not.toMatch(/<AssistantCall\b/)
    const start = code('components/embed/StartScreen.tsx')
    expect(start).toContain('useAssistantPreload(Boolean(start.assistant))')
    expect(start).toMatch(/\{view === 'talk' && \(\s+<div className="p-4 sm:p-6" data-testid="start-talk">\s+<BackLink onBack=\{onBack\} \/>\s+<LazyAssistantCall/)
    expect(start).not.toMatch(/<AssistantCall\b/)
    // off: nothing is fetched
    expect(code('components/assistant/LazyAssistantCall.tsx')).toMatch(/useEffect\(\(\) => \{\s+if \(!on\) return\s+return whenIdle\(/)
  })

  it('until it arrives the estimate page shows her button exactly as the call screen draws it before a call', () => {
    forgetAssistantCallForTesting()
    const estimate = { type: 'estimate', quoteId: 'qte_1', token: 'tok_ok', knownPhone: null } as const
    for (const available of [true, false]) {
      const props = { place: estimate, businessName: 'Harlow Works', logoUrl: null, engine: 'gemini', available } as never
      expect(renderToStaticMarkup(createElement(LazyAssistantCall, props)), `available: ${available}`).toBe(renderToStaticMarkup(createElement(AssistantCall, props)))
    }
    // and the classes are the call screen's own, to the letter
    const real = read('components/assistant/AssistantCall.tsx')
    const lazy = read('components/assistant/LazyAssistantCall.tsx')
    for (const name of ['main', 'quiet']) {
      const line = new RegExp(`^const ${name} = '([^']+)'$`, 'm')
      expect(line.exec(lazy)?.[1], name).toBeTruthy()
      expect(line.exec(lazy)?.[1], name).toBe(line.exec(real)?.[1])
    }
  })

  it('opened from the start screen, with her code not there yet: nothing of hers is drawn, and no bot check element is made twice', () => {
    forgetAssistantCallForTesting()
    const props = { place: { type: 'business', tenantKey: 'tk_1', placedOn: 'quote_link', needs: 'email' }, businessName: 'Harlow Works', engine: 'gemini', available: true, turnstileSiteKey: '1x00000000000000000000AA', opened: true } as never
    const waiting = renderToStaticMarkup(createElement(LazyAssistantCall, props))
    expect(waiting).toBe('')
    expect(waiting).not.toContain('human-check')
  })

  it('once fetched it is the call screen itself, drawn at once: the same markup, the bot check’s element included, made by the call screen alone', async () => {
    forgetAssistantCallForTesting()
    await loadAssistantCall(async () => ({ AssistantCall }))
    const props = { place: { type: 'business', tenantKey: 'tk_1', placedOn: 'quote_link', needs: 'email' }, businessName: 'Harlow Works', engine: 'gemini', available: true, turnstileSiteKey: '1x00000000000000000000AA', opened: true } as never
    const drawn = renderToStaticMarkup(createElement(LazyAssistantCall, props))
    expect(drawn).toBe(renderToStaticMarkup(createElement(AssistantCall, props)))
    expect(drawn).toContain('data-stage="details"')
    expect(drawn.split('data-testid="human-check"').length - 1).toBe(1)
    // T-218b: this file never draws the check's element and never swaps the call screen once it is mounted
    const lazy = code('components/assistant/LazyAssistantCall.tsx')
    expect(lazy).not.toContain('human-check')
    expect(lazy).toContain('if (Call) return <Call {...props} />')
    // (the call screen is put in place from three fetches: at idle, ahead of a press, and from a press; never taken out)
    expect(lazy.match(/setCall\(\(\) => call\)/g)?.length).toBe(3)
    expect(lazy.match(/setCall\(/g)?.length).toBe(3)
    // and the call screen's own rules are where they were (the T-218b tests hold them in detail)
    const real = read('components/assistant/AssistantCall.tsx')
    expect(real.match(/ref=\{turnstileRef\}/g)?.length).toBe(1)
    expect(real).toMatch(/useEffect\(\(\) => \{\s+if \(stage === 'details'\) warm\(\)\s+\}, \[stage, warm\]\)/)
    forgetAssistantCallForTesting()
  })

  it('it is fetched once; a fetch that fails can be tried again', async () => {
    forgetAssistantCallForTesting()
    let asked = 0
    const fails = async () => {
      asked += 1
      throw new Error('offline')
    }
    await expect(loadAssistantCall(fails)).rejects.toThrow('offline')
    const works = async () => {
      asked += 1
      return { AssistantCall }
    }
    const [one, two] = await Promise.all([loadAssistantCall(works), loadAssistantCall(works)])
    expect(one).toBe(AssistantCall)
    expect(two).toBe(AssistantCall)
    await loadAssistantCall(works)
    expect(asked).toBe(2)
    forgetAssistantCallForTesting()
  })

  it('"when the page is idle": the browser’s own idle moment with a limit, or a short timer where it has none; either can be called off', () => {
    const ran: string[] = []
    const idle = { asked: [] as Array<{ timeout: number } | undefined>, cancelled: [] as number[] }
    const withIdle = {
      requestIdleCallback: (run: () => void, options?: { timeout: number }) => {
        idle.asked.push(options)
        run()
        return 7
      },
      cancelIdleCallback: (id: number) => void idle.cancelled.push(id),
      setTimeout: () => {
        throw new Error('the timer is not used where the browser can say when it is idle')
      },
      clearTimeout: () => undefined,
    }
    whenIdle(() => ran.push('idle'), withIdle)()
    expect(ran).toEqual(['idle'])
    expect(idle.asked).toEqual([{ timeout: IDLE_TIMEOUT_MS }])
    expect(idle.cancelled).toEqual([7])

    const timers = { set: [] as number[], cleared: [] as number[] }
    const withoutIdle = {
      setTimeout: (run: () => void, ms: number) => {
        timers.set.push(ms)
        run()
        return 3
      },
      clearTimeout: (id: number) => void timers.cleared.push(id),
    }
    whenIdle(() => ran.push('timer'), withoutIdle)()
    expect(ran).toEqual(['idle', 'timer'])
    expect(timers.set).toEqual([NO_IDLE_WAIT_MS])
    expect(timers.cleared).toEqual([3])
    expect(IDLE_TIMEOUT_MS).toBeLessThanOrEqual(2000)
    // on the server there is no page to be idle
    expect(() => whenIdle(() => ran.push('server'), undefined)()).not.toThrow()
    expect(ran).toEqual(['idle', 'timer'])
  })

  it('a press before it has arrived is never lost: the button says "Starting…", and the press is made on the real button the moment it is drawn', () => {
    const lazy = code('components/assistant/LazyAssistantCall.tsx')
    // the press is remembered and the fetch is started from the press itself
    expect(lazy).toMatch(/const press = \(which: Pressed\) => \(\) => \{\s+setPressed\(which\)\s+fetchNow\(\)\s+\}/)
    expect(lazy).toContain("{pressed !== null ? 'Starting…' : `Talk to ${ASSISTANT_NAME}`}")
    // …and carried out on the call screen's own button, by its own test id, once the call screen is on the page
    expect(lazy).toMatch(/if \(pressed\) \{\s+holder\.current\?\.querySelector<HTMLButtonElement>\(`\[data-testid="\$\{pressed\}"\]`\)\?\.click\(\)\s+setPressed\(null\)/)
    const real = read('components/assistant/AssistantCall.tsx')
    for (const id of ['talk-to-assistant', 'request-call-back']) {
      expect(real).toContain(`data-testid="${id}"`)
      expect(lazy).toContain(`data-testid="${id}"`)
    }
    // reaching for the button fetches her at once
    expect(lazy).toMatch(/onPointerEnter: fetchAhead,/)
    // (a fetch made ahead that fails says nothing: only a press, or her form being waited for, is told)
    expect(lazy).toContain('() => on && props.opened && setFailed(true)')
    // a fetch that fails gives the press up, leaves the button pressable, and says why
    expect(lazy).toMatch(/\(\) => \{\s+setPressed\(null\)\s+setFailed\(true\)\s+\}/)
    expect(lazy).toContain('data-testid="assistant-not-loaded"')
  })
})

// ===========================================================================
// C4: scripts, the pixel, static pages, fonts
// ===========================================================================

type Rule = { source: string; headers: Array<{ key: string; value: string }> }
const { pathToRegexp } = createRequire(join(WEB, 'package.json'))('next/dist/compiled/path-to-regexp') as { pathToRegexp: (path: string, keys: unknown[], options: { strict: boolean; sensitive: boolean; delimiter: string }) => RegExp }
async function headersFor(path: string): Promise<Record<string, string>> {
  const rules = await ((await import(join(WEB, 'next.config.js'))).default as { headers: () => Promise<Rule[]> }).headers()
  const out: Record<string, string> = {}
  for (const rule of rules) {
    const compiled = pathToRegexp(rule.source, [], { strict: true, sensitive: false, delimiter: '/' })
    if (!new RegExp(compiled.source.replace(/\$$/, '(?:/)?$'), compiled.flags).test(path)) continue
    for (const header of rule.headers) out[header.key.toLowerCase()] = header.value
  }
  return out
}

describe('T-224 C4: the two embed scripts may be kept by a browser for five minutes', () => {
  it('both are real files in public/, and each is answered with the rule', async () => {
    // T-227: widget.js was renamed qolumns-app.js; /widget.js is served the same file (a rewrite) and keeps the rule
    expect(existsSync(join(WEB, 'public/widget.js'))).toBe(false)
    const config = (await import(join(WEB, 'next.config.js'))).default as { rewrites: () => Promise<Array<{ source: string; destination: string }>> }
    expect(await config.rewrites()).toContainEqual({ source: '/widget.js', destination: '/qolumns-app.js' })
    for (const script of ['/qolumns-app.js', '/widget.js', '/iframe-loader.js']) {
      if (script !== '/widget.js') expect(existsSync(join(WEB, 'public', script)), script).toBe(true)
      const headers = await headersFor(script)
      expect(headers['cache-control'], script).toBe('public, max-age=300, stale-while-revalidate=86400')
      // and still with what every answer carries (T-221)
      expect(headers['x-content-type-options'], script).toBe('nosniff')
      expect(headers['strict-transport-security'], script).toBeTruthy()
    }
  })

  it('nothing else is given that rule: not a page, not the form’s frame, not the API, not the framework’s own files', async () => {
    for (const path of ['/', '/pricing', '/embed/tk_1', '/quote/harlow', '/q/qte_1', '/app', '/api/public/widget/config', '/_next/static/chunks/main.js', '/widget.js.map', '/widget', '/qolumns-app.js.map', '/murph-demo/clip.mp4']) expect((await headersFor(path))['cache-control'], path).toBeUndefined()
    // the approval paths keep their own (T-156)
    expect((await headersFor('/approve/tok_1'))['cache-control']).toBe('no-store, max-age=0')
  })

  it('the script only opens the form’s frame: what a visitor fills in always comes fresh from /embed', () => {
    const script = readFileSync(join(WEB, 'public/qolumns-app.js'), 'utf8')
    expect(script).toContain("ORIGIN + '/embed/' + encodeURIComponent(cfg.tenantKey)")
    expect(script).not.toMatch(/api\/public\/widget\/config/)
  })
})

describe('T-224 C4: the pixel, the marketing pages and the fonts', () => {
  it('the pixel’s script waits for an idle page, and is still off without an id', () => {
    const pixel = code('components/marketing/MetaPixel.tsx')
    expect(pixel).toContain('<Script id="meta-pixel" strategy="lazyOnload">')
    expect(pixel).not.toContain('afterInteractive')
    // T-226: and, for a visitor from the UK, the EU/EEA or Switzerland, only after "Accept"
    expect(pixel).toContain("if (!PIXEL_ID || typeof navigator === 'undefined' || navigator.globalPrivacyControl === true) return false")
    expect(renderToStaticMarkup(createElement(MetaPixel))).toBe('')
    // an event fired before the script is there is dropped, as before
    expect(pixel).toContain("if (!trackingAllowed() || typeof window === 'undefined' || !window.fbq) return")
  })

  it('Home, Pricing and Features are made ahead and again at most once an hour, so the day WhatsApp’s mark changes they change', () => {
    for (const file of ['app/page.tsx', 'app/pricing/page.tsx', 'app/features/page.tsx']) expect(code(file), file).toMatch(/^export const revalidate = 3600$/m)
  })

  it('no marketing page reads the request, so each one can be made ahead', () => {
    const pages = ['app/page.tsx', 'app/pricing/page.tsx', 'app/features/page.tsx', 'app/murph/page.tsx', 'app/painting/page.tsx', 'app/trades/page.tsx', 'app/trades/[trade]/page.tsx']
    for (const file of pages) {
      const source = code(file)
      expect(source, file).not.toMatch(/\b(headers|cookies|noStore|unstable_noStore)\(\)|searchParams|force-dynamic|'use client'/)
    }
    // what reads the address (sign-up tags, page views) does so in the browser, in a part of its own
    expect(read('components/marketing/PageViews.tsx').trimStart().startsWith("'use client'")).toBe(true)
    expect(read('components/marketing/MetaPixel.tsx').trimStart().startsWith("'use client'")).toBe(true)
  })

  it('the three font families stay on every page, the form’s frame included, because the form is drawn with all three', () => {
    const layout = code('app/layout.tsx')
    for (const family of ['Bricolage_Grotesque', 'Instrument_Sans', 'Spline_Sans_Mono']) expect(layout).toContain(family)
    expect(layout).toContain('className={`${bricolage.variable} ${instrument.variable} ${splineMono.variable}`}')
    // the form's own step titles and the business's name are the display face…
    expect(read('components/embed/StepTitle.tsx')).toContain('font-display')
    expect(read('components/embed/StartScreen.tsx')).toContain('font-display')
    // …and its figures (a price, "Step 2 of 3", the badge) are the figure face
    expect(read('components/embed/EstimateWidget.tsx')).toMatch(/className="figure /)
    expect(read('app/globals.css')).toMatch(/\.figure \{\s+font-family: var\(--font-mono\), monospace;/)
    // so /embed has no layout of its own that leaves a family out
    expect(existsSync(join(APP, 'embed/layout.tsx'))).toBe(false)
    expect(existsSync(join(APP, 'embed/[tenantKey]/layout.tsx'))).toBe(false)
  })
})

// ===========================================================================
// F4: the sitemap
// ===========================================================================

describe('T-224 F4: /get-app is a redirect and is not in the sitemap', () => {
  const ENV = { NEXT_PUBLIC_APP_URL: 'https://site.example', ASSISTANT_OPEN: 'all', CALENDAR_OPEN: 'all' }

  it('the sitemap lists pages only', () => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://site.example')
    vi.stubEnv('ASSISTANT_OPEN', 'all')
    const urls = sitemap().map((entry) => entry.url)
    expect(urls).toEqual(sitemapUrls())
    expect(urls.some((url) => url.includes('get-app'))).toBe(false)
    for (const path of ['', '/features', '/pricing', '/murph', '/trades', '/painting', '/support', '/privacy', '/terms']) expect(urls, path).toContain(`https://site.example${path}`)
    // every address in it is a page of the list, and none is a redirect
    const listed = sitePages(ENV).filter((page) => page.sitemap)
    expect(listed.every((page) => page.kind === 'page')).toBe(true)
    expect(read('app/get-app/route.ts')).toContain('NextResponse.redirect(')
  })

  it('it is still a known public address in the one list, with no tags of its own, and open to crawlers', () => {
    const entry = sitePages(ENV).find((page) => page.path === '/get-app')!
    expect(entry.kind).toBe('redirect')
    expect(entry.sitemap).toBe(false)
    const closed = (address: string) => ROBOTS_DISALLOW.some((rule) => new RegExp(`^${rule.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}`).test(address))
    expect(closed('/get-app')).toBe(false)
  })

  it('/llms.txt lists what the sitemap lists, so it no longer lists it either', () => {
    const text = llmsText(new Date('2026-12-01T12:00:00Z'), ENV)
    expect(text).not.toContain('/get-app')
    for (const page of sitePages(ENV).filter((entry) => entry.sitemap)) expect(text, page.path).toContain(`(https://site.example${page.path === '/' ? '' : page.path})`)
  })
})
