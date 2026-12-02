/**
 * T-222: every API route answers JSON for every outcome.
 *
 * A route handler that throws is answered by the framework with a page of its own, which is not
 * JSON. A page that then reads the answer as JSON shows the business a parser's sentence
 * ("Unexpected token 'A'… is not valid JSON"), which is what happened on 30 Nov 2026. So every
 * handler under app/api is exported through `jsonRoute`: whatever it throws, the answer is
 *
 *   500  { "error": { "code": "INTERNAL_ERROR", "message": "Something went wrong on our side. Try again." } }
 *
 * and a unit test fails if a route file exports a handler any other way (api-route-t222.test.ts).
 *
 * What it does NOT change: a handler's own answers pass through untouched, JSON or not (a
 * redirect, a calendar file, a webhook's text, a stream). Only a throw is turned into JSON.
 *
 * What it cannot do: answer for a request the host stops at its time limit. Nothing inside a
 * function can. That is why no route waits for slow AI work any more (setup jobs), and why the
 * pages read answers through one helper that expects a non-JSON answer (lib/api-fetch.ts).
 *
 * Logged: the method, the path and the error's name. Never its message (it can repeat a
 * customer's words) and never the request.
 *
 * T-225 (E3): the same throw is also sent to the error tracker, when SENTRY_DSN is set. It is sent
 * AFTER the answer (the host is told the work is still running; nothing waits for it), it cannot
 * fail the request, and it carries the method and the route's PATTERN ("GET /api/quotes/[quoteId]"),
 * never the address as it was asked: no query, no token from a link, nothing of the request's body,
 * headers or cookies. One of our own ids in the address ("qte_…") goes along as a tag; any other
 * value does not. The error's message goes through the shared scrubber (packages/shared/src/error-report.ts).
 */
import { NextResponse } from 'next/server'
import { isOwnId, reportError, scrubPath } from '@qolumns/shared'
import { afterResponse } from '@/lib/assistant/after-response'

export const INTERNAL_ERROR_MESSAGE = 'Something went wrong on our side. Try again.'

/**
 * The framework's own signals travel as thrown errors (a redirect, "not found", "this route reads
 * a cookie so it cannot be made at build time"). They are not failures and must reach the
 * framework: each carries a `digest` that says what it is.
 */
export function isFrameworkSignal(error: unknown): boolean {
  const digest = (error as { digest?: unknown } | null)?.digest
  return typeof digest === 'string' && (digest.startsWith('NEXT_') || digest === 'DYNAMIC_SERVER_USAGE' || digest.startsWith('BAILOUT_'))
}

function whereOf(args: unknown[]): string {
  const request = args[0] as { method?: unknown; url?: unknown } | undefined
  if (!request || typeof request.url !== 'string') return 'a route'
  try {
    return `${typeof request.method === 'string' ? request.method : 'a request'} ${new URL(request.url).pathname}`
  } catch {
    return 'a route'
  }
}

/**
 * The route as a pattern, from the request and the handler's own `params`: every part of the
 * address that is a parameter's value is replaced by the parameter's name. Whatever is left goes
 * through `scrubPath`, so a value that was not a parameter cannot travel either.
 */
export function routePattern(args: unknown[]): { where: string; tags: Record<string, string> } {
  const request = args[0] as { method?: unknown; url?: unknown } | undefined
  const tags: Record<string, string> = {}
  if (!request || typeof request.url !== 'string') return { where: 'a route', tags }
  let parts: string[]
  try {
    parts = new URL(request.url).pathname.split('/').filter((part) => part !== '')
  } catch {
    return { where: 'a route', tags }
  }
  const params = (args[1] as { params?: unknown } | undefined)?.params
  if (params && typeof params === 'object') {
    for (const [name, value] of Object.entries(params as Record<string, unknown>)) {
      const values = (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === 'string' && v !== '')
      for (const one of values) {
        parts = parts.map((part) => (part === one || part === encodeURIComponent(one) ? `[${name}]` : part))
        if (isOwnId(one)) tags[name] = one
      }
    }
  }
  return { where: `${typeof request.method === 'string' ? request.method : 'a request'} ${scrubPath(parts.join('/'))}`, tags }
}

/** T-225 (E3): send a route's fault to the error tracker, after the answer and without waiting */
function reportRouteFault(error: unknown, args: unknown[]): void {
  try {
    const dsn = process.env.SENTRY_DSN
    if (!dsn) return
    const { where, tags } = routePattern(args)
    afterResponse(reportError(dsn, error, { where, release: process.env.VERCEL_GIT_COMMIT_SHA, environment: process.env.VERCEL_ENV ?? process.env.NODE_ENV, tags }))
  } catch {
    /* reporting a fault never becomes a second fault */
  }
}

/** Wrap a route handler so that a throw becomes a JSON 500 with a plain sentence */
export function jsonRoute<Args extends unknown[]>(handler: (...args: Args) => Response | undefined | void | Promise<Response | undefined | void>): (...args: Args) => Promise<Response> {
  return async (...args: Args): Promise<Response> => {
    try {
      const response = await handler(...args)
      if (response) return response
      // a handler that ends without answering (a branch with no return) is a fault of ours, said as JSON too
      console.error(`[API] ${whereOf(args)} ended without an answer`)
      reportRouteFault(new Error('A route ended without an answer'), args)
      return NextResponse.json({ error: { code: 'INTERNAL_ERROR', message: INTERNAL_ERROR_MESSAGE } }, { status: 500 })
    } catch (error) {
      if (isFrameworkSignal(error)) throw error
      console.error(`[API] ${whereOf(args)} threw ${error instanceof Error ? error.name : 'a value that is not an error'}`)
      reportRouteFault(error, args)
      return NextResponse.json({ error: { code: 'INTERNAL_ERROR', message: INTERNAL_ERROR_MESSAGE } }, { status: 500 })
    }
  }
}
