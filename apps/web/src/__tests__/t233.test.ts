/**
 * T-233: Affonso, the affiliate programme's tracking (lib/affonso.ts): the click id for Stripe, when the sign-up is
 * told, the pixel's attributes, the guarded sign-up call, the Checkout metadata, the banner's words, and where the
 * pixel is (and is not) rendered.
 */
import { readFileSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AFFILIATE_PROGRAM } from '@qolumns/shared'
import { AFFONSO_REFERRAL_COOKIE, AFFONSO_SCRIPT, affonsoAttributes, affonsoReferral, affonsoSignup, joinedAllowed, joinedPending } from '@/lib/affonso'
import { checkoutMetadata, checkoutSessionParams } from '@/lib/stripe'
import { bannerText } from '@/components/marketing/CookieBanner'

const ROOT = join(__dirname, '../../../..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')

describe('the click id for Stripe, read from the request', () => {
  it('is the affonso_referral cookie, decoded; empty when there is none', () => {
    expect(AFFONSO_REFERRAL_COOKIE).toBe('affonso_referral')
    expect(affonsoReferral('a=1; affonso_referral=cmx_click_42; b=2', false)).toBe('cmx_click_42')
    expect(affonsoReferral('affonso_referral=ab%2Dcd', false)).toBe('ab-cd')
    expect(affonsoReferral('a=1', false)).toBe('')
    expect(affonsoReferral('', false)).toBe('')
    expect(affonsoReferral(null, false)).toBe('')
    expect(affonsoReferral('affonso_referral=', false)).toBe('')
  })
  it('follows the cookie choice and Global Privacy Control', () => {
    expect(affonsoReferral('affonso_referral=x1', true)).toBe('')
    expect(affonsoReferral('q_ask=1; affonso_referral=x1', false)).toBe('')
    expect(affonsoReferral('q_ask=1; affonso_referral=x1; q_consent=rejected', false)).toBe('')
    expect(affonsoReferral('q_ask=1; affonso_referral=x1; q_consent=accepted', false)).toBe('x1')
  })
  it('a value that is not a plain short id is not sent', () => {
    expect(affonsoReferral(`affonso_referral=${'a'.repeat(201)}`, false)).toBe('')
    expect(affonsoReferral('affonso_referral=a%20b', false)).toBe('')
    expect(affonsoReferral('affonso_referral=%E0%A4%A', false)).toBe('')
  })
})

describe('the sign-up is told once, only for a partner’s visitor', () => {
  it('the confirm step asks for it only with a click id and tracking allowed', () => {
    expect(joinedAllowed('affonso_referral=x1', false)).toBe(true)
    expect(joinedAllowed('', false)).toBe(false)
    expect(joinedAllowed('affonso_referral=x1', true)).toBe(false)
    expect(joinedAllowed('q_ask=1; affonso_referral=x1', false)).toBe(false)
    expect(joinedPending('a=1; q_joined=1')).toBe(true)
    expect(joinedPending('q_joined=')).toBe(false)
  })
  it('the confirm route sets q_joined for a sign-up only; the dashboard renders the reporter', () => {
    const confirm = read('apps/web/src/app/api/auth/confirm/route.ts')
    expect(confirm).toContain("if (kind === 'signup' && AFFONSO_ID && joinedAllowed(request.headers.get('cookie') ?? '', request.headers.get('sec-gpc') === '1'))")
    expect(read('apps/web/src/app/(dashboard)/layout.tsx')).toContain('<AffonsoJoined />')
    const joined = read('apps/web/src/components/marketing/AffonsoJoined.tsx')
    // the cookie goes first, so a failure never sends it twice
    expect(joined.indexOf('Max-Age=0')).toBeLessThan(joined.indexOf("fetch('/api/tenant/joined')"))
    expect(joined).toContain('loadAffonso(id, () => affonsoSignup(who))')
  })
})

describe('the pixel', () => {
  it('Affonso’s address and attributes; the cookie lasts as long as the Affiliate Terms say', () => {
    expect(AFFONSO_SCRIPT).toBe('https://cdn.affonso.io/js/pixel.min.js')
    expect(AFFILIATE_PROGRAM.cookieDays).toBe(90)
    expect(affonsoAttributes('cmxc_test')).toEqual({ 'data-affonso': 'cmxc_test', 'data-cookie_duration': '90' })
    const lib = read('apps/web/src/lib/affonso.ts')
    expect(lib).toContain('tag.async = true')
    expect(lib).toContain('tag.defer = true')
  })
  it('is on the marketing pages and the sign-up page; the dashboard has only the sign-up reporter; nowhere else', () => {
    const files = execFileSync('git', ['grep', '--untracked', '-l', '-E', "from '(\\./|@/components/marketing/)Affonso(Joined)?'", '--', 'apps/web/src', ':!*__tests__*'], { cwd: ROOT, encoding: 'utf8' })
      .trim()
      .split('\n')
      .sort()
    expect(files).toEqual(['apps/web/src/app/(dashboard)/layout.tsx', 'apps/web/src/app/(signup)/signup/page.tsx', 'apps/web/src/components/marketing/SiteNav.tsx'])
    // no page a business's customer sees ever renders SiteNav
    const nav = spawnSync('git', ['grep', '--untracked', '-l', '<SiteNav', '--', 'apps/web/src/app/quote', 'apps/web/src/app/q', 'apps/web/src/app/embed', 'apps/web/src/app/visit', 'apps/web/src/app/approve'], { cwd: ROOT, encoding: 'utf8' })
    expect(nav.status).toBe(1) // git grep: nothing found
    expect(nav.stdout.trim()).toBe('')
  })
})

describe('the sign-up call never throws and never runs without the script', () => {
  const w = globalThis as unknown as { window?: { Affonso?: { signup?: (input: unknown) => void } } }
  afterEach(() => {
    delete w.window
  })
  it('without the script: nothing', () => {
    expect(affonsoSignup({ email: 'sam@harlow-test.co.uk', uid: 'tnt_1', name: 'Harlow' })).toBe(false)
    w.window = {}
    expect(affonsoSignup({ email: 'sam@harlow-test.co.uk', uid: 'tnt_1', name: 'Harlow' })).toBe(false)
  })
  it('with it: email, externalUserId = the business id, name', () => {
    const signup = vi.fn()
    w.window = { Affonso: { signup } }
    expect(affonsoSignup({ email: 'sam@harlow-test.co.uk', uid: 'tnt_1', name: 'Harlow Painting' })).toBe(true)
    expect(signup).toHaveBeenCalledWith({ email: 'sam@harlow-test.co.uk', externalUserId: 'tnt_1', name: 'Harlow Painting' })
    affonsoSignup({ email: null, uid: 'tnt_2', name: null })
    expect(signup).toHaveBeenLastCalledWith({ externalUserId: 'tnt_2' })
  })
  it('a script that throws does not reach the dashboard', () => {
    w.window = { Affonso: { signup: () => { throw new Error('down') } } }
    expect(affonsoSignup({ email: 'sam@harlow-test.co.uk', uid: 'tnt_1', name: null })).toBe(false)
  })
})

describe('Checkout carries the click id (the only path that creates a subscription)', () => {
  const base = { priceId: 'price_pro_m', tenantId: 'tnt_a', successUrl: 'https://x.test/ok', cancelUrl: 'https://x.test/no' }
  it('on the session and on the subscription, with the business id as userId', () => {
    const params = checkoutSessionParams({ ...base, affonsoReferral: 'cmx_click_42' })
    const expected = { tenant_id: 'tnt_a', affonso_referral: 'cmx_click_42', userId: 'tnt_a' }
    expect(params.metadata).toEqual(expected)
    expect(params.subscription_data?.metadata).toEqual(expected)
    expect(checkoutMetadata({ tenantId: 'tnt_b' })).toEqual({ tenant_id: 'tnt_b', affonso_referral: '', userId: 'tnt_b' })
  })
  it('a returning business (its stored customer) carries it too', () => {
    const params = checkoutSessionParams({ ...base, customerId: 'cus_9', affonsoReferral: 'cmx_click_42' })
    expect(params.customer).toBe('cus_9')
    expect(params.metadata?.affonso_referral).toBe('cmx_click_42')
  })
  it('the route reads the cookie from the request; nothing else creates a subscription', () => {
    expect(read('apps/web/src/app/api/billing/checkout/route.ts')).toContain("affonsoReferral: affonsoReferral(request.headers.get('cookie'), request.headers.get('sec-gpc') === '1'),")
    const creates = execFileSync('git', ['grep', '--untracked', '-l', '-E', 'subscriptions\\.create|checkout\\.sessions\\.create', '--', 'apps', 'packages', ':!*__tests__*', ':!*.test.ts', ':!apps/web/scripts', ':!scripts'], { cwd: ROOT, encoding: 'utf8' }).trim()
    expect(creates).toBe('apps/web/src/lib/stripe.ts')
  })
})

describe('the banner names what is on', () => {
  it('Meta, Affonso, or both', () => {
    expect(bannerText(true, false)).toMatch(/Meta advertising cookie/)
    expect(bannerText(false, true)).toMatch(/partner programme \(Affonso\)/)
    expect(bannerText(true, true)).toMatch(/Meta and from our partner programme \(Affonso\)/)
  })
})
