/**
 * T-172: wall-time caps for the AI calls that had none, set in this one place.
 *
 * The wording, add-on detection and checker calls used to wait for as long as
 * the provider took. Each now gives up after its cap and the quote goes on
 * with what a failed call already falls back to:
 *
 *   wording   the template wording (`generateWordingFallback`)
 *   addons    no AI-detected add-ons (add-ons the business's own keywords or
 *             the customer's form answers trigger are still priced)
 *   checker   the quote goes on unchecked, as priced; no log row is written
 *
 * None of these calls sets or changes a price (AD-001, AD-049), so a timeout
 * cannot either. A cap is a number of milliseconds; 0 means no cap. Each can
 * be changed per deployment with its env var, without a code change.
 *
 * The caps are generous on purpose: each call usually answers in 3 to 5
 * seconds. They exist for the call that never answers.
 */

export const AI_CALL_TIMEOUTS = {
  wording: { defaultMs: 30_000, env: 'AI_TIMEOUT_WORDING_MS' },
  addons: { defaultMs: 20_000, env: 'AI_TIMEOUT_ADDONS_MS' },
  checker: { defaultMs: 30_000, env: 'AI_TIMEOUT_CHECKER_MS' },
} as const

export type TimedAiCall = keyof typeof AI_CALL_TIMEOUTS

export type AiTimeoutEnv = Partial<Record<(typeof AI_CALL_TIMEOUTS)[TimedAiCall]['env'], string>>

/** The cap for a call: its env var when that is a whole number of ms (0 = no cap), else the default */
export function aiCallTimeoutMs(call: TimedAiCall, env: AiTimeoutEnv = {}): number {
  const { defaultMs, env: name } = AI_CALL_TIMEOUTS[call]
  const raw = env[name]
  if (raw === undefined || raw.trim() === '') return defaultMs
  const value = Number(raw)
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : defaultMs
}

/** Carries the call's name and its cap, and nothing from the request */
export class AiCallTimeoutError extends Error {
  constructor(
    readonly call: TimedAiCall,
    readonly timeoutMs: number
  ) {
    super(`AI call "${call}" timed out after ${timeoutMs} ms`)
    this.name = 'AiCallTimeoutError'
  }
}

/**
 * Run an AI call with its cap. On a timeout it logs one line (the call's name
 * and the cap: no customer text, no prompt) and rejects with
 * `AiCallTimeoutError`, which the caller treats as it treats any failed call.
 *
 * T-224 (A9): the request is really STOPPED at the cap. `run` is handed an abort signal, which it
 * passes to the model call (`GenerationOptions.signal`); at the cap the signal fires, the request
 * in flight is cancelled and so is any retry or second attempt the call would have made. Until
 * T-224 the caller only stopped waiting: the request ran on to its hard limit (a minute or more)
 * and its answer, already paid for, was dropped. The signal also fires when `run` ends by itself,
 * so nothing the call started is left running behind it.
 */
export async function withAiTimeout<T>(call: TimedAiCall, timeoutMs: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController()
  if (!(timeoutMs > 0)) return run(controller.signal)
  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      console.warn(`[AI] ${call} timed out after ${timeoutMs} ms; its request is stopped and the quote continues with the fallback`)
      reject(new AiCallTimeoutError(call, timeoutMs))
      controller.abort()
    }, timeoutMs)
  })
  const running = run(controller.signal)
  // the call's own late failure (it was stopped) must not become an unhandled rejection
  running.catch(() => undefined)
  try {
    return await Promise.race([running, timedOut])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

// ---------------------------------------------------------------------------
// T-222: every AI call is bounded, and a call past its bound is really stopped
// ---------------------------------------------------------------------------
/**
 * The caps above are races: the caller stops waiting, and the request already sent runs on. Until
 * T-222 nothing ever stopped that request, and a call with no cap at all (a photo reading, a
 * measurement pass) could hang for as long as the provider held the connection open.
 *
 * So every request the worker sends to a model now carries an abort signal of its own, set here
 * by task. These are HARD limits, well above what each task takes when it works (a photo reading
 * of a large job has been seen at 53 s; wording answers in 3 to 5 s) and well below the queue
 * consumer's own limit: they exist for the call that never answers. A call stopped by one fails
 * like any failed call, and the job's own retries take it from there. No prompt, model or step of
 * the quote pipeline is changed by them.
 *
 * `AI_TIMEOUT_HARD_MS` replaces every limit below for a deployment (0 = no limit).
 */
export const AI_HARD_TIMEOUT_DEFAULT_MS = 120_000

export const AI_HARD_TIMEOUTS_MS: Readonly<Record<string, number>> = {
  // reading and measuring photos: the long calls of a quote
  extraction_pass: 180_000,
  adjudication: 180_000,
  identification: 90_000,
  // text in, text out, a few seconds when it works
  wording: 60_000,
  service_match: 30_000,
  support_sort: 60_000,
  feature_match: 60_000,
  support_reply: 60_000,
  // setup jobs give each call its own, shorter limit (packages/shared/src/setup/jobs.ts); this is the ceiling
  compile: 120_000,
}

export interface AiHardTimeoutEnv {
  AI_TIMEOUT_HARD_MS?: string
}

/** The hard limit of one request for a task, in ms; 0 means none */
export function aiHardTimeoutMs(task: string, env: AiHardTimeoutEnv = {}): number {
  const raw = env.AI_TIMEOUT_HARD_MS
  if (raw !== undefined && raw.trim() !== '') {
    const value = Number(raw)
    if (Number.isFinite(value) && value >= 0) return Math.floor(value)
  }
  return AI_HARD_TIMEOUTS_MS[task] ?? AI_HARD_TIMEOUT_DEFAULT_MS
}

/** A request stopped at its limit. Carries the limit, and nothing from the request. */
export class AiCallAbortedError extends Error {
  constructor(readonly timeoutMs: number) {
    super(`AI request stopped after ${timeoutMs} ms`)
    this.name = 'AiCallAbortedError'
  }
}

export const isAiCallAborted = (error: unknown): error is AiCallAbortedError => error instanceof AiCallAbortedError || (error as { name?: unknown } | null)?.name === 'AiCallAbortedError'

/**
 * The abort signal for one request: it fires at `timeoutMs`, or when the caller's own signal does,
 * whichever is first. `done()` must be called when the request ends, so no timer is left running;
 * `timedOut()` says whether it was the limit that fired (and not the caller).
 */
export function requestSignal(timeoutMs: number, caller?: AbortSignal): { signal: AbortSignal | undefined; done: () => void; timedOut: () => boolean } {
  if (!(timeoutMs > 0)) return { signal: caller, done: () => undefined, timedOut: () => false }
  const controller = new AbortController()
  let fired = false
  const timer = setTimeout(() => {
    fired = true
    controller.abort()
  }, timeoutMs)
  const onCallerAbort = () => controller.abort()
  if (caller) {
    if (caller.aborted) controller.abort()
    else caller.addEventListener('abort', onCallerAbort, { once: true })
  }
  return {
    signal: controller.signal,
    done: () => {
      clearTimeout(timer)
      caller?.removeEventListener('abort', onCallerAbort)
    },
    timedOut: () => fired,
  }
}
