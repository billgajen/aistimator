// T-219 check, with the assistant open for ONE business (so the launch flag is OFF): a proper
// handover from end to end against the real servers (local stack), and a website that says nothing
// of her and is, character for character, what it was. No model and no voice engine is asked: the
// Live token, the helper models, Postmark, Expo and Upstash are stand-ins (t218b-kit.mts, port 8804).
// Nothing here touches production.
//
// What it proves
//   A  a call that ends in a MESSAGE: one handover (who, what they want, urgency, what she already
//      did, the next step, what the caller was told), ONE email to the business and ONE push, ONE
//      confirmation to the caller with the same promise; a second thing on the same call tells
//      nobody again; when the call ends, no second email and no second push
//   B  the Calls tab's data: the handover with its urgency and its line; New until the business
//      marks it; "Called back" is kept
//   C  the ONE reminder: not before its time; through the worker's job when it is due; never a
//      second, whoever asks (the worker again, the daily job); none for a call that was dealt with
//   D  the other ways in: an urgent problem (told at once, as urgent), and the call-back form
//      (a handover like any other, with the promise in its answer)
//   E  the site with the flag off: /murph is not found, the demo's route is not there, no page
//      mentions her (until T-220 five pages were also held to the copy taken before T-219: see E)
//
// Run by the checks:  node scripts/checks/run.mjs quick --only t219 --sets t219
// verify-t219on is the other half (the flag on: the site, her page, the demo call, the start screen).
import { h } from './t201/harness.mts'
import { http, shortId } from './lib.mjs'
import { callsOf, done, mails, openBusiness, pushes, sleep, type Json } from './t218b-kit.mts'
import { drawSite, SITE_PAGES } from './t219-site-before.mts'
import { ASSISTANT_NAME } from '../../packages/shared/src/assistant'
import { defaultAvailability } from '../../apps/web/src/lib/calendar/availability'

const { app, cfg, sb, check, section, rows, patch } = h
const OPEN = 'tnt_t219handover00000000a'
const WORKER = process.env.WORKER_URL || 'http://localhost:8787'
const WORKER_TOKEN = 'local-worker-t219'
const worker = { Authorization: `Bearer ${WORKER_TOKEN}` }
const biz = await openBusiness(OPEN)
await sb.insert('push_devices', { token: `ExponentPushToken[t219${shortId()}]`, tenant_id: OPEN, user_id: biz.userId, platform: 'ios' })
// nine to five on weekdays whatever the hour this runs at: the check sets the reminder's time itself
h.expectOk('availability', await http('PUT', `${app}/api/calendar/availability`, { headers: biz.cookie, body: { availability: { ...defaultAvailability(), notice: '2d' }, timeZone: 'America/New_York' } }))
const megan = { name: 'Megan Garcia', email: `megan.${shortId()}@example.com`, phone: '(555) 201-3434' }

interface Call { session: string; id: string }
async function startCall(contact: Json = megan): Promise<Call> {
  const before = (await callsOf(OPEN)).map((c) => c.id)
  const res = await http('POST', `${app}/api/public/assistant/start`, { body: { tenantKey: biz.key, placedOn: 'quote_link', contact, deviceId: `device-t219-${shortId()}-000001` }, timeoutMs: 90_000 })
  const session = String((res.json as Json | null)?.session ?? '')
  if (res.status !== 200 || !session) throw new Error(`a call could not be started: ${res.status} ${JSON.stringify(res.json).slice(0, 200)}`)
  const id = String((await callsOf(OPEN)).find((c) => !before.includes(c.id))?.id)
  return { session, id }
}
async function tool(call: Call, name: string, args: Json) {
  const res = await http('POST', `${app}/api/public/assistant/tool`, { body: { session: call.session, name, args }, timeoutMs: 120_000 })
  if (typeof (res.json as Json | null)?.session === 'string') call.session = (res.json as Json).session as string
  return res.json as { ok?: boolean; response?: Json; card?: { title: string; text: string } } | null
}
const TALK = [{ who: 'her', text: `Hello there, I'm ${ASSISTANT_NAME}. How can I help?`, at: 2 }, { who: 'caller', text: 'Can you pass a message on for me?', at: 6 }, { who: 'her', text: 'Of course.', at: 9 }]
const endCall = (call: Call) => http('POST', `${app}/api/public/assistant/progress`, { body: { session: call.session, transcript: TALK, end: { reason: 'finished', seconds: 30 } }, timeoutMs: 90_000 })
const row = async (id: string) => (await rows('assistant_calls', `id=eq.${id}&select=*`))[0] as Json
const to = (address: string, tag?: string) => mails.filter((m) => m.To === address && (tag === undefined || m.Tag === tag))
const tagged = (tag: string) => mails.filter((m) => m.Tag === tag)
const ownerMail = (tag: string) => tagged(tag).filter((m) => m.To === biz.email)
// T-224: the daily job this script runs also sends whatever else is due in the LOCAL database: the three-day
// reminders of other checks' old quotes (on 1 Dec 2026 thousands of them crossed that line and this script failed,
// on the code before T-224 as well). Only this script's own people count here: its business and its caller.
const ours = () => mails.filter((m) => m.To === biz.email || m.To === megan.email)
const cron = () => http('GET', `${app}/api/cron/lifecycle`, { headers: { Authorization: `Bearer ${process.env.CRON_SECRET || 'local-cron-t153'}` }, timeoutMs: 180_000 })
const nudgeByWorker = (callId: string) => http('POST', `${WORKER}/assistant/nudge`, { headers: worker, body: { tenantId: OPEN, callId, delaySeconds: 0 }, timeoutMs: 60_000 })
const nudgeAsked = (callId: string) => http('POST', `${app}/api/internal/assistant/nudge`, { headers: worker, body: { tenantId: OPEN, callId }, timeoutMs: 60_000 })

try {
  // -------------------------------------------------------------------------
  section('A. A call that ends in a message')
  const call = await startCall()
  mails.length = 0
  pushes.length = 0
  {
    const answer = await tool(call, 'take_message', { message: 'Please ring me about the start date before Friday.', about: 'the start date' })
    const said = String(answer?.response?.tellTheCaller ?? '')
    check('take_message is taken: she is told to say its key point back once, and exactly what happens next', answer?.ok === true && /key point.*once/.test(String(answer.response?.whatToDo)) && /^I've passed that on\. Someone from .+ will get back to you (today|within one working day|as soon as they are next available)\.$/.test(said), answer?.response)
    await sleep(1500)
    const kept = (await row(call.id)).handover_json as Json | null
    check('ONE handover on the call: who, what they want, urgency, what to do, the next step, the promise', !!kept && kept.kind === 'message' && kept.urgency === 'today' && JSON.stringify(kept.who) === JSON.stringify(megan) && kept.wants === 'Please ring me about the start date before Friday.' && kept.action === "Read Megan's message about the start date and get back to them, today" && String(kept.nextStep).includes('(555) 201-3434') && said.endsWith(String(kept.promise)), kept)
    check("the call screen's card says the same promise", answer?.card?.title === 'Message passed on' && answer.card.text === kept?.promise, answer?.card)
    const business = ownerMail('assistant-handover')
    check('the business gets ONE email, at once, that starts with what to do', business.length === 1 && business[0]!.Subject === "Read Megan's message about the start date and get back to them, today" && business[0]!.HtmlBody.includes('Please ring me about the start date before Friday.') && business[0]!.HtmlBody.includes(`/app/assistant?call=${call.id}`), business.map((m) => m.Subject))
    check('…and its phones are told ONCE, in the same words', pushes.length === 1 && pushes[0]!.body === "Read Megan's message about the start date and get back to them, today", pushes.map((p) => p.body))
    const customer = to(megan.email, 'assistant-handover-customer')
    check('the caller gets ONE short confirmation: the same promise, what was passed on, and the business to reply to', customer.length === 1 && customer[0]!.HtmlBody.includes(String(kept?.promise)) && customer[0]!.HtmlBody.includes('Please ring me about the start date before Friday.') && customer[0]!.Subject === `${biz.name}: we have your message` && customer[0]!.ReplyTo === biz.email && customer[0]!.HtmlBody.includes(`mailto:${biz.email}`), customer.map((m) => [m.Subject, m.ReplyTo]))
    check('the one reminder is set, four working hours on', typeof (await row(call.id)).handover_nudge_at === 'string' && Date.parse(String((await row(call.id)).handover_nudge_at)) - Date.now() >= 4 * 3600_000 - 60_000, (await row(call.id)).handover_nudge_at)

    // a second thing on the same call
    const complaint = await tool(call, 'note_for_team', { kind: 'complaint', text: 'The last job was left untidy.' })
    await sleep(1200)
    const after = (await row(call.id)).handover_json as { kind?: string; items?: unknown[] } | null
    check('a second thing on the same call is added to that handover, and nobody is told a second time', complaint?.ok === true && after?.kind === 'complaint' && after.items?.length === 2 && ownerMail('assistant-handover').length === 1 && to(megan.email).length === 1 && pushes.length === 1, { kind: after?.kind, mails: mails.length, pushes: pushes.length })

    const ended = await endCall(call)
    await sleep(2500)
    const finished = await row(call.id)
    // T-226 (E, "the handover lists every ask"): the complaint came AFTER the handover email, so the business's one
    // email does not have it: the notes (which list every ask) are emailed as well, once. Still no second push.
    check('the call ends: the notes are emailed as well, once, because the complaint came after the handover email; no second push', ended.status === 200 && tagged('assistant-notes').length === 1 && ownerMail('assistant-handover').length === 1 && pushes.length === 1, { tags: mails.map((m) => m.Tag), pushes: pushes.length })
    check("the call's notes carry the handover's own line as the next step", String((finished.notes_json as Json | null)?.nextStep).startsWith('Call Megan back about a complaint, today'), (finished.notes_json as Json | null)?.nextStep)
    check('exactly: one handover, one handover email and the notes to the business, one push, one customer confirmation', mails.length === 3 && pushes.length === 1 && !!finished.handover_json, { mails: mails.map((m) => m.Tag), pushes: pushes.length })
  }

  // -------------------------------------------------------------------------
  section('B. The Calls tab')
  {
    const page = (await http('GET', `${app}/api/assistant`, { headers: biz.cookie, timeoutMs: 90_000 })).json as { calls?: Array<Json & { handover?: Json | null }> } | null
    const listed = page?.calls?.find((c) => c.id === call.id)
    check('the call is listed with its handover: the urgency and the line to act on', !!listed?.handover && listed.handover.urgencyWord === 'Today' && listed.handover.action === 'Call Megan back about a complaint, today' && listed.status === 'new', listed?.handover)
    const detail = (await http('GET', `${app}/api/assistant/calls/${call.id}`, { headers: biz.cookie })).json as { handover?: Json } | null
    check('opened: what they want, what else came up, what she told them, and that they have it in writing', detail?.handover?.wants === 'The last job was left untidy.' && JSON.stringify(detail.handover.also) === JSON.stringify(['Message: Please ring me about the start date before Friday.']) && /will (get back to you|call you back)/.test(String(detail.handover.promise)) && detail.handover.confirmation === 'They were emailed a confirmation saying the same.', detail?.handover)
    const marked = await http('PATCH', `${app}/api/assistant/calls/${call.id}`, { headers: biz.cookie, body: { status: 'called_back' } })
    check('"Called back" is kept, and the handover stays on the call', marked.status === 200 && (marked.json as Json).status === 'called_back' && !!(marked.json as { handover?: unknown }).handover && (await row(call.id)).business_status === 'called_back', marked.json)
  }

  // -------------------------------------------------------------------------
  section('C. The one reminder')
  {
    const waiting = await startCall({ ...megan, name: 'Omar Haddad', email: `omar.${shortId()}@example.com` })
    await tool(waiting, 'take_message', { message: 'Could someone confirm the colour?', about: 'the colour', when: 'when_convenient' })
    await endCall(waiting)
    await sleep(2000)
    mails.length = 0
    pushes.length = 0
    const early = await nudgeAsked(waiting.id)
    check('before its time: nothing is sent, and the answer says how long is left', early.status === 200 && (early.json as Json).sent === false && (early.json as Json).why === 'not_due' && Number((early.json as Json).waitSeconds) > 3600 && mails.length === 0, early.json)
    const guarded = await http('POST', `${app}/api/internal/assistant/nudge`, { body: { tenantId: OPEN, callId: waiting.id } })
    check("the reminder's route is not there for anyone but the worker", guarded.status === 404, guarded.status)

    // four working hours have passed (the check moves the time; nothing else about the call is touched)
    await patch('assistant_calls', `id=eq.${waiting.id}`, { handover_nudge_at: new Date(Date.now() - 60_000).toISOString() })
    const first = await nudgeByWorker(waiting.id)
    await sleep(1500)
    check("due and still New: the worker's job asks the web app, and the business gets ONE reminder email and ONE push", first.status === 200 && (first.json as Json).sent === true && ownerMail('assistant-handover-reminder').length === 1 && ownerMail('assistant-handover-reminder')[0]!.Subject === "Still waiting: Read Omar's message about the colour and get back to them, when convenient" && pushes.length === 1 && pushes[0]!.body.startsWith('Still waiting: '), { worker: first.json, mails: mails.map((m) => m.Subject), pushes: pushes.map((p) => p.body) })
    const again = await nudgeByWorker(waiting.id)
    const daily = await cron()
    await sleep(1500)
    check('never a second: the worker asked again, and the daily job run, send nothing more', (again.json as Json).sent === false && daily.status === 200 && JSON.stringify((daily.json as { assistant?: { reminders?: unknown } }).assistant?.reminders) === JSON.stringify({ due: 0, sent: 0 }) && ours().length === 1 && pushes.length === 1, { again: again.json, reminders: (daily.json as { assistant?: { reminders?: unknown } }).assistant?.reminders, mails: ours().length, toOthers: mails.length - ours().length })
    check('the reminder went to the business only: the caller is sent nothing more', ours().every((m) => m.To === biz.email))

    // one that was dealt with in time
    const dealt = await startCall({ ...megan, name: 'Lena Fischer', email: `lena.${shortId()}@example.com` })
    await tool(dealt, 'request_person', { reason: 'Wants to talk through the estimate.', about: 'their estimate' })
    await endCall(dealt)
    await http('PATCH', `${app}/api/assistant/calls/${dealt.id}`, { headers: biz.cookie, body: { status: 'done' } })
    await patch('assistant_calls', `id=eq.${dealt.id}`, { handover_nudge_at: new Date(Date.now() - 60_000).toISOString() })
    mails.length = 0
    pushes.length = 0
    const none = await nudgeByWorker(dealt.id)
    await sleep(1000)
    check('a call the business marked Done gets no reminder', (none.json as Json).sent === false && mails.length === 0 && pushes.length === 0, none.json)

    // the daily job alone (a deployment with no worker to wait): it sends what is due, once
    const net = await startCall({ ...megan, name: 'Vera Lindqvist', email: `vera.${shortId()}@example.com` })
    await tool(net, 'take_message', { message: 'Please call about the invoice.' })
    await endCall(net)
    await patch('assistant_calls', `id=eq.${net.id}`, { handover_nudge_at: new Date(Date.now() - 60_000).toISOString() })
    await sleep(1500)
    mails.length = 0
    pushes.length = 0
    const byDaily = await cron()
    await sleep(1500)
    check('with no job to wait on, the daily job sends a due reminder, once', JSON.stringify((byDaily.json as { assistant?: { reminders?: unknown } }).assistant?.reminders) === JSON.stringify({ due: 1, sent: 1 }) && ownerMail('assistant-handover-reminder').length === 1 && pushes.length === 1 && typeof (await row(net.id)).handover_nudged_at === 'string', (byDaily.json as { assistant?: unknown }).assistant)
  }

  // -------------------------------------------------------------------------
  section('D. The other ways in')
  {
    mails.length = 0
    pushes.length = 0
    const urgent = await startCall({ ...megan, name: 'Tomas Reed', email: `tomas.${shortId()}@example.com` })
    const answer = await tool(urgent, 'request_person', { reason: 'Water is coming through the ceiling.', urgent: true, about: 'a leak' })
    await sleep(1500)
    const kept = (await row(urgent.id)).handover_json as Json | null
    check('an urgent problem: the business is told at once, as urgent, and the caller is told "as soon as they can"', kept?.urgency === 'urgent' && ownerMail('assistant-handover')[0]?.Subject === 'Call Tomas back now about a leak' && pushes[0]?.body === 'Call Tomas back now about a leak' && /^I've alerted the team\. Someone from .+ will call you back as soon as they can\.$/.test(String(answer?.response?.tellTheCaller)), { subject: ownerMail('assistant-handover')[0]?.Subject, said: answer?.response?.tellTheCaller })
    await endCall(urgent)

    mails.length = 0
    pushes.length = 0
    const who = { name: 'Nadia Okoro', email: `nadia.${shortId()}@example.com`, phone: '(555) 201-9090' }
    const form = await http('POST', `${app}/api/public/assistant/call-back`, { body: { tenantKey: biz.key, placedOn: 'quote_link', contact: who, phone: who.phone, reason: 'About a quote for the hallway.', when: 'After 4 pm' }, timeoutMs: 60_000 })
    await sleep(1500)
    const made = (await rows('assistant_calls', `tenant_id=eq.${OPEN}&kind=eq.call_back_form&select=handover_json&order=created_at.desc&limit=1`))[0]?.handover_json as Json | undefined
    check('the "Request a call-back" form is a handover like any other, and its answer carries the promise', form.status === 200 && /^Someone from .+ will call you back (today|within one working day|as soon as they are next available)\.$/.test(String((form.json as Json).promise)) && made?.kind === 'call_back' && made.action === 'Call Nadia back, today' && String(made.wants).includes('About a quote for the hallway. Best time: After 4 pm.') && ownerMail('assistant-handover').length === 1 && to(who.email, 'assistant-handover-customer').length === 1 && pushes.length === 1, { answer: form.json, made })
  }

  // -------------------------------------------------------------------------
  section('E. The site, with the flag off')
  {
    const murph = await fetch(`${app}/murph`)
    check('/murph is not found', murph.status === 404, murph.status)
    const demo = await http('POST', `${app}/api/public/assistant/demo`, { body: { turnstileToken: 'x' } })
    check("the demo call's route is not there", demo.status === 404, demo.status)
    const now = await drawSite(app)
    // T-220: until that ticket each of these pages was held, character for character, to the copy taken before
    // T-219 (t219-site-before.json). T-220 changed the pages themselves, for everyone (the app is live: its
    // badges are in the app's section and in every footer), so that copy is no longer what they should be.
    // What still holds with her switch off is checked here on each page: nothing of her is on it.
    for (const page of SITE_PAGES) {
      check(`${page}: says nothing of her`, typeof now[page] === 'string' && now[page]!.length > 2000 && !now[page]!.includes(ASSISTANT_NAME) && !/data-testid="murph|href="\/murph"/.test(now[page]!), now[page]?.match(/.{30}Murph.{30}/)?.[0])
    }
    const home = now['/']!
    check('Home says nothing of her: no tag, no section, no tile, no question, no mission line, no menu item', !/data-testid="murph|data-way="voice"|closing-mission|href="\/murph"/.test(home) && !home.includes(ASSISTANT_NAME), home.match(/.{30}Murph.{30}/)?.[0])
  }
} catch (error) {
  check('the script ran to its end', false, error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 400) : String(error))
}
done()
