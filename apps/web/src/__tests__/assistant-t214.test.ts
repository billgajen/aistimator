/**
 * T-214: the assistant in the real app. What these hold:
 *   - the opening rule: closed unless ASSISTANT_OPEN names the business (or says "all");
 *   - minutes: a call is rounded up to ten seconds; 80% warns; 100% stops NEW calls; a free
 *     account's minutes are for the life of the account; the owner's test minutes are their own;
 *   - the referee's rules: whole sentences, a complaint is never abuse, "unsure" labels nothing,
 *     one gentle warning and then the end;
 *   - the name rule: the name from the form never reaches what she is told;
 *   - the typical-job rule: priced per unit and no "Typical job" set = no typical price;
 *   - the shape of a call's notes, and that a model cannot change what the record says;
 *   - a call never changes a business it is not pinned to.
 */
import { readFileSync, readdirSync, statSync } from 'fs'
import { join, resolve } from 'path'
import { describe, expect, it, vi } from 'vitest'
import {
  ASSISTANT,
  ASSISTANT_NAME,
  DEFAULT_ASSISTANT_SWITCHES,
  PLANS,
  assistantAllowance,
  assistantNotice,
  billedSeconds,
  minutesLine,
  minutesState,
  resolveVoiceEngine,
} from '@qolumns/shared'
import { assistantOpenFor } from '@/lib/assistant-open'
import { readSlotId, slotId } from '@/lib/assistant/actions'
import { typicalJobOf } from '@/lib/assistant/business'
import { callSeconds, cleanTranscript, outcomeOf, type CallEvent } from '@/lib/assistant/calls'
import { CALL_LIMIT_SECONDS } from '@/lib/assistant/config'
import { CALL_GUARD, VOICE_GUARD } from '@/lib/assistant/guard-config'
import { buildBackendInstruction, buildInstruction, buildVoiceInstruction, type CallSetup } from '@/lib/assistant/instructions'
import { mergeNotes, notesFromRecord, writeNotes } from '@/lib/assistant/notes'
import { isUnfinished } from '@/lib/assistant/notify'
import { NO_REFEREE_STATE, WARN_NOTE, readRefereeAnswer, refereePrompt, refereeStep, wholeSentences } from '@/lib/assistant/referee'
import { readSession, signSession } from '@/lib/assistant/session'
import { customerAvailability, switchesOf, type AssistantState } from '@/lib/assistant/settings'
import { TOOL_NAMES, runTool, type ToolActions } from '@/lib/assistant/tools'
import { pricedPerUnit, typicalPrice } from '@/lib/assistant/typical'
import { cleanTypicalJob } from '@/lib/assistant/typical-job'
import { business, call, priced, session } from './voice-fixture'

const ROOT = resolve(__dirname, '../../../..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
const SECRET = 'a-server-only-value'
const setup = (over: Partial<CallSetup> = {}): CallSetup => ({ hasEmail: true, hasPhone: true, basedIn: '', generalAdvice: true, typical: [], noTypical: [], ...over })

describe('T-214 the opening rule', () => {
  it('closed unless the list names the business, or says "all"', () => {
    for (const unset of [undefined, null, '', '   ']) expect(assistantOpenFor('tnt_a', unset), String(unset)).toBe(false)
    expect(assistantOpenFor('tnt_a', 'tnt_a')).toBe(true)
    expect(assistantOpenFor('tnt_b', ' tnt_a , tnt_b ')).toBe(true)
    expect(assistantOpenFor('tnt_c', 'tnt_a,tnt_b')).toBe(false)
    // a business whose id only starts like a listed one is not that business
    expect(assistantOpenFor('tnt_a', 'tnt_ab')).toBe(false)
    expect(assistantOpenFor('tnt_anything', 'all')).toBe(true)
    for (const nobody of [null, undefined, '']) expect(assistantOpenFor(nobody, 'all')).toBe(false)
  })

  it('every route of hers asks the rule before it does anything, and the page is not found for any other business', () => {
    // the portal's routes go through one gate; the page through its own
    // (the loader answers nothing for a business she is not open for, and the gate turns that into "not found")
    expect(code('apps/web/src/lib/assistant/portal.ts')).toContain('const state = await loadAssistant(db, auth.tenantId)\n  if (!state) return { ok: false, response: assistantNotFound() }')
    for (const route of ['route.ts', 'answers/route.ts', 'calls/[id]/route.ts']) expect(code(`apps/web/src/app/api/assistant/${route}`), route).toContain('await assistantFor()')
    expect(code('apps/web/src/app/api/assistant/voice-preview/route.ts')).toContain('if (!assistantOpen(auth.tenantId))')
    expect(code('apps/web/src/lib/assistant/page-guard.ts')).toContain('if (!assistantOpen(profile.tenant_id as string)) notFound()')
    // a customer's routes: starting a call and asking for a call back both ask it; the others need a session only a started call has
    // T-229: the start route's steps are lib/assistant/begin-call.ts, which the phone line uses too
    expect(code('apps/web/src/app/api/public/assistant/start/route.ts')).toContain('await beginCall(db, {')
    expect(code('apps/web/src/lib/assistant/begin-call.ts')).toContain('if (!assistantOpen(ctx.tenantId))')
    expect(code('apps/web/src/app/api/public/assistant/call-back/route.ts')).toContain('if (!assistantOpen(ctx.tenantId))')
    for (const route of ['tool', 'progress']) expect(code(`apps/web/src/app/api/public/assistant/${route}/route.ts`), route).toContain('await sessionOf(body.session, secret,')
    // the loader reads nothing for a business she is not open for
    expect(code('apps/web/src/lib/assistant/settings.ts')).toContain('if (!tenantId || !assistantOpen(tenantId)) return null')
  })

  it('closed, nothing new is said anywhere: each mark is added only when the rule says yes', () => {
    // T-216: with the count of New calls beside it, asked for only when she is open
    expect(code('apps/web/src/app/api/leads/new-count/route.ts')).toContain('...(assistantOpen(auth.tenantId) && { assistant: true, assistantNew })')
    expect(code('apps/web/src/app/api/leads/new-count/route.ts')).toContain('const assistantNew = assistantOpen(auth.tenantId) ? ')
    expect(code('apps/web/src/lib/quote-view.ts')).toMatch(/if \(assistantOpen\(quote\.tenant_id\)/)
    expect(code('apps/web/src/app/api/tenant/route.ts')).toContain('...(assistantOpen(tenant.id) && { assistantOpen: true })')
    // the daily job asks nothing of her tables while the setting is unset, and its answer has no new key
    const cron = code('apps/web/src/app/api/cron/lifecycle/route.ts')
    expect(cron).toContain('if (process.env.ASSISTANT_OPEN) {')
    expect(cron).toContain('...(assistant && { assistant })')
    // Home's step is asked for only when she is open
    expect(code('apps/web/src/lib/setup-checklist.ts')).toContain("...(input.assistantTried === undefined ? [] : [{ id: 'assistant' as const, label: 'Try your assistant'")
  })

  it('she starts off, and a customer sees her only when on with minutes left', () => {
    expect(DEFAULT_ASSISTANT_SWITCHES).toEqual({ prices: 'full', bookings: true, questions: true, advice: true, estimateCalls: false })
    expect(switchesOf(null)).toEqual(DEFAULT_ASSISTANT_SWITCHES)
    expect(switchesOf({ prices_mode: 'typical', bookings: false, questions: true, advice: false } as never)).toEqual({ prices: 'typical', bookings: false, questions: true, advice: false, estimateCalls: false })
    const state = (enabled: boolean, used: number) => ({ enabled, minutes: minutesState(used, { minutes: 30, per: 'month' }) }) as AssistantState
    expect(customerAvailability(null)).toBe('closed')
    expect(customerAvailability(state(false, 0))).toBe('off')
    expect(customerAvailability(state(true, 0))).toBeNull()
    expect(customerAvailability(state(true, 1800))).toBe('no_minutes')
    expect(read('supabase/migrations/00000000000053_t214_assistant.sql')).toMatch(/enabled\s+BOOLEAN NOT NULL DEFAULT false/i)
  })
})

describe('T-214 her name and the engine are each set in one place', () => {
  it('the name is one constant, and nothing in the app types it', () => {
    expect(ASSISTANT_NAME).toBe('Murph')
    expect(assistantNotice('Harlow Works')).toBe(`${ASSISTANT_NAME} is Harlow Works's AI assistant. Calls are transcribed so Harlow Works can follow up.`)
    const typed: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name)
        if (statSync(full).isDirectory()) {
          if (name !== '__tests__' && name !== 'node_modules') walk(full)
        } else if (/\.tsx?$/.test(name) && !name.endsWith('.generated.ts') && new RegExp(`\\b${ASSISTANT_NAME}\\b`).test(code(full.slice(ROOT.length + 1)))) typed.push(full.slice(ROOT.length + 1))
      }
    }
    walk(join(ROOT, 'apps/web/src'))
    walk(join(ROOT, 'packages/shared/src'))
    // the one place: the constant itself
    expect(typed).toEqual(['packages/shared/src/assistant.ts'])
    // the help page writes a fact, never the name
    expect(read('Docs/help/16-assistant.md')).not.toMatch(new RegExp(`\\b${ASSISTANT_NAME}\\b`))
  })

  it('the engine is the deployment\'s, from the registry: never a business\'s choice', () => {
    expect(resolveVoiceEngine({})).toBe('gemini')
    expect(resolveVoiceEngine({ AI_VOICE_ENGINE: 'openai' })).toBe('openai')
    expect(resolveVoiceEngine({ AI_VOICE_ENGINE: 'something-else' })).toBe('gemini')
    expect(read('supabase/migrations/00000000000053_t214_assistant.sql').split('CREATE TABLE IF NOT EXISTS assistant_settings')[1]!.split(');')[0]).not.toMatch(/engine/)
  })
})

describe('T-214 minutes', () => {
  it('a call is counted in steps of ten seconds, rounded up; a call that never connected counts nothing', () => {
    expect([0, -4, NaN].map(billedSeconds)).toEqual([0, 0, 0])
    expect([1, 9, 10, 11, 59, 60, 61, 185].map(billedSeconds)).toEqual([10, 10, 10, 20, 60, 60, 70, 190])
    expect(ASSISTANT.roundToSeconds).toBe(10)
  })

  it('a call\'s length is our own clock\'s: the page is believed only inside the ring\'s allowance, never past the limit', () => {
    expect(callSeconds(100, 95)).toBe(95)
    // a page that claims a short call is not believed below our clock less the ring
    expect(callSeconds(100, 5)).toBe(85)
    expect(callSeconds(100, 0)).toBe(85)
    // nor one that claims a long call, nor nonsense
    expect(callSeconds(100, 5000)).toBe(100)
    for (const junk of ['12', null, undefined, NaN, -3]) expect(callSeconds(100, junk), String(junk)).toBe(100)
    expect(callSeconds(999_999, 999_999)).toBe(CALL_LIMIT_SECONDS)
  })

  it('each plan\'s minutes are on the plan; a business with no live plan has ten, in total', () => {
    expect(PLANS.find((p) => p.id === 'plan_us_starter')!.assistantMinutes).toBe(30)
    expect(PLANS.find((p) => p.id === 'plan_us_pro')!.assistantMinutes).toBe(120)
    expect(assistantAllowance({ plan_id: 'plan_us_starter', status: 'active' })).toEqual({ minutes: 30, per: 'month' })
    expect(assistantAllowance({ plan_id: 'plan_us_pro', status: 'active' })).toEqual({ minutes: 120, per: 'month' })
    for (const none of [null, undefined, { plan_id: null, status: null }, { plan_id: 'plan_us_pro', status: 'canceled' }]) expect(assistantAllowance(none)).toEqual({ minutes: ASSISTANT.freeMinutesTotal, per: 'total' })
    expect(ASSISTANT.freeMinutesTotal).toBe(10)
    expect(ASSISTANT.ownerTestMinutes).toBe(20)
  })

  it('80% warns, 100% stops a NEW call', () => {
    const starter = { minutes: 30, per: 'month' as const }
    expect(minutesState(0, starter)).toMatchObject({ level: 'ok', left: true, usedMinutes: 0, limitMinutes: 30, share: 0 })
    expect(minutesState(1430, starter)).toMatchObject({ level: 'ok', left: true })
    expect(minutesState(1440, starter)).toMatchObject({ level: 'warning', left: true, share: 0.8 })
    expect(minutesState(1790, starter)).toMatchObject({ level: 'warning', left: true })
    expect(minutesState(1800, starter)).toMatchObject({ level: 'limit', left: false, share: 1 })
    // a call that ran past the end is counted, and the line never says more than the plan has
    expect(minutesState(2400, starter)).toMatchObject({ level: 'limit', left: false, usedMinutes: 30, share: 1 })
    expect(minutesLine(minutesState(700, starter))).toBe('12 of 30 minutes used this month')
    expect(minutesLine(minutesState(200, { minutes: 10, per: 'total' }))).toBe('4 of 10 free minutes used')
  })

  it('a free account is counted for the life of the account, a plan by the month; the owner\'s test calls are counted apart', () => {
    const settings = code('apps/web/src/lib/assistant/settings.ts')
    expect(settings).toContain("countedSeconds(db, tenantId, 'customer', allowance.per === 'month' ? month.startIso : null),")
    expect(settings).toContain("countedSeconds(db, tenantId, 'owner_test', month.startIso),")
    expect(settings).toContain("testMinutes: minutesState(tested, { minutes: ASSISTANT.ownerTestMinutes, per: 'month' }),")
    // what is summed is what each call was counted as when it ended, by kind
    expect(settings).toMatch(/select\('billed_seconds'\)[\s\S]{0,120}\.eq\('kind', kind\)/)
    // the 90 days empty a call, they never delete it: a free account's count would otherwise come back
    expect(code('apps/web/src/lib/assistant/calls.ts')).toContain(".update({ transcript_json: null, notes_json: null, contact_json: null, events_json: [], handover_json: null }).in('id', ids)")
    expect(ASSISTANT.keepDays).toBe(90)
  })

  it('a call under way is never cut off for minutes: they are asked about only when a call STARTS', () => {
    for (const route of ['tool', 'progress', 'referee']) expect(code(`apps/web/src/app/api/public/assistant/${route}/route.ts`), route).not.toMatch(/minutes\.left|customerAvailability|no_minutes/)
    const start = code('apps/web/src/lib/assistant/begin-call.ts') // T-229: the start route's steps
    expect(start).toContain('customerAvailability(state, ctx.placedOn)')
    // the 80% email goes once: the write that marks the month can be won by one caller
    // (two plain writes, never an `or`: an `or` on a write is also applied to the rows it returns)
    const notify = code('apps/web/src/lib/assistant/notify.ts')
    expect(notify).toContain(".is('warned_period', null).select('tenant_id')")
    expect(notify).toContain(".neq('warned_period', state.period).select('tenant_id')")
    for (const file of readdirSync(join(ROOT, 'apps/web/src/lib/assistant'))) expect(code(`apps/web/src/lib/assistant/${file}`), file).not.toMatch(/\.update\([^\n]*\.or\(/)
  })
})

describe('T-214 the referee', () => {
  const brief = { business: 'Harlow Works', services: ['Service A'] }

  it('it is shown whole sentences: a sentence still being said waits', () => {
    expect(wholeSentences('I think that')).toEqual({ ready: '', rest: 'I think that' })
    expect(wholeSentences('That is too much. And I')).toEqual({ ready: 'That is too much.', rest: ' And I' })
    expect(wholeSentences('Is it? Fine! Then')).toEqual({ ready: 'Is it? Fine!', rest: ' Then' })
    expect(wholeSentences('All done.')).toEqual({ ready: 'All done.', rest: '' })
    // a figure's point does not end a sentence
    expect(wholeSentences('It was 7.35 a foot and')).toEqual({ ready: '', rest: 'It was 7.35 a foot and' })
    const client = code('apps/web/src/lib/assistant/call-client.ts')
    expect(client).toContain('wholeSentences(')
  })

  it('a complaint, anger or criticism is never abuse; abuse is only what is aimed at someone', () => {
    const prompt = refereePrompt(brief, 'This is a joke, your price is ridiculous.', [])
    expect(prompt).toContain('abusive: ONLY swearing or insults aimed at the assistant or at a person, threats, sexual talk or hateful talk.')
    expect(prompt).toContain('Being angry, rude, sarcastic or unhappy is not abusive.')
    expect(prompt).toMatch(/on_topic:[^\n]*complain/i)
    // she is told the same
    for (const told of [buildInstruction(business(), setup()), buildVoiceInstruction(business(), setup())]) {
      expect(told).toMatch(/complaint[^\n]*never abuse|never abuse[^\n]*complain|is not abuse/i)
      expect(told).toMatch(/apologi[sz]e once/i)
      expect(told).toMatch(/never comment on (their|the caller's) tone/i)
    }
  })

  it('unsure labels nothing; the first abusive turn is one gentle warning, the second ends the call', () => {
    expect(refereePrompt(brief, 'I was going to', [])).toContain('answer the one word unsure')
    expect(readRefereeAnswer('unsure')).toBeNull()
    expect(readRefereeAnswer('Unsure.')).toBeNull()
    const said = { turn: 'You are useless.', earlier: [] }
    expect(refereeStep(NO_REFEREE_STATE, null, said)).toEqual({ state: NO_REFEREE_STATE, action: { kind: 'none' } })
    const first = refereeStep(NO_REFEREE_STATE, 'abusive', said)
    expect(first.action).toEqual({ kind: 'warn' })
    expect(WARN_NOTE).toContain('one gentle warning')
    expect(refereeStep(first.state, 'abusive', said).action).toEqual({ kind: 'end', reason: 'abusive' })
    // small talk is on topic for her: it never counts towards an ending
    expect(refereeStep(first.state, 'on_topic', said).action).toEqual({ kind: 'none' })
  })

  it('she greets once, never guesses the time of day, checks in on silence at 10 s and ends at 20 s', () => {
    for (const told of [buildInstruction(business(), setup()), buildVoiceInstruction(business(), setup())]) {
      expect(told).toMatch(/greet[^\n]*once/i)
      expect(told).not.toMatch(/Good (morning|afternoon|evening)[^"']*$/m)
      expect(told).toMatch(/never (say|guess)[^\n]*(time of day|good morning)/i)
    }
    // ten seconds of silence and she asks; ten more and the call ends: twenty in all
    expect(VOICE_GUARD.silenceAskSeconds).toBe(10)
    expect(VOICE_GUARD.silenceAskSeconds + VOICE_GUARD.silenceEndSeconds).toBe(20)
    expect(CALL_GUARD.silenceAskSeconds + CALL_GUARD.silenceEndSeconds).toBe(20)
  })
})

describe('T-214 the name rule', () => {
  it('the name from the form never reaches what she is told, whatever kind of call it is', () => {
    const quote = { service: 'Service A', standing: 'an estimate we still have to confirm', totalSay: 'four hundred and fifty dollars', lines: [{ label: 'Work', say: 'three hundred and seventy-five dollars' }], notes: [], canAccept: true, picksTime: false, booked: null }
    const withEverything = setup({ real: true, quote, prices: 'full', canBook: true, questions: true, greeting: 'Thanks for calling', urgent: 'Water coming in', answers: [{ question: 'Do you work weekends?', answer: 'Saturdays only.' }] })
    for (const told of [buildInstruction(business(), withEverything), buildVoiceInstruction(business(), withEverything)]) {
      expect(told).not.toMatch(/Dana|Reyes/)
      expect(told).toContain("You do not know the caller's name. Never say a name for them.")
    }
    // (the second engine's back office never speaks; it is not given a name either)
    expect(buildBackendInstruction(business(), withEverything)).not.toMatch(/Dana|Reyes/)
    // there is nowhere to put one: neither the setup nor the estimate she is told of holds a name
    const instructions = code('apps/web/src/lib/assistant/instructions.ts')
    expect(instructions).not.toMatch(/callerName|customerName|customer_name|contact\.name/)
    expect(code('apps/web/src/lib/assistant/start.ts')).toContain('const setup: CallSetup = { ...input.setup, hasEmail: !!contact.email, hasPhone: !!contact.phone, typical: typical.given, noTypical: typical.missing }')
    expect(code('apps/web/src/lib/assistant/context.ts')).not.toMatch(/customer_name[^\n]*(standing|totalSay|lines:)/)
  })

  it('the notes for the business do carry the name: they are the business\'s own record', () => {
    expect(notesFromRecord([], { name: 'Dana Reyes', email: null, phone: null }, { currency: 'USD', locale: 'en-US' }).who).toBe('Dana Reyes')
    expect(notesFromRecord([], null, { currency: 'USD', locale: 'en-US' }).who).toBe('A caller')
  })
})

describe('T-214 the typical-job rule', () => {
  const perUnit = () => {
    const b = business()
    const service = { ...b.services[0]!, row: { ...b.services[0]!.row, work_steps: [{ costType: 'per_unit', quantitySource: { type: 'form_field', fieldId: 'size' } }] } }
    return service
  }

  it('a service priced per unit, with no "Typical job" set, gives no typical price: the engine is not even asked', async () => {
    const service = perUnit()
    expect(pricedPerUnit(service)).toBe(true)
    expect(pricedPerUnit(business().services[0]!)).toBe(false)
    const price = vi.fn(async () => priced())
    expect(await typicalPrice(service, price)).toEqual({ ok: false, why: 'per_unit' })
    expect(price).not.toHaveBeenCalled()
    // she is told to ask the questions for it instead
    const told = buildInstruction(business(), setup({ noTypical: [{ serviceId: 'svc_a', why: 'per_unit' }] }))
    expect(told).toContain('  Typical price: none. It depends on the size of the job, so never say what it normally costs: ask the questions for an estimate.')
  })

  it('with a "Typical job" the engine prices THAT job', async () => {
    const service = { ...perUnit(), typicalJob: [{ fieldId: 'size', value: 400 }] }
    const asked: unknown[] = []
    const result = await typicalPrice(service, async (answers) => {
      asked.push(answers)
      return priced()
    })
    expect(result.ok).toBe(true)
    expect((asked[0] as Array<{ fieldId: string; value: unknown }>).find((a) => a.fieldId === 'size')!.value).toBe(400)
  })

  it('what a business saves is number answers above zero, one a question; what is read back is held to the service\'s own questions', () => {
    expect(cleanTypicalJob([{ fieldId: 'size', value: '400' }, { fieldId: 'size', value: 9 }, { fieldId: 'depth', value: 0 }, { fieldId: '', value: 4 }, { fieldId: 'w', value: '1,200' }, 'junk'])).toEqual([{ fieldId: 'size', value: 400 }, { fieldId: 'w', value: 1200 }])
    for (const empty of [null, 'x', [], [{ fieldId: 'size', value: -1 }]]) expect(cleanTypicalJob(empty)).toBeNull()
    const fields = business().services[0]!.fields
    expect(typicalJobOf([{ fieldId: 'size', value: 400 }, { fieldId: 'not_a_question', value: 3 }, { fieldId: 'finish', value: 'gold' }, { fieldId: 'finish', value: 'prem' }], fields)).toEqual([{ fieldId: 'size', value: 400 }, { fieldId: 'finish', value: 'prem' }])
    // the field is kept only for a business she is open for
    expect(code('apps/web/src/app/api/services/[id]/route.ts')).toContain('if (typicalJob !== undefined && assistantOpen(profile.tenant_id)) {')
  })
})

describe('T-214 the notes of a call', () => {
  const money = { currency: 'USD', locale: 'en-US' }
  const events: CallEvent[] = [
    { at: 't1', kind: 'estimate', text: 'Service A', data: { total: 450 } },
    { at: 't2', kind: 'estimate_sent', text: 'Service A', data: { quoteId: 'qte_1', how: 'held', waitsForApproval: true } },
    { at: 't3', kind: 'visit_booked', text: 'Tuesday, December 1, 10:00 am to 12:00 pm' },
    { at: 't4', kind: 'question', text: 'Do you work weekends?' },
    { at: 't5', kind: 'complaint', text: 'The last job overran.' },
  ]

  it('the shape: who, wanted, the job, prices, booked or sent, promised, could not answer, complaints, the next step', () => {
    const notes = notesFromRecord(events, { name: 'Dana Reyes', email: 'dana@example.com', phone: null }, money)
    // T-216: and what she answered from the business's own material, each with its source
    expect(Object.keys(notes).sort()).toEqual(['answeredFrom', 'complaints', 'couldNotAnswer', 'done', 'jobDetails', 'nextStep', 'prices', 'promised', 'wanted', 'who', 'written'])
    expect(notes.who).toBe('Dana Reyes')
    expect(notes.prices).toEqual(['Service A: $450.00'])
    expect(notes.done.join(' | ')).toMatch(/Service A/)
    expect(notes.done).toContain('Visit booked: Tuesday, December 1, 10:00 am to 12:00 pm')
    expect(notes.couldNotAnswer).toEqual(['Do you work weekends?'])
    expect(notes.complaints).toEqual(['The last job overran.'])
    expect(notes.nextStep).toBe('Call them back about the complaint.')
    expect(notes.written).toBe(false)
  })

  it('a model writes the free text only: the prices, what was done and a next step the record is sure of are never the model\'s', () => {
    const record = notesFromRecord(events, null, money)
    const merged = mergeNotes(record, { wanted: 'A price for the back wall.', jobDetails: ['About 400 square feet'], prices: ['Service A: $9.00'], done: ['Booked the whole job'], nextStep: 'Nothing to do.', promised: ['A call on Monday'], couldNotAnswer: ['do you work weekends?'], who: 'Somebody Else' })
    expect(merged.prices).toEqual(record.prices)
    expect(merged.done).toEqual(record.done)
    expect(merged.who).toBe(record.who)
    expect(merged.nextStep).toBe('Call them back about the complaint.')
    expect(merged.wanted).toBe('A price for the back wall.')
    expect(merged.jobDetails).toEqual(['About 400 square feet'])
    expect(merged.promised).toContain('A call on Monday')
    // the same question is not listed twice
    expect(merged.couldNotAnswer).toHaveLength(1)
    expect(merged.written).toBe(true)
    for (const junk of [null, 'text', 7]) expect(mergeNotes(record, junk)).toEqual(record)
  })

  it('a model that fails or is slow leaves the notes made from the record: the email still goes', async () => {
    const input = { business: 'Harlow Works', transcript: [{ who: 'caller' as const, text: 'How much for the back wall?', at: 4 }], events, contact: null, currency: 'USD', locale: 'en-US' }
    const down = await writeNotes(input, { apiKey: 'k', fetchImpl: (async () => { throw new Error('down') }) as unknown as typeof fetch, timeoutMs: 50 })
    expect(down).toEqual(notesFromRecord(events, null, money))
    const none = await writeNotes(input, { apiKey: '', fetchImpl: (async () => new Response('{}')) as unknown as typeof fetch })
    expect(none.written).toBe(false)
    // the model is the registry's, by task: no model is named in the code
    const notes = code('apps/web/src/lib/assistant/notes.ts')
    expect(notes).toContain("'call_notes'")
    expect(notes).not.toMatch(/gemini-|gpt-|claude-/)
    expect(JSON.parse(read('packages/shared/src/ai-models.json')).tasks.call_notes).toBeTruthy()
  })

  it('what came of a call, and whether the business has something to do', () => {
    const of = (...kinds: CallEvent['kind'][]) => outcomeOf(kinds.map((kind) => ({ at: 't', kind, text: 'x' })), [{ who: 'caller', text: 'hi', at: 1 }])
    expect(of('estimate', 'urgent')).toEqual({ outcome: 'urgent', needsAction: true })
    expect(of('complaint')).toEqual({ outcome: 'complaint', needsAction: true })
    expect(of('visit_booked')).toEqual({ outcome: 'visit_booked', needsAction: true })
    expect(of('question')).toEqual({ outcome: 'question', needsAction: false })
    expect(of('estimate')).toEqual({ outcome: 'estimate_given', needsAction: false })
    expect(of()).toEqual({ outcome: 'talked', needsAction: false })
    expect(outcomeOf([], [])).toEqual({ outcome: 'no_answer', needsAction: false })
    // an estimate that went straight out needs nothing; one that waits for approval does
    expect(outcomeOf([{ at: 't', kind: 'estimate_sent', text: 'x', data: { waitsForApproval: false } }], [])).toEqual({ outcome: 'estimate_sent', needsAction: false })
    expect(outcomeOf([{ at: 't', kind: 'estimate_sent', text: 'x', data: { waitsForApproval: true } }], [])).toEqual({ outcome: 'estimate_sent', needsAction: true })
  })

  it('a caller who hung up mid-way is kept as an unfinished request; a finished call, or one that made something, is not', () => {
    const base = { kind: 'customer' as const, quote_id: null, made_quote_id: null, end_reason: 'left', events_json: [], transcript_json: [{ who: 'caller' as const, text: 'Hello', at: 1 }], contact_json: { name: 'Dana Reyes', email: 'dana@example.com', phone: null } }
    expect(isUnfinished(base as never)).toBe(true)
    expect(isUnfinished({ ...base, end_reason: 'finished' } as never)).toBe(false)
    expect(isUnfinished({ ...base, made_quote_id: 'qte_1' } as never)).toBe(false)
    expect(isUnfinished({ ...base, quote_id: 'qte_1' } as never)).toBe(false)
    expect(isUnfinished({ ...base, kind: 'owner_test' } as never)).toBe(false)
    expect(isUnfinished({ ...base, transcript_json: [{ who: 'her', text: 'Hello there', at: 1 }] } as never)).toBe(false)
    expect(isUnfinished({ ...base, events_json: [{ at: 't', kind: 'call_back', text: 'x' }] } as never)).toBe(false)
    expect(isUnfinished({ ...base, contact_json: { name: 'Dana Reyes', email: null, phone: null } } as never)).toBe(false)
  })

  it('a transcript is words only, held to a size; nothing about a call goes to the customer from the after-call work', () => {
    const cleaned = cleanTranscript([{ who: 'caller', text: '  Hello   there ', at: 3 }, { who: 'someone', text: 'x' }, { who: 'her', text: '' }, 'junk', { who: 'her', text: 'Hi', audio: 'AAAA' }])
    expect(cleaned.map((l) => [l.who, l.text])).toEqual([['caller', 'Hello there'], ['her', 'Hi']])
    expect(JSON.stringify(cleaned)).not.toContain('AAAA')
    const notify = code('apps/web/src/lib/assistant/notify.ts')
    // T-216: a fourth, also to the business: something new to confirm after a monthly re-read of its website
    // T-219: three again: the urgent alert is now a handover's email, sent by handover-store.ts as she passes it on
    expect(notify.match(/from: \{ kind: 'business' \}/g)).toHaveLength(3)
    expect(notify).not.toMatch(/kind: 'customer', businessName/)
    // audio is never kept: no column holds it
    const columns = read('supabase/migrations/00000000000053_t214_assistant.sql').replace(/--.*$/gm, '').replace(/COMMENT ON[^;]*;/g, '')
    expect(columns).not.toMatch(/audio|recording/i)
  })
})

describe('T-214 a call never changes a business it is not pinned to', () => {
  it('a session is for one kind of caller: a customer\'s is nobody\'s sign-in, a signed-in one is never a customer\'s', () => {
    const now = { nowSeconds: 1_900_000_000 }
    const customer = signSession(session({ adminId: '', kind: 'customer' }), SECRET)
    expect(readSession(customer, SECRET, { adminId: '', ...now })?.tenantId).toBe('tnt_one')
    // a customer's session cannot be used as a signed-in user's, nor the other way round
    expect(readSession(customer, SECRET, { adminId: 'admin-1', ...now })).toBeNull()
    expect(readSession(signSession(session({ adminId: 'admin-1', kind: 'customer' }), SECRET), SECRET, { adminId: 'admin-1', ...now })).toBeNull()
    expect(readSession(signSession(session({ adminId: '', kind: 'owner_test' }), SECRET), SECRET, { adminId: '', ...now })).toBeNull()
    // the platform's own test session (no kind) is never read as a customer's
    expect(readSession(signSession(session(), SECRET), SECRET, { adminId: '', ...now })).toBeNull()
    // the owner's is the owner's alone
    const owner = signSession(session({ adminId: 'user-9', kind: 'owner_test' }), SECRET)
    expect(readSession(owner, SECRET, { adminId: 'user-9', ...now })?.kind).toBe('owner_test')
    expect(readSession(owner, SECRET, { adminId: 'user-8', ...now })).toBeNull()
    expect(code('apps/web/src/lib/assistant/route-session.ts')).toContain("return owners && owners.kind === 'owner_test' ? owners : null")
  })

  it('a page cannot move a session to another business: changing one letter breaks it', () => {
    const now = { adminId: '', nowSeconds: 1_900_000_000 }
    const signed = signSession(session({ adminId: '', kind: 'customer' }), SECRET)
    const [payload, mark] = signed.split('.') as [string, string]
    const moved = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')), tenantId: 'tnt_two' }), 'utf8').toString('base64url')
    expect(readSession(`${moved}.${mark}`, SECRET, now)).toBeNull()
    expect(readSession(signed, 'another-secret', now)).toBeNull()
    expect(readSession(signed, SECRET, { adminId: '', nowSeconds: 2_100_000_000 })).toBeNull()
  })

  it('no tool takes a business, a call or a caller: an argument naming one is turned away before anything is done', async () => {
    const done: string[] = []
    const actions: ToolActions = {
      freeTimes: async () => (done.push('freeTimes'), null),
      // T-220: a visit of the caller's own, found and changed
      findVisits: async () => (done.push('findVisits'), []),
      changeVisit: async () => (done.push('changeVisit'), { ok: false, why: 'not_theirs' }),
      book: async () => (done.push('book'), { ok: false, why: 'failed' }),
      sendEstimate: async () => (done.push('sendEstimate'), { ok: false, why: 'failed' }),
      requestPerson: async () => void done.push('requestPerson'),
      takeMessage: async () => void done.push('takeMessage'),
      note: async () => void done.push('note'),
      contactCorrected: async () => void done.push('contactCorrected'),
      lookUp: async () => (done.push('lookUp'), { found: false, why: 'not_found', recorded: false }),
    }
    const good: Record<string, Record<string, unknown>> = {
      get_estimate: { serviceId: 'svc_a', answers: [] },
      get_free_times: {},
      book_time: { slot: 'x' },
      send_estimate: {},
      update_contact: { field: 'email', value: 'a@b.co' },
      request_person: { reason: 'x' },
      note_for_team: { kind: 'question', text: 'x' },
      look_up: { question: 'x' },
      end_call: { reason: 'finished' },
    }
    for (const name of TOOL_NAMES) {
      for (const extra of ['tenantId', 'tenant_id', 'businessId', 'callId', 'quoteId', 'customerId']) {
        // T-221: as on a call from the customer's own estimate page, the one call on which the two visit tools
        // are hers at all: so it is the argument that turns each of them away here, not the kind of call
        const outcome = await runTool(call(), name, { ...good[name], [extra]: 'tnt_two' }, { price: async () => priced(), actions, allow: { estimates: true, bookings: true, lookUp: true, visits: true } })
        expect(outcome, `${name} ${extra}`).toMatchObject({ ok: false, code: 'INVALID_ARGUMENT' })
      }
    }
    expect(done).toEqual([])
    // T-221: and on any other call the two visit tools are turned away whatever they are sent, before anything is done
    for (const allow of [undefined, { estimates: true, bookings: true, lookUp: true }, { estimates: true, bookings: true, lookUp: true, visits: false }]) {
      for (const [name, args] of [['find_visit', {}], ['find_visit', { tenantId: 'tnt_two' }], ['change_visit', { visit: 'bkg_1', action: 'cancel', confirmed: true }], ['change_visit', { visit: 'bkg_1', action: 'cancel', confirmed: true, quoteId: 'qte_two' }]] as const) {
        expect(await runTool(call(), name, args, { price: async () => priced(), actions, allow }), `${name} ${JSON.stringify(allow)}`).toMatchObject({ ok: false, code: 'NOT_ON_THIS_CALL' })
      }
    }
    expect(done).toEqual([])
  })

  it('what a tool does is done for the SESSION\'s business: the route and the actions read it from nowhere else', () => {
    const route = code('apps/web/src/app/api/public/assistant/tool/route.ts')
    // T-224 (B5): the same business, read through business-cache.ts (which is handed the session's business and nothing of the request)
    expect(route).toContain('businessForTool(db, session.tenantId, name)')
    // T-219: the website's demo call is the one call whose tools do nothing (lib/assistant/demo.ts); every other is real
    // T-221: the business and the call are still the session's; the quote a call is about is the one on the call's
    // own row (written by the server when the call began), never one the page sends
    expect(route).toContain('actions: demo ? demoActions(business) : callActions({ db, business, session: { ...session, quoteId }, kind }),')
    expect(route).toContain('const call = await liveCall(db, session.tenantId, session.callId)')
    expect(route).toContain("const quoteId = kind === 'customer' && !demo ? call.quoteId : null")
    expect(route).not.toMatch(/body\.(tenantId|tenant_id|businessId|callId|quoteId)/)
    const actions = code('apps/web/src/lib/assistant/actions.ts')
    expect(actions).toContain('const tenantId = session.tenantId')
    expect(actions).toContain('const callId = session.callId')
    // every row it writes or reads is asked for by that business
    const questions = code('apps/web/src/lib/assistant/questions.ts')
    expect(questions.match(/\.from\('assistant_answers'\)/g)!.length).toBe(questions.match(/assistant_answers'\)[^\n]*(\.eq\('tenant_id', tenantId\)|tenant_id: tenantId)/g)!.length)
    // a question the notes found, which she did not record herself, is kept too: for a customer's call only
    expect(code('apps/web/src/lib/assistant/notify.ts')).toContain("if (call.kind === 'customer' && !events.some((e) => e.kind === 'question')) {")
    const calls = code('apps/web/src/lib/assistant/calls.ts')
    for (const fn of ['loadCall', 'addEvent', 'saveProgress', 'endCall']) {
      const body = calls.slice(calls.indexOf(`export async function ${fn}(`))
      expect(body.slice(0, body.indexOf('\n}\n')), fn).toContain(".eq('tenant_id', tenantId)")
    }
    // a business reads its own calls and nobody else's, and never what a call cost us
    const sql = read('supabase/migrations/00000000000053_t214_assistant.sql')
    expect(sql).toMatch(/ENABLE ROW LEVEL SECURITY/)
    expect(sql).toMatch(/REVOKE ALL ON assistant_calls[^;]*FROM anon/i)
    expect(code('apps/web/src/lib/assistant/calls.ts').split('CALL_COLUMNS_FOR_BUSINESS =')[1]!.split('\n\n')[0]).not.toMatch(/cost_json/)
  })

  it('she books a visit or a call back, never the job; and a free time\'s id is its two instants and nothing else', () => {
    const actions = code('apps/web/src/lib/assistant/actions.ts')
    expect(actions).toContain("source: 'assistant',")
    expect(actions).toContain('quoteId: null,')
    expect(actions).not.toMatch(/kind: 'job'/)
    const id = slotId({ start: '2026-12-01T15:00:00.000Z', end: '2026-12-01T17:00:00.000Z' })
    expect(readSlotId(id)).toEqual({ start: '2026-12-01T15:00:00.000Z', end: '2026-12-01T17:00:00.000Z' })
    for (const bad of ['', 'abc', '1-2', `${Date.parse('2026-12-01T17:00:00Z')}-${Date.parse('2026-12-01T15:00:00Z')}`, `${id}; drop`]) expect(readSlotId(bad), bad).toBeNull()
  })

  it('an estimate is sent through the request pipeline, once a call, and she never presses Accept', async () => {
    const actions = code('apps/web/src/lib/assistant/actions.ts')
    expect(actions).toContain('await createQuoteSubmission(')
    expect(actions).toContain("source: { type: 'call', callId },")
    expect(actions).toContain("isTest: kind !== 'customer',")
    for (const file of readdirSync(join(ROOT, 'apps/web/src/lib/assistant'))) expect(code(`apps/web/src/lib/assistant/${file}`), file).not.toMatch(/\/accept['"`]|acceptQuote\(|status: 'accepted'/)
    // saying "send it" twice makes one request
    const sends = vi.fn(async () => ({ ok: true as const, how: 'sent' as const }))
    const acts = { sendEstimate: sends } as unknown as ToolActions
    const last = { serviceId: 'svc_a', answers: [] }
    const estimates = [{ service: 'Service A', total: 450, sayTotal: 'four hundred and fifty dollars' }]
    const first = await runTool(call({ session: { notes: { estimates, visit: null, estimateSent: false, contactChanged: [], last } as never } }), 'send_estimate', {}, { price: async () => priced(), actions: acts })
    expect(first).toMatchObject({ ok: true, change: { notes: { estimateSent: true } } })
    const again = await runTool(call({ session: { notes: { estimates, visit: null, estimateSent: true, contactChanged: [], last } as never } }), 'send_estimate', {}, { price: async () => priced(), actions: acts })
    expect(again).toMatchObject({ ok: true, result: { status: 'already sent' } })
    expect(sends).toHaveBeenCalledTimes(1)
  })
})
