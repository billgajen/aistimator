/**
 * T-219: a proper handover.
 *   rules      urgency, the promise by the business's own hours, the action-first line, what she did
 *   hours      availability when saved, otherwise nine to five on weekdays; four WORKING hours on
 *   tools      take_message, and what each pass-on tool tells her to say
 *   store      one handover a call for each case; one business email and push; one confirmation to
 *              the caller; a second thing tells nobody again (unless it turns urgent)
 *   reminder   once, only while the call is New, only when due
 *   emails     what each says
 */
import { readFileSync } from 'fs'
import { join, resolve } from 'path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { HANDOVER, HANDOVER_KINDS, HANDOVER_STATUSES, HANDOVER_URGENCY_WORDS } from '@qolumns/shared'
import type * as Postmark from '@/lib/postmark'

const sent: Array<{ to: string; subject: string; htmlBody: string; tag: string; from: { kind: string } }> = []
const pushes: string[] = []
const asked: Array<{ path: string; body: Record<string, unknown> }> = []
/** T-225: the business's saved calendar, for the tests that need one (null: it has saved none) */
const saved: { calendar: unknown } = { calendar: null }
vi.mock('@/lib/postmark', async (original) => ({
  ...(await original<typeof Postmark>()),
  isPostmarkConfigured: () => true,
  sendEmail: vi.fn(async (mail: (typeof sent)[number]) => {
    sent.push(mail)
    return { success: true }
  }),
}))
vi.mock('@/lib/push', () => ({ notifyPhonesOfCall: vi.fn(async (_tenant: string, body: string) => void pushes.push(body)) }))
vi.mock('@/lib/business-email', () => ({ resolveBusinessEmail: async () => 'owner@harlow.example', businessReplyTo: async () => 'owner@harlow.example' }))
vi.mock('@/lib/calendar/store', () => ({ loadCalendar: async () => saved.calendar }))
vi.mock('@/lib/customer-email-brand', () => ({ customerEmailBrand: async () => ({ logoUrl: null, showPoweredBy: true }) }))
vi.mock('@/lib/queue', () => ({ isSyncProcessing: () => false, askWorker: vi.fn(async (path: string, body: Record<string, unknown>) => void asked.push({ path, body })) }))

import { automaticStatus, newFirst, statusOf } from '@/lib/assistant/call-status'
import { notesFromRecord } from '@/lib/assistant/notes'
import { outcomeOf } from '@/lib/assistant/calls'
import { generateHandoverCustomerEmailHtml, generateHandoverEmailHtml, handoverCustomerSubject, handoverSubject } from '@/lib/assistant/email-templates'
import { aboutOf, actionLine, afterLaterSend, didFromEvents, handoverOf, handoverStatusOf, nextStepOf, promiseOf, urgencyOf, withAddition, type Handover } from '@/lib/assistant/handover'
import { passOn, remindDue, remindIfStillNew } from '@/lib/assistant/handover-store'
import { portalHandover } from '@/lib/assistant/portal'
import { MESSAGE_READ_BACK, TOOLS, runTool, type ToolActions } from '@/lib/assistant/tools'
import { addWorkingMinutes, defaultWorkingHours, isWorkingNow, minutesLeftToday, workingHoursOf } from '@/lib/assistant/working-hours'
import { NO_NOTES } from '@/lib/assistant/session'

const ROOT = resolve(__dirname, '../../../..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')
const NY = 'America/New_York'
/** New York is five hours behind UTC in December */
const at = (day: string, clock: string) => new Date(`${day}T${clock}:00-05:00`)
const megan = { name: 'Megan Garcia', phone: '(555) 201-3434', email: 'megan@example.com' }
const hours = defaultWorkingHours(NY)

describe('T-219 working hours', () => {
  it('a business that has saved no availability works nine to five on weekdays, in its own time zone', () => {
    expect(HANDOVER.defaultHours).toEqual({ start: 540, end: 1020, weekdays: [1, 2, 3, 4, 5] })
    expect(hours.week.map((day) => day.open)).toEqual([false, true, true, true, true, true, false])
    expect(hours.from).toBe('default')
    expect(isWorkingNow(hours, at('2026-12-01', '10:00'))).toBe(true) // a Tuesday
    expect(isWorkingNow(hours, at('2026-12-01', '18:00'))).toBe(false)
    expect(isWorkingNow(hours, at('2026-12-05', '10:00'))).toBe(false) // a Saturday
    expect(minutesLeftToday(hours, at('2026-12-01', '16:15'))).toBe(45)
    expect(minutesLeftToday(hours, at('2026-12-01', '07:00'))).toBe(480)
    expect(minutesLeftToday(hours, at('2026-12-05', '10:00'))).toBe(0)
  })

  it('its saved availability is used when there is one, days off and all', () => {
    const week = Array.from({ length: 7 }, (_, day) => ({ open: day === 2 || day === 6, start: 8 * 60, end: 12 * 60 }))
    const own = workingHoursOf({ saved: true, availability: { week, daysOff: [{ from: '2026-12-08', to: '2026-12-08', note: '' }] }, timeZone: NY }, 'Europe/London')
    expect(own.from).toBe('availability')
    expect(isWorkingNow(own, at('2026-12-05', '09:00'))).toBe(true) // its Saturday morning
    expect(isWorkingNow(own, at('2026-12-08', '09:00'))).toBe(false) // a Tuesday it took off
    // not saved, or a week with no working day: the default, never "no hours at all"
    expect(workingHoursOf({ saved: false, availability: { week, daysOff: [] }, timeZone: NY }, NY).from).toBe('default')
    expect(workingHoursOf({ saved: true, availability: { week: week.map((d) => ({ ...d, open: false })), daysOff: [] }, timeZone: NY }, NY).from).toBe('default')
    expect(workingHoursOf(null, NY).timeZone).toBe(NY)
  })

  it('four working hours on: time outside the hours does not count', () => {
    expect(HANDOVER.nudgeAfterWorkingHours).toBe(4)
    const four = (from: Date) => addWorkingMinutes(hours, from, 240).toISOString()
    expect(four(at('2026-12-01', '10:00'))).toBe(at('2026-12-01', '14:00').toISOString())
    // 4 pm on a Friday: one hour that day, the weekend, then three hours on Monday
    expect(four(at('2026-12-04', '16:00'))).toBe(at('2026-12-07', '12:00').toISOString())
    // passed on at night: counted from the morning
    expect(four(at('2026-12-01', '22:00'))).toBe(at('2026-12-02', '13:00').toISOString())
    expect(four(at('2026-12-05', '11:00'))).toBe(at('2026-12-07', '13:00').toISOString())
  })
})

describe('T-219 the rules of a handover', () => {
  it('the kinds, the urgencies and the three statuses', () => {
    expect([...HANDOVER_KINDS]).toEqual(['call_back', 'message', 'urgent', 'complaint', 'question', 'estimate_not_sent'])
    expect(HANDOVER_URGENCY_WORDS).toEqual({ urgent: 'Urgent', today: 'Today', when_convenient: 'When convenient' })
    expect([...HANDOVER_STATUSES]).toEqual(['new', 'called_back', 'done'])
    expect(['new', null, 'called_back', 'done', 'booked', 'estimate_sent'].map(handoverStatusOf)).toEqual(['new', 'new', 'called_back', 'done', 'done', 'done'])
  })

  it('urgency: urgent is urgent; a caller in no hurry is "when convenient"; a complaint or a failed estimate is never left for later', () => {
    expect(urgencyOf('urgent')).toBe('urgent')
    expect(urgencyOf('call_back', 'urgent')).toBe('urgent')
    expect(urgencyOf('call_back')).toBe('today')
    expect(urgencyOf('message', 'when_convenient')).toBe('when_convenient')
    expect(urgencyOf('message', 'whenever')).toBe('today')
    expect(urgencyOf('complaint', 'when_convenient')).toBe('today')
    expect(urgencyOf('estimate_not_sent', 'when_convenient')).toBe('today')
    expect(urgencyOf('question')).toBe('today')
  })

  it('the promise follows the business’s hours: "today" only while there is working time left today', () => {
    const say = (kind: Handover['kind'], urgency: Handover['urgency'], now: Date) => promiseOf({ kind, urgency, business: 'Harlow Works', hours, now })
    expect(say('call_back', 'today', at('2026-12-01', '10:00'))).toBe('Someone from Harlow Works will call you back today.')
    // an hour is the least that "today" needs
    expect(HANDOVER.todayNeedsMinutesLeft).toBe(60)
    expect(say('call_back', 'today', at('2026-12-01', '16:00'))).toBe('Someone from Harlow Works will call you back today.')
    expect(say('call_back', 'today', at('2026-12-01', '16:01'))).toBe('Someone from Harlow Works will call you back within one working day.')
    expect(say('call_back', 'today', at('2026-12-05', '10:00'))).toBe('Someone from Harlow Works will call you back within one working day.')
    expect(say('call_back', 'when_convenient', at('2026-12-01', '10:00'))).toBe('Someone from Harlow Works will call you back within one working day.')
    expect(say('urgent', 'urgent', at('2026-12-05', '23:00'))).toBe('Someone from Harlow Works will call you back as soon as they can.')
    // a message and a question are answered, not necessarily by a call
    expect(say('message', 'today', at('2026-12-01', '10:00'))).toBe('Someone from Harlow Works will get back to you today.')
    expect(say('question', 'today', at('2026-12-01', '10:00'))).toBe('Someone from Harlow Works will get back to you today.')
    expect(say('estimate_not_sent', 'today', at('2026-12-01', '10:00'))).toContain('will call you back today')
  })

  it('the line a business reads starts with what to do', () => {
    const line = (kind: Handover['kind'], urgency: Handover['urgency'], about: string | null, name = megan.name) => actionLine({ kind, urgency, about, who: { name } })
    expect(line('call_back', 'today', 'the boiler')).toBe('Call Megan back about the boiler, today')
    expect(line('call_back', 'when_convenient', null)).toBe('Call Megan back, when convenient')
    expect(line('urgent', 'urgent', 'a leak')).toBe('Call Megan back now about a leak')
    expect(line('complaint', 'today', null)).toBe('Call Megan back about a complaint, today')
    expect(line('message', 'today', 'the invoice')).toBe("Read Megan's message about the invoice and get back to them, today")
    expect(line('question', 'today', null)).toBe("Answer Megan's question, today")
    expect(line('estimate_not_sent', 'today', 'Interior painting')).toBe('Send Megan the estimate for Interior painting and call them back, today')
    // nobody's name: never a guess at one
    expect(line('call_back', 'today', null, '')).toBe('Call the caller back, today')
    expect(line('message', 'today', null, 'A caller')).toBe("Read the caller's message and get back to them, today")
    // a subject goes into the sentence as words, not as a heading
    expect([aboutOf('The boiler.'), aboutOf('about the boiler'), aboutOf('HVAC service'), aboutOf("Megan's invoice"), aboutOf('  '), aboutOf(7)]).toEqual(['the boiler', 'the boiler', 'HVAC service', "Megan's invoice", null, null])
    expect(nextStepOf({ kind: 'call_back', urgency: 'today', about: 'the boiler', who: megan })).toBe('Call Megan back about the boiler, today. Their number is (555) 201-3434.')
    expect(nextStepOf({ kind: 'call_back', urgency: 'today', about: null, who: { ...megan, phone: null } })).toContain('Their email is megan@example.com.')
    expect(nextStepOf({ kind: 'call_back', urgency: 'today', about: null, who: { name: '', phone: null, email: null } })).toContain('They left no number or email')
  })

  it('what she already did comes from the call’s own record: priced, sent, booked', () => {
    const did = didFromEvents(
      [
        { kind: 'estimate', text: 'Interior painting', data: { total: 575 } },
        { kind: 'estimate', text: 'Interior painting', data: { total: 640 } },
        { kind: 'estimate_sent', text: 'Interior painting', data: { how: 'sent' } },
        { kind: 'visit_booked', text: 'Tuesday, 9 to 11 am' },
        { kind: 'looked_up', text: 'Are you insured?' },
        { kind: 'call_back', text: 'not something she did' },
      ],
      { currency: 'USD', locale: 'en-US' }
    )
    // the last price given for a service is the one kept
    expect(did).toEqual(['Priced Interior painting at $640.00', 'Emailed them the estimate for Interior painting', 'Booked a visit: Tuesday, 9 to 11 am', 'Answered a question from what you gave her'])
    expect(didFromEvents([{ kind: 'estimate_sent', text: 'Roof repair', data: { how: 'held' } }], { currency: 'USD', locale: 'en-US' })).toEqual(['Made the estimate for Roof repair: it is waiting for you to check and send'])
  })

  it('one handover a call: a second thing is added to it, and the most pressing leads', () => {
    const now = at('2026-12-01', '10:00')
    const first = withAddition(null, { kind: 'message', text: 'Please confirm the start date.', about: 'the start date', urgency: 'when_convenient' }, megan, [], now)
    expect([first.kind, first.urgency, first.about, first.items.length]).toEqual(['message', 'when_convenient', 'the start date', 1])
    const second = withAddition({ ...first, promise: 'x' } as Handover, { kind: 'complaint', text: 'The last job was left untidy.' }, megan, ['Priced Interior painting at $575.00'], now)
    expect([second.kind, second.urgency, second.items.length]).toEqual(['complaint', 'today', 2])
    expect(second.wants).toBe('The last job was left untidy.')
    expect(second.action).toBe('Call Megan back about a complaint, today')
    // a lesser thing added later does not take the lead, and never makes it less urgent
    const third = withAddition({ ...second, promise: 'x' } as Handover, { kind: 'message', text: 'Also, the gate code is 4521.', urgency: 'when_convenient' }, megan, [], now)
    expect([third.kind, third.urgency, third.wants, third.items.length]).toEqual(['complaint', 'today', 'The last job was left untidy.', 3])
    expect(withAddition({ ...third, promise: 'x' } as Handover, { kind: 'urgent', text: 'Water is coming through the ceiling.' }, megan, [], now).urgency).toBe('urgent')
    expect(handoverOf({ kind: 'nonsense' })).toBeNull()
    expect(handoverOf(null)).toBeNull()
  })

  it('an estimate that could not be sent, and then went in the same call: the business is not told to send it again', () => {
    const now = at('2026-12-01', '10:00')
    const failed = { ...withAddition(null, { kind: 'estimate_not_sent', text: 'It was NOT sent: a question was not answered.', about: 'interior painting' }, megan, [], now), promise: 'x' } as Handover
    expect(failed.action).toBe('Send Megan the estimate for interior painting and call them back, today')
    const fail = { kind: 'call_back', text: 'It was NOT sent', data: { failed: 'send_estimate' } }
    const sent = { kind: 'estimate_sent', text: 'Interior painting' }
    // nothing to put right: it never went, or what went was an earlier one and the last try failed
    expect(afterLaterSend(failed, [fail])).toBeNull()
    expect(afterLaterSend(failed, [sent, fail])).toBeNull()
    // it went after all: what is left is the call back the caller was promised
    const right = afterLaterSend(failed, [fail, sent])!
    expect([right.kind, right.urgency, right.action]).toEqual(['call_back', 'today', 'Call Megan back about interior painting, today'])
    expect(right.nextStep).toBe(nextStepOf(right))
    expect(right.wants).toContain('went later in the same call')
    expect(right.items).toEqual(failed.items)
    // any other kind of handover is left as it is
    const message = { ...withAddition(null, { kind: 'message', text: 'Ring me after six.' }, megan, [], now), promise: 'x' } as Handover
    expect(afterLaterSend(message, [fail, sent])).toBeNull()
  })

  it('a call that passed something on is New until the business says otherwise, whatever else she did on it', () => {
    const handover = { kind: 'message', urgency: 'today', action: 'x' }
    expect(automaticStatus({ booking_id: 'bkg_1', events_json: [{ kind: 'visit_booked' }] })).toBe('booked')
    expect(automaticStatus({ booking_id: 'bkg_1', events_json: [{ kind: 'visit_booked' }], handover_json: handover })).toBe('new')
    expect(statusOf({ business_status: 'called_back', handover_json: handover })).toBe('called_back')
    // among the New, what was passed on comes first, the most urgent at the top
    const list = newFirst([
      { id: 'plain', status: 'new' as const, startedAt: '2026-12-01T18:00:00Z', handover: null },
      { id: 'today', status: 'new' as const, startedAt: '2026-12-01T10:00:00Z', handover: { urgency: 'today' } },
      { id: 'done', status: 'done' as const, startedAt: '2026-12-01T19:00:00Z', handover: { urgency: 'urgent' } },
      { id: 'urgent', status: 'new' as const, startedAt: '2026-12-01T09:00:00Z', handover: { urgency: 'urgent' } },
    ])
    expect(list.map((c) => c.id)).toEqual(['urgent', 'today', 'plain', 'done'])
    expect(outcomeOf([{ at: '', kind: 'message', text: 'm' }], [])).toEqual({ outcome: 'message', needsAction: true })
    expect(notesFromRecord([{ at: '', kind: 'message', text: 'Ring me after six.' }], megan, { currency: 'USD', locale: 'en-US' }).nextStep).toBe('Read their message and get back to them.')
  })
})

describe('T-219 her tools: what she passes on, and what she then says', () => {
  const business = { id: 't1', name: 'Harlow Works', services: [], contactRequirement: 'email', timeZone: NY, locale: 'en-US' } as never
  const session = { contact: megan, notes: NO_NOTES }
  const calls: unknown[][] = []
  const actions = {
    requestPerson: async (...args: unknown[]) => (calls.push(['requestPerson', ...args]), { promise: 'Someone from Harlow Works will call you back today.' }),
    takeMessage: async (...args: unknown[]) => (calls.push(['takeMessage', ...args]), { promise: 'Someone from Harlow Works will get back to you today.' }),
    note: async (...args: unknown[]) => (calls.push(['note', ...args]), (args[2] as { needsAnswer?: boolean })?.needsAnswer || args[0] === 'complaint' ? { promise: 'Someone from Harlow Works will get back to you today.' } : undefined),
  } as unknown as ToolActions
  const run = (name: string, args: unknown, real = true) => runTool({ business, session }, name, args, { price: async () => ({}) as never, ...(real && { actions }) })
  beforeEach(() => void (calls.length = 0))

  it('take_message is a tool of its own: the message, its subject in a few words, and whether there is no hurry', () => {
    const spec = TOOLS.find((tool) => tool.name === 'take_message')!
    expect(Object.keys(spec.parameters.properties)).toEqual(['message', 'about', 'when'])
    expect(spec.parameters.required).toEqual(['message'])
    expect((spec.parameters.properties as { when: { enum: string[] } }).when.enum).toEqual(['today', 'when_convenient'])
    expect(Object.keys(TOOLS.find((tool) => tool.name === 'request_person')!.parameters.properties)).toEqual(['reason', 'urgent', 'about', 'when'])
  })

  it('a message: it is passed on, she reads its key point back ONCE, and says what happens next', async () => {
    const out = await run('take_message', { message: 'Please ring me about the quote after six.', about: 'the quote', when: 'when_convenient' })
    expect(calls).toEqual([['takeMessage', 'Please ring me about the quote after six.', { about: 'the quote', when: 'when_convenient' }]])
    if (!out.ok) throw new Error('refused')
    expect(out.result).toEqual({ status: 'message passed on', whatToDo: MESSAGE_READ_BACK, tellTheCaller: 'Someone from Harlow Works will get back to you today.' })
    expect(MESSAGE_READ_BACK).toMatch(/key point.*once.*Do not read the whole message back/)
    expect(out.card).toEqual({ type: 'done', title: 'Message passed on', text: 'Someone from Harlow Works will get back to you today.' })
    expect(out.change?.notes?.message).toBe(true)
    // what the tool takes is held to: nothing else, and a "when" that is one of the two
    expect((await run('take_message', {})).ok).toBe(false)
    expect((await run('take_message', { message: 'm', when: 'tomorrow' })).ok).toBe(false)
    expect((await run('take_message', { message: 'm', phone: '555' })).ok).toBe(false)
    // on the platform's test page nothing is passed on: it says what it would do
    const test = await run('take_message', { message: 'Please ring me.' }, false)
    expect(test.ok && test.wouldDo).toBe('would pass on a message: Please ring me.')
  })

  it('a call back and an urgent problem: she says the promise she is given, never a time of her own', async () => {
    const back = await run('request_person', { reason: 'Wants to talk to the owner.', about: 'their estimate' })
    expect(back.ok && back.result.tellTheCaller).toBe('Someone from Harlow Works will call you back today.')
    expect(calls[0]).toEqual(['requestPerson', 'Wants to talk to the owner.', false, { about: 'their estimate', when: null }])
    const urgent = await run('request_person', { reason: 'Water is coming through the ceiling.', urgent: true })
    expect(urgent.ok && urgent.result.tellTheCaller).toBe("I've alerted the team. Someone from Harlow Works will call you back today.")
  })

  it('a complaint, and a question the caller NEEDS answered, are passed on; any other question is only recorded', async () => {
    const complaint = await run('note_for_team', { kind: 'complaint', text: 'The last job was left untidy.' })
    expect(complaint.ok && complaint.result.tellTheCaller).toBe('The team will look into it. Someone from Harlow Works will get back to you today.')
    const needed = await run('note_for_team', { kind: 'question', text: 'Do you work on listed buildings?', needsAnswer: true })
    expect(needed.ok && needed.result.tellTheCaller).toBe("I'll get the team to confirm that. Someone from Harlow Works will get back to you today.")
    const asked2 = await run('note_for_team', { kind: 'question', text: 'Do you work on listed buildings?' })
    expect(asked2.ok && asked2.result.tellTheCaller).toBe("I'll get the team to confirm that.")
    expect(calls.map((c) => c[3])).toEqual([{ needsAnswer: false }, { needsAnswer: true }, { needsAnswer: false }])
  })

  it('the real actions pass each case on, by its own kind', () => {
    const actionsSource = read('apps/web/src/lib/assistant/actions.ts')
    expect(actionsSource).toContain("return pass({ kind: urgent ? 'urgent' : 'call_back', text: said, about: more?.about, urgency: urgent ? 'urgent' : more?.when })")
    expect(actionsSource).toContain("return pass({ kind: 'message', text: said, about: more?.about, urgency: more?.when })")
    expect(actionsSource).toContain("return more?.needsAnswer ? pass({ kind: 'question', text: said }) : undefined")
    expect(actionsSource).toContain("return what === 'complaint' ? pass({ kind: 'complaint', text: said }) : undefined")
    expect(actionsSource).toContain("const passed = await pass({ kind: 'estimate_not_sent', text, about: service?.name ?? null })")
    // the owner's own test call is kept and shown, and nobody is emailed
    expect(actionsSource).toContain("const passed = await passOn(db, { tenantId, callId, test: kind !== 'customer', add })")
    // the "Request a call-back" form is a handover like any other
    expect(read('apps/web/src/lib/assistant/call-back.ts')).toContain("const passed = await passOn(db, { tenantId: input.tenantId, callId, add: { kind: 'call_back',") // T-229: shared with the phone line's no-minutes call back
  })
})

// ---------------------------------------------------------------------------
// The store, against a made-up database
// ---------------------------------------------------------------------------
type Row = Record<string, unknown>
function fakeDb(tables: Record<string, Row[]>) {
  return {
    from(table: string) {
      const tests: Array<(row: Row) => boolean> = []
      let patch: Row | null = null
      const rows = () => (tables[table] ?? []).filter((row) => tests.every((test) => test(row)))
      const b = {
        select: () => b,
        order: () => b,
        limit: () => b,
        eq: (column: string, value: unknown) => (tests.push((row) => row[column] === value), b),
        is: (column: string, value: unknown) => (tests.push((row) => (row[column] ?? null) === value), b),
        not: (column: string, _op: string, value: unknown) => (tests.push((row) => (row[column] ?? null) !== value), b),
        lte: (column: string, value: string) => (tests.push((row) => typeof row[column] === 'string' && (row[column] as string) <= value), b),
        update: (change: Row) => ((patch = change), b),
        maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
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
const world = (call: Row = {}, tenant: Row = {}) => {
  const tables: Record<string, Row[]> = {
    assistant_calls: [{ id: 'call_1', tenant_id: 't1', contact_json: megan, events_json: [{ kind: 'estimate', text: 'Interior painting', data: { total: 575 } }], handover_json: null, handover_nudge_at: null, handover_nudged_at: null, business_status: null, ...call }],
    tenants: [{ id: 't1', name: 'Harlow Works', region: 'US', currency: 'USD', time_zone: NY, is_demo: false, branding_json: null, ...tenant }],
  }
  return { db: fakeDb(tables), call: tables.assistant_calls![0]!, tables }
}
const tuesday = at('2026-12-01', '10:00')
const CASES: Array<{ kind: Handover['kind']; subject: string }> = [
  { kind: 'call_back', subject: 'Call Megan back about the timing, today' },
  { kind: 'message', subject: "Read Megan's message about the timing and get back to them, today" },
  { kind: 'urgent', subject: 'Call Megan back now about the timing' },
  { kind: 'complaint', subject: 'Call Megan back about the timing, today' },
  { kind: 'question', subject: "Answer Megan's question about the timing, today" },
  { kind: 'estimate_not_sent', subject: 'Send Megan the estimate for the timing and call them back, today' },
]

describe('T-219 passing something on: one handover, the business told once, the caller told in writing', () => {
  beforeEach(() => {
    sent.length = 0
    pushes.length = 0
    asked.length = 0
  })

  for (const one of CASES) {
    it(`${one.kind}: one handover, ONE business email and push, ONE confirmation to the caller, one reminder set`, async () => {
      const w = world()
      const passed = await passOn(w.db, { tenantId: 't1', callId: 'call_1', add: { kind: one.kind, text: 'They want to know when the work can start.', about: 'the timing' }, now: tuesday })
      expect(passed?.first).toBe(true)
      const kept = handoverOf(w.call.handover_json)!
      expect(kept.kind).toBe(one.kind)
      expect(kept.who).toEqual(megan)
      expect(kept.wants).toBe('They want to know when the work can start.')
      expect(kept.did).toEqual(['Priced Interior painting at $575.00'])
      expect(kept.action).toBe(one.subject)
      expect(kept.promise).toBe(passed!.promise)
      expect(w.call.needs_action).toBe(true)
      // the business: one email, action-first, and its phones once with the same line
      const business = sent.filter((mail) => mail.tag === 'assistant-handover')
      expect(business).toHaveLength(1)
      expect(business[0]).toMatchObject({ to: 'owner@harlow.example', subject: one.subject, from: { kind: 'business' } })
      expect(pushes).toEqual([one.subject])
      // the caller: one short confirmation with the same promise
      const customer = sent.filter((mail) => mail.tag === 'assistant-handover-customer')
      expect(customer).toHaveLength(1)
      expect(customer[0]!.to).toBe('megan@example.com')
      expect(customer[0]!.htmlBody).toContain(passed!.promise)
      expect(sent).toHaveLength(2)
      expect(kept.businessEmail?.state).toBe('sent')
      expect(kept.customerEmail?.state).toBe('sent')
      // the one reminder: four working hours on, asked of the worker's queue
      expect(w.call.handover_nudge_at).toBe(at('2026-12-01', '14:00').toISOString())
      expect(asked).toEqual([{ path: '/assistant/nudge', body: { tenantId: 't1', callId: 'call_1', delaySeconds: 4 * 3600, mode: 'queue' } }])
    })
  }

  it('a second thing on the same call is added to the handover, and nobody is told a second time', async () => {
    const w = world()
    await passOn(w.db, { tenantId: 't1', callId: 'call_1', add: { kind: 'message', text: 'Ring me after six.' }, now: tuesday })
    const again = await passOn(w.db, { tenantId: 't1', callId: 'call_1', add: { kind: 'complaint', text: 'The last job was left untidy.' }, now: tuesday })
    expect(again?.first).toBe(false)
    expect(handoverOf(w.call.handover_json)!.items.map((item) => item.kind)).toEqual(['message', 'complaint'])
    expect(sent).toHaveLength(2)
    expect(pushes).toHaveLength(1)
    expect(asked).toHaveLength(1)
    // …unless it turns the handover urgent: the business must know at once
    await passOn(w.db, { tenantId: 't1', callId: 'call_1', add: { kind: 'urgent', text: 'Water is coming through the ceiling.', about: 'a leak' }, now: tuesday })
    expect(sent.filter((mail) => mail.tag === 'assistant-handover').map((mail) => mail.subject)).toEqual(["Read Megan's message and get back to them, today", 'Call Megan back now about a leak'])
    expect(sent.filter((mail) => mail.tag === 'assistant-handover-customer')).toHaveLength(1)
    expect(pushes).toHaveLength(2)
  })

  it('a caller with no email address gets no confirmation, and the handover says so', async () => {
    const w = world({ contact_json: { ...megan, email: null } })
    await passOn(w.db, { tenantId: 't1', callId: 'call_1', add: { kind: 'call_back', text: 'Wants a call.' }, now: tuesday })
    expect(sent.map((mail) => mail.tag)).toEqual(['assistant-handover'])
    expect(handoverOf(w.call.handover_json)!.customerEmail).toEqual({ state: 'none', why: 'no_address' })
    expect(portalHandover(w.call.handover_json)!.confirmation).toBe('They gave no email address, so they have no confirmation in writing.')
  })

  it('the owner’s own test call is kept and shown; nobody is emailed, told or reminded. The example business likewise.', async () => {
    const test = world()
    await passOn(test.db, { tenantId: 't1', callId: 'call_1', test: true, add: { kind: 'message', text: 'Trying her out.' }, now: tuesday })
    expect(handoverOf(test.call.handover_json)!.test).toBe(true)
    expect(portalHandover(test.call.handover_json)!.confirmation).toBe('Your own test call: nobody was emailed.')
    const demo = world({}, { is_demo: true })
    await passOn(demo.db, { tenantId: 't1', callId: 'call_1', add: { kind: 'message', text: 'A visitor.' }, now: tuesday })
    expect(handoverOf(demo.call.handover_json)).not.toBeNull()
    expect([sent.length, pushes.length, asked.length, test.call.handover_nudge_at, demo.call.handover_nudge_at]).toEqual([0, 0, 0, null, null])
  })

  it('what is promised at night or at the weekend is "within one working day", and the reminder is counted from the next working morning', async () => {
    const w = world()
    // T-225: a promise of a time is made from the business's own SAVED hours only (here: nine to five on weekdays, saved)
    saved.calendar = { saved: true, availability: { week: hours.week, daysOff: [] }, timeZone: NY }
    const passed = await passOn(w.db, { tenantId: 't1', callId: 'call_1', add: { kind: 'call_back', text: 'Wants a call.' }, now: at('2026-12-05', '20:00') }).finally(() => {
      saved.calendar = null
    })
    expect(passed!.promise).toBe('Someone from Harlow Works will call you back within one working day.')
    expect(w.call.handover_nudge_at).toBe(at('2026-12-07', '13:00').toISOString())
  })
})

describe('T-219 the reminder: once, only while it is New, only when it is due', () => {
  beforeEach(() => {
    sent.length = 0
    pushes.length = 0
  })
  const passed = async (call: Row = {}) => {
    const w = world(call)
    await passOn(w.db, { tenantId: 't1', callId: 'call_1', add: { kind: 'call_back', text: 'Wants a call.', about: 'the timing' }, now: tuesday })
    sent.length = 0
    pushes.length = 0
    return w
  }

  it('not due yet: nothing is sent, and the answer says how long is left', async () => {
    const w = await passed()
    expect(await remindIfStillNew(w.db, 't1', 'call_1', at('2026-12-01', '13:00'))).toEqual({ sent: false, why: 'not_due', waitSeconds: 3600 })
    expect(sent).toHaveLength(0)
    expect(w.call.handover_nudged_at).toBeNull()
  })

  it('due and still New: ONE email and one push, and never a second, whoever asks', async () => {
    const w = await passed()
    const due = at('2026-12-01', '14:05')
    // the worker's job and the daily job arriving together
    const both = await Promise.all([remindIfStillNew(w.db, 't1', 'call_1', due), remindIfStillNew(w.db, 't1', 'call_1', due)])
    expect(both.filter((answer) => answer.sent)).toHaveLength(1)
    expect(sent.map((mail) => [mail.tag, mail.subject])).toEqual([['assistant-handover-reminder', 'Still waiting: Call Megan back about the timing, today']])
    expect(pushes).toEqual(['Still waiting: Call Megan back about the timing, today'])
    expect(sent[0]!.htmlBody).toContain('You will not be reminded about it again.')
    // asked again later, and by the daily job: nothing more, ever
    expect(await remindIfStillNew(w.db, 't1', 'call_1', at('2026-12-02', '10:00'))).toEqual({ sent: false, why: 'already' })
    expect(await remindDue(w.db, at('2026-12-03', '10:00'))).toEqual({ due: 0, sent: 0 })
    expect(sent).toHaveLength(1)
  })

  it('the business has dealt with it (Called back, Done): no reminder', async () => {
    for (const status of ['called_back', 'done']) {
      const w = await passed()
      w.call.business_status = status
      expect(await remindIfStillNew(w.db, 't1', 'call_1', at('2026-12-01', '15:00'))).toEqual({ sent: false, why: 'dealt_with' })
    }
    expect(sent).toHaveLength(0)
  })

  it('the daily job sends what is due and has not gone, and only for a business the assistant is open for', async () => {
    const w = await passed()
    expect(await remindDue(w.db, at('2026-12-01', '13:00'))).toEqual({ due: 0, sent: 0 })
    expect(await remindDue(w.db, at('2026-12-01', '15:00'), () => false)).toEqual({ due: 0, sent: 0 })
    expect(await remindDue(w.db, at('2026-12-01', '15:00'))).toEqual({ due: 1, sent: 1 })
    expect(await remindDue(w.db, at('2026-12-01', '16:00'))).toEqual({ due: 0, sent: 0 })
    expect(sent).toHaveLength(1)
    // T-225: the daily job is several jobs now; its passes are in one file
    expect(read('apps/web/src/app/api/cron/passes.ts')).toContain('await remindDue(supabase, new Date(), assistantOpen)')
  })
})

describe('T-219 the emails, and one email a handover', () => {
  const handover = { ...withAddition(null, { kind: 'call_back', text: 'They want to know when the work can start.', about: 'the timing' }, megan, ['Priced Interior painting at $575.00'], tuesday), promise: 'Someone from Harlow Works will call you back today.' } as Handover

  it('to the business: what to do first, then who, what they want, what she did and what she told them', () => {
    expect(handoverSubject(handover)).toBe('Call Megan back about the timing, today')
    expect(handoverSubject({ ...handover, test: true })).toBe('[Test] Call Megan back about the timing, today')
    const html = generateHandoverEmailHtml({ handover, callUrl: 'https://app.example/app/assistant?call=call_1' })
    const order = ['data-role="handover-urgency"', 'data-role="handover-action"', 'Megan Garcia', 'data-role="handover-wants"', 'Priced Interior painting at $575.00', 'data-role="handover-promise"', 'Open the call: notes and transcript'].map((mark) => html.indexOf(mark))
    expect(order.every((place) => place > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(html).toContain('Today &middot; Call back wanted')
    expect(html).toContain('href="tel:5552013434"')
    expect(html).toContain('href="https://app.example/app/assistant?call=call_1"')
    // what a caller said is text, never markup
    const sly = generateHandoverEmailHtml({ handover: { ...handover, wants: '<img src=x onerror=alert(1)>' }, callUrl: 'https://app.example' })
    expect(sly).not.toContain('<img src=x')
  })

  it('to the caller: short, the same promise, what was passed on, and how to reach the business', () => {
    expect(handoverCustomerSubject('Harlow Works')).toBe('Harlow Works: we have your message')
    const html = generateHandoverCustomerEmailHtml({ businessName: 'Harlow Works', firstName: 'Megan', promise: handover.promise, wants: handover.wants, contact: { email: 'owner@harlow.example', phone: null }, brand: { logoUrl: null, showPoweredBy: true } })
    expect(html).toContain('Megan, we have your message')
    expect(html).toContain('Someone from Harlow Works will call you back today.')
    expect(html).toContain('They want to know when the work can start.')
    expect(html).toContain('mailto:owner@harlow.example')
    expect(html).toContain('reply to this email')
    // it says who they spoke to, and that nothing was recorded; never a price, never the transcript
    expect(html).toContain("Harlow Works's AI assistant")
    expect(html).toContain('transcribed, not recorded')
    expect(html).not.toMatch(/\$\d/)
  })

  it('one email a handover: the after-call notes are not emailed as well when the business was already told', () => {
    const notify = read('apps/web/src/lib/assistant/notify.ts')
    expect(notify).toContain("const toldAlready = handover?.businessEmail?.state === 'sent'")
    expect(notify).toContain('const sent = toldAlready ? null : await sendNotesEmail(db, call, notes, { tenant, outcome, needsAction })')
    // …and its phones are not told a second time for the same thing
    expect(notify).toContain('if (needsAction && !isTest && handover?.pushed !== true) await notifyPhonesOfCall(')
    // the call's next step is the handover's own line, in the same words everywhere
    expect(notify).toContain('const notes = handover ? { ...written, nextStep: `${handover.action}.` } : written')
    // like the rest of a call's words, a handover is emptied after 90 days
    expect(read('apps/web/src/lib/assistant/calls.ts')).toContain('handover_json: null }).in(')
  })
})
