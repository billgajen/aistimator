// T-228 check: Google Calendar, both ways, against a stand-in for Google (port 8811). Nothing reaches Google,
// no email or push leaves this machine (the stand-in answers for Postmark and Expo too), no model is asked.
// Run (local stack up: supabase; the runner starts the web app with the set's settings):
//   pnpm check:quick --only t228 --sets t228
//
//   1 connect (Google's consent and back, the state checked), tokens stored encrypted
//   2 a Google busy time blocks a slot (from the cache the timer refreshes); a "free" event does not
//   3 a booking is written to the chosen calendar with customer, phone, address, job and link
//   4 the one live check when confirming: an event the cache has not seen yet still stops the booking
//   5 deleted in Google -> flagged, still booked; "keep" writes it back; moved in Google -> flagged
//   6 moved and cancelled in Qolumns -> the event is moved, then removed
//   7 a dead token -> "reconnect", Google set aside, booking still works on Qolumns' own times
//   8 the subscribe link (ICS): made, read, turned off; 9 disconnect revokes the token
import nodeHttp from 'node:http'
import { h, finish } from './t201/harness.mts'
import { http, sessionCookieHeader, shortId } from './lib.mjs'
import { defaultAvailability } from '../../apps/web/src/lib/calendar/availability'
import { browserDeps } from './browser.mjs'

const { app, cfg, sb, check, section, rows, patch } = h
const TENANT = 'tnt_t228googlecal0000000a'
const PORT = 8811
const WORKER_TOKEN = 'local-worker-t228'
const PRIMARY = 'owner.t228@example.test'
const admin = { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
type Json = Record<string, unknown>
type Window = { start: string; end: string }
interface GEvent { id: string; status?: string; summary?: string; description?: string; location?: string; transparency?: string; start: { dateTime?: string; date?: string }; end: { dateTime?: string; date?: string }; extendedProperties?: { private?: Record<string, string> } }

// ---------------------------------------------------------------------------
// The stand-in: Google's consent screen, token and revoke endpoints and Calendar API; Postmark; Expo
// ---------------------------------------------------------------------------
const calendars = new Map<string, Map<string, GEvent>>([[PRIMARY, new Map()], ['family.t228@group.example', new Map()]])
let tokenDead = false
let nextId = 1
const revoked: string[] = []
const scopesAsked: string[] = []
let tokenCalls = 0
const standIn = nodeHttp.createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`)
  let raw = ''
  req.on('data', (c) => (raw += c))
  req.on('end', () => {
    const send = (status: number, body: unknown = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(status === 204 ? '' : JSON.stringify(body))
    }
    if (url.pathname === '/oauth/auth') {
      scopesAsked.push(url.searchParams.get('scope') ?? '')
      res.writeHead(302, { Location: `${url.searchParams.get('redirect_uri')}?code=code-t228&state=${encodeURIComponent(url.searchParams.get('state') ?? '')}` })
      return res.end()
    }
    if (url.pathname === '/oauth/token') {
      tokenCalls++
      const form = new URLSearchParams(raw)
      if (form.get('client_secret') !== 'local-google-secret-t228') return send(401, { error: 'invalid_client' })
      if (form.get('grant_type') === 'authorization_code') return form.get('code') === 'code-t228' ? send(200, { access_token: 'at-first', expires_in: 3600, refresh_token: 'rt-t228-secret' }) : send(400, { error: 'invalid_grant' })
      if (tokenDead) return send(400, { error: 'invalid_grant' })
      return send(200, { access_token: `at-${tokenCalls}`, expires_in: 3600 })
    }
    if (url.pathname === '/oauth/revoke') {
      revoked.push(new URLSearchParams(raw).get('token') ?? '')
      return send(200)
    }
    if (url.pathname.startsWith('/postmark')) return send(200, { MessageID: `m-${shortId()}`, ErrorCode: 0, Message: 'OK' })
    if (url.pathname.startsWith('/push')) return send(200, { data: [] })
    if (url.pathname.startsWith('/calendar/v3')) {
      if (!/^Bearer at-/.test(req.headers.authorization ?? '') || tokenDead) return send(401, { error: { status: 'UNAUTHENTICATED' } })
      const parts = url.pathname.split('/').slice(3).map(decodeURIComponent)
      if (parts[0] === 'users' && parts[2] === 'calendarList') {
        return send(200, { items: [{ id: PRIMARY, summary: PRIMARY, primary: true, accessRole: 'owner' }, { id: 'family.t228@group.example', summary: 'Family', accessRole: 'reader' }] })
      }
      const cal = calendars.get(parts[1] ?? '')
      if (!cal) return send(404, { error: { status: 'NOT_FOUND' } })
      const eventId = parts[3]
      if (!eventId && req.method === 'GET') {
        const from = Date.parse(url.searchParams.get('timeMin') ?? '')
        const to = Date.parse(url.searchParams.get('timeMax') ?? '')
        const at = (p: GEvent['start']) => Date.parse(p.dateTime ?? `${p.date}T00:00:00Z`)
        return send(200, { items: Array.from(cal.values()).filter((e) => at(e.start) < to && at(e.end) > from) })
      }
      if (!eventId && req.method === 'POST') {
        const event = { ...(JSON.parse(raw) as GEvent), id: `ev${nextId++}` }
        cal.set(event.id, event)
        return send(200, event)
      }
      const found = eventId ? cal.get(eventId) : undefined
      if (!found) return send(404, { error: { status: 'NOT_FOUND' } })
      if (req.method === 'GET') return send(200, found)
      if (req.method === 'PATCH') {
        const merged = { ...found, ...(JSON.parse(raw) as Partial<GEvent>), id: found.id }
        cal.set(found.id, merged)
        return send(200, merged)
      }
      if (req.method === 'DELETE') {
        cal.delete(found.id)
        return send(204)
      }
    }
    send(404, {})
  })
})
await new Promise<void>((resolve, reject) => standIn.once('error', reject).listen(PORT, '127.0.0.1', resolve))
const primary = calendars.get(PRIMARY)!
const ownEvent = (bookingId: string) => Array.from(primary.values()).find((e) => e.extendedProperties?.private?.qolumnsBookingId === bookingId)
const addGoogle = (w: Window, summary: string, extra: Partial<GEvent> = {}) => {
  const id = `mine${nextId++}`
  primary.set(id, { id, summary, start: { dateTime: w.start }, end: { dateTime: w.end }, ...extra })
  return id
}
async function waitFor<T>(read: () => T | undefined | null | false | Promise<T | undefined | null | false>, ms = 20_000): Promise<T | null> {
  const until = Date.now() + ms
  for (;;) {
    const value = await read()
    if (value) return value
    if (Date.now() > until) return null
    await sleep(300)
  }
}

// ---------------------------------------------------------------------------
// The business: the id the web app was started with (CALENDAR_OPEN), availability every day 8 to 6
// ---------------------------------------------------------------------------
await http('DELETE', `${cfg.supabaseUrl}/rest/v1/tenants?id=eq.${TENANT}`, { headers: admin })
const id = shortId()
const email = `owner+t228-${id}@hardcore.test`
const password = `Hardcore-${id}-Aa1!`
const user = await sb.createUser(email, password, `Harbor t228 ${id}`)
await sb.insert('tenants', { id: TENANT, name: `Harbor Google ${id}`, slug: `harbor-gcal-t228-${id}` })
const made = (await rows('user_profiles', `id=eq.${user.id}&select=tenant_id`))[0]?.tenant_id as string | undefined
if (made) {
  h.expectOk('profile', await patch('user_profiles', `id=eq.${user.id}`, { tenant_id: TENANT }))
  await http('DELETE', `${cfg.supabaseUrl}/rest/v1/tenants?id=eq.${made}`, { headers: admin })
} else await sb.insert('user_profiles', { id: user.id, tenant_id: TENANT, role: 'owner', display_name: 'Owner' })
const cookie = { Cookie: sessionCookieHeader(cfg, await sb.signIn(email, password)) }
h.expectOk('region', await http('PUT', `${app}/api/tenant`, { headers: cookie, body: { region: 'US', currency: 'USD', taxEnabled: false, taxRate: 0, serviceAreaMode: 'none', serviceAreaValues: [] } }))
const key = await h.siteKey({ tenantId: TENANT } as never)
const week = defaultAvailability().week.map(() => ({ open: true, start: 8 * 60, end: 18 * 60 }))
h.expectOk('availability', await http('PUT', `${app}/api/calendar/availability`, { headers: cookie, body: { availability: { ...defaultAvailability(), week, notice: '2h', window: 'one_hour', gapMinutes: 0, horizonWeeks: 2, visitsBookable: true, visitMinutes: 60 }, timeZone: 'America/New_York' } }))

const refresh = () => http('POST', `${app}/api/internal/calendar/google-refresh`, { headers: { Authorization: `Bearer ${WORKER_TOKEN}` } })
const times = async (): Promise<Window[]> => (((await http('GET', `${app}/api/public/visits?tenantKey=${key}`)).json as Json)?.days as Array<{ windows: Window[] }> ?? []).flatMap((d) => d.windows)
const has = (list: Window[], w: Window) => list.some((x) => Date.parse(x.start) === Date.parse(w.start))
let who = 0
const book = (w: Window) => http('POST', `${app}/api/public/visits`, { body: { tenantKey: key, note: 'The back door sticks.', name: 'Dana Reyes', email: `dana.t228.${who++}@example.com`, phone: '(555) 201-3434', address: '12 Elm Street, Springfield', window: w }, timeoutMs: 60_000 })
const booking = async (bookingId: string) => (await rows('bookings', `id=eq.${bookingId}&select=status,google_flag,google_event_id,window_start`))[0] as Json
const googleRow = async () => (await rows('calendar_google', `tenant_id=eq.${TENANT}&select=*`))[0] as Json | undefined

try {
  // -------------------------------------------------------------------------
  section('1. Connect Google')
  const before = (await http('GET', `${app}/api/calendar/google`, { headers: cookie })).json as Json
  check('not connected yet, and connecting is offered', before.available === true && before.connected === false, before)
  const go = await fetch(`${app}/api/calendar/google/connect`, { headers: cookie, redirect: 'manual' })
  const consent = go.headers.get('location') ?? ''
  const stateCookie = (go.headers.get('set-cookie') ?? '').split(';')[0]
  check('"Connect Google" goes to Google with offline access and only the two calendar scopes', go.status === 307 && consent.startsWith(`http://127.0.0.1:${PORT}/oauth/auth`) && /access_type=offline/.test(consent) && stateCookie.startsWith('qolumns_google_state='), { status: go.status })
  const forged = await fetch(`${app}/api/calendar/google/callback?code=code-t228&state=forged`, { headers: { Cookie: `${cookie.Cookie}; ${stateCookie}` }, redirect: 'manual' })
  check('a callback with a state that is not ours is refused', /google=failed/.test(forged.headers.get('location') ?? '') && !(await googleRow()))
  const atGoogle = await fetch(consent, { redirect: 'manual' })
  const back = await fetch(atGoogle.headers.get('location') ?? '', { headers: { Cookie: `${cookie.Cookie}; ${stateCookie}` }, redirect: 'manual' })
  check('Google sends the business back and it is connected', /\/app\/settings\/calendar\?google=connected/.test(back.headers.get('location') ?? ''), back.headers.get('location'))
  check('the scopes asked: calendar events and the calendar list, nothing else', scopesAsked[0]?.split(' ').sort().join(' ') === 'https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events', scopesAsked[0])
  const row = await googleRow()
  check('the tokens are stored encrypted (no token in the row as written)', Boolean(row) && String(row!.refresh_token_enc).startsWith('g1:') && !JSON.stringify(row).includes('rt-t228-secret') && !JSON.stringify(row).includes('at-first'))
  check('by default the main calendar counts as busy and takes the bookings', JSON.stringify(row?.busy_calendar_ids) === JSON.stringify([PRIMARY]) && row?.write_calendar_id === PRIMARY && row?.status === 'ok', { busy: row?.busy_calendar_ids, write: row?.write_calendar_id })
  const settings = (await http('GET', `${app}/api/calendar/google`, { headers: cookie })).json as Json
  check('Settings lists the calendars and never a token', settings.connected === true && Array.isArray(settings.calendars) && (settings.calendars as unknown[]).length === 2 && !JSON.stringify(settings).includes('_enc'), Object.keys(settings))

  // -------------------------------------------------------------------------
  section('2. A Google busy time blocks a slot')
  const offered = await times()
  const day = Array.from(new Set(offered.map((w) => w.start.slice(0, 10))))[2]!
  const onDay = offered.filter((w) => w.start.startsWith(day))
  const [s1, s2, s3, s4, s5, s6] = [onDay[1]!, onDay[3]!, onDay[5]!, onDay[7]!, onDay[8]!, onDay[6]!]
  check('the day has the windows this needs', [s1, s2, s3, s4, s5, s6].every(Boolean) && has(offered, s1), { day, windows: onDay.length })
  addGoogle(s1, 'Dentist')
  addGoogle(s5, 'Lunch, marked free', { transparency: 'transparent' })
  const r1 = (await refresh()).json as Json
  check('the timer\'s refresh reads the business', r1.businesses === 1 && r1.ok === 1, r1)
  const after = await times()
  check('the Google event\'s time is no longer offered; the time beside it still is', !has(after, s1) && has(after, s2), { s1: s1.start })
  check('an event marked "free" in Google blocks nothing', has(after, s5))
  const view = (await http('GET', `${app}/api/calendar/view?from=${Date.parse(day) - 86_400_000}&to=${Date.parse(day) + 2 * 86_400_000}`, { headers: cookie })).json as Json
  const busy = (view.busy ?? []) as Array<{ start: string; title: string | null }>
  check('the calendar view shows it as grey "Busy", its title hidden', busy.length === 1 && busy[0]!.title === null && Date.parse(busy[0]!.start) === Date.parse(s1.start), busy)
  h.expectOk('show titles', await http('PATCH', `${app}/api/calendar/google`, { headers: cookie, body: { busy: [PRIMARY], write: PRIMARY, showTitles: true } }))
  const titled = (((await http('GET', `${app}/api/calendar/view?from=${Date.parse(day) - 86_400_000}&to=${Date.parse(day) + 2 * 86_400_000}`, { headers: cookie })).json as Json).busy ?? []) as Array<{ title: string | null }>
  check('with "show titles" on, the title shows', titled[0]?.title === 'Dentist', titled)

  // -------------------------------------------------------------------------
  section('3. A booking is written to Google')
  const b2 = await book(s2)
  const b2id = String((b2.json as Json)?.bookingId ?? '')
  check('the customer books the time beside it', b2.status === 200 && Boolean(b2id), b2.json)
  const ev = await waitFor(() => ownEvent(b2id))
  check('the event appears in the chosen Google calendar, at the booked time', Boolean(ev) && Date.parse(ev!.start.dateTime!) === Date.parse(s2.start), ev?.start)
  check('…with the customer, phone, address and job', Boolean(ev) && /Dana Reyes/.test(ev!.summary ?? '') && /\(555\) 201-3434/.test(ev!.description ?? '') && /12 Elm Street/.test(ev!.description ?? '') && /back door sticks/.test(ev!.description ?? '') && ev!.location === '12 Elm Street, Springfield', { summary: ev?.summary, description: ev?.description })
  const stored = await waitFor(async () => (await booking(b2id)).google_event_id)
  check('the booking keeps the event\'s id', stored === ev?.id)
  const r2 = (await refresh()).json as Json
  check('Qolumns\' own event is never counted as busy (its slot stays taken once, by the booking)', r2.ok === 1 && !has(await times(), s2) && has(await times(), s4))

  // -------------------------------------------------------------------------
  section('4. One live check when confirming')
  addGoogle(s3, 'Added in Google a moment ago')
  check('the cache has not seen it, so the time is still offered', has(await times(), s3))
  const late = await book(s3)
  check('confirming that time asks Google once more and refuses it: no double booking', late.status === 409 && (late.json as Json)?.error !== undefined, late.json)

  // -------------------------------------------------------------------------
  section('5. Deleted or moved in Google: flagged, never cancelled')
  primary.delete(ev!.id)
  await refresh()
  const flagged = await booking(b2id)
  check('deleted in Google: the booking is flagged and still booked', flagged.google_flag === 'deleted' && flagged.status === 'booked', flagged)
  const viewFlag = (((await http('GET', `${app}/api/calendar/view?from=${Date.parse(day) - 86_400_000}&to=${Date.parse(day) + 2 * 86_400_000}`, { headers: cookie })).json as Json).bookings ?? []) as Array<{ id: string; googleFlag: string | null }>
  check('the calendar view carries the flag', viewFlag.find((b) => b.id === b2id)?.googleFlag === 'deleted')
  h.expectOk('keep', await http('PATCH', `${app}/api/calendar/bookings/${b2id}`, { headers: cookie, body: { action: 'keep' } }))
  const again = ownEvent(b2id)
  check('"Keep it as booked" clears the flag and writes the event back', !(await booking(b2id)).google_flag && Boolean(again) && Date.parse(again!.start.dateTime!) === Date.parse(s2.start))
  primary.set(again!.id, { ...again!, start: { dateTime: s4.start }, end: { dateTime: s4.end } })
  await refresh()
  check('moved in Google: flagged "moved", the booking keeps its time', (await booking(b2id)).google_flag === 'moved' && Date.parse(String((await booking(b2id)).window_start)) === Date.parse(s2.start))

  // -------------------------------------------------------------------------
  // Pictures for the report (only with T228_SCREENS=<folder>): month, week and day, desktop and phone, and a preview
  if (process.env.T228_SCREENS) {
    section('Pictures')
    h.expectOk('titles off', await http('PATCH', `${app}/api/calendar/google`, { headers: cookie, body: { busy: [PRIMARY], write: PRIMARY, showTitles: false } }))
    const days = Array.from(new Set(offered.map((w) => w.start.slice(0, 10))))
    for (const [i, d] of [days[1], days[3], days[4]].entries()) {
      const w = offered.filter((x) => x.start.startsWith(d!))[i * 2 + 1]
      if (w) await book(w)
      const g = offered.filter((x) => x.start.startsWith(d!))[i * 2 + 4]
      if (g) addGoogle(g, 'School run')
    }
    h.expectOk('block', await http('POST', `${app}/api/calendar/bookings`, { headers: cookie, body: { date: days[5], wholeDay: false, start: '09:00', end: '11:00', note: 'Van service' } }))
    await refresh()
    const { chromium } = browserDeps()
    const browser = await chromium.launch()
    const cookies = cookie.Cookie.split('; ').map((pair) => ({ name: pair.slice(0, pair.indexOf('=')), value: pair.slice(pair.indexOf('=') + 1), domain: 'localhost', path: '/' }))
    const date = day
    for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
      const ctx = await browser.newContext({ viewport, reducedMotion: 'reduce' })
      await ctx.addCookies(cookies)
      const page = await ctx.newPage()
      for (const view of ['month', 'week', 'day']) {
        await page.goto(`${app}/app/calendar?view=${view}&date=${date}`, { waitUntil: 'networkidle' })
        await page.waitForSelector('[data-testid="view-booking"], [data-testid="view-busy"]', { timeout: 30_000 }).catch(() => undefined)
        await page.screenshot({ path: `${process.env.T228_SCREENS}/t228-${view}-${label}.png`, fullPage: true })
      }
      await page.goto(`${app}/app/calendar?view=day&date=${date}`, { waitUntil: 'networkidle' })
      await page.locator('[data-testid="view-booking"][data-kind="visit"]').first().click()
      await page.waitForSelector('[data-testid="booking-preview"]')
      await page.screenshot({ path: `${process.env.T228_SCREENS}/t228-preview-${label}.png`, fullPage: false })
      await page.goto(`${app}/app/settings/calendar`, { waitUntil: 'networkidle' })
      await page.waitForSelector('[data-testid="google-connected"]', { timeout: 30_000 }).catch(() => undefined)
      await page.screenshot({ path: `${process.env.T228_SCREENS}/t228-settings-${label}.png`, fullPage: true })
      await ctx.close()
    }
    await browser.close()
    check('pictures taken', true, process.env.T228_SCREENS)
  }

  // -------------------------------------------------------------------------
  section('6. Moved and cancelled in Qolumns')
  const moved = await http('PATCH', `${app}/api/calendar/bookings/${b2id}`, { headers: cookie, body: { action: 'move', window: s6 } })
  check('the business moves it to another free time', moved.status === 200, moved.json)
  const movedEv = await waitFor(() => {
    const e = ownEvent(b2id)
    return e && Date.parse(e.start.dateTime!) === Date.parse(s6.start) ? e : null
  })
  check('the Google event moves with it, and the flag goes', Boolean(movedEv) && !(await booking(b2id)).google_flag)
  h.expectOk('cancel', await http('PATCH', `${app}/api/calendar/bookings/${b2id}`, { headers: cookie, body: { action: 'cancel' } }))
  check('cancelled: the Google event is removed', Boolean(await waitFor(() => !ownEvent(b2id))))

  // -------------------------------------------------------------------------
  section('7. A dead token')
  tokenDead = true
  await patch('calendar_google', `tenant_id=eq.${TENANT}`, { access_expires_at: new Date(Date.now() - 60_000).toISOString() })
  await refresh()
  const dead = (await http('GET', `${app}/api/calendar/google`, { headers: cookie })).json as Json
  check('Google refuses the token: Settings shows "reconnect"', dead.status === 'reconnect', dead.status)
  const deadView = (await http('GET', `${app}/api/calendar/view?from=${Date.parse(day) - 86_400_000}&to=${Date.parse(day) + 2 * 86_400_000}`, { headers: cookie })).json as Json
  check('…and so does the calendar view', (deadView.google as Json)?.status === 'reconnect')
  const open = await times()
  check('Google is set aside: its busy time is offered again (Qolumns\' own times)', has(open, s1))
  const still = await book(s4)
  check('booking still works', still.status === 200, still.json)

  // -------------------------------------------------------------------------
  section('8. The subscribe link (ICS)')
  const feed = (await http('POST', `${app}/api/calendar/feed`, { headers: cookie })).json as Json
  const address = String(feed.address ?? '')
  const ics = await fetch(address)
  const text = await ics.text()
  check('a private link answers a calendar with the bookings', ics.status === 200 && /text\/calendar/.test(ics.headers.get('content-type') ?? '') && text.includes('BEGIN:VCALENDAR') && text.includes('Dana Reyes'), { status: ics.status })
  h.expectOk('turn off', await http('DELETE', `${app}/api/calendar/feed`, { headers: cookie }))
  check('turned off, the link stops working at once', (await fetch(address)).status === 404)

  // -------------------------------------------------------------------------
  section('9. Disconnect')
  tokenDead = false
  h.expectOk('disconnect', await http('DELETE', `${app}/api/calendar/google`, { headers: cookie }))
  check('disconnect revokes the token at Google and deletes it here', revoked.includes('rt-t228-secret') && !(await googleRow()))
} finally {
  standIn.close()
}
process.exit(finish())
