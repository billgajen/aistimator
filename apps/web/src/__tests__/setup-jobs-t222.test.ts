/**
 * T-222 items 2 and 3, on the web app's side: a route writes a job and answers at once.
 *   - one press of a button is one job (the same request name again is the same job);
 *   - a worker that cannot be reached fails the job there and then, in plain words;
 *   - a page is only ever given the result, or a code and a plain sentence;
 *   - a job nobody finished is answered as failed, so no page waits for ever.
 * The database and the worker are stand-ins.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SETUP_JOB_MESSAGES } from '@qolumns/shared'

const worker = vi.hoisted(() => ({ answer: { success: true } as { success?: boolean } | null, asked: [] as Array<{ path: string; body: Record<string, unknown> }>, sync: true }))
vi.mock('@/lib/queue', () => ({
  askWorker: vi.fn(async (path: string, body: Record<string, unknown>) => {
    worker.asked.push({ path, body })
    return worker.answer
  }),
  isSyncProcessing: () => worker.sync,
}))
vi.mock('@/lib/supabase/server', () => ({ createAdminClient: () => ({}) }))

import { deleteOldSetupJobs, jobView, markSetupJobSeen, openJobInSlot, readSetupJob, startSetupJob } from '@/lib/setup-jobs'

type Row = Record<string, unknown>

/** `setup_jobs`, in memory, behind the calls the library makes */
function fakeDb(rows: Row[] = []) {
  let made = 0
  const from = () => {
    const filters: Array<(row: Row) => boolean> = []
    let patch: Row | null = null
    let inserting: Row | null = null
    let deleting = false
    let limit = Infinity
    let newestFirst = false
    const run = (): Row[] => {
      if (inserting) {
        if (rows.some((row) => row.tenant_id === inserting!.tenant_id && row.request_key === inserting!.request_key)) return []
        const row = { id: `sjob_made_up_${++made}`, status: 'queued', slot: null, result_json: null, error_code: null, error_message: null, seen_at: null, created_at: new Date().toISOString(), ...inserting }
        rows.push(row)
        return [row]
      }
      let found = rows.filter((row) => filters.every((keep) => keep(row)))
      if (deleting) {
        for (const row of found) rows.splice(rows.indexOf(row), 1)
        return found
      }
      if (patch) for (const row of found) Object.assign(row, patch)
      if (newestFirst) found = [...found].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
      return found.slice(0, limit)
    }
    const builder: Record<string, unknown> = {
      select: () => builder,
      insert: (values: Row) => ((inserting = values), builder),
      update: (values: Row) => ((patch = values), builder),
      delete: () => ((deleting = true), builder),
      eq: (key: string, value: unknown) => (filters.push((row) => row[key] === value), builder),
      is: (key: string, value: unknown) => (filters.push((row) => (row[key] ?? null) === value), builder),
      gte: (key: string, value: string) => (filters.push((row) => String(row[key]) >= value), builder),
      lt: (key: string, value: string) => (filters.push((row) => String(row[key]) < value), builder),
      order: () => ((newestFirst = true), builder),
      limit: (n: number) => ((limit = n), builder),
      single: async () => {
        const found = run()
        return found[0] ? { data: found[0], error: null } : { data: null, error: { code: '23505' } }
      },
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      then: (resolve: (value: { data: Row[]; error: null }) => unknown) => resolve({ data: run(), error: null }),
    }
    return builder
  }
  return { db: { from } as never, rows }
}

const start = (db: never, over: Record<string, unknown> = {}) => startSetupJob({ tenantId: 'tnt_made_up_1', userId: 'user-1', kind: 'compile', input: { description: '4 per window' }, requestKey: 'req_0123456789abcdef', ...over } as never, db)

beforeEach(() => {
  worker.answer = { success: true }
  worker.asked = []
  worker.sync = true
})

describe('T-222: a route writes the job, hands it to the worker and answers at once', () => {
  it('the row is written for the business, and the worker is told its id and nothing of the request', async () => {
    const { db, rows } = fakeDb()
    const job = await start(db, { slot: 'setup:pricing:0' })
    expect(job).toMatchObject({ kind: 'compile', status: 'queued', slot: 'setup:pricing:0', result: null, error: null })
    expect(rows[0]).toMatchObject({ tenant_id: 'tnt_made_up_1', created_by: 'user-1', kind: 'compile', request_key: 'req_0123456789abcdef', input_json: { description: '4 per window' } })
    expect(worker.asked).toEqual([{ path: '/setup/job', body: { jobId: job.id, tenantId: 'tnt_made_up_1', mode: 'direct' } }])
  })

  it('in production the job goes on the queue', async () => {
    worker.sync = false
    await start(fakeDb().db)
    expect(worker.asked[0]!.body.mode).toBe('queue')
  })

  it('the same press again (a double click, a request sent twice) is the same job: one row, the worker asked once', async () => {
    const { db, rows } = fakeDb()
    const first = await start(db)
    const second = await start(db)
    expect(second.id).toBe(first.id)
    expect(rows).toHaveLength(1)
    expect(worker.asked).toHaveLength(1)
    // another business's same name is another job
    const other = await start(db, { tenantId: 'tnt_another_one' })
    expect(other.id).not.toBe(first.id)
    // a page that sends no usable name still gets a job (it is simply never found again by name)
    const unnamed = await start(db, { requestKey: 'x' })
    expect(unnamed.id).not.toBe(first.id)
    expect(String(rows.at(-1)!.request_key)).toMatch(/^srv_[a-f0-9]{32}$/)
  })

  it('a worker that cannot be reached fails the job at once, in plain words: no page waits for a job nobody is doing', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    worker.answer = null
    const { db, rows } = fakeDb()
    const job = await start(db)
    expect(job).toMatchObject({ status: 'failed', error: { code: 'ai_not_configured', message: SETUP_JOB_MESSAGES.ai_not_configured }, result: null })
    expect(rows[0]).toMatchObject({ status: 'failed' })
    // the log names the job, and nothing of what the business typed
    expect(quiet.mock.calls.flat().join(' ')).not.toContain('per window')
    quiet.mockRestore()
  })

  it('a slot that is not a plain name is not kept', async () => {
    const { db, rows } = fakeDb()
    await start(db, { slot: '<script>alert(1)</script>' })
    expect(rows[0]!.slot).toBeNull()
  })
})

describe('T-222: what a page is told about a job', () => {
  const row = (over: Row = {}) => ({ id: 'sjob_1', tenant_id: 'tnt_1', kind: 'compile', status: 'working', slot: null, result_json: null, error_code: null, error_message: null, created_at: '2026-12-01T12:00:00.000Z', ...over }) as never
  const at = (minutes: number) => Date.parse('2026-12-01T12:00:00.000Z') + minutes * 60_000

  it('working: no result, no error. Done: the result. Failed: the code and the sentence the worker wrote', () => {
    expect(jobView(row(), at(1))).toMatchObject({ status: 'working', result: null, error: null })
    expect(jobView(row({ status: 'done', result_json: { priced: true } }), at(1))).toMatchObject({ status: 'done', result: { priced: true }, error: null })
    expect(jobView(row({ status: 'failed', error_code: 'timeout', error_message: SETUP_JOB_MESSAGES.timeout }), at(1))).toMatchObject({ status: 'failed', result: null, error: { code: 'timeout', message: SETUP_JOB_MESSAGES.timeout } })
    // a failed row with no sentence, or a code that is not one of ours, still gets a plain sentence
    expect(jobView(row({ status: 'failed', error_code: 'something_else' }), at(1)).error).toEqual({ code: 'ai_failed', message: SETUP_JOB_MESSAGES.ai_failed })
  })

  it('a job nobody finished is answered as failed ("lost") after seven minutes, whatever its row says; a finished one is never', () => {
    expect(jobView(row({ status: 'queued' }), at(8))).toMatchObject({ status: 'failed', error: { code: 'lost', message: SETUP_JOB_MESSAGES.lost } })
    expect(jobView(row({ status: 'working', result_json: { half: 'made' } }), at(8))).toMatchObject({ status: 'failed', result: null })
    expect(jobView(row({ status: 'done', result_json: { priced: true } }), at(600)).status).toBe('done')
  })

  it('the view carries nothing but what a page needs: no input, no figures of the run, no business id', () => {
    expect(Object.keys(jobView(row({ stats_json: { ms: 1 }, input_json: { description: 'x' } }), at(1))).sort()).toEqual(['createdAt', 'error', 'id', 'kind', 'result', 'slot', 'status'])
  })
})

describe('T-222: a job is one business’s own, is found again after a reload, and goes after 7 days', () => {
  const now = Date.parse('2026-12-01T12:00:00.000Z')
  const made = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString()
  const rows = () => [
    { id: 'sjob_old____1', tenant_id: 'tnt_1', kind: 'compile', status: 'done', slot: 'setup:pricing:0', result_json: { n: 1 }, seen_at: null, created_at: made(20) },
    { id: 'sjob_new____2', tenant_id: 'tnt_1', kind: 'compile', status: 'done', slot: 'setup:pricing:0', result_json: { n: 2 }, seen_at: null, created_at: made(2) },
    { id: 'sjob_theirs_3', tenant_id: 'tnt_2', kind: 'compile', status: 'done', slot: 'setup:pricing:0', result_json: { n: 3 }, seen_at: null, created_at: made(1) },
    { id: 'sjob_stale__4', tenant_id: 'tnt_1', kind: 'compile', status: 'done', slot: 'setup:services', result_json: { n: 4 }, seen_at: null, created_at: made(90) },
  ]

  it('another business’s job is not found, by id or by place', async () => {
    const { db } = fakeDb(rows())
    expect(await readSetupJob('tnt_1', 'sjob_theirs_3', db)).toBeNull()
    expect((await readSetupJob('tnt_2', 'sjob_theirs_3', db))!.id).toBe('sjob_theirs_3')
    expect(await readSetupJob('tnt_1', "x'; drop table", db)).toBeNull()
    expect((await openJobInSlot('tnt_1', 'setup:pricing:0', db, now))!.id).toBe('sjob_new____2')
  })

  it('after a reload the newest job in a place is offered, until the page has used it; an old one is not', async () => {
    const { db } = fakeDb(rows())
    expect(await markSetupJobSeen('tnt_1', 'sjob_new____2', db)).toBe(true)
    expect((await openJobInSlot('tnt_1', 'setup:pricing:0', db, now))!.id).toBe('sjob_old____1')
    // marking it a second time is still "yes, it is yours and it is marked"
    expect(await markSetupJobSeen('tnt_1', 'sjob_new____2', db)).toBe(true)
    // marking another business's job does nothing, and says "not yours"; so does an id that is no job
    expect(await markSetupJobSeen('tnt_2', 'sjob_old____1', db)).toBe(false)
    expect(await markSetupJobSeen('tnt_1', 'none_0000000000', db)).toBe(false)
    expect((await openJobInSlot('tnt_1', 'setup:pricing:0', db, now))!.id).toBe('sjob_old____1')
    expect(await openJobInSlot('tnt_1', 'setup:services', db, now)).toBeNull() // made 90 minutes ago
    expect(await openJobInSlot('tnt_1', 'not a slot!', db, now)).toBeNull()
  })

  it('rows older than 7 days are deleted by the daily job; newer ones stay', async () => {
    const old = [{ id: 'a', tenant_id: 't', created_at: new Date(now - 8 * 86_400_000).toISOString() }, { id: 'b', tenant_id: 't', created_at: new Date(now - 6 * 86_400_000).toISOString() }]
    const { db, rows: left } = fakeDb(old)
    expect(await deleteOldSetupJobs(db, 7, new Date(now))).toBe(1)
    expect(left.map((row) => row.id)).toEqual(['b'])
  })
})
