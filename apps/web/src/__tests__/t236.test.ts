/**
 * T-236: what ad visitors do on our marketing pages. By the ticket's checks:
 *   - the page-view counter's allow-list: listed names with listed values pass, anything else is dropped;
 *   - StartSignup on /api/marketing/event: accepted, and held back by GPC and consent (T-239: CompleteRegistration is refused there),
 *     which is unchanged;
 *   - StartSignup once per visit (a button press, then the sign-up page);
 *   - the pixel: off with GPC, off without consent where it is asked, on in the US (Microsoft Clarity was built,
 *     measured and NOT shipped: Home's INP was more than 10% worse with it; branch t236-with-clarity);
 *   - no marketing tracking file is reached by the dashboard, the admin pages, the widget or a quote page.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SITE_EVENTS, VIDEO_IDS, pageViewOnly, siteEvent, videoMoments } from '@/lib/page-views'
import { GUIDES } from '@/lib/guides'
import { claimStartSignup, START_SIGNUP_KEY } from '@/lib/start-signup'
import { CONSENT_ASK_COOKIE, CONSENT_COOKIE } from '@/lib/cookie-consent'
import { VISITOR_COUNTRY_HEADER } from '@/lib/visitor-country'

const sent = vi.hoisted(() => [] as Array<Record<string, unknown>>)
vi.mock('@/lib/rate-limit', () => ({
  checkPublicRateLimit: async () => ({ allowed: true }),
  // T-239: the 30-minute limit per address is t239's to test; here every address is new
  checkRateLimit: async () => ({ allowed: true }),
  getClientIp: () => '203.0.113.9',
  rateLimitedResponse: () => new Response(null, { status: 429 }),
}))
vi.mock('@/lib/meta-capi', async (actual) => ({
  ...(await actual<Record<string, unknown>>()),
  sendMetaEvent: async (input: Record<string, unknown>) => (sent.push(input), { sent: true }),
}))

const SRC = join(__dirname, '..')
const read = (path: string) => readFileSync(join(SRC, path), 'utf8')

describe('T-236 the page-view counter: page views and the listed events only', () => {
  const event = (name: unknown, data: unknown) => ({ type: 'event', url: 'https://example.test/?utm_source=meta&fbclid=abc', payload: { name, data } })

  it('a listed name with a listed value passes, with the address cleaned', () => {
    expect(pageViewOnly(event('cta_click', { cta: 'hero' }))).toEqual({ type: 'event', url: 'https://example.test/?utm_source=meta', payload: { name: 'cta_click', data: { cta: 'hero' } } })
    for (const name of ['video_play', 'video_half', 'video_end'] as const) expect(pageViewOnly(event(name, { video: 'hero' }))?.payload).toEqual({ name, data: { video: 'hero' } })
    for (const cta of SITE_EVENTS.cta_click.cta) expect(siteEvent('cta_click', { cta })).not.toBeNull()
    // page views as before
    expect(pageViewOnly({ type: 'pageview', url: 'https://example.test/pricing?email=a%40b.c' })).toEqual({ type: 'pageview', url: 'https://example.test/pricing' })
  })

  it('an unknown name, a value off the list or a missing one is dropped; a property the list does not name is removed', () => {
    expect(pageViewOnly(event('signup_email', { cta: 'hero' }))).toBeNull()
    expect(pageViewOnly(event('cta_click', { cta: 'someone@example.com' }))).toBeNull()
    expect(pageViewOnly(event('cta_click', {}))).toBeNull()
    expect(pageViewOnly(event('video_play', { video: 'not-a-guide' }))).toBeNull()
    expect(pageViewOnly(event('identify', { userId: 'u_1' }))).toBeNull()
    expect(pageViewOnly(event('toString', {}))).toBeNull()
    expect(pageViewOnly({ type: 'event', url: 'https://example.test/' })).toBeNull()
    expect(pageViewOnly(event('cta_click', { cta: 'nav', email: 'someone@example.com', page: '/x' }))?.payload).toEqual({ name: 'cta_click', data: { cta: 'nav' } })
    // one property per event: inside the plan's limits
    for (const props of Object.values(SITE_EVENTS)) expect(Object.keys(props)).toHaveLength(1)
  })

  it('a video tells its play, its half way and its end; the list of videos is the guides\' own', () => {
    expect([...VIDEO_IDS].sort()).toEqual(Object.keys(GUIDES).sort())
    expect(read('lib/page-views.ts')).not.toMatch(/^import \{[^}]*\bGUIDES\b/m)
    expect(videoMoments(0, 60)).toEqual([])
    expect(videoMoments(0.3, 60)).toEqual(['video_play'])
    expect(videoMoments(30, 60)).toEqual(['video_play', 'video_half'])
    expect(videoMoments(60, 60)).toEqual(['video_play', 'video_half', 'video_end'])
    expect(videoMoments(5, Number.NaN)).toEqual(['video_play'])
  })
})

describe('T-236 StartSignup on /api/marketing/event', () => {
  beforeEach(() => {
    sent.length = 0
  })
  const post = async (body: Record<string, unknown>, headers: Record<string, string> = {}) => {
    const { POST } = await import('@/app/api/marketing/event/route')
    // T-239: from our own page, in a person's browser
    const response = await POST(new Request('https://example.test/api/marketing/event', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://example.test', 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1', ...headers }, body: JSON.stringify(body) }))
    return { status: response.status, json: (await response.json()) as { sent?: boolean } }
  }
  const ID = 'a1b2c3d4e5f6a7b8'

  it('accepted, sent under its own name and with no email; CompleteRegistration refused (T-239)', async () => {
    expect(await post({ eventName: 'StartSignup', eventId: ID, email: 'someone@example.com', pageUrl: 'https://example.test/signup' })).toEqual({ status: 200, json: { ok: true, sent: true } })
    expect(sent[0]).toMatchObject({ eventName: 'StartSignup', eventId: ID, email: null })
    expect((await post({ eventName: 'CompleteRegistration', eventId: ID, email: 'someone@example.com' })).status).toBe(400)
    expect(sent).toHaveLength(1)
    expect((await post({ eventName: 'Lead', eventId: ID })).status).toBe(400)
  })

  it('held back: GPC anywhere, and no Accept from a country that is asked', async () => {
    for (const eventName of ['StartSignup']) {
      expect((await post({ eventName, eventId: ID }, { 'sec-gpc': '1' })).json.sent).toBe(false)
      expect((await post({ eventName, eventId: ID }, { [VISITOR_COUNTRY_HEADER]: 'GB' })).json.sent).toBe(false)
      expect((await post({ eventName, eventId: ID }, { [VISITOR_COUNTRY_HEADER]: 'GB', cookie: `${CONSENT_COOKIE}=rejected` })).json.sent).toBe(false)
      expect((await post({ eventName, eventId: ID }, { [VISITOR_COUNTRY_HEADER]: 'GB', cookie: `${CONSENT_COOKIE}=accepted` })).json.sent).toBe(true)
      expect((await post({ eventName, eventId: ID }, { [VISITOR_COUNTRY_HEADER]: 'US' })).json.sent).toBe(true)
    }
    expect(sent).toHaveLength(2)
  })
})

describe('T-236 StartSignup once per visit', () => {
  it('a button press and then the sign-up page (even after a reload: the tab keeps the mark) are one event', () => {
    const tab = new Map<string, string>()
    const store = { getItem: (k: string) => tab.get(k) ?? null, setItem: (k: string, v: string) => void tab.set(k, v) }
    let n = 0
    const newId = () => `event${++n}aaaaaaaa`
    const ids = [claimStartSignup(store, newId), claimStartSignup(store, newId), claimStartSignup(store, newId)]
    expect(ids).toEqual(['event1aaaaaaaa', null, null])
    expect(tab.get(START_SIGNUP_KEY)).toBe('event1aaaaaaaa')
    // a new tab is a new visit; a tab that keeps nothing sends nothing
    expect(claimStartSignup({ getItem: () => null, setItem: () => undefined }, newId)).toBe('event2aaaaaaaa')
    expect(claimStartSignup({ getItem: () => { throw new Error('blocked') }, setItem: () => undefined }, newId)).toBeNull()
    expect(claimStartSignup(null, newId)).toBeNull()
  })

  it('the press is caught on the sign-up links of every place, and the sign-up page sends it as it opens', () => {
    const signals = read('components/marketing/SignupSignals.tsx')
    expect(signals).toContain("trackSiteEvent('cta_click', { cta })")
    expect(signals).toContain('trackMetaCustom(START_SIGNUP_EVENT, {}, eventId)')
    // T-239: and not within 30 minutes of the last one
    expect(signals).toContain('if (!trackingAllowed() || startSignupPending(document.cookie)) return')
    expect(read('app/(auth)/signup/page.tsx')).toContain('<SignupSignals onSignupPage />')
    expect(read('components/marketing/SiteNav.tsx')).toContain('data-cta="nav"')
    expect(read('components/marketing/MobileMenu.tsx')).toContain('data-cta="menu"')
    expect(read('components/marketing/SiteFooter.tsx')).toContain('data-cta="footer"')
    // the pixel's page change: once the pixel counted a page, and only for a new path
    const pixel = read('components/marketing/MetaPixel.tsx')
    expect(pixel).toContain("window.fbq?.('trackCustom', eventName, params, { eventID: eventId })")
    expect(pixel).toContain('window.__qolumnsPixelPath=location.pathname')
  })
})

describe('T-236 the pixel: GPC, consent, and the US', () => {
  const ASKED = `${CONSENT_ASK_COOKIE}=1`
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it('off with GPC, off without Accept where asked, on after Accept and in the US', async () => {
    vi.stubEnv('NEXT_PUBLIC_META_PIXEL_ID', '1234567890')
    vi.resetModules()
    const { trackingAllowed, pageChangeCounts } = await import('@/components/marketing/MetaPixel')
    const as = (gpc: boolean, cookie: string) => {
      vi.stubGlobal('navigator', { globalPrivacyControl: gpc })
      vi.stubGlobal('document', { cookie })
      return trackingAllowed()
    }
    expect(as(true, '')).toBe(false)
    expect(as(false, ASKED)).toBe(false)
    expect(as(false, `${ASKED}; ${CONSENT_COOKIE}=accepted`)).toBe(true)
    expect(as(false, '')).toBe(true)
    // a PageView on a page change, never a second one for the first page
    expect(pageChangeCounts(undefined, '/pricing')).toBe(false)
    expect(pageChangeCounts('/', '/')).toBe(false)
    expect(pageChangeCounts('/', '/signup')).toBe(true)
  })

})

describe('T-236 marketing pages only', () => {
  const sourceFiles = (dir: string, out: string[] = []): string[] => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name)
      if (name === 'node_modules' || name === '__tests__') continue
      if (statSync(full).isDirectory()) sourceFiles(full, out)
      else if (/\.(ts|tsx)$/.test(name)) out.push(full)
    }
    return out
  }
  const ALL = sourceFiles(SRC)
  const rel = (file: string) => relative(SRC, file)
  const resolveImport = (from: string, spec: string): string | null => {
    const base = spec.startsWith('@/') ? join(SRC, spec.slice(2)) : spec.startsWith('.') ? join(dirname(from), spec) : null
    if (!base) return null
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
    return null
  }
  const graph = new Map(ALL.map((file) => [file, [...readFileSync(file, 'utf8').matchAll(/(?:from\s+|import\s+|import\(\s*)['"]([^'"]+)['"]/g)].map((m) => resolveImport(file, m[1]!)).filter((f): f is string => Boolean(f))]))
  const reach = (file: string, seen = new Set<string>()): Set<string> => {
    if (seen.has(file)) return seen
    seen.add(file)
    for (const next of graph.get(file) ?? []) reach(next, seen)
    return seen
  }
  const TRACKING = ['components/marketing/MetaPixel.tsx', 'components/marketing/PageViews.tsx', 'components/marketing/SignupSignals.tsx', 'components/guide/WatchButton.tsx', 'lib/start-signup.ts'].map((f) => join(SRC, f))

  it('no tracking file of ours is brought in by the dashboard, the admin pages, the widget, a quote page or the API (bar the event route)', () => {
    const never = ['app/(dashboard)/', 'app/(try)/', 'app/admin/', 'app/api/', 'app/embed/', 'app/q/', 'app/quote/', 'app/approve/', 'app/visit/', 'app/auth/', 'app/(auth)/login/']
    const guarded = ALL.map(rel).filter((file) => (never.some((prefix) => file.startsWith(prefix)) || file === 'app/layout.tsx') && /\/(page|layout|route)\.tsx?$/.test(`/${file}`))
    for (const prefix of never) expect(guarded.some((file) => file.startsWith(prefix)), prefix).toBe(true)
    for (const file of guarded) {
      const brought = reach(join(SRC, file))
      for (const tracking of TRACKING) expect(brought.has(tracking), `${file} reaches ${rel(tracking)}`).toBe(false)
    }
    for (const file of ALL.filter((f) => /^components\/(embed|dashboard|quote|admin|assistant|calendar|help|share|services|quotes)\//.test(rel(f)))) {
      for (const tracking of TRACKING) expect(reach(file).has(tracking), `${rel(file)} reaches ${rel(tracking)}`).toBe(false)
    }
    // Clarity is not shipped: no file loads it
    expect(ALL.filter((file) => /clarity/i.test(readFileSync(file, 'utf8'))).map(rel)).toEqual([])
    // and each is really on the marketing pages
    expect(reach(join(SRC, 'app/page.tsx')).has(join(SRC, 'components/marketing/SignupSignals.tsx'))).toBe(true)
    expect(reach(join(SRC, 'app/(auth)/signup/page.tsx')).has(join(SRC, 'components/marketing/SignupSignals.tsx'))).toBe(true)
  })
})
