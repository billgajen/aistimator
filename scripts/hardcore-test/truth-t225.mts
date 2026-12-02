// T-225 (B3, B4), by hand (not a check level): the measurement against the TRUE size, for both kinds
// of wall a business may charge on.
//
// For every drawn front (t225/fronts.mts: 13 fronts drawn to scale, the true whole wall and the true
// wall less its windows and doors both known), and `--repeats` times each:
//   today   the passes with NO setting on the price line (the request every existing service sends)
//   whole   the passes for a line charged on the whole wall
//   less    the passes for a line charged on the wall less windows and doors
//   and, for whole and for less, the senior review at the lower thinking setting (`--lower`, medium)
//   with the product's own 30-second cap, told the same setting.
// Reported: error against the true size of the wall being priced, time, cost; and whether the
// review made the figure closer to the truth than the passes it reviewed.
//
// REAL registry models, the tests' own key (GEMINI_API_KEY_TEST; it stops without it), through the
// worker's own functions and prompts: no server, no queue, no database. Nothing is switched on by it.
//
//   PLAYWRIGHT_DIR=$PWD/.checks/browser npx tsx scripts/hardcore-test/truth-t225.mts [--repeats 2] [--lower medium] [--only id,id] [--no-review]
//
// Cost: about $0.10 a front a repeat (about $2.60 at 2 repeats of 13).
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { requireTestModelKey } from '../checks/model-key.mjs'
import { drawnFixtures, type Fixture } from './t225/fronts.mts'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..')
const args = process.argv.slice(2)
const arg = (name: string) => {
  const i = args.indexOf(`--${name}`)
  return i > -1 ? args[i + 1] : undefined
}
const key = requireTestModelKey().gemini
const repeats = Math.max(1, Number(arg('repeats')) || 2)
const lower = arg('lower') ?? 'medium'
const withReview = !args.includes('--no-review')
// --kinds less,whole: only these kinds of passes are asked (the others are left out of the tables)
const kinds = (arg('kinds') ?? 'today,whole,less').split(',')
const CAP_MS = 30_000 // the product's cap on one review (DEFAULT_ADJUDICATION_TIMEOUT_MS)
const outDir = path.join(ROOT, 'scripts/hardcore-test/results/t225-truth')
mkdirSync(outDir, { recursive: true })

const { AiUsageMeter, resolveRegionContext, resolveReferenceObjects } = await import('../../packages/shared/src/index')
const { createAiClient } = await import('../../apps/worker/src/ai/factory')
const { measureQuantities, adjudicateMeasurement } = await import('../../apps/worker/src/ai/measurement')
const { paintingPack } = await import('../../apps/web/src/lib/vertical-packs/painting')

const service = paintingPack.services.find((s) => /exterior/i.test(s.name))!
const draft = service.draft
const step = draft.pricing.workSteps.find((s) => s.quantitySource?.type === 'ai_signal' && s.quantitySource.signalKey)!
const es = (draft.expectedSignals || []).find((e) => e.signalKey === step.quantitySource!.signalKey)
const base = { signalKey: step.quantitySource!.signalKey!, description: es?.description || `Quantity for "${step.name}"`, unit: es?.unit || step.unitLabel || 'unit' }
// the words for what is taken off are the template's own (the setting the business is asked for at setup)
const TAKEN_OFF = (step as { chargedOn?: { less?: string } }).chargedOn?.less ?? arg('less') ?? 'windows and doors'
const TARGETS = {
  today: base,
  whole: { ...base, chargedOn: { basis: 'whole' as const } },
  less: { ...base, chargedOn: { basis: 'less' as const, less: TAKEN_OFF } },
}
type Kind = keyof typeof TARGETS
const referenceObjects = resolveReferenceObjects(resolveRegionContext({ region: 'GB' }).region, draft.referenceObjects)
const envFor = (thinking?: string) => ({ GEMINI_API_KEY_TEST: key, ENVIRONMENT: 'development', ...(thinking && { AI_THINKING_ADJUDICATION: thinking }) }) as Record<string, string>

interface Cell { value: number | null; ms: number; cost: number; passes?: number[]; shares?: number[] }
interface Row { fixture: string; trueGross: number; trueNet: number; today: Cell; whole: Cell; less: Cell; wholeReview?: Cell; lessReview?: Cell }

async function metered<T>(run: (meter: InstanceType<typeof AiUsageMeter>) => Promise<T>) {
  const meter = new AiUsageMeter()
  const t0 = Date.now()
  const result = await run(meter).catch(() => null)
  return { result, ms: Date.now() - t0, cost: meter.summary().estimatedCostUsd }
}

async function passes(fixture: Fixture, kind: Kind) {
  const out = await metered((meter) => measureQuantities({ gemini: createAiClient('extraction_pass', envFor(), meter), images: fixture.images, targets: [TARGETS[kind]], passes: 3, referenceObjects, earlyStopCov: 0.15 }))
  const m = out.result?.[0] ?? null
  const cell: Cell = { value: m?.value ?? null, ms: out.ms, cost: out.cost, passes: m?.rawPasses.map((p) => Math.round(p.value * 10) / 10), shares: m?.rawPasses.map((p) => Math.round((p.entry.deductedShare ?? 0) * 100)) }
  return { cell, measured: m }
}

async function review(fixture: Fixture, kind: 'whole' | 'less', measured: NonNullable<Awaited<ReturnType<typeof passes>>['measured']>): Promise<Cell> {
  const scope = ['Which sides: Front only', `Storeys: ${fixture.storeys}`]
  const out = await metered((meter) => adjudicateMeasurement({ adjudicator: createAiClient('adjudication', envFor(lower), meter), images: fixture.images, target: TARGETS[kind], measured, customerScope: scope, timeoutMs: CAP_MS }))
  return { value: out.result?.value ?? null, ms: out.ms, cost: out.cost }
}

const only = arg('only')?.split(',')
const fixtures = await drawnFixtures(outDir, only)
if (args.includes('--draw-only')) {
  for (const f of fixtures) console.log(`${f.id}: true whole wall ${f.trueGross} ${f.unit}, less windows and doors ${f.trueNet} (${Math.round((1 - f.trueNet / f.trueGross) * 100)}% taken off)`)
  process.exit(0)
}
const rows: Row[] = []
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
for (const fixture of fixtures) {
  console.log(`\n== ${fixture.id}: ${fixture.what}. True whole wall ${fixture.trueGross} ${fixture.unit}; less windows and doors ${fixture.trueNet}`)
  for (let i = 0; i < repeats; i++) {
    // the three kinds of passes side by side (nine requests), then the two reviews side by side
    const none = { cell: { value: null, ms: 0, cost: 0 } as Cell, measured: null }
    const [today, whole, less] = await Promise.all([kinds.includes('today') ? passes(fixture, 'today') : none, kinds.includes('whole') ? passes(fixture, 'whole') : none, kinds.includes('less') ? passes(fixture, 'less') : none])
    const row: Row = { fixture: fixture.id, trueGross: fixture.trueGross, trueNet: fixture.trueNet, today: today.cell, whole: whole.cell, less: less.cell }
    if (withReview) {
      const [wr, lr] = await Promise.all([whole.measured ? review(fixture, 'whole', whole.measured) : null, less.measured ? review(fixture, 'less', less.measured) : null])
      if (wr) row.wholeReview = wr
      if (lr) row.lessReview = lr
    }
    rows.push(row)
    const show = (c?: Cell) => (c ? `${c.value ?? 'none'}${c.passes ? ` [${c.passes.join(', ')}]` : ''} ${(c.ms / 1000).toFixed(0)} s` : '-')
    console.log(`   today ${show(row.today)} | whole ${show(row.whole)} | less ${show(row.less)} (taken off ${row.less.shares?.join(', ')}%) | review whole ${show(row.wholeReview)} | review less ${show(row.lessReview)}`)
    writeFileSync(path.join(outDir, `rows-${stamp}.json`), JSON.stringify(rows, null, 1))
  }
}

// ---------------------------------------------------------------------------------------------
// The tables
// ---------------------------------------------------------------------------------------------
const pct = (value: number | null | undefined, truth: number) => (value === null || value === undefined ? null : ((value - truth) / truth) * 100)
const show = (p: number | null) => (p === null ? 'none' : `${p >= 0 ? '+' : ''}${p.toFixed(0)}%`)
const median = (list: number[]) => {
  if (list.length === 0) return NaN
  const s = [...list].sort((x, y) => x - y)
  return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2
}
const mean = (list: number[]) => (list.length ? list.reduce((x, y) => x + y, 0) / list.length : NaN)
const lines: string[] = []
const say = (line = '') => (lines.push(line), console.log(line))
const errs = (pick: (r: Row) => Cell | undefined, truth: (r: Row) => number) => rows.map((r) => pct(pick(r)?.value, truth(r))).filter((p): p is number => p !== null).map(Math.abs)
const stat = (list: number[]) => (list.length ? `${median(list).toFixed(0)}% (${mean(list).toFixed(0)}%, ${Math.max(...list).toFixed(0)}%)` : 'none')
const times = (pick: (r: Row) => Cell | undefined) => {
  const t = rows.map((r) => pick(r)?.ms).filter((n): n is number => typeof n === 'number')
  return t.length ? `${(median(t) / 1000).toFixed(0)} s (${(Math.max(...t) / 1000).toFixed(0)} s)` : 'none'
}
const cost = (pick: (r: Row) => Cell | undefined) => `$${mean(rows.map((r) => pick(r)?.cost).filter((n): n is number => typeof n === 'number')).toFixed(4)}`
const gross = (r: Row) => r.trueGross
const net = (r: Row) => r.trueNet

say(`\n# The measurement against the true size (${rows.length} measurements of ${fixtures.length} drawn fronts; what is taken off: "${TAKEN_OFF}"; review at "${lower}", capped at 30 s)`)
say('')
say('| front | true whole / less | today (no setting) | charged on the whole wall | charged on the wall less | review of whole | review of less |')
say('|---|---|---|---|---|---|---|')
for (const r of rows) {
  const cell = (c: Cell | undefined, truth: number) => (!c ? '-' : c.value === null ? 'no answer' : `${c.value} = ${show(pct(c.value, truth))}`)
  say(`| ${r.fixture} | ${r.trueGross} / ${r.trueNet} | ${r.today.value} = ${show(pct(r.today.value, r.trueGross))} of whole, ${show(pct(r.today.value, r.trueNet))} of less | ${cell(r.whole, r.trueGross)} | ${cell(r.less, r.trueNet)} | ${cell(r.wholeReview, r.trueGross)} | ${cell(r.lessReview, r.trueNet)} |`)
}
say('')
say('| error against the true size: median (mean, worst) | the wall priced is the WHOLE wall | the wall priced is the wall LESS windows and doors |')
say('|---|---|---|')
say(`| before: today's passes (no setting) | ${stat(errs((r) => r.today, gross))} | ${stat(errs((r) => r.today, net))} |`)
say(`| after: the passes told the setting | ${stat(errs((r) => r.whole, gross))} | ${stat(errs((r) => r.less, net))} |`)
if (withReview) say(`| after, with the senior review (${lower}) | ${stat(errs((r) => r.wholeReview, gross))} | ${stat(errs((r) => r.lessReview, net))} |`)
say('')
say('| | today | whole | less | review of whole | review of less |')
say('|---|---|---|---|---|---|')
say(`| time: median (slowest) | ${times((r) => r.today)} | ${times((r) => r.whole)} | ${times((r) => r.less)} | ${times((r) => r.wholeReview)} | ${times((r) => r.lessReview)} |`)
say(`| cost of one: mean | ${cost((r) => r.today)} | ${cost((r) => r.whole)} | ${cost((r) => r.less)} | ${cost((r) => r.wholeReview)} | ${cost((r) => r.lessReview)} |`)
if (withReview) {
  for (const [name, passesOf, reviewOf, truth] of [['whole', (r: Row) => r.whole, (r: Row) => r.wholeReview, gross], ['less', (r: Row) => r.less, (r: Row) => r.lessReview, net]] as const) {
    const both = rows.filter((r) => passesOf(r).value !== null && reviewOf(r)?.value != null)
    const closer = both.filter((r) => Math.abs(pct(reviewOf(r)!.value, truth(r))!) < Math.abs(pct(passesOf(r).value, truth(r))!) - 2).length
    const further = both.filter((r) => Math.abs(pct(reviewOf(r)!.value, truth(r))!) > Math.abs(pct(passesOf(r).value, truth(r))!) + 2).length
    const answered = rows.filter((r) => reviewOf(r)?.value != null && reviewOf(r)!.ms <= CAP_MS).length
    say(`\nReview of "${name}": closer to the truth than the passes by more than 2 points in ${closer}, further in ${further}, of ${both.length}; answered inside 30 s in ${answered} of ${rows.filter((r) => reviewOf(r)).length}.`)
  }
}
writeFileSync(path.join(outDir, `table-${stamp}.md`), lines.join('\n'))
writeFileSync(path.join(outDir, `rows-${stamp}.json`), JSON.stringify(rows, null, 1))
const total = rows.reduce((s, r) => s + [r.today, r.whole, r.less, r.wholeReview, r.lessReview].reduce((x, c) => x + (c?.cost ?? 0), 0), 0)
console.log(`\nWritten to ${path.join(outDir, `table-${stamp}.md`)}. The drawings are beside it. Cost of this run: $${total.toFixed(2)}`)
