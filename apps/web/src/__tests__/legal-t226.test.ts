/**
 * T-226, the helper "legal": the owner's Meta ads addendum. The registered office on the Terms and the
 * Privacy Policy (never in the footer's line), the addresses on the Support page, the Privacy Policy's
 * "Advertising measurement" with the four ways to opt out, the new Cookies page and its place in the footer
 * and in the list of pages. Words only: no behaviour is tested here because none changed.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { COOKIES_PATH, OPERATOR, US_MAILING_ADDRESS, operatorLine, registeredOfficeLine } from '@qolumns/shared'
import { AD_OPT_OUTS, COOKIE_ITEMS } from '@/lib/legal/cookies'
import { SUB_PROCESSORS, subProcessorSentence } from '@/lib/legal/sub-processors'
import { sitePages, sitemapUrls, siteUrl } from '@/lib/marketing/site-pages'
import { llmsText } from '@/lib/marketing/llms'
import { FOOTER } from '@/lib/marketing/site-copy'
import { CONSENT_ASK_COOKIE, CONSENT_COOKIE, CONSENT_MAX_AGE_SECONDS } from '@/lib/cookie-consent'
import { VISITOR_COUNTRY_COOKIE } from '@/lib/visitor-country'
import { FIRST_VISIT_KEY } from '@/lib/signup-source'

const read = (path: string) => readFileSync(join(__dirname, '..', path), 'utf8')
const OFFICE = '5th Floor, 167-169 Great Portland Street, London W1W 5PF'

describe('the registered office and the addresses', () => {
  it('the registered office is data, and sits next to the company number on the Terms and the Privacy Policy', () => {
    expect(OPERATOR.registeredOffice).toBe(OFFICE)
    expect(registeredOfficeLine()).toBe(`Its registered office is at ${OFFICE}.`)
    for (const page of ['app/terms/page.tsx', 'app/privacy/page.tsx']) {
      const src = read(page)
      const statement = src.indexOf('{operatorStatement(process.env.NEXT_PUBLIC_COMPANY_NUMBER)}')
      const office = src.indexOf('{registeredOfficeLine()}')
      expect(statement, page).toBeGreaterThan(0)
      // in the same paragraph, right after the company number
      expect(office, page).toBeGreaterThan(statement)
      expect(src.slice(statement, office), page).not.toContain('</p>')
      // T-233: the Privacy Policy gained the partner programme (Affonso); the Terms are unchanged
      expect(src, page).toContain(page.includes('privacy') ? 'Last updated: 7 December 2026' : 'Last updated: 2 December 2026')
    }
  })

  it('the footer line is unchanged: no address in it', () => {
    expect(operatorLine('01234567')).toBe('Run by Billiom Limited, a company registered in England and Wales (company number 01234567).')
    expect(operatorLine('01234567')).not.toContain('Great Portland')
    const footer = read('components/marketing/SiteFooter.tsx')
    expect(footer).not.toMatch(/registeredOffice|US_MAILING_ADDRESS/)
  })

  it('the Support page has a Contact us block with the email, the registered office and the US mailing address', () => {
    expect(US_MAILING_ADDRESS).toBe('8400 E Crescent Pkwy, Suite 600, Greenwood Village, CO 80111')
    const support = read('app/support/page.tsx')
    const block = support.slice(support.indexOf('data-testid="support-contact"'), support.indexOf('data-testid="support-links"'))
    expect(block).toContain('Contact us')
    expect(block).toContain('{SUPPORT_EMAIL}')
    expect(block).toContain('{OPERATOR.registeredOffice}')
    expect(block).toContain('{US_MAILING_ADDRESS}')
    // no address is typed on a page: both come from the shared data
    expect(support).not.toContain('Great Portland')
    expect(support).not.toContain('Crescent Pkwy')
  })
})

describe('the Privacy Policy: advertising measurement', () => {
  const privacy = read('app/privacy/page.tsx')

  it('has its own section that names Meta, what it receives and which Meta company', () => {
    expect(privacy).toContain("title: '9. Advertising measurement'")
    expect(privacy).toContain("id: 'advertising'")
    expect(privacy).toContain('Meta Pixel and the Meta Conversions API')
    expect(privacy).toMatch(/only as a one-way hash/)
    expect(privacy).toContain('Meta Platforms Ireland Limited')
    expect(privacy).toContain('Meta Platforms, Inc.')
    expect(privacy).toMatch(/not as a provider working for us/)
    expect(privacy).toMatch(/Never in the dashboard, and never on the quote pages and forms our customers send to their customers/)
    // the contact section moved down one
    expect(privacy).toContain("title: '10. Contact'")
  })

  it('Meta for ads is not in the providers list the Terms also print (that row is WhatsApp only)', () => {
    const meta = SUB_PROCESSORS.filter((p) => p.name === 'Meta')
    expect(meta).toHaveLength(1)
    expect(meta[0]?.onlyFor).toMatch(/WhatsApp/)
    expect(subProcessorSentence()).not.toMatch(/advertis/i)
  })

  it('lists the four ways to opt out of ad tracking', () => {
    expect(privacy).toContain('{AD_OPT_OUTS.map(')
    expect(AD_OPT_OUTS.map((way) => way.key)).toEqual(['cookie-settings', 'browser', 'meta', 'gpc'])
    const all = AD_OPT_OUTS.map((way) => `${way.label} ${way.text} ${(way.links ?? []).map((l) => l.href).join(' ')}`).join('\n')
    expect(all).toContain('Cookie settings')
    expect(all).toMatch(/block third-party cookies/)
    expect(all).toContain('https://www.facebook.com/adpreferences')
    expect(all).toContain('https://accountscenter.facebook.com/')
    expect(all).toContain('Your activity off Meta technologies')
    expect(all).toContain('Global Privacy Control')
    // GPC is promised only for the Pixel, which is what the code does (components/marketing/MetaPixel.tsx)
    expect(read('components/marketing/MetaPixel.tsx')).toContain('navigator.globalPrivacyControl === true) return false')
  })

  it('the Cookies section is a short summary that links to the Cookies page, and keeps its anchor', () => {
    expect(privacy).toContain("id: 'cookies'")
    expect(privacy).toContain('link: { href: COOKIES_PATH')
    const cookies = privacy.slice(privacy.indexOf("title: '8. Cookies'"), privacy.indexOf("title: '9. Advertising measurement'"))
    expect(cookies.length).toBeLessThan(1600)
  })
})

describe('the Cookies page', () => {
  const page = read('app/cookies/page.tsx')

  it('is a static marketing page with its tags from the one list', () => {
    expect(page).toContain('pageMetadata(COOKIES_PATH)')
    expect(page).toContain('<SiteNav />')
    expect(page).toContain('<SiteFooter />')
    // T-233: the partner programme's cookies
    expect(page).toContain('Last updated: 7 December 2026')
    expect(page).not.toContain("'use client'")
  })

  it('lists every cookie and storage item, each with who sets it, what for, how long and whether we ask', () => {
    const names = COOKIE_ITEMS.map((item) => item.name).join(' | ')
    for (const name of [VISITOR_COUNTRY_COOKIE, CONSENT_ASK_COOKIE, CONSENT_COOKIE, '_fbp', '_fbc', 'sb-', 'Turnstile', FIRST_VISIT_KEY, 'qv_device', 'help-ask-conversation', 'qolumns-setup-v1', 'qolumns.guide.watched']) {
      expect(names).toContain(name)
    }
    expect(COOKIE_ITEMS.find((item) => item.name === CONSENT_COOKIE)?.lasts).toBe(`${CONSENT_MAX_AGE_SECONDS / 86400} days`)
    expect(COOKIE_ITEMS.find((item) => item.name === VISITOR_COUNTRY_COOKIE)?.lasts).toBe('1 day')
    expect(COOKIE_ITEMS.find((item) => item.name.includes('_fbp'))?.consent).toMatch(/only after you choose Accept/)
    for (const item of COOKIE_ITEMS) {
      for (const field of [item.setBy, item.where, item.purpose, item.lasts, item.consent]) expect(field.length, item.name).toBeGreaterThan(0)
    }
    for (const label of ['Set by', 'What it does', 'How long', 'Do we ask first']) expect(page).toContain(label)
  })

  it('the names it writes out are the ones the code still uses', () => {
    expect(read('components/help/ask-store.ts')).toContain("const KEY = 'help-ask-conversation'")
    expect(read('components/onboarding/OnboardingFlow.tsx')).toContain("const KEPT_VERSION = 'qolumns-setup-v1'")
    expect(read('lib/guides.ts')).toContain('`qolumns.guide.watched.${id}`')
    expect(read('lib/guides.ts')).toContain('`qolumns.guide.getting-started-hidden.${tenantId}`')
    expect(read('lib/meta-capi.ts')).toContain("{ fbp: get('_fbp'), fbc: get('_fbc') }")
  })

  it('says how to change your choice, with the Cookie settings link', () => {
    expect(page).toContain('How to change your choice')
    expect(page).toContain('<CookieSettingsLink')
    expect(page).toContain('{AD_OPT_OUTS.map(')
  })

  it('the page views counter is listed as no cookie', () => {
    const views = COOKIE_ITEMS.find((item) => item.kind === 'No cookie')
    expect(views?.purpose).toMatch(/It sets no cookie and stores nothing in your browser\./)
  })
})

describe('the footer and the list of pages', () => {
  it('the footer links the Cookies page right after Privacy, with its label from the copy file', () => {
    const footer = read('components/marketing/SiteFooter.tsx')
    const privacy = footer.indexOf('<li><Link href="/privacy" className={FOOT_LINK}>{L.privacy}</Link></li>')
    const cookies = footer.indexOf('<li><Link href={COOKIES_PATH} className={FOOT_LINK}>{L.cookies}</Link></li>')
    expect(privacy).toBeGreaterThan(0)
    expect(cookies).toBeGreaterThan(privacy)
    expect(footer.slice(privacy, cookies).match(/<li>/g)).toHaveLength(1)
    expect(FOOTER.links.cookies).toBe('Cookies')
    expect(COOKIES_PATH).toBe('/cookies')
  })

  it('/cookies is in the one list, so in the sitemap, llms.txt and IndexNow', () => {
    const env = { NEXT_PUBLIC_APP_URL: 'https://site.example' }
    const entry = sitePages(env).find((p) => p.path === '/cookies')
    expect(entry).toMatchObject({ file: 'cookies/page.tsx', sitemap: true, kind: 'page' })
    expect(sitemapUrls(env)).toContain(siteUrl('/cookies', env))
    expect(llmsText(new Date(), env)).toContain(siteUrl('/cookies', env))
  })
})

describe('T-226: Global Privacy Control stops the server-side sign-up event too', () => {
  it('the marketing event route sends nothing when the browser sends Sec-GPC: 1', async () => {
    const { readFileSync } = await import('node:fs')
    const path = await import('node:path')
    const route = readFileSync(path.resolve(__dirname, '../app/api/marketing/event/route.ts'), 'utf8')
    expect(route).toMatch(/headers\.get\('sec-gpc'\) === '1'/)
    expect(route).toMatch(/if \(gpc \|\|/)
  })
})
