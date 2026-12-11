// T-242 — the sign-up page continues the story (phone first). Runs against the built web app of the `standard` set.
// No model is asked, no database is touched, the form is never sent (no account is asked for), and nothing reaches
// Meta, Microsoft, Affonso or Vercel (their addresses are refused; Vercel's analytics script is stood in for in C).
//
//   A  a phone (390 × 664, the page height inside Meta's in-app browser), US view and UK view: the Business name field
//      and the "Create account" button are both wholly on the first screen and nothing covers them; the offer line is
//      one line, directly over the fields, with the allowance a new business there gets; the next-step line is under
//      the button; Home's phone picture is under the form (dollars / pounds); nothing scrolls sideways (and at 360 px)
//   B  from 1024 px the picture is beside the card; the line stays one line
//   C  signup_form_focus: nothing on load, ONE event (no properties) at the first focus on a field, none after; a
//      reload is a new page load (one again); a focus on the button alone sends nothing
//   D  nothing moves here: not the picture, not the card (its fade-in held the largest paint back); the photo is lazy
//   E  log-in, forgot and reset pages: none of the line, the picture or the next-step line
import { browserDeps, checker } from './browser.mjs'
import { loadEnv } from './lib.mjs'
import { signupOfferLine } from '../../apps/web/src/lib/signup-offer'
import { SIGNUP_NEXT_STEP } from '../../apps/web/src/lib/signup-focus'

const app = (process.env.T242_APP || loadEnv().appUrl).replace(/\/$/, '')
const HOST = 'site.t242.test'
const SITE = app.replace('localhost', HOST).replace('127.0.0.1', HOST)
const { chromium } = browserDeps()
const { check, finish } = checker()
const section = (title: string) => console.log(`\n== ${title}`)
const browser = await chromium.launch({ args: [`--host-resolver-rules=MAP ${HOST} 127.0.0.1`] })
type Page = import('playwright').Page

const FOLD = 664
/** Vercel's analytics script, stood in for (verify-t236's): each event goes through the page's own filter (beforeSend) */
const VA = `(function(){var q=window.vaq||[];var bs=null;var seen=window.__va={events:[],pageviews:[],dropped:0};function send(ev){var out=bs?bs(ev):ev;if(!out){seen.dropped++;return}if(out.type==='pageview')seen.pageviews.push(out.url);else seen.events.push(out.payload)}function va(cmd,arg){if(cmd==='beforeSend')bs=arg;else if(cmd==='event')send({type:'event',url:location.href,payload:{name:arg.name,data:arg.data}});else if(cmd==='pageview')send({type:'pageview',url:location.href})}window.va=va;q.forEach(function(a){va(a[0],a[1])})})();`

async function open(base: string, width: number, height: number, path: string, opts: { country?: string; motion?: 'reduce' | 'no-preference' } = {}) {
  const phone = width < 640
  const ctx = await browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone, reducedMotion: opts.motion ?? 'reduce', extraHTTPHeaders: opts.country ? { 'x-vercel-ip-country': opts.country } : {} })
  await ctx.route(/clarity\.ms|facebook\.(com|net)|affonso\.io|challenges\.cloudflare\.com/, (r) => r.abort())
  await ctx.route('**/_vercel/insights/script.js', (r) => r.fulfill({ status: 200, contentType: 'application/javascript', body: VA }))
  await ctx.route('**/_vercel/insights/**', (r) => (r.request().url().endsWith('/script.js') ? r.fallback() : r.abort()))
  // a cookie choice already made (on Home): the page as a visitor sees it once the banner is answered
  await ctx.addCookies([{ name: 'q_consent', value: 'rejected', url: base }])
  const errors: string[] = []
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(base + path, { waitUntil: 'networkidle' })
  await page.evaluate('document.fonts.ready')
  return { ctx, page, errors }
}

type Box = { top: number; bottom: number; left: number; right: number; height: number; covered: boolean }
const box = (page: Page, selector: string) =>
  page.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const r = e.getBoundingClientRect(); if (!r.width) return null;
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), height: Math.round(r.height), covered: !(hit && (hit === e || e.contains(hit))) } })()`) as Promise<Box | null>
const text = (page: Page, selector: string) => page.evaluate(`(document.querySelector(${JSON.stringify(selector)})?.textContent ?? '').replace(/\\s+/g, ' ').trim()`) as Promise<string>
const sideways = (page: Page) => page.evaluate('document.documentElement.scrollWidth > window.innerWidth') as Promise<boolean>

section('A  the first phone screen (390 × 664): Business name and "Create account" without scrolling')
for (const view of [
  { name: 'US view', country: 'US', money: '$1,200.00' },
  { name: 'UK view', country: 'GB', money: '£960.00' },
]) {
  const { ctx, page, errors } = await open(app, 390, FOLD, '/signup', { country: view.country })
  const field = await box(page, '#businessName')
  const button = await box(page, 'button[type=submit]')
  const offer = await box(page, '[data-testid=signup-offer]')
  const next = await box(page, '[data-testid=signup-next]')
  const login = await box(page, '[data-testid=login-link]')
  const picture = await box(page, '[data-testid=signup-picture]')
  console.log(`   ${view.name}: field ${field?.top}–${field?.bottom}, button ${button?.top}–${button?.bottom}, line ${offer?.top}–${offer?.bottom}, next ${next?.top}–${next?.bottom}, picture from ${picture?.top}`)
  check(`${view.name}: the page opens at the top`, (await page.evaluate('window.scrollY')) === 0)
  check(`${view.name}: the Business name field is wholly on the first screen`, !!field && field.top >= 0 && field.bottom <= FOLD, field)
  check(`${view.name}: the "Create account" button is wholly on the first screen`, !!button && button.top >= 0 && button.bottom <= FOLD && /Create account/.test(await text(page, 'button[type=submit]')), button)
  check(`${view.name}: nothing covers either`, !!field && !!button && !field.covered && !button.covered, { field, button })
  check(`${view.name}: the offer line says "${signupOfferLine(view.country)}"`, (await text(page, '[data-testid=signup-offer]')) === signupOfferLine(view.country), await text(page, '[data-testid=signup-offer]'))
  check(`${view.name}: …in one line, directly over the fields`, !!offer && offer.height <= 24 && !!field && offer.bottom <= field.top && field.top - offer.bottom <= 48, { offer, field })
  check(`${view.name}: the next-step line is under the button`, (await text(page, '[data-testid=signup-next]')) === SIGNUP_NEXT_STEP && !!next && !!button && next.top >= button.bottom && next.top - button.bottom <= 24, { next, button })
  check(`${view.name}: Home's phone picture is under the form, after the log-in link`, !!picture && !!login && picture.top >= login.bottom, { picture, login })
  check(`${view.name}: …with the example in the visitor's currency (${view.money})`, (await text(page, '[data-testid=phone-hero-total]')) === view.money, await text(page, '[data-testid=phone-hero-total]'))
  check(`${view.name}: nothing scrolls sideways`, !(await sideways(page)))
  check(`${view.name}: no page error`, errors.length === 0, errors)
  await ctx.close()
}
{
  // no country from the request: the cookie the middleware wrote earlier decides (T-237's second step)
  const { ctx, page } = await open(app, 390, FOLD, '/signup')
  await ctx.addCookies([{ name: 'q_cc', value: 'GB', url: app }])
  await page.reload({ waitUntil: 'networkidle' })
  check('the q_cc cookie alone: the UK view (pounds in the picture)', (await text(page, '[data-testid=phone-hero-total]')) === '£960.00', await text(page, '[data-testid=phone-hero-total]'))
  await ctx.close()
}
{
  const { ctx, page } = await open(app, 360, 640, '/signup', { country: 'US' })
  check('a 360 px phone: nothing scrolls sideways (the line breaks between its parts if it must)', !(await sideways(page)))
  await ctx.close()
}

section('B  from 1024 px: the picture beside the card')
for (const width of [1024, 1280]) {
  const { ctx, page } = await open(app, width, 800, '/signup', { country: 'US' })
  const form = await box(page, 'form')
  const picture = await box(page, '[data-testid=signup-picture]')
  const offer = await box(page, '[data-testid=signup-offer]')
  check(`${width}: the picture is to the right of the form, level with it`, !!form && !!picture && picture.left > form.right && picture.top < form.bottom && picture.bottom > form.top, { form, picture })
  check(`${width}: the offer line is one line`, !!offer && offer.height <= 24, offer)
  check(`${width}: nothing scrolls sideways`, !(await sideways(page)))
  await ctx.close()
}

section('C  signup_form_focus: once per page load, at the first focus on a field')
{
  const { ctx, page } = await open(SITE, 390, FOLD, '/signup', { country: 'US' })
  const seen = async () => ((await page.evaluate('window.__va ? window.__va.events : null')) as Array<{ name: string; data: Record<string, string> }> | null)
  await page.waitForFunction('!!window.__va', null, { timeout: 15_000 }).catch(() => undefined)
  check('the counter is on the page (stood in for)', (await seen()) !== null)
  check('nothing on load', JSON.stringify(await seen()) === '[]', await seen())
  await page.locator('button[type=submit]').focus()
  check('a focus on the button alone sends nothing', JSON.stringify(await seen()) === '[]', await seen())
  await page.locator('#businessName').tap()
  check('the first focus on a field: ONE signup_form_focus, no properties', JSON.stringify(await seen()) === JSON.stringify([{ name: 'signup_form_focus', data: {} }]), await seen())
  await page.keyboard.type('A')
  for (const id of ['email', 'password', 'businessName']) await page.locator(`#${id}`).tap()
  await page.locator('#email').blur()
  await page.locator('#email').focus()
  check('…and no second one, whatever is focused after', (await seen())?.length === 1, await seen())
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForFunction('!!window.__va', null, { timeout: 15_000 }).catch(() => undefined)
  check('after a reload: nothing until a field is focused', JSON.stringify(await seen()) === '[]', await seen())
  await page.locator('#password').tap()
  check('…then one again (a new page load)', JSON.stringify(await seen()) === JSON.stringify([{ name: 'signup_form_focus', data: {} }]), await seen())
  await ctx.close()
}

section('D  nothing moves on the sign-up page')
{
  const { ctx, page } = await open(app, 390, FOLD, '/signup', { country: 'US', motion: 'no-preference' })
  const moving = (await page.evaluate("Array.from(document.querySelectorAll('[data-testid=signup-picture] *')).filter(function(e){return getComputedStyle(e).animationName!=='none'}).length")) as number
  check('no animation inside the picture, with motion allowed', moving === 0, moving)
  const card = (await page.evaluate("getComputedStyle(document.querySelector('form').closest('.rounded-2xl')).animationName")) as string
  check('the card has no fade-in', card === 'none', card)
  check('the picture’s photo loads lazily (under the fold on a phone)', (await page.getAttribute('[data-testid=signup-picture] img', 'loading')) === 'lazy')
  await ctx.close()
}

section('E  log-in, forgot and reset pages stay as they are')
for (const path of ['/login', '/forgot-password', '/reset-password']) {
  const { ctx, page } = await open(app, 390, FOLD, path, { country: 'US' })
  const extra = (await page.evaluate("['signup-offer','signup-next','signup-picture','phone-hero-visual'].filter(function(t){return document.querySelector('[data-testid='+t+']')})")) as string[]
  check(`${path}: none of the line, the picture or the next-step line`, extra.length === 0, extra)
  check(`${path}: still the account pages' frame (the Home headline over the card)`, (await page.locator('[data-testid=auth-line]').count()) === 1)
  await ctx.close()
}

await browser.close()
finish()
