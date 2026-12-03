// T-218, for looking only (not a check): pictures of the redesigned start screen with a logo, the
// keyboard focus on its first card, a view it leads to, and the dashboard menu's "Assistant" item
// (highlighted, selected, with its count, on the desktop panel and in the phone menu).
// It signs in as the business verify-t217 left set up, so run that first with --keep-servers:
//   node scripts/checks/run.mjs quick --only t217 --sets t217 --keep-servers
//   PLAYWRIGHT_DIR=$PWD/.checks/browser npx tsx scripts/hardcore-test/look-t218.mts
import path from 'node:path'
import { mkdirSync } from 'node:fs'
import { h } from './t201/harness.mts'
import { ROOT, sessionCookieHeader } from './lib.mjs'
import { embedSnippet } from '../../apps/web/src/lib/embed-snippet'

const { app, cfg, sb, rows } = h
const outDir = path.join(ROOT, 'scripts/hardcore-test/results/t218')
mkdirSync(outDir, { recursive: true })
const tenantId = 'tnt_t217startopen0000000a'
const tenant = (await rows('tenants', `id=eq.${tenantId}&select=name,slug`))[0] as { name: string; slug: string } | undefined
if (!tenant) throw new Error('run verify-t217 first: its business is not there')
const id = tenant.name.split(' ').pop()!
const cookie = { Cookie: sessionCookieHeader(cfg, await sb.signIn(`owner+t217-all-a-${id}@hardcore.test`, `Hardcore-${id}-Aa1!`)) }
const key = String((await rows('tenant_sites', `tenant_id=eq.${tenantId}&select=tenant_key`))[0]?.tenant_key)

const { browserDeps } = await import('./browser.mjs')
const browser = await browserDeps().chromium.launch()

// a logo, drawn here
{
  const ctx = await browser.newContext({ viewport: { width: 800, height: 400 }, deviceScaleFactor: 1 })
  const p = await ctx.newPage()
  await p.setContent('<div id="l" style="width:520px;height:200px;display:flex;align-items:center;gap:24px;font:700 84px Georgia,serif;color:#14342b;background:transparent"><span style="display:inline-block;width:150px;height:150px;border-radius:32px;background:#1f6f5c"></span>Harlow</div>')
  const png = await p.locator('#l').screenshot({ omitBackground: true })
  await ctx.close()
  const form = new FormData()
  form.append('file', new Blob([png], { type: 'image/png' }), 'logo.png')
  console.log('logo', (await fetch(`${app}/api/tenant/logo`, { method: 'POST', headers: cookie, body: form })).status)
}

for (const width of [390, 1280]) {
  // ---- the start screen, with the logo ----
  const ctx = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 }, reducedMotion: 'reduce' })
  const p = await ctx.newPage()
  await p.goto(`${app}/quote/${tenant.slug}`, { waitUntil: 'networkidle' })
  await p.locator('[data-testid=start-choices]').waitFor({ timeout: 30_000 })
  await p.screenshot({ path: path.join(outDir, `start-logo-${width}.png`) })
  await p.keyboard.press('Tab')
  console.log(width, 'first Tab lands on:', await p.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute('data-choice') ?? document.activeElement?.tagName))
  await p.screenshot({ path: path.join(outDir, `start-focus-${width}.png`) })
  await p.locator('[data-testid=start-choice][data-choice=visit]').click()
  await p.locator('[data-testid=visit-flow]').waitFor({ timeout: 10_000 })
  await p.screenshot({ path: path.join(outDir, `start-visit-${width}.png`) })
  // the form inside a frame, as the website widget shows it
  await p.setContent(`<!doctype html><html><body style="margin:0;font-family:sans-serif"><h1 style="padding:16px">A business's own page</h1><script>window.addEventListener('message', function (e) { var h = e.data && e.data.height; if (typeof h === 'number') document.getElementById('form').style.height = h + 'px' })</script><iframe id="form" src="${app}/embed/${key}" style="display:block;width:100%;max-width:640px;margin:0 auto;height:300px;border:0"></iframe></body></html>`)
  await p.frameLocator('#form').locator('[data-testid=start-choices]').waitFor({ timeout: 30_000 })
  await p.waitForTimeout(800)
  await p.screenshot({ path: path.join(outDir, `start-frame-${width}.png`) })
  // the website widget's own two placements, through the real loader (the code a business pastes)
  for (const placement of ['inline', 'floating'] as const) {
    await p.setContent(`<!doctype html><html><body style="margin:0;font-family:sans-serif"><h1 style="padding:16px">A business's own page</h1><p style="padding:0 16px">Some words of the business's own, above its form.</p>${embedSnippet({ appOrigin: new URL(app).origin, tenantKey: key, placement, experience: 'form' })}</body></html>`)
    // T-227: qolumns-app.js: the form goes in the data-qolumns-form div; the floating panel is in a closed shadow
    // root, so it is opened through the API and its frame found by its address
    if (placement === 'floating') {
      await p.waitForFunction(() => typeof (window as unknown as { QolumnsWidget?: { open?: unknown } }).QolumnsWidget?.open === 'function', null, { timeout: 20_000 })
      await p.evaluate(() => (window as unknown as { QolumnsWidget: { open: () => void } }).QolumnsWidget.open())
    }
    let floating = p.frames().find((fr) => fr.url().includes('/embed/'))
    for (let i = 0; placement === 'floating' && !floating && i < 120; i++) { await p.waitForTimeout(250); floating = p.frames().find((fr) => fr.url().includes('/embed/')) }
    const frame = placement === 'inline' ? p.frameLocator('[data-qolumns-form] iframe') : floating!
    await frame.locator('[data-testid=start-choices]').waitFor({ timeout: 30_000 })
    await p.waitForTimeout(900)
    const box = placement === 'inline' ? await p.locator('[data-qolumns-form] iframe').boundingBox() : await (await floating!.frameElement()).boundingBox()
    console.log(width, placement, 'frame:', JSON.stringify(box), 'cards:', JSON.stringify(await frame.locator('[data-testid=start-choice]').evaluateAll((els) => els.map((el) => [Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)]))), 'sideways scroll inside:', await frame.locator('html').evaluate((el) => el.scrollWidth > el.clientWidth + 1))
    await p.screenshot({ path: path.join(outDir, `start-${placement}-${width}.png`) })
  }
  await ctx.close()

  // ---- the dashboard menu ----
  const d = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' })
  await d.addCookies(cookie.Cookie.split('; ').map((pair) => ({ name: pair.slice(0, pair.indexOf('=')), value: pair.slice(pair.indexOf('=') + 1), url: new URL(app).origin })))
  const dp = await d.newPage()
  for (const [name, url] of [['home', '/app'], ['assistant', '/app/assistant']] as const) {
    await dp.goto(`${app}${url}`, { waitUntil: 'networkidle' })
    if (width < 1024) await dp.getByLabel('Open menu').click().catch(() => undefined)
    const item = dp.locator('[data-testid=nav-item][data-key=assistant]:visible').first()
    await item.waitFor({ timeout: 20_000 })
    await dp.waitForTimeout(600)
    console.log(width, name, await item.evaluate((el) => ({ text: el.textContent, ground: getComputedStyle(el).backgroundColor, colour: getComputedStyle(el).color, icon: getComputedStyle(el.querySelector('svg')!).color, current: el.getAttribute('aria-current'), badge: el.querySelector('[data-testid=nav-badge]')?.textContent ?? null })))
    await dp.screenshot({ path: path.join(outDir, `menu-${name}-${width}.png`) })
  }
  await d.close()
}
await browser.close()
process.exit(0)
