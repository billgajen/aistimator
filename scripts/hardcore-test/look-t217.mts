// T-217, for looking only (not a check): pictures of the screens verify-t217 does not photograph.
//   part "portal"  (the t217 servers): Availability's two new settings, the Bookings row of a visit a
//                  customer booked, and the customer's confirmation email with a logo, light and dark
//   part "site"    (a server started with both switches "all"): Home, Features, Pricing and a trade page
// Run:  PLAYWRIGHT_DIR=$PWD/.checks/browser npx tsx scripts/hardcore-test/look-t217.mts portal|site
import nodeHttp from 'node:http'
import path from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { h } from './t201/harness.mts'
import { ROOT, http, sessionCookieHeader, shortId } from './lib.mjs'
import { defaultAvailability } from '../../apps/web/src/lib/calendar/availability'

const { app, cfg, sb, rows, patch } = h
const part = process.argv[2] ?? 'portal'
const outDir = path.join(ROOT, 'scripts/hardcore-test/results/t217/look')
mkdirSync(outDir, { recursive: true })
const { browserDeps } = await import('./browser.mjs')
const browser = await browserDeps().chromium.launch()
const admin = { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` }

if (part === 'site') {
  for (const width of [390, 1280]) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' })
    const p = await ctx.newPage()
    for (const [name, url] of [['home', '/'], ['features', '/features'], ['pricing', '/pricing'], ['trade', '/trades/painting']] as const) {
      await p.goto(`${app}${url}`, { waitUntil: 'networkidle' })
      const launch = p.locator('[data-testid=launch], [data-testid=trade-launch-lines], [data-feature=assistant], [data-feature=calendar]')
      console.log(width, name, 'launch parts:', await launch.count(), 'fits:', await p.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1'))
      if (name === 'pricing') {
        await p.screenshot({ path: path.join(outDir, `site-${name}-${width}.png`), fullPage: true })
        continue
      }
      for (let i = 0; i < (await launch.count()); i++) {
        await launch.nth(i).scrollIntoViewIfNeeded()
        await p.waitForTimeout(500)
        await p.screenshot({ path: path.join(outDir, `site-${name}-${width}-${i}.png`) })
      }
    }
    await ctx.close()
  }
  await browser.close()
  process.exit(0)
}

// ---- portal ----
const mails: Array<{ To: string; HtmlBody: string; Tag?: string }> = []
const standIn = nodeHttp.createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', (c: Buffer) => chunks.push(c))
  req.on('end', () => {
    const url = req.url ?? '/'
    if (url.startsWith('/postmark/email')) mails.push(JSON.parse(Buffer.concat(chunks).toString('utf8')))
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(url.startsWith('/upstash') ? JSON.stringify({ result: 1 }) : url.includes('/push') ? JSON.stringify({ data: [] }) : JSON.stringify({ ErrorCode: 0, MessageID: 'm' }))
  })
})
await new Promise<void>((resolve) => standIn.listen(8803, '127.0.0.1', resolve))

const tenantId = 'tnt_t217startopen0000000a'
await http('DELETE', `${cfg.supabaseUrl}/rest/v1/tenants?id=eq.${tenantId}`, { headers: admin })
const id = shortId()
const email = `owner+t217-look-${id}@hardcore.test`
const password = `Hardcore-${id}-Aa1!`
const user = await sb.createUser(email, password, 'Harlow & Sons Fencing')
await sb.insert('tenants', { id: tenantId, name: 'Harlow & Sons Fencing', slug: `harlow-look-${id}` })
const made = (await rows('user_profiles', `id=eq.${user.id}&select=tenant_id`))[0]?.tenant_id as string | undefined
if (made) {
  await patch('user_profiles', `id=eq.${user.id}`, { tenant_id: tenantId })
  await http('DELETE', `${cfg.supabaseUrl}/rest/v1/tenants?id=eq.${made}`, { headers: admin })
} else await sb.insert('user_profiles', { id: user.id, tenant_id: tenantId, role: 'owner', display_name: 'Owner' })
const cookie = { Cookie: sessionCookieHeader(cfg, await sb.signIn(email, password)) }
await http('PUT', `${app}/api/tenant`, { headers: cookie, body: { region: 'US', currency: 'USD', taxEnabled: false, taxRate: 0, serviceAreaMode: 'none', serviceAreaValues: [] } })
const biz = { cookie, tenantId, email, name: 'Harlow & Sons Fencing' }
const serviceId = await h.paintService(biz as never)
const key = await h.siteKey(biz as never)
await http('PUT', `${app}/api/calendar/availability`, { headers: cookie, body: { availability: defaultAvailability(), timeZone: 'America/New_York' } })

// a logo: drawn here, 640 by 240
{
  const ctx = await browser.newContext({ viewport: { width: 800, height: 400 }, deviceScaleFactor: 1 })
  const p = await ctx.newPage()
  await p.setContent('<div id="l" style="width:640px;height:240px;display:flex;align-items:center;gap:28px;font:700 76px Georgia,serif;color:#14342b;background:transparent"><span style="display:inline-block;width:150px;height:150px;border-radius:32px;background:#1f6f5c"></span>Harlow</div>')
  const png = await p.locator('#l').screenshot({ omitBackground: true })
  await ctx.close()
  const form = new FormData()
  form.append('file', new Blob([png], { type: 'image/png' }), 'logo.png')
  const up = await fetch(`${app}/api/tenant/logo`, { method: 'POST', headers: cookie, body: form })
  console.log('logo', up.status, JSON.stringify(((await rows('tenants', `id=eq.${tenantId}&select=branding_json`))[0]?.branding_json as { logoSize?: unknown }).logoSize))
}
const times = await http('GET', `${app}/api/public/visits?tenantKey=${key}`)
const window0 = ((times.json?.days ?? []) as Array<{ windows: Array<{ start: string; end: string }> }>).flatMap((d) => d.windows)[0]
const booked = await http('POST', `${app}/api/public/visits`, { body: { tenantKey: key, serviceId, note: 'The side gate sticks and two panels lean.', name: 'Dana Reyes', email: 'dana.reyes@example.com', phone: '(555) 201-3434', address: '12 Elm Street, Springfield', window: window0 }, timeoutMs: 60_000 })
console.log('booked', booked.status)
for (let i = 0; i < 40 && !mails.some((m) => m.Tag === 'booking-booked'); i++) await new Promise((r) => setTimeout(r, 300))
const mail = mails.find((m) => m.Tag === 'booking-booked')
writeFileSync(path.join(outDir, 'email.html'), mail?.HtmlBody ?? 'no email')

for (const width of [390, 1280]) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' })
  await ctx.addCookies(cookie.Cookie.split('; ').map((pair) => ({ name: pair.slice(0, pair.indexOf('=')), value: pair.slice(pair.indexOf('=') + 1), url: new URL(app).origin })))
  const p = await ctx.newPage()
  await p.goto(`${app}/app/calendar`, { waitUntil: 'domcontentloaded' })
  await p.getByText('Dana Reyes').first().waitFor({ timeout: 30_000 }).catch(() => console.log('no agenda row'))
  await p.screenshot({ path: path.join(outDir, `agenda-${width}.png`), fullPage: true })
  // the Availability settings: wherever the two new controls are
  const visits = p.locator('[data-testid=visits-bookable]')
  if ((await visits.count()) === 0) {
    for (const name of ['Availability', 'Settings', 'Working hours']) {
      const tab = p.getByRole('tab', { name }).or(p.getByRole('link', { name })).or(p.getByRole('button', { name }))
      if ((await tab.count()) > 0) {
        await tab.first().click()
        if (await visits.waitFor({ timeout: 5_000 }).then(() => true).catch(() => false)) break
      }
    }
  }
  console.log(width, 'availability controls:', await visits.count(), await p.locator('[data-testid=visit-length]').count(), p.url())
  if ((await visits.count()) > 0) {
    await visits.scrollIntoViewIfNeeded()
    await p.waitForTimeout(300)
    await p.screenshot({ path: path.join(outDir, `availability-${width}.png`) })
  }
  await ctx.close()
  // the email, as a mail program shows it: light, and with the reader's dark setting
  for (const scheme of ['light', 'dark'] as const) {
    const e = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: scheme })
    const ep = await e.newPage()
    await ep.setContent(mail?.HtmlBody ?? 'no email', { waitUntil: 'networkidle' })
    const logo = ep.locator('[data-role=business-logo] img')
    console.log(width, scheme, 'logo box:', JSON.stringify(await logo.boundingBox().catch(() => null)), 'natural:', await logo.evaluate((img) => [(img as HTMLImageElement).naturalWidth, (img as HTMLImageElement).naturalHeight]).catch(() => null))
    await ep.screenshot({ path: path.join(outDir, `email-${scheme}-${width}.png`) })
    await e.close()
  }
}
await browser.close()
standIn.close()
process.exit(0)
