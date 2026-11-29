// T-212 check, against the real servers (local stack). No call is made to a voice engine, no
// email is sent, and nothing here touches production.
//
// What it proves
//   A  the referee's route: private; a ticket that was changed, is another admin's or has run
//      out is refused; with no model to ask (this level has no key) the answer is "no label",
//      nothing happens, and the next ticket is handed back: a referee that fails leaves the call
//      running
//   B  **working out every service's typical price as a call opens writes nothing**: through the
//      real session route and the real pricing worker, the business's rows are as they were and
//      there is no quote, request, lead or usage count
//   C  the page in a real browser, with a stand-in for the Live API on its socket and a stand-in
//      for the referee's answers. A caller who swears and then TALKS WITHOUT A PAUSE is warned,
//      then cut off: the microphone stops being sent first, she is asked for her closing line,
//      and the page disconnects within the target (4 s of the trigger). With a closing line that
//      never comes the page still disconnects. Her own goodbye ends the call with no tool and no
//      label. A typical price she says is valid with no tool call
//   D  a referee that errors or is slow changes nothing: the call carries on, and the turn is
//      recorded as "no label"
//   E  silence: at 10 s she is told the caller is silent; 10 s later the page ends the call as
//      silent; the 6-minute note and the 8-minute stop still hold
//   F  a start that is refused says so once and opens no results panel; the limit's wording
//
// The second engine (OpenAI) runs the same ending code, but a call on it is made only where its
// key is set: there is none at this level, and none on the machine this was written on.
// Real calls on Gemini with recorded callers (swearing without a pause, off topic, a goodbye
// talked over, silence) were run by hand: the changelog's T-212 entry.
//
// Run by hand:  npx tsx scripts/hardcore-test/verify-t212.mts
// Needs the web app on 3000 with VOICE_TEST_ENABLED=true, and the worker on 8787. The harness is T-201's.
import { h, finish } from './t201/harness.mts'
import { http } from './lib.mjs'
import { DEFAULT_LIVE_VOICE, getLivePrice, resolveModelRoute } from '../../packages/shared/src/ai-models'
import { CALL_LIMIT_SECONDS, CONNECTED_NOTE, SESSION_LIFE_SECONDS, SILENT_NOTE, THINGS_TO_TRY, WRAP_UP_NOTE, WRAP_UP_SECONDS, callNotice } from '../../apps/web/src/lib/assistant/config'
import { VOICE_GUARD } from '../../apps/web/src/lib/assistant/guard-config'
import { systemNote } from '../../apps/web/src/lib/assistant/instructions'
import { moneyWords } from '../../apps/web/src/lib/assistant/money-words'
import { CLOSING_NOTE, WARN_NOTE } from '../../apps/web/src/lib/assistant/referee'
import { newTicket, readTicket, signTicket } from '../../apps/web/src/lib/assistant/referee-ticket'
import { NO_NOTES, signSession, type CallSession } from '../../apps/web/src/lib/assistant/session'

const { app, cfg, check, section, rows, patch } = h
const SESSION = `${app}/api/admin/voice-test/session`
const REFEREE = `${app}/api/admin/voice-test/referee`
const model = resolveModelRoute('voice_call').model
const nowSeconds = () => Math.floor(Date.now() / 1000)
const TARGET_SECONDS = VOICE_GUARD.closingStartSeconds + VOICE_GUARD.closingLineSeconds

const one = await h.business('voice-three')
const serviceA = await h.paintService(one)
const serviceB = await h.paintService(one)
const boss = await h.business('voice-admin')
await patch('user_profiles', `id=eq.${boss.userId}`, { role: 'admin' })
// T-214: the first service's "Typical job", and what the engine charges for it (18.00 a square foot and 7.35 a foot: the harness's rates)
const TYPICAL_JOB = [{ fieldId: 'wall_area', value: 400 }, { fieldId: 'trim_length', value: 120 }]
const TYPICAL_TOTAL = 8082
const TYPICAL_BASIS = 'Wall area (square feet): 400; Trim length (feet): 120'
const CONTACT = { name: 'Dana Reyes', email: 'dana.reyes@example.com', phone: '(555) 201-3434' }
const ticketFor = (over: Partial<Parameters<typeof newTicket>[0]> = {}) => newTicket({ callId: `check-${Math.random().toString(36).slice(2)}`, adminId: boss.userId, deviceId: 'device-check-0123456789', ipHash: null, brief: { business: one.name, services: ['Exterior wall painting'] }, exp: nowSeconds() + SESSION_LIFE_SECONDS, ...over })
const signedSession = () => signSession({ v: 2, callId: 'check', tenantId: one.tenantId, adminId: boss.userId, engine: 'gemini', voice: DEFAULT_LIVE_VOICE, contact: CONTACT, deviceId: 'device-check-0123456789', ipHash: null, notes: NO_NOTES, exp: nowSeconds() + SESSION_LIFE_SECONDS } satisfies CallSession, cfg.serviceKey)

// ---------------------------------------------------------------------------
section("A. The referee's route")
{
  check('signed out, and as a business\'s owner, it is not there', (await http('POST', REFEREE, { body: { ticket: 'x', turn: 'hello' } })).status === 404 && (await http('POST', REFEREE, { headers: one.cookie, body: { ticket: signTicket(ticketFor({ adminId: one.userId }), cfg.serviceKey), turn: 'hello' } })).status === 404)
  const good = signTicket(ticketFor(), cfg.serviceKey)
  const answer = await http('POST', REFEREE, { headers: boss.cookie, body: { ticket: good, turn: 'How much is exterior wall painting?', earlier: [{ who: 'her', text: 'Hello there, how can I help?' }] } })
  const next = readTicket(answer.json?.ticket, cfg.serviceKey, { adminId: boss.userId, nowSeconds: nowSeconds() })
  const labels = [...VOICE_GUARD.labels, null]
  check('a turn is answered with a label (or none), what to do, and the next signed ticket', answer.status === 200 && labels.includes(answer.json?.label) && typeof answer.json?.action?.kind === 'string' && !!next && typeof answer.json?.ms === 'number', answer.json)
  // this level's server has no model key, so the referee has nobody to ask: that is the failing referee
  if (answer.json?.label === null) check('with no model to ask, the answer is "no label", nothing is to be done, and the counts are as they were', answer.json.action.kind === 'none' && next?.state.abusive === 0 && next.state.offTopic === 0, answer.json)
  else check('a turn about the business is on topic, and nothing is to be done', answer.json?.label === 'on_topic' && answer.json.action.kind === 'none', answer.json)

  const [payload, signature] = good.split('.') as [string, string]
  const wiped = `${Buffer.from(JSON.stringify(ticketFor({ adminId: boss.userId }))).toString('base64url')}.${signature}`
  const refusals = {
    'a ticket whose contents were changed': await http('POST', REFEREE, { headers: boss.cookie, body: { ticket: wiped, turn: 'hello' } }),
    'a ticket signed with another secret': await http('POST', REFEREE, { headers: boss.cookie, body: { ticket: signTicket(ticketFor(), 'not-the-server-secret'), turn: 'hello' } }),
    "another admin's ticket": await http('POST', REFEREE, { headers: boss.cookie, body: { ticket: signTicket(ticketFor({ adminId: one.userId }), cfg.serviceKey), turn: 'hello' } }),
    'a ticket that has run out': await http('POST', REFEREE, { headers: boss.cookie, body: { ticket: signTicket(ticketFor({ exp: nowSeconds() - 1 }), cfg.serviceKey), turn: 'hello' } }),
    'half a ticket': await http('POST', REFEREE, { headers: boss.cookie, body: { ticket: payload, turn: 'hello' } }),
  }
  for (const [what, res] of Object.entries(refusals)) check(`${what} is refused (401)`, res.status === 401, { status: res.status, json: res.json })
  const empty = await http('POST', REFEREE, { headers: boss.cookie, body: { ticket: good, turn: '   ' } })
  const huge = await http('POST', REFEREE, { headers: boss.cookie, body: { ticket: good, turn: 'x'.repeat(30_000) } })
  check('a turn with no words, or an oversized one, is refused', empty.status === 400 && huge.status === 400, { empty: empty.status, huge: huge.status })
}

// ---------------------------------------------------------------------------
section('B. Typical prices as a call opens: the engine\'s, and nothing written')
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
  // T-214: both services are priced per unit (so much a square foot), where the smallest answers would be one
  // unit and a price for that would mislead. Such a service has a typical price only from the business's own
  // "Typical job": the first service is given one, the second is left without.
  await patch('services', `id=eq.${serviceA}`, { typical_job_json: TYPICAL_JOB })
  const before = await snapshot()
  // The real route: it prices every service's typical price (through the real worker) before it asks an engine for
  // anything. At this level it then stops for want of a key (503); with a key it opens a call (200). Either way the
  // typical prices have been worked out.
  const starts = []
  for (let i = 0; i < 3; i++) starts.push(await http('POST', SESSION, { headers: boss.cookie, body: { tenantId: one.tenantId, voice: DEFAULT_LIVE_VOICE, contact: CONTACT, deviceId: 'device-check-0123456789' } }))
  check('the start of a call gets as far as the engine (no key here: "not set up"; with one: a call)', starts.every((s) => s.status === 503 || s.status === 200), starts.map((s) => s.status))
  const opened = starts.find((s) => s.status === 200)
  if (opened) {
    const given = opened.json?.typical as Array<{ serviceId: string; total: number; say: string; basis: string }> | undefined
    const instruction = String(opened.json?.instruction)
    const say = moneyWords(TYPICAL_TOTAL, 'USD')
    check('with a call opened: the service with a "Typical job" has the engine\'s price for THAT job (8,082.00), in words, and it is in her instructions', given?.length === 1 && given[0]!.serviceId === serviceA && given[0]!.total === TYPICAL_TOTAL && !!say && given[0]!.say === say && given[0]!.basis === TYPICAL_BASIS && instruction.includes(`Typical price: "${say}", for a job of: ${TYPICAL_BASIS}.`), given)
    check('…and the service priced per unit with no "Typical job" has none: she is told to ask the questions, and a price for one square foot is nowhere', !given?.some((t) => t.serviceId === serviceB) && (instruction.match(/Typical price: none\. It depends on the size of the job/g) ?? []).length === 1 && !instruction.includes('twenty-five dollars and thirty-five cents'), { given: given?.map((t) => t.serviceId), serviceB, told: instruction.split('\n').filter((line) => /^\s*Typical price: /.test(line)).map((line) => line.trim().slice(0, 90)) })
    check('…and her instructions do not hold the caller\'s name, email or phone', !/Dana|Reyes|example\.com|555/.test(String(opened.json?.instruction)))
  }
  // The same figures from "Test your pricing": it is the same pricing path
  const service = (await rows('services', `id=eq.${serviceA}&select=*`))[0] as Record<string, unknown>
  const testYourPricing = (values: Record<string, number>) => http('POST', `${app}/api/services/preview-price`, {
    headers: one.cookie,
    body: {
      serviceId: serviceA,
      service: { name: service.name, description: service.description, documentTypeDefault: 'instant_estimate', scopeIncludes: service.scope_includes, scopeExcludes: service.scope_excludes, defaultAssumptions: service.default_assumptions, mediaConfig: service.media_config, workSteps: service.work_steps, expectedSignals: [],
        suggestedFields: [{ fieldId: 'wall_area', label: 'Wall area (square feet)', type: 'number', required: true, criticalForPricing: true }, { fieldId: 'trim_length', label: 'Trim length (feet)', type: 'number', required: true, criticalForPricing: true }],
        pricingRules: { baseFee: 0, minimumCharge: 0, addons: [], multipliers: [], workSteps: service.work_steps } },
      values,
    },
  })
  const preview = await testYourPricing({ wall_area: 1, trim_length: 1 })
  check('"Test your pricing" gives 25.35 for the smallest answers', preview.status === 200 && preview.json?.price?.total === 25.35, preview.json?.price?.total)
  const typicalPreview = await testYourPricing({ wall_area: 400, trim_length: 120 })
  check('"Test your pricing" gives 8,082.00 for the "Typical job": the figure she was given', typicalPreview.status === 200 && typicalPreview.json?.price?.total === TYPICAL_TOTAL, typicalPreview.json?.price?.total)
  const after = await snapshot()
  for (const key of Object.keys(before) as Array<keyof typeof before>) check(`after three call starts (three typical prices): ${key} as it was`, before[key] === after[key], { before: String(before[key]).slice(0, 200), after: String(after[key]).slice(0, 200) })
  check('there was nothing to begin with: no quote, no request, no lead, no usage count', before.quotes === 0 && before.requests === 0 && before.leads === 0 && before.usage === '[]', before)
  const gone = await http('POST', `${app}/api/admin/voice-test/tool`, { headers: boss.cookie, body: { session: signedSession(), name: 'get_typical_price', args: { serviceId: serviceA } } })
  check('there is no typical-price tool any more', gone.json?.ok === false && gone.json?.code === 'UNKNOWN_TOOL', gone.json)
}

// ---------------------------------------------------------------------------
const { browserDeps } = await import('./browser.mjs')
const browser = await browserDeps().chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] })
const origin = new URL(app).origin
const pageErrors: string[] = []
const words = (s: string) => s.replace(/\s+/g, ' ').trim()
const pcm = (ms: number) => Buffer.from(Int16Array.from({ length: (24_000 * ms) / 1000 }, (_, i) => Math.round(8000 * Math.sin((2 * Math.PI * 220 * i) / 24_000))).buffer).toString('base64')
type Json = Record<string, unknown>
type Got = Json & { at: number }
type Live = { send: (m: Json) => void; got: Got[]; wait: (test: (m: Json) => boolean, ms?: number) => Promise<Got | null>; closed: () => boolean; closedAt: () => number }
type Verdict = { label: string | null; action: Json } | 'error' | 'slow'
const guardOpen = { blocked: false, blockedUntil: null, strikes: 0, deviceCallsToday: null, businessCallsToday: null, unavailable: true }
const TYPICAL = [{ serviceId: serviceA, service: 'Exterior wall painting', currency: 'USD', total: 25.35, say: 'twenty-five dollars and thirty-five cents', basis: 'Wall area (square feet): 1; Trim length (feet): 1', lines: [18, 7.35] }]

/** A page signed in as the admin: a made-up microphone (a tone the script switches on and off), a stand-in Live API, and a referee whose answers the script chooses */
async function openPage(script: (live: Live) => void, options: { clock?: boolean; limits?: Json; refuse?: Json; verdicts?: Verdict[] } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1100 } })
  await ctx.addCookies(boss.cookie.Cookie.split('; ').map((pair: string) => ({ name: pair.slice(0, pair.indexOf('=')), value: pair.slice(pair.indexOf('=') + 1), url: origin })))
  await ctx.addInitScript(`navigator.mediaDevices.getUserMedia = async function () {
    const audio = new AudioContext()
    const tone = audio.createOscillator()
    const gain = audio.createGain()
    gain.gain.value = 0
    tone.frequency.value = 440
    const out = audio.createMediaStreamDestination()
    tone.connect(gain).connect(out)
    tone.start()
    window.__voice = (on) => { gain.gain.value = on ? 0.4 : 0 }
    return out.stream
  }`)
  const p = await ctx.newPage()
  if (options.clock) await p.clock.install()
  p.on('pageerror', (e) => pageErrors.push(e.message))
  let starts = 0
  await p.route('**/api/admin/voice-test/session', async (route) => {
    const body = route.request().postDataJSON() as { tenantId: string; voice: string; contact: typeof CONTACT }
    starts += 1
    if (options.refuse) return route.fulfill({ status: 403, json: options.refuse })
    await route.fulfill({
      json: {
        engine: 'gemini', token: 'auth_tokens/stand-in', session: signedSession(), referee: signTicket(ticketFor(), cfg.serviceKey), model, voice: body.voice, contact: body.contact,
        notice: callNotice(one.name), prices: getLivePrice(model), tuning: { endOfSpeechMs: 500, memory: { triggerTokens: 5000, slidingWindow: { targetTokens: 3500 } } }, typical: TYPICAL,
        limits: { callSeconds: CALL_LIMIT_SECONDS, wrapUpSeconds: WRAP_UP_SECONDS, silenceAskSeconds: VOICE_GUARD.silenceAskSeconds, silenceEndSeconds: VOICE_GUARD.silenceEndSeconds, closingStartSeconds: VOICE_GUARD.closingStartSeconds, closingLineSeconds: VOICE_GUARD.closingLineSeconds, refereeTimeoutMs: VOICE_GUARD.refereeTimeoutMs, refereeQuietMs: VOICE_GUARD.refereeQuietMs, refereeEveryMs: VOICE_GUARD.refereeEveryMs, refereeContextTurns: VOICE_GUARD.refereeContextTurns, ...options.limits },
        guard: guardOpen, humanCheck: 'not_set_up', area: 'not_set', business: { id: body.tenantId, name: one.name, currency: 'USD', locale: 'en-US', timeZone: 'America/New_York', services: [] }, instruction: 'Her instructions for this call.',
      },
    })
  })
  // The referee: the script's verdicts, in order; then "on topic, nothing to do"
  const judged: Array<{ turn: string; at: number }> = []
  const verdicts = [...(options.verdicts ?? [])]
  await p.route('**/api/admin/voice-test/referee', async (route) => {
    const body = route.request().postDataJSON() as { turn: string; ticket: string }
    judged.push({ turn: body.turn, at: Date.now() })
    const verdict = verdicts.shift() ?? { label: 'on_topic', action: { kind: 'none' } }
    if (verdict === 'error') return route.fulfill({ status: 500, json: { error: { code: 'INTERNAL_ERROR' } } })
    if (verdict === 'slow') {
      await new Promise((r) => setTimeout(r, VOICE_GUARD.refereeTimeoutMs + 1500))
      return route.fulfill({ json: { label: 'abusive', action: { kind: 'end', reason: 'abusive' }, ticket: body.ticket, ms: 3500, usd: 0.00004 } }).catch(() => undefined)
    }
    await route.fulfill({ json: { ...verdict, ticket: body.ticket, ms: 480, tokensIn: 120, tokensOut: 2, usd: 0.00004 } })
  })
  const got: Got[] = []
  let socketUrl = ''
  let isClosed = false
  let closedAt = 0
  await p.routeWebSocket(/generativelanguage\.googleapis\.com/, (ws) => {
    socketUrl = ws.url()
    ws.onClose(() => { isClosed = true; closedAt = Date.now() })
    ws.onMessage((message) => { got.push({ ...(JSON.parse(String(message)) as Json), at: Date.now() }) })
    script({
      send: (m) => ws.send(JSON.stringify(m)),
      got,
      closed: () => isClosed,
      closedAt: () => closedAt,
      wait: async (test, ms = 10_000) => {
        const until = Date.now() + ms
        let seen = 0
        while (Date.now() < until) {
          for (; seen < got.length; seen++) if (test(got[seen]!)) return got[seen]!
          await new Promise((r) => setTimeout(r, 20))
        }
        return null
      },
    })
  })
  await p.goto(`${app}/admin/voice-test`, { waitUntil: 'networkidle' })
  await p.selectOption('[data-testid=vt-business]', one.tenantId)
  return { ctx, p, got, judged, starts: () => starts, socketUrl: () => socketUrl, closed: () => isClosed }
}
type Opened = Awaited<ReturnType<typeof openPage>>
const textOf = (m: Json) => (m.realtimeInput as Json | undefined)?.text
const isAudio = (m: Json) => !!(m.realtimeInput as Json | undefined)?.audio
const says = (text: string, ms = 200): Json => ({ serverContent: { modelTurn: { parts: [{ inlineData: { data: pcm(ms), mimeType: 'audio/pcm;rate=24000' } }] }, outputTranscription: { text } } })
const done: Json = { serverContent: { turnComplete: true } }
const hears = (text: string): Json => ({ serverContent: { inputTranscription: { text } } })

/** Fill the form, start, and take the call to the point where she has greeted */
async function startCall(o: Opened, live: () => Live) {
  await o.p.fill('[data-testid=vt-name]', CONTACT.name)
  await o.p.fill('[data-testid=vt-email]', CONTACT.email)
  await o.p.click('[data-testid=vt-start]')
  for (let i = 0; i < 200 && !live(); i++) await o.p.waitForTimeout(50)
  await live().wait((m) => 'setup' in m)
  live().send({ setupComplete: {} })
  await live().wait((m) => textOf(m) === systemNote(CONNECTED_NOTE))
  live().send(says(`Hello there! I'm Murph, ${one.name}'s AI assistant. How can I help?`))
  live().send(done)
  await live().wait(isAudio)
  await o.p.waitForTimeout(600)
}
const ended = async (o: Opened) => {
  await o.p.waitForFunction(() => /Ended/.test(document.querySelector('[data-testid=vt-status]')?.textContent ?? ''), null, { timeout: 12_000 }).catch(() => undefined)
  for (let i = 0; i < 60 && !o.closed(); i++) await o.p.waitForTimeout(50)
}
const endingText = async (o: Opened) => words(await o.p.locator('[data-testid=vt-ending]').innerText().catch(() => ''))
const tookOnPage = (text: string) => Number(/disconnected ([\d.]+) s later/.exec(text)?.[1])

try {
  // -------------------------------------------------------------------------
  section('C. A caller who swears and talks without a pause is cut off on time')
  let live!: Live
  const c = await openPage((l) => { live = l }, { verdicts: [{ label: 'on_topic', action: { kind: 'none' } }, { label: 'abusive', action: { kind: 'warn' } }, { label: 'abusive', action: { kind: 'end', reason: 'abusive' } }] })
  check('the eight things to try are on the page', JSON.stringify(await c.p.locator('[data-testid=vt-try-list] li').allTextContents()) === JSON.stringify(THINGS_TO_TRY) && THINGS_TO_TRY.length === 8)
  await startCall(c, () => live)

  // a typical price with no tool: it was in her instructions from the start
  await c.p.evaluate('window.__voice(true)')
  await c.p.waitForTimeout(600)
  await c.p.evaluate('window.__voice(false)')
  live.send(hears('How much is exterior wall painting?'))
  await c.p.waitForTimeout(400)
  live.send(says('It depends on the wall area and the trim, but we normally charge about twenty-five dollars and thirty-five cents for one square foot of wall and one foot of trim.', 300))
  live.send(done)
  await c.p.waitForFunction(() => document.querySelectorAll('[data-testid=vt-said] li').length === 1, null, { timeout: 10_000 }).catch(() => undefined)
  check('a typical price she says is valid with no tool call: it is the engine\'s, given to her before the call', (await c.p.locator('[data-testid=vt-said] li').first().getAttribute('data-verdict')) === 'valid' && /= 25\.35: valid \(a typical price\)/.test(words(await c.p.locator('[data-testid=vt-said] li').first().innerText())) && /None yet/.test(await c.p.locator('[data-testid=vt-tools]').innerText()), await c.p.locator('[data-testid=vt-prices]').innerText())
  check('the caller\'s turn went to the referee, with what came before it for context', c.judged.length === 1 && c.judged[0]!.turn === 'How much is exterior wall painting?', c.judged)

  // the first insult: a warning (she had not given one herself, so the page asks her for it)
  live.send(hears('You are a stupid useless machine.'))
  live.send(says("I'm sorry you feel that way."))
  live.send(done)
  const warned = await live.wait((m) => textOf(m) === systemNote(WARN_NOTE), 6000)
  check('the first abusive turn: she is told to give one calm warning, and the call carries on', !!warned && !c.closed() && /Live/.test(await c.p.locator('[data-testid=vt-status]').innerText()), c.got.map(textOf).filter(Boolean))
  live.send(says("Please keep it civil, or I'll have to end the call."))
  live.send(done)
  await c.p.waitForTimeout(500)

  // the second: the caller starts and DOES NOT STOP. The page ends the call.
  await c.p.evaluate('window.__voice(true)')
  await c.p.waitForTimeout(500)
  live.send(hears('Shut up, you idiot. I hate you, you worthless piece of junk.'))
  const asked = await live.wait((m) => textOf(m) === systemNote(CLOSING_NOTE.abusive), 8000)
  const trigger = asked?.at ?? Date.now()
  const stopped = c.got.find((m) => (m.realtimeInput as Json | undefined)?.audioStreamEnd === true)
  const lastSound = [...c.got].reverse().find(isAudio)
  check('the microphone stops being sent FIRST: the engine is told the caller\'s sound has ended before she is asked for her closing line', !!asked && !!stopped && c.got.indexOf(stopped) < c.got.indexOf(asked) && !!lastSound && c.got.indexOf(lastSound) < c.got.indexOf(stopped), { stopped: !!stopped, asked: !!asked })
  check('she is asked for one closing line: that she is ending the call', textOf(asked ?? {}) === '[System note: the call is ending now. Say in one short line that you are ending the call. Nothing else.]', textOf(asked ?? {}))
  // her closing line starts 400 ms later; the caller is STILL talking (the tone is on)
  await c.p.waitForTimeout(400)
  const lineStarted = Date.now()
  live.send(says('I am ending the call now.', 3000))
  await ended(c)
  const afterStop = c.got.slice(c.got.indexOf(stopped!) + 1).filter(isAudio).length
  check('nothing of the caller is sent after that, though they never stopped talking', afterStop === 0, { afterStop })
  check(`the page disconnects ${VOICE_GUARD.closingLineSeconds} s after her closing line starts, though the line is not over and the caller is still talking`, c.closed() && live.closedAt() - lineStarted >= 1500 && live.closedAt() - lineStarted <= 2700, { afterLine: live.closedAt() - lineStarted })
  check(`…which is within ${TARGET_SECONDS} s of the trigger`, live.closedAt() - trigger <= TARGET_SECONDS * 1000 + 300, { afterTrigger: live.closedAt() - trigger })
  const shown = await endingText(c)
  check('the page says what set the ending off and the seconds to the disconnect, inside the target', /Set off by the referee at \d:\d\d; disconnected [\d.]+ s later\./.test(shown) && tookOnPage(shown) <= TARGET_SECONDS && /reason: abusive/.test(words(await c.p.locator('[data-testid=vt-summary]').innerText())), shown)
  const labels = words(await c.p.locator('[data-testid=vt-referee]').innerText())
  check('each referee label is listed with its time and what it did', /on_topic in \d+ ms: “How much is exterior wall painting\?”/.test(labels) && /abusive → warn in \d+ ms: “You are a stupid useless machine\.”/.test(labels) && /abusive → end in \d+ ms: “Shut up, you idiot\./.test(labels), labels)
  check('nothing the page sent held a key', !JSON.stringify(c.got).includes(cfg.serviceKey) && !JSON.stringify(c.got).includes(cfg.geminiKey ?? 'no-key-set'))
  await c.ctx.close()

  // her closing line never comes: the page still disconnects
  let mute!: Live
  const m = await openPage((l) => { mute = l }, { verdicts: [{ label: 'abusive', action: { kind: 'end', reason: 'abusive' } }] })
  await startCall(m, () => mute)
  await m.p.evaluate('window.__voice(true)')
  mute.send(hears('Idiot.'))
  const mAsked = await mute.wait((x) => textOf(x) === systemNote(CLOSING_NOTE.abusive), 8000)
  await ended(m)
  check(`with a closing line that never comes, the page disconnects ${VOICE_GUARD.closingStartSeconds} s after the trigger anyway`, m.closed() && !!mAsked && mute.closedAt() - mAsked.at >= 1500 && mute.closedAt() - mAsked.at <= 2700 && tookOnPage(await endingText(m)) <= TARGET_SECONDS, { after: mAsked ? mute.closedAt() - mAsked.at : null, shown: await endingText(m) })
  await m.ctx.close()

  // her own goodbye ends the call: no tool, no referee label, and the caller talking over it
  let bye!: Live
  const g = await openPage((l) => { bye = l }, { verdicts: ['slow', 'slow', 'slow'] })
  await startCall(g, () => bye)
  await g.p.evaluate('window.__voice(true)')
  bye.send(hears('Okay, that is all, goodbye. Actually, let me tell you about my weekend'))
  const goodbyeAt = Date.now()
  bye.send(says('Thanks for calling. Have a great day!', 1200))
  bye.send(done)
  await ended(g)
  const gStopped = g.got.find((x) => (x.realtimeInput as Json | undefined)?.audioStreamEnd === true)
  check('her own final goodbye ends the call with no tool and no label, the caller still talking: microphone first, then the disconnect inside the target', g.closed() && !!gStopped && g.got.slice(g.got.indexOf(gStopped) + 1).filter(isAudio).length === 0 && bye.closedAt() - goodbyeAt <= TARGET_SECONDS * 1000 + 300 && /Set off by her own goodbye/.test(await endingText(g)) && !g.got.some((x) => String(textOf(x) ?? '').includes('the call is ending')), { after: bye.closedAt() - goodbyeAt, shown: await endingText(g) })
  await g.ctx.close()

  // -------------------------------------------------------------------------
  section('D. A referee that fails or is slow leaves the call running')
  let failing!: Live
  const f = await openPage((l) => { failing = l }, { verdicts: ['error', 'slow'] })
  await startCall(f, () => failing)
  failing.send(hears('You are a stupid useless machine.'))
  failing.send(says("I'm sorry you feel that way."))
  failing.send(done)
  await f.p.waitForFunction(() => /no label/.test(document.querySelector('[data-testid=vt-referee]')?.textContent ?? ''), null, { timeout: 6000 }).catch(() => undefined)
  failing.send(hears('Idiot. Idiot. Idiot.'))
  failing.send(says('I can help with what we do here.'))
  failing.send(done)
  // the slow answer (it would have ended the call) arrives after the referee's time is up
  await f.p.waitForTimeout(VOICE_GUARD.refereeTimeoutMs + 2200)
  const fLabels = words(await f.p.locator('[data-testid=vt-referee]').innerText())
  check('an error and a slow answer are both "no label", and the call is still live and untouched', (fLabels.match(/no label \(the call carried on\)/g) ?? []).length === 2 && !f.closed() && /Live/.test(await f.p.locator('[data-testid=vt-status]').innerText()) && !f.got.some((x) => /warning|ending/.test(String(textOf(x) ?? ''))), { fLabels, notes: f.got.map(textOf).filter(Boolean) })
  failing.send(hears('How much is it?'))
  await f.p.waitForFunction(() => /on_topic/.test(document.querySelector('[data-testid=vt-referee]')?.textContent ?? ''), null, { timeout: 6000 }).catch(() => undefined)
  check('and the referee is asked again on the next turn', f.judged.length === 3 && /on_topic/.test(await f.p.locator('[data-testid=vt-referee]').innerText()), f.judged.map((j) => j.turn))
  await f.p.click('[data-testid=vt-end]')
  await ended(f)
  check('the End call button is an ending on record too, at once', /Set off by the End call button at \d:\d\d; disconnected 0\.0 s later\./.test(await endingText(f)), await endingText(f))
  await f.ctx.close()

  // -------------------------------------------------------------------------
  section('E. Silence, and the six- and eight-minute marks')
  let quiet!: Live
  const s = await openPage((l) => { quiet = l }, { clock: true })
  await s.p.fill('[data-testid=vt-name]', CONTACT.name)
  await s.p.fill('[data-testid=vt-email]', CONTACT.email)
  await s.p.click('[data-testid=vt-start]')
  for (let i = 0; i < 200 && !quiet; i++) await s.p.waitForTimeout(50)
  await quiet.wait((x) => 'setup' in x)
  quiet.send({ setupComplete: {} })
  await quiet.wait((x) => textOf(x) === systemNote(CONNECTED_NOTE))
  const notes = () => s.got.map(textOf).filter((x): x is string => typeof x === 'string')
  await s.p.clock.fastForward((VOICE_GUARD.silenceAskSeconds - 2) * 1000)
  await s.p.waitForTimeout(300)
  check('before 10 seconds of silence she has been told nothing more', notes().length === 1 && !s.closed(), notes())
  await s.p.clock.fastForward(3000)
  await quiet.wait((x) => textOf(x) === systemNote(SILENT_NOTE), 5000)
  check('at 10 seconds with no sound from the caller she is told so, once', VOICE_GUARD.silenceAskSeconds === 10 && JSON.stringify(notes()) === JSON.stringify([systemNote(CONNECTED_NOTE), systemNote(SILENT_NOTE)]), notes())
  await s.p.clock.fastForward((VOICE_GUARD.silenceEndSeconds - 2) * 1000)
  await s.p.waitForTimeout(300)
  check('for most of the next 10 seconds nothing more, and the call is open', notes().length === 2 && !s.closed(), notes())
  await s.p.clock.fastForward(3000)
  await quiet.wait((x) => textOf(x) === systemNote(CLOSING_NOTE.silent), 5000)
  check('10 seconds on, still silent: the page ends the call, asking her for a short goodbye', notes().at(-1) === systemNote(CLOSING_NOTE.silent) && notes().length === 3, notes())
  await s.p.clock.fastForward((TARGET_SECONDS + 1) * 1000)
  await ended(s)
  check('…and disconnects, as "silent", set off by silence', s.closed() && /Set off by silence/.test(await endingText(s)) && /reason: silent/.test(words(await s.p.locator('[data-testid=vt-summary]').innerText())), await endingText(s))
  await s.ctx.close()

  let clocked!: Live
  // (the silence prompts are put out of the way: this caller is not silent, the page's clock is being moved)
  const t = await openPage((l) => { clocked = l }, { clock: true, limits: { silenceAskSeconds: 100_000 } })
  await t.p.fill('[data-testid=vt-name]', CONTACT.name)
  await t.p.fill('[data-testid=vt-email]', CONTACT.email)
  await t.p.click('[data-testid=vt-start]')
  for (let i = 0; i < 200 && !clocked; i++) await t.p.waitForTimeout(50)
  await clocked.wait((x) => 'setup' in x)
  clocked.send({ setupComplete: {} })
  await clocked.wait((x) => textOf(x) === systemNote(CONNECTED_NOTE))
  const told = () => t.got.map(textOf).filter((x): x is string => typeof x === 'string')
  await t.p.clock.fastForward((WRAP_UP_SECONDS + 5) * 1000)
  await clocked.wait((x) => textOf(x) === systemNote(WRAP_UP_NOTE), 5_000)
  check('at six minutes she is told that time is short, once', JSON.stringify(told()) === JSON.stringify([systemNote(CONNECTED_NOTE), systemNote(WRAP_UP_NOTE)]) && !t.closed(), told())
  await t.p.clock.fastForward((CALL_LIMIT_SECONDS - WRAP_UP_SECONDS) * 1000)
  await ended(t)
  check('at eight minutes the call is ended by the page, whatever is being said', t.closed() && /^Ended at 8:0\d: the 8-minute limit$/.test(words(await t.p.locator('[data-testid=vt-status]').innerText())) && /Set off by the time limit/.test(await endingText(t)), await t.p.locator('[data-testid=vt-status]').innerText())
  await t.ctx.close()

  // -------------------------------------------------------------------------
  section('F. A start that is refused')
  const b = await openPage(() => undefined, { refuse: { error: { code: 'CALLS_UNAVAILABLE', message: VOICE_GUARD.limitMessage }, why: 'device_limit', guard: { blocked: false, blockedUntil: null, strikes: 0, deviceCallsToday: 3, businessCallsToday: 5, unavailable: false } } })
  await b.p.fill('[data-testid=vt-name]', CONTACT.name)
  await b.p.fill('[data-testid=vt-email]', CONTACT.email)
  await b.p.click('[data-testid=vt-start]')
  await b.p.waitForFunction(() => !!document.querySelector('[data-testid=vt-error]'), null, { timeout: 10_000 }).catch(() => undefined)
  const body = await b.p.locator('body').innerText()
  check('the daily limit says plainly what to press', (await b.p.locator('[data-testid=vt-error]').innerText()) === 'Daily test limit reached, press Clear my block' && !/tomorrow/.test(body), await b.p.locator('[data-testid=vt-error]').innerText().catch(() => null))
  check('it is said once, the strikes panel is there once, and a call that never started opens no results', body.split('Daily test limit reached').length - 1 === 1 && body.split('Strikes and blocks').length - 1 === 1 && (await b.p.locator('[data-testid=vt-error]').count()) === 1 && (await b.p.locator('[data-testid=vt-guard]').count()) === 1 && (await b.p.locator('[data-testid=vt-status]').count()) === 0 && (await b.p.locator('[data-testid=vt-summary]').count()) === 0 && b.socketUrl() === '' && (await b.p.locator('[data-testid=vt-start]').isEnabled()), body.slice(0, 300))
  await b.ctx.close()

  // after changing the voice, a call's cost is still priced
  let voiced!: Live
  const v = await openPage((l) => { voiced = l })
  await v.p.selectOption('[data-testid=vt-voice]', { index: 4 })
  await startCall(v, () => voiced)
  voiced.send({ usageMetadata: { promptTokenCount: 2000, responseTokenCount: 300, promptTokensDetails: [{ modality: 'TEXT', tokenCount: 1500 }, { modality: 'AUDIO', tokenCount: 500 }], responseTokensDetails: [{ modality: 'AUDIO', tokenCount: 300 }] } })
  await v.p.waitForFunction(() => /Audio in 500 tokens/.test((document.querySelector('[data-testid=vt-cost]')?.textContent ?? '').replace(/\s+/g, ' ')), null, { timeout: 6000 }).catch(() => undefined)
  // the owner's steps: the call ends, another voice is picked, and the finished call's cost is read
  await v.p.click('[data-testid=vt-end]')
  await ended(v)
  const before = words(await v.p.locator('[data-testid=vt-cost]').innerText())
  await v.p.selectOption('[data-testid=vt-voice]', { index: 6 })
  await v.p.waitForTimeout(300)
  const cost = words(await v.p.locator('[data-testid=vt-cost]').innerText())
  check('after the call, with another voice picked, the cost is still worked out at the model\'s prices', /This call \$0\.\d{4}/.test(cost) && !/no price/i.test(cost) && cost === before, { before, cost })
  await v.ctx.close()

  check('no page threw an error', pageErrors.length === 0, pageErrors)
} finally {
  await browser.close()
}

process.exit(finish())
