// T-233 — Affiliate tracking (Affonso).
// Runs against the `t233` set (scripts/checks/manifest.mjs): the web app with a stand-in Affonso id. Nothing reaches
// Affonso: its script address is answered by the browser with a stand-in that sets `affonso_referral` from `?atp=` and
// records every `Affonso.signup` call, and its API is refused. Stripe is the sandbox of apps/web/.env.local (two
// Checkout sessions are made and expired at once). No model is asked.
//
//   A  a visitor not asked about cookies (the US, a local run): the pixel on the marketing pages and sign-up, with our
//      id and 90 days; the click id cookie from ?atp=
//   B  a visitor who is asked (UK/EU): the banner names Affonso; nothing before "Accept"; loaded at "Accept"; none on "Reject"
//   C  Global Privacy Control: never loaded
//   D  never in the dashboard (with no sign-up to report) or on a business's quote link
//   E  the confirm step marks the sign-up only for a partner's visitor whose choices allow it
//   F  the whole chain in one browser: ?atp=t233 → cookie → confirm the email → the dashboard calls Affonso.signup once
//      with the email, the business id and its name → Checkout → the Stripe session carries affonso_referral and userId
//   G  Affonso down or blocked: the pages, the sign-up form and the dashboard still work; Checkout does not need it
//   H  the Affiliate Terms say 90 days; the Privacy Policy and the Cookies page name Affonso
//   R  (only with T233_REAL_PIXEL=1) the real pixel from Affonso's CDN, with Affonso's API stood in for: the cookie and
//      the sign-up request it makes
//
// Set T233_SCREENS=<dir> for the pictures.
import { mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { h, finish } from './t201/harness.mts'
import { http, sessionCookieHeader, shortId } from './lib.mjs'
import { browserDeps } from './browser.mjs'

const { app, cfg, sb, check, section, rows } = h
const AFFONSO_ID = 'cmxt233standin0000000000a'
const PIXEL = 'https://cdn.affonso.io/js/pixel.min.js'
const admin = { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` }
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

const envText = readFileSync(path.join(ROOT, 'apps/web/.env.local'), 'utf8')
const stripeKey = envText.match(/^STRIPE_SECRET_KEY=["']?([^"'\n]+)/m)?.[1]?.trim() ?? ''

const dir = process.env.T233_SCREENS
if (dir) mkdirSync(dir, { recursive: true })
const { chromium } = browserDeps()
const browser = await chromium.launch()

/** Affonso's pixel, stood in for: the attributes it was given, the click id cookie from ?atp=, and every sign-up call */
const STAND_IN = `(function(){var s=document.currentScript||document.querySelector('script[data-affonso]');var prev=window.__affonso;window.__affonso={loads:(prev?prev.loads:0)+1,id:s&&s.getAttribute('data-affonso'),days:s&&s.getAttribute('data-cookie_duration'),signups:prev?prev.signups:[]};var p=new URLSearchParams(location.search).get('atp');if(p){document.cookie='affonso_referral=click_'+p+';path=/;max-age='+(86400*Number(window.__affonso.days||30))+';samesite=lax'}window.Affonso={signup:function(x){window.__affonso.signups.push(x)}}})();`

type Page = import('playwright').Page
type Ctx = import('playwright').BrowserContext
async function visitor(opts: { cookies?: Array<{ name: string; value: string }>; gpc?: boolean; viewport?: { width: number; height: number }; down?: boolean } = {}) {
  const ctx = await browser.newContext({ viewport: opts.viewport ?? { width: 1280, height: 900 }, reducedMotion: 'reduce' })
  const loaded: string[] = []
  const errors: string[] = []
  await ctx.route('https://cdn.affonso.io/**', (route) => {
    loaded.push(route.request().url())
    if (opts.down) return route.abort()
    return route.fulfill({ status: 200, contentType: 'application/javascript', body: STAND_IN })
  })
  await ctx.route('https://api.affonso.io/**', (route) => route.abort())
  if (opts.cookies?.length) await ctx.addCookies(opts.cookies.map((c) => ({ ...c, domain: 'localhost', path: '/' })))
  if (opts.gpc) await ctx.addInitScript({ content: "try{Object.defineProperty(navigator,'globalPrivacyControl',{get:function(){return true},configurable:true})}catch(e){}" })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  return { ctx, page, loaded, errors }
}
type Seen = { loads: number; id: string | null; days: string | null; signups: Array<Record<string, unknown>> }
/** What the stand-in saw on this page (the pixel is added after the page is up) */
async function seen(page: Page, waitMs = 4000): Promise<Seen | null> {
  await page.waitForFunction(() => Boolean((window as unknown as { __affonso?: unknown }).__affonso), null, { timeout: waitMs }).catch(() => undefined)
  return (await page.evaluate(() => (window as unknown as { __affonso?: unknown }).__affonso ?? null)) as Seen | null
}
const cookieOf = async (ctx: Ctx, name: string) => (await ctx.cookies()).find((c) => c.name === name)?.value ?? null

/** A business with a session, its email and id */
async function business(label: string) {
  const id = shortId()
  const email = `owner+t233-${label}-${id}@hardcore.test`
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
async function signupLink(label: string): Promise<{ token: string; email: string; businessName: string }> {
  const id = shortId()
  const email = `owner+t233-${label}-${id}@hardcore.test`
  const businessName = `Harlow ${label} ${id}`
  const made = await http('POST', `${cfg.supabaseUrl}/auth/v1/admin/generate_link`, { headers: admin, body: { type: 'signup', email, password: `Hardcore-${id}-Aa1!`, data: { business_name: businessName } } })
  return { token: (made.json?.hashed_token ?? made.json?.properties?.hashed_token ?? '') as string, email, businessName }
}
const someIp = () => `10.233.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`
/** Press "Confirm my email" with these cookies: the cookies the answer sets */
async function confirm(label: string, cookie: string, headers: Record<string, string> = {}): Promise<{ status: number; setCookie: string }> {
  const { token } = await signupLink(label)
  const res = await fetch(`${app}/api/auth/confirm`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Forwarded-For': someIp(), ...(cookie && { Cookie: cookie }), ...headers },
    body: new URLSearchParams({ type: 'signup', token_hash: token }),
  })
  return { status: res.status, setCookie: res.headers.getSetCookie().join('\n') }
}

/** Stripe sandbox: a Checkout session's metadata, then expire it */
async function sessionMetadata(checkoutUrl: string): Promise<Record<string, string> | null> {
  const id = checkoutUrl.match(/(cs_test_[A-Za-z0-9]+)/)?.[1]
  if (!id || !stripeKey.startsWith('sk_test_')) return null
  const auth = { Authorization: `Bearer ${stripeKey}` }
  const got = await fetch(`https://api.stripe.com/v1/checkout/sessions/${id}`, { headers: auth })
  const json = (await got.json()) as { metadata?: Record<string, string> }
  await fetch(`https://api.stripe.com/v1/checkout/sessions/${id}/expire`, { method: 'POST', headers: auth }).catch(() => undefined)
  return json.metadata ?? null
}

try {
  if (!stripeKey.startsWith('sk_test_')) check('STRIPE_SECRET_KEY in apps/web/.env.local is a sandbox key (sections F and G need it)', false)

  // -------------------------------------------------------------------------
  section('A. A visitor not asked about cookies: the pixel on the marketing pages and sign-up')
  {
    const { ctx, page, loaded } = await visitor()
    await page.goto(`${app}/?atp=t233`, { waitUntil: 'networkidle' })
    const got = await seen(page)
    check('home: the pixel is loaded once, from Affonso\'s address', loaded.length === 1 && loaded[0] === PIXEL, loaded)
    check('home: with our programme id and 90 days', got?.id === AFFONSO_ID && got?.days === '90', got)
    const tag = await page.evaluate(() => {
      const s = document.querySelector('script[data-affonso]') as HTMLScriptElement | null
      return s ? { async: s.async, defer: s.defer, inHead: s.parentElement === document.head } : null
    })
    check('home: the script is async and deferred, in the head', Boolean(tag?.async && tag.defer && tag.inHead), tag)
    check('home: the click id cookie is set from ?atp=', (await cookieOf(ctx, 'affonso_referral')) === 'click_t233')
    check('home: no banner for a visitor who is not asked', (await page.locator('[data-testid="cookie-banner"]').count()) === 0)
    for (const p of ['/signup', '/pricing']) {
      await page.goto(`${app}${p}`, { waitUntil: 'networkidle' })
      check(`${p}: loaded there too`, (await seen(page))?.loads === 1)
    }
    await ctx.close()
  }

  // -------------------------------------------------------------------------
  section('B. A visitor who is asked (UK, EU): nothing before "Accept"')
  {
    const { ctx, page, loaded } = await visitor({ cookies: [{ name: 'q_ask', value: '1' }] })
    await page.goto(`${app}/?atp=t233`, { waitUntil: 'networkidle' })
    const banner = page.locator('[data-testid="cookie-banner"]')
    const words = await banner.innerText().catch(() => '')
    check('the banner is shown, and names the partner programme (Affonso)', (await banner.count()) === 1 && /partner programme \(Affonso\)/.test(words), words)
    await page.waitForTimeout(1500)
    check('before a choice: the pixel is not loaded, no click id cookie', loaded.length === 0 && (await cookieOf(ctx, 'affonso_referral')) === null)
    await banner.getByRole('button', { name: 'Accept' }).click()
    await seen(page)
    check('"Accept": loaded at once, and the click id is kept', loaded.length === 1 && (await cookieOf(ctx, 'affonso_referral')) === 'click_t233', loaded)
    await ctx.close()

    const second = await visitor({ cookies: [{ name: 'q_ask', value: '1' }] })
    await second.page.goto(`${app}/?atp=t233`, { waitUntil: 'networkidle' })
    await second.page.locator('[data-testid="cookie-banner"]').getByRole('button', { name: 'Reject' }).click()
    await second.page.goto(`${app}/pricing?atp=t233`, { waitUntil: 'networkidle' })
    await second.page.waitForTimeout(1500)
    check('"Reject": never loaded, on this page or the next', second.loaded.length === 0)
    check('"Cookie settings" is in the footer for an asked visitor', (await second.page.getByRole('button', { name: 'Cookie settings' }).count()) === 1)
    await second.ctx.close()
  }

  // -------------------------------------------------------------------------
  section('C. Global Privacy Control')
  {
    const { ctx, page, loaded } = await visitor({ gpc: true })
    await page.goto(`${app}/?atp=t233`, { waitUntil: 'networkidle' })
    await page.waitForTimeout(1500)
    check('never loaded when the browser sends Global Privacy Control', loaded.length === 0)
    await ctx.close()
  }

  // -------------------------------------------------------------------------
  section('D. Never in the dashboard (no sign-up to report) or on a business\'s quote link')
  const biz = await business('dash')
  {
    const slug = ((await rows('tenants', `id=eq.${biz.tenantId}&select=slug`))[0]?.slug ?? '') as string
    const { ctx, page, loaded } = await visitor({ cookies: [...cookiesOf(biz.cookie), { name: 'affonso_referral', value: 'click_old' }] })
    for (const p of ['/app', `/quote/${slug}`]) {
      await page.goto(`${app}${p}?atp=t233`, { waitUntil: 'networkidle' })
      await page.waitForTimeout(1200)
    }
    check('not loaded in the dashboard or on the quote link', loaded.length === 0, loaded)
    await ctx.close()
  }

  // -------------------------------------------------------------------------
  section('E. The confirm step marks the sign-up only for a partner\'s visitor whose choices allow it')
  {
    const marked = await confirm('ref', 'affonso_referral=click_t233')
    const expires = Date.parse(marked.setCookie.match(/q_joined=1;[^\n]*Expires=([^;\n]+)/i)?.[1] ?? '')
    const minutes = (expires - Date.now()) / 60_000
    check('confirmed from a partner\'s link: marked for the dashboard (10 minutes)', marked.status === 303 && minutes > 8 && minutes <= 10.5, { status: marked.status, minutes })
    const plain = await confirm('plain', '')
    check('no partner\'s link: not marked', plain.status === 303 && !/q_joined/.test(plain.setCookie))
    const asked = await confirm('asked', 'affonso_referral=click_t233; q_ask=1')
    check('an asked visitor who has not accepted: not marked', asked.status === 303 && !/q_joined/.test(asked.setCookie))
    const accepted = await confirm('accepted', 'affonso_referral=click_t233; q_ask=1; q_consent=accepted')
    check('an asked visitor who accepted: marked', /q_joined=1/.test(accepted.setCookie))
    const gpc = await confirm('gpc', 'affonso_referral=click_t233', { 'Sec-GPC': '1' })
    check('Global Privacy Control: not marked', !/q_joined/.test(gpc.setCookie))
    check('the business route: signed out, refused', (await http('GET', `${app}/api/tenant/joined`)).status === 401)
  }

  // -------------------------------------------------------------------------
  section('F. The whole chain in one browser: link → sign-up → dashboard → Checkout → Stripe')
  {
    const { ctx, page, loaded } = await visitor()
    await page.goto(`${app}/?atp=t233`, { waitUntil: 'networkidle' })
    await seen(page)
    check('the partner\'s link leaves the click id', (await cookieOf(ctx, 'affonso_referral')) === 'click_t233')
    const link = await signupLink('chain')
    const confirmed = await ctx.request.post(`${app}/api/auth/confirm`, { form: { type: 'signup', token_hash: link.token }, maxRedirects: 0, headers: { 'X-Forwarded-For': someIp() } })
    check('"Confirm my email" signs in and marks the sign-up', confirmed.status() === 303 && (await cookieOf(ctx, 'q_joined')) === '1', confirmed.status())
    await page.goto(`${app}/app`, { waitUntil: 'networkidle' })
    await page.waitForFunction(() => ((window as unknown as { __affonso?: Seen }).__affonso?.signups.length ?? 0) > 0, null, { timeout: 10_000 }).catch(() => undefined)
    const got = await seen(page)
    const profile = (await rows('tenants', `name=eq.${encodeURIComponent(link.businessName)}&select=id,name`))[0] as { id?: string; name?: string } | undefined
    check('the business exists', Boolean(profile?.id), profile)
    check('the dashboard calls Affonso.signup once, with the email, the business id and its name', got?.signups.length === 1 && JSON.stringify(got.signups[0]) === JSON.stringify({ email: link.email, externalUserId: profile?.id, name: link.businessName }), got?.signups)
    check('the mark is gone, so it is sent once', !(await cookieOf(ctx, 'q_joined')))
    await page.goto(`${app}/app/quotes`, { waitUntil: 'networkidle' })
    await page.waitForTimeout(1200)
    check('the next dashboard page loads nothing', loaded.length === 2, loaded)

    const bought = await ctx.request.post(`${app}/api/billing/checkout`, { data: { planId: 'plan_us_starter', interval: 'monthly' } })
    const url = ((await bought.json().catch(() => ({}))) as { checkoutUrl?: string }).checkoutUrl ?? ''
    check('Checkout starts', bought.status() === 200 && url.includes('checkout.stripe.com'), bought.status())
    const meta = await sessionMetadata(url)
    check('the Stripe session carries affonso_referral and userId (and tenant_id)', meta?.affonso_referral === 'click_t233' && meta?.userId === profile?.id && meta?.tenant_id === profile?.id, meta)
    await ctx.close()

    // a business that did not come from a partner's link
    const plainBiz = await business('plain')
    const plain = await http('POST', `${app}/api/billing/checkout`, { headers: { Cookie: plainBiz.cookie }, body: { planId: 'plan_us_starter', interval: 'monthly' } })
    const plainMeta = await sessionMetadata((plain.json?.checkoutUrl ?? '') as string)
    check('no partner\'s link: affonso_referral is empty, userId is the business', plain.status === 200 && plainMeta?.affonso_referral === '' && plainMeta?.userId === plainBiz.tenantId, plainMeta)
  }

  // -------------------------------------------------------------------------
  section('G. Affonso down or blocked: nothing of ours stops')
  {
    const { ctx, page, loaded, errors } = await visitor({ down: true })
    await page.goto(`${app}/?atp=t233`, { waitUntil: 'networkidle' })
    check('home: the script was asked for and refused; the page is whole', loaded.length === 1 && (await page.locator('h1').count()) >= 1)
    await page.goto(`${app}/signup?atp=t233`, { waitUntil: 'networkidle' })
    check('sign-up: the form is there', (await page.locator('input[type="email"]').count()) === 1)
    await ctx.close()
    const joined = await business('down')
    const down = await visitor({ down: true, cookies: [...cookiesOf(joined.cookie), { name: 'affonso_referral', value: 'click_t233' }, { name: 'q_joined', value: '1' }] })
    await down.page.goto(`${app}/app`, { waitUntil: 'networkidle' })
    await down.page.waitForTimeout(1500)
    check('the dashboard with a sign-up to report: it loads, nothing is thrown', down.loaded.length === 1 && down.errors.length === 0 && new URL(down.page.url()).pathname.startsWith('/app'), down.errors)
    const bought = await down.ctx.request.post(`${app}/api/billing/checkout`, { data: { planId: 'plan_us_starter', interval: 'monthly' } })
    const url = ((await bought.json().catch(() => ({}))) as { checkoutUrl?: string }).checkoutUrl ?? ''
    check('Checkout still starts (it never asks Affonso)', bought.status() === 200 && Boolean(await sessionMetadata(url)))
    check('no page error on the marketing pages either', errors.length === 0, errors)
    await down.ctx.close()
  }

  // -------------------------------------------------------------------------
  section('H. The words')
  {
    const terms = (await http('GET', `${app}/affiliate-terms`)).text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
    check('the Affiliate Terms: the 90-day cookie', /within 90 days of clicking your referral link/.test(terms))
    check('the Affiliate Terms: 90 days in the summary too', /counted for 90 days after a click/.test(terms))
    const privacy = (await http('GET', `${app}/privacy`)).text
    check('the Privacy Policy names Affonso and the 90 days', /Our partner programme runs on Affonso/.test(privacy) && /for 90 days/.test(privacy))
    const cookies = (await http('GET', `${app}/cookies`)).text
    check('the Cookies page lists affonso_referral', cookies.includes('affonso_referral') && cookies.includes('q_joined'))
  }

  // -------------------------------------------------------------------------
  if (process.env.T233_REAL_PIXEL === '1') {
    section('R. The real pixel from Affonso\'s CDN (its API stood in for)')
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    const asked: Array<{ url: string; body: unknown }> = []
    await ctx.route('https://api.affonso.io/**', async (route) => {
      const req = route.request()
      asked.push({ url: req.url(), body: req.postDataJSON?.() ?? null })
      if (req.url().endsWith('/track')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ cid: 'cid_real_t233' }) })
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
    })
    const page = await ctx.newPage()
    await page.goto(`${app}/?atp=t233`, { waitUntil: 'networkidle' })
    await page.waitForTimeout(2500)
    const track = asked.find((a) => a.url.endsWith('/track'))?.body as { programId?: string; trackingId?: string } | undefined
    check('the real pixel reads our id and the partner code', track?.programId === AFFONSO_ID && track?.trackingId === 't233', track)
    check('and sets affonso_referral', (await cookieOf(ctx, 'affonso_referral')) === 'cid_real_t233')
    const link = await signupLink('real')
    await ctx.request.post(`${app}/api/auth/confirm`, { form: { type: 'signup', token_hash: link.token }, maxRedirects: 0, headers: { 'X-Forwarded-For': someIp() } })
    await page.goto(`${app}/app`, { waitUntil: 'networkidle' })
    await page.waitForTimeout(3000)
    const signup = asked.find((a) => a.url.endsWith('/signups'))?.body as Record<string, unknown> | undefined
    const tenant = (await rows('tenants', `name=eq.${encodeURIComponent(link.businessName)}&select=id`))[0] as { id?: string } | undefined
    check('the real pixel sends the sign-up: click id, email, business id, name', JSON.stringify(signup) === JSON.stringify({ clickId: 'cid_real_t233', email: link.email, externalUserId: tenant?.id, name: link.businessName }), signup)
    await ctx.close()
  }

  // -------------------------------------------------------------------------
  if (dir) {
    for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
      const asked = await visitor({ viewport, cookies: [{ name: 'q_ask', value: '1' }] })
      await asked.page.goto(`${app}/`, { waitUntil: 'networkidle' })
      await asked.page.screenshot({ path: `${dir}/t233-cookie-banner-${label}.png` })
      await asked.ctx.close()
    }
  }
} catch (error) {
  check('the script ran to the end', false, error instanceof Error ? error.message : String(error))
}
await browser.close()
process.exit(finish())
