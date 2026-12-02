/**
 * T-225 (A3, D2): one question to a model from the web app, asked at most
 * twice inside one time limit, and never answered by a guess.
 *
 * Why: measured on 1 and 2 Dec 2026, the same short question to the same
 * model took anything from 1.2 to more than 8 seconds, with no pattern in the
 * question (see Docs/CHANGELOG.md, T-225). One request that happened to be
 * slow ran into the task's limit, and the caller then carried on with a
 * default as if the model had answered.
 *
 * The rule now, in one place:
 *   - a try that fails outright (the network, or the provider answering busy
 *     or broken: 408, 429, 5xx) or whose answer cannot be read is asked ONCE
 *     more, at once;
 *   - a try that has not answered after `secondAskAfterMs` is asked once more
 *     BESIDE the first, and the first answer wins;
 *   - never more than two requests, and never longer than `totalMs` in all:
 *     the limit the task had before, so nobody waits longer than they did;
 *   - when there is still no answer, the caller is told so (`answered: false`
 *     and why). What is done then is the caller's, and it is never a guess.
 *
 * The asking and its timers are `firstAnswer` (lib/widget-chat.ts), the one
 * the chat form has used since T-224; this file adds only what counts as a
 * failed try and the model's own request shape.
 */
import { firstAnswer } from '@/lib/widget-chat'

export interface AskTiming {
  /** The whole of the model's time, both tries together */
  totalMs: number
  /** With no answer after this long, the same request is sent a second time beside the first */
  secondAskAfterMs: number
}

/**
 * When the two short label tasks (service_match, whatsapp_intent; 8 seconds in all) ask their second
 * request beside the first. Measured on 2 Dec 2026 (104 requests, the model unchanged): half the
 * answers come within 3.0 s and three in four within 5 s, but one in eight had not come at 8 s, with
 * no pattern in the question. At 3.5 s about four requests in ten are asked twice, and the second
 * still has 4.5 s, longer than the usual answer takes. Earlier asks more twice for little gain;
 * later leaves the second too little time.
 */
export const LABEL_SECOND_ASK_MS = 3_500

/** The provider answered with an error status. Busy or broken (408, 429, 5xx) is worth one more try; anything else is not. */
export class ModelStatus extends Error {
  readonly status: number
  readonly transient: boolean
  constructor(status: number) {
    super(`The model answered ${status}`)
    this.name = `ModelStatus${status}`
    this.status = status
    this.transient = isTransientStatus(status)
  }
}

/** The model answered, and what it said is not an answer to the question (cut off, empty, not the shape asked for) */
export class UnreadableAnswer extends Error {
  constructor() {
    super('The answer could not be read')
    this.name = 'UnreadableAnswer'
  }
}

export const isTransientStatus = (status: number): boolean => status === 408 || status === 429 || status >= 500

/** An error as a log line or an alert may carry it: its name only (a message can carry what was sent) */
export const failureName = (error: unknown): string => (error instanceof Error && error.name ? error.name.slice(0, 60) : 'unknown error')

export type Asked<T> = { answered: true; value: T } | { answered: false; why: string }

/**
 * Ask, at most twice, inside `timing.totalMs`. `once` makes ONE request and reads it: it must stop
 * when its signal says so, and throw when the try failed (a `ModelStatus` that is not transient
 * ends the asking at once; anything else thrown earns the one second try). Never throws.
 */
export async function askTwice<T>(once: (signal: AbortSignal) => Promise<T>, timing: AskTiming): Promise<Asked<T>> {
  let tries = 0
  try {
    return await firstAnswer<Asked<T>>(async (signal) => {
      const mine = ++tries
      try {
        return { answered: true, value: await once(signal) }
      } catch (error) {
        if (error instanceof ModelStatus) {
          // not worth a second try: this IS the outcome, and it stops the other request too
          if (!error.transient) return { answered: false, why: error.name }
          // a busy provider is given a moment before the one second try (never before giving up)
          if (mine === 1) await pause(BUSY_PAUSE_MS, signal)
        }
        throw error
      }
    }, timing)
  } catch (error) {
    return { answered: false, why: failureName(error) }
  }
}

/** How long a busy provider (408, 429, 5xx) is left alone before the second try */
export const BUSY_PAUSE_MS = 300

/** Wait, or stop waiting as soon as the signal fires. Never throws. */
export function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve) => {
    if (signal.aborted) return resolve()
    const timer = setTimeout(done, ms)
    function done() {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    signal.addEventListener('abort', done, { once: true })
  })
}

/**
 * For a caller that hands `firstAnswer` a plain `fetch` and reads the response itself (the chat
 * form). Made once per question; put after the fetch (`.then(...)`). A busy or broken answer (408,
 * 429, 5xx) is then a FAILED try, so `firstAnswer` asks its one second request, after a moment the
 * first time. Any other response passes through untouched.
 */
export function busyEarnsSecondTry(): (response: Response, signal?: AbortSignal) => Promise<Response> {
  let seen = 0
  return async (response, signal) => {
    if (!isTransientStatus(response.status)) return response
    dropBody(response)
    if (++seen === 1) await pause(BUSY_PAUSE_MS, signal ?? new AbortController().signal)
    throw new ModelStatus(response.status)
  }
}

/**
 * The other end of `busyEarnsSecondTry`: when both tries ended busy, the caller gets the status
 * back as a response with no body, to handle as it always handled an error status. Anything else
 * (out of time, no network) is thrown on, as before.
 */
export function busyAsResponse(error: unknown): Response {
  if (error instanceof ModelStatus) return new Response(null, { status: error.status })
  throw error
}

export interface ModelText {
  text: string
  finishReason: string | null
  /** What the provider says the request used (`usageMetadata`), as it came; null when it said nothing */
  usage: unknown
}

interface GenerateContentBody {
  usageMetadata?: unknown
  candidates?: Array<{ finishReason?: string; content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>
}

/** Let go of an answer that will not be read, so its connection does not wait for a reader */
export function dropBody(response: Response): void {
  void response.body?.cancel().catch(() => {
    /* already closed: there is nothing to let go of */
  })
}

/**
 * ONE generateContent request (the key in a header, T-221) and the answer's own text, never the
 * model's thinking. Throws `ModelStatus` on an error status; a network failure or a stopped signal
 * throws as `fetch` does. For use as the `once` of `askTwice`.
 */
export async function generateOnce(url: string, apiKey: string, body: unknown, signal: AbortSignal, fetchImpl: typeof fetch = fetch): Promise<ModelText> {
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    signal,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
  if (!response.ok) {
    dropBody(response)
    throw new ModelStatus(response.status)
  }
  const data = (await response.json()) as GenerateContentBody
  const candidate = data.candidates?.[0]
  return {
    text: (candidate?.content?.parts ?? []).filter((part) => !part.thought && typeof part.text === 'string').map((part) => part.text).join(''),
    finishReason: candidate?.finishReason ?? null,
    usage: data.usageMetadata ?? null,
  }
}
