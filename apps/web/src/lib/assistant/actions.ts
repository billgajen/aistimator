/**
 * T-214: what her tools really do, for a customer's call and the owner's own. Server only.
 *
 * `callActions` is made by the tool route from the SIGNED session: the business, the call and the
 * caller are fixed here and no tool argument can change any of them. Every action is one of the
 * product's existing paths, never a second way of doing the same thing:
 *   - an estimate is sent by making a real request through `createQuoteSubmission`, the pipeline
 *     the form and the chat widget use, with source "call". It is then priced, counted on the
 *     plan and sent by the business's own approval setting like any request;
 *   - a visit or a call back is booked through the calendar's one engine (`bookTime`, source
 *     "assistant"), so it can never clash with a time picked on an estimate page. She never books
 *     the job itself: that is booked when the customer accepts the estimate;
 *   - a change to an estimate goes in as the customer question the estimate page already has;
 *   - a question she could not answer becomes one of the business's "Questions for you".
 * Each one is also kept on the call (calls.ts), which is what the notes are written from.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { ASSISTANT, ASSISTANT_NAME, parseTimeNeeded, reviewModeOf, type AssistantCallKind } from '@qolumns/shared'
import { calendarOpen } from '@/lib/calendar-open'
import { tellCustomer } from '@/lib/calendar/notify'
import { bookTime, bookingById, freeDays, loadCalendar } from '@/lib/calendar/store'
import { dayLabel, windowDate, windowLabel, zoneLabel } from '@/lib/calendar/words'
import { isCivilDate } from '@/lib/calendar/zone'
import { createQuoteSubmission } from '@/lib/quote-intake'
import type { createAdminClient } from '@/lib/supabase/server'
import type { VoiceBusiness } from './business'
import { addEvent } from './calls'
import { alertUrgent } from './notify'
import { keepQuestion } from './questions'
import type { CallSession } from './session'
import type { Bookable, TeamNote, ToolActions } from './tools'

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
  const event: typeof addEvent = (d, t, c, e, more) => addEvent(d, t, c, e, more).catch(() => undefined)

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

    async sendEstimate(estimate, contact) {
      const service = business.services.find((s) => s.id === estimate.serviceId)
      if (!service) return { ok: false, why: 'failed' }
      if (!contact.name || (!contact.email && !contact.phone)) return { ok: false, why: 'no_contact' }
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
        })
        const quoteId = (made.json as { quoteId?: string }).quoteId
        if (made.status !== 200 || !quoteId) {
          await event(db, tenantId, callId, { kind: 'call_back', text: `Wanted the estimate for ${service.name} sent, and it could not be made from the call. Please send it.` }, { needs_action: true })
          return { ok: false, why: 'failed' }
        }
        const mode = reviewModeOf(service.row as { auto_send?: boolean | null; hold_until_approved?: boolean | null })
        const how = (made.json as { status?: string }).status === 'held' || mode === 'hold_until_approved' ? 'held' : mode === 'auto_send' ? 'sent' : 'shown'
        await event(db, tenantId, callId, { kind: 'estimate_sent', text: service.name, data: { quoteId, how, waitsForApproval: how !== 'sent' } }, { made_quote_id: quoteId, ...(how !== 'sent' && { needs_action: true }) })
        return { ok: true, how }
      } catch (error) {
        console.error('[Assistant] sending the estimate failed:', error instanceof Error ? error.name : 'unknown error')
        return { ok: false, why: 'failed' }
      }
    },

    async requestPerson(reason, urgent) {
      await event(db, tenantId, callId, { kind: urgent ? 'urgent' : 'call_back', text: oneLine(reason, 500) }, { needs_action: true })
      // urgent: the business is told at once, not when the call ends
      if (urgent && kind === 'customer') await alertUrgent(db, { tenantId, callId, businessName: business.name, reason: oneLine(reason, 500) })
    },

    async note(what: TeamNote, text) {
      const said = oneLine(text, 600)
      if (what === 'question') {
        await keepQuestion(db, tenantId, callId, said)
        await event(db, tenantId, callId, { kind: 'question', text: said })
        return
      }
      if (what === 'change_request' && session.quoteId && session.quoteToken && kind === 'customer') {
        // the estimate page's own "ask a question": the business is emailed and told by its existing path
        const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'
        await fetch(`${appUrl}/api/public/quotes/${session.quoteId}/feedback`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: session.quoteToken, feedbackType: 'feedback', feedbackText: `${said} (said on a call with ${ASSISTANT_NAME})` }),
          signal: AbortSignal.timeout(15_000),
        }).catch(() => undefined)
      }
      await event(db, tenantId, callId, { kind: what, text: said }, { needs_action: true })
    },

    async contactCorrected(contact, field) {
      await event(db, tenantId, callId, { kind: 'contact_corrected', text: field }, { contact_json: contact })
    },
  }
}
