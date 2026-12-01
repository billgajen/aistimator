'use client'

/**
 * T-222: a page's side of a setup job.
 *
 * `run(url, body)` asks a route to start the job, then asks for its state every two seconds until
 * it is done or failed. While it works `state.step` says what is happening, in plain words. It
 * never throws and never ends without an answer:
 *
 *     { ok: true,  result }
 *     { ok: false, message }      a plain sentence; the page shows it with "Try again"
 *
 * The page stops waiting after five minutes (the job itself is bounded well inside that) and says
 * so. A page given a `slot` picks its job up again after a reload: the newest job in that place
 * that the page has not used yet is found, and its progress or result is shown as if the page had
 * never gone away (`onResumed`). `done()` tells the server the result was used, so it is not
 * offered again.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { SETUP_JOB_LIMITS, SETUP_JOB_MESSAGES, isSetupJobOver, setupJobStep, type SetupJobKind, type SetupJobResults, type SetupJobView } from '@qolumns/shared'
import { apiFetch } from '@/lib/api-fetch'

export type SetupJobOutcome<K extends SetupJobKind> = { ok: true; result: SetupJobResults[K]; jobId: string } | { ok: false; message: string }

export interface SetupJobState {
  working: boolean
  /** What is happening, while it works */
  step: string | null
  /** The plain sentence of the last failure, until the next run */
  error: string | null
}

const IDLE: SetupJobState = { working: false, step: null, error: null }

/** A name for one press of a button: the same press sent twice is one job */
export function newRequestKey(): string {
  const random = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().replace(/-/g, '') : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`
  return `req_${random}`
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export function useSetupJob<K extends SetupJobKind>(
  kind: K,
  options: {
    /** Where this job belongs on the page; with it, a reload picks the job up again */
    slot?: string | null
    /** Called once with the outcome of a job found after a reload */
    onResumed?: (outcome: SetupJobOutcome<K>) => void
  } = {}
) {
  const [state, setState] = useState<SetupJobState>(IDLE)
  const alive = useRef(true)
  /** Each run or resume has a number; a newer one makes an older one's answers nobody's business */
  const turn = useRef(0)
  const { slot = null } = options
  const onResumed = useRef(options.onResumed)
  onResumed.current = options.onResumed

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  /** Wait for a job that has been started: its state every two seconds, until it is over or the page gives up */
  const follow = useCallback(
    async (first: SetupJobView, mine: number, startedAt: number): Promise<SetupJobOutcome<K>> => {
      let job = first
      const made = Date.parse(first.createdAt)
      const began = Number.isFinite(made) ? Math.min(made, startedAt) : startedAt
      for (;;) {
        if (job.status === 'done' && job.result) return { ok: true, result: job.result as SetupJobResults[K], jobId: job.id }
        if (isSetupJobOver(job.status)) return { ok: false, message: job.error?.message || SETUP_JOB_MESSAGES.ai_failed }
        if (Date.now() - began > SETUP_JOB_LIMITS.pageGivesUpAfterMs) return { ok: false, message: SETUP_JOB_MESSAGES.timeout }
        if (alive.current && turn.current === mine) setState({ working: true, step: setupJobStep(kind, Date.now() - began), error: null })
        await sleep(SETUP_JOB_LIMITS.pollEveryMs)
        if (!alive.current || turn.current !== mine) return { ok: false, message: SETUP_JOB_MESSAGES.lost }
        const answer = await apiFetch<{ job: SetupJobView }>(`/api/setup-jobs/${job.id}`, { timeoutMs: 15_000, cache: 'no-store' })
        if (answer.ok && answer.data?.job) job = answer.data.job
        else if (!answer.ok && answer.status === 404) return { ok: false, message: SETUP_JOB_MESSAGES.lost }
        // any other failed ask (the network blinked, a 5xx): ask again at the next tick, until the page gives up
      }
    },
    [kind]
  )

  const settle = useCallback((mine: number, outcome: SetupJobOutcome<K>) => {
    if (alive.current && turn.current === mine) setState({ working: false, step: null, error: outcome.ok ? null : outcome.message })
    return outcome
  }, [])

  /** Start a job at `url` with `body`, and wait for it */
  const run = useCallback(
    async (url: string, body: Record<string, unknown>): Promise<SetupJobOutcome<K>> => {
      const mine = ++turn.current
      const startedAt = Date.now()
      setState({ working: true, step: setupJobStep(kind, 0), error: null })
      const started = await apiFetch<{ job: SetupJobView }>(url, { method: 'POST', json: { ...body, requestKey: newRequestKey(), ...(slot && { slot }) }, timeoutMs: 30_000 })
      if (!started.ok) return settle(mine, { ok: false, message: started.message })
      if (!started.data?.job?.id) return settle(mine, { ok: false, message: SETUP_JOB_MESSAGES.ai_failed })
      return settle(mine, await follow(started.data.job, mine, startedAt))
    },
    [follow, kind, settle, slot]
  )

  /** The page has used the result (or put it aside): it is not offered again after a reload */
  const done = useCallback((jobId: string | null | undefined) => {
    if (jobId) void apiFetch(`/api/setup-jobs/${jobId}`, { method: 'PATCH', timeoutMs: 10_000 })
  }, [])

  /** Forget the last failure (the business is typing again) */
  const clear = useCallback(() => {
    turn.current++
    setState(IDLE)
  }, [])

  // After a reload: the newest job in this place that the page has not used yet
  useEffect(() => {
    if (!slot) return
    let cancelled = false
    const mine = ++turn.current
    void (async () => {
      const found = await apiFetch<{ job: SetupJobView | null }>(`/api/setup-jobs?slot=${encodeURIComponent(slot)}`, { timeoutMs: 15_000, cache: 'no-store' })
      if (cancelled || !found.ok || !found.data?.job || found.data.job.kind !== kind || turn.current !== mine) return
      const outcome = settle(mine, await follow(found.data.job, mine, Date.now()))
      if (!cancelled && alive.current && turn.current === mine) onResumed.current?.(outcome)
    })()
    return () => {
      cancelled = true
    }
  }, [follow, kind, settle, slot])

  return { state, run, done, clear }
}
