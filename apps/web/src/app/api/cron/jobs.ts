/**
 * T-225 (D1): the daily jobs, and which passes each one runs.
 *
 * Every pass of the old all-in-one daily job is in exactly one job here (a unit test counts
 * them). A job's route is /api/cron/<name> and is scheduled in apps/web/vercel.json; the old
 * address /api/cron/lifecycle still answers and runs them all, for a person or a check that
 * calls it by hand, but is no longer scheduled.
 *
 * `maxSeconds` is the route's own limit (its `maxDuration`, which the framework needs written as
 * a number in the route file; a unit test holds the two together). `budgetMs` is the time the
 * passes have: at least 20 seconds under the limit, so that a job that ran out of time can still
 * say so and raise its alert (an alert email can take 16 seconds when the email service is down).
 *
 * Order inside a job: what matters most, and what is quickest, first.
 */
import type { CronJob } from '@/lib/cron-job'
import { accountClosures, expiredExports, phoneRegistrations, phoneReleases } from './closures/pass'
import {
  abandonedCallNotes,
  bookingReminders,
  demoCleanUp,
  expireQuotes,
  expiredCounters,
  handoverReminders,
  oldCalls,
  oldSetupJobs,
  quoteReminders,
  refusedEmails,
  staleUploads,
  typicalPrices,
  unfinishedCallNotes,
  websiteRereads,
  whatsappReleaseAlert,
  whatsappRenewal,
} from './passes'

export interface ScheduledJob extends CronJob {
  maxSeconds: number
}

export const CRON_JOBS = {
  // quotes whose link has run out are marked expired: one statement
  expiry: { name: 'expiry', maxSeconds: 30, budgetMs: 10_000, passes: [expireQuotes] },
  // every email that reminds somebody: a booking tomorrow, something the assistant passed on, a quote not
  // answered, and one more try of an email the service refused
  reminders: { name: 'reminders', maxSeconds: 60, budgetMs: 40_000, passes: [bookingReminders, handoverReminders, quoteReminders, refusedEmails] },
  // what is deleted on a date: old calls' words first (personal data), then counters, setup jobs, and the two
  // that also delete stored files
  cleanup: { name: 'cleanup', maxSeconds: 60, budgetMs: 40_000, passes: [oldCalls, expiredCounters, oldSetupJobs, staleUploads, demoCleanUp] },
  // businesses' websites due their monthly re-read are handed to the worker's queue
  rereads: { name: 'rereads', maxSeconds: 60, budgetMs: 40_000, passes: [websiteRereads] },
  // the assistant's typical price per service, where it is missing or out of date
  'typical-prices': { name: 'typical-prices', maxSeconds: 60, budgetMs: 40_000, passes: [typicalPrices] },
  // calls nobody ended: ended, their notes written and sent
  calls: { name: 'calls', maxSeconds: 60, budgetMs: 40_000, passes: [abandonedCallNotes, unfinishedCallNotes] },
  // WhatsApp connections renewed with Meta, and the owner's reminder of its release date
  whatsapp: { name: 'whatsapp', maxSeconds: 60, budgetMs: 40_000, passes: [whatsappRenewal, whatsappReleaseAlert] },
  // T-225, new (it was never part of the old job): closed accounts past their date are deleted. Anything else
  // account closing or the data copies need each day is one more pass in this list.
  closures: { name: 'closures', maxSeconds: 60, budgetMs: 40_000, passes: [expiredExports, phoneRegistrations, phoneReleases, accountClosures] },
} as const satisfies Record<string, ScheduledJob>

export type CronJobName = keyof typeof CRON_JOBS

/**
 * The order the old all-in-one address runs them in. Only what the old job did: `closures` is new and runs on its
 * own schedule alone (the checks call the old address many times a run; none of them is about deleting accounts).
 */
export const ALL_CRON_JOBS: readonly ScheduledJob[] = [CRON_JOBS.expiry, CRON_JOBS.reminders, CRON_JOBS.cleanup, CRON_JOBS['typical-prices'], CRON_JOBS.whatsapp, CRON_JOBS.calls, CRON_JOBS.rereads]
