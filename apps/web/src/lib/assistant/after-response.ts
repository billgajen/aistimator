/**
 * T-224: work that may finish after the response has gone.
 *
 * Two things in this ticket must never make anybody wait: working out a service's typical price
 * when the service is saved (B1), and nothing else of a save. On the web host a function is
 * paused once its response is sent, unless the host is told there is work still running; the host
 * offers that through its request context (the same hook its own helper package uses, read here
 * directly so that no package is added for one line). Anywhere else (a developer's machine, the
 * checks) the process simply stays alive and the work finishes.
 *
 * The work is never awaited and can never fail the request: whatever it throws is dropped. So it
 * must be work whose NOT finishing is harmless. Both uses here are: a typical price that was not
 * stored is worked out at the next call, exactly as before this ticket.
 */
interface HostContext {
  waitUntil?: (work: Promise<unknown>) => void
}

const HOST_CONTEXT = Symbol.for('@vercel/request-context')

export function afterResponse(work: Promise<unknown>): void {
  const guarded = work.catch(() => undefined)
  try {
    const context = (globalThis as unknown as Record<symbol, { get?: () => HostContext | undefined } | undefined>)[HOST_CONTEXT]?.get?.()
    context?.waitUntil?.(guarded)
  } catch {
    /* no such host here: the work runs on by itself */
  }
}
