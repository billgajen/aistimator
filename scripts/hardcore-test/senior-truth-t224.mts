// T-224, by hand (not a check level): is the senior review closer to the TRUTH than the passes it reviews?
//
// The question the owner asked: compare against the true size, not against today's output, for
//   (a) the estimate today: the two or three passes' median (the review runs past its 30 s cap and
//       its answer is discarded),
//   (b) the review at today's setting, given the time it needs to finish,
//   (c) the review at a lower thinking setting, which finishes inside 30 s.
//
// WHAT THE TRUTH IS HERE. No photo in test-assets has a recorded true size: they are photos of
// unknown houses, and verify-t148 sends no photo at all. So this script DRAWS house fronts to an
// exact scale (a brick wall with 75 mm courses, a standard door, windows, a roof above the eaves, a
// wheelie bin), and the true wall area is the drawing's own. That is a real ground truth, of a
// drawing: it says which of (a), (b), (c) reads a known wall best, not how any of them does on a
// real photo in bad light. To run the same comparison on real photos whose size IS known, give a
// file: `--fixtures <file.json>` = [{ "id", "photos": ["path", …], "trueGross": 52.3, "trueNet":
// 44.1, "storeys": 2, "unit": "sqm" }].
//
// It asks the REAL registry models with the tests' own key (GEMINI_API_KEY_TEST; it stops without
// it), through the worker's own functions and prompts: no server, no queue, no database. Nothing
// is switched on or changed by it.
//
//   PLAYWRIGHT_DIR=$PWD/.checks/browser npx tsx scripts/hardcore-test/senior-truth-t224.mts [--repeats 3] [--lower medium] [--fixtures file.json]
//
// Cost: about $1.50 at 3 repeats of 5 drawings (the review at today's setting is the dear part).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { requireTestModelKey } from '../checks/model-key.mjs'
import { browserDeps } from './browser.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..')
const args = process.argv.slice(2)
const arg = (name: string) => {
  const i = args.indexOf(`--${name}`)
  return i > -1 ? args[i + 1] : undefined
}
const key = requireTestModelKey().gemini
const repeats = Math.max(1, Number(arg('repeats')) || 3)
const lower = arg('lower') ?? 'medium'
const CAP_MS = 30_000 // the product's cap on one review (DEFAULT_ADJUDICATION_TIMEOUT_MS)
const outDir = path.join(ROOT, 'scripts/hardcore-test/results/t224-senior-truth')
mkdirSync(outDir, { recursive: true })

const { AiUsageMeter, resolveRegionContext, resolveReferenceObjects } = await import('../../packages/shared/src/index')
const { createAiClient } = await import('../../apps/worker/src/ai/factory')
const { measureQuantities, adjudicateMeasurement, decideAdjudication } = await import('../../apps/worker/src/ai/measurement')
const { paintingPack } = await import('../../apps/web/src/lib/vertical-packs/painting')

// ---------------------------------------------------------------------------------------------
// The drawings. Everything in metres; 1 m = 90 px. Truth = the numbers below, nothing else.
// ---------------------------------------------------------------------------------------------
interface Opening { x: number; y: number; w: number; h: number; kind: 'door' | 'window' }
interface Front { id: string; what: string; width: number; height: number; storeys: number; openings: Opening[] }
const DOOR = { w: 0.76, h: 1.98 } // the region's own reference sizes (packages/shared/src/regions/gb.ts)
const win = (x: number, sill: number, w = 1.2, h = 1.05): Opening => ({ x, y: sill, w, h, kind: 'window' })
const door = (x: number): Opening => ({ x, y: 0, w: DOOR.w, h: DOOR.h, kind: 'door' })
const FRONTS: Front[] = [
  { id: 'bungalow', what: 'a one-storey front, 9.0 m wide and 2.6 m to the eaves', width: 9.0, height: 2.6, storeys: 1, openings: [door(4.1), win(1.2, 0.9, 1.8), win(6.2, 0.9, 1.8)] },
  { id: 'terrace', what: 'a two-storey terraced front, 5.2 m wide and 5.3 m to the eaves', width: 5.2, height: 5.3, storeys: 2, openings: [door(0.7), win(2.6, 0.9, 1.6), win(0.6, 3.5), win(3.0, 3.5)] },
  { id: 'semi', what: 'a two-storey front, 7.4 m wide and 5.4 m to the eaves', width: 7.4, height: 5.4, storeys: 2, openings: [door(3.3), win(0.8, 0.9, 1.6), win(5.0, 0.9, 1.6), win(0.9, 3.6), win(3.1, 3.6), win(5.2, 3.6)] },
  { id: 'detached', what: 'a two-storey front, 11.0 m wide and 5.6 m to the eaves', width: 11.0, height: 5.6, storeys: 2, openings: [door(5.1), win(1.0, 0.9, 2.0), win(7.8, 0.9, 2.0), win(1.2, 3.7), win(4.9, 3.7), win(8.2, 3.7)] },
  { id: 'townhouse', what: 'a three-storey front, 6.0 m wide and 8.2 m to the eaves', width: 6.0, height: 8.2, storeys: 3, openings: [door(0.9), win(3.2, 0.9, 1.6), win(0.8, 3.6), win(3.6, 3.6), win(0.8, 6.3), win(3.6, 6.3)] },
]
const grossOf = (f: Front) => Math.round(f.width * f.height * 10) / 10
const netOf = (f: Front) => Math.round((f.width * f.height - f.openings.reduce((s, o) => s + o.w * o.h, 0)) * 10) / 10

function svgOf(f: Front): { svg: string; w: number; h: number } {
  const S = 90
  const pad = 2.2 // metres of ground, sky and garden around the house
  const roof = 1.6
  const W = Math.round((f.width + pad * 2) * S)
  const H = Math.round((f.height + roof + pad * 1.4) * S)
  const gx = pad * S
  const gy = H - 0.9 * S // the ground line
  const px = (m: number) => Math.round(m * S * 100) / 100
  let courses = ''
  // a course (brick and mortar) every 75 mm; alternate rows are offset by half a brick
  for (let i = 1; i * 0.075 < f.height; i++) courses += `<line x1="${gx}" x2="${gx + px(f.width)}" y1="${gy - px(i * 0.075)}" y2="${gy - px(i * 0.075)}" stroke="#7d4a3a" stroke-width="0.9"/>`
  let joints = ''
  for (let row = 0; row * 0.075 < f.height; row++) {
    const off = row % 2 ? 0.1125 : 0
    for (let x = off; x < f.width; x += 0.225) joints += `<line x1="${gx + px(x)}" x2="${gx + px(x)}" y1="${gy - px(row * 0.075)}" y2="${gy - px(Math.min(f.height, (row + 1) * 0.075))}" stroke="#7d4a3a" stroke-width="0.7"/>`
  }
  const openings = f.openings
    .map((o) => {
      const x = gx + px(o.x)
      const y = gy - px(o.y + o.h)
      return o.kind === 'door'
        ? `<rect x="${x}" y="${y}" width="${px(o.w)}" height="${px(o.h)}" fill="#2f4a3c" stroke="#f2efe6" stroke-width="5"/><circle cx="${x + px(o.w) - 9}" cy="${y + px(o.h) / 2}" r="3.5" fill="#d8c27a"/>`
        : `<rect x="${x}" y="${y}" width="${px(o.w)}" height="${px(o.h)}" fill="#a9c4d6" stroke="#f2efe6" stroke-width="5"/><line x1="${x + px(o.w) / 2}" x2="${x + px(o.w) / 2}" y1="${y}" y2="${y + px(o.h)}" stroke="#f2efe6" stroke-width="3"/>`
    })
    .join('')
  const eavesY = gy - px(f.height)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
    <rect width="${W}" height="${H}" fill="#cfe1ee"/>
    <rect x="0" y="${gy}" width="${W}" height="${H - gy}" fill="#8aa37b"/>
    <rect x="${gx + px(f.openings.find((o) => o.kind === 'door')!.x) - 20}" y="${gy}" width="${px(DOOR.w) + 40}" height="${H - gy}" fill="#b9b3a6"/>
    <polygon points="${gx - 30},${eavesY} ${gx + px(f.width) + 30},${eavesY} ${gx + px(f.width) - px(1.2)},${eavesY - px(roof)} ${gx + px(1.2)},${eavesY - px(roof)}" fill="#4d4f55"/>
    <rect x="${gx}" y="${eavesY}" width="${px(f.width)}" height="${px(f.height)}" fill="#a8634d"/>
    ${courses}${joints}${openings}
    <rect x="${gx - 20}" y="${eavesY - 6}" width="${px(f.width) + 40}" height="10" fill="#e9e6dc"/>
    <g transform="translate(${gx + px(f.width) + 40}, ${gy - px(1.07)})"><rect width="${px(0.58)}" height="${px(1.07)}" rx="6" fill="#3d5a44"/><rect y="-6" width="${px(0.58)}" height="10" rx="3" fill="#2c4233"/></g>
  </svg>`
  return { svg, w: W, h: H }
}

type Image = { mimeType: string; base64: string }
interface Fixture { id: string; what: string; images: Image[]; trueGross: number; trueNet: number; storeys: number; unit: string }

async function drawnFixtures(): Promise<Fixture[]> {
  const { chromium } = browserDeps()
  const browser = await chromium.launch()
  const out: Fixture[] = []
  try {
    for (const f of FRONTS) {
      const { svg, w, h } = svgOf(f)
      const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 })
      await page.setContent(`<html><body style="margin:0">${svg}</body></html>`)
      const file = path.join(outDir, `${f.id}.png`)
      await page.screenshot({ path: file, type: 'png' })
      await page.close()
      out.push({ id: f.id, what: f.what, images: [{ mimeType: 'image/png', base64: readFileSync(file).toString('base64') }], trueGross: grossOf(f), trueNet: netOf(f), storeys: f.storeys, unit: 'sqm' })
    }
  } finally {
    await browser.close()
  }
  return out
}

function givenFixtures(file: string): Fixture[] {
  const list = JSON.parse(readFileSync(file, 'utf8')) as Array<{ id: string; photos: string[]; trueGross: number; trueNet?: number; storeys?: number; unit?: string }>
  return list.map((item) => ({
    id: item.id,
    what: `${item.photos.length} photo(s), true size given by the owner`,
    images: item.photos.map((p) => {
      const abs = path.isAbsolute(p) ? p : path.join(ROOT, p)
      if (!existsSync(abs)) throw new Error(`No such photo: ${p}`)
      return { mimeType: /\.png$/i.test(abs) ? 'image/png' : /\.webp$/i.test(abs) ? 'image/webp' : 'image/jpeg', base64: readFileSync(abs).toString('base64') }
    }),
    trueGross: item.trueGross,
    trueNet: item.trueNet ?? item.trueGross,
    storeys: item.storeys ?? 2,
    unit: item.unit ?? 'sqm',
  }))
}

// ---------------------------------------------------------------------------------------------
// The three cases, through the worker's own code
// ---------------------------------------------------------------------------------------------
const service = paintingPack.services.find((s) => /exterior/i.test(s.name))!
const draft = service.draft
const step = draft.pricing.workSteps.find((s) => s.quantitySource?.type === 'ai_signal' && s.quantitySource.signalKey)!
const es = (draft.expectedSignals || []).find((e) => e.signalKey === step.quantitySource!.signalKey)
const target = { signalKey: step.quantitySource!.signalKey!, description: es?.description || `Quantity for "${step.name}"`, unit: es?.unit || step.unitLabel || 'unit' }
const referenceObjects = resolveReferenceObjects(resolveRegionContext({ region: 'GB' }).region, draft.referenceObjects)
const envFor = (thinking?: string) => ({ GEMINI_API_KEY_TEST: key, ENVIRONMENT: 'development', ...(thinking && { AI_THINKING_ADJUDICATION: thinking }) }) as Record<string, string>

interface Row {
  fixture: string
  trueGross: number
  trueNet: number
  /** would the product have called the review for this measurement, and why */
  called: string
  a: { value: number | null; ms: number; cost: number; passes: number[] }
  b: { value: number | null; ms: number; cost: number; within30: boolean }
  c: { value: number | null; ms: number; cost: number; within30: boolean }
}

async function metered<T>(run: (meter: InstanceType<typeof AiUsageMeter>) => Promise<T>) {
  const meter = new AiUsageMeter()
  const t0 = Date.now()
  const result = await run(meter).catch(() => null)
  return { result, ms: Date.now() - t0, cost: meter.summary().estimatedCostUsd }
}

const fixtures = arg('fixtures') ? givenFixtures(arg('fixtures')!) : await drawnFixtures()
const rows: Row[] = []
if (args.includes('--draw-only')) {
  for (const f of fixtures) console.log(`${f.id}: true wall ${f.trueGross} ${f.unit}, less openings ${f.trueNet}`)
  process.exit(0)
}
for (const fixture of fixtures) {
  console.log(`\n== ${fixture.id}: ${fixture.what}. True wall ${fixture.trueGross} ${fixture.unit}; less openings ${fixture.trueNet}`)
  const scope = ['Which sides: Front only', `Storeys: ${fixture.storeys}`]
  for (let i = 0; i < repeats; i++) {
    const a = await metered((meter) => measureQuantities({ gemini: createAiClient('extraction_pass', envFor(), meter), images: fixture.images, targets: [target], passes: 3, referenceObjects, earlyStopCov: 0.15 }))
    const m = a.result?.[0]
    if (!m) {
      console.log('   the passes measured nothing: left out')
      continue
    }
    const decision = decideAdjudication({ cov: m.cov, passesUsed: m.passesUsed, provisionalValue: m.value * (step.defaultCost ?? 0) })
    // (b) today's setting, with the time it needs; (c) the lower setting, inside the product's cap
    const b = await metered((meter) => adjudicateMeasurement({ adjudicator: createAiClient('adjudication', envFor(), meter), images: fixture.images, target, measured: m, customerScope: scope, timeoutMs: 180_000 }))
    const c = await metered((meter) => adjudicateMeasurement({ adjudicator: createAiClient('adjudication', envFor(lower), meter), images: fixture.images, target, measured: m, customerScope: scope, timeoutMs: CAP_MS }))
    const row: Row = {
      fixture: fixture.id,
      trueGross: fixture.trueGross,
      trueNet: fixture.trueNet,
      called: decision.shouldAdjudicate ? String(decision.reason) : 'no',
      a: { value: m.value, ms: a.ms, cost: a.cost, passes: m.rawPasses.map((p) => Math.round(p.value * 10) / 10) },
      b: { value: b.result?.value ?? null, ms: b.ms, cost: b.cost, within30: b.ms <= CAP_MS },
      c: { value: c.result?.value ?? null, ms: c.ms, cost: c.cost, within30: c.ms <= CAP_MS && Boolean(c.result) },
    }
    rows.push(row)
    console.log(`   passes ${row.a.passes.join(', ')} -> (a) ${row.a.value}   (b) ${row.b.value ?? 'no answer'} in ${(row.b.ms / 1000).toFixed(0)} s, $${row.b.cost.toFixed(3)}   (c) ${row.c.value ?? 'no answer'} in ${(row.c.ms / 1000).toFixed(0)} s, $${row.c.cost.toFixed(3)}   [the product would call the review: ${row.called}]`)
  }
}

// ---------------------------------------------------------------------------------------------
// The table
// ---------------------------------------------------------------------------------------------
const pct = (value: number | null, truth: number) => (value === null ? null : ((value - truth) / truth) * 100)
const show = (p: number | null) => (p === null ? 'none' : `${p >= 0 ? '+' : ''}${p.toFixed(0)}%`)
const median = (list: number[]) => {
  if (list.length === 0) return NaN
  const s = [...list].sort((x, y) => x - y)
  return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2
}
const mean = (list: number[]) => (list.length ? list.reduce((x, y) => x + y, 0) / list.length : NaN)
const lines: string[] = []
const say = (line = '') => (lines.push(line), console.log(line))
say(`\n# Senior review against the true size (${rows.length} measurements of ${fixtures.length} fronts; lower setting = ${lower})`)
say('Error is against the wall less its openings ("paintable", the template\'s own word); the figure in brackets is against the whole wall.')
say('')
say('| front | true (less openings / whole) | (a) passes\' median | (b) review, today\'s setting | (c) review, lower setting |')
say('|---|---|---|---|---|')
for (const r of rows) {
  const cell = (v: number | null) => (v === null ? 'no answer' : `${v} = ${show(pct(v, r.trueNet))} (${show(pct(v, r.trueGross))})`)
  say(`| ${r.fixture} | ${r.trueNet} / ${r.trueGross} | ${cell(r.a.value)} | ${cell(r.b.value)}, ${(r.b.ms / 1000).toFixed(0)} s${r.b.within30 ? '' : ' (past 30 s)'}, $${r.b.cost.toFixed(3)} | ${cell(r.c.value)}, ${(r.c.ms / 1000).toFixed(0)} s, $${r.c.cost.toFixed(3)} |`)
}
const abs = (pick: (r: Row) => number | null, truth: (r: Row) => number) => rows.map((r) => pct(pick(r), truth(r))).filter((p): p is number => p !== null).map(Math.abs)
say('')
say('| | (a) passes\' median | (b) review, today\'s setting | (c) review, lower setting |')
say('|---|---|---|---|')
for (const [name, truth] of [['less openings', (r: Row) => r.trueNet], ['whole wall', (r: Row) => r.trueGross]] as const) {
  const A = abs((r) => r.a.value, truth), B = abs((r) => r.b.value, truth), C = abs((r) => r.c.value, truth)
  say(`| error against the true size, ${name}: median (mean, worst) | ${median(A).toFixed(0)}% (${mean(A).toFixed(0)}%, ${Math.max(...A).toFixed(0)}%) | ${median(B).toFixed(0)}% (${mean(B).toFixed(0)}%, ${Math.max(...B).toFixed(0)}%) | ${median(C).toFixed(0)}% (${mean(C).toFixed(0)}%, ${Math.max(...C).toFixed(0)}%) |`)
}
const closer = (x: (r: Row) => number | null, y: (r: Row) => number | null) => rows.filter((r) => x(r) !== null && y(r) !== null && Math.abs(pct(x(r), r.trueNet)!) < Math.abs(pct(y(r), r.trueNet)!) - 2).length
say(`| closer to the truth than (a) by more than 2 points / further by more than 2 points | | ${closer((r) => r.b.value, (r) => r.a.value)} / ${closer((r) => r.a.value, (r) => r.b.value)} of ${rows.filter((r) => r.b.value !== null).length} | ${closer((r) => r.c.value, (r) => r.a.value)} / ${closer((r) => r.a.value, (r) => r.c.value)} of ${rows.filter((r) => r.c.value !== null).length} |`)
say(`| answered | ${rows.length} of ${rows.length} | ${rows.filter((r) => r.b.value !== null).length}, of which ${rows.filter((r) => r.b.value !== null && r.b.within30).length} inside 30 s | ${rows.filter((r) => r.c.value !== null).length} inside 30 s |`)
say(`| time: median (slowest) | ${(median(rows.map((r) => r.a.ms)) / 1000).toFixed(0)} s (${(Math.max(...rows.map((r) => r.a.ms)) / 1000).toFixed(0)} s) for the passes | ${(median(rows.map((r) => r.b.ms)) / 1000).toFixed(0)} s (${(Math.max(...rows.map((r) => r.b.ms)) / 1000).toFixed(0)} s) | ${(median(rows.map((r) => r.c.ms)) / 1000).toFixed(0)} s (${(Math.max(...rows.map((r) => r.c.ms)) / 1000).toFixed(0)} s) |`)
say(`| cost of one: mean | $${mean(rows.map((r) => r.a.cost)).toFixed(4)} for the passes | $${mean(rows.map((r) => r.b.cost)).toFixed(4)} | $${mean(rows.map((r) => r.c.cost)).toFixed(4)} |`)
say(`\nThe product would have called the review for ${rows.filter((r) => r.called !== 'no').length} of these ${rows.length} measurements (${[...new Set(rows.map((r) => r.called))].join(', ')}).`)
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
writeFileSync(path.join(outDir, `table-${stamp}.md`), lines.join('\n'))
writeFileSync(path.join(outDir, `rows-${stamp}.json`), JSON.stringify(rows, null, 1))
console.log(`\nWritten to ${path.join(outDir, `table-${stamp}.md`)}. The drawings are beside it. Cost of this run: $${rows.reduce((s, r) => s + r.a.cost + r.b.cost + r.c.cost, 0).toFixed(2)}`)
