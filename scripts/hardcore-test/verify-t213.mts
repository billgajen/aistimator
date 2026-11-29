// T-213 check: the calendar, against the real servers (local stack). No model is asked, no real
// email or notification leaves this machine (both go to a stand-in this script starts), and
// nothing here touches production.
//
// What it proves
//   A  CLOSED: for a business the calendar is not open for, nothing is different. The pages and
//      routes of the calendar are not there, the answers it reads carry no new key, a customer
//      accepts as before, and the email the business gets is byte for byte the one the code before
//      the calendar wrote (rendered here from that commit's own template).
//   B  open but not saved: the business sees the Calendar; its customers see no change
//   C  availability: saved in one press, held to its rules, the time zone kept only when empty
//   D  time needed: on a service, at approval, "longer" means no picker
//   E  free times: behind the quote's link, times only
//   F  accepting with a time: the booking and the acceptance together; who is told, with the invite
//   G  two customers, one window, at the same moment: exactly one booking and one "taken"; and the
//      database itself refuses an overlap
//   H  a calendar that fails: the quote is still accepted, without a time, and the business is told
//   I  the customer changes and cancels, up to the cut-off
//   J  the business blocks time, moves and cancels
//   K  the reminder, once
//   L  one business can never read another's bookings, free times or feed
//   M  in a browser at 390 and 1280 px: the picker, the booked time, the portal's Calendar
//
// Run by the checks:  node scripts/checks/run.mjs quick --only t213 --sets t213
// It needs the web app's development server started with the `t213` set's settings
// (scripts/checks/manifest.mjs): CALENDAR_OPEN naming the two businesses below, and the stand-ins
// for Postmark and Expo on port 8791. The harness is T-201's.
import nodeHttp from 'node:http'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { h, finish } from './t201/harness.mts'
import { ROOT, http, sessionCookieHeader, shortId } from './lib.mjs'
import { availabilityFromRow, defaultAvailability } from '../../apps/web/src/lib/calendar/availability'
import { wallClock, zonedToUtc, addDays } from '../../apps/web/src/lib/calendar/zone'
import { dayLabel, windowLabel } from '../../apps/web/src/lib/calendar/words'
import { resolveRegionContext } from '../../packages/shared/src/regions'
import { formatMoney } from '../../packages/shared/src/format'

const { app, cfg, sb, check, section, rows, patch } = h
const OPEN_A = 'tnt_t213calendaropen000000a'
const OPEN_B = 'tnt_t213calendaropen000000b'
/** The last commit before the calendar: its email template is "as before" */
const BEFORE = 'd7c4f7d'
const NY = 'America/New_York'
const outDir = path.join(ROOT, 'scripts/hardcore-test/results/t213')
mkdirSync(outDir, { recursive: true })
const admin = { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const psql = (sql: string) => execFileSync('docker', ['exec', 'supabase_db_Estimator', 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-Atc', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

// ---------------------------------------------------------------------------
// Stand-ins: every email and every notification lands here and nowhere else
// ---------------------------------------------------------------------------
interface Mail { From: string; To: string; Subject: string; HtmlBody: string; TextBody: string; Tag?: string; ReplyTo?: string; MessageStream: string; Attachments?: Array<{ Name: string; Content: string; ContentType: string }> }
interface Push { to: string; body: string; data?: { quoteId?: string; event?: string } }
const mails: Mail[] = []
const pushes: Push[] = []
const standIn = nodeHttp.createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', (c: Buffer) => chunks.push(c))
  req.on('end', () => {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null') as unknown
    res.setHeader('Content-Type', 'application/json')
    if (req.url?.startsWith('/postmark/email')) {
      mails.push(body as Mail)
      return res.end(JSON.stringify({ ErrorCode: 0, Message: 'OK', MessageID: `m-${shortId()}` }))
    }
    if (req.url?.endsWith('/getReceipts')) return res.end(JSON.stringify({ data: {} }))
    if (req.url?.endsWith('/send')) {
      pushes.push(...(body as Push[]))
      return res.end(JSON.stringify({ data: (body as Push[]).map(() => ({ status: 'ok', id: `t-${shortId()}` })) }))
    }
    res.statusCode = 404
    res.end('{}')
  })
})
await new Promise<void>((resolve, reject) => standIn.once('error', reject).listen(8791, '127.0.0.1', resolve))
const mailsTo = (to: string, tag?: string) => mails.filter((m) => m.To === to && (tag === undefined || m.Tag === tag))
async function waitFor<T>(read: () => T | undefined | null | false, ms = 20_000): Promise<T | null> {
  const until = Date.now() + ms
  for (;;) {
    const value = read()
    if (value) return value
    if (Date.now() > until) return null
    await sleep(250)
  }
}
const ics = (mail: Mail | undefined | null) => (mail?.Attachments?.[0] ? Buffer.from(mail.Attachments[0].Content, 'base64').toString('utf8') : '')

function done(): never {
  standIn.close()
  try {
    psql('ALTER TABLE bookings DROP CONSTRAINT IF EXISTS t213_calendar_fault;')
  } catch {
    // the check that needed it says so
  }
  process.exit(finish())
}

// ---------------------------------------------------------------------------
// Businesses: two the calendar is open for (their ids are the ones the web app was started with),
// and one it is closed for
// ---------------------------------------------------------------------------
interface Biz { cookie: { Cookie: string }; tenantId: string; email: string; name: string; userId: string; accessToken: string }
async function openBusiness(label: string, tenantId: string): Promise<Biz> {
  // what an earlier run left under this id goes first (everything of a business hangs off its row)
  await http('DELETE', `${cfg.supabaseUrl}/rest/v1/tenants?id=eq.${tenantId}`, { headers: admin })
  const id = shortId()
  const email = `owner+t213-${label}-${id}@hardcore.test`
  const password = `Hardcore-${id}-Aa1!`
  const name = `Harlow ${label} ${id}`
  const user = await sb.createUser(email, password, name)
  await sb.insert('tenants', { id: tenantId, name })
  // a new user is given a business of its own as it is made: move the user to the one with the known id
  const made = (await rows('user_profiles', `id=eq.${user.id}&select=tenant_id`))[0]?.tenant_id as string | undefined
  if (made) {
    h.expectOk('profile', await patch('user_profiles', `id=eq.${user.id}`, { tenant_id: tenantId }))
    await http('DELETE', `${cfg.supabaseUrl}/rest/v1/tenants?id=eq.${made}`, { headers: admin })
  } else await sb.insert('user_profiles', { id: user.id, tenant_id: tenantId, role: 'owner', display_name: 'Owner' })
  const session = await sb.signIn(email, password)
  const cookie = { Cookie: sessionCookieHeader(cfg, session) }
  h.expectOk(`${label} region`, await http('PUT', `${app}/api/tenant`, { headers: cookie, body: { region: 'US', currency: 'USD', taxEnabled: false, taxRate: 0, serviceAreaMode: 'none', serviceAreaValues: [] } }))
  return { cookie, tenantId, email, name, userId: user.id as string, accessToken: session.access_token as string }
}
const a = await openBusiness('open-a', OPEN_A)
const b = await openBusiness('open-b', OPEN_B)
// this script sends more requests than the free start allows: the first business is on a plan
await sb.insert('subscriptions', { tenant_id: a.tenantId, plan_id: 'plan_us_pro', status: 'active', stripe_customer_id: null, stripe_subscription_id: null })
const closed = await h.business('calendar-closed')
check('the two businesses the calendar is open for are the ones the web app was started for', (await rows('tenants', `id=in.(${OPEN_A},${OPEN_B})&select=id`)).length === 2)

/** A service priced from the form alone, sent to the customer without review, and a key to send requests with */
async function shop(biz: { cookie: { Cookie: string }; tenantId: string }) {
  const serviceId = await h.paintService(biz as never)
  await patch('services', `id=eq.${serviceId}`, { auto_send: true })
  return { serviceId, key: await h.siteKey(biz as never) }
}
const shopA = await shop(a)
const shopB = await shop(b)
const shopClosed = await shop(closed)
const isSent = (row: Record<string, unknown>) => ['sent', 'viewed'].includes(String(row.status))
async function quoteFor(s: { key: string; serviceId: string }, customer: string) {
  const q = await h.submit(s.key, s.serviceId, customer)
  const row = await h.waitForQuote(q.id, isSent)
  if (!isSent(row)) throw new Error(`the quote for ${customer} was not sent: ${String(row.status)}`)
  return q
}
const view = async (q: { id: string; token: string }) => (await http('GET', `${app}/api/public/quotes/${q.id}?token=${q.token}`)).json as Record<string, unknown>
const times = (q: { id: string; token: string }, extra = '') => http('GET', `${app}/api/public/quotes/${q.id}/times?token=${q.token}${extra}`)
const accept = (q: { id: string; token: string }, details: Record<string, unknown>) => http('POST', `${app}/api/public/quotes/${q.id}/accept`, { body: { token: q.token, details } })
const quoteRow = async (id: string) => (await rows('quotes', `id=eq.${id}&select=*`))[0] ?? {}
const bookingsOf = (tenantId: string, extra = '') => rows('bookings', `tenant_id=eq.${tenantId}${extra}&select=*&order=window_start`)
const DETAILS = { address: '14 Harbor Lane, Springfield', phone: '(555) 201-3434' }
interface Window { start: string; end: string; busyUntil: string }
const allWindows = (answer: { json?: { days?: Array<{ windows: Window[] }> } }) => (answer.json?.days ?? []).flatMap((d) => d.windows)
/** The windows of a day nothing is booked or blocked on yet (all four are offered), the latest such day */
const untouchedDays = (answer: { json?: { days?: Array<{ date: string; windows: Window[] }> } }) => [...(answer.json?.days ?? [])].reverse().filter((d) => d.windows.length === 4 && wallClock(Date.parse(d.windows[0]!.start), NY).minutes === 480)
const untouchedDay = (answer: { json?: { days?: Array<{ date: string; windows: Window[] }> } }) => untouchedDays(answer)[0]!
const saveAvailability = (biz: Biz, over: Record<string, unknown> = {}, timeZone = NY) => http('PUT', `${app}/api/calendar/availability`, { headers: biz.cookie, body: { availability: { ...defaultAvailability(), ...over }, timeZone } })

// ---------------------------------------------------------------------------
section('A. Closed: for a business the calendar is not open for, nothing is different')
{
  const count = await http('GET', `${app}/api/leads/new-count`, { headers: closed.cookie })
  check('the menu is told nothing of a calendar: the answer is the count alone', JSON.stringify(count.json) === JSON.stringify({ count: count.json?.count }) && typeof count.json?.count === 'number', count.json)
  const tenant = await http('GET', `${app}/api/tenant`, { headers: closed.cookie })
  check('nor is the Services page', tenant.status === 200 && !('calendarOpen' in (tenant.json ?? {})), Object.keys(tenant.json ?? {}))
  for (const page of ['/app/calendar', '/app/calendar/availability']) {
    const res = await http('GET', `${app}${page}`, { headers: closed.cookie })
    check(`${page} is not found`, res.status === 404, res.status)
  }
  const gets = await Promise.all(['/api/calendar/availability', '/api/calendar/bookings', '/api/calendar/bookings/bkg_x/times'].map((p) => http('GET', `${app}${p}`, { headers: closed.cookie })))
  const writes = await Promise.all([
    http('PUT', `${app}/api/calendar/availability`, { headers: closed.cookie, body: { availability: defaultAvailability(), timeZone: NY } }),
    http('POST', `${app}/api/calendar/bookings`, { headers: closed.cookie, body: { date: '2030-01-07', wholeDay: true } }),
    http('PATCH', `${app}/api/calendar/bookings/bkg_x`, { headers: closed.cookie, body: { action: 'cancel' } }),
    http('POST', `${app}/api/calendar/feed`, { headers: closed.cookie }),
  ])
  check("the calendar's own routes are not there: every one answers 404", [...gets, ...writes].every((r) => r.status === 404), [...gets, ...writes].map((r) => r.status))
  check('and nothing was written by trying', (await rows('calendar_settings', `tenant_id=eq.${closed.tenantId}&select=id`)).length === 0 && (await bookingsOf(closed.tenantId)).length === 0)

  // a service and an approval do not keep a "time needed" for it
  await http('PATCH', `${app}/api/services/${shopClosed.serviceId}`, { headers: closed.cookie, body: { timeNeeded: '3h' } })
  check('"Time to allow" sent for its service is not kept', (await rows('services', `id=eq.${shopClosed.serviceId}&select=time_needed`))[0]?.time_needed === null)

  const q = await quoteFor(shopClosed, 'Dana Reyes')
  const before = await view(q)
  check('the estimate page is told nothing of a calendar', !('calendar' in before), Object.keys(before))
  check('its free times are not there', (await times(q)).status === 404)
  const bookingRoutes = await Promise.all([
    http('PATCH', `${app}/api/public/quotes/${q.id}/booking`, { body: { token: q.token, window: { start: '2030-01-07T13:00:00.000Z', end: '2030-01-07T15:00:00.000Z' } } }),
    http('DELETE', `${app}/api/public/quotes/${q.id}/booking`, { body: { token: q.token } }),
    http('GET', `${app}/api/public/quotes/${q.id}/booking/invite?token=${q.token}`),
  ])
  check('nor a booking to change, cancel or download', bookingRoutes.every((r) => r.status === 404), bookingRoutes.map((r) => r.status))

  // a body with a window is checked as every body always was: no timing, so it is refused
  const withWindow = await accept(q, { ...DETAILS, window: { start: '2030-01-07T13:00:00.000Z', end: '2030-01-07T15:00:00.000Z' } })
  check('accepting with a picked time is refused exactly as a body with no timing always was', withWindow.status === 400 && withWindow.json?.error?.code === 'VALIDATION_ERROR' && withWindow.json.error.message === 'Please choose when suits you.', withWindow.json)
  check('and accepted nothing', (await quoteRow(q.id)).accepted_at === null)

  mails.length = 0
  const ok = await accept(q, { ...DETAILS, timing: 'two_weeks', timingNote: 'Mornings are best' })
  check('accepting answers what it always did: the status and when', ok.status === 200 && JSON.stringify(Object.keys(ok.json ?? {})) === JSON.stringify(['status', 'acceptedAt']) && ok.json.status === 'accepted', ok.json)
  const row = await quoteRow(q.id)
  check('the quote is accepted with what the customer said, and nothing else', row.status === 'accepted' && JSON.stringify(Object.keys(row.acceptance_json as object).sort()) === JSON.stringify(['address', 'phone', 'submittedAt', 'timing', 'timingNote']) && row.time_needed === null, row.acceptance_json)
  check('no booking was made', (await bookingsOf(closed.tenantId)).length === 0)

  const mail = await waitFor(() => mailsTo(closed.email)[0])
  check('the business gets its one "accepted" email', !!mail && mailsTo(closed.email).length === 1 && mail.Subject === 'Quote accepted: Dana Reyes - Exterior wall painting', mail?.Subject)
  check('sent as every email was: the same parts, and no attachment', JSON.stringify(Object.keys(mail ?? {})) === JSON.stringify(['From', 'To', 'Subject', 'HtmlBody', 'TextBody', 'MessageStream']), Object.keys(mail ?? {}))

  // BYTE FOR BYTE: the same email, written by the template as it stood before the calendar
  const oldSource = execFileSync('git', ['show', `${BEFORE}:apps/web/src/lib/email-templates.ts`], { cwd: ROOT, encoding: 'utf8' }).replace(/from '@qolumns\/shared'/g, `from '${path.join(ROOT, 'packages/shared/src/index.ts')}'`)
  const oldFile = path.join(outDir, 'email-templates-before.ts')
  writeFileSync(oldFile, oldSource)
  const old = (await import(pathToFileURL(oldFile).href)) as { generateQuoteAcceptedEmailHtml: (data: Record<string, unknown>) => string }
  const { sectionsEmailHtml } = await import('../../apps/web/src/lib/sections-email')
  const tenantRow = (await rows('tenants', `id=eq.${closed.tenantId}&select=name,region,currency,branding_json`))[0] as { name: string; region: string; currency: string; branding_json: { primaryColor?: string } | null }
  const pricing = row.pricing_json as { total: number; currency?: string }
  const region = resolveRegionContext(tenantRow)
  const expected = old.generateQuoteAcceptedEmailHtml({
    businessName: tenantRow.name,
    customerName: 'Dana Reyes',
    serviceName: 'Exterior wall painting',
    totalFormatted: formatMoney(pricing.total, pricing.currency || region.currency, region.locale),
    sectionsHtml: sectionsEmailHtml(pricing as never, 'Exterior wall painting', region.locale),
    dashboardUrl: `${cfg.appUrl}/app/quotes/${q.id}`,
    primaryColor: tenantRow.branding_json?.primaryColor,
    nextStep: { timing: 'Within the next two weeks', timingNote: 'Mornings are best', address: DETAILS.address, phone: DETAILS.phone },
  })
  check('BYTE FOR BYTE: its HTML is what the template before the calendar writes for the same quote', !!mail && mail.HtmlBody === expected, { sent: mail?.HtmlBody.length, before: expected.length })
  check('(the comparison is of a real email: it has the customer, the timing and the address)', expected.includes('Dana Reyes accepted your quote') && expected.includes('When suits them') && expected.includes('14 Harbor Lane'))
  await sleep(1500)
  check('and no other email went: nothing to the customer, nothing about a booking', mails.length === 1, mails.map((m) => `${m.To} ${m.Subject}`))

  // EVERY email this file writes, old template against new, the same data in: none has changed by a byte
  const now = (await import('../../apps/web/src/lib/email-templates')) as unknown as Record<string, (data: Record<string, unknown>) => string>
  const before2 = old as unknown as Record<string, (data: Record<string, unknown>) => string>
  const sample = {
    businessName: 'Harbor & Lane <Co>', customerName: 'Dana Reyes', serviceName: 'Exterior wall painting', quoteViewUrl: 'https://example.test/q/qte_1?token=t', quoteUrl: 'https://example.test/app/quotes/qte_1',
    total: '$7,347.00', totalFormatted: '$7,347.00', primaryColor: '#205E56', sectionsHtml: '<tr><td>Trim</td></tr>', brand: { logoUrl: 'https://example.test/logo.png', showPoweredBy: true },
    answer: { text: 'The second week.', question: 'Which week?' }, dashboardUrl: 'https://example.test/app/quotes/qte_1', billingUrl: 'https://example.test/app/settings/billing', whatsappUrl: 'https://example.test/app/whatsapp',
    nextStep: { timing: 'As soon as possible', timingNote: 'After 9', address: '14 Harbor Lane', phone: '(555) 201-3434' }, reason: 'Too far away', state: 'confirmed',
    feedbackType: 'feedback', feedbackText: 'Can you start in March?', used: 10, limit: 10, per: 'total', overagePriceLabel: '$2', displayPhoneNumber: '+1 555 010 0000', daysLeft: 3, expiresOn: '1 December 2026',
  }
  const generators = Object.keys(now).filter((name) => name.startsWith('generate'))
  const differing = generators.filter((name) => typeof before2[name] !== 'function' || before2[name]!(sample) !== now[name]!(sample))
  check(`every email template in that file writes what it wrote before the calendar, byte for byte (${generators.length} of them, the same data in)`, generators.length === 8 && differing.length === 0 && Object.keys(before2).filter((name) => name.startsWith('generate')).length === 8, differing)

  const after = await view(q)
  check('the accepted page is told nothing of a calendar either', !('calendar' in after) && after.status === 'accepted')
  const detail = await http('GET', `${app}/api/quotes/${q.id}`, { headers: closed.cookie })
  check("the dashboard's quote page and quotes list carry no calendar", detail.status === 200 && !('calendar' in (detail.json ?? {})) && !JSON.stringify((await http('GET', `${app}/api/quotes`, { headers: closed.cookie })).json).includes('bookedDay'))
}

// ---------------------------------------------------------------------------
section('B. Open, availability not saved yet: the business sees the Calendar, its customers see no change')
{
  const count = await http('GET', `${app}/api/leads/new-count`, { headers: a.cookie })
  check('the menu is told to show Calendar', count.json?.calendar === true, count.json)
  const page = await http('GET', `${app}/app/calendar`, { headers: a.cookie })
  check('the Calendar page is there', page.status === 200, page.status)
  const got = await http('GET', `${app}/api/calendar/availability`, { headers: a.cookie })
  check('Availability opens on the generic defaults, not saved: Monday to Friday, 8 to 5, two-hour windows, from tomorrow', got.json?.saved === false && JSON.stringify(got.json.availability) === JSON.stringify(defaultAvailability()), got.json)
  const q = await quoteFor(shopA, 'Evan Marlow')
  check('a customer is told nothing of a calendar, and has no free times to read', !('calendar' in (await view(q))) && (await times(q)).status === 404)
  const ok = await accept(q, { ...DETAILS, timing: 'asap' })
  check('and accepts as before', ok.status === 200 && JSON.stringify(Object.keys(ok.json ?? {})) === JSON.stringify(['status', 'acceptedAt']) && (await bookingsOf(a.tenantId)).length === 0, ok.json)
}

// ---------------------------------------------------------------------------
section('C. Availability')
{
  const bad = await saveAvailability(a, { week: defaultAvailability().week.map((d) => ({ ...d, open: false })) })
  check('a week with no working day is refused, and says why', bad.status === 400 && typeof bad.json?.error?.fields?.week === 'string', bad.json)
  const noZone = await http('PUT', `${app}/api/calendar/availability`, { headers: a.cookie, body: { availability: defaultAvailability() } })
  check('a business with no time zone yet must choose one', noZone.status === 400 && !!noZone.json?.error?.fields?.timeZone, noZone.json)
  check('nothing was saved by either', (await rows('calendar_settings', `tenant_id=eq.${a.tenantId}&select=id`)).length === 0)
  const saved = await saveAvailability(a)
  const settings = (await rows('calendar_settings', `tenant_id=eq.${a.tenantId}&select=*`))[0] ?? {}
  check('the defaults save in one press', saved.status === 200 && saved.json?.saved === true && !!settings.saved_at && String(settings.id).startsWith('cal_') && JSON.stringify(availabilityFromRow(settings as never)) === JSON.stringify(defaultAvailability()), saved.json)
  check('the time zone is kept, because the business had none', (await rows('tenants', `id=eq.${a.tenantId}&select=time_zone`))[0]?.time_zone === NY)
  await saveAvailability(a, {}, 'Europe/London')
  check('and is not replaced by a later save', (await rows('tenants', `id=eq.${a.tenantId}&select=time_zone`))[0]?.time_zone === NY)
  const again = await http('GET', `${app}/api/calendar/availability`, { headers: a.cookie })
  check('it reads back as saved, in the business\'s own zone', again.json?.saved === true && again.json.timeZone === NY && again.json.timeZoneSet === true && again.json.zone === 'Eastern Time', again.json)
  h.expectOk('b availability', await saveAvailability(b))
}

// ---------------------------------------------------------------------------
section('D. Time needed')
{
  const set = await http('PATCH', `${app}/api/services/${shopA.serviceId}`, { headers: a.cookie, body: { timeNeeded: '3h' } })
  check('"Time to allow" is kept on the service', set.status === 200 && (await rows('services', `id=eq.${shopA.serviceId}&select=time_needed`))[0]?.time_needed === '3h', set.json)
  const odd = await http('PATCH', `${app}/api/services/${shopA.serviceId}`, { headers: a.cookie, body: { timeNeeded: '7h' } })
  check('only a time from the list is taken', (await rows('services', `id=eq.${shopA.serviceId}&select=time_needed`))[0]?.time_needed === '3h', odd.status)

  // a quote that waits for approval: "Time needed" is filled from the service and can be changed for this quote
  await patch('services', `id=eq.${shopA.serviceId}`, { auto_send: false, hold_until_approved: true })
  const held = await h.submit(shopA.key, shopA.serviceId, 'Farah Quill')
  await h.waitForQuote(held.id, (row) => row.status === 'pending_review')
  const detail = await http('GET', `${app}/api/quotes/${held.id}`, { headers: a.cookie })
  check('the quote page shows "Time needed", filled from the service: 3 hours', detail.json?.calendar?.timeNeeded?.value === '3h' && detail.json.calendar.timeNeeded.label === '3 hours' && detail.json.calendar.timeNeeded.options.length === 11, detail.json?.calendar)
  const approved = await http('POST', `${app}/api/quotes/${held.id}/approve`, { headers: a.cookie, body: { timeNeeded: '1d' } })
  check('changed at approval, it is stored on the quote', approved.status === 200 && (await quoteRow(held.id)).time_needed === '1d', approved.json)
  // (the link the customer already had keeps working after approval)
  const dayJob = await times(held)
  check('the customer is offered whole-day arrivals for it: one window a day, the first', dayJob.status === 200 && dayJob.json.about === 'about 1 day' && dayJob.json.days.length > 5 && dayJob.json.days.every((d: { windows: Window[] }) => d.windows.length === 1), dayJob.json?.about)

  // approval with no time sent (the phone app, Home's one tap): the services' own time
  const plain = await h.submit(shopA.key, shopA.serviceId, 'Gil Okafor')
  await h.waitForQuote(plain.id, (row) => row.status === 'pending_review')
  await http('POST', `${app}/api/quotes/${plain.id}/approve`, { headers: a.cookie })
  check("approved with no time sent, the quote keeps none of its own and uses its service's", (await quoteRow(plain.id)).time_needed === null && (await times(plain)).json?.about === 'about 3 hours')

  // "longer, we'll arrange it": no picker for that quote
  await patch('quotes', `id=eq.${plain.id}`, { time_needed: 'longer' })
  check('"Longer, we\'ll arrange it": the customer is not offered a picker and has no free times to read', !('calendar' in (await view(plain))) && (await times(plain)).status === 404)
  await patch('services', `id=eq.${shopA.serviceId}`, { auto_send: true, hold_until_approved: false, time_needed: '2h' })
}

// ---------------------------------------------------------------------------
section('E. Free times: behind the quote\'s link, and times only')
const first = await quoteFor(shopA, 'Hana Brightwell')
{
  const page = await view(first)
  check('the estimate page is told a time can be picked, and in which zone', JSON.stringify(page.calendar) === JSON.stringify({ timeZone: NY, zone: 'Eastern Time', picker: true }), page.calendar)
  const noToken = await http('GET', `${app}/api/public/quotes/${first.id}/times`)
  const wrong = await http('GET', `${app}/api/public/quotes/${first.id}/times?token=not-the-token`)
  check('without the link there are no times: no token 401, a wrong one 404', noToken.status === 401 && wrong.status === 404, [noToken.status, wrong.status])
  const got = await times(first)
  check('the answer is times and nothing else', got.status === 200 && JSON.stringify(Object.keys(got.json).sort()) === JSON.stringify(['about', 'days', 'from', 'locale', 'timeZone', 'to', 'zone']) && allWindows(got).every((w) => JSON.stringify(Object.keys(w).sort()) === JSON.stringify(['busyUntil', 'end', 'start'])), Object.keys(got.json ?? {}))
  const today = wallClock(Date.now(), NY).date
  const firstDay = got.json.days[0] as { date: string; windows: Window[] }
  check('from tomorrow, four weeks ahead, weekdays only, 8 to 5 in the business\'s zone', firstDay.date > today && got.json.to === addDays(today, 28) && got.json.days.every((d: { date: string; windows: Window[] }) => ![0, 6].includes(new Date(`${d.date}T12:00:00Z`).getUTCDay()) && d.windows.every((w) => wallClock(Date.parse(w.start), NY).minutes >= 480 && wallClock(Date.parse(w.busyUntil), NY).minutes <= 1020)), { firstDay: firstDay.date, to: got.json.to })
  check('every instant is UTC', allWindows(got).every((w) => [w.start, w.end, w.busyUntil].every((t) => t.endsWith('Z'))))
}

// ---------------------------------------------------------------------------
section('F. Accepting with a time: the booking and the acceptance together')
let firstBooking: Record<string, unknown> = {}
// T-219: from here on both businesses ask for two days' notice. With the default ("From tomorrow") the soonest
// windows are tomorrow morning's, and a run made after about 8 am Eastern on a day before a working day picks one
// that starts in under 24 hours: inside the cut-off, so rightly NOT changeable, and every "changeable" check below
// failed by the clock (first met on Sunday 29 Nov 2026, 2 pm Eastern; the runs before it were on a Saturday or
// early on that Sunday). The defaults themselves, "From tomorrow" included, are proved in B, C and E above.
const AHEAD = { notice: '2d' }
h.expectOk('a: two days of notice', await saveAvailability(a, AHEAD))
h.expectOk('b: two days of notice', await saveAvailability(b, AHEAD))
{
  // the business's phone, to read the notification
  await sb.insert('push_devices', { token: `ExponentPushToken[t213${shortId()}]`, tenant_id: a.tenantId, user_id: a.userId, platform: 'ios' })
  const window = allWindows(await times(first))[1]!
  mails.length = 0
  pushes.length = 0
  const made = await accept(first, { ...DETAILS, window: { start: window.start, end: window.end } })
  check('accepting with a picked window answers the booked time', made.status === 200 && made.json?.status === 'accepted' && made.json.booking?.window?.start === window.start && made.json.booking.canChange === true && /arriving .* (am|pm), about 2 hours$/.test(made.json.booking.line), made.json)
  const row = await quoteRow(first.id)
  const bookings = await bookingsOf(a.tenantId, `&quote_id=eq.${first.id}`)
  firstBooking = bookings[0] ?? {}
  check('the quote is accepted', row.status === 'accepted' && !!row.accepted_at && (row.acceptance_json as { timing?: string; window?: Window }).timing === 'booked' && (row.acceptance_json as { window: Window }).window.start === window.start, row.acceptance_json)
  check('and one booking exists for it: a job, from the estimate, booked, with the engine\'s busy time', bookings.length === 1 && String(firstBooking.id).startsWith('bkg_') && firstBooking.kind === 'job' && firstBooking.source === 'estimate' && firstBooking.status === 'booked' && Date.parse(String(firstBooking.window_start)) === Date.parse(window.start) && Date.parse(String(firstBooking.busy_until)) === Date.parse(window.busyUntil) && firstBooking.time_needed === '2h' && firstBooking.change_count === 0, firstBooking)
  check('the two happened at one instant (the same database step)', Date.parse(String(row.accepted_at)) === Date.parse(made.json.acceptedAt) && made.json.acceptedAt.endsWith('Z') && Date.parse(String(firstBooking.created_at)) - Date.parse(String(row.accepted_at)) < 1000, { accepted: row.accepted_at, booked: firstBooking.created_at })

  const toBusiness = await waitFor(() => mailsTo(a.email)[0])
  check('the business\'s "accepted" email carries the booked time in place of "When suits them"', !!toBusiness && toBusiness.Subject.startsWith('Quote accepted: Hana Brightwell') && toBusiness.HtmlBody.includes('Booked time') && toBusiness.HtmlBody.includes(made.json.booking.line) && !toBusiness.HtmlBody.includes('When suits them'), toBusiness?.Subject)
  const businessInvite = ics(toBusiness)
  check('with the invite attached: the booking\'s own id, counter 0, the times in UTC, the address', toBusiness?.Attachments?.[0]?.Name === 'booking.ics' && businessInvite.includes(`UID:${firstBooking.id}@`) && businessInvite.includes('SEQUENCE:0\r\n') && businessInvite.includes('METHOD:PUBLISH\r\n') && businessInvite.includes('SUMMARY:Hana Brightwell: Exterior wall painting') && businessInvite.includes('LOCATION:14 Harbor Lane\\, Springfield'), businessInvite.slice(0, 400))
  const toCustomer = await waitFor(() => mailsTo('hana.brightwell@example.com', 'booking-booked')[0])
  const customerInvite = ics(toCustomer)
  check('the customer gets ONE confirmation, with the time, the zone and how late it can be changed', !!toCustomer && mailsTo('hana.brightwell@example.com').length === 1 && toCustomer.Subject.startsWith(`Booked with ${a.name}: `) && toCustomer.HtmlBody.includes('Your time is booked') && toCustomer.HtmlBody.includes('Eastern Time') && toCustomer.HtmlBody.includes('up to 24 hours before') && toCustomer.ReplyTo === a.email, toCustomer?.Subject)
  check('with its invite: the same id as the business\'s, named for the customer, no phone number in it', customerInvite.includes(`UID:${firstBooking.id}@`) && customerInvite.includes(`SUMMARY:${a.name}: Exterior wall painting`) && !customerInvite.includes('555'), customerInvite.slice(0, 300))
  check('its link opens the quote with the customer\'s own token', toCustomer?.HtmlBody.includes(`/q/${first.id}?token=${encodeURIComponent(first.token)}`) === true)
  const push = await waitFor(() => pushes.find((p) => p.data?.quoteId === first.id))
  check('the phone notification says accepted, and the booked time', !!push && /^Hana Brightwell accepted your estimate: \$[\d,.]+\. Booked \w{3}, \w{3} \d+, .*(am|pm)$/.test(push.body) && push.data?.event === 'accepted', push?.body)

  const page = await view(first)
  check('the accepted page shows the booked time, changeable', (page.calendar as { picker?: boolean; booking?: { line?: string; canChange?: boolean } })?.picker === false && (page.calendar as { booking: { line: string; canChange: boolean } }).booking.line === made.json.booking.line && (page.calendar as { booking: { canChange: boolean } }).booking.canChange === true, page.calendar)
  const file = await http('GET', `${app}/api/public/quotes/${first.id}/booking/invite?token=${first.token}`)
  check('"Add to my calendar" downloads the same invite', file.status === 200 && String(file.text).includes(`UID:${firstBooking.id}@`) && String(file.text).startsWith('BEGIN:VCALENDAR'), String(file.text).slice(0, 80))
  const second = await accept(first, { ...DETAILS, window: { start: window.start, end: window.end } })
  check('a second press accepts nothing more', second.status === 409 && (await bookingsOf(a.tenantId, `&quote_id=eq.${first.id}`)).length === 1, second.json)
  const detail = await http('GET', `${app}/api/quotes/${first.id}`, { headers: a.cookie })
  const list = await http('GET', `${app}/api/quotes`, { headers: a.cookie })
  check('the portal\'s quote page shows the booked time, and the quotes list marks it "Booked"', detail.json?.calendar?.booking?.id === firstBooking.id && /\d/.test(String(list.json?.items?.find((i: { quoteId: string }) => i.quoteId === first.id)?.bookedDay)), detail.json?.calendar)
  // the way out still works for a business whose calendar is open
  const other = await quoteFor(shopA, 'Ines Calloway')
  const arranged = await accept(other, { ...DETAILS, timing: 'flexible' })
  check('the way out ("I\'ll arrange a time") accepts with today\'s choices and books nothing', arranged.status === 200 && !('booking' in arranged.json) && (await bookingsOf(a.tenantId, `&quote_id=eq.${other.id}`)).length === 0 && !('calendar' in (await view(other))), arranged.json)
}

// ---------------------------------------------------------------------------
section('G. Two customers, one window, at the same moment')
{
  const one = await quoteFor(shopA, 'Jonah Pike')
  const two = await quoteFor(shopA, 'Kira Vantongeren')
  const offered = allWindows(await times(one))
  check('the window the first customer booked is no longer offered to anyone', !offered.some((w) => w.start === String(new Date(String(firstBooking.window_start)).toISOString())), offered.length)
  const window = offered.find((w) => wallClock(Date.parse(w.start), NY).date > wallClock(Date.parse(String(firstBooking.window_start)), NY).date)!
  const before = (await bookingsOf(a.tenantId)).length
  const [x, y] = await Promise.all([accept(one, { ...DETAILS, window: { start: window.start, end: window.end } }), accept(two, { ...DETAILS, window: { start: window.start, end: window.end } })])
  const won = x.status === 200 ? { res: x, quote: one, other: y, loser: two } : { res: y, quote: two, other: x, loser: one }
  check('exactly one is accepted', [x.status, y.status].sort().join() === '200,409', [x.status, y.status])
  check('the other is told, clearly, and by its own code', won.other.json?.error?.code === 'TIME_TAKEN' && won.other.json.error.message === 'That time has just been taken. Please pick another.', won.other.json)
  check('exactly one booking was made', (await bookingsOf(a.tenantId)).length === before + 1 && (await bookingsOf(a.tenantId, `&quote_id=eq.${won.quote.id}`)).length === 1 && (await bookingsOf(a.tenantId, `&quote_id=eq.${won.loser.id}`)).length === 0)
  const lost = await quoteRow(won.loser.id)
  check('NOTHING of the other was accepted: its quote is as it was', lost.accepted_at === null && isSent(lost) && lost.acceptance_json === null, { status: lost.status, accepted_at: lost.accepted_at })
  const fresh = allWindows(await times(won.loser))
  check('and it is shown fresh times, without that one', fresh.length > 0 && !fresh.some((w) => w.start === window.start))
  const retry = await accept(won.loser, { ...DETAILS, window: { start: fresh[0]!.start, end: fresh[0]!.end } })
  check('it picks another and is accepted', retry.status === 200 && !!retry.json?.booking, retry.json)

  // ten at once, for good measure
  const crowd = await Promise.all(Array.from({ length: 6 }, (_, i) => quoteFor(shopA, `Crowd Customer ${'abcdef'[i]}`)))
  const target = allWindows(await times(crowd[0]!)).slice(-1)[0]!
  const answers = await Promise.all(crowd.map((q) => accept(q, { ...DETAILS, window: { start: target.start, end: target.end } })))
  check('six customers on one window: one booking, five told it was taken', answers.filter((r) => r.status === 200).length === 1 && answers.filter((r) => r.json?.error?.code === 'TIME_TAKEN').length === 5 && (await rows('bookings', `tenant_id=eq.${a.tenantId}&window_start=eq.${encodeURIComponent(target.start)}&status=eq.booked&select=id`)).length === 1, answers.map((r) => r.status))

  // THE DATABASE ITSELF: an overlapping booked row is refused whoever writes it
  const direct = await http('POST', `${cfg.supabaseUrl}/rest/v1/bookings`, { headers: admin, body: { tenant_id: a.tenantId, kind: 'visit', source: 'assistant', window_start: window.start, window_end: window.end, busy_until: window.busyUntil } })
  check('the database refuses an overlapping booked row written straight into the table (the constraint, not our code)', direct.status >= 400 && direct.json?.code === '23P01' && String(direct.json.message).includes('bookings_no_overlap'), direct.json)
  const half = new Date(Date.parse(window.start) + 30 * 60_000).toISOString()
  const partial = await http('POST', `${cfg.supabaseUrl}/rest/v1/bookings`, { headers: admin, body: { tenant_id: a.tenantId, kind: 'block', source: 'business', window_start: half, window_end: window.busyUntil, busy_until: new Date(Date.parse(window.busyUntil) + 3_600_000).toISOString() } })
  check('a partial overlap too, and blocked time as well as a booking', partial.status >= 400 && partial.json?.code === '23P01', partial.json)
  const otherBusiness = await http('POST', `${cfg.supabaseUrl}/rest/v1/bookings`, { headers: { ...admin, Prefer: 'return=representation' }, body: { tenant_id: b.tenantId, kind: 'visit', source: 'assistant', window_start: window.start, window_end: window.end, busy_until: window.busyUntil, contact_name: 'A caller', contact_phone: '(555) 201-9999' } })
  check('the same time for ANOTHER business is fine, and a visit booked by the assistant with no quote can be stored (T-214)', otherBusiness.status === 201 && otherBusiness.json?.[0]?.quote_id === null && otherBusiness.json[0].source === 'assistant', otherBusiness.json)
  const callBack = await http('POST', `${cfg.supabaseUrl}/rest/v1/bookings`, { headers: { ...admin, Prefer: 'return=representation' }, body: { tenant_id: b.tenantId, kind: 'call_back', source: 'assistant', status: 'cancelled', cancelled_by: 'customer', cancelled_at: new Date().toISOString(), window_start: window.start, window_end: window.end, busy_until: window.busyUntil } })
  check('a cancelled row never blocks: a call-back at the same time, cancelled, is stored beside it', callBack.status === 201, callBack.json)
  const foreign = await http('POST', `${cfg.supabaseUrl}/rest/v1/bookings`, { headers: admin, body: { tenant_id: b.tenantId, quote_id: first.id, kind: 'job', source: 'estimate', window_start: '2031-01-06T13:00:00Z', window_end: '2031-01-06T15:00:00Z', busy_until: '2031-01-06T15:00:00Z' } })
  check('a booking can never point at another business\'s quote', foreign.status >= 400, foreign.status)
  await http('DELETE', `${cfg.supabaseUrl}/rest/v1/bookings?tenant_id=eq.${b.tenantId}`, { headers: admin })
}

// ---------------------------------------------------------------------------
section('H. A calendar that fails: the yes is never lost')
{
  const q = await quoteFor(shopA, 'Lior Fennimore')
  const window = allWindows(await times(q))[0]!
  const FAULT = '13 Calendar Fault Lane'
  let injected = false
  try {
    psql('ALTER TABLE bookings DROP CONSTRAINT IF EXISTS t213_calendar_fault;')
    psql(`ALTER TABLE bookings ADD CONSTRAINT t213_calendar_fault CHECK (address IS DISTINCT FROM '${FAULT}') NOT VALID;`)
    injected = true
  } catch (error) {
    check('(the fault could be put into the local database)', false, String(error).slice(0, 200))
  }
  if (injected) {
    mails.length = 0
    const res = await accept(q, { address: FAULT, phone: DETAILS.phone, window: { start: window.start, end: window.end } })
    psql('ALTER TABLE bookings DROP CONSTRAINT IF EXISTS t213_calendar_fault;')
    const row = await quoteRow(q.id)
    check('with the booking step failing in the database, the quote is still accepted', res.status === 200 && res.json?.status === 'accepted' && row.status === 'accepted' && !!row.accepted_at, res.json)
    check('without a time, and the page is told so', res.json?.timeNotBooked === true && !('booking' in res.json) && (await bookingsOf(a.tenantId, `&quote_id=eq.${q.id}`)).length === 0, res.json)
    check('what the customer typed is kept', (row.acceptance_json as { timing?: string; address?: string; phone?: string })?.timing === 'no_time' && (row.acceptance_json as { address: string }).address === FAULT && (row.acceptance_json as { phone: string }).phone === DETAILS.phone, row.acceptance_json)
    const mail = await waitFor(() => mailsTo(a.email)[0])
    check('the business is told the customer could not pick a time', !!mail && mail.HtmlBody.includes('Could not pick a time online. Please arrange one with them.') && mail.HtmlBody.includes('When suits them') && !mail.Attachments, mail?.Subject)
    await sleep(1000)
    check('the customer gets no "booked" email for a time that was not booked', mailsTo('lior.fennimore@example.com').length === 0)
    check('and the window is still free for the next customer', allWindows(await times(await quoteFor(shopA, 'Mara Ostrander'))).some((w) => w.start === window.start))
  }
}

// ---------------------------------------------------------------------------
section('I. The customer changes and cancels, up to the cut-off')
{
  const q = await quoteFor(shopA, 'Nico Aldermere')
  const offered = allWindows(await times(q))
  const window = offered[offered.length - 4]!
  h.expectOk('accept', await accept(q, { ...DETAILS, window: { start: window.start, end: window.end } }))
  const booking = (await bookingsOf(a.tenantId, `&quote_id=eq.${q.id}`))[0]!
  const moveTo = allWindows(await times(q, '&change=1'))
  check('the times to change to count the customer\'s own booking as free', moveTo.some((w) => w.start === window.start))
  const taken = await http('PATCH', `${app}/api/public/quotes/${q.id}/booking`, { body: { token: q.token, window: { start: String(new Date(String(firstBooking.window_start)).toISOString()), end: String(new Date(String(firstBooking.window_end)).toISOString()) } } })
  check('changing to a time someone else has changes nothing, and says so', taken.status === 409 && taken.json?.error?.code === 'TIME_TAKEN' && Date.parse(String((await bookingsOf(a.tenantId, `&quote_id=eq.${q.id}`))[0]!.window_start)) === Date.parse(window.start), taken.json)
  const target = moveTo.find((w) => w.start !== window.start && wallClock(Date.parse(w.start), NY).date !== wallClock(Date.parse(window.start), NY).date)!
  mails.length = 0
  pushes.length = 0
  const moved = await http('PATCH', `${app}/api/public/quotes/${q.id}/booking`, { body: { token: q.token, window: { start: target.start, end: target.end } } })
  const after = (await bookingsOf(a.tenantId, `&quote_id=eq.${q.id}`))[0]!
  check('the customer moves the booking: the same booking, a new time, its counter up by one', moved.status === 200 && after.id === booking.id && Date.parse(String(after.window_start)) === Date.parse(target.start) && after.change_count === 1 && moved.json?.booking?.window?.start === target.start, moved.json)
  const toBusiness = await waitFor(() => mailsTo(a.email, 'booking-moved-business')[0])
  check('the business gets an email: who, the new time, the old one', !!toBusiness && toBusiness.Subject.startsWith('Booking moved: Nico Aldermere, now ') && toBusiness.HtmlBody.includes('Nico Aldermere moved their booking') && toBusiness.HtmlBody.includes('It was '), toBusiness?.Subject)
  check('its invite updates the same calendar entry: the same id, counter 1', ics(toBusiness).includes(`UID:${booking.id}@`) && ics(toBusiness).includes('SEQUENCE:1\r\n') && ics(toBusiness).includes('METHOD:PUBLISH'))
  const push = await waitFor(() => pushes.find((p) => p.data?.quoteId === q.id))
  check('and a notification', !!push && push.body.startsWith('Nico Aldermere moved their booking to '), push?.body)
  const toCustomer = await waitFor(() => mailsTo('nico.aldermere@example.com', 'booking-moved')[0])
  check('the customer gets the new time with the updated invite', !!toCustomer && toCustomer.HtmlBody.includes('Your booking has a new time') && ics(toCustomer).includes('SEQUENCE:1\r\n'), toCustomer?.Subject)
  check('the old time is free again', allWindows(await times(await quoteFor(shopA, 'Odile Brannigan'))).some((w) => w.start === window.start))

  mails.length = 0
  pushes.length = 0
  const cancelled = await http('DELETE', `${app}/api/public/quotes/${q.id}/booking`, { body: { token: q.token } })
  const gone = (await rows('bookings', `id=eq.${booking.id}&select=*`))[0]!
  check('the customer cancels: the booking is cancelled, by the customer, with the time', cancelled.status === 200 && gone.status === 'cancelled' && gone.cancelled_by === 'customer' && !!gone.cancelled_at && gone.change_count === 2, gone)
  check('the quote stays accepted', (await quoteRow(q.id)).status === 'accepted')
  const cancelMail = await waitFor(() => mailsTo(a.email, 'booking-cancelled-business')[0])
  check('the business gets an email and a notification, and an invite that removes the entry', !!cancelMail && cancelMail.HtmlBody.includes('Nico Aldermere cancelled their booking') && ics(cancelMail).includes('METHOD:CANCEL\r\n') && ics(cancelMail).includes('STATUS:CANCELLED\r\n') && ics(cancelMail).includes('SEQUENCE:2\r\n') && !!(await waitFor(() => pushes.find((p) => p.body.startsWith('Nico Aldermere cancelled their booking')))), cancelMail?.Subject)
  check('the customer is told it is cancelled', !!(await waitFor(() => mailsTo('nico.aldermere@example.com', 'booking-cancelled')[0])))
  check('the page shows no booked time now, and the time is free again', !('calendar' in (await view(q))) && allWindows(await times(await quoteFor(shopA, 'Pax Winterbourne'))).some((w) => w.start === target.start))
  const noMore = await http('DELETE', `${app}/api/public/quotes/${q.id}/booking`, { body: { token: q.token } })
  check('there is nothing left to cancel', noMore.status === 404)

  // past the cut-off (24 hours before): the page says to contact the business
  const late = await quoteFor(shopA, 'Quinn Harrowgate')
  const lateWindow = allWindows(await times(late)).slice(-6)[0]!
  h.expectOk('accept', await accept(late, { ...DETAILS, window: { start: lateWindow.start, end: lateWindow.end } }))
  const soon = new Date(Date.now() + 5 * 3_600_000)
  await patch('bookings', `quote_id=eq.${late.id}`, { window_start: soon.toISOString(), window_end: new Date(soon.getTime() + 2 * 3_600_000).toISOString(), busy_until: new Date(soon.getTime() + 2 * 3_600_000).toISOString() })
  const page = await view(late)
  check('past the cut-off the page shows the time and offers no change', (page.calendar as { booking: { canChange: boolean } }).booking.canChange === false, page.calendar)
  const tooLate = await Promise.all([
    http('PATCH', `${app}/api/public/quotes/${late.id}/booking`, { body: { token: late.token, window: { start: lateWindow.start, end: lateWindow.end } } }),
    http('DELETE', `${app}/api/public/quotes/${late.id}/booking`, { body: { token: late.token } }),
    times(late, '&change=1'),
  ])
  check('changing and cancelling are refused, and the customer is told to contact the business by name', tooLate[0]!.status === 409 && tooLate[0]!.json?.error?.code === 'TOO_LATE' && String(tooLate[0]!.json.error.message).includes(a.name) && tooLate[1]!.status === 409 && tooLate[2]!.status === 404 && (await rows('bookings', `quote_id=eq.${late.id}&select=status`))[0]?.status === 'booked', tooLate.map((r) => r.status))
  await http('DELETE', `${cfg.supabaseUrl}/rest/v1/bookings?quote_id=eq.${late.id}`, { headers: admin })
}

// ---------------------------------------------------------------------------
section('J. The business blocks time, moves and cancels')
{
  const q = await quoteFor(shopA, 'Rhea Castellane')
  const [{ date: lastDay }, { date: hoursDay }] = untouchedDays(await times(q)) as [{ date: string }, { date: string }]
  const block = await http('POST', `${app}/api/calendar/bookings`, { headers: a.cookie, body: { date: lastDay, wholeDay: true, note: 'Supplier visit' } })
  const blocked = (await rows('bookings', `tenant_id=eq.${a.tenantId}&kind=eq.block&select=*`))[0] ?? {}
  check('"Block time", a whole day: stored as blocked time from midnight to midnight in the business\'s zone', block.status === 200 && blocked.source === 'business' && Date.parse(String(blocked.window_start)) === zonedToUtc(lastDay, 0, NY) && Date.parse(String(blocked.busy_until)) === zonedToUtc(addDays(lastDay, 1), 0, NY) && blocked.note === 'Supplier visit', blocked)
  check('customers are offered nothing on it', !allWindows(await times(q)).some((w) => wallClock(Date.parse(w.start), NY).date === lastDay))
  const bookedDay = wallClock(Date.parse(String(firstBooking.window_start)), NY).date
  const over = await http('POST', `${app}/api/calendar/bookings`, { headers: a.cookie, body: { date: bookedDay, wholeDay: true } })
  check('time with a booking in it cannot be blocked: it says to move or cancel first', over.status === 409 && over.json?.error?.code === 'TIME_TAKEN', over.json)
  const hours = await http('POST', `${app}/api/calendar/bookings`, { headers: a.cookie, body: { date: hoursDay, wholeDay: false, start: '12:00', end: '13:00', note: 'Lunch' } })
  check('a date and hours can be blocked too, and the windows either side stay', hours.status === 200 && allWindows(await times(q)).filter((w) => wallClock(Date.parse(w.start), NY).date === hoursDay).map((w) => wallClock(Date.parse(w.start), NY).minutes / 60).join() === '8,10,13,15', hours.json)

  const agenda = await http('GET', `${app}/api/calendar/bookings`, { headers: a.cookie })
  const items = (agenda.json?.bookings ?? []) as Array<Record<string, unknown>>
  const mine = items.find((i) => i.id === firstBooking.id)
  check('Bookings lists what is coming up, soonest first, with the customer, service, window, time needed and address', agenda.status === 200 && items.length >= 4 && items.every((i, n) => n === 0 || String(items[n - 1]!.start) <= String(i.start)) && mine?.customerName === 'Hana Brightwell' && mine.serviceName === 'Exterior wall painting' && mine.timeNeeded === '2 hours' && mine.address === DETAILS.address && mine.quoteId === first.id && /am|pm/.test(String(mine.window)), mine)
  check('blocked time is on it too, said as "All day"', items.some((i) => i.kind === 'block' && i.window === 'All day' && i.note === 'Supplier visit'))

  const moveTimes = await http('GET', `${app}/api/calendar/bookings/${firstBooking.id}/times`, { headers: a.cookie })
  const today = wallClock(Date.now(), NY).date
  check('the business can move a booking further ahead than its customers can book', moveTimes.status === 200 && moveTimes.json.to === addDays(today, 26 * 7), moveTimes.json?.to)
  const target = allWindows(moveTimes).find((w) => wallClock(Date.parse(w.start), NY).date > addDays(today, 30))!
  mails.length = 0
  const moved = await http('PATCH', `${app}/api/calendar/bookings/${firstBooking.id}`, { headers: a.cookie, body: { action: 'move', window: { start: target.start, end: target.end } } })
  const row = (await rows('bookings', `id=eq.${firstBooking.id}&select=*`))[0]!
  check('the business moves a booking', moved.status === 200 && Date.parse(String(row.window_start)) === Date.parse(target.start) && row.change_count === 1, moved.json)
  const movedMail = await waitFor(() => mailsTo('hana.brightwell@example.com', 'booking-moved')[0])
  check('the customer gets an email saying the business moved it, with the updated invite', !!movedMail && movedMail.HtmlBody.includes(`${a.name} has moved your booking`) && ics(movedMail).includes(`UID:${firstBooking.id}@`) && ics(movedMail).includes('SEQUENCE:1\r\n'), movedMail?.Subject)
  check('its link is a new one that opens the quote (the first link keeps working)', /\/q\/[^?]+\?token=[A-Za-z0-9_-]{20,}/.test(movedMail?.HtmlBody ?? '') && !('error' in (await view(first))))
  mails.length = 0
  const cancelled = await http('PATCH', `${app}/api/calendar/bookings/${firstBooking.id}`, { headers: a.cookie, body: { action: 'cancel' } })
  const cancelMail = await waitFor(() => mailsTo('hana.brightwell@example.com', 'booking-cancelled')[0])
  check('the business cancels: the customer gets the cancelling invite, and the quote stays accepted', cancelled.status === 200 && !!cancelMail && cancelMail.HtmlBody.includes('has cancelled this time') && ics(cancelMail).includes('METHOD:CANCEL\r\n') && (await quoteRow(first.id)).status === 'accepted', cancelMail?.Subject)
  const removed = await http('PATCH', `${app}/api/calendar/bookings/${blocked.id}`, { headers: a.cookie, body: { action: 'cancel' } })
  await sleep(800)
  check('removing blocked time frees it, and emails no one', removed.status === 200 && allWindows(await times(q)).some((w) => wallClock(Date.parse(w.start), NY).date === lastDay) && mails.filter((m) => m.Tag?.startsWith('booking')).length === 1)
  const home = await http('GET', `${app}/app`, { headers: a.cookie })
  check('Home shows "Next up" once there is a booking, and "Set your availability" is not a step left to do', home.status === 200 && String(home.text).includes('data-testid="next-up"'), home.status)
  const homeClosed = await http('GET', `${app}/app`, { headers: closed.cookie })
  check('(a business the calendar is closed for has neither on Home)', !String(homeClosed.text).includes('next-up') && !String(homeClosed.text).includes('Set your availability'))
}

// ---------------------------------------------------------------------------
section('K. The reminder: once')
{
  const cron = () => http('GET', `${app}/api/cron/lifecycle`, { headers: { Authorization: `Bearer ${process.env.CRON_SECRET || 'local-cron-t153'}` } })
  const q = await quoteFor(shopA, 'Soren Appleyard')
  const window = allWindows(await times(q)).slice(-8)[0]!
  h.expectOk('accept', await accept(q, { ...DETAILS, window: { start: window.start, end: window.end } }))
  const far = await quoteFor(shopA, 'Tamsin Greaves')
  const farWindow = allWindows(await times(far)).slice(-10)[0]!
  h.expectOk('accept', await accept(far, { ...DETAILS, window: { start: farWindow.start, end: farWindow.end } }))
  // tomorrow, by hand: 20 hours from now
  const soon = new Date(Date.now() + 20 * 3_600_000)
  await patch('bookings', `quote_id=eq.${q.id}`, { window_start: soon.toISOString(), window_end: new Date(soon.getTime() + 7_200_000).toISOString(), busy_until: new Date(soon.getTime() + 7_200_000).toISOString() })
  // T-216: this section counts the reminders of ITS two bookings. A booking an earlier section made at the first
  // free time is itself inside the 36 hours whenever tomorrow is a working day (every run before 29 Nov 2026 was on
  // a Saturday, when it was not), and the daily job would rightly remind it too. Those are set aside first.
  const within = new Date(Date.now() + 36 * 3_600_000).toISOString()
  await patch('bookings', `tenant_id=in.(${a.tenantId},${b.tenantId})&quote_id=not.in.(${q.id},${far.id})&reminder_sent_at=is.null&window_start=lte.${within}`, { reminder_sent_at: new Date().toISOString() })
  mails.length = 0
  const run = await cron()
  const reminder = await waitFor(() => mailsTo('soren.appleyard@example.com', 'booking-reminder')[0])
  check('a booking that starts within 36 hours is reminded: one email to the customer, with the time', run.status === 200 && run.json?.bookingReminders?.sent === 1 && !!reminder && reminder.Subject.startsWith(`Reminder: ${a.name}, `) && reminder.HtmlBody.includes('is coming soon') && !reminder.Attachments, run.json?.bookingReminders)
  check('one further ahead is not', mailsTo('tamsin.greaves@example.com', 'booking-reminder').length === 0 && (await rows('bookings', `quote_id=eq.${far.id}&select=reminder_sent_at`))[0]?.reminder_sent_at === null)
  const again = await cron()
  await sleep(1500)
  check('NEVER twice: the daily job run again sends nothing', again.json?.bookingReminders?.sent === 0 && mailsTo('soren.appleyard@example.com', 'booking-reminder').length === 1, again.json?.bookingReminders)
  const twoAtOnce = await Promise.all([cron(), cron()])
  check('nor do two runs at the same moment', twoAtOnce.every((r) => r.json?.bookingReminders?.sent === 0) && mailsTo('soren.appleyard@example.com', 'booking-reminder').length === 1)
  // reminders switched off: nothing, and the booking is left unmarked for when they are back on
  await saveAvailability(a, { ...AHEAD, remindCustomers: false })
  await patch('bookings', `quote_id=eq.${far.id}`, { window_start: new Date(soon.getTime() + 3 * 3_600_000).toISOString(), window_end: new Date(soon.getTime() + 5 * 3_600_000).toISOString(), busy_until: new Date(soon.getTime() + 5 * 3_600_000).toISOString() })
  const off = await cron()
  await sleep(1000)
  check('with "Remind customers the day before" off, none is sent', off.json?.bookingReminders?.sent === 0 && mailsTo('tamsin.greaves@example.com', 'booking-reminder').length === 0 && (await rows('bookings', `quote_id=eq.${far.id}&select=reminder_sent_at`))[0]?.reminder_sent_at === null, off.json?.bookingReminders)
  await saveAvailability(a, AHEAD)
  await http('DELETE', `${cfg.supabaseUrl}/rest/v1/bookings?quote_id=in.(${q.id},${far.id})`, { headers: admin })
}

// ---------------------------------------------------------------------------
section('L. One business never reads another\'s bookings, free times or feed')
const mineA = await quoteFor(shopA, 'Ulla Verhoeven')
{
  // a window on a day nothing is booked on, so it is on the other business's grid too
  const windowA = untouchedDay(await times(mineA)).windows[1]!
  h.expectOk('accept', await accept(mineA, { ...DETAILS, address: '77 Private Mews, Aldbury', window: { start: windowA.start, end: windowA.end } }))
  const bookingA = (await bookingsOf(a.tenantId, `&quote_id=eq.${mineA.id}`))[0]!
  const qB = await quoteFor(shopB, 'Viggo Ashdown')

  const listB = await http('GET', `${app}/api/calendar/bookings`, { headers: b.cookie })
  check("another business's Bookings shows none of them", listB.status === 200 && listB.json.bookings.length === 0 && !JSON.stringify(listB.json).includes('Verhoeven'), listB.json?.bookings?.length)
  const pokes = await Promise.all([
    http('PATCH', `${app}/api/calendar/bookings/${bookingA.id}`, { headers: b.cookie, body: { action: 'cancel' } }),
    http('PATCH', `${app}/api/calendar/bookings/${bookingA.id}`, { headers: b.cookie, body: { action: 'move', window: { start: windowA.start, end: windowA.end } } }),
    http('GET', `${app}/api/calendar/bookings/${bookingA.id}/times`, { headers: b.cookie }),
    http('GET', `${app}/api/quotes/${mineA.id}`, { headers: b.cookie }),
  ])
  check("it cannot cancel, move, or read the times of the other's booking by its id: 404 each", pokes.every((r) => r.status === 404) && (await rows('bookings', `id=eq.${bookingA.id}&select=status`))[0]?.status === 'booked', pokes.map((r) => r.status))

  // free times: B's customers see B's calendar, in which A's booking does not exist
  const timesB = await times(qB)
  check("the other business's free times do not know of it: that same window is free there", allWindows(timesB).some((w) => w.start === windowA.start) && !allWindows(await times(await quoteFor(shopA, 'Wren Halloran'))).some((w) => w.start === windowA.start))
  check('and name no customer, address or booking of anyone', !/Verhoeven|Private Mews|bkg_|qte_/.test(JSON.stringify(timesB.json)))
  const crossed = await http('GET', `${app}/api/public/quotes/${mineA.id}/times?token=${qB.token}&change=1`)
  const crossedInvite = await http('GET', `${app}/api/public/quotes/${mineA.id}/booking/invite?token=${qB.token}`)
  const crossedCancel = await http('DELETE', `${app}/api/public/quotes/${mineA.id}/booking`, { body: { token: qB.token } })
  check("one customer's link opens nothing of another quote's booking", crossed.status === 404 && crossedInvite.status === 404 && crossedCancel.status === 404 && (await rows('bookings', `id=eq.${bookingA.id}&select=status`))[0]?.status === 'booked', [crossed.status, crossedInvite.status, crossedCancel.status])

  // the database's own rule, asked as each business with its own sign-in and no server of ours between
  const asUser = (biz: Biz, table: string, query: string) => http('GET', `${cfg.supabaseUrl}/rest/v1/${table}?${query}`, { headers: { apikey: cfg.anonKey, Authorization: `Bearer ${biz.accessToken}` } })
  const [ownBookings, othersBookings, othersSettings, ownSettings] = await Promise.all([asUser(a, 'bookings', 'select=id,tenant_id'), asUser(b, 'bookings', `tenant_id=eq.${a.tenantId}&select=id`), asUser(b, 'calendar_settings', 'select=tenant_id'), asUser(a, 'calendar_settings', 'select=tenant_id')])
  check('asked straight of the database: a business reads its own bookings and settings', ownBookings.status === 200 && ownBookings.json.length > 0 && ownBookings.json.every((r: { tenant_id: string }) => r.tenant_id === a.tenantId) && ownSettings.json.length === 1)
  check("and never another's", othersBookings.status === 200 && othersBookings.json.length === 0 && othersSettings.json.every((r: { tenant_id: string }) => r.tenant_id === b.tenantId), { bookings: othersBookings.json, settings: othersSettings.json })
  const writeOther = await http('POST', `${cfg.supabaseUrl}/rest/v1/bookings`, { headers: { apikey: cfg.anonKey, Authorization: `Bearer ${b.accessToken}` }, body: { tenant_id: a.tenantId, kind: 'block', source: 'business', window_start: '2032-01-05T13:00:00Z', window_end: '2032-01-05T15:00:00Z', busy_until: '2032-01-05T15:00:00Z' } })
  const changeOther = await http('PATCH', `${cfg.supabaseUrl}/rest/v1/bookings?id=eq.${bookingA.id}`, { headers: { apikey: cfg.anonKey, Authorization: `Bearer ${b.accessToken}`, Prefer: 'return=representation' }, body: { status: 'cancelled' } })
  check("nor writes into another's calendar", writeOther.status >= 400 && (changeOther.json?.length ?? 0) === 0 && (await rows('bookings', `id=eq.${bookingA.id}&select=status`))[0]?.status === 'booked', [writeOther.status, changeOther.status])
  const anonymous = await Promise.all(['bookings', 'calendar_settings'].map((t) => http('GET', `${cfg.supabaseUrl}/rest/v1/${t}?select=*`, { headers: { apikey: cfg.anonKey } })))
  check('someone not signed in reads neither table', anonymous.every((r) => r.status >= 400 || (Array.isArray(r.json) && r.json.length === 0)), anonymous.map((r) => r.status))
  const rpc = await http('POST', `${cfg.supabaseUrl}/rest/v1/rpc/calendar_cancel`, { headers: { apikey: cfg.anonKey, Authorization: `Bearer ${b.accessToken}` }, body: { p_tenant_id: a.tenantId, p_booking_id: bookingA.id, p_by: 'business' } })
  check('and the booking functions are our servers\' alone', rpc.status >= 400 && (await rows('bookings', `id=eq.${bookingA.id}&select=status`))[0]?.status === 'booked', rpc.status)

  // the feed
  const feedA = await http('POST', `${app}/api/calendar/feed`, { headers: a.cookie })
  const feedB = await http('POST', `${app}/api/calendar/feed`, { headers: b.cookie })
  const stored = (await rows('calendar_settings', `tenant_id=eq.${a.tenantId}&select=feed_secret_hash`))[0]?.feed_secret_hash as string
  const secretA = String(feedA.json?.address).split('/').pop()!.replace('.ics', '')
  check('each business gets a private address ending .ics; only the hash of its secret is kept', /\/api\/public\/calendar\/[A-Za-z0-9_-]{43}\.ics$/.test(String(feedA.json?.address)) && /^[0-9a-f]{64}$/.test(stored) && !stored.includes(secretA) && feedA.json.address !== feedB.json.address, feedA.json)
  const readA = await http('GET', String(feedA.json.address))
  const readB = await http('GET', String(feedB.json.address))
  check("a business's feed lists its own booked time, with the customer and the address", readA.status === 200 && String(readA.text).startsWith('BEGIN:VCALENDAR') && String(readA.text).includes(`UID:${bookingA.id}@`) && String(readA.text).includes('SUMMARY:Ulla Verhoeven: Exterior wall painting') && String(readA.text).includes('77 Private Mews'), String(readA.text).slice(0, 200))
  check("and another's feed has none of it", readB.status === 200 && !/Verhoeven|Private Mews|bkg_/.test(String(readB.text)) && !String(readB.text).includes(bookingA.id as string))
  const wrong = await Promise.all([`${app}/api/public/calendar/${'x'.repeat(43)}.ics`, `${app}/api/public/calendar/short.ics`, `${app}/api/public/calendar/${stored}.ics`].map((u) => http('GET', u)))
  check('a wrong address, and the stored hash itself, open nothing', wrong.every((r) => r.status === 404), wrong.map((r) => r.status))
  const renewed = await http('POST', `${app}/api/calendar/feed`, { headers: a.cookie })
  check('"Make a new address": the new one works and the old one stops at once', renewed.json?.address !== feedA.json.address && (await http('GET', String(renewed.json.address))).status === 200 && (await http('GET', String(feedA.json.address))).status === 404)
  const shown = await http('GET', `${app}/api/calendar/availability`, { headers: a.cookie })
  check('the address is never shown again: Availability says only that one exists', shown.json?.feed?.made === true && !JSON.stringify(shown.json).includes('/api/public/calendar/'), shown.json?.feed)
}

// ---------------------------------------------------------------------------
section('M. In a browser, at 390 and 1280 px')
{
  const { browserDeps } = await import('./browser.mjs')
  const browser = await browserDeps().chromium.launch()
  const cookiesOf = (biz: { cookie: { Cookie: string } }) => biz.cookie.Cookie.split('; ').map((pair) => ({ name: pair.slice(0, pair.indexOf('=')), value: pair.slice(pair.indexOf('=') + 1), url: app }))
  try {
    for (const width of [390, 1280]) {
      const q = await quoteFor(shopA, width === 390 ? 'Xanthe Morrow' : 'Yusuf Calder')
      const ctx = await browser.newContext({ viewport: { width, height: 900 }, timezoneId: 'Europe/Paris', locale: 'en-US' })
      const p = await ctx.newPage()
      const dialogs: string[] = []
      p.on('dialog', (d) => {
        dialogs.push(d.message())
        void d.dismiss()
      })
      // what the business's calendar offers this quote right now, said as the page should say it
      const offered = (await times(q)).json as { days: Array<{ date: string; windows: Window[] }> }
      const soonest = offered.days.flatMap((d) => d.windows).slice(0, 3)
      const said = (w: Window) => `${dayLabel(wallClock(Date.parse(w.start), NY).date, 'en-US')}, arriving ${windowLabel(w, NY)}, about 2 hours`
      const clear = offered.days.filter((d) => d.windows.length === 4 && wallClock(Date.parse(d.windows[0]!.start), NY).minutes === 480)[3]!
      await p.goto(`${app}/q/${q.id}?token=${q.token}`, { waitUntil: 'networkidle' })
      await p.getByRole('button', { name: /^Accept/ }).click()
      const picker = p.locator('[data-testid=time-picker]')
      await picker.waitFor({ timeout: 30_000 })
      check(`${width}: Accept opens the next step with the time picker in place of "When suits you?"`, (await p.locator('[data-testid=soonest-time]').count()) === 3 && (await p.getByText('When suits you?').count()) === 0)
      const heights = await p.locator('[data-testid=soonest-time]').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height))
      check(`${width}: the three soonest are large choices (48 px or more)`, heights.every((x) => x >= 48), heights)
      const firstChoice = (await p.locator('[data-testid=soonest-time]').first().innerText()).replace(/\s+/g, ' ')
      check(`${width}: times are in the business's zone, named once, whatever the customer's own zone`, (await p.locator('[data-testid=time-zone-note]').innerText()) === 'Times are in Eastern Time.' && firstChoice === `${dayLabel(wallClock(Date.parse(soonest[0]!.start), NY).date, 'en-US')} ${windowLabel(soonest[0]!, NY)}` && (await p.getByText('Eastern Time').count()) === 1, firstChoice)
      const wayOut = p.locator('[data-testid=arrange-instead]')
      const wayOutStyle = await wayOut.evaluate((el) => getComputedStyle(el).color)
      check(`${width}: the way out is there before anything is picked, named for the business, and is not drawn as an error`, (await wayOut.innerText()) === `None of these suit me, I'll arrange a time with ${a.name}` && (await wayOut.isVisible()) && !/162, 61, 47/.test(wayOutStyle), wayOutStyle)
      // keyboard: the first choice with Space, then on to the next with an arrow
      await p.locator('[data-testid=soonest-time] input').first().focus()
      await p.keyboard.press('Space')
      const line1 = await p.locator('[data-testid=picked-line]').innerText()
      check(`${width}: picking with the keyboard says what was picked: day, arrival window, about how long`, line1 === said(soonest[0]!) && /^\w+, \w+ \d+, arriving .+ (am|pm), about 2 hours$/.test(line1), line1)
      check(`${width}: and a screen reader is told (the line is a live region)`, (await p.locator('[data-testid=picked-line]').getAttribute('aria-live')) === 'polite')
      await p.locator('[data-testid=more-dates]').click()
      await p.locator('[data-testid=more-dates-panel]').waitFor()
      // a phone shows the free days as large buttons; from 640 px a month calendar marks them
      const freeDays = p.locator(width < 640 ? '[data-testid=free-day-chip]' : '[data-testid=free-day]')
      const dayBoxes = await freeDays.evaluateAll((els) => els.map((el) => el.getBoundingClientRect()).map((r) => [r.width, r.height]))
      check(`${width}: "More dates" marks the free days, each a button of 44 px or more with its own words`, dayBoxes.length === offered.days.length && dayBoxes.every(([w, hgt]) => w! >= 44 && hgt! >= 44) && (await p.locator(`[data-date="${clear.date}"]:visible`).getAttribute('aria-label')) === `${dayLabel(clear.date, 'en-US')}, 4 times free`, dayBoxes.slice(0, 2))
      check(`${width}: ${width < 640 ? 'the month calendar is not drawn on a phone' : 'days that are not free are drawn but cannot be pressed'}`, width < 640 ? (await p.locator('[data-testid=free-day]:visible').count()) === 0 : (await p.locator('[data-testid=free-day-chip]:visible').count()) === 0 && (await p.locator('[data-testid=more-dates-panel] span.figure[aria-hidden=true]').count()) > 5)
      await p.locator(`[data-date="${clear.date}"]:visible`).click()
      const dayName = await p.locator('[data-testid=shown-day]').innerText()
      await p.locator('[data-testid=day-time]').nth(2).click()
      const line2 = await p.locator('[data-testid=picked-line]').innerText()
      check(`${width}: a day's windows are under it; picking one changes the line to that day`, dayName === dayLabel(clear.date, 'en-US') && line2 === said(clear.windows[2]!) && /arriving 12 to 2 pm, about 2 hours$/.test(line2), { dayName, line2 })
      check(`${width}: nothing scrolls sideways`, await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      await p.waitForTimeout(500)
      await p.screenshot({ path: path.join(outDir, `picker-${width}.png`), fullPage: true })

      // the way out shows today's choices and note, and leads back
      await wayOut.click()
      check(`${width}: the way out shows today's timing choices and note`, (await p.getByText('When suits you?').count()) === 1 && (await p.locator('input[name=timing]').count()) === 3 && (await p.locator('#timing-note').count()) === 1 && (await picker.count()) === 0)
      await p.locator('[data-testid=pick-instead]').click()
      await picker.waitFor()
      await p.locator('[data-testid=soonest-time] input').nth(1).check()
      const line3 = await p.locator('[data-testid=picked-line]').innerText()
      await p.locator('#job-address').fill('9 Orchard Row, Springfield')
      await p.locator('#accept-phone').fill('(555) 201-3434')
      await p.getByRole('button', { name: 'Confirm and accept' }).click()
      const bookedBox = p.locator('[data-testid=booked-time]')
      await bookedBox.waitFor({ timeout: 30_000 })
      check(`${width}: accepted, "You agree a time" is the booked time itself`, (await p.locator('[data-testid=booked-line]').getAttribute('data-line')) === line3 && line3.startsWith((await p.locator('[data-testid=booked-line]').innerText()).split('\n')[0]!) && (await p.getByText('You agree a time').count()) === 0 && (await p.getByText('Your time is booked').count()) === 1, line3)
      const actions = await bookedBox.locator('a, button').allInnerTexts()
      check(`${width}: with "Add to my calendar", "Change time" and "Cancel this time"`, actions.join('|') === 'Add to my calendar|Change time|Cancel this time' && ((await p.locator('[data-testid=add-to-calendar]').getAttribute('href')) ?? '').includes('/booking/invite?token='), actions)
      check(`${width}: nothing scrolls sideways on the accepted page`, await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      await p.locator('[data-testid=accepted]').scrollIntoViewIfNeeded()
      await p.waitForTimeout(500)
      await p.screenshot({ path: path.join(outDir, `accepted-${width}.png`), fullPage: true })

      // change, then cancel, in the page
      await p.locator('[data-testid=change-time]').click()
      await picker.waitFor({ timeout: 30_000 })
      await p.locator('[data-testid=soonest-time] input').nth(2).check()
      const line4 = await p.locator('[data-testid=picked-line]').innerText()
      await p.locator('[data-testid=save-new-time]').click()
      await p.locator('[data-testid=booked-note]').waitFor({ timeout: 30_000 })
      check(`${width}: "Change time" picks a new window and the page shows it`, (await p.locator('[data-testid=booked-line]').getAttribute('data-line')) === line4 && line4 !== line3 && (await p.locator('[data-testid=booked-note]').innerText()) === 'Your time is changed.', line4)
      await p.reload({ waitUntil: 'networkidle' })
      check(`${width}: it is still there after a reload`, (await p.locator('[data-testid=booked-line]').getAttribute('data-line')) === line4)
      await p.locator('[data-testid=cancel-time]').click()
      await p.locator('[data-testid=confirm-cancel-time]').click()
      await bookedBox.waitFor({ state: 'detached', timeout: 30_000 })
      check(`${width}: "Cancel this time" asks in the page, then shows today's wording with what happens now`, (await p.getByText('You agree a time').count()) === 1 && (await p.getByText(`Your time is cancelled. ${a.name} will arrange another with you.`).count()) === 1 && (await quoteRow(q.id)).status === 'accepted')
      check(`${width}: no alert() anywhere on the way`, dialogs.length === 0, dialogs)
      await ctx.close()

      // a time taken while the page was open: fresh times and the sentence
      const racer = await quoteFor(shopA, width === 390 ? 'Zadie Northcott' : 'Abel Thackeray')
      const ctx2 = await browser.newContext({ viewport: { width, height: 900 } })
      const p2 = await ctx2.newPage()
      await p2.goto(`${app}/q/${racer.id}?token=${racer.token}`, { waitUntil: 'networkidle' })
      await p2.getByRole('button', { name: /^Accept/ }).click()
      await p2.locator('[data-testid=time-picker]').waitFor({ timeout: 30_000 })
      await p2.locator('[data-testid=soonest-time] input').first().check()
      const wanted = allWindows(await times(racer))[0]!
      const thief = await quoteFor(shopA, width === 390 ? 'Bram Oyelaran' : 'Cleo Ravenscroft')
      h.expectOk('thief', await accept(thief, { ...DETAILS, window: { start: wanted.start, end: wanted.end } }))
      await p2.locator('#job-address').fill('3 Mill Lane, Springfield')
      await p2.locator('#accept-phone').fill('(555) 201-3434')
      await p2.getByRole('button', { name: 'Confirm and accept' }).click()
      await p2.locator('[data-testid=time-taken]').waitFor({ timeout: 30_000 })
      await p2.locator('[data-testid=soonest-time]').first().waitFor({ timeout: 30_000 })
      const firstNow = (await p2.locator('[data-testid=soonest-time]').first().innerText()).replace(/\s+/g, ' ')
      const takenChoice = `${dayLabel(wallClock(Date.parse(wanted.start), NY).date, 'en-US')} ${windowLabel(wanted, NY)}`
      check(`${width}: a time taken a moment ago: "That time has just been taken. Please pick another.", fresh times, nothing accepted`, (await p2.locator('[data-testid=time-taken]').innerText()) === 'That time has just been taken. Please pick another.' && firstNow !== takenChoice && (await quoteRow(racer.id)).accepted_at === null && (await p2.locator('#job-address').inputValue()) === '3 Mill Lane, Springfield', { firstNow, takenChoice })
      await p2.screenshot({ path: path.join(outDir, `taken-${width}.png`), fullPage: true })
      await ctx2.close()

      // the portal
      const ctx3 = await browser.newContext({ viewport: { width, height: 900 } })
      await ctx3.addCookies(cookiesOf(a))
      const p3 = await ctx3.newPage()
      await p3.goto(`${app}/app/calendar`, { waitUntil: 'networkidle' })
      await p3.locator('[data-testid=bookings-agenda]').waitFor({ timeout: 30_000 })
      const daysShown = await p3.locator('[data-testid=agenda-day]').count()
      const firstItem = (await p3.locator('[data-testid=agenda-item]').first().innerText()).replace(/\s+/g, ' ')
      check(`${width}: Calendar, Bookings: an agenda grouped by day, each line the window, time needed, customer, service and address`, daysShown >= 2 && /(am|pm) 2 hours .+ Exterior wall painting .+ Move Cancel$/.test(firstItem), firstItem)
      if (width === 1280) check('1280: the menu has Calendar, in Work, before Analytics', (await p3.locator('[data-section=work] a').allInnerTexts()).map((t) => t.trim().split('\n')[0]).join('|') === 'Home|Quotes|Unfinished requests|Calendar|Analytics')
      check(`${width}: nothing scrolls sideways`, await p3.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      await p3.screenshot({ path: path.join(outDir, `bookings-${width}.png`), fullPage: true })
      await p3.locator('[data-testid=move-booking]').first().click()
      await p3.locator('[data-testid=booking-move] [data-testid=time-picker]').waitFor({ timeout: 30_000 })
      check(`${width}: "Move" opens the same picker in place`, (await p3.locator('[data-testid=booking-move] [data-testid=soonest-time]').count()) === 3)
      await p3.screenshot({ path: path.join(outDir, `move-${width}.png`), fullPage: true })
      await p3.goto(`${app}/app/calendar/availability`, { waitUntil: 'networkidle' })
      await p3.locator('[data-testid=availability-form]').waitFor({ timeout: 30_000 })
      check(`${width}: Availability is one screen: seven days, Monday first, with their hours`, (await p3.locator('[data-testid=weekday]').count()) === 7 && (await p3.locator('[data-testid=weekday]').first().getAttribute('data-day')) === 'Monday' && (await p3.locator('[data-testid=weekday] input[type=time]').count()) === 10)
      check(`${width}: nothing scrolls sideways`, await p3.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      await p3.screenshot({ path: path.join(outDir, `availability-${width}.png`), fullPage: true })
      await p3.goto(`${app}/app`, { waitUntil: 'networkidle' })
      await p3.locator('[data-testid=next-up]').waitFor({ timeout: 30_000 })
      await p3.locator('[data-testid=next-up]').screenshot({ path: path.join(outDir, `next-up-${width}.png`) })
      await ctx3.close()
    }
    // a business the calendar is closed for: no Calendar in its menu, and the accept step as it always was
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    await ctx.addCookies(cookiesOf(closed))
    const p = await ctx.newPage()
    await p.goto(`${app}/app`, { waitUntil: 'networkidle' })
    await p.locator('[data-section=work]').waitFor({ timeout: 30_000 })
    await p.waitForTimeout(1500)
    check('closed: the menu is the one it always was, with no Calendar', (await p.locator('[data-section=work] a').allInnerTexts()).map((t) => t.trim().split('\n')[0]).join('|') === 'Home|Quotes|Unfinished requests|Analytics')
    const q = await quoteFor(shopClosed, 'Dorian Whitlock')
    let asked = 0
    p.on('request', (r) => {
      if (/\/times|\/booking/.test(r.url())) asked++
    })
    await p.goto(`${app}/q/${q.id}?token=${q.token}`, { waitUntil: 'networkidle' })
    await p.getByRole('button', { name: /^Accept/ }).click()
    await p.locator('[data-testid=accept-details]').waitFor()
    await p.waitForTimeout(1000)
    check('closed: Accept opens "When suits you?" with its three choices, no picker, and asks the server for no times', (await p.getByText('When suits you?').count()) === 1 && (await p.locator('input[name=timing]').count()) === 3 && (await p.locator('[data-testid=time-picker], [data-testid=arrange-instead], [data-testid=arrange-note], [data-testid=times-loading]').count()) === 0 && asked === 0, asked)
    await ctx.close()
  } finally {
    await browser.close()
  }
}

done()
