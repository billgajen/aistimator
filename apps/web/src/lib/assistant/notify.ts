/**
 * T-214: what happens after a call, and the one thing that happens during one. Server only.
 *
 *   during   T-219: whatever she passes on (a call back, a message, something urgent, a complaint): the
 *            business is emailed and its phones are told AT ONCE (handover-store.ts), not from here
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
import { ASSISTANT, ASSISTANT_NAME, minutesLine } from '@qolumns/shared'
import { regionFor } from '@qolumns/shared/src/countries'
import { resolveBusinessEmail } from '@/lib/business-email'
import { emailOutcome, isPostmarkConfigured, retryDue, sendEmail, type EmailOutcome, type PostmarkResponse } from '@/lib/postmark'
import { askWorker, isSyncProcessing } from '@/lib/queue'
import { notifyPhonesOfCall } from '@/lib/push'
import { hashLeadToken } from '@/lib/request-leads'
import { businessTimeZone } from '@/lib/won'
import { OUTCOME_WORDS, outcomeOf, type CallRow } from './calls'
import { callNotesSubject, generateCallNotesEmailHtml, generateMinutesEmailHtml, generateNewFactsEmailHtml } from './email-templates'
import { handoverOf } from './handover'
import { refreshHandover } from './handover-store'
import { learnFrom, markTried, readWebsite, websitesDue, type SourceRow } from './knowledge-store'
import { writeNotes, type CallNotesDoc } from './notes'
import { keepQuestion } from './questions'
import { assistantOpen } from '@/lib/assistant-open'
import { loadAssistant } from './settings'

/** T-225: a step after a call that must not stop the rest is still said when it fails, by its name only (nothing of the caller's) */
const logFailed = (what: string) => (error: unknown) => {
  console.error(`[Assistant] ${what}:`, error instanceof Error ? error.name : 'unknown error')
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

const appUrl = () => process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'
export const callUrl = (callId: string) => `${appUrl()}/app/assistant?call=${encodeURIComponent(callId)}`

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
  if ((call.events_json ?? []).some((e) => ['estimate_sent', 'visit_booked', 'call_back_booked', 'call_back', 'urgent', 'message'].includes(e.kind))) return false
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

interface NotesContext {
  tenant: { name?: string; region?: string | null; country?: string | null; time_zone?: string | null } | null
  outcome: string
  needsAction: boolean
}

/**
 * The email with a call's notes. Null when there is nobody to send it to (no email set up here).
 * The ONE place it is sent from: when the call ends, and once more later if the service refused
 * the address (T-217). Never throws past its caller's own catch.
 */
async function sendNotesEmail(db: Db, call: CallRow, notes: CallNotesDoc, ctx: NotesContext): Promise<PostmarkResponse | null> {
  const to = isPostmarkConfigured() ? await resolveBusinessEmail(db, call.tenant_id) : null
  if (!to) return null
  const region = regionFor(ctx.tenant?.region, ctx.tenant?.country)
  const events = call.events_json ?? []
  const quoteId = call.made_quote_id ?? call.quote_id
  const isTest = call.kind === 'owner_test'
  return await sendEmail({
    from: { kind: 'business' },
    to,
    subject: callNotesSubject(notes, OUTCOME_WORDS[ctx.outcome] ?? 'Call', isTest),
    htmlBody: generateCallNotesEmailHtml({
      businessName: ctx.tenant?.name || '',
      notes,
      outcome: OUTCOME_WORDS[ctx.outcome] ?? 'Call',
      needsAction: ctx.needsAction,
      when: whenLine(call.started_at, call.seconds, businessTimeZone(ctx.tenant), region.locale),
      phone: call.contact_json?.phone ?? null,
      email: call.contact_json?.email ?? null,
      transcript: call.transcript_json ?? [],
      openUrl: quoteId ? `${appUrl()}/app/quotes/${quoteId}` : null,
      openLabel: call.made_quote_id ? (events.some((e) => e.kind === 'estimate_sent' && e.data?.waitsForApproval === true) ? 'Check the estimate' : 'Open the request') : 'Open the estimate',
      answerUrl: notes.couldNotAnswer.length > 0 ? `${appUrl()}/app/assistant#questions` : null,
      callUrl: callUrl(call.id),
      isTest,
    }),
    tag: 'assistant-notes',
  })
}

/**
 * Finish a call that has ended: notes, the business's email, its phones, an unfinished request,
 * the minutes warning. Safe to call twice: the second finds the notes already sent and does nothing.
 */
export async function afterCall(db: Db, call: CallRow): Promise<{ notes: CallNotesDoc | null; emailed: boolean }> {
  try {
    // the form's own request, and the website's demo call (T-219: nothing of a demo reaches anybody), have no notes to send
    if (call.status !== 'ended' || call.kind === 'call_back_form' || call.kind === 'demo') return { notes: null, emailed: false }
    // only one finisher: the first to mark the notes as on their way
    const { data: mine } = await db.from('assistant_calls').update({ notes_sent_at: new Date().toISOString() }).eq('id', call.id).eq('tenant_id', call.tenant_id).is('notes_sent_at', null).select('id')
    if (!mine || mine.length === 0) return { notes: null, emailed: false }

    const { data: tenantRow } = await db.from('tenants').select('name, region, country, currency, time_zone, is_demo').eq('id', call.tenant_id).maybeSingle()
    const tenant = tenantRow as { name?: string; region?: string | null; country?: string | null; currency?: string | null; time_zone?: string | null; is_demo?: boolean | null } | null
    const region = regionFor(tenant?.region, tenant?.country)
    const transcript = call.transcript_json ?? []
    const events = call.events_json ?? []
    const { outcome, needsAction } = outcomeOf(events, transcript)
    const written = await writeNotes({ business: tenant?.name || 'the business', transcript, events, contact: call.contact_json, currency: tenant?.currency || region.currency, locale: region.locale })
    // T-219: a call that passed something on has ONE next step, the handover's own, in the same words everywhere
    // (read once more from the whole call: what she did after passing it on, and an estimate that went after all)
    const before = handoverOf(call.handover_json)
    const fresh = before ? await refreshHandover(db, call.tenant_id, call.id, events, { currency: tenant?.currency || region.currency, locale: region.locale }).catch((error: unknown) => (logFailed('a handover could not be read again after the call')(error), null)) : null
    const handover = fresh?.handover ?? before
    const notes = handover ? { ...written, nextStep: `${handover.action}.` } : written
    await db.from('assistant_calls').update({ notes_json: notes, outcome, needs_action: needsAction }).eq('id', call.id).eq('tenant_id', call.tenant_id)

    // A question she could not answer, which she did not record herself as the call went, is still kept
    // for the business to answer once (the notes found it in the transcript). Never for the owner's own test.
    if (call.kind === 'customer' && !events.some((e) => e.kind === 'question')) {
      for (const question of notes.couldNotAnswer.slice(0, 5)) await keepQuestion(db, call.tenant_id, call.id, question).catch(logFailed('a question from a call could not be kept'))
    }

    const isTest = call.kind === 'owner_test'
    if (isTest) await db.from('assistant_settings').update({ tried_at: new Date().toISOString() }).eq('tenant_id', call.tenant_id).is('tried_at', null)
    if (isUnfinished({ ...call })) await keepUnfinished(db, call).catch(logFailed('an unfinished call could not be kept'))

    // a call where nobody spoke is kept, and nobody is emailed about it
    let emailed = false
    const quoteId = call.made_quote_id ?? call.quote_id
    // T-219: ONE email a handover. When the business was already emailed what she passed on (with its link to
    // these notes and the transcript), the notes are not emailed as well; when that email did not go, they are.
    // The one exception: what it was emailed has since been put right (an estimate that could not be sent went
    // later in the same call). Then the notes go too, so its inbox does not end on "send them the estimate".
    // T-226: and when the call passed on more after that email (every ask is in the notes)
    const toldAlready = handover?.businessEmail?.state === 'sent' && fresh?.putRight !== true && fresh?.grew !== true
    if ((outcome !== 'no_answer' || handover) && tenant?.is_demo !== true) {
      const sent = toldAlready ? null : await sendNotesEmail(db, call, notes, { tenant, outcome, needsAction })
      if (sent) {
        emailed = sent.success
        // T-217: what became of it is kept on the call. An email the service refused is NOT sent, and says so.
        await db.from('assistant_calls').update({ notes_email_json: emailOutcome(sent) }).eq('id', call.id).eq('tenant_id', call.tenant_id)
      }
      // the phones only when the business has something to do
      // …and its phones were told as she passed it on: not a second time for the same thing
      if (needsAction && !isTest && handover?.pushed !== true) await notifyPhonesOfCall(call.tenant_id, `${OUTCOME_WORDS[outcome] ?? 'Call'}: ${notes.who} called ${ASSISTANT_NAME}. ${notes.nextStep}`, { callId: call.id, quoteId }, db as never)
    }
    if (call.kind === 'customer') await warnAboutMinutes(db, call.tenant_id, tenant?.name || '').catch(logFailed('the minutes warning could not be sent'))
    return { notes, emailed }
  } catch (error) {
    console.error('[Assistant] after-call failed:', error instanceof Error ? error.name : 'unknown error')
    return { notes: null, emailed: false }
  }
}

/** The "something to confirm" email, and what became of it kept beside her settings. The one place it is sent from. */
async function tellOfNewFacts(db: Db, tenantId: string, told: { businessName: string; site: string; added: number }, now: Date, before?: EmailOutcome | null): Promise<boolean> {
  const to = isPostmarkConfigured() ? await resolveBusinessEmail(db, tenantId) : null
  if (!to) return false
  const sent = await sendEmail({
    from: { kind: 'business' },
    to,
    subject: `${ASSISTANT_NAME} found something new on your website`,
    htmlBody: generateNewFactsEmailHtml({ businessName: told.businessName, site: told.site, added: told.added, confirmUrl: `${appUrl()}/app/assistant?tab=settings#knows` }),
    tag: 'assistant-new-facts',
  })
  // T-217: a refused email is never "told": `knowledge_told_at` is set only when it went
  await db
    .from('assistant_settings')
    .update({ knowledge_email_json: { ...emailOutcome(sent, now, before), site: told.site, added: told.added }, ...(sent.success && { knowledge_told_at: now.toISOString() }) })
    .eq('tenant_id', tenantId)
  return sent.success
}

/**
 * T-216, T-217: read ONE business's website again. What is found that is new is kept UNCONFIRMED:
 * she goes on using only what the business confirmed before. When there is something new, the
 * business gets ONE email saying so. A site that could not be read is tried again next month.
 * Never throws.
 */
export async function rereadWebsite(db: Db, source: SourceRow, now: Date = new Date(), { budgetMs = 30_000 }: { budgetMs?: number } = {}): Promise<{ read: boolean; changed: boolean; told: boolean }> {
  const out = { read: false, changed: false, told: false }
  // a business she is no longer open for is left alone
  if (!assistantOpen(source.tenant_id)) return out
  try {
    const read = await readWebsite(db, source.tenant_id, source, { budgetMs })
    if (!read.ok) {
      await markTried(db, source.tenant_id, source.id, now)
      return out
    }
    out.read = true
    if (!read.changed) return out
    out.changed = true
    const { data: tenantRow } = await db.from('tenants').select('name, is_demo').eq('id', source.tenant_id).maybeSingle()
    const tenant = tenantRow as { name?: string; is_demo?: boolean | null } | null
    const learned = await learnFrom(db, source.tenant_id, source, tenant?.name || 'the business')
    if (!learned.ok || learned.added === 0 || tenant?.is_demo === true) return out
    out.told = await tellOfNewFacts(db, source.tenant_id, { businessName: tenant?.name || 'your business', site: source.name, added: learned.added }, now)
  } catch (error) {
    console.error('[Assistant] a website could not be read again:', error instanceof Error ? error.name : 'unknown error')
    await markTried(db, source.tenant_id, source.id, now).catch(() => undefined)
  }
  return out
}

/** The most websites handed to the queue in one day. Each is one job with its own time, so this is a cap, not a limit of time. */
export const REREADS_PER_DAY = 2000

/**
 * T-217: keeping what she knows fresh, at any size. Once a month every business's website is read
 * again. The daily job does not read them itself (it has one function's time for everything it
 * does): it lists the websites that are due, oldest first, and hands each to the worker's queue as
 * ONE JOB A BUSINESS. The queue spreads the day's jobs out, gives each its own time, and tries a
 * failed one again. A website is due thirty days after it was last read, so they are spread across
 * the month by when each business first gave its site.
 *
 * Each listed site is marked as tried for this month as it is handed over, so tomorrow's job does
 * not list it again while its job is still waiting.
 *
 * With no worker to ask (a deployment without one, or the worker not answering), the job reads one
 * site itself, as it did before: slower, never silent.
 */
export async function rereadDueWebsites(db: Db, now: Date = new Date()): Promise<{ due: number; queued: number; read: number; changed: number; told: number }> {
  const out = { due: 0, queued: 0, read: 0, changed: 0, told: 0 }
  const due = (await websitesDue(db, now, undefined, REREADS_PER_DAY)).filter((source) => assistantOpen(source.tenant_id))
  out.due = due.length
  if (due.length === 0) return out
  const direct = isSyncProcessing()
  // local development runs each job at once and waits (so a check can read what came of it); production queues them all
  const list = direct ? due.slice(0, 5) : due
  const answer = await askWorker<{ success?: boolean; queued?: number; read?: number; changed?: number; told?: number }>('/assistant/reread', { jobs: list.map((s) => ({ tenantId: s.tenant_id, sourceId: s.id })), mode: direct ? 'direct' : 'queue' }, direct ? 50_000 : 20_000)
  if (answer?.success) {
    out.queued = answer.queued ?? 0
    out.read = answer.read ?? 0
    out.changed = answer.changed ?? 0
    out.told = answer.told ?? 0
    // handed over: not listed again tomorrow (a job that reads the site sets its own, later, time)
    if (!direct) for (const source of list) await markTried(db, source.tenant_id, source.id, now).catch(() => undefined)
    return out
  }
  // no worker: one site, read here
  const one = await rereadWebsite(db, due[0]!, now, { budgetMs: 15_000 })
  return { ...out, read: Number(one.read), changed: Number(one.changed), told: Number(one.told) }
}

/** A refused email is tried again within this many days, once */
export const RETRY_WITHIN_DAYS = 7

/**
 * T-217: an email the email service REFUSED (the address is marked inactive) is tried ONCE more,
 * by the next daily job: by then the business may have put its address right or set another. What
 * comes of that try is kept the same way; it is not tried a third time. Never throws.
 */
export async function retryRefusedEmails(db: Db, now: Date = new Date()): Promise<{ tried: number; sent: number }> {
  const out = { tried: 0, sent: 0 }
  try {
    const since = new Date(now.getTime() - RETRY_WITHIN_DAYS * 86_400_000).toISOString()
    const { data: calls } = await db.from('assistant_calls').select('*').filter('notes_email_json->>state', 'eq', 'refused').gte('started_at', since).order('started_at', { ascending: true }).limit(25)
    for (const call of (calls ?? []) as Array<CallRow & { notes_email_json?: unknown }>) {
      if (!retryDue(call.notes_email_json) || !call.notes_json || !assistantOpen(call.tenant_id)) continue
      const { data: tenantRow } = await db.from('tenants').select('name, region, country, time_zone').eq('id', call.tenant_id).maybeSingle()
      const sent = await sendNotesEmail(db, call, call.notes_json as CallNotesDoc, { tenant: tenantRow as NotesContext['tenant'], outcome: call.outcome ?? 'talked', needsAction: call.needs_action === true })
      if (!sent) continue
      out.tried++
      if (sent.success) out.sent++
      await db.from('assistant_calls').update({ notes_email_json: emailOutcome(sent, now, call.notes_email_json) }).eq('id', call.id).eq('tenant_id', call.tenant_id)
    }
    const { data: rows } = await db.from('assistant_settings').select('tenant_id, knowledge_email_json').filter('knowledge_email_json->>state', 'eq', 'refused').limit(25)
    for (const row of (rows ?? []) as Array<{ tenant_id: string; knowledge_email_json: unknown }>) {
      const before = row.knowledge_email_json as (EmailOutcome & { site?: string; added?: number }) | null
      if (!retryDue(before) || !assistantOpen(row.tenant_id) || Date.parse(before.at) < Date.parse(since)) continue
      const { data: tenantRow } = await db.from('tenants').select('name').eq('id', row.tenant_id).maybeSingle()
      out.tried++
      if (await tellOfNewFacts(db, row.tenant_id, { businessName: (tenantRow as { name?: string } | null)?.name || 'your business', site: before.site ?? 'your website', added: before.added ?? 1 }, now, before)) out.sent++
    }
  } catch (error) {
    console.error('[Assistant] refused emails could not be tried again:', error instanceof Error ? error.name : 'unknown error')
  }
  return out
}
