// T-162 live check: the product is called Qolumns.
// Run (local stack up: supabase with migration 40, web, worker):
//   npx tsx scripts/hardcore-test/verify-t162.mts
// With the pages and the embed code in a real browser as well:
//   PLAYWRIGHT_DIR=<folder with playwright> npx tsx scripts/hardcore-test/verify-t162.mts
// (playwright lives outside the repo: see scripts/hardcore-test/browser.mjs)
//
// 1. the name people read: page titles, the social image, the pages' own
//    HTML, the worker's answer, the email sender name, four rendered emails;
// 2. the embed code: the two loaders as served, and the snippet a business
//    copies;
// 3. the reserved quote-link names, and the link a business called "Qolumns"
//    gets;
// 4. (browser) home, login, the dashboard, the Quote link page, the public
//    request page, a customer quote page and the emails as a person sees
//    them; then the widget from the new snippet on another site's page:
//    inline, floating, iframe mode and the older iframe loader, with one real
//    request sent through it.
//
// "Qolumns" is what people read. Identifiers (ids, message types, the scope)
// are lower case. The earlier names must not show anywhere.
import path from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { ROOT, loadEnv, makeSupabase, sessionCookieHeader, http, expectOk, pollQuote, shortId, saveJson, runStamp, OLD_PRODUCT_NAMES } from './lib.mjs'
import { garageDoorsPackUS } from '../../apps/web/src/lib/vertical-packs/garage-doors-us'
import { PRODUCT_NAME, EMBED_NAMES } from '../../packages/shared/src/brand'
import { emailFromHeader } from '../../packages/shared/src/email-from'
import { customerQuoteEmail, reviewRequestEmail } from '../../apps/worker/src/email/templates'
import { generateQuoteAcceptedEmailHtml, generateRevisedQuoteEmailHtml } from '../../apps/web/src/lib/email-templates'
import { embedSnippet } from '../../apps/web/src/lib/embed-snippet'

const cfg = loadEnv()
const sb = makeSupabase(cfg)
const outDir = path.join(ROOT, 'scripts/hardcore-test/results', `${runStamp()}-t162-${shortId()}`)
mkdirSync(outDir, { recursive: true })
const checks: Array<{ name: string; pass: boolean; detail?: unknown }> = []
const check = (name: string, pass: boolean, detail?: unknown) => {
  checks.push({ name, pass, detail })
  console.log(`${pass ? '✅' : '❌'} ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}`)
}
const notChecked: string[] = []
const stalls: string[] = []
const section = (title: string) => console.log(`\n── ${title} ──`)

const NAME = 'Qolumns'
const [SECOND_NAME, FIRST_NAME] = OLD_PRODUCT_NAMES as [string, string]
const origin = new URL(cfg.appUrl).origin
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The earlier names found in something a person reads (any letter case) */
const oldNamesInText = (text: string): string[] => [
  ...(new RegExp(SECOND_NAME, 'i').test(text) ? [SECOND_NAME] : []),
  ...(new RegExp(`\\b${FIRST_NAME}\\b`, 'i').test(text) ? [FIRST_NAME] : []),
]
/**
 * The earlier names found in a page's source. The folder this repo sits in
 * can carry the first name (dev pages print file paths), so that path is
 * taken out first; "estimate" and names like EstimateWidget are not the brand.
 */
const oldNamesInSource = (source: string): string[] => {
  const cleaned = source.replace(new RegExp(escapeRe(ROOT), 'g'), '')
  return [
    ...(new RegExp(SECOND_NAME, 'i').test(cleaned) ? [SECOND_NAME] : []),
    ...(new RegExp(`\\b${FIRST_NAME}\\b`).test(cleaned) ? [FIRST_NAME] : []),
    ...(new RegExp(`@${FIRST_NAME.toLowerCase()}/|${FIRST_NAME.toLowerCase()}-(widget|resize|submitted|floating)|${FIRST_NAME}(Widget|Iframe)`).test(cleaned) ? ['an old identifier'] : []),
  ]
}
const titleOf = (html: string) => /<title>([^<]*)<\/title>/.exec(html)?.[1]?.replace(/&amp;/g, '&') ?? ''
const visible = (html: string) => html.replace(/<!--[\s\S]*?-->/g, '').replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ')
const get = async (pathname: string) => {
  const res = await fetch(`${cfg.appUrl}${pathname}`, { redirect: 'manual' })
  return { status: res.status, html: await res.text() }
}

// ====================================================================
section('1. The name people read')
// ====================================================================
check('PRODUCT_NAME is "Qolumns"', PRODUCT_NAME === NAME, PRODUCT_NAME)

const TITLED: Array<[string, RegExp]> = [
  ['/', /— Qolumns$/],
  ['/pricing', /^Pricing — Qolumns$/],
  ['/privacy', /^Privacy Policy — Qolumns$/],
  ['/terms', /^Terms of Service — Qolumns$/],
  ['/trades', /\| Qolumns$/],
  ['/painting', /\| Qolumns$/],
  ['/trades/garage-doors', /\| Qolumns$/],
]
for (const [pathname, pattern] of TITLED) {
  const page = await get(pathname)
  check(`${pathname}: the title ends with the name`, page.status === 200 && pattern.test(titleOf(page.html)), titleOf(page.html))
}
const PUBLIC_PAGES = ['/', '/features', '/pricing', '/trades', '/trades/garage-doors', '/trades/hvac', '/painting', '/privacy', '/terms', '/login', '/signup', '/demo']
for (const pathname of PUBLIC_PAGES) {
  const page = await get(pathname)
  const text = visible(page.html)
  check(`${pathname}: shows "Qolumns" and neither earlier name, in the text or the page source`,
    page.status === 200 && text.includes(NAME) && oldNamesInText(text).length === 0 && oldNamesInSource(page.html).length === 0,
    { status: page.status, text: oldNamesInText(text), source: oldNamesInSource(page.html) })
}
const privacy = visible((await get('/privacy')).html)
const terms = visible((await get('/terms')).html)
check('privacy: "businesses with a Qolumns account" (the article changed with the name)', privacy.includes('businesses with a Qolumns account'))
check('terms: "Qolumns provides software…" and "your use of Qolumns"', terms.includes('Qolumns provides software that lets your business') && (await get('/terms')).html.includes('The terms that govern your use of Qolumns.'))
const home = await get('/')
check('home: the footer says "© <year> Qolumns."', new RegExp(`© ${new Date().getFullYear()} Qolumns\\.`).test(visible(home.html)))
check('home: the social image text names Qolumns', /property="og:image:alt" content="Qolumns"/.test(home.html), /property="og:image:alt" content="([^"]*)"/.exec(home.html)?.[1])
// T-190: the social image is a static file now; its address is the one the home page names
const ogUrl = async (base: string) => /property="og:image" content="([^"]+)"/.exec(await (await fetch(`${base}/`)).text())?.[1] ?? `${base}/opengraph-image.png`
const og = await fetch(await ogUrl(cfg.appUrl))
const ogBytes = og.ok ? Buffer.from(await og.arrayBuffer()) : Buffer.alloc(0)
writeFileSync(path.join(outDir, 'opengraph-image.png'), ogBytes)
check('the social image is served (PNG, saved to the results folder)', og.ok && og.headers.get('content-type') === 'image/png' && ogBytes.length > 5000, ogBytes.length)

const workerUrl = process.env.WORKER_URL || 'http://localhost:8787'
const workerRoot = await fetch(`${workerUrl}/`).then(async (r) => ({ status: r.status, text: await r.text() })).catch((e: unknown) => ({ status: 0, text: String(e) }))
check('the worker answers "Qolumns worker"', workerRoot.status === 200 && workerRoot.text === 'Qolumns worker', workerRoot)

const ADDRESS = 'quotes@mail.example.com'
check('customer email sender: "Kent Painters via Qolumns"', emailFromHeader({ kind: 'customer', businessName: 'Kent Painters' }, ADDRESS) === `"Kent Painters via Qolumns" <${ADDRESS}>`, emailFromHeader({ kind: 'customer', businessName: 'Kent Painters' }, ADDRESS))
check('business email sender: "Qolumns"', emailFromHeader({ kind: 'business' }, ADDRESS) === `"Qolumns" <${ADDRESS}>`, emailFromHeader({ kind: 'business' }, ADDRESS))

const EMAILS: Record<string, string> = {
  'customer-estimate (worker)': customerQuoteEmail({
    customerName: 'Marlo Finch', businessName: 'Kent Painters', serviceName: 'Interior Painting',
    quoteViewUrl: `${cfg.appUrl}/q/qte_example?token=example`, total: '$825.00', currency: 'USD', awaitingConfirmation: true,
  }),
  'business-review-and-approve (worker)': reviewRequestEmail({
    businessName: 'Kent Painters', customerName: 'Marlo Finch', customerEmail: 'marlo.finch@example.com', serviceName: 'Interior Painting',
    quoteId: 'qte_example', total: '$825.00', approveUrl: `${cfg.appUrl}/approve/example`, dashboardUrl: `${cfg.appUrl}/app/quotes/qte_example`,
    holdLine: 'The customer can already see this as an estimate.',
  }),
  'customer-updated-quote (web)': generateRevisedQuoteEmailHtml({
    customerName: 'Marlo Finch', businessName: 'Kent Painters', serviceName: 'Interior Painting',
    quoteViewUrl: `${cfg.appUrl}/q/qte_example?token=example`, total: '$825.00',
  }),
  'business-quote-accepted (web)': generateQuoteAcceptedEmailHtml({
    businessName: 'Kent Painters', customerName: 'Marlo Finch', serviceName: 'Interior Painting',
    totalFormatted: '$825.00', dashboardUrl: `${cfg.appUrl}/app/quotes/qte_example`,
  }),
}
// T-183: the review email is from the product itself, so it carries the product's name at the top
// (where the logo will go) and no "Powered by" line. T-184: no email to the business has that line
// (those emails are from the product too); it is the customer's name they must show. Emails to a
// customer still say "Powered by Qolumns".
const toBusiness = (name: string) => name.startsWith('business-')
const mustSay = (name: string) => (name.startsWith('business-review-and-approve') ? 'Qolumns' : toBusiness(name) ? 'Marlo Finch' : 'Powered by Qolumns')
for (const [name, html] of Object.entries(EMAILS)) {
  writeFileSync(path.join(outDir, `email-${name.replace(/[^a-z]+/g, '-').replace(/-$/, '')}.html`), html)
  const text = visible(html)
  // T-190: an email to the business names the product in its logo's alt text
  check(`email, ${name}: says "${mustSay(name)}" and neither earlier name`, (text.includes(mustSay(name)) || html.includes(`alt="${mustSay(name)}"`)) && (!toBusiness(name) || !text.includes('Powered by')) && oldNamesInText(text).length === 0 && oldNamesInSource(html).length === 0, { text: oldNamesInText(text), source: oldNamesInSource(html) })
}

// ====================================================================
section('2. The embed code')
// ====================================================================
// T-227: widget.js was renamed qolumns-app.js; /widget.js still answers with the same file (a rewrite). The floating
// button is in a closed shadow root now, so it has no launcher or overlay id.
const widgetJs = await (await fetch(`${cfg.appUrl}/widget.js`)).text()
const appJs = await (await fetch(`${cfg.appUrl}/${EMBED_NAMES.appScript}`)).text()
const iframeJs = await (await fetch(`${cfg.appUrl}/iframe-loader.js`)).text()
check('widget.js is still served at /widget.js (the same file as qolumns-app.js), with the new names',
  widgetJs === appJs && [`'#${EMBED_NAMES.containerId}'`, `var GLOBAL = '${EMBED_NAMES.widgetGlobal}'`, `'${EMBED_NAMES.resizeMessage}'`, `'${EMBED_NAMES.submittedMessage}'`, `'qolumns:' + name`, `'${EMBED_NAMES.consolePrefix}'`].every((s) => widgetJs.includes(s)))
check('iframe-loader.js is still served at /iframe-loader.js, with the new names',
  [`'#${EMBED_NAMES.containerId}'`, `window.${EMBED_NAMES.iframeGlobal} = {`, `'${EMBED_NAMES.resizeMessage}'`, `'${EMBED_NAMES.submittedMessage}'`, `'${EMBED_NAMES.submittedEvent}'`, `'${EMBED_NAMES.consolePrefix} `].every((s) => iframeJs.includes(s)))
check('neither loader carries an earlier name or identifier', oldNamesInSource(widgetJs).length === 0 && oldNamesInSource(iframeJs).length === 0, [oldNamesInSource(widgetJs), oldNamesInSource(iframeJs)])
const inlineSnippet = embedSnippet({ appOrigin: origin, tenantKey: 'tkey_example', placement: 'inline', experience: 'form' })
const floatingSnippet = embedSnippet({ appOrigin: origin, tenantKey: 'tkey_example', placement: 'floating', experience: 'form' })
check('the inline snippet: "<!-- Qolumns Widget (Inline) -->", a data-qolumns-form div with the key, /qolumns-app.js',
  inlineSnippet.includes('<!-- Qolumns Widget (Inline) -->') && inlineSnippet.includes('<div data-qolumns-form data-tenant-key="tkey_example"></div>') && inlineSnippet.includes(`${origin}/${EMBED_NAMES.appScript}`))
check('the floating snippet: "<!-- Qolumns Widget (Floating) -->"', floatingSnippet.includes('<!-- Qolumns Widget (Floating) -->') && floatingSnippet.includes('data-mode="floating"'))

// ====================================================================
section('3. Reserved quote-link names')
// ====================================================================
async function business(name: string) {
  const id = shortId()
  const email = `owner+t162-${id}@hardcore.test`
  const user = await sb.createUser(email, `Hardcore-${id}-Aa1!`, name)
  const session = await sb.signIn(email, `Hardcore-${id}-Aa1!`)
  const cookieHeader = sessionCookieHeader(cfg, session)
  const cookie = { Cookie: cookieHeader }
  const setup = await http('POST', `${cfg.appUrl}/api/auth/setup-tenant`, { headers: cookie, body: { businessName: name } })
  const tenantId = (setup.ok ? setup.json.tenantId : (await sb.select('user_profiles', `id=eq.${user.id}&select=tenant_id`))[0].tenant_id) as string
  expectOk('tenant', await http('PUT', `${cfg.appUrl}/api/tenant`, {
    headers: cookie,
    body: { region: 'US', currency: 'USD', taxEnabled: false, taxRate: 0, serviceAreaMode: 'none', serviceAreaValues: [] },
  }))
  const site = await sb.insert('tenant_sites', { tenant_id: tenantId, domain: 'localhost', tenant_key: `tkey_${shortId()}${shortId()}${shortId()}`, is_active: true })
  const slug = (await sb.select('tenants', `id=eq.${tenantId}&select=slug`))[0].slug as string
  return { cookie, cookieHeader, tenantId, tenantKey: site.tenant_key as string, name, email, slug }
}
type Biz = Awaited<ReturnType<typeof business>>

const a = await business('Kent Painters')
const namesake = await business('Qolumns')
const reservedRows = (await sb.select('reserved_slugs', `slug=in.(qolumns,qolums,${SECOND_NAME.toLowerCase()},${FIRST_NAME.toLowerCase()})&select=slug`)) as Array<{ slug: string }>
check('the database reserves qolumns and qolums, and still both earlier names', reservedRows.length === 4, reservedRows.map((r) => r.slug).sort())
for (const word of ['qolumns', 'qolums', SECOND_NAME.toLowerCase()]) {
  const res = await http('GET', `${cfg.appUrl}/api/tenant/slug?check=${word}`, { headers: a.cookie })
  check(`a business cannot pick "${word.slice(0, 4)}…" as its quote link (reserved)`, res.ok && res.json.check?.available === false && res.json.check?.reason === 'reserved', res.json.check)
}
const taken = await http('PUT', `${cfg.appUrl}/api/tenant/slug`, { headers: a.cookie, body: { slug: 'qolumns' } })
check('…and the change itself is refused', !taken.ok && (await sb.select('tenants', `id=eq.${a.tenantId}&select=slug`))[0].slug === a.slug, { status: taken.status, code: taken.json?.error?.code })
check('a business called "Qolumns" gets a link of its own, not the reserved word', namesake.slug !== 'qolumns' && namesake.slug.startsWith('qolumns'), namesake.slug)
for (const word of ['qolumns', 'qolums']) {
  const page = await get(`/quote/${word}`)
  check(`/quote/${word} is nobody's page (404)`, page.status === 404, page.status)
}

// One service, and one request through the real pipeline, for the pages below
const door = garageDoorsPackUS.services[0]!
const created = expectOk('service', await http('POST', `${cfg.appUrl}/api/services`, {
  headers: a.cookie,
  body: {
    name: door.name, description: door.description, documentTypeDefault: 'instant_estimate',
    scopeIncludes: door.draft.scope.included, scopeExcludes: door.draft.scope.excluded, defaultAssumptions: door.draft.scope.assumptions,
    mediaConfig: { minPhotos: 0, maxPhotos: 4, photoGuidance: door.draft.media.photoGuidance, requiredAngles: [] },
    workSteps: door.draft.pricing.workSteps, expectedSignals: door.draft.expectedSignals,
    pricingRules: { baseFee: 0, minimumCharge: 0, addons: door.addons, multipliers: door.multipliers, workSteps: door.draft.pricing.workSteps },
    draftConfig: door.draft,
  },
}))
const serviceId = created.service.id as string
const doorAnswers = [
  { fieldId: '_project_description', value: 'New garage door please, single steel one' },
  { fieldId: 'door_size', value: 'Single (8 or 9 ft wide, 7 ft tall)' },
  { fieldId: 'door_style', value: 'Steel, non-insulated' },
]
async function submit(biz: Biz, customer: { name: string; email: string }) {
  // Locally the request waits for the whole pipeline, and an AI call there can
  // stall. One retry, then carry on; a second stall fails the run.
  const post = () => http('POST', `${cfg.appUrl}/api/public/quotes`, {
    body: { tenantKey: biz.tenantKey, serviceId, customer, job: { postcodeOrZip: '63021', answers: doorAnswers }, source: { type: 'widget' } },
    timeoutMs: 150_000,
  })
  let posted
  try {
    posted = await post()
  } catch (error) {
    stalls.push(`${customer.name}: ${error instanceof Error ? error.message : String(error)}`)
    console.log(`⏳ the submission for ${customer.name} stalled; retrying once`)
    posted = await post()
  }
  const res = expectOk('submit', posted)
  const token = new URL(res.quoteViewUrl).searchParams.get('token')!
  await pollQuote(cfg, res.quoteId, token)
  return { id: res.quoteId as string, token, viewUrl: res.quoteViewUrl as string }
}
const quote = await submit(a, { name: 'Marlo Finch', email: 'marlo.finch@example.com' })
const publicQuote = await http('GET', `${cfg.appUrl}/api/public/quotes/${quote.id}?token=${quote.token}`)
check('a request priced after the rename (the pipeline runs under the new package names)', publicQuote.ok && Number(publicQuote.json.pricing?.total) > 0, publicQuote.json.pricing?.total)
check('the public quote carries no earlier name', oldNamesInText(JSON.stringify(publicQuote.json)).length === 0)

// ====================================================================
// 4. The pages and the embed code, in a browser (needs PLAYWRIGHT_DIR)
// ====================================================================
if (!process.env.PLAYWRIGHT_DIR) {
  notChecked.push('The pages as a person sees them (home, login, dashboard, Quote link, the request page, a customer quote page, the emails) and the widget from the new snippet in inline, floating and iframe modes: set PLAYWRIGHT_DIR to run the browser pass. The served HTML, the loaders and the snippet are checked above.')
} else {
  section('4. The pages (browser)')
  const { browserDeps } = await import('./browser.mjs')
  const { chromium } = browserDeps()
  const browser = await chromium.launch()
  const contextFor = async (biz: Biz | null, viewport = { width: 1440, height: 1000 }) => {
    const ctx = await browser.newContext({ viewport })
    if (biz) {
      await ctx.addCookies(biz.cookieHeader.split('; ').map((pair) => {
        const at = pair.indexOf('=')
        return { name: pair.slice(0, at), value: pair.slice(at + 1), url: origin }
      }))
    }
    return ctx
  }
  type Ctx = Awaited<ReturnType<typeof contextFor>>
  type Page = Awaited<ReturnType<Ctx['newPage']>>
  const shot = (p: Page, name: string) => p.screenshot({ path: path.join(outDir, `${name}.png`), fullPage: true })
  const settle = async (p: Page) => { await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(600) }
  /** What a person reads on the page: its text, its tab title and the words on its controls */
  const read = async (p: Page) => p.evaluate(() => [
    document.title,
    document.body.innerText,
    ...[...document.querySelectorAll('[aria-label],[title],[alt],[placeholder]')].map((el) => ['aria-label', 'title', 'alt', 'placeholder'].map((at) => el.getAttribute(at) ?? '').join(' ')),
  ].join('\n'))
  const pageCheck = async (p: Page, label: string, file: string, mustShow = NAME) => {
    await settle(p)
    const text = await read(p)
    await shot(p, file)
    check(`${label}: shows "${mustShow}" and neither earlier name`, text.includes(mustShow) && oldNamesInText(text).length === 0, { old: oldNamesInText(text) })
    return text
  }

  const anon = await contextFor(null)
  const signedIn = await contextFor(a)
  {
    const p = await anon.newPage()
    await p.goto(`${cfg.appUrl}/`)
    await pageCheck(p, 'home', 'home')
    // T-190: the header's wordmark is the drawing, read as the name
    check('home: the header and the footer both say Qolumns', (await p.locator('nav svg[data-testid=wordmark]').first().getAttribute('aria-label')) === NAME && (await p.locator('footer').innerText()).includes(`© ${new Date().getFullYear()} Qolumns.`))
    await p.goto(`${cfg.appUrl}/login`)
    await pageCheck(p, 'login', 'login')
    // T-199: a business on the free start works like Pro, which carries no "Powered by" or "Prepared with" line.
    // These two pages are checked for a business on a plan that keeps the lines (Starter); the row goes again after.
    await sb.insert('subscriptions', { tenant_id: a.tenantId, plan_id: 'plan_us_starter', status: 'active' })
    await p.goto(`${cfg.appUrl}/quote/${a.slug}`)
    await pageCheck(p, 'the public request page (/quote/<slug>)', 'request-page', 'Powered by Qolumns')
    await p.goto(quote.viewUrl)
    await p.waitForFunction(() => /\$\d/.test(document.body.innerText), null, { timeout: 30_000 }).catch(() => {})
    await pageCheck(p, 'a customer quote page', 'customer-quote-page', 'Prepared with Qolumns')
    await fetch(`${cfg.supabaseUrl}/rest/v1/subscriptions?tenant_id=eq.${a.tenantId}`, { method: 'DELETE', headers: { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` } })
    await p.close()
  }
  {
    const p = await signedIn.newPage()
    await p.goto(`${cfg.appUrl}/app`)
    const homeText = await pageCheck(p, 'dashboard Home', 'dashboard-home')
    check('dashboard Home is the signed-in page (the business name shows)', homeText.includes('Kent Painters'))
    await p.goto(`${cfg.appUrl}/app/quotes/${quote.id}`)
    await pageCheck(p, 'a quote in the dashboard', 'dashboard-quote')
    // T-227: the page is "Get it live"; the code is on its "Add to your website" tab (floating first)
    await p.goto(`${cfg.appUrl}/app/get-it-live`)
    await pageCheck(p, 'the Get it live page', 'dashboard-quote-link')
    await p.getByRole('tab', { name: 'Add to your website' }).click()
    await p.waitForTimeout(300)
    const floatingText = await read(p)
    check('the Get it live page offers the new floating snippet', floatingText.includes('<!-- Qolumns Widget (Floating) -->') && floatingText.includes(`data-tenant-key="${a.tenantKey}"`))
    await p.getByRole('radio', { name: /Form on a page/ }).click()
    await p.waitForTimeout(300)
    const linkText = await read(p)
    check('…and the inline one', linkText.includes('<!-- Qolumns Widget (Inline) -->') && linkText.includes(`<div data-qolumns-form data-tenant-key="${a.tenantKey}"></div>`))
    await p.close()
  }
  for (const [name, html] of Object.entries(EMAILS)) {
    const p = await anon.newPage()
    await p.setContent(html)
    await pageCheck(p, `email as it renders, ${name}`, `email-${name.replace(/[^a-z]+/g, '-').replace(/-$/, '')}`, mustSay(name))
    await p.close()
  }

  section('5. The widget from the new snippet, on another site (browser)')
  // A business's own website: a different address from ours (another host and
  // port), serving a page with the snippet exactly as the Quote link page
  // gives it. A small local server, because a browser will not let a made-up
  // public address load scripts from localhost.
  let hostBody = ''
  const hostPage = () => `<!doctype html><html><head><meta charset="utf-8"><title>Kent Painters</title></head><body><h1>Kent Painters</h1>
<script>
  window.__events = [];
  document.addEventListener(${JSON.stringify(EMBED_NAMES.submittedEvent)}, function (e) { window.__events.push({ name: 'new', detail: e.detail }); });
  document.addEventListener(${JSON.stringify(`${FIRST_NAME.toLowerCase()}:submitted`)}, function (e) { window.__events.push({ name: 'old', detail: e.detail }); });
</script>
${hostBody}</body></html>`
  const hostServer = createServer((_req, res) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(hostPage()) })
  await new Promise<void>((resolve) => hostServer.listen(0, '127.0.0.1', resolve))
  const HOST = `http://127.0.0.1:${(hostServer.address() as AddressInfo).port}`
  check('the other site is a different origin from the app', new URL(HOST).origin !== origin, [HOST, origin])
  const openHost = async (ctx: Ctx, body: string) => {
    hostBody = body
    const p = await ctx.newPage()
    const errors: string[] = []
    // T-227: the script says what is wrong in one console warning
    p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()) })
    await p.goto(`${HOST}/`)
    return { p, errors }
  }
  const FIRST_STEP = 'Where should we send your estimate?'
  const oldGlobals = (p: Page) => p.evaluate(([w, i]) => [typeof (window as unknown as Record<string, unknown>)[w!], typeof (window as unknown as Record<string, unknown>)[i!]], [`${FIRST_NAME}Widget`, `${FIRST_NAME}Iframe`])

  // --- inline, and one real request through it
  {
    const snippet = embedSnippet({ appOrigin: origin, tenantKey: a.tenantKey, placement: 'inline', experience: 'form' })
    const { p } = await openHost(anon, snippet)
    // T-227: the form's place is the div with data-qolumns-form; the frame's address also names the site (parentOrigin)
    const frameEl = p.locator('[data-qolumns-form] iframe')
    await frameEl.waitFor({ timeout: 20_000 })
    const frame = p.frameLocator('[data-qolumns-form] iframe')
    await frame.getByText(FIRST_STEP).waitFor({ timeout: 30_000 })
    check('inline: the form shows inside the data-qolumns-form div on the other site', ((await frameEl.getAttribute('src')) ?? '').startsWith(`${origin}/embed/${a.tenantKey}`), await frameEl.getAttribute('src'))
    // (the space kept free while it loads, min-height, is let go only when the qolumns-resize message arrives)
    await p.waitForFunction(() => { const f = document.querySelector('[data-qolumns-form] iframe') as HTMLIFrameElement; return f.parentElement!.style.minHeight === '0px' && parseInt(f.style.height || '0', 10) > 250 }, null, { timeout: 15_000 }).catch(() => {})
    const height = await frameEl.evaluate((el) => `${(el as HTMLIFrameElement).style.height} ${(el.parentElement as HTMLElement).style.minHeight}`)
    check('inline: the frame takes the form’s height (the qolumns-resize message arrived)', parseInt(height || '0', 10) > 250 && height.endsWith(' 0px'), height)
    check('inline: window.QolumnsWidget is there and the earlier globals are not', (await p.evaluate(() => typeof (window as unknown as { QolumnsWidget?: { init?: unknown } }).QolumnsWidget?.init)) === 'function' && (await oldGlobals(p)).every((t) => t === 'undefined'), await oldGlobals(p))
    await shot(p, 'embed-inline')

    await frame.getByLabel('Your name').fill('Rowan Vale')
    await frame.getByLabel('Email').fill('rowan.vale@example.com')
    await frame.getByRole('button', { name: 'Continue' }).click()
    await frame.getByText('About the job').waitFor({ timeout: 15_000 })
    // T-171: a question with two to five choices is rows to tap; a longer list keeps its picker
    for (const group of await frame.locator('[data-testid=tap-rows]').all()) await group.locator('[data-testid=tap-row]').first().click()
    for (const select of await frame.locator('select').all()) await select.selectOption({ index: 1 })
    await frame.getByRole('button', { name: 'Continue' }).click()
    await frame.getByText('Photos & Documents').waitFor({ timeout: 15_000 })
    await frame.getByRole('button', { name: 'Continue' }).click()
    await frame.getByLabel('ZIP code').fill('63021')
    await frame.getByRole('button', { name: 'Get my estimate' }).click()
    const arrived = await p.waitForFunction(() => (window as unknown as { __events: unknown[] }).__events.length > 0, null, { timeout: 240_000 }).then(() => true).catch(() => false)
    const events = await p.evaluate(() => (window as unknown as { __events: Array<{ name: string; detail: { quoteId?: string; quoteViewUrl?: string; tenantKey?: string } }> }).__events)
    check('inline: a request sent through it reaches the site as the "qolumns:submitted" event, with the quote', arrived && events.length === 1 && events[0]!.name === 'new' && events[0]!.detail.tenantKey === a.tenantKey && /^qte_/.test(events[0]!.detail.quoteId ?? '') && (events[0]!.detail.quoteViewUrl ?? '').includes('/q/'), events.map((e) => [e.name, e.detail.quoteId]))
    check('inline: the earlier event name is not sent', !events.some((e) => e.name === 'old'))
    await shot(p, 'embed-inline-submitted')
    await p.close()
  }

  // --- floating
  {
    const snippet = embedSnippet({ appOrigin: origin, tenantKey: a.tenantKey, placement: 'floating', experience: 'form' })
    const { p, errors } = await openHost(anon, snippet)
    // T-227: the button is in a closed shadow root (no ids to find): its host is the fixed element at our stacking
    // level, and the form's frame is found among the page's frames by its address
    const hostCount = () => p.evaluate(() => [...document.querySelectorAll('body > div')].filter((d) => getComputedStyle(d).position === 'fixed' && getComputedStyle(d).zIndex === '2147483000').length)
    await p.waitForFunction(() => [...document.querySelectorAll('body > div')].some((d) => getComputedStyle(d).position === 'fixed' && getComputedStyle(d).zIndex === '2147483000'), null, { timeout: 20_000 })
    check('floating: the button shows (one host, its shadow root closed to the page)', (await hostCount()) === 1)
    await p.evaluate(() => (window as unknown as { QolumnsWidget: { open: () => void } }).QolumnsWidget.open())
    const floatingFrame = async () => { for (let i = 0; i < 60; i++) { const f = p.frames().find((fr) => fr.url().includes(`/embed/${a.tenantKey}`)); if (f) return f; await p.waitForTimeout(500) } return null }
    const fFrame = await floatingFrame()
    await fFrame?.getByText(FIRST_STEP).waitFor({ timeout: 30_000 })
    const shown = async () => (fFrame ? (await (await fFrame.frameElement()).evaluate((el) => el.getBoundingClientRect().width > 0)) : false)
    check('floating: opening it shows the form in its panel', Boolean(fFrame) && (await shown()))
    await shot(p, 'embed-floating-open')
    await p.evaluate(() => (window as unknown as { QolumnsWidget: { close: () => void } }).QolumnsWidget.close())
    check('floating: QolumnsWidget.close() closes it', !(await shown()) && (await hostCount()) === 1)
    await p.evaluate(() => (window as unknown as { QolumnsWidget: { open: () => void } }).QolumnsWidget.open())
    check('floating: QolumnsWidget.open() opens it again', await shown())
    await p.evaluate(() => (window as unknown as { QolumnsWidget: { init: (c: object) => void } }).QolumnsWidget.init({}))
    await p.waitForTimeout(200)
    check('the loader’s console messages start with [qolumns]', errors.some((e) => e.startsWith('[qolumns] QolumnsWidget.init needs a valid tenantKey')), errors)
    check('floating: the earlier globals and ids are gone', (await oldGlobals(p)).every((t) => t === 'undefined') && (await p.locator(`#${FIRST_NAME.toLowerCase()}-floating-launcher`).count()) === 0)
    await p.close()
  }

  // --- iframe mode of widget.js, in a container the site names itself
  {
    const { p } = await openHost(anon, `<div id="my-quote-form"></div>
<script src="${origin}/widget.js" data-tenant-key="${a.tenantKey}" data-mode="iframe" data-container="#my-quote-form" async></script>`)
    const frame = p.frameLocator('#my-quote-form iframe')
    await frame.getByText(FIRST_STEP).waitFor({ timeout: 30_000 })
    await p.waitForFunction(() => parseInt((document.querySelector('#my-quote-form iframe') as HTMLIFrameElement).style.height || '0', 10) > 250, null, { timeout: 15_000 }).catch(() => {})
    const height = await p.locator('#my-quote-form iframe').evaluate((el) => (el as HTMLIFrameElement).style.height)
    check('iframe mode (widget.js): the form shows in the site’s own container and takes its height', parseInt(height || '0', 10) > 250, height)
    await shot(p, 'embed-iframe-mode')
    await p.close()
  }

  // --- the older iframe-loader.js
  {
    const { p } = await openHost(anon, `<div id="qolumns-widget"></div>
<script src="${origin}/iframe-loader.js" data-tenant-key="${a.tenantKey}" async></script>`)
    const frame = p.frameLocator('#qolumns-widget iframe')
    await frame.getByText(FIRST_STEP).waitFor({ timeout: 30_000 })
    await p.waitForFunction(() => parseInt((document.querySelector('#qolumns-widget iframe') as HTMLIFrameElement).style.height || '0', 10) > 250, null, { timeout: 15_000 }).catch(() => {})
    const height = await p.locator('#qolumns-widget iframe').evaluate((el) => (el as HTMLIFrameElement).style.height)
    const api = await p.evaluate((key) => {
      const g = (window as unknown as { QolumnsIframe?: { init?: unknown; iframes?: Record<string, unknown> } }).QolumnsIframe
      return { init: typeof g?.init, has: Boolean(g?.iframes?.[key]) }
    }, a.tenantKey)
    check('iframe-loader.js: mounts into #qolumns-widget by default, takes its height, and exposes window.QolumnsIframe', parseInt(height || '0', 10) > 250 && api.init === 'function' && api.has && (await oldGlobals(p)).every((t) => t === 'undefined'), { height, api })
    await shot(p, 'embed-iframe-loader')
    await p.close()
  }

  // --- a page still carrying the earlier container id gets nothing (clean rename, no alias)
  {
    const { p, errors } = await openHost(anon, `<div id="${FIRST_NAME.toLowerCase()}-widget"></div>
<script src="${origin}/widget.js" data-tenant-key="${a.tenantKey}" data-mode="inline" async></script>`)
    await p.waitForTimeout(1500)
    // T-227: qolumns-app.js looks only for #qolumns-widget (or a data-qolumns-form div) and, finding neither, shows nothing
    check('the earlier container id is not served: no form', (await p.locator('iframe').count()) === 0 && !errors.some((e) => new RegExp(FIRST_NAME, 'i').test(e)), errors)
    await p.close()
  }

  await browser.close()
  hostServer.close()
}

// ====================================================================
const failed = checks.filter((c) => !c.pass)
saveJson(outDir, 'checks.json', { checks, notChecked, stalls })
if (stalls.length) console.log(`\nStalled and retried:\n${stalls.map((s) => `  • ${s}`).join('\n')}`)
if (notChecked.length) console.log(`\nNot checked here:\n${notChecked.map((s) => `  • ${s}`).join('\n')}`)
console.log(`\n${checks.length - failed.length}/${checks.length} pass — ${outDir}`)
process.exit(failed.length ? 1 : 0)
