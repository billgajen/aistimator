/**
 * Qolumns queue consumer worker
 *
 * This worker processes quote generation jobs from the Cloudflare Queue.
 * It applies rate limiting, runs AI extraction, applies pricing rules,
 * and updates quote status.
 */

import { handlePhoneStream } from './phone/stream'
import { refreshGoogleCalendars } from './calendar-refresh'
import { createRateLimiter } from './rate-limiter'
import { handleQuoteJob, MAX_RETRIES, type BusyState } from './queue-consumer'
import { readBusyState, saveBusyState } from './busy-state'
import { markQuoteFailed } from './failed-quote'
import { checkBusy, checkQueue, sendOpsAlert } from './ops-alert'
import { handleDeadLetters, isDeadLetterQueue } from './dead-letters'
import { guarded, reportFault } from './guard'
import { healthNow } from './health'
import { priceSection } from './section-pricing'
import type { PriceSectionInput } from './section-pricing'
import { previewPrice } from './preview-pricing'
import type { PreviewInput } from './preview-pricing'
import type { RateLimiter } from './rate-limiter'
import { getSupabaseClient, updateQuoteStatus } from './supabase'
import { processQuote } from './quote-processor'
import { authorizeJobRequest } from './auth'
import { PRODUCT_NAME, errorNameOf } from '@qolumns/shared'
import { aiStandInOn } from './ai/client'
import { geminiKey } from './ai/model-key'
import { helpCleanup, isSupportJob, matchFeatures, runSupportJob, supportDaily, type SupportJob } from './support'
import { SETUP_JOB_LIMITS, isSetupQueueJob, type SetupQueueJob } from '@qolumns/shared'
import { runSetupJob } from './setup-jobs'
import { consumeDataExport, handleDataExportRequest, isDataExportJob, type DataExportJob } from './data-export'
import { REREAD_RETRY_SECONDS, afterFailure, afterNudge, isAssistantJob, isNudgeJob, nudgeDelay, rereadDelay, runAssistantJob, runNudgeJob, type AssistantNudgeJob, type AssistantRereadJob } from './assistant-jobs'

export interface Env {
  // Queue binding (production only — see wrangler.toml). T-197: it also carries the support inbox's jobs.
  QUOTE_JOBS?: Queue<QuoteJobMessage | SupportJob | AssistantRereadJob | AssistantNudgeJob | SetupQueueJob | DataExportJob>

  // Shared secret the web app sends as a Bearer token to /process, /trigger, /stats
  CLOUDFLARE_WORKER_TOKEN?: string

  // R2 bucket for assets
  ASSETS?: R2Bucket

  // Environment variables
  ENVIRONMENT?: string
  // T-196: the phone's notifications (push.ts). Both optional.
  EXPO_ACCESS_TOKEN?: string
  EXPO_PUSH_BASE_URL?: string
  SUPABASE_URL?: string
  SUPABASE_SERVICE_KEY?: string
  UPSTASH_REDIS_URL?: string
  UPSTASH_REDIS_TOKEN?: string
  GEMINI_API_KEY?: string
  /** T-229: local checks only (ignored in production): a stand-in for the Live API that phone calls open instead */
  GEMINI_LIVE_URL?: string
  /** T-220: the tests' own model key (never set in production, and ignored there) */
  GEMINI_API_KEY_TEST?: string
  // T-135: Claude adapter (needed when a task is routed to anthropic:*).
  // T-203: also the overflow provider's key. Without it overflow is off; busy retries still work.
  ANTHROPIC_API_KEY?: string
  // T-203: per-task overflow override: "none", "model" or "provider:model" (defaults in ai-models.json)
  AI_OVERFLOW_EXTRACTION_PASS?: string
  AI_OVERFLOW_ADJUDICATION?: string
  AI_OVERFLOW_WORDING?: string
  AI_OVERFLOW_IDENTIFICATION?: string
  // T-135: per-task model overrides, e.g. AI_MODEL_ADJUDICATION="anthropic:<model-id>"
  AI_MODEL_EXTRACTION_PASS?: string
  AI_MODEL_ADJUDICATION?: string
  AI_MODEL_WORDING?: string
  AI_MODEL_IDENTIFICATION?: string
  AI_MODEL_SERVICE_MATCH?: string
  // T-197: the support inbox's two tasks (support.ts). They read and sort; they price nothing.
  AI_MODEL_SUPPORT_SORT?: string
  AI_MODEL_FEATURE_MATCH?: string
  AI_MODEL_SUPPORT_REPLY?: string
  // Per-task Gemini 3 thinking level override: low | medium | high | default
  AI_THINKING_EXTRACTION_PASS?: string
  AI_THINKING_ADJUDICATION?: string
  AI_THINKING_WORDING?: string

  // Measurement Engine (T-117): ensemble pass count for AI-measured quantities
  MEASUREMENT_PASSES?: string
  /** T-224: "on" brings the senior review of a measurement back (default: off, apps/worker/src/ai/measurement.ts) */
  SENIOR_REVIEW?: string
  // Measurement Engine (T-119): adjudication routing
  ADJUDICATION_MODEL?: string
  ADJUDICATION_VALUE_THRESHOLD?: string
  /** Senior review wall-time cap, ms (default 30000; 0 = no cap) */
  ADJUDICATION_TIMEOUT_MS?: string
  /** T-139 label-read wall-time cap, ms (default 25000; 0 = no cap) */
  IDENTIFICATION_TIMEOUT_MS?: string
  /** T-172 wall-time caps, ms (defaults in ai/timeouts.ts; 0 = no cap) */
  AI_TIMEOUT_WORDING_MS?: string
  AI_TIMEOUT_ADDONS_MS?: string
  AI_TIMEOUT_CHECKER_MS?: string
  MEASUREMENT_COV_THRESHOLD?: string

  // Email (Postmark)
  POSTMARK_API_TOKEN?: string
  POSTMARK_FROM_EMAIL?: string
  APP_URL?: string
  /** T-189: the owner's alert address (ops-alert.ts). Not set: alerts are off. */
  ALERT_EMAIL?: string
  /** T-225 (D6): where the owner's alerts are also posted, a chat tool's incoming webhook (a secret: the address is the key). Not set: that channel is off. */
  OPS_ALERT_WEBHOOK_URL?: string
  /** T-225 (E3): the error tracker's address (guard.ts; a public key only). Not set: no error reports. */
  SENTRY_DSN?: string

  // T-179, local checks only (ignored unless ENVIRONMENT=development): a stand-in
  // for the model that reads a customer's note for other services
  SECTION_AI_BASE_URL?: string
  /** T-183, local checks only: 'off' = ask no model (ai/client.ts) */
  AI_STAND_IN?: string
  /** T-222, local checks only (ignored unless ENVIRONMENT=development): a stand-in for the model the setup jobs ask, and shorter time limits for their calls (setup-jobs.ts) */
  SETUP_AI_BASE_URL?: string
  SETUP_CALL_TIMEOUTS_MS?: string
  /** T-222: replaces every AI request's hard time limit for this deployment, in ms (ai/timeouts.ts); not set = the limits there */
  AI_TIMEOUT_HARD_MS?: string
  /** T-203, local checks only (ignored unless ENVIRONMENT=development): provider stand-ins and shorter busy waits (ai/client.ts) */
  AI_GEMINI_BASE_URL?: string
  AI_ANTHROPIC_BASE_URL?: string
  AI_BUSY_WAITS_MS?: string

  // Rate limit configuration (optional overrides)
  RATE_LIMIT_GLOBAL?: string
  RATE_LIMIT_TENANT?: string

  // R2 S3-compatible API (for dev mode fallback)
  R2_ACCOUNT_ID?: string
  R2_ACCESS_KEY_ID?: string
  R2_SECRET_ACCESS_KEY?: string
  R2_BUCKET_NAME?: string
}

// Queue message type
export interface QuoteJobMessage {
  quoteId: string
  quoteRequestId: string
  tenantId: string
  timestamp: number
  /** Plain text token for quote view URL (needed for email links) */
  quoteToken?: string
}

// The retry numbers are in queue-consumer.ts: MAX_RETRIES real tries, plus MAX_BUSY_REQUEUES
// puts-back for a busy model (T-203). Their sum, MAX_DELIVERY_RETRIES, must not exceed
// `max_retries` in wrangler.toml, or the queue dead-letters the message before we mark it failed.

// Base delay for exponential backoff (seconds)
const BASE_DELAY_SECONDS = 30

/**
 * Calculate exponential backoff delay
 */
function getBackoffDelay(retryCount: number): number {
  // Exponential backoff: 30s, 60s, 120s
  return BASE_DELAY_SECONDS * Math.pow(2, retryCount)
}

/**
 * T-189: tell the owner the worker itself went wrong (not a quote that could not be priced:
 * failed-quote.ts reports that). Only where it happened and the error's name are sent.
 */
async function workerError(env: Env, where: string, error: unknown, ctx?: ExecutionContext): Promise<void> {
  // T-225 (E3): the error tracker is told beside the alert (guard.ts): after the answer where there is a `ctx`, 3 s at most where there is not
  const reported = reportFault(env, ctx, where, error)
  await sendOpsAlert(getSupabaseClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY), env, {
    kind: 'worker_error',
    details: { Where: where, Error: typeof error === 'string' ? error : errorNameOf(error) },
  })
  await reported
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

/**
 * Process a single quote job using the quote processor
 */
async function processQuoteJob(
  job: QuoteJobMessage,
  supabase: ReturnType<typeof getSupabaseClient>,
  env: Env,
  queueWaitMs?: number,
  busyBefore?: BusyState
): Promise<{ success: boolean; error?: string }> {
  const { quoteId, quoteRequestId, quoteToken } = job

  // Update status to 'generating'
  await updateQuoteStatus(supabase!, quoteId, 'generating')

  // Process the quote using the full pipeline
  const result = await processQuote(quoteId, quoteRequestId, supabase!, env, quoteToken, { queueWaitMs, busyBefore })

  return {
    success: result.success,
    error: result.error,
  }
}

const worker = {
  // HTTP handler (for health checks and manual triggers)
  async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const url = new URL(request.url)

    // T-229: a phone call's sound, from Twilio (Media Streams). Its ticket is checked by the web app.
    if (url.pathname === '/phone/stream') return handlePhoneStream(request, env, ctx)

    // Health check endpoint
    if (url.pathname === '/health') {
      const rateLimiter = createRateLimiter(env.UPSTASH_REDIS_URL, env.UPSTASH_REDIS_TOKEN)
      // T-225 (E4): it also LOOKS (health.ts): the database, the queue, the file store and the 5-minute check.
      // Names and states only, one look kept for 30 s, no AI model asked. 503 when a check fails.
      const health = await healthNow(env, () => (env.SUPABASE_URL && env.SUPABASE_SERVICE_KEY ? getSupabaseClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY) : null))

      return new Response(
        JSON.stringify({
          // ok, status ('ok' | 'failing'), checks, failed, scheduledLastRunAt, checkedAt
          ...health,
          env: env.ENVIRONMENT || 'unknown',
          hasRedis: !!rateLimiter,
          hasSupabase: !!(env.SUPABASE_URL && env.SUPABASE_SERVICE_KEY),
          hasGemini: !!env.GEMINI_API_KEY,
          // T-220: which model key a local worker asks with ('test' = the tests' own; the full checks need that)
          aiKey: geminiKey(env).which,
          // T-183: 'stand-in' when a local worker was started to ask no model (the quick checks read this)
          ai: aiStandInOn(env) ? 'stand-in' : 'model',
        }),
        {
          status: health.ok ? 200 : 503,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        }
      )
    }

    // Everything below drives jobs or exposes stats — token required
    const denied = authorizeJobRequest(request, env)
    if (denied) return denied

    // Rate limit stats endpoint (for monitoring)
    if (url.pathname === '/stats' && request.method === 'GET') {
      const rateLimiter = createRateLimiter(env.UPSTASH_REDIS_URL, env.UPSTASH_REDIS_TOKEN)
      if (!rateLimiter) {
        return new Response(JSON.stringify({ error: 'Redis not configured' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        })
      }

      const tenantId = url.searchParams.get('tenantId')
      const stats = await rateLimiter.getStats(tenantId || undefined)

      return new Response(JSON.stringify(stats), {
        headers: { 'Content-Type': 'application/json' },
      })
    }

    // T-197: the support inbox's jobs (sorting a problem report, titling a feature request). The web
    // app has already saved the report; this only asks for it to be sorted, and answers at once:
    //   mode "queue"  the job goes on the queue, like a quote in production
    //   otherwise     it runs after the answer is sent (local development, where quotes run directly)
    // A job is tried once. If it cannot even be started the report is still there, unsorted.
    if (url.pathname === '/support/job' && request.method === 'POST') {
      const body = (await request.json().catch(() => null)) as (SupportJob & { mode?: string }) | null
      if (!isSupportJob(body)) return jsonResponse({ error: 'Invalid request body' }, 400)
      const job: SupportJob = body.kind === 'support_sort' ? { kind: body.kind, id: body.id, ...(body.help && { help: body.help }) } : { kind: body.kind, id: body.id }
      if (body.mode === 'queue' && env.QUOTE_JOBS) {
        try {
          await env.QUOTE_JOBS.send(job)
          return jsonResponse({ success: true, queued: true }, 202)
        } catch (error) {
          console.error(`[Worker] Support job could not be queued (${errorNameOf(error)}); running it directly`)
        }
      }
      const supabase = getSupabaseClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY)
      if (!supabase) return jsonResponse({ error: 'Supabase not configured' }, 503)
      const work = runSupportJob(supabase, env, job)
      if (body.mode === 'wait' || !ctx) return jsonResponse({ success: true, outcome: await work }, 200)
      ctx.waitUntil(work)
      return jsonResponse({ success: true, queued: false }, 202)
    }

    // T-219: the one reminder about something the assistant passed on. The web app asks for a job that comes
    // back after `delaySeconds` (four working hours, in the business's own hours):
    //   mode "queue"  it waits on the queue (twelve hours at most at a time), then asks the web app
    //   otherwise     the web app is asked now, and the answer says what it said (local development)
    if (url.pathname === '/assistant/nudge' && request.method === 'POST') {
      const body = (await request.json().catch(() => null)) as { tenantId?: unknown; callId?: unknown; delaySeconds?: unknown; mode?: string } | null
      const job = { kind: 'assistant_nudge', tenantId: body?.tenantId, callId: body?.callId }
      if (!isNudgeJob(job)) return jsonResponse({ error: 'Invalid job' }, 400)
      if (body?.mode === 'queue' && env.QUOTE_JOBS) {
        try {
          await env.QUOTE_JOBS.send(job, { delaySeconds: nudgeDelay(body.delaySeconds) })
          return jsonResponse({ success: true, queued: 1 }, 202)
        } catch (error) {
          console.error(`[Worker] A reminder could not be queued (${errorNameOf(error)})`)
          return jsonResponse({ error: 'Could not queue' }, 503)
        }
      }
      const result = await runNudgeJob(env, job)
      return jsonResponse({ success: result.ok, queued: 0, ...(result.ok && { sent: result.sent, waitSeconds: result.waitSeconds }) }, 200)
    }

    // T-217: the websites the assistant reads again this month, one job a business. The web app's daily job
    // sends the day's list:
    //   mode "queue"  each goes on the queue, spread out (one every few seconds), like a quote in production
    //   otherwise     each is run now, one after another, and the answer says what came of them (local development)
    if (url.pathname === '/assistant/reread' && request.method === 'POST') {
      const body = (await request.json().catch(() => null)) as { jobs?: unknown; mode?: string } | null
      const jobs = (Array.isArray(body?.jobs) ? body.jobs : []).map((job) => ({ kind: 'assistant_reread', ...(job as object) })).filter(isAssistantJob).slice(0, 5000)
      if (jobs.length === 0) return jsonResponse({ success: true, queued: 0 }, 200)
      if (body?.mode === 'queue' && env.QUOTE_JOBS) {
        try {
          // a hundred at a time (the queue's own limit for one send), each with its own wait
          for (let at = 0; at < jobs.length; at += 100) {
            await env.QUOTE_JOBS.sendBatch(jobs.slice(at, at + 100).map((job, i) => ({ body: job, delaySeconds: rereadDelay(at + i) })))
          }
          return jsonResponse({ success: true, queued: jobs.length }, 202)
        } catch (error) {
          console.error(`[Worker] Website re-reads could not be queued (${errorNameOf(error)})`)
          return jsonResponse({ error: 'Could not queue' }, 503)
        }
      }
      const done = { read: 0, changed: 0, told: 0, failed: 0 }
      for (const job of jobs.slice(0, 5)) {
        const result = await runAssistantJob(env, job)
        if (!result.ok) done.failed++
        else {
          if (result.read) done.read++
          if (result.changed) done.changed++
          if (result.told) done.told++
        }
      }
      return jsonResponse({ success: true, queued: 0, ...done }, 200)
    }

    // T-197: which existing feature requests mean the same as these words? The web app waits for this
    // (five seconds at most) before it saves a request; an empty answer means "save it as new".
    if (url.pathname === '/support/match' && request.method === 'POST') {
      const body = (await request.json().catch(() => null)) as { words?: unknown } | null
      const words = typeof body?.words === 'string' ? body.words.trim() : ''
      if (!words) return jsonResponse({ error: 'Missing required field: words' }, 400)
      const supabase = getSupabaseClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY)
      if (!supabase) return jsonResponse({ error: 'Supabase not configured' }, 503)
      return jsonResponse({ success: true, matches: await matchFeatures(supabase, env, words) }, 200)
    }

    // T-222: the AI work of setting a service up (a description compiled into prices, a website or a
    // document read, a draft made or changed). The web app has already written the job's row; this
    // only starts it, and answers at once. The page reads the row's state.
    //   mode "queue"  the job goes on the queue, like a quote in production
    //   otherwise     it runs after the answer is sent (local development, where quotes run directly)
    // A job the queue cannot take is run directly instead: starting it late is worse than starting it here.
    // T-225 (E1): a business's copy of its data. The web app has written the row; this starts the work (data-export.ts).
    if (url.pathname === '/data-export/job' && request.method === 'POST') return handleDataExportRequest(request, env, ctx)

    if (url.pathname === '/setup/job' && request.method === 'POST') {
      const body = (await request.json().catch(() => null)) as (Partial<SetupQueueJob> & { mode?: string }) | null
      const job = { kind: 'setup_job', jobId: body?.jobId, tenantId: body?.tenantId }
      if (!isSetupQueueJob(job)) return jsonResponse({ error: 'Invalid request body' }, 400)
      if (body?.mode === 'queue' && env.QUOTE_JOBS) {
        try {
          await env.QUOTE_JOBS.send(job)
          return jsonResponse({ success: true, queued: true }, 202)
        } catch (error) {
          console.error(`[Worker] Setup job could not be queued (${errorNameOf(error)}); running it directly`)
        }
      }
      const supabase = getSupabaseClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY)
      if (!supabase) return jsonResponse({ error: 'Supabase not configured' }, 503)
      const work = runSetupJob(supabase, env, job).catch((error) => {
        console.error(`[Worker] Setup job error: ${errorNameOf(error)}`)
        return 'failed' as const
      })
      if (body?.mode === 'wait' || !ctx) return jsonResponse({ success: true, outcome: await work }, 200)
      ctx.waitUntil(work)
      return jsonResponse({ success: true, queued: false }, 202)
    }

    // Enqueue endpoint — the web app's production path (SYNC_QUOTE_PROCESSING=false)
    if (url.pathname === '/trigger' && request.method === 'POST') {
      let body: QuoteJobMessage
      try {
        body = (await request.json()) as QuoteJobMessage
      } catch {
        return jsonResponse({ error: 'Invalid request body' }, 400)
      }

      if (!body.quoteId || !body.quoteRequestId || !body.tenantId) {
        return jsonResponse({ error: 'Missing required fields: quoteId, quoteRequestId, tenantId' }, 400)
      }

      if (!env.QUOTE_JOBS) {
        console.error('[Worker] /trigger called but the QUOTE_JOBS queue is not bound')
        await workerError(env, 'the queue is not bound to the worker', 'configuration', ctx)
        return jsonResponse({ error: 'Queue not configured' }, 503)
      }

      try {
        await env.QUOTE_JOBS.send(body)
      } catch (error) {
        console.error('[Worker] Queue send failed:', error instanceof Error ? error.message : error)
        await workerError(env, 'a request could not be put on the queue', error, ctx)
        return jsonResponse({ error: 'Queue send failed' }, 502)
      }
      return jsonResponse({ success: true, message: 'Job enqueued' }, 200)
    }

    // Reprice after a clarification answer: deterministic (no AI, no photos),
    // so the web app waits for it instead of queueing. 409 = this quote has no
    // reprice snapshot (saved before snapshots existed) — queue it instead.
    // T-179: price another of the business's services as a section of a quote.
    // Deterministic (the rules engine, no AI, no photos) and read-only, so the
    // web app waits for it, as it does for /reprice. It answers with the
    // section, or with the questions that still need an answer.
    // T-204: the price on a service's "Test & Publish" step. The service is sent as the editor
    // holds it; the same pipeline prices it from sample answers (no AI, no photos, read-only).
    if (url.pathname === '/preview' && request.method === 'POST') {
      const supabase = getSupabaseClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY)
      if (!supabase) return jsonResponse({ error: 'Supabase not configured' }, 503)
      const body = (await request.json().catch(() => null)) as PreviewInput | null
      if (!body?.tenantId || !body.service?.name || !body.rules) return jsonResponse({ error: 'Missing required fields: tenantId, service, rules' }, 400)
      const result = await previewPrice(supabase, env, { ...body, fields: Array.isArray(body.fields) ? body.fields : [], answers: Array.isArray(body.answers) ? body.answers : [] })
      if (!result.ok) return jsonResponse({ success: false, reason: result.reason }, result.reason === 'failed' ? 500 : 409)
      return jsonResponse({ success: true, ...result }, 200)
    }

    if (url.pathname === '/section' && request.method === 'POST') {
      const supabase = getSupabaseClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY)
      if (!supabase) return jsonResponse({ error: 'Supabase not configured' }, 503)
      let body: PriceSectionInput
      try {
        body = (await request.json()) as PriceSectionInput
      } catch {
        return jsonResponse({ error: 'Invalid request body' }, 400)
      }
      if (!body.quoteId || !body.serviceId) return jsonResponse({ error: 'Missing required fields: quoteId, serviceId' }, 400)
      const result = await priceSection(supabase, env, {
        quoteId: body.quoteId,
        serviceId: body.serviceId,
        answers: Array.isArray(body.answers) ? body.answers : [],
        knownQuestions: Array.isArray(body.knownQuestions) ? body.knownQuestions : [],
      })
      if (!result.ok) return jsonResponse({ success: false, reason: result.reason }, result.reason === 'failed' ? 500 : 409)
      return jsonResponse({ success: true, ...result }, 200)
    }

    if (url.pathname === '/reprice' && request.method === 'POST') {
      const supabase = getSupabaseClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY)
      if (!supabase) return jsonResponse({ error: 'Supabase not configured' }, 503)
      let body: QuoteJobMessage
      try {
        body = (await request.json()) as QuoteJobMessage
      } catch {
        return jsonResponse({ error: 'Invalid request body' }, 400)
      }
      if (!body.quoteId || !body.quoteRequestId) {
        return jsonResponse({ error: 'Missing required fields: quoteId, quoteRequestId' }, 400)
      }
      try {
        const result = await processQuote(body.quoteId, body.quoteRequestId, supabase, env, body.quoteToken, {
          repriceOnly: true,
        })
        if (result.notRepriceable) return jsonResponse({ success: false, error: result.error }, 409)
        if (!result.success) return jsonResponse({ success: false, error: result.error }, 500)
        return jsonResponse({ success: true, total: result.pricing?.total }, 200)
      } catch (error) {
        console.error('[Worker] Reprice error:', error instanceof Error ? error.message : error)
        await workerError(env, 'pricing a quote again after an answer', error, ctx)
        return jsonResponse({ success: false, error: 'Reprice failed' }, 500)
      }
    }

    // Direct processing endpoint (local dev, and production while SYNC_QUOTE_PROCESSING=true)
    if (url.pathname === '/process' && request.method === 'POST') {
      const supabase = getSupabaseClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY)
      if (!supabase) {
        return new Response(JSON.stringify({ error: 'Supabase not configured' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        })
      }

      // T-178: kept outside the try, so a job that throws is still marked failed (it used to stay "generating")
      let startedQuoteId: string | null = null
      try {
        const body = (await request.json()) as QuoteJobMessage

        if (!body.quoteId || !body.quoteRequestId) {
          return new Response(
            JSON.stringify({ error: 'Missing required fields: quoteId, quoteRequestId' }),
            {
              status: 400,
              headers: { 'Content-Type': 'application/json' },
            }
          )
        }

        console.log(`[Worker] Direct processing: quoteId=${body.quoteId}`)

        // Update status to 'generating'
        await updateQuoteStatus(supabase, body.quoteId, 'generating')
        startedQuoteId = body.quoteId

        // Process the quote directly
        const result = await processQuote(body.quoteId, body.quoteRequestId, supabase, env, body.quoteToken)

        if (result.success) {
          return new Response(
            JSON.stringify({
              success: true,
              pricing: result.pricing,
              message: 'Quote processed successfully',
            }),
            { headers: { 'Content-Type': 'application/json' } }
          )
        } else {
          await markQuoteFailed(supabase, env, body.quoteId, result.error)
          return new Response(
            JSON.stringify({ success: false, error: result.error }),
            {
              status: 500,
              headers: { 'Content-Type': 'application/json' },
            }
          )
        }
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error'
        console.error('[Worker] Process error:', errorMessage)
        if (startedQuoteId) await markQuoteFailed(supabase, env, startedQuoteId, errorMessage)
        return new Response(JSON.stringify({ error: errorMessage }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        })
      }
    }

    return new Response(`${PRODUCT_NAME} worker`, { status: 200 })
  },

  // Queue consumer handler
  async queue(batch: MessageBatch<QuoteJobMessage | SupportJob | AssistantRereadJob | AssistantNudgeJob | SetupQueueJob>, env: Env): Promise<void> {
    // Initialize services
    const rateLimiter: RateLimiter | null = createRateLimiter(
      env.UPSTASH_REDIS_URL,
      env.UPSTASH_REDIS_TOKEN,
      {
        globalLimit: env.RATE_LIMIT_GLOBAL ? parseInt(env.RATE_LIMIT_GLOBAL, 10) : 100,
        tenantLimit: env.RATE_LIMIT_TENANT ? parseInt(env.RATE_LIMIT_TENANT, 10) : 10,
      }
    )

    const supabase = getSupabaseClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY)

    // T-225 (D4): a batch from the dead-letter queue is a job the queue has given up. It is never run
    // again: its quote is marked failed for the business and the owner is told (dead-letters.ts).
    if (isDeadLetterQueue(batch.queue)) {
      await handleDeadLetters(batch, env, supabase)
      return
    }

    if (!supabase) {
      console.error('[Worker] Supabase not configured, retrying all messages')
      await workerError(env, 'the worker has no database settings', 'configuration')
      batch.retryAll()
      return
    }

    for (const message of batch.messages) {
      // T-217: reading one business's website again. The web app does the reading; a job that fails is put back
      // for later a few times, and one whose site is no longer there is finished. No part in the quote rules below.
      // T-219: a reminder about something the assistant passed on: it asks the web app, and waits again if it came back early
      // T-222: a setup job runs once, whatever happens: its row is claimed by the first delivery and
      // finished as done or failed by that run (setup-jobs.ts). Only a run that could not even be
      // started (the consumer itself threw before the claim) is given back, a few times.
      // T-225 (E1): a copy of a business's data is made once (its row is claimed by the first delivery): data-export.ts
      if (isDataExportJob(message.body)) {
        await consumeDataExport(supabase, env, message as unknown as Message<DataExportJob>)
        continue
      }
      if (isSetupQueueJob(message.body)) {
        try {
          await runSetupJob(supabase, env, message.body)
          message.ack()
        } catch (error) {
          console.error(`[Worker] Setup job error: ${errorNameOf(error)}`)
          await reportFault(env, undefined, 'a setup job from the queue', error) // T-225 (E3): 3 s at most, after the job
          if (message.attempts < SETUP_JOB_LIMITS.deliveries) message.retry({ delaySeconds: 5 })
          else message.ack()
        }
        continue
      }
      if (isNudgeJob(message.body)) {
        const next = afterNudge(await runNudgeJob(env, message.body), message.attempts)
        if (next.then === 'done') message.ack()
        else message.retry({ delaySeconds: next.seconds })
        continue
      }
      if (isAssistantJob(message.body)) {
        const result = await runAssistantJob(env, message.body)
        if (result.ok || afterFailure(result.status, message.attempts) === 'done') message.ack()
        else message.retry({ delaySeconds: REREAD_RETRY_SECONDS })
        continue
      }
      // T-197: a support job (sorting a report, titling a request) is tried once and then acknowledged,
      // whatever happened: a report that could not be sorted stays in the inbox, unsorted, and is never
      // put back on the queue. It has no part in the quote rules below.
      if (isSupportJob(message.body)) {
        try {
          await runSupportJob(supabase, env, message.body)
        } catch (error) {
          console.error(`[Worker] Support job error: ${errorNameOf(error)}`)
          await reportFault(env, undefined, 'a support job from the queue', error) // T-225 (E3)
        }
        message.ack()
        continue
      }
      try {
        // T-178: the rules for one job (limiter fails open, retries, failure) are in queue-consumer.ts
        await handleQuoteJob<QuoteJobMessage>(message as Message<QuoteJobMessage>, {
          limiter: rateLimiter,
          process: (job, queueWaitMs, busyBefore) => processQuoteJob(job, supabase, env, queueWaitMs, busyBefore),
          // T-203: the count of busy requeues lives on the quote between deliveries
          busy: {
            read: (job) => readBusyState(supabase, job.quoteId),
            save: (job, state) => saveBusyState(supabase, job.quoteId, state),
          },
          markFailed: async (job, error) => {
            await markQuoteFailed(supabase, env, job.quoteId, error)
          },
          maxRetries: MAX_RETRIES,
          backoffSeconds: getBackoffDelay,
        })
      } catch (error) {
        // handleQuoteJob deals with a job's own failure; this is the consumer itself going wrong
        console.error(`[Worker] Queue consumer error: ${errorNameOf(error)}`)
        await workerError(env, 'taking a request off the queue', error)
        message.retry()
      }
    }
  },

  // T-189: the queue check, on a timer (wrangler.toml, [triggers]). It emails the owner when
  // requests have been waiting too long. It prices nothing and changes no quote.
  async scheduled(_event: ScheduledEvent, env: Env): Promise<void> {
    const supabase = getSupabaseClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY)
    if (!supabase) return
    try {
      const result = await checkQueue(supabase, env)
      if (result.waiting > 0) console.log(`[Alert] Queue check: ${result.waiting} waiting, ${result.stuck} since the last check (${result.alert})`)
    } catch (error) {
      console.error(`[Worker] Queue check error: ${errorNameOf(error)}`)
      await workerError(env, 'the check of waiting requests', error)
    }
    // T-203: the same check also counts the last five minutes' busy answers and overflow calls, and
    // emails the owner (counts only, at most once an hour) when there were many. It never throws.
    const busy = await checkBusy(supabase, env)
    if (busy.count.quotes > 0) console.log(`[Alert] Busy check: ${busy.count.busyRetries} busy retries, ${busy.count.overflowCalls} overflow calls, ${busy.count.requeued} put back (${busy.alert})`)
    // T-197: the owner's daily support summary (at most one a day, and only when something is new).
    // It never throws; it is after the queue check so that it can never hold that up.
    await supportDaily(supabase, env)
    // T-198: the Help assistant's questions are kept 90 days (once a day; it never throws)
    await helpCleanup(supabase)
    // T-228: the businesses' Google calendars (busy times, bookings written, events changed in Google). Never throws.
    const google = await refreshGoogleCalendars(env)
    if (!google.ok) console.warn(`[Calendar] Google refresh not done (${google.status})`)
  },
}

// T-225 (E3, D2): every invocation is wrapped once (guard.ts): an error nothing caught is reported
// to the error tracker and thrown on as before, and an email that fails for good raises an alert.
export default guarded(worker, (env) => (env.SUPABASE_URL && env.SUPABASE_SERVICE_KEY ? getSupabaseClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY) : null))
