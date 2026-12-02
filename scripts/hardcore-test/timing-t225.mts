// T-225: the timing table of the ground rule ("no delay"). By hand, real model, the tests' own key.
//
// Run (servers started with the tests' own key, e.g. `node scripts/checks/run.mjs full --only t169 --keep-servers`):
//   npx tsx scripts/hardcore-test/timing-t225.mts --label before --runs 6
//
// Three kinds of quote, the same fixtures every run, one after another (never side by side, so a run
// never slows itself down):
//   none      the painting template's interior service, three rooms, no photo
//   read      the same service with two photos: the photos are read, nothing is measured
//   measured  the exterior service (GB and US templates) with the two house-front photos: measured.
//             Its price line carries NO "charged on" setting, as every service made before T-225:
//             this is the like-for-like line of the table.
//   set       (--kinds none,read,measured,set) the same service as the template now makes it, its
//             line charged on the whole wall (T-225, B1): what a business that signs up today gets
// For each quote: time from the request to the first settled price as the customer waits for it, the
// worker's own time and stages (pricing_trace_json.timings), the model calls, and the total.
// It only talks to the servers over HTTP and reads the local database, so the same script times an
// older checkout's servers: the template data it sends is this checkout's.
//
// THE TESTS' OWN MODEL KEY ONLY. This script stops at once unless GEMINI_API_KEY_TEST is in
// apps/web/.env.local and in apps/worker/.dev.vars. The local worker then asks with it by itself; the
// web app reads GEMINI_API_KEY, so START THE WEB APP THROUGH `node scripts/checks/with-test-key.mjs`
// (the check runner's servers with --keep-servers are started that way). This script cannot see into
// a running server.
import path from 'node:path'
import { mkdirSync } from 'node:fs'
import {
  ROOT, loadEnv, makeSupabase, sessionCookieHeader, http, expectOk, pollQuote, shortId,
  collectAssets, uploadAssets, saveJson, runStamp,
} from './lib.mjs'
import { paintingPack } from '../../apps/web/src/lib/vertical-packs/painting'
import { paintingPackUS } from '../../apps/web/src/lib/vertical-packs/painting-us'
import { requireTestModelKey } from '../checks/model-key.mjs'

requireTestModelKey({ servers: true })
const args = process.argv.slice(2)
const argValue = (name: string, fallback: string) => {
  const i = args.indexOf(name)
  return i >= 0 && args[i + 1] ? args[i + 1]! : fallback
}
const label = argValue('--label', 'run')
const runs = Number(argValue('--runs', '6'))
const kinds = argValue('--kinds', 'none,read,measured').split(',')

const cfg = loadEnv()
const sb = makeSupabase(cfg)
const outDir = path.join(ROOT, 'scripts/hardcore-test/results', `${runStamp()}-timing-${label}-${shortId()}`)
mkdirSync(outDir, { recursive: true })

type Row = Record<string, unknown>
type Pack = typeof paintingPack
const REGION = {
  GB: { pack: paintingPack as Pack, currency: 'GBP', taxRate: 0.2, postcode: 'SW1A 1AA', storeysField: 'storeys' },
  US: { pack: paintingPackUS as Pack, currency: 'USD', taxRate: 0.0825, postcode: '78701', storeysField: 'stories' },
} as const

interface Business { region: 'GB' | 'US'; tenantKey: string; authed: Record<string, string>; services: Record<string, string> }

async function makeBusiness(region: 'GB' | 'US'): Promise<Business> {
  const r = REGION[region]
  const runId = shortId()
  const business = `Timing ${region} Painters`
  const email = `owner+timing-${region.toLowerCase()}-${runId}@hardcore.test`
  const password = `Hardcore-${runId}-Aa1!`
  const user = await sb.createUser(email, password, business)
  const session = await sb.signIn(email, password)
  const authed = { Cookie: sessionCookieHeader(cfg, session) }
  const setupRes = await http('POST', `${cfg.appUrl}/api/auth/setup-tenant`, { headers: authed, body: { businessName: business } })
  const tenantId = setupRes.ok
    ? setupRes.json.tenantId
    : (await sb.select('user_profiles', `id=eq.${user.id}&select=tenant_id`))[0].tenant_id
  expectOk('tenant PUT', await http('PUT', `${cfg.appUrl}/api/tenant`, {
    headers: authed,
    body: { region, currency: r.currency, taxEnabled: true, taxRate: r.taxRate, serviceAreaMode: 'none', serviceAreaValues: [] },
  }))
  // more than ten requests come from one business: it needs a plan row (the usage counter is exact, T-180)
  await sb.insert('subscriptions', { tenant_id: tenantId, plan_id: region === 'GB' ? 'plan_pro' : 'plan_us_pro', status: 'active', current_period_start: new Date().toISOString() })
  const site = await sb.insert('tenant_sites', { tenant_id: tenantId, domain: 'localhost', tenant_key: `tkey_${runId}${shortId()}${shortId()}`, is_active: true })
  const services: Record<string, string> = {}
  for (const [key, pattern] of [['interior', /interior/i], ['exterior', /exterior/i], ...(kinds.includes('set') ? [['exteriorSet', /exterior/i] as const] : [])] as const) {
    const svcDef = r.pack.services.find((s) => pattern.test(s.name))
    if (!svcDef) throw new Error(`${region} template has no ${key} service`)
    // 'exterior' is the service as it was made before T-225: its measured line says nothing of what it is charged on
    const bare = (steps: typeof svcDef.draft.pricing.workSteps) => steps.map((step) => { const { chargedOn: _a, chargedOnChoice: _b, ...rest } = step as typeof step & { chargedOn?: unknown; chargedOnChoice?: unknown }; return rest as typeof step })
    const d = key === 'exterior' ? { ...svcDef.draft, pricing: { ...svcDef.draft.pricing, workSteps: bare(svcDef.draft.pricing.workSteps) } } : svcDef.draft
    const svc = expectOk(`create ${key}`, await http('POST', `${cfg.appUrl}/api/services`, {
      headers: authed,
      body: {
        name: key === 'exteriorSet' ? `${svcDef.name} (set)` : svcDef.name,
        description: svcDef.description,
        documentTypeDefault: 'instant_estimate',
        scopeIncludes: d.scope.included,
        scopeExcludes: d.scope.excluded,
        defaultAssumptions: d.scope.assumptions,
        mediaConfig: { minPhotos: key === 'interior' ? 0 : 1, maxPhotos: d.media.maxPhotos, photoGuidance: d.media.photoGuidance, requiredAngles: [] },
        workSteps: d.pricing.workSteps,
        expectedSignals: d.expectedSignals,
        pricingRules: {
          baseFee: d.pricing.baseFee,
          minimumCharge: d.pricing.minimumCharge,
          addons: svcDef.addons || [],
          multipliers: svcDef.multipliers || [],
          workSteps: d.pricing.workSteps,
        },
        draftConfig: d,
      },
    }))
    services[key] = svc.service.id
  }
  return { region, tenantKey: site.tenant_key, authed, services }
}

async function answersFor(b: Business, serviceId: string, description: string) {
  const r = REGION[b.region]
  const widgetCfg = expectOk('widget config', await http('GET', `${cfg.appUrl}/api/public/widget/config?tenantKey=${b.tenantKey}&fresh=1`))
  const fields = [...(widgetCfg.globalFields || []), ...((widgetCfg.serviceFields || {})[serviceId] || [])]
  const answers: Array<{ fieldId: string; value: unknown }> = [{ fieldId: '_project_description', value: description }]
  for (const f of fields) {
    if (f.fieldId.startsWith('_')) continue
    if (f.fieldId === r.storeysField) answers.push({ fieldId: f.fieldId, value: 2 })
    else if (f.fieldId === 'room_count') answers.push({ fieldId: f.fieldId, value: 3 })
    else if (f.options?.length && /side/i.test(f.fieldId)) {
      const front = f.options.find((o: { value?: string; label?: string }) => /front/i.test(`${o.value ?? o} ${o.label ?? ''}`))
      answers.push({ fieldId: f.fieldId, value: (front ?? f.options[0]).value ?? front ?? f.options[0] })
    } else if (f.required) {
      if (f.type === 'number') answers.push({ fieldId: f.fieldId, value: 2 })
      else if (f.options?.length) answers.push({ fieldId: f.fieldId, value: f.options[0].value ?? f.options[0] })
      else answers.push({ fieldId: f.fieldId, value: 'As described' })
    }
  }
  return answers
}

const photos = collectAssets('test-assets/hardcore/S01-painting', path.join(outDir, '.scratch'))

type Kind = 'none' | 'read' | 'measured' | 'set'
async function oneQuote(b: Business, kind: Kind, run: number): Promise<Row> {
  const serviceId = kind === 'measured' ? b.services.exterior! : kind === 'set' ? b.services.exteriorSet! : b.services.interior!
  const description = kind === 'measured' || kind === 'set'
    ? 'Please repaint the front of our two-storey house. The paint is peeling in places. Front wall only.'
    : 'Please repaint three bedrooms, walls and ceilings. The walls are in fair condition.'
  const answers = await answersFor(b, serviceId, description)
  const up = kind === 'none' ? { assetIds: [] as string[] } : await uploadAssets(cfg, b.tenantKey, photos.files.slice(0, 2))
  const t0 = Date.now()
  const submit = expectOk('submit', await http('POST', `${cfg.appUrl}/api/public/quotes`, {
    body: {
      tenantKey: b.tenantKey,
      serviceId,
      customer: { name: `Timing ${b.region}`, email: `timing-${b.region.toLowerCase()}@example.com` },
      job: { postcodeOrZip: REGION[b.region].postcode, answers },
      assetIds: up.assetIds,
      source: { type: 'widget', pageUrl: 'http://localhost:3000/timing' },
    },
    timeoutMs: 600_000,
  }))
  const token = new URL(submit.quoteViewUrl).searchParams.get('token')!
  await pollQuote(cfg, submit.quoteId, token)
  const waitedMs = Date.now() - t0
  const row = (await sb.select('quotes', `id=eq.${submit.quoteId}&select=status,pricing_json,pricing_trace_json`))[0] as Row
  const trace = (row.pricing_trace_json || {}) as Row
  const timings = (trace.timings || {}) as { totalMs?: number; stages?: Record<string, number>; busyRetries?: number }
  const usage = (trace.aiUsage || {}) as { calls?: number; costUsd?: number; byTask?: Array<Row> }
  const pricing = (row.pricing_json || {}) as Row
  return {
    kind, region: b.region, run, quoteId: submit.quoteId, status: row.status, total: pricing.total,
    waitedMs, workerMs: timings.totalMs ?? null, stages: timings.stages ?? null, busyRetries: timings.busyRetries ?? 0,
    aiCalls: usage.calls ?? 0, costUsd: usage.costUsd ?? null,
    byTask: (usage.byTask || []).map((t) => `${t.task}×${t.calls} (${t.totalMs ?? '?'}ms)`),
    at: new Date().toISOString(),
  }
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length === 0 ? NaN : s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2
}
const secs = (ms: number) => (ms / 1000).toFixed(1)

const gb = await makeBusiness('GB')
const us = kinds.includes('measured') || kinds.includes('set') ? await makeBusiness('US') : null
console.log(`businesses ready (${label}); ${runs} runs of: ${kinds.join(', ')}`)

const rows: Row[] = []
for (let run = 1; run <= runs; run++) {
  const plan: Array<[Business, Kind]> = []
  if (kinds.includes('none')) plan.push([gb, 'none'])
  if (kinds.includes('read')) plan.push([gb, 'read'])
  if (kinds.includes('measured')) { plan.push([gb, 'measured']); if (us) plan.push([us, 'measured']) }
  if (kinds.includes('set')) { plan.push([gb, 'set']); if (us) plan.push([us, 'set']) }
  for (const [b, kind] of plan) {
    try {
      const row = await oneQuote(b, kind, run)
      rows.push(row)
      console.log(`${String(row.at).slice(11, 19)} run ${run} ${kind.padEnd(8)} ${b.region} waited ${secs(Number(row.waitedMs))} s, worker ${row.workerMs === null ? '?' : secs(Number(row.workerMs))} s, ${row.aiCalls} calls, ${row.status}, total ${row.total}`)
    } catch (err) {
      console.log(`run ${run} ${kind} ${b.region} FAILED: ${err instanceof Error ? err.message.slice(0, 200) : 'error'}`)
      rows.push({ kind, region: b.region, run, failed: true })
    }
    saveJson(outDir, 'timing.json', rows)
  }
}

console.log(`\n| kind | quotes | waited: median (fastest to slowest) | worker: median (fastest to slowest) | totals |`)
console.log('|---|---|---|---|---|')
for (const kind of kinds) {
  const ok = rows.filter((r) => r.kind === kind && !r.failed)
  const waited = ok.map((r) => Number(r.waitedMs))
  const worker = ok.map((r) => Number(r.workerMs)).filter((n) => Number.isFinite(n))
  const totals = ['GB', 'US'].map((region) => {
    const t = ok.filter((r) => r.region === region).map((r) => Number(r.total)).filter(Number.isFinite)
    return t.length ? `${region} ${median(t)} (${Math.min(...t)} to ${Math.max(...t)})` : ''
  }).filter(Boolean).join('; ')
  console.log(`| ${kind} | ${ok.length} | ${secs(median(waited))} s (${secs(Math.min(...waited))} to ${secs(Math.max(...waited))}) | ${secs(median(worker))} s (${secs(Math.min(...worker))} to ${secs(Math.max(...worker))}) | ${totals} |`)
}
console.log(`\nrows in ${outDir}/timing.json`)
