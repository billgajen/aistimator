// T-230 — Assistant Murph: the Phone tab, numbers by country, trial numbers, Settings in groups.
// Runs against the `t230` set of servers (scripts/checks/manifest.mjs): a stand-in Twilio on 8813 holds three
// spare numbers (US, Canada, UK) and one another app uses. No number is bought, no call is made, no model is asked.
//
//   A  a spare number we already hold is given before buying, in the business's country (US, Canada, UK);
//      a free-plan business gets one as a trial
//   B  numbers as people type them: saved as one form, shown in the country's way, a clear error otherwise;
//      the call rules: what cannot work is refused with its reason
//   C  the screens: the Phone tab before and after a number, Settings in four groups, the UK phone companies;
//      tab order; no technical words; desktop and phone
//   D  a trial number is released before its next monthly charge and goes back to the spares; the next
//      business is given it; the first is told its free month has ended
//
// Set T230_SCREENS=<dir> for the pictures.
import nodeHttp from 'node:http'
import { mkdirSync } from 'node:fs'
import { h, finish } from './t201/harness.mts'
import { http, sessionCookieHeader, shortId } from './lib.mjs'
import { browserDeps } from './browser.mjs'
import { PHONE_NUMBER_ERROR } from '../../packages/shared/src/phone-numbers'

const { app, cfg, sb, check, section, rows, patch } = h
const PORT = 8813
const VOICE = 'http://localhost:3000/api/phone/voice'
const FREE = 'tnt_t230phonefree00000000a'
const FREE_B = 'tnt_t230phonefreeb0000000a'
const CA = 'tnt_t230phoneca0000000000a'
const UK = 'tnt_t230phoneuk0000000000a'
const SPARE_US = '+15715206141'
const SPARE_CA = '+15064366440'
const SPARE_GB = '+442084325794'
const OTHER_APP = '+15105550100'
const admin = { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` }
type Json = Record<string, unknown>

// ---------------------------------------------------------------------------
// The stand-in Twilio: the numbers we hold, and every request it is sent
// ---------------------------------------------------------------------------
interface TwilioAsk { method: string; path: string; form: Record<string, string> }
const twilio: TwilioAsk[] = []
const held = [
  { sid: 'PNt230us', phone_number: SPARE_US, voice_url: '', sms_url: '' },
  { sid: 'PNt230ca', phone_number: SPARE_CA, voice_url: 'https://demo.twilio.com/welcome/voice/', sms_url: 'https://demo.twilio.com/welcome/sms/reply/' },
  { sid: 'PNt230gb', phone_number: SPARE_GB, voice_url: '', sms_url: '' },
  { sid: 'PNt230other', phone_number: OTHER_APP, voice_url: 'https://elsewhere.example.test/voice', sms_url: '' },
]
const standIn = nodeHttp.createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', (c: Buffer) => chunks.push(c))
  req.on('end', () => {
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`)
    const form = Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8'))) as Record<string, string>
    const path = url.pathname.replace(/^\/twilio\/2010-04-01\/Accounts\/[^/]+/, '')
    twilio.push({ method: req.method ?? 'GET', path: `${path}${url.search}`, form })
    const send = (status: number, json: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(json))
    }
    if (path === '/IncomingPhoneNumbers.json' && req.method === 'GET') return send(200, { incoming_phone_numbers: held })
    const one = /^\/IncomingPhoneNumbers\/([^/]+)\.json$/.exec(path)
    if (one && req.method === 'POST') {
      const number = held.find((n) => n.sid === one[1])
      if (!number) return send(404, {})
      if (form.VoiceUrl !== undefined) number.voice_url = form.VoiceUrl
      return send(200, number)
    }
    if (one && req.method === 'DELETE') return send(204, {})
    // buying: never expected here (every business is given a spare)
    if (path.startsWith('/AvailablePhoneNumbers/')) return send(200, { available_phone_numbers: [] })
    if (path === '/IncomingPhoneNumbers.json' && req.method === 'POST') return send(400, { message: 'not in this check' })
    return send(404, {})
  })
})
await new Promise<void>((resolve, reject) => standIn.once('error', reject).listen(PORT, '127.0.0.1', resolve))
function done(): never {
  standIn.close()
  process.exit(finish())
}
const bought = () => twilio.filter((t) => t.method === 'POST' && t.path === '/IncomingPhoneNumbers.json')

// ---------------------------------------------------------------------------
// The businesses: the ids the web app was started with (ASSISTANT_OPEN)
// ---------------------------------------------------------------------------
async function openBusiness(label: string, tenantId: string, region: 'US' | 'GB', country: 'US' | 'CA' | 'GB') {
  await http('DELETE', `${cfg.supabaseUrl}/rest/v1/tenants?id=eq.${tenantId}`, { headers: admin })
  const id = shortId()
  const email = `owner+t230-${label}-${id}@hardcore.test`
  const password = `Hardcore-${id}-Aa1!`
  const user = await sb.createUser(email, password, `Harlow ${label} ${id}`)
  await sb.insert('tenants', { id: tenantId, name: `Harlow ${label} ${id}`, slug: `t230-${label}-${id}` })
  const made = (await rows('user_profiles', `id=eq.${user.id}&select=tenant_id`))[0]?.tenant_id as string | undefined
  if (made) {
    h.expectOk('profile', await patch('user_profiles', `id=eq.${user.id}`, { tenant_id: tenantId }))
    await http('DELETE', `${cfg.supabaseUrl}/rest/v1/tenants?id=eq.${made}`, { headers: admin })
  } else await sb.insert('user_profiles', { id: user.id, tenant_id: tenantId, role: 'owner', display_name: 'Owner' })
  const session = await sb.signIn(email, password)
  const cookie = { Cookie: sessionCookieHeader(cfg, session) }
  h.expectOk(`${label} region`, await http('PUT', `${app}/api/tenant`, { headers: cookie, body: { region, currency: region === 'US' ? 'USD' : 'GBP', taxEnabled: false, taxRate: 0, serviceAreaMode: 'none', serviceAreaValues: [] } }))
  await patch('tenants', `id=eq.${tenantId}`, { country })
  h.expectOk(`${label} on`, await http('PUT', `${app}/api/assistant`, { headers: cookie, body: { setupDone: true, enabled: true } }))
  return { cookie, tenantId }
}
// a number on any other local business must not take our spares: those rows are left as they are, and only ours are read
const free = await openBusiness('free', FREE, 'US', 'US')
const freeB = await openBusiness('freeb', FREE_B, 'US', 'US')
const ca = await openBusiness('ca', CA, 'US', 'CA')
const uk = await openBusiness('uk', UK, 'GB', 'GB')
for (const tenant of [CA, UK]) await sb.insert('subscriptions', { tenant_id: tenant, plan_id: 'plan_us_starter', status: 'active', stripe_customer_id: null, stripe_subscription_id: null })
// spares already given to an earlier run's business are freed for this one
await http('DELETE', `${cfg.supabaseUrl}/rest/v1/phone_lines?number=in.(${encodeURIComponent([SPARE_US, SPARE_CA, SPARE_GB].join(','))})`, { headers: admin })
const phone = (biz: { cookie: { Cookie: string } }, method = 'GET', body?: Json) => http(method, `${app}/api/assistant/phone`, { headers: biz.cookie, ...(body && { body }) })
const lineOf = async (tenant: string) => (await rows('phone_lines', `tenant_id=eq.${tenant}&select=*`))[0] ?? {}

try {
  // -------------------------------------------------------------------------
  section('A. A number we already hold, in the business\'s country, before buying')
  {
    const offer = await phone(free)
    check('a business on the free plan is offered a number, as a trial', offer.status === 200 && offer.json?.offer === 'offered' && offer.json?.trial === true && offer.json?.line === null, offer.json)
    check('the number field\'s example is in the country\'s way, with its code', offer.json?.placeholder === '+1 920 555 0123', offer.json?.placeholder)
    const got = await phone(free, 'POST', { action: 'get_number' })
    const row = await lineOf(FREE)
    check('it is given the spare US number: pointed at our calls, nothing bought', got.status === 200 && got.json?.line?.number === SPARE_US && bought().length === 0 && twilio.some((t) => t.path === '/IncomingPhoneNumbers/PNt230us.json' && t.form.VoiceUrl === VOICE), { status: got.status, line: got.json?.line, asked: twilio.map((t) => `${t.method} ${t.path}`) })
    check('kept as a trial number from the spares, with the day it was given', row.trial === true && row.from_pool === true && typeof row.assigned_at === 'string' && row.status === 'active', row)
    check('the page says until when it is theirs (two days before the next monthly charge)', typeof got.json?.line?.trialEndsAt === 'string' && Date.parse(got.json.line.trialEndsAt) > Date.now() + 25 * 86_400_000, got.json?.line?.trialEndsAt)
    check('it is shown in the international way', got.json?.line?.display === '+1 571 520 6141', got.json?.line?.display)
    check('one number a business: no second one, no swapping', (await phone(free, 'POST', { action: 'get_number' })).status === 409)
    check('the number another app uses is never given', !twilio.some((t) => t.path.includes('PNt230other')))

    const caGot = await phone(ca, 'POST', { action: 'get_number' })
    check('a Canadian business is given the Canadian spare (Twilio\'s demonstration address counts as unused)', caGot.status === 200 && caGot.json?.line?.number === SPARE_CA && caGot.json?.trial === false, caGot.json?.line ?? caGot.json)
    const ukView = await phone(uk)
    check('with UK numbers switched on, a UK business is offered one, with a UK example number', ukView.json?.offer === 'offered' && ukView.json?.placeholder === '+44 7700 900123', ukView.json)
    // T-231: a UK number needs the business's own approved registration first (verify-t231 sends one); here it is approved already
    check('T-231: without an approved registration a UK business is not given a number directly', (await phone(uk, 'POST', { action: 'get_number' })).status === 403)
    await http('DELETE', `${cfg.supabaseUrl}/rest/v1/phone_registrations?tenant_id=eq.${UK}`, { headers: admin })
    await sb.insert('phone_registrations', { tenant_id: UK, kind: 'company', end_user_type: 'business', status: 'approved', details_json: { kind: 'company', businessName: 'Harlow UK', companyNumber: '01234567', website: 'https://harlow-uk.example', line1: '12 High Street', line2: '', city: 'Leeds', postcode: 'LS1 4AB', firstName: 'Sam', lastName: 'Rivers', mobile: '+447700900123', email: 'sam@harlow-uk.example' }, bundle_sid: 'BUt230approved', address_sid: 'ADt230approved', emailed_status: 'ready' })
    const ukGot = await phone(uk)
    check('approved, it is given the UK spare, moved under its own registration, shown as +44 20 8432 5794', ukGot.status === 200 && ukGot.json?.line?.number === SPARE_GB && ukGot.json?.line?.display === '+44 20 8432 5794' && twilio.some((t) => t.path === '/IncomingPhoneNumbers/PNt230gb.json' && t.form.BundleSid === 'BUt230approved' && t.form.AddressSid === 'ADt230approved'), ukGot.json?.line ?? ukGot.json)
    check('still nothing bought', bought().length === 0)
    // leave no approved registration behind: verify-t231's daily job would give it a number
    await http('DELETE', `${cfg.supabaseUrl}/rest/v1/phone_registrations?tenant_id=eq.${UK}`, { headers: admin })
  }

  // -------------------------------------------------------------------------
  section('B. Numbers as people type them, and the call rules')
  {
    const bad = await phone(free, 'PUT', { ownNumber: 'call me' })
    check('a number that cannot be read: a clear error on that field', bad.status === 400 && bad.json?.field === 'ownNumber' && bad.json?.error?.message === PHONE_NUMBER_ERROR.US, bad.json)
    const typed = await phone(free, 'PUT', { ownNumber: '(920) 555-0123' })
    check('one typed as people do is saved as one form and shown in the country\'s way', typed.status === 200 && typed.json?.line?.ownNumber === '+19205550123' && (await lineOf(FREE)).own_number === '+19205550123', typed.json?.line)
    const ukBad = await phone(uk, 'PUT', { ownNumber: '(920) 555-0123' })
    check('a UK business\'s number must be a UK one', ukBad.status === 400 && ukBad.json?.field === 'ownNumber' && ukBad.json?.error?.message === PHONE_NUMBER_ERROR.GB, ukBad.json)
    const ukOk = await phone(uk, 'PUT', { ownNumber: '07700 900123' })
    check('a UK mobile written the UK way is taken', ukOk.json?.line?.ownNumber === '+447700900123', ukOk.json?.line)

    const timed = await phone(free, 'PUT', { rules: { path: 'keep', takes: ['unanswered', 'after_hours'] } })
    check('a rule by time without a second phone to ring is refused, saying why', timed.status === 400 && timed.json?.field === 'rules' && /second phone/.test(timed.json?.error?.message ?? ''), timed.json)
    check('a second phone that forwards back to Murph is refused', (await phone(free, 'PUT', { ringPhone: '920 555 0123' })).json?.field === 'ringPhone')
    const ring = await phone(free, 'PUT', { ringPhone: '920.555.0142' })
    check('the other phone is taken', ring.status === 200 && ring.json?.line?.ringPhone === '+19205550142', ring.json?.line)
    const night = await phone(free, 'PUT', { rules: { path: 'keep', takes: ['unanswered', 'busy', 'after_hours', 'custom'], custom: { from: '22:00', to: '07:00' } } })
    check('then the rules by time are saved', night.status === 200 && JSON.stringify(night.json?.line?.rules) === JSON.stringify({ path: 'keep', takes: ['unanswered', 'busy', 'after_hours', 'custom'], custom: { from: '22:00', to: '07:00' } }), night.json?.line?.rules)
    const same = await phone(free, 'PUT', { rules: { path: 'keep', takes: ['custom'], custom: { from: '22:00', to: '22:00' } } })
    check('custom times that start and end together are refused', same.status === 400 && same.json?.field === 'rules')
    const all = await phone(free, 'PUT', { rules: { path: 'keep', takes: ['busy', 'all'] } })
    check('"All calls" with others ticked is saved as "All calls"', JSON.stringify(all.json?.line?.rules?.takes) === '["all"]', all.json?.line?.rules)
    const row = await lineOf(FREE)
    check('the nearest old option is kept beside the rules', row.mode === 'all' && (row.rules_json as Json | null)?.path === 'keep', { mode: row.mode, rules: row.rules_json })
    const own = await phone(free, 'PUT', { rules: { path: 'own', takes: ['unanswered', 'busy'] } })
    check('the Murph number as the business number, ringing the other phone first', own.status === 200 && own.json?.line?.rules?.path === 'own', own.json?.line?.rules)
    // the screens below show the usual choice: the calls missed and the calls while busy
    h.expectOk('back to the usual', await phone(free, 'PUT', { rules: { path: 'keep', takes: ['unanswered', 'busy'] } }))
    check('an old app sending one of the five options is still understood', (await phone(ca, 'PUT', { mode: 'all' })).json?.line?.rules?.takes?.[0] === 'all')
    check('an unknown option is refused', (await phone(ca, 'PUT', { mode: 'sometimes' })).status === 400)
    h.expectOk('ca usual', await phone(ca, 'PUT', { rules: { path: 'keep', takes: ['unanswered', 'busy'] } }))
  }

  // -------------------------------------------------------------------------
  section('C. The screens')
  {
    const dir = process.env.T230_SCREENS
    if (dir) mkdirSync(dir, { recursive: true })
    const shot = async (page: { screenshot: (o: { path: string; fullPage: boolean }) => Promise<unknown> }, name: string) => {
      if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true })
    }
    const cookiesOf = (biz: { cookie: { Cookie: string } }) => biz.cookie.Cookie.split('; ').map((pair) => ({ name: pair.slice(0, pair.indexOf('=')), value: pair.slice(pair.indexOf('=') + 1), domain: 'localhost', path: '/' }))
    const JARGON = /twilio|webhook|e\.164/i
    const { chromium } = browserDeps()
    const browser = await chromium.launch()
    for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
      const open = async (biz: { cookie: { Cookie: string } }, tab: string, ready: string, motion: 'reduce' | 'no-preference' = 'reduce') => {
        const ctx = await browser.newContext({ viewport, reducedMotion: motion })
        await ctx.addCookies(cookiesOf(biz))
        const page = await ctx.newPage()
        await page.goto(`${app}/app/assistant?tab=${tab}`, { waitUntil: 'networkidle' })
        await page.waitForSelector(ready, { timeout: 30_000 }).catch(() => undefined)
        return { ctx, page }
      }
      const fits = async (page: { evaluate: (s: string) => Promise<unknown> }) => (await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1')) as boolean

      // before a number
      {
        const { ctx, page } = await open(freeB, 'phone', '[data-testid="phone-get"]', 'no-preference')
        const text = await page.locator('main').innerText().catch(() => '')
        check(`${label}: tabs in the order Calls, Phone, Settings`, (await page.locator('[role=tab]').allInnerTexts()).map((t) => t.replace(/\d+/g, '').trim()).join(',') === 'Calls,Phone,Settings', await page.locator('[role=tab]').allInnerTexts())
        check(`${label}: before a number: the heading, the words and the one button`, text.includes('Let Murph answer your calls') && text.includes('Either way you get a Murph number to start.') && (await page.locator('[data-testid="phone-get-number"]').innerText()) === "Set up Murph's phone line", text.slice(0, 400))
        check(`${label}: "How it works", four steps, moving gently`, (await page.locator('[data-testid="phone-how"] li').count()) === 4 && (await page.locator('.phone-flow-step').first().evaluate((el) => getComputedStyle(el).animationName)) === 'phone-flow')
        check(`${label}: no technical words`, !JARGON.test(text), text.match(JARGON)?.[0])
        check(`${label}: nothing scrolls sideways`, await fits(page))
        await shot(page, `t230-phone-before-${label}`)
        await ctx.close()
        const still = await open(freeB, 'phone', '[data-testid="phone-get"]', 'reduce')
        check(`${label}: with reduced motion the four steps stand still, all shown`, (await still.page.locator('.phone-flow-step').evaluateAll((els) => els.every((el) => getComputedStyle(el).animationIterationCount === '1' && getComputedStyle(el).opacity === '1'))) as boolean)
        await still.ctx.close()
      }

      // after: the US trial business
      {
        const { ctx, page } = await open(free, 'phone', '[data-testid="phone-line"]')
        const text = await page.locator('main').innerText().catch(() => '')
        check(`${label}: after: "Your phone line", your number → your Murph number, with Copy`, text.includes('Your phone line') && (await page.locator('[data-testid="phone-number"]').innerText()) === '+1 571 520 6141' && (await page.locator('[data-testid="phone-own"]').inputValue()) === '+1 920 555 0123' && (await page.locator('[data-testid="phone-copy"]').count()) === 1)
        check(`${label}: the line under it`, text.includes('Calls you send from your number arrive at Murph.'))
        check(`${label}: the path in a big title, with its switch`, (await page.locator('#phone-path-title').innerText()) === 'Keep your own number' && (await page.locator('[data-testid="phone-path-own"]').count()) === 1)
        check(`${label}: which calls Murph takes, ticks; the trial's end date`, (await page.locator('[data-testid^="phone-take-"]').count()) === 5 && (await page.locator('[data-testid="phone-trial"]').count()) === 1)
        check(`${label}: "Send your calls to Murph" with the US phone companies`, (await page.locator('[data-testid="phone-carrier"] option').count()) === 13 && (await page.locator('[data-testid="phone-code-on-conditional"], [data-testid="phone-code-on-noAnswer"]').count()) > 0)
        check(`${label}: the code has the Murph number in it`, (await page.locator('[data-testid="phone-code"]').innerText()).includes('5715206141'))
        check(`${label}: "Test it" under the instructions; "How it works" folded away`, (await page.locator('[data-testid="phone-test"]').count()) === 1 && (await page.locator('details[data-testid="phone-how-closed"]:not([open])').count()) === 1)
        check(`${label}: no technical words`, !JARGON.test(text), text.match(JARGON)?.[0])
        check(`${label}: nothing scrolls sideways`, await fits(page))
        await shot(page, `t230-phone-after-${label}`)
        // own path: the left side says the Murph number is the business number
        await page.locator('[data-testid="phone-path-own"]').click()
        await page.waitForSelector('[data-testid="phone-own-is-murph"]', { timeout: 15_000 }).catch(() => undefined)
        check(`${label}: "Use your Murph number": no number to forward from, no codes`, (await page.locator('[data-testid="phone-own-is-murph"]').innerText().catch(() => '')).includes('Your Murph number is your business number.') && (await page.locator('[data-testid="phone-steps"]').count()) === 0)
        h.expectOk('back', await phone(free, 'PUT', { rules: { path: 'keep', takes: ['unanswered', 'busy'] } }))
        await ctx.close()
      }

      // Settings: four groups, most used first
      {
        const { ctx, page } = await open(free, 'settings', '[data-testid="settings-answers"]')
        const order = await page.locator('[data-testid^="settings-"] h2').allInnerTexts()
        check(`${label}: Settings in four groups, most used first`, order.join('|') === 'How she answers|What she can do|When she hands over to you|Voice and language', order)
        check(`${label}: the opening line is first under "How she answers"`, (await page.locator('[data-testid="settings-answers"] input, [data-testid="settings-answers"] textarea').first().getAttribute('id')) === 'as-greeting')
        check(`${label}: nothing lost: prices, bookings, questions, advice, estimate calls, urgent, voice, pace`, (await page.locator('#as-bookings, #as-questions, #as-advice, #as-estimate-calls, #as-urgent').count()) === 5 && (await page.locator('input[name="as-prices"]').count()) === 3 && (await page.locator('input[name="as-pace"]').count()) === 2)
        check(`${label}: nothing scrolls sideways`, await fits(page))
        await shot(page, `t230-settings-${label}`)
        await ctx.close()
      }

      // the UK business: its phone companies
      {
        const { ctx, page } = await open(uk, 'phone', '[data-testid="phone-carrier"]')
        const names = await page.locator('[data-testid="phone-carrier"] option').allInnerTexts()
        check(`${label}: the UK phone companies, and "Other, or not listed"`, names.join(',') === 'EE,O2,Vodafone,Three,giffgaff,Tesco Mobile,Sky Mobile,BT Mobile,iD Mobile,Lebara,VOXI,BT landline,Virgin Media landline,Other, or not listed', names)
        await page.locator('[data-testid="phone-carrier"]').selectOption('vodafone')
        check(`${label}: Vodafone: its own codes with +44, confirmed`, (await page.locator('[data-testid="phone-code-on-noAnswer"]').innerText().catch(() => '')).includes('**61*+442084325794#') && (await page.locator('[data-testid="phone-code-on-noAnswer"]').getAttribute('data-confirmed')) === 'true')
        await page.locator('[data-testid="phone-carrier"]').selectOption('tesco')
        check(`${label}: Tesco Mobile: says forwarding is not available, and gives no code`, (await page.locator('[data-testid="phone-code-missing"]').innerText().catch(() => '')).includes('not available') && (await page.locator('[data-testid="phone-code"]').count()) === 0)
        await page.locator('[data-testid="phone-carrier"]').selectOption('three')
        check(`${label}: an unconfirmed code says "Check with your phone company"`, (await page.locator('[data-testid="phone-code"]').innerText()).includes('Check with your phone company'))
        check(`${label}: nothing scrolls sideways`, await fits(page))
        // the list opened out, for the picture (a closed list shows one name)
        await page.locator('[data-testid="phone-carrier"]').evaluate((el) => { (el as HTMLSelectElement).size = 14 })
        // the phone's top bar stays on screen as the page scrolls: hidden for this picture of one part
        await page.evaluate(`for (const el of document.querySelectorAll('header, [class*="sticky"], [class*="fixed"]')) if (!el.closest('[data-testid="phone-steps"]')) el.style.setProperty('display', 'none', 'important')`)
        if (dir) await page.locator('[data-testid="phone-steps"]').screenshot({ path: `${dir}/t230-uk-carriers-${label}.png` })
        await ctx.close()
      }
    }
    await browser.close()
    if (!dir) console.log('(set T230_SCREENS=<dir> for the pictures)')
  }

  // -------------------------------------------------------------------------
  section('D. A trial number is released before its next charge, and given again')
  {
    // given on a day whose monthly charge falls tomorrow: inside the two days before it (the month's last day
    // stands in for a day the month has not got, as at Twilio)
    const now = Date.now()
    const chargeAfter = (assigned: Date) => {
      for (let m = 1; ; m++) {
        const last = new Date(Date.UTC(assigned.getUTCFullYear(), assigned.getUTCMonth() + m + 1, 0)).getUTCDate()
        const at = Date.UTC(assigned.getUTCFullYear(), assigned.getUTCMonth() + m, Math.min(assigned.getUTCDate(), last), assigned.getUTCHours(), assigned.getUTCMinutes())
        if (at > now) return at
      }
    }
    let given = new Date(now - 28 * 86_400_000)
    for (let back = 28; back < 40; back++) {
      given = new Date(now - back * 86_400_000)
      const next = chargeAfter(given)
      if (next - now > 12 * 3_600_000 && next - now < 36 * 3_600_000) break
    }
    await patch('phone_lines', `tenant_id=eq.${FREE}`, { assigned_at: given.toISOString() })
    const before = twilio.length
    const job = await http('GET', `${app}/api/cron/closures`, { headers: { Authorization: 'Bearer local-cron-t153' }, timeoutMs: 120_000 })
    const row = await lineOf(FREE)
    check('the daily job lets it go: the record kept, released', job.status === 200 && row.status === 'released' && !!row.released_at, { status: job.status, row })
    check('a spare number is not deleted at Twilio: it goes back to the spares', !twilio.slice(before).some((t) => t.method === 'DELETE' && t.path.includes('PNt230us')))
    check('the paying Canadian business keeps its number', (await lineOf(CA)).status === 'active')
    const again = await phone(free)
    check('the business is told its free month has ended: a plan brings a number back', again.json?.offer === 'trial_used' && again.json?.line === null, again.json)
    check('and cannot take a second trial number', (await phone(free, 'POST', { action: 'get_number' })).status === 403)
    const next = await phone(freeB, 'POST', { action: 'get_number' })
    check('the next business is given the same spare number, still nothing bought', next.status === 200 && next.json?.line?.number === SPARE_US && bought().length === 0, next.json?.line ?? next.json)
  }
} catch (error) {
  check(`the script ran to the end (${error instanceof Error ? error.message : String(error)})`, false)
}
done()
