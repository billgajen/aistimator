/**
 * T-214: what her tools really do, for a customer's call and the owner's own. Server only.
 *
 * `callActions` is made by the tool route from the SIGNED session: the business, the call and the
 * caller are fixed here and no tool argument can change any of them. Every action is one of the
 * product's existing paths, never a second way of doing the same thing:
 *   - an estimate is sent by making a real request through `createQuoteSubmission`, the pipeline
 *     the form and the chat widget use, with source "call". It is then priced, counted on the
 *     plan and sent by the business's own approval setting like any request. T-215: a call
 *     carries no photo, so the service's photo minimum is not asked of it (that refusal, hidden,
 *     is what lost the first live call's estimate); and when the request cannot be made, the
 *     reason is logged by its code, the business is told what failed, and she says it was NOT sent;
 *   - a visit or a call back is booked through the calendar's one engine (`bookTime`, source
 *     "assistant"), so it can never clash with a time picked on an estimate page. She never books
 *     the job itself: that is booked when the customer accepts the estimate;
 *   - a change to an estimate goes in as the customer question the estimate page already has;
 *   - a question she could not answer becomes one of the business's "Questions for you".
 * Each one is also kept on the call (calls.ts), which is what the notes are written from.
 *
 * T-216: a look-up reads the stored text of the SESSION'S business (its website pages and
 * documents) and nothing else; an answer is kept on the call with its source, and a question it
 * could not answer becomes a "Question for you", as a question she records herself does.
 *
 * T-220: she moves and cancels a visit, through the calendar's own `moveBooking` and
 * `cancelBooking` (the functions the customer's booking page uses), with the same cut-off, the
 * same email to the customer and the same notice to the business. ONLY a visit the caller booked
 * themselves: its email or phone is the one on this call (visit-change.ts). Inside the cut-off
 * nothing changes: it is passed on.
 *
 * T-219: whatever she cannot finish is PASSED ON properly (handover-store.ts `passOn`): a call
 * back, a message, an urgent problem, a complaint, a question the caller needs answered, and an
 * estimate that could not be sent. The business is told once, at once; the caller is told what
 * happens next and gets it in writing. What `passOn` promises is what she says.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { ASSISTANT, ASSISTANT_NAME, parseTimeNeeded, reviewModeOf, type AssistantCallKind } from '@qolumns/shared'
import { calendarOpen } from '@/lib/calendar-open'
import { tellBusiness, tellCustomer } from '@/lib/calendar/notify'
import { BOOKING_COLUMNS, bookTime, bookingById, cancelBooking, customerCanChange, freeDays, loadCalendar, moveBooking, type BookingRow } from '@/lib/calendar/store'
import { dayLabel, windowDate, windowLabel, zoneLabel } from '@/lib/calendar/words'
import { isCivilDate } from '@/lib/calendar/zone'
import { isFeedbackStopped, submitQuoteFeedback } from '@/lib/quote-feedback'
import { createQuoteSubmission } from '@/lib/quote-intake'
import type { createAdminClient } from '@/lib/supabase/server'
import type { VoiceBusiness } from './business'
import { addEvent, addLookupUse } from './calls'
import { lookUp } from './knowledge-model'
import { lookupCorpus } from './knowledge-store'
import { passOn } from './handover-store'
import { keepQuestion } from './questions'
import type { CallSession } from './session'
import type { Bookable, TeamNote, ToolActions } from './tools'
import { sameCustomer, tooLateForTheTeam } from './visit-change'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

const needed = (kind: Bookable) => parseTimeNeeded(kind === 'visit' ? ASSISTANT.visitTimeNeeded : ASSISTANT.callBackTimeNeeded)!

/** A free time's id: its two instants, so the server can find that time again and trust nothing else */
export const slotId = (time: { start: string; end: string }) => `${Date.parse(time.start)}-${Date.parse(time.end)}`
export function readSlotId(id: string): { start: string; end: string } | null {
  const m = /^(\d{12,14})-(\d{12,14})$/.exec(id)
  if (!m) return null
  const start = Number(m[1])
  const end = Number(m[2])
  return end > start ? { start: new Date(start).toISOString(), end: new Date(end).toISOString() } : null
}

const oneLine = (text: string, max: number) => text.replace(/\s+/g, ' ').trim().slice(0, max)

/**
 * T-215: why a request could not be made from a call, in words for the business. The pipeline's
 * own message is used when it is about the request (a missing answer, the area): it names the
 * business's own questions and nothing of the caller's. Anything else is a fault on our side.
 */
export function refusalWords(code: string | undefined, message: string | undefined): string {
  if (code === 'VALIDATION_ERROR' && message) return oneLine(message, 200)
  if (code === 'OUTSIDE_SERVICE_AREA') return 'the job is outside your service area'
  if (code === 'INVALID_SERVICE' || code === 'SERVICE_NOT_AVAILABLE') return 'the service is not available'
  return 'a fault on our side'
}

/**
 * T-220, T-221: the visits still to come of ONE QUOTE'S customer, soonest first. Who that customer
 * is comes from the quote's own row (the call was started from that quote's page, with its link
 * token), never from details typed or said on a call: a booking counts only when it was made for
 * that quote, or with exactly the email or phone the quote records (`sameCustomer`). It is filtered
 * HERE, on the server, so nothing about another customer's booking can reach her. With no quote
 * there is no customer to look for, and nothing is found.
 */
export async function quoteVisits(db: Db, tenantId: string, quoteId: string | null | undefined, now: Date = new Date()): Promise<BookingRow[]> {
  if (!quoteId) return []
  const { data: quote } = await db.from('quotes').select('id, customer_json').eq('id', quoteId).eq('tenant_id', tenantId).maybeSingle()
  if (!quote) return []
  const on = ((quote as { customer_json?: { email?: string | null; phone?: string | null } | null }).customer_json ?? {}) as { email?: string | null; phone?: string | null }
  const { data } = await db.from('bookings').select(BOOKING_COLUMNS).eq('tenant_id', tenantId).eq('kind', 'visit').eq('status', 'booked').gt('window_start', now.toISOString()).order('window_start', { ascending: true }).limit(200)
  return ((data ?? []) as BookingRow[]).filter((b) => sameCustomer(b, { quoteId, email: on.email, phone: on.phone }))
}

/** T-225: a write that must not stop a call is still said when it fails, by its name only (nothing of the caller's) */
const logFailed = (what: string) => (error: unknown) => {
  console.error(`[Assistant] ${what}:`, error instanceof Error ? error.name : 'unknown error')
}

/**
 * T-225: a change the caller wants to their estimate goes in as the estimate page's own "ask a
 * question", by the function that page's route runs (lib/quote-feedback.ts). It used to be an HTTP
 * request back to our own address whose outcome was never read. True only when it was saved.
 */
async function changeOnEstimate(db: Db, quoteId: string, token: string, said: string): Promise<boolean> {
  try {
    const result = await submitQuoteFeedback(db, quoteId, { token, feedbackType: 'feedback', feedbackText: `${said} (said on a call with ${ASSISTANT_NAME})` })
    if (!isFeedbackStopped(result) && result.status === 200) return true
    // by its code (ours: INVALID_STATUS, TOKEN_EXPIRED, DB_ERROR …), never the caller's words
    const code = isFeedbackStopped(result) ? 'stopped' : ('error' in result.json ? result.json.error.code : `status ${result.status}`)
    console.error(`[Assistant] a change request did not reach the estimate: ${code}`)
    return false
  } catch (error) {
    logFailed('a change request did not reach the estimate')(error)
    return false
  }
}

export interface CallActionsInput {
  db: Db
  business: VoiceBusiness
  session: Pick<CallSession, 'callId' | 'tenantId' | 'quoteId' | 'kind'> & { quoteToken?: string | null }
  kind: AssistantCallKind
}

export function callActions({ db, business, session, kind }: CallActionsInput): ToolActions {
  // The business is the session's, and so is the call: nothing below reads either from anywhere else
  const tenantId = session.tenantId
  const callId = session.callId
  const event: typeof addEvent = (d, t, c, e, more) => addEvent(d, t, c, e, more).catch(logFailed(`what happened on a call could not be kept (${e.kind})`))
  // T-219: the one way anything is passed to the business. The owner's own test is kept and shown, and nobody is emailed.
  const pass = async (add: Parameters<typeof passOn>[1]['add']) => {
    const passed = await passOn(db, { tenantId, callId, test: kind !== 'customer', add })
    return passed ? { promise: passed.promise, first: passed.first } : undefined
  }

  return {
    async freeTimes(what, fromDate) {
      if (!calendarOpen(tenantId)) return null
      const state = await loadCalendar(db, tenantId)
      if (!state || !state.saved) return null
      const days = await freeDays(db, state, { needed: needed(what), ...(fromDate && isCivilDate(fromDate) && { from: fromDate }) })
      const slots = days.flatMap((day) => day.windows).map((w) => ({ id: slotId(w), when: `${dayLabel(windowDate(w, state.timeZone), state.locale)}, ${windowLabel(w, state.timeZone)}` }))
      return { zone: zoneLabel(state.timeZone, state.locale), slots }
    },

    async book(what, id, contact) {
      const picked = readSlotId(id)
      if (!picked) return { ok: false, why: 'unknown' }
      const state = calendarOpen(tenantId) ? await loadCalendar(db, tenantId) : null
      if (!state || !state.saved) return { ok: false, why: 'no_calendar' }
      try {
        const booked = await bookTime(db, state, {
          kind: what,
          source: 'assistant',
          window: picked,
          needed: needed(what),
          // no quote: the job itself is booked when the customer accepts an estimate, and a quote has one booking
          quoteId: null,
          contact: { name: contact.name, email: contact.email, phone: contact.phone, note: `Booked by ${ASSISTANT_NAME} on a call` },
        })
        if (!booked.ok) return { ok: false, why: booked.code === 'taken' ? 'taken' : 'failed' }
        const when = `${dayLabel(windowDate(booked.window, state.timeZone), state.locale)}, ${windowLabel(booked.window, state.timeZone)}`
        await event(db, tenantId, callId, { kind: what === 'visit' ? 'visit_booked' : 'call_back_booked', text: when, data: { bookingId: booked.bookingId, start: booked.window.start } }, { booking_id: booked.bookingId, needs_action: true })
        // the customer's normal booking email, with its invite (never for the owner's own test call)
        if (kind === 'customer') {
          const row = await bookingById(db, tenantId, booked.bookingId)
          if (row) await tellCustomer(db, { kind: 'booked', booking: row, timeZone: state.timeZone, cutoffHours: state.availability.cutoffHours })
        }
        return { ok: true, when }
      } catch (error) {
        console.error('[Assistant] booking failed:', error instanceof Error ? error.name : 'unknown error')
        return { ok: false, why: 'failed' }
      }
    },

    async findVisits() {
      const state = calendarOpen(tenantId) ? await loadCalendar(db, tenantId) : null
      if (!state || !state.saved) return null
      // the customer is the quote's (the session names the quote; the server reads who they are)
      const mine = await quoteVisits(db, tenantId, session.quoteId)
      const when = (b: BookingRow) => `${dayLabel(windowDate({ start: b.window_start }, state.timeZone), state.locale)}, ${windowLabel({ start: b.window_start, end: b.window_end }, state.timeZone)}`
      return mine.map((b) => ({ id: b.id, when: when(b), canChange: customerCanChange(b, state.availability.cutoffHours) }))
    },

    async changeVisit(visitId, action, newSlot) {
      const state = calendarOpen(tenantId) ? await loadCalendar(db, tenantId) : null
      if (!state || !state.saved) return { ok: false, why: 'no_calendar' }
      try {
        // the visit must be the caller's own, still booked and still to come: anything else is, to her, not there
        const booking = (await quoteVisits(db, tenantId, session.quoteId)).find((b) => b.id === visitId)
        if (!booking) return { ok: false, why: 'not_theirs' }
        const label = (w: { start: string; end: string }) => `${dayLabel(windowDate(w, state.timeZone), state.locale)}, ${windowLabel(w, state.timeZone)}`
        const was = label({ start: booking.window_start, end: booking.window_end })
        if (!customerCanChange(booking, state.availability.cutoffHours)) {
          const text = tooLateForTheTeam(action, was)
          await event(db, tenantId, callId, { kind: 'call_back', text, data: { visit: action, bookingId: booking.id, tooLate: true } }, { needs_action: true })
          const passed = await pass({ kind: 'call_back', text, about: 'their visit' })
          return { ok: false, why: 'too_late', ...(passed && { promise: passed.promise }) }
        }
        if (action === 'cancel') {
          const cancelled = await cancelBooking(db, tenantId, booking.id, 'customer')
          if (!cancelled.ok) return { ok: false, why: cancelled.code === 'not_found' ? 'not_theirs' : 'failed' }
          const now = (await bookingById(db, tenantId, booking.id)) ?? booking
          await event(db, tenantId, callId, { kind: 'visit_cancelled', text: was, data: { bookingId: booking.id } })
          // the usual cancelled email to the customer and notice to the business (never for the owner's own test call)
          if (kind === 'customer') {
            await tellBusiness(db, { kind: 'cancelled', booking: now, timeZone: state.timeZone })
            await tellCustomer(db, { kind: 'cancelled', booking: now, timeZone: state.timeZone, cutoffHours: state.availability.cutoffHours, by: 'customer' })
          }
          return { ok: true, did: 'cancelled', when: was, was }
        }
        const picked = newSlot ? readSlotId(newSlot) : null
        if (!picked) return { ok: false, why: 'unknown_slot' }
        const moved = await moveBooking(db, state, booking, picked)
        if (!moved.ok) return { ok: false, why: moved.code === 'taken' ? 'taken' : moved.code === 'not_found' ? 'not_theirs' : 'failed' }
        const now = (await bookingById(db, tenantId, booking.id)) ?? booking
        const when = label(moved.window)
        await event(db, tenantId, callId, { kind: 'visit_moved', text: `${when} (it was ${was})`, data: { bookingId: booking.id, from: booking.window_start, to: moved.window.start } }, { booking_id: booking.id })
        if (kind === 'customer') {
          await tellBusiness(db, { kind: 'moved', booking: now, timeZone: state.timeZone, previous: booking })
          await tellCustomer(db, { kind: 'moved', booking: now, timeZone: state.timeZone, cutoffHours: state.availability.cutoffHours, by: 'customer', previous: booking })
        }
        return { ok: true, did: 'moved', when, was }
      } catch (error) {
        console.error('[Assistant] a visit could not be changed:', error instanceof Error ? error.name : 'unknown error')
        return { ok: false, why: 'failed' }
      }
    },

    async sendEstimate(estimate, contact) {
      const service = business.services.find((s) => s.id === estimate.serviceId)
      // T-215: whatever stops it, the business is told that an estimate was wanted and did NOT go, and why
      const notSent = async (why: 'no_contact' | 'failed', reason: string, code: string | null) => {
        const text = `Wanted the estimate${service ? ` for ${service.name}` : ''} sent by email. It was NOT sent: it could not be made from the call (${reason}). Please send it yourself and call them back.`
        await event(db, tenantId, callId, { kind: 'call_back', text, data: { failed: 'send_estimate', code } }, { needs_action: true })
        const passed = await pass({ kind: 'estimate_not_sent', text, about: service?.name ?? null })
        return { ok: false as const, why, ...(passed && { promise: passed.promise }) }
      }
      if (!service) return notSent('failed', 'the service is not available', 'INVALID_SERVICE')
      if (!contact.name || (!contact.email && !contact.phone)) return notSent('no_contact', 'there are no contact details for this caller', 'no_contact')
      try {
        // THE pipeline: the same call the request form and the chat widget make. It prices, counts the
        // quote on the plan, and sends by the service's own approval setting.
        const made = await createQuoteSubmission(db as unknown as ReturnType<typeof createAdminClient>, {
          tenantId,
          serviceId: service.id,
          customer: { name: contact.name, email: contact.email ?? undefined, phone: contact.phone ?? undefined },
          job: { answers: estimate.answers },
          source: { type: 'call', callId },
          // she matched the service with the caller, by voice
          skipServiceMatch: true,
          // the owner trying her makes a test estimate: outside the plan, never counted
          isTest: kind !== 'customer',
          // a call carries no photo: the service's photo minimum is not asked of it (T-215)
          photosNotPossible: true,
        })
        const quoteId = (made.json as { quoteId?: string }).quoteId
        if (made.status !== 200 || !quoteId) {
          const refused = (made.json as { error?: { code?: string; message?: string } }).error
          // by its code and the pipeline's own words (the business's question names; nothing of the caller's)
          console.error(`[Assistant] the estimate request was refused: status ${made.status}, ${refused?.code ?? 'no code'}: ${oneLine(refused?.message ?? '', 160)}`)
          return await notSent('failed', refusalWords(refused?.code, refused?.message), refused?.code ?? null)
        }
        const mode = reviewModeOf(service.row as { auto_send?: boolean | null; hold_until_approved?: boolean | null })
        const how = (made.json as { status?: string }).status === 'held' || mode === 'hold_until_approved' ? 'held' : mode === 'auto_send' ? 'sent' : 'shown'
        // T-215: the service asks for photos and a call has none: the business is told, and so is the caller
        const photosWanted = Number((service.row as { media_config?: { minPhotos?: number } | null }).media_config?.minPhotos ?? 0) > 0
        await event(db, tenantId, callId, { kind: 'estimate_sent', text: service.name, data: { quoteId, how, waitsForApproval: how !== 'sent', ...(photosWanted && { withoutPhotos: true }) } }, { made_quote_id: quoteId, ...(how !== 'sent' && { needs_action: true }) })
        return { ok: true, how, photosWanted }
      } catch (error) {
        console.error('[Assistant] sending the estimate failed:', error instanceof Error ? error.name : 'unknown error')
        return notSent('failed', 'a fault on our side', null)
      }
    },

    async requestPerson(reason, urgent, more) {
      const said = oneLine(reason, 500)
      await event(db, tenantId, callId, { kind: urgent ? 'urgent' : 'call_back', text: said }, { needs_action: true })
      // the business is told at once (urgent or not), and the caller is told when to expect the call
      return pass({ kind: urgent ? 'urgent' : 'call_back', text: said, about: more?.about, urgency: urgent ? 'urgent' : more?.when })
    },

    async takeMessage(message, more) {
      const said = oneLine(message, 600)
      await event(db, tenantId, callId, { kind: 'message', text: said }, { needs_action: true })
      return pass({ kind: 'message', text: said, about: more?.about, urgency: more?.when })
    },

    async note(what: TeamNote, text, more) {
      const said = oneLine(text, 600)
      if (what === 'question') {
        await keepQuestion(db, tenantId, callId, said)
        await event(db, tenantId, callId, { kind: 'question', text: said }, more?.needsAnswer ? { needs_action: true } : {})
        // only a question the caller NEEDS answered is passed on: the rest are the business's to answer once, for next time
        return more?.needsAnswer ? pass({ kind: 'question', text: said }) : undefined
      }
      if (what === 'change_request' && session.quoteId && session.quoteToken && kind === 'customer') {
        // the estimate page's own "ask a question": the business is emailed and told by its existing path
        if (!(await changeOnEstimate(db, session.quoteId, session.quoteToken, said))) {
          // T-225: it did NOT reach the estimate (it used to be lost, and she said it had been passed on). It is
          // kept on the call as before and passed to the business as a message, and she is told which happened.
          await event(db, tenantId, callId, { kind: what, text: said }, { needs_action: true })
          const passed = await pass({ kind: 'message', text: said, about: 'their estimate' })
          return passed ? { promise: passed.promise, first: passed.first, instead: 'passed_on' } : { instead: 'failed' }
        }
      }
      await event(db, tenantId, callId, { kind: what, text: said }, { needs_action: true })
      return what === 'complaint' ? pass({ kind: 'complaint', text: said }) : undefined
    },

    async contactCorrected(contact, field) {
      await event(db, tenantId, callId, { kind: 'contact_corrected', text: field }, { contact_json: contact })
    },

    // T-216: the business's own stored text, and nobody else's: the corpus is asked for by the session's business
    async lookUp(question) {
      const asked = oneLine(question, 400)
      try {
        const corpus = await lookupCorpus(db, tenantId)
        const looked = await lookUp(corpus, asked)
        // what it took is ours to know, kept beside the call's cost: never among what a business reads
        if (looked.asked) await addLookupUse(db, tenantId, callId, { ...looked.use, found: looked.answer.found }).catch(logFailed("a look-up's cost could not be kept"))
        if (looked.answer.found) {
          await event(db, tenantId, callId, { kind: 'looked_up', text: asked, data: { answer: looked.answer.answer, source: looked.answer.source } })
          return { found: true, answer: looked.answer.answer, source: looked.answer.source }
        }
        if (looked.answer.why === 'price') return { found: false, why: 'price', recorded: false }
        // only a question about the business itself is the business's to answer (T-215, finding 10)
        if (looked.answer.about !== 'business') return { found: false, why: 'not_ours', recorded: false }
        await keepQuestion(db, tenantId, callId, asked)
        await event(db, tenantId, callId, { kind: 'question', text: asked })
        return { found: false, why: 'not_found', recorded: true }
      } catch (error) {
        console.error('[Assistant] a look-up failed:', error instanceof Error ? error.name : 'unknown error')
        return { found: false, why: 'not_found', recorded: false }
      }
    },
  }
}
