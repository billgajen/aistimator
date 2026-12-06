// T-232 (as changed by T-232b: Reditus dropped; T-233: Affonso, 90 days) — the Affiliate Terms page, and no Reditus anywhere.
// Runs against the standard set. No model is asked.
//
//   A  nothing asks getreditus.com and no _gr_id cookie is set, from a partner-style link (?red=test), on home, pricing,
//      sign-up and the dashboard
//   B  the Affiliate Terms: the page, its figures, no platform named, the footer link, the old address redirects
//   C  the screen of the Affiliate Terms (desktop and phone)
//
// Set T232_SCREENS=<dir> for the pictures.
import { mkdirSync } from 'node:fs'
import { h, finish } from './t201/harness.mts'
import { http, sessionCookieHeader, shortId } from './lib.mjs'
import { browserDeps } from './browser.mjs'

const { app, cfg, sb, check, section } = h

const dir = process.env.T232_SCREENS
if (dir) mkdirSync(dir, { recursive: true })
const { chromium } = browserDeps()
const browser = await chromium.launch()

/** A business with a session */
async function business(label: string) {
  const id = shortId()
  const email = `owner+t232-${label}-${id}@hardcore.test`
  const password = `Hardcore-${id}-Aa1!`
  await sb.createUser(email, password, `Harlow ${label} ${id}`)
  const session = await sb.signIn(email, password)
  const cookie = sessionCookieHeader(cfg, session)
  await http('POST', `${app}/api/auth/setup-tenant`, { headers: { Cookie: cookie }, body: { businessName: `Harlow ${label} ${id}` } })
  return { cookie }
}
const cookiesOf = (header: string) =>
  header.split('; ').map((pair) => ({ name: pair.slice(0, pair.indexOf('=')), value: pair.slice(pair.indexOf('=') + 1), domain: 'localhost', path: '/' }))

try {
  // -------------------------------------------------------------------------
  section('A. No affiliate tracking: nothing asks getreditus.com, no _gr_id')
  {
    const biz = await business('dash')
    for (const asked of [false, true]) {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
      const seen: string[] = []
      ctx.on('request', (r: { url(): string }) => {
        if (r.url().includes('getreditus')) seen.push(r.url())
      })
      await ctx.addCookies([...cookiesOf(biz.cookie), ...(asked ? [{ name: 'q_ask', value: '1', domain: 'localhost', path: '/' }] : [])])
      const page = await ctx.newPage()
      const who = asked ? 'a visitor who is asked (UK/EU), accepting' : 'a visitor who is not asked'
      let scripts = ''
      for (const path of ['/?red=test', '/pricing?red=test', '/signup?red=test', '/app']) {
        await page.goto(`${app}${path}`, { waitUntil: 'networkidle' })
        const banner = page.locator('[data-testid="cookie-banner"]')
        if (asked && (await banner.count())) await banner.getByRole('button', { name: 'Accept' }).click()
        await page.waitForTimeout(1500)
        scripts += await page.content()
      }
      check(`${who}: no request to getreditus.com on home, pricing, sign-up or the dashboard`, seen.length === 0, seen)
      check(`${who}: no Reditus script in those pages`, !/getreditus|initCustomer/.test(scripts))
      check(`${who}: no _gr_id or q_joined cookie`, !(await ctx.cookies()).some((c: { name: string }) => c.name === '_gr_id' || c.name === 'q_joined'))
      await ctx.close()
    }
    // T-233: the route is back, for Affonso's sign-up (verify-t233); signed out it answers nothing
    check('the sign-up route (Affonso\'s since T-233) refuses a signed-out request', (await http('GET', `${app}/api/tenant/joined`)).status === 401)
  }

  // -------------------------------------------------------------------------
  section('B. The Affiliate Terms')
  {
    const page = await http('GET', `${app}/affiliate-terms`)
    const text = page.text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
    check('the page answers', page.status === 200)
    for (const [what, words] of [
      ['the operator and its office', /Billiom Limited[^.]*England and Wales/],
      ['the registered office', /5th Floor, 167-169 Great Portland Street, London W1W 5PF/],
      ['30% for 12 months', /30% of every payment[^.]*12 months/],
      // T-233: 90 days, as Affonso's snippet sets it
      ['the 90-day cookie', /within 90 days of clicking your referral link/],
      ['the $50 payout, monthly, through our affiliate platform', /through our affiliate platform, once a month, as soon as your balance reaches \$50/],
      ['no self-referrals', /self-referrals/],
      ['no paid search on our name', /search ads for “Qolumns”/],
      ['no spam', /send spam/],
      ['English law', /governed by the law of England and Wales/],
    ] as const) check(`it says: ${what}`, (words as RegExp).test(text))
    check('it names no platform (no Reditus, no getreditus.com)', !/reditus/i.test(page.text))
    const home = await http('GET', `${app}/`)
    check('the footer links to it, next to the Terms', /href="\/terms"[^>]*>[^<]*<\/a><\/li><li[^>]*><a[^>]*href="\/affiliate-terms"/.test(home.text))
    const old = await fetch(`${app}/affiliatterms`, { redirect: 'manual' })
    check('the address as first written leads to it (permanently)', old.status === 308 && (old.headers.get('location') ?? '').endsWith('/affiliate-terms'), old.status)
    check('it is in the sitemap', (await http('GET', `${app}/sitemap.xml`)).text.includes('/affiliate-terms'))
    // T-233: they name the partner programme again, now Affonso (verify-t233)
    for (const path of ['/privacy', '/cookies']) check(`${path} does not mention Reditus`, !/reditus/i.test((await http('GET', `${app}${path}`)).text))
  }

  // -------------------------------------------------------------------------
  section('C. The screen')
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
    const ctx = await browser.newContext({ viewport, reducedMotion: 'reduce' })
    const page = await ctx.newPage()
    await page.goto(`${app}/affiliate-terms`, { waitUntil: 'networkidle' })
    check(`terms, ${label}: nothing scrolls sideways`, (await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1')) as boolean)
    if (dir) await page.screenshot({ path: `${dir}/t232b-affiliate-terms-${label}.png`, fullPage: true })
    await ctx.close()
  }
} catch (error) {
  check('the script ran to the end', false, error instanceof Error ? error.message : String(error))
}
await browser.close()
process.exit(finish())
