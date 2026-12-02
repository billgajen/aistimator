import { createAdminClient } from '@/lib/supabase/server'
import { formatMoney, resolveRegionContext } from '@qolumns/shared'
import { NextResponse } from 'next/server'
import { generateQuoteToken, getTokenExpiry } from '@/lib/tokens'
import { sendEmail, isPostmarkConfigured } from '@/lib/postmark'
import { generateQuoteReminderEmailHtml } from '@/lib/email-templates'
import { customerEmailBrand } from '@/lib/customer-email-brand'
import type { QuotePricing, TenantBranding } from '@qolumns/shared'
import { CUSTOMER_REMINDER_DAYS, DEMO_RETENTION_HOURS } from '@qolumns/shared'
import { cleanUpDemoRequests } from '@/lib/demo/demo-cleanup'
import { deleteFromR2, isR2Configured } from '@/lib/r2'
import { businessReplyTo } from '@/lib/business-email'
import { checkWhatsAppTokens } from '@/lib/whatsapp-renewal'
import { dueReminders } from '@/lib/quote-reminders'
import { sendBookingReminders } from '@/lib/calendar/reminders'
import { abandonedCalls, emptyOldCalls, endCall, leftUnfinished } from '@/lib/assistant/calls'
import { emptyExpiredCounters } from '@/lib/abuse-db-store'
import { deleteOldSetupJobs } from '@/lib/setup-jobs'
import { SETUP_JOB_LIMITS } from '@qolumns/shared'
import { sameSecret } from '@/lib/secret-compare'
import { cleanUpStaleUploads } from '@/lib/stale-uploads'
import { fillTypicalPrices } from '@/lib/assistant/typical-store'
import { assistantOpen } from '@/lib/assistant-open'
import { remindDue } from '@/lib/assistant/handover-store'
import { afterCall, rereadDueWebsites, retryRefusedEmails } from '@/lib/assistant/notify'
import { jsonRoute } from '@/lib/api-route'
import { sendReleaseAlert } from '@/lib/marketing/whatsapp-release-alert'

/**
 * GET /api/cron/lifecycle — Vercel Cron (daily, see vercel.json)
 *
 * 1. Expire: quotes still awaiting a decision whose link has expired are
 *    flipped to 'expired' so dashboards and analytics reflect reality.
 * 2. Remind: one follow-up email per quote, REMINDER_AFTER_DAYS (default 3)
 *    days after sending, if the customer has neither accepted nor declined,
 *    and (T-201) only for a business that has the reminder on in Settings
 *    (tenants.customer_reminder_enabled, on by default). Off means no reminder
 *    for any quote not yet reminded, including ones already sent.
 *    The reminder carries a new link (we never store the raw token). T-157:
 *    the link in the original email keeps working too (the database trigger
 *    keeps each replaced token in quotes.link_token_hashes).
 * 3. T-153: delete visitors' demo requests (and their uploads) older than
 *    24 hours.
 * 4. T-175: WhatsApp connections close to running out are renewed with Meta,
 *    or the business is emailed to reconnect (lib/whatsapp-renewal.ts).
 * 6. T-214: the assistant's calls: one that stopped without a goodbye is ended
 *    and its notes sent; transcripts and notes older than 90 days are emptied.
 * 5. T-213: one reminder to the customer for a booking that starts within the
 *    next 36 hours, for a business the calendar is open for with reminders on
 *    (lib/calendar/reminders.ts). Never twice.
 * 7. T-223: the owner's reminder when WhatsApp's release date is two days away
 *    or has passed and WhatsApp is still not open to every business
 *    (lib/marketing/whatsapp-release-alert.ts). To the alert address only.
 *
 * Auth: Vercel sends `Authorization: Bearer ${CRON_SECRET}` automatically.
 * Fails closed if CRON_SECRET is unset.
 */

export const maxDuration = 60

const AWAITING_DECISION = ['sent', 'viewed', 'feedback_received', 'revised']

async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret) {
    console.error('[Lifecycle] CRON_SECRET not configured — refusing to run')
    return NextResponse.json(
      { error: { code: 'NOT_CONFIGURED', message: 'CRON_SECRET is not set' } },
      { status: 503 }
    )
  }
  // T-221: compared in the same time whatever was sent
  if (!sameSecret(request.headers.get('authorization'), `Bearer ${cronSecret}`)) {
    return NextResponse.json(
      { error: { code: 'UNAUTHORIZED', message: 'Invalid cron secret' } },
      { status: 401 }
    )
  }

  const supabase = createAdminClient()
  const nowIso = new Date().toISOString()

  // ---- 1. Expire stale quotes -------------------------------------------
  const { data: expiredRows, error: expireError } = await supabase
    .from('quotes')
    .update({ status: 'expired' })
    .in('status', AWAITING_DECISION)
    .lt('token_expires_at', nowIso)
    .select('id')

  if (expireError) {
    console.error('[Lifecycle] Expire pass failed:', expireError)
  }
  const expiredCount = expiredRows?.length ?? 0

  // ---- 2. Send follow-up reminders --------------------------------------
  let remindersSent = 0
  let remindersFailed = 0

  if (!isPostmarkConfigured()) {
    console.warn('[Lifecycle] Postmark not configured — skipping reminder pass')
  } else {
    const reminderDays = parseInt(process.env.REMINDER_AFTER_DAYS || String(CUSTOMER_REMINDER_DAYS), 10)
    const cutoff = new Date()
    cutoff.setDate(cutoff.getDate() - (Number.isFinite(reminderDays) ? reminderDays : CUSTOMER_REMINDER_DAYS))

    // T-201: which quotes are due is one question to the database (lib/quote-reminders.ts), and it
    // leaves out every business that has switched the reminder off
    const { data: candidates, error: candidatesError } = await dueReminders(supabase, { nowIso, cutoffIso: cutoff.toISOString() })

    if (candidatesError) {
      console.error('[Lifecycle] Reminder candidate query failed:', candidatesError)
    }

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
      try {
        const customer = row.customer_json as { name: string; email: string } | null
        if (!customer?.email) continue

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const tenantRaw = row.tenants as any
        const tenant = (Array.isArray(tenantRaw) ? tenantRaw[0] : tenantRaw) as {
          id: string; name: string; region?: string | null; currency?: string | null; branding_json: TenantBranding | null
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
              const regionCtx = resolveRegionContext(tenant ?? {})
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
  }

  // ---- 3. T-153: delete visitors' demo requests after 24 hours ----------
  let demo = { quotes: 0, requests: 0, assets: 0, objects: 0 }
  try {
    demo = await cleanUpDemoRequests(supabase, {
      retentionHours: DEMO_RETENTION_HOURS,
      deleteObjects: isR2Configured() ? deleteFromR2 : null,
    })
  } catch (demoError) {
    console.error('[Lifecycle] Demo clean-up failed:', demoError)
  }

  // ---- 3b. T-221: uploads never linked to a request go after 24 hours (row and stored object), and the
  // counters that have run out are emptied. Logos, problem reports' screenshots and PDFs are never touched.
  let uploads = { found: 0, rows: 0, objects: 0 }
  let countersEmptied = 0
  try {
    uploads = await cleanUpStaleUploads(supabase, { deleteObjects: isR2Configured() ? deleteFromR2 : null })
  } catch (uploadsError) {
    console.error('[Lifecycle] Unlinked uploads clean-up failed:', uploadsError instanceof Error ? uploadsError.message : 'unknown error')
  }
  try {
    countersEmptied = await emptyExpiredCounters(supabase)
  } catch (countersError) {
    console.error('[Lifecycle] Counters clean-up failed:', countersError instanceof Error ? countersError.message : 'unknown error')
  }
  // T-222: setup jobs (a description compiled, a website or a document read) are kept 7 days, then deleted
  try {
    await deleteOldSetupJobs(supabase, SETUP_JOB_LIMITS.keepDays)
  } catch (jobsError) {
    console.error('[Lifecycle] Setup jobs clean-up failed:', jobsError instanceof Error ? jobsError.name : 'unknown error')
  }

  // T-224 (B1): Murph's typical price for a service is kept on the service, so a call no longer works
  // it out as it starts. This fills services whose kept price is missing or out of date (a service from
  // before T-224, or one whose save could not finish it), a few a day, inside its own time limit.
  try {
    const typical = await fillTypicalPrices(supabase, { limit: 40, budgetMs: 20_000 })
    console.log(`[Lifecycle] Typical prices: ${typical.worked} worked out, ${typical.kept} already right, ${typical.more ? 'more tomorrow' : 'none left'}`)
  } catch (typicalError) {
    console.error('[Lifecycle] Typical prices fill failed:', typicalError instanceof Error ? typicalError.name : 'unknown error')
  }

  // ---- 4. T-175: WhatsApp connections close to running out -----------------
  let whatsapp = { checked: 0, renewed: 0, warned: 0 }
  try {
    whatsapp = await checkWhatsAppTokens(supabase)
  } catch (whatsappError) {
    console.error('[Lifecycle] WhatsApp renewal check failed:', whatsappError instanceof Error ? whatsappError.name : 'unknown error')
  }

  // ---- 5. T-213: the calendar's reminder, the day before a booking --------
  // Only where the calendar is open at all (CALENDAR_OPEN): unset, nothing is asked and the answer
  // below is exactly what it was.
  let bookingReminders: { sent: number; failed: number } | null = null
  if (process.env.CALENDAR_OPEN && isPostmarkConfigured()) {
    bookingReminders = await sendBookingReminders(supabase)
    console.log(`[Lifecycle] Booking reminders: sent=${bookingReminders.sent} failed=${bookingReminders.failed}`)
  }

  // ---- 6. T-214: the assistant's calls ---------------------------------------
  // Only where the assistant is open at all (ASSISTANT_OPEN): unset, nothing is asked and the answer
  // below is exactly what it was. A call whose page was closed without a goodbye is ended at its last
  // sign of life and finished (notes, email); transcripts and notes older than 90 days are emptied.
  let assistant: { ended: number; emptied: number; websites?: { due: number; queued: number; read: number; changed: number; told: number }; emails?: { tried: number; sent: number }; reminders?: { due: number; sent: number } } | null = null
  if (process.env.ASSISTANT_OPEN) {
    assistant = { ended: 0, emptied: 0 }
    try {
      for (const stale of await abandonedCalls(supabase)) {
        const ended = await endCall(supabase, stale.tenant_id, stale.id, { reason: 'left', at: new Date(stale.last_seen_at) })
        if (ended) {
          assistant.ended++
          await afterCall(supabase, ended)
        }
      }
      // T-221: calls a new call's start ended (a moment's work, as the customer waited): their notes are written here
      for (const left of await leftUnfinished(supabase)) await afterCall(supabase, left)
      assistant.emptied = await emptyOldCalls(supabase)
      // T-216, T-217: a business's website is read again once a month. The sites that are due are handed to the
      // worker's queue, one job a business; what is new waits for the business to confirm it.
      assistant.websites = await rereadDueWebsites(supabase)
      // T-217: an email the email service refused is tried once more
      assistant.emails = await retryRefusedEmails(supabase)
      // T-219: any reminder about something she passed on that is due and has not gone (the worker's job
      // normally sends each on time; this is the net under it, and the only sender where there is no worker)
      assistant.reminders = await remindDue(supabase, new Date(), assistantOpen)
    } catch (assistantError) {
      console.error('[Lifecycle] Assistant pass failed:', assistantError instanceof Error ? assistantError.name : 'unknown error')
    }
    console.log(`[Lifecycle] Assistant: ended=${assistant.ended} emptied=${assistant.emptied}`)
  }

  // ---- 7. T-223: WhatsApp's release date is close or past, and it is not open ----
  // One email a day at most, to the owner's alert address only. It never throws.
  const whatsappRelease = await sendReleaseAlert(supabase)

  console.log(
    `[Lifecycle] Done: expired=${expiredCount} remindersSent=${remindersSent} remindersFailed=${remindersFailed} demoDeleted=${demo.quotes} whatsappRenewed=${whatsapp.renewed} whatsappWarned=${whatsapp.warned}`
  )
  return NextResponse.json({ expired: expiredCount, remindersSent, remindersFailed, demoDeleted: demo, uploadsDeleted: uploads, countersEmptied, whatsapp, ...(bookingReminders && { bookingReminders }), ...(assistant && { assistant }), ...(whatsappRelease !== 'not_due' && { whatsappRelease }) })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
export { routeGET as GET }
