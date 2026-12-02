// T-225, by hand (not a check): the before-and-after pictures the ticket asks for, and how fast the
// customer's two pages load.
//
//   pictures   home, pricing, features, murph, trades, sign-up, a customer's quote page and the
//              dashboard home, each as ONE whole-page picture at 1280 and 390 px wide
//              (a clipped piece of a whole-page picture is offset under reduced motion: whole pages only)
//   timing     the quote page and the website form, `--loads` loads each (a fresh browser context
//              every time, no cache): first byte, DOM ready, load, largest paint, and the bytes of
//              script the page fetched
//
// It talks to the local servers over HTTP and reads the local database, so the same script looks at
// an older checkout's servers. Start them with the AI stand-in (no model is asked), for example:
//   node scripts/checks/run.mjs quick --only t170 --keep-servers
//   PLAYWRIGHT_DIR=$PWD/.checks/browser npx tsx scripts/hardcore-test/look-t225.mts --label before
// Compare two runs:   … look-t225.mts --compare before after
import path from 'node:path'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { h } from './t201/harness.mts'
import { ROOT } from './lib.mjs'

const args = process.argv.slice(2)
const argValue = (name: string, fallback: string) => {
  const i = args.indexOf(name)
  return i >= 0 && args[i + 1] ? args[i + 1]! : fallback
}
const base = path.join(ROOT, 'scripts/hardcore-test/results/t225-look')
const { browserDeps } = await import('./browser.mjs')
const deps = browserDeps() as { chromium: typeof import('playwright').chromium; PNG?: { sync: { read: (b: Buffer) => { width: number; height: number; data: Buffer } } } }

if (args.includes('--compare')) {
  const [a, b] = [args[args.indexOf('--compare') + 1]!, args[args.indexOf('--compare') + 2]!]
  const { PNG } = await import(path.join(process.env.PLAYWRIGHT_DIR || path.join(ROOT, '.checks/browser'), 'node_modules/pngjs/lib/png.js'))
  const names = JSON.parse(readFileSync(path.join(base, a, 'pictures.json'), 'utf8')) as string[]
  console.log(`| page | ${a} | ${b} | pixels that differ |`)
  console.log('|---|---|---|---|')
  for (const name of names) {
    const fa = path.join(base, a, name), fb = path.join(base, b, name)
    if (!existsSync(fa) || !existsSync(fb)) { console.log(`| ${name} | ${existsSync(fa) ? 'there' : 'MISSING'} | ${existsSync(fb) ? 'there' : 'MISSING'} | |`); continue }
    const A = PNG.sync.read(readFileSync(fa)), B = PNG.sync.read(readFileSync(fb))
    let differ = 0
    if (A.width === B.width && A.height === B.height) {
      for (let i = 0; i < A.data.length; i += 4) if (Math.abs(A.data[i]! - B.data[i]!) + Math.abs(A.data[i + 1]! - B.data[i + 1]!) + Math.abs(A.data[i + 2]! - B.data[i + 2]!) > 24) differ++
    }
    const same = A.width === B.width && A.height === B.height
    console.log(`| ${name} | ${A.width}×${A.height} | ${B.width}×${B.height} | ${same ? `${differ} (${((differ / (A.width * A.height)) * 100).toFixed(2)}%)` : 'the sizes differ'} |`)
  }
  for (const label of [a, b]) {
    const file = path.join(base, label, 'timing.json')
    if (existsSync(file)) console.log(`\n${label}: ${JSON.stringify(JSON.parse(readFileSync(file, 'utf8')).summary)}`)
  }
  process.exit(0)
}

const label = argValue('--label', 'run')
const loads = Number(argValue('--loads', '9'))
const outDir = path.join(base, label)
mkdirSync(outDir, { recursive: true })
const { app, cfg } = h

// one business, one priced estimate, the same every run (the AI stand-in words it)
const biz = await h.business('look')
const key = await h.siteKey(biz)
const serviceId = await h.paintService(biz)
const quote = await h.submit(key, serviceId, 'Jordan Avery')
const row = await h.waitForQuote(quote.id, (r) => ['sent', 'viewed', 'pending_review', 'failed'].includes(String(r.status)))
console.log(`estimate ${quote.id}: ${row.status}`)
const quoteUrl = `${app}/q/${quote.id}?token=${quote.token}`
const cookiePair = biz.cookie.Cookie.split('; ').map((pair) => {
  const at = pair.indexOf('=')
  return { name: pair.slice(0, at), value: pair.slice(at + 1), domain: new URL(app).hostname, path: '/' }
})

const browser = await deps.chromium.launch()
const PAGES: Array<{ name: string; url: string; signedIn?: boolean; mask?: string[] }> = [
  { name: 'home', url: `${app}/` },
  { name: 'pricing', url: `${app}/pricing` },
  { name: 'features', url: `${app}/features` },
  { name: 'murph', url: `${app}/murph` },
  { name: 'trades', url: `${app}/trades` },
  { name: 'signup', url: `${app}/signup` },
  { name: 'quote', url: quoteUrl },
  { name: 'dashboard', url: `${app}/app`, signedIn: true },
]
const pictures: string[] = []
// --timing-only: no pictures, only the two pages' load times
for (const width of args.includes('--timing-only') ? [] : [1280, 390]) {
  for (const page of PAGES) {
    const ctx = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 }, reducedMotion: 'reduce', deviceScaleFactor: 1 })
    if (page.signedIn) await ctx.addCookies(cookiePair)
    const p = await ctx.newPage()
    const res = await p.goto(page.url, { waitUntil: 'load', timeout: 60_000 })
    await p.waitForTimeout(1800) // fonts, lazy pictures, the first data
    // every lazy picture into view once, then back to the top, so a whole-page picture has them all
    await p.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)) }
      window.scrollTo(0, 0)
    })
    await p.waitForTimeout(700)
    const name = `${page.name}-${width}.png`
    await p.screenshot({ path: path.join(outDir, name), fullPage: true })
    pictures.push(name)
    console.log(`${name}: HTTP ${res?.status()} ${new URL(p.url()).pathname}`)
    await ctx.close()
  }
}
if (pictures.length) writeFileSync(path.join(outDir, 'pictures.json'), JSON.stringify(pictures))

// ---- timing: the customer's two pages ----
const median = (xs: number[]) => {
  const s = xs.filter(Number.isFinite).sort((x, y) => x - y)
  return s.length === 0 ? NaN : s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2
}
async function timeOf(url: string, ready: string) {
  const out: Array<Record<string, number>> = []
  for (let i = 0; i < loads; i++) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 })
    const p = await ctx.newPage()
    await p.addInitScript(() => {
      ;(window as unknown as { __lcp: number }).__lcp = 0
      new PerformanceObserver((list) => { for (const e of list.getEntries()) (window as unknown as { __lcp: number }).__lcp = e.startTime }).observe({ type: 'largest-contentful-paint', buffered: true })
    })
    const t0 = Date.now()
    await p.goto(url, { waitUntil: 'load', timeout: 60_000 })
    await p.locator(ready).first().waitFor({ timeout: 30_000 })
    const readyMs = Date.now() - t0
    await p.waitForTimeout(400)
    const m = await p.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming
      const scripts = (performance.getEntriesByType('resource') as PerformanceResourceTiming[]).filter((r) => r.initiatorType === 'script' || /\.js(\?|$)/.test(r.name))
      return { firstByte: nav.responseStart, domReady: nav.domContentLoadedEventEnd, load: nav.loadEventEnd, lcp: (window as unknown as { __lcp: number }).__lcp, scriptBytes: scripts.reduce((s, r) => s + (r.encodedBodySize || r.transferSize || 0), 0), scripts: scripts.length, htmlBytes: nav.encodedBodySize }
    })
    out.push({ ...m, ready: readyMs })
    await ctx.close()
  }
  const pick = (k: string) => Math.round(median(out.map((r) => r[k]!)))
  return { loads: out.length, firstByteMs: pick('firstByte'), domReadyMs: pick('domReady'), loadMs: pick('load'), largestPaintMs: pick('lcp'), readyMs: pick('ready'), scriptKB: Math.round(pick('scriptBytes') / 1024), scripts: pick('scripts'), htmlKB: Math.round(pick('htmlBytes') / 1024) }
}
const summary = {
  quotePage: await timeOf(quoteUrl, 'main, [data-testid=quote-total], h1'),
  websiteForm: await timeOf(`${app}/embed/${key}`, 'form, [data-testid=start-choices], button'),
}
await browser.close()
writeFileSync(path.join(outDir, 'timing.json'), JSON.stringify({ at: new Date().toISOString(), summary }, null, 1))
console.log('\n| page | loads | first byte | DOM ready | load | largest paint | scripts fetched |')
console.log('|---|---|---|---|---|---|---|')
for (const [name, t] of Object.entries(summary)) console.log(`| ${name} | ${t.loads} | ${t.firstByteMs} ms | ${t.domReadyMs} ms | ${t.loadMs} ms | ${t.largestPaintMs} ms | ${t.scripts} files, ${t.scriptKB} KB |`)
console.log(`\npictures and timing in ${outDir}`)
