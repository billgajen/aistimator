// T-226 check: countries, UK plans in pounds, service areas everywhere, and the queued Murph and estimate-page
// fixes, proved end to end on the local stack. No model is asked, no email is sent, no WhatsApp message,
// nothing here touches production, Stripe is never called (the pounds journey on Stripe's test clocks is
// verify-t180's section K), and no business's data is used.
//
// One section per part of the ticket, each in scripts/hardcore-test/t226/:
//   country   A sign-up from a UK, a Dutch and a US visitor (country and currency preselected, the database
//             makes the business, its market and what it pays in), setup and Settings by country (a browser),
//             money, dates, postcode and tax words on a quote of a Dutch business; "Set your prices"
//   billing   B the billing data and page in pounds for a UK sign-up, in dollars for everyone else; the
//             plan currency cannot be changed by the business; no VAT wording
//   area      C a postcode list per country (UK outward codes, Canada, Europe), a distance from the base, both
//   murph     E the emergency number by country in what Murph is told; the estimate-page switch; the
//             handover lists every ask
//   pages     F brand green by default, the surcharge named from its question, one money format, the logo ·
//             G the cookie banner only for UK/EU/EEA/Swiss visitors, the pixel only after "Accept", GPC ·
//             B4 £ on the pricing and home pages for a UK visitor · H2 the error screen not on every page ·
//             H3 the /trades grid even
//   reliable  H4 the Postmark webhook (bounce and complaint marked, the address not emailed again, the
//             business sees it); fenced prompts; H1 the small checks' settings
//   uk        D the UK templates behind their switch (off: today's list)
//
// Needs migration 65 on the local database (tenants.country, tenants.billing_currency).
//
// Run by the checks:  node scripts/checks/run.mjs quick --only t226
//   some sections:    T226_SECTIONS=country,area node scripts/checks/run.mjs quick --only t226
// By hand:            npx tsx scripts/hardcore-test/verify-t226.mts            (every section)
//                     npx tsx scripts/hardcore-test/verify-t226.mts area       (one or more, by name)
// Needs the web app on 3000 and the worker on 8787, PLAYWRIGHT_DIR for the browser parts. The harness is T-201's.
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { h, finish } from './t201/harness.mts'

const SECTIONS = ['country', 'billing', 'area', 'murph', 'pages', 'reliable', 'uk'] as const
const HERE = path.dirname(fileURLToPath(import.meta.url))
const asked = process.argv.slice(2).length ? process.argv.slice(2) : (process.env.T226_SECTIONS ?? '').split(',').map((name) => name.trim()).filter(Boolean)
const unknown = asked.filter((name) => !(SECTIONS as readonly string[]).includes(name))
if (unknown.length) {
  console.error(`No such section: ${unknown.join(', ')}. Sections: ${SECTIONS.join(', ')}`)
  process.exit(2)
}
const wanted = SECTIONS.filter((name) => !asked.length || asked.includes(name))

// The columns the ticket's migration adds: without them most of this cannot be proved
const admin = { apikey: h.cfg.serviceKey, Authorization: `Bearer ${h.cfg.serviceKey}` }
const column = await h.http('GET', `${h.cfg.supabaseUrl}/rest/v1/tenants?select=country,billing_currency&limit=1`, { headers: admin })
if (!column.ok) {
  h.check('migration 65 is on the local database (tenants.country, tenants.billing_currency)', false, column.json ?? column.text)
  process.exit(finish())
}

const started = Date.now()
for (const name of wanted) {
  const file = path.join(HERE, 't226', `${name}.mts`)
  if (!existsSync(file)) {
    h.check(`(the "${name}" section exists)`, false, file)
    continue
  }
  const { run } = (await import(`./t226/${name}.mts`)) as { run: (harness: typeof h) => Promise<void> }
  const from = Date.now()
  try {
    await run(h)
  } catch (error) {
    // a section that stops early is one failed check, and the others still run
    h.check(`(the "${name}" section ran to its end)`, false, error instanceof Error ? `${error.message}\n${error.stack?.split('\n').slice(1, 4).join('\n')}` : String(error))
  }
  console.log(`   ("${name}" took ${Math.round((Date.now() - from) / 1000)} s)`)
}
console.log(`   (the whole script took ${Math.round((Date.now() - started) / 1000)} s)`)
process.exit(finish())
