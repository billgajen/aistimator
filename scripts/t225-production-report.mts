// T-225 (B2): the production services that a "charged on" setting could affect. READ ONLY: it runs
// ONE SELECT inside a transaction set to read only and changes no data. It prints ids and names
// only: no price, no customer, no words a business typed.
//
// What it lists: every service with a price line whose quantity is MEASURED FROM THE CUSTOMER'S
// PHOTOS (a work step whose quantity source is a photo measurement), in the service's own work
// steps or in its pricing rules. Those are the only lines the setting exists for. After T-225 each
// keeps today's behaviour (no setting: measured as it always was) until the business chooses.
//
//   production   the Supabase management API (token from the macOS keychain item "Supabase CLI",
//                never written anywhere), as the migration scripts do
//   --local      the local database (docker), to try the script itself
//
// Run from the repo root:   npx tsx scripts/t225-production-report.mts [--local]
import { execFileSync } from 'node:child_process'

const PROJECT_REF = 'ygsuzeveesgrafgpkrev'
const local = process.argv.includes('--local')

const MEASURED = (steps: string) => `(SELECT coalesce(jsonb_agg(jsonb_build_object('line', w ->> 'name', 'setting', w -> 'chargedOn' ->> 'basis')), '[]'::jsonb)
  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(${steps}) = 'array' THEN ${steps} ELSE '[]'::jsonb END) w
  WHERE w -> 'quantitySource' ->> 'type' = 'ai_signal' AND coalesce(w -> 'quantitySource' ->> 'signalKey', '') <> '')`
const QUERY = `
SELECT * FROM (
  SELECT s.id, s.name, s.active, s.tenant_id, t.name AS tenant_name, coalesce(t.is_demo, false) AS is_demo,
         ${MEASURED('s.work_steps')} AS own_lines,
         ${MEASURED("(SELECT r.rules_json -> 'workSteps' FROM service_pricing_rules r WHERE r.service_id = s.id LIMIT 1)")} AS rule_lines
  FROM services s JOIN tenants t ON t.id = s.tenant_id
) x WHERE jsonb_array_length(own_lines) > 0 OR jsonb_array_length(rule_lines) > 0
ORDER BY tenant_name, name`

interface Row { id: string; name: string; active: boolean; tenant_id: string; tenant_name: string; is_demo: boolean; own_lines: Array<{ line: string; setting: string | null }>; rule_lines: Array<{ line: string; setting: string | null }> }

function readRows(): Row[] {
  if (local) {
    const out = execFileSync('docker', ['exec', '-i', 'supabase_db_Estimator', 'psql', '-U', 'postgres', '-d', 'postgres', '-tA', '-v', 'ON_ERROR_STOP=1', '-c', `SELECT coalesce(json_agg(x), '[]'::json) FROM (${QUERY}) x`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 * 1024 * 1024 })
    return JSON.parse(out.trim()) as Row[]
  }
  const token = execFileSync('security', ['find-generic-password', '-s', 'Supabase CLI', '-w'], { encoding: 'utf8' }).trim()
  if (!token) throw new Error('Could not read the "Supabase CLI" token from the keychain')
  const body = JSON.stringify({ query: `BEGIN TRANSACTION READ ONLY; ${QUERY}; COMMIT;` })
  const out = execFileSync('curl', ['-sS', '-X', 'POST', `https://api.supabase.com/v1/projects/${PROJECT_REF}/database/query`, '-H', `Authorization: Bearer ${token}`, '-H', 'Content-Type: application/json', '--data-binary', '@-'], { input: body, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  const parsed = JSON.parse(out) as Row[] | { message?: string }
  if (!Array.isArray(parsed)) throw new Error(`The database did not answer with rows (${String((parsed as { message?: string }).message ?? 'no message').slice(0, 200)})`)
  return parsed
}

const rows = readRows()
console.log(`# Services with a price line measured from photos (${local ? 'the local database' : 'production'}): ${rows.length}`)
console.log('Each keeps today\'s behaviour until its business chooses what the line is charged on.\n')
console.log('| business (id) | service (id) | live | measured line(s) | setting today |')
console.log('|---|---|---|---|---|')
for (const r of rows) {
  const lines = r.own_lines.length > 0 ? r.own_lines : r.rule_lines
  console.log(`| ${r.tenant_name}${r.is_demo ? ' [demo]' : ''} (${r.tenant_id}) | ${r.name} (${r.id}) | ${r.active ? 'yes' : 'no'} | ${lines.map((l) => l.line).join('; ')} | ${lines.map((l) => l.setting ?? 'none').join('; ')} |`)
}
