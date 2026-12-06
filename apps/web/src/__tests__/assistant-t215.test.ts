/**
 * T-215: fixes from the first live calls. What these hold, by the ticket's numbers:
 *   1  an estimate that cannot be sent is said to be NOT sent, a person calls back, and the business
 *      is told what failed; a call's request is not held to a photo minimum it cannot meet;
 *   2  with Full estimates a direct price question with the needed answers reaches the pricing
 *      engine; with prices switched down or off it never does, and the call says how she was set;
 *   3  she follows the caller: no estimate wanted means no more estimate questions, and "when can
 *      you do it?" is a request for a time;
 *   4  a "goodbye" label ends a call only with the caller's own clear goodbye and nothing open;
 *   5  the call's language is held in her instructions and the referee's; a stray foreign phrase
 *      changes nothing;
 *   6  a turn that is not speech (dots, a marker of silence) is never a line of the call;
 *   7  the silence check-in: one fixed question, after real silence from the end of HER turn;
 *   8  a question asked again with no answer in between is a repeat, counted and stopped;
 *   9  a calm pace, and "Slower" when the business asks for it;
 *   10 a question about a price or a time is never a "Question for you".
 */
import { readFileSync } from 'fs'
import { join, resolve } from 'path'
import { describe, expect, it, vi } from 'vitest'
import { ASSISTANT_PACES, ASSISTANT_PACE_WORDS, ASSISTANT_PRICE_WORDS, DEFAULT_ASSISTANT_PACE } from '@qolumns/shared'
import { refusalWords } from '@/lib/assistant/actions'
import { fieldsOfService, neededForAnEstimate, questionsOf } from '@/lib/assistant/business'
import { cleanTranscript } from '@/lib/assistant/calls'
import { SILENT_NOTE, SILENT_SAY } from '@/lib/assistant/config'
import { VOICE_GUARD } from '@/lib/assistant/guard-config'
import { buildBackendInstruction, buildInstruction, buildVoiceInstruction, type CallSetup } from '@/lib/assistant/instructions'
import { LIVE_TUNING, lockedSetup } from '@/lib/assistant/live-token'
import { mergeNotes, notesFromRecord, notesPrompt, questionsForTheBusiness } from '@/lib/assistant/notes'
import { checkSettings, setupWords } from '@/lib/assistant/portal'
import { CHECK_NOTE, CHECK_SAY, NO_REFEREE_STATE, refereePrompt, refereeStep, type RefereeTurn } from '@/lib/assistant/referee'
import { paceOf } from '@/lib/assistant/settings'
import { NOT_SENT_WORDS, PHOTOS_LATER_WORDS, SENT_WORDS, runTool, type ToolActions } from '@/lib/assistant/tools'
import { ASKED_AGAIN, clearGoodbye, hasWords, repeatedQuestion, sameLanguage, silenceDue, somethingOpen, spokenText, type SilenceState } from '@/lib/assistant/turn-rules'
import { business, call, priced } from './voice-fixture'

const ROOT = resolve(__dirname, '../../../..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
const setup = (over: Partial<CallSetup> = {}): CallSetup => ({ hasEmail: true, hasPhone: true, basedIn: '', generalAdvice: true, typical: [], noTypical: [], real: true, ...over })
const her = (text: string): RefereeTurn => ({ who: 'her', text })
const caller = (text: string): RefereeTurn => ({ who: 'caller', text })
const estimates = [{ service: 'Service A', total: 450, say: 'four hundred and fifty dollars' }]
const given = { estimates, visit: null, estimateSent: false, contactChanged: [], last: { serviceId: 'svc_a', answers: [{ fieldId: 'size', value: 2 }] } }

describe('T-215 1: an estimate that cannot be sent', () => {
  it('she says it was NOT sent and that someone will call back; never that the team will send it', async () => {
    const acts = { sendEstimate: vi.fn(async () => ({ ok: false as const, why: 'failed' as const })) } as unknown as ToolActions
    const out = await runTool(call({ session: { notes: given as never } }), 'send_estimate', {}, { price: async () => priced(), actions: acts })
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.result.status).toBe('NOT SENT')
    expect(out.result.tellTheCaller).toBe(NOT_SENT_WORDS)
    expect(NOT_SENT_WORDS).toMatch(/couldn't send/)
    expect(NOT_SENT_WORDS).toMatch(/call you back/)
    // nothing that could be heard as "it worked"
    expect(`${String(out.result.tellTheCaller)} ${out.card?.type === 'done' ? `${out.card.title} ${out.card.text}` : ''}`).not.toMatch(/will send|on its way|emailed|you'll get it/i)
    expect(String(out.result.doNot)).toMatch(/Do not say that it was sent/)
    // the call does not remember it as sent: a later "send it" tries again rather than saying "already on its way"
    expect(out.change?.notes?.estimateSent).toBe(false)
    expect(out.change?.notes?.callBack).toBe(true)
  })

  it('her instructions say the same for a real call, on both engines', () => {
    expect(buildInstruction(business(), setup())).toContain('If it says the estimate was NOT sent, say that plainly and that someone will call them back: never that it was sent, is on its way, or will be emailed.')
    expect(buildBackendInstruction(business(), setup())).toContain('If it answers that the estimate was NOT sent, say that plainly and that someone will call them back.')
    for (const told of [buildInstruction(business(), setup()), buildVoiceInstruction(business(), setup())]) {
      expect(told).toContain('say it is on its way only when the answer says it was sent')
      expect(told).not.toContain("then say you've emailed it")
    }
  })

  it('the business is told what failed, the reason is logged by its code, and no caller detail is in either', () => {
    const actions = code('apps/web/src/lib/assistant/actions.ts')
    // one helper for every way it can fail: a missing service, no contact details, a refusal by the pipeline, a fault
    expect(actions).toContain('It was NOT sent: it could not be made from the call (${reason}). Please send it yourself and call them back.')
    expect(actions).toContain("data: { failed: 'send_estimate', code } }, { needs_action: true })")
    expect(actions.match(/notSent\(/g)?.length).toBe(4)
    expect(actions).toContain("return await notSent('failed', refusalWords(refused?.code, refused?.message), refused?.code ?? null)")
    expect(actions).toMatch(/console\.error\(`\[Assistant\] the estimate request was refused: status \$\{made\.status\}, \$\{refused\?\.code \?\? 'no code'\}/)
    expect(refusalWords('VALIDATION_ERROR', 'Missing required fields: How large is it?')).toBe('Missing required fields: How large is it?')
    expect(refusalWords('OUTSIDE_SERVICE_AREA', 'x')).toBe('the job is outside your service area')
    expect(refusalWords('CREATE_FAILED', 'Failed to create quote')).toBe('a fault on our side')
    expect(refusalWords(undefined, undefined)).toBe('a fault on our side')
  })

  it('a call carries no photo: its request is not held to the photo minimum, and only a call says so', () => {
    const intake = code('apps/web/src/lib/quote-intake.ts')
    expect(intake).toContain('if (serviceWithMedia?.media_config && !input.photosNotPossible) {')
    expect(code('apps/web/src/lib/assistant/actions.ts')).toContain('photosNotPossible: true,')
    // every other check of the pipeline stays: the option is read in that one place
    expect(intake.match(/photosNotPossible/g)?.length).toBe(2)
    // the owner's own test call makes a test estimate (outside the plan), which the worker emails like any other
    expect(code('apps/web/src/lib/assistant/actions.ts')).toContain("isTest: kind !== 'customer',")
  })

  it('what she must ask before an estimate is what the request pipeline will insist on: needed for the price counts, and so do the shared form\'s questions', async () => {
    expect(neededForAnEstimate({ required: true })).toBe(true)
    expect(neededForAnEstimate({ required: false, criticalForPricing: true })).toBe(true)
    expect(neededForAnEstimate({ required: false })).toBe(false)
    const rows = [
      { service_id: null, config_json: { fields: [{ fieldId: 'access', type: 'text', label: 'How do we get in?', required: true }, { fieldId: 'other_only', type: 'text', label: 'For another service', required: true, serviceId: 'svc_z' }, { fieldId: 'size', type: 'number', label: 'A second size question', required: true }] } },
      { service_id: 'svc_a', config_json: { fields: [{ fieldId: 'size', type: 'number', label: 'How large is it?', required: true }] } },
    ] as never
    // the service's own questions, then the shared form's for every service; one for another service is not hers to ask; each once
    expect(fieldsOfService(rows, 'svc_a').map((f) => `${f.fieldId}: ${f.label}`)).toEqual(['size: How large is it?', 'access: How do we get in?'])
    expect(fieldsOfService(rows, 'svc_z').map((f) => f.fieldId)).toEqual(['access', 'other_only', 'size'])
    expect(questionsOf([{ fieldId: 'depth', type: 'number', label: 'How deep?', required: false, criticalForPricing: true } as never])[0]?.required).toBe(true)
    // a question needed for the price and not answered: she is told to ask it, and the engine is not asked
    const fields = [...business().services[0]!.fields, { fieldId: 'depth', type: 'number', label: 'How deep is it?', required: false, criticalForPricing: true }] as never
    const price = vi.fn(async () => priced())
    const out = await runTool(call({ business: { services: [{ ...business().services[0]!, fields }] } }), 'get_estimate', { serviceId: 'svc_a', answers: [{ questionId: 'size', value: '4' }] }, { price, actions: {} as ToolActions, allow: { estimates: true, bookings: true } })
    expect(out).toMatchObject({ ok: false, code: 'MISSING_ANSWERS' })
    expect(!out.ok && out.message).toContain('How deep is it?')
    expect(price).not.toHaveBeenCalled()
  })

  it('sent for a service that asks for photos: the caller hears that a photo may be asked for, and the business is told it has none', async () => {
    const acts = { sendEstimate: vi.fn(async () => ({ ok: true as const, how: 'shown' as const, photosWanted: true })) } as unknown as ToolActions
    const out = await runTool(call({ session: { notes: given as never } }), 'send_estimate', {}, { price: async () => priced(), actions: acts })
    expect(out.ok && out.result.tellTheCaller).toBe(`${SENT_WORDS.shown} ${PHOTOS_LATER_WORDS}`)
    expect(out.ok && out.change?.notes?.estimateSent).toBe(true)
    const notes = notesFromRecord([{ at: 't', kind: 'estimate_sent', text: 'Service A', data: { quoteId: 'qte_1', how: 'shown', waitsForApproval: true, withoutPhotos: true } }], null, { currency: 'USD', locale: 'en-US' })
    expect(notes.done[0]).toMatch(/It has no photos \(a call cannot carry them\)/)
    const plain = await runTool(call({ session: { notes: given as never } }), 'send_estimate', {}, { price: async () => priced(), actions: { sendEstimate: async () => ({ ok: true as const, how: 'sent' as const }) } as unknown as ToolActions })
    expect(plain.ok && plain.result.tellTheCaller).toBe(SENT_WORDS.sent)
  })
})

describe('T-215 2: a direct price question', () => {
  const answers = [{ questionId: 'size', value: '4' }]

  it('with Full estimates, a price question with the needed answers ALWAYS reaches the pricing engine', async () => {
    for (const value of ['4', '12', '1']) {
      const price = vi.fn(async () => priced({ total: 825, subtotal: 825 }))
      const out = await runTool(call(), 'get_estimate', { serviceId: 'svc_a', answers: [{ questionId: 'size', value }] }, { price, actions: {} as ToolActions, allow: { estimates: true, bookings: true } })
      expect(price).toHaveBeenCalledTimes(1)
      expect(out).toMatchObject({ ok: true, engine: { total: 825 }, result: { total: 825, sayTotal: 'eight hundred and twenty-five dollars' } })
    }
  })

  it('her instructions send such a question to the engine, never to "the team"', () => {
    const full = buildInstruction(business(), setup({ prices: 'full' }))
    expect(full).toContain('A direct question about what THEIR job costs')
    expect(full).toContain('ask only for a needed answer that is still missing, then use get_estimate at once.')
    expect(full).toContain('Never answer it with "the team will work it out" when get_estimate can answer it.')
    // the default is Full: a business that changed nothing gets the same
    expect(buildInstruction(business(), setup())).toContain('then use get_estimate at once.')
    expect(buildVoiceInstruction(business(), setup({ prices: 'full' }))).toContain('then delegate to the backend at once.')
  })

  it('a needed answer that is missing is asked for by name, and no price is made up', async () => {
    const price = vi.fn(async () => priced())
    const out = await runTool(call(), 'get_estimate', { serviceId: 'svc_a', answers: [] }, { price, actions: {} as ToolActions, allow: { estimates: true, bookings: true } })
    expect(out).toMatchObject({ ok: false, code: 'MISSING_ANSWERS' })
    expect(!out.ok && out.message).toContain('How large is it?')
    expect(price).not.toHaveBeenCalled()
  })

  it('with "Typical prices only" or "No prices" the engine is never asked, and she is told to pass it on: that is the setting, not a fault', async () => {
    const price = vi.fn(async () => priced())
    const out = await runTool(call(), 'get_estimate', { serviceId: 'svc_a', answers }, { price, actions: {} as ToolActions, allow: { estimates: false, bookings: true } })
    expect(out).toMatchObject({ ok: false, code: 'NO_PRICE' })
    expect(price).not.toHaveBeenCalled()
    const off = buildInstruction(business(), setup({ prices: 'off' }))
    expect(off).toContain('We do not give prices on a call.')
    expect(off).not.toContain('A direct question about what THEIR job costs')
    expect(buildInstruction(business(), setup({ prices: 'typical' }))).not.toContain('then use get_estimate at once.')
  })

  it('a call says how she was set, in the page\'s own words, so "why no price?" is answered by the call', () => {
    expect(setupWords({ prices: 'off', bookings: true, canBook: false, questions: true, advice: true, pace: 'normal' })).toEqual(['Prices: No prices', 'Bookings: on, with no saved availability to book into (she takes the time that suits)', 'Speaking pace: Normal'])
    expect(setupWords({ prices: 'full', bookings: true, canBook: true, questions: false, advice: false, pace: 'slower' })).toEqual(['Prices: Full estimates', 'Bookings: on', 'Answering questions: off', 'General advice: off', 'Speaking pace: Slower'])
    expect(setupWords(null)).toEqual([])
    expect(ASSISTANT_PRICE_WORDS).toEqual({ full: 'Full estimates', typical: 'Typical prices only', off: 'No prices' })
    // kept as the call starts, beside what it cost us; passed to the business in words only
    expect(code('apps/web/src/lib/assistant/begin-call.ts')).toContain('const setup = { prices: state.switches.prices, bookings: state.switches.bookings, canBook: Boolean(calendar?.saved), questions: state.switches.questions, advice: state.switches.advice, pace: state.pace }')
    const detail = code('apps/web/src/app/api/assistant/calls/[id]/route.ts')
    expect(detail).toContain('setupWords(')
    expect(detail).not.toMatch(/usd|tokens/)
    // and the page says, beside the test call's button, which setting that call will follow
    expect(read('apps/web/src/components/assistant/SettingsSections.tsx')).toContain('data-testid="test-call-settings"')
  })
})

describe('T-215 3: she follows the caller', () => {
  it('no estimate wanted: the estimate questions stop, and are not brought back', () => {
    for (const told of [buildInstruction(business(), setup({ canBook: true })), buildVoiceInstruction(business(), setup({ canBook: true }))]) {
      expect(told).toContain('FOLLOW THE CALLER')
      expect(told).toContain('Do what the caller is asking for now, not what you were doing.')
      expect(told).toContain('stop asking the estimate questions at once, and do not bring the estimate up again unless they ask what something costs.')
    }
  })

  it('"when can you do it?" is a request for a time: real free times when she can book, the time that suits when she cannot', async () => {
    const can = buildInstruction(business(), setup({ canBook: true }))
    expect(can).toContain('ask for a time, not for a price. Call get_free_times (why caller_asked) and offer two or three of the real times for a visit')
    const cannot = buildInstruction(business(), setup({ canBook: false }))
    expect(cannot).toContain('ask for a time, not for a price. We cannot book a time on this call, so ask when would suit them')
    expect(cannot).not.toContain('offer two or three of the real times for a visit')

    // the calendar is open with availability saved: the business's own free times, and a card to tap
    const slots = [{ id: '1796000000000-1796003600000', when: 'Monday, November 30, 10:00 am to 11:00 am' }, { id: '1796007200000-1796010800000', when: 'Monday, November 30, 12:00 pm to 1:00 pm' }]
    const freeTimes = vi.fn(async () => ({ zone: 'Eastern time', slots }))
    const offered = await runTool(call(), 'get_free_times', { why: 'caller_asked' }, { price: async () => priced(), actions: { freeTimes } as unknown as ToolActions, allow: { estimates: true, bookings: true } })
    expect(freeTimes).toHaveBeenCalledWith('visit', null)
    expect(offered).toMatchObject({ ok: true, card: { type: 'times', slots }, result: { canBook: true, freeTimes: slots } })
    // no calendar to book into: she takes the time that suits, and records it
    const none = await runTool(call(), 'get_free_times', { why: 'caller_asked' }, { price: async () => priced(), actions: { freeTimes: async () => null } as unknown as ToolActions, allow: { estimates: true, bookings: true } })
    expect(none).toMatchObject({ ok: true, result: { canBook: false } })
    expect(none.ok && String(none.result.whatToDo)).toMatch(/Ask when would suit them, then record it with note_for_team \(kind preferred_time\)/)
  })
})

describe('T-215 4: what ends a call as finished', () => {
  const asked = [her('Yes, we do that. How large is it?')]
  const step = (turn: string, earlier: RefereeTurn[], more: { busy?: boolean; foreign?: boolean } = {}) => refereeStep(NO_REFEREE_STATE, 'goodbye', { turn, earlier, ...more }).action

  it('the first live call\'s ending: a mis-heard answer to her question, labelled goodbye, ends nothing', () => {
    expect(step("C'est tout.", asked)).toEqual({ kind: 'check' })
    expect(step("C'est tout.", [])).toEqual({ kind: 'check' })
    expect(step('That\'s all.', asked)).toEqual({ kind: 'check' })
  })

  it('a goodbye needs BOTH the caller\'s own clear goodbye and nothing open', () => {
    // clear words, nothing open
    expect(step('Thanks, bye.', [her('That is booked for Monday.')])).toEqual({ kind: 'end', reason: 'finished' })
    expect(step('No, that\'s all. Thank you.', [her('Is there anything else I can help with?')])).toEqual({ kind: 'end', reason: 'finished' })
    expect(step('Goodbye.', [])).toEqual({ kind: 'end', reason: 'finished' })
    // clear words, but she has just asked something: not a goodbye yet
    expect(step('Bye.', [her('Would you like me to email this to you?')])).toEqual({ kind: 'check' })
    // nothing open, but the words are not a goodbye
    expect(step('Okay.', [her('That is booked for Monday.')])).toEqual({ kind: 'check' })
    // a price or a booking under way (one of her tools is running)
    expect(step('Thanks, bye.', [her('One moment, let me check.')], { busy: true })).toEqual({ kind: 'check' })
  })

  it('the two halves of the rule, on their own', () => {
    for (const said of ['Bye.', 'Goodbye!', 'Thank you, bye bye.', 'That\'s all, thanks.', 'That is everything.', 'No, nothing else.', "I'm all set.", 'Have a good day.', 'I have everything I need.']) expect(clearGoodbye(said), said).toBe(true)
    for (const said of ["C'est tout.", 'A', 'Two.', 'Standard.', 'Okay.', 'Yes please.', 'Next week.', "That's it, two of them.", 'By the back door.', 'I need to buy one.']) expect(clearGoodbye(said), said).toBe(false)
    expect(somethingOpen([her('How large is it?')])).toBe(true)
    expect(somethingOpen([her('How large is it?'), caller('About four hundred.'), her('Thanks. One moment.')])).toBe(false)
    expect(somethingOpen([her('That is booked. Is there anything else?')])).toBe(false)
    expect(somethingOpen([her('Are you still there?')])).toBe(false)
    expect(somethingOpen([], true)).toBe(true)
    expect(somethingOpen([])).toBe(false)
  })

  it('when unsure she asks whether there is anything else; the page never ends the call on a check', () => {
    expect(CHECK_SAY).toBe('Is there anything else?')
    expect(CHECK_NOTE).toContain('Do not end the call')
    expect(CHECK_NOTE).toContain('"Is there anything else?"')
    const client = code('apps/web/src/lib/assistant/call-client.ts')
    expect(client).toContain("if (action.kind === 'end') this.endCall('referee', action.reason, true)")
    expect(client).toContain("else if (action.kind === 'warn' || action.kind === 'steer' || action.kind === 'check') this.prompt(action.kind)")
    expect(client).toContain('return this.transport?.ask(CHECK_NOTE, CHECK_SAY)')
    // she is told so herself, and the referee is told not to guess
    expect(buildInstruction(business(), setup())).toContain('If you are not sure they are finished, ask "Is there anything else?" instead. Never say goodbye while a question of yours is unanswered, or while a price or a booking is under way.')
    const prompt = refereePrompt({ business: 'Harlow Works', services: ['Service A'] }, "C'est tout.", asked)
    expect(prompt).toContain('A reply to something the assistant has just asked is never goodbye, whatever its words')
    expect(prompt).toContain('When you are unsure whether it is goodbye, do not answer goodbye.')
    // both routes hand the rules the caller's words and what came before
    // T-221: a customer's call takes the referee's counts from the call's own row (an earlier ticket sent again
    // no longer starts them from nought); the platform's private test call still carries them in its ticket
    const said = '{ turn, earlier, busy: body.busy === true, foreign: body.foreign === true })'
    // T-234: a customer's call is also held open while an estimate asked for by email waits for an address
    expect(code('apps/web/src/app/api/public/assistant/referee/route.ts')).toContain('refereeStep(call.state.referee, answer.label, { turn, earlier, busy: body.busy === true || sendPending, foreign: body.foreign === true })')
    expect(code('apps/web/src/app/api/public/assistant/referee/route.ts')).not.toContain('refereeStep(ticket.state')
    expect(code('apps/web/src/app/api/admin/voice-test/referee/route.ts')).toContain(`refereeStep(ticket.state, answer.label, ${said}`)
  })

  it('the other labels are as they were: abuse still warns and then ends, off topic still steers', () => {
    const said = { turn: 'whatever', earlier: asked }
    const first = refereeStep(NO_REFEREE_STATE, 'abusive', said)
    expect(first.action).toEqual({ kind: 'warn' })
    expect(refereeStep(first.state, 'abusive', said).action).toEqual({ kind: 'end', reason: 'abusive' })
    expect(refereeStep(NO_REFEREE_STATE, 'off_topic', said).action).toEqual({ kind: 'steer' })
    expect(refereeStep(NO_REFEREE_STATE, null, said).action).toEqual({ kind: 'none' })
  })
})

describe('T-215 5: the call\'s language', () => {
  it('her instructions hold the call to English, and a stray foreign phrase is a slip of the line', () => {
    for (const told of [buildInstruction(business(), setup()), buildVoiceInstruction(business(), setup())]) {
      expect(told).toContain('THIS CALL IS IN ENGLISH.')
      expect(told).toContain('answer in English for the whole call')
      expect(told).toContain('That is a slip of the line, never the caller changing language.')
      expect(told).toContain('Change language only when the caller speaks whole sentences in another language, more than once.')
    }
  })

  it('the referee is told the same, and a stray phrase heard as another language is acted on by no label', () => {
    const prompt = refereePrompt({ business: 'Harlow Works', services: [] }, "C'est tout.", [])
    expect(prompt).toContain('The call is in English')
    expect(prompt).toContain('is a mis-hearing: answer unsure. Never label it from what it would mean in that other language.')
    for (const label of ['goodbye', 'abusive', 'off_topic'] as const) {
      expect(refereeStep(NO_REFEREE_STATE, label, { turn: "C'est tout.", earlier: [], foreign: true })).toEqual({ state: NO_REFEREE_STATE, action: { kind: 'none' } })
    }
    // whole sentences in another language are the caller's own choice: the rules then apply as ever
    expect(refereeStep(NO_REFEREE_STATE, 'off_topic', { turn: 'Je voudrais parler de tout autre chose avec vous maintenant.', earlier: [], foreign: true }).action).toEqual({ kind: 'steer' })
  })

  it('the engine is given the language as a hint for the caller\'s speech, and the page reads what language a piece was heard as', () => {
    const locked = lockedSetup({ model: 'm', voice: 'v', instruction: 'i', tools: [], language: 'en-US' })
    expect(locked.inputAudioTranscription).toEqual({ languageCodes: ['en-US'] })
    // this model takes no language setting for her speech, so none is sent (it would be refused or ignored)
    expect(JSON.stringify(locked.generationConfig)).not.toMatch(/languageCode/)
    expect(sameLanguage('fr-FR', 'en-US')).toBe(false)
    expect(sameLanguage('en-GB', 'en-US')).toBe(true)
    expect(sameLanguage(undefined, 'en-US')).toBe(true)
    const client = code('apps/web/src/lib/assistant/call-client.ts')
    expect(client).toContain("this.said('caller', content.inputTranscription.text, content.inputTranscription.languageCode)")
    expect(client).toContain('body: JSON.stringify({ ticket: this.ticket, turn, earlier, busy, foreign })')
  })
})

describe('T-215 6: no blank or marker turns', () => {
  it('what is not speech is nothing: dots, a marker of silence, a comment still arriving', () => {
    // the first two are from the owner's calls; "<no speech>{pause}" is from a real call made for this ticket: the form changes
    for (const raw of ['...', '…', ' . . . ', '<!-- Silence -->', '<no speech>{pause}', '<no speech>', '{pause}', '<silence/>', '<!-- silence', '<!--', '<no spe', '{pau', '[silence]', '[inaud', '(pause)', '*no response*', 'silence', '', '   ']) expect(spokenText(raw), JSON.stringify(raw)).toBe('')
    expect(spokenText('Thanks. <no speech>{pause} How large is it?')).toMatch(/^Thanks\. +How large is it\?$/)
    expect(spokenText('Hello there.')).toBe('Hello there.')
    expect(spokenText('I understand... one moment.')).toBe('I understand... one moment.')
    expect(spokenText('Yes, we do. <!-- Silence --> How large is it?')).toMatch(/^Yes, we do\. +How large is it\?$/)
    expect(hasWords('...')).toBe(false)
    expect(hasWords('a')).toBe(true)
    expect(hasWords('4')).toBe(true)
  })

  it('whatever a page sends, such a turn is never saved', () => {
    const saved = cleanTranscript([
      { who: 'her', at: 0.5, text: 'Hello there, how can I help?' },
      { who: 'caller', at: 18.3, text: 'a' },
      { who: 'her', at: 18.5, text: '...' },
      { who: 'caller', at: 47.8, text: 'A' },
      { who: 'her', at: 48, text: '<!-- Silence -->' },
      { who: 'her', at: 50, text: '<no speech>{pause}' },
      { who: 'her', at: 54.3, text: "I've noted that. <!-- Silence -->" },
      { who: 'caller', at: 60, text: '...' },
    ])
    expect(saved.map((line) => `${line.who}: ${line.text}`)).toEqual(['her: Hello there, how can I help?', 'caller: a', 'caller: A', "her: I've noted that."])
  })

  it('the page keeps a line only once it holds a word, and counts what it dropped; she is told to produce nothing', () => {
    const client = code('apps/web/src/lib/assistant/call-client.ts')
    // T-220: the caller's words go through heardText (spoken punctuation such as "{comma}" is not kept)
    expect(client).toContain("const text = who === 'her' ? spokenText(line.raw) : heardText(line.raw)")
    expect(client).toMatch(/if \(hasWords\(text\)\) \{\s*if \(line\.entry\) line\.entry\.text = text\s*else \{\s*line\.entry = \{ who, at: this\.now\(\), text \}\s*this\.results\.transcript\.push\(line\.entry\)/)
    expect(client).toContain('this.results.blanks = (this.results.blanks ?? 0) + 1')
    expect(buildInstruction(business(), setup())).toContain('When you have nothing to say, produce nothing: no dots, no comment, no marker, no tag, no description of silence.')
  })
})

describe('T-215 7: the silence check-in', () => {
  // her turn ended at 30 s; nothing since
  const quiet: SilenceState = { now: 40_000, startedAt: 0, lastVoiceAt: 20_000, lastWordAt: 21_000, lastTurnAt: 26_000, herStoppedAt: 30_000, toolEndedAt: 0, herPlaying: false, waiting: 0, muted: false }
  const ask = VOICE_GUARD.silenceAskSeconds * 1000

  it('only after 10 s of real silence counted from the END of her turn', () => {
    expect(ask).toBe(10_000)
    expect(silenceDue(quiet, ask)).toBe(true)
    expect(silenceDue({ ...quiet, now: 39_900 }, ask)).toBe(false)
    // 2 s after her turn BEGAN (the first live call's "I am waiting for your response") it can never be asked
    expect(silenceDue({ ...quiet, now: 28_200, herStoppedAt: 22_000 }, ask)).toBe(false)
  })

  it('never while she is speaking, while a tool is running, or while the caller is muted; and any sound or word starts the count again', () => {
    expect(silenceDue({ ...quiet, herPlaying: true }, ask)).toBe(false)
    expect(silenceDue({ ...quiet, waiting: 1 }, ask)).toBe(false)
    expect(silenceDue({ ...quiet, muted: true }, ask)).toBe(false)
    expect(silenceDue({ ...quiet, toolEndedAt: 35_000 }, ask)).toBe(false)
    expect(silenceDue({ ...quiet, lastVoiceAt: 36_000 }, ask)).toBe(false)
    expect(silenceDue({ ...quiet, lastWordAt: 36_000 }, ask)).toBe(false)
    // nobody has spoken at all: counted from the start of the call
    expect(silenceDue({ ...quiet, now: 9_000, lastVoiceAt: null, lastWordAt: 0, lastTurnAt: 0, herStoppedAt: 0 }, ask)).toBe(false)
  })

  it('one fixed question, and never "I am waiting"', () => {
    expect(SILENT_SAY).toBe('Are you still there?')
    expect(SILENT_NOTE).toBe('the caller has been silent for a while. Ask "Are you still there?" and nothing else.')
    for (const told of [buildInstruction(business(), setup()), buildVoiceInstruction(business(), setup())]) {
      expect(told).toContain('A system note that the caller has been silent: ask "Are you still there?", once, in those words or very close to them. Nothing else, and never that you are waiting. Without that note, never remark on silence.')
      expect(told).toContain('never say that you are waiting ("I am waiting for your response" is never said)')
    }
    const client = code('apps/web/src/lib/assistant/call-client.ts')
    expect(client).toContain("if (kind === 'silent') speak(SILENT_SAY)")
    // a sound that is not speech is less likely to start a turn of hers at all
    expect(LIVE_TUNING.startOfSpeechSensitivity).toBe('START_SENSITIVITY_LOW')
    expect(lockedSetup({ model: 'm', voice: 'v', instruction: 'i', tools: [], language: 'en-US' }).realtimeInputConfig.automaticActivityDetection).toMatchObject({ startOfSpeechSensitivity: 'START_SENSITIVITY_LOW', silenceDurationMs: 500 })
  })
})

describe('T-215 8: no repeats', () => {
  const first = { who: 'her' as const, text: 'I understand. When would be a good time for us to come by and take a look?' }

  it('the first live call: the same question again after a blank turn, in other words, is a repeat', () => {
    expect(repeatedQuestion([first], 'When would suit you best for us to come by?')).toBe('When would suit you best for us to come by?')
    expect(repeatedQuestion([first], 'When would be a good time for us to come by and take a look?')).not.toBeNull()
    // a noise on the line is not an answer
    expect(repeatedQuestion([first, { who: 'caller', text: 'A' }], 'When would suit you best for us to come by?')).not.toBeNull()
  })

  it('asking again after the caller said something else, in other words, is fair; the same words again are not', () => {
    const answered = [first, { who: 'caller' as const, text: 'I was hoping you could tell me.' }]
    expect(repeatedQuestion(answered, 'Of course. Which day would you like us to come round?')).toBeNull()
    expect(repeatedQuestion(answered, 'When would be a good time for us to come by and take a look?')).not.toBeNull()
    // another question altogether is never a repeat
    expect(repeatedQuestion([first], 'Thanks. And how large is it?')).toBeNull()
    expect(repeatedQuestion([], 'How large is it?')).toBeNull()
  })

  it('the caller asking her to say it again is never a repeat', () => {
    for (const said of ['Sorry?', 'Say that again?', 'What was that?', 'Can you repeat that?', 'What?', "I didn't catch that."]) expect(ASKED_AGAIN.test(said), said).toBe(true)
    for (const said of ['What does it cost?', 'Next week.', 'Why did you repeat?']) expect(ASKED_AGAIN.test(said), said).toBe(false)
    expect(repeatedQuestion([first, { who: 'caller', text: 'Sorry?' }], 'When would be a good time for us to come by and take a look?', true)).toBeNull()
  })

  it('a repeat is counted, she is told quietly not to ask a third time, and the count is kept with the call', () => {
    const client = code('apps/web/src/lib/assistant/call-client.ts')
    expect(client).toContain('const again = repeatedQuestion(before, entry.text, ASKED_AGAIN.test(callerSaid))')
    expect(client).toContain('this.results.repeats = [...(this.results.repeats ?? []), { at: entry.at, text: again }]')
    // quietly: put in her memory, which starts no answer of hers (asking her to speak would be another turn)
    expect(client).toMatch(/this\.transport\?\.remember\(`for your notes: you have now asked "\$\{again\.replace\(\/"\/g, ''\)\}" more than once\. Do not ask it again\. Wait for the caller to speak\.`\)/)
    expect(client).toContain('quality: { repeats: (this.results.repeats ?? []).length, blanks: this.results.blanks ?? 0, trigger: this.results.ending?.trigger ?? null }')
    expect(code('apps/web/src/app/api/public/assistant/progress/route.ts')).toContain('const quality = { repeats: count(q.repeats), blanks: count(q.blanks),')
    expect(buildInstruction(business(), setup())).toContain('When you have asked something and hear nothing clear back, do not ask it again: wait for the caller.')
  })
})

describe('T-215 9: pace', () => {
  it('she is always told to be calm and unhurried; "Slower" adds that she speak more slowly still', () => {
    for (const build of [buildInstruction, buildVoiceInstruction]) {
      const normal = build(business(), setup())
      expect(normal).toContain('Speak at a calm, unhurried pace, in short sentences, with a natural pause between them.')
      expect(normal).not.toContain('MORE SLOWLY')
      expect(build(business(), setup({ pace: 'normal' }))).toBe(normal)
      expect(build(business(), setup({ pace: 'slower' }))).toContain('We have asked you to speak MORE SLOWLY than you normally would')
    }
  })

  it('the setting is Normal (the default) or Slower, and nothing else is saved', () => {
    expect([...ASSISTANT_PACES]).toEqual(['normal', 'slower'])
    expect(DEFAULT_ASSISTANT_PACE).toBe('normal')
    expect(ASSISTANT_PACE_WORDS).toEqual({ normal: 'Normal', slower: 'Slower' })
    expect(checkSettings({ pace: 'slower' })).toEqual({ ok: true, row: { speaking_pace: 'slower' } })
    expect(checkSettings({ pace: 'fast' })).toMatchObject({ ok: false })
    expect(checkSettings({})).toEqual({ ok: true, row: {} })
    expect(paceOf('slower')).toBe('slower')
    for (const other of [null, undefined, '', 'fast', 7]) expect(paceOf(other)).toBe('normal')
    // it reaches her instructions from the business's own setting, and the migration only adds
    expect(code('apps/web/src/lib/assistant/begin-call.ts')).toContain('pace: state.pace,')
    const migration = read('supabase/migrations/00000000000054_t215_assistant_pace.sql')
    expect(migration).toContain("ADD COLUMN IF NOT EXISTS speaking_pace TEXT NOT NULL DEFAULT 'normal'")
    expect(migration.replace(/--.*$/gm, '')).not.toMatch(/\bDROP\b|\bRENAME\b|ALTER COLUMN|\bDELETE\b|\bUPDATE\b/i)
  })
})

describe('T-215 10: what becomes a "Question for you"', () => {
  it('only a question about the business itself: never one about a price or a time', () => {
    const fromModel = [
      { question: 'When can you do it?', about: 'time' },
      { question: 'How much would it cost me for four of them?', about: 'price' },
      { question: 'Do you guarantee the work?', about: 'business' },
      { question: 'What is the weather like there?', about: 'other' },
      { question: 'Something with no subject given' },
      'A bare line, as the model used to write them',
    ]
    expect(questionsForTheBusiness(fromModel)).toEqual(['Do you guarantee the work?'])
    expect(questionsForTheBusiness(null)).toEqual([])
    const merged = mergeNotes(notesFromRecord([], null, { currency: 'USD', locale: 'en-US' }), { wanted: 'A time and a price', couldNotAnswer: fromModel })
    expect(merged.couldNotAnswer).toEqual(['Do you guarantee the work?'])
  })

  it('a question she recorded herself as the call went is always kept, and the model is asked what each question is about', () => {
    const record = notesFromRecord([{ at: 't', kind: 'question', text: 'Do you work weekends?' }], null, { currency: 'USD', locale: 'en-US' })
    expect(mergeNotes(record, { couldNotAnswer: [{ question: 'When can you do it?', about: 'time' }] }).couldNotAnswer).toEqual(['Do you work weekends?'])
    const prompt = notesPrompt({ business: 'Harlow Works', transcript: [], events: [] })
    expect(prompt).toContain('"couldNotAnswer": [{"question": "a question the assistant could not answer, written as the caller asked it", "about": "business"}]')
    expect(prompt).toContain('"price" (what something costs, an estimate, a discount), "time" (when, how soon, a date, a booking, availability)')
    // and it is those kept questions, nothing else, that reach "Questions for you" after a call
    expect(code('apps/web/src/lib/assistant/notify.ts')).toContain('for (const question of notes.couldNotAnswer.slice(0, 5)) await keepQuestion(')
  })
})
