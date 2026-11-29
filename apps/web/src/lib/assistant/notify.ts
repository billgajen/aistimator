/**
 * T-214: what happens after a call, and the one thing that happens during one. Server only.
 *
 *   during   something urgent: the business is emailed and its phones are told AT ONCE
 *   after    within a minute: the notes are written; the business is emailed them with three
 *            buttons; its phones are told only when it has something to do; a caller who hung up
 *            mid-way is kept as an unfinished request; and, once a month, the business is told
 *            when most of its minutes are used
 *
 * Nothing about a call goes to the customer from here: a customer gets the normal quote and
 * booking emails from the paths that always sent them. Nothing here throws: a call that has ended
 * stays ended and counted whatever happens to its email. A call is finished ONCE: the write that
 * marks its notes as sent can be won by one caller only.
 */
import { randomBytes } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ASSISTANT, ASSISTANT_NAME, getRegion, minutesLine } from '@qolumns/shared'
import { resolveBusinessEmail } from '@/lib/business-email'
import { isPostmarkConfigured, sendEmail } from '@/lib/postmark'
import { notifyPhonesOfCall } from '@/lib/push'
import { hashLeadToken } from '@/lib/request-leads'
import { businessTimeZone } from '@/lib/won'
import { OUTCOME_WORDS, outcomeOf, type CallRow } from './calls'
import { callNotesSubject, generateCallNotesEmailHtml, generateMinutesEmailHtml, generateNewFactsEmailHtml, generateUrgentCallEmailHtml } from './email-templates'
import { learnFrom, markTried, readWebsite, websitesDue } from './knowledge-store'
import { writeNotes, type CallNotesDoc } from './notes'
import { keepQuestion } from './questions'
import { assistantOpen } from '@/lib/assistant-open'
import { loadAssistant } from './settings'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

const appUrl = () => process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'
export const callUrl = (callId: string) => `${appUrl()}/app/assistant?call=${encodeURIComponent(callId)}`

/** Something urgent, said on a call that is still going: the business is told now */
export async function alertUrgent(db: Db, input: { tenantId: string; callId: string; businessName: string; reason: string }): Promise<void> {
  try {
    const { data } = await db.from('assistant_calls').select('contact_json').eq('id', input.callId).eq('tenant_id', input.tenantId).maybeSingle()
    const contact = (data as { contact_json?: { name?: string; phone?: string | null } | null } | null)?.contact_json ?? null
    const who = contact?.name?.trim() || 'A caller'
    const to = isPostmarkConfigured() ? await resolveBusinessEmail(db, input.tenantId) : null
    if (to) {
      await sendEmail({
        from: { kind: 'business' },
        to,
        subject: `Urgent: ${who} needs a call back now`,
        htmlBody: generateUrgentCallEmailHtml({ businessName: input.businessName, who, phone: contact?.phone ?? null, reason: input.reason, callUrl: callUrl(input.callId) }),
        tag: 'assistant-urgent',
      })
    }
    await notifyPhonesOfCall(input.tenantId, `Urgent: ${who} needs a call back now`, { callId: input.callId }, db as never)
  } catch (error) {
    console.error('[Assistant] urgent alert failed:', error instanceof Error ? error.name : 'unknown error')
  }
}

/** "Tuesday, December 1, 10:42 am · 3 min 20 s" in the business's own zone */
export function whenLine(startedAt: string, seconds: number, timeZone: string, locale: string): string {
  const day = new Intl.DateTimeFormat(locale, { timeZone, weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }).format(new Date(startedAt))
  const length = seconds >= 60 ? `${Math.floor(seconds / 60)} min${seconds % 60 ? ` ${seconds % 60} s` : ''}` : `${seconds} s`
  return `${day} · ${length}`
}

/** Is this a caller who hung up mid-way, with something worth keeping? Pure. */
export function isUnfinished(call: Pick<CallRow, 'kind' | 'quote_id' | 'made_quote_id' | 'end_reason' | 'events_json' | 'transcript_json' | 'contact_json'>): boolean {
  if (call.kind !== 'customer' || call.quote_id || call.made_quote_id) return false
  if (!call.contact_json?.name || (!call.contact_json.email && !call.contact_json.phone)) return false
  // a goodbye is a finished call; so is one where something was booked or passed on
  if (call.end_reason === 'finished') return false
  if ((call.events_json ?? []).some((e) => ['estimate_sent', 'visit_booked', 'call_back_booked', 'call_back', 'urgent'].includes(e.kind))) return false
  return (call.transcript_json ?? []).some((line) => line.who === 'caller')
}

async function keepUnfinished(db: Db, call: CallRow): Promise<void> {
  const estimate = [...(call.events_json ?? [])].reverse().find((e) => e.kind === 'estimate')
  const serviceId = typeof estimate?.data?.serviceId === 'string' ? estimate.data.serviceId : null
  await db.from('request_leads').insert({
    tenant_id: call.tenant_id,
    service_id: serviceId,
    customer_name: call.contact_json!.name,
    customer_email: call.contact_json!.email,
    customer_phone: call.contact_json!.phone,
    progress: estimate ? 'questions' : 'contact',
    job_answers: Array.isArray(estimate?.data?.answers) ? estimate.data.answers : [],
    source_json: { type: 'call', callId: call.id },
    // nobody holds this token: an unfinished call is finished by the business, not resumed by the caller
    lead_token_hash: hashLeadToken(randomBytes(24).toString('base64url')),
  })
}

/** Once a month (or once ever, for a free account): the business is told when 80% of its minutes are used */
async function warnAboutMinutes(db: Db, tenantId: string, businessName: string): Promise<void> {
  const state = await loadAssistant(db, tenantId)
  if (!state || state.minutes.share < ASSISTANT.warnAtShare || state.row?.warned_period === state.period) return
  // One write can win it, so the email is sent once. Two plain writes, never an `or`: the database
  // interface applies an `or` to the rows a write RETURNS as well, and the row no longer matches once
  // it is written, so the winner would be told it had lost.
  const claim = db.from('assistant_settings').update({ warned_period: state.period }).eq('tenant_id', tenantId)
  const { data: first } = await claim.is('warned_period', null).select('tenant_id')
  const won = first && first.length > 0 ? first : (await db.from('assistant_settings').update({ warned_period: state.period }).eq('tenant_id', tenantId).neq('warned_period', state.period).select('tenant_id')).data
  if (!won || won.length === 0) return
  const to = isPostmarkConfigured() ? await resolveBusinessEmail(db, tenantId) : null
  if (!to) return
  await sendEmail({
    from: { kind: 'business' },
    to,
    subject: `Most of ${ASSISTANT_NAME}'s minutes are used`,
    htmlBody: generateMinutesEmailHtml({ businessName, line: minutesLine(state.minutes), left: Math.max(0, state.minutes.limitMinutes - state.minutes.usedMinutes), per: state.minutes.per, billingUrl: `${appUrl()}/app/settings/billing`, assistantUrl: `${appUrl()}/app/assistant` }),
    tag: 'assistant-minutes',
  })
}

/**
 * Finish a call that has ended: notes, the business's email, its phones, an unfinished request,
 * the minutes warning. Safe to call twice: the second finds the notes already sent and does nothing.
 */
export async function afterCall(db: Db, call: CallRow): Promise<{ notes: CallNotesDoc | null; emailed: boolean }> {
  try {
    if (call.status !== 'ended' || call.kind === 'call_back_form') return { notes: null, emailed: false }
    // only one finisher: the first to mark the notes as on their way
    const { data: mine } = await db.from('assistant_calls').update({ notes_sent_at: new Date().toISOString() }).eq('id', call.id).eq('tenant_id', call.tenant_id).is('notes_sent_at', null).select('id')
    if (!mine || mine.length === 0) return { notes: null, emailed: false }

    const { data: tenantRow } = await db.from('tenants').select('name, region, currency, time_zone, is_demo').eq('id', call.tenant_id).maybeSingle()
    const tenant = tenantRow as { name?: string; region?: string | null; currency?: string | null; time_zone?: string | null; is_demo?: boolean | null } | null
    const region = getRegion(tenant?.region)
    const transcript = call.transcript_json ?? []
    const events = call.events_json ?? []
    const { outcome, needsAction } = outcomeOf(events, transcript)
    const notes = await writeNotes({ business: tenant?.name || 'the business', transcript, events, contact: call.contact_json, currency: tenant?.currency || region.currency, locale: region.locale })
    await db.from('assistant_calls').update({ notes_json: notes, outcome, needs_action: needsAction }).eq('id', call.id).eq('tenant_id', call.tenant_id)

    // A question she could not answer, which she did not record herself as the call went, is still kept
    // for the business to answer once (the notes found it in the transcript). Never for the owner's own test.
    if (call.kind === 'customer' && !events.some((e) => e.kind === 'question')) {
      for (const question of notes.couldNotAnswer.slice(0, 5)) await keepQuestion(db, call.tenant_id, call.id, question).catch(() => undefined)
    }

    const isTest = call.kind === 'owner_test'
    if (isTest) await db.from('assistant_settings').update({ tried_at: new Date().toISOString() }).eq('tenant_id', call.tenant_id).is('tried_at', null)
    if (isUnfinished({ ...call })) await keepUnfinished(db, call).catch(() => undefined)

    // a call where nobody spoke is kept, and nobody is emailed about it
    let emailed = false
    const quoteId = call.made_quote_id ?? call.quote_id
    if (outcome !== 'no_answer' && tenant?.is_demo !== true) {
      const to = isPostmarkConfigured() ? await resolveBusinessEmail(db, call.tenant_id) : null
      if (to) {
        const sent = await sendEmail({
          from: { kind: 'business' },
          to,
          subject: callNotesSubject(notes, OUTCOME_WORDS[outcome] ?? 'Call', isTest),
          htmlBody: generateCallNotesEmailHtml({
            businessName: tenant?.name || '',
            notes,
            outcome: OUTCOME_WORDS[outcome] ?? 'Call',
            needsAction,
            when: whenLine(call.started_at, call.seconds, businessTimeZone(tenant), region.locale),
            phone: call.contact_json?.phone ?? null,
            email: call.contact_json?.email ?? null,
            transcript,
            openUrl: quoteId ? `${appUrl()}/app/quotes/${quoteId}` : null,
            openLabel: call.made_quote_id ? (events.some((e) => e.kind === 'estimate_sent' && e.data?.waitsForApproval === true) ? 'Check the estimate' : 'Open the request') : 'Open the estimate',
            answerUrl: notes.couldNotAnswer.length > 0 ? `${appUrl()}/app/assistant#questions` : null,
            callUrl: callUrl(call.id),
            isTest,
          }),
          tag: 'assistant-notes',
        })
        emailed = sent.success
      }
      // the phones only when the business has something to do
      if (needsAction && !isTest) await notifyPhonesOfCall(call.tenant_id, `${OUTCOME_WORDS[outcome] ?? 'Call'}: ${notes.who} called ${ASSISTANT_NAME}. ${notes.nextStep}`, { callId: call.id, quoteId }, db as never)
    }
    if (call.kind === 'customer') await warnAboutMinutes(db, call.tenant_id, tenant?.name || '').catch(() => undefined)
    return { notes, emailed }
  } catch (error) {
    console.error('[Assistant] after-call failed:', error instanceof Error ? error.name : 'unknown error')
    return { notes: null, emailed: false }
  }
}

/**
 * T-216: keeping what she knows fresh. Once a month a business's website is read again (the daily
 * job asks this, a few sites a day, oldest first). What is found that is new is kept UNCONFIRMED:
 * she goes on using only what the business confirmed before. When there is something new, the
 * business gets ONE email saying so. A site that could not be read is tried again next month.
 */
export async function refreshWebsites(db: Db, now: Date = new Date(), { most = 1, budgetMs = 15_000 }: { most?: number; budgetMs?: number } = {}): Promise<{ read: number; changed: number; told: number }> {
  const out = { read: 0, changed: 0, told: 0 }
  // The daily job has one function's time for everything it does, and this is its last step: one site a day,
  // read within a short budget. A site that is due and not reached today is still due tomorrow.
  for (const source of await websitesDue(db, now, undefined, most)) {
    // a business she is no longer open for is left alone
    if (!assistantOpen(source.tenant_id)) continue
    try {
      const read = await readWebsite(db, source.tenant_id, source, { budgetMs })
      if (!read.ok) {
        await markTried(db, source.tenant_id, source.id, now)
        continue
      }
      out.read++
      if (!read.changed) continue
      out.changed++
      const { data: tenantRow } = await db.from('tenants').select('name, is_demo').eq('id', source.tenant_id).maybeSingle()
      const tenant = tenantRow as { name?: string; is_demo?: boolean | null } | null
      const learned = await learnFrom(db, source.tenant_id, source, tenant?.name || 'the business')
      if (!learned.ok || learned.added === 0 || tenant?.is_demo === true) continue
      const to = isPostmarkConfigured() ? await resolveBusinessEmail(db, source.tenant_id) : null
      if (!to) continue
      const sent = await sendEmail({
        from: { kind: 'business' },
        to,
        subject: `${ASSISTANT_NAME} found something new on your website`,
        htmlBody: generateNewFactsEmailHtml({ businessName: tenant?.name || 'your business', site: source.name, added: learned.added, confirmUrl: `${appUrl()}/app/assistant?tab=settings#knows` }),
        tag: 'assistant-new-facts',
      })
      if (sent.success) {
        out.told++
        await db.from('assistant_settings').update({ knowledge_told_at: now.toISOString() }).eq('tenant_id', source.tenant_id)
      }
    } catch (error) {
      console.error('[Assistant] a website could not be read again:', error instanceof Error ? error.name : 'unknown error')
      await markTried(db, source.tenant_id, source.id, now).catch(() => undefined)
    }
  }
  return out
}
