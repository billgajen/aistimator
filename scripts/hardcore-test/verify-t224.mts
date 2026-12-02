// T-224 check: the cost and speed of a quote, with no loss of quality (the worker's part), proved
// end to end on the local stack. No model is asked, no email is sent, nothing here touches
// production, and no business's data is used.
//
// How: the script starts ONE small HTTP server (port 8809) that stands in for the model provider
// and answers every kind of request the quote pipeline makes, and it runs the worker's own
// `processQuote` in this process against that server, a stand-in for photo storage, and the local
// database (scripts/hardcore-test/t224/stand-in.mts). The businesses, services and requests are
// made through the real web app; the checks' own worker (which asks no model) prices each request
// first, and the script then puts the quote back to "being priced" and prices it itself. Every
// request the stand-in receives is recorded, so a check can say how many were made, in what
// order, and with which photos.
//
// One section per kind of quote, each in scripts/hardcore-test/t224/:
//   photos   A4 (as T-225 changed it) every measurement pass starts together and one no longer
//            needed is stopped · A5 one senior review for all quantities · A6 and C5 nothing waits
//            that does not have to · A3 (as T-225 removed it) no vision copy of a photo: originals
//            only · A8 the photo stage kept for a later delivery · F1 a size from the photos
//   text     F1 the customer's own number is priced as given and the quote is held · F2 a critical
//            checker finding holds a real quote and the page says "Held because:" (a browser) ·
//            A9 a call past its cap is really stopped
//
// And the web side of the ticket, against the real web app (built, as the runner serves it), the
// real local worker and the database, with nothing stood in for:
//   pages      C1 the middleware on public and private paths · C3 the customer's quote page comes
//              from the server and reading it is not a view; the form's settings and their cache
//              header; Murph's call screen is a script of its own · C4 the embed scripts' header ·
//              D4 the logo's lasting address · F4 /get-app out of the sitemap
//   data       C2 the pulse (one answer, a stamp that moves only on a change, every 20 seconds, a
//              new request on Home with no reload) · the database's own "last changed" · D1
//              Analytics and the platform owner's counts equal the rows'
//   prices     F1 the engine's open items: a tax-exempt edit, tax at 7%, the editor refusing a
//              total below zero, credits over the price, a quantity nobody gave
//   templates  G the seven new template trades in setup and in "Add from a template", and a
//              request priced from a new template's answers
// Murph's own changes (Part B) are not here: they need the assistant open and its stand-ins, which
// only the development-only sets have (scripts/checks/manifest.mjs).
//
// Needs migration 63 on the local database (quotes.vision_stage_json).
//
// Run by the checks:  node scripts/checks/run.mjs quick --only t224
//   some sections:    T224_SECTIONS=pages,data node scripts/checks/run.mjs quick --only t224
// By hand:            npx tsx scripts/hardcore-test/verify-t224.mts            (every section)
//                     npx tsx scripts/hardcore-test/verify-t224.mts photos     (one or more, by name)
// Needs the web app on 3000 and the worker on 8787 with AI_STAND_IN=off, and PLAYWRIGHT_DIR for
// the browser part of "text". The harness is T-201's.
import { h, finish } from './t201/harness.mts'

const SECTIONS = ['photos', 'text', 'pages', 'data', 'prices', 'templates'] as const
// by name on the command line, or (through the runner, which passes no words) in T224_SECTIONS
const asked = process.argv.slice(2).length ? process.argv.slice(2) : (process.env.T224_SECTIONS ?? '').split(',').map((name) => name.trim()).filter(Boolean)
const unknown = asked.filter((name) => !(SECTIONS as readonly string[]).includes(name))
if (unknown.length) {
  console.error(`No such section: ${unknown.join(', ')}. Sections: ${SECTIONS.join(', ')}`)
  process.exit(2)
}

// The column the kept photo stage lives in: without it nothing here can be proved
const column = await h.http('GET', `${h.cfg.supabaseUrl}/rest/v1/quotes?select=vision_stage_json&limit=1`, { headers: { apikey: h.cfg.serviceKey, Authorization: `Bearer ${h.cfg.serviceKey}` } })
if (!column.ok) {
  h.check('migration 63 is on the local database (quotes.vision_stage_json)', false, column.json ?? column.text)
  process.exit(finish())
}

// the stand-in model starts listening when this is loaded (it fails to load when its port is taken)
const standIn = await import('./t224/stand-in.mts').catch((error: unknown) => (error instanceof Error ? error : new Error(String(error))))
if (standIn instanceof Error) {
  h.check('the stand-in model started, on port 8809', false, standIn.message)
  process.exit(finish())
}
const { closeStandIn, handWorker, seen } = standIn
// Not a key: the worker makes no model client without a value here, and every request such a client
// makes goes to the stand-in's address (AI_GEMINI_BASE_URL, honoured only in development).
handWorker({ GEMINI_API_KEY: 'local-stand-in-key' })
try {
  for (const name of SECTIONS) {
    if (asked.length && !asked.includes(name)) continue
    const { run } = (await import(`./t224/${name}.mts`)) as { run: (harness: typeof h) => Promise<void> }
    try {
      await run(h)
    } catch (error) {
      // a section that stops early is one failed check, and the other still runs
      h.check(`(the "${name}" section ran to its end)`, false, error instanceof Error ? `${error.message}\n${error.stack?.split('\n').slice(1, 4).join('\n')}` : String(error))
    }
  }
  // a request the stand-in did not know would have been answered with nothing: it must not happen unseen
  const unknownKinds = seen.filter((row) => row.kind === 'other')
  const modelSections = (['photos', 'text'] as const).filter((name) => !asked.length || asked.includes(name))
  if (modelSections.length) console.log(`\n   the stand-in answered ${seen.length} requests in all`)
  if (modelSections.length) h.check('the stand-in knew every kind of request the pipeline made', seen.length > 0 && unknownKinds.length === 0, unknownKinds.map((row) => row.text.slice(0, 160)))
} finally {
  closeStandIn()
}
process.exit(finish())
