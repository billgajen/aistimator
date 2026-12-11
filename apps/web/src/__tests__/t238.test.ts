/**
 * T-238: clicks on partners' outreach links (`?p=<code>`). The browser sends the click after the page has loaded and
 * cleans the address; POST /api/marketing/partner-click writes the code, the path and the time; the partners pipeline
 * reads GET /api/partner-clicks?since=… with PARTNER_CLICKS_TOKEN.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  limitAllowed: true,
  limitCalls: [] as Array<{ scope: string; ids: { ip?: string; key?: string } }>,
  inserts: [] as Array<Record<string, unknown>>,
  insertError: null as null | { code: string },
  rpc: [] as Array<[string, unknown]>,
  rpcData: null as unknown,
  rpcError: null as null | { code: string },
}))

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async (scope: string, ids: { ip?: string; key?: string }) => {
    state.limitCalls.push({ scope, ids })
    return { allowed: state.limitAllowed, retryAfterSeconds: 0 }
  },
  getClientIp: () => '203.0.113.9',
}))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({}),
  createAdminClient: () => ({
    from: (table: string) => ({
      insert: async (row: Record<string, unknown>) => (state.inserts.push({ table, ...row }), { error: state.insertError }),
    }),
    rpc: async (name: string, args: unknown) => (state.rpc.push([name, args]), { data: state.rpcError ? null : state.rpcData, error: state.rpcError }),
  }),
}))

import { cleanLandingPage, cleanPartnerCode, looksLikeRobot, withoutPartnerParam, PARTNER_CLICK_ROUTE } from '@/lib/partner-click'
import { POST as click } from '@/app/api/marketing/partner-click/route'
import { GET as clicks } from '@/app/api/partner-clicks/route'
import { RATE_LIMITS } from '@/lib/rate-limit-config'

const SRC = join(__dirname, '..')
const read = (file: string) => readFileSync(join(SRC, file), 'utf8')
const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'

beforeEach(() => {
  state.limitAllowed = true
  state.limitCalls = []
  state.inserts = []
  state.insertError = null
  state.rpc = []
  state.rpcData = null
  state.rpcError = null
})
afterEach(() => vi.unstubAllEnvs())

describe('T-238: the code, the page and the robots', () => {
  it('a code is 4 to 6 of a-h j k m n p-z 2-9; nothing else', () => {
    for (const good of ['abcd', 'k7m2p', 'zz9988', 'hjkm']) expect(cleanPartnerCode(good), good).toBe(good)
    for (const bad of ['abc', 'abcdefg', 'ABCD', 'abci', 'abcl', 'abco', 'abc0', 'abc1', 'ab-cd', 'ab cd', '', null, 1234, ['abcd']]) expect(cleanPartnerCode(bad), String(bad)).toBeNull()
  })

  it('a page is a path: no query, no fragment, no other site, at most 200 characters', () => {
    expect(cleanLandingPage('/')).toBe('/')
    expect(cleanLandingPage('/pricing')).toBe('/pricing')
    for (const bad of ['pricing', '//evil.example', '/?p=abcd', '/a#b', '/a b', `/${'x'.repeat(200)}`, 5]) expect(cleanLandingPage(bad), String(bad)).toBeNull()
  })

  it('obvious robots: crawlers, link previews, mail scanners, scripts, a browser driven by a program, no user agent', () => {
    expect(looksLikeRobot(PHONE)).toBe(false)
    expect(looksLikeRobot(PHONE, true)).toBe(true)
    expect(looksLikeRobot('')).toBe(true)
    for (const robot of ['Googlebot/2.1', 'facebookexternalhit/1.1', 'WhatsApp/2.23', 'Slackbot-LinkExpanding', 'Mozilla/5.0 HeadlessChrome/120', 'python-requests/2.31', 'curl/8.4', 'Proofpoint URL Defense', 'Mimecast scanner', 'LinkedInBot/1.0']) {
      expect(looksLikeRobot(robot), robot).toBe(true)
    }
  })

  it('the clean address keeps everything but p', () => {
    expect(withoutPartnerParam('https://qolumns.com/pricing?utm_source=x&p=abcd&h=paint#plans')).toBe('/pricing?utm_source=x&h=paint#plans')
    expect(withoutPartnerParam('https://qolumns.com/?p=abcd')).toBe('/')
    expect(withoutPartnerParam('https://qolumns.com/?p=a&p=b')).toBe('/')
    expect(withoutPartnerParam('https://qolumns.com/pricing')).toBeNull()
  })
})

describe('T-238: the browser sends it, after load, and cleans the address', () => {
  it('sendBeacon after the load event, then replaceState keeping the router state; no cookie or storage', () => {
    const component = read('components/marketing/PartnerClick.tsx')
    expect(component).toContain("document.readyState === 'complete'")
    expect(component).toContain("window.addEventListener('load', done, { once: true })")
    expect(component).toContain('navigator.sendBeacon(PARTNER_CLICK_ROUTE')
    expect(component).toContain("window.history.replaceState(window.history.state, '', clean)")
    expect(component).toContain('navigator.webdriver === true')
    expect(component).not.toMatch(/document\.cookie|localStorage|sessionStorage|fetch\(/)
    expect(component.indexOf('sendBeacon')).toBeLessThan(component.indexOf('replaceState'))
    expect(PARTNER_CLICK_ROUTE).toBe('/api/marketing/partner-click')
  })

  it('it is on every marketing page (the site header) and the sign-up page; the server does nothing with ?p= on a page', () => {
    expect(read('components/marketing/SiteNav.tsx')).toContain('<PartnerClick />')
    expect(read('app/(signup)/signup/page.tsx')).toContain('<PartnerClick />')
    expect(read('middleware.ts')).not.toMatch(/searchParams\.(get|has)\('p'\)|partner_clicks|PartnerClick/)
  })
})

describe('T-238: POST /api/marketing/partner-click', () => {
  const send = (body: unknown, headers: Record<string, string> = {}) =>
    click(new Request('https://qolumns.com/api/marketing/partner-click', { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8', 'User-Agent': PHONE, Origin: 'https://qolumns.com', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) }))

  it('writes the code and the path, after the limit (the network address only counted)', async () => {
    const response = await send({ code: 'k7m2p', page: '/pricing' })
    expect(response.status).toBe(204)
    expect(state.inserts).toEqual([{ table: 'partner_clicks', code: 'k7m2p', landing_page: '/pricing' }])
    expect(state.limitCalls).toEqual([{ scope: 'partnerClick', ids: { ip: '203.0.113.9', key: 'k7m2p' } }])
    expect(JSON.stringify(state.inserts)).not.toContain('203.0.113.9')
    expect(RATE_LIMITS.partnerClick.length).toBeGreaterThan(0)
  })

  it('a robot, another site, over the limit or a failed write: 204 and nothing written (or nothing more said)', async () => {
    expect((await send({ code: 'k7m2p', page: '/' }, { 'User-Agent': 'Googlebot/2.1' })).status).toBe(204)
    expect((await send({ code: 'k7m2p', page: '/' }, { Origin: 'https://evil.example' })).status).toBe(204)
    state.limitAllowed = false
    expect((await send({ code: 'k7m2p', page: '/' })).status).toBe(204)
    expect(state.inserts).toEqual([])
    state.limitAllowed = true
    state.insertError = { code: '42P01' }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect((await send({ code: 'k7m2p', page: '/' })).status).toBe(204)
    warn.mockRestore()
  })

  it('not a click: 400, nothing written', async () => {
    for (const body of [{ code: 'ABCD', page: '/' }, { code: 'k7m2p', page: 'https://evil.example/' }, { code: 'k7m2p' }, 'not json', 'x'.repeat(2000)]) {
      expect((await send(body)).status, JSON.stringify(body).slice(0, 40)).toBe(400)
    }
    expect(state.inserts).toEqual([])
  })
})

describe('T-238: GET /api/partner-clicks', () => {
  const TOKEN = 'partner-clicks-fixture-token'
  const get = (query = '?since=2026-12-01T00:00:00Z', token: string | null = TOKEN) =>
    clicks(new Request(`https://qolumns.com/api/partner-clicks${query}`, { headers: token === null ? {} : { Authorization: `Bearer ${token}` } }))

  it('a wrong or missing token: 401, nothing read; not switched on: 503', async () => {
    expect((await get()).status).toBe(503)
    vi.stubEnv('PARTNER_CLICKS_TOKEN', TOKEN)
    for (const token of [null, `${TOKEN}x`, TOKEN.slice(0, -1), '']) {
      const response = await get(undefined, token)
      expect(response.status, String(token)).toBe(401)
      expect(response.headers.get('cache-control')).toBe('no-store')
    }
    expect(state.rpc).toEqual([])
  })

  it('a bad or missing since: 400 (ISO 8601 in UTC only)', async () => {
    vi.stubEnv('PARTNER_CLICKS_TOKEN', TOKEN)
    for (const query of ['', '?since=', '?since=yesterday', '?since=2026-12-01', '?since=2026-12-01T00:00:00', '?since=2026-12-01T00:00:00%2B01:00', '?since=2026-13-01T00:00:00Z']) {
      const response = await get(query)
      expect(response.status, query).toBe(400)
      expect(response.headers.get('cache-control')).toBe('no-store')
    }
    expect(state.rpc).toEqual([])
  })

  it('200: until, and each code with its all-time first and last click and count, as UTC times', async () => {
    vi.stubEnv('PARTNER_CLICKS_TOKEN', TOKEN)
    state.rpcData = {
      until: '2026-12-07T20:50:39.129191+00:00',
      clicks: [{ code: 'abcd', count: 2, first_clicked_at: '2026-12-04T20:50:39.129191+00:00', last_clicked_at: '2026-12-07T19:50:39+00:00' }],
    }
    const response = await get('?since=2026-12-07T00:00:00.000Z')
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toEqual({
      until: '2026-12-07T20:50:39.129Z',
      clicks: [{ code: 'abcd', first_clicked_at: '2026-12-04T20:50:39.129Z', last_clicked_at: '2026-12-07T19:50:39.000Z', count: 2 }],
    })
    expect(state.rpc).toEqual([['partner_clicks_since', { p_since: '2026-12-07T00:00:00.000Z' }]])
    state.rpcData = { until: '2026-12-07T20:50:39+00:00', clicks: [] }
    expect(((await (await get('?since=2026-12-07T20:00:00%2B00:00')).json()) as { clicks: unknown[] }).clicks).toEqual([])
  })

  it('GET only, and a failed read is a plain 500', async () => {
    const route = await import('@/app/api/partner-clicks/route')
    expect(Object.keys(route).filter((name) => /^(GET|POST|PUT|PATCH|DELETE)$/.test(name))).toEqual(['GET'])
    vi.stubEnv('PARTNER_CLICKS_TOKEN', TOKEN)
    state.rpcError = { code: '42883' }
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect((await get()).status).toBe(500)
    error.mockRestore()
  })
})

describe('T-238: the table and the function are the server\'s alone; the footer and the Privacy Policy', () => {
  it('four columns; no grant to the public or signed-in roles', () => {
    const sql = readFileSync(join(SRC, '../../../supabase/migrations/00000000000071_t238.sql'), 'utf8')
    const table = sql.slice(sql.indexOf('CREATE TABLE'), sql.indexOf(');', sql.indexOf('CREATE TABLE')))
    expect(table.match(/^\s{2}[a-z_]+ /gm)?.map((c) => c.trim())).toEqual(['id', 'code', 'landing_page', 'clicked_at'])
    expect(sql).toContain("CHECK (code ~ '^[a-hjkmnp-z2-9]{4,6}$')")
    for (const role of ['anon', 'authenticated']) {
      expect(sql).toContain(`REVOKE ALL ON partner_clicks FROM ${role};`)
      expect(sql).toContain(`REVOKE ALL ON FUNCTION partner_clicks_since(TIMESTAMPTZ) FROM ${role};`)
    }
  })

  it('"Partners" beside the Affiliate Terms, to the programme\'s site; one Privacy Policy line', () => {
    const footer = read('components/marketing/SiteFooter.tsx')
    expect(footer.indexOf('L.partners')).toBeGreaterThan(footer.indexOf('L.affiliateTerms'))
    expect(footer.indexOf('L.partners')).toBeLessThan(footer.indexOf('L.privacy'))
    expect(readFileSync(join(SRC, '../../../packages/shared/src/affiliate.ts'), 'utf8')).toContain("PARTNERS_SITE_URL = 'https://qolumnspartners.affonso.io'")
    expect(read('app/privacy/page.tsx')).toMatch(/partner outreach can carry a short code \(\?p=…\).*no cookie is set for it and your IP address is not kept with it\./)
  })
})
