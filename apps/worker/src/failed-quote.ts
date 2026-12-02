/**
 * T-178: a quote that could not be priced is marked failed AND the business
 * is told, once. Before this a failed quote changed its status and nothing
 * else: no email, so the request sat unseen until someone opened the
 * dashboard.
 *
 * The customer's page already stops saying "Preparing" on `failed` and says
 * the business has the request. This sends the business one email with who
 * asked and a link to the request (their details, answers and photos are in
 * the dashboard). The reason it failed is stored on the quote for us; it is
 * not put in the email or shown to anyone.
 *
 * Never throws: it runs at the very end of a job that has already gone wrong.
 *
 * T-225 (D4): the dead-letter consumer (dead-letters.ts) marks a quote through this same
 * function, with `onlyIfWaiting`: the quote is marked ONLY while it is still waiting for its
 * price (queued or generating), in one guarded write made BEFORE anyone is told, so a quote
 * that was priced, sent or already marked in the meantime is left exactly as it is and no
 * business is told "could not be priced" about a quote that has a price.
 * T-225 (E3): a quote that fails for good is also reported to the error tracker (SENTRY_DSN),
 * beside the owner's alert (started together; the report has 3 s at most): its id, the
 * business's id and the scrubbed reason, never the customer.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { failedRequestEmail, reportError } from '@qolumns/shared'
import { loadBusinessEmail } from './business-email'
import { sendEmail } from './email/postmark'
import { sendOpsAlert } from './ops-alert'
import { notifyPhones, type PushEnv } from './push'

export interface FailedQuoteEnv extends PushEnv {
  POSTMARK_API_TOKEN?: string
  POSTMARK_FROM_EMAIL?: string
  APP_URL?: string
  /** T-189: the owner's alert address (ops-alert.ts) */
  ALERT_EMAIL?: string
  /** T-225: the alerts' second channel (ops-alert.ts) */
  OPS_ALERT_WEBHOOK_URL?: string
  /** T-225: the error tracker's address (not a secret; unset = no reports) */
  SENTRY_DSN?: string
  ENVIRONMENT?: string
}

/** The states of a quote that is still waiting for its price */
export const WAITING_FOR_PRICE = ['queued', 'generating'] as const

export interface MarkFailedOptions {
  /**
   * T-225: mark the quote only while it is still waiting for its price. One priced, sent,
   * accepted or already failed is not touched, and nobody is told anything.
   */
  onlyIfWaiting?: boolean
  /** T-225: false when the caller tells the owner itself, by alert and by error report (the dead-letter consumer: one of each for a dead message) */
  ownerAlert?: boolean
}

type Send = typeof sendEmail

interface FailedQuoteRow {
  tenant_id: string
  status?: string | null
  customer_json: { name?: string; email?: string; phone?: string } | null
  content_json: Record<string, unknown> | null
  is_test?: boolean | null
  is_demo?: boolean | null
  tenant: { name?: string; notification_email?: string | null; is_demo?: boolean | null } | null
  service: { name?: string } | null
}

export async function markQuoteFailed(
  supabase: SupabaseClient,
  env: FailedQuoteEnv,
  quoteId: string,
  error: string | undefined,
  send: Send = sendEmail,
  options: MarkFailedOptions = {}
): Promise<{ marked: boolean; emailed: boolean; left?: string }> {
  let emailed = false
  try {
    const { data, error: readError } = await supabase
      .from('quotes')
      .select('tenant_id, status, customer_json, content_json, is_test, is_demo, tenant:tenants(name, notification_email, is_demo), service:services(name)')
      .eq('id', quoteId)
      .single()
    const quote = data as unknown as FailedQuoteRow | null
    const content = quote?.content_json ?? {}

    // T-225: the guarded way. The write comes first and names the states it may change, so a
    // quote priced between the read and the write is not touched; only then is anyone told.
    let claimedAt: string | null = null
    if (options.onlyIfWaiting) {
      const waiting = (status: string | null | undefined): boolean => (WAITING_FOR_PRICE as readonly string[]).includes(status ?? '')
      // no such quote is "nothing to mark"; a read that failed is not (the caller may try again later)
      if (!quote) return readError && readError.code !== 'PGRST116' ? { marked: false, emailed } : { marked: false, emailed, left: 'not found' }
      if (!waiting(quote.status)) return { marked: false, emailed, left: quote.status ?? 'unknown' }
      claimedAt = new Date().toISOString()
      const { data: claimed, error: claimError } = await supabase
        .from('quotes')
        .update({ status: 'failed', content_json: { ...content, ...(error && { error }), failedAt: claimedAt } })
        .eq('id', quoteId)
        .in('status', [...WAITING_FOR_PRICE])
        .select('id')
      if (claimError) {
        console.error(`[Worker] Could not mark quote ${quoteId} failed: ${claimError.message}`)
        return { marked: false, emailed }
      }
      if (!claimed || claimed.length !== 1) return { marked: false, emailed, left: 'changed in the meantime' }
    }

    // One email per request: a retry that fails again does not send a second
    const alreadyTold = typeof content.failedNotifiedAt === 'string'
    const demo = quote?.is_demo === true || quote?.tenant?.is_demo === true
    if (quote && !alreadyTold && !demo && env.POSTMARK_API_TOKEN && env.POSTMARK_FROM_EMAIL) {
      try {
        const to = await loadBusinessEmail(supabase, quote.tenant_id, quote.tenant)
        if (to) {
          const { subject, html } = failedRequestEmail({
            customerName: quote.customer_json?.name ?? '',
            customerEmail: quote.customer_json?.email,
            customerPhone: quote.customer_json?.phone,
            serviceName: quote.service?.name ?? 'your service',
            quoteUrl: `${env.APP_URL || 'http://localhost:3000'}/app/quotes/${quoteId}`,
            isTest: quote.is_test === true,
          })
          const result = await send(
            { apiToken: env.POSTMARK_API_TOKEN, fromEmail: env.POSTMARK_FROM_EMAIL },
            { from: { kind: 'business' }, to, subject, htmlBody: html, tag: 'quote-failed' }
          )
          emailed = result.success
          // No customer details in logs: the quote id is enough to find it
          console.log(`[Email] Failed-request email ${result.success ? 'sent' : 'not sent'} for ${quoteId}`)
        }
      } catch (emailError) {
        console.error(`[Worker] Failed-request email error for ${quoteId}: ${emailError instanceof Error ? emailError.name : 'unknown error'}`)
      }
    }

    // T-196: a request that could not be priced is still a new request: the business's phones hear of it
    // once (the event is claimed, so never twice), whether or not an email could be sent. Never throws.
    if (quote) await notifyPhones(supabase, env, 'new_request', quoteId)

    const now = claimedAt ?? new Date().toISOString()
    // T-225: a quote already marked by the guarded write above only needs the stamp of its email,
    // and only while it is still failed (the business may have pressed "Try again" by now)
    const { error: updateError } = claimedAt
      ? emailed
        ? await supabase
            .from('quotes')
            .update({ content_json: { ...content, ...(error && { error }), failedAt: now, failedNotifiedAt: now } })
            .eq('id', quoteId)
            .eq('status', 'failed')
        : { error: null }
      : await supabase
      .from('quotes')
      .update({
        status: 'failed',
        content_json: {
          ...content,
          ...(error && { error }),
          failedAt: now,
          ...(emailed && { failedNotifiedAt: now }),
        },
      })
      .eq('id', quoteId)
    // T-189: the owner is told too (ids only; at most one email an hour for this kind), whether or
    // not the quote could be marked. The public demo's own quotes are left out, as they are from
    // the business's email above.
    if (!demo && options.ownerAlert !== false) {
      // T-225 (E3): the error tracker is told beside the alert, not after it. It never throws.
      const reported = reportError(env.SENTRY_DSN, { name: 'QuoteFailed', message: error ?? 'no reason given' }, {
        where: 'a quote that could not be priced',
        environment: env.ENVIRONMENT,
        tags: { quote: quoteId, ...(quote?.tenant_id && { business: quote.tenant_id }) },
      })
      await sendOpsAlert(supabase, env, {
        kind: 'quote_failed',
        details: { Quote: quoteId, ...(quote?.tenant_id && { Business: quote.tenant_id }), ...(quote?.is_test === true && { Test: 'yes' }) },
      }, send)
      await reported
    }
    if (updateError) {
      console.error(`[Worker] Could not mark quote ${quoteId} failed: ${updateError.message}`)
      // T-225: in the guarded way the quote IS marked by now (the first write); only the email's stamp was lost
      if (!claimedAt) return { marked: false, emailed }
    }
    return { marked: true, emailed }
  } catch (unexpected) {
    console.error(`[Worker] markQuoteFailed error for ${quoteId}: ${unexpected instanceof Error ? unexpected.name : 'unknown error'}`)
    return { marked: false, emailed }
  }
}
