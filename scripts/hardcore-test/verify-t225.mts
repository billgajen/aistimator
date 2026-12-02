// T-225 check: reliability and SaaS basics, the T-224 follow-ups, and nothing slower or worse,
// proved end to end on the local stack. No model is asked, no email is sent, no WhatsApp message,
// nothing here touches production, Stripe is never called, and no business's data is used.
//
// How (as verify-t224): the businesses, services and requests are made through the real web app
// (built, as the runner serves it) and the real local worker. Where a model's answer or FAILURE
// must be scripted, the worker's own code runs in this process against T-224's stand-in for the
// model provider (t224/stand-in.mts, port 8809) and the local database; where the worker reaches
// an outside service (the alert webhook, the error tracker, the email service) it is handed the
// address of a small listener this script starts on a free port (t225/kit.mts).
//
// One section per part of the ticket, each in scripts/hardcore-test/t225/:
//   measure    A1 the three measurement passes start together and one no longer needed is stopped ·
//              A2 a photo is uploaded once and read as it was sent · B "charged on": what the
//              passes are told, the share code takes off, the customer's confirm question
//   honest     A3 no silent defaults: a step of a quote that got no answer from the model leaves a
//              mark on the quote or holds it, never a made-up answer; a request whose service could
//              not be checked is held with "We couldn't match the service"
//   ops        D4 a job the queue gave up is marked failed and the business reads why · D2 and D6
//              the worker's email retry and its alert on two channels · E3 its error report ·
//              E4 the worker's /health
//   chargedon  B on the web: the template's default, what a save keeps and cleans in all three
//              stores, the choice in the service editor and in setup (a browser)
//   site       C the moving and roofing templates priced by the real worker, "Who it's for" and
//              the footer's template links, sign-up with a template picked (a browser)
//   reliable   D1 the eight daily jobs and the old address · E4 the web app's /api/health
//   obs        E2 the companies on the legal pages · E3 the error screens · E6 a page whose answer
//              is not JSON says a plain sentence (a browser) · the built pages carry no error sender
//   account    E1 "Download my data" through the worker's job and the zip; closing an account,
//              what stops, keeping it, deletion after the date, the admin's routes (a browser)
//
// What needs settings the built web app does not honour (a stand-in for the email service, for the
// service-match model and for Murph's models, the alert webhook on the web side) is in
// verify-t225dev.mts, which has its own set of development servers.
//
// Needs migration 64 on the local database (data_exports, tenants.closing_at).
//
// Run by the checks:  node scripts/checks/run.mjs quick --only t225
//   some sections:    T225_SECTIONS=site,account node scripts/checks/run.mjs quick --only t225
// By hand:            npx tsx scripts/hardcore-test/verify-t225.mts            (every section)
//                     npx tsx scripts/hardcore-test/verify-t225.mts measure    (one or more, by name)
// Needs the web app on 3000 and the worker on 8787 with AI_STAND_IN=off, PLAYWRIGHT_DIR for the
// browser parts and WEB_LOG for the lines read from the web app's log. The harness is T-201's.
import { h, finish } from './t201/harness.mts'

const SECTIONS = ['measure', 'honest', 'ops', 'chargedon', 'site', 'reliable', 'obs', 'account'] as const
/** The sections in which the worker's own code runs in this process against the stand-in model */
const WORKER_SECTIONS: readonly string[] = ['measure', 'honest', 'ops']
// by name on the command line, or (through the runner, which passes no words) in T225_SECTIONS
const asked = process.argv.slice(2).length ? process.argv.slice(2) : (process.env.T225_SECTIONS ?? '').split(',').map((name) => name.trim()).filter(Boolean)
const unknown = asked.filter((name) => !(SECTIONS as readonly string[]).includes(name))
if (unknown.length) {
  console.error(`No such section: ${unknown.join(', ')}. Sections: ${SECTIONS.join(', ')}`)
  process.exit(2)
}
const wanted = SECTIONS.filter((name) => !asked.length || asked.includes(name))

// The table and the column the ticket's migration adds: without them half of this cannot be proved
const admin = { apikey: h.cfg.serviceKey, Authorization: `Bearer ${h.cfg.serviceKey}` }
const table = await h.http('GET', `${h.cfg.supabaseUrl}/rest/v1/data_exports?select=id&limit=1`, { headers: admin })
const column = await h.http('GET', `${h.cfg.supabaseUrl}/rest/v1/tenants?select=closing_at&limit=1`, { headers: admin })
if (!table.ok || !column.ok) {
  h.check('migration 64 is on the local database (data_exports, tenants.closing_at)', false, table.ok ? (column.json ?? column.text) : (table.json ?? table.text))
  process.exit(finish())
}

// the stand-in model starts listening when it is loaded (it fails to load when its port is taken);
// a run of the web sections alone does not start it
type StandIn = typeof import('./t224/stand-in.mts')
let standIn: StandIn | null = null
if (wanted.some((name) => WORKER_SECTIONS.includes(name))) {
  const loaded = await import('./t224/stand-in.mts').catch((error: unknown) => (error instanceof Error ? error : new Error(String(error))))
  if (loaded instanceof Error) {
    h.check('the stand-in model started, on port 8809', false, loaded.message)
    process.exit(finish())
  }
  standIn = loaded
  // Not a key: the worker makes no model client without a value here, and every request such a client
  // makes goes to the stand-in's address (AI_GEMINI_BASE_URL, honoured only in development).
  standIn.handWorker({ GEMINI_API_KEY: 'local-stand-in-key' })
}
const started = Date.now()
try {
  for (const name of wanted) {
    const { run } = (await import(`./t225/${name}.mts`)) as { run: (harness: typeof h) => Promise<void> }
    const from = Date.now()
    try {
      await run(h)
    } catch (error) {
      // a section that stops early is one failed check, and the others still run
      h.check(`(the "${name}" section ran to its end)`, false, error instanceof Error ? `${error.message}\n${error.stack?.split('\n').slice(1, 4).join('\n')}` : String(error))
    }
    console.log(`   ("${name}" took ${Math.round((Date.now() - from) / 1000)} s)`)
  }
  if (standIn) {
    // a request the stand-in did not know would have been answered with nothing: it must not happen unseen
    const unknownKinds = standIn.seen.filter((row) => row.kind === 'other')
    console.log(`\n   the stand-in answered ${standIn.seen.length} requests in all`)
    // a run of sections that ask the model nothing (ops alone) makes no request: nothing to know
    h.check('the stand-in knew every kind of request the pipeline made', unknownKinds.length === 0 && (standIn.seen.length > 0 || !wanted.some((name) => name === 'measure' || name === 'honest')), unknownKinds.map((row) => row.text.slice(0, 160)))
  }
} finally {
  standIn?.closeStandIn()
}
console.log(`   (the whole script took ${Math.round((Date.now() - started) / 1000)} s)`)
process.exit(finish())
