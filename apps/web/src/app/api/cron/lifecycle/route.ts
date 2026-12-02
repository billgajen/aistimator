import { unstable_noStore as noStore } from 'next/cache'
import { NextResponse } from 'next/server'
import { jsonRoute } from '@/lib/api-route'
import { refuseUnlessCron, runCronJob, type JobReport, type PassResult } from '@/lib/cron-job'
import { createAdminClient } from '@/lib/supabase/server'
import { ALL_CRON_JOBS } from '../jobs'

/**
 * GET /api/cron/lifecycle — the old all-in-one daily job. NO LONGER SCHEDULED (T-225, D1).
 *
 * Until T-225 this one function, with 60 seconds, did everything a day needs. Each part is now
 * its own job with its own time and its own alert: /api/cron/expiry, /reminders, /cleanup,
 * /rereads, /typical-prices, /calls and /whatsapp (see ../jobs.ts and apps/web/vercel.json).
 *
 * The address is kept so that nothing calling it meets a 404: a schedule made before the split,
 * a person running the day's work by hand, and the checks, which call it and read its answer.
 * It runs every job, one after the other, through the same wrapper (a pass that fails does not
 * stop the next; a failure is logged and alerted), and answers in the shape it always had, with
 * each job's own report added under `jobs`. It gives the jobs no time budget of its own: where
 * the host limits a function (60 seconds here) the scheduled jobs are the ones to rely on.
 *
 * Auth: `Authorization: Bearer ${CRON_SECRET}`; refuses to run without the setting (lib/cron-job.ts).
 */

export const maxDuration = 60
// never answered from a stored copy, and never made at build time
export const dynamic = 'force-dynamic'

/** A pass's counts, when it ran to its end */
function resultOf(reports: Record<string, JobReport>, job: string, pass: string): Record<string, unknown> | null {
  const report = reports[job]?.passes[pass]
  const result: PassResult | undefined = report?.ok ? report.result : null
  return result ?? null
}

const count = (value: unknown): number => (typeof value === 'number' ? value : 0)

async function GET(request: Request) {
  const refused = refuseUnlessCron(request)
  if (refused) return refused

  // a GET handler's database reads are otherwise kept and reused by the framework
  noStore()
  const supabase = createAdminClient()
  const reports: Record<string, JobReport> = {}
  for (const job of ALL_CRON_JOBS) reports[job.name] = await runCronJob(job, { supabase, budget: false })

  const quotes = resultOf(reports, 'reminders', 'quotes')
  const demo = resultOf(reports, 'cleanup', 'demo') ?? { quotes: 0, requests: 0, assets: 0, objects: 0 }
  const uploads = resultOf(reports, 'cleanup', 'uploads') ?? { found: 0, rows: 0, objects: 0 }
  const whatsapp = resultOf(reports, 'whatsapp', 'renewal') ?? { checked: 0, renewed: 0, warned: 0 }
  const bookingReminders = resultOf(reports, 'reminders', 'bookings')
  const whatsappRelease = resultOf(reports, 'whatsapp', 'release-alert')?.outcome ?? 'not_due'

  // The assistant's part is in the answer only where the assistant is open at all (ASSISTANT_OPEN):
  // unset, its passes ask nothing and the answer has no such key, as before.
  let assistant: { ended: number; emptied: number; websites?: unknown; emails?: unknown; reminders?: unknown } | null = null
  if (process.env.ASSISTANT_OPEN) {
    assistant = {
      ended: count(resultOf(reports, 'calls', 'abandoned')?.ended),
      emptied: count(resultOf(reports, 'cleanup', 'old-calls')?.emptied),
      ...(resultOf(reports, 'rereads', 'websites') && { websites: resultOf(reports, 'rereads', 'websites') }),
      ...(resultOf(reports, 'reminders', 'emails') && { emails: resultOf(reports, 'reminders', 'emails') }),
      ...(resultOf(reports, 'reminders', 'handovers') && { reminders: resultOf(reports, 'reminders', 'handovers') }),
    }
  }

  return NextResponse.json({
    expired: count(resultOf(reports, 'expiry', 'expire')?.expired),
    remindersSent: count(quotes?.sent),
    remindersFailed: count(quotes?.failed),
    demoDeleted: demo,
    uploadsDeleted: uploads,
    countersEmptied: count(resultOf(reports, 'cleanup', 'counters')?.emptied),
    whatsapp,
    ...(bookingReminders && { bookingReminders }),
    ...(assistant && { assistant }),
    ...(whatsappRelease !== 'not_due' && { whatsappRelease }),
    // T-225: what replaced this address, and how each job went
    replacedBy: ALL_CRON_JOBS.map((job) => `/api/cron/${job.name}`),
    jobs: reports,
  })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
export { routeGET as GET }
