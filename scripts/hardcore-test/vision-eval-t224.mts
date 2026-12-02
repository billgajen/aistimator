// T-224, by hand (not a check level): does a cheaper setting read the same things from the same photos?
//
// It asks the REAL registry models, with the tests' own key (GEMINI_API_KEY_TEST, never
// production's), through the worker's own functions and prompts: no server, no queue, no database.
// Each run uses one setting (a thinking level per task, the originals or 1,280 px copies) and
// writes what was read, what it cost and how long it took; `--compare a.json b.json` lays two runs
// side by side. The same photos are read several times per setting, because one reading proves
// nothing: on today's settings the same house front measures 625 to 841 sq ft from run to run.
//
//   npx tsx scripts/hardcore-test/vision-eval-t224.mts --label today
//   npx tsx scripts/hardcore-test/vision-eval-t224.mts --label low --thinking extraction_pass=low,identification=low,adjudication=medium
//   npx tsx scripts/hardcore-test/vision-eval-t224.mts --label copies --copies
//   npx tsx scripts/hardcore-test/vision-eval-t224.mts --compare <today.json> <low.json>
//   options: --repeats 4 (readings of each fixture)   --only measure,signals,labels,senior   --senior 2 (senior reviews per fixture)
//
// Photos come from test-assets/ (git-ignored, on the owner's Mac only). The businesses are the
// product's own templates. Cost: about $0.30 a run at 4 repeats.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { requireTestModelKey } from '../checks/model-key.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..')
const args = process.argv.slice(2)
const arg = (name: string) => {
  const i = args.indexOf(`--${name}`)
  return i > -1 ? args[i + 1] : undefined
}

interface Reading {
  fixture: string
  kind: 'measure' | 'signals' | 'labels' | 'senior'
  /** what was read: a number for a measurement, words for a fact */
  values: Record<string, string | number | null>
  ms: number
  calls: number
  inputTokens: number
  outputTokens: number
  costUsd: number
  costLaterUsd: number
  failed?: string
}

const cmp = args.indexOf('--compare')
if (cmp > -1) {
  compare(JSON.parse(readFileSync(args[cmp + 1]!, 'utf8')), JSON.parse(readFileSync(args[cmp + 2]!, 'utf8')))
  process.exit(0)
}

// E3: the tests' own key or nothing (it stops here with one sentence when the key is not set). Never production's.
const key = requireTestModelKey().gemini
const label = arg('label') ?? 'run'
const repeats = Math.max(1, Number(arg('repeats')) || 4)
const only = new Set((arg('only') ?? 'measure,signals,labels,senior').split(','))
const copies = args.includes('--copies')
// how many of each fixture's measurements also get the senior review (--senior 6 for a run about the review itself)
const seniorRuns = Math.max(0, Number(arg('senior') ?? 2))
const thinking = Object.fromEntries((arg('thinking') ?? '').split(',').filter(Boolean).map((pair) => { const [task, level] = pair.split('='); return [`AI_THINKING_${task!.toUpperCase()}`, level!] }))
// The worker's own settings: the tests' key, outside production, and this run's thinking levels
const env = { GEMINI_API_KEY_TEST: key, ENVIRONMENT: 'development', ...thinking } as Record<string, string>

const { AiUsageMeter, resolveRegionContext, resolveReferenceObjects, estimateCostUsd, resolveThinkingLevel, resolveModelRoute } = await import('../../packages/shared/src/index')
const { createAiClient } = await import('../../apps/worker/src/ai/factory')
const { measureQuantities, adjudicateMeasurement } = await import('../../apps/worker/src/ai/measurement')
const { extractStructuredSignals } = await import('../../apps/worker/src/ai/signals')
const { identificationTargets, identifyFromLabels } = await import('../../apps/worker/src/ai/identification')
const { paintingPack } = await import('../../apps/web/src/lib/vertical-packs/painting')
const { paintingPackUS } = await import('../../apps/web/src/lib/vertical-packs/painting-us')
const { listPacks } = await import('../../apps/web/src/lib/vertical-packs/index')

const outDir = path.join(ROOT, 'scripts/hardcore-test/results/t224-vision')
mkdirSync(path.join(outDir, 'copies'), { recursive: true })

type Image = { mimeType: string; base64: string }
function photos(dir: string, files?: string[]): Image[] {
  const abs = path.join(ROOT, dir)
  if (!existsSync(abs)) throw new Error(`The photos are not here: ${dir} (they are on the owner's Mac only)`)
  const names = (files ?? readdirSync(abs).filter((n) => /\.(jpe?g|png|webp)$/i.test(n)).sort()).slice(0, 5)
  return names.map((name) => {
    let file = path.join(abs, name)
    if (copies) {
      // a 1,280 px JPEG, as the upload makes (the longest side; never enlarged)
      const out = path.join(outDir, 'copies', `${dir.replace(/[^a-z0-9]+/gi, '_')}_${name.replace(/\.[^.]+$/, '')}.jpg`)
      if (!existsSync(out)) execFileSync('sips', ['-Z', '1280', '-s', 'format', 'jpeg', '-s', 'formatOptions', '85', file, '--out', out], { stdio: 'pipe' })
      file = out
    }
    const type = /\.png$/i.test(file) ? 'image/png' : /\.webp$/i.test(file) ? 'image/webp' : 'image/jpeg'
    return { mimeType: type, base64: readFileSync(file).toString('base64') }
  })
}

const later = (model: string, input: number, output: number) => estimateCostUsd(model, input, output, new Date('2027-06-01T00:00:00Z')) ?? 0
async function metered<T>(run: (meter: InstanceType<typeof AiUsageMeter>) => Promise<T>): Promise<{ result: T | null; failed?: string } & Pick<Reading, 'ms' | 'calls' | 'inputTokens' | 'outputTokens' | 'costUsd' | 'costLaterUsd'>> {
  const meter = new AiUsageMeter()
  const t0 = Date.now()
  let result: T | null = null
  let failed: string | undefined
  try {
    result = await run(meter)
  } catch (error) {
    failed = error instanceof Error ? error.name : 'error'
  }
  const sum = meter.summary()
  return { result, failed, ms: Date.now() - t0, calls: sum.calls, inputTokens: sum.inputTokens, outputTokens: sum.outputTokens, costUsd: sum.estimatedCostUsd, costLaterUsd: sum.byTask.reduce((s, t) => s + later(t.model, t.inputTokens, t.outputTokens), 0) }
}

const readings: Reading[] = []
const say = (line: string) => console.log(line)
const packService = (pack: typeof paintingPack, name: RegExp) => {
  const found = pack.services.find((s) => name.test(s.name))
  if (!found) throw new Error(`No such template service: ${name}`)
  return found
}

// ---- 1 and 2: measuring a house front (the templates' own exterior service, both regions), and its senior review
const HOUSES = [
  { fixture: 'house front, GB template', pack: paintingPack, region: 'GB', dir: 'test-assets/hardcore/S01-painting' },
  { fixture: 'house front, US template', pack: paintingPackUS, region: 'US', dir: 'test-assets/hardcore/S01-painting' },
] as const
for (const house of HOUSES) {
  const service = packService(house.pack, /exterior/i)
  const draft = service.draft
  const steps = draft.pricing.workSteps.filter((s) => s.quantitySource?.type === 'ai_signal' && s.quantitySource.signalKey)
  const targets = steps.map((step) => {
    const es = (draft.expectedSignals || []).find((e) => e.signalKey === step.quantitySource!.signalKey)
    return { signalKey: step.quantitySource!.signalKey!, description: es?.description || `Quantity for "${step.name}"`, unit: es?.unit || step.unitLabel || 'unit' }
  })
  const images = photos(house.dir)
  const referenceObjects = resolveReferenceObjects(resolveRegionContext({ region: house.region }).region, draft.referenceObjects)
  if (only.has('measure')) {
    for (let i = 0; i < repeats; i++) {
      const m = await metered((meter) => measureQuantities({ gemini: createAiClient('extraction_pass', env, meter), images, targets, passes: 3, referenceObjects, earlyStopCov: 0.15 }))
      // every pass's own value, not only the median: more readings for the same money
      const values: Reading['values'] = {}
      for (const q of m.result ?? []) {
        values[q.signalKey] = q.value
        q.rawPasses.forEach((p, at) => (values[`${q.signalKey} pass ${at + 1}`] = Math.round(p.value * 10) / 10))
      }
      readings.push({ fixture: house.fixture, kind: 'measure', values, ms: m.ms, calls: m.calls, inputTokens: m.inputTokens, outputTokens: m.outputTokens, costUsd: m.costUsd, costLaterUsd: m.costLaterUsd, ...(m.failed && { failed: m.failed }) })
      say(`measure  ${house.fixture}  ${JSON.stringify(values)}  ${(m.ms / 1000).toFixed(1)} s  $${m.costUsd.toFixed(4)}`)
      // the senior review of that measurement (the request a disagreement or a large job sends)
      const first = (m.result ?? [])[0]
      if (only.has('senior') && first && i < seniorRuns) {
        const target = targets.find((t) => t.signalKey === first.signalKey)!
        const s = await metered((meter) => adjudicateMeasurement({ adjudicator: createAiClient('adjudication', env, meter), images, target, measured: first, customerScope: ['Which sides: Front only', 'Storeys: 2'], timeoutMs: 120_000 }))
        readings.push({ fixture: house.fixture, kind: 'senior', values: { [first.signalKey]: s.result?.value ?? null, 'pass median it reviewed': first.value }, ms: s.ms, calls: s.calls, inputTokens: s.inputTokens, outputTokens: s.outputTokens, costUsd: s.costUsd, costLaterUsd: s.costLaterUsd, ...((s.failed || !s.result) && { failed: s.failed ?? 'no answer' }) })
        say(`senior   ${house.fixture}  ${s.result?.value ?? 'no answer'} (median ${first.value})  ${(s.ms / 1000).toFixed(1)} s  $${s.costUsd.toFixed(4)}`)
      }
    }
  }
  if (only.has('signals')) {
    for (let i = 0; i < repeats; i++) {
      const s = await metered((meter) =>
        extractStructuredSignals(createAiClient('extraction_pass', env, meter)!, images, {
          serviceName: service.name,
          serviceDescription: service.description,
          scopeIncludes: draft.scope.included,
          scopeExcludes: draft.scope.excluded,
          customerNotes: 'Please repaint the front of our two-storey house. The paint is peeling in places. Front wall only.',
          expectedSignals: draft.expectedSignals,
        })
      )
      const values: Reading['values'] = {}
      for (const sig of s.result?.structured?.signals ?? []) if (typeof sig.value !== 'object') values[sig.key] = sig.value as string | number
      readings.push({ fixture: house.fixture, kind: 'signals', values, ms: s.ms, calls: s.calls, inputTokens: s.inputTokens, outputTokens: s.outputTokens, costUsd: s.costUsd, costLaterUsd: s.costLaterUsd, ...(s.failed && { failed: s.failed }) })
      say(`signals  ${house.fixture}  ${JSON.stringify(values)}  ${(s.ms / 1000).toFixed(1)} s  $${s.costUsd.toFixed(4)}`)
    }
  }
}

// ---- 3: reading labels and nameplates (the templates that carry them). Always the ORIGINAL photo.
if (only.has('labels') && !copies) {
  const LABELS = [
    { fixture: 'water heater label', service: /water heater/i, dir: 'test-assets/hardcore2/T140-labels', files: ['water-heater-label.jpg'] },
    { fixture: 'air conditioner plate', service: /central ac|air condition/i, dir: 'test-assets/hardcore2/T140-labels', files: ['ac-plate.jpg'] },
    { fixture: 'furnace plate', service: /furnace/i, dir: 'test-assets/hardcore2/T140-labels', files: ['furnace-plate.jpg'] },
  ]
  const all = listPacks().flatMap((p) => p.services)
  for (const item of LABELS) {
    const service = all.find((s) => item.service.test(s.name) && identificationTargets(s.draft.expectedSignals).length > 0)
    if (!service) { say(`labels   ${item.fixture}: no template reads a label for it; left out`); continue }
    const idTargets = identificationTargets(service.draft.expectedSignals)
    const images = photos(item.dir, item.files)
    for (let i = 0; i < repeats; i++) {
      const r = await metered((meter) => identifyFromLabels({ ai: createAiClient('identification', env, meter), images, targets: idTargets, timeoutMs: 60_000 }))
      const values: Reading['values'] = {}
      for (const t of idTargets) values[t.signalKey] = (r.result?.resolved.find((x) => x.signalKey === t.signalKey)?.value as string | number | undefined) ?? null
      readings.push({ fixture: item.fixture, kind: 'labels', values, ms: r.ms, calls: r.calls, inputTokens: r.inputTokens, outputTokens: r.outputTokens, costUsd: r.costUsd, costLaterUsd: r.costLaterUsd, ...((r.failed || r.result?.failed) && { failed: r.failed ?? String(r.result?.failed) }) })
      say(`labels   ${item.fixture}  ${JSON.stringify(values)}  ${(r.ms / 1000).toFixed(1)} s  $${r.costUsd.toFixed(4)}`)
    }
  }
}

const settings = Object.fromEntries((['extraction_pass', 'identification', 'adjudication'] as const).map((task) => [task, `${resolveModelRoute(task, env).model}, thinking ${resolveThinkingLevel(task, resolveModelRoute(task, env).model, env) ?? 'the provider default'}`]))
const file = path.join(outDir, `${label}.json`)
writeFileSync(file, JSON.stringify({ label, photos: copies ? '1,280 px copies' : 'originals', settings, readings }, null, 1))
say(`\n${readings.length} readings, $${readings.reduce((s, r) => s + r.costUsd, 0).toFixed(3)} in all. Written to ${file}`)

interface Run { label: string; photos: string; settings: Record<string, string>; readings: Reading[] }
function compare(a: Run, b: Run) {
  const out = (line = '') => console.log(line)
  out(`A = ${a.label} (${a.photos}; ${Object.entries(a.settings).map(([t, s]) => `${t}: ${s}`).join('; ')})`)
  out(`B = ${b.label} (${b.photos}; ${Object.entries(b.settings).map(([t, s]) => `${t}: ${s}`).join('; ')})`)
  const groups = [...new Set([...a.readings, ...b.readings].map((r) => `${r.kind}|${r.fixture}`))]
  const stat = (list: number[]) => {
    if (list.length === 0) return 'none'
    const s = [...list].sort((x, y) => x - y)
    const median = s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2
    return `median ${Math.round(median * 10) / 10}, ${s[0]} to ${s[s.length - 1]}, n=${s.length}`
  }
  const avg = (list: number[]) => (list.length ? list.reduce((x, y) => x + y, 0) / list.length : 0)
  for (const group of groups) {
    const [kind, fixture] = group.split('|') as [Reading['kind'], string]
    const ra = a.readings.filter((r) => r.kind === kind && r.fixture === fixture)
    const rb = b.readings.filter((r) => r.kind === kind && r.fixture === fixture)
    out(`\n${kind}: ${fixture}`)
    const keys = [...new Set([...ra, ...rb].flatMap((r) => Object.keys(r.values)))].filter((k) => kind !== 'measure' || / pass \d+$/.test(k) === false)
    for (const key of keys) {
      const va = ra.map((r) => r.values[key]).filter((v) => v !== undefined)
      const vb = rb.map((r) => r.values[key]).filter((v) => v !== undefined)
      const numeric = [...va, ...vb].every((v) => typeof v === 'number')
      if (numeric && kind !== 'labels') out(`  ${key}: A ${stat(va as number[])}  |  B ${stat(vb as number[])}`)
      else out(`  ${key}: A ${tally(va)}  |  B ${tally(vb)}`)
    }
    if (kind === 'measure') {
      // every single pass of every reading: the widest sample there is
      const passes = (rs: Reading[]) => rs.flatMap((r) => Object.entries(r.values).filter(([k, v]) => / pass \d+$/.test(k) && typeof v === 'number').map(([, v]) => v as number))
      out(`  every pass: A ${stat(passes(ra))}  |  B ${stat(passes(rb))}`)
    }
    const failed = (rs: Reading[]) => rs.filter((r) => r.failed).length
    out(`  a reading: A ${(avg(ra.map((r) => r.ms)) / 1000).toFixed(1)} s, $${avg(ra.map((r) => r.costUsd)).toFixed(4)} now, $${avg(ra.map((r) => r.costLaterUsd)).toFixed(4)} later, ${Math.round(avg(ra.map((r) => r.outputTokens)))} tokens out, ${failed(ra)} failed of ${ra.length}  |  B ${(avg(rb.map((r) => r.ms)) / 1000).toFixed(1)} s, $${avg(rb.map((r) => r.costUsd)).toFixed(4)} now, $${avg(rb.map((r) => r.costLaterUsd)).toFixed(4)} later, ${Math.round(avg(rb.map((r) => r.outputTokens)))} tokens out, ${failed(rb)} failed of ${rb.length}`)
  }
}
function tally(values: unknown[]): string {
  const counts = new Map<string, number>()
  for (const v of values) counts.set(String(v), (counts.get(String(v)) ?? 0) + 1)
  return [...counts].sort((x, y) => y[1] - x[1]).map(([v, n]) => `${v} ×${n}`).join(', ') || 'none'
}
