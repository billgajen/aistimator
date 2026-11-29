/**
 * T-219: the worker's part in the one reminder about something the assistant passed on. The job
 * only waits and asks: the web app decides whether it is due, whether the call is still New, and
 * that it goes once.
 */
import { describe, expect, it } from 'vitest'
import { NUDGE_LONGEST_WAIT_SECONDS, NUDGE_RETRY_SECONDS, NUDGE_TRIES, afterNudge, isAssistantJob, isNudgeJob, nudgeDelay, runNudgeJob } from '../assistant-jobs'

describe('T-219 the reminder job', () => {
  it('a job names one call of one business, and is not mistaken for a re-read', () => {
    const job = { kind: 'assistant_nudge', tenantId: 'tnt_harlow0000000000000a', callId: 'call_0123456789abcdef' }
    expect(isNudgeJob(job)).toBe(true)
    expect(isAssistantJob(job)).toBe(false)
    for (const bad of [null, {}, { ...job, kind: 'assistant_reread' }, { ...job, callId: '' }, { ...job, tenantId: 'x y' }, { ...job, callId: '../etc' }]) expect(isNudgeJob(bad)).toBe(false)
  })

  it('the queue holds a job twelve hours at most: a longer wait is made of several', () => {
    expect(NUDGE_LONGEST_WAIT_SECONDS).toBe(12 * 60 * 60)
    expect([nudgeDelay(4 * 3600), nudgeDelay(60 * 3600), nudgeDelay(-5), nudgeDelay('soon'), nudgeDelay(12.2)]).toEqual([14_400, 43_200, 0, 0, 13])
  })

  it('what the web app answers decides what the job does next', () => {
    // sent, or nothing left to remind about (dealt with, already sent, gone): finished
    expect(afterNudge({ ok: true, sent: true, waitSeconds: null }, 1)).toEqual({ then: 'done' })
    expect(afterNudge({ ok: true, sent: false, waitSeconds: null }, 1)).toEqual({ then: 'done' })
    // not due yet (it waited only twelve of sixty hours): wait what is left, twelve hours at most
    expect(afterNudge({ ok: true, sent: false, waitSeconds: 48 * 3600 }, 1)).toEqual({ then: 'wait', seconds: 43_200 })
    expect(afterNudge({ ok: true, sent: false, waitSeconds: 5 }, 1)).toEqual({ then: 'wait', seconds: 30 })
    // the assistant is no longer open for that business: finished
    expect(afterNudge({ ok: false, status: 404 }, 1)).toEqual({ then: 'done' })
    // the web app did not answer: a few more tries, then the web app's own daily job is the net under it
    expect(afterNudge({ ok: false, status: 500 }, 1)).toEqual({ then: 'wait', seconds: NUDGE_RETRY_SECONDS })
    expect(afterNudge({ ok: false, status: 0 }, NUDGE_TRIES)).toEqual({ then: 'done' })
  })

  it('it asks the web app with the secret the two share, and reads the answer; it never throws', async () => {
    const calls: Array<{ url: string; auth: string | null; body: unknown }> = []
    const answer = (json: unknown, status = 200) => (async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), auth: new Headers(init?.headers).get('authorization'), body: JSON.parse(String(init?.body)) })
      return new Response(JSON.stringify(json), { status })
    }) as unknown as typeof fetch
    const env = { APP_URL: 'https://app.example/', CLOUDFLARE_WORKER_TOKEN: 'local-worker-token' }
    const job = { kind: 'assistant_nudge' as const, tenantId: 'tnt_harlow0000000000000a', callId: 'call_0123456789abcdef' }
    expect(await runNudgeJob(env, job, answer({ sent: true }))).toEqual({ ok: true, sent: true, waitSeconds: null })
    expect(calls[0]).toEqual({ url: 'https://app.example/api/internal/assistant/nudge', auth: 'Bearer local-worker-token', body: { tenantId: job.tenantId, callId: job.callId } })
    expect(await runNudgeJob(env, job, answer({ sent: false, why: 'not_due', waitSeconds: 900 }))).toEqual({ ok: true, sent: false, waitSeconds: 900 })
    expect(await runNudgeJob(env, job, answer({ sent: false, why: 'dealt_with' }))).toEqual({ ok: true, sent: false, waitSeconds: null })
    expect(await runNudgeJob(env, job, answer({}, 404))).toEqual({ ok: false, status: 404 })
    expect(await runNudgeJob(env, job, (async () => { throw new Error('offline') }) as unknown as typeof fetch)).toEqual({ ok: false, status: 0 })
  })
})
