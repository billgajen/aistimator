// T-224: what each quote of a check run cost, how long it took and what it measured.
//
// READ ONLY, and LOCAL only: one SELECT against the local database (docker). It reads the quotes a
// real-model run made between two times and prints, for each: the business and service of the
// fixture, how many photos it had, the model calls by task, the cost at today's prices and at the
// prices from the registry's next price change, the time the worker took, and every value that was
// read or measured from the photos. `--json <file>` also writes the rows, so a run before a change
// and a run after it can be laid side by side (`--compare before.json after.json`).
//
//   npx tsx scripts/t224-cost-report.mts --since 2026-12-01T19:47:00Z [--until <time>] [--label before] [--json out.json]
//   npx tsx scripts/t224-cost-report.mts --compare before.json after.json
//
// Prices come from packages/shared/src/ai-models.json and nowhere else.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import registry from '../packages/shared/src/ai-models.json'

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`)
  return i > -1 ? process.argv[i + 1] : undefined
}

interface TaskUse {
  task: string
  model: string
  calls: number
  inputTokens: number
  outputTokens: number
  totalMs?: number
  estimatedCostUsd?: number | null
}
interface Row {
  id: string
  tenant: string
  service: string | null
  status: string
  created_at: string
  photos: number
  total: number | null
  grade: string | null
  usage: { calls: number; estimatedCostUsd: number; byTask: TaskUse[] } | null
  first_usage: { calls: number; estimatedCostUsd: number; byTask: TaskUse[] } | null
  timings: { totalMs?: number; stages?: Record<string, number>; busyRetries?: number } | null
  first_timings: { totalMs?: number; stages?: Record<string, number> } | null
  signals: Array<{ key: string; value: unknown; source?: string; confidence?: number }> | null
  vision: string | null
}

type Price = { inputPerMTok: number; outputPerMTok: number; next?: { from: string; inputPerMTok: number; outputPerMTok: number } }
const prices = (registry as unknown as { prices: Record<string, Price> }).prices

/** A model's cost for these tokens: at the listed price, or at the price after its next change */
function cost(model: string, input: number, output: number, later: boolean): number {
  const p = prices[model]
  if (!p) return 0
  const use = later && p.next ? p.next : p
  return (input * use.inputPerMTok + output * use.outputPerMTok) / 1_000_000
}

const usageCost = (usage: Row['usage'], later: boolean) => (usage?.byTask ?? []).reduce((sum, t) => sum + cost(t.model, t.inputTokens, t.outputTokens, later), 0)

function read(since: string, until: string): Row[] {
  const sql = `
    SELECT q.id, t.name AS tenant, s.name AS service, q.status, q.created_at,
           (SELECT count(*) FROM assets a WHERE a.quote_request_id = q.quote_request_id AND a.type = 'image')::int AS photos,
           (q.pricing_json ->> 'total')::numeric AS total,
           coalesce(q.pricing_json -> 'grade' ->> 'grade', q.pricing_json ->> 'grade') AS grade,
           q.pricing_trace_json -> 'aiUsage' AS usage,
           q.pricing_trace_json -> 'firstPass' -> 'aiUsage' AS first_usage,
           q.pricing_trace_json -> 'timings' AS timings,
           q.pricing_trace_json -> 'firstPassTimings' AS first_timings,
           q.signals_json -> 'signals' AS signals,
           q.pricing_trace_json ->> 'visionCopy' AS vision
    FROM quotes q JOIN tenants t ON t.id = q.tenant_id LEFT JOIN services s ON s.id = q.service_id
    WHERE q.created_at >= '${since}' AND q.created_at < '${until}' AND q.pricing_trace_json ? 'aiUsage'
    ORDER BY q.created_at`
  const out = execFileSync('docker', ['exec', '-i', 'supabase_db_Estimator', 'psql', '-U', 'postgres', '-d', 'postgres', '-tA', '-v', 'ON_ERROR_STOP=1', '-c', `BEGIN TRANSACTION READ ONLY; SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) FROM (${sql}) x; COMMIT;`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 * 1024 * 1024 })
  const line = out.split('\n').find((l) => l.trim().startsWith('['))
  return JSON.parse(line ?? '[]') as Row[]
}

const money = (n: number) => `$${n.toFixed(4)}`
const secs = (ms: number | undefined) => (ms === undefined ? '-' : `${(ms / 1000).toFixed(1)} s`)
/** What the photos gave: every value not typed by the customer */
const measured = (row: Row) => (row.signals ?? []).filter((s) => s.source !== 'form' && s.source !== 'customer')
const show = (v: unknown) => (typeof v === 'number' ? String(Math.round(v * 100) / 100) : String(v))
/** A fixture's name without the run's own letters and numbers, so two runs line up */
const fixture = (row: Row) => `${row.tenant.replace(/[0-9a-f]{6,}/gi, '').replace(/\s+\d+$/, '').trim()} / ${row.service ?? '(no service)'} / ${row.photos} photo${row.photos === 1 ? '' : 's'}`

function summary(rows: Row[], label: string) {
  const withPhotos = rows.filter((r) => r.photos > 0 && (r.usage?.byTask ?? []).some((t) => t.task === 'extraction_pass'))
  const avg = (list: number[]) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0)
  const all = (r: Row) => ({ calls: (r.first_usage ?? r.usage)?.calls ?? 0, now: usageCost(r.first_usage ?? r.usage, false), later: usageCost(r.first_usage ?? r.usage, true), ms: (r.first_timings ?? r.timings)?.totalMs ?? 0 })
  console.log(`\n## ${label}: ${rows.length} quotes, ${withPhotos.length} read from photos`)
  for (const [name, list] of [['every quote', rows], ['quotes read from photos', withPhotos], ['quotes with no photo read', rows.filter((r) => !withPhotos.includes(r))]] as const) {
    if (list.length === 0) continue
    const a = list.map(all)
    console.log(`  ${name}: ${list.length}; model calls ${avg(a.map((x) => x.calls)).toFixed(1)} a quote; cost ${money(avg(a.map((x) => x.now)))} a quote now, ${money(avg(a.map((x) => x.later)))} from the next price change; worker time ${secs(avg(a.map((x) => x.ms)))} a quote`)
  }
  const byTask = new Map<string, { calls: number; input: number; output: number; ms: number }>()
  for (const r of rows) for (const t of (r.first_usage ?? r.usage)?.byTask ?? []) {
    const key = `${t.task} (${t.model})`
    const e = byTask.get(key) ?? { calls: 0, input: 0, output: 0, ms: 0 }
    e.calls += t.calls
    e.input += t.inputTokens
    e.output += t.outputTokens
    e.ms += t.totalMs ?? 0
    byTask.set(key, e)
  }
  console.log('  by task (all quotes together): calls, tokens in, tokens out, cost now, cost later, seconds a call')
  for (const [key, e] of [...byTask].sort()) {
    const model = key.slice(key.indexOf('(') + 1, -1)
    console.log(`    ${key}: ${e.calls}, ${e.input}, ${e.output}, ${money(cost(model, e.input, e.output, false))}, ${money(cost(model, e.input, e.output, true))}, ${(e.ms / 1000 / Math.max(1, e.calls)).toFixed(1)}`)
  }
}

function list(rows: Row[]) {
  for (const r of rows) {
    const u = r.first_usage ?? r.usage
    const t = r.first_timings ?? r.timings
    console.log(`- ${fixture(r)} [${r.status}${r.grade ? `, grade ${r.grade}` : ''}${r.total !== null ? `, total ${r.total}` : ''}${r.vision ? `, photos read: ${r.vision}` : ''}]`)
    console.log(`    ${u?.calls ?? 0} calls, ${money(usageCost(u, false))} now, ${money(usageCost(u, true))} later, ${secs(t?.totalMs)}${t?.stages ? ` (${Object.entries(t.stages).filter(([, ms]) => ms >= 500).map(([k, ms]) => `${k} ${secs(ms)}`).join(', ')})` : ''}`)
    const m = measured(r)
    if (m.length) console.log(`    from the photos: ${m.map((s) => `${s.key}=${show(s.value)}${s.source ? ` (${s.source})` : ''}`).join('; ')}`)
  }
}

const compare = process.argv.indexOf('--compare')
if (compare > -1) {
  const before = JSON.parse(readFileSync(process.argv[compare + 1]!, 'utf8')) as Row[]
  const after = JSON.parse(readFileSync(process.argv[compare + 2]!, 'utf8')) as Row[]
  summary(before, 'before')
  summary(after, 'after')
  console.log('\n## each fixture, before -> after')
  const used = new Set<number>()
  for (const b of before) {
    const i = after.findIndex((a, at) => !used.has(at) && fixture(a) === fixture(b))
    const a = i > -1 ? after[i]! : null
    if (i > -1) used.add(i)
    const bu = b.first_usage ?? b.usage
    const au = a ? (a.first_usage ?? a.usage) : null
    console.log(`- ${fixture(b)}`)
    console.log(`    status ${b.status} -> ${a?.status ?? '(no such quote after)'}; total ${b.total ?? '-'} -> ${a?.total ?? '-'}; grade ${b.grade ?? '-'} -> ${a?.grade ?? '-'}`)
    console.log(`    calls ${bu?.calls ?? 0} -> ${au?.calls ?? '-'}; cost now ${money(usageCost(bu, false))} -> ${a ? money(usageCost(au, false)) : '-'}; cost later ${money(usageCost(bu, true))} -> ${a ? money(usageCost(au, true)) : '-'}; time ${secs((b.first_timings ?? b.timings)?.totalMs)} -> ${a ? secs((a.first_timings ?? a.timings)?.totalMs) : '-'}`)
    const keys = new Set([...measured(b).map((s) => s.key), ...(a ? measured(a).map((s) => s.key) : [])])
    for (const key of keys) {
      const bv = measured(b).find((s) => s.key === key)
      const av = a ? measured(a).find((s) => s.key === key) : undefined
      console.log(`    ${key}: ${bv ? show(bv.value) : '(none)'} -> ${av ? show(av.value) : '(none)'}`)
    }
  }
  const extra = after.filter((_, at) => !used.has(at))
  if (extra.length) console.log(`\n(${extra.length} quote${extra.length === 1 ? '' : 's'} after with no match before: ${extra.map(fixture).join(' | ')})`)
} else {
  const since = arg('since')
  if (!since) throw new Error('Say --since <time>, or --compare <before.json> <after.json>')
  const rows = read(since, arg('until') ?? '2999-01-01T00:00:00Z')
  summary(rows, arg('label') ?? 'run')
  console.log('')
  list(rows)
  const json = arg('json')
  if (json) writeFileSync(json, JSON.stringify(rows, null, 1))
}
