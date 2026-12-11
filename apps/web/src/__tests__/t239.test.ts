/**
 * T-239: Meta's sign-up events come only from real sign-ups.
 *   - CompleteRegistration: never from /api/marketing/event, never from the sign-up page; once, from the server, at a
 *     NEW account's first email confirmation, under the consent rules; the dashboard fires the pixel's half
 *   - StartSignup: one per visitor per 30 minutes, from our own pages, from a person's browser
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  sent: [] as Array<Record<string, unknown>>,
  links: [] as Array<Record<string, unknown>>,
  existing: new Set<string>(),
  claims: [] as Array<{ id: string; attrs: Record<string, unknown> }>,
  claimError: null as null | { code: string },
  later: [] as Array<Promise<unknown>>,
  confirmed: null as null | Record<string, unknown>,
  limitAllowed: true,
}))

vi.mock('@/lib/rate-limit', () => ({
  checkPublicRateLimit: async () => ({ allowed: true }),
  checkRateLimit: async () => ({ allowed: state.limitAllowed }),
  emailKey: (email: string) => email,
  getClientIp: () => '203.0.113.9',
  rateLimitedResponse: () => new Response('limited', { status: 429 }),
}))
vi.mock('@/lib/turnstile', () => ({ verifyTurnstileToken: async () => ({ ok: true }), HUMAN_CHECK_FAILED_MESSAGE: 'no' }))
vi.mock('@/lib/postmark', () => ({ isPostmarkConfigured: () => true, sendEmail: async () => ({ success: true }) }))
vi.mock('@/lib/signup-choices', () => ({ saveSignupSource: async () => 'none' }))
vi.mock('@/lib/assistant/after-response', () => ({ afterResponse: (work: Promise<unknown>) => void state.later.push(work) }))
vi.mock('@/lib/meta-capi', async (actual) => ({
  ...(await actual<Record<string, unknown>>()),
  sendMetaEvent: async (input: Record<string, unknown>) => (state.sent.push(input), { sent: true }),
}))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { verifyOtp: async () => (state.confirmed ? { data: { user: state.confirmed }, error: null } : { data: {}, error: { code: 'otp_expired' } }) },
  }),
  createAdminClient: () => ({
    auth: {
      admin: {
        generateLink: async (input: { email: string; options?: { data?: Record<string, unknown> } }) => {
          if (state.existing.has(input.email)) return { data: null, error: { code: 'email_exists' } }
          state.links.push(input.options?.data ?? {})
          return { data: { properties: { hashed_token: 'a'.repeat(40) } }, error: null }
        },
        updateUserById: async (id: string, attrs: Record<string, unknown>) => (state.claims.push({ id, attrs }), { data: {}, error: state.claimError }),
      },
    },
  }),
}))

import { POST as signup } from '@/app/api/auth/signup/route'
import { POST as confirm } from '@/app/api/auth/confirm/route'
import { POST as event } from '@/app/api/marketing/event/route'
import { REGISTRATION_CLAIM_KEY, REGISTRATION_EVENT_KEY, registrationAllowed } from '@/lib/meta-registration'
import { REGISTERED_COOKIE, registeredEventId } from '@/lib/meta-registered'
import { looksLikeRobot } from '@/lib/robots'
import { RATE_LIMITS } from '@/lib/rate-limit-config'

const SRC = join(__dirname, '..')
const read = (file: string) => readFileSync(join(SRC, file), 'utf8')
const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
const EVENT_ID = '0123456789abcdef0123456789abcdef'

beforeEach(() => {
  state.sent = []
  state.links = []
  state.existing = new Set()
  state.claims = []
  state.claimError = null
  state.later = []
  state.confirmed = null
  state.limitAllowed = true
})
afterEach(() => vi.unstubAllEnvs())

// -------------------------------------------------------------------------------------------------
describe('T-239: CompleteRegistration is refused by /api/marketing/event', () => {
  it('400 and nothing sent, however it is asked', async () => {
    const asked: Array<Record<string, string>> = [{}, { origin: 'https://qolumns.com', 'user-agent': PHONE }]
    for (const headers of asked) {
      const response = await event(new Request('https://qolumns.com/api/marketing/event', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ eventName: 'CompleteRegistration', eventId: EVENT_ID, email: 'owner@example.com' }) }))
      expect(response.status).toBe(400)
    }
    expect(state.sent).toEqual([])
    // and the sign-up page sends none, by the pixel or the route
    const page = read('app/(signup)/signup/page.tsx')
    expect(page).not.toMatch(/'CompleteRegistration'|\/api\/marketing\/event|trackMeta\(/)
  })
})

// -------------------------------------------------------------------------------------------------
describe('T-239: sign-up', () => {
  const signUp = async (email: string, headers: Record<string, string> = {}) => {
    const response = await signup(new Request('https://qolumns.com/api/auth/signup', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ email, password: 'a-long-password', businessName: 'Harbor Lane Painting' }) }))
    return { status: response.status, text: await response.text(), headers: [...response.headers.keys()].sort() }
  }

  it('a new address: an event id in its metadata, nothing sent to Meta; an existing one: nothing stored, nothing sent, the same answer byte for byte', async () => {
    const fresh = await signUp('new@example.com')
    expect(state.links).toHaveLength(1)
    expect(state.links[0]![REGISTRATION_EVENT_KEY]).toMatch(/^[a-f0-9]{32}$/)
    state.existing.add('taken@example.com')
    const taken = await signUp('taken@example.com')
    expect(state.links).toHaveLength(1)
    expect(taken).toEqual(fresh)
    expect(fresh).toMatchObject({ status: 200, text: '{"ok":true}' })
    expect(state.sent).toEqual([])
    expect(state.later).toEqual([])
  })

  it('every sign-up gets its own id; under Global Privacy Control none is kept', async () => {
    await signUp('one@example.com')
    await signUp('two@example.com')
    expect(state.links[0]![REGISTRATION_EVENT_KEY]).not.toBe(state.links[1]![REGISTRATION_EVENT_KEY])
    await signUp('three@example.com', { 'sec-gpc': '1' })
    expect(state.links[2]).not.toHaveProperty(REGISTRATION_EVENT_KEY)
  })
})

// -------------------------------------------------------------------------------------------------
describe('T-239: the first confirmation of a new account', () => {
  const user = (metadata: Record<string, unknown> = {}, app: Record<string, unknown> = { provider: 'email' }) => ({
    id: 'usr_1',
    email: 'Owner@Example.com',
    user_metadata: { business_name: 'Harbor Lane', [REGISTRATION_EVENT_KEY]: EVENT_ID, country: 'US', ...metadata },
    app_metadata: app,
  })
  const press = async (headers: Record<string, string> = {}) => {
    const form = new URLSearchParams({ type: 'signup', token_hash: 'b'.repeat(40) })
    const response = await confirm(new Request('https://qolumns.com/api/auth/confirm', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': PHONE, cookie: '_fbp=fb.1.1700000000.111; _fbc=fb.1.1700000000.abc', ...headers }, body: form }))
    await Promise.all(state.later)
    return { status: response.status, location: response.headers.get('location'), cookie: response.headers.get('set-cookie') ?? '' }
  }

  it('ONE server CompleteRegistration with the stored id, the email (hashed by the sender), fbp/fbc, address and browser; claimed first', async () => {
    vi.stubEnv('NEXT_PUBLIC_META_PIXEL_ID', '239000000000001')
    state.confirmed = user()
    const answer = await press()
    expect(answer.status).toBe(303)
    expect(new URL(answer.location!).pathname).toBe('/app')
    expect(state.claims).toEqual([{ id: 'usr_1', attrs: { app_metadata: { [REGISTRATION_CLAIM_KEY]: { at: expect.any(String), allowed: true } } } }])
    expect(state.sent).toEqual([
      expect.objectContaining({ eventName: 'CompleteRegistration', eventId: EVENT_ID, email: 'Owner@Example.com', clientIp: '203.0.113.9', userAgent: PHONE, fbp: 'fb.1.1700000000.111', fbc: 'fb.1.1700000000.abc' }),
    ])
    // the browser half: the same id, for 10 minutes, readable by the dashboard's script
    expect(answer.cookie).toContain(`${REGISTERED_COOKIE}=${EVENT_ID}`)
    expect(answer.cookie).toMatch(/Max-Age=600/)
    expect(answer.cookie).not.toMatch(/HttpOnly/i)
  })

  it('a second confirmation (already claimed), a used link, or an account with no id: nothing sent, no cookie', async () => {
    state.confirmed = user({}, { provider: 'email', [REGISTRATION_CLAIM_KEY]: { at: '2026-12-08T10:00:00Z', allowed: true } })
    expect((await press()).cookie).not.toContain(REGISTERED_COOKIE)
    state.confirmed = null
    expect((await press()).cookie).not.toContain(REGISTERED_COOKIE)
    state.confirmed = user({ [REGISTRATION_EVENT_KEY]: undefined })
    expect((await press()).cookie).not.toContain(REGISTERED_COOKIE)
    expect(state.sent).toEqual([])
    expect(state.claims).toEqual([])
  })

  it('a claim that fails sends nothing to Meta (never twice); claim and send happen after the answer', async () => {
    state.claimError = { code: 'unexpected_failure' }
    state.confirmed = user()
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await press()
    expect(error).toHaveBeenCalledWith('[Meta] Sign-up not claimed (unexpected_failure)')
    error.mockRestore()
    expect(state.claims).toHaveLength(1)
    expect(state.sent).toEqual([])
    // nothing of it is awaited by the route: the claim and the send are handed to afterResponse
    expect(read('app/api/auth/confirm/route.ts')).toContain('const eventId = reportRegistration(request, data.user)')
    expect(read('lib/meta-registration.ts')).not.toMatch(/export async function reportRegistration/)
  })

  it('consent as before: GPC anywhere; the UK, the EU/EEA or Switzerland (business or visitor) only with "accepted"; claimed even when held back', async () => {
    vi.stubEnv('NEXT_PUBLIC_META_PIXEL_ID', '239000000000001')
    const held: Array<[Record<string, unknown>, Record<string, string>]> = [
      [{}, { 'sec-gpc': '1' }],
      [{ country: 'GB' }, {}],
      [{ country: 'GB', signup_marketing_consent: 'rejected' }, {}],
      [{ country: 'US' }, { 'x-vercel-ip-country': 'DE' }],
    ]
    for (const [metadata, headers] of held) {
      state.confirmed = user(metadata)
      expect((await press(headers)).cookie, JSON.stringify(metadata)).not.toContain(REGISTERED_COOKIE)
    }
    expect(state.sent).toEqual([])
    expect(state.claims.map((c) => (c.attrs.app_metadata as Record<string, { allowed: boolean }>)[REGISTRATION_CLAIM_KEY]!.allowed)).toEqual([false, false, false, false])
    state.confirmed = user({ country: 'GB', signup_marketing_consent: 'accepted' })
    await press({ 'x-vercel-ip-country': 'GB', cookie: 'q_ask=1; q_consent=accepted' })
    expect(state.sent).toHaveLength(1)
    expect(registrationAllowed({ gpc: false, consent: null, visitorCountry: 'US', businessCountry: 'US' })).toBe(true)
  })

  it('the cookie only where this browser may run the pixel (its id set, no GPC, the choice allows it)', async () => {
    state.confirmed = user()
    expect((await press()).cookie).not.toContain(REGISTERED_COOKIE)
    expect(state.sent).toHaveLength(1)
    vi.stubEnv('NEXT_PUBLIC_META_PIXEL_ID', '239000000000001')
    state.confirmed = user({ country: 'GB', signup_marketing_consent: 'accepted' })
    // asked here, and this browser rejected: the server event goes (the stored choice), the browser half does not
    expect((await press({ cookie: 'q_ask=1; q_consent=rejected' })).cookie).not.toContain(REGISTERED_COOKIE)
    expect(state.sent).toHaveLength(2)
  })

  it('the dashboard fires the pixel half once: reads the cookie, deletes it first, no automatic events, no PageView', () => {
    const component = read('components/marketing/MetaRegistered.tsx')
    expect(component.indexOf(`document.cookie = \`\${REGISTERED_COOKIE}=; Path=/; Max-Age=0\``)).toBeLessThan(component.indexOf('pixelEvent(PIXEL_ID, eventId)'))
    expect(component).toContain("fbq('set', 'autoConfig', false, pixelId)")
    expect(component).toContain("fbq('track', 'CompleteRegistration', {}, { eventID: eventId })")
    expect(component).not.toMatch(/'PageView'/)
    expect(read('app/(dashboard)/layout.tsx')).toContain('<MetaRegistered />')
    expect(registeredEventId(`a=1; ${REGISTERED_COOKIE}=${EVENT_ID}`)).toBe(EVENT_ID)
    expect(registeredEventId(`${REGISTERED_COOKIE}=<script>`)).toBeNull()
  })
})

// -------------------------------------------------------------------------------------------------
describe('T-239: StartSignup', () => {
  const start = (headers: Record<string, string> = {}, base: Record<string, string> = { origin: 'https://qolumns.com', 'user-agent': PHONE }) =>
    event(new Request('https://qolumns.com/api/marketing/event', { method: 'POST', headers: { 'content-type': 'application/json', ...base, ...headers }, body: JSON.stringify({ eventName: 'StartSignup', eventId: 'a1b2c3d4e5f6a7b8' }) }))
  const answer = async (response: Response) => ({ status: response.status, json: await response.json(), cookie: response.headers.get('set-cookie') ?? '' })

  it('one per visitor per 30 minutes: the cookie the first sets, and the per-address limit', async () => {
    const first = await answer(await start())
    expect(first.json).toEqual({ ok: true, sent: true })
    expect(first.cookie).toMatch(/q_started=1/)
    expect(first.cookie).toMatch(/Max-Age=1800/)
    expect((await answer(await start({ cookie: 'q_started=1' }))).json).toEqual({ ok: true, sent: false })
    state.limitAllowed = false
    expect((await answer(await start())).json).toEqual({ ok: true, sent: false })
    expect(state.sent).toHaveLength(1)
    expect(RATE_LIMITS.start_signup).toEqual([{ seconds: 1800, perIp: 1, perKey: 1_000_000 }])
    // the browser half reads the same cookie before it sends anything
    expect(read('components/marketing/SignupSignals.tsx')).toContain('startSignupPending(document.cookie)')
  })

  it('robots, no user agent, and other sites: 200 { sent: false }, nothing sent', async () => {
    const dropped = [
      await start({ 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)' }),
      await start({ 'user-agent': 'meta-externalads/1.1' }),
      await start({ 'user-agent': 'meta-externalagent/1.1' }),
      await start({ 'user-agent': 'Mozilla/5.0 HeadlessChrome/120.0' }),
      await start({ 'user-agent': 'curl/8.4.0' }),
      await start({ 'user-agent': 'python-requests/2.31' }),
      await start({}, { origin: 'https://qolumns.com' }),
      await start({ origin: 'https://elsewhere.example' }),
      await start({}, { 'user-agent': PHONE }),
      await start({}, { 'user-agent': PHONE, referer: 'https://elsewhere.example/page' }),
    ]
    for (const response of dropped) expect(await answer(response)).toMatchObject({ status: 200, json: { ok: true, sent: false } })
    expect(state.sent).toEqual([])
    // the Referer stands in for a missing Origin
    expect((await answer(await start({}, { 'user-agent': PHONE, referer: 'https://qolumns.com/pricing' }))).json).toEqual({ ok: true, sent: true })
    for (const ua of ['wget/1.21', 'Wget/1.21', 'facebookexternalhit/1.1', '', 'Mozilla/5.0 (compatible; bingbot/2.0)']) expect(looksLikeRobot(ua), ua).toBe(true)
    expect(looksLikeRobot(PHONE)).toBe(false)
  })
})
