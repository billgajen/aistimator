// T-222, with the REAL model: the compile cases of the ticket, through the real routes and the
// real worker (a setup job each), to prove two things the stand-in cannot: that the model, at the
// registry's thinking level, compiles them correctly, and how long each really takes.
//
//   1  window cleaning: per window, per door outside and inside, a minimum
//   2  alloy wheels: a price by wheel size
//   3  a 60-line price list (compiled in sections)
//
// For each: the job's time (asked every two seconds, as the page asks), the model calls made, and
// the result checked by the same rules as everywhere else: a working price, questions and prices
// that match, and worked examples from the real engine that come out above the minimum charge.
//
// It asks the model with the tests' own key only (GEMINI_API_KEY_TEST; the runner refuses
// otherwise). Local stack only. The words are made up: no business's data is used.
//
// Run by the checks:  node scripts/checks/run.mjs full --only t222live
import { h, finish } from './t201/harness.mts'
import { WHEELS_TEXT, WINDOWS_TEXT, compiled, runJob, sixtyLines, workedExamples } from './t222-kit.mts'
import { matchProblems } from '../../packages/shared/src/pricing-match'
import { hasWorkingPrice } from '../../packages/shared/src/working-price'
import { taskThinkingSetting } from '../../packages/shared/src/ai-models'

const { check, section, rows } = h
const RUNS = Number(process.env.T222_RUNS ?? 2)
const times: Array<{ what: string; ms: number; calls: number; retries: number; slowest: number }> = []
const stats = async (id: string) => ((await rows('setup_jobs', `id=eq.${id}&select=stats_json`))[0]?.stats_json ?? {}) as { calls?: number; retries?: number; slowestCallMs?: number; parts?: number; largestInputChars?: number }
let exit = 1

try {
  if (process.env.CHECK_LEVEL !== 'full') {
    console.log('This script is about the real model: it runs at the full level only.')
    check('run at the full level (node scripts/checks/run.mjs full --only t222live)', false)
    process.exit(finish())
  }
  const a = await h.business('t222live')
  console.log(`The registry's thinking level for the compile: ${taskThinkingSetting('compile')}`)

  // =========================================================================
  section('1. Window cleaning: per window, per door outside and inside, a minimum')
  // =========================================================================
  for (let run = 1; run <= RUNS; run++) {
    const job = await runJob(a.cookie, '/compile', { description: WINDOWS_TEXT, serviceName: 'Window Cleaning' })
    const result = compiled(job.job)
    const figures = job.job ? await stats(job.job.id) : {}
    times.push({ what: `window cleaning #${run}`, ms: job.ms, calls: figures.calls ?? 0, retries: figures.retries ?? 0, slowest: figures.slowestCallMs ?? 0 })
    check(`run ${run}: the job completes (${job.ms} ms, ${figures.calls} call${figures.calls === 1 ? '' : 's'}, ${figures.retries} retried)`, job.job?.status === 'done' && result !== null, job.job?.error)
    if (!result) continue
    const steps = result.updatedConfig.pricing.workSteps
    const costs = steps.map((s) => s.defaultCost).sort((x, y) => x - y)
    check(`run ${run}: the three stated prices are price lines (4, 5 and 6), and nothing was invented`, [4, 5, 6].every((n) => costs.includes(n)) && costs.every((n) => [4, 5, 6].includes(n)), steps.map((s) => [s.name, s.defaultCost]))
    check(`run ${run}: the minimum is the stated 45, and there is a working price`, result.updatedConfig.pricing.minimumCharge === 45 && result.priced && hasWorkingPrice({ minimumCharge: 45, workSteps: steps as never }), result.updatedConfig.pricing.minimumCharge)
    const errors = result.problems.filter((p) => p.kind === 'error')
    const sourceOf = (s: (typeof steps)[number]) => (s.quantitySource as { type?: string } | undefined)?.type
    check(`run ${run}: every price line has a quantity from a source that exists: a question, a photo measure or a sum`, errors.length === 0 && steps.every((s) => ['form_field', 'ai_signal', 'derived'].includes(sourceOf(s) ?? '')), { errors, sources: steps.map((s) => s.quantitySource) })
    console.log(`   run ${run}: quantities come from ${steps.map((s) => `${s.name} = ${sourceOf(s) === 'ai_signal' ? 'the photos' : sourceOf(s) === 'derived' ? 'a sum' : 'a question'}`).join('; ')}`)
    check(`run ${run}: no question is left that changes no price`, result.problems.filter((p) => p.kind === 'decide').length === 0 && matchProblems({ workSteps: steps as never, fields: result.updatedConfig.suggestedFields as never, multipliers: result.multipliers as never }).length === 0, result.problems)
    const mustAnswer = result.updatedConfig.suggestedFields.filter((f) => f.required).map((f) => f.fieldId)
    // item 17: a count must be answered, or the form requires one of a menu, or the PHOTOS supply the number (then a photo is required, and a missing number is asked about, never priced at zero or one)
    const fromPhotos = steps.some((s) => sourceOf(s) === 'ai_signal')
    const photosRequired = Number((result.updatedConfig.media as { minPhotos?: number }).minPhotos ?? 0) >= 1
    // T-223 (B1): photos are optional when every measured count can also be typed in. A customer who gives neither is
    // asked for it, and without a model to ask the quote waits for the business (verify-t223): never priced at one.
    const measuredKeys = steps.filter((s) => sourceOf(s) === 'ai_signal').map((s) => String((s.quantitySource as { signalKey?: string }).signalKey))
    const canBeTyped = measuredKeys.length > 0 && measuredKeys.every((key) => result.updatedConfig.suggestedFields.some((f) => f.type === 'number' && (f.fieldId === key || (f as { mapsToSignal?: string }).mapsToSignal === key)))
    check(`run ${run}: no count can be silently skipped: a required question, "at least one of", a required photo, or a count the photos measure that the customer can also type (asked for when neither is given)`, mustAnswer.length > 0 || result.menu.length > 0 || (fromPhotos && (photosRequired || canBeTyped)), { mustAnswer, menu: result.menu, fromPhotos, photosRequired, canBeTyped })
    const examples = await workedExamples(a.cookie, 'Window Cleaning', result)
    check(`run ${run}: the typical job comes out above the minimum charge (${examples?.[1]?.total})`, !!examples && examples[1]!.total > 45 && !examples[1]!.atMinimum, examples)
  }

  // =========================================================================
  section('2. Alloy wheels: a price by wheel size')
  // =========================================================================
  for (let run = 1; run <= RUNS; run++) {
    const job = await runJob(a.cookie, '/compile', { description: WHEELS_TEXT, serviceName: 'Alloy Wheel Refurbishment' })
    const result = compiled(job.job)
    const figures = job.job ? await stats(job.job.id) : {}
    times.push({ what: `wheels by size #${run}`, ms: job.ms, calls: figures.calls ?? 0, retries: figures.retries ?? 0, slowest: figures.slowestCallMs ?? 0 })
    check(`run ${run}: the job completes (${job.ms} ms, ${figures.calls} call${figures.calls === 1 ? '' : 's'}, ${figures.retries} retried)`, job.job?.status === 'done' && result !== null, job.job?.error)
    if (!result) continue
    const steps = result.updatedConfig.pricing.workSteps
    const costs = steps.map((s) => s.defaultCost)
    check(`run ${run}: both sizes have their own price (60 and 75), and nothing was invented`, costs.includes(60) && costs.includes(75) && costs.every((n) => n === 60 || n === 75), steps.map((s) => [s.name, s.defaultCost, s.when]))
    check(`run ${run}: there is a working price, and nothing that cannot work`, result.priced && result.problems.filter((p) => p.kind === 'error').length === 0, result.problems)
    const sizeQuestions = result.updatedConfig.suggestedFields.filter((f) => ['dropdown', 'radio'].includes(f.type))
    const undecided = result.problems.filter((p) => p.kind === 'decide')
    check(`run ${run}: THE POINT: the size is not a question that changes nothing. It decides which price applies`, undecided.length === 0 && (sizeQuestions.length === 0 || steps.some((s) => sizeQuestions.some((q) => (s.when as { fieldId?: string } | undefined)?.fieldId === q.fieldId))), { undecided, sizeQuestions: sizeQuestions.map((q) => q.fieldId), whens: steps.map((s) => s.when) })
    check(`run ${run}: the questions that decide the price are required`, result.updatedConfig.suggestedFields.filter((f) => ['dropdown', 'radio', 'number'].includes(f.type)).every((f) => f.required === true) || result.menu.length > 0, result.updatedConfig.suggestedFields.map((f) => [f.fieldId, f.required]))
    const examples = await workedExamples(a.cookie, 'Alloy Wheel Refurbishment', result)
    check(`run ${run}: the typical job comes out above the minimum charge (${examples?.[1]?.total}); the two examples differ`, !!examples && examples[1]!.total > 60 && !examples[1]!.atMinimum && examples[0]!.total !== examples[1]!.total, examples)
  }

  // =========================================================================
  section('3. A 60-line price list')
  // =========================================================================
  {
    const job = await runJob(a.cookie, '/compile', { description: sixtyLines(), serviceName: 'Event Hire' }, 280)
    const result = compiled(job.job)
    const figures = job.job ? await stats(job.job.id) : {}
    times.push({ what: '60-line price list', ms: job.ms, calls: figures.calls ?? 0, retries: figures.retries ?? 0, slowest: figures.slowestCallMs ?? 0 })
    check(`the job completes (${job.ms} ms; ${figures.parts} sections, ${figures.calls} calls, ${figures.retries} retried, largest input ${figures.largestInputChars} characters)`, job.job?.status === 'done' && result !== null, job.job?.error)
    check('it was compiled in sections, inside what the page waits', (result?.sections ?? 0) >= 3 && job.ms < 300_000, { sections: result?.sections, ms: job.ms })
    if (result) {
      const kept = result.updatedConfig.pricing.workSteps
      check('a service keeps ten lines; the rest are named as left out, none dropped in silence', kept.length === 10 && (result.leftOut?.lines.length ?? 0) >= 40, { kept: kept.length, leftOut: result.leftOut?.lines.length })
      check('the prices kept are prices from the list (11 to 70), not invented', kept.every((s) => s.defaultCost >= 11 && s.defaultCost <= 70), kept.map((s) => s.defaultCost))
      check('and nothing in the result cannot work', result.problems.filter((p) => p.kind === 'error').length === 0, result.problems)
    }
  }

  console.log('\nTimes with the real model (the job, as the page sees it; then the slowest single call):')
  for (const t of times) console.log(`   ${t.what.padEnd(26)} ${String(t.ms).padStart(6)} ms   ${t.calls} call${t.calls === 1 ? ' ' : 's'}  ${t.retries} retried   slowest call ${t.slowest} ms`)
  exit = finish()
} catch (error) {
  console.error('\nThe check stopped:', error instanceof Error ? `${error.name}: ${error.message}` : error)
  finish()
  exit = 1
}
process.exit(exit)
