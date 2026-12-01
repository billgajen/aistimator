/**
 * T-222 parts A and B, in the worker: the AI work of setup is a job, and every AI call is bounded.
 *
 *   - a request to a model that passes its limit is REALLY stopped (the connection is aborted),
 *     not just no longer waited for;
 *   - a setup job's call that fails or is stopped gets one retry, at the fastest setting, and a
 *     second failure fails the job with a plain sentence;
 *   - a job runs once: a second delivery of the same message does nothing;
 *   - a long input is sent in parts and joined; one part failing fails the job (never a result
 *     with a piece missing).
 *
 * No model is asked: `fetch` and the clients are stand-ins. Nothing here is any business's data.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { AI_TASKS, SETUP_JOB_LIMITS, SETUP_JOB_MESSAGES, resolveThinkingLevel, type SetupQueueJob } from '@qolumns/shared'
import type { AiClient, GenerationOptions } from '../ai/client'
import { GeminiClient } from '../ai/gemini'
import { AI_HARD_TIMEOUT_DEFAULT_MS, AI_HARD_TIMEOUTS_MS, AiCallAbortedError, aiHardTimeoutMs, isAiCallAborted, requestSignal } from '../ai/timeouts'
import { SetupJobFailure, askOnce, inParts, runSetupJob, setupAiClient, setupCallTimeouts, type SetupRun } from '../setup-jobs'

const newRun = (over: Partial<SetupRun> = {}): SetupRun => ({ env: { ENVIRONMENT: 'development' }, stats: { ms: 0, calls: 0, retries: 0, parts: 1, largestInputChars: 0, slowestCallMs: 0 }, ...over })

/** A model that answers from a list, one entry a call: text, an error to throw, or 'hang' (never answers; rejects when stopped) */
function scripted(script: Array<string | Error | 'hang' | 'wait'>, seen: Array<{ speed: string; prompt: string; options?: GenerationOptions; files?: number }> = []) {
  let at = 0
  const client = (speed: 'registry' | 'fastest'): AiClient => {
    const answerTo = (prompt: string, options: GenerationOptions | undefined, files?: number): Promise<string> => {
      seen.push({ speed, prompt, options, files })
      const next = script[Math.min(at++, script.length - 1)]!
      if (next === 'hang') return new Promise((_resolve, reject) => setTimeout(() => reject(new AiCallAbortedError(options?.timeoutMs ?? 0)), 5))
      // waits for ever, as a client waiting on a busy provider would: only the try's own deadline ends it
      if (next === 'wait') return new Promise((_resolve, reject) => options?.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError'))))
      if (next instanceof Error) return Promise.reject(next)
      return Promise.resolve(next)
    }
    return {
      route: { provider: 'gemini', model: 'made-up-model' },
      generateText: (prompt, _system, options) => answerTo(prompt, options),
      generateWithImages: (prompt, images, _system, options) => answerTo(prompt, options, images.length),
      generateWithSchema: () => Promise.reject(new Error('not used')),
      generateWithImagesAndSchema: () => Promise.reject(new Error('not used')),
    }
  }
  return { client: (speed: 'registry' | 'fastest') => client(speed), seen }
}

describe('T-222 item 5: a request to a model that passes its limit is really stopped', () => {
  afterEach(() => vi.unstubAllGlobals())

  /** A provider that never answers; it notices only when the connection is aborted */
  function hangingProvider() {
    const state = { aborted: false, calls: 0, url: '', headers: {} as Record<string, string> }
    vi.stubGlobal(
      'fetch',
      vi.fn((url: unknown, init?: RequestInit) => {
        state.calls++
        state.url = String(url)
        state.headers = Object.fromEntries(new Headers(init?.headers).entries())
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            state.aborted = true
            reject(new DOMException('The operation was aborted.', 'AbortError'))
          })
        })
      })
    )
    return state
  }

  it('the Gemini client aborts the request at its limit and says so by name, with nothing of the request', async () => {
    const provider = hangingProvider()
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const client = new GeminiClient({ apiKey: 'the-key-0123456789', model: 'made-up-model', timeoutMs: 40 })
    const started = Date.now()
    const outcome = await client.generateText('a prompt with a customer’s words in it', 'system').catch((error: unknown) => error)
    expect(outcome).toBeInstanceOf(AiCallAbortedError)
    expect(isAiCallAborted(outcome)).toBe(true)
    expect((outcome as AiCallAbortedError).timeoutMs).toBe(40)
    expect(provider.aborted).toBe(true)
    expect(Date.now() - started).toBeLessThan(2000)
    expect((outcome as Error).message).not.toContain('customer')
    expect(quiet.mock.calls.flat().join(' ')).not.toContain('customer')
    // T-221, still true: the key travels in a header, never in the address
    expect(provider.url).not.toContain('the-key-0123456789')
    expect(provider.headers['x-goog-api-key']).toBe('the-key-0123456789')
    quiet.mockRestore()
  })

  it('one call may carry its own, shorter limit; and every client has a limit even when given none', async () => {
    const provider = hangingProvider()
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const client = new GeminiClient({ apiKey: 'k', model: 'made-up-model' })
    const outcome = await client.generateText('p', undefined, { timeoutMs: 30 }).catch((error: unknown) => error)
    expect((outcome as AiCallAbortedError).timeoutMs).toBe(30)
    expect(provider.aborted).toBe(true)
    expect(AI_HARD_TIMEOUT_DEFAULT_MS).toBeGreaterThan(0)
    quiet.mockRestore()
  })

  it('a caller that cancels its own call is not reported as a timeout', async () => {
    hangingProvider()
    const client = new GeminiClient({ apiKey: 'k', model: 'made-up-model', timeoutMs: 5000 })
    const caller = new AbortController()
    const pending = client.generateText('p', undefined, { signal: caller.signal }).catch((error: unknown) => error)
    caller.abort()
    const outcome = await pending
    expect(isAiCallAborted(outcome)).toBe(false)
    expect((outcome as Error).name).toBe('AbortError')
  })

  it('the signal fires at the limit, or when the caller’s does; and leaves no timer behind', async () => {
    const limit = requestSignal(20)
    expect(limit.signal?.aborted).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(limit.signal?.aborted).toBe(true)
    expect(limit.timedOut()).toBe(true)
    limit.done()

    const caller = new AbortController()
    const both = requestSignal(5000, caller.signal)
    caller.abort()
    expect(both.signal?.aborted).toBe(true)
    expect(both.timedOut()).toBe(false)
    both.done()

    // no limit asked for: the caller's own signal, unchanged
    expect(requestSignal(0, caller.signal).signal).toBe(caller.signal)
    expect(requestSignal(0).signal).toBeUndefined()
  })

  it('every task has a hard limit, below the queue consumer’s own; a deployment can replace them all', () => {
    for (const task of AI_TASKS) {
      const ms = aiHardTimeoutMs(task)
      expect(ms, task).toBeGreaterThan(0)
      expect(ms, task).toBeLessThanOrEqual(180_000)
    }
    expect(aiHardTimeoutMs('extraction_pass')).toBe(AI_HARD_TIMEOUTS_MS.extraction_pass)
    expect(aiHardTimeoutMs('a_task_added_later')).toBe(AI_HARD_TIMEOUT_DEFAULT_MS)
    expect(aiHardTimeoutMs('wording', { AI_TIMEOUT_HARD_MS: '45000' })).toBe(45_000)
    expect(aiHardTimeoutMs('wording', { AI_TIMEOUT_HARD_MS: '0' })).toBe(0)
    expect(aiHardTimeoutMs('wording', { AI_TIMEOUT_HARD_MS: 'soon' })).toBe(AI_HARD_TIMEOUTS_MS.wording)
    // a setup job's own limits are inside the task's ceiling
    expect(SETUP_JOB_LIMITS.callTimeoutMs).toBeLessThanOrEqual(aiHardTimeoutMs('compile'))
  })

  it('the factory gives every client its task’s limit (read as text: the clients are built there)', async () => {
    const { readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const factory = readFileSync(join(__dirname, '../ai/factory.ts'), 'utf8')
    expect(factory.match(/timeoutMs: aiHardTimeoutMs\(task, stringEnv\(env\)\)/g)?.length).toBe(2)
    expect(readFileSync(join(__dirname, '../ai/anthropic.ts'), 'utf8')).toContain('timeout: config.timeoutMs ?? AI_HARD_TIMEOUT_DEFAULT_MS')
  })
})

describe('T-222 item 5: one retry, with a faster setting', () => {
  it('a call stopped at its limit is tried once more at the fastest setting, and that answer is used', async () => {
    const model = scripted(['hang', '{"ok":true}'])
    const run = newRun({ client: model.client })
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const result = await askOnce(run, { system: 's', prompt: 'p', maxTokens: 100 }, (text) => JSON.parse(text) as { ok: boolean })
    expect(result).toEqual({ ok: true })
    expect(model.seen.map((call) => call.speed)).toEqual(['registry', 'fastest'])
    expect(model.seen[0]!.options?.timeoutMs).toBe(SETUP_JOB_LIMITS.callTimeoutMs)
    expect(model.seen[1]!.options?.timeoutMs).toBe(SETUP_JOB_LIMITS.retryTimeoutMs)
    expect(run.stats).toMatchObject({ calls: 2, retries: 1 })
    quiet.mockRestore()
  })

  it('an answer that cannot be used is a failed call too: it is retried, never passed on', async () => {
    const model = scripted(['not json at all', '{"ok":true}'])
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(await askOnce(newRun({ client: model.client }), { system: 's', prompt: 'p', maxTokens: 100 }, (text) => JSON.parse(text) as { ok: boolean })).toEqual({ ok: true })
    quiet.mockRestore()
  })

  it('two failures fail the job: "timeout" when the last was stopped at its limit, otherwise "ai_failed"; never a third try', async () => {
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const hung = scripted(['hang', 'hang'])
    const a = await askOnce(newRun({ client: hung.client }), { system: 's', prompt: 'p', maxTokens: 100 }, (t) => t).catch((e: unknown) => e)
    expect(a).toBeInstanceOf(SetupJobFailure)
    expect((a as SetupJobFailure).code).toBe('timeout')
    expect(hung.seen).toHaveLength(2)
    const broken = scripted([new Error('Gemini API error: 500 something of the provider’s'), new Error('again')])
    const b = await askOnce(newRun({ client: broken.client }), { system: 's', prompt: 'p', maxTokens: 100 }, (t) => t).catch((e: unknown) => e)
    expect((b as SetupJobFailure).code).toBe('ai_failed')
    // the log says how it failed, never what the provider or the request said
    expect(quiet.mock.calls.flat().join(' ')).not.toContain('something of the provider')
    quiet.mockRestore()
  })

  it('a try is bounded AS A WHOLE: waiting on a busy provider is stopped at the try’s limit too, and that is a timeout', async () => {
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const model = scripted(['wait', '{"ok":true}'])
    const run = newRun({ env: { ENVIRONMENT: 'development', SETUP_CALL_TIMEOUTS_MS: '60,40' }, client: model.client })
    const started = Date.now()
    expect(await askOnce(run, { system: 's', prompt: 'p', maxTokens: 100 }, (text) => JSON.parse(text) as { ok: boolean })).toEqual({ ok: true })
    expect(Date.now() - started).toBeLessThan(1500)
    expect(model.seen[0]!.options?.signal?.aborted).toBe(true)
    expect(run.stats).toMatchObject({ calls: 2, retries: 1 })
    const never = await askOnce(newRun({ env: { ENVIRONMENT: 'development', SETUP_CALL_TIMEOUTS_MS: '40,30' }, client: scripted(['wait', 'wait']).client }), { system: 's', prompt: 'p', maxTokens: 100 }, (t) => t).catch((e: unknown) => e)
    expect((never as SetupJobFailure).code).toBe('timeout')
    quiet.mockRestore()
  })

  it('a provider busy to the end of both tries is said as "busy", in its own plain sentence', async () => {
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { AiBusyError } = await import('../ai/busy')
    const outcome = await askOnce(newRun({ client: scripted([new AiBusyError('compile', false), new AiBusyError('compile', false)]).client }), { system: 's', prompt: 'p', maxTokens: 100 }, (t) => t).catch((e: unknown) => e)
    expect((outcome as SetupJobFailure).code).toBe('busy')
    expect(SETUP_JOB_MESSAGES.busy).toContain('Try again in a minute')
    quiet.mockRestore()
  })

  it('no model to ask is said as such, at once', async () => {
    const outcome = await askOnce(newRun({ client: () => null }), { system: 's', prompt: 'p', maxTokens: 100 }, (t) => t).catch((e: unknown) => e)
    expect((outcome as SetupJobFailure).code).toBe('ai_not_configured')
  })

  it('the retry’s client really is the faster one: the registry’s level, then the fastest the model accepts', () => {
    const env = { ENVIRONMENT: 'development', SETUP_AI_BASE_URL: 'http://127.0.0.1:1/ai', AI_THINKING_COMPILE: 'high' }
    const first = setupAiClient(env, 'registry', 100) as unknown as { thinkingLevel: string | null; baseUrl: string }
    const retry = setupAiClient(env, 'fastest', 100) as unknown as { thinkingLevel: string | null }
    expect(first.thinkingLevel).toBe('high')
    expect(retry.thinkingLevel).toBe('low')
    expect(first.baseUrl).toBe('http://127.0.0.1:1/ai')
    // with no override, the first try is at what the registry says
    const plain = setupAiClient({ ENVIRONMENT: 'development', SETUP_AI_BASE_URL: 'http://127.0.0.1:1/ai' }, 'registry', 100) as unknown as { thinkingLevel: string | null }
    expect(plain.thinkingLevel).toBe(resolveThinkingLevel('compile', 'gemini-3.8-flash'))
  })

  it('the stand-in address and the short limits of the checks are honoured in development only', () => {
    expect(setupAiClient({ ENVIRONMENT: 'production', SETUP_AI_BASE_URL: 'http://127.0.0.1:1/ai' }, 'registry', 100)).toBeNull() // no key: no client, and the stand-in is not used
    expect(setupCallTimeouts({ ENVIRONMENT: 'development', SETUP_CALL_TIMEOUTS_MS: '3000,2000' })).toEqual({ first: 3000, retry: 2000 })
    expect(setupCallTimeouts({ ENVIRONMENT: 'production', SETUP_CALL_TIMEOUTS_MS: '3000,2000' })).toEqual({ first: SETUP_JOB_LIMITS.callTimeoutMs, retry: SETUP_JOB_LIMITS.retryTimeoutMs })
    expect(setupCallTimeouts({ ENVIRONMENT: 'development', SETUP_CALL_TIMEOUTS_MS: 'soon' })).toEqual({ first: SETUP_JOB_LIMITS.callTimeoutMs, retry: SETUP_JOB_LIMITS.retryTimeoutMs })
  })
})

describe('T-222 item 6: parts run a few at a time, in order, and one failure fails them all', () => {
  it('never more than the limit at once; the answers come back in the order of the parts', async () => {
    let now = 0
    let most = 0
    const out = await inParts([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      now++
      most = Math.max(most, now)
      await new Promise((resolve) => setTimeout(resolve, 5 * (8 - n)))
      now--
      return n * 10
    })
    expect(out).toEqual([10, 20, 30, 40, 50, 60, 70])
    expect(most).toBe(3)
  })

  it('a part that fails rejects the whole', async () => {
    await expect(inParts([1, 2, 3], 2, async (n) => (n === 2 ? Promise.reject(new SetupJobFailure('timeout')) : n))).rejects.toBeInstanceOf(SetupJobFailure)
  })
})

// ───────────────────────────── one job, from claim to finish ─────────────────────────────

interface Row extends Record<string, unknown> {
  id: string
  tenant_id: string
}

/** The two tables a job touches, in memory, behind the few calls the job makes */
function fakeDb(tables: { setup_jobs: Row[]; tenants: Row[] }) {
  const writes: Array<Record<string, unknown>> = []
  const from = (table: 'setup_jobs' | 'tenants') => {
    const filters: Array<[string, unknown]> = []
    let patch: Record<string, unknown> | null = null
    const match = () => tables[table].filter((row) => filters.every(([key, value]) => row[key] === value))
    const apply = () => {
      const rows = match()
      if (patch) {
        writes.push(patch)
        for (const row of rows) Object.assign(row, patch)
      }
      return rows
    }
    const builder: Record<string, unknown> = {
      select: () => builder,
      update: (values: Record<string, unknown>) => {
        patch = values
        return builder
      },
      eq: (key: string, value: unknown) => {
        filters.push([key, value])
        return builder
      },
      maybeSingle: async () => ({ data: apply()[0] ?? null, error: null }),
      then: (resolve: (value: { data: Row[]; error: null }) => unknown) => resolve({ data: apply(), error: null }),
    }
    return builder
  }
  return { db: { from } as unknown as SupabaseClient, writes }
}

const JOB: SetupQueueJob = { kind: 'setup_job', jobId: 'sjob_made_up_1', tenantId: 'tnt_made_up_1' }
const jobRow = (kind: string, input: unknown, over: Partial<Row> = {}): Row => ({ id: JOB.jobId, tenant_id: JOB.tenantId, kind, status: 'queued', input_json: input, attempts: 0, ...over })
const tenant: Row = { id: JOB.tenantId, tenant_id: JOB.tenantId, region: 'US', currency: 'USD', unit_system: 'imperial', tax_label: 'Sales tax' }

const COMPILED = JSON.stringify({
  instructions: [{ instruction: '4 per window', action: 'applied', target: 'windows' }],
  updatedConfig: {
    pricing: { baseFee: 0, minimumCharge: 45, workSteps: [{ id: 'windows', name: 'Windows', costType: 'per_unit', defaultCost: 4, unitLabel: 'window', quantitySource: { type: 'form_field', fieldId: 'num_windows' } }] },
    suggestedFields: [{ fieldId: 'num_windows', label: 'How many windows?', type: 'number', required: true, criticalForPricing: true }],
  },
})

describe('T-222 items 2 and 3: a job runs once, and always ends as done or failed', () => {
  it('a compile job: claimed, compiled, finished as done with the result and the run’s figures', async () => {
    const rows = { setup_jobs: [jobRow('compile', { description: '4 per window, minimum 45', serviceName: 'A made-up service' })], tenants: [tenant] }
    const { db } = fakeDb(rows)
    const model = scripted([COMPILED])
    const quiet = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    expect(await runSetupJob(db, { ENVIRONMENT: 'development' }, JOB, { client: model.client })).toBe('done')
    const row = rows.setup_jobs[0]!
    expect(row.status).toBe('done')
    expect(row.attempts).toBe(1)
    expect(row.error_code).toBeNull()
    expect((row.result_json as { priced: boolean; sections: number }).priced).toBe(true)
    expect((row.result_json as { sections: number }).sections).toBe(1)
    expect(row.stats_json).toMatchObject({ calls: 1, retries: 0, parts: 1 })
    expect((row.stats_json as { largestInputChars: number }).largestInputChars).toBeGreaterThan(100)
    // the prompt carried the business's region, read here in the worker
    expect(model.seen[0]!.prompt).toContain('4 per window, minimum 45')
    // logged: the job's id, kind and figures; never the business's words
    expect(quiet.mock.calls.flat().join(' ')).toContain('sjob_made_up_1 (compile) done')
    expect(quiet.mock.calls.flat().join(' ')).not.toContain('per window')
    quiet.mockRestore()
  })

  it('a second delivery of the same message does nothing: the row was claimed by the first', async () => {
    const rows = { setup_jobs: [jobRow('compile', { description: 'x' })], tenants: [tenant] }
    const { db } = fakeDb(rows)
    const model = scripted([COMPILED])
    const quiet = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    expect(await runSetupJob(db, { ENVIRONMENT: 'development' }, JOB, { client: model.client })).toBe('done')
    expect(await runSetupJob(db, { ENVIRONMENT: 'development' }, JOB, { client: model.client })).toBe('skipped')
    expect(model.seen).toHaveLength(1)
    // nor is a job that is at work, failed, or another business's
    for (const status of ['working', 'failed']) {
      const other = fakeDb({ setup_jobs: [jobRow('compile', { description: 'x' }, { status })], tenants: [tenant] })
      expect(await runSetupJob(other.db, { ENVIRONMENT: 'development' }, JOB, { client: model.client })).toBe('skipped')
    }
    const elsewhere = fakeDb({ setup_jobs: [jobRow('compile', { description: 'x' }, { tenant_id: 'tnt_another_one' })], tenants: [tenant] })
    expect(await runSetupJob(elsewhere.db, { ENVIRONMENT: 'development' }, JOB, { client: model.client })).toBe('skipped')
    expect(model.seen).toHaveLength(1)
    quiet.mockRestore()
  })

  it('the model hanging on both tries: the job is failed with the plain "too long" sentence, and no result', async () => {
    const rows = { setup_jobs: [jobRow('compile', { description: '4 per window' })], tenants: [tenant] }
    const { db } = fakeDb(rows)
    const quietLog = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const quietWarn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(await runSetupJob(db, { ENVIRONMENT: 'development' }, JOB, { client: scripted(['hang', 'hang']).client })).toBe('failed')
    expect(rows.setup_jobs[0]).toMatchObject({ status: 'failed', error_code: 'timeout', error_message: SETUP_JOB_MESSAGES.timeout, result_json: null })
    expect(rows.setup_jobs[0]!.stats_json).toMatchObject({ calls: 2, retries: 1 })
    quietLog.mockRestore()
    quietWarn.mockRestore()
  })

  it('a fault nobody planned for still ends the job as failed, with a plain sentence and nothing of the fault', async () => {
    const rows = { setup_jobs: [jobRow('compile', { description: '4 per window' })], tenants: [tenant] }
    const { db } = fakeDb(rows)
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const quietLog = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const exploding = () => {
      throw new TypeError('Cannot read properties of undefined (reading "secret")')
    }
    expect(await runSetupJob(db, { ENVIRONMENT: 'development' }, JOB, { client: exploding })).toBe('failed')
    expect(rows.setup_jobs[0]).toMatchObject({ status: 'failed', error_code: 'ai_failed', error_message: SETUP_JOB_MESSAGES.ai_failed })
    expect(JSON.stringify(rows.setup_jobs[0])).not.toContain('secret')
    quiet.mockRestore()
    quietLog.mockRestore()
  })

  it('a 60-line price list is compiled in parts and joined; if one part fails twice the whole job fails (never a list with a piece missing)', async () => {
    const list = Array.from({ length: 60 }, (_, i) => `Item ${i + 1}: 10 each`).join('\n')
    const part = (n: number) => JSON.stringify({ updatedConfig: { pricing: { baseFee: 0, minimumCharge: 0, workSteps: [{ id: 'step_1', name: `Line ${n}`, costType: 'fixed', defaultCost: 10 * n }] }, suggestedFields: [] } })
    const quietLog = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const quietWarn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    const rows = { setup_jobs: [jobRow('compile', { description: list })], tenants: [tenant] }
    const seen: Array<{ speed: string; prompt: string }> = []
    let n = 0
    const answering = { client: (speed: 'registry' | 'fastest') => scripted([part(++n)], seen).client(speed) }
    expect(await runSetupJob(fakeDb(rows).db, { ENVIRONMENT: 'development' }, JOB, { client: answering.client })).toBe('done')
    const result = rows.setup_jobs[0]!.result_json as { sections: number; updatedConfig: { pricing: { workSteps: unknown[] } } }
    expect(result.sections).toBeGreaterThanOrEqual(3)
    expect(result.updatedConfig.pricing.workSteps).toHaveLength(result.sections)
    expect(seen.every((call) => /PART \d OF \d/.test(call.prompt))).toBe(true)
    expect((rows.setup_jobs[0]!.stats_json as { parts: number; largestInputChars: number }).parts).toBe(result.sections)

    // the second part fails on its first try and on its retry; the others answer
    const failing = { setup_jobs: [jobRow('compile', { description: list })], tenants: [tenant] }
    const partTwoDown = (): AiClient => ({
      route: { provider: 'gemini', model: 'made-up-model' },
      generateText: (prompt) => (prompt.includes('PART 2 OF') ? Promise.reject(new Error('x')) : Promise.resolve(part(1))),
      generateWithImages: () => Promise.reject(new Error('not used')),
      generateWithSchema: () => Promise.reject(new Error('not used')),
      generateWithImagesAndSchema: () => Promise.reject(new Error('not used')),
    })
    expect(await runSetupJob(fakeDb(failing).db, { ENVIRONMENT: 'development' }, JOB, { client: partTwoDown })).toBe('failed')
    expect(failing.setup_jobs[0]).toMatchObject({ status: 'failed', result_json: null, error_message: SETUP_JOB_MESSAGES.ai_failed })
    quietLog.mockRestore()
    quietWarn.mockRestore()
  })

  it('a website is read by the web app (no model there), then asked about in page groups; its own plain sentence is kept when it cannot be read', async () => {
    const quietLog = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const pages = Array.from({ length: 12 }, (_, i) => ({ url: `https://example.test/p${i + 1}`, text: `Page ${i + 1}. `.repeat(600) }))
    const asked: Array<{ url: string; body: unknown; auth: string | null }> = []
    const reader = (answer: () => Response): typeof fetch =>
      (async (url: unknown, init?: RequestInit) => {
        asked.push({ url: String(url), body: JSON.parse(String(init?.body)), auth: new Headers(init?.headers).get('authorization') })
        return answer()
      }) as typeof fetch
    const service = (name: string) => JSON.stringify({ services: [{ name, description: `${name}.`, draft: { pricing: { workSteps: [{ id: 'step_1', name: 'Visit', costType: 'fixed', defaultCost: 50 }] } } }] })

    const rows = { setup_jobs: [jobRow('site_services', { url: 'https://example.test' })], tenants: [tenant] }
    const model = scripted([service('Service A'), service('Service B'), service('Service A'), service('Service C')])
    const env = { ENVIRONMENT: 'development', APP_URL: 'http://web.example.test/', CLOUDFLARE_WORKER_TOKEN: 'the-shared-secret' }
    expect(await runSetupJob(fakeDb(rows).db, env, JOB, { client: model.client, fetchImpl: reader(() => Response.json({ ok: true, pages })) })).toBe('done')
    expect(asked[0]).toEqual({ url: 'http://web.example.test/api/internal/setup/read', body: { tenantId: JOB.tenantId, what: 'site', url: 'https://example.test' }, auth: 'Bearer the-shared-secret' })
    const result = rows.setup_jobs[0]!.result_json as { services: Array<{ name: string }>; pagesRead: string[] }
    expect(model.seen.length).toBeGreaterThan(1)
    // a service two page groups both named is one service
    const names = result.services.map((s) => s.name)
    expect(new Set(names).size).toBe(names.length)
    expect(names).toContain('Service A')
    expect(names.length).toBeLessThan(model.seen.length + 1)
    expect(result.pagesRead).toHaveLength(12)

    const unreadable = { setup_jobs: [jobRow('site_services', { url: 'https://example.test' })], tenants: [tenant] }
    const sentence = 'We could not reach your website. Check the address, and that the site is up, then try again.'
    expect(await runSetupJob(fakeDb(unreadable).db, env, JOB, { client: model.client, fetchImpl: reader(() => Response.json({ error: { code: 'unreadable', message: sentence } }, { status: 422 })) })).toBe('failed')
    expect(unreadable.setup_jobs[0]).toMatchObject({ status: 'failed', error_code: 'unreadable', error_message: sentence })

    // the web app itself failing (a 500, or no answer) is never passed on: the standard sentence
    const down = { setup_jobs: [jobRow('site_services', { url: 'https://example.test' })], tenants: [tenant] }
    expect(await runSetupJob(fakeDb(down).db, env, JOB, { client: model.client, fetchImpl: reader(() => new Response('<html>500</html>', { status: 500 })) })).toBe('failed')
    expect(down.setup_jobs[0]).toMatchObject({ error_code: 'unreadable', error_message: SETUP_JOB_MESSAGES.unreadable })
    quietLog.mockRestore()
  })

  it('a draft that the model cannot write is a failed job: there is no made-up fallback', async () => {
    const rows = { setup_jobs: [jobRow('draft', { serviceName: 'A made-up service', description: 'What it is.' })], tenants: [tenant] }
    const quietLog = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const quietWarn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(await runSetupJob(fakeDb(rows).db, { ENVIRONMENT: 'development' }, JOB, { client: scripted([new Error('x'), new Error('x')]).client })).toBe('failed')
    expect(rows.setup_jobs[0]).toMatchObject({ status: 'failed', result_json: null, error_message: SETUP_JOB_MESSAGES.ai_failed })
    quietLog.mockRestore()
    quietWarn.mockRestore()
  })

  it('a request with nothing in it is refused as such, without asking the model', async () => {
    const rows = { setup_jobs: [jobRow('compile', { description: '   ' })], tenants: [tenant] }
    const model = scripted([COMPILED])
    const quietLog = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    expect(await runSetupJob(fakeDb(rows).db, { ENVIRONMENT: 'development' }, JOB, { client: model.client })).toBe('failed')
    expect(rows.setup_jobs[0]).toMatchObject({ error_code: 'invalid', error_message: SETUP_JOB_MESSAGES.invalid })
    expect(model.seen).toHaveLength(0)
    quietLog.mockRestore()
  })
})
