/**
 * T-225 (D1): the steps ("passes") of the daily jobs. Each one is a piece of the old all-in-one
 * daily job (/api/cron/lifecycle), moved here unchanged in what it does; which job runs which
 * pass is in ./jobs.ts, and how a job runs them (one failing does not stop the next, the time
 * budget, the log line, the alert) is lib/cron-job.ts.
 *
 * A pass answers counts only. It throws when it could not do its work, so the job reports and
 * alerts it; it answers null when its part of the product is not switched on here, having asked
 * nothing of the database.
 */
import { formatMoney } from '@qolumns/shared'
import { resolveCountryContext } from '@qolumns/shared/src/countries'
import { CUSTOMER_REMINDER_DAYS, DEMO_RETENTION_HOURS, SETUP_JOB_LIMITS } from '@qolumns/shared'
import type { QuotePricing, TenantBranding } from '@qolumns/shared'
import { emptyExpiredCounters } from '@/lib/abuse-db-store'
import { assistantOpen } from '@/lib/assistant-open'
import { abandonedCalls, emptyOldCalls, endCall, leftUnfinished } from '@/lib/assistant/calls'
import { remindDue } from '@/lib/assistant/handover-store'
import { afterCall, rereadDueWebsites, retryRefusedEmails } from '@/lib/assistant/notify'
import { fillTypicalPrices } from '@/lib/assistant/typical-store'
import { businessReplyTo } from '@/lib/business-email'
import { sendBookingReminders } from '@/lib/calendar/reminders'
import type { CronPass } from '@/lib/cron-job'
import { customerEmailBrand } from '@/lib/customer-email-brand'
import { cleanUpDemoRequests } from '@/lib/demo/demo-cleanup'
import { generateQuoteReminderEmailHtml } from '@/lib/email-templates'
import { sendReleaseAlert } from '@/lib/marketing/whatsapp-release-alert'
import { sendEmail, isPostmarkConfigured } from '@/lib/postmark'
import { dueReminders } from '@/lib/quote-reminders'
import { deleteFromR2, isR2Configured } from '@/lib/r2'
import { deleteOldSetupJobs } from '@/lib/setup-jobs'
import { cleanUpStaleUploads } from '@/lib/stale-uploads'
import { generateQuoteToken, getTokenExpiry } from '@/lib/tokens'
import { checkWhatsAppTokens } from '@/lib/whatsapp-renewal'

const AWAITING_DECISION = ['sent', 'viewed', 'feedback_received', 'revised']

/** A reminder email is not started with less of the job's time left than this (one send can take two tries) */
export const REMINDER_RESERVE_MS = 18_000
/** A call's notes (a model is asked, then an email) are not started with less of the job's time left than this */
export const CALL_NOTES_RESERVE_MS = 15_000
/** The typical-price fill's own time inside its job, as it was in the all-in-one job */
export const TYPICAL_FILL_MS = 20_000
export const TYPICAL_FILL_SERVICES = 40

/**
 * Expire: quotes still awaiting a decision whose link has expired are flipped to 'expired' so
 * dashboards and analytics reflect reality. One statement.
 */
export const expireQuotes: CronPass = {
  name: 'expire',
  async run({ supabase, nowIso }) {
    const { data: expiredRows, error: expireError } = await supabase
      .from('quotes')
      .update({ status: 'expired' })
      .in('status', AWAITING_DECISION)
      .lt('token_expires_at', nowIso)
      .select('id')
    if (expireError) throw new Error(`expire: ${expireError.code ?? 'failed'}`)
    return { expired: expiredRows?.length ?? 0 }
  },
}

/**
 * Remind: one follow-up email per quote, REMINDER_AFTER_DAYS (default 3) days after sending, if
 * the customer has neither accepted nor declined, and (T-201) only for a business that has the
 * reminder on in Settings. The reminder carries a new link (we never store the raw token). T-157:
 * the link in the original email keeps working too. At most REMINDER_BATCH_SIZE a run
 * (lib/quote-reminders.ts); a quote not reached in the job's time is reminded at the next run
 * (nothing is marked for it until its turn comes).
 */
export const quoteReminders: CronPass = {
  name: 'quotes',
  async run({ supabase, nowIso, timeLeftMs }) {
    let remindersSent = 0
    let remindersFailed = 0
    let more = false
    if (!isPostmarkConfigured()) {
      console.warn('[Lifecycle] Postmark not configured — skipping reminder pass')
      return { sent: 0, failed: 0, skipped: true }
    }
    const reminderDays = parseInt(process.env.REMINDER_AFTER_DAYS || String(CUSTOMER_REMINDER_DAYS), 10)
    const cutoff = new Date()
    cutoff.setDate(cutoff.getDate() - (Number.isFinite(reminderDays) ? reminderDays : CUSTOMER_REMINDER_DAYS))

    // T-201: which quotes are due is one question to the database (lib/quote-reminders.ts), and it
    // leaves out every business that has switched the reminder off
    const { data: candidates, error: candidatesError } = await dueReminders(supabase, { nowIso, cutoffIso: cutoff.toISOString() })
    if (candidatesError) throw new Error('reminders: the question of which quotes are due failed')

    const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'
    // T-157: replies reach the business; one lookup per business per run
    const replyToByTenant = new Map<string, Promise<string | undefined>>()
    const replyToFor = (tenantId: string | undefined) => {
      if (!tenantId) return Promise.resolve(undefined)
      let lookup = replyToByTenant.get(tenantId)
      if (!lookup) {
        lookup = businessReplyTo(tenantId)
        replyToByTenant.set(tenantId, lookup)
      }
      return lookup
    }

    for (const row of candidates || []) {
      // T-225: out of the job's time: the rest are due again at the next run (none of them has been marked)
      if (timeLeftMs() < REMINDER_RESERVE_MS) {
        more = true
        break
      }
      try {
        const customer = row.customer_json as { name: string; email: string } | null
        if (!customer?.email) continue

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const tenantRaw = row.tenants as any
        const tenant = (Array.isArray(tenantRaw) ? tenantRaw[0] : tenantRaw) as {
          id: string; name: string; region?: string | null; country?: string | null; currency?: string | null; branding_json: TenantBranding | null
        }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const serviceRaw = row.services as any
        const service = (Array.isArray(serviceRaw) ? serviceRaw[0] : serviceRaw) as { id: string; name: string }
        const pricing = row.pricing_json as QuotePricing | null

        // A new link for the reminder (raw tokens are never stored; the
        // earlier links stay valid, T-157). Mark the reminder BEFORE sending
        // so a crash can't cause duplicate reminders.
        const { token, hash } = generateQuoteToken()
        const { error: markError } = await supabase
          .from('quotes')
          .update({
            quote_token_hash: hash,
            token_expires_at: getTokenExpiry().toISOString(),
            reminder_sent_at: new Date().toISOString(),
          })
          .eq('id', row.id)
          .is('reminder_sent_at', null)

        if (markError) {
          console.error(`[Lifecycle] Failed to mark reminder for quote:`, markError)
          remindersFailed++
          continue
        }

        const totalFormatted = pricing
          ? (() => {
              // T-133: tenant region decides locale + currency fallback
              const regionCtx = resolveCountryContext(tenant ?? {})
              return formatMoney(pricing.total, pricing.currency || regionCtx.currency, regionCtx.locale)
            })()
          : ''

        const htmlBody = generateQuoteReminderEmailHtml({
          businessName: tenant?.name || 'the business',
          customerName: customer.name || 'there',
          serviceName: service?.name || 'your project',
          totalFormatted,
          quoteViewUrl: `${appUrl}/q/${row.id}?token=${token}`,
          primaryColor: tenant?.branding_json?.primaryColor,
          // T-201: the business's logo, and "Powered by" by the estimate page's own rule
          brand: await customerEmailBrand(supabase, tenant?.id, tenant?.branding_json),
          // T-204: said under the price. A quote that went out automatically was never reviewed.
          state: row.approved_at ? 'confirmed' : 'estimate',
        })

        const result = await sendEmail({
          from: { kind: 'customer', businessName: tenant?.name },
          to: customer.email,
          subject: `Reminder: your quote from ${tenant?.name || 'us'} is ready`,
          htmlBody,
          tag: 'quote-reminder',
          replyTo: await replyToFor(tenant?.id),
        })

        if (result.success) {
          remindersSent++
        } else {
          remindersFailed++
          console.error('[Lifecycle] Reminder email failed:', result.error)
        }
      } catch (rowError) {
        remindersFailed++
        // by its name only (T-221): an error here can carry the quote's row, and the row has the customer's details
        console.error('[Lifecycle] Reminder failed for a quote:', rowError instanceof Error ? rowError.name : 'unknown error')
      }
    }
    return { sent: remindersSent, failed: remindersFailed, more }
  },
}

/**
 * T-213: one reminder to the customer for a booking that starts within the next 36 hours, for a
 * business the calendar is open for with reminders on (lib/calendar/reminders.ts; at most
 * BOOKING_REMINDER_BATCH a run). Never twice. Only where the calendar is open at all
 * (CALENDAR_OPEN): unset, nothing is asked.
 */
export const bookingReminders: CronPass = {
  name: 'bookings',
  async run({ supabase }) {
    if (!process.env.CALENDAR_OPEN || !isPostmarkConfigured()) return null
    return { ...(await sendBookingReminders(supabase)) }
  },
}

/** T-217: an email to a business that the email service refused is tried once more (at most 25 a run) */
export const refusedEmails: CronPass = {
  name: 'emails',
  async run({ supabase }) {
    if (!process.env.ASSISTANT_OPEN) return null
    return { ...(await retryRefusedEmails(supabase)) }
  },
}

/**
 * T-219: any reminder about something the assistant passed on that is due and has not gone (the
 * worker's job normally sends each on time; this is the net under it, and the only sender where
 * there is no worker)
 */
export const handoverReminders: CronPass = {
  name: 'handovers',
  async run({ supabase }) {
    if (!process.env.ASSISTANT_OPEN) return null
    return { ...(await remindDue(supabase, new Date(), assistantOpen)) }
  },
}

/** T-153: visitors' demo requests (and their uploads) older than 24 hours are deleted (a batch a run) */
export const demoCleanUp: CronPass = {
  name: 'demo',
  async run({ supabase }) {
    return {
      ...(await cleanUpDemoRequests(supabase, {
        retentionHours: DEMO_RETENTION_HOURS,
        deleteObjects: isR2Configured() ? deleteFromR2 : null,
      })),
    }
  },
}

/**
 * T-221: uploads never linked to a request go after 24 hours (row and stored object; a batch a
 * run). Logos, problem reports' screenshots and PDFs are never touched.
 */
export const staleUploads: CronPass = {
  name: 'uploads',
  async run({ supabase }) {
    return { ...(await cleanUpStaleUploads(supabase, { deleteObjects: isR2Configured() ? deleteFromR2 : null })) }
  },
}

/** T-221: the counters that have run out are emptied */
export const expiredCounters: CronPass = {
  name: 'counters',
  async run({ supabase }) {
    return { emptied: await emptyExpiredCounters(supabase) }
  },
}

/** T-222: setup jobs (a description compiled, a website or a document read) are kept 7 days, then deleted */
export const oldSetupJobs: CronPass = {
  name: 'setup-jobs',
  async run({ supabase }) {
    return { deleted: await deleteOldSetupJobs(supabase, SETUP_JOB_LIMITS.keepDays) }
  },
}

/**
 * T-214: the assistant's transcripts and notes older than 90 days are emptied (at most 1 000 calls
 * a run). It has its own place in the clean-up job so that nothing slow can use up its time.
 */
export const oldCalls: CronPass = {
  name: 'old-calls',
  async run({ supabase }) {
    if (!process.env.ASSISTANT_OPEN) return null
    return { emptied: await emptyOldCalls(supabase) }
  },
}

/**
 * T-224 (B1): the assistant's typical price for a service is kept on the service, so a call no
 * longer works it out as it starts. This fills services whose kept price is missing or out of
 * date, a few a day, inside its own time limit.
 */
export const typicalPrices: CronPass = {
  name: 'fill',
  async run({ supabase, timeLeftMs }) {
    const typical = await fillTypicalPrices(supabase, { limit: TYPICAL_FILL_SERVICES, budgetMs: Math.min(TYPICAL_FILL_MS, Math.max(1000, timeLeftMs() - 5000)) })
    return { ...typical }
  },
}

/** T-175: WhatsApp connections close to running out are renewed with Meta, or the business is emailed to reconnect */
export const whatsappRenewal: CronPass = {
  name: 'renewal',
  async run({ supabase }) {
    return { ...(await checkWhatsAppTokens(supabase)) }
  },
}

/**
 * T-223: the owner's reminder when WhatsApp's release date is two days away or has passed and
 * WhatsApp is still not open to every business. One email a day at most, to the alert address only.
 */
export const whatsappReleaseAlert: CronPass = {
  name: 'release-alert',
  async run({ supabase }) {
    const whatsappRelease = await sendReleaseAlert(supabase)
    return { outcome: whatsappRelease }
  },
}

/**
 * T-214: a call whose page was closed without a goodbye is ended at its last sign of life and
 * finished (notes, email). Ending a call is a moment's work; its notes ask a model, so they are
 * not started without time for them: a call not reached is found again at the next run.
 */
export const abandonedCallNotes: CronPass = {
  name: 'abandoned',
  async run({ supabase, timeLeftMs }) {
    if (!process.env.ASSISTANT_OPEN) return null
    let ended = 0
    let more = false
    for (const stale of await abandonedCalls(supabase)) {
      if (timeLeftMs() < CALL_NOTES_RESERVE_MS) {
        more = true
        break
      }
      const done = await endCall(supabase, stale.tenant_id, stale.id, { reason: 'left', at: new Date(stale.last_seen_at) })
      if (done) {
        ended++
        await afterCall(supabase, done)
      }
    }
    return { ended, more }
  },
}

/** T-221: calls a new call's start ended (a moment's work, as the customer waited): their notes are written here */
export const unfinishedCallNotes: CronPass = {
  name: 'unfinished',
  async run({ supabase, timeLeftMs }) {
    if (!process.env.ASSISTANT_OPEN) return null
    let finished = 0
    let more = false
    for (const left of await leftUnfinished(supabase)) {
      if (timeLeftMs() < CALL_NOTES_RESERVE_MS) {
        more = true
        break
      }
      await afterCall(supabase, left)
      finished++
    }
    return { finished, more }
  },
}

/**
 * T-216, T-217: a business's website is read again once a month. The sites that are due are handed
 * to the worker's queue, one job a business; what is new waits for the business to confirm it.
 */
export const websiteRereads: CronPass = {
  name: 'websites',
  async run({ supabase }) {
    if (!process.env.ASSISTANT_OPEN) return null
    return { ...(await rereadDueWebsites(supabase)) }
  },
}
