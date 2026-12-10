// T-241 — Home's speed on a phone, by hand (no model is asked, nothing is written anywhere).
// Run: PLAYWRIGHT_DIR=… npx tsx scripts/hardcore-test/t241-speed.mts <base URL> [<base URL> …] [--runs 5] [--paths /,/?h=10pm] [--chosen]
//
// The profile of T-236's INP measuring, on a slow mobile connection: 390 × 844, touch, CPU 4× slower, 1.6 Mbit/s down,
// 750 kbit/s up, 150 ms round trip; a new browser context for each run (nothing cached); runs of the given sites
// alternated. Meta's, Microsoft's, Affonso's and Vercel's scripts are refused on every site, so two sites are compared
// on their own pages. For each run: first paint, first contentful paint, largest contentful paint (and its element),
// then INP over the same taps as T-236 (the menu opened and shut twice, six questions opened and shut), and whether
// the hero photograph was requested. Prints each run and the medians.
import { browserDeps } from './browser.mjs'

const args = process.argv.slice(2)
const value = (name: string, fallback: string) => {
  const i = args.indexOf(name)
  return i >= 0 && args[i + 1] ? args[i + 1]! : fallback
}
const runs = Number(value('--runs', '5'))
const paths = value('--paths', '/').split(',')
// --chosen: a cookie choice already stored ("rejected"), so a visitor who would be asked (UK/EU) sees no banner: the page
// as a US visitor sees it. Without it, a visitor from this machine's country sees what that country sees.
const chosen = args.includes('--chosen')
const sites = args.filter((a, i) => /^https?:\/\//.test(a) && !['--runs', '--paths'].includes(args[i - 1] ?? ''))
if (!sites.length) {
  console.error('Give one or more base URLs, e.g. https://qolumns.com http://localhost:3142')
  process.exit(2)
}

const NET = { down: 1.6e6 / 8, up: 0.75e6 / 8, rtt: 150 }
const { chromium } = browserDeps()
const browser = await chromium.launch()

const OBSERVE = `window.__m={lcp:[],events:[]};
new PerformanceObserver(function(l){l.getEntries().forEach(function(e){var el=e.element;window.__m.lcp.push({t:e.startTime,size:e.size,el:el?(el.tagName+(el.getAttribute('data-testid')?'['+el.getAttribute('data-testid')+']':'')+' '+(el.currentSrc||el.textContent||'').trim().slice(0,40)):null})})}).observe({type:'largest-contentful-paint',buffered:true});
new PerformanceObserver(function(l){l.getEntries().forEach(function(e){if(e.interactionId)window.__m.events.push({id:e.interactionId,d:e.duration,name:e.name})})}).observe({type:'event',buffered:true,durationThreshold:16});`

type Run = { site: string; path: string; fp: number; fcp: number; lcp: number; lcpEl: string; inp: number; taps: number; heroPhoto: boolean }

async function once(site: string, path: string): Promise<Run> {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 })
  await ctx.route(/clarity\.ms|facebook\.(com|net)|affonso\.io|_vercel\/insights/, (r) => r.abort())
  if (chosen) await ctx.addCookies([{ name: 'q_consent', value: 'rejected', url: site }])
  const page = await ctx.newPage()
  let heroPhoto = false
  page.on('request', (r) => { if (r.url().includes('/photos/hero-b')) heroPhoto = true })
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions', { offline: false, downloadThroughput: NET.down, uploadThroughput: NET.up, latency: NET.rtt })
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  await page.addInitScript({ content: OBSERVE })
  await page.goto(site + path, { waitUntil: 'load', timeout: 120_000 })
  await page.waitForTimeout(2500)
  const paints = (await page.evaluate("performance.getEntriesByType('paint').map(function(p){return [p.name,p.startTime]})")) as Array<[string, number]>
  // the taps of T-236: the menu opened and shut twice, then six questions opened and shut
  for (let i = 0; i < 2; i++) {
    await page.getByTestId('site-menu-button').tap(); await page.waitForTimeout(400)
    await page.getByTestId('site-menu-close').tap(); await page.waitForTimeout(400)
  }
  const questions = page.locator('details > summary')
  const n = Math.min(6, await questions.count())
  for (let i = 0; i < n; i++) {
    const q = questions.nth(i)
    await q.scrollIntoViewIfNeeded(); await page.waitForTimeout(300)
    await q.tap(); await page.waitForTimeout(400)
    await q.tap(); await page.waitForTimeout(400)
  }
  await page.waitForTimeout(800)
  const m = (await page.evaluate('window.__m')) as { lcp: Array<{ t: number; el: string }>; events: Array<{ id: number; d: number }> }
  const byTap = new Map<number, number>()
  for (const e of m.events) byTap.set(e.id, Math.max(byTap.get(e.id) ?? 0, e.d))
  const last = m.lcp[m.lcp.length - 1]
  await ctx.close()
  return {
    site, path,
    fp: Math.round(paints.find((p) => p[0] === 'first-paint')?.[1] ?? -1),
    fcp: Math.round(paints.find((p) => p[0] === 'first-contentful-paint')?.[1] ?? -1),
    lcp: Math.round(last?.t ?? -1),
    lcpEl: last?.el ?? '?',
    inp: Math.max(0, ...byTap.values()),
    taps: byTap.size,
    heroPhoto,
  }
}

const all: Run[] = []
for (let r = 0; r < runs; r++) {
  for (const path of paths) {
    for (const site of r % 2 ? [...sites].reverse() : sites) {
      const run = await once(site, path)
      all.push(run)
      console.log(JSON.stringify(run))
    }
  }
}
await browser.close()

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2) }
console.log('\nmedians (ms) over', runs, 'runs')
for (const path of paths) {
  for (const site of sites) {
    const rs = all.filter((r) => r.site === site && r.path === path)
    const els = [...new Set(rs.map((r) => r.lcpEl))]
    console.log(`${site}${path}  first paint ${median(rs.map((r) => r.fp))}  FCP ${median(rs.map((r) => r.fcp))}  LCP ${median(rs.map((r) => r.lcp))}  INP ${median(rs.map((r) => r.inp))}  (taps ${median(rs.map((r) => r.taps))}; hero photo requested in ${rs.filter((r) => r.heroPhoto).length}/${rs.length}; LCP element: ${els.join(' | ')})`)
  }
}
