/**
 * T-225: the daily deletion of closed accounts whose date has passed (lib/account/closure.ts).
 * A pass like the others (lib/cron-job.ts): counts only, and a throw is reported and alerted.
 * It is given what is left of its job's time and stops starting new work when that is used up;
 * the next day's run carries on from there.
 */
import { runAccountClosures } from '@/lib/account/closure'
import { purgeExpiredExports } from '@/lib/account/export'
import type { CronPass } from '@/lib/cron-job'
import { releaseEndedLines } from '@/lib/phone/lines'
import { checkRegistrations } from '@/lib/phone/uk-register'

/** Kept back from the job's time for the pass to finish what it has in hand */
export const CLOSURES_RESERVE_MS = 5000

export const accountClosures: CronPass = {
  name: 'accounts',
  async run({ supabase, timeLeftMs }) {
    return { ...(await runAccountClosures(supabase, { budgetMs: Math.max(1000, timeLeftMs() - CLOSURES_RESERVE_MS) })) }
  },
}

/** T-225 (E1): a business's copy of its data is kept seven days; the zip and its row's link are removed after that */
export const expiredExports: CronPass = {
  name: 'exports',
  async run({ supabase, timeLeftMs }) {
    return { ...(await purgeExpiredExports(supabase, { budgetMs: Math.max(1000, timeLeftMs() - CLOSURES_RESERVE_MS) })) }
  },
}

/**
 * T-229: Murph numbers whose business's plan has ended, or whose closed account is about to be
 * deleted, are released at Twilio. Runs before the deletions, so a number is never left paid for.
 */
export const phoneReleases: CronPass = {
  name: 'phone-numbers',
  async run({ supabase }) {
    return { ...(await releaseEndedLines(supabase)) }
  },
}

/**
 * T-231: the daily fallback for UK registrations. Each still waiting is asked about (the phone
 * company's status callback is the usual way); each approved without a number is given one.
 */
export const phoneRegistrations: CronPass = {
  name: 'phone-registrations',
  async run({ supabase }) {
    return { ...(await checkRegistrations(supabase)) }
  },
}
