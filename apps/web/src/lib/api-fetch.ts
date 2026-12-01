/**
 * T-222: the one way a page asks our own API for something.
 *
 * On 30 Nov 2026 a page showed a business this, in a red box:
 *
 *     Unexpected token 'A', "An error o"... is not valid JSON
 *
 * The request had passed the web host's time limit; the host answered with a page of its own, not
 * JSON; the page's code called `.json()` on it and put the parser's complaint on screen. Every
 * page had its own copy of that code.
 *
 * `apiFetch` never throws and never returns anything but one of two shapes:
 *
 *     { ok: true,  status, data }
 *     { ok: false, status, code, message }     message is always a plain sentence of OURS
 *
 * whatever happened: no network, a request that took too long, an answer that is not JSON, a 5xx,
 * a 4xx with our own message, or an answer whose "message" is really an error's text. A unit test
 * goes through each (api-fetch-t222.test.ts), and another fails if a page that talks to an AI
 * route reads an answer any other way (raw-errors-t222.test.ts).
 *
 * No imports from the server: this file runs in the browser.
 */
import { PRODUCT_NAME } from '@qolumns/shared'

export const API_MESSAGES = {
  network: `We could not reach ${PRODUCT_NAME}. Check your connection and try again.`,
  timeout: 'This is taking too long. Try again.',
  server: 'Something went wrong on our side. Try again.',
  signedOut: 'You have been signed out. Sign in again to carry on.',
  tooMany: 'Too many tries just now. Wait a minute and try again.',
  refused: 'That did not work. Check what you entered and try again.',
} as const

export type ApiResult<T> = { ok: true; status: number; data: T } | { ok: false; status: number; code: string; message: string }

export interface ApiFetchOptions extends Omit<RequestInit, 'body'> {
  /** Sent as the JSON body (and the JSON content type is set) */
  json?: unknown
  body?: BodyInit | null
  /** The request is stopped after this long (default 30 s) and answered as a plain "too long" */
  timeoutMs?: number
  /** What to say when our own API refuses the request without a usable sentence of its own */
  fallback?: string
}

/**
 * Is this "message" really an error's own text, a parser's complaint or a piece of a web page?
 * Such text is never shown: the fallback sentence is. (Our routes write plain sentences; this is
 * for the route that one day passes an exception's message along by mistake.)
 */
export function looksRaw(message: string): boolean {
  if (message.length > 300) return true
  return /unexpected token|is not valid json|unexpected end of (json|input)|syntaxerror|typeerror|referenceerror|rangeerror|failed to fetch|load failed|networkerror|fetch failed|econn|etimedout|enotfound|socket hang up|\bat [\w$.<>]+ \(|<\/?(html|body|head|!doctype)|\bundefined\b|\[object |function_invocation|internal server error|\bPGRST\d+|\b(?:42|23)\d{3}\b|stack trace|cannot read propert|\bapi error\b|[{}]|"\w+"\s*:/i.test(message)
}

/** The sentence to show for an answer of ours that says no */
function refusal(status: number, body: unknown, fallback: string | undefined): { code: string; message: string } {
  const error = (body as { error?: { code?: unknown; message?: unknown } | string } | null)?.error
  const code = typeof error === 'object' && error && typeof error.code === 'string' ? error.code : `HTTP_${status}`
  const said = typeof error === 'object' && error && typeof error.message === 'string' ? error.message.trim() : typeof error === 'string' ? error.trim() : ''
  if (said && !looksRaw(said)) return { code, message: said }
  if (status === 401) return { code, message: API_MESSAGES.signedOut }
  if (status === 429) return { code, message: API_MESSAGES.tooMany }
  if (status >= 500) return { code, message: API_MESSAGES.server }
  return { code, message: fallback ?? API_MESSAGES.refused }
}

export async function apiFetch<T = unknown>(url: string, options: ApiFetchOptions = {}): Promise<ApiResult<T>> {
  const { json, timeoutMs = 30_000, fallback, headers, signal: callerSignal, ...init } = options
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  const onCallerAbort = () => controller.abort()
  if (callerSignal) {
    if (callerSignal.aborted) controller.abort()
    else callerSignal.addEventListener('abort', onCallerAbort, { once: true })
  }
  try {
    let response: Response
    try {
      response = await fetch(url, {
        ...init,
        ...(json !== undefined && { body: JSON.stringify(json) }),
        headers: { ...(json !== undefined && { 'Content-Type': 'application/json' }), ...(headers as Record<string, string> | undefined) },
        signal: controller.signal,
      })
    } catch {
      return timedOut ? { ok: false, status: 0, code: 'TIMEOUT', message: API_MESSAGES.timeout } : { ok: false, status: 0, code: 'NETWORK', message: API_MESSAGES.network }
    }

    // the answer's words, then JSON if they are JSON: a host's own error page is words, not JSON
    let text: string
    try {
      text = await response.text()
    } catch {
      return timedOut ? { ok: false, status: response.status, code: 'TIMEOUT', message: API_MESSAGES.timeout } : { ok: false, status: response.status, code: 'NETWORK', message: API_MESSAGES.network }
    }
    let body: unknown = null
    let isJson = false
    if (text.trim() !== '') {
      try {
        body = JSON.parse(text)
        isJson = true
      } catch {
        isJson = false
      }
    } else if (response.ok) {
      isJson = true // an empty 2xx (204) is an answer with nothing in it
    }

    if (response.ok && isJson) return { ok: true, status: response.status, data: body as T }
    if (!isJson) {
      // not ours: the host's time limit (504), a crash page, a proxy's page
      const code = response.status === 504 || response.status === 408 ? 'TIMEOUT' : 'NOT_JSON'
      return { ok: false, status: response.status, code, message: code === 'TIMEOUT' ? API_MESSAGES.timeout : API_MESSAGES.server }
    }
    return { ok: false, status: response.status, ...refusal(response.status, body, fallback) }
  } finally {
    clearTimeout(timer)
    callerSignal?.removeEventListener('abort', onCallerAbort)
  }
}

/**
 * For a `catch` that still has to say something: a sentence of ours, never the error's own.
 * (`fallback` is the page's sentence for what it was trying to do.)
 */
export function plainError(error: unknown, fallback: string = API_MESSAGES.server): string {
  const message = error instanceof PlainError ? error.message : ''
  return message && !looksRaw(message) ? message : fallback
}

/** An error whose message is a sentence of ours, safe to show (thrown by code that has already chosen the words) */
export class PlainError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PlainError'
  }
}
