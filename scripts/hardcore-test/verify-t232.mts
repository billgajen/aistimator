// T-232 — Affiliate tracking (Reditus), the Affiliate Terms page, and the UK fixes' screen parts.
// Runs against the `t232` set (scripts/checks/manifest.mjs): a web app built with a stand-in Reditus id. Nothing reaches
// Reditus: its script address is answered by the browser with a stand-in that records the calls made to it, and its
// tracking address is refused. No model is asked.
//
//   A  a visitor not asked about cookies (the US, a local run): the script on the marketing pages and sign-up, one page view
//   B  a visitor who is asked (UK/EU): the banner names Reditus; nothing before "Accept"; loaded at "Accept"; none on "Reject"
//   C  Global Privacy Control: never loaded
//   D  never in the dashboard, a quote link or the website form, for anyone
//   E  the sign-up's conversion: the confirm step marks it only for a partner's visitor with consent; the dashboard
//      sends it once, with the email and the business's id; nothing for anyone else
//   F  the Affiliate Terms: the page, its figures, the footer link, the old address redirects
//   G  the screens: the Affiliate Terms, the consent banner
//
// Set T232_SCREENS=<dir> for the pictures.
import { mkdirSync } from 'node:fs'
import { h, finish } from './t201/harness.mts'
import { http, sessionCookieHeader, shortId } from './lib.mjs'
import { browserDeps } from './browser.mjs'

const { app, cfg, sb, check, section, rows } = h
const REDITUS_ID = 'a1b2c3d4-t232-4000-8000-000000000232'
const admin = { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` }

const dir = process.env.T232_SCREENS
if (dir) mkdirSync(dir, { recursive: true })
const { chromium } = browserDeps()
const browser = await chromium.launch()

/** Reditus's script, stood in for: it takes the queued calls and records every call made to it */
const STAND_IN = `(function(){var q=(window.gr&&window.gr.q)||[];window.__gr=[];var rec=function(){window.__gr.push(Array.prototype.slice.call(arguments))};for(var i=0;i<q.length;i++)rec.apply(null,q[i]);window.gr=rec;})();`

type Page = import('playwright').Page
async function visitor(opts: { cookies?: Array<{ name: string; value: string }>; gpc?: boolean; viewport?: { width: number; height: number } } = {}) {
  const ctx = await browser.newContext({ viewport: opts.viewport ?? { width: 1280, height: 900 }, reducedMotion: 'reduce' })
  const reditus: string[] = []
  await ctx.route('https://script.getreditus.com/**', (route) => {
    reditus.push(route.request().url())
    return route.fulfill({ status: 200, contentType: 'application/javascript', body: STAND_IN })
  })
  await ctx.route('https://tr.getreditus.com/**', (route) => route.abort())
  if (opts.cookies?.length) await ctx.addCookies(opts.cookies.map((c) => ({ ...c, domain: 'localhost', path: '/' })))
  if (opts.gpc) await ctx.addInitScript({ content: "try{Object.defineProperty(navigator,'globalPrivacyControl',{get:function(){return true},configurable:true})}catch(e){}" })
  const page = await ctx.newPage()
  return { ctx, page, reditus }
}
/** The calls Reditus received on this page (after the page is idle: the script is added then) */
async function calls(page: Page, waitMs = 4000): Promise<unknown[][]> {
  await page.waitForFunction(() => Array.isArray((window as unknown as { __gr?: unknown[] }).__gr), null, { timeout: waitMs }).catch(() => undefined)
  return ((await page.evaluate(() => (window as unknown as { __gr?: unknown[][] }).__gr ?? [])) as unknown[][]) ?? []
}
const has = (list: unknown[][], ...head: unknown[]) => list.some((c) => head.every((v, i) => JSON.stringify(c[i]) === JSON.stringify(v)))

/** A business with a session, its email and id */
async function business(label: string) {
  const id = shortId()
  const email = `owner+t232-${label}-${id}@hardcore.test`
  const password = `Hardcore-${id}-Aa1!`
  const user = await sb.createUser(email, password, `Harlow ${label} ${id}`)
  const session = await sb.signIn(email, password)
  const cookie = sessionCookieHeader(cfg, session)
  const setup = await http('POST', `${app}/api/auth/setup-tenant`, { headers: { Cookie: cookie }, body: { businessName: `Harlow ${label} ${id}` } })
  const tenantId = (setup.ok && setup.json?.tenantId ? setup.json.tenantId : (await rows('user_profiles', `id=eq.${user.id}&select=tenant_id`))[0]?.tenant_id) as string
  return { email, tenantId, cookie }
}
const cookiesOf = (header: string) => header.split('; ').map((pair) => ({ name: pair.slice(0, pair.indexOf('=')), value: pair.slice(pair.indexOf('=') + 1) }))

/** A sign-up link's token, made the way the confirmation email's is (a new person each time) */
async function signupToken(label: string): Promise<string> {
  const id = shortId()
  const made = await http('POST', `${cfg.supabaseUrl}/auth/v1/admin/generate_link`, { headers: admin, body: { type: 'signup', email: `owner+t232-${label}-${id}@hardcore.test`, password: `Hardcore-${id}-Aa1!`, data: { business_name: `Harlow ${label} ${id}` } } })
  return (made.json?.hashed_token ?? made.json?.properties?.hashed_token ?? '') as string
}
/** Press "Confirm my email" with these cookies: the cookies the answer sets */
async function confirm(label: string, cookie: string, headers: Record<string, string> = {}): Promise<{ status: number; setCookie: string }> {
  const token = await signupToken(label)
  const res = await fetch(`${app}/api/auth/confirm`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Forwarded-For': `10.232.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`, ...(cookie && { Cookie: cookie }), ...headers },
    body: new URLSearchParams({ type: 'signup', token_hash: token }),
  })
  return { status: res.status, setCookie: res.headers.getSetCookie().join('\n') }
}

try {
  // -------------------------------------------------------------------------
  section('A. A visitor not asked about cookies: the script on the marketing pages and sign-up')
  {
    const { ctx, page, reditus } = await visitor()
    await page.goto(`${app}/?red=test`, { waitUntil: 'networkidle' })
    const got = await calls(page)
    check('home: Reditus is loaded, from its own address', reditus.length === 1 && reditus[0] === 'https://script.getreditus.com/v2.js', reditus)
    check('home: our customer id, then one page view', has(got, 'initCustomer', REDITUS_ID) && got.filter((c) => c[0] === 'track' && c[1] === 'pageview').length === 1, got)
    check('home: no banner for a visitor who is not asked', (await page.locator('[data-testid="cookie-banner"]').count()) === 0)
    await page.goto(`${app}/signup`, { waitUntil: 'networkidle' })
    check('sign-up: loaded there too, with its page view', has(await calls(page), 'track', 'pageview'))
    await page.goto(`${app}/pricing`, { waitUntil: 'networkidle' })
    check('pricing: loaded (every marketing page)', has(await calls(page), 'initCustomer', REDITUS_ID))
    await ctx.close()
  }

  // -------------------------------------------------------------------------
  section('B. A visitor who is asked (UK, EU): nothing before "Accept"')
  {
    const { ctx, page, reditus } = await visitor({ cookies: [{ name: 'q_ask', value: '1' }] })
    await page.goto(`${app}/?red=test`, { waitUntil: 'networkidle' })
    const banner = page.locator('[data-testid="cookie-banner"]')
    check('the banner is shown, and names the partner programme', (await banner.count()) === 1 && /partner programme \(Reditus\)/.test(await banner.innerText()), await banner.innerText().catch(() => ''))
    await page.waitForTimeout(1500)
    check('before a choice: Reditus is not loaded', reditus.length === 0)
    await banner.getByRole('button', { name: 'Accept' }).click()
    const got = await calls(page)
    check('"Accept": loaded at once, with the page view', reditus.length === 1 && has(got, 'track', 'pageview'), got)
    check('the choice is kept', (await ctx.cookies()).some((c) => c.name === 'q_consent' && c.value === 'accepted'))
    await ctx.close()

    const second = await visitor({ cookies: [{ name: 'q_ask', value: '1' }] })
    await second.page.goto(`${app}/?red=test`, { waitUntil: 'networkidle' })
    await second.page.locator('[data-testid="cookie-banner"]').getByRole('button', { name: 'Reject' }).click()
    await second.page.goto(`${app}/pricing?red=test`, { waitUntil: 'networkidle' })
    await second.page.waitForTimeout(1500)
    check('"Reject": never loaded, on this page or the next', second.reditus.length === 0)
    check('"Cookie settings" is in the footer for an asked visitor', (await second.page.getByRole('button', { name: 'Cookie settings' }).count()) === 1)
    await second.ctx.close()
  }

  // -------------------------------------------------------------------------
  section('C. Global Privacy Control')
  {
    const { ctx, page, reditus } = await visitor({ gpc: true })
    await page.goto(`${app}/?red=test`, { waitUntil: 'networkidle' })
    await page.waitForTimeout(1500)
    check('never loaded when the browser sends Global Privacy Control', reditus.length === 0)
    await ctx.close()
  }

  // -------------------------------------------------------------------------
  section('D. Never in the dashboard or on a business\'s customer pages')
  const biz = await business('dash')
  {
    const slug = ((await rows('tenants', `id=eq.${biz.tenantId}&select=slug`))[0]?.slug ?? '') as string
    const { ctx, page, reditus } = await visitor({ cookies: [...cookiesOf(biz.cookie), { name: '_gr_id', value: 'stand-in' }] })
    for (const path of ['/app', `/quote/${slug}`]) {
      await page.goto(`${app}${path}?red=test`, { waitUntil: 'networkidle' })
      await page.waitForTimeout(1200)
    }
    check('not loaded in the dashboard or on the quote link (with no sign-up to report)', reditus.length === 0, reditus)
    await ctx.close()
  }

  // -------------------------------------------------------------------------
  section('E. The sign-up\'s conversion: once, from the dashboard, with the email and the business\'s id')
  {
    const marked = await confirm('ref', '_gr_id=stand-in')
    const expires = Date.parse(marked.setCookie.match(/q_joined=1;[^\n]*Expires=([^;\n]+)/i)?.[1] ?? '')
    const minutes = (expires - Date.now()) / 60_000
    check('confirmed from a partner\'s link: marked for the dashboard (10 minutes)', marked.status === 303 && minutes > 8 && minutes <= 10.5, { status: marked.status, minutes })
    const plain = await confirm('plain', '')
    check('no partner\'s link: not marked', plain.status === 303 && !/q_joined/.test(plain.setCookie))
    const asked = await confirm('asked', '_gr_id=stand-in; q_ask=1')
    check('an asked visitor who has not accepted: not marked', asked.status === 303 && !/q_joined/.test(asked.setCookie))
    const accepted = await confirm('accepted', '_gr_id=stand-in; q_ask=1; q_consent=accepted')
    check('an asked visitor who accepted: marked', /q_joined=1/.test(accepted.setCookie))
    const gpc = await confirm('gpc', '_gr_id=stand-in', { 'Sec-GPC': '1' })
    check('Global Privacy Control: not marked', !/q_joined/.test(gpc.setCookie))

    check('the business id route: signed out, refused', (await http('GET', `${app}/api/tenant/joined`)).status === 401)
    const joined = await business('joined')
    const { ctx, page, reditus } = await visitor({ cookies: [...cookiesOf(joined.cookie), { name: '_gr_id', value: 'stand-in' }, { name: 'q_joined', value: '1' }] })
    await page.goto(`${app}/app`, { waitUntil: 'networkidle' })
    const got = await calls(page, 8000)
    check('the dashboard sends the conversion with the email and the business\'s id', has(got, 'initCustomer', REDITUS_ID) && has(got, 'track', 'conversion', { email: joined.email, uid: joined.tenantId }), got)
    check('and nothing else (no page view of the dashboard)', got.length === 2 && reditus.length === 1, got)
    check('the mark is gone, so it is sent once', !(await ctx.cookies()).some((c) => c.name === 'q_joined' && c.value))
    await page.goto(`${app}/app/quotes`, { waitUntil: 'networkidle' })
    await page.waitForTimeout(1200)
    check('the next page sends nothing', reditus.length === 1)
    await ctx.close()
  }

  // -------------------------------------------------------------------------
  section('F. The Affiliate Terms')
  {
    const page = await http('GET', `${app}/affiliate-terms`)
    const text = page.text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
    check('the page answers', page.status === 200)
    for (const [what, words] of [
      ['the operator and its office', /Billiom Limited[^.]*England and Wales/],
      ['the registered office', /5th Floor, 167-169 Great Portland Street, London W1W 5PF/],
      ['30% for 12 months', /30% of every payment[^.]*12 months/],
      ['the 60-day cookie', /within 60 days of clicking your referral link/],
      ['the $50 payout through Reditus', /through Reditus, once a month, as soon as your balance reaches \$50/],
      ['no self-referrals', /self-referrals/],
      ['no paid search on our name', /search ads for “Qolumns”/],
      ['no spam', /send spam/],
      ['English law', /governed by the law of England and Wales/],
    ] as const) check(`it says: ${what}`, (words as RegExp).test(text))
    const home = await http('GET', `${app}/`)
    check('the footer links to it, next to the Terms', /href="\/terms"[^>]*>[^<]*<\/a><\/li><li[^>]*><a[^>]*href="\/affiliate-terms"/.test(home.text))
    const old = await fetch(`${app}/affiliatterms`, { redirect: 'manual' })
    check('the address as first written leads to it (permanently)', old.status === 308 && (old.headers.get('location') ?? '').endsWith('/affiliate-terms'), old.status)
    const sitemap = await http('GET', `${app}/sitemap.xml`)
    check('it is in the sitemap', sitemap.text.includes('/affiliate-terms'))
  }

  // -------------------------------------------------------------------------
  section('G. The screens')
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
    const terms = await visitor({ viewport })
    await terms.page.goto(`${app}/affiliate-terms`, { waitUntil: 'networkidle' })
    check(`terms, ${label}: nothing scrolls sideways`, (await terms.page.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1')) as boolean)
    if (dir) await terms.page.screenshot({ path: `${dir}/t232-affiliate-terms-${label}.png`, fullPage: true })
    await terms.ctx.close()
    const asked = await visitor({ viewport, cookies: [{ name: 'q_ask', value: '1' }] })
    await asked.page.goto(`${app}/`, { waitUntil: 'networkidle' })
    const banner = asked.page.locator('[data-testid="cookie-banner"]')
    check(`banner, ${label}: shown, Accept and Reject side by side`, (await banner.count()) === 1 && (await banner.getByRole('button').count()) === 2)
    if (dir) await asked.page.screenshot({ path: `${dir}/t232-cookie-banner-${label}.png` })
    await asked.ctx.close()
  }
} catch (error) {
  check('the script ran to the end', false, error instanceof Error ? error.message : String(error))
}
await browser.close()
process.exit(finish())
