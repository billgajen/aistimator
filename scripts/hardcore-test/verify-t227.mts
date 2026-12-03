// T-227 check: qolumns-app.js on other websites. No model is asked, nothing is sent.
// Run (local stack up: supabase, web; a browser: PLAYWRIGHT_DIR, see browser.mjs):
//   pnpm check:quick --only t227
//
// One host page on another origin, under a strict Content-Security-Policy, with a fake cookie banner and chat
// bubble and hostile CSS: the floating button (moved clear of both) and two forms, the whole code pasted twice
// and the script loaded again; the panel (fits the form, Esc, focus kept in), a phone, a single-page-app route
// change and a redrawn body, a wrong key (nothing visible), forged messages, the old widget.js snippets.
import path from 'node:path'
import { mkdirSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { ROOT, loadEnv, makeSupabase, sessionCookieHeader, http, expectOk, shortId, saveJson, runStamp } from './lib.mjs'
import { garageDoorsPackUS } from '../../apps/web/src/lib/vertical-packs/garage-doors-us'
import { embedSnippet } from '../../apps/web/src/lib/embed-snippet'

const cfg = loadEnv()
const sb = makeSupabase(cfg)
const outDir = path.join(ROOT, 'scripts/hardcore-test/results', `${runStamp()}-t227-${shortId()}`)
mkdirSync(outDir, { recursive: true })
const checks: Array<{ name: string; pass: boolean; detail?: unknown }> = []
const check = (name: string, pass: boolean, detail?: unknown) => {
  checks.push({ name, pass, detail })
  console.log(`${pass ? '✅' : '❌'} ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}`)
}
const section = (title: string) => console.log(`\n── ${title} ──`)
const origin = new URL(cfg.appUrl).origin

// ---------------------------------------------------------------- a business with one service
const id = shortId()
const email = `owner+t227-${id}@hardcore.test`
const user = await sb.createUser(email, `Hardcore-${id}-Aa1!`, 'Ridge Doors')
const session = await sb.signIn(email, `Hardcore-${id}-Aa1!`)
const cookieHeader = sessionCookieHeader(cfg, session)
const cookie = { Cookie: cookieHeader }
const setup = await http('POST', `${cfg.appUrl}/api/auth/setup-tenant`, { headers: cookie, body: { businessName: 'Ridge Doors' } })
const tenantId = (setup.ok ? setup.json.tenantId : (await sb.select('user_profiles', `id=eq.${user.id}&select=tenant_id`))[0].tenant_id) as string
expectOk('tenant', await http('PUT', `${cfg.appUrl}/api/tenant`, { headers: cookie, body: { region: 'US', currency: 'USD', taxEnabled: false, taxRate: 0, serviceAreaMode: 'none', serviceAreaValues: [] } }))
const KEY = (await sb.insert('tenant_sites', { tenant_id: tenantId, domain: 'localhost', tenant_key: `tkey_${shortId()}${shortId()}${shortId()}`, is_active: true })).tenant_key as string
const door = garageDoorsPackUS.services[0]!
expectOk('service', await http('POST', `${cfg.appUrl}/api/services`, {
  headers: cookie,
  body: {
    name: door.name, description: door.description, documentTypeDefault: 'instant_estimate',
    scopeIncludes: door.draft.scope.included, scopeExcludes: door.draft.scope.excluded, defaultAssumptions: door.draft.scope.assumptions,
    mediaConfig: { minPhotos: 0, maxPhotos: 4, photoGuidance: door.draft.media.photoGuidance, requiredAngles: [] },
    workSteps: door.draft.pricing.workSteps, expectedSignals: door.draft.expectedSignals,
    pricingRules: { baseFee: 0, minimumCharge: 0, addons: door.addons, multipliers: door.multipliers, workSteps: door.draft.pricing.workSteps },
    draftConfig: door.draft,
  },
}))
const BAD_KEY = `tkey_nobody${shortId()}`

// ---------------------------------------------------------------- the script and the status route
section('1. The script and the status route')
const script = await fetch(`${origin}/qolumns-app.js`)
const body = await script.text()
const gz = gzipSync(body).length
check('qolumns-app.js is served, small (under 8 KB gzipped), with the browser rule', script.status === 200 && gz < 8 * 1024 && /max-age=300/.test(script.headers.get('cache-control') ?? ''), { bytes: body.length, gzipped: gz })
const old = await fetch(`${origin}/widget.js`)
check('/widget.js answers with the same file', old.status === 200 && (await old.text()) === body)
check('no eval, no storage, no cookies in the script', !/\beval\(|new Function|localStorage|sessionStorage|document\.cookie|innerHTML/.test(body))
const good = await fetch(`${origin}/api/public/widget/status?tenantKey=${KEY}`, { headers: { Origin: 'https://example.org' } })
const goodJson = await good.json()
check('status: a live key is available, readable from any site', good.status === 200 && goodJson.available === true && good.headers.get('access-control-allow-origin') === '*', goodJson)
const bad = await (await fetch(`${origin}/api/public/widget/status?tenantKey=${BAD_KEY}`)).json()
check('status: a wrong key is not', bad.available === false, bad)

// ---------------------------------------------------------------- the host site
const NONCE = 'n0nce227'
const CSP = `default-src 'none'; script-src 'nonce-${NONCE}' ${origin}; frame-src ${origin}; connect-src ${origin}; style-src 'nonce-${NONCE}'; img-src 'self'`
const page = (main: string, after = '') => `<!doctype html><html><head><meta charset="utf-8"><title>Ridge Doors</title>
<style nonce="${NONCE}">
  body { margin: 0; font-family: Georgia, serif; }
  /* hostile CSS: none of it may reach the button or the forms */
  button { background: red !important; color: yellow !important; font-size: 40px !important; }
  div { box-sizing: content-box; }
  iframe { border: 9px solid red; }
  .cookie { position: fixed; left: 0; right: 0; bottom: 0; height: 80px; background: #333; z-index: 1000; }
  .chat { position: fixed; right: 20px; bottom: 20px; width: 60px; height: 60px; border-radius: 50%; background: #e33; z-index: 1001; }
  .spacer { height: 2600px; }
</style>
<script nonce="${NONCE}">
  window.__events = []; window.__csp = [];
  ['opened', 'closed', 'submitted'].forEach(function (n) { document.addEventListener('qolumns:' + n, function (e) { window.__events.push(n); }); });
  document.addEventListener('securitypolicyviolation', function (e) { window.__csp.push(e.violatedDirective + ' ' + e.blockedURI); });
</script>
</head><body><main id="main">${main}</main>
<div class="cookie"></div><div class="chat"></div>
${after}</body></html>`

const floatingTag = `<script src="${origin}/qolumns-app.js" data-tenant-key="${KEY}" data-mode="floating" data-color="#7a1fa2" data-offset="110" data-button-text="Price my door" async></script>`
const inlineDiv = (extra = '') => `<div data-qolumns-form data-tenant-key="${KEY}"${extra}></div>`
const twice = (s: string) => `${s}\n${s}`
const PAGES: Record<string, string> = {
  // floating + two forms (one far down), the whole code pasted twice
  '/all': page(`<h1>Ridge Doors</h1>${inlineDiv(' id="form1"')}<div class="spacer"></div><div id="form2" data-qolumns-form></div><div class="spacer"></div>`, twice(floatingTag) + `\n<script src="${origin}/qolumns-app.js" async></script>`),
  // a single-page app: the route changes, the body is redrawn
  '/spa': page(`<h1>Home</h1>`, `${floatingTag}
<script nonce="${NONCE}">
  window.goQuote = function () { history.pushState({}, '', '/spa/quote'); document.getElementById('main').innerHTML = '<h1>Quote</h1><div id="routed" data-qolumns-form data-tenant-key="${KEY}"></div>'; };
  window.redraw = function () { document.body.innerHTML = '<main id="main"><h1>Redrawn</h1></main>'; };
</script>`),
  // a wrong key: floating and a form with its own fallback link
  '/wrong': page(`<div id="wrongform" data-qolumns-form data-tenant-key="${BAD_KEY}"><a href="#">Ask us for a price</a></div>`, `<script src="${origin}/qolumns-app.js" data-tenant-key="${BAD_KEY}" data-mode="floating" async></script>`),
  // the code as copied before T-227 (widget.js, inline with a container), and the copy from today
  '/old': page(`<div id="qolumns-widget"></div>`, `<script src="${origin}/widget.js" data-tenant-key="${KEY}" data-mode="inline" data-container="#qolumns-widget" async></script>`),
  '/copied': page(embedSnippet({ appOrigin: origin, tenantKey: KEY, placement: 'inline' }), embedSnippet({ appOrigin: origin, tenantKey: KEY, placement: 'floating' })),
}
const hostServer = createServer((req, res) => {
  const html = PAGES[(req.url ?? '/').split('?')[0]!.replace(/^\/spa\/.*/, '/spa')] ?? '<!doctype html><p>none</p>'
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': CSP })
  res.end(html)
})
await new Promise<void>((resolve) => hostServer.listen(0, '127.0.0.1', resolve))
const HOST = `http://127.0.0.1:${(hostServer.address() as AddressInfo).port}`

const { browserDeps } = await import('./browser.mjs')
const { chromium, PNG } = browserDeps()
const browser = await chromium.launch()
type Page = Awaited<ReturnType<Awaited<ReturnType<typeof browser.newContext>>['newPage']>>
type Frame = ReturnType<Page['frames']>[number]

async function open(pathname: string, viewport = { width: 1280, height: 820 }) {
  const ctx = await browser.newContext({ viewport })
  const p = await ctx.newPage()
  const errors: string[] = [], warnings: string[] = []
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); if (m.type() === 'warning') warnings.push(m.text()) })
  p.on('pageerror', (e) => errors.push(String(e)))
  await p.goto(`${HOST}${pathname}`)
  return { p, ctx, errors, warnings }
}
const formFrames = (p: Page): Frame[] => p.frames().filter((f) => f.url().includes('/embed/'))
/** the fixed hosts at our stacking level: the floating button's (its shadow root is closed, so it is found by its place) */
const floatingHosts = (p: Page) => p.evaluate(() => [...document.querySelectorAll('body > div')].filter((d) => getComputedStyle(d).position === 'fixed' && getComputedStyle(d).zIndex === '2147483000').length)
const shot = (p: Page, name: string) => p.screenshot({ path: path.join(outDir, `${name}.png`) })
async function pixel(p: Page, x: number, y: number): Promise<[number, number, number]> {
  const png = PNG.sync.read(await p.screenshot())
  const scale = png.width / p.viewportSize()!.width
  const i = (Math.round(y * scale) * png.width + Math.round(x * scale)) * 4
  return [png.data[i], png.data[i + 1], png.data[i + 2]]
}
const near = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]!) < 24)
async function waitFor(fn: () => Promise<boolean>, ms = 20_000) {
  const end = Date.now() + ms
  while (Date.now() < end) { if (await fn().catch(() => false)) return true; await new Promise((r) => setTimeout(r, 200)) }
  return false
}
const frameHeight = (p: Page, sel: string) => p.evaluate((s) => (document.querySelector(s) as HTMLIFrameElement | null)?.getBoundingClientRect().height ?? 0, sel)

try {
  // ---------------------------------------------------------------- everything at once
  section('2. Floating + two forms, pasted twice, strict CSP, cookie banner and chat bubble')
  {
    const { p, errors } = await open('/all')
    const firstReady = await waitFor(async () => (await frameHeight(p, '#form1 iframe')) > 250 && (await p.evaluate(() => getComputedStyle(document.querySelector('#form1 iframe')!).opacity)) === '1')
    check('form 1 loads, shows (once ready) and takes the form\'s height', firstReady, await frameHeight(p, '#form1 iframe'))
    check('form 1 has exactly one frame, and the page\'s CSS does not reach it (no red border)', (await p.locator('#form1 iframe').count()) === 1 && (await p.evaluate(() => getComputedStyle(document.querySelector('#form1 iframe')!).borderTopWidth)) === '0px')
    const lazy = await p.evaluate(() => ({ frames: document.querySelectorAll('#form2 iframe').length, height: (document.querySelector('#form2') as HTMLElement).getBoundingClientRect().height }))
    check('form 2, far down the page, is not loaded yet but its room is kept (no jump)', lazy.frames === 0 && lazy.height >= 600, lazy)
    await p.evaluate(() => document.getElementById('form2')!.scrollIntoView())
    check('form 2 loads when scrolled near', await waitFor(async () => (await frameHeight(p, '#form2 iframe')) > 250))
    check('one floating button, though the code was pasted twice and the script loaded three times', (await floatingHosts(p)) === 1)
    await p.addScriptTag({ url: `${origin}/qolumns-app.js` })
    await p.waitForTimeout(800)
    check('loading the script once more doubles nothing', (await floatingHosts(p)) === 1 && (await p.locator('#form1 iframe').count()) === 1 && (await p.locator('#form2 iframe').count()) === 1 && formFrames(p).length === 2, formFrames(p).length)
    check('only one global: QolumnsWidget', await p.evaluate(() => typeof (window as unknown as { QolumnsWidget?: { version?: string } }).QolumnsWidget?.version === 'string'))

    await p.evaluate(() => window.scrollTo(0, 0))
    const vp = p.viewportSize()!
    // the button: 24 px from the right, 110 px from the bottom (clear of the 80 px banner and the bubble)
    // (the middle of its right-hand padding: the words never reach there)
    const at = { x: vp.width - 24 - 11, y: vp.height - 110 - 23 }
    const hit = await p.evaluate(({ x, y }) => { const el = document.elementFromPoint(x, y); return el ? `${el.tagName}.${el.className}` : null }, at)
    const colour = await pixel(p, at.x, at.y)
    check('the button sits above the cookie banner and clear of the chat bubble, in its own colour (the page\'s red !important does not reach it)', hit === 'DIV.' && near(colour, [0x7a, 0x1f, 0xa2]), { hit, colour })
    const banner = await pixel(p, 40, vp.height - 40)
    check('the cookie banner is still on top of its own strip', near(banner, [0x33, 0x33, 0x33]), banner)
    await shot(p, 'all-closed')

    await p.mouse.click(at.x, at.y)
    check('pressing it opens the panel (qolumns:opened)', await waitFor(async () => (await p.evaluate(() => (window as unknown as { __events: string[] }).__events.includes('opened')))))
    check('the panel\'s frame loads only now', await waitFor(async () => formFrames(p).length === 3))
    // the floating frame is the one whose element is not in #form1 or #form2
    let floatingFrame: Frame | null = null
    for (const f of formFrames(p)) {
      const inForm = await (await f.frameElement()).evaluate((el) => Boolean(el.closest('#form1, #form2')))
      if (!inForm) floatingFrame = f
    }
    check('the floating frame exists (in the closed shadow root)', floatingFrame !== null)
    await waitFor(async () => (await (await floatingFrame!.frameElement()).evaluate((el) => getComputedStyle(el).opacity)) === '1')
    await p.waitForTimeout(600)
    const box = await (await floatingFrame!.frameElement()).boundingBox()
    const content = await floatingFrame!.evaluate(() => document.querySelector('[data-testid="request-form"]')!.getBoundingClientRect().height)
    check('desktop: the panel fits the form (no empty area under it) and stays inside the screen', box !== null && Math.abs(box.height - content) <= 6 && box.y >= 0 && box.y + box.height <= vp.height, { frame: box?.height, content })
    await shot(p, 'all-open')

    // focus stays in the panel
    let outside = 0
    for (let i = 0; i < 25; i++) {
      await p.keyboard.press('Tab')
      const inPanel = await p.evaluate(() => { const a = document.activeElement; return Boolean(a && a.tagName === 'DIV' && getComputedStyle(a).zIndex === '2147483000') })
      if (!inPanel) outside++
    }
    check('Tab keeps focus inside the open panel', outside === 0, { outside })
    await floatingFrame!.locator('body').press('Escape')
    check('Esc inside the form closes it (qolumns:closed)', await waitFor(async () => (await p.evaluate(() => (window as unknown as { __events: string[] }).__events.includes('closed')))))

    // forged messages: from the page itself, and with our type names
    const before = await frameHeight(p, '#form1 iframe')
    await p.evaluate(() => window.postMessage({ type: 'qolumns-resize', height: 5 }, '*'))
    await p.evaluate(() => window.postMessage({ type: 'qolumns-submitted', quoteId: 'qte_forged' }, '*'))
    await p.waitForTimeout(400)
    check('a forged message (not from our origin and our frame) changes nothing', (await frameHeight(p, '#form1 iframe')) === before && !(await p.evaluate(() => (window as unknown as { __events: string[] }).__events.includes('submitted'))))
    const csp = await p.evaluate(() => (window as unknown as { __csp: string[] }).__csp)
    check('nothing broke the page\'s strict Content-Security-Policy', csp.length === 0, csp)
    check('no errors on the page', errors.length === 0, errors)
    check('no cookies and no storage left on the host page', await p.evaluate(() => document.cookie === '' && localStorage.length === 0 && sessionStorage.length === 0))
    await p.context().close()
  }

  // ---------------------------------------------------------------- a phone
  section('3. A phone')
  {
    const { p } = await open('/all', { width: 390, height: 780 })
    await waitFor(async () => (await floatingHosts(p)) === 1)
    await p.waitForTimeout(300)
    await p.mouse.click(390 - 24 - 11, 780 - 110 - 23)
    await waitFor(async () => formFrames(p).length >= 2)
    let floatingFrame: Frame | null = null
    for (const f of formFrames(p)) if (!(await (await f.frameElement()).evaluate((el) => Boolean(el.closest('#form1, #form2'))))) floatingFrame = f
    await p.waitForTimeout(1200)
    const box = floatingFrame ? await (await floatingFrame.frameElement()).boundingBox() : null
    check('the panel is full screen on a phone', box !== null && Math.round(box.width) === 390 && Math.round(box.y + box.height) === 780, box)
    await shot(p, 'phone-open')
    await p.keyboard.press('Escape')
    await p.context().close()
  }

  // ---------------------------------------------------------------- a single-page app
  section('4. Route change and a redrawn body')
  {
    const { p, errors } = await open('/spa')
    await waitFor(async () => (await floatingHosts(p)) === 1)
    await p.evaluate(() => (window as unknown as { goQuote: () => void }).goQuote())
    check('after a route change, the new page\'s form appears', await waitFor(async () => (await frameHeight(p, '#routed iframe')) > 250))
    await p.evaluate(() => (window as unknown as { redraw: () => void }).redraw())
    check('after the body is redrawn, the floating button is back (once)', await waitFor(async () => (await floatingHosts(p)) === 1))
    check('no errors on the page', errors.length === 0, errors)
    await p.context().close()
  }

  // ---------------------------------------------------------------- a wrong key
  section('5. A wrong key')
  {
    const { p, errors, warnings } = await open('/wrong')
    await p.waitForTimeout(3000)
    check('nothing is shown: no button, no frame, the site\'s own link stays', (await floatingHosts(p)) === 0 && (await p.locator('iframe').count()) === 0 && (await p.locator('#wrongform a').innerText()) === 'Ask us for a price')
    check('no error for a visitor, one console warning for the site\'s owner', errors.length === 0 && warnings.some((w) => w.startsWith('[qolumns]')), { errors, warnings })
    await shot(p, 'wrong-key')
    await p.context().close()
  }

  // ---------------------------------------------------------------- code copied before T-227, and today's
  section('6. The old widget.js snippet and today\'s copied code')
  {
    const { p, errors } = await open('/old')
    check('widget.js with data-mode="inline" and data-container still works', await waitFor(async () => (await frameHeight(p, '#qolumns-widget iframe')) > 250))
    check('no errors', errors.length === 0, errors)
    await p.context().close()
    const c = await open('/copied')
    check('the code the page copies today: the form and the button both appear', await waitFor(async () => (await frameHeight(c.p, '[data-qolumns-form] iframe')) > 250 && (await floatingHosts(c.p)) === 1))
    await shot(c.p, 'copied')
    await c.p.context().close()
  }

  // ---------------------------------------------------------------- the dashboard: "Get it live"
  section('7. Get it live, at desktop and phone width')
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    const w = viewport.width
    const ctx = await browser.newContext({ viewport })
    await ctx.addCookies(cookieHeader.split('; ').map((pair) => ({ name: pair.slice(0, pair.indexOf('=')), value: pair.slice(pair.indexOf('=') + 1), url: origin })))
    const p = await ctx.newPage()
    await p.goto(`${origin}/app/quote-link`)
    await p.getByTestId('live-tab-link').waitFor({ timeout: 30_000 })
    check(`${w}px: /app/quote-link leads to Get it live, with its three tabs`, p.url().includes('/app/get-it-live') && (await p.getByRole('tab').count()) === 3 && (await p.getByRole('heading', { level: 1 }).innerText()) === 'Get it live')
    await p.waitForTimeout(500)
    await p.screenshot({ path: path.join(outDir, `live-link-${w}.png`), fullPage: true })
    await p.getByTestId('live-tab-website').click()
    const code = await p.getByTestId('embed-code').innerText()
    check(`${w}px: the website tab's code is the floating script with this business's key`, code.includes(`data-tenant-key="${KEY}"`) && code.includes('/qolumns-app.js'))
    await p.getByTestId('look-inline').click()
    await p.getByTestId('builder-someone').click()
    check(`${w}px: "Someone else built it" gives a message holding the form's code`, (await p.getByTestId('web-person-message').innerText()).includes(`data-qolumns-form data-tenant-key="${KEY}"`))
    await p.getByTestId('builder-wordpress').click()
    await p.waitForTimeout(300)
    await p.screenshot({ path: path.join(outDir, `live-website-${w}.png`), fullPage: true })
    await p.getByTestId('live-tab-promote').click()
    check(`${w}px: Promote lists the five places, and WhatsApp quoting is not open yet`, (await p.locator('[data-testid^="promote-"]').count()) === 5 && /Releasing|Coming soon/.test(await p.getByTestId('whatsapp-quoting-mark').innerText()))
    await p.waitForTimeout(300)
    await p.screenshot({ path: path.join(outDir, `live-promote-${w}.png`), fullPage: true })
    if (w === 1280) {
      await p.goto(`${origin}/app/services?tab=fields`)
      await p.getByTestId('services-tab-fields').waitFor({ timeout: 30_000 })
      check('Services has the "Form fields" tab (the extra questions moved there)', (await p.getByTestId('services-tab-fields').getAttribute('aria-selected')) === 'true')
      await p.waitForTimeout(1500)
      await p.screenshot({ path: path.join(outDir, 'services-form-fields-1280.png'), fullPage: true })
    }
    await ctx.close()
  }
} finally {
  await browser.close()
  hostServer.close()
}

const failed = checks.filter((c) => !c.pass)
saveJson(outDir, 'checks.json', { checks })
console.log(`\n${checks.length - failed.length}/${checks.length} pass — ${outDir}`)
process.exit(failed.length ? 1 : 0)
