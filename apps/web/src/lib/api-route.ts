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
 */
import { NextResponse } from 'next/server'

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

/** Wrap a route handler so that a throw becomes a JSON 500 with a plain sentence */
export function jsonRoute<Args extends unknown[]>(handler: (...args: Args) => Response | undefined | void | Promise<Response | undefined | void>): (...args: Args) => Promise<Response> {
  return async (...args: Args): Promise<Response> => {
    try {
      const response = await handler(...args)
      if (response) return response
      // a handler that ends without answering (a branch with no return) is a fault of ours, said as JSON too
      console.error(`[API] ${whereOf(args)} ended without an answer`)
      return NextResponse.json({ error: { code: 'INTERNAL_ERROR', message: INTERNAL_ERROR_MESSAGE } }, { status: 500 })
    } catch (error) {
      if (isFrameworkSignal(error)) throw error
      console.error(`[API] ${whereOf(args)} threw ${error instanceof Error ? error.name : 'a value that is not an error'}`)
      return NextResponse.json({ error: { code: 'INTERNAL_ERROR', message: INTERNAL_ERROR_MESSAGE } }, { status: 500 })
    }
  }
}
