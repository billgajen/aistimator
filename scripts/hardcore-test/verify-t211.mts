// T-211 check, against the real servers (local stack). No model is asked, no call is made to a
// voice engine, no email is sent, and nothing here touches production.
//
// What it proves (T-212 rewrote the page and how a call ends; what T-211 promised still holds, and is here)
//   A  starting a call: the caller's details are held to the business's own contact rules; the
//      second engine is not offered without its key; with no store set up the protection lets
//      every call through and says so
//   B  through the real tool route and the real pricing worker: two services are two engine
//      prices and no sum; a corrected detail is used by the tools that follow; end_call takes its
//      four reasons. **Estimates for several services write nothing**: no quote, request, lead
//      or usage count, and the business's own rows are as they were
//
// The page in a browser, the typical prices (worked out as a call opens since T-212), the referee
// and how a call ends are scripts/hardcore-test/verify-t212.mts.
//
// Run by hand:  npx tsx scripts/hardcore-test/verify-t211.mts
// Needs the web app on 3000 with VOICE_TEST_ENABLED=true, and the worker on 8787. The harness is T-201's.
import { h, finish } from './t201/harness.mts'
import { http } from './lib.mjs'
import { DEFAULT_LIVE_VOICE } from '../../packages/shared/src/ai-models'
import { SESSION_LIFE_SECONDS } from '../../apps/web/src/lib/assistant/config'
import { NO_NOTES, signSession, type CallSession } from '../../apps/web/src/lib/assistant/session'
import { testSlots } from '../../apps/web/src/lib/assistant/slots'

const { app, cfg, check, section, rows, patch } = h
const SESSION = `${app}/api/admin/voice-test/session`
const TOOL = `${app}/api/admin/voice-test/tool`
const GUARD = `${app}/api/admin/voice-test/guard`
const nowSeconds = () => Math.floor(Date.now() / 1000)

// One business with two services priced from the form alone, and one platform admin
const one = await h.business('voice-two-services')
const serviceA = await h.paintService(one)
const serviceB = await h.paintService(one)
const boss = await h.business('voice-admin')
await patch('user_profiles', `id=eq.${boss.userId}`, { role: 'admin' })
const CONTACT = { name: 'Dana Reyes', email: 'dana.reyes@example.com', phone: '(555) 201-3434' }
const whole = (over: Partial<CallSession> = {}): CallSession => ({ v: 2, callId: 'check', tenantId: one.tenantId, adminId: boss.userId, engine: 'gemini', voice: DEFAULT_LIVE_VOICE, contact: CONTACT, deviceId: 'device-check-0123456789', ipHash: null, notes: NO_NOTES, exp: nowSeconds() + SESSION_LIFE_SECONDS, ...over })
const signed = (over: Partial<CallSession> = {}) => signSession(whole(over), cfg.serviceKey)
const tool = (session: string, name: unknown, args: unknown) => http('POST', TOOL, { headers: boss.cookie, body: { session, name, args } })
const start = (body: Record<string, unknown>) => http('POST', SESSION, { headers: boss.cookie, body: { tenantId: one.tenantId, voice: DEFAULT_LIVE_VOICE, contact: CONTACT, ...body } })

// ---------------------------------------------------------------------------
section('A. Starting a call')
{
  const noName = await start({ contact: { name: '', email: 'dana.reyes@example.com', phone: '' } })
  const noEmail = await start({ contact: { name: 'Dana Reyes', email: '', phone: '(555) 201-3434' } })
  const badEmail = await start({ contact: { name: 'Dana Reyes', email: 'dana at example', phone: '' } })
  check("the caller's details are held to the business's contact rules: no name, no email, or a bad email, and no call starts", [noName, noEmail, badEmail].every((r) => r.status === 400 && r.json?.error?.code === 'INVALID_CONTACT') && !!noName.json?.fields?.name && !!noEmail.json?.fields?.email && !!badEmail.json?.fields?.email, { noName: noName.json, noEmail: noEmail.json })
  // a business that asks for a phone number instead: the email becomes optional and the phone is needed
  await patch('tenants', `id=eq.${one.tenantId}`, { contact_requirement: 'phone' })
  const phoneOnly = await start({ contact: { name: 'Dana Reyes', email: '', phone: '(555) 201-3434' }, voice: 'A voice that is not listed' })
  const noPhone = await start({ contact: { name: 'Dana Reyes', email: 'dana.reyes@example.com', phone: '' } })
  check('the rule is the business\'s own: for one that asks for a phone number, the phone is needed and the email is not', phoneOnly.status === 400 && phoneOnly.json?.error?.code === 'INVALID_REQUEST' && noPhone.status === 400 && noPhone.json?.error?.code === 'INVALID_CONTACT' && !!noPhone.json?.fields?.phone, { phoneOnly: phoneOnly.json, noPhone: noPhone.json })
  await patch('tenants', `id=eq.${one.tenantId}`, { contact_requirement: 'email' })
  const second = await start({ engine: 'openai', sdp: 'v=0' })
  const unknown = await start({ engine: 'some-other-engine' })
  check('the second engine is not offered without its key, and an engine that is not listed is refused', second.status === 400 && unknown.status === 400, { second: second.status, unknown: unknown.status })
  const guard = await http('POST', GUARD, { headers: boss.cookie, body: { deviceId: 'device-check-0123456789', tenantId: one.tenantId } })
  check('with no store set up, nothing is counted and nothing blocks: the protection says so', guard.status === 200 && guard.json?.guard?.unavailable === true && guard.json.guard.blocked === false && guard.json.guard.strikes === 0, guard.json)
  const cleared = await http('POST', GUARD, { headers: boss.cookie, body: { deviceId: 'device-check-0123456789', tenantId: one.tenantId, clear: true } })
  check('"Clear my block" answers without a store too', cleared.status === 200 && cleared.json?.cleared === false && cleared.json?.guard?.unavailable === true, cleared.json)
}

// ---------------------------------------------------------------------------
section('B. Several services, a corrected detail: the engine\'s figures, and nothing written')
{
  const snapshot = async () => ({
    quotes: (await rows('quotes', `tenant_id=eq.${one.tenantId}&select=id`)).length,
    requests: (await rows('quote_requests', `tenant_id=eq.${one.tenantId}&select=id`)).length,
    leads: (await rows('request_leads', `tenant_id=eq.${one.tenantId}&select=id`)).length,
    usage: JSON.stringify(await rows('usage_counters', `tenant_id=eq.${one.tenantId}&select=*&order=id`)),
    assets: (await rows('assets', `tenant_id=eq.${one.tenantId}&select=id`)).length,
    tenant: JSON.stringify(await rows('tenants', `id=eq.${one.tenantId}&select=*`)),
    services: JSON.stringify(await rows('services', `tenant_id=eq.${one.tenantId}&select=*&order=id`)),
    rules: JSON.stringify(await rows('service_pricing_rules', `tenant_id=eq.${one.tenantId}&select=*&order=id`)),
    forms: JSON.stringify(await rows('widget_configs', `tenant_id=eq.${one.tenantId}&select=*&order=id`)),
    adminLog: (await rows('admin_activity_logs', `admin_user_id=eq.${boss.userId}&select=id`)).length,
  })
  const before = await snapshot()
  let session = signed()

  // Several services: one engine price each, and no sum of them anywhere
  const first = await tool(session, 'get_estimate', { serviceId: serviceA, answers: [{ questionId: 'wall_area', value: '400' }, { questionId: 'trim_length', value: '20' }] })
  session = first.json?.session ?? session
  const second = await tool(session, 'get_estimate', { serviceId: serviceB, answers: [{ questionId: 'wall_area', value: '100' }, { questionId: 'trim_length', value: '10' }] })
  session = second.json?.session ?? session
  const a = first.json?.response as { total?: number } | undefined
  const b = second.json?.response as { total?: number; callSoFar?: { estimatesGiven?: Array<{ service: string; sayTotal: string }> } } | undefined
  check('two services are two engine prices: 7,347.00 and 1,873.50', a?.total === 7347 && b?.total === 1873.5, { a: a?.total, b: b?.total })
  check('each answer carries what the call has been told so far: both estimates', b?.callSoFar?.estimatesGiven?.length === 2 && b.callSoFar.estimatesGiven[0]!.sayTotal === 'seven thousand three hundred and forty-seven dollars' && b.callSoFar.estimatesGiven[1]!.sayTotal === 'one thousand eight hundred and seventy-three dollars and fifty cents', b?.callSoFar)
  check('no total of the two is made: the sum (9,220.50) is in neither answer', !JSON.stringify([first.json, second.json]).includes('9220') && !/nine thousand two hundred/.test(JSON.stringify([first.json, second.json])))
  const both = await tool(session, 'get_estimate', { serviceIds: [serviceA, serviceB], answers: [] })
  check('get_estimate takes one service a call', both.json?.ok === false && both.json?.code === 'INVALID_ARGUMENT', both.json)

  // A corrected detail is the session's from then on
  const fixed = await tool(session, 'update_contact', { field: 'email', value: 'dana@reyes.example' })
  check('update_contact: the new value is shown to the page and she is told not to say it back', fixed.json?.ok === true && fixed.json?.contact?.email === 'dana@reyes.example' && fixed.json?.wouldDo === 'contact corrected: email is now dana@reyes.example' && (fixed.json?.response as { doNot?: string })?.doNot === 'Do not say the new value back.' && typeof fixed.json?.session === 'string', fixed.json)
  const stale = await tool(session, 'send_estimate', {})
  session = fixed.json?.session ?? session
  // T-235: an address taken on the call is read back first; it goes once the caller has said yes
  const readBack = await tool(session, 'send_estimate', {})
  check('send_estimate after a new email address: she reads it back first, and nothing is sent', readBack.json?.ok === true && (readBack.json?.response as { status?: string; tellTheCaller?: string })?.status === 'READ BACK FIRST' && /dana at reyes dot example/.test(String((readBack.json?.response as { tellTheCaller?: string })?.tellTheCaller)) && !readBack.json?.wouldDo, readBack.json)
  session = readBack.json?.session ?? session
  const sent = await tool(session, 'send_estimate', { confirmed: true })
  session = sent.json?.session ?? session
  check('send_estimate: "would email" to the corrected address with the newest session, and to the old one with the older session', sent.json?.wouldDo === 'would email the estimate to dana@reyes.example: Exterior wall painting 7347.00; Exterior wall painting 1873.50' && String(stale.json?.wouldDo).startsWith('would email the estimate to dana.reyes@example.com:') && (sent.json?.response as { tellTheCaller?: string })?.tellTheCaller === "I've emailed that to you.", { sent: sent.json?.wouldDo, stale: stale.json?.wouldDo })
  const slot = testSlots({ timeZone: 'America/New_York', locale: 'en-US' }).slots[2]!
  const booked = await tool(session, 'book_time', { slot: slot.id })
  check('book_time uses the details from the form, with the correction', booked.json?.wouldDo === `would book: ${slot.label} (America/New_York) for Dana Reyes, (555) 201-3434, dana@reyes.example`, booked.json?.wouldDo)
  const badFix = await tool(session, 'update_contact', { field: 'email', value: 'not an email' })
  check('a correction that is not an email address is refused', badFix.json?.ok === false && badFix.json?.code === 'INVALID_ARGUMENT', badFix.json)

  // end_call
  const ends = await Promise.all(['finished', 'off_topic', 'abusive', 'silent'].map((reason) => tool(session, 'end_call', { reason })))
  check('end_call takes its four reasons', ends.every((r, i) => r.json?.ok === true && r.json?.end === ['finished', 'off_topic', 'abusive', 'silent'][i]), ends.map((r) => r.json))
  check('an off-topic or abusive ending asks for a strike, a finished or silent one does not; with no store the strike is not kept and nothing fails', ends[1]!.json?.guard?.recorded === false && ends[2]!.json?.guard?.recorded === false && ends[0]!.json?.guard === undefined && ends[3]!.json?.guard === undefined, ends.map((r) => r.json?.guard))
  const badEnd = await tool(session, 'end_call', { reason: 'bored' })
  check('another reason is refused', badEnd.json?.ok === false && badEnd.json?.code === 'INVALID_ARGUMENT', badEnd.json)

  const after = await snapshot()
  for (const key of Object.keys(before) as Array<keyof typeof before>) check(`after two services' estimates, a correction, a booking and five endings: ${key} as it was`, before[key] === after[key], { before: String(before[key]).slice(0, 200), after: String(after[key]).slice(0, 200) })
  check('there was nothing to begin with: no quote, no request, no lead, no usage count', before.quotes === 0 && before.requests === 0 && before.leads === 0 && before.usage === '[]', before)
}

process.exit(finish())
