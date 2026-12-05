/**
 * T-226, the helper "pages": F (brand green by default, a surcharge named from its question, one money format,
 * a larger logo), G (Meta pixel consent for the UK, the EU/EEA and Switzerland), B4 (£ for UK visitors on
 * Home and Pricing, in the first paint), H2 (the error screen out of every page's first load) and H3 (the
 * templates' grid on /trades has no short last row). Fixture names are made up.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import {
  BUSINESS_LOGO_EMAIL_HEIGHT,
  BUSINESS_LOGO_EMAIL_MAX_WIDTH,
  DEFAULT_PRIMARY_COLOR,
  LEGACY_DEFAULT_PRIMARY_COLOR,
  answerNamedLineLabel,
  brandColorOrDefault,
  brandColourForEmail,
  chosenBrandColor,
  localMoneyInLabel,
  logoEmailSize,
  splitLabelMath,
} from '@qolumns/shared'
import { sitePlans as sitePlansForTest } from '@/lib/marketing/plan-claims'
import { hasCustomBranding } from '@/lib/setup-checklist'
import {
  CONSENT_ASK_COOKIE,
  CONSENT_COOKIE,
  cleanMarketingConsent,
  consentAllowsMarketing,
  mustAskConsent,
  readConsent,
  signupMarketingConsent,
} from '@/lib/cookie-consent'
import { metaConsentAllows } from '@/lib/meta-capi'
import { PLAN_PRICE_PAGES, planPricesRewrite, withVisitorCookies } from '@/middleware'
import { VISITOR_COUNTRY_COOKIE } from '@/lib/visitor-country'
import { costAnswer, pricingAnswers } from '@/lib/marketing/answers'
import { BILLING_NOTES, billingNotes } from '@/lib/marketing/pricing-copy'
import { pagePlanCurrency, perPeriod, planMoney, planSmallPrint } from '@/lib/marketing/plan-currency'
import { TEMPLATE_CARDS } from '@/lib/marketing/who-its-for'

const WEB = join(__dirname, '..')
const read = (path: string) => readFileSync(join(WEB, path), 'utf8')
/** the code without comments */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

// ===========================================================================
describe('F1: the brand green by default; a colour the business chose still wins', () => {
  it('the default is juniper, and the old blue default reads as "none chosen"', () => {
    expect(DEFAULT_PRIMARY_COLOR).toBe('#205E56')
    expect(LEGACY_DEFAULT_PRIMARY_COLOR).toBe('#2563eb')
    for (const none of ['#2563eb', '#2563EB', null, undefined, '', 'blue', '#fff', ' #1E3A5F', 42]) {
      expect(chosenBrandColor(none), String(none)).toBeNull()
      expect(brandColorOrDefault(none), String(none)).toBe('#205E56')
      expect(brandColourForEmail(none as string | null | undefined), String(none)).toBe('#205E56')
    }
    for (const own of ['#1E3A5F', '#a23b2e', '#205E56']) {
      expect(chosenBrandColor(own)).toBe(own)
      expect(brandColorOrDefault(own)).toBe(own)
      expect(brandColourForEmail(own)).toBe(own)
    }
  })

  it('neither default counts as branding the business set; any other colour does', () => {
    expect(hasCustomBranding({ primaryColor: '#2563eb' })).toBe(false)
    expect(hasCustomBranding({ primaryColor: '#205E56' })).toBe(false)
    expect(hasCustomBranding({ primaryColor: '#1E3A5F' })).toBe(true)
  })

  it('the quote page, the form, the PDF and the emails take the colour through the one reader', () => {
    expect(read('lib/quote-view.ts')).toContain('primaryColor: chosenBrandColor(brandingJson.primaryColor) ?? undefined')
    expect(read('lib/widget-config.ts')).toContain('primaryColor: chosenBrandColor(brandingJson.primaryColor),')
    expect(read('lib/pdf-template.ts')).toContain('return brandColorOrDefault(value)')
    // no blue default typed anywhere in the web app's code any more
    for (const file of ['lib/pdf-template.ts', 'lib/quote-pdf.ts', 'lib/quote-feedback.ts', 'app/api/quotes/[quoteId]/route.ts', 'app/api/quotes/[quoteId]/resend/route.ts']) {
      expect(code(read(file)), file).not.toMatch(/#2563eb/i)
    }
  })
})

// ===========================================================================
describe('F2: a line stored as "<answer> <word> (+N%)" is named from its question', () => {
  const answers = [
    { fieldId: '_project_description', value: 'Two rooms, please.' },
    { fieldId: 'wall_count', value: 7 },
    { fieldId: 'wallpaper_supplied', value: 'please_supply_it' },
  ]

  it('renamed from the question, with the answer as the customer chose it', () => {
    expect(answerNamedLineLabel('Please supply it surcharge (+15%)', answers)).toBe('Wallpaper supplied: Please supply it (+15%)')
    // the form's own question label, when known
    const fields = [{ fieldId: 'wallpaper_supplied', label: 'Who supplies the wallpaper?', options: [{ value: 'please_supply_it', label: 'Please supply it' }] }]
    expect(answerNamedLineLabel('Please supply it surcharge (+15%)', answers, fields)).toBe('Who supplies the wallpaper: Please supply it (+15%)')
    // any added word: the word is recognised by its place, never by what it says
    expect(answerNamedLineLabel('please supply it extra (-10%)', answers)).toBe('Wallpaper supplied: Please supply it (-10%)')
  })

  it('every other label comes back as it is', () => {
    for (const label of [
      'Deep clean (+50%)', // a question's own name (today's engine)
      'Who supplies the wallpaper: Please supply it (+15%)',
      'Weekend visit surcharge', // a step the business named
      'Rooms  $375 × 2 rooms',
      'Two rooms, please. extra (+5%)', // the description is never an answer to match
    ]) {
      expect(answerNamedLineLabel(label, answers), label).toBe(label)
    }
    expect(answerNamedLineLabel('Please supply it surcharge (+15%)', null)).toBe('Please supply it surcharge (+15%)')
    expect(answerNamedLineLabel('Please supply it surcharge (+15%)', [])).toBe('Please supply it surcharge (+15%)')
  })

  it('the quote view renames the lines it shows, in the breakdown and in the sections', () => {
    const view = read('lib/quote-view.ts')
    expect(view).toContain('answerNamedLineLabel(line.label,')
    expect(view).toContain('displaySectionsForCustomer({ ...pricing, breakdown: shownBreakdown }')
  })
})

// ===========================================================================
describe('F3: one money format on the page', () => {
  it('the rate in a line is written like every other amount on the page', () => {
    expect(localMoneyInLabel('Rooms  $250 × 2 rooms', 'USD', 'en-GB')).toBe('Rooms  US$250 × 2 rooms')
    expect(localMoneyInLabel('Rooms  $250 × 2 rooms', 'USD', 'en-US')).toBe('Rooms  $250 × 2 rooms')
    expect(localMoneyInLabel('Distance  £2.1 × 225 miles', 'GBP', 'en-GB')).toBe('Distance  £2.10 × 225 miles')
    expect(localMoneyInLabel('Rooms  CA$250 × 2 rooms', 'CAD', 'en-CA')).toBe('Rooms  $250 × 2 rooms')
    // a label written before T-185 is read too
    expect(localMoneyInLabel('Rooms  $375 x 2(Room)', 'USD', 'en-GB')).toBe('Rooms  US$375 × 2 rooms')
  })

  it('the page still splits a rate that holds a no-break space', () => {
    const label = localMoneyInLabel('Rooms  €250 × 2 rooms', 'EUR', 'de-DE')
    expect(label).toMatch(/^Rooms {2}250\s€ × 2 rooms$/)
    const [name, detail] = splitLabelMath(label)
    expect(name).toBe('Rooms')
    expect(detail).toMatch(/^250\s€ × 2 rooms$/)
  })

  it('text that is not the engine\'s rate is never touched', () => {
    for (const label of ['Deep clean (+50%)', 'Labour', 'Rooms  £250 × 2 rooms', 'Call-out fee  first hour']) {
      expect(localMoneyInLabel(label, 'USD', 'en-GB'), label).toBe(label)
    }
    expect(localMoneyInLabel('Rooms  $250 × 2 rooms', null, 'en-GB')).toBe('Rooms  $250 × 2 rooms')
  })

  it('the quote view and the PDF write it; the page itself is unchanged (nothing new in its bundle)', () => {
    expect(read('lib/quote-view.ts')).toContain('localMoneyInLabel(')
    expect(read('lib/pdf-template.ts').match(/localMoneyInLabel\(lineLabelNow\(item\.label\), pricing\.currency, locale\)/g)?.length).toBe(2)
    expect(read('app/q/[quoteId]/QuotePageClient.tsx')).not.toContain('localMoneyInLabel')
  })
})

// ===========================================================================
describe('F4: a larger logo', () => {
  it('in an email: 80 px tall at most and 320 wide (56 and 240 before), shape kept, never scaled up', () => {
    expect(BUSINESS_LOGO_EMAIL_HEIGHT).toBe(80)
    expect(BUSINESS_LOGO_EMAIL_MAX_WIDTH).toBe(320)
    expect(logoEmailSize({ width: 400, height: 200 })).toEqual({ height: 80, width: 160 })
    expect(logoEmailSize({ width: 40, height: 20 })).toEqual({ height: 20, width: 40 })
  })

  it('on the estimate page: 56 px on a phone and 64 px from 640 px (44 before)', () => {
    const page = read('app/q/[quoteId]/QuotePageClient.tsx')
    expect(page).toContain('className="h-14 w-auto max-w-[10rem] shrink-0 object-contain sm:h-16 sm:max-w-[13rem]" data-testid="business-logo"')
    expect(page).not.toContain('h-11 w-auto max-w-[9rem]')
  })
})

// ===========================================================================
describe('G: the pixel waits for consent from visitors in the UK, the EU/EEA and Switzerland', () => {
  it('the choice and whether to ask are read from two small cookies', () => {
    expect(mustAskConsent(`a=1; ${CONSENT_ASK_COOKIE}=1`)).toBe(true)
    expect(mustAskConsent('')).toBe(false)
    expect(readConsent(`${CONSENT_COOKIE}=accepted`)).toBe('accepted')
    expect(readConsent(`${CONSENT_COOKIE}=rejected; x=y`)).toBe('rejected')
    expect(readConsent(`${CONSENT_COOKIE}=maybe`)).toBeNull()
    expect(cleanMarketingConsent('accepted')).toBe('accepted')
    expect(cleanMarketingConsent('yes')).toBeNull()
  })

  it('not asked: as before; asked: only after "Accept"', () => {
    expect(consentAllowsMarketing(false, null)).toBe(true)
    expect(consentAllowsMarketing(true, null)).toBe(false)
    expect(consentAllowsMarketing(true, 'rejected')).toBe(false)
    expect(consentAllowsMarketing(true, 'accepted')).toBe(true)
  })

  it('the sign-up form sends the choice only for a visitor who was asked', () => {
    expect(signupMarketingConsent(`${CONSENT_ASK_COOKIE}=1; ${CONSENT_COOKIE}=accepted`)).toBe('accepted')
    expect(signupMarketingConsent(`${CONSENT_ASK_COOKIE}=1`)).toBeUndefined()
    expect(signupMarketingConsent(`${CONSENT_COOKIE}=accepted`)).toBeUndefined()
  })

  it('the server sends a UK, EU, EEA or Swiss business only when it accepted; others as before', () => {
    for (const country of ['GB', 'FR', 'DE', 'IE', 'NO', 'IS', 'LI', 'CH']) {
      expect(metaConsentAllows(country, null), country).toBe(false)
      expect(metaConsentAllows(country, 'rejected'), country).toBe(false)
      expect(metaConsentAllows(country, 'accepted'), country).toBe(true)
    }
    for (const country of ['US', 'CA', 'AU', null]) expect(metaConsentAllows(country, null), String(country)).toBe(true)
  })

  it('the middleware hands the country and the "ask" mark to the page, only when Vercel gave a country', () => {
    const cookiesOf = (res: NextResponse) => Object.fromEntries(res.cookies.getAll().map((c) => [c.name, c.value]))
    const gb = withVisitorCookies(new NextRequest('https://site.example/'), NextResponse.next(), 'GB')
    expect(cookiesOf(gb)).toEqual({ [VISITOR_COUNTRY_COOKIE]: 'GB', [CONSENT_ASK_COOKIE]: '1' })
    const us = withVisitorCookies(new NextRequest('https://site.example/'), NextResponse.next(), 'US')
    expect(cookiesOf(us)).toEqual({ [VISITOR_COUNTRY_COOKIE]: 'US' })
    // nothing written when nothing changed, and nothing at all without a country (a local run)
    const same = withVisitorCookies(new NextRequest('https://site.example/', { headers: { cookie: `${VISITOR_COUNTRY_COOKIE}=FR; ${CONSENT_ASK_COOKIE}=1` } }), NextResponse.next(), 'FR')
    expect(same.cookies.getAll()).toEqual([])
    expect(withVisitorCookies(new NextRequest('https://site.example/'), NextResponse.next(), null).cookies.getAll()).toEqual([])
    // a visitor now outside the area loses the mark
    const moved = withVisitorCookies(new NextRequest('https://site.example/', { headers: { cookie: `${VISITOR_COUNTRY_COOKIE}=FR; ${CONSENT_ASK_COOKIE}=1` } }), NextResponse.next(), 'US')
    expect(moved.cookies.get(CONSENT_ASK_COOKIE)?.value).toBe('')
  })

  it('GPC still turns the pixel off everywhere, and the banner is only where a pixel is', () => {
    const pixel = code(read('components/marketing/MetaPixel.tsx'))
    expect(pixel).toContain("navigator.globalPrivacyControl === true) return false")
    expect(pixel).toContain('return consentAllowsMarketing(mustAskConsent(), readConsent())')
    // T-232: the banner is where there is something to ask about: the pixel or Reditus
    expect(pixel).toContain('const banner = ASKS_CONSENT ? <CookieBanner /> : null')
    const banner = read('components/marketing/CookieBanner.tsx')
    // Accept and Reject with equal weight: the same class
    expect(banner).toContain("className={CHOICE} onClick={() => choose('accepted')}")
    expect(banner).toContain("className={CHOICE} onClick={() => choose('rejected')}")
    expect(banner).not.toMatch(/accent|MAIN_CTA/)
    expect(read('components/marketing/SiteFooter.tsx')).toContain('<CookieSettingsLink className={FOOT_LINK} />')
    expect(read('app/privacy/page.tsx')).toContain("id: 'cookies'")
  })

  it('both server-side events ask first', () => {
    expect(read('app/api/marketing/event/route.ts')).toContain('metaConsentAllows(visitorCountry, consent)')
    expect(read('app/api/webhooks/stripe/route.ts')).toContain('if (!(await metaAllowedForTenant(admin, result.tenantId))) return')
  })
})

// ===========================================================================
describe('B4: pounds for UK visitors on Home and Pricing, in the first paint', () => {
  it('the middleware sends a UK visitor to the pounds twin of the two pages, and nobody else', () => {
    expect(PLAN_PRICE_PAGES).toEqual({ '/': '/gb', '/pricing': '/pricing/gb' })
    const to = (path: string, country: string | null, method = 'GET') => planPricesRewrite(new NextRequest(`https://site.example${path}`, { method }), country)
    expect(to('/pricing', 'GB')?.headers.get('x-middleware-rewrite')).toBe('https://site.example/pricing/gb')
    expect(to('/', 'GB')?.headers.get('x-middleware-rewrite')).toBe('https://site.example/gb')
    expect(to('/pricing', 'US')).toBeNull()
    expect(to('/pricing', 'IE')).toBeNull()
    expect(to('/pricing', null)).toBeNull()
    expect(to('/features', 'GB')).toBeNull()
    expect(to('/pricing', 'GB', 'POST')).toBeNull()
  })

  it('each twin says pounds before the page renders, and keeps the page\'s canonical address', () => {
    for (const [file, canonical] of [['app/gb/page.tsx', "pageMetadata('/')"], ['app/pricing/gb/page.tsx', "pageMetadata('/pricing')"]] as const) {
      const twin = code(read(file))
      expect(twin, file).toContain(canonical)
      expect(twin.indexOf("setPagePlanCurrency('GBP')"), file).toBeGreaterThan(0)
      expect(twin.indexOf("setPagePlanCurrency('GBP')"), file).toBeLessThan(twin.indexOf('return <'))
      expect(twin, file).toContain('export const revalidate = 3600')
    }
  })

  it('outside a twin every price is in dollars, as before', () => {
    expect(pagePlanCurrency()).toBe('USD')
    expect(costAnswer(sitePlansForTest())).toMatch(/\$49 a month/)
    expect(costAnswer(sitePlansForTest())).toContain('plus tax')
    expect(billingNotes('USD')).toBe(BILLING_NOTES)
  })

  it('in pounds: £49 and £99, the small print, and no tax or VAT words', () => {
    expect(planMoney(4900, 'GBP')).toBe('£49')
    expect(planMoney(9900, 'USD')).toBe('$99')
    expect(perPeriod('a month', 'GBP', 'plus tax')).toBe('a month')
    expect(perPeriod('a month', 'USD', 'plus tax')).toBe('a month, plus tax')
    expect(planSmallPrint('GBP')).toBe('Prices for UK businesses')
    expect(planSmallPrint('USD')).toBe('Prices in US dollars')
    const cost = costAnswer(sitePlansForTest(), 'GBP')
    expect(cost).toMatch(/£49 a month/)
    expect(cost).toMatch(/£99 a month/)
    expect(cost).not.toMatch(/\$|tax|VAT/)
    expect(pricingAnswers(new Date('2026-12-02T12:00:00Z'), sitePlansForTest(), 'GBP')[0]!.a).toBe(cost)
    const notes = billingNotes('GBP')
    expect(notes.map((n) => n.title)).toContain('Prices for UK businesses')
    expect(JSON.stringify(notes)).not.toMatch(/VAT|tax|dollar/i)
  })

  it('no VAT wording on the marketing pages', () => {
    for (const file of ['lib/marketing/pricing-copy.ts', 'lib/marketing/answers.ts', 'components/marketing/PlanCards.tsx', 'lib/marketing/plan-currency.ts']) {
      expect(code(read(file)), file).not.toMatch(/(incl\.|plus|or) VAT/)
    }
  })

  it('the plan cards read the page\'s currency and print the small print', () => {
    const cards = read('components/marketing/PlanCards.tsx')
    expect(cards).toContain('const currency = pagePlanCurrency()')
    expect(cards).toContain('data-testid="plan-price-note">{planSmallPrint(currency)}</p>')
    expect(cards).not.toContain("'USD', 'en-US'")
  })
})

// ===========================================================================
describe('H2: the error screen is fetched only when an error is shown', () => {
  it('app/global-error.tsx is a small door that lazy-loads the screen', () => {
    const door = read('app/global-error.tsx')
    expect(door.trimStart().startsWith("'use client'")).toBe(true)
    expect(code(door)).toContain("lazy(() => import('@/components/errors/GlobalErrorScreen')")
    expect([...code(door).matchAll(/^import .* from '([^']+)'/gm)].map((m) => m[1])).toEqual(['react'])
    // the styles, the fault report and the sentence's own screen are not in the door
    expect(code(door)).not.toMatch(/error-report|style=\{|NEXT_PUBLIC_SENTRY_DSN/)
    expect(code(door).length).toBeLessThan(1200)
    // and a bare screen with "Try again" if the screen itself cannot be fetched
    expect(code(door)).toContain('.catch(() => ({ default: Bare }))')
    expect(code(door)).toContain('onClick={() => reset()}')
  })
})

// ===========================================================================
describe('H3: the templates on /trades leave no card alone on a row', () => {
  it('columns that divide the number of cards at every width', () => {
    const page = read('app/trades/page.tsx')
    expect(page).toContain('className={`mt-8 grid gap-6 ${evenColumns(TEMPLATE_CARDS.length)}`}')
    expect(page).toContain("const lg = count % 4 === 0 ? 'lg:grid-cols-4' : count % 3 === 0 ? 'lg:grid-cols-3' : count % 2 === 0 ? 'lg:grid-cols-2' : 'lg:grid-cols-3'")
    // today's count: one, two and four across, each even
    const n = TEMPLATE_CARDS.length
    expect(n % 2).toBe(0)
    expect(n % 4 === 0 || n % 3 === 0).toBe(true)
  })
})
