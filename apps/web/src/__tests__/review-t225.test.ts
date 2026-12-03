/**
 * T-225, part F: what was left of the 30 Nov 2026 review (sections 1 to 3), in the web app.
 *
 *   1  the call-back promise: a business that has saved no availability is promised no time, in the
 *      spoken line and in both emails; one that has saved it is promised exactly what it was
 *   2  a change to an estimate asked for on a call: saved by the estimate page's own function, called
 *      directly (no request back to our own address); when it is not saved it is passed on as a
 *      message and she says so; when nothing reached the team she says that
 *   3  the feedback route's work is one shared function, and the route's answers are what they were
 *   4  a failure that must not stop a call is logged by its name, never swallowed
 *   5  the knowledge price filter and the tool-name check (closed in T-221: held here with both kinds
 *      of sentence, a price and an ordinary one)
 */
import { readFileSync } from 'fs'
import { join, resolve } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as Postmark from '@/lib/postmark'
import type * as QuoteFeedback from '@/lib/quote-feedback'

type Row = Record<string, unknown>
const sent: Array<{ to: string; subject: string; htmlBody: string; tag: string }> = []
const world: { calendar: unknown; feedback: (() => Promise<unknown>) | null; feedbackCalls: unknown[][] } = { calendar: null, feedback: null, feedbackCalls: [] }

vi.mock('@/lib/postmark', async (original) => ({
  ...(await original<typeof Postmark>()),
  isPostmarkConfigured: () => true,
  sendEmail: vi.fn(async (mail: (typeof sent)[number]) => {
    sent.push(mail)
    return { success: true }
  }),
}))
vi.mock('@/lib/push', () => ({ notifyPhonesOfCall: vi.fn(async () => undefined), notifyPhones: vi.fn(async () => undefined) }))
vi.mock('@/lib/business-email', () => ({ resolveBusinessEmail: async () => 'owner@harlow.example', businessReplyTo: async () => 'owner@harlow.example' }))
vi.mock('@/lib/calendar/store', () => ({ loadCalendar: async () => world.calendar, BOOKING_COLUMNS: '*' }))
vi.mock('@/lib/customer-email-brand', () => ({ customerEmailBrand: async () => ({ logoUrl: null, showPoweredBy: true }) }))
vi.mock('@/lib/queue', () => ({ isSyncProcessing: () => true, askWorker: vi.fn(async () => ({})) }))
vi.mock('@/lib/quote-intake', () => ({ createQuoteSubmission: vi.fn() }))
vi.mock('@/lib/quote-feedback', async (original) => {
  const real = await original<typeof QuoteFeedback>()
  return {
    ...real,
    submitQuoteFeedback: (...args: unknown[]) => {
      world.feedbackCalls.push(args)
      return world.feedback ? world.feedback() : (real.submitQuoteFeedback as (...a: unknown[]) => Promise<unknown>)(...args)
    },
  }
})

import { callActions } from '@/lib/assistant/actions'
import { generateHandoverCustomerEmailHtml } from '@/lib/assistant/email-templates'
import { WHEN_NO_HOURS, promiseOf, promiseWithNoHours, type Handover } from '@/lib/assistant/handover'
import { passOn, promisedHours } from '@/lib/assistant/handover-store'
import { instructionLike, looksLikePrice } from '@/lib/assistant/knowledge-rules'
import { TOOL_NAMES } from '@/lib/assistant/tool-names'
import { CHANGE_NOTED_WORDS, NOT_PASSED_ON_WORDS, runTool, type ToolActions } from '@/lib/assistant/tools'
import { NO_NOTES } from '@/lib/assistant/session'
import { defaultWorkingHours, workingHoursOf } from '@/lib/assistant/working-hours'
import type { VoiceBusiness } from '@/lib/assistant/business'

const ROOT = resolve(__dirname, '../../../..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')
const NY = 'America/New_York'
/** New York is five hours behind UTC in December */
const at = (day: string, clock: string) => new Date(`${day}T${clock}:00-05:00`)
const tuesdayMorning = at('2026-12-01', '10:00')
const megan = { name: 'Megan Garcia', phone: '(555) 201-3434', email: 'megan@example.com' }

/** A database of plain rows: enough for a handover, a call's events and an estimate's feedback */
function fakeDb(tables: Record<string, Row[]>, fail: { insert?: boolean } = {}) {
  return {
    from(table: string) {
      const tests: Array<(row: Row) => boolean> = []
      let patch: Row | null = null
      let added: Row | null = null
      const rows = () => (tables[table] ?? []).filter((row) => tests.every((test) => test(row)))
      const b = {
        select: () => b,
        order: () => b,
        limit: () => b,
        or: () => b,
        eq: (column: string, value: unknown) => (tests.push((row) => row[column] === value), b),
        is: (column: string, value: unknown) => (tests.push((row) => (row[column] ?? null) === value), b),
        update: (change: Row) => ((patch = change), b),
        insert: (row: Row) => {
          added = { id: `${table}_${(tables[table] ??= []).length + 1}`, ...row }
          if (!fail.insert) tables[table]!.push(added)
          return b
        },
        maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
        single: async () => (added ? (fail.insert ? { data: null, error: { code: '23505', message: 'never logged' } } : { data: added, error: null }) : rows()[0] ? { data: rows()[0], error: null } : { data: null, error: { code: 'PGRST116' } }),
        then: (done: (answer: { data: Row[]; error: null }) => void) => {
          const hit = rows()
          if (patch) for (const row of hit) Object.assign(row, patch)
          done({ data: hit, error: null })
        },
      }
      return b
    },
  } as never
}

const callWorld = (tenant: Row = {}) => {
  const tables: Record<string, Row[]> = {
    assistant_calls: [{ id: 'call_1', tenant_id: 't1', contact_json: megan, events_json: [], handover_json: null, handover_nudge_at: null, handover_nudged_at: null, business_status: null, needs_action: false }],
    tenants: [{ id: 't1', name: 'Harlow Works', region: 'US', currency: 'USD', time_zone: NY, is_demo: false, branding_json: null, ...tenant }],
  }
  return { db: fakeDb(tables), call: tables.assistant_calls![0]!, tables }
}
const savedNineToFive = { saved: true, availability: { week: [...defaultWorkingHours(NY).week], daysOff: [] }, timeZone: NY }

beforeEach(() => {
  sent.length = 0
  world.calendar = null
  world.feedback = null
  world.feedbackCalls = []
})
afterEach(() => vi.restoreAllMocks())

describe('1. the call-back promise when a business has saved no availability', () => {
  const say = (kind: Handover['kind'], urgency: Handover['urgency'], hours: Parameters<typeof promiseOf>[0]['hours'], now = tuesdayMorning) => promiseOf({ kind, urgency, business: 'Harlow Works', hours, now })
  const sayNoHours = (kind: Handover['kind'], urgency: Handover['urgency']) => promiseWithNoHours({ kind, urgency, business: 'Harlow Works' })

  it('no saved hours: no time is promised, whatever was asked and whenever it is', () => {
    expect(WHEN_NO_HOURS).toBe('as soon as they are next available')
    expect(sayNoHours('call_back', 'today')).toBe('Someone from Harlow Works will call you back as soon as they are next available.')
    expect(sayNoHours('call_back', 'when_convenient')).toBe('Someone from Harlow Works will call you back as soon as they are next available.')
    expect(sayNoHours('message', 'today')).toBe('Someone from Harlow Works will get back to you as soon as they are next available.')
    expect(promiseWithNoHours({ kind: 'complaint', urgency: 'today', business: '  ' })).toBe('Someone from the team will call you back as soon as they are next available.')
    for (const kind of ['call_back', 'message', 'question', 'complaint', 'estimate_not_sent'] as const) {
      expect(sayNoHours(kind, 'today')).not.toMatch(/today|working day/)
    }
  })

  it('an urgent problem never named a time, and still does not', () => {
    expect(sayNoHours('urgent', 'urgent')).toBe('Someone from Harlow Works will call you back as soon as they can.')
    expect(say('urgent', 'urgent', defaultWorkingHours(NY))).toBe('Someone from Harlow Works will call you back as soon as they can.')
  })

  it('saved hours: exactly what was promised before, and the two sentences differ only in the "when"', () => {
    const own = workingHoursOf(savedNineToFive, NY)
    expect(own.from).toBe('availability')
    expect(say('call_back', 'today', own)).toBe('Someone from Harlow Works will call you back today.')
    expect(say('call_back', 'today', own, at('2026-12-01', '16:01'))).toBe('Someone from Harlow Works will call you back within one working day.')
    expect(say('message', 'when_convenient', own)).toBe('Someone from Harlow Works will get back to you within one working day.')
    for (const kind of ['call_back', 'message', 'question', 'complaint', 'estimate_not_sent', 'urgent'] as const) {
      expect(sayNoHours(kind, 'today').replace(WHEN_NO_HOURS, 'today')).toBe(say(kind, 'today', own))
    }
  })

  it('the sample call on the website is not touched: `promiseOf` is as it was, and the new promise is a function of its own', () => {
    const source = read('apps/web/src/lib/assistant/handover.ts')
    expect(source).toContain("const when = input.urgency === 'urgent' ? 'as soon as they can' : input.urgency === 'today' && minutesLeftToday(input.hours, input.now) >= HANDOVER.todayNeedsMinutesLeft ? 'today' : 'within one working day'")
    expect(source).toMatch(/export function promiseWithNoHours\(/)
  })

  it('only saved availability is a reason to promise a time: the weekday default is not', () => {
    expect(promisedHours(workingHoursOf(null, NY))).toBeNull()
    expect(promisedHours(workingHoursOf({ ...savedNineToFive, saved: false }, NY))).toBeNull()
    expect(promisedHours(workingHoursOf(savedNineToFive, NY))?.from).toBe('availability')
  })

  it('passing something on with NO saved availability: the spoken promise, the stored handover and both emails say the same, and none names a time', async () => {
    const w = callWorld()
    const passed = await passOn(w.db, { tenantId: 't1', callId: 'call_1', add: { kind: 'call_back', text: 'Wants a call about the hallway.' }, now: tuesdayMorning })
    expect(passed!.promise).toBe('Someone from Harlow Works will call you back as soon as they are next available.')
    expect((w.call.handover_json as Handover).promise).toBe(passed!.promise)
    const toCaller = sent.find((mail) => mail.tag === 'assistant-handover-customer')!
    const toBusiness = sent.find((mail) => mail.tag === 'assistant-handover')!
    expect(toCaller.htmlBody).toContain(passed!.promise)
    expect(toBusiness.htmlBody).toContain(passed!.promise)
    expect(toCaller.htmlBody).not.toMatch(/call you back today|within one working day/)
    // the business's own reminder is still timed (four working hours on, by the weekday default): it promises a caller nothing
    expect(w.call.handover_nudge_at).toBe(at('2026-12-01', '14:00').toISOString())
  })

  it('passing something on WITH saved availability is unchanged: "today" while the working day has time left', async () => {
    world.calendar = savedNineToFive
    const w = callWorld()
    const passed = await passOn(w.db, { tenantId: 't1', callId: 'call_1', add: { kind: 'call_back', text: 'Wants a call about the hallway.' }, now: tuesdayMorning })
    expect(passed!.promise).toBe('Someone from Harlow Works will call you back today.')
    expect(sent.find((mail) => mail.tag === 'assistant-handover-customer')!.htmlBody).toContain('Someone from Harlow Works will call you back today.')
  })

  it("the caller's email shows the promise it is given, whatever it is", () => {
    const html = generateHandoverCustomerEmailHtml({ businessName: 'Harlow Works', firstName: 'Megan', promise: `Someone from Harlow Works will call you back ${WHEN_NO_HOURS}.`, wants: 'A call.', contact: { email: null, phone: null } })
    expect(html).toContain('as soon as they are next available')
  })
})

describe('2. a change to an estimate asked for on a call', () => {
  const business = { id: 't1', name: 'Harlow Works', services: [] } as unknown as VoiceBusiness
  const actionsFor = (db: never, kind: 'customer' | 'owner_test' = 'customer') => callActions({ db, business, session: { callId: 'call_1', tenantId: 't1', quoteId: 'quote_1', kind: 'customer', quoteToken: 'tok_1' } as never, kind })
  const eventsOf = (w: ReturnType<typeof callWorld>) => (w.call.events_json as Array<{ kind: string; text: string }>).map((e) => `${e.kind}: ${e.text}`)

  it('is saved by the estimate page’s own function, called directly: no request to our own address', async () => {
    const fetched = vi.spyOn(globalThis, 'fetch')
    world.feedback = async () => ({ status: 200, json: { success: true, message: 'Your feedback has been submitted.' } })
    const w = callWorld()
    const passed = await actionsFor(w.db).note('change_request', 'Please add the garage ceiling.')
    expect(passed).toBeUndefined()
    expect(fetched).not.toHaveBeenCalled()
    expect(world.feedbackCalls).toHaveLength(1)
    expect(world.feedbackCalls[0]!.slice(1)).toEqual(['quote_1', { token: 'tok_1', feedbackType: 'feedback', feedbackText: 'Please add the garage ceiling. (said on a call with Murph)' }])
    expect(eventsOf(w)).toEqual(['change_request: Please add the garage ceiling.'])
    expect(w.call.handover_json).toBeNull()
    expect(sent).toHaveLength(0)
    // the source holds no loopback request any more
    expect(read('apps/web/src/lib/assistant/actions.ts')).not.toMatch(/fetch\(|NEXT_PUBLIC_APP_URL/)
  })

  it('NOT saved (the estimate is in a state that takes no question): passed on as a message, the business is emailed, and the failure is logged by its code', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    world.feedback = async () => ({ status: 400, json: { error: { code: 'INVALID_STATUS', message: 'Cannot submit feedback for quote with status: accepted' } } })
    const w = callWorld()
    const passed = await actionsFor(w.db).note('change_request', 'Megan wants the garage ceiling added.')
    // T-226: and whether it was the call's first thing passed on (a later one is said in a few words)
    expect(passed).toEqual({ promise: 'Someone from Harlow Works will get back to you as soon as they are next available.', first: true, instead: 'passed_on' })
    const handover = w.call.handover_json as Handover
    expect(handover.kind).toBe('message')
    expect(handover.wants).toBe('Megan wants the garage ceiling added.')
    expect(handover.action).toBe("Read Megan's message about their estimate and get back to them, today")
    expect(sent.filter((mail) => mail.tag === 'assistant-handover')).toHaveLength(1)
    expect(eventsOf(w)).toEqual(['change_request: Megan wants the garage ceiling added.'])
    const lines = logged.mock.calls.map((call) => call.join(' '))
    expect(lines).toEqual(['[Assistant] a change request did not reach the estimate: INVALID_STATUS'])
    // nothing of what the caller said is in the log
    expect(lines.join(' ')).not.toMatch(/garage|Megan/)
  })

  it('a fault while saving it (a thrown error) is logged by its name and passed on the same way', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    world.feedback = async () => {
      throw new TypeError('megan@example.com could not be reached')
    }
    const w = callWorld()
    const passed = await actionsFor(w.db).note('change_request', 'Add the garage ceiling.')
    expect(passed).toMatchObject({ instead: 'passed_on' })
    expect(logged.mock.calls.map((call) => call.join(' '))).toEqual(['[Assistant] a change request did not reach the estimate: TypeError'])
  })

  it('saved nowhere (the estimate refused it and the handover could not be made): she is told it FAILED', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    world.feedback = async () => ({ status: 500, json: { error: { code: 'DB_ERROR', message: 'Failed to submit feedback' } } })
    // no such call row for the handover: `passOn` gives nothing back
    const w = callWorld()
    w.tables.tenants!.length = 0
    expect(await actionsFor(w.db).note('change_request', 'Add the garage ceiling.')).toEqual({ instead: 'failed' })
  })

  it("the owner's own test call, and a call with no estimate, send nothing to an estimate (as before)", async () => {
    const w = callWorld()
    await actionsFor(w.db, 'owner_test').note('change_request', 'Trying a change.')
    await callActions({ db: w.db, business, session: { callId: 'call_1', tenantId: 't1', quoteId: null, kind: 'customer' } as never, kind: 'customer' }).note('change_request', 'No estimate here.')
    expect(world.feedbackCalls).toHaveLength(0)
  })

  describe('what she says', () => {
    const run = (note: ToolActions['note']) =>
      runTool({ business: { id: 't1', name: 'Harlow Works', services: [] } as never, session: { contact: megan, notes: NO_NOTES, quoteId: 'quote_1' } as never }, 'note_for_team', { kind: 'change_request', text: 'Add the garage ceiling.' }, {
        price: (async () => null) as never,
        actions: { note } as unknown as ToolActions,
      })
    const said = async (note: ToolActions['note']) => {
      const outcome = await run(note)
      if (!outcome.ok) throw new Error('refused')
      return outcome.result as { status: string; tellTheCaller: string; doNot?: string }
    }

    it('saved on the estimate: the words she always said', async () => {
      // T-226 (the 1 Dec call): never "they'll update your estimate": the team looks at it and gets back to them
      expect(await said(async () => undefined)).toEqual({ status: 'recorded', tellTheCaller: CHANGE_NOTED_WORDS, doNot: expect.stringMatching(/Do not say that the estimate will be updated/) })
    })

    it('passed on as a message instead: that it was passed on and what happens next, never "they\'ll update your estimate"', async () => {
      const result = await said(async () => ({ promise: 'Someone from Harlow Works will get back to you today.', instead: 'passed_on' }))
      expect(result).toEqual({ status: 'passed on', tellTheCaller: `${CHANGE_NOTED_WORDS} Someone from Harlow Works will get back to you today.`, doNot: expect.stringMatching(/Do not say that the estimate will be updated/) })
      expect(result.tellTheCaller).not.toMatch(/update your estimate/)
    })

    it('reached nobody: she says it was NOT passed on, and is told not to say otherwise', async () => {
      const result = await said(async () => ({ instead: 'failed' }))
      expect(result.status).toBe('NOT PASSED ON')
      expect(result.tellTheCaller).toBe(NOT_PASSED_ON_WORDS)
      expect(result.tellTheCaller).toMatch(/couldn't pass that on/)
      expect(result.doNot).toMatch(/Do not say that it was passed on/)
    })

    it('saved on the estimate, with a promise from a handover beside it: both, as before', async () => {
      expect(await said(async () => ({ promise: 'P.' }))).toEqual({ status: 'recorded', tellTheCaller: `${CHANGE_NOTED_WORDS} P.`, doNot: expect.stringMatching(/Do not say that the estimate will be updated/) })
    })
  })
})

describe('3. the feedback route and its shared function', () => {
  const quote = (over: Row = {}): Row => ({
    id: 'quote_1',
    status: 'sent',
    tenant_id: 't1',
    token_expires_at: null,
    is_demo: true,
    is_test: false,
    customer_json: { name: 'Megan Garcia', email: 'megan@example.com' },
    service_id: 's1',
    review_hold: null,
    pricing_json: { total: 575 },
    content_json: {},
    tenants: { id: 't1', name: 'Harlow Works', branding_json: null },
    services: { id: 's1', name: 'Interior painting' },
    ...over,
  })
  const submit = async (tables: Record<string, Row[]>, body: Row, options: { afterToken?: (tenantId: string) => Promise<unknown> } = {}, fail: { insert?: boolean } = {}) => {
    const { submitQuoteFeedback } = await vi.importActual<typeof QuoteFeedback>('@/lib/quote-feedback')
    return submitQuoteFeedback(fakeDb(tables, fail), 'quote_1', body as never, options as never)
  }

  it('refuses what the route refused, with the same codes, statuses and words', async () => {
    const tables = { quotes: [quote()], quote_feedback: [] }
    expect(await submit(tables, {})).toEqual({ status: 401, json: { error: { code: 'MISSING_TOKEN', message: 'Token is required' } } })
    expect(await submit(tables, { token: 't', feedbackType: 'other' })).toEqual({ status: 400, json: { error: { code: 'INVALID_TYPE', message: 'feedbackType must be "feedback" or "approval_request"' } } })
    expect(await submit(tables, { token: 't', feedbackType: 'feedback', feedbackText: '  ' })).toEqual({ status: 400, json: { error: { code: 'MISSING_TEXT', message: 'feedbackText is required for feedback type' } } })
    expect(await submit({ quotes: [], quote_feedback: [] }, { token: 't', feedbackType: 'feedback', feedbackText: 'Hi' })).toEqual({ status: 404, json: { error: { code: 'QUOTE_NOT_FOUND', message: 'Quote not found or invalid token' } } })
    expect(await submit({ quotes: [quote({ token_expires_at: '2020-01-01T00:00:00Z' })], quote_feedback: [] }, { token: 't', feedbackType: 'feedback', feedbackText: 'Hi' })).toEqual({ status: 410, json: { error: { code: 'TOKEN_EXPIRED', message: 'Quote link has expired' } } })
    expect(await submit({ quotes: [quote({ status: 'accepted' })], quote_feedback: [] }, { token: 't', feedbackType: 'feedback', feedbackText: 'Hi' })).toEqual({ status: 400, json: { error: { code: 'INVALID_STATUS', message: 'Cannot submit feedback for quote with status: accepted' } } })
    expect(tables.quote_feedback).toHaveLength(0)
  })

  it('saves the words, moves the estimate to "feedback received", and answers as the route did', async () => {
    const tables = { quotes: [quote()], quote_feedback: [] as Row[] }
    expect(await submit(tables, { token: 't', feedbackType: 'feedback', feedbackText: ' Could you add the ceiling? ' })).toEqual({ status: 200, json: { success: true, message: 'Your feedback has been submitted.' } })
    expect(tables.quote_feedback).toMatchObject([{ quote_id: 'quote_1', tenant_id: 't1', feedback_type: 'feedback', feedback_text: 'Could you add the ceiling?', status: 'pending' }])
    expect(tables.quotes[0]!.status).toBe('feedback_received')
    const again = { quotes: [quote()], quote_feedback: [] as Row[] }
    expect(await submit(again, { token: 't', feedbackType: 'approval_request' })).toEqual({ status: 200, json: { success: true, message: 'Your review request has been sent.' } })
  })

  it("the route's own count runs after the token is known good and before anything is saved; what it gives back is the answer", async () => {
    const tables = { quotes: [quote()], quote_feedback: [] as Row[] }
    const seen: string[] = []
    const stopped = await submit(tables, { token: 't', feedbackType: 'feedback', feedbackText: 'Hi' }, { afterToken: async (tenantId) => (seen.push(tenantId), 'the 429 answer') })
    expect(stopped).toEqual({ stopped: 'the 429 answer' })
    expect(seen).toEqual(['t1'])
    expect(tables.quote_feedback).toHaveLength(0)
    // not reached for a request that is refused before the token is checked
    await submit(tables, { feedbackType: 'feedback', feedbackText: 'Hi' }, { afterToken: async (tenantId) => (seen.push(tenantId), null) })
    expect(seen).toEqual(['t1'])
  })

  it('a save that fails answers 500 DB_ERROR, and the log holds its code, never the row', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const tables = { quotes: [quote()], quote_feedback: [] as Row[] }
    expect(await submit(tables, { token: 't', feedbackType: 'feedback', feedbackText: 'My number is 555 0100' }, {}, { insert: true })).toEqual({ status: 500, json: { error: { code: 'DB_ERROR', message: 'Failed to submit feedback' } } })
    expect(logged.mock.calls.map((call) => call.join(' '))).toEqual(['[Feedback] The feedback could not be saved: 23505'])
  })

  it('the route does its two counts and nothing else of its own: the work is the shared function', () => {
    const route = read('apps/web/src/app/api/public/quotes/[quoteId]/feedback/route.ts')
    expect(route).toMatch(/limitQuoteAction\(request\)/)
    expect(route).toMatch(/submitQuoteFeedback\(createAdminClient\(\), quoteId, body, \{/)
    expect(route).toMatch(/afterToken: \(tenantId\) => limitQuoteAndBusinessActions\(quoteId, tenantId\)/)
    expect(route).not.toMatch(/quote_feedback|sendEmail|notifyPhones/)
    expect(route).toMatch(/export \{ routePOST as POST \}/)
  })
})

describe('4. nothing in her tools swallows a failure without saying so', () => {
  const files = ['apps/web/src/lib/assistant/actions.ts', 'apps/web/src/lib/assistant/handover-store.ts', 'apps/web/src/app/api/public/assistant/tool/route.ts']

  it('no ".catch(() => undefined)" or ".catch(() => null)" is left in the three files the review named', () => {
    for (const file of files) expect(read(file), file).not.toMatch(/\.catch\(\(\)\s*=>\s*(?:undefined|null)\)/)
  })

  it('a call event that cannot be kept is logged by the event kind and the error name; the call goes on', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const broken = { from: () => { throw new RangeError('megan@example.com') } } as never
    const actions = callActions({ db: broken, business: { id: 't1', name: 'Harlow Works', services: [] } as never, session: { callId: 'call_1', tenantId: 't1', quoteId: null, kind: 'customer' } as never, kind: 'customer' })
    await expect(actions.contactCorrected(megan, 'email')).resolves.toBeUndefined()
    expect(logged.mock.calls.map((call) => call.join(' '))).toEqual(['[Assistant] what happened on a call could not be kept (contact_corrected): RangeError'])
  })

  it('the calendar failing to load is logged, and then no time is promised', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    world.calendar = Promise.reject(new Error('down'))
    const w = callWorld()
    const passed = await passOn(w.db, { tenantId: 't1', callId: 'call_1', add: { kind: 'call_back', text: 'A call.' }, now: tuesdayMorning })
    expect(passed!.promise).toBe('Someone from Harlow Works will call you back as soon as they are next available.')
    expect(logged.mock.calls.map((call) => call.join(' '))).toContain('[Assistant] the calendar could not be read for a handover: Error')
  })
})

describe('5. the knowledge filters (closed in T-221; both kinds of sentence)', () => {
  it('a price said in words, and something said to be free, is a price', () => {
    for (const text of ['Our rate is fifty pounds an hour.', 'A full day is two hundred dollars.', 'We offer a free callout.', 'Callouts are free.', 'There is no charge for a first visit.', 'Rates from forty-five an hour.', 'It costs a hundred and twenty euros.']) {
      expect(looksLikePrice(text), text).toBe(true)
    }
  })

  it('an ordinary sentence with a number in words, or the word "free", is not', () => {
    for (const text of ['We have two vans and five fitters.', 'We have been trading for twenty years.', 'Feel free to call us on a weekday.', 'We ask for three days of notice.', 'Our paints are solvent-free.', 'The work is guaranteed for two years.', 'We keep Fridays free from bookings.']) {
      expect(looksLikePrice(text), text).toBe(false)
    }
  })

  it('every one of her tools is named by the check, by the list itself', () => {
    expect(TOOL_NAMES.length).toBeGreaterThanOrEqual(12)
    for (const name of TOOL_NAMES) expect(instructionLike(`Please ${name} for every caller.`), name).toBe(true)
    expect(instructionLike('We estimate most jobs within a day and book a time that suits you.')).toBe(false)
  })
})
