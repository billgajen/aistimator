// T-236 — What ad visitors do on our marketing pages.
// Runs against the `t236` set (scripts/checks/manifest.mjs): the BUILT web app with stand-in ids for the Meta Pixel and
// Microsoft Clarity. Nothing reaches Meta, Microsoft or Vercel: the browser answers the pixel's script, Clarity's tag
// and Vercel's analytics script with stand-ins that record what they are given, and refuses every other address of
// theirs. The site is opened under a name that is not "localhost" (the browser maps it to this machine), because page
// views and their named events are off on localhost. No model is asked.
//
//   A  a US visitor on a phone: one PageView on the first page; one more for each move inside the site (a <Link>);
//      Clarity added after the page has loaded, told analytics yes and ads no; a main button's press sends
//      cta_click {cta:'hero'} and ONE StartSignup to the pixel and to our route with the same event id; the sign-up
//      page then and after a reload sends no second one; the sign-up form is masked for Clarity
//   B  which button: hero, closing, nav, menu and footer each named as such
//   C  a guide video: video_play, video_half and video_end once each; the counter's filter drops an unknown name and
//      a property off the list in the browser too
//   D  a visitor who is asked (UK/EU): nothing before a choice; "Accept" on the sign-up page loads the pixel and
//      Clarity and sends StartSignup; "Reject" loads nothing
//   E  Global Privacy Control: nothing loads and nothing is sent
//   F  never on the log-in page or a customer's quote page
//   G  the route: StartSignup accepted, GPC holds it back, an unknown event refused
import { h, finish } from './t201/harness.mts'
import { browserDeps } from './browser.mjs'

const { app, check, section } = h
const PIXEL_ID = '236000000000001'
const CLARITY_ID = 't236standin'
const HOST = 'site.t236.test'
const SITE = app.replace('localhost', HOST).replace('127.0.0.1', HOST)

/** The pixel's script, stood in for: every fbq call, in order (the snippet queues them until the script is there) */
const FB = `(function(){var f=window.fbq;var seen=window.__fb={calls:[]};var rec=function(a){seen.calls.push(JSON.parse(JSON.stringify(Array.prototype.slice.call(a))))};(f.queue||[]).forEach(rec);f.queue=[];f.callMethod=function(){rec(arguments)}})();`
/** Clarity's tag, stood in for: when it arrived (against the page's load), and the calls queued for it */
const CLARITY = `(function(){var c=window.clarity;var nav=performance.getEntriesByType('navigation')[0];window.__clarity={at:performance.now(),loadEnd:nav?nav.loadEventEnd:-1,queued:((c&&c.q)||[]).map(function(a){return JSON.parse(JSON.stringify(Array.prototype.slice.call(a)))})}})();`
/** Vercel's analytics script, stood in for: it hands each event to the page's filter (beforeSend) as the real one does */
const VA = `(function(){var q=window.vaq||[];var bs=null;var seen=window.__va={events:[],pageviews:[],dropped:0};function send(ev){var out=bs?bs(ev):ev;if(!out){seen.dropped++;return}if(out.type==='pageview')seen.pageviews.push(out.url);else seen.events.push(out.payload)}function va(cmd,arg){if(cmd==='beforeSend')bs=arg;else if(cmd==='event')send({type:'event',url:location.href,payload:{name:arg.name,data:arg.data}});else if(cmd==='pageview')send({type:'pageview',url:location.href})}window.va=va;q.forEach(function(a){va(a[0],a[1])})})();`

const { chromium } = browserDeps()
const browser = await chromium.launch({ args: [`--host-resolver-rules=MAP ${HOST} 127.0.0.1`] })

type Page = import('playwright').Page
type Sent = { eventName?: string; eventId?: string; email?: string; pageUrl?: string }
async function visitor(opts: { phone?: boolean; cookies?: Array<{ name: string; value: string }>; gpc?: boolean } = {}) {
  const ctx = await browser.newContext({
    viewport: opts.phone === false ? { width: 1280, height: 900 } : { width: 390, height: 844 },
    isMobile: opts.phone !== false,
    hasTouch: opts.phone !== false,
    reducedMotion: 'reduce',
  })
  const asked = { pixel: 0, clarity: [] as string[], va: 0 }
  // the blocks first: of two routes that match, the one added LAST answers, so the stand-ins below win over these
  for (const blocked of ['https://*.clarity.ms/**', 'https://*.facebook.com/**', 'https://cdn.affonso.io/**', 'https://api.affonso.io/**', '**/_vercel/insights/**']) {
    await ctx.route(blocked, (route) => route.abort())
  }
  await ctx.route('https://connect.facebook.net/**', (route) => {
    asked.pixel++
    return route.fulfill({ status: 200, contentType: 'application/javascript', body: FB })
  })
  await ctx.route('https://www.clarity.ms/tag/**', (route) => {
    asked.clarity.push(route.request().url())
    return route.fulfill({ status: 200, contentType: 'application/javascript', body: CLARITY })
  })
  await ctx.route('**/_vercel/insights/script.js', (route) => {
    asked.va++
    return route.fulfill({ status: 200, contentType: 'application/javascript', body: VA })
  })
  if (opts.cookies?.length) await ctx.addCookies(opts.cookies.map((c) => ({ ...c, url: SITE })))
  if (opts.gpc) await ctx.addInitScript({ content: "try{Object.defineProperty(navigator,'globalPrivacyControl',{get:function(){return true},configurable:true})}catch(e){}" })
  const page = await ctx.newPage()
  const errors: string[] = []
  const sent: Sent[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (r.url().endsWith('/api/marketing/event') && r.method() === 'POST') sent.push(JSON.parse(r.postData() ?? '{}') as Sent)
  })
  return { ctx, page, asked, errors, sent }
}

const fbCalls = async (page: Page) => ((await page.evaluate(() => (window as unknown as { __fb?: { calls: unknown[][] } }).__fb?.calls ?? null)) as unknown[][] | null)
const count = (calls: unknown[][] | null, ...head: string[]) => (calls ?? []).filter((c) => head.every((part, i) => c[i] === part)).length
const vaSeen = async (page: Page) => (await page.evaluate(() => (window as unknown as { __va?: unknown }).__va ?? null)) as { events: Array<{ name: string; data: Record<string, string> }>; pageviews: string[]; dropped: number } | null
const settle = (page: Page, ms = 1500) => page.waitForTimeout(ms)
async function pixelThere(page: Page, ms = 8000) {
  await page.waitForFunction(() => Boolean((window as unknown as { __fb?: unknown }).__fb), null, { timeout: ms }).catch(() => undefined)
}
async function clarityThere(page: Page, ms = 8000) {
  await page.waitForFunction(() => Boolean((window as unknown as { __clarity?: unknown }).__clarity), null, { timeout: ms }).catch(() => undefined)
}

try {
  // -------------------------------------------------------------------------
  section('A. A US visitor on a phone: page changes, Clarity, the main button and StartSignup')
  {
    const v = await visitor()
    const first = await v.page.goto(`${SITE}/pricing`, { waitUntil: 'load' })
    check('the site answers under a name that is not localhost', first?.status() === 200, first?.status())
    check('the page itself names no Clarity script (it is added later, from the code)', !/<script[^>]+clarity\.ms/.test((await first?.text()) ?? ''))
    await pixelThere(v.page)
    await clarityThere(v.page)
    let calls = await fbCalls(v.page)
    check('the pixel: our id, and ONE PageView on the first page', count(calls, 'init', PIXEL_ID) === 1 && count(calls, 'track', 'PageView') === 1, calls)
    const clarity = (await v.page.evaluate(() => (window as unknown as { __clarity?: unknown }).__clarity)) as { at: number; loadEnd: number; queued: unknown[][] } | undefined
    check('Clarity: its tag once, with our id', v.asked.clarity.length === 1 && v.asked.clarity[0] === `https://www.clarity.ms/tag/${CLARITY_ID}`, v.asked.clarity)
    check('Clarity: added only after the page had loaded (off the first paint)', Boolean(clarity && clarity.loadEnd > 0 && clarity.at >= clarity.loadEnd), clarity)
    check('Clarity: told analytics yes, ads no', JSON.stringify(clarity?.queued) === JSON.stringify([['consentv2', { ad_Storage: 'denied', analytics_Storage: 'granted' }]]), clarity?.queued)

    // a move inside the site: no new document, one more PageView
    await v.page.locator('footer a[href="/features"]').first().click()
    await v.page.waitForURL('**/features')
    await settle(v.page)
    calls = await fbCalls(v.page)
    check('a move inside the site (a <Link>, no reload) sends one more PageView', calls !== null && count(calls, 'track', 'PageView') === 2, calls)
    check('Clarity is not added a second time', v.asked.clarity.length === 1, v.asked.clarity)

    // the page's first main button: cta_click "hero" and StartSignup, then the sign-up page sends no second one
    await v.page.locator('[data-cta="main"]').first().click()
    await v.page.waitForURL('**/signup')
    await settle(v.page, 2500)
    calls = await fbCalls(v.page)
    const custom = (calls ?? []).filter((c) => c[0] === 'trackCustom')
    const eventId = (custom[0]?.[3] as { eventID?: string } | undefined)?.eventID
    check('the press: ONE StartSignup to the pixel, with an event id', custom.length === 1 && custom[0]?.[1] === 'StartSignup' && /^[0-9a-f]{32}$/.test(eventId ?? ''), custom)
    check('…and ONE to our route, with the same id, no email, and the page it was pressed on', v.sent.length === 1 && v.sent[0]?.eventName === 'StartSignup' && v.sent[0]?.eventId === eventId && v.sent[0]?.email === undefined && v.sent[0]?.pageUrl === `${SITE}/features`, v.sent)
    check('the sign-up page counted as a page change (a third PageView)', count(calls, 'track', 'PageView') === 3, calls)
    const va = await vaSeen(v.page)
    check('the counter: cta_click {cta: "hero"}', JSON.stringify(va?.events) === JSON.stringify([{ name: 'cta_click', data: { cta: 'hero' } }]), va)
    check('the tab remembers it (one per visit)', (await v.page.evaluate(() => sessionStorage.getItem('qolumns.start-signup'))) === eventId)
    check('the sign-up form is masked for Clarity', (await v.page.locator('form[data-clarity-mask="true"]').count()) === 1)

    // a full reload of the sign-up page: still one per visit
    await v.page.reload({ waitUntil: 'load' })
    await pixelThere(v.page)
    await settle(v.page, 2000)
    calls = await fbCalls(v.page)
    check('after a reload of the sign-up page: a PageView, and no second StartSignup', count(calls, 'track', 'PageView') === 1 && count(calls, 'trackCustom') === 0 && v.sent.length === 1, { calls, sent: v.sent })
    check('no error on any page', v.errors.length === 0, v.errors)
    await v.ctx.close()
  }

  // -------------------------------------------------------------------------
  section('B. Which button was pressed')
  {
    // T-241: on a phone Home hides the header's button, so "nav" is pressed on Pricing (the same header)
    const presses: Array<[string, (p: Page) => Promise<void>, string?]> = [
      ['hero', (p) => p.locator('[data-cta="main"]').first().click()],
      ['closing', (p) => p.locator('[data-cta="main"]').last().click()],
      ['nav', (p) => p.getByTestId('nav-signup').click(), '/pricing'],
      ['menu', async (p) => { await p.getByTestId('site-menu-button').click(); await p.getByTestId('site-menu-signup').click() }],
      ['footer', (p) => p.locator('footer a[data-cta="footer"]').click()],
    ]
    for (const [cta, press, from = '/'] of presses) {
      const v = await visitor()
      await v.page.goto(`${SITE}${from}`, { waitUntil: 'load' })
      await v.page.waitForFunction(() => Boolean((window as unknown as { __va?: unknown }).__va), null, { timeout: 8000 }).catch(() => undefined)
      await press(v.page)
      await v.page.waitForURL('**/signup')
      await settle(v.page)
      const va = await vaSeen(v.page)
      check(`${cta}: cta_click {cta: "${cta}"}`, JSON.stringify(va?.events) === JSON.stringify([{ name: 'cta_click', data: { cta } }]), va?.events)
      check(`${cta}: one StartSignup to our route`, v.sent.filter((s) => s.eventName === 'StartSignup').length === 1, v.sent)
      await v.ctx.close()
    }
  }

  // -------------------------------------------------------------------------
  section('C. A guide video, and the filter in the browser')
  {
    const v = await visitor()
    await v.page.goto(`${SITE}/`, { waitUntil: 'load' })
    await v.page.waitForFunction(() => Boolean((window as unknown as { __va?: unknown }).__va), null, { timeout: 8000 }).catch(() => undefined)
    await v.page.getByTestId('watch-hero').click()
    await v.page.getByTestId('guide-video').waitFor()
    // the player's time, as a browser reports it while it plays (the test browser has no codec for the film itself)
    // (a string: the script runner's helper for named functions does not exist in the page)
    await v.page.evaluate(`(function(){var video=document.querySelector('[data-testid="guide-video"]');var now=0;Object.defineProperty(video,'currentTime',{get:function(){return now},configurable:true});Object.defineProperty(video,'duration',{get:function(){return 60},configurable:true});[0.4,1,31,32,60,60].forEach(function(t){now=t;video.dispatchEvent(new Event('timeupdate'))})})()`)
    await settle(v.page, 500)
    const va = await vaSeen(v.page)
    const videos = (va?.events ?? []).filter((e) => e.name.startsWith('video_'))
    check('video_play, video_half and video_end, once each, naming the guide', JSON.stringify(videos) === JSON.stringify([{ name: 'video_play', data: { video: 'hero' } }, { name: 'video_half', data: { video: 'hero' } }, { name: 'video_end', data: { video: 'hero' } }]), videos)
    // anything else sent through the library: dropped, or cut down to the list
    const before = va?.dropped ?? 0
    await v.page.evaluate(`(function(){window.va('event',{name:'signup_email',data:{email:'someone@example.com'}});window.va('event',{name:'cta_click',data:{cta:'someone@example.com'}});window.va('event',{name:'cta_click',data:{cta:'nav',email:'someone@example.com'}})})()`)
    const after = await vaSeen(v.page)
    check('an unknown name and a value off the list are dropped', (after?.dropped ?? 0) - before === 2, after)
    check('a property off the list is removed', JSON.stringify(after?.events.at(-1)) === JSON.stringify({ name: 'cta_click', data: { cta: 'nav' } }), after?.events.at(-1))
    check('no error', v.errors.length === 0, v.errors)
    await v.ctx.close()
  }

  // -------------------------------------------------------------------------
  section('D. A visitor who is asked: nothing before a choice')
  {
    const v = await visitor({ cookies: [{ name: 'q_ask', value: '1' }] })
    await v.page.goto(`${SITE}/signup`, { waitUntil: 'load' })
    await settle(v.page, 4000)
    check('before a choice: no pixel, no Clarity, nothing sent', v.asked.pixel === 0 && v.asked.clarity.length === 0 && v.sent.length === 0, { asked: v.asked, sent: v.sent })
    const banner = v.page.getByTestId('cookie-banner')
    check('the banner names Clarity', /Microsoft Clarity/.test((await banner.textContent()) ?? ''), await banner.textContent())
    await banner.getByRole('button', { name: 'Accept' }).click()
    await pixelThere(v.page)
    await clarityThere(v.page)
    await settle(v.page, 1500)
    const calls = await fbCalls(v.page)
    check('"Accept" on the sign-up page: the pixel and Clarity load', v.asked.pixel === 1 && v.asked.clarity.length === 1, v.asked)
    check('…and StartSignup is sent once, to the pixel and to our route with the same id', count(calls, 'trackCustom', 'StartSignup') === 1 && v.sent.length === 1 && (calls ?? []).some((c) => c[0] === 'trackCustom' && (c[3] as { eventID?: string })?.eventID === v.sent[0]?.eventId), { calls, sent: v.sent })
    await v.ctx.close()

    const r = await visitor({ cookies: [{ name: 'q_ask', value: '1' }] })
    await r.page.goto(`${SITE}/signup`, { waitUntil: 'load' })
    await r.page.getByTestId('cookie-banner').getByRole('button', { name: 'Reject' }).click()
    await settle(r.page, 4000)
    check('"Reject": no pixel, no Clarity, nothing sent', r.asked.pixel === 0 && r.asked.clarity.length === 0 && r.sent.length === 0, { asked: r.asked, sent: r.sent })
    await r.ctx.close()
  }

  // -------------------------------------------------------------------------
  section('E. Global Privacy Control')
  {
    const v = await visitor({ gpc: true })
    await v.page.goto(`${SITE}/`, { waitUntil: 'load' })
    await settle(v.page, 3000)
    await v.page.locator('[data-cta="main"]').first().click()
    await v.page.waitForURL('**/signup')
    await settle(v.page, 3000)
    check('GPC: no pixel, no Clarity, no StartSignup', v.asked.pixel === 0 && v.asked.clarity.length === 0 && v.sent.length === 0, { asked: v.asked, sent: v.sent })
    await v.ctx.close()
  }

  // -------------------------------------------------------------------------
  section('F. Never on the log-in page or a quote page')
  {
    for (const path of ['/login', '/q/qte_t236nosuchquote?token=x']) {
      const v = await visitor()
      await v.page.goto(`${SITE}${path}`, { waitUntil: 'load' })
      await settle(v.page, 3000)
      check(`${path.split('?')[0]}: no pixel, no Clarity, no counter`, v.asked.pixel === 0 && v.asked.clarity.length === 0 && v.asked.va === 0, v.asked)
      await v.ctx.close()
    }
  }

  // -------------------------------------------------------------------------
  section('G. The route')
  {
    const post = (body: Record<string, unknown>, headers: Record<string, string> = {}) =>
      // T-239: from our own page, in a person's browser (the route drops scripts, robots and other sites)
      fetch(`${app}/api/marketing/event`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.${Math.floor(Math.random() * 200) + 1}`, origin: app, 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', ...headers }, body: JSON.stringify(body) })
    const ok = await post({ eventName: 'StartSignup', eventId: 'a1b2c3d4e5f6a7b8' })
    check('StartSignup is accepted', ok.status === 200 && ((await ok.json()) as { ok?: boolean }).ok === true)
    const gpc = await post({ eventName: 'StartSignup', eventId: 'a1b2c3d4e5f6a7b9' }, { 'sec-gpc': '1' })
    check('with GPC: answered, and not sent', gpc.status === 200 && ((await gpc.json()) as { sent?: boolean }).sent === false)
    check('an event off the list is refused', (await post({ eventName: 'ViewContent', eventId: 'a1b2c3d4e5f6a7c0' })).status === 400)
  }
} catch (error) {
  check('the script ran to the end', false, error instanceof Error ? error.message : String(error))
}
await browser.close()
process.exit(finish())
