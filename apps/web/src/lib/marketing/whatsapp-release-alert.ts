/**
 * T-223 (C3): the owner's reminder that WhatsApp's release date is close, or
 * has passed, and WhatsApp is still not open to every business.
 *
 * It travels the way every owner's alert does (T-189): to the ALERT_EMAIL
 * address only, never to a business or a customer; off without that address;
 * claimed in the database first (`claim_ops_alert`), so it goes at most once a
 * day whatever calls it. The daily job (/api/cron/lifecycle) calls it once.
 *
 * When it is due is one pure rule, `releaseAlertDue`
 * (lib/marketing/whatsapp-release.ts): from two days before the date, on the
 * date and every day after it, until WhatsApp is open or the date is changed.
 *
 * The five kinds of T-189's alerts live in packages/shared; this one is built
 * here with the same shell and the same claim, under its own kind.
 * Never throws.
 */
import { PRODUCT_NAME, emailShell, productLogoRow } from '@qolumns/shared'
import type { createAdminClient } from '@/lib/supabase/server'
import { isPostmarkConfigured, sendEmail } from '@/lib/postmark'
import { WHATSAPP_RELEASE_DATE, daysToRelease, releaseAlertDue, releaseDay, whatsappOpenToAll } from './whatsapp-release'

type Admin = ReturnType<typeof createAdminClient>

/** Its row in `ops_alerts` */
export const RELEASE_ALERT_KIND = 'whatsapp_release'
/** At most one in this long. Under a day, so the daily job is never held back by a few minutes' drift. */
export const RELEASE_ALERT_EVERY_SECONDS = 20 * 3600

export type ReleaseAlertOutcome = 'not_due' | 'off' | 'sent' | 'held' | 'failed'

const escape = (text: string): string => text.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch)

/** "is in 2 days", "is tomorrow", "is today", "was 3 days ago" */
export function releaseDistance(days: number): string {
  if (days > 1) return `is in ${days} days`
  if (days === 1) return 'is tomorrow'
  if (days === 0) return 'is today'
  return days === -1 ? 'was yesterday' : `was ${-days} days ago`
}

/** The email: what the site says now, and the two ways to stop the reminder. No personal data. */
export function releaseAlertEmail(today: Date, opts: { environment?: string; date?: string } = {}): { subject: string; html: string; text: string } {
  const date = opts.date ?? WHATSAPP_RELEASE_DATE
  const days = daysToRelease(today, date)
  const day = releaseDay(date)
  const where = opts.environment && opts.environment !== 'production' ? ` (${opts.environment})` : ''
  const title = 'WhatsApp is not open yet'
  const subject = `${PRODUCT_NAME} alert${where}: ${title}, and its release date ${releaseDistance(days)}`
  const lines = [
    `The release date for quotes inside WhatsApp is ${day}. It ${releaseDistance(days)}, and WhatsApp is not open to every business.`,
    days > 0 ? `The site, the dashboard's WhatsApp page and the help guide say "Releasing ${day}". From ${day} they say "Coming soon" instead, so a date in the past is never shown.` : `The site, the dashboard's WhatsApp page and the help guide now say "Coming soon", with no date.`,
    'To open WhatsApp to every business: set WHATSAPP_CONNECT_OPEN to "all" for the web app and deploy it. The mark then goes by itself.',
    'To move the date: change WHATSAPP_RELEASE_DATE in apps/web/src/lib/marketing/whatsapp-release.ts and deploy.',
    'This reminder goes to the ALERT_EMAIL address once a day until one of the two is done. To turn every alert off, remove that setting.',
  ]
  const html = emailShell({
    title,
    above: productLogoRow(),
    content: `<h1 style="margin:0;font-size:20px;font-weight:700;color:#1B2823;">${escape(title)}</h1>
  ${lines.map((line, i) => `<p style="margin:12px 0 0;font-size:${i === lines.length - 1 ? 13 : 15}px;color:${i === lines.length - 1 ? '#626C66' : '#1B2823'};">${escape(line)}</p>`).join('\n  ')}`,
  })
  return { subject, html, text: lines.join('\n\n') }
}

export interface ReleaseAlertDeps {
  /** The alert address (ALERT_EMAIL). Empty or missing: off. */
  to: string | undefined
  environment?: string
  /** WhatsApp is open to every business */
  open: boolean
  /** May it be sent now? null, or a throw, when the database cannot answer. */
  claim(kind: string, everySeconds: number): Promise<{ send: boolean } | null>
  send(email: { to: string; subject: string; html: string; text: string }): Promise<boolean>
  /** When this process last sent it: the limit used when the database cannot answer */
  memory?: { last: number | null }
  date?: string
}

const SENT_HERE: { last: number | null } = { last: null }

/** Decide and send. At most one a day: the database keeps the day; this process's memory does when it cannot answer. */
export async function raiseReleaseAlert(today: Date, deps: ReleaseAlertDeps): Promise<ReleaseAlertOutcome> {
  try {
    if (!releaseAlertDue(today, deps.open, deps.date)) return 'not_due'
    const to = (deps.to ?? '').trim()
    if (!to) return 'off'
    const memory = deps.memory ?? SENT_HERE
    let claim: { send: boolean } | null = null
    try {
      claim = await deps.claim(RELEASE_ALERT_KIND, RELEASE_ALERT_EVERY_SECONDS)
    } catch {
      claim = null
    }
    if (claim === null) {
      if (memory.last !== null && today.getTime() - memory.last < RELEASE_ALERT_EVERY_SECONDS * 1000) return 'held'
      claim = { send: true }
    }
    if (!claim.send) return 'held'
    memory.last = today.getTime()
    return (await deps.send({ to, ...releaseAlertEmail(today, { environment: deps.environment, date: deps.date }) })) ? 'sent' : 'failed'
  } catch {
    return 'failed'
  }
}

/** The daily job's one call */
export async function sendReleaseAlert(supabase: Admin, today: Date = new Date(), env: Record<string, string | undefined> = process.env): Promise<ReleaseAlertOutcome> {
  const open = whatsappOpenToAll(env)
  if (!releaseAlertDue(today, open)) return 'not_due'
  if (!isPostmarkConfigured()) return 'off'
  const outcome = await raiseReleaseAlert(today, {
    to: env.ALERT_EMAIL,
    environment: env.VERCEL_ENV ?? env.NODE_ENV,
    open,
    claim: async (kind, everySeconds) => {
      const { data, error } = await supabase.rpc('claim_ops_alert', { p_kind: kind, p_every_seconds: everySeconds })
      const row = (Array.isArray(data) ? data[0] : data) as { send?: boolean } | null
      if (error || !row || typeof row.send !== 'boolean') return null
      return { send: row.send }
    },
    send: async (email) => {
      const result = await sendEmail({ from: { kind: 'business' }, to: email.to, subject: email.subject, htmlBody: email.html, textBody: email.text, tag: 'ops-alert' })
      return result.success
    },
  })
  if (outcome !== 'off') console.log(`[Alert] ${RELEASE_ALERT_KIND}: ${outcome}`)
  return outcome
}
