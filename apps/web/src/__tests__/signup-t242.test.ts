/**
 * T-242: the sign-up page continues the story (phone first).
 *
 *   - the offer line over the fields comes from FREE_ALLOWANCE for the market a business made now would be in
 *   - signup_form_focus is on the allow-list, has no properties, and is sent once per page load
 *   - the sign-up frame draws the line, Home's phone picture (in the visitor's currency) and the next-step line
 *   - log-in, forgot and reset pages render without any of them, and their frame is untouched
 *
 * The 390 × 664 rule (Business name field and "Create account" button on the first screen) is verify-t242's.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FREE_ALLOWANCE, LEGACY_GB_ALLOWANCE_BEFORE } from '@qolumns/shared'
import { freeQuotesWords, signupMarket, signupOfferLine, signupOfferLines } from '@/lib/signup-offer'
import { SIGNUP_FIELD_IDS, SIGNUP_NEXT_STEP, firstFieldFocus } from '@/lib/signup-focus'
import { requestCountry, signupPlace } from '@/lib/signup-country'
import { SITE_EVENTS, pageViewOnly, siteEvent } from '@/lib/page-views'
import { PHONE_HERO } from '@/lib/marketing/home-copy'

const requestHeaders = vi.hoisted(() => ({ value: new Headers() }))
vi.mock('next/headers', () => ({ headers: () => requestHeaders.value, cookies: () => ({ get: () => undefined, toString: () => '' }) }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/signup',
}))

const SRC = join(__dirname, '..')
const read = (rel: string) => readFileSync(join(SRC, rel), 'utf8')
const BEFORE_T226 = new Date(Date.parse(LEGACY_GB_ALLOWANCE_BEFORE) - 60_000)

afterEach(() => {
  requestHeaders.value = new Headers()
})

describe('the offer line comes from FREE_ALLOWANCE', () => {
  it('US: "10 free quotes", in total, from the allowance', () => {
    expect(FREE_ALLOWANCE.US).toEqual({ quotes: 10, per: 'total' })
    expect(signupOfferLine('US')).toBe('10 free quotes · No card needed · No contract')
    expect(signupOfferLine('US')).toBe(`${freeQuotesWords(FREE_ALLOWANCE.US!)} · No card needed · No contract`)
    // any other country is the US market (the sign-up trigger's rule), and so is no country at all
    for (const c of ['CA', 'IE', 'AU', null, undefined]) expect(signupOfferLine(c)).toBe(signupOfferLine('US'))
  })

  it('UK: the GB allowance in its own words ("50 free quotes a month") for a GB business it applies to', () => {
    expect(FREE_ALLOWANCE.GB).toEqual({ quotes: 50, per: 'month' })
    expect(freeQuotesWords(FREE_ALLOWANCE.GB!)).toBe('50 free quotes a month')
    expect(signupOfferLine('GB', BEFORE_T226)).toBe('50 free quotes a month · No card needed · No contract')
  })

  it('UK today: a business made now gets the one free offer (T-226, allowanceRegion), so the line says that, never 50 a month', () => {
    expect(signupMarket('GB')).toBe('GB')
    expect(signupMarket('gb')).toBe('GB')
    expect(signupOfferLine('GB')).toBe('10 free quotes · No card needed · No contract')
    expect(signupOfferLines()).toEqual({ GB: signupOfferLine('GB'), US: signupOfferLine('US') })
  })

  it('no number is typed in the page, its frame or the line’s code; no set-up time is claimed', () => {
    for (const f of ['app/(signup)/signup/page.tsx', 'app/(signup)/layout.tsx', 'lib/signup-offer.ts', 'lib/signup-focus.ts', 'components/auth/SignupPlace.tsx']) {
      const code = read(f).replace(/^\s*(\/\/|\*|\/\*).*$/gm, '')
      expect(code, f).not.toMatch(/\d+\s+free quotes/)
      expect(code, f).not.toMatch(/\bminutes?\b|\bseconds?\b/i)
    }
    expect(SIGNUP_NEXT_STEP).toBe('Next: add your services and prices, then share your quote link.')
  })

  it('the country is decided as the sign-up route decides it: the request, then q_cc, then (in the browser) the time zone, then US', () => {
    expect(requestCountry({ countryHeader: 'GB', cookieText: 'q_cc=US' })).toBe('GB')
    expect(requestCountry({ countryHeader: 'XX', cookieText: 'a=1; q_cc=GB' })).toBe('GB')
    expect(requestCountry({ countryHeader: null, cookieText: '' })).toBeNull()
    expect(signupPlace({ countryHeader: null, cookieText: 'q_cc=GB', timeZone: 'America/New_York' }).country).toBe('GB')
    const place = read('components/auth/SignupPlace.tsx')
    expect(place).toContain('regionForTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone)')
    expect(place).toContain("setMarket(zoneMarket() ?? 'US')")
    // the form's script brings in no plan data: the frame sends the finished lines
    expect(place).not.toMatch(/from '@qolumns\/shared'/)
    expect(read('app/(signup)/signup/page.tsx')).not.toMatch(/FREE_ALLOWANCE|signup-offer'/)
  })
})

describe('signup_form_focus', () => {
  it('passes the allow-list with no properties; a property is removed; unknown names still drop', () => {
    expect(SITE_EVENTS.signup_form_focus).toEqual({})
    expect(siteEvent('signup_form_focus', {})).toEqual({ name: 'signup_form_focus', data: {} })
    expect(siteEvent('signup_form_focus', undefined)).toEqual({ name: 'signup_form_focus', data: {} })
    expect(siteEvent('signup_form_focus', { email: 'someone@example.com', field: 'email' })).toEqual({ name: 'signup_form_focus', data: {} })
    const event = { type: 'event', url: 'https://example.test/signup?utm_source=meta&email=a%40b.c', payload: { name: 'signup_form_focus', data: { email: 'a@b.c' } } }
    expect(pageViewOnly(event)).toEqual({ type: 'event', url: 'https://example.test/signup?utm_source=meta', payload: { name: 'signup_form_focus', data: {} } })
    for (const name of ['signup_form_blur', 'signup_focus', 'signup_email', 'form_focus', 'toString']) expect(siteEvent(name, {}), name).toBeNull()
  })

  it('is sent once per page load: the first focus on one of the three fields, never on the honeypot or the button', () => {
    const send = vi.fn()
    const onFocus = firstFieldFocus(send)
    expect(onFocus({ id: '' })).toBe(false) // the honeypot has no id
    expect(onFocus(null)).toBe(false)
    expect(onFocus({ id: 'some-button' })).toBe(false)
    expect(send).not.toHaveBeenCalled()
    expect(onFocus({ id: 'email' })).toBe(true)
    for (const id of SIGNUP_FIELD_IDS) expect(onFocus({ id })).toBe(false)
    expect(send).toHaveBeenCalledTimes(1)
    // a new page load is a new one
    const again = vi.fn()
    firstFieldFocus(again)({ id: 'businessName' })
    expect(again).toHaveBeenCalledTimes(1)
  })

  it('the page holds one for the whole page load and sends the listed event', () => {
    const page = read('app/(signup)/signup/page.tsx')
    expect(page).toContain("useRef(firstFieldFocus(() => trackSiteEvent('signup_form_focus', {}))).current")
    expect(page).toContain('onFocus={(e) => onFirstFocus(e.target)}')
    for (const id of SIGNUP_FIELD_IDS) expect(page).toContain(`id="${id}"`)
  })
})

async function signupPage(country: string | null): Promise<string> {
  requestHeaders.value = new Headers(country ? { 'x-vercel-ip-country': country } : {})
  const { default: Frame } = await import('@/app/(signup)/layout')
  const { default: Page } = await import('@/app/(signup)/signup/page')
  return renderToStaticMarkup(Frame({ children: createElement(Page) }) as ReactElement)
}

describe('the sign-up page draws the line, the picture and the next step', () => {
  it('US view: the line over the fields, the picture in dollars beside/below the card, the next step under the button', async () => {
    const html = await signupPage('US')
    expect(html).toContain('data-testid="signup-offer"')
    expect(html.replace(/<[^>]+>/g, '')).toContain('10 free quotes · No card needed · No contract')
    expect(html.indexOf('data-testid="signup-offer"')).toBeLessThan(html.indexOf('id="businessName"'))
    expect(html).toContain(`data-testid="signup-next">${SIGNUP_NEXT_STEP}</p>`)
    expect(html.indexOf('Create account')).toBeLessThan(html.indexOf('data-testid="signup-next"'))
    expect(html).toContain('data-testid="signup-picture"')
    expect(html).toContain('data-testid="phone-hero-visual"')
    expect(html).toContain('$1,200.00')
    expect(html).toContain(PHONE_HERO.subline)
    // nothing moves: the card has no fade-in (it held the largest paint back), the photo under the fold is lazy
    expect(html).not.toContain('animate-fade-in-up')
    expect(html).toMatch(/<img[^>]*loading="lazy"[^>]*data-testid="phone-hero-photo"/)
    // the picture is outside the card, after it: the form comes first on a phone
    expect(html.indexOf('data-testid="signup-picture"')).toBeGreaterThan(html.indexOf('data-testid="login-link"'))
  })

  it('UK view: pounds in the picture, as Home’s UK twin; the line a new UK business’s offer', async () => {
    const html = await signupPage('GB')
    expect(html).toContain('£960.00')
    expect(html).not.toContain('$1,200.00')
    expect(html.replace(/<[^>]+>/g, '')).toContain(signupOfferLine('GB'))
  })

  it('the form is unchanged: three fields, the honeypot, the human check and the masked form', async () => {
    const html = await signupPage('US')
    for (const id of SIGNUP_FIELD_IDS) expect(html).toContain(`id="${id}"`)
    expect(html).toContain('name="website"')
    expect(html).toContain('data-clarity-mask="true"')
    expect((html.match(/<input /g) ?? []).length).toBe(4)
  })
})

describe('log-in, forgot and reset pages stay as they are', () => {
  const MARKS = ['signup-offer', 'signup-next', 'signup-picture', 'phone-hero-visual', 'free quotes', SIGNUP_NEXT_STEP, PHONE_HERO.subline]

  it('render without the new line, picture or next-step line', async () => {
    const { default: AuthLayout } = await import('@/app/(auth)/layout')
    const pages = { login: await import('@/app/(auth)/login/page'), 'forgot-password': await import('@/app/(auth)/forgot-password/page'), 'reset-password': await import('@/app/(auth)/reset-password/page') }
    for (const [path, { default: Page }] of Object.entries(pages)) {
      const html = renderToStaticMarkup(AuthLayout({ children: createElement(Page) }) as ReactElement)
      expect(html, path).toContain('data-testid="auth-line"')
      for (const mark of MARKS) expect(html, `${path}: ${mark}`).not.toContain(mark)
    }
  })

  it('no file of theirs, nor their frame, names any of it', () => {
    const files: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name)
        if (statSync(p).isDirectory()) walk(p)
        else if (/\.tsx?$/.test(name)) files.push(p)
      }
    }
    walk(join(SRC, 'app/(auth)'))
    expect(files.length).toBeGreaterThanOrEqual(4)
    expect(existsSync(join(SRC, 'app/(auth)/signup'))).toBe(false)
    for (const f of files) {
      const code = readFileSync(f, 'utf8')
      for (const name of ['PhoneHeroVisual', 'SignupPlace', 'signup-offer', 'signup-focus', 'signup-picture', 'signup_form_focus']) expect(code, `${f}: ${name}`).not.toContain(name)
    }
  })
})
