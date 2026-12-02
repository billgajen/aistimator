import { jsonRoute } from '@/lib/api-route'
import { answerCronJob } from '@/lib/cron-job'
import { CRON_JOBS } from '../jobs'

/**
 * GET /api/cron/whatsapp — a daily job (T-225; scheduled in vercel.json).
 * WhatsApp connections close to running out are renewed, and the owner is reminded of WhatsApp's release date.
 * Its passes are in ../jobs.ts; how they are run, logged and alerted is lib/cron-job.ts.
 * Auth: `Authorization: Bearer ${CRON_SECRET}` (the host sends it); refuses to run without the setting.
 */
export const maxDuration = 60
// never answered from a stored copy, and never made at build time
export const dynamic = 'force-dynamic'

async function GET(request: Request) {
  return answerCronJob(request, CRON_JOBS.whatsapp)
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
export { routeGET as GET }
