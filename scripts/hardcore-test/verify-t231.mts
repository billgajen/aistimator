// T-231 — UK phone lines: a UK business registers itself (its own regulatory bundle), with Companies House lookup.
// Runs against the `t231` set of servers (scripts/checks/manifest.mjs). Port 8814 plays Twilio (the numbers we hold,
// addresses, buying, and the Regulatory Compliance API: regulations, end users, documents, bundles, evaluations),
// Companies House and the email service. Nothing reaches any of them; no fake business is sent anywhere. No model is asked.
//
//   A  nothing asked in advance: the confirm screen starts from what we hold; the EU stays "coming next"
//   B  "Find your company": results mapped, open companies only, the same words asked once
//   C  the details checked before anything is sent; the mobile rule (a real UK mobile, never a number we provide)
//   D  a limited company: sent as Twilio's UK rules ask (the regulation read, ISV, UK:CRN), waiting; refused with the
//      reason on the field, emailed; fixed and sent again; a forged status ignored; approved: the spare UK number
//      moved under its own registration, emailed "Your Murph phone line is ready"
//   E  a sole trader: sent with no company number; refused for want of identity: the upload, private storage, sent
//      again as a person; approved: documents deleted, a number bought under its registration
//   F  the fallback: no status callback; the tab while waiting, and the daily job, ask Twilio themselves
//   G  the screens (desktop and phone): the confirm screen with Companies House results, waiting, refused
//
// Set T231_SCREENS=<dir> for the pictures.
import nodeHttp from 'node:http'
import { createHmac } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { h, finish } from './t201/harness.mts'
import { http, sessionCookieHeader, shortId } from './lib.mjs'
import { browserDeps } from './browser.mjs'

const { app, cfg, sb, check, section, rows, patch } = h
const PORT = 8814
const AUTH_TOKEN = 'local-twilio-t231'
const CALLBACK = 'http://localhost:3000/api/phone/bundle-status'
const CO = 'tnt_t231ukco0000000000000a'
const SOLE = 'tnt_t231uksole00000000000a'
const LATE = 'tnt_t231uklate00000000000a'
const DE = 'tnt_t231de000000000000000a'
const US = 'tnt_t231us000000000000000a'
const SPARE_GB = '+442084325794'
const HELD_MOBILE = '+447700900999'
const admin = { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` }
type Json = Record<string, unknown>

// ---------------------------------------------------------------------------
// The stand-in: Twilio (REST and Regulatory Compliance), Companies House, the email service
// ---------------------------------------------------------------------------
interface Ask { method: string; path: string; form: Record<string, string>; multipart: boolean }
const asks: Ask[] = []
const mails: Array<{ To?: string; Subject?: string; HtmlBody?: string }> = []
let companySearches = 0
const held = [
  { sid: 'PNt231gb', phone_number: SPARE_GB, voice_url: '', sms_url: '' },
  { sid: 'PNt231mobile', phone_number: HELD_MOBILE, voice_url: 'https://elsewhere.example.test/voice', sms_url: '' },
]
const available = ['+442071230001', '+442071230002', '+442071230003']
const bundles = new Map<string, { status: string; form: Record<string, string> }>()
let seq = 0
const sid = (prefix: string) => `${prefix}t231${String(++seq).padStart(6, '0')}`
const endUsers = new Map<string, { type: string; attributes: Json }>()

const REGULATION = {
  business: {
    sid: 'RNt231business',
    requirements: {
      end_user: [{ name: 'Business', type: 'business', requirement_name: 'business_info', fields: ['business_name', 'business_registration_identifier', 'business_registration_number', 'business_website', 'first_name', 'last_name', 'phone_number', 'email', 'business_identity', 'is_subassigned', 'comments'] }],
      supporting_document: [[{ name: 'Business Address', type: 'document', requirement_name: 'business_address', accepted_documents: [{ name: 'Business Address', type: 'business_address', fields: ['address_sids'] }] }]],
    },
  },
  individual: {
    sid: 'RNt231individual',
    requirements: {
      end_user: [{ name: 'Individual', type: 'individual', requirement_name: 'individual_info', fields: ['first_name', 'last_name', 'email', 'phone_number', 'comments'] }],
      supporting_document: [
        [{ requirement_name: 'proof_of_identity', accepted_documents: [{ type: 'government_issued_document' }, { type: 'passport' }] }],
        [{ requirement_name: 'individual_address_info', accepted_documents: [{ type: 'government_issued_document' }, { type: 'utility_bill' }, { type: 'tax_document' }, { type: 'rental_receipt' }, { type: 'title_deed' }] }],
      ],
    },
  },
}

const COMPANIES = {
  items: [
    { title: 'HARLOW TEST LIMITED', company_number: '01234567', company_status: 'active', address_snippet: '12 High Street, Leeds, LS1 4AB', address: { address_line_1: '12 High Street', locality: 'Leeds', postal_code: 'LS1 4AB', country: 'England' } },
    { title: 'HARLOW TEST HOLDINGS LTD', company_number: 'SC123456', company_status: 'active', address_snippet: 'Unit 4, Mill Lane, Edinburgh, EH1 1AA', address: { premises: 'Unit 4', address_line_1: 'Mill Lane', locality: 'Edinburgh', postal_code: 'EH1 1AA' } },
    { title: 'HARLOW TEST OLD LTD', company_number: '07654321', company_status: 'dissolved', address_snippet: 'Gone' },
  ],
}

const standIn = nodeHttp.createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', (c: Buffer) => chunks.push(c))
  req.on('end', () => {
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`)
    const raw = Buffer.concat(chunks)
    const multipart = (req.headers['content-type'] ?? '').startsWith('multipart/form-data')
    const send = (status: number, json: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(json))
    }
    if (url.pathname.startsWith('/postmark')) {
      mails.push(JSON.parse(raw.toString('utf8') || '{}'))
      return send(200, { ErrorCode: 0, Message: 'OK', MessageID: `m-${shortId()}` })
    }
    // T-232: a company's profile, by its number (the name search does not find a number)
    if (url.pathname.startsWith('/companies/company/')) {
      companySearches++
      if (req.headers.authorization !== `Basic ${Buffer.from('local-ch-t231:').toString('base64')}`) return send(401, {})
      if (url.pathname !== '/companies/company/16175650') return send(404, { errors: [{ error: 'company-profile-not-found' }] })
      return send(200, { company_name: 'HARLOW NUMBER LIMITED', company_number: '16175650', company_status: 'active', registered_office_address: { premises: '5th Floor', address_line_1: '1 Example Street', locality: 'London', postal_code: 'w1w 5pf' } })
    }
    if (url.pathname.startsWith('/companies/search/companies')) {
      companySearches++
      if (req.headers.authorization !== `Basic ${Buffer.from('local-ch-t231:').toString('base64')}`) return send(401, {})
      return send(200, COMPANIES)
    }
    // multipart: only the fields we look at (FriendlyName, Type, Attributes), read crudely
    let form: Record<string, string> = {}
    if (multipart) {
      const text = raw.toString('latin1')
      for (const name of ['FriendlyName', 'Type', 'Attributes']) {
        const m = new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`).exec(text)
        if (m) form[name] = m[1]!
      }
      form.HasFile = String(/name="File"; filename=/.test(text))
    } else form = Object.fromEntries(new URLSearchParams(raw.toString('utf8'))) as Record<string, string>
    const path = url.pathname.replace(/^\/twilio\/2010-04-01\/Accounts\/[^/]+/, '').replace(/^\/twilio\/v2\/RegulatoryCompliance/, '/rc')
    asks.push({ method: req.method ?? 'GET', path: `${path}${url.search}`, form, multipart })

    // the numbers we hold, and buying
    if (path === '/IncomingPhoneNumbers.json' && req.method === 'GET') return send(200, { incoming_phone_numbers: held })
    const one = /^\/IncomingPhoneNumbers\/([^/]+)\.json$/.exec(path)
    if (one && req.method === 'POST') {
      const number = held.find((n) => n.sid === one[1])
      if (!number) return send(404, {})
      if (form.VoiceUrl !== undefined) number.voice_url = form.VoiceUrl
      return send(200, number)
    }
    if (path.startsWith('/AvailablePhoneNumbers/GB/Local.json')) return send(200, { available_phone_numbers: available.filter((n) => !held.some((x) => x.phone_number === n)).map((phone_number) => ({ phone_number })) })
    if (path === '/IncomingPhoneNumbers.json' && req.method === 'POST') {
      if (!form.BundleSid || !form.AddressSid) return send(400, { code: 21649, message: 'Bundle required' })
      const bought = { sid: sid('PN'), phone_number: form.PhoneNumber!, voice_url: form.VoiceUrl ?? '', sms_url: '' }
      held.push(bought)
      return send(201, bought)
    }
    if (path === '/Addresses.json' && req.method === 'POST') {
      if (/nowhere/i.test(form.Street ?? '')) return send(400, { code: 21628, message: 'Address not found' })
      // like the real one, it "corrects" an address unless told not to: the town into the second line, as on production
      const corrected = form.AutoCorrectAddress !== 'false'
      return send(201, { sid: sid('AD'), customer_name: form.CustomerName, street: form.Street, street_secondary: corrected ? form.City : (form.StreetSecondary ?? null), city: form.City, region: form.Region, postal_code: form.PostalCode })
    }
    // Regulatory Compliance
    if (path === '/rc/Regulations') {
      const type = url.searchParams.get('EndUserType') === 'individual' ? 'individual' : 'business'
      return send(200, { results: [{ ...REGULATION[type], friendly_name: `United Kingdom: Local - ${type}`, iso_country: 'GB', number_type: 'local', end_user_type: type }], meta: {} })
    }
    if (path === '/rc/EndUsers' && req.method === 'POST') {
      const id = sid('IT')
      endUsers.set(id, { type: form.Type ?? '', attributes: JSON.parse(form.Attributes ?? '{}') })
      return send(201, { sid: id })
    }
    if (path === '/rc/SupportingDocuments' && req.method === 'POST') return send(201, { sid: sid('RD') })
    if (path === '/rc/Bundles' && req.method === 'POST') {
      const id = sid('BU')
      bundles.set(id, { status: 'draft', form })
      return send(201, { sid: id, status: 'draft' })
    }
    const b = /^\/rc\/Bundles\/(BU[^/]+)(\/[A-Za-z]+)?$/.exec(path)
    if (b) {
      const bundle = bundles.get(b[1]!)
      if (!bundle) return send(404, {})
      if (b[2] === '/ItemAssignments') return send(201, { sid: sid('BV') })
      if (b[2] === '/Evaluations' && req.method === 'POST') return send(201, { sid: sid('EL'), status: 'compliant', results: [] })
      if (b[2] === '/Evaluations') return send(200, { results: [{ status: 'noncompliant', results: [{ passed: false, failure_reason: 'Twilio: the email domain does not match the business website' }] }] })
      if (req.method === 'POST' && form.Status) bundle.status = form.Status
      if (req.method === 'DELETE') {
        bundles.delete(b[1]!)
        res.writeHead(204).end()
        return
      }
      return send(200, { sid: b[1], status: bundle.status })
    }
    return send(404, {})
  })
})
await new Promise<void>((resolve, reject) => standIn.once('error', reject).listen(PORT, '127.0.0.1', resolve))
function done(): never {
  standIn.close()
  process.exit(finish())
}

/** Twilio's signature on a form it posts (twilio.ts's rule): HMAC-SHA1 of the address and the sorted fields */
function signed(params: Record<string, string>) {
  const data = CALLBACK + Object.keys(params).sort().map((k) => k + params[k]).join('')
  return createHmac('sha1', AUTH_TOKEN).update(Buffer.from(data, 'utf-8')).digest('base64')
}
async function callback(params: Record<string, string>, sign = true) {
  const body = new URLSearchParams(params).toString()
  const r = await fetch(CALLBACK, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(sign && { 'X-Twilio-Signature': signed(params) }) }, body })
  return r.status
}

// ---------------------------------------------------------------------------
// The businesses: the ids the web app was started with (ASSISTANT_OPEN)
// ---------------------------------------------------------------------------
async function openBusiness(label: string, tenantId: string, region: 'US' | 'GB', country: string, more: Json = {}) {
  await http('DELETE', `${cfg.supabaseUrl}/rest/v1/tenants?id=eq.${tenantId}`, { headers: admin })
  const id = shortId()
  const email = `owner+t231-${label}-${id}@hardcore.test`
  const password = `Hardcore-${id}-Aa1!`
  const user = await sb.createUser(email, password, `Harlow ${label} ${id}`)
  await sb.insert('tenants', { id: tenantId, name: `Harlow ${label} Test Ltd`, slug: `t231-${label}-${id}` })
  const made = (await rows('user_profiles', `id=eq.${user.id}&select=tenant_id`))[0]?.tenant_id as string | undefined
  if (made) {
    h.expectOk('profile', await patch('user_profiles', `id=eq.${user.id}`, { tenant_id: tenantId, display_name: 'Sam Rivers' }))
    await http('DELETE', `${cfg.supabaseUrl}/rest/v1/tenants?id=eq.${made}`, { headers: admin })
  } else await sb.insert('user_profiles', { id: user.id, tenant_id: tenantId, role: 'owner', display_name: 'Sam Rivers' })
  const session = await sb.signIn(email, password)
  const cookie = { Cookie: sessionCookieHeader(cfg, session) }
  h.expectOk(`${label} region`, await http('PUT', `${app}/api/tenant`, { headers: cookie, body: { region, currency: region === 'US' ? 'USD' : 'GBP', taxEnabled: false, taxRate: 0, serviceAreaMode: 'none', serviceAreaValues: [] } }))
  await patch('tenants', `id=eq.${tenantId}`, { country, ...more })
  h.expectOk(`${label} on`, await http('PUT', `${app}/api/assistant`, { headers: cookie, body: { setupDone: true, enabled: true } }))
  return { cookie, tenantId, email }
}
const ukMore = { website_url: 'https://harlow-test.co.uk', service_area_base: '12 High Street, Leeds, LS1 4AB', based_in: 'Leeds' }
const co = await openBusiness('co', CO, 'GB', 'GB', ukMore)
const sole = await openBusiness('sole', SOLE, 'GB', 'GB', ukMore)
const late = await openBusiness('late', LATE, 'GB', 'GB', ukMore)
const de = await openBusiness('de', DE, 'GB', 'DE')
const us = await openBusiness('us', US, 'US', 'US')
await http('DELETE', `${cfg.supabaseUrl}/rest/v1/phone_lines?number=in.(${encodeURIComponent([SPARE_GB, ...available].join(','))})`, { headers: admin })
const phone = (biz: { cookie: { Cookie: string } }, method = 'GET', body?: Json) => http(method, `${app}/api/assistant/phone`, { headers: biz.cookie, ...(body && { body }) })
const regOf = async (tenant: string) => (await rows('phone_registrations', `tenant_id=eq.${tenant}&select=*`))[0] ?? {}
const lineOf = async (tenant: string) => (await rows('phone_lines', `tenant_id=eq.${tenant}&select=*`))[0] ?? {}
const since = (n: number) => asks.slice(n)
const details = (over: Json = {}) => ({ kind: 'company', businessName: 'HARLOW TEST LIMITED', companyNumber: '01234567', website: 'harlow-test.co.uk', line1: '12 High Street', line2: '', city: 'Leeds', postcode: 'LS1 4AB', firstName: 'Sam', lastName: 'Rivers', mobile: '07700 900123', email: 'sam@harlow-test.co.uk', ...over })

// the screens, taken at three moments (G)
const dir = process.env.T231_SCREENS
if (dir) mkdirSync(dir, { recursive: true })
const { chromium } = browserDeps()
const browser = await chromium.launch()
const JARGON = /twilio|webhook|e\.164|bundle|end.?user/i
const cookiesOf = (biz: { cookie: { Cookie: string } }) => biz.cookie.Cookie.split('; ').map((pair) => ({ name: pair.slice(0, pair.indexOf('=')), value: pair.slice(pair.indexOf('=') + 1), domain: 'localhost', path: '/' }))
async function screens(name: string, biz: { cookie: { Cookie: string } }, ready: string, act?: (page: import('playwright').Page) => Promise<void>, checks?: (page: import('playwright').Page, label: string) => Promise<void>) {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
    const ctx = await browser.newContext({ viewport, reducedMotion: 'reduce' })
    await ctx.addCookies(cookiesOf(biz))
    const page = await ctx.newPage()
    await page.goto(`${app}/app/assistant?tab=phone`, { waitUntil: 'networkidle' })
    if (act) await act(page)
    await page.waitForSelector(ready, { timeout: 30_000 }).catch(() => undefined)
    const text = await page.locator('main').innerText().catch(() => '')
    check(`${name}, ${label}: shown`, (await page.locator(ready).count()) > 0)
    check(`${name}, ${label}: no technical words`, !JARGON.test(text), text.match(JARGON)?.[0])
    check(`${name}, ${label}: nothing scrolls sideways`, (await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1')) as boolean)
    if (checks) await checks(page, label)
    if (dir) await page.screenshot({ path: `${dir}/t231-${name}-${label}.png`, fullPage: true })
    await ctx.close()
  }
}

try {
  // -------------------------------------------------------------------------
  section('A. Nothing asked in advance; the confirm screen starts from what we hold')
  {
    const v = await phone(co)
    const uk = v.json?.uk
    check('a UK business is offered a line (no longer "coming next"), as a trial on the free plan', v.status === 200 && v.json?.offer === 'offered' && v.json?.trial === true && v.json?.line === null, v.json)
    check('nothing sent yet: the screen\'s start', uk?.approval === 'none' && uk?.search === true && uk?.refusal === null, uk)
    check('prefilled: business name, website, address, the owner\'s name and email', uk?.details?.businessName === 'Harlow co Test Ltd' && uk?.details?.website === 'https://harlow-test.co.uk' && uk?.details?.line1 === '12 High Street' && uk?.details?.city === 'Leeds' && uk?.details?.postcode === 'LS1 4AB' && uk?.details?.firstName === 'Sam' && uk?.details?.lastName === 'Rivers' && uk?.details?.email === co.email, uk?.details)
    check('nothing was sent anywhere to show it', asks.filter((a) => a.path.startsWith('/rc/')).length === 0)
    const d = await phone(de)
    check('a business in the EU still sees "coming next"', d.json?.offer === 'not_country' && d.json?.uk === null, d.json)
    const u = await phone(us)
    check('a US business is as before (no UK part)', u.json?.offer === 'offered' && u.json?.uk === null, u.json)
    check('a UK business cannot take a number without registering', (await phone(co, 'POST', { action: 'get_number' })).status === 403)
  }

  // -------------------------------------------------------------------------
  section('B. "Find your company"')
  {
    const r = await http('GET', `${app}/api/assistant/phone/companies?q=${encodeURIComponent('harlow test')}`, { headers: co.cookie })
    const m = r.json?.matches as Json[] | undefined
    check('open companies only, with number and registered address', r.status === 200 && m?.length === 2 && m[0]?.number === '01234567' && (m[0]?.address as Json)?.postcode === 'LS1 4AB' && m[1]?.number === 'SC123456' && (m[1]?.address as Json)?.line1 === 'Unit 4', m)
    const before = companySearches
    await http('GET', `${app}/api/assistant/phone/companies?q=${encodeURIComponent('Harlow Test')}`, { headers: co.cookie })
    check('the same words again come from the short cache', companySearches === before)
    const short = await http('GET', `${app}/api/assistant/phone/companies?q=h`, { headers: co.cookie })
    check('one letter: nothing asked', short.status === 200 && (short.json?.matches as unknown[])?.length === 0 && companySearches === before)
    check('signed out: refused', (await http('GET', `${app}/api/assistant/phone/companies?q=harlow`)).status === 401)
    // T-232: by its number
    const byNumber = await http('GET', `${app}/api/assistant/phone/companies?q=${encodeURIComponent('1617 5650')}`, { headers: co.cookie })
    const n = byNumber.json?.matches as Json[] | undefined
    check('a company number finds the company (its profile): name, number, registered address', byNumber.status === 200 && n?.length === 1 && n[0]?.name === 'HARLOW NUMBER LIMITED' && n[0]?.number === '16175650' && (n[0]?.address as Json)?.line1 === '5th Floor' && (n[0]?.address as Json)?.postcode === 'W1W 5PF', n)
    const none = await http('GET', `${app}/api/assistant/phone/companies?q=07000000`, { headers: co.cookie })
    check('a number the register does not know: no match, not an error', none.status === 200 && (none.json?.matches as unknown[])?.length === 0, none.json)
  }

  // -------------------------------------------------------------------------
  section('G1. The confirm screen with Companies House results')
  await screens('confirm', co, '[data-testid="uk-matches"]', async (page) => {
    await page.locator('[data-testid="phone-get-number"]').click()
    await page.locator('[data-testid="uk-find-input"]').fill('harlow test')
  }, async (page, label) => {
    check(`confirm, ${label}: the box says a company number works too`, /company number/.test(await page.locator('[data-testid="uk-find-hint"]').innerText()))
    check(`confirm, ${label}: the title, the two kinds of business, the results`, (await page.locator('#uk-title').innerText()) === 'Confirm your business details' && (await page.locator('[data-testid^="uk-kind-"]').count()) === 2 && (await page.locator('[data-testid^="uk-match-"]').count()) === 2)
    await page.locator('[data-testid="uk-match-01234567"]').click()
    check(`confirm, ${label}: picking one fills the number and the registered address, everything editable`, (await page.locator('[data-testid="uk-companyNumber"]').inputValue()) === '01234567' && (await page.locator('[data-testid="uk-line1"]').inputValue()) === '12 High Street' && (await page.locator('[data-testid="uk-firstName"]').inputValue()) === 'Sam' && (await page.locator('[data-testid="uk-businessName"]').isEditable()))
    await page.locator('[data-testid="uk-search-again"]').click()
    await page.locator('[data-testid="uk-find-input"]').fill('harlow test')
    await page.waitForSelector('[data-testid="uk-matches"]', { timeout: 10_000 }).catch(() => undefined)
  })

  // -------------------------------------------------------------------------
  section('C. Checked before anything is sent; the mobile rule')
  {
    const n = asks.length
    const ours = await phone(co, 'POST', { action: 'register', details: details({ mobile: '07700 900999' }) })
    check('a number we hold is refused as the authorised person\'s mobile, saying why', ours.status === 400 && /number we provide/.test(ours.json?.errors?.mobile ?? ''), ours.json?.errors)
    const landline = await phone(co, 'POST', { action: 'register', details: details({ mobile: '020 7946 0123' }) })
    check('a landline is refused', landline.status === 400 && /UK mobile/.test(landline.json?.errors?.mobile ?? ''), landline.json?.errors)
    const notLimited = await phone(co, 'POST', { action: 'register', details: details({ businessName: 'Harlow Test lim' }) })
    check('a limited company\'s name must end in Limited, Ltd, PLC, LLP, Cyfyngedig or Cyf', notLimited.status === 400 && /“Limited”, “Ltd”, “PLC”, “LLP”, “Cyfyngedig” or “Cyf”/.test(notLimited.json?.errors?.businessName ?? ''), notLimited.json?.errors)
    const tooLong = await phone(co, 'POST', { action: 'register', details: details({ businessName: `${'H'.repeat(118)} Limited` }) })
    check('a name too long to send is refused, never cut', tooLong.status === 400 && /too long/.test(tooLong.json?.errors?.businessName ?? ''), tooLong.json?.errors)
    const missing = await phone(co, 'POST', { action: 'register', details: details({ companyNumber: '', postcode: 'nowhere', email: 'sam' }) })
    check('each wrong field says what is wrong', missing.status === 400 && Boolean(missing.json?.errors?.companyNumber && missing.json?.errors?.postcode && missing.json?.errors?.email), missing.json?.errors)
    check('nothing was sent for any of them', !since(n).some((a) => a.path.startsWith('/rc/EndUsers') || a.path === '/Addresses.json'))
    const noAddress = await phone(co, 'POST', { action: 'register', details: details({ line1: '1 Nowhere Road' }) })
    check('an address the phone company cannot find is shown on the address', noAddress.status === 400 && /could not be found/.test(noAddress.json?.errors?.line1 ?? ''), noAddress.json)
  }

  // -------------------------------------------------------------------------
  section('D. A limited company: sent, waiting, refused, fixed, approved')
  let firstBundle = ''
  {
    const n = asks.length
    const sent = await phone(co, 'POST', { action: 'register', details: details() })
    check('sent: the tab says it is waiting for approval', sent.status === 200 && sent.json?.uk?.approval === 'pending' && typeof sent.json?.uk?.submittedAt === 'string', sent.json?.uk ?? sent.json)
    const mine = since(n)
    const readAt = asks.findIndex((a) => a.path.startsWith('/rc/Regulations?') && a.path.includes('IsoCountry=GB') && a.path.includes('NumberType=local') && a.path.includes('EndUserType=business'))
    check('the UK regulation is read before anything is made (and kept an hour: once for every business)', readAt >= 0 && readAt < asks.findIndex((a) => a.path === '/rc/EndUsers') && asks.filter((a) => a.path.startsWith('/rc/Regulations?') && a.path.includes('EndUserType=business')).length === 1)
    const endUser = mine.find((a) => a.path === '/rc/EndUsers')
    const attrs = JSON.parse(endUser?.form.Attributes ?? '{}')
    check('the business, as the rules name it: UK:CRN with its number, its website, the authorised person', endUser?.form.Type === 'business' && attrs.business_name === 'HARLOW TEST LIMITED' && attrs.business_registration_identifier === 'UK:CRN' && attrs.business_registration_number === '01234567' && attrs.business_website === 'https://harlow-test.co.uk' && attrs.phone_number === '+447700900123' && attrs.email === 'sam@harlow-test.co.uk', attrs)
    check('we say we are a software company assigning the number to this business', attrs.business_identity === 'INDEPENDENT_SOFTWARE_VENDOR' && attrs.is_subassigned === 'YES', attrs)
    const address = mine.find((a) => a.path === '/Addresses.json' && a.method === 'POST')
    check('the UK address, and only a business-address document (no identity for a company)', address?.form.PostalCode === 'LS1 4AB' && address?.form.IsoCountry === 'GB' && mine.filter((a) => a.path === '/rc/SupportingDocuments').length === 1 && mine.find((a) => a.path === '/rc/SupportingDocuments')?.form.Type === 'business_address')
    const bundle = mine.find((a) => a.path === '/rc/Bundles')
    check('the registration names the regulation, our notice address and our status address', bundle?.form.RegulationSid === 'RNt231business' && bundle?.form.Email === 'alerts@example.test' && bundle?.form.StatusCallback === CALLBACK, bundle?.form)
    const row = await regOf(CO)
    firstBundle = row.bundle_sid as string
    check('assigned, checked by the phone company first, then sent for review', mine.filter((a) => a.path.endsWith('/ItemAssignments')).length === 2 && mine.some((a) => a.path.endsWith('/Evaluations') && a.method === 'POST') && bundles.get(firstBundle)?.status === 'pending-review')
    check('stored: what was sent, its status; nothing extra', row.status === 'pending' && (row.details_json as Json)?.companyNumber === '01234567' && Object.keys(row.details_json as Json).length === 12 && row.id_files === null, row)
    check('a second send while waiting is refused', (await phone(co, 'POST', { action: 'register', details: details() })).status === 409)
  }
  section('G2. Waiting for approval')
  await screens('waiting', co, '[data-testid="uk-waiting"]', undefined, async (page, label) => {
    const text = await page.locator('[data-testid="uk-waiting"]').innerText()
    check(`waiting, ${label}: the ticket's words`, text.includes('Waiting for approval') && text.includes('Usually minutes for limited companies, up to 3 working days otherwise.') && text.includes('Murph keeps answering on your website and quote link meanwhile.'), text)
  })
  {
    const status = await callback({ AccountSid: 'ACt231local000000000000000000000', BundleSid: firstBundle, Status: 'twilio-rejected', FailureReason: 'Twilio: the business address is a PO Box, which is not accepted' })
    const row = await regOf(CO)
    check('refused (signed status): kept with the reason on the address field', status === 204 && row.status === 'rejected' && (row.refusal_json as Json)?.field === 'line1' && !String((row.refusal_json as Json)?.message).includes('Twilio'), row.refusal_json)
    const mail = mails.find((m) => m.To === co.email && /one thing to fix/.test(m.Subject ?? ''))
    check('the business is emailed the reason, once', Boolean(mail) && (mail?.HtmlBody ?? '').includes('PO Box') && !/twilio/i.test(mail?.HtmlBody ?? ''), mails.map((m) => m.Subject))
    await callback({ BundleSid: firstBundle, Status: 'twilio-rejected', FailureReason: 'again' })
    check('the same refusal again is not emailed twice', mails.filter((m) => m.To === co.email && /one thing to fix/.test(m.Subject ?? '')).length === 1)
    check('an unknown registration id: 404', (await callback({ BundleSid: 'BUnotours0000', Status: 'twilio-approved' })) === 404)
  }
  section('G3. Refused')
  await screens('rejected', co, '[data-testid="uk-rejected"]', undefined, async (page, label) => {
    check(`rejected, ${label}: the reason, the form open with the address marked`, (await page.locator('[data-testid="uk-reason"]').innerText()).includes('PO Box') && (await page.locator('[data-testid="uk-form"]').count()) === 1 && (await page.locator('[data-testid="uk-line1-error"]').count()) === 1 && (await page.locator('[data-testid="uk-send"]').innerText()) === 'Send again for approval')
  })
  {
    const n = asks.length
    const again = await phone(co, 'POST', { action: 'register', details: details({ line1: '14 High Street' }) })
    const row = await regOf(CO)
    check('fixed and sent again: a new registration, the old one let go', again.status === 200 && row.status === 'pending' && row.bundle_sid !== firstBundle && since(n).some((a) => a.method === 'DELETE' && a.path === `/rc/Bundles/${firstBundle}`) && (row.details_json as Json)?.line1 === '14 High Street', row)
    const forged = await callback({ BundleSid: row.bundle_sid as string, Status: 'twilio-approved' }, false)
    check('an unsigned "approved" is not believed: the phone company is asked, and it is still waiting', forged === 204 && (await regOf(CO)).status === 'pending' && asks.some((a) => a.method === 'GET' && a.path === `/rc/Bundles/${row.bundle_sid}`))
    bundles.get(row.bundle_sid as string)!.status = 'twilio-approved'
    const ok = await callback({ BundleSid: row.bundle_sid as string, Status: 'twilio-approved' })
    const line = await lineOf(CO)
    check('approved: the spare UK number is moved under this business\'s own registration', ok === 204 && (await regOf(CO)).status === 'approved' && line.number === SPARE_GB && line.status === 'active' && line.trial === true && asks.some((a) => a.path === '/IncomingPhoneNumbers/PNt231gb.json' && a.form.BundleSid === row.bundle_sid && a.form.AddressSid === row.address_sid), line)
    check('nothing bought for it', !asks.some((a) => a.method === 'POST' && a.path === '/IncomingPhoneNumbers.json'))
    const ready = mails.filter((m) => m.To === co.email && m.Subject === 'Your Murph phone line is ready')
    check('emailed "Your Murph phone line is ready", once, with the number', ready.length === 1 && (ready[0]?.HtmlBody ?? '').includes('+44 20 8432 5794'), mails.map((m) => m.Subject))
    const v = await phone(co)
    check('from then on, the same Phone tab as before (the line, no UK part)', v.json?.line?.number === SPARE_GB && v.json?.uk === null, v.json)
  }

  // -------------------------------------------------------------------------
  section('E. A sole trader: no company number; identity only when asked')
  {
    const n = asks.length
    const sent = await phone(sole, 'POST', { action: 'register', details: details({ kind: 'sole_trader', businessName: 'Harlow Painting', companyNumber: '', website: '' }) })
    const endUser = since(n).find((a) => a.path === '/rc/EndUsers')
    const attrs = JSON.parse(endUser?.form.Attributes ?? '{}')
    check('sent first as a business with no company number, saying why (T-232: no website, so its quote page)', sent.status === 200 && endUser?.form.Type === 'business' && attrs.business_registration_identifier === 'OTHER' && attrs.business_registration_number === undefined && /^http:\/\/localhost:3000\/quote\/t231-sole-/.test(attrs.business_website ?? '') && /no company registration number/.test(attrs.comments ?? ''), attrs)
    const row = await regOf(SOLE)
    check('no identity asked up front', sent.json?.uk?.needsId === false && since(n).every((a) => !a.multipart))
    await callback({ BundleSid: row.bundle_sid as string, Status: 'twilio-rejected', FailureReason: 'Proof of identity is required for a business without a registration number' })
    const v = await phone(sole)
    check('refused for want of identity: the upload opens', v.json?.uk?.approval === 'rejected' && v.json?.uk?.needsId === true, v.json?.uk)
    const urls = await phone(sole, 'POST', { action: 'id_upload', files: [{ kind: 'proof_of_identity', contentType: 'application/pdf', size: 9 }, { kind: 'proof_of_address', contentType: 'image/png', size: 8 }] })
    const uploads = (urls.json?.uploads ?? []) as Array<{ kind: string; key: string; url: string; contentType: string }>
    check('two private upload addresses, in this business\'s own folder', urls.status === 200 && uploads.length === 2 && uploads.every((u) => u.key.startsWith(`${SOLE}/phone-id/`)), urls.json)
    check('a file too large is refused', (await phone(sole, 'POST', { action: 'id_upload', files: [{ kind: 'proof_of_identity', contentType: 'application/pdf', size: 6 * 1024 * 1024 }, { kind: 'proof_of_address', contentType: 'image/png', size: 8 }] })).status === 400)
    check('another business is not asked for documents', (await phone(co, 'POST', { action: 'id_upload', files: [{ kind: 'proof_of_identity', contentType: 'application/pdf', size: 9 }, { kind: 'proof_of_address', contentType: 'image/png', size: 8 }] })).status === 400)
    const bytes: Record<string, Buffer> = { proof_of_identity: Buffer.from('%PDF-1.4\n'), proof_of_address: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) }
    let put = true
    for (const u of uploads) put = put && (await fetch(u.url, { method: 'PUT', headers: { 'Content-Type': u.contentType }, body: bytes[u.kind] })).ok
    check('the files go straight to private storage', put)
    const theirs = uploads.map((u) => ({ ...u, key: u.key.replace(SOLE, CO) }))
    check('files outside the business\'s folder are refused', (await phone(sole, 'POST', { action: 'send_id', files: theirs.map((u) => ({ kind: u.kind, key: u.key, contentType: u.contentType, documentType: u.kind === 'proof_of_identity' ? 'passport' : 'utility_bill' })) })).status === 400)
    const m = asks.length
    const sentId = await phone(sole, 'POST', { action: 'send_id', files: uploads.map((u) => ({ kind: u.kind, key: u.key, contentType: u.contentType, documentType: u.kind === 'proof_of_identity' ? 'passport' : 'utility_bill' })) })
    const mine = since(m)
    const person = mine.find((a) => a.path === '/rc/EndUsers')
    check('sent again as a person: their name, mobile, email', sentId.status === 200 && person?.form.Type === 'individual' && JSON.parse(person?.form.Attributes ?? '{}').first_name === 'Sam' && mine.some((a) => a.path.startsWith('/rc/Regulations?') && a.path.includes('EndUserType=individual')), { status: sentId.status, json: sentId.json })
    const docs = mine.filter((a) => a.path === '/rc/SupportingDocuments')
    check('the two files uploaded as documents (passport, utility bill)', docs.length === 2 && docs.every((d) => d.multipart && d.form.HasFile === 'true') && docs.map((d) => d.form.Type).join(',') === 'passport,utility_bill', docs.map((d) => d.form))
    const after = await regOf(SOLE)
    check('waiting again; where the files are is kept only on the server', after.status === 'pending' && after.end_user_type === 'individual' && (after.id_files as unknown[])?.length === 2 && sentId.json?.uk && !JSON.stringify(sentId.json).includes('phone-id/'), after)
    bundles.get(after.bundle_sid as string)!.status = 'twilio-approved'
    await callback({ BundleSid: after.bundle_sid as string, Status: 'twilio-approved' })
    const approved = await regOf(SOLE)
    const line = await lineOf(SOLE)
    check('approved: the documents are deleted from storage', approved.status === 'approved' && approved.id_files === null, approved)
    check('no spare left: a London number is bought under its own registration', line.number === available[0] && asks.some((a) => a.method === 'POST' && a.path === '/IncomingPhoneNumbers.json' && a.form.BundleSid === after.bundle_sid && a.form.AddressSid === after.address_sid) && asks.some((a) => a.path.startsWith('/AvailablePhoneNumbers/GB/Local.json') && decodeURIComponent(a.path).includes('Contains=4420*')), line)
  }

  // -------------------------------------------------------------------------
  section('F. No status callback: the tab and the daily job ask themselves (sent through the screen, the name in full)')
  {
    // sent through the confirm screen, the name typed key by key and then filled the way a browser's autofill does
    // (no event reaches the page): what is sent is what the field shows, in full, longer than the 64-character label
    const LONG = 'Harlow Late Painting and Decorating Services of West Yorkshire Limited'
    const n = asks.length
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
    await ctx.addCookies(cookiesOf(late))
    const page = await ctx.newPage()
    await page.goto(`${app}/app/assistant?tab=phone`, { waitUntil: 'networkidle' })
    await page.locator('[data-testid="phone-get-number"]').click()
    await page.locator('[data-testid="uk-manual"]').click()
    const fields: Record<string, string> = { companyNumber: '07777777', website: 'harlow-test.co.uk', line1: '12 High Street', line2: '5th Floor', city: 'Leeds', postcode: 'LS1 4AB', firstName: 'Sam', lastName: 'Rivers', mobile: '07700 900123', email: 'sam@harlow-test.co.uk' }
    for (const [f, v] of Object.entries(fields)) await page.locator(`[data-testid="uk-${f}"]`).fill(v)
    const name = page.locator('[data-testid="uk-businessName"]')
    await name.fill('')
    await name.pressSequentially('Harlow Late Ltd')
    check('typed key by key, the field holds the whole name', (await name.inputValue()) === 'Harlow Late Ltd')
    await name.evaluate((el, v) => Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el as HTMLInputElement, v), LONG)
    await page.locator('[data-testid="uk-send"]').click()
    await page.waitForSelector('[data-testid="uk-waiting"]', { timeout: 30_000 }).catch(() => undefined)
    const endUser = since(n).find((a) => a.path === '/rc/EndUsers')
    const attrs = JSON.parse(endUser?.form.Attributes ?? '{}')
    const bundle = since(n).find((a) => a.path === '/rc/Bundles')
    const addr = since(n).find((a) => a.path === '/Addresses.json' && a.method === 'POST')
    check('the name sent is the one the field shows, whole: to the registration and its address', attrs.business_name === LONG && addr?.form.CustomerName === LONG, { name: attrs.business_name, address: addr?.form.CustomerName })
    check('address line 2 is sent as typed, and the phone company is told not to "correct" the address', addr?.form.StreetSecondary === '5th Floor' && addr?.form.Street === '12 High Street' && addr?.form.City === 'Leeds' && addr?.form.AutoCorrectAddress === 'false', addr?.form)
    check('only the label is cut to 64 characters', (bundle?.form.FriendlyName ?? '').length <= 64 && (endUser?.form.FriendlyName ?? '').length <= 64 && LONG.length > 64, bundle?.form.FriendlyName)
    check('the waiting card names what was sent', (await page.locator('main').innerText()).includes(`for ${LONG}`))
    await ctx.close()
    const row = await regOf(LATE)
    check('sent', row.status === 'pending' && (row.details_json as Json)?.businessName === LONG)
    bundles.get(row.bundle_sid as string)!.status = 'twilio-rejected'
    await patch('phone_registrations', `tenant_id=eq.${LATE}`, { checked_at: new Date(Date.now() - 5 * 60_000).toISOString() })
    const v = await phone(late)
    check('the tab, a minute on, asks and finds it refused, with the reason from the phone company\'s check', v.json?.uk?.approval === 'rejected' && /email domain/.test(v.json?.uk?.refusal?.message ?? '') && v.json?.uk?.refusal?.field === 'email', v.json?.uk)
    const asked = asks.filter((a) => a.method === 'GET' && a.path === `/rc/Bundles/${row.bundle_sid}`).length
    await phone(late)
    check('asked at most once a minute', asks.filter((a) => a.method === 'GET' && a.path === `/rc/Bundles/${row.bundle_sid}`).length === asked)
    // sent again, then approved with no callback: the daily job finds it
    // T-232: sent again with no website: its quote page on our site is sent as its website
    const before = asks.length
    h.expectOk('again', await phone(late, 'POST', { action: 'register', details: details({ businessName: 'HARLOW LATE LIMITED', companyNumber: '07777777', email: 'sam@harlow-late.co.uk', website: '' }) }))
    const lateSlug = ((await rows('tenants', `id=eq.${LATE}&select=slug`))[0]?.slug ?? '') as string
    const againAttrs = JSON.parse(since(before).find((a) => a.path === '/rc/EndUsers')?.form.Attributes ?? '{}')
    check('no website: the business\'s quote page is sent as its website', Boolean(lateSlug) && againAttrs.business_website === `http://localhost:3000/quote/${lateSlug}`, againAttrs.business_website)
    const next = await regOf(LATE)
    bundles.get(next.bundle_sid as string)!.status = 'twilio-approved'
    await patch('phone_registrations', `tenant_id=eq.${LATE}`, { checked_at: new Date(Date.now() - 2 * 3600_000).toISOString() })
    const job = await http('GET', `${app}/api/cron/closures`, { headers: { Authorization: 'Bearer local-cron-t153' }, timeoutMs: 120_000 })
    const line = await lineOf(LATE)
    check('the daily job: approved, and a number given', job.status === 200 && (await regOf(LATE)).status === 'approved' && line.status === 'active' && available.includes(line.number as string) && asks.some((a) => a.method === 'POST' && a.path === '/IncomingPhoneNumbers.json' && a.form.BundleSid === next.bundle_sid && a.form.PhoneNumber === line.number), { job: job.status, line })
  }
} catch (error) {
  check('the script ran to the end', false, error instanceof Error ? error.message : String(error))
}
await browser.close()
done()
