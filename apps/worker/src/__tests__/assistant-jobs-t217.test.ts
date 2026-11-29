/**
 * T-217: the monthly re-read of a business's website, as a job on the worker's queue. One job a
 * business, spread out, asked of the web app with the secret the two share; a failure is tried
 * again a few times, and a site that is no longer there is finished.
 */
import { describe, expect, it, vi } from 'vitest'
import { REREAD_LONGEST_WAIT_SECONDS, REREAD_SPACING_SECONDS, REREAD_TRIES, afterFailure, isAssistantJob, rereadDelay, runAssistantJob } from '../assistant-jobs'

const job = { kind: 'assistant_reread' as const, tenantId: 'tnt_0123456789abcdef', sourceId: 'src_0123456789abcdef' }

describe('T-217 the re-read job', () => {
  it('a job is one business and one of its sources, and nothing else is one', () => {
    expect(isAssistantJob(job)).toBe(true)
    for (const not of [null, {}, { ...job, kind: 'support_sort' }, { ...job, tenantId: '../x' }, { ...job, sourceId: 7 }, { quoteId: 'q', tenantId: 't' }]) expect(isAssistantJob(not)).toBe(false)
  })

  it('the day\'s jobs are spread out, one every few seconds, and none waits longer than the queue allows', () => {
    expect(rereadDelay(0)).toBe(0)
    expect(rereadDelay(1)).toBe(REREAD_SPACING_SECONDS)
    expect(rereadDelay(90)).toBe(90 * REREAD_SPACING_SECONDS)
    expect(rereadDelay(1_000_000)).toBe(REREAD_LONGEST_WAIT_SECONDS)
    expect(REREAD_LONGEST_WAIT_SECONDS).toBe(12 * 60 * 60)
    // two thousand a day fit inside the longest wait, each with its own slot
    expect(rereadDelay(1999)).toBeLessThanOrEqual(REREAD_LONGEST_WAIT_SECONDS)
    expect(new Set(Array.from({ length: 2000 }, (_, i) => rereadDelay(i))).size).toBe(2000)
  })

  it('it asks the web app to read that one site, with the shared secret, and passes on what came of it', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ read: true, changed: true, told: false }), { status: 200 })) as unknown as typeof fetch
    expect(await runAssistantJob({ APP_URL: 'https://app.example/', CLOUDFLARE_WORKER_TOKEN: 'secret' }, job, fetchImpl)).toEqual({ ok: true, read: true, changed: true, told: false })
    const [url, init] = (fetchImpl as unknown as { mock: { calls: Array<[string, { headers: Record<string, string>; body: string }]> } }).mock.calls[0]!
    expect(url).toBe('https://app.example/api/internal/assistant/reread')
    expect(init.headers.Authorization).toBe('Bearer secret')
    expect(JSON.parse(init.body)).toEqual({ tenantId: job.tenantId, sourceId: job.sourceId })
  })

  it('a failure never throws; it is tried again a few times, and a site that is gone is finished', async () => {
    const down = vi.fn(async () => new Response('', { status: 503 })) as unknown as typeof fetch
    expect(await runAssistantJob({}, job, down)).toEqual({ ok: false, status: 503 })
    const unreachable = vi.fn(async () => {
      throw new Error('network')
    }) as unknown as typeof fetch
    expect(await runAssistantJob({}, job, unreachable)).toEqual({ ok: false, status: 0 })
    expect(afterFailure(503, 1)).toBe('retry')
    expect(afterFailure(0, 2)).toBe('retry')
    expect(afterFailure(503, REREAD_TRIES)).toBe('done')
    expect(afterFailure(404, 1)).toBe('done')
    expect(afterFailure(400, 1)).toBe('done')
  })
})
