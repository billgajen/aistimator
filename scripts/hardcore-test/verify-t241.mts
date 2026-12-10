// T-241 — Home's first phone screen (design option B, "price up close"; Docs/design/system.md, "Home's first phone
// screen"). Runs against the built web app of the `standard` set. No model is asked, no database is touched, and
// nothing reaches Meta, Microsoft, Affonso or Vercel (their addresses are refused).
//
//   A  a phone (390 × 664, the page height inside Meta's in-app browser), Home and every ad's `?h=` page: the headline
//      in two lines at most, the fixed phone subline, the picture, ONE button (the header's "Try it free" is hidden),
//      the trust line, all ending by 610 px; "Try it as a customer" and the video link start below 664 px; nothing
//      scrolls sideways; the hero photograph is never requested; no image above the fold is larger than the 8 KB
//      room photo; the largest paint is the headline
//   B  motion: one entrance, once, finished by 1.3 s; under reduced motion nothing moves
//   C  the header's "Try it free": hidden on Home under 640 px only (shown on Pricing at 390, on Home from 640)
//   D  from 640 px Home's hero is exactly what it was: every box of the hero at 640, 768, 1024 and 1280 equals what
//      the live site drew before T-241 (measured on qolumns.com on 10 Dec 2026), the photograph is shown, the
//      three-frame demo too, and the phone parts are not
//   E  a UK visitor's twin shows the same picture in pounds
import { browserDeps, checker } from './browser.mjs'
import { loadEnv } from './lib.mjs'
import { HERO_KEYS, HERO_HEADLINE_MAX, HERO_VARIANTS, PHONE_HERO, HERO } from '../../apps/web/src/lib/marketing/home-copy'
import { freeOfferLabel } from '../../packages/shared/src/plans'

const app = (process.env.T241_APP || loadEnv().appUrl).replace(/\/$/, '')
const { chromium } = browserDeps()
const { check, finish } = checker()
const section = (title: string) => console.log(`\n== ${title}`)
const browser = await chromium.launch()
type Page = import('playwright').Page

const FOLD = 664
const BUTTON_END = 610
const ROOM_PHOTO_BYTES = 8_200

/** Hero boxes on qolumns.com before T-241 ([left, top on the page, width, height]), default headline, reduced motion */
const BEFORE: Record<string, Record<string, unknown>> = {
  640: { nav: [466, 16, 94, 44], h1: [24, 293, 592, 164], sub: [24, 473, 592, 84], cta: [24, 581, 340, 48], demo: [376, 581, 177, 48], watch: [24, 641, 202, 48], small: [24, 701, 592, 16], stage: [24, 757, 592, 1308], photo: [0, 77, 640, 384], photoSrc: '/photos/hero-b-1200.webp' },
  768: { nav: [650, 16, 94, 44], h1: [24, 133, 384, 130], sub: [24, 279, 384, 112], cta: [24, 415, 340, 48], demo: [376, 415, 177, 48], watch: [24, 475, 202, 48], small: [24, 535, 384, 32], stage: [24, 607, 720, 644], photo: [0, 77, 768, 853], photoSrc: '/photos/hero-b-1200.webp' },
  1024: { nav: [906, 16, 94, 44], h1: [24, 133, 480, 165], sub: [24, 314, 480, 84], cta: [24, 422, 340, 48], demo: [376, 422, 177, 48], watch: [565, 422, 202, 48], small: [24, 482, 480, 16], stage: [24, 546, 976, 547], photo: [0, 77, 1024, 744], photoSrc: '/photos/hero-b-1200.webp' },
  1280: { nav: [1098, 16, 94, 44], h1: [88, 133, 768, 196], sub: [88, 345, 576, 84], cta: [88, 453, 340, 48], demo: [440, 453, 177, 48], watch: [629, 453, 202, 48], small: [88, 513, 576, 16], stage: [88, 577, 1104, 507], photo: [0, 77, 1280, 755], photoSrc: '/photos/hero-b-2400.webp' },
}
const HEIGHT: Record<string, number> = { 640: 900, 768: 1024, 1024: 800, 1280: 900 }

async function open(width: number, height: number, path: string, opts: { motion?: 'reduce' | 'no-preference'; country?: string } = {}) {
  const phone = width < 640
  const ctx = await browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone, reducedMotion: opts.motion ?? 'reduce', extraHTTPHeaders: opts.country ? { 'x-vercel-ip-country': opts.country } : {} })
  await ctx.route(/clarity\.ms|facebook\.(com|net)|affonso\.io|_vercel\/insights/, (r) => r.abort())
  const images: string[] = []
  const errors: string[] = []
  const page = await ctx.newPage()
  page.on('request', (r) => { if (r.resourceType() === 'image') images.push(r.url().replace(app, '')) })
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript({ content: "window.__lcp=[];new PerformanceObserver(function(l){l.getEntries().forEach(function(e){var el=e.element;window.__lcp.push({t:e.startTime,size:e.size,tag:el?el.tagName:null,text:el?(el.textContent||'').slice(0,40):null})})}).observe({type:'largest-contentful-paint',buffered:true})" })
  await page.goto(app + path, { waitUntil: 'networkidle' })
  await page.evaluate('document.fonts.ready')
  return { ctx, page, images, errors }
}

const box = (page: Page, selector: string) => page.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const r = e.getBoundingClientRect(); return r.width ? { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), height: r.height } : 'hidden' })()`) as Promise<{ top: number; bottom: number; left: number; right: number; height: number } | 'hidden' | null>
const shown = (b: Awaited<ReturnType<typeof box>>): b is { top: number; bottom: number; left: number; right: number; height: number } => !!b && b !== 'hidden'

section('A  the first phone screen (390 × 664), Home and every ad')
check(`every hero headline is ${HERO_HEADLINE_MAX} characters or fewer`, [HERO.headline, ...HERO_KEYS.map((k) => HERO_VARIANTS[k].headline)].every((t) => t.length <= HERO_HEADLINE_MAX))
for (const path of ['/', ...HERO_KEYS.map((k) => `/?h=${k}`)]) {
  const { ctx, page, images, errors } = await open(390, FOLD, path, { motion: 'no-preference' })
  await page.waitForTimeout(1500)
  const headline = path === '/' ? HERO.headline : HERO_VARIANTS[path.slice(4) as keyof typeof HERO_VARIANTS].headline
  const h1 = await box(page, '[data-testid=hero] h1')
  const lh = Number(await page.evaluate("parseFloat(getComputedStyle(document.querySelector('[data-testid=hero] h1')).lineHeight)"))
  const size = await page.evaluate("getComputedStyle(document.querySelector('[data-testid=hero] h1')).fontSize")
  const text = (await page.locator('[data-testid=hero] h1').innerText()).trim()
  check(`${path}: the ad's own headline, at 26 px, in two lines at most`, text === headline && size === '26px' && shown(h1) && Math.round(h1.height / lh) <= 2, { text, size, lines: shown(h1) ? h1.height / lh : h1 })
  const sub = await box(page, '[data-testid=hero-subline-phone]')
  check(`${path}: the phone subline is the same for every ad`, shown(sub) && (await page.locator('[data-testid=hero-subline-phone]').innerText()).trim() === PHONE_HERO.subline)
  const visual = await box(page, '[data-testid=phone-hero-visual]')
  const label = await page.getAttribute('[data-testid=phone-hero-visual]', 'aria-label')
  check(`${path}: the picture is there, a picture with one sentence for a screen reader`, shown(visual) && (await page.getAttribute('[data-testid=phone-hero-visual]', 'role')) === 'img' && !!label && /\$1,200\.00/.test(label))
  const total = (await page.locator('[data-testid=phone-hero-total]').innerText()).trim()
  check(`${path}: the estimate shows the real painting example, $1,200.00`, total === '$1,200.00', total)
  const cta = await box(page, '[data-testid=hero-signup]')
  const ctaText = (await page.locator('[data-testid=hero-signup]').innerText()).trim()
  check(`${path}: the one button, "${PHONE_HERO.button}", full width, 56 px tall, ends by ${BUTTON_END} px`, shown(cta) && ctaText === PHONE_HERO.button && cta.bottom <= BUTTON_END && cta.left === 16 && cta.right === 374 && Math.round(cta.height) === 56, { cta, ctaText })
  check(`${path}: it keeps data-cta="main"`, (await page.getAttribute('[data-testid=hero-signup]', 'data-cta')) === 'main')
  const trust = await box(page, '[data-testid=hero-trust]')
  check(`${path}: "${PHONE_HERO.trust}" under it, ending by ${BUTTON_END} px`, shown(trust) && shown(cta) && trust.top >= cta.bottom && trust.bottom <= BUTTON_END && (await page.locator('[data-testid=hero-trust]').innerText()).trim() === PHONE_HERO.trust, trust)
  const ordered = [h1, sub, visual, cta, trust].every(shown) && [h1, sub, visual, cta, trust].every((b, i, all) => i === 0 || (b as { top: number }).top >= (all[i - 1] as { bottom: number }).bottom - 1)
  check(`${path}: headline, subline, picture, button, trust line, in that order`, ordered)
  const pressable = await page.evaluate(`[...document.querySelectorAll('a[href], button')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.height && r.top < ${FOLD} && r.bottom > 0 && getComputedStyle(e).visibility !== 'hidden' }).map((e) => (e.getAttribute('data-testid') || e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 30))`) as string[]
  // the wordmark (Home) and the menu are the header's; the hero's button is the only call to action
  check(`${path}: above the fold, the hero's button is the only call to action (besides the wordmark and the menu)`, pressable.filter((p) => p !== 'hero-signup' && !/^Qolumns|Home|menu/i.test(p)).length === 0 && pressable.includes('hero-signup'), pressable)
  const more = await box(page, '[data-testid=hero-more]')
  check(`${path}: "Try it as a customer" and the video link start below the fold`, shown(more) && more.top >= FOLD, more)
  check(`${path}: nothing scrolls sideways`, Number(await page.evaluate('document.documentElement.scrollWidth')) <= 390)
  check(`${path}: the hero photograph is never requested on a phone`, !images.some((u) => u.includes('/photos/hero-b')), images)
  const aboveFold = await page.evaluate(`[...document.images].filter((i) => { const r = i.getBoundingClientRect(); return r.width && r.top < ${FOLD} && !i.currentSrc.startsWith('data:') }).map((i) => { const e = performance.getEntriesByName(i.currentSrc)[0]; return { src: i.currentSrc.replace(location.origin, ''), bytes: e ? e.encodedBodySize : -1 } })`) as Array<{ src: string; bytes: number }>
  check(`${path}: no image above the fold is larger than the 8 KB room photo`, aboveFold.every((i) => i.bytes >= 0 && i.bytes <= ROOM_PHOTO_BYTES), aboveFold)
  const lcp = (await page.evaluate('window.__lcp')) as Array<{ tag: string; text: string }>
  const last = lcp[lcp.length - 1]
  check(`${path}: the largest paint is the headline`, last?.tag === 'H1', lcp)
  check(`${path}: no script error`, errors.length === 0, errors)
  await ctx.close()
}

section('B  motion: one entrance, once, by 1.3 s; none under reduced motion')
{
  const { ctx, page } = await open(390, FOLD, '/', { motion: 'no-preference' })
  const anims = (await page.evaluate(`[...document.querySelectorAll('[data-testid=phone-hero-visual] *')].flatMap((e) => e.getAnimations().map((a) => { const t = a.effect.getComputedTiming(); return { name: a.animationName, end: t.delay + t.activeDuration, iterations: t.iterations } }))`)) as Array<{ name: string; end: number; iterations: number }>
  const names = [...new Set(anims.map((a) => a.name))].sort()
  check('the card, the arrow and the price panel each have one entrance', JSON.stringify(names) === JSON.stringify(['phone-hero-card', 'phone-hero-draw', 'phone-hero-rise']), anims)
  check('every one plays once and is finished by 1.3 s', anims.length > 0 && anims.every((a) => a.iterations === 1 && a.end <= 1300), anims)
  await ctx.close()
  const still = await open(390, FOLD, '/', { motion: 'reduce' })
  const reduced = (await still.page.evaluate(`[...document.querySelectorAll('[data-testid=phone-hero-visual] *')].flatMap((e) => e.getAnimations().map((a) => { const t = a.effect.getComputedTiming(); return t.delay + t.activeDuration }))`)) as number[]
  const opacity = await still.page.evaluate(`[...document.querySelectorAll('[data-testid=phone-hero-card], [data-testid=phone-hero-price]')].map((e) => getComputedStyle(e).opacity)`)
  check('under reduced motion nothing moves: the finished picture at once', reduced.every((ms) => ms <= 1) && JSON.stringify(opacity) === '["1","1"]', { reduced, opacity })
  await still.ctx.close()
}

section('C  the header\'s "Try it free"')
for (const [width, path, want] of [[390, '/', false], [390, '/?h=10pm', false], [390, '/pricing', true], [390, '/features', true], [640, '/', true], [1280, '/', true]] as const) {
  const { ctx, page } = await open(width, 800, path)
  check(`${width} px ${path}: the header's "Try it free" is ${want ? 'shown' : 'hidden'}`, (await page.locator('[data-testid=nav-signup]').isVisible()) === want)
  await ctx.close()
}

section('D  from 640 px, Home\'s hero is what it was')
for (const width of [640, 768, 1024, 1280]) {
  const { ctx, page, images } = await open(width, HEIGHT[width]!, '/')
  await page.waitForTimeout(800)
  const now = await page.evaluate(`(() => {
    const box = (s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return r.width ? [Math.round(r.left), Math.round(r.top + scrollY), Math.round(r.width), Math.round(r.height)] : 'hidden' }
    return { nav: box('[data-testid=nav-signup]'), h1: box('[data-testid=hero] h1'), sub: box('[data-testid=hero] h1 + p'), cta: box('[data-testid=hero-signup]'), demo: box('[data-testid=hero-demo]'), watch: box('[data-testid=hero-actions] button'), small: box('.hero-small-line'), stage: box('[data-testid=hero-demo-stage]'), photo: box('[data-testid=hero-photo] img'), photoSrc: document.querySelector('[data-testid=hero-photo] img').currentSrc.replace(location.origin, '') }
  })()`) as Record<string, unknown>
  const differs = Object.keys(BEFORE[width]!).filter((k) => JSON.stringify(now[k]) !== JSON.stringify(BEFORE[width]![k]))
  check(`${width} px: every box of the hero is where it was`, differs.length === 0, differs.map((k) => ({ k, before: BEFORE[width]![k], now: now[k] })))
  check(`${width} px: the button keeps the full offer`, (await page.locator('[data-testid=hero-signup]').innerText()).trim() === freeOfferLabel())
  check(`${width} px: the ad's own subline, the photograph (requested) and the three-frame demo`, (await page.locator('[data-testid=hero] h1 + p').innerText()).trim() === HERO.subline && images.some((u) => u.includes('/photos/hero-b')) && (await page.locator('[data-testid=hero-demo-stage]').isVisible()))
  check(`${width} px: no phone picture, no trust line`, !(await page.locator('[data-testid=phone-hero-visual]').isVisible()) && !(await page.locator('[data-testid=hero-trust]').isVisible()))
  await ctx.close()
}

section('E  a UK visitor')
{
  const { ctx, page } = await open(390, FOLD, '/?h=10pm', { country: 'GB' })
  const total = (await page.locator('[data-testid=phone-hero-total]').innerText()).trim()
  check('the UK twin shows the picture in pounds', /^£[\d,]+\.\d\d$/.test(total), total)
  await ctx.close()
}

await browser.close()
finish()
