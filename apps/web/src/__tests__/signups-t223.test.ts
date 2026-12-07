/**
 * T-223 part E: tracking, with no cookies and no banner.
 *
 *   E1. page views on our public pages and the sign-up page only, counted by one component that
 *       nothing else may reach; page views only; no Google Analytics anywhere;
 *   E2. where a sign-up came from is still kept and cleaned (T-189, AD-072), and a campaign tag
 *       that carries an address is dropped;
 *   E3. the optional "How did you hear about us?": six fixed choices, cleaned by the server twice;
 *   E4. the admin's Sign-ups page: each step worked out from rows already held, admin only.
 *
 * No network and no database: the sign-in service, the email sender and the database are stand-ins.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PRODUCT_NAME } from '@qolumns/shared'
import { HEARD_FROM_CHOICES, HEARD_FROM_METADATA_KEY, HEARD_FROM_QUESTION, cleanHeardFrom, heardFromLabel } from '@/lib/signup-heard'
import { cleanSignupSource, firstVisitSource } from '@/lib/signup-source'
import { PAGE_VIEWS_BY, isLocalHost, pageViewAddress, pageViewOnly, pageViewsOn } from '@/lib/page-views'
import {
  SIGNUP_STEPS,
  customerRequestFilter,
  isRealRequest,
  isTestBusiness,
  planBought,
  signupListItem,
  signupStepCount,
  signupSteps,
  type SignupDbRow,
  type SignupFacts,
} from '@/lib/signup-steps'

const SRC = join(__dirname, '..')
const ROOT = join(SRC, '../../..')
const read = (path: string) => readFileSync(join(SRC, path), 'utf8')
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')

// ---------------------------------------------------------------------------------------------
// Stand-ins: the sign-in service's admin API and the database, as far as these routes use them
// ---------------------------------------------------------------------------------------------
const state = vi.hoisted(() => ({
  /** What the sign-in service was asked to keep with each new account */
  links: [] as Array<{ email: string; data: Record<string, unknown> }>,
  /** Every write to a business's row: [column values, filters] */
  updates: [] as Array<{ table: string; values: Record<string, unknown>; filters: Array<[string, string, unknown]> }>,
  /** A column whose write fails */
  failColumn: null as string | null,
  /** The user's business, as user_profiles holds it */
  tenantId: 'tnt_one' as string | null,
  /** Is the caller a platform admin? */
  admin: false,
  /** How many times the service client was made */
  adminClients: 0,
  /** What the tenants read answers, and what it was asked */
  tenantRows: [] as unknown[],
  tenantError: null as { code: string } | null,
  read: [] as Array<[string, ...unknown[]]>,
}))

vi.mock('next/cache', () => ({ unstable_noStore: () => undefined }))
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ allowed: true }),
  emailKey: (email: string) => email,
  getClientIp: () => '203.0.113.9',
  rateLimitedResponse: () => new Response('limited', { status: 429 }),
}))
vi.mock('@/lib/turnstile', () => ({ verifyTurnstileToken: async () => ({ ok: true }), HUMAN_CHECK_FAILED_MESSAGE: 'no' }))
vi.mock('@/lib/postmark', () => ({ isPostmarkConfigured: () => false, sendEmail: async () => ({ success: true }) }))
vi.mock('@/lib/admin', () => ({ verifyAdmin: async () => (state.admin ? { userId: 'usr_admin', userEmail: '', supabase: {} } : null) }))
vi.mock('@/lib/supabase/server', () => {
  /** A query that takes any chain of filters and answers when awaited */
  const tenantsRead = () => {
    const query: Record<string, unknown> = {}
    for (const name of ['select', 'eq', 'or', 'limit', 'order', 'lt']) {
      query[name] = (...args: unknown[]) => {
        state.read.push([name, ...args])
        return query
      }
    }
    query.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: state.tenantError ? null : state.tenantRows, error: state.tenantError }).then(resolve)
    return query
  }
  const tenantsWrite = (values: Record<string, unknown>) => {
    const write = { table: 'tenants', values, filters: [] as Array<[string, string, unknown]> }
    state.updates.push(write)
    const chain = {
      eq: (column: string, value: unknown) => (write.filters.push(['eq', column, value]), chain),
      is: (column: string, value: unknown) => (write.filters.push(['is', column, value]), chain),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ error: Object.keys(values).includes(state.failColumn ?? '') ? { code: '42703' } : null }).then(resolve),
    }
    return chain
  }
  return {
    createClient: async () => ({}),
    createAdminClient: () => {
      state.adminClients += 1
      return {
        auth: {
          admin: {
            generateLink: async (input: { email: string; options?: { data?: Record<string, unknown> } }) => {
              state.links.push({ email: input.email, data: input.options?.data ?? {} })
              return { data: { properties: { hashed_token: 'a'.repeat(40) } }, error: null }
            },
          },
        },
        from: (table: string) =>
          table === 'user_profiles'
            ? { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.tenantId ? { tenant_id: state.tenantId } : null }) }) }) }
            : { select: (...args: unknown[]) => (state.read.push(['select', ...args]), tenantsRead()), update: tenantsWrite },
      }
    },
  }
})

import { POST as signup } from '@/app/api/auth/signup/route'
import { GET as adminSignups } from '@/app/api/admin/signups/route'
import { saveSignupSource } from '@/lib/signup-choices'

beforeEach(() => {
  state.links = []
  state.updates = []
  state.failColumn = null
  state.tenantId = 'tnt_one'
  state.admin = false
  state.adminClients = 0
  state.tenantRows = []
  state.tenantError = null
  state.read = []
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

const signUpWith = async (extra: Record<string, unknown>) => {
  const response = await signup(
    new Request('http://localhost:3000/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@example.com', password: 'a-long-password', businessName: 'Harbor Lane Painting', ...extra }),
    })
  )
  expect(response.status).toBe(200)
  return state.links[state.links.length - 1]!.data
}

// ---------------------------------------------------------------------------------------------
describe('T-223 E3: "How did you hear about us?" is optional, and one of six fixed choices', () => {
  it('the six choices, in the ticket’s order and words, live in one module', () => {
    expect(HEARD_FROM_QUESTION).toBe('How did you hear about us?')
    expect(HEARD_FROM_CHOICES.map((choice) => choice.label)).toEqual([`Email from ${PRODUCT_NAME}`, 'Google search', 'AI assistant such as ChatGPT', 'Social media', 'A friend or colleague', 'Other'])
    expect(HEARD_FROM_CHOICES.map((choice) => choice.id)).toEqual(['email', 'search', 'ai', 'social', 'friend', 'other'])
    // the product's name comes from the constant, never typed
    expect(read('lib/signup-heard.ts')).toContain('label: `Email from ${PRODUCT_NAME}`')
    // the page, the server and the admin page all read that module, and none types a choice of its own
    for (const file of ['app/(auth)/signup/page.tsx', 'app/api/auth/signup/route.ts', 'lib/signup-choices.ts', 'lib/signup-steps.ts']) expect(code(file), file).toContain("from '@/lib/signup-heard'")
    for (const file of ['app/(auth)/signup/page.tsx', 'app/admin/signups/page.tsx', 'app/api/admin/signups/route.ts']) expect(code(file), file).not.toMatch(/Google search|ChatGPT|Social media|friend or colleague/)
  })

  it('the server keeps one of the six ids and drops everything else', () => {
    for (const choice of HEARD_FROM_CHOICES) expect(cleanHeardFrom(choice.id)).toBe(choice.id)
    for (const bad of ['', ' ', 'Search', 'search ', 'Google search', 'newspaper', '<script>', 'owner@example.com', null, undefined, 3, true, ['search'], { id: 'search' }]) expect(cleanHeardFrom(bad), JSON.stringify(bad)).toBeNull()
    expect(heardFromLabel('ai')).toBe('AI assistant such as ChatGPT')
    expect(heardFromLabel('email')).toBe(`Email from ${PRODUCT_NAME}`)
    expect(heardFromLabel('nonsense')).toBeNull()
    expect(heardFromLabel(null)).toBeNull()
  })

  it('the page offers it as an optional dropdown with nothing chosen, and sends nothing when nothing is chosen', () => {
    const page = code('app/(auth)/signup/page.tsx')
    expect(page).toContain("const [heardFrom, setHeardFrom] = useState('')")
    expect(page).toContain('<select id="heardFrom" value={heardFrom}')
    // the first option is empty, and the six follow from the module
    expect(page).toMatch(/<option value="">Choose one<\/option>\s*\{HEARD_FROM_CHOICES\.map\(/)
    expect(page).toMatch(/\{HEARD_FROM_QUESTION\} <span[^>]*>\(optional\)<\/span>/)
    expect(page).toContain('heardFrom: heardFrom || undefined')
    // it is not a required field
    expect(page.slice(page.indexOf('<select id="heardFrom"'), page.indexOf('</select>'))).not.toContain('required')
  })

  it('at sign-up: a chosen answer rides in the new account’s metadata; an unknown one, or none, leaves nothing', async () => {
    expect((await signUpWith({ heardFrom: 'ai' }))[HEARD_FROM_METADATA_KEY]).toBe('ai')
    expect(await signUpWith({})).not.toHaveProperty(HEARD_FROM_METADATA_KEY)
    expect(await signUpWith({ heardFrom: '' })).not.toHaveProperty(HEARD_FROM_METADATA_KEY)
    expect(await signUpWith({ heardFrom: 'a newspaper, and my address is owner@example.com' })).not.toHaveProperty(HEARD_FROM_METADATA_KEY)
    expect(await signUpWith({ heardFrom: { id: 'ai' } })).not.toHaveProperty(HEARD_FROM_METADATA_KEY)
    expect(HEARD_FROM_METADATA_KEY).toBe('signup_heard_from')
    expect(code('app/api/auth/signup/route.ts')).toContain('heardFrom: cleanHeardFrom(body.heardFrom)')
  })

  it('when the address is confirmed it is cleaned again and written once, by the server, beside the source', async () => {
    expect(await saveSignupSource('usr_1', { signup_heard_from: 'friend', signup_source: { landing: '/pricing', utm: { source: 'newsletter' } } })).toBe('saved')
    expect(state.updates).toEqual([
      { table: 'tenants', values: { signup_source: { landing: '/pricing', utm: { source: 'newsletter' } } }, filters: [['eq', 'id', 'tnt_one'], ['is', 'signup_source', null]] },
      { table: 'tenants', values: { signup_heard_from: 'friend' }, filters: [['eq', 'id', 'tnt_one'], ['is', 'signup_heard_from', null]] },
    ])
  })

  it('metadata is what a browser once sent: a value that is not a choice is never written', async () => {
    expect(await saveSignupSource('usr_1', { signup_heard_from: 'DROP TABLE tenants' })).toBe('none')
    expect(await saveSignupSource('usr_1', { signup_heard_from: ['ai'] })).toBe('none')
    expect(await saveSignupSource('usr_1', undefined)).toBe('none')
    expect(state.updates).toEqual([])
    expect(state.adminClients).toBe(0)
  })

  it('an answer with no source is kept; a failed write of one never loses the other, and never throws', async () => {
    expect(await saveSignupSource('usr_1', { signup_heard_from: 'other' })).toBe('saved')
    expect(state.updates.map((u) => u.values)).toEqual([{ signup_heard_from: 'other' }])
    state.updates = []
    // the answer's column is missing (the web app deployed before the migration): the source is still written
    state.failColumn = 'signup_heard_from'
    expect(await saveSignupSource('usr_1', { signup_heard_from: 'ai', signup_source: { landing: '/' } })).toBe('failed')
    expect(state.updates.map((u) => Object.keys(u.values)[0])).toEqual(['signup_source', 'signup_heard_from'])
    state.tenantId = null
    expect(await saveSignupSource('usr_2', { signup_heard_from: 'ai' })).toBe('failed')
  })

  it('the migration: one nullable column, added only, that a business cannot write itself', () => {
    const migration = readFileSync(join(ROOT, 'supabase/migrations/00000000000062_t223.sql'), 'utf8')
    const partE = migration.slice(migration.indexOf('-- E. Where a sign-up came from'))
    expect(partE).toContain('ADD COLUMN IF NOT EXISTS signup_heard_from TEXT')
    expect(partE).toContain('BEFORE INSERT OR UPDATE OF signup_heard_from ON tenants')
    expect(partE).toMatch(/coalesce\(auth\.jwt\(\) ->> 'role', 'service_role'\) <> 'service_role'/)
    expect(partE).toContain('COMMENT ON COLUMN tenants.signup_heard_from')
    expect(partE).toMatch(/To go back:/)
    // additive: nothing is dropped but its own trigger (so that it can be run twice), no row is changed
    expect(partE.replace(/^\s*--.*$/gm, '')).not.toMatch(/DROP (TABLE|COLUMN)|DELETE FROM|TRUNCATE|UPDATE tenants\b|TEXT NOT NULL/i)
    // no second column for the source: it is tenants.signup_source, kept since T-189
    expect(partE.replace(/^\s*--.*$/gm, '').match(/ADD COLUMN/g)).toHaveLength(1)
    // the ids the comment names are the module's
    for (const choice of HEARD_FROM_CHOICES) expect(partE, choice.id).toMatch(new RegExp(`[ (]${choice.id}[,)]`))
  })

  it('the Privacy Policy says the answer is kept, and that page views are counted without cookies', () => {
    const privacy = read('app/privacy/page.tsx')
    expect(privacy).toMatch(/The sign-up page also asks “How did you hear about us\?”\. Answering is optional; if you do, we keep which of the six answers you picked\./)
    // T-226 (Meta ads addendum): the Privacy Policy keeps a summary; the details are the Cookies page's list
    // T-236: and a few named presses and plays, from a fixed list
    expect(privacy).toContain('We count page views on our public pages with ${PAGE_VIEWS_BY}, which sets no cookie and stores nothing in your browser, and with it a few presses and plays from a fixed list')
    const cookies = read('lib/legal/cookies.ts')
    expect(cookies).toContain('We count visits to our public pages (the marketing pages and the sign-up page) with ${PAGE_VIEWS_BY}. It sets no cookie and stores nothing in your browser.')
    expect(cookies).toMatch(/Page views are never counted in the dashboard, or on the quote pages and widgets our customers send to their customers\./)
    expect(PAGE_VIEWS_BY).toBe('Vercel Web Analytics')
    // T-233: the Privacy Policy gained the partner programme (Affonso)
    expect(privacy).toContain('Last updated: 7 December 2026')
  })
})

// ---------------------------------------------------------------------------------------------
describe('T-223 E2: where a sign-up came from is still kept, for the tab only, and cleaned (T-189)', () => {
  const NOW = new Date('2026-12-01T10:00:00Z')

  it('the referring host, the campaign tags and the first page; never a query, a page of theirs or a person', () => {
    expect(firstVisitSource({ url: 'https://example.test/pricing?utm_source=newsletter&utm_medium=email&utm_campaign=launch&token=abc', referrer: 'https://www.Search.example/results?q=private+words', now: NOW })).toEqual({
      utm: { source: 'newsletter', medium: 'email', campaign: 'launch' },
      referrer: 'search.example',
      landing: '/pricing',
      at: NOW.toISOString(),
    })
  })

  it('a campaign tag that carries an address is not kept, in the browser or on the server', () => {
    const visit = firstVisitSource({ url: 'https://example.test/?utm_source=newsletter&utm_content=someone%40example.com&utm_term=someone@example.com', now: NOW })
    expect(visit.utm).toEqual({ source: 'newsletter' })
    expect(cleanSignupSource({ utm: { source: 'newsletter', campaign: 'to someone@example.com' }, landing: '/' })).toEqual({ utm: { source: 'newsletter' }, landing: '/' })
    expect(cleanSignupSource({ utm: { term: 'someone@example.com' } })).toBeNull()
  })

  it('it still rides with the sign-up, cleaned by the route', async () => {
    const data = await signUpWith({ source: { utm: { source: 'newsletter', other: 'dropped', term: 'someone@example.com' }, referrer: 'https://Sub.Example.org/path?secret=1', landing: '/features?x=1', email: 'someone@example.com' } })
    expect(data.signup_source).toEqual({ utm: { source: 'newsletter' }, referrer: 'sub.example.org', landing: '/features' })
    expect(data.business_name).toBe('Harbor Lane Painting')
    expect(await signUpWith({})).not.toHaveProperty('signup_source')
  })

  it('held in the tab only: no cookie, no lasting storage, and nothing of it in a link we make', () => {
    const module_ = code('lib/signup-source.ts')
    expect(module_).not.toMatch(/document\.cookie|localStorage|indexedDB/)
    expect(module_).toContain('window.sessionStorage.setItem(FIRST_VISIT_KEY')
    expect(code('components/marketing/SiteNav.tsx')).toContain('<FirstVisit />')
    // the links the server writes into emails carry the kind and the one-time token, nothing else
    expect(code('lib/auth-flow.ts')).toContain('return `${origin}/auth/confirm?type=${type}&token_hash=${encodeURIComponent(tokenHash)}`')
    expect(code('lib/auth-flow.ts')).not.toMatch(/utm_|referrer|landing/)
  })
})

// ---------------------------------------------------------------------------------------------
describe('T-223 E4: the four steps, each from rows already held', () => {
  const NOTHING: SignupFacts = { hasService: false, pricesCheckedAt: null, quoteLinkCopiedAt: null, quoteLinkFirstVisitAt: null, requests: [], subscription: null }
  const AT = '2026-11-30T09:00:00Z'

  it('the four steps, in the ticket’s order', () => {
    expect(SIGNUP_STEPS.map((step) => step.label)).toEqual(['Setup finished', 'Quote link copied', 'First real request', 'Plan bought'])
    expect(signupSteps(NOTHING)).toEqual({ setup: false, link: false, request: false, plan: false })
    expect(signupStepCount(signupSteps(NOTHING))).toBe(0)
  })

  it('setup is finished when a service exists AND the business confirmed its prices; either alone is not', () => {
    expect(signupSteps({ ...NOTHING, hasService: true }).setup).toBe(false)
    expect(signupSteps({ ...NOTHING, pricesCheckedAt: AT }).setup).toBe(false)
    expect(signupSteps({ ...NOTHING, hasService: true, pricesCheckedAt: AT })).toEqual({ setup: true, link: false, request: false, plan: false })
  })

  it('the quote link: copied (or shared, or its QR code taken), or ticked by a visit before T-202', () => {
    expect(signupSteps({ ...NOTHING, quoteLinkCopiedAt: AT }).link).toBe(true)
    expect(signupSteps({ ...NOTHING, quoteLinkFirstVisitAt: AT }).link).toBe(true)
    expect(signupSteps(NOTHING).link).toBe(false)
  })

  it('a real request: not a test, and not made by the business itself', () => {
    expect(isRealRequest({ isTest: false, source: { type: 'widget' } })).toBe(true)
    expect(isRealRequest({ isTest: false, source: null })).toBe(true)
    expect(isRealRequest({ isTest: null, source: { type: 'quote_link' } })).toBe(true)
    expect(isRealRequest({ isTest: true, source: { type: 'widget' } })).toBe(false)
    expect(isRealRequest({ isTest: false, source: { type: 'app' } })).toBe(false)
    expect(isRealRequest({ isTest: true, source: { type: 'app' } })).toBe(false)

    expect(signupSteps({ ...NOTHING, requests: [{ isTest: true, source: { type: 'widget' } }] }).request).toBe(false)
    expect(signupSteps({ ...NOTHING, requests: [{ isTest: false, source: { type: 'app' } }] }).request).toBe(false)
    expect(signupSteps({ ...NOTHING, requests: [{ isTest: true, source: null }, { isTest: false, source: { type: 'app' } }] }).request).toBe(false)
    const real = signupSteps({ ...NOTHING, requests: [{ isTest: true, source: null }, { isTest: false, source: { type: 'widget' } }] })
    expect(real.request).toBe(true)
    // the business's own "Get set up" list ticks "Share your quote link" when a real request arrives: so does this
    expect(real.link).toBe(true)
    // the database's filter is written from the one list of business sources
    expect(customerRequestFilter()).toBe('source_json->>type.is.null,source_json->>type.not.in.(app)')
  })

  it('a plan is bought when the subscription is live and Stripe holds it', () => {
    const stripe = { stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1' }
    for (const status of ['active', 'trialing', 'past_due']) expect(planBought({ status, ...stripe }), status).toBe(true)
    expect(planBought({ status: 'canceled', ...stripe })).toBe(false)
    expect(planBought(null)).toBe(false)
    expect(planBought(undefined)).toBe(false)
    expect(planBought({ status: 'active', stripe_customer_id: 'cus_1', stripe_subscription_id: null })).toBe(false)
    // a free test account: a live row Stripe has never heard of. Marked as a test, and it has bought nothing.
    const test = { status: 'active', stripe_customer_id: null, stripe_subscription_id: null }
    expect(planBought(test)).toBe(false)
    expect(isTestBusiness(test)).toBe(true)
    expect(isTestBusiness({ status: 'active', ...stripe })).toBe(false)
    expect(isTestBusiness(null)).toBe(false)
    expect(signupSteps({ ...NOTHING, subscription: { status: 'active', ...stripe } })).toEqual({ setup: false, link: false, request: false, plan: true })
  })

  it('the steps come from the "Get set up" list and the shared rules, not from a list of events', () => {
    const lib = code('lib/signup-steps.ts')
    expect(lib).toContain("import { buildChecklist } from '@/lib/setup-checklist'")
    expect(lib).toMatch(/import \{[^}]*isFreeTestAccount[^}]*isMadeByBusiness[^}]*subscriptionLive[^}]*\} from '@qolumns\/shared'/)
    // nothing new is recorded for this page: no table of events in the migration, no write in the route
    const migration = readFileSync(join(ROOT, 'supabase/migrations/00000000000062_t223.sql'), 'utf8')
    expect(migration.slice(migration.indexOf('-- E. Where a sign-up came from'))).not.toMatch(/CREATE TABLE/i)
    expect(code('app/api/admin/signups/route.ts')).not.toMatch(/\.(insert|update|upsert|delete|rpc)\(/)
  })

  const ROW: SignupDbRow = {
    id: 'tnt_new',
    name: 'Harbor Lane Painting',
    created_at: '2026-12-01T08:00:00+00:00',
    signup_source: { utm: { source: 'newsletter', medium: 'email' }, referrer: 'example.org', landing: '/pricing' },
    signup_heard_from: 'email',
    prices_checked_at: AT,
    quote_link_copied_at: AT,
    quote_link_first_visit_at: null,
    subscriptions: { status: 'active', stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1' },
    services: [{ id: 'svc_1' }],
    quotes: [{ is_test: false, quote_requests: { source_json: { type: 'widget' } } }],
  }

  it('one business as the page is given it: nothing of a customer’s', () => {
    expect(signupListItem(ROW)).toEqual({
      tenantId: 'tnt_new',
      name: 'Harbor Lane Painting',
      signedUpAt: '2026-12-01T08:00:00+00:00',
      cameFrom: 'newsletter / email · from example.org · first page /pricing',
      heardFrom: `Email from ${PRODUCT_NAME}`,
      testAccount: false,
      steps: { setup: true, link: true, request: true, plan: true },
      stepsDone: 4,
    })
    // a business from before all of this, on a free test plan, with the subscription as a list
    expect(signupListItem({ id: 'tnt_old', name: 'Old', created_at: AT, subscriptions: [{ status: 'active', stripe_customer_id: null, stripe_subscription_id: null }], services: [], quotes: [] })).toEqual({
      tenantId: 'tnt_old',
      name: 'Old',
      signedUpAt: AT,
      cameFrom: 'Not recorded',
      heardFrom: null,
      testAccount: true,
      steps: { setup: false, link: false, request: false, plan: false },
      stepsDone: 0,
    })
    // a stored answer that is not one of the six is shown as no answer
    expect(signupListItem({ ...ROW, signup_heard_from: 'nonsense' }).heardFrom).toBeNull()
  })

  it('the route refuses anyone who is not a platform admin, before the database is opened', async () => {
    const response = await adminSignups(new Request('http://localhost:3000/api/admin/signups'))
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: { code: 'FORBIDDEN', message: 'Admin access required' } })
    expect(state.adminClients).toBe(0)
    expect(state.read).toEqual([])
    const route = code('app/api/admin/signups/route.ts')
    expect(route.indexOf('await verifyAdmin()')).toBeGreaterThan(0)
    expect(route.indexOf('await verifyAdmin()')).toBeLessThan(route.indexOf('createAdminClient()'))
    // exported the one way every route is (T-222)
    expect(route).toContain('const routeGET = jsonRoute(GET)')
    expect(route).not.toMatch(/export async function/)
  })

  it('for an admin: newest first, a page at a time, with the steps worked out', async () => {
    state.admin = true
    state.tenantRows = [ROW, { ...ROW, id: 'tnt_older', created_at: '2026-11-30T08:00:00+00:00', services: [], quotes: [], subscriptions: null, signup_heard_from: null }, { ...ROW, id: 'tnt_oldest', created_at: '2026-11-29T08:00:00+00:00' }]
    const response = await adminSignups(new Request('http://localhost:3000/api/admin/signups?limit=2'))
    expect(response.status).toBe(200)
    const body = (await response.json()) as { items: Array<{ tenantId: string; steps: Record<string, boolean>; heardFrom: string | null }>; nextCursor: string | null }
    expect(body.items.map((item) => item.tenantId)).toEqual(['tnt_new', 'tnt_older'])
    expect(body.items[1]!.steps).toEqual({ setup: false, link: true, request: false, plan: false })
    expect(body.items[1]!.heardFrom).toBeNull()
    // one more than the page was asked for, so "is there an older page" needs no second read
    expect(body.nextCursor).toBe('2026-11-30T08:00:00+00:00')
    expect(state.read).toContainEqual(['order', 'created_at', { ascending: false }])
    expect(state.read).toContainEqual(['limit', 3])
    // the public demo business is not a sign-up; only requests that are not tests, from customers
    expect(state.read).toContainEqual(['eq', 'is_demo', false])
    expect(state.read).toContainEqual(['eq', 'quotes.is_test', false])
    expect(state.read).toContainEqual(['or', customerRequestFilter(), { referencedTable: 'quotes.quote_requests' }])
    // one service and one request per business are enough to know there is one
    expect(state.read).toContainEqual(['limit', 1, { referencedTable: 'services' }])
    expect(state.read).toContainEqual(['limit', 1, { referencedTable: 'quotes' }])
  })

  it('an older page is asked for by date; a cursor that is not a date is refused; a failed read is a plain sentence', async () => {
    state.admin = true
    state.tenantRows = [ROW]
    const older = await adminSignups(new Request('http://localhost:3000/api/admin/signups?cursor=2026-11-30T08%3A00%3A00%2B00%3A00'))
    expect(((await older.json()) as { nextCursor: string | null }).nextCursor).toBeNull()
    expect(state.read).toContainEqual(['lt', 'created_at', '2026-11-30T08:00:00+00:00'])
    expect(state.read).toContainEqual(['limit', 51])

    for (const cursor of ['created_at.gt.0', '2026', 'yesterday', '2026-11-30T08:00:00+00:00,id.neq.x']) {
      const bad = await adminSignups(new Request(`http://localhost:3000/api/admin/signups?cursor=${encodeURIComponent(cursor)}`))
      expect(bad.status, cursor).toBe(400)
    }

    state.tenantError = { code: '42703' }
    const failed = await adminSignups(new Request('http://localhost:3000/api/admin/signups'))
    expect(failed.status).toBe(500)
    expect(await failed.json()).toEqual({ error: { code: 'DB_ERROR', message: 'The sign-ups could not be read. Try again.' } })
  })

  it('no customer’s details are read for the page, or shown on it', () => {
    const route = code('app/api/admin/signups/route.ts')
    const select = route.slice(route.indexOf('.select('), route.indexOf('.eq('))
    // (Stripe's id for the business is not a customer of the business)
    expect(select.replace('stripe_customer_id', '')).not.toMatch(/customer|email|phone|address|content_json|pricing_json|notes|description/i)
    const page = code('app/admin/signups/page.tsx')
    expect(page).not.toMatch(/customer|email|phone/i)
  })

  it('the page reads its route through the one helper, and the admin menu links to it', () => {
    const page = code('app/admin/signups/page.tsx')
    expect(page).toContain("apiFetch<AdminSignupsResponse>(`/api/admin/signups${")
    expect(page).not.toMatch(/\bfetch\(|\.json\(\)|err\.message|error\.message/)
    expect(page).toContain('SIGNUP_STEPS.map(')
    // a test business is marked in the business list's own words
    expect(page).toContain('Test account, not billed')
    expect(read('app/admin/tenants/page.tsx')).toContain('Test account, not billed')
    // the admin area's buttons are never the yellow
    expect(page).not.toMatch(/bg-accent|MAIN_CTA/)
    const layout = read('app/admin/layout.tsx')
    expect(layout).toMatch(/href="\/admin\/signups"[\s\S]{0,200}Sign-ups\s*<\/Link>/)
  })
})

// ---------------------------------------------------------------------------------------------
describe('T-223 E1: page views on our public pages only, without a cookie', () => {
  it('nothing is loaded on a laptop; everywhere else it is', () => {
    for (const host of ['localhost', 'LOCALHOST', '127.0.0.1', '0.0.0.0', '::1', '[::1]', 'harbor.localhost', '']) expect(isLocalHost(host), host).toBe(true)
    for (const host of ['example.test', 'www.example.test', 'app.example.test', 'localhost.example.test']) expect(pageViewsOn(host), host).toBe(true)
    expect(pageViewsOn('localhost')).toBe(false)
  })

  it('page views only: anything else is dropped before it is sent', () => {
    expect(pageViewOnly({ type: 'pageview', url: 'https://example.test/pricing' })).toEqual({ type: 'pageview', url: 'https://example.test/pricing' })
    expect(pageViewOnly({ type: 'event', url: 'https://example.test/pricing' })).toBeNull()
    expect(pageViewOnly({ type: 'identify', url: 'https://example.test/pricing' })).toBeNull()
    expect(pageViewOnly({ type: 'pageview', url: 'not an address' })).toBeNull()
  })

  it('the address sent is the path and the campaign tags: no other part of the link, no address of a person', () => {
    expect(pageViewAddress('https://example.test/signup?plan=plan_x&utm_source=newsletter&utm_medium=email&mc_eid=abc123&email=someone%40example.com#top')).toBe('https://example.test/signup?utm_source=newsletter&utm_medium=email')
    expect(pageViewAddress('https://example.test/?utm_campaign=launch&utm_content=someone%40example.com')).toBe('https://example.test/?utm_campaign=launch')
    expect(pageViewAddress('https://example.test/features?ref=x')).toBe('https://example.test/features')
    expect(pageViewAddress('')).toBeNull()
  })

  it('the component: the library’s page views through that filter, and no custom event anywhere', () => {
    const component = code('components/marketing/PageViews.tsx')
    expect(component).toContain("import { Analytics, type BeforeSendEvent } from '@vercel/analytics/next'")
    expect(component).toContain('{on && <Analytics beforeSend={beforeSend} />}')
    expect(component).toContain('const beforeSend = (event: BeforeSendEvent) => pageViewOnly(event)')
    expect(component).toContain('pageViewsOn(window.location.hostname)')
    expect(component).not.toMatch(/document\.cookie|localStorage|sessionStorage/)
  })

  it('the library is pinned to one version, and that version stores nothing in the browser', () => {
    const pkg = JSON.parse(readFileSync(join(SRC, '../package.json'), 'utf8')) as { dependencies: Record<string, string> }
    expect(pkg.dependencies['@vercel/analytics']).toMatch(/^\d+\.\d+\.\d+$/)
    const installed = join(SRC, '../node_modules/@vercel/analytics')
    expect((JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8')) as { version: string }).version).toBe(pkg.dependencies['@vercel/analytics'])
    const library = readFileSync(join(installed, 'dist/next/index.mjs'), 'utf8')
    expect(library).not.toMatch(/document\.cookie|localStorage|sessionStorage|indexedDB/)
    // with a route given, the library's own automatic tracking is off: a page view is sent only by the mounted component
    expect(library).toContain('...props.route !== void 0 && { disableAutoTrack: true }')
  })

  // ----- the source tree: who can reach the component -----
  const sourceFiles = (dir: string, out: string[] = []): string[] => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name)
      if (name === 'node_modules' || name === '__tests__') continue
      if (statSync(full).isDirectory()) sourceFiles(full, out)
      else if (/\.(ts|tsx|js|jsx|mjs)$/.test(name)) out.push(full)
    }
    return out
  }
  const ALL = sourceFiles(SRC)
  const rel = (file: string) => relative(SRC, file)
  const resolveImport = (from: string, spec: string): string | null => {
    const base = spec.startsWith('@/') ? join(SRC, spec.slice(2)) : spec.startsWith('.') ? join(dirname(from), spec) : null
    if (!base) return null
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
      if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
    }
    return null
  }
  const importsOf = (file: string): string[] => {
    const text = readFileSync(file, 'utf8')
    const specs = [...text.matchAll(/(?:from\s+|import\s+|import\(\s*|require\(\s*)['"]([^'"]+)['"]/g)].map((m) => m[1]!)
    return specs.map((spec) => resolveImport(file, spec)).filter((f): f is string => Boolean(f))
  }
  const graph = new Map(ALL.map((file) => [file, importsOf(file)]))
  /** Every file a file brings in, itself included */
  const reach = (file: string, seen = new Set<string>()): Set<string> => {
    if (seen.has(file)) return seen
    seen.add(file)
    for (const next of graph.get(file) ?? importsOf(file)) reach(next, seen)
    return seen
  }
  const COMPONENT = join(SRC, 'components/marketing/PageViews.tsx')
  const SITE_NAV = join(SRC, 'components/marketing/SiteNav.tsx')
  const SIGNUP = 'app/(auth)/signup/page.tsx'
  const routeFiles = ALL.filter((file) => rel(file).startsWith('app/') && /\/(page|layout|template|loading|error|not-found|global-error|default|route)\.(ts|tsx)$/.test(`/${rel(file)}`))
  const counted = routeFiles.filter((file) => reach(file).has(COMPONENT)).map(rel).sort()

  it('only the component itself brings the library in, and only the marketing header and the sign-up page mount the component', () => {
    expect(ALL.filter((file) => /@vercel\/analytics/.test(readFileSync(file, 'utf8'))).map(rel)).toEqual(['components/marketing/PageViews.tsx'])
    const mounts = ALL.filter((file) => file !== COMPONENT && /<PageViews\b/.test(readFileSync(file, 'utf8'))).map(rel).sort()
    expect(mounts).toEqual([SIGNUP, 'components/marketing/SiteNav.tsx'])
    // T-236: two more bring in its named events (trackSiteEvent), and they are on marketing pages only (the walk below)
    const users = ALL.filter((file) => file !== COMPONENT && /marketing\/PageViews|\.\/PageViews/.test(readFileSync(file, 'utf8'))).map(rel).sort()
    expect(users).toEqual([SIGNUP, 'components/guide/WatchButton.tsx', 'components/marketing/SignupSignals.tsx', 'components/marketing/SiteNav.tsx'])
    expect(code(SIGNUP)).toContain('<PageViews />')
    expect(code('components/marketing/SiteNav.tsx')).toContain('<PageViews />')
    // the loader a business puts on its own website never has it
    for (const file of ['qolumns-app.js', 'iframe-loader.js']) expect(readFileSync(join(SRC, '../public', file), 'utf8'), file).not.toMatch(/vercel|insights|PageViews/i)
  })

  it('the walk works: it follows a page to what its components bring in', () => {
    expect(routeFiles.length).toBeGreaterThan(40)
    expect(reach(join(SRC, 'app/page.tsx')).has(SITE_NAV)).toBe(true)
    expect(reach(join(SRC, 'app/(dashboard)/app/page.tsx')).size).toBeGreaterThan(10)
    expect(reach(join(SRC, 'app/embed/[tenantKey]/page.tsx')).size).toBeGreaterThan(5)
  })

  it('every marketing page counts its views, and so does the sign-up page', () => {
    for (const page of ['app/page.tsx', 'app/pricing/page.tsx', 'app/features/page.tsx', 'app/trades/page.tsx', 'app/trades/[trade]/page.tsx', 'app/painting/page.tsx', 'app/privacy/page.tsx', 'app/terms/page.tsx', 'app/support/page.tsx']) {
      expect(counted, page).toContain(page)
    }
    expect(counted).toContain(SIGNUP)
    // whatever counts is the sign-up page or a page with the marketing header: there is no third way in
    for (const page of counted) expect(page === SIGNUP || reach(join(SRC, page)).has(SITE_NAV), page).toBe(true)
  })

  it('NEVER the dashboard, the admin pages, the widget, a customer’s quote pages, the API, the other account pages or the root layout', () => {
    const never = ['app/(dashboard)/', 'app/(try)/', 'app/admin/', 'app/api/', 'app/embed/', 'app/q/', 'app/quote/', 'app/approve/', 'app/visit/', 'app/auth/', 'app/(auth)/auth/', 'app/(auth)/login/', 'app/(auth)/forgot-password/', 'app/(auth)/reset-password/']
    const guarded = routeFiles.map(rel).filter((file) => never.some((prefix) => file.startsWith(prefix)) || file === 'app/layout.tsx' || file === 'app/(auth)/layout.tsx')
    // the areas are really there (a renamed folder must not make this pass by finding nothing)
    for (const prefix of never) expect(guarded.some((file) => file.startsWith(prefix)), prefix).toBe(true)
    expect(guarded).toContain('app/layout.tsx')
    expect(guarded).toContain('app/(auth)/layout.tsx')
    for (const file of guarded) {
      const brought = reach(join(SRC, file))
      expect(brought.has(COMPONENT), `${file} reaches the page-views component`).toBe(false)
      expect(brought.has(SITE_NAV), `${file} reaches the marketing header`).toBe(false)
    }
    // and no component of the request form or the dashboard does either
    for (const file of ALL.filter((f) => /^components\/(embed|dashboard|quote|admin|assistant|calendar|help)\//.test(rel(f)))) {
      expect(reach(file).has(COMPONENT), `${rel(file)} reaches the page-views component`).toBe(false)
    }
  })

  it('no Google Analytics, anywhere', () => {
    const google = /googletagmanager|google-analytics|\bgtag\s*\(|GoogleAnalytics|GoogleTagManager|@next\/third-parties|react-ga|\bG-[A-Z0-9]{8,}\b|\bUA-\d{4,}-\d+\b|dataLayer/
    const everywhere = [...ALL, ...sourceFiles(join(ROOT, 'packages/shared/src')), ...sourceFiles(join(SRC, '../public')).filter((f) => !/\/(photos|guides|brand|badges)\//.test(f))]
    for (const file of everywhere) expect(google.test(readFileSync(file, 'utf8')), file).toBe(false)
    for (const manifest of ['apps/web/package.json', 'package.json']) {
      expect(readFileSync(join(ROOT, manifest), 'utf8'), manifest).not.toMatch(/third-parties|react-ga|gtag|google-analytics/)
    }
  })
})
