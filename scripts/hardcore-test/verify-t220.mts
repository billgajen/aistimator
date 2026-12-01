// T-220 check, against the real servers (local stack) with the assistant and the calendar open to
// everyone and the LIVE demo left off (the default): the app's store badges, the fixes from the
// first real calls, a visit moved and cancelled on a call, the business phone, and the home page's
// section with the pre-made sample call. No model and no voice engine is asked: the Live token,
// the helper models, Postmark, Expo and Upstash are stand-ins (t218b-kit.mts, port 8804). Nothing
// here touches production.
//
// What it proves
//   A  the stores: /get-app sends each device to its own store; the badges on Home, in the footer of
//      every marketing page, on Pricing, Features and under "Is there an app?"; the Smart App Banner
//      on the portal only; nothing of the app on a customer's page; the app is never "Coming soon"
//   B  a call for a UNITED KINGDOM business: pounds and its own date order, in what she is given to
//      say, on the card and in the notes; no free times in the middle of an estimate's questions;
//      "{comma}" never kept; "what she did" kept for the platform's page, and closed to everyone else
//   C  her visit tools on the real calendar: only the caller's own; nothing without a yes; a move
//      and a cancel with the customer's usual email and the business's notice; inside the cut-off
//      nothing changes and it is passed on
//   D  the business phone: refused when it is not one; shown in the caller's confirmation and the
//      booking email only when set
//   E  in a browser at 390, 1280 and 1920 px: Home's order and the two rows; the player (Play,
//      Pause, Replay, captions, the cards, a UK visitor's recording); the badges by device; the
//      footer; the portal's "Get the app" panel; her own page; the live demo off
//
// Run by the checks:  node scripts/checks/run.mjs quick --only t220 --sets t220
// T-220b: with T220_PART=E in the environment only part E is run (Home, the player, her page): the
// quick way to check a change to the home page or the sample call.
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { h } from './t201/harness.mts'
import { ROOT, http, shortId } from './lib.mjs'
import { callsOf, done, mails, openBusiness, pushes, sleep, type Json } from './t218b-kit.mts'
import { APP_STORES, GET_APP_PATH, STORE_ATTRIBUTION } from '../../apps/web/src/lib/app-stores'
import { MURPH_HOME } from '../../apps/web/src/lib/marketing/murph-copy'
import { demoCalls, type DemoCall } from '../../apps/web/src/lib/marketing/murph-demo/index'
import { ASSISTANT_NAME } from '../../packages/shared/src/assistant'

const { app, cfg, sb, check, section, rows, patch } = h
const OPEN = 'tnt_t220callfixes0000000a'
const outDir = path.join(ROOT, 'scripts/hardcore-test/results/t220')
mkdirSync(outDir, { recursive: true })
const biz = await openBusiness(OPEN)
const admin = { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` }
// the business's phone, to read the notification it is sent
await sb.insert('push_devices', { token: `ExponentPushToken[t220${shortId()}]`, tenant_id: OPEN, user_id: biz.userId, platform: 'ios' })

const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  android: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
  desktop: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
}
const page = async (url: string, headers: Record<string, string> = {}) => {
  const res = await fetch(`${app}${url}`, { headers, redirect: 'manual', signal: AbortSignal.timeout(120_000) })
  return { status: res.status, html: res.status === 200 ? await res.text() : '', location: res.headers.get('location') }
}

interface Call { session: string; id: string }
async function startCall(contact: Json): Promise<Call> {
  const before = (await callsOf(OPEN)).map((c) => c.id)
  // (this stack has Cloudflare's always-pass test keys: the bot check is real, and passes any token)
  const res = await http('POST', `${app}/api/public/assistant/start`, { body: { tenantKey: biz.key, placedOn: 'quote_link', contact, deviceId: `device-t220-${shortId()}-000001`, turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX' }, timeoutMs: 90_000 })
  const session = String((res.json as Json | null)?.session ?? '')
  if (res.status !== 200 || !session) throw new Error(`a call could not be started: ${res.status} ${JSON.stringify(res.json).slice(0, 200)}`)
  return { session, id: String((await callsOf(OPEN)).find((c) => !before.includes(c.id))?.id) }
}
/** T-221: a call from the customer's own estimate page (the only kind of call on which she finds, moves or cancels a visit) */
async function startFromEstimate(quote: { id: string; token: string }): Promise<Call> {
  const before = (await callsOf(OPEN)).map((c) => c.id)
  const res = await http('POST', `${app}/api/public/assistant/start`, { body: { quoteId: quote.id, token: quote.token, deviceId: `device-t220-${shortId()}-000002` }, timeoutMs: 90_000 })
  const session = String((res.json as Json | null)?.session ?? '')
  if (res.status !== 200 || !session) throw new Error(`a call from an estimate page could not be started: ${res.status} ${JSON.stringify(res.json).slice(0, 200)}`)
  return { session, id: String((await callsOf(OPEN)).find((c) => !before.includes(c.id))?.id) }
}
/** T-221: a customer's own estimate at the business, with their own email and phone, sent */
async function estimateFor(customer: { name: string; email: string; phone: string }): Promise<{ id: string; token: string }> {
  const posted = h.expectOk('a request', await http('POST', `${app}/api/public/quotes`, {
    body: { tenantKey: biz.key, serviceId: biz.service, customer, job: { postcodeOrZip: '63021', answers: [{ fieldId: '_project_description', value: 'Paint the outside walls and the trim' }, { fieldId: 'wall_area', value: 40 }, { fieldId: 'trim_length', value: 20 }] }, source: { type: 'widget' } },
    timeoutMs: 150_000,
  })) as { quoteId: string; quoteViewUrl?: string; token?: string }
  const quote = { id: posted.quoteId, token: posted.token ?? new URL(String(posted.quoteViewUrl), app).searchParams.get('token') ?? '' }
  await h.waitForQuote(quote.id, (r) => ['sent', 'viewed'].includes(String(r.status)))
  return quote
}
async function tool(call: Call, name: string, args: Json = {}) {
  const res = await http('POST', `${app}/api/public/assistant/tool`, { body: { session: call.session, name, args }, timeoutMs: 120_000 })
  if (typeof (res.json as Json | null)?.session === 'string') call.session = (res.json as Json).session as string
  return res.json as { ok?: boolean; code?: string; response?: Json; card?: Json } | null
}
const endCall = (call: Call, transcript: Json[], cards: Json[] = []) => http('POST', `${app}/api/public/assistant/progress`, { body: { session: call.session, transcript, end: { reason: 'finished', seconds: 40, cards } }, timeoutMs: 90_000 })
const row = async (id: string) => (await rows('assistant_calls', `id=eq.${id}&select=*`))[0] as Json
const booking = async (id: string) => (await rows('bookings', `id=eq.${id}&select=*`))[0] as Json
const mailsTo = (address: string, tag?: string) => mails.filter((m) => m.To === address && (tag === undefined || m.Tag === tag))

const ONLY_E = process.env.T220_PART === 'E'
try {
  if (!ONLY_E) {
  // -------------------------------------------------------------------------
  section('A. The app is in both stores')
  {
    for (const [device, target] of [['iphone', APP_STORES.ios.url], ['android', APP_STORES.android.url], ['desktop', `${app}/#the-app`]] as const) {
      const got = await page(GET_APP_PATH, { 'user-agent': UA[device] })
      check(`${GET_APP_PATH} sends ${device === 'iphone' ? 'an iPhone to the App Store' : device === 'android' ? 'an Android phone to Google Play' : "anything else to Home's section about the app"}`, got.status === 302 && got.location === target, { status: got.status, location: got.location })
    }
    const home = await page('/')
    const badge = (html: string, store: 'ios' | 'android') => new RegExp(`<a[^>]*href="${APP_STORES[store].url.replace(/[.?]/g, '\\$&')}"[^>]*target="_blank"[^>]*rel="noopener"[^>]*data-store="${store}"[^>]*>\\s*<img[^>]*alt="${APP_STORES[store].alt}"`).test(html)
    const section = (html: string, testId: string) => html.slice(html.indexOf(`data-testid="${testId}"`), html.indexOf('</section>', html.indexOf(`data-testid="${testId}"`)))
    const appSection = section(home.html, 'app')
    check("Home's app section: both stores' own badges, each a link to its store in a new tab, with the one line of what the app is for", home.status === 200 && badge(appSection, 'ios') && badge(appSection, 'android') && appSection.includes('Quote, approve and follow every job from your phone.') && appSection.includes('data-testid="app-qr"'), appSection.length)
    check('…and nothing in it, or anywhere on Home about the app, says "Coming soon"', !/coming soon/i.test(appSection.replace(/<[^>]+>/g, ' ')) && appSection.includes('On iPhone and Android') && !/app is coming soon|Coming soon to iPhone/i.test(home.html))
    const words = (html: string) => html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
    check('"Is there an app?": yes, with the badges under the answer', /Is there an app\?[\s\S]{0,200}Yes, on iPhone and Android\./.test(words(home.html)) && home.html.includes('data-testid="faq-store-badges"'))
    // T-223 (C1): the mark is the release date until the day, then "Coming soon" (one function says which)
    const { whatsappMark } = await import('../../apps/web/src/lib/marketing/plan-claims')
    const mark = whatsappMark() ?? ''
    check(`what is still to come keeps its mark: quotes inside WhatsApp ("${mark}")`, mark !== '' && words(home.html).replace(/\s+/g, ' ').includes(`In your WhatsApp chat ${mark}`), mark)
    for (const url of ['/', '/features', '/pricing', '/painting', '/trades', '/murph']) {
      const got = url === '/' ? home : await page(url)
      const foot = got.html.slice(got.html.indexOf('data-testid="site-footer"'))
      check(`${url}: the footer has both badges, small, and the lines Apple and Google ask for`, got.status === 200 && badge(foot, 'ios') && badge(foot, 'android') && STORE_ATTRIBUTION.every((line) => foot.includes(line.replace(/&/g, '&amp;'))), got.status)
    }
    const pricing = await page('/pricing')
    const features = await page('/features')
    check('Pricing: where the app is in the table, the badges are under it; the app is a tick, not "Coming soon"', pricing.html.includes('data-testid="pricing-store-badges"') && !/The mobile app[^<]*<\/t[dh]>(\s*<td[^>]*>\s*<span[^>]*>Coming soon)/.test(pricing.html))
    const upcoming = features.html.includes('data-testid="features-upcoming"') ? features.html.slice(features.html.indexOf('data-testid="features-upcoming"')) : ''
    check('Features: the app and its room scan are sections like any other, with the badges under the app; only WhatsApp is still "On the way"', features.html.includes('data-testid="feature-store-badges"') && features.html.indexOf('data-feature="app"') < features.html.indexOf('data-testid="features-upcoming"') && (upcoming.match(/data-testid="feature-section"/g) ?? []).length === 1 && upcoming.includes('data-upcoming="whatsapp"'))
    // the portal only: Safari's Smart App Banner
    const portal = await page('/app', biz.cookie)
    check('the portal carries the Smart App Banner for the app', portal.status === 200 && /<meta name="apple-itunes-app" content="app-id=\d+"/.test(portal.html), portal.status)
    const quote = await page(`/quote/${biz.slug}`)
    check("the marketing site and a customer's page carry no banner, and a customer's page says nothing of the app", !home.html.includes('apple-itunes-app') && quote.status === 200 && !quote.html.includes('apple-itunes-app') && !/data-testid="store-badge"|apps\.apple\.com|play\.google\.com/.test(quote.html), quote.status)
  }

  // -------------------------------------------------------------------------
  section('B. A call for a business in the United Kingdom')
  h.expectOk('the business is in the United Kingdom', await http('PUT', `${app}/api/tenant`, { headers: biz.cookie, body: { region: 'GB', currency: 'GBP', timeZone: 'Europe/London' } }))
  const dana = { name: 'Dana Reyes', email: `dana.${shortId()}@example.com`, phone: '020 7946 0142' }
  const call = await startCall(dana)
  {
    // on her own, in the middle of the questions: no times, and nothing for the caller's screen
    for (const args of [{ kind: 'visit' }, { kind: 'visit', why: 'after_estimate' }]) {
      const early = await tool(call, 'get_free_times', args)
      check(`free times ${args.why ? 'said to be "after the estimate" when none has been given' : 'asked for with no reason'}: none are given, no card is shown, and she is told to carry on without apologising`, early?.ok === true && early.response?.status === 'not_now' && early.card === undefined && /do not ask the same question again/.test(String(early.response?.whatToDo)), early)
    }
    const estimate = await tool(call, 'get_estimate', { serviceId: biz.service, answers: [{ questionId: 'wall_area', value: '400' }, { questionId: 'trim_length', value: '20' }] })
    const say = JSON.stringify(estimate?.response ?? {})
    check('her price is in pounds, in words, and the card carries the business\'s own way of writing money', estimate?.ok === true && /pounds/.test(say) && !/dollars/.test(say) && estimate.card?.currency === 'GBP' && estimate.card?.locale === 'en-GB', { say: say.slice(0, 200), card: estimate?.card })
    const times = await tool(call, 'get_free_times', { kind: 'visit', why: 'after_estimate' })
    const slots = ((times?.card?.slots ?? []) as Array<{ id: string; when: string }>)
    check('after the estimate the free times are given, with their card, in the UK order of a date ("Tuesday 1 December")', times?.ok === true && times.card?.type === 'times' && slots.length > 1 && /^[A-Z][a-z]+day \d{1,2} [A-Z][a-z]+, /.test(slots[0]!.when), slots[0])
    await endCall(call, [{ who: 'her', at: 2, text: `Hello, I'm ${ASSISTANT_NAME}.` }, { who: 'caller', at: 6, text: 'three rooms{comma} standard ceilings{period}' }, { who: 'caller', at: 9, text: '{comma}' }, { who: 'her', at: 12, text: '```json {"answers": 1} ```' }, { who: 'her', at: 14, text: 'One moment.' }], [{ type: 'estimate', at: 20.1, shownAt: 23.4 }, { type: 'times', at: 31, shownAt: 31 }])
    await sleep(1500)
    const kept = await row(call.id)
    const transcript = (kept.transcript_json ?? []) as Array<{ who: string; text: string }>
    check('"{comma}" is never kept: the caller\'s line is saved with the marks themselves, a line that was only a mark is not a line, and a block of code is not speech', JSON.stringify(transcript.map((l) => l.text)) === JSON.stringify([`Hello, I'm ${ASSISTANT_NAME}.`, 'three rooms, standard ceilings.', 'One moment.']), transcript)
    const notes = JSON.stringify(kept.notes_json ?? {})
    check('the call\'s notes write the price the UK way (£)', /£7,347\.00|£[\d,]+\.\d\d/.test(notes) && !/\$/.test(notes), notes.slice(0, 300))
    const timeline = (kept.timeline_json ?? {}) as { tools?: Array<{ name: string; ok: boolean; status?: string; card?: string; at: number }>; cards?: Array<{ type: string; at: number; shownAt: number }> }
    check('"what she did" is kept: each tool with its time and outcome, and each card with when it came up', JSON.stringify(timeline.tools?.map((t) => [t.name, t.ok, t.status ?? t.card ?? ''])) === JSON.stringify([['get_free_times', true, 'not_now'], ['get_free_times', true, 'not_now'], ['get_estimate', true, 'estimate'], ['get_free_times', true, 'times']]) && timeline.tools!.every((t) => typeof t.at === 'number') && JSON.stringify(timeline.cards?.map((c) => [c.type, c.at, c.shownAt])) === JSON.stringify([['estimate', 20.1, 23.4], ['times', 31, 31]]), timeline)
    const fromOutside = await http('GET', `${cfg.supabaseUrl}/rest/v1/assistant_calls?id=eq.${call.id}&select=timeline_json`, { headers: { apikey: cfg.anonKey, Authorization: `Bearer ${cfg.anonKey}` } })
    check('that record cannot be read from outside the server (the public key gets nothing of it)', fromOutside.status >= 400 || JSON.stringify(fromOutside.json) === '[]', fromOutside.status)
    for (const [who, headers] of [['signed out', {}], ['a business', biz.cookie]] as const) {
      const got = await http('GET', `${app}/api/admin/voice-test/timeline?call=${call.id}`, { headers })
      check(`…/api/admin/voice-test/timeline is not there for ${who}`, got.status === 404, got.status)
    }
  }

  // -------------------------------------------------------------------------
  section('C. Her own visit, moved and cancelled on a call')
  const megan = { name: 'Megan Garcia', email: `megan.${shortId()}@example.com`, phone: '07700 900123' }
  const tomas = { name: 'Tomas Reed', email: `tomas.${shortId()}@example.com`, phone: '07700 900456' }
  {
    // Megan books a visit on a call
    const first = await startCall(megan)
    const offered = ((await tool(first, 'get_free_times', { kind: 'visit', why: 'caller_asked' }))?.card?.slots ?? []) as Array<{ id: string; when: string }>
    const booked = await tool(first, 'book_time', { slot: offered[0]!.id, kind: 'visit' })
    const bookingId = String(((await row(first.id)).booking_id) ?? '')
    check('a visit is booked on a call (the thing to move)', booked?.ok === true && bookingId.length > 0, booked?.response)
    await endCall(first, [{ who: 'caller', at: 3, text: 'A visit please.' }])

    // T-221 (the owner's decision, 30 Nov 2026): a visit is found, moved or cancelled only on a call from the customer's
    // own estimate page. Each of the two has an estimate of their own at this business.
    const megansEstimate = await estimateFor(megan)
    const tomasEstimate = await estimateFor(tomas)

    // on a call from the quote link, even Megan giving her own details is told nothing of a booking
    const linkCall = await startCall(megan)
    const notHere = await tool(linkCall, 'find_visit')
    check('on a call from the quote link she looks up no visit, even for the details it was booked with (T-221)', notHere?.ok === false && notHere.code === 'NOT_ON_THIS_CALL' && !JSON.stringify(notHere).includes(bookingId), notHere)
    await endCall(linkCall, [{ who: 'caller', at: 3, text: 'About my visit.' }])

    // Tomas, from HIS estimate page: he is shown nothing of Megan's, and cannot change it even with its id
    const other = await startFromEstimate(tomasEstimate)
    const none = await tool(other, 'find_visit')
    check("another customer finds no visit: nothing of anyone else's booking is in the answer", none?.ok === true && none.response?.status === 'none' && !JSON.stringify(none).includes(bookingId) && !JSON.stringify(none).includes(offered[0]!.when), none?.response)
    const stolen = await tool(other, 'change_visit', { visit: bookingId, action: 'cancel', confirmed: true })
    check("…and given its id all the same, somebody else's booking is refused and is not touched", stolen?.ok === false && stolen.code === 'UNKNOWN_VISIT' && (await booking(bookingId)).status === 'booked', stolen)
    check('find_visit takes no argument: a caller cannot be looked up by a name, a number or an id', (await tool(other, 'find_visit', { email: megan.email }))?.ok === false)
    await endCall(other, [{ who: 'caller', at: 3, text: 'Never mind.' }])

    // Megan, from HER estimate page: the visit was booked with the email her estimate records
    const again = await startFromEstimate(megansEstimate)
    const found = await tool(again, 'find_visit')
    const visits = (found?.response?.visits ?? []) as Array<{ id: string; when: string; canChangeOnThisCall: boolean }>
    check("the customer finds her own visit (booked with the email her estimate records), with the words to say back", found?.ok === true && found.response?.status === 'found' && visits.length === 1 && visits[0]!.id === bookingId && visits[0]!.when === offered[0]!.when && visits[0]!.canChangeOnThisCall === true && /ask them to confirm it is the one, before changing anything/.test(String(found.response?.whatToDo)), found?.response)
    const noYes = await tool(again, 'change_visit', { visit: bookingId, action: 'move', slot: offered[2]!.id })
    check('nothing changes without the caller\'s yes', noYes?.ok === false && noYes.code === 'NOT_CONFIRMED' && Date.parse(String((await booking(bookingId)).window_start)) === Number(offered[0]!.id.split('-')[0]), noYes)
    mails.length = 0
    pushes.length = 0
    const target = offered[3]!
    const moved = await tool(again, 'change_visit', { visit: bookingId, action: 'move', slot: target.id, confirmed: true })
    await sleep(1500)
    const after = await booking(bookingId)
    check('MOVE: through the calendar, to the free time she chose; the card and her words say the new time', moved?.ok === true && moved.response?.status === 'moved' && moved.card?.title === 'Visit moved' && moved.card?.text === target.when && Date.parse(String(after.window_start)) === Number(target.id.split('-')[0]) && after.status === 'booked' && Number(after.change_count) === 1, { response: moved?.response, start: after.window_start })
    check('…the customer gets the usual "changed" email, at the address the visit was booked with, and the business its usual notice', mailsTo(megan.email).some((m) => /changed|moved|new time/i.test(`${m.Subject} ${m.HtmlBody}`) && m.HtmlBody.includes(target.when.split(',')[0]!)) && mails.some((m) => m.To === biz.email && /moved|changed/i.test(`${m.Subject} ${m.HtmlBody}`)), mails.map((m) => [m.To === biz.email ? 'business' : 'customer', m.Tag, m.Subject]))
    const cancelled = await tool(again, 'change_visit', { visit: bookingId, action: 'cancel', confirmed: true })
    await sleep(1500)
    check('CANCEL, after a yes: the visit is cancelled as by the customer, and the time is free again', cancelled?.ok === true && cancelled.response?.status === 'cancelled' && cancelled.card?.title === 'Visit cancelled' && (await booking(bookingId)).status === 'cancelled' && (await booking(bookingId)).cancelled_by === 'customer', cancelled?.response)
    check('…with the usual "cancelled" email to the customer and notice to the business', mailsTo(megan.email).some((m) => /cancel/i.test(`${m.Subject} ${m.HtmlBody}`)) && mails.some((m) => m.To === biz.email && /cancel/i.test(`${m.Subject} ${m.HtmlBody}`)), mails.map((m) => [m.Tag, m.Subject]))
    await endCall(again, [{ who: 'caller', at: 3, text: 'I need to change my visit.' }])
    await sleep(1500)
    const record = await row(again.id)
    const done = ((record.notes_json as { done?: string[] } | null)?.done ?? [])
    check('the call\'s notes show both under "Booked or sent", and the business has nothing left to do', done.some((d) => d.startsWith('Visit moved: ')) && done.some((d) => d.startsWith('Visit cancelled: ')) && record.outcome === 'visit_changed' && record.needs_action === false && record.handover_json === null, { done, outcome: record.outcome })

    // inside the cut-off: nothing changes on the call; it is passed on
    const late = await startCall(megan)
    const lateSlots = ((await tool(late, 'get_free_times', { kind: 'visit', why: 'caller_asked' }))?.card?.slots ?? []) as Array<{ id: string; when: string }>
    await tool(late, 'book_time', { slot: lateSlots[1]!.id, kind: 'visit' })
    const lateId = String((await row(late.id)).booking_id)
    const soon = new Date(Date.now() + 5 * 3_600_000)
    await patch('bookings', `id=eq.${lateId}`, { window_start: soon.toISOString(), window_end: new Date(soon.getTime() + 3_600_000).toISOString(), busy_until: new Date(soon.getTime() + 3_600_000).toISOString() })
    await endCall(late, [{ who: 'caller', at: 3, text: 'Another visit please.' }])
    const lateCall = await startFromEstimate(megansEstimate)
    const tooClose = await tool(lateCall, 'find_visit')
    check('a visit inside the business\'s cut-off is found, and marked as one a call cannot change', ((tooClose?.response?.visits ?? []) as Array<{ id: string; canChangeOnThisCall: boolean }>).some((v) => v.id === lateId && v.canChangeOnThisCall === false), tooClose?.response)
    mails.length = 0
    pushes.length = 0
    const passed = await tool(lateCall, 'change_visit', { visit: lateId, action: 'cancel', confirmed: true })
    await sleep(1500)
    const lateRow = await row(lateCall.id)
    const handover = lateRow.handover_json as { kind?: string; wants?: string; promise?: string } | null
    check('INSIDE THE CUT-OFF: nothing is changed; she says it is too close and who will call; a handover is made', passed?.ok === true && passed.response?.status === 'passed_on' && passed.response.changed === false && /too close to the visit/.test(String(passed.response.tellTheCaller)) && (await booking(lateId)).status === 'booked' && handover?.kind === 'call_back' && /inside your cut-off/.test(String(handover.wants)) && String(passed.response.tellTheCaller).endsWith(String(handover.promise)), { response: passed?.response, handover })
    check('…and the business is told at once, as for anything passed on: one email and one push', mailsTo(biz.email, 'assistant-handover').length === 1 && pushes.length === 1 && /^Call Megan back about their visit/.test(pushes[0]!.body), { mails: mails.map((m) => [m.Tag, m.Subject]), pushes: pushes.map((p) => p.body) })
    await endCall(lateCall, [{ who: 'caller', at: 3, text: 'Can I cancel it?' }])
    await fetch(`${cfg.supabaseUrl}/rest/v1/bookings?id=eq.${lateId}`, { method: 'DELETE', headers: admin })
  }

  // -------------------------------------------------------------------------
  section("D. The business's own phone number")
  {
    const bad = await http('PUT', `${app}/api/tenant`, { headers: biz.cookie, body: { businessPhone: 'ring the office' } })
    check('something that is not a phone number is refused', bad.status === 400 && /phone number/.test(JSON.stringify(bad.json)), bad.status)
    // with none saved: nothing mentions a phone
    mails.length = 0
    const quiet = await startCall(tomas)
    await tool(quiet, 'take_message', { message: 'Please confirm the start date.', about: 'the start date' })
    const slotsA = ((await tool(quiet, 'get_free_times', { kind: 'visit', why: 'caller_asked' }))?.card?.slots ?? []) as Array<{ id: string }>
    await tool(quiet, 'book_time', { slot: slotsA[4]!.id, kind: 'visit' })
    await sleep(2000)
    const confirmA = mailsTo(tomas.email, 'assistant-handover-customer')[0]
    const bookedA = mailsTo(tomas.email).find((m) => m.Tag !== 'assistant-handover-customer')
    check('with no phone saved, the caller\'s confirmation and the booking email say nothing of one', !!confirmA && !/call \d|or call/.test(confirmA.HtmlBody) && !!bookedA && bookedA.HtmlBody.includes(`Reply to this email to reach ${biz.name}.`), { confirm: !!confirmA, booked: bookedA?.Tag })
    await endCall(quiet, [{ who: 'caller', at: 3, text: 'A message please.' }])
    const saved = await http('PUT', `${app}/api/tenant`, { headers: biz.cookie, body: { businessPhone: '  020 7946  0000 ' } })
    const read = await http('GET', `${app}/api/tenant`, { headers: biz.cookie })
    check('a phone number is saved, tidied, and read back in Settings', saved.status === 200 && (read.json as { tenant?: { businessPhone?: string } } | null)?.tenant?.businessPhone === '020 7946 0000', (read.json as Json | null)?.tenant)
    mails.length = 0
    const loud = await startCall(megan)
    await tool(loud, 'take_message', { message: 'Please confirm the start date.', about: 'the start date' })
    const slotsB = ((await tool(loud, 'get_free_times', { kind: 'visit', why: 'caller_asked' }))?.card?.slots ?? []) as Array<{ id: string }>
    await tool(loud, 'book_time', { slot: slotsB[5]!.id, kind: 'visit' })
    await sleep(2000)
    const confirmB = mailsTo(megan.email, 'assistant-handover-customer')[0]
    const bookedB = mailsTo(megan.email).find((m) => m.Tag !== 'assistant-handover-customer')
    check('once it is saved: the caller\'s confirmation says "call 020 7946 0000", and the booking email\'s contact line has it too', !!confirmB && confirmB.HtmlBody.includes('call 020 7946 0000') && !!bookedB && bookedB.HtmlBody.includes(`Reply to this email, or call 020 7946 0000, to reach ${biz.name}.`), { confirm: confirmB?.HtmlBody.match(/If anything changes[^<]*/)?.[0], booked: bookedB?.Tag })
    await endCall(loud, [{ who: 'caller', at: 3, text: 'A message please.' }])
    h.expectOk('the phone is emptied again', await http('PUT', `${app}/api/tenant`, { headers: biz.cookie, body: { businessPhone: '' } }))
    check('sent empty, it is none again', ((await rows('tenants', `id=eq.${OPEN}&select=business_phone`))[0] as Json).business_phone === null)
  }
  }

  // -------------------------------------------------------------------------
  section('E. In a browser, at 390, 1280 and 1920 px')
  const { browserDeps } = await import('./browser.mjs')
  const browser = await browserDeps().chromium.launch()
  const pageErrors: string[] = []
  const open = async (width: number, url: string, more: { userAgent?: string; timezoneId?: string; locale?: string; cookie?: boolean } = {}) => {
    const ctx = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 900 }, reducedMotion: 'reduce', ...(more.userAgent && { userAgent: more.userAgent }), timezoneId: more.timezoneId ?? 'America/Chicago', locale: more.locale ?? 'en-US' })
    if (more.cookie) await ctx.addCookies(biz.cookie.Cookie.split('; ').map((pair) => ({ name: pair.slice(0, pair.indexOf('=')), value: pair.slice(pair.indexOf('=') + 1), url: app })))
    const p = await ctx.newPage()
    p.on('pageerror', (e) => pageErrors.push(e.message))
    await p.goto(`${app}${url}`, { waitUntil: 'networkidle' })
    return { ctx, p }
  }
  const box = async (p: { locator: (s: string) => { first: () => { boundingBox: () => Promise<{ x: number; y: number; width: number; height: number } | null> } } }, selector: string) => (await p.locator(selector).first().boundingBox())!
  try {
    for (const width of [390, 1280, 1920]) {
      const { ctx, p } = await open(width, '/')
      // T-220b: it moved again: straight after "Set up in minutes" (and so before "Add it anywhere", the app and the plans); nothing else moved
      const sections = (await p.evaluate(`[...document.querySelectorAll('main > section')].map((el) => el.getAttribute('data-testid'))`)) as string[]
      check(`${width}: her section is straight after "Set up in minutes", and nothing else has moved`, sections.join() === 'hero,homeowners,notices,control,setup,murph,add-it-section,app,plans,questions,closing', sections)
      check(`${width}: there is no tag above the hero's headline`, (await p.locator('[data-testid=murph-tag]').count()) === 0 && !(await p.locator('[data-testid=hero]').innerText()).includes('New:') && (await p.evaluate(`document.querySelector('[data-testid=hero] h1').parentElement.firstElementChild.tagName`)) === 'H1')
      check(`${width}: its heading and line are the owner's`, (await p.locator('[data-testid=murph] h2').first().innerText()) === 'Meet Murph, your always-on assistant.' && (await p.locator('[data-testid=murph-line]').innerText()) === 'She looks after your customers, from the first question to the booked job.')
      const player = await box(p, '[data-testid=murph-player]')
      const notes = await box(p, '[data-testid=murph-sample-notes]')
      if (width >= 1024) {
        check(`${width}: row 1: the player on the left and "What you get from a call" on the right, tops level and bottoms level`, player.x < notes.x && Math.abs(player.y - notes.y) <= 2 && Math.abs(player.y + player.height - (notes.y + notes.height)) <= 2 && Math.abs(player.width - notes.width) <= 2, { player, notes })
        const words = await box(p, '[data-testid=murph-pick-time] h3')
        const picture = await box(p, '[data-testid=murph-pick-time] [data-testid=launch-picture-times]')
        const row = await box(p, '[data-testid=murph-pick-time]')
        check(`${width}: row 2: the words and the time picker side by side, centred on each other`, words.x < picture.x && Math.abs(row.y + row.height / 2 - (picture.y + picture.height / 2)) <= 3 && words.y > row.y && words.y + words.height < row.y + row.height, { words, picture })
        const more = await box(p, '[data-testid=murph-more]')
        check(`${width}: "More about ${ASSISTANT_NAME}" is a button under row 2, in line with the content's left edge`, more.y > row.y + row.height && Math.abs(more.x - words.x) <= 2 && more.height >= 44 && (await p.locator('[data-testid=murph-more]').evaluate((el) => getComputedStyle(el).borderTopWidth)) !== '0px', more)
      } else {
        const hearHeading = await box(p, '[data-testid=murph-row-hear] h3')
        check(`${width}: on a phone they stack: the player's heading, the player, then what a business is sent`, hearHeading.y < player.y && player.y + player.height <= notes.y && Math.abs(player.width - notes.width) <= 2, { player, notes })
        const more = await box(p, '[data-testid=murph-more]')
        check(`${width}: "More about ${ASSISTANT_NAME}" is a button a thumb can press (44 px or more)`, more.height >= 44, more)
      }
      check(`${width}: nothing scrolls sideways`, (await p.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1')) === true)
      check(`${width}: the live demo is off: no "Talk to ${ASSISTANT_NAME}" button on Home`, (await p.locator('[data-testid=murph-demo]').count()) === 0 && (await p.locator('[data-testid=murph-hear]').getAttribute('data-live')) === 'false')
      // the badges: both, each 40 px or more tall, with the QR code on a desktop only
      const badges = p.locator('[data-testid=app] [data-testid=store-badge]')
      const heights = await badges.evaluateAll((els) => els.map((el) => ({ store: el.getAttribute('data-store'), art: Number(el.querySelector('img')!.getBoundingClientRect().height.toFixed(1)), room: Number(el.getBoundingClientRect().height.toFixed(1)) })))
      check(`${width}: the app section has both badges, each 40 px or more, taking the same room`, heights.length === 2 && heights.every((b) => b.art >= 40) && Math.abs(heights[0]!.room - heights[1]!.room) <= 2, heights)
      check(`${width}: the QR code ${width >= 1024 ? 'is beside them' : 'is not drawn on a phone'}`, ((await p.locator('[data-testid=app] [data-testid=app-qr]').isVisible().catch(() => false)) === true) === (width >= 1024))
      const foot = p.locator('[data-testid=site-footer]')
      await foot.scrollIntoViewIfNeeded()
      const footBadges = await foot.locator('[data-testid=store-badge]').evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { top: Math.round(r.top), left: Math.round(r.left) } }))
      check(`${width}: the footer's two badges are side by side`, footBadges.length === 2 && Math.abs(footBadges[0]!.top - footBadges[1]!.top) <= 2 && footBadges[0]!.left < footBadges[1]!.left, footBadges)
      check(`${width}: the footer has both badges and the two companies' lines`, (await foot.locator('[data-testid=store-badge]').count()) === 2 && (await foot.locator('[data-testid=store-attribution]').innerText()).includes('trademarks of Google LLC'))
      if (width === 1280) await p.screenshot({ path: path.join(outDir, 'home-1280.png'), fullPage: true })
      if (width === 390) await p.screenshot({ path: path.join(outDir, 'home-390.png'), fullPage: true })
      await p.locator('[data-testid=murph]').screenshot({ path: path.join(outDir, `murph-section-${width}.png`) })
      await foot.screenshot({ path: path.join(outDir, `footer-${width}.png`) })
      await ctx.close()
    }

    // the player
    {
      const { ctx, p } = await open(1280, '/')
      const player = p.locator('[data-testid=murph-player]')
      await player.scrollIntoViewIfNeeded()
      const asked: string[] = []
      p.on('request', (r) => { if (r.url().includes('/murph-demo/')) asked.push(new URL(r.url()).pathname) })
      check('before Play: nothing has been asked for (no sound file, no call), captions are on, and the words say what will be heard', asked.length === 0 && (await player.getAttribute('data-state')) === 'ready' && (await player.locator('[data-testid=murph-player-captions]').getAttribute('aria-pressed')) === 'true' && (await player.locator('[data-testid=murph-player-before]').innerText()).startsWith('Press Play'))
      check('its heading and line are the owner\'s', (await p.locator('[data-testid=murph-row-hear] h3').first().innerText()) === MURPH_HOME.hear.heading && (await p.locator('[data-testid=murph-row-hear] p').first().innerText()) === MURPH_HOME.hear.line)
      const heightBefore = (await player.boundingBox())!.height
      // by the keyboard: Play is a button, and Enter starts it
      await player.locator('[data-testid=murph-player-play]').focus()
      await p.keyboard.press('Enter')
      await p.waitForFunction(`document.querySelectorAll('[data-testid=murph-player-line]').length >= 2`, undefined, { timeout: 20_000 }).catch(() => undefined)
      const first = await player.locator('[data-testid=murph-player-line]').first().innerText()
      check('Play (by the keyboard): the sound file is asked for, the US recording for this visitor, and her first words appear', asked.includes('/murph-demo/us.m4a') && (await player.getAttribute('data-region')) === 'US' && (await player.getAttribute('data-state')) === 'playing' && first.replace(/\s+/g, ' ').startsWith(`${ASSISTANT_NAME} Hello`), { asked, first })
      await p.waitForFunction(`document.querySelector('[data-testid=murph-player] [data-testid=card-estimate]') !== null`, undefined, { timeout: 40_000 }).catch(() => undefined)
      const total = await player.locator('[data-testid=card-total]').innerText().catch(() => '')
      const whilePlaying = { player: (await player.boundingBox())!.height, notes: (await p.locator('[data-testid=murph-sample-notes]').boundingBox())!.height }
      check('with a card on screen the player is the height it was before Play, and still level with the card beside it', Math.abs(whilePlaying.player - heightBefore) <= 1 && Math.abs(whilePlaying.player - whilePlaying.notes) <= 2, { heightBefore, ...whilePlaying })
      check('the estimate card comes up as she gives the price, in dollars for this visitor', total === '$1,200.00', total)
      await player.locator('[data-testid=murph-player-pause]').click()
      const at = await player.locator('[data-testid=murph-player-time]').innerText()
      await sleep(1500)
      check('Pause stops it: the time does not move', (await player.getAttribute('data-state')) === 'paused' && (await player.locator('[data-testid=murph-player-time]').innerText()) === at, at)
      await player.locator('[data-testid=murph-player-captions]').click()
      check('captions off: the words go, and the card stays', (await player.locator('[data-testid=murph-player-words]').count()) === 0 && (await player.locator('[data-testid=card-estimate]').count()) === 1)
      await player.locator('[data-testid=murph-player-captions]').click()
      await player.locator('[data-testid=murph-player-sound]').click()
      check('sound off is a switch of its own, and says so', (await player.locator('[data-testid=murph-player-sound]').getAttribute('aria-pressed')) === 'false' && (await player.locator('[data-testid=murph-player-sound]').innerText()) === 'Sound off')
      await player.locator('[data-testid=murph-player-replay]').click()
      await sleep(600)
      check('Replay starts it from the beginning: the first words only, and no card', (await player.getAttribute('data-state')) === 'playing' && (await player.locator('[data-testid=murph-player-line]').count()) <= 2 && (await player.locator('[data-testid=card-estimate]').count()) === 0, await player.locator('[data-testid=murph-player-time]').innerText())
      await player.locator('[data-testid=murph-player-pause]').click()
      await player.locator('[data-testid=murph-player-whole] summary').click()
      check('the whole call is there to read, without playing it', (await player.locator('[data-testid=murph-player-whole] dd').count()) >= 15)
      await player.screenshot({ path: path.join(outDir, 'player-1280.png') })
      await ctx.close()
    }
    // T-220b: no card ever spills out of the player, at any width, at any moment of either recording. The
    // sound file is refused here, so the player runs silently on the page's own clock (as it does for a
    // visitor whose browser will not play it), and that clock is moved on to each card's moment.
    for (const [width, zone, locale, region] of [[390, 'America/Chicago', 'en-US', 'US'], [1280, 'America/Chicago', 'en-US', 'US'], [1920, 'America/Chicago', 'en-US', 'US'], [390, 'Europe/London', 'en-GB', 'GB'], [1280, 'Europe/London', 'en-GB', 'GB']] as const) {
      const demo = demoCalls()[region] as DemoCall
      const ctx = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 900 }, reducedMotion: 'reduce', timezoneId: zone, locale })
      const p = await ctx.newPage()
      p.on('pageerror', (e) => pageErrors.push(e.message))
      await p.clock.install()
      await ctx.route('**/murph-demo/*.m4a', (r) => r.abort())
      await p.goto(`${app}/`, { waitUntil: 'networkidle' })
      const player = p.locator('[data-testid=murph-player]')
      await player.scrollIntoViewIfNeeded()
      const before = (await player.boundingBox())!
      await player.locator('[data-testid=murph-player-play]').click()
      await p.waitForFunction(`document.querySelector('[data-testid=murph-player]').getAttribute('data-state') === 'playing'`, undefined, { timeout: 20_000 }).catch(() => undefined)
      const seconds = async () => { const [m, s] = (await player.locator('[data-testid=murph-player-time]').innerText()).split('/')[0]!.trim().split(':').map(Number); return m! * 60 + s! }
      const inside: Array<Record<string, unknown>> = []
      let shownTimes: string[] = []
      for (const { at, card } of demo.cards) {
        // on to a second and a half after the card comes up
        await p.clock.fastForward(Math.max(0, Math.round((at + 1.5 - (await seconds())) * 1000)))
        const testId = `card-${card.type}`
        await player.locator(`[data-testid=${testId}]`).waitFor({ timeout: 10_000 }).catch(() => undefined)
        // (a card comes up with a short movement where motion is allowed: measured once it is at rest)
        await sleep(500)
        inside.push((await p.evaluate(`(() => {
          const r = (el) => { const b = el.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, height: b.height } }
          const player = document.querySelector('[data-testid=murph-player]')
          const stage = player.querySelector('[data-testid=murph-player-stage]')
          const cards = player.querySelector('[data-testid=murph-player-cards]')
          const card = player.querySelector('[data-testid=${testId}]')
          const words = player.querySelector('[data-testid=murph-player-words]')
          if (!card || !cards || !words) return { card: '${card.type}', drawn: false }
          const [P, S, C, K, W] = [r(player), r(stage), r(cards), r(card), r(words)]
          return {
            card: '${card.type}', drawn: true,
            // the card is wholly inside its box, its box inside the stage, the stage inside the player
            inPlayer: K.top >= P.top - 0.5 && K.bottom <= P.bottom + 0.5 && K.left >= P.left - 0.5 && K.right <= P.right + 0.5,
            inStage: C.top >= S.top - 0.5 && C.bottom <= S.bottom + 0.5 && K.bottom <= C.bottom + 0.5,
            // shown whole: nothing of it is left to scroll to
            whole: cards.scrollHeight <= cards.clientHeight + 1,
            words: Math.round(W.height), playerHeight: Math.round(P.height), times: card.querySelectorAll('[data-testid=card-time-shown]').length,
            sideways: document.documentElement.scrollWidth > window.innerWidth + 1,
          }
        })()`)) as Record<string, unknown>)
        if (card.type === 'times') shownTimes = await player.locator('[data-testid=card-time-shown]').allInnerTexts()
        if (card.type === 'done') {
          const note = await p.evaluate(`(() => { const c = document.querySelector('[data-testid=murph-player] [data-testid=card-done]'); if (!c) return null; const n = c.querySelector('[data-testid=card-note]'); const lines = c.innerText.split('\\n').map((x) => x.trim()).filter(Boolean); return { lines, below: n ? n.getBoundingClientRect().top >= n.previousElementSibling.getBoundingClientRect().bottom - 0.5 : false } })()`) as { lines: string[]; below: boolean } | null
          check(`${width} ${region}: "Visit booked" says the day and time, then on a line of its own that nothing was booked`, !!note && note.below && note.lines.slice(-3).join(' | ') === 'Visit booked | Tuesday, 8 to 10 am. | In a real call this would be booked.', note)
        }
        if (width === 390 && region === 'US') await player.screenshot({ path: path.join(outDir, `player-390-${card.type}.png`) })
        if (width === 1280 && region === 'US' && card.type === 'times') await player.screenshot({ path: path.join(outDir, 'player-1280-times.png') })
      }
      check(`${width} ${region}: each of the four cards is drawn whole inside the player (nothing spills, nothing is cut off), and the words keep their own box`, inside.length === 4 && inside.every((x) => x.drawn === true && x.inPlayer === true && x.inStage === true && x.whole === true && Number(x.words) >= 80 && x.sideways === false), inside)
      check(`${width} ${region}: the free-times card shows three times, each a day and a time with no date`, shownTimes.length === 3 && shownTimes.every((when) => /^(Mon|Tues|Wednes|Thurs|Fri)day, \d{1,2}( am| pm)? to \d{1,2} (am|pm)$/.test(when)), shownTimes)
      check(`${width} ${region}: the player is the height it was before Play, with every card`, inside.every((x) => Math.abs(Number(x.playerHeight) - Math.round(before.height)) <= 1), { before: Math.round(before.height), with: inside.map((x) => x.playerHeight) })
      // to the end: the new turn before the goodbye, and no date anywhere in what was shown
      await p.clock.fastForward(Math.round((demo.duration + 2 - (await seconds())) * 1000))
      await p.waitForFunction(`document.querySelector('[data-testid=murph-player]').getAttribute('data-state') === 'ended'`, undefined, { timeout: 10_000 }).catch(() => undefined)
      const lines = await player.locator('[data-testid=murph-player-line]').evaluateAll((els) => els.map((el) => `${el.getAttribute('data-who')}: ${(el.lastElementChild as HTMLElement).innerText.trim()}`))
      const bye = lines.lastIndexOf("caller: No, that's everything. Thanks, bye.")
      check(`${width} ${region}: after "Someone from Example Home Services will get back to you today." she asks "Is there anything else I can help with?", and only then does the caller say goodbye`, (await player.getAttribute('data-state')) === 'ended' && bye > 1 && /^her: .*Is there anything else I can help with\?$/.test(lines[bye - 1]!) && lines.slice(0, bye).join(' ').includes('Someone from Example Home Services will get back to you today.') && lines.slice(0, bye).join(' ').indexOf('will get back to you today.') < lines.slice(0, bye).join(' ').lastIndexOf('Is there anything else I can help with?'), lines.slice(-5))
      check(`${width} ${region}: no date is said or shown anywhere in the call (days and times only)`, !/January|February|March|April|June|July|August|September|October|November|December|\d(st|nd|rd|th)\b/.test(`${lines.join(' ')} ${await player.locator('[data-testid=murph-player-stage]').innerText()}`) && /Tuesday/.test(lines.join(' ')), lines.filter((l) => /day/.test(l)))
      await ctx.close()
    }

    // a visitor in the United Kingdom: their own recording, their own money and dates
    {
      const { ctx, p } = await open(1280, '/', { timezoneId: 'Europe/London', locale: 'en-GB' })
      const did = await p.locator('[data-testid=murph-sample-did]').innerText()
      check('a UK visitor: the sample of what a business is sent is in pounds, never dollars', (await p.locator('[data-testid=murph-sample-notes]').getAttribute('data-region')) === 'GB' && did.includes('£1,200.00') && !did.includes('$'), did)
      await p.locator('[data-testid=murph-player-whole] summary').click()
      const written = await p.locator('[data-testid=murph-player-whole]').innerText()
      check('…the player has the UK recording, and its written call says pounds, and a day and time with no date', (await p.locator('[data-testid=murph-player]').getAttribute('data-region')) === 'GB' && /pounds/.test(written) && /Tuesday/.test(written) && !/November|December|dollars/.test(written), written.slice(0, 200))
      await p.locator('[data-testid=murph-pick-time]').scrollIntoViewIfNeeded()
      const day = await p.locator('[data-testid=launch-picture-times]').innerText()
      check('…and the time picker writes a day the UK way ("Tuesday 1 December")', /[A-Z][a-z]+day \d{1,2} [A-Z][a-z]+/.test(day) && !/[A-Z][a-z]+day, [A-Z][a-z]+ \d/.test(day), day.slice(0, 120))
      await p.locator('[data-testid=murph]').screenshot({ path: path.join(outDir, 'murph-section-1280-uk.png') })
      await ctx.close()
    }
    // the badges by device
    for (const [device, first] of [['iphone', 'ios'], ['android', 'android']] as const) {
      const { ctx, p } = await open(390, '/', { userAgent: UA[device] })
      await p.waitForFunction(`document.querySelector('[data-testid=app] [data-testid=store-badges]').getAttribute('data-device') !== 'other'`, undefined, { timeout: 10_000 }).catch(() => undefined)
      const stores = await p.locator('[data-testid=app] [data-testid=store-badge]').evaluateAll((els) => els.map((el) => el.getAttribute('data-store')))
      check(`on ${device === 'iphone' ? 'an iPhone the App Store badge' : 'Android the Google Play badge'} comes first, the other is still there, and there is no QR code`, stores.length === 2 && stores[0] === first && (await p.locator('[data-testid=app] [data-testid=app-qr]').count()) === 0, stores)
      await ctx.close()
    }
    // the portal's "Get the app"
    for (const width of [390, 1280, 1920]) {
      const { ctx, p } = await open(width, '/app', { cookie: true })
      if (width < 1024) await p.getByRole('button', { name: 'Open menu' }).click()
      const item = p.locator('[data-testid=get-the-app]')
      await item.waitFor({ timeout: 30_000 })
      await item.click()
      const panel = p.locator('[data-testid=get-the-app-panel]')
      await panel.waitFor({ timeout: 10_000 })
      const size = await panel.boundingBox()
      check(`${width}: the portal's "Get the app" opens a panel with both badges${width >= 1024 ? ' and the QR code' : ''}, inside the screen and as wide as it is meant to be (not held to the menu's width)`, (await panel.locator('[data-testid=store-badge]').count()) === 2 && ((await panel.locator('[data-testid=app-qr]').isVisible().catch(() => false)) === true) === (width >= 1024) && !!size && size.x >= 0 && size.x + size.width <= width + 1 && (await panel.getAttribute('aria-modal')) === 'true' && size.width >= Math.min(width - 24, 400) - 2, size)
      check(`${width}: …it starts on Close for the keyboard, and Escape shuts it`, (await p.evaluate(`document.activeElement && document.activeElement.getAttribute('data-testid')`)) === 'get-the-app-close')
      await panel.screenshot({ path: path.join(outDir, `get-the-app-${width}.png`) })
      await p.keyboard.press('Escape')
      check(`${width}: …and it is gone`, (await panel.count()) === 0)
      await ctx.close()
    }
    // her own page
    for (const width of [390, 1280]) {
      const { ctx, p } = await open(width, '/murph')
      check(`${width} /murph: the new heading, her line and the one sentence under them`, (await p.locator('h1').innerText()) === 'Meet Murph, your always-on assistant.' && (await p.locator('[data-testid=murph-signature]').innerText()) === "She doesn't just take messages. She takes care of them." && (await p.locator('[data-testid=murph-lead]').innerText()) === 'She looks after your customers, from the first question to the booked job.')
      check(`${width} /murph: the sample call's player is in the hero, the live demo is not, and nothing scrolls sideways`, (await p.locator('[data-testid=murph-hero] [data-testid=murph-player]').count()) === 1 && (await p.locator('[data-testid=murph-demo]').count()) === 0 && (await p.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1')) === true)
      check(`${width} /murph: what is still to come is still marked: "Job updates" and "Phone numbers"`, (await p.locator('[data-testid=murph-page]').innerText()).match(/Coming soon/g)?.length === 2)
      await p.screenshot({ path: path.join(outDir, `murph-${width}.png`), fullPage: true })
      await ctx.close()
    }
    const meta = await page('/murph')
    check('/murph: its title and description are the new wording', meta.html.includes('<title>Murph, your always-on assistant — ') && /<meta name="description" content="Murph is your always-on assistant: an AI assistant your customers talk to on your quote link, website form and estimate pages\./.test(meta.html))
    const live = await http('POST', `${app}/api/public/assistant/demo`, { body: { turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX', deviceId: `device-t220-${shortId()}-000001` } })
    check('the live demo\'s route is not there (DEMO_LIVE is off by default)', live.status === 404, live.status)
    check('no page raised a script error', pageErrors.length === 0, pageErrors.slice(0, 3))
  } finally {
    await browser.close()
  }
} catch (error) {
  check('the script ran to its end', false, error instanceof Error ? `${error.name}: ${error.message}\n${String(error.stack).split('\n').slice(1, 4).join('\n')}`.slice(0, 600) : String(error))
}
done()
