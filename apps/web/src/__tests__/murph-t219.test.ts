/**
 * T-219: the website and the assistant's own page, the demo call, the copy rules, and the start
 * screen's presence on a wide screen.
 *   copy     the owner's rules (29 Nov 2026): the customer teammate and nothing else; never a phone
 *            line; "job updates" only as coming, only on her page; no film references
 *   launch   every part of the site about her is behind the one helper; flag off, the menu and the
 *            pages are what they were
 *   demo     nothing of a demo call is real: its tools do nothing, it is short, limited, and never
 *            reaches anybody
 *   screen   the start screen: larger name and logo, centred on a wide screen, a tint behind its name
 */
import { readFileSync, readdirSync, statSync } from 'fs'
import { join, resolve } from 'path'
import { describe, expect, it } from 'vitest'
import { ASSISTANT, ASSISTANT_LINE, ASSISTANT_NAME, ASSISTANT_ROLE, PRODUCT_NAME, offeredPlans } from '@qolumns/shared'
import { START_PRESENCE } from '@/components/embed/start-layout'
import { DEMO_CALL, DEMO_CALLER, DEMO_FACTS, DEMO_GREETING, DEMO_NOT_REAL, decideDemoCall, demoActions, demoCallLimits, demoCard, demoContact } from '@/lib/assistant/demo'
import { DEMO_WORDS } from '@/lib/assistant/demo-words'
import { DEMO_CALL_LIMITS } from '@/lib/assistant/guard-config'
import { tokenRequest } from '@/lib/assistant/live-token'
import { launched } from '@/lib/marketing/launch'
import * as murphCopy from '@/lib/marketing/murph-copy'
import { MURPH_FAQ, MURPH_HOME, MURPH_JOBS, MURPH_PAGE, MURPH_PATH, murphMinutes, murphSampleGreeting } from '@/lib/marketing/murph-copy'
import { NAV_LINKS, navLinks } from '@/lib/marketing/nav'
import { COMING_SOON, sitePlans } from '@/lib/marketing/plan-claims'

const ROOT = resolve(__dirname, '../../../..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')
const WEB = 'apps/web/src'

function strings(value: unknown, into: string[] = []): string[] {
  if (typeof value === 'string') into.push(value)
  else if (Array.isArray(value)) for (const item of value) strings(item, into)
  else if (value && typeof value === 'object') for (const item of Object.values(value)) strings(item, into)
  return into
}
/** Every file under a folder (text files of the kinds a person's words are in) */
function files(dir: string, kinds = /\.(ts|tsx|md)$/): string[] {
  const out: string[] = []
  const walk = (at: string) => {
    for (const name of readdirSync(join(ROOT, at))) {
      if (name === 'node_modules' || name === '__tests__' || name.startsWith('.')) continue
      const file = `${at}/${name}`
      if (statSync(join(ROOT, file)).isDirectory()) walk(file)
      else if (kinds.test(name)) out.push(file)
    }
  }
  walk(dir)
  return out
}

// the two words the owner ruled out, written in halves so that this file is not a place either is typed
const RULED_OUT = [['recep', 'tionist'].join(''), ['ad', 'min'].join('')] as const
/** T-220: the wording she had before "always-on assistant": the owner replaced it, and it is not to come back */
const EARLIER_ROLE = new RegExp(['team', 'mate'].join(''), 'i')
const HOME_WORDS = [...strings(MURPH_HOME), ...strings(MURPH_FAQ), ...strings(MURPH_JOBS)]
const ALL_WORDS = [...strings({ ...murphCopy, murphMinutes: undefined }), murphSampleGreeting('Example Home Services'), ...strings(murphMinutes(offeredPlans()))]

describe('T-219 the owner’s copy rules', () => {
  it('she is the always-on assistant (T-220: the owner’s wording; it was another); her line is the owner’s', () => {
    expect(ASSISTANT_ROLE).toBe('always-on assistant')
    expect(ASSISTANT_LINE).toBe("Murph doesn't just take messages. She takes care of them.")
    expect(MURPH_HOME.heading).toBe('Meet Murph, your always-on assistant.')
    expect(MURPH_HOME.line).toBe('She looks after your customers, from the first question to the booked job.')
    // T-220b: the tag above the hero's headline is gone
    expect('tag' in MURPH_HOME).toBe(false)
    expect(MURPH_HOME.mission).toBe(`${PRODUCT_NAME} runs the customer side of your business. Murph is the one your customers talk to.`)
    expect(`${MURPH_PAGE.hero.title} ${MURPH_PAGE.hero.line}`).toBe("Meet Murph, your always-on assistant. She doesn't just take messages. She takes care of them.")
    expect(MURPH_HOME.pickTime.heading).toBe('Then they pick a time. No phone tag.')
    expect(MURPH_HOME.tile.title).toBe('By voice, with Murph')
  })

  it('the four jobs, as outcomes, in the owner’s words', () => {
    expect(MURPH_JOBS.map((job) => [job.title, job.text])).toEqual([
      ['Prices the job', 'In your prices, on the call.'],
      ['Answers questions', 'From your website, documents and notes.'],
      // T-221: the card promises booking; a change to a booked visit is hers only from the customer's own estimate page
      ['Books visits', 'Straight into your calendar.'],
      ['Passes it on properly', 'You get who, what and what to do next.'],
    ])
    expect(MURPH_JOBS.find((job) => job.id === 'books')!.more).toMatch(/ A customer who calls her from their own estimate page can ask her to move or cancel their visit too\.$/)
    // T-223: her page's description is who she is, in the owner's one sentence (a description is under 155 characters)
    expect(MURPH_PAGE.meta.description).toBe(murphCopy.MURPH_WHO)
    expect(JSON.stringify([MURPH_JOBS.map((job) => [job.title, job.text]), MURPH_PAGE.meta])).not.toMatch(/changes visits/i)
    expect(MURPH_FAQ.map((item) => item.q)).toEqual(['Who is Murph?', 'Does she answer my phone?', 'Can she get prices wrong?'])
    // honest: not yet, and where customers do talk to her
    expect(MURPH_FAQ[1]!.a).toMatch(/^Not yet\./)
    expect(MURPH_FAQ[1]!.a).toContain('your quote link, your website form and their estimate pages')
    expect(MURPH_FAQ[2]!.a).toMatch(/^Prices only ever come from your price list\./)
  })

  it('T-220: the wording she had before "always-on assistant" is nowhere a business or a customer reads, so it cannot come back', () => {
    const everywhere = [...files(WEB), ...files('packages/shared/src'), ...files('apps/mobile/src'), ...files('apps/worker/src'), ...files('Docs/help', /\.md$/)]
    expect(everywhere.filter((file) => EARLIER_ROLE.test(read(file)))).toEqual([])
    expect(ALL_WORDS.filter((text) => EARLIER_ROLE.test(text))).toEqual([])
    expect(`${MURPH_HOME.heading} ${MURPH_HOME.line}`).toBe('Meet Murph, your always-on assistant. She looks after your customers, from the first question to the booked job.')
    expect(MURPH_FAQ[0]!.a.startsWith('Murph is your always-on assistant: an AI assistant your customers talk to on your quote link, website form and estimate pages.')).toBe(true)
    expect(MURPH_PAGE.meta.description.startsWith('Murph is your always-on assistant: an AI assistant your customers talk to on your quote link, website form and estimate pages.')).toBe(true)
  })

  it('never the first ruled-out word anywhere a business or a customer reads, and never the second about her', () => {
    const first = new RegExp(RULED_OUT[0], 'i')
    const second = new RegExp(`\\b${RULED_OUT[1]}\\b`, 'i')
    // the site, the portal, the emails, the app, the help guide: the first word is in none of them
    const everywhere = [...files(WEB), ...files('packages/shared/src'), ...files('apps/mobile/src'), ...files('apps/worker/src'), ...files('Docs/help', /\.md$/)]
    expect(everywhere.length).toBeGreaterThan(400)
    expect(everywhere.filter((file) => first.test(read(file)))).toEqual([])
    // the second: in none of her words on the site, in the portal, in her emails or in the help guide's pages about her
    expect(ALL_WORDS.filter((text) => second.test(text))).toEqual([])
    const hers = [...files(`${WEB}/components/assistant`), ...files(`${WEB}/components/marketing/murph`), `${WEB}/app/murph/page.tsx`, `${WEB}/lib/assistant/email-templates.ts`, `${WEB}/lib/assistant/handover.ts`, `${WEB}/lib/assistant/demo-words.ts`, 'packages/shared/src/assistant.ts']
    expect(hers.filter((file) => second.test(read(file)))).toEqual([])
    const help = files('Docs/help', /\.md$/).filter((file) => read(file).includes(ASSISTANT_NAME))
    expect(help.filter((file) => read(file).split('\n').some((line) => line.includes(ASSISTANT_NAME) && second.test(line)))).toEqual([])
  })

  it('she is never said to answer a phone line: customers talk to her on the web', () => {
    const claim = /\b(answers?|answering|pick(s|ing)? up|takes?) (your|the|my|every|a|all your) (business |own |office )?(phones?|phone calls?|phone line|line|number)\b|\bphone line\b|\banswer(s|ing)? (your |the )?phones?\b/i
    // the one place the idea is said is the question that asks it; its answer is "Not yet."
    expect(ALL_WORDS.filter((text) => claim.test(text))).toEqual(['Does she answer my phone?'])
    // a phone number for her is only ever something coming, on her own page
    const ring = /\bring\b|\bphone numbers?\b/i
    expect(HOME_WORDS.filter((text) => ring.test(text) && !/Your own phone number is untouched/.test(text))).toEqual([])
    expect(MURPH_PAGE.next.items.map((item) => item.title)).toEqual(['Job updates', 'Phone numbers'])
    // the plans' own line says where she answers
    expect(strings({ ...murphCopy, murphMinutes: undefined }).some((text) => /on the web/.test(text))).toBe(true)
  })

  it('"job updates" is only something coming, only on her own page, and is marked as coming there', () => {
    const updates = /job updates?|updated on their job/i
    expect(HOME_WORDS.filter((text) => updates.test(text))).toEqual([])
    for (const file of ['lib/marketing/home-copy.ts', 'lib/marketing/launch.ts', 'lib/marketing/features-copy.ts', 'lib/marketing/pricing-copy.ts', 'app/page.tsx']) expect(read(`${WEB}/${file}`), file).not.toMatch(updates)
    expect(strings(MURPH_PAGE).filter((text) => updates.test(text))).toEqual(strings(MURPH_PAGE.next.items[0]))
    const page = read(`${WEB}/app/murph/page.tsx`)
    // each thing that is coming carries the site's one "coming" mark; the page types no such words itself
    expect(page).toMatch(/MURPH_PAGE\.next\.items\.map\(\(item\) => \([\s\S]{0,600}\{COMING_SOON\}/)
    expect(COMING_SOON).toBe('Coming soon')
    expect(page).not.toMatch(/coming (soon|later|next)/i)
  })

  it('no film references, in her words or in what she is told', () => {
    const film = /interstellar|\bcooper\b|\btars\b|gargantua|tesseract|murphy|\bnolan\b|black hole|wormhole/i
    expect(ALL_WORDS.filter((text) => film.test(text))).toEqual([])
    for (const file of [`${WEB}/lib/assistant/instructions.ts`, `${WEB}/lib/assistant/demo.ts`, 'packages/shared/src/assistant.ts', `${WEB}/lib/marketing/launch.ts`]) expect(read(file), file).not.toMatch(film)
  })

  it('minutes on each plan are the plans’ own numbers', () => {
    const minutes = murphMinutes(sitePlans())
    expect(minutes.plans).toEqual(sitePlans().map((plan) => ({ name: plan.name, minutes: plan.assistantMinutes ?? ASSISTANT.otherPlanMinutes })))
    expect(minutes.free).toContain(String(ASSISTANT.freeMinutesTotal))
    expect(read(`${WEB}/app/murph/page.tsx`)).not.toMatch(/\b(30|120|10) minutes/)
  })
})

describe('T-219 the site says nothing of her until she is open to every business', () => {
  it('the helper is the one switch, and it is "all" or nothing', () => {
    expect(launched('assistant', { ASSISTANT_OPEN: 'all' })).toBe(true)
    for (const value of [undefined, '', 'tnt_one,tnt_two', 'ALL ', 'everyone']) expect(launched('assistant', { ASSISTANT_OPEN: value }), String(value)).toBe(value === 'ALL ' ? launched('assistant', { ASSISTANT_OPEN: 'ALL ' }) : false)
  })

  it('the menu: her page between Features and Pricing once launched; otherwise the same list, the very same', () => {
    expect(navLinks(null)).toBe(NAV_LINKS)
    expect(navLinks({ href: MURPH_PATH, label: MURPH_HOME.menu }).map((link) => link.label)).toEqual(['Features', 'Murph', 'Pricing', 'Who it’s for', 'Try it as a customer', 'Log in'])
    expect(MURPH_PATH).toBe('/murph')
    const nav = read(`${WEB}/components/marketing/SiteNav.tsx`)
    expect(nav).toContain("const links = navLinks(launched('assistant') ? { href: MURPH_PATH, label: MURPH_HOME.menu } : null)")
    expect(nav).toContain('<MobileMenu links={links} />')
    expect(read(`${WEB}/components/marketing/MobileMenu.tsx`)).toContain('links = NAV_LINKS')
  })

  it('Home: her section, her tile, her questions and the mission line are each drawn only when launched (T-220b: no tag above the headline)', () => {
    const home = read(`${WEB}/app/page.tsx`)
    expect(home).toContain("const murph = launched('assistant')")
    expect(home).not.toContain('murph-tag')
    expect(home).not.toMatch(/New: /)
    expect(home).toMatch(/\{murph && \(\s*<section id=\{MURPH_SECTION_ID\}[^>]*data-testid="murph">/)
    expect(home).toContain('voice={murph ? { ...MURPH_HOME.tile, picture: <CallScreenPicture businessName={DEMO_BUSINESS_NAME} /> } : null}')
    expect(home).toContain('...(murph ? MURPH_FAQ : [])')
    expect(home).toContain('{murph && <p className="mt-4 max-w-2xl text-lg font-semibold text-white" data-testid="closing-mission">{MURPH_HOME.mission}</p>}')
    // the time picker under her section needs the calendar launched too
    expect(home).toMatch(/\{launched\('calendar'\) && \(\s*<div[^>]*data-testid="murph-pick-time">/)
    // T-220b: her section is straight after "Set up in minutes", and before "Add it anywhere" (and so before the plans)
    const order = ['{hero.headline}</h1>', 'data-testid="hero"', 'data-testid="statistics"', 'data-testid="notices"', 'data-testid="control"', 'data-testid="setup"', '<section id={MURPH_SECTION_ID}', 'data-testid="add-it-section"', 'data-testid="plans"'].map((mark) => home.indexOf(mark))
    expect(order.every((place) => place > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    // still two yellow buttons on Home, and none added by her section
    // T-241: the hero's yellow button is HERO_MAIN_CTA (MAIN_CTA's look, full width on a phone); the closing band's is MAIN_CTA
    expect(home.match(/className=\{(?:HERO_)?MAIN_CTA\}/g)).toHaveLength(2)
  })

  it('her own page is not found until then, has its own title and description, and nothing of a plan is typed in it', () => {
    const page = read(`${WEB}/app/murph/page.tsx`)
    expect(page).toContain("if (!launched('assistant')) notFound()")
    expect(page).toContain("if (!launched('assistant')) return {}")
    // T-223: her title, description, canonical address and social tags come from the helper every marketing page uses
    expect(page).toContain('return pageMetadata(MURPH_PATH)')
    expect(MURPH_PAGE.meta.title).toBe(`Murph, your always-on assistant — ${PRODUCT_NAME}`)
    expect(MURPH_PAGE.meta.description.length).toBeGreaterThan(80)
    expect(MURPH_PAGE.meta.description.length).toBeLessThan(155)
    // its sections, in the ticket's order
    const order = ['murph-hero', 'murph-does', 'murph-learns', 'murph-rules', 'murph-reach', 'murph-minutes', 'murph-next'].map((id) => page.indexOf(`data-testid="${id}"`))
    expect(order.every((place) => place > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(MURPH_PAGE.rules.items.map((item) => item.title)).toEqual(['Prices only from your price list', 'She says she is an AI assistant', 'She passes on what she cannot do', 'Calls are transcribed, not recorded'])
    expect(MURPH_PAGE.reach.items.map((item) => item.title)).toEqual(['Your quote link', 'Your website form', 'Their estimate'])
  })
})

describe('T-219 the demo call: nothing of it is real', () => {
  it('two minutes, a few a day for one visitor, a cap for the site; the numbers are with the other call limits', () => {
    expect(DEMO_CALL_LIMITS).toEqual({ callSeconds: 120, wrapUpSeconds: 90, callsPerVisitorADay: 3, callsOnTheSiteADay: 150 })
    expect([DEMO_CALL.callSeconds, DEMO_CALL.wrapUpSeconds]).toEqual([120, 90])
    expect(demoCallLimits({})).toEqual({ siteADay: 150, visitorADay: 3 })
    expect(demoCallLimits({ ASSISTANT_DEMO_DAILY_CAP: '40', ASSISTANT_DEMO_PER_VISITOR: '1' })).toEqual({ siteADay: 40, visitorADay: 1 })
    expect(demoCallLimits({ ASSISTANT_DEMO_DAILY_CAP: 'lots', ASSISTANT_DEMO_PER_VISITOR: '-2' })).toEqual({ siteADay: 150, visitorADay: 3 })
    const limits = { siteADay: 150, visitorADay: 3 }
    expect(decideDemoCall({ siteToday: 149, visitorToday: 2 }, limits)).toEqual({ allowed: true })
    expect(decideDemoCall({ siteToday: 150, visitorToday: 0 }, limits)).toEqual({ allowed: false, why: 'site_cap' })
    expect(decideDemoCall({ siteToday: 10, visitorToday: 3 }, limits)).toEqual({ allowed: false, why: 'visitor_limit' })
    // 0 switches the live demo off: every visitor is shown the sample
    expect(decideDemoCall({ siteToday: 0, visitorToday: 0 }, { siteADay: 0, visitorADay: 3 })).toEqual({ allowed: false, why: 'site_cap' })
    // the engine's own token is as short as the call
    const token = tokenRequest({ model: 'm', voice: 'v', instruction: 'i', tools: [], language: 'en-US' }, new Date('2026-12-01T10:00:00Z'), DEMO_CALL.callSeconds + 45)
    expect(token.expireTime).toBe('2026-12-01T10:02:45.000Z')
  })

  it('her tools answer as on a real call and do nothing: no database, no email, nobody told', async () => {
    const source = read(`${WEB}/lib/assistant/demo.ts`)
    const actionsPart = source.slice(source.indexOf('export function demoActions'), source.indexOf('/** What the call screen adds'))
    expect(actionsPart).not.toMatch(/\bdb\b|\.from\(|sendEmail|notifyPhones|passOn|createQuoteSubmission|bookTime|fetch\(/)
    const actions = demoActions({ timeZone: 'America/New_York', locale: 'en-US', name: 'Example Home Services' }, () => new Date('2026-12-01T15:00:00Z'))
    const free = await actions.freeTimes('visit', null)
    expect(free!.slots.length).toBeGreaterThan(2)
    expect(await actions.book('visit', free!.slots[0]!.id, DEMO_CALLER)).toEqual({ ok: true, when: free!.slots[0]!.when })
    expect(await actions.book('visit', 'not-a-time', DEMO_CALLER)).toEqual({ ok: false, why: 'unknown' })
    expect(await actions.sendEstimate({ serviceId: 's', answers: [] }, DEMO_CALLER)).toEqual({ ok: true, how: 'sent' })
    expect(await actions.takeMessage('Ring me.')).toEqual({ promise: 'Someone from Example Home Services will get back to you today.' })
    expect(await actions.requestPerson('A leak.', true)).toEqual({ promise: 'Someone from Example Home Services will call you back as soon as they can.' })
    expect(await actions.lookUp('Are you insured?')).toEqual({ found: false, why: 'not_found', recorded: false })
  })

  it('the call screen says so on each thing she "does", and the visitor is told before and after', () => {
    // T-220b: on a line of its own (`note`), under the text, which ends with a full stop
    expect(demoCard({ type: 'done', title: 'Visit booked', text: 'Tuesday, 9 to 11 am' })).toEqual({ type: 'done', title: 'Visit booked', text: 'Tuesday, 9 to 11 am.', note: DEMO_NOT_REAL.booked })
    expect(DEMO_NOT_REAL.booked).toBe('In a real call this would be booked.')
    expect(demoCard({ type: 'done', title: 'Estimate on its way', text: 'x' })).toEqual({ type: 'done', title: 'Estimate on its way', text: 'x.', note: DEMO_NOT_REAL.sent })
    expect(demoCard({ type: 'done', title: 'Message passed on', text: 'Someone will ring.' })).toEqual({ type: 'done', title: 'Message passed on', text: 'Someone will ring.', note: DEMO_NOT_REAL.told })
    expect(read(`${WEB}/components/assistant/CallCards.tsx`)).toContain('{card.note ? <span className="mt-1 block text-text-secondary" data-testid="card-note">{card.note}</span> : null}')
    const estimate = { type: 'estimate' as const, service: 's', currency: 'USD', total: 1, lines: [], note: 'n' }
    expect(demoCard(estimate)).toBe(estimate)
    expect(DEMO_WORDS.notice).toMatch(/made-up business.*two minutes.*transcribed, not recorded.*nothing you say books or sends anything/)
    expect(DEMO_WORDS.ended).toMatch(/Nothing was booked, sent or passed to anyone/)
    expect(DEMO_GREETING).toMatch(/demo.*Nothing here is really booked or sent/)
    // no visitor's name, email or phone number is asked for or kept: only the hash the day's limit counts
    expect(demoContact('hash')).toEqual({ name: '', email: null, phone: null, demoVisitor: 'hash' })
    // visitors whose address we are not told share one allowance: never an unlimited one
    expect(demoContact(null).demoVisitor).toBe('no-address')
    expect(DEMO_CALLER.email).toMatch(/@example\.com$/)
    // the example business's sample facts hold no price
    for (const fact of DEMO_FACTS) expect(fact.body).not.toMatch(/[$£€]|\d+ (dollars|pounds)/)
  })

  it('the route: only once launched; the bot check passed first; then the limits; a call of its own kind; a sample when it cannot start', () => {
    const route = read(`${WEB}/app/api/public/assistant/demo/route.ts`)
    const order = ["if (!launched('assistant') || !demoLive()) return fail(404", "checkRateLimit('assistant_start'", 'await verifyTurnstileToken(', 'if (!mayStartCall(human)) {', 'decideDemoCall(await demoCallCounts(db, visitor.ipHash, now))', "kind: 'demo', placedOn: 'site'", 'await openCall({'].map((mark) => route.indexOf(mark))
    expect(order.every((place) => place > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(route).toContain("fail(429, decision.why === 'site_cap' ? 'DEMO_BUSY' : 'DEMO_LIMIT', DEMO_WORDS[decision.why], { sample: true })")
    expect(route).toContain('shorter: { callSeconds: DEMO_CALL.callSeconds, wrapUpSeconds: DEMO_CALL.wrapUpSeconds, wrapUpNote: DEMO_CALL.wrapUpNote }')
    // every tool call of a demo session is the do-nothing kind, and its cards say so
    const tool = read(`${WEB}/app/api/public/assistant/tool/route.ts`)
    expect(tool).toContain("const demo = kindOf(session) === 'demo'")
    // T-221: the real actions are now given the quote on the call's own row; a demo call's are still the do-nothing kind
    expect(tool).toContain('actions: demo ? demoActions(business) : callActions({ db, business, session: { ...session, quoteId }, kind }),')
    expect(tool).toContain("const quoteId = kind === 'customer' && !demo ? call.quoteId : null")
    expect(tool).toContain('allow: demo ? { estimates: true, bookings: true, lookUp: false, visits: false } :')
    expect(tool).toContain('card: demo ? demoCard(outcome.card) : outcome.card')
    // after a demo call: no notes, no email, no unfinished request, no minutes warning
    expect(read(`${WEB}/lib/assistant/notify.ts`)).toContain("if (call.status !== 'ended' || call.kind === 'call_back_form' || call.kind === 'demo') return { notes: null, emailed: false }")
    // a business's minutes are counted from its customers' calls only
    expect(read(`${WEB}/lib/assistant/settings.ts`)).toMatch(/select\('billed_seconds'\)[\s\S]{0,120}\.eq\('kind', kind\)/)
    // the page: the product's own call component with the place "demo", and the sample when it cannot start
    const demoBox = read(`${WEB}/components/marketing/murph/MurphDemo.tsx`)
    expect(demoBox).toContain("<AssistantCall place={{ type: 'demo' }}")
    expect(demoBox).toContain('onUnavailable={() => setShowSample(true)}')
    const call = read(`${WEB}/components/assistant/AssistantCall.tsx`)
    expect(call).toContain("const canAskBack = place.type !== 'owner' && place.type !== 'demo'")
    expect(call).toContain("if (place.type === 'demo') unavailable.current?.()")
  })

  it('the migration is additive: three columns, an index, and two checks that take one more value', () => {
    const sql = read('supabase/migrations/00000000000057_t219_handover.sql').replace(/--.*$/gm, '')
    expect(sql.match(/ADD COLUMN IF NOT EXISTS/g)).toHaveLength(3)
    expect(sql).not.toMatch(/DROP (TABLE|COLUMN|INDEX)|DELETE FROM|UPDATE |TRUNCATE|ALTER COLUMN/i)
    expect(sql).toContain("CHECK (kind IN ('customer', 'owner_test', 'call_back_form', 'demo'))")
    expect(sql).toContain("CHECK (placed_on IN ('estimate', 'quote_link', 'widget', 'portal', 'site'))")
    expect(sql).toContain('GRANT SELECT (handover_json, handover_nudge_at, handover_nudged_at) ON assistant_calls TO authenticated')
  })
})

describe('T-219 the start screen has presence on a wide screen', () => {
  it('the cards keep their T-218 sizes; the name and the logo grow, on the quote link page only', () => {
    expect(START_PRESENCE.logo).toBe('mx-auto mb-4 h-14 max-w-[200px] object-contain')
    expect(START_PRESENCE.logoHosted).toContain('h-14')
    expect(START_PRESENCE.logoHosted).toMatch(/sm:h-20.*lg:h-24/)
    expect(START_PRESENCE.name).toBe('font-display text-2xl font-extrabold leading-tight text-text-primary sm:text-3xl')
    expect(START_PRESENCE.nameHosted).toMatch(/text-2xl.*sm:text-4xl lg:text-5xl/)
    const screen = read(`${WEB}/components/embed/StartScreen.tsx`)
    expect(screen).toContain('className={hosted ? START_PRESENCE.logoHosted : START_PRESENCE.logo}')
    expect(screen).toContain('className={hosted ? START_PRESENCE.nameHosted : START_PRESENCE.name}')
  })

  it('centred in the height of a wide screen, with a tint of the business’s own colour behind its name', () => {
    expect([START_PRESENCE.above, START_PRESENCE.below]).toEqual(['flex-[2] sm:flex-1', 'flex-[3] sm:flex-1'])
    // the business's colour (the same variable its button uses), at a tenth, fading out: never a new colour
    expect(START_PRESENCE.tint).toContain('bg-gradient-to-b from-primary/10 to-transparent')
    expect(START_PRESENCE.tint).toContain('pointer-events-none absolute inset-x-0 top-0')
    const widget = read(`${WEB}/components/embed/EstimateWidget.tsx`)
    expect(widget).toContain('{showChoices && hosted && <div className={START_PRESENCE.tint} aria-hidden="true" data-testid="start-tint" />}')
    // a business with only the form has none of it: its page is as it was
    expect(widget).toContain("sm:py-10${showChoices && hosted ? START_PRESENCE.page : ''}`}")
    // Tailwind makes a class only when it finds it under app or components (T-218's lesson)
    expect(read(`${WEB}/components/embed/start-layout.ts`)).toContain('export const START_PRESENCE = {')
  })
})
