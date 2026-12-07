/**
 * T-217: the start screen, a visit booked without an estimate, the website's launch rule, and the
 * small fixes. What these hold:
 *   start      one choice = straight to the form, exactly as before; the estimate is always first;
 *              the demo, a business trying its own form and a link to one service never see it
 *   ask        "Ask about my quote" answers the same whatever was found, and matches an address
 *              only exactly
 *   visit      what a visit needs; it is booked by the one engine every booking uses; its own
 *              link opens that booking and no other; the two new Availability settings
 *   site       a section is on the site only when its switch is "all"
 *   logo       56 px tall, its shape kept, never larger than the picture itself
 *   refused    an email the service refused is never "sent", is shown, and is tried once more
 *   re-read    one job a business, spread out, a failure tried again
 */
import { readFileSync } from 'fs'
import { join, resolve } from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ASSISTANT_NAME, BUSINESS_LOGO_EMAIL_HEIGHT, BUSINESS_LOGO_EMAIL_MAX_WIDTH, businessLogoBlock, imageSize, logoEmailSize, logoSizeOf, offeredPlans } from '@qolumns/shared'
import { ASK_MOST_QUOTES, askAddress, exactly, generateQuoteLinksEmailHtml } from '@/lib/ask-quote'
import { CALENDAR, checkAvailability, defaultAvailability, availabilityFromRow, availabilityToRow } from '@/lib/calendar/availability'
import { bookingToken, bookingTokenMatches, bookingUrl, checkVisit, hasOwnLink, visitNeeded, visitNote, visitsAllowed } from '@/lib/calendar/visits'
import { changeNote } from '@/lib/calendar/notify'
import { generateBookingEmailHtml, generateVisitBookedEmailHtml } from '@/lib/calendar/email-templates'
import { checkContact } from '@/lib/contact-rules'
import { LAUNCH_COPY, launchSections, launched, launchedFeatures, minutesSentence, openToAll, tradeLines } from '@/lib/marketing/launch'
import { planAssistantLine, planCalendarLine, planLines } from '@/lib/marketing/plan-claims'
import { compareGroups } from '@/lib/marketing/pricing-copy'
import { REFUSED_WORDS, emailOutcome, emailProblem, refusalOf, retryDue, sendEmail } from '@/lib/postmark'
import { RATE_LIMITS } from '@/lib/rate-limit-config'
import { ASK_ANSWER, START_CHOICES, START_WORDS, hasStartScreen, isStartChoice, opensOnStart, startChoices } from '@/lib/start-screen'
import { REREADS_PER_DAY, RETRY_WITHIN_DAYS } from '@/lib/assistant/notify'

const ROOT = resolve(__dirname, '../../../..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
const contact = (c: { name: string; email: string; phone: string }) => checkContact(c, 'both')
const SECRET = { SUPABASE_SERVICE_ROLE_KEY: 'a-server-only-value' }

describe('T-217 the start screen: when there is one, and what is on it', () => {
  // T-218 changed the rule: "Ask about my quote" is no longer a choice (start-t218.test.ts holds the new rule whole)
  it('one choice is no start screen: a business with only the form goes straight to the form', () => {
    const only = startChoices({ assistant: false, visit: false })
    expect(only).toEqual(['estimate'])
    expect(hasStartScreen(only)).toBe(false)
    expect(opensOnStart(null, {})).toBe(false)
    expect(opensOnStart(undefined, {})).toBe(false)
    expect(opensOnStart({ choices: ['estimate'] }, {})).toBe(false)
  })

  it('"Get an instant estimate" is always first, and each other choice is there only when it can be used', () => {
    expect([...START_CHOICES]).toEqual(['estimate', 'talk', 'visit'])
    expect(startChoices({ assistant: true, visit: true })).toEqual(['estimate', 'talk', 'visit'])
    expect(startChoices({ assistant: false, visit: true })).toEqual(['estimate', 'visit'])
    expect(startChoices({ assistant: true, visit: false })).toEqual(['estimate', 'talk'])
    expect(isStartChoice('visit')).toBe(true)
    expect(isStartChoice('pay')).toBe(false)
    // her name on the choice is the one constant
    expect(START_WORDS.talk.title(ASSISTANT_NAME)).toBe(`Talk to ${ASSISTANT_NAME}`)
    expect(START_WORDS.estimate.title(ASSISTANT_NAME)).toBe('Get an instant estimate')
  })

  it('never on the demo, for a business trying its own form, or for a link to one service or to the conversation', () => {
    const start = { choices: ['estimate', 'talk', 'visit'] as const } as never
    expect(opensOnStart(start, {})).toBe(true)
    expect(opensOnStart(start, { demo: true })).toBe(false)
    expect(opensOnStart(start, { ownTest: true })).toBe(false)
    expect(opensOnStart(start, { serviceId: 'svc_a' })).toBe(false)
    expect(opensOnStart(start, { mode: 'conversational' })).toBe(false)
  })

  it('the page is told of a start screen only when there is one: the key is absent otherwise, and it is last', () => {
    const route = code('apps/web/src/lib/widget-config.ts')
    expect(route).toContain('...(start && { start }),\n    },\n  }')
    const reader = code('apps/web/src/lib/start-screen-server.ts')
    expect(reader).toContain('if (tenant?.is_demo) return null')
    // what is told, and whether anything is, is the rule's own answer (T-218: `startAnswer`)
    expect(reader).toContain('return startAnswer(')
    // each part is asked of the module that owns it
    expect(reader).toContain('assistantForCustomer(db, tenantId)')
    expect(reader).toContain('visitsFor(db, tenantId)')
    expect(reader).toContain("assistant: assistant?.available === true")
    // the rule the page reads is free of anything of the server's
    expect(code('apps/web/src/lib/start-screen.ts')).not.toMatch(/supabase|next\/|process\.env|@\/lib\/(assistant|calendar)/)
  })

  it('the form is the form: for a business with no start screen the card draws exactly what it drew', () => {
    // (read as written: the form holds `image/*`, which a comment-stripper would take for the start of a comment)
    const widget = read('apps/web/src/components/embed/EstimateWidget.tsx')
    // everything the start screen adds is behind `start` or `flows`, both null for a business with only the form and no quote sent
    expect(widget).toContain("const start = widgetData?.start && opensOnStart(widgetData.start, { serviceId, mode: displayMode, demo: isDemo, ownTest }) ? widgetData.start : null")
    expect(widget).toContain("const flows = start ?? (askOffered ? (widgetData?.start ?? null) : null)")
    expect(widget).toContain("{flows && view !== 'form' && widgetData && step !== 'loading' && step !== 'error' ? (")
    expect(widget).toContain("{start && step !== 'loading' && step !== 'error' && step !== 'success' && step !== 'submitting' && (")
    expect(widget).toContain("const [view, setView] = useState<StartView>('form')")
    // the choices open once: settings read a second time never send a visitor who has picked back to them
    expect(widget).toContain("if (!openedOnce.current && opensOnStart(data.start, { serviceId, mode: displayMode, demo: isDemo, ownTest })) setView('start')")
    // going back returns to the choices, and the form (kept in this component's own state) is not made again
    expect(widget).toContain("window.history.pushState({ startView: next }, '')")
    expect(widget).toContain("window.addEventListener('popstate', onPop)")
    // which choice was picked goes to the form's existing count
    expect(widget).toContain("event: 'start_choice', mode: 'form', metadata: { choice, place: hosted ? 'quote_link' : 'widget' }")
    const analytics = code('apps/web/src/app/api/public/widget/analytics/route.ts')
    expect(analytics).toContain("body.event === 'start_choice' && !isStartPick(body.metadata?.choice)")
  })
})

describe('T-217 "Ask about my quote" never says whether it found anything', () => {
  it('the answer is one sentence, the same for everyone, and says nothing of any quote', () => {
    expect(ASK_ANSWER).toMatch(/^If we have quotes for that email address/)
    const route = code('apps/web/src/app/api/public/ask-quote/route.ts')
    // one way out once the request is well formed: the same answer
    expect(route).toContain("const same = () => NextResponse.json({ ok: true, message: ASK_ANSWER })")
    expect(route.match(/return same\(\)/g)).toHaveLength(1)
    // nothing the search found reaches the answer: its result is not even kept
    expect(route).toContain('await sendQuoteLinks(db, row.tenant_id, email)')
    expect(route).not.toMatch(/const \w+ = await sendQuoteLinks|found|sent:/)
    // and it is answered no sooner than a fixed moment, found or not
    expect(route).toContain('const left = ANSWER_AFTER_MS - (Date.now() - started)')
    // counted by visitor, by business and by the address asked for
    expect(route).toContain("checkPublicRateLimit('ask_quote', { ip, tenantKey })")
    expect(route).toContain("checkRateLimit('ask_quote_address', { key: `${tenantKey}:${emailKey(email)}` })")
    expect(RATE_LIMITS.ask_quote_address).toEqual([{ seconds: 3600, perIp: 1000, perKey: 3 }])
    expect(RATE_LIMITS.ask_quote[0]).toMatchObject({ seconds: 60, perIp: 3 })
  })

  it('an address is matched exactly: nothing in it is read as "anything"', () => {
    expect(askAddress('  Dana.Reyes@Example.com ')).toBe('dana.reyes@example.com')
    for (const bad of ['', 'dana', 'dana@', '@example.com', 'a b@example.com', 7, null, `${'a'.repeat(250)}@example.com`]) expect(askAddress(bad), String(bad)).toBeNull()
    expect(exactly('dana_reyes%@example.com')).toBe('dana\\_reyes\\%@example.com')
    expect(exactly('a\\b@example.com')).toBe('a\\\\b@example.com')
    const search = code('apps/web/src/lib/ask-quote.ts')
    expect(search).toContain(".filter('customer_json->>email', 'ilike', exactly(email))")
    // this business's quotes only, sent ones only, never a test
    expect(search).toContain(".eq('tenant_id', tenantId)")
    expect(search).toContain(".eq('is_test', false)")
    expect(search).toContain(".in('status', [...SENT_STATUSES])")
    expect(ASK_MOST_QUOTES).toBe(5)
  })

  it('the email lists the customer\'s own quotes with a link each, and says what to do if they did not ask', () => {
    const html = generateQuoteLinksEmailHtml({ businessName: 'Harlow & Sons', quotes: [{ service: 'Fence <repair>', sent: '12 November 2026', total: '$1,250.00', url: 'https://app.example/q/qte_1?token=abc' }, { service: 'Gate', sent: '3 November 2026', total: null, url: 'https://app.example/q/qte_2?token=def' }] })
    expect(html).toContain('Your quotes from Harlow &amp; Sons')
    expect(html).toContain('Fence &lt;repair&gt;')
    expect(html).toContain('Sent 12 November 2026 &middot; $1,250.00')
    expect(html).toContain('href="https://app.example/q/qte_1?token=abc"')
    expect(html).toContain('If you did not ask for this, you can ignore it')
    expect(generateQuoteLinksEmailHtml({ businessName: 'Harlow', quotes: [{ service: 'Gate', sent: 'x', total: null, url: 'u' }] })).toContain('Your quote from Harlow')
  })
})

describe('T-217 a visit booked without an estimate', () => {
  const good = { name: 'Dana Reyes', email: 'dana@example.com', phone: '(555) 201-3434', address: '12 Elm Street, Springfield', note: 'The side gate sticks.', serviceId: 'svc_a', window: { start: '2026-12-01T13:00:00.000Z', end: '2026-12-01T15:00:00.000Z' } }

  it('the two Availability settings: on by default, 30, 45 or 60 minutes, 60 by default', () => {
    expect([...CALENDAR.visitLengths]).toEqual([30, 45, 60])
    expect(defaultAvailability()).toMatchObject({ visitsBookable: true, visitMinutes: 60 })
    // a page from before the settings sends neither: the defaults
    const older: Record<string, unknown> = { ...defaultAvailability() }
    delete older.visitsBookable
    delete older.visitMinutes
    expect(checkAvailability(older)).toMatchObject({ ok: true, value: { visitsBookable: true, visitMinutes: 60 } })
    expect(checkAvailability({ ...defaultAvailability(), visitsBookable: false, visitMinutes: 45 })).toMatchObject({ ok: true, value: { visitsBookable: false, visitMinutes: 45 } })
    expect(checkAvailability({ ...defaultAvailability(), visitMinutes: 20 })).toMatchObject({ ok: false, errors: { visitMinutes: expect.any(String) } })
    // a row from before migration 56 reads as the defaults, and they are written back
    expect(availabilityFromRow({ ...availabilityToRow(defaultAvailability()), visits_bookable: undefined, visit_minutes: undefined, tenant_id: 't', saved_at: null } as never)).toMatchObject({ visitsBookable: true, visitMinutes: 60 })
    expect(availabilityToRow({ ...defaultAvailability(), visitsBookable: false, visitMinutes: 30 })).toMatchObject({ visits_bookable: false, visit_minutes: 30 })
  })

  it('a visit is offered only with the calendar open, availability saved and visits allowed', () => {
    const state = (over: Record<string, unknown> = {}, availability: Record<string, unknown> = {}) => ({ tenantId: 't', saved: true, availability: { ...defaultAvailability(), ...availability }, timeZone: 'UTC', locale: 'en-US', row: null, storedTimeZone: null, ...over }) as never
    expect(visitsAllowed(null)).toBe(false)
    expect(visitsAllowed(state({ saved: false }))).toBe(false)
    expect(visitsAllowed(state({}, { visitsBookable: false }))).toBe(false)
    expect(visitsAllowed(state())).toBe(true)
    expect(visitNeeded(state({}, { visitMinutes: 45 }))).toEqual({ kind: 'minutes', minutes: 45 })
    // a length that is not one of the three is the default
    expect(visitNeeded(state({}, { visitMinutes: 500 }))).toEqual({ kind: 'minutes', minutes: 60 })
  })

  it('what it needs: a name, an email, a phone, an address and a time, by the request form\'s own contact rules', () => {
    expect(checkVisit(good, contact)).toEqual({ ok: true, value: { serviceId: 'svc_a', note: 'The side gate sticks.', name: 'Dana Reyes', email: 'dana@example.com', phone: '(555) 201-3434', address: '12 Elm Street, Springfield', window: good.window } })
    expect(checkVisit({ ...good, email: '' }, contact)).toMatchObject({ ok: false, errors: { email: expect.any(String) } })
    expect(checkVisit({ ...good, phone: '' }, contact)).toMatchObject({ ok: false, errors: { phone: expect.any(String) } })
    expect(checkVisit({ ...good, phone: '12' }, contact)).toMatchObject({ ok: false, errors: { phone: expect.any(String) } })
    expect(checkVisit({ ...good, name: '' }, contact)).toMatchObject({ ok: false, errors: { name: expect.any(String) } })
    expect(checkVisit({ ...good, address: 'x' }, contact)).toMatchObject({ ok: false, errors: { address: expect.any(String) } })
    expect(checkVisit({ ...good, window: { start: 'tomorrow', end: 'later' } }, contact)).toMatchObject({ ok: false, errors: { window: 'Please pick a time.' } })
    expect(checkVisit({ ...good, window: null }, contact)).toMatchObject({ ok: false, errors: { window: 'Please pick a time.' } })
    expect(checkVisit({ ...good, note: 'x'.repeat(CALENDAR.visitNoteLimit + 1) }, contact)).toMatchObject({ ok: false, errors: { note: expect.any(String) } })
    // the note and the service are optional
    expect(checkVisit({ ...good, note: undefined, serviceId: undefined }, contact)).toMatchObject({ ok: true, value: { note: '', serviceId: null } })
    expect(visitNote('Fence repair', 'The side gate sticks.')).toBe('Fence repair: The side gate sticks.')
    expect(visitNote(null, '')).toBeNull()
  })

  it('it is booked by the one engine every booking uses, as a visit a customer made: the same overlap protection', () => {
    const route = code('apps/web/src/app/api/public/visits/route.ts')
    expect(route).toContain('const booked = await bookTime(db, business.state, {')
    expect(route).toContain("kind: 'visit',\n      source: 'customer',")
    expect(route).toContain('needed: visitNeeded(business.state),')
    expect(route).toContain("if (booked.code === 'taken') return fail(409, 'TIME_TAKEN'")
    // the route writes no booking itself: the window is found again by the engine and the database refuses an overlap
    expect(route).not.toMatch(/\.from\('bookings'\)\s*\.(insert|update|upsert)/)
    const store = code('apps/web/src/lib/calendar/store.ts')
    // (T-228: the engine's input is read beside the live Google Calendar check, then the window is found in it)
    expect(store).toContain('engineInput(db, state, { needed: request.needed, now: request.now, forBusiness: request.forBusiness })')
    expect(store).toContain('const window = findFreeWindow(input, request.window)')
    expect(store).toContain("await db.rpc('calendar_book', {")
    expect(read('supabase/migrations/00000000000052_t213_calendar.sql')).toContain('CONSTRAINT bookings_no_overlap EXCLUDE USING gist')
    // the business a visit is for is the one behind the form's key, and only when it offers visits
    expect(code('apps/web/src/lib/calendar/visit-route.ts')).toContain('const visit = await visitsFor(db, row.tenant_id)')
    // the bot check, the hidden field and the limits, as the request form has them
    expect(route).toContain("checkPublicRateLimit('visit_book', { ip, tenantKey })")
    expect(route).toContain('verifyTurnstileToken(')
    expect(route).toContain("if (typeof body.website === 'string' && body.website.trim() !== '') return NextResponse.json({ ok: true })")
  })

  it('its own link opens that booking and no other, and only a booking with no quote has one', () => {
    const token = bookingToken('bkg_0123456789abcdef', SECRET)!
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(bookingTokenMatches('bkg_0123456789abcdef', token, SECRET)).toBe(true)
    expect(bookingTokenMatches('bkg_fedcba9876543210', token, SECRET)).toBe(false)
    expect(bookingTokenMatches('bkg_0123456789abcdef', `${token.slice(0, -1)}x`, SECRET)).toBe(false)
    expect(bookingTokenMatches('bkg_0123456789abcdef', '', SECRET)).toBe(false)
    expect(bookingTokenMatches('bkg_0123456789abcdef', undefined, SECRET)).toBe(false)
    // another server value makes another token; with none, no link is made at all
    expect(bookingToken('bkg_0123456789abcdef', { SUPABASE_SERVICE_ROLE_KEY: 'another' })).not.toBe(token)
    expect(bookingToken('bkg_0123456789abcdef', {})).toBeNull()
    expect(bookingTokenMatches('bkg_0123456789abcdef', token, {})).toBe(false)
    expect(bookingToken('../etc', SECRET)).toBeNull()
    expect(hasOwnLink({ quote_id: null, kind: 'visit' })).toBe(true)
    expect(hasOwnLink({ quote_id: null, kind: 'call_back' })).toBe(true)
    expect(hasOwnLink({ quote_id: 'qte_1', kind: 'visit' })).toBe(false)
    expect(hasOwnLink({ quote_id: null, kind: 'block' })).toBe(false)
    const link = code('apps/web/src/app/api/public/visits/[bookingId]/route.ts')
    expect(link).toContain('if (!bookingTokenMatches(bookingId, token)) return { ok: false, response: notThere() }')
    expect(link).toContain('if (!booking || !state || !hasOwnLink(booking)) return { ok: false, response: notThere() }')
    // change and cancel: the same cut-off as every booking, and the same two functions
    expect(link).toContain('if (!customerCanChange(found.booking, found.state.availability.cutoffHours))')
    expect(link).toContain('await moveBooking(db, state, booking, { start, end })')
    expect(link).toContain("await cancelBooking(db, state.tenantId, booking.id, 'customer')")
  })

  it('the confirmation says how to change it, with the booking\'s own link; the business is told like an accepted booking', () => {
    const prior = process.env.SUPABASE_SERVICE_ROLE_KEY
    process.env.SUPABASE_SERVICE_ROLE_KEY = SECRET.SUPABASE_SERVICE_ROLE_KEY
    const url = bookingUrl('bkg_0123456789abcdef', 'https://app.example/')!
    process.env.SUPABASE_SERVICE_ROLE_KEY = prior
    expect(url).toBe(`https://app.example/visit/bkg_0123456789abcdef?token=${bookingToken('bkg_0123456789abcdef', SECRET)}`)
    expect(changeNote(24, 'link')).toBe('You can change or cancel this time with the button below, up to 24 hours before.')
    expect(changeNote(24)).toBe('You can change or cancel this time from your quote page up to 24 hours before.')
    const time = { day: 'Tuesday, December 1', window: '8 to 10 am', about: 'about 1 hour', zone: 'Eastern Time' }
    const booked = generateBookingEmailHtml({ kind: 'booked', businessName: 'Harlow', customerName: 'Dana', serviceName: 'A visit', time, changeNote: changeNote(24, 'link'), quoteViewUrl: null, bookingUrl: url })
    expect(booked).toContain(`href="${url}"`)
    expect(booked).toContain('Change or cancel')
    expect(booked).toContain('The calendar file attached adds it to your calendar.')
    // cancelled, with no quote: nothing "stands"
    const cancelled = generateBookingEmailHtml({ kind: 'cancelled', by: 'customer', businessName: 'Harlow', customerName: 'Dana', serviceName: 'A visit', time, quoteViewUrl: null, bookingUrl: url })
    expect(cancelled).not.toContain('accepted quote')
    expect(cancelled).not.toContain(`href="${url}"`)
    // a booking WITH a quote reads as it always did
    expect(generateBookingEmailHtml({ kind: 'cancelled', by: 'customer', businessName: 'Harlow', customerName: 'Dana', serviceName: 'Fence', time, quoteViewUrl: 'https://app.example/q/1' })).toContain('Your accepted quote stands')
    const business = generateVisitBookedEmailHtml({ customerName: 'Dana Reyes', about: 'Fence repair: The side gate sticks.', time, address: '12 Elm Street', phone: '(555) 201-3434', email: 'dana@example.com', dashboardUrl: 'https://app.example/app/calendar' })
    for (const part of ['Dana Reyes booked a visit', 'Tuesday, December 1', '12 Elm Street', '(555) 201-3434', 'Fence repair: The side gate sticks.', 'View in calendar']) expect(business, part).toContain(part)
    const notify = code('apps/web/src/lib/calendar/notify.ts')
    expect(notify).toContain("attachments: [inviteAttachment(booking, facts, 'business', input.timeZone)]")
    expect(notify).toContain('await notifyPhonesOfBooking(booking.tenant_id, sentence, booking.id, db as never)')
    expect(code('apps/web/src/lib/push.ts')).toContain("{ tenantId, pref: 'accepted', body, quoteId: null, label: `booking ${bookingId}` }")
  })

  it('migration 56 only adds: four columns, and one more allowed word in each of two lists', () => {
    const sql = read('supabase/migrations/00000000000056_t217_start_screen.sql').replace(/--[^\n]*/g, '')
    expect(sql).not.toMatch(/\bDROP (TABLE|COLUMN)\b|\bALTER COLUMN\b|\bRENAME\b|\bDELETE FROM\b|\bUPDATE\s+\w+\s+SET\b|\bTRUNCATE\b/i)
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS visits_bookable BOOLEAN NOT NULL DEFAULT true')
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS visit_minutes INTEGER NOT NULL DEFAULT 60')
    expect(sql).toContain("CHECK (source IN ('estimate', 'assistant', 'business', 'customer'))")
    expect(sql).toContain("CHECK (event IN ('widget_opened', 'widget_completed', 'widget_abandoned', 'start_choice'))")
    // each list is widened: every word that was allowed still is
    for (const word of ['estimate', 'assistant', 'business', 'widget_opened', 'widget_completed', 'widget_abandoned']) expect(sql).toContain(`'${word}'`)
  })
})

describe('T-217 the website says nothing of a thing a new business cannot use', () => {
  it('a switch is "all", or the site says nothing: a list of business ids is not everyone', () => {
    expect(openToAll('all')).toBe(true)
    expect(openToAll(' all ')).toBe(true)
    expect(openToAll('tnt_one, all')).toBe(true)
    for (const not of [undefined, null, '', 'tnt_one', 'tnt_one,tnt_two', 'ALL', 'allow', 'everyone', 'true']) expect(openToAll(not), String(not)).toBe(false)
    expect(launched('assistant', {})).toBe(false)
    expect(launched('assistant', { ASSISTANT_OPEN: 'tnt_harbor' })).toBe(false)
    expect(launched('assistant', { ASSISTANT_OPEN: 'all' })).toBe(true)
    // each has its own switch
    expect(launched('calendar', { ASSISTANT_OPEN: 'all' })).toBe(false)
    expect(launched('calendar', { CALENDAR_OPEN: 'all' })).toBe(true)
    expect(launchedFeatures({ ASSISTANT_OPEN: 'all', CALENDAR_OPEN: 'tnt_one' })).toEqual(['assistant'])
    expect(launchedFeatures({ ASSISTANT_OPEN: 'all', CALENDAR_OPEN: 'all' })).toEqual(['assistant', 'calendar'])
  })

  it('before launch: no section, no plan line, no line on a trade page, and no "coming soon" for either', () => {
    const before = { ASSISTANT_OPEN: 'tnt_one,tnt_two', CALENDAR_OPEN: 'tnt_one' }
    expect(launchSections(offeredPlans(), before)).toEqual([])
    expect(tradeLines(before)).toEqual([])
    const [starter] = offeredPlans()
    expect(planAssistantLine(starter!, before)).toMatchObject({ live: false, shown: false })
    expect(planCalendarLine(before)).toMatchObject({ live: false, shown: false })
    // this deployment's own switches are not "all" in a test run: nothing of either is on a plan card
    const shown = planLines(starter!).map((l) => l.label).join(' | ')
    expect(shown).not.toContain(ASSISTANT_NAME)
    expect(shown).not.toContain(LAUNCH_COPY.calendar.planLine)
    // and the compare table has no row for either, not even under "Coming soon"
    const rows = compareGroups(offeredPlans(), before).flatMap((g) => g.rows.map((r) => r.label)).join(' | ')
    expect(rows).not.toContain(ASSISTANT_NAME)
    expect(rows).not.toContain(LAUNCH_COPY.calendar.planLine)
  })

  it('at launch: the sections, the plan lines and the trade lines all appear together, live', () => {
    const live = { ASSISTANT_OPEN: 'all', CALENDAR_OPEN: 'all' }
    const sections = launchSections(offeredPlans(), live)
    expect(sections.map((s) => s.id)).toEqual(['assistant', 'calendar'])
    expect(sections[0]!.title).toContain(ASSISTANT_NAME)
    // her minutes are the plans' own figures
    expect(minutesSentence(offeredPlans())).toBe('Starter includes 30 minutes a month and Pro 120.')
    expect(sections[0]!.lines.join(' ')).toContain('Starter includes 30 minutes a month and Pro 120.')
    expect(sections[0]!.lines.join(' ')).toContain('Every price she gives comes from your own price list.')
    expect(sections[1]!.title).toBe('Your customer picks the time when they accept.')
    expect(tradeLines(live)).toHaveLength(2)
    const [starter] = offeredPlans()
    expect(planAssistantLine(starter!, live)).toMatchObject({ live: true, shown: true })
    expect(planCalendarLine(live)).toMatchObject({ label: 'Customers pick a time from your calendar when they accept', live: true, shown: true })
    // the compare table: her minutes plan by plan, and the calendar on every plan, beside how customers reach the business
    const reach = compareGroups(offeredPlans(), live).find((g) => g.id === 'reach')!
    expect(reach.rows.find((r) => r.label.includes(ASSISTANT_NAME))?.cells).toEqual(['30', '120'])
    expect(reach.rows.find((r) => r.label === LAUNCH_COPY.calendar.planLine)?.cells).toEqual([true, true])
  })

  it('Home, Features, the plan cards and the trade pages all ask the one helper', () => {
    // T-219: once the assistant is launched she has her own section after the hero, so this one is not drawn as well
    expect(code('apps/web/src/app/page.tsx')).toContain('{!murph && launchSections(sitePlans()).length > 0 && (')
    expect(code('apps/web/src/app/page.tsx')).toContain("const murph = launched('assistant')")
    expect(code('apps/web/src/app/features/page.tsx')).toContain('{launchSections(sitePlans()).map((section, i) => {')
    expect(code('apps/web/src/components/marketing/TradeLanding.tsx')).toContain('{tradeLines().length > 0 && (')
    const claims = code('apps/web/src/lib/marketing/plan-claims.ts')
    expect(claims).toContain("const live = launched('assistant', env)")
    expect(claims).toContain("const live = launched('calendar', env)")
    // the helper reads the two switches and nothing else decides
    const helper = code('apps/web/src/lib/marketing/launch.ts')
    expect(helper).toContain("return openToAll(feature === 'assistant' ? env.ASSISTANT_OPEN : env.CALENDAR_OPEN)")
    // and her name is never typed in the site's words
    expect(helper).not.toMatch(new RegExp(`\\b${ASSISTANT_NAME}\\b`))
  })
})

describe('T-217 the logo in a customer email', () => {
  it('80 px tall (T-226; 56 before), its shape kept, never larger than the picture itself', () => {
    expect(BUSINESS_LOGO_EMAIL_HEIGHT).toBe(80)
    // a large logo is scaled down to 80 tall
    expect(logoEmailSize({ width: 800, height: 400 })).toEqual({ height: 80, width: 160 })
    // a very wide one is held to the width, shape kept
    expect(logoEmailSize({ width: 1200, height: 100 })).toEqual({ height: 27, width: BUSINESS_LOGO_EMAIL_MAX_WIDTH })
    // a small one is NOT made larger
    expect(logoEmailSize({ width: 60, height: 30 })).toEqual({ height: 30, width: 60 })
    expect(logoEmailSize({ width: 56, height: 56 })).toEqual({ height: 56, width: 56 })
    // its size not known: the fixed height, the width left to the picture
    expect(logoEmailSize(null)).toEqual({ height: 80, width: null })
    expect(logoEmailSize({ width: 0, height: 10 })).toEqual({ height: 80, width: null })
    expect(logoSizeOf({ logoSize: { width: 300, height: 150 } })).toEqual({ width: 300, height: 150 })
    for (const bad of [null, {}, { logoSize: null }, { logoSize: { width: '300', height: 150 } }, { logoSize: { width: -1, height: 5 } }]) expect(logoSizeOf(bad)).toBeNull()
  })

  it('the block: both sizes written out when known, its own white plate for a darkened email, nothing without a logo', () => {
    const sized = businessLogoBlock({ logoUrl: 'https://app.example/api/public/logo/ast_1', logoSize: { width: 800, height: 400 } }, 'Harlow & Sons')
    expect(sized).toContain('height="80" width="160"')
    expect(sized).toContain('height: 80px; width: 160px;')
    expect(sized).toContain('alt="Harlow &amp; Sons"')
    // white twice over: as a colour, and as a picture a darkening program leaves alone
    expect(sized).toContain('background-color: #FFFFFF; background-image: linear-gradient(#FFFFFF, #FFFFFF);')
    const small = businessLogoBlock({ logoUrl: 'https://app.example/l', logoSize: { width: 60, height: 30 } }, 'Harlow')
    expect(small).toContain('height="30" width="60"')
    const unknown = businessLogoBlock('https://app.example/l', 'Harlow')
    expect(unknown).toContain('height="80"')
    expect(unknown).not.toContain('width="')
    expect(unknown).toContain('width: auto;')
    expect(businessLogoBlock(null, 'Harlow')).toBe('')
    expect(businessLogoBlock({ logoUrl: null, logoSize: { width: 10, height: 10 } }, 'Harlow')).toBe('')
  })

  it('a logo\'s own size is read from its first bytes: PNG, JPEG and WebP', () => {
    const png = new Uint8Array(24)
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 1, 0x2c, 0, 0, 0, 0x96])
    expect(imageSize(png)).toEqual({ width: 300, height: 150 })
    // a JPEG: start, an application segment to walk past, then the frame with its height and width
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc0, 0, 11, 8, 0, 0x96, 1, 0x2c, 3, 1, 0x11, 0, 0, 0])
    expect(imageSize(jpeg)).toEqual({ width: 300, height: 150 })
    const webp = new Uint8Array(30)
    webp.set([...'RIFF'].map((c) => c.charCodeAt(0)), 0)
    webp.set([...'WEBP'].map((c) => c.charCodeAt(0)), 8)
    webp.set([...'VP8X'].map((c) => c.charCodeAt(0)), 12)
    webp.set([0x2b, 0x01, 0], 24) // width - 1 = 299
    webp.set([0x95, 0x00, 0], 27) // height - 1 = 149
    expect(imageSize(webp)).toEqual({ width: 300, height: 150 })
    for (const not of [new Uint8Array(), new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>')]) expect(imageSize(not)).toBeNull()
    // kept with the logo when it is uploaded; read once for a logo from before
    expect(code('apps/web/src/app/api/tenant/logo/route.ts')).toContain('logoSize: imageSize(new Uint8Array(buffer))')
    expect(code('apps/web/src/lib/customer-email-brand.ts')).toContain('if (now.logoAssetId === logoAssetId) await db.from(\'tenants\').update({ branding_json: { ...now, logoSize: size } }).eq(\'id\', tenantId)')
  })

  it('every customer email template draws the logo through the one block, with the whole brand', () => {
    for (const file of ['apps/web/src/lib/postmark.ts', 'apps/web/src/lib/email-templates.ts', 'apps/web/src/lib/calendar/email-templates.ts', 'apps/web/src/lib/ask-quote.ts', 'apps/worker/src/email/templates.ts']) {
      const text = code(file)
      const customer = (text.match(/poweredByRow\(/g) ?? []).length
      expect(customer, file).toBeGreaterThan(0)
      expect((text.match(/businessLogoBlock\(data\.brand, data\.businessName\)/g) ?? []).length, file).toBe(customer)
      expect(text, file).not.toContain('businessLogoBlock(data.brand?.logoUrl')
    }
  })
})

describe('T-217 an email the email service refused', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('the service\'s own code says the address was refused; anything else is not about the address', () => {
    expect(refusalOf(406)).toBe('inactive')
    expect(refusalOf(300)).toBe('invalid')
    for (const other of [0, 10, 405, 429, 500, undefined, '406']) expect(refusalOf(other)).toBeUndefined()
  })

  it('sending to an inactive address answers "refused", and never "sent"', async () => {
    vi.stubEnv('POSTMARK_API_TOKEN', 'token')
    vi.stubEnv('POSTMARK_FROM_EMAIL', 'quotes@example.test')
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ErrorCode: 406, Message: 'You tried to send to a recipient that has been marked as inactive. Found inactive addresses: owner@example.test.' }), { status: 422 })))
    const result = await sendEmail({ from: { kind: 'business' }, to: 'owner@example.test', subject: 's', htmlBody: '<p>x</p>' })
    expect(result).toMatchObject({ success: false, refused: 'inactive' })
    // the address is not in what is kept or logged
    expect(result.error).not.toContain('owner@example.test')
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ErrorCode: 10, Message: 'Bad token' }), { status: 401 })))
    const other = await sendEmail({ from: { kind: 'business' }, to: 'owner@example.test', subject: 's', htmlBody: '<p>x</p>' })
    expect(other.success).toBe(false)
    expect(other.refused).toBeUndefined()
    vi.unstubAllEnvs()
  })

  it('what became of it is kept: sent, refused or failed; a refused one is owed exactly one more try', () => {
    const at = new Date('2026-11-29T10:00:00Z')
    expect(emailOutcome({ success: true }, at)).toEqual({ state: 'sent', at: at.toISOString() })
    const refused = emailOutcome({ success: false, refused: 'inactive' }, at)
    expect(refused).toEqual({ state: 'refused', why: 'inactive', at: at.toISOString() })
    expect(emailOutcome({ success: false, error: 'down' }, at)).toEqual({ state: 'failed', at: at.toISOString() })
    expect(retryDue(refused)).toBe(true)
    expect(retryDue({ state: 'failed', at: 'x' })).toBe(false)
    expect(retryDue({ state: 'sent', at: 'x' })).toBe(false)
    expect(retryDue(null)).toBe(false)
    // the second try: its own result, the first time kept, and never a third
    const later = new Date('2026-11-30T08:00:00Z')
    const again = emailOutcome({ success: false, refused: 'inactive' }, later, refused)
    expect(again).toEqual({ state: 'refused', why: 'inactive', at: at.toISOString(), retried_at: later.toISOString() })
    expect(retryDue(again)).toBe(false)
    expect(emailOutcome({ success: true }, later, refused)).toEqual({ state: 'sent', at: at.toISOString(), retried_at: later.toISOString() })
    expect(RETRY_WITHIN_DAYS).toBe(7)
  })

  it('the business is shown it where it matters, with what puts it right', () => {
    expect(emailProblem({ state: 'sent', at: 'x' }, 'Her notes of this call')).toBeNull()
    expect(emailProblem(null, 'Her notes of this call')).toBeNull()
    const shown = emailProblem({ state: 'refused', why: 'inactive', at: 'x' }, 'Her notes of this call')!
    expect(shown.words).toBe(`Her notes of this call could not be emailed to you. ${REFUSED_WORDS.inactive}`)
    expect(shown.words).toContain('We try once more the next day.')
    expect(emailProblem({ state: 'refused', why: 'inactive', at: 'x', retried_at: 'y' }, 'Her notes of this call')!.words).toContain('it will not be tried a third time')
    expect(emailProblem({ state: 'failed', at: 'x' }, 'Her notes of this call')).toMatchObject({ state: 'failed' })
    // on the call, and beside "something to confirm"
    expect(code('apps/web/src/app/api/assistant/calls/[id]/route.ts')).toContain("notesEmail: emailProblem((kept as { notes_email_json?: unknown } | null)?.notes_email_json, 'Her notes of this call'),")
    expect(read('apps/web/src/components/assistant/AssistantCalls.tsx')).toContain('data-testid="notes-email-problem"')
    expect(code('apps/web/src/lib/assistant/portal.ts')).toContain("knowledgeEmail: emailProblem(state.row?.knowledge_email_json, 'That there is something new to confirm'),")
    expect(read('apps/web/src/components/assistant/AssistantHome.tsx')).toContain('data-testid="knowledge-email-problem"')
  })

  it('a refused email is never marked as sent: what is kept is what the service answered', () => {
    const notify = code('apps/web/src/lib/assistant/notify.ts')
    expect(notify).toContain("await db.from('assistant_calls').update({ notes_email_json: emailOutcome(sent) }).eq('id', call.id).eq('tenant_id', call.tenant_id)")
    // "told" is set only when the email went
    expect(notify).toContain('...(sent.success && { knowledge_told_at: now.toISOString() })')
    // tried once more by the daily job, each from the one place it is sent
    expect(notify).toContain('if (!retryDue(call.notes_email_json) || !call.notes_json || !assistantOpen(call.tenant_id)) continue')
    expect(notify).toContain("notes_email_json: emailOutcome(sent, now, call.notes_email_json)")
    expect(notify.match(/tag: 'assistant-notes'/g)).toHaveLength(1)
    // T-225: the daily job is several jobs now; its passes are in one file
    expect(code('apps/web/src/app/api/cron/passes.ts')).toContain('await retryRefusedEmails(supabase)')
  })
})

describe('T-217 the monthly re-read reaches every business', () => {
  it('the daily job hands each due website to the queue as one job a business, and marks it handed over', () => {
    const notify = code('apps/web/src/lib/assistant/notify.ts')
    expect(REREADS_PER_DAY).toBe(2000)
    expect(notify).toContain('const due = (await websitesDue(db, now, undefined, REREADS_PER_DAY)).filter((source) => assistantOpen(source.tenant_id))')
    expect(notify).toContain("jobs: list.map((s) => ({ tenantId: s.tenant_id, sourceId: s.id })), mode: direct ? 'direct' : 'queue'")
    expect(notify).toContain('if (!direct) for (const source of list) await markTried(db, source.tenant_id, source.id, now).catch(() => undefined)')
    // with no worker to ask, one site is still read: slower, never silent
    expect(notify).toContain('const one = await rereadWebsite(db, due[0]!, now, { budgetMs: 15_000 })')
  })

  it('the job itself is the web app\'s own reading of one site, asked only by the worker', () => {
    const route = code('apps/web/src/app/api/internal/assistant/reread/route.ts')
    expect(route).toContain("if (!fromTheWorker(request)) return fail(404, 'NOT_FOUND')")
    expect(route).toContain("if (!expected) return process.env.NODE_ENV !== 'production'")
    expect(route).toContain("if (!source || source.kind !== 'website') return fail(404, 'NOT_FOUND')")
    expect(route).toContain('return NextResponse.json(await rereadWebsite(db, source))')
    // the same reading as "Read again": one implementation
    expect(code('apps/web/src/lib/assistant/notify.ts')).toContain('const read = await readWebsite(db, source.tenant_id, source, { budgetMs })')
  })
})
