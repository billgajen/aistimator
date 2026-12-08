// T-239 — Meta's sign-up events come only from real sign-ups.
// Runs against the `t236` set (scripts/checks/manifest.mjs): the BUILT web app with a stand-in pixel id. The server's
// Conversions API is not configured there, so nothing can reach Meta; what the server decided is read from what it
// keeps (the account's claim) and the cookies it sets. The browser answers Meta's script with a stand-in that records
// every fbq call. Accounts are made with Supabase's admin API carrying the metadata sign-up stores (the built app sends
// no email: the sign-up route itself is covered by the unit tests). No model is asked.
//
//   A  /api/marketing/event: CompleteRegistration refused (400); StartSignup taken only from our own page, from a
//      person's browser, once per 30 minutes (q_started)
//   B  the first confirmation of a new account: claimed once (the account keeps its provider), the dashboard's cookie
//      with the stored id; the same link again: nothing; the consent rules hold it back (UK without consent, GPC)
//   C  the dashboard in a phone browser, after pressing "Confirm": ONE CompleteRegistration with the stored id, no
//      PageView, no automatic events, the cookie gone; a reload fires nothing
//   D  the sign-up page fires no CompleteRegistration (its answer is stood in for: no email is sent)
import { h, finish } from './t201/harness.mts'
import { http } from './lib.mjs'
import { browserDeps } from './browser.mjs'

const { app, cfg, check, section, shortId } = h
const PIXEL_ID = '236000000000001'
const PHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
const admin = { apikey: cfg.serviceKey as string, Authorization: `Bearer ${cfg.serviceKey as string}` }
const FB = `(function(){var f=window.fbq;var seen=window.__fb={calls:[]};var rec=function(a){seen.calls.push(JSON.parse(JSON.stringify(Array.prototype.slice.call(a))))};(f.queue||[]).forEach(rec);f.queue=[];f.callMethod=function(){rec(arguments)}})();`
const newEventId = () => Array.from({ length: 32 }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('')

/** A new, unconfirmed account with the metadata sign-up stores, and its confirmation token */
async function newAccount(label: string, metadata: Record<string, unknown>) {
  const id = shortId()
  const email = `owner+t239-${label}-${id}@hardcore.test`
  const password = `Hardcore-${id}-Aa1!`
  const made = await http('POST', `${cfg.supabaseUrl}/auth/v1/admin/generate_link`, { headers: admin, body: { type: 'signup', email, password, data: { business_name: `Harlow ${label} ${id}`, country: 'US', currency: 'USD', ...metadata } } })
  const token = (made.json?.hashed_token ?? made.json?.properties?.hashed_token ?? '') as string
  const userId = (made.json?.id ?? made.json?.user?.id ?? '') as string
  return { email, password, token, userId }
}
/** The account as Supabase keeps it */
async function account(userId: string) {
  const got = await http('GET', `${cfg.supabaseUrl}/auth/v1/admin/users/${userId}`, { headers: admin })
  return (got.json ?? {}) as { app_metadata?: Record<string, unknown>; email_confirmed_at?: string | null }
}
/** The claim is written AFTER the answer (T-239: the person never waits for it): wait for it, or 3 s for none */
async function settled(userId: string, expectClaim = true) {
  const until = Date.now() + (expectClaim ? 10_000 : 3_000)
  let got = await account(userId)
  while (Date.now() < until && (expectClaim ? !got.app_metadata?.meta_registration : true)) {
    await new Promise((resolve) => setTimeout(resolve, 250))
    got = await account(userId)
  }
  return got
}
/** Press "Confirm" without a browser: the cookies the answer sets */
async function pressConfirm(token: string, headers: Record<string, string> = {}) {
  const res = await fetch(`${app}/api/auth/confirm`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': PHONE_UA, 'X-Forwarded-For': `10.239.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`, ...headers },
    body: new URLSearchParams({ type: 'signup', token_hash: token }),
  })
  return { status: res.status, location: res.headers.get('location') ?? '', setCookie: res.headers.getSetCookie().join('\n') }
}
/** q_registered lasts 10 minutes: Max-Age=600, or (as the built app writes it) an Expires 10 minutes ahead */
function tenMinutes(setCookie: string): boolean {
  const line = setCookie.split('\n').find((c) => c.startsWith('q_registered=')) ?? ''
  if (/Max-Age=600\b/i.test(line)) return true
  const expires = Date.parse(line.match(/Expires=([^;]+)/i)?.[1] ?? '')
  return Number.isFinite(expires) && Math.abs(expires - Date.now() - 600_000) < 60_000
}
const claimOf = (a: { app_metadata?: Record<string, unknown> }) => a.app_metadata?.meta_registration as { at?: string; allowed?: boolean } | undefined

const { chromium } = browserDeps()
const browser = await chromium.launch()

try {
  // =========================================================================
  section('A. /api/marketing/event')
  // =========================================================================
  {
    const post = (body: Record<string, unknown>, headers: Record<string, string>) =>
      fetch(`${app}/api/marketing/event`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.${Math.floor(Math.random() * 200) + 1}`, ...headers }, body: JSON.stringify(body) })
    const ours = { origin: app, 'user-agent': PHONE_UA }
    const complete = await post({ eventName: 'CompleteRegistration', eventId: newEventId(), email: 'someone@example.com' }, ours)
    check('CompleteRegistration is refused (400), even from our own page in a person\'s browser', complete.status === 400, complete.status)
    const start = (headers: Record<string, string>) => post({ eventName: 'StartSignup', eventId: newEventId() }, headers)
    const taken = await start(ours)
    const takenBody = (await taken.json()) as { ok?: boolean; sent?: boolean }
    check('StartSignup from our own page in a person\'s browser: taken, and q_started set for 30 minutes', taken.status === 200 && takenBody.ok === true && /q_started=1/.test(taken.headers.get('set-cookie') ?? '') && /Max-Age=1800/.test(taken.headers.get('set-cookie') ?? ''), { body: takenBody, setCookie: taken.headers.get('set-cookie') })
    const dropped: Array<[string, Record<string, string>]> = [
      ['again within 30 minutes (the cookie)', { ...ours, cookie: 'q_started=1' }],
      ['a robot (Googlebot)', { ...ours, 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' }],
      ['Meta\'s own fetcher (meta-externalads)', { ...ours, 'user-agent': 'meta-externalads/1.1' }],
      ['a headless browser', { ...ours, 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 HeadlessChrome/131.0 Safari/537.36' }],
      ['no user agent', { origin: app, 'user-agent': '' }],
      ['another site', { ...ours, origin: 'https://elsewhere.example' }],
      ['neither Origin nor Referer (a script)', { 'user-agent': PHONE_UA }],
    ]
    for (const [what, headers] of dropped) {
      const res = await start(headers)
      const body = (await res.json()) as { ok?: boolean; sent?: boolean }
      check(`StartSignup from ${what}: 200 { sent: false }, nothing taken (no cookie)`, res.status === 200 && body.ok === true && body.sent === false && !/q_started/.test(res.headers.get('set-cookie') ?? ''), { status: res.status, body, setCookie: res.headers.get('set-cookie') })
    }
    const viaReferer = await start({ 'user-agent': PHONE_UA, referer: `${app}/pricing` })
    check('…and a Referer from our own page stands in for a missing Origin', /q_started=1/.test(viaReferer.headers.get('set-cookie') ?? ''))
  }

  // =========================================================================
  section('B. The first confirmation of a new account')
  // =========================================================================
  {
    const eventId = newEventId()
    const fresh = await newAccount('us', { signup_meta_event_id: eventId })
    const first = await pressConfirm(fresh.token)
    const kept = await settled(fresh.userId)
    check('confirmed: on to the dashboard', first.status === 303 && new URL(first.location, app).pathname === '/app', first)
    check('the dashboard\'s cookie carries the stored id, for 10 minutes, readable by its script', first.setCookie.includes(`q_registered=${eventId}`) && tenMinutes(first.setCookie) && !/q_registered=[^\n]*HttpOnly/i.test(first.setCookie), first.setCookie.split('\n').filter((c) => c.startsWith('q_')))
    check('the account is claimed once, allowed, and keeps its provider', claimOf(kept)?.allowed === true && typeof claimOf(kept)?.at === 'string' && kept.app_metadata?.provider === 'email', kept.app_metadata)
    const again = await pressConfirm(fresh.token)
    check('the same link again: no cookie, the claim unchanged', !again.setCookie.includes('q_registered') && JSON.stringify(claimOf(await settled(fresh.userId, false))) === JSON.stringify(claimOf(kept)), again)

    const uk = await newAccount('uk', { signup_meta_event_id: newEventId(), country: 'GB', currency: 'GBP' })
    const ukPressed = await pressConfirm(uk.token)
    check('a UK business that never accepted marketing cookies: claimed as held back, no cookie', !ukPressed.setCookie.includes('q_registered') && claimOf(await settled(uk.userId))?.allowed === false, ukPressed.setCookie)
    const ukYes = await newAccount('ukyes', { signup_meta_event_id: newEventId(), country: 'GB', currency: 'GBP', signup_marketing_consent: 'accepted' })
    const ukYesPressed = await pressConfirm(ukYes.token, { 'x-vercel-ip-country': 'GB', cookie: 'q_ask=1; q_consent=accepted' })
    check('…one that accepted: allowed, and the cookie', ukYesPressed.setCookie.includes('q_registered=') && claimOf(await settled(ukYes.userId))?.allowed === true, ukYesPressed.setCookie)
    const gpc = await newAccount('gpc', { signup_meta_event_id: newEventId() })
    const gpcPressed = await pressConfirm(gpc.token, { 'sec-gpc': '1' })
    check('Global Privacy Control: held back, no cookie', !gpcPressed.setCookie.includes('q_registered') && claimOf(await settled(gpc.userId))?.allowed === false)
    const none = await newAccount('none', {})
    const nonePressed = await pressConfirm(none.token)
    check('an account made with no event id (not by our sign-up): nothing claimed, no cookie', !nonePressed.setCookie.includes('q_registered') && claimOf(await settled(none.userId, false)) === undefined)
  }

  // =========================================================================
  section('C. The dashboard fires the pixel\'s half, once')
  // =========================================================================
  {
    const eventId = newEventId()
    const fresh = await newAccount('browser', { signup_meta_event_id: eventId })
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce', userAgent: PHONE_UA })
    for (const blocked of ['https://*.clarity.ms/**', 'https://*.facebook.com/**', 'https://cdn.affonso.io/**', 'https://api.affonso.io/**', '**/_vercel/insights/**']) await ctx.route(blocked, (route) => route.abort())
    let scripts = 0
    await ctx.route('https://connect.facebook.net/**', (route) => (scripts++, route.fulfill({ status: 200, contentType: 'application/javascript', body: FB })))
    const page = await ctx.newPage()
    await page.goto(`${app}/auth/confirm?type=signup&token_hash=${encodeURIComponent(fresh.token)}`, { waitUntil: 'networkidle' })
    await page.getByTestId('confirm-button').click()
    await page.waitForURL((url) => url.pathname.startsWith('/app'), { timeout: 30_000 })
    await page.waitForFunction('Boolean(window.__fb)', null, { timeout: 15_000 }).catch(() => undefined)
    await page.waitForTimeout(1000)
    const calls = ((await page.evaluate('window.__fb ? window.__fb.calls : null')) ?? []) as unknown[][]
    const completes = calls.filter((c) => c[0] === 'track' && c[1] === 'CompleteRegistration')
    check('ONE CompleteRegistration, with the stored id', completes.length === 1 && JSON.stringify(completes[0]![3]) === JSON.stringify({ eventID: eventId }), calls)
    check('…with automatic events off, for our pixel, and no PageView', calls.some((c) => c[0] === 'set' && c[1] === 'autoConfig' && c[2] === false && c[3] === PIXEL_ID) && calls.some((c) => c[0] === 'init' && c[1] === PIXEL_ID) && !calls.some((c) => c[1] === 'PageView'), calls)
    const cookies = await ctx.cookies()
    check('the cookie is gone', !cookies.some((c) => c.name === 'q_registered'), cookies.map((c) => c.name))
    await page.reload({ waitUntil: 'networkidle' })
    await page.waitForTimeout(1000)
    check('a reload: Meta\'s script is not asked for again, nothing fired', scripts === 1 && (await page.evaluate('window.__fb ? window.__fb.calls.length : 0')) === 0, { scripts })
    await ctx.close()
  }

  // =========================================================================
  section('D. The sign-up page')
  // =========================================================================
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce', userAgent: PHONE_UA })
    for (const blocked of ['https://*.clarity.ms/**', 'https://*.facebook.com/**', 'https://cdn.affonso.io/**', 'https://api.affonso.io/**', '**/_vercel/insights/**']) await ctx.route(blocked, (route) => route.abort())
    await ctx.route('https://connect.facebook.net/**', (route) => route.fulfill({ status: 200, contentType: 'application/javascript', body: FB }))
    const events: string[] = []
    await ctx.route('**/api/marketing/event', async (route) => {
      events.push(String((JSON.parse(route.request().postData() ?? '{}') as { eventName?: string }).eventName))
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"sent":false}' })
    })
    // the sign-up request is answered here: this server sends no email
    await ctx.route('**/api/auth/signup', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }))
    const page = await ctx.newPage()
    await page.goto(`${app}/signup`, { waitUntil: 'networkidle' })
    await page.locator('#businessName').fill('Harlow T239')
    await page.locator('#email').fill(`owner+t239d-${shortId()}@hardcore.test`)
    await page.locator('#password').fill(`Hardcore-${shortId()}-Aa1!`)
    await page.getByRole('button', { name: /create account/i }).click()
    await page.getByTestId('signup-sent').waitFor({ timeout: 20_000 }).catch(() => undefined)
    await page.waitForTimeout(1000)
    const calls = ((await page.evaluate('window.__fb ? window.__fb.calls : null')) ?? []) as unknown[][]
    check('"Check your email" is shown', await page.getByTestId('signup-sent').isVisible())
    check('no CompleteRegistration: neither the pixel nor our route', !calls.some((c) => c[1] === 'CompleteRegistration') && !events.includes('CompleteRegistration'), { calls, events })
    await ctx.close()
  }
} catch (error) {
  check('the script ran to the end', false, error instanceof Error ? error.message : String(error))
}
await browser.close()
process.exit(finish())
