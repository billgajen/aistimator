/**
 * T-222: the AI work of setting a service up, as a job.
 *
 * The web app writes a row in `setup_jobs` and hands its id to this worker (the queue in
 * production, directly in local development). Here the work is done and the row is finished:
 * `done` with the result, or `failed` with a code and a plain sentence. Never anything else: a job
 * that cannot be finished is failed in so many words, so the page that waits for it always gets an
 * answer and never a half-made result.
 *
 * The rules, each of them the ticket's:
 *   - A job runs ONCE. The row is claimed by a write that only succeeds while it is still
 *     "queued"; a second delivery of the same message finds it claimed and does nothing.
 *   - Every AI call has a time limit and is really stopped at it. A call that fails or is stopped
 *     gets ONE retry, at the model's fastest thinking setting. A second failure fails the job.
 *   - A long input is split and each part is its own call; the parts are joined in code
 *     (packages/shared/src/setup). If any part fails, the job fails: a price list with a section
 *     missing is worse than no price list.
 *   - Nothing is invented when the model fails. There is no fallback draft.
 *   - A website and a document are READ by the web app (`/api/internal/setup/read`: its address
 *     guard and its PDF reader are the one implementation of each, and neither asks a model). Every
 *     model call is made here.
 *
 * Only ids, kinds, counts and times are logged: never a business's words, a page's text or a
 * model's answer.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  DOCUMENT_PRICING_SYSTEM_PROMPT,
  DOCUMENT_SERVICES_SYSTEM_PROMPT,
  COMPILE_SYSTEM_PROMPT,
  REFINE_SYSTEM_PROMPT,
  SERVICE_DRAFT_SYSTEM_PROMPT,
  SETUP_INPUT_LIMITS,
  SETUP_JOB_LIMITS,
  SETUP_JOB_MESSAGES,
  SITE_SERVICES_SYSTEM_PROMPT,
  compileUserPrompt,
  documentPricingPrompt,
  documentServicesPrompt,
  fastestThinkingLevel,
  finishCompile,
  finishDocumentPricing,
  finishRefine,
  finishServiceDraft,
  finishServices,
  groupPages,
  isSetupJobKind,
  mergePricing,
  mergeServices,
  refinePrompt,
  regionPromptBlock,
  serviceDraftPrompt,
  siteServicesPrompt,
  splitPriceList,
  type PageText,
  type SetupJobErrorCode,
  type SetupJobInputs,
  type SetupJobKind,
  type SetupJobResults,
  type SetupJobStats,
  type SetupQueueJob,
} from '@qolumns/shared'
import { resolveCountryContext } from '@qolumns/shared/src/countries'
import type { AiClient, AiEnv, ImageInput } from './ai/client'
import { routeFor, thinkingFor } from './ai/client'
import { createAiClient } from './ai/factory'
import { GeminiClient } from './ai/gemini'
import { isAiBusyError } from './ai/busy'
import { isAiCallAborted } from './ai/timeouts'

export interface SetupJobEnv extends AiEnv {
  APP_URL?: string
  CLOUDFLARE_WORKER_TOKEN?: string
  /**
   * Local checks only (ignored unless ENVIRONMENT is "development"): a stand-in for the model the
   * setup jobs ask, so a check can answer, hang or fail on purpose (verify-t222). It is asked
   * even when AI_STAND_IN is "off": the quick checks run every job against it.
   */
  SETUP_AI_BASE_URL?: string
  /** Local checks only: shorter time limits for a job's calls, "first,retry" in ms ("3000,2000") */
  SETUP_CALL_TIMEOUTS_MS?: string
}

/** A job that ends in a plain sentence for the business */
export class SetupJobFailure extends Error {
  constructor(
    readonly code: SetupJobErrorCode,
    /** A sentence of our own for this failure; the code's standard sentence when absent */
    readonly plain?: string
  ) {
    super(`setup job failed: ${code}`)
    this.name = 'SetupJobFailure'
  }
}

const errorName = (error: unknown) => (error instanceof Error ? error.name : 'unknown error')
const isDevelopment = (env: SetupJobEnv) => env.ENVIRONMENT === 'development'

/** The two time limits of a job's calls: the first try and the retry */
export function setupCallTimeouts(env: SetupJobEnv): { first: number; retry: number } {
  if (isDevelopment(env) && env.SETUP_CALL_TIMEOUTS_MS) {
    const [first, retry] = env.SETUP_CALL_TIMEOUTS_MS.split(',').map((part) => Number(part.trim()))
    if (Number.isFinite(first) && first! > 0) return { first: first!, retry: Number.isFinite(retry) && retry! > 0 ? retry! : first! }
  }
  return { first: SETUP_JOB_LIMITS.callTimeoutMs, retry: SETUP_JOB_LIMITS.retryTimeoutMs }
}

/**
 * The client a setup job asks: the registry's `compile` model, at the registry's thinking level,
 * or (for the one retry) at the fastest level that model accepts. Null when no model can be asked.
 */
export function setupAiClient(env: SetupJobEnv, speed: 'registry' | 'fastest', maxTokens: number): AiClient | null {
  const route = routeFor('compile', env)
  const fastest = fastestThinkingLevel(route.model)
  const withSpeed: SetupJobEnv = speed === 'fastest' && fastest ? { ...env, AI_THINKING_COMPILE: fastest } as SetupJobEnv : env
  if (isDevelopment(env) && env.SETUP_AI_BASE_URL) {
    return new GeminiClient({ apiKey: 'local-stand-in', model: route.model, maxTokens, thinkingLevel: thinkingFor('compile', route.model, withSpeed), baseUrl: env.SETUP_AI_BASE_URL })
  }
  return createAiClient('compile', withSpeed, undefined, { maxTokens })
}

interface Call {
  system: string
  prompt: string
  /** A file sent with the words (a scanned document, a picture of a price list) */
  files?: ImageInput[]
  maxTokens: number
}

export interface SetupRun {
  env: SetupJobEnv
  stats: SetupJobStats
  /** For tests: the clients, and the web app's reader */
  client?: (speed: 'registry' | 'fastest', maxTokens: number) => AiClient | null
  fetchImpl?: typeof fetch
}

/**
 * One AI call of a job, and what is made of its answer. A call that is stopped at its limit, that
 * fails, or whose answer cannot be used gets one retry at the fastest setting. After that the job
 * fails: `timeout` when the last try was stopped at its limit, `busy` when the provider was busy
 * to the end, `ai_failed` otherwise.
 *
 * A try's limit is for the try AS A WHOLE. The client under it waits and asks again when the
 * provider is busy (ai/busy.ts), and each of those requests has the limit too; without one deadline
 * over all of it a "75 second" try was seen to take 98 (a busy answer, a wait, then a request that
 * hung). So each try also carries a signal that fires at its limit and stops whatever it is doing.
 */
export async function askOnce<T>(run: SetupRun, call: Call, finish: (text: string) => T): Promise<T> {
  const limits = setupCallTimeouts(run.env)
  const clientFor = run.client ?? ((speed, maxTokens) => setupAiClient(run.env, speed, maxTokens))
  run.stats.largestInputChars = Math.max(run.stats.largestInputChars, call.files?.length ? 0 : call.prompt.length)
  let last: 'timeout' | 'busy' | 'ai_failed' = 'ai_failed'
  for (const attempt of [0, 1] as const) {
    const client = clientFor(attempt === 0 ? 'registry' : 'fastest', call.maxTokens)
    if (!client) throw new SetupJobFailure('ai_not_configured')
    const startedAt = Date.now()
    run.stats.calls += 1
    if (attempt === 1) run.stats.retries += 1
    const limitMs = attempt === 0 ? limits.first : limits.retry
    // the deadline of the whole try: it stops a request in flight and a wait for a busy provider alike
    const deadline = new AbortController()
    let pastDeadline = false
    const timer = setTimeout(() => {
      pastDeadline = true
      deadline.abort()
    }, limitMs)
    try {
      const options = { timeoutMs: limitMs, maxOutputTokens: call.maxTokens, signal: deadline.signal }
      const text = call.files?.length ? await client.generateWithImages(call.prompt, call.files, call.system, options) : await client.generateText(call.prompt, call.system, options)
      run.stats.slowestCallMs = Math.max(run.stats.slowestCallMs, Date.now() - startedAt)
      return finish(text)
    } catch (error) {
      run.stats.slowestCallMs = Math.max(run.stats.slowestCallMs, Date.now() - startedAt)
      last = pastDeadline || isAiCallAborted(error) ? 'timeout' : isAiBusyError(error) ? 'busy' : 'ai_failed'
      // the try, why, and how long: nothing of the request or the answer
      console.warn(`[Setup] an AI call ${last === 'timeout' ? 'was stopped at its time limit' : last === 'busy' ? 'found the provider busy to the end' : `failed (${errorName(error)})`} after ${Date.now() - startedAt} ms; ${attempt === 0 ? 'one retry at the fastest setting' : 'the job fails'}`)
    } finally {
      clearTimeout(timer)
    }
  }
  throw new SetupJobFailure(last)
}

/** Run `work` for each item, `atOnce` at a time, in order. The first failure fails them all. */
export async function inParts<I, O>(items: readonly I[], atOnce: number, work: (item: I, index: number) => Promise<O>): Promise<O[]> {
  const out = new Array<O>(items.length)
  let next = 0
  const runner = async () => {
    while (next < items.length) {
      const index = next++
      out[index] = await work(items[index]!, index)
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(atOnce, items.length)) }, runner))
  return out
}

// ───────────────────────────── what the web app reads for a job ─────────────────────────────

type ReadAnswer =
  | { pages: PageText[] }
  /** a document with no text of its own: where its bytes can be fetched for the next few minutes */
  | { file: { url: string; mimeType: string } }

/** Ask the web app to read a website or a document (no model is asked there). A plain failure when it cannot. */
async function readSource(run: SetupRun, tenantId: string, body: { what: 'site'; url: string } | { what: 'document'; assetId: string }): Promise<ReadAnswer> {
  const base = (run.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '')
  const fetchImpl = run.fetchImpl ?? fetch
  let response: Response
  try {
    response = await fetchImpl(`${base}/api/internal/setup/read`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(run.env.CLOUDFLARE_WORKER_TOKEN && { Authorization: `Bearer ${run.env.CLOUDFLARE_WORKER_TOKEN}` }) },
      body: JSON.stringify({ tenantId, ...body }),
      signal: AbortSignal.timeout(50_000),
    })
  } catch (error) {
    console.warn(`[Setup] the web app did not answer a read (${errorName(error)})`)
    throw new SetupJobFailure('unreadable')
  }
  const answer = (await response.json().catch(() => null)) as (Partial<{ pages: PageText[]; file: { url: string; mimeType: string }; error: { code?: string; message?: string } }>) | null
  if (!response.ok || !answer) {
    // the web app's own sentence for a site it could not read ("That address is not a public website"): ours, plain, safe to show
    const plain = typeof answer?.error?.message === 'string' && response.status < 500 ? answer.error.message.slice(0, 300) : undefined
    throw new SetupJobFailure(answer?.error?.code === 'nothing_found' ? 'nothing_found' : 'unreadable', plain)
  }
  if (answer.file?.url) return { file: answer.file }
  return { pages: (answer.pages ?? []).filter((p) => p && typeof p.text === 'string' && typeof p.url === 'string') }
}

/** The bytes of a document with no text of its own, for the model to read whole */
async function fileFor(run: SetupRun, file: { url: string; mimeType: string }): Promise<ImageInput> {
  const fetchImpl = run.fetchImpl ?? fetch
  try {
    const response = await fetchImpl(file.url, { signal: AbortSignal.timeout(30_000) })
    if (!response.ok) throw new Error(`status ${response.status}`)
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength > SETUP_INPUT_LIMITS.documentScanBytes) throw new SetupJobFailure('unreadable', 'That file is too large to read as a picture. Upload a smaller one, or one with text in it.')
    let binary = ''
    for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
    return { mimeType: file.mimeType, base64: btoa(binary) }
  } catch (error) {
    if (error instanceof SetupJobFailure) throw error
    console.warn(`[Setup] a document's file could not be fetched (${errorName(error)})`)
    throw new SetupJobFailure('unreadable')
  }
}

// ───────────────────────────── the kinds of job ─────────────────────────────

async function regionBlockFor(supabase: SupabaseClient, tenantId: string, currency?: string): Promise<string> {
  const { data } = await supabase.from('tenants').select('region, country, currency, unit_system, tax_label').eq('id', tenantId).maybeSingle()
  const row = (data ?? {}) as { region?: string | null; country?: string | null; currency?: string | null; unit_system?: string | null; tax_label?: string | null }
  return regionPromptBlock(resolveCountryContext({ ...row, currency: currency || row.currency }))
}

type Runner<K extends SetupJobKind> = (run: SetupRun, supabase: SupabaseClient, tenantId: string, input: SetupJobInputs[K]) => Promise<SetupJobResults[K]>

const compile: Runner<'compile'> = async (run, supabase, tenantId, input) => {
  if (!input?.description?.trim()) throw new SetupJobFailure('invalid')
  const region = await regionBlockFor(supabase, tenantId, input.currency)
  const sections = splitPriceList(input.description)
  run.stats.parts = sections.length
  const texts = await inParts(sections, SETUP_JOB_LIMITS.partsAtOnce, (section, index) =>
    // thinking tokens count against the budget: 16384 leaves room for a long section
    askOnce(run, { system: COMPILE_SYSTEM_PROMPT, prompt: compileUserPrompt({ ...input, description: section.text }, region, { index, of: sections.length }), maxTokens: 16384 }, (text) => {
      // an answer that cannot be read as a configuration is a failed call: it is retried, never joined in
      finishCompile(text, input)
      return text
    })
  )
  return finishCompile(texts, input)
}

const siteServices: Runner<'site_services'> = async (run, supabase, tenantId, input) => {
  const typed = input?.text?.trim()
  let pages: PageText[]
  if (typed) pages = [{ url: 'business description', text: typed }]
  else if (input?.url?.trim()) {
    const read = await readSource(run, tenantId, { what: 'site', url: input.url.trim() })
    pages = 'pages' in read ? read.pages : []
  } else throw new SetupJobFailure('invalid')
  const region = await regionBlockFor(supabase, tenantId)
  const { groups } = groupPages(pages, { pageChars: typed ? SETUP_INPUT_LIMITS.descriptionChars : SETUP_INPUT_LIMITS.sitePageChars, groupChars: SETUP_INPUT_LIMITS.siteGroupChars, maxGroups: SETUP_INPUT_LIMITS.siteGroups })
  if (groups.length === 0) throw new SetupJobFailure('nothing_found')
  run.stats.parts = groups.length
  const found = await inParts(groups, SETUP_JOB_LIMITS.partsAtOnce, (group, index) =>
    askOnce(run, { system: SITE_SERVICES_SYSTEM_PROMPT, prompt: siteServicesPrompt(region, group, { index, of: groups.length }), maxTokens: 8192 }, finishServices)
  )
  const services = mergeServices(found)
  if (services.length === 0) throw new SetupJobFailure('nothing_found', typed ? 'No services could be identified. Try adding more detail about what you offer.' : 'No services were found on that site. Try describing your services instead.')
  return { services, pagesRead: groups.flat().map((page) => page.url) }
}

/** A document's pages in groups, or the file itself when it has no text of its own */
async function documentParts(run: SetupRun, tenantId: string, assetId: string): Promise<{ groups: PageText[][] } | { file: ImageInput }> {
  if (!assetId) throw new SetupJobFailure('invalid')
  const read = await readSource(run, tenantId, { what: 'document', assetId })
  if ('file' in read) return { file: await fileFor(run, read.file) }
  const { groups } = groupPages(read.pages, { pageChars: SETUP_INPUT_LIMITS.documentGroupChars, groupChars: SETUP_INPUT_LIMITS.documentGroupChars, maxGroups: SETUP_INPUT_LIMITS.documentGroups, groupPages: SETUP_INPUT_LIMITS.documentGroupPages })
  if (groups.length === 0) throw new SetupJobFailure('nothing_found', 'We found no text in that document. Try a clearer copy, or describe your prices in your own words.')
  return { groups }
}

const pagesText = (group: readonly PageText[]) => group.map((page) => `----- ${page.url} -----\n${page.text}`).join('\n\n')

const documentServices: Runner<'document_services'> = async (run, supabase, tenantId, input) => {
  const parts = await documentParts(run, tenantId, input?.assetId)
  const region = await regionBlockFor(supabase, tenantId)
  let found: ReturnType<typeof finishServices>[]
  if ('file' in parts) {
    found = [await askOnce(run, { system: DOCUMENT_SERVICES_SYSTEM_PROMPT, prompt: documentServicesPrompt(region, ''), files: [parts.file], maxTokens: 16384 }, finishServices)]
  } else {
    run.stats.parts = parts.groups.length
    found = await inParts(parts.groups, SETUP_JOB_LIMITS.partsAtOnce, (group, index) =>
      askOnce(run, { system: DOCUMENT_SERVICES_SYSTEM_PROMPT, prompt: documentServicesPrompt(region, pagesText(group), { index, of: parts.groups.length }), maxTokens: 8192 }, finishServices)
    )
  }
  const services = mergeServices(found)
  if (services.length === 0) throw new SetupJobFailure('nothing_found', 'We found no services in that document. Try describing your services in your own words.')
  return { services }
}

const documentPricing: Runner<'document_pricing'> = async (run, supabase, tenantId, input) => {
  if (!input?.serviceName?.trim()) throw new SetupJobFailure('invalid')
  const parts = await documentParts(run, tenantId, input.assetId)
  const region = await regionBlockFor(supabase, tenantId)
  if ('file' in parts) {
    return { draft: await askOnce(run, { system: DOCUMENT_PRICING_SYSTEM_PROMPT, prompt: documentPricingPrompt(region, input, ''), files: [parts.file], maxTokens: 8192 }, finishDocumentPricing) }
  }
  run.stats.parts = parts.groups.length
  const found = await inParts(parts.groups, SETUP_JOB_LIMITS.partsAtOnce, (group, index) =>
    askOnce(run, { system: DOCUMENT_PRICING_SYSTEM_PROMPT, prompt: documentPricingPrompt(region, input, pagesText(group), { index, of: parts.groups.length }), maxTokens: 8192 }, finishDocumentPricing)
  )
  return { draft: mergePricing(found) }
}

const draft: Runner<'draft'> = async (run, supabase, tenantId, input) => {
  if (!input?.serviceName?.trim() || !input?.description?.trim()) throw new SetupJobFailure('invalid')
  const region = await regionBlockFor(supabase, tenantId)
  return { draft: await askOnce(run, { system: SERVICE_DRAFT_SYSTEM_PROMPT, prompt: serviceDraftPrompt(region, input), maxTokens: 8192 }, finishServiceDraft) }
}

const refine: Runner<'refine'> = async (run, supabase, tenantId, input) => {
  if (!input?.message?.trim() || !input?.currentConfig) throw new SetupJobFailure('invalid')
  const region = await regionBlockFor(supabase, tenantId)
  return askOnce(run, { system: REFINE_SYSTEM_PROMPT, prompt: refinePrompt(region, input), maxTokens: 8192 }, (text) => finishRefine(text, input))
}

const RUNNERS: { [K in SetupJobKind]: Runner<K> } = {
  compile,
  site_services: siteServices,
  document_services: documentServices,
  document_pricing: documentPricing,
  draft,
  refine,
}

// ───────────────────────────── one job, from claim to finish ─────────────────────────────

export type SetupJobOutcome = 'done' | 'failed' | 'skipped'

const newStats = (): SetupJobStats => ({ ms: 0, calls: 0, retries: 0, parts: 1, largestInputChars: 0, slowestCallMs: 0 })

/**
 * Run one setup job. Never throws: whatever happens after the row is claimed, the row is finished
 * (`done` or `failed`), so the page waiting for it gets its answer.
 *   skipped   the row is not there, or was already claimed (a second delivery): nothing is done
 */
export async function runSetupJob(supabase: SupabaseClient, env: SetupJobEnv, job: SetupQueueJob, deps: Pick<SetupRun, 'client' | 'fetchImpl'> = {}): Promise<SetupJobOutcome> {
  const { data: row } = await supabase.from('setup_jobs').select('id, tenant_id, kind, status, input_json, attempts').eq('id', job.jobId).eq('tenant_id', job.tenantId).maybeSingle()
  if (!row || row.status !== 'queued' || !isSetupJobKind(row.kind)) return 'skipped'
  // the claim: only one delivery's write finds the row still queued with this count
  const { data: claimed } = await supabase
    .from('setup_jobs')
    .update({ status: 'working', attempts: (row.attempts ?? 0) + 1, started_at: new Date().toISOString() })
    .eq('id', job.jobId)
    .eq('tenant_id', job.tenantId)
    .eq('status', 'queued')
    .eq('attempts', row.attempts ?? 0)
    .select('id')
  if (!claimed || claimed.length !== 1) return 'skipped'

  const kind = row.kind as SetupJobKind
  const run: SetupRun = { env, stats: newStats(), ...deps }
  const startedAt = Date.now()
  let finish: Record<string, unknown>
  let outcome: SetupJobOutcome
  try {
    const result = await (RUNNERS[kind] as Runner<SetupJobKind>)(run, supabase, job.tenantId, (row.input_json ?? {}) as SetupJobInputs[SetupJobKind])
    outcome = 'done'
    finish = { status: 'done', result_json: result, error_code: null, error_message: null }
  } catch (error) {
    const failure = error instanceof SetupJobFailure ? error : new SetupJobFailure('ai_failed')
    if (!(error instanceof SetupJobFailure)) console.error(`[Setup] job ${job.jobId} (${kind}) failed: ${errorName(error)}`)
    outcome = 'failed'
    finish = { status: 'failed', result_json: null, error_code: failure.code, error_message: failure.plain ?? SETUP_JOB_MESSAGES[failure.code] }
  }
  run.stats.ms = Date.now() - startedAt
  console.log(`[Setup] job ${job.jobId} (${kind}) ${outcome} in ${run.stats.ms} ms: ${run.stats.calls} call${run.stats.calls === 1 ? '' : 's'}, ${run.stats.retries} retried, ${run.stats.parts} part${run.stats.parts === 1 ? '' : 's'}, largest input ${run.stats.largestInputChars} chars, slowest call ${run.stats.slowestCallMs} ms`)
  const { error: writeError } = await supabase.from('setup_jobs').update({ ...finish, stats_json: run.stats, finished_at: new Date().toISOString() }).eq('id', job.jobId).eq('tenant_id', job.tenantId)
  if (writeError) {
    // the row stays "working"; the status route answers it as lost after a few minutes, with "Try again"
    console.error(`[Setup] job ${job.jobId}: its result could not be written (${writeError.code ?? 'no code'})`)
    return 'failed'
  }
  return outcome
}
