// T-222 item 20: the production report. READ ONLY: it runs ONE SELECT, inside a transaction set to
// read only, and changes no data. It prints ids and names only: no price, no customer, no words a
// business typed.
//
// What it lists, by business and service, using the SAME shared functions the product uses (so the
// report and the product can never disagree about what "Not priced" means):
//   1. services that are ACTIVE without a working price (packages/shared/src/working-price.ts):
//      after T-222 the worker holds every request for these, and no price is sent
//   2. questions that feed no price and are not marked "information only" (pricing-match.ts)
//   3. price lines whose quantity or condition points at something the service does not have
//   4. active "menu" services (every price an optional count): the form will now require at
//      least one of those counts
//
// Where it reads from:
//   production   the Supabase management API (the token is read from the macOS keychain item
//                "Supabase CLI" and never written anywhere), as the migration scripts do
//   --local      the local database (docker), to try the script itself
//
// Run from the repo root:   npx tsx scripts/t222-production-report.mts [--local] [--all]
//   --all   also list services that are switched off (by default only what is live is listed in
//           1 and 4; 2 and 3 always list every service, live or not, and say which)
import { execFileSync } from 'node:child_process'
import { matchProblems, menuQuestions, type MatchField, type MatchStep } from '../packages/shared/src/pricing-match'
import { pricedSteps, serviceReadiness } from '../packages/shared/src/service-readiness'
import { workingPriceOf } from '../packages/shared/src/working-price'

const PROJECT_REF = 'ygsuzeveesgrafgpkrev'
const local = process.argv.includes('--local')
const all = process.argv.includes('--all')

// One SELECT. Names and ids, the pricing configuration (to be judged here, never printed), and
// which businesses are tests or the demo. No customer, no quote, no words typed about prices.
const QUERY = `
SELECT s.id, s.name, s.active, s.tenant_id, t.name AS tenant_name,
       coalesce(t.is_demo, false) AS is_demo,
       s.work_steps, s.expected_signals,
       s.draft_config -> 'suggestedFields' AS draft_fields,
       (SELECT r.rules_json FROM service_pricing_rules r WHERE r.service_id = s.id LIMIT 1) AS rules,
       (SELECT w.config_json -> 'fields' FROM widget_configs w WHERE w.service_id = s.id AND w.tenant_id = s.tenant_id LIMIT 1) AS form_fields,
       (SELECT count(*) FROM quotes q JOIN quote_requests qr ON qr.id = q.quote_request_id WHERE qr.service_id = s.id) AS quotes
FROM services s JOIN tenants t ON t.id = s.tenant_id
ORDER BY t.name, s.name`

interface Row {
  id: string
  name: string
  active: boolean
  tenant_id: string
  tenant_name: string
  is_demo: boolean
  work_steps: MatchStep[] | null
  expected_signals: Array<{ signalKey: string }> | null
  draft_fields: MatchField[] | null
  rules: (Record<string, unknown> & { workSteps?: MatchStep[]; multipliers?: never[] }) | null
  form_fields: MatchField[] | null
  quotes: number | string
}

function readRows(): Row[] {
  const readOnly = `BEGIN TRANSACTION READ ONLY; ${QUERY}; COMMIT;`
  if (local) {
    const out = execFileSync('docker', ['exec', '-i', 'supabase_db_Estimator', 'psql', '-U', 'postgres', '-d', 'postgres', '-tA', '-v', 'ON_ERROR_STOP=1', '-c', `SELECT coalesce(json_agg(x), '[]'::json) FROM (${QUERY}) x`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 * 1024 * 1024 })
    return JSON.parse(out.trim()) as Row[]
  }
  const token = execFileSync('security', ['find-generic-password', '-s', 'Supabase CLI', '-w'], { encoding: 'utf8' }).trim()
  if (!token) throw new Error('Could not read the "Supabase CLI" token from the keychain')
  // the management API answers the rows of the last statement that returns any
  const body = JSON.stringify({ query: readOnly })
  const out = execFileSync('curl', ['-sS', '-X', 'POST', `https://api.supabase.com/v1/projects/${PROJECT_REF}/database/query`, '-H', `Authorization: Bearer ${token}`, '-H', 'Content-Type: application/json', '--data-binary', '@-'], { input: body, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  const parsed = JSON.parse(out) as Row[] | { message?: string }
  if (!Array.isArray(parsed)) throw new Error(`The database did not answer with rows (${String((parsed as { message?: string }).message ?? 'no message').slice(0, 200)})`)
  return parsed
}

const rows = readRows()
const say = (line = '') => console.log(line)
const who = (row: Row) => `${row.tenant_name} (${row.tenant_id})${row.is_demo ? ' [the demo business]' : ''}`
const what = (row: Row) => `${row.name} (${row.id})${row.active ? '' : ' [switched off]'}`
const byBusiness = (list: Array<{ row: Row; lines: string[] }>) => {
  let last = ''
  for (const { row, lines } of list) {
    if (who(row) !== last) say(`\n  ${(last = who(row))}`)
    say(`    - ${what(row)}${Number(row.quotes) > 0 ? `   ${row.quotes} quote${Number(row.quotes) === 1 ? '' : 's'} so far` : ''}`)
    for (const line of lines) say(`        ${line}`)
  }
}

const judged = rows.map((row) => {
  const fields = (row.draft_fields ?? row.form_fields ?? []) as MatchField[]
  const input = { rules: row.rules, workSteps: row.work_steps, fields, expectedSignals: row.expected_signals ?? [] }
  const steps = pricedSteps(input)
  const problems = matchProblems({ workSteps: steps, fields, multipliers: row.rules?.multipliers ?? [], expectedSignals: row.expected_signals ?? [] })
  return {
    row,
    readiness: serviceReadiness(input),
    price: workingPriceOf({ ...(row.rules ?? {}), workSteps: steps }),
    hasFloor: Number((row.rules as { minimumCharge?: number } | null)?.minimumCharge ?? 0) > 0 || Number((row.rules as { baseFee?: number } | null)?.baseFee ?? 0) > 0,
    steps: steps.length,
    errors: problems.filter((p) => p.kind === 'error'),
    undecided: problems.filter((p) => p.kind === 'decide'),
    menu: menuQuestions({ workSteps: steps, fields }),
    fields,
  }
})

say(`T-222 item 20: ${local ? 'the LOCAL database' : 'PRODUCTION'}, read only, ${new Date().toISOString()}`)
say(`${rows.length} services of ${new Set(rows.map((r) => r.tenant_id)).size} businesses; ${rows.filter((r) => r.active).length} are switched on.`)

const unpriced = judged.filter((j) => j.price === 'none' && (all || j.row.active))
say(`\n1. ${all ? 'Services' : 'ACTIVE services'} without a working price: ${unpriced.length}`)
say('   (no price line, and no flat price confirmed. After T-222 every request for one is held for the business and no price is sent.)')
byBusiness(unpriced.map((j) => ({ row: j.row, lines: [j.steps === 0 ? (j.hasFloor ? 'no price line: only a minimum charge or a base fee' : 'no price line, and no minimum charge or base fee either') : `${j.steps} line${j.steps === 1 ? '' : 's'}, none with an amount of its own`] })))

const withUndecided = judged.filter((j) => j.undecided.length > 0)
say(`\n2. Questions that feed no price (and are not marked "information only"): ${withUndecided.reduce((n, j) => n + j.undecided.length, 0)} in ${withUndecided.length} services`)
say('   (a save of one of these services will ask for each to be decided; nothing changes for it until then.)')
byBusiness(withUndecided.map((j) => ({ row: j.row, lines: j.undecided.map((p) => (p.kind === 'decide' ? `question "${p.label}" (${p.fieldId})${p.choice ? `, a choice of ${p.options.length}` : ''}` : '')) })))

const withErrors = judged.filter((j) => j.errors.length > 0)
say(`\n3. Price lines with a missing source: ${withErrors.reduce((n, j) => n + j.errors.length, 0)} in ${withErrors.length} services`)
say('   (the quantity or the condition points at a question or a photo measure the service does not have.)')
byBusiness(withErrors.map((j) => ({ row: j.row, lines: j.errors.map((p) => (p.kind === 'error' ? `${p.name ? `line "${p.name}"${p.stepId ? ` (${p.stepId})` : ''}: ` : ''}${p.message.replace(/^"[^"]*" /, '')}` : '')) })))

const menus = judged.filter((j) => j.menu.length > 0 && (all || j.row.active) && j.price !== 'none')
say(`\n4. ${all ? 'Menu' : 'ACTIVE menu'} services (every price is an optional count): ${menus.length}`)
say('   (the form now requires at least one of the counts; a request with none of them is held, not sent at the minimum.)')
byBusiness(menus.map((j) => ({ row: j.row, lines: [`${j.menu.length} optional count${j.menu.length === 1 ? '' : 's'}: ${j.menu.map((id) => `"${j.fields.find((f) => f.fieldId === id)?.label ?? id}"`).join(', ')}`] })))

const live = judged.filter((j) => j.row.active)
say(`\nIn short: of ${live.length} services switched on, ${live.filter((j) => j.readiness.state === 'ready').length} are ready, ${live.filter((j) => j.readiness.state === 'not_priced').length} have no working price, ${live.filter((j) => j.readiness.state === 'check_questions').length} have a question or a line to put right.`)
