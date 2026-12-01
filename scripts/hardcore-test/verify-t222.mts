// T-222 check: service setup can never fail silently. Against the real servers (local stack):
// the web app, the worker, the database. No model and no real website is asked for anything: the
// model the setup jobs ask and the website they read are stand-ins this script starts, so the
// model can answer, hang or fail on purpose. A document does go to private storage, as a
// business's would. Nothing here touches production, and no business's data is used.
//
// What it proves
//   A  no slow AI work inside a web request: every setup route answers at once with a job, and
//      the job's state is read every two seconds; another business cannot read it
//   B  long inputs all complete: a 60-line price list, a 30-page website and a 20-page PDF, each
//      split, asked in parts and joined in code
//   C  the model HANGING: the call is really stopped (the connection is closed), retried once,
//      and the job fails with the plain "too long" sentence; a call that hangs once and then
//      answers is a job that succeeds
//   D  the model FAILING, and a job nobody finished: each a plain sentence, never an error's text
//   E  one press is one job; one "create" is one service
//   F  the two cases of 30 Nov (per window, per door outside and inside, a minimum; a price by
//      size): prices and required questions that match, and worked examples above the minimum
//   G  a service can never be live without a working price: created switched off and labelled;
//      not offered to customers; switched on only by the business's own choice, and then every
//      request is held with the reason and no price is sent; a confirmed flat price is a price
//   H  questions and prices must match on every save: an unused select must be decided, a line
//      pointing at a missing question is refused, a menu of optional counts needs one answer
//   I  the business's own words are kept with the service, and come back with it
//   J  in a browser: setup's pricing step with the model hanging shows the plain message and
//      "Try again" with the words still in the box; a reload picks a running job up again; "Skip
//      for now" says what it means; the last step and the services page say "Not priced" with
//      "Set prices"; "What you told us" holds the words; and no unpriced service is live
//
// Run by the checks:  node scripts/checks/run.mjs quick --only t222 --sets t222
// It needs the servers of the `t222` set (scripts/checks/manifest.mjs). The harness is T-201's.
import nodeHttp from 'node:http'
import path from 'node:path'
import { mkdirSync } from 'node:fs'
import { h, finish } from './t201/harness.mts'
import { ROOT, http, shortId } from './lib.mjs'
import { WHEELS_TEXT, WINDOWS_TEXT, compiled, runJob, serviceBody, sixtyLines, sleep, startJob, waitForJob, workedExamples, type Json } from './t222-kit.mts'
import { MENU_UNANSWERED_HOLD_REASON, QUESTION_NO_PRICE_CHOICE } from '../../packages/shared/src/pricing-match'
import { NOT_PRICED_HOLD_REASON, NOT_PRICED_LABEL, SKIP_PRICING_EXPLAINED } from '../../packages/shared/src/working-price'
import { SETUP_INPUT_LIMITS, SETUP_JOB_MESSAGES } from '../../packages/shared/src/setup/jobs'

const { app, cfg, check, section, rows, patch } = h
const PORT = 8807
const outDir = path.join(ROOT, 'scripts/hardcore-test/results/t222')
mkdirSync(outDir, { recursive: true })

// ---------------------------------------------------------------------------
// The stand-ins: the model the setup jobs ask, and a made-up website of 30 pages
// ---------------------------------------------------------------------------
interface Asked {
  kind: 'compile' | 'site' | 'document' | 'pricing' | 'draft' | 'refine' | 'other'
  prompt: string
  thinking: string | null
  /** The worker closed the connection before any answer was sent: the call was really stopped */
  closedUnanswered: boolean
  answered: boolean
}
const asked: Asked[] = []
const sitePages: string[] = []
let hungOnce = 0

const gemini = (text: string) => ({ candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10, totalTokenCount: 20 } })
const step = (id: string, name: string, cost: number, extra: Json = {}) => ({ id, name, description: name, costType: 'per_unit', defaultCost: cost, optional: false, ...extra })

/** What a model that follows the compile prompt writes for the two cases, by shape */
const WINDOWS_ANSWER = {
  instructions: [{ instruction: '$4 per window', action: 'applied', target: 'windows' }],
  updatedConfig: {
    pricing: {
      baseFee: 0,
      minimumCharge: 45,
      workSteps: [
        step('windows', 'Windows', 4, { unitLabel: 'window', quantitySource: { type: 'form_field', fieldId: 'num_windows', missingMeansZero: true } }),
        step('doors_outside', 'Doors, outside', 6, { unitLabel: 'door', quantitySource: { type: 'form_field', fieldId: 'num_doors_outside', missingMeansZero: true } }),
        step('doors_inside', 'Doors, inside', 5, { unitLabel: 'door', quantitySource: { type: 'form_field', fieldId: 'num_doors_inside', missingMeansZero: true } }),
      ],
    },
    suggestedFields: [
      { fieldId: 'num_windows', label: 'How many windows?', type: 'number', required: false },
      { fieldId: 'num_doors_outside', label: 'How many doors cleaned on the outside?', type: 'number', required: false },
      { fieldId: 'num_doors_inside', label: 'How many doors cleaned on the inside?', type: 'number', required: false },
    ],
  },
  ambiguities: [],
}
const WHEELS_ANSWER = {
  instructions: [{ instruction: 'by wheel size', action: 'applied', target: 'two lines' }],
  updatedConfig: {
    pricing: {
      baseFee: 0,
      minimumCharge: 60,
      workSteps: [
        step('wheels_small', 'Wheel, up to 17 inch', 60, { unitLabel: 'wheel', optional: true, when: { fieldId: 'wheel_size', operator: 'equals', equals: 'Up to 17 inch' }, quantitySource: { type: 'form_field', fieldId: 'num_wheels' } }),
        step('wheels_large', 'Wheel, 18 inch and over', 75, { unitLabel: 'wheel', optional: true, when: { fieldId: 'wheel_size', operator: 'equals', equals: '18 inch and over' }, quantitySource: { type: 'form_field', fieldId: 'num_wheels' } }),
      ],
    },
    suggestedFields: [
      // left optional on purpose: the code must make both required
      { fieldId: 'wheel_size', label: 'Wheel size', type: 'dropdown', options: ['Up to 17 inch', '18 inch and over'], required: false },
      { fieldId: 'num_wheels', label: 'How many wheels?', type: 'number', required: true, criticalForPricing: true },
    ],
  },
  ambiguities: [],
}
/** What the model wrote on 30 Nov, by shape: a choice no price reads, and no price line */
const UNUSED_ANSWER = { instructions: [], updatedConfig: { pricing: { baseFee: 0, minimumCharge: 60, workSteps: [] }, suggestedFields: [{ fieldId: 'wheel_size', label: 'Wheel size', type: 'dropdown', options: ['Small', 'Large'], required: true }] }, ambiguities: [] }
const MINIMUM_ONLY_ANSWER = { instructions: [], updatedConfig: { pricing: { baseFee: 30, minimumCharge: 45, workSteps: [] }, suggestedFields: [] }, ambiguities: [] }

function compileAnswer(description: string): unknown {
  if (description.includes('[[UNUSED]]')) return UNUSED_ANSWER
  if (description.includes('[[MINIMUM-ONLY]]')) return MINIMUM_ONLY_ANSWER
  if (/per wheel/i.test(description)) return WHEELS_ANSWER
  if (/per window/i.test(description)) return WINDOWS_ANSWER
  // a price list: one line a "Item N: $P each", only those of THIS part
  const own = description.includes('[This part:]') ? description.split('[This part:]')[1]! : description
  const items = [...own.matchAll(/^Item (\d+): \$(\d+) each$/gm)]
  return {
    instructions: items.map((m) => ({ instruction: m[0], action: 'applied', target: `item_${m[1]}` })),
    updatedConfig: {
      pricing: { baseFee: 0, minimumCharge: 0, workSteps: items.map((m) => step('step_1', `Item ${m[1]}`, Number(m[2]), { unitLabel: 'item', quantitySource: { type: 'form_field', fieldId: `num_item_${m[1]}`, missingMeansZero: true } })) },
      suggestedFields: items.map((m) => ({ fieldId: `num_item_${m[1]}`, label: `How many of item ${m[1]}?`, type: 'number', required: false })),
    },
    ambiguities: [],
  }
}

/** A site's or a document's services, read from the text the worker sent: "SERVICE <name> COSTS <n>", or "SERVICE <name>" with no price */
function servicesIn(text: string): unknown {
  const found = [...text.matchAll(/SERVICE ([A-Za-z ]+?)(?: COSTS (\d+))?\./g)]
  return {
    services: found.map((m) => ({
      name: m[1]!.trim(),
      description: `${m[1]!.trim()}, as described.`,
      draft: { pricing: { baseFee: 0, minimumCharge: 0, workSteps: m[2] ? [{ id: 'step_1', name: 'Visit', costType: 'fixed', defaultCost: Number(m[2]) }] : [] }, suggestedFields: [], expectedSignals: [] },
    })),
  }
}

const standIn = nodeHttp.createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', (c: Buffer) => chunks.push(c))
  req.on('end', () => {
    const url = req.url ?? '/'
    const sendJson = (status: number, json: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(json))
    }

    // ---- the made-up website: a home page that links to 29 more, a service on each ----
    if (url.startsWith('/site/')) {
      const pagePath = url.replace(/^\/site\/[^/]+/, '') || '/'
      sitePages.push(pagePath)
      if (pagePath === '/robots.txt') {
        res.writeHead(404)
        return res.end('none')
      }
      const html = (title: string, body: string) => `<!doctype html><html><head><title>${title}</title></head><body><h1>${title}</h1>${body}</body></html>`
      const filler = 'We have looked after homes and businesses across the county since 2009, with a small team that turns up when it says it will. '.repeat(12)
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      if (pagePath === '/' || pagePath === '') {
        const links = Array.from({ length: 29 }, (_, i) => `<a href="/services/job-${i + 1}">Our service ${i + 1}</a>`).join(' ')
        return res.end(html('Harlow Home Services', `<p>SERVICE General Callout COSTS 40.</p><p>${filler}</p><nav>${links}</nav>`))
      }
      const n = Number(/job-(\d+)/.exec(pagePath)?.[1] ?? 0)
      const names = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel', 'India', 'Juliet', 'Kilo', 'Lima', 'Mike', 'November', 'Oscar', 'Papa', 'Quebec', 'Romeo', 'Sierra', 'Tango', 'Uniform', 'Victor', 'Whiskey', 'Xray', 'Yankee', 'Zulu', 'Amber', 'Birch', 'Cedar']
      // every page also names the home page's service again: it must be joined into one
      return res.end(html(`Our service ${n}`, `<p>SERVICE ${names[n - 1] ?? 'Extra'} Work COSTS ${50 + n}.</p><p>SERVICE General Callout COSTS 40.</p><p>${filler}</p>`))
    }

    // ---- the model ----
    if (url.startsWith('/ai/')) {
      let body: { contents?: Array<{ parts?: Array<{ text?: string; inlineData?: unknown }> }>; systemInstruction?: { parts?: Array<{ text?: string }> }; generationConfig?: { thinkingConfig?: { thinkingLevel?: string } } } = {}
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
      } catch {
        body = {}
      }
      const system = body.systemInstruction?.parts?.[0]?.text ?? ''
      const prompt = (body.contents?.[0]?.parts ?? []).map((p) => p.text ?? '').join('\n')
      const kind: Asked['kind'] = system.includes('expert pricing engineer')
        ? 'compile'
        : system.includes("reads a business's website")
          ? 'site'
          : system.includes('extracts service configurations')
            ? 'document'
            : system.includes('Extract pricing information')
              ? 'pricing'
              : system.includes('refine their service configuration')
                ? 'refine'
                : system.includes('instant estimate system')
                  ? 'draft'
                  : 'other'
      const entry: Asked = { kind, prompt, thinking: body.generationConfig?.thinkingConfig?.thinkingLevel ?? null, closedUnanswered: false, answered: false }
      asked.push(entry)
      res.on('close', () => {
        if (!entry.answered) entry.closedUnanswered = true
      })
      const answer = (json: unknown) => {
        entry.answered = true
        sendJson(200, gemini(JSON.stringify(json)))
      }
      const description = /"""\n([\s\S]*?)\n"""/.exec(prompt)?.[1] ?? prompt

      if (prompt.includes('[[HANG]]')) return // never answers
      if (prompt.includes('[[HANG-ONCE]]') && hungOnce++ === 0) return
      if (prompt.includes('[[SLOW]]')) return void setTimeout(() => answer(compileAnswer(description)), 3500)
      if (prompt.includes('[[FAIL]]')) {
        entry.answered = true
        return sendJson(500, { error: { code: 500, message: 'internal: a made-up provider fault that must never reach a page', status: 'INTERNAL' } })
      }
      if (prompt.includes('[[NOT-JSON]]')) {
        entry.answered = true
        return sendJson(200, gemini('I am sorry, I cannot do that.'))
      }
      if (kind === 'compile') return answer(compileAnswer(description))
      if (kind === 'site' || kind === 'document') return answer(servicesIn(prompt))
      if (kind === 'pricing') return answer({ pricing: { baseFee: 0, minimumCharge: 0, workSteps: [...prompt.matchAll(/LINE ([A-Za-z ]+?) (\d+)\./g)].map((m, i) => ({ id: `step_${i + 1}`, name: m[1]!.trim(), costType: 'fixed', defaultCost: Number(m[2]) })) }, suggestedFields: [] })
      if (kind === 'draft') return answer({ scope: { included: ['The work described'], excluded: [], assumptions: [] }, media: { minPhotos: 1, maxPhotos: 8, photoGuidance: 'A photo of the job.' }, pricing: { pricingModel: 'fixed', baseFee: 0, minimumCharge: 0, workSteps: [{ id: 'visit', name: 'Visit', costType: 'fixed', defaultCost: 80, optional: false }] }, expectedSignals: [], suggestedFields: [] })
      if (kind === 'refine') {
        const current = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(prompt)?.[1] ?? '{}') as { pricing?: { workSteps?: unknown[] } }
        return answer({ updatedConfig: { ...current, pricing: { ...(current.pricing ?? {}), minimumCharge: 99 } }, explanation: 'The minimum charge is now 99.' })
      }
      return answer({})
    }
    res.writeHead(404)
    res.end('not found')
  })
})
await new Promise<void>((resolve, reject) => {
  standIn.once('error', reject)
  standIn.listen(PORT, '127.0.0.1', () => resolve())
})

/** A PDF of several pages, one line of text a row, whose text a reader can take out. Made by hand; nothing of any business's. */
function makePdfPages(pages: string[][]): Uint8Array {
  const escape = (line: string) => line.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
  const objects: string[] = []
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')
  objects.push('<< /Type /Catalog /Pages 2 0 R >>')
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`)
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')
  pages.forEach((lines, i) => {
    const content = `BT\n/F1 12 Tf\n72 720 Td\n16 TL\n${lines.map((line) => `(${escape(line)}) Tj\nT*`).join('\n')}\nET`
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${5 + i * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`)
    objects.push(`<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`)
  })
  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'))
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = Buffer.byteLength(out, 'latin1')
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new Uint8Array(Buffer.from(out, 'latin1'))
}

const admin = { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` }
const jobRow = async (id: string) => (await rows('setup_jobs', `id=eq.${id}&select=*`))[0] ?? {}
const servicesOf = (tenantId: string) => rows('services', `tenant_id=eq.${tenantId}&select=id,name,active,pricing_source_json,create_key&order=created_at.asc`)
const looksRaw = (text: string) => /unexpected token|is not valid json|typeerror|syntaxerror|failed to fetch|internal:|made-up provider fault|\bat \w+ \(|<html|[{}]|\b5\d\d\b/i.test(text)
let exit = 1

try {
  const a = await h.business('t222a')
  const rival = await h.business('t222b')
  const key = await h.siteKey(a)

  // =========================================================================
  section('A. No slow AI work inside a web request: every setup route starts a job and answers at once')
  // =========================================================================
  {
    const begun = Date.now()
    const started = await startJob(a.cookie, '/compile', { description: WINDOWS_TEXT, serviceName: 'Window Cleaning', requestKey: `req_${shortId()}${shortId()}`, slot: 'setup:pricing:0' })
    const answeredIn = Date.now() - begun
    check('the compile route answers 202 with a job, queued or working, not the result', started.status === 202 && !!started.job && ['queued', 'working'].includes(started.job.status) && started.job.result === null, { status: started.status, job: started.job })
    check(`it answers at once (${answeredIn} ms), long before the work is done`, answeredIn < 5000, answeredIn)
    const waited = await waitForJob(a.cookie, started.job!.id)
    check('asked every two seconds, the job comes back done with the result', waited.job.status === 'done' && compiled(waited.job)?.priced === true, waited.job)
    const row = await jobRow(started.job!.id)
    check('the row is the business’s own, finished, with the run’s figures kept beside it', row.tenant_id === a.tenantId && row.status === 'done' && (row.stats_json as { calls?: number } | null)?.calls === 1 && row.attempts === 1, { tenant: row.tenant_id, status: row.status, stats: row.stats_json })
    const theirs = await http('GET', `${app}/api/setup-jobs/${started.job!.id}`, { headers: rival.cookie })
    check('another business asking for that job is told it is not there', theirs.status === 404 && (theirs.json as { job?: unknown } | null)?.job === undefined, theirs.status)
    const anon = await http('GET', `${app}/api/setup-jobs/${started.job!.id}`)
    check('and nobody signed out is told anything', anon.status === 401, anon.status)
    const direct = await http('GET', `${cfg.supabaseUrl}/rest/v1/setup_jobs?id=eq.${started.job!.id}&select=stats_json`, { headers: { apikey: cfg.anonKey, Authorization: `Bearer ${cfg.anonKey}` } })
    check('the table gives a signed-out reader nothing', direct.status >= 400 || (Array.isArray(direct.json) && direct.json.length === 0), direct.status)
    const slot = await http('GET', `${app}/api/setup-jobs?slot=${encodeURIComponent('setup:pricing:0')}`, { headers: a.cookie })
    check('after a reload the job is found again by its place on the page', (slot.json as { job?: { id: string } } | null)?.job?.id === started.job!.id, slot.json)
    const theirMark = await http('PATCH', `${app}/api/setup-jobs/${started.job!.id}`, { headers: rival.cookie })
    const noSuch = await http('PATCH', `${app}/api/setup-jobs/none_0000000000`, { headers: a.cookie })
    check('another business cannot mark it as used either, and an id that is no job is "not found", never a success', theirMark.status === 404 && noSuch.status === 404, [theirMark.status, noSuch.status])
    await http('PATCH', `${app}/api/setup-jobs/${started.job!.id}`, { headers: a.cookie })
    const after = await http('GET', `${app}/api/setup-jobs?slot=${encodeURIComponent('setup:pricing:0')}`, { headers: a.cookie })
    check('and is not offered again once the page has used it', (after.json as { job?: unknown } | null)?.job === null, after.json)

    // the other five routes
    const draft = await runJob(a.cookie, '', { serviceName: 'Gutter Clearing', description: 'Clearing gutters and downpipes.' })
    check('a first draft is a job too, and comes back as a draft', draft.begun.status === 202 && draft.job?.status === 'done' && Array.isArray(((draft.job.result as { draft?: { pricing?: { workSteps?: unknown[] } } }).draft?.pricing?.workSteps)), draft.job)
    const refined = await runJob(a.cookie, '/refine', { message: 'Make the minimum charge 99', currentConfig: (draft.job!.result as { draft: Json }).draft, conversationHistory: [] })
    check('changing a draft by a typed instruction is a job, and answers with the change in words', refined.job?.status === 'done' && (refined.job.result as { explanation?: string }).explanation === 'The minimum charge is now 99.', refined.job)
    const bad = await startJob(a.cookie, '/compile', { description: '   ' })
    check('a request with nothing in it is refused at once, in words, and no job is made', bad.status === 400 && bad.job === null && typeof (bad.json as { error?: { message?: string } })?.error?.message === 'string', bad.json)
    const notJson = await fetch(`${app}/api/services/ai-draft/compile`, { method: 'POST', headers: { ...a.cookie, 'Content-Type': 'application/json' }, body: '{not json' })
    const notJsonBody = await notJson.text()
    check('a body that is not JSON is answered with JSON, not a crash page', notJson.status === 400 && notJson.headers.get('content-type')?.includes('application/json') === true && JSON.parse(notJsonBody).error?.code === 'INVALID_REQUEST', { status: notJson.status, body: notJsonBody.slice(0, 120) })
    const signedOut = await startJob({}, '/compile', { description: WINDOWS_TEXT })
    check('signed out: 401, JSON', signedOut.status === 401, signedOut.status)
  }

  // =========================================================================
  section('B. Long inputs complete: a 60-line price list, a 30-page website, a 20-page PDF')
  // =========================================================================
  {
    const before = asked.length
    const list = await runJob(a.cookie, '/compile', { description: sixtyLines(), serviceName: 'Event Hire' })
    const result = compiled(list.job)
    const calls = asked.slice(before).filter((c) => c.kind === 'compile')
    check(`the 60-line price list completes (${list.ms} ms)`, list.job?.status === 'done' && result !== null, list.job?.error)
    check('it was compiled in sections, each its own call, none over the section limit', (result?.sections ?? 0) >= 3 && calls.length === result?.sections && calls.every((c) => /PART \d OF \d/.test(c.prompt)), { sections: result?.sections, calls: calls.length })
    check('each section after the first carried the list’s opening line as context', calls.filter((c) => c.prompt.includes('do not compile them again')).length === calls.length - 1 && calls.every((c) => c.prompt.includes('All prices are per item.')))
    const kept = result?.updatedConfig.pricing.workSteps ?? []
    check('the sections were joined in code: ten lines kept, each with its own id, and the other fifty named as left out', kept.length === 10 && new Set(kept.map((s) => s.id)).size === 10 && result?.leftOut?.lines.length === 50, { kept: kept.length, leftOut: result?.leftOut?.lines.length })
    const stats = (await jobRow(list.job!.id)).stats_json as { parts: number; largestInputChars: number; calls: number } | null
    check('the run’s figures say how it was split', stats?.parts === result?.sections && (stats?.largestInputChars ?? 0) > 1000, stats)
    console.log(`   60-line list: ${result?.sections} sections, largest input ${stats?.largestInputChars} characters, ${list.ms} ms`)

    const beforeSite = asked.length
    sitePages.length = 0
    const site = await runJob(a.cookie, '/extract-from-website', { url: 'https://harlow-home.test' })
    const siteResult = site.job?.result as { services?: Array<{ name: string; draft: { pricing: { workSteps: unknown[] } } }>; pagesRead?: string[] } | null
    const siteCalls = asked.slice(beforeSite).filter((c) => c.kind === 'site')
    check(`the 30-page website completes (${site.ms} ms)`, site.job?.status === 'done' && (siteResult?.services?.length ?? 0) > 1, site.job?.error)
    check(`no more pages are read than the limit (${siteResult?.pagesRead?.length} of 30, limit ${SETUP_INPUT_LIMITS.sitePages})`, (siteResult?.pagesRead?.length ?? 99) <= SETUP_INPUT_LIMITS.sitePages && (siteResult?.pagesRead?.length ?? 0) >= 2, siteResult?.pagesRead?.length)
    check('the pages were asked about in groups, one call a group', siteCalls.length >= 2 && siteCalls.length <= SETUP_INPUT_LIMITS.siteGroups && siteCalls.every((c) => /PART \d+ OF \d+/.test(c.prompt)), siteCalls.length)
    const callouts = (siteResult?.services ?? []).filter((s) => s.name === 'General Callout')
    check('a service every page named is ONE service in the result', callouts.length === 1 && callouts[0]!.draft.pricing.workSteps.length === 1, callouts.length)
    const siteStats = (await jobRow(site.job!.id)).stats_json as { parts: number; largestInputChars: number } | null
    console.log(`   30-page site: ${siteResult?.pagesRead?.length} pages read, ${siteCalls.length} calls, largest input ${siteStats?.largestInputChars} characters, ${site.ms} ms`)
    const noSite = await startJob(a.cookie, '/extract-from-website', { url: 'http://127.0.0.1:1/private' })
    check('an address that is not a public website is refused before any job is made, in words', noSite.status === 400 && noSite.job === null && !looksRaw(String((noSite.json as { error?: { message?: string } })?.error?.message ?? '{')), noSite.json)

    // a 20-page PDF: a service on each page
    const pdf = makePdfPages(Array.from({ length: 20 }, (_, i) => [`Price list, page ${i + 1} of 20`, `SERVICE Page ${String.fromCharCode(65 + i)} Job COSTS ${100 + i}.`, 'Prices include travel within ten miles.', 'Every job is quoted before it starts.']))
    const init = await http('POST', `${app}/api/uploads/init`, { headers: a.cookie, body: { files: [{ fileName: 'price-list-t222.pdf', contentType: 'application/pdf', sizeBytes: pdf.byteLength }] } })
    const upload = (init.json as { uploads?: Array<{ assetId: string; uploadUrl: string; method?: string }> } | null)?.uploads?.[0]
    check('the PDF is accepted for upload', init.ok && !!upload, init.json)
    if (upload) {
      const put = await fetch(upload.uploadUrl, { method: upload.method || 'PUT', headers: { 'Content-Type': 'application/pdf' }, body: pdf })
      check('and stored', put.ok, put.status)
      const beforeDoc = asked.length
      const doc = await runJob(a.cookie, '/extract-services', { assetId: upload.assetId })
      const docResult = doc.job?.result as { services?: Array<{ name: string }> } | null
      const docCalls = asked.slice(beforeDoc).filter((c) => c.kind === 'document')
      check(`the 20-page PDF completes (${doc.ms} ms)`, doc.job?.status === 'done', doc.job?.error)
      check('it was read page by page and asked about in groups of five pages: four calls', docCalls.length === 4 && docCalls.every((c) => /PART \d OF 4/.test(c.prompt)) && docCalls.every((c) => (c.prompt.match(/----- page \d+ -----/g) ?? []).length === 5), { calls: docCalls.length })
      check('every page’s service is in the result: 20 services', docResult?.services?.length === 20 && docResult.services.some((s) => s.name === 'Page A Job') && docResult.services.some((s) => s.name === 'Page T Job'), docResult?.services?.length)
      const docStats = (await jobRow(doc.job!.id)).stats_json as { largestInputChars: number } | null
      console.log(`   20-page PDF: ${docCalls.length} calls, largest input ${docStats?.largestInputChars} characters, ${doc.ms} ms`)
      const theirs = await startJob(rival.cookie, '/extract-services', { assetId: upload.assetId })
      check('another business cannot have this file read', theirs.status === 404 && theirs.job === null, theirs.status)
      const pricing = await runJob(a.cookie, '/extract-pricing', { assetId: upload.assetId, serviceName: 'Page A Job', serviceDescription: '' })
      check('the same document read for one service’s prices is a job too', pricing.job?.status === 'done' && typeof (pricing.job.result as { draft?: unknown }).draft === 'object', pricing.job?.error)
      await http('DELETE', `${cfg.supabaseUrl}/rest/v1/assets?id=eq.${upload.assetId}`, { headers: admin })
    }
  }

  // =========================================================================
  section('C. The model hanging: really stopped, retried once at the fastest setting, then a plain sentence')
  // =========================================================================
  {
    const before = asked.length
    const servicesBefore = (await servicesOf(a.tenantId)).length
    const hung = await runJob(a.cookie, '/compile', { description: `[[HANG]] ${WINDOWS_TEXT}`, serviceName: 'Window Cleaning' })
    const calls = asked.slice(before)
    check(`a model that never answers: the job FAILS, it does not wait for ever (${hung.ms} ms)`, hung.job?.status === 'failed' && hung.ms < 60_000, { status: hung.job?.status, ms: hung.ms })
    check('with the plain "too long" sentence and "Try again"', hung.job?.error?.code === 'timeout' && hung.job.error.message === SETUP_JOB_MESSAGES.timeout && /Try again/.test(hung.job.error.message) && !looksRaw(hung.job.error.message), hung.job?.error)
    await sleep(500)
    check('the model was asked twice: once, and one retry', calls.length === 2, calls.length)
    check('BOTH requests were really stopped: the worker closed each connection unanswered', calls.every((c) => c.closedUnanswered && !c.answered), calls.map((c) => c.closedUnanswered))
    check('the retry was at the fastest setting', calls[1]?.thinking === 'low', calls.map((c) => c.thinking))
    const row = await jobRow(hung.job!.id)
    check('the row says the same, and holds no half-made result', row.status === 'failed' && row.result_json === null && (row.stats_json as { retries?: number }).retries === 1, { status: row.status, stats: row.stats_json })
    check('no service was created by a job that failed', (await servicesOf(a.tenantId)).length === servicesBefore)

    hungOnce = 0
    const beforeOnce = asked.length
    const once = await runJob(a.cookie, '/compile', { description: `[[HANG-ONCE]] ${WINDOWS_TEXT}`, serviceName: 'Window Cleaning' })
    check('a model that hangs once and then answers: the job SUCCEEDS on its retry', once.job?.status === 'done' && compiled(once.job)?.priced === true && asked.slice(beforeOnce).length === 2, once.job?.error)
    check('and its figures say one call was retried', ((await jobRow(once.job!.id)).stats_json as { retries?: number }).retries === 1)
  }

  // =========================================================================
  section('D. The model failing, and a job nobody finished: a plain sentence each, never an error’s own text')
  // =========================================================================
  {
    const failed = await runJob(a.cookie, '/compile', { description: `[[FAIL]] ${WINDOWS_TEXT}` })
    check('a provider that answers 500: the job fails with the plain sentence', failed.job?.status === 'failed' && failed.job.error?.message === SETUP_JOB_MESSAGES.ai_failed, failed.job?.error)
    const everything = JSON.stringify([failed.job, await jobRow(failed.job!.id)])
    check('nothing of the provider’s own error is in the job, the row or the answer', !everything.includes('made-up provider fault') && !everything.includes('INTERNAL'), everything.slice(0, 200))
    const nonsense = await runJob(a.cookie, '/compile', { description: `[[NOT-JSON]] ${WINDOWS_TEXT}` })
    check('an answer that is not what was asked for: retried, then the same plain sentence', nonsense.job?.status === 'failed' && nonsense.job.error?.message === SETUP_JOB_MESSAGES.ai_failed && !looksRaw(nonsense.job.error.message), nonsense.job?.error)
    const draft = await runJob(a.cookie, '', { serviceName: 'Roof Moss Removal', description: '[[FAIL]] Removing moss from roofs.' })
    check('a first draft that fails is a failed job: there is no made-up fallback draft', draft.job?.status === 'failed' && draft.job.result === null, draft.job)

    // the worker dying half way: its row is left "working". Made here by hand, eight minutes old.
    const lost = await startJob(a.cookie, '/compile', { description: `[[HANG]] ${WINDOWS_TEXT}`, requestKey: `req_${shortId()}${shortId()}` })
    await patch('setup_jobs', `id=eq.${lost.job!.id}`, { status: 'working', created_at: new Date(Date.now() - 8 * 60_000).toISOString(), result_json: null, error_code: null, error_message: null })
    const state = await http('GET', `${app}/api/setup-jobs/${lost.job!.id}`, { headers: a.cookie })
    const view = (state.json as { job?: { status: string; error?: { code: string; message: string } } }).job
    check('a job left unfinished by a worker that died is answered as failed, with "Try again", so no page waits for ever', view?.status === 'failed' && view.error?.code === 'lost' && view.error.message === SETUP_JOB_MESSAGES.lost, view)
    await sleep(8000) // (let the hanging job above end before the next section counts calls)
  }

  // =========================================================================
  section('E. One press is one job; one "create" is one service')
  // =========================================================================
  {
    const requestKey = `req_${shortId()}${shortId()}${shortId()}`
    const before = asked.length
    const [first, second] = await Promise.all([startJob(a.cookie, '/compile', { description: WHEELS_TEXT, requestKey }), startJob(a.cookie, '/compile', { description: WHEELS_TEXT, requestKey })])
    const third = await startJob(a.cookie, '/compile', { description: WHEELS_TEXT, requestKey })
    check('the same press sent three times is the same job', !!first.job && first.job.id === second.job?.id && first.job.id === third.job?.id, [first.job?.id, second.job?.id, third.job?.id])
    await waitForJob(a.cookie, first.job!.id)
    check('and the model was asked once', asked.slice(before).filter((c) => c.kind === 'compile').length === 1, asked.slice(before).length)
    check('one row', (await rows('setup_jobs', `tenant_id=eq.${a.tenantId}&request_key=eq.${requestKey}&select=id`)).length === 1)

    const job = compiled((await waitForJob(a.cookie, first.job!.id)).job)!
    const createKey = `req_${shortId()}${shortId()}${shortId()}`
    const body = serviceBody('Wheel Refurbishment', job, { createKey })
    const one = await http('POST', `${app}/api/services`, { headers: a.cookie, body })
    const two = await http('POST', `${app}/api/services`, { headers: a.cookie, body })
    const made = (await servicesOf(a.tenantId)).filter((s) => s.name === 'Wheel Refurbishment')
    check('"create this service" sent twice (a retry after a failure, a reload) makes one service', one.status === 201 && two.status === 200 && (two.json as { alreadyCreated?: boolean }).alreadyCreated === true && made.length === 1 && (one.json as { service: { id: string } }).service.id === (two.json as { service: { id: string } }).service.id, { one: one.status, two: two.status, made: made.length })
    const elsewhere = await http('POST', `${app}/api/services`, { headers: rival.cookie, body })
    check('the same name for the request from another business is another service, in that business', elsewhere.status === 201 && (await servicesOf(rival.tenantId)).length === 1, elsewhere.status)
  }

  // =========================================================================
  section('F. The two cases of 30 Nov end with prices and required questions that match')
  // =========================================================================
  let windowsServiceId = ''
  {
    const windows = await runJob(a.cookie, '/compile', { description: WINDOWS_TEXT, serviceName: 'Window Cleaning' })
    const w = compiled(windows.job)!
    check('window cleaning: three price lines (per window, per door outside, per door inside) and the minimum', w.priced && w.updatedConfig.pricing.workSteps.length === 3 && w.updatedConfig.pricing.minimumCharge === 45, w.updatedConfig.pricing)
    check('nothing to put right and nothing to decide: every line has its question and every question a price', w.problems.length === 0, w.problems)
    check('the three counts are a menu: the form requires at least one of them', w.menu.length === 3 && w.menu.includes('num_windows'), w.menu)
    const wExamples = await workedExamples(a.cookie, 'Window Cleaning', w)
    check('two worked examples come back from the real engine', wExamples?.length === 2, wExamples)
    check(`the typical job is above the minimum charge (${wExamples?.[1]?.total})`, !!wExamples && wExamples[1]!.total > 45 && !wExamples[1]!.atMinimum, wExamples)
    check('the small job (one window) is the minimum charge, and says so: the two are NOT both at the minimum', !!wExamples && wExamples[0]!.atMinimum && wExamples[0]!.total === 45 && !wExamples.every((e) => e.atMinimum), wExamples)
    const created = await http('POST', `${app}/api/services`, { headers: a.cookie, body: serviceBody('Window Cleaning', w, { pricingSource: { kind: 'typed', text: WINDOWS_TEXT, at: new Date().toISOString(), compiled: true } }) })
    windowsServiceId = (created.json as { service?: { id: string; active: boolean } }).service?.id ?? ''
    check('saved, it is live: it has a working price and its questions match', created.status === 201 && (created.json as { service: { active: boolean } }).service.active === true && (created.json as { readiness: { state: string } }).readiness.state === 'ready', created.json)

    const wheels = await runJob(a.cookie, '/compile', { description: WHEELS_TEXT, serviceName: 'Alloy Wheel Refurbishment' })
    const al = compiled(wheels.job)!
    const size = al.updatedConfig.suggestedFields.find((f) => f.fieldId === 'wheel_size')
    const count = al.updatedConfig.suggestedFields.find((f) => f.fieldId === 'num_wheels')
    check('wheels by size: a price line for each size, each charged per wheel', al.priced && al.updatedConfig.pricing.workSteps.length === 2 && al.updatedConfig.pricing.workSteps.every((s) => (s.when as { fieldId?: string } | undefined)?.fieldId === 'wheel_size' && (s.quantitySource as { fieldId?: string } | undefined)?.fieldId === 'num_wheels'), al.updatedConfig.pricing.workSteps)
    check('the size question decides a price, so it is REQUIRED (the model left it optional; the code made it required and says so)', size?.required === true && al.madeRequired.some((q) => q.fieldId === 'wheel_size'), { size, madeRequired: al.madeRequired })
    check('the count of wheels is required too', count?.required === true, count)
    check('the size question is not "a question that changes nothing": nothing to decide', al.problems.length === 0, al.problems)
    const aExamples = await workedExamples(a.cookie, 'Alloy Wheel Refurbishment', al)
    check(`worked examples: one wheel is the smaller size’s price (${aExamples?.[0]?.total}), three wheels of the larger size is ${aExamples?.[1]?.total}`, aExamples?.[0]?.total === 60 && aExamples?.[1]?.total === 225, aExamples)
    check('for wheels the typical job is three (the first size that passes the minimum); for windows it took ten', aExamples?.[1]?.values.num_wheels === 3 && wExamples?.[1]?.values.num_windows === 10, [aExamples?.[1]?.values, wExamples?.[1]?.values])
    check('the typical job is above the minimum charge', !!aExamples && !aExamples[1]!.atMinimum && aExamples[1]!.total > 60, aExamples)

    // what the model actually wrote on 30 Nov: the same words, a choice no price reads, no price line
    const unused = await runJob(a.cookie, '/compile', { description: `[[UNUSED]] ${WHEELS_TEXT}`, serviceName: 'Alloy Repair' })
    const u = compiled(unused.job)!
    check('the 30 Nov answer (a size question, no price line) comes back NOT priced', u.priced === false, u.priced)
    check(`with the size question flagged in the ticket’s own words`, u.problems.length === 1 && u.problems[0]!.kind === 'decide' && u.problems[0]!.message === QUESTION_NO_PRICE_CHOICE, u.problems)
    check('and asked about as an open question, never dropped', u.ambiguities.some((q) => q.includes('You mentioned "Wheel size"')), u.ambiguities)
    const minimumOnly = compiled((await runJob(a.cookie, '/compile', { description: `[[MINIMUM-ONLY]] ${WINDOWS_TEXT}`, serviceName: 'Window Cleaning' })).job)!
    check('the other 30 Nov answer (only a minimum charge and a base fee) comes back NOT priced', minimumOnly.priced === false && minimumOnly.updatedConfig.pricing.workSteps.length === 0, minimumOnly.priced)
  }

  // =========================================================================
  section('G. A service can never be live without a working price')
  // =========================================================================
  {
    const unpricedBody = { name: 'Conservatory Valet', description: 'A clean of a conservatory.', mediaConfig: { minPhotos: 0, maxPhotos: 4, photoGuidance: null }, workSteps: [], expectedSignals: [], pricingRules: { baseFee: 30, minimumCharge: 45, addons: [], multipliers: [], workSteps: [] }, pricingSource: { kind: 'typed', text: 'About 4 a window, 45 minimum', at: new Date().toISOString(), compiled: false } }
    const created = await http('POST', `${app}/api/services`, { headers: a.cookie, body: { ...unpricedBody, active: true } })
    const svc = (created.json as { service: { id: string; active: boolean }; readiness: { state: string } })
    check('a service with only a minimum charge and a base fee is created SWITCHED OFF, even when asked to be live', created.status === 201 && svc.service.active === false && svc.readiness.state === 'not_priced', created.json)
    const list = await http('GET', `${app}/api/services`, { headers: a.cookie })
    const listed = ((list.json as { services: Array<{ id: string; readiness?: { state: string }; pricing_source_json?: { text?: string } }> }).services ?? []).find((s) => s.id === svc.service.id)
    check(`the services list says it is "${NOT_PRICED_LABEL}"`, listed?.readiness?.state === 'not_priced', listed?.readiness)
    check('and the words the business typed are kept with it, though no prices were made from them', listed?.pricing_source_json?.text === 'About 4 a window, 45 minimum' && (listed.pricing_source_json as { compiled?: boolean }).compiled === false, listed?.pricing_source_json)
    const form = await http('GET', `${app}/api/public/widget/config?tenantKey=${key}`)
    const offered = ((form.json as { services?: Array<{ id: string }> }).services ?? []).map((s) => s.id)
    check('customers are not offered it', form.ok && !offered.includes(svc.service.id) && offered.includes(windowsServiceId), offered)

    const on = await http('PATCH', `${app}/api/services/${svc.service.id}`, { headers: a.cookie, body: { active: true } })
    check('switching it on is refused, in words', on.status === 400 && (on.json as { error: { code: string; message: string } }).error.code === 'NOT_PRICED' && (on.json as { error: { message: string } }).error.message.includes(NOT_PRICED_LABEL), on.json)
    check('and it is still off', (await rows('services', `id=eq.${svc.service.id}&select=active`))[0]?.active === false)
    const chosen = await http('PATCH', `${app}/api/services/${svc.service.id}`, { headers: a.cookie, body: { active: true, showUnpriced: true } })
    check('the business may choose to show it anyway', chosen.ok && (chosen.json as { service: { active: boolean } }).service.active === true, chosen.json)

    const sent = await h.submit(key, svc.service.id, 'Pat Unpriced', [{ fieldId: '_project_description', value: 'Please clean my conservatory' }])
    const quote = await h.waitForQuote(sent.id, (row) => !['queued', 'generating'].includes(String(row.status)))
    const gate = quote.quality_gate_json as { action?: string; reason?: string } | null
    check('a request for it is HELD for the business, never sent', quote.status === 'pending_review' && quote.sent_at === null, { status: quote.status, sent_at: quote.sent_at })
    check('with the reason in words', gate?.action === 'require_review' && String(gate.reason).startsWith(NOT_PRICED_HOLD_REASON), gate)
    check('and it is hidden from the customer until the business approves (not "shown while it waits")', quote.review_hold !== 'shown', quote.review_hold)
    const customerView = await http('GET', `${app}/api/public/quotes/${sent.id}?token=${sent.token}`)
    const seen = JSON.stringify(customerView.json ?? {})
    check('the customer’s own page carries no price', !/"total":\s*(45|30|75)\b/.test(seen) && !seen.includes('"lineItems":[{'), seen.slice(0, 200))
    // the service set to send automatically changes nothing
    await http('PATCH', `${app}/api/services/${svc.service.id}`, { headers: a.cookie, body: { autoSend: true } })
    const auto = await h.submit(key, svc.service.id, 'Sam Unpriced', [{ fieldId: '_project_description', value: 'Please clean my conservatory' }])
    const autoQuote = await h.waitForQuote(auto.id, (row) => !['queued', 'generating'].includes(String(row.status)))
    check('even with the service set to "send automatically", no price is sent', autoQuote.status === 'pending_review' && autoQuote.sent_at === null, { status: autoQuote.status })

    const flat = await http('PATCH', `${app}/api/services/${svc.service.id}`, { headers: a.cookie, body: { pricingRules: { baseFee: 95, minimumCharge: 0, addons: [], multipliers: [], workSteps: [], flatPriceConfirmed: true }, workSteps: [] } })
    check('ticked as "one flat price for every job", it has a working price', flat.ok && (flat.json as { readiness: { state: string } }).readiness.state === 'ready', flat.json)
    const flatQuote = await h.waitForQuote((await h.submit(key, svc.service.id, 'Lee Flat', [{ fieldId: '_project_description', value: 'Please clean my conservatory' }])).id, (row) => !['queued', 'generating'].includes(String(row.status)))
    check('and its request is priced and sent (the service sends automatically): 95', flatQuote.status === 'sent' && Number((flatQuote.pricing_json as { total?: number } | null)?.total ?? flatQuote.total) === 95, { status: flatQuote.status, gate: flatQuote.quality_gate_json })

    const gone = await http('PATCH', `${app}/api/services/${svc.service.id}`, { headers: a.cookie, body: { pricingRules: { baseFee: 95, minimumCharge: 0, addons: [], multipliers: [], workSteps: [] }, workSteps: [] } })
    check('a save that takes its last price away switches it off with the save, and says so', gone.ok && (gone.json as { switchedOff?: boolean; service: { active: boolean } }).switchedOff === true && (gone.json as { service: { active: boolean } }).service.active === false, gone.json)
  }

  // =========================================================================
  section('H. Questions and prices must match, on every save')
  // =========================================================================
  {
    const visit = { id: 'visit', name: 'Visit', description: 'A visit', costType: 'fixed', defaultCost: 80, optional: false }
    const size = { fieldId: 'item_size', label: 'Item size', type: 'dropdown', required: true, options: ['Small', 'Large'] }
    const body = (fields: unknown[], steps: unknown[] = [visit]) => ({ name: `Check ${shortId()}`, description: 'A made-up service', mediaConfig: { minPhotos: 0, maxPhotos: 4, photoGuidance: null }, workSteps: steps, expectedSignals: [], suggestedFields: fields, draftConfig: { scope: { included: [], excluded: [], assumptions: [] }, media: { minPhotos: 0, maxPhotos: 4, photoGuidance: '' }, pricing: { pricingModel: 'fixed', unitType: null, baseFee: 0, minimumCharge: 0, workSteps: steps, addOns: [], siteVisit: { alwaysRecommend: false, confidenceBelowPct: 60, estimateAbove: 1000 } }, expectedSignals: [], suggestedFields: fields, source: 'manual' }, pricingRules: { baseFee: 0, minimumCharge: 0, addons: [], multipliers: [], workSteps: steps } })

    const unused = await http('POST', `${app}/api/services`, { headers: a.cookie, body: body([size]) })
    const u = unused.json as { service: { id: string; active: boolean }; readiness: { state: string; undecided: string[] } }
    check('a priced service with a select that changes no price is saved, and the answer names the question still to decide', unused.status === 201 && u.readiness.state === 'ready' && u.readiness.undecided.join() === 'Item size', unused.json)
    const listedNow = ((await http('GET', `${app}/api/services`, { headers: a.cookie })).json as { services: Array<{ id: string; readiness?: { undecided?: string[] } }> }).services.find((s) => s.id === u.service.id)
    check('the services list carries the same, for the review to hold the business at', listedNow?.readiness?.undecided?.join() === 'Item size', listedNow?.readiness)
    const decided = body([{ ...size, infoOnly: true }])
    const saved = await http('PATCH', `${app}/api/services/${u.service.id}`, { headers: a.cookie, body: { ...decided, name: undefined } })
    check('marked "information only", nothing is left to decide', saved.ok && (saved.json as { readiness: { state: string; undecided: string[] } }).readiness.undecided.length === 0, saved.json)
    const formRow = (await rows('widget_configs', `service_id=eq.${u.service.id}&select=config_json`))[0]?.config_json as { fields?: Array<{ fieldId: string; infoOnly?: boolean }> } | undefined
    check('and the form’s own copy of the question carries the decision', formRow?.fields?.find((f) => f.fieldId === 'item_size')?.infoOnly === true, formRow?.fields)

    const dangling = { id: 'per_window', name: 'Per window', description: 'x', costType: 'per_unit', defaultCost: 4, optional: false, quantitySource: { type: 'form_field', fieldId: 'num_windows' } }
    const broken = await http('PATCH', `${app}/api/services/${u.service.id}`, { headers: a.cookie, body: { ...body([{ ...size, infoOnly: true }], [visit, dangling]), name: undefined } })
    check('a save that leaves a live service with a line pointing at a missing question is REFUSED, in words', broken.status === 400 && (broken.json as { error: { message: string } }).error.message.includes('takes its quantity from a question this service does not have'), broken.json)
    const still = (await rows('service_pricing_rules', `service_id=eq.${u.service.id}&select=rules_json`))[0]?.rules_json as { workSteps?: unknown[] }
    check('and nothing of that save was written', still.workSteps?.length === 1, still.workSteps?.length)

    const born = await http('POST', `${app}/api/services`, { headers: a.cookie, body: body([], [visit, dangling]) })
    const b2 = born.json as { service: { id: string; active: boolean }; readiness: { state: string; problem: string } }
    check('a service CREATED with such a line is saved switched off, labelled, with the sentence that names the line', born.status === 201 && b2.service.active === false && b2.readiness.state === 'check_questions' && b2.readiness.problem.includes('"Per window"'), born.json)
    const bornOn = await http('PATCH', `${app}/api/services/${b2.service.id}`, { headers: a.cookie, body: { active: true } })
    check('and cannot be switched on until the line is put right', bornOn.status === 400 && (bornOn.json as { error: { code: string } }).error.code === 'NOT_READY', bornOn.json)

    const driven = await http('POST', `${app}/api/services`, { headers: a.cookie, body: body([{ fieldId: 'num_windows', label: 'How many windows?', type: 'number', required: false }], [dangling]) })
    const widget = (await rows('widget_configs', `service_id=eq.${(driven.json as { service: { id: string } }).service.id}&select=config_json`))[0]?.config_json as { fields?: Array<{ fieldId: string; required?: boolean }> }
    check('a question a price is worked out from is SAVED as required, whatever the page sent', driven.status === 201 && widget.fields?.[0]?.required === true, widget.fields)

    // the menu: the window service's three optional counts
    const form = await http('GET', `${app}/api/public/widget/config?tenantKey=${key}`)
    const services = (form.json as { services: Array<{ id: string; requireOneOf?: string[] }> }).services
    const windows = services.find((s) => s.id === windowsServiceId)
    check('the customer’s form is told to require at least one of the window service’s three counts', windows?.requireOneOf?.length === 3, windows?.requireOneOf)
    check('a service that is not a menu carries no such key', services.filter((s) => s.id !== windowsServiceId).every((s) => s.requireOneOf === undefined), services.map((s) => s.requireOneOf))
    const none = await h.waitForQuote((await h.submit(key, windowsServiceId, 'Robin None', [{ fieldId: '_project_description', value: 'Clean my windows please' }])).id, (row) => !['queued', 'generating'].includes(String(row.status)))
    check('a request that reaches us with none of them answered is HELD with the reason; the minimum charge is not sent', none.status === 'pending_review' && String((none.quality_gate_json as { reason?: string } | null)?.reason).startsWith(MENU_UNANSWERED_HOLD_REASON), { status: none.status, gate: none.quality_gate_json })
    const some = await h.waitForQuote((await h.submit(key, windowsServiceId, 'Robin Some', [{ fieldId: '_project_description', value: 'Clean my windows please' }, { fieldId: 'num_windows', value: 14 }, { fieldId: 'num_doors_outside', value: 2 }])).id, (row) => !['queued', 'generating'].includes(String(row.status)))
    const total = Number((some.pricing_json as { subtotal?: number } | null)?.subtotal ?? 0)
    check(`with 14 windows and 2 doors outside it is priced: 14 x 4 + 2 x 6 = 68 (got ${total})`, total === 68 && !String((some.quality_gate_json as { reason?: string } | null)?.reason ?? '').includes(MENU_UNANSWERED_HOLD_REASON), { total, status: some.status })
  }

  // =========================================================================
  section('I. The business’s own words are kept with the service')
  // =========================================================================
  {
    const got = await http('GET', `${app}/api/services/${windowsServiceId}`, { headers: a.cookie })
    const source = ((got.json as { service?: { pricing_source_json?: { kind: string; text: string; compiled: boolean } } }).service)?.pricing_source_json
    check('the words typed for the window service come back with it', source?.kind === 'typed' && source.text === WINDOWS_TEXT && source.compiled === true, source)
    const again = await runJob(a.cookie, '/compile', { description: source!.text, serviceName: 'Window Cleaning' })
    check('and can be run again as they are', compiled(again.job)?.priced === true, again.job?.error)
    const changed = await http('PATCH', `${app}/api/services/${windowsServiceId}`, { headers: a.cookie, body: { pricingSource: { kind: 'typed', text: `${WINDOWS_TEXT} Conservatories $30.`, at: new Date().toISOString(), compiled: true, somethingElse: 'x' } } })
    const kept = (await rows('services', `id=eq.${windowsServiceId}&select=pricing_source_json`))[0]?.pricing_source_json as Json
    check('a later description replaces them, and nothing but the words is kept', changed.ok && String(kept.text).endsWith('Conservatories $30.') && !('somethingElse' in kept), kept)
    const theirs = await http('GET', `${app}/api/services/${windowsServiceId}`, { headers: rival.cookie })
    check('another business cannot read them', theirs.status === 404, theirs.status)
  }

  // =========================================================================
  section('J. In a browser: setup with the model hanging, a reload, "Skip for now", "Not priced"')
  // =========================================================================
  {
    const { browserDeps } = await import('./browser.mjs')
    const browser = await browserDeps().chromium.launch()
    const biz = await h.business('t222ui')
    const origin = new URL(app).origin
    const cookies = biz.cookie.Cookie.split('; ').map((pair: string) => ({ name: pair.slice(0, pair.indexOf('=')), value: pair.slice(pair.indexOf('=') + 1), url: origin }))
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
      await ctx.addCookies(cookies)
      const page = await ctx.newPage()
      const shown: string[] = []
      page.on('console', (message: { type(): string; text(): string }) => {
        if (message.type() === 'error') shown.push(message.text())
      })
      await page.goto(`${app}/app/onboarding`, { waitUntil: 'networkidle' })
      await page.getByTestId('trade-option-other').click()
      await page.locator('#trade-other').fill('Home cleaning')
      await page.getByRole('button', { name: 'Continue' }).click()
      await page.getByText("I'll describe it").click()
      await page.locator('textarea').first().fill('We do two things. SERVICE Conservatory Valet. SERVICE Gutter Clearing COSTS 60.')
      await page.getByRole('button', { name: 'Continue' }).click()
      await page.getByText('Looks right — continue').waitFor({ timeout: 60_000 })
      check('setup read the description as a job and lists both services', (await page.locator('body').innerText()).includes('Conservatory Valet') && (await page.locator('body').innerText()).includes('Gutter Clearing'))
      await page.getByText('Looks right — continue').click()

      // ---- the pricing step, the model hanging ----
      await page.getByTestId('pricing-text').waitFor({ timeout: 20_000 })
      check('only the service with no price is asked about', (await page.locator('h1').innerText()).includes('Conservatory Valet'), await page.locator('h1').innerText())
      check('"Skip for now" says what it means before it is pressed', (await page.getByTestId('skip-explained').innerText()).trim() === SKIP_PRICING_EXPLAINED)
      const typed = '[[HANG]] 4 per window, 45 minimum'
      await page.getByTestId('pricing-text').fill(typed)
      await page.getByTestId('set-pricing').click()
      await page.getByTestId('compile-steps').waitFor({ timeout: 10_000 })
      check('while it works the page says what is happening', /Reading your prices|Making questions|Checking/.test(await page.getByTestId('compile-steps').innerText()))
      await page.getByTestId('compile-error').waitFor({ timeout: 60_000 })
      const message = (await page.getByTestId('compile-error').innerText()).trim()
      check('the model hanging: the page shows the plain message', message.startsWith(SETUP_JOB_MESSAGES.timeout) && !looksRaw(message), message)
      check('the button reads "Try again"', (await page.getByTestId('set-pricing').innerText()).trim() === 'Try again')
      check('what was typed is still in the box', (await page.getByTestId('pricing-text').inputValue()) === typed)
      const everything = await page.locator('body').innerText()
      check('nowhere on the page is an error’s own text', !/Unexpected token|is not valid JSON|TypeError|Failed to fetch|AbortError/i.test(everything))
      await page.screenshot({ path: path.join(outDir, 'setup-pricing-failed-1280.png'), fullPage: true })

      // ---- what the model wrote on 30 Nov: a size question no price reads, and no price line ----
      await page.getByTestId('pricing-text').fill(`[[UNUSED]] ${WHEELS_TEXT}`)
      await page.getByTestId('set-pricing').click()
      await page.getByTestId('compile-review').waitFor({ timeout: 60_000 })
      const decide = page.getByTestId('review-decide')
      check('the review flags the size question in the ticket’s own words', (await decide.innerText()).includes(QUESTION_NO_PRICE_CHOICE), await decide.innerText().catch(() => ''))
      check('says there is no price yet, and that the service would be saved as "Not priced"', (await page.getByTestId('review-not-priced').innerText()).includes(NOT_PRICED_LABEL))
      check('asks about it as an open question', (await page.getByTestId('review-open-questions').innerText()).includes('You mentioned "Wheel size"'))
      check('and "That’s right" cannot be pressed until the question is decided', await page.getByTestId('accept-pricing').isDisabled())
      await page.screenshot({ path: path.join(outDir, 'setup-pricing-undecided-1280.png'), fullPage: true })
      await page.getByTestId('decide-price').click()
      await page.getByLabel('Price for Small').fill('60')
      await page.getByLabel('Price for Large').fill('75')
      await page.getByTestId('decide-price-apply').click()
      await page.locator('[data-testid="review-examples"][data-state="ready"]').waitFor({ timeout: 30_000 })
      check('"Set a price for each option": the question now decides a price, the service has one, and it can be accepted', (await page.getByTestId('review-decide').count()) === 0 && (await page.getByTestId('review-not-priced').count()) === 0 && !(await page.getByTestId('accept-pricing').isDisabled()))
      check('and the examples are priced from it by the real engine: the small job is the first option’s price', /^\D60\.00$/.test((await page.getByTestId('example-total-small').innerText()).trim()), await page.getByTestId('example-total-small').innerText())
      const symbolBefore = (await page.getByTestId('example-total-small').innerText()).trim().charAt(0)
      await page.getByRole('button', { name: 'Let me rephrase' }).click()

      // ---- a reload while a job runs picks it up again ----
      const compileJobs = async () => (await rows('setup_jobs', `tenant_id=eq.${biz.tenantId}&kind=eq.compile&select=id`)).length
      const jobsAtStart = await compileJobs()
      await page.getByTestId('pricing-text').fill(`[[SLOW]] ${WINDOWS_TEXT}`)
      await page.getByTestId('set-pricing').click()
      await page.getByTestId('compile-steps').waitFor({ timeout: 10_000 })
      for (let i = 0; i < 40 && (await compileJobs()) === jobsAtStart; i++) await sleep(100)
      const jobsBefore = await compileJobs()
      check('the job was made before the page was reloaded', jobsBefore === jobsAtStart + 1, { jobsAtStart, jobsBefore })
      await page.reload({ waitUntil: 'networkidle' })
      await page.getByTestId('compile-review').waitFor({ timeout: 60_000 })
      check('after a reload in the middle of the work, the page comes back to the same step and shows the job’s result', (await page.locator('h1').innerText()).includes('Conservatory Valet'))
      check('without starting the work a second time', (await compileJobs()) === jobsBefore, { before: jobsBefore, now: await compileJobs() })
      await page.locator('[data-testid="review-examples"][data-state="ready"]').waitFor({ timeout: 30_000 })
      const typical = (await page.getByTestId('example-total-typical').innerText()).trim()
      check(`the review shows two worked examples priced by the real engine (typical job: ${typical})`, /^\D\d/.test(typical) && (await page.getByTestId('example-small').count()) === 1)
      check('in the same currency as before the reload (the region setup started on is kept with everything else)', typical.charAt(0) === symbolBefore, { before: symbolBefore, after: typical })
      check('and says which questions customers must answer', (await page.getByTestId('review-menu').innerText()).includes('at least one of'))
      await page.screenshot({ path: path.join(outDir, 'setup-pricing-review-1280.png'), fullPage: true })
      // a phone's width: the review does not run off the side
      // (loaded at that width, as a phone loads it: the dashboard's menu decides its shape when the page loads.
      // The reload also shows, a second time, that the job's result comes back with the page.)
      await page.setViewportSize({ width: 390, height: 844 })
      await page.reload({ waitUntil: 'networkidle' })
      await page.getByTestId('compile-review').waitFor({ timeout: 60_000 })
      await page.locator('[data-testid="review-examples"][data-state="ready"]').waitFor({ timeout: 30_000 })
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      // when it does not fit: the widest things on the page, widest first (the cause is among them)
      const wide = overflow <= 1 ? [] : await page.evaluate(() => [...document.querySelectorAll('body *')].map((el) => ({ el, w: Math.round(el.getBoundingClientRect().width) })).filter((x) => x.w > document.documentElement.clientWidth).sort((a, b) => a.w - b.w).slice(0, 8).map(({ el, w }) => `${el.tagName.toLowerCase()}${el.getAttribute('data-testid') ? `[${el.getAttribute('data-testid')}]` : ''}.${String(el.className).slice(0, 70)} = ${w}`))
      check('at 390 px the review fits the screen', overflow <= 1, { overflow, wide })
      await page.screenshot({ path: path.join(outDir, 'setup-pricing-review-390.png'), fullPage: true })
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.reload({ waitUntil: 'networkidle' })
      await page.getByTestId('compile-review').waitFor({ timeout: 60_000 })

      // ---- put the result aside, and skip ----
      await page.getByRole('button', { name: 'Let me rephrase' }).click()
      const back = await page.getByTestId('pricing-text').inputValue()
      check('"Let me rephrase" puts the words back in the box', back.includes('per window'), back)
      await page.getByTestId('pricing-text').fill('About 4 a window, 45 minimum')
      await page.getByTestId('skip-pricing').click()
      await page.getByText('Check your prices').waitFor({ timeout: 20_000 })
      check(`skipped, the service is marked "${NOT_PRICED_LABEL}" on "Check your prices"`, (await page.getByTestId('check-not-priced').first().innerText()).includes(NOT_PRICED_LABEL))
      await page.getByRole('button', { name: 'These are my prices' }).click()
      await page.getByRole('button', { name: /Create 2 services/ }).click()
      await page.getByTestId('setup-not-ready').waitFor({ timeout: 60_000 })
      const summary = await page.getByTestId('setup-not-ready').innerText()
      check('the last step says which service is not switched on, and why', summary.includes('Conservatory Valet') && summary.includes(NOT_PRICED_LABEL) && summary.includes('no price is sent'), summary)
      check('with a "Set prices" button', (await page.getByTestId('setup-set-prices').count()) === 1)
      await page.screenshot({ path: path.join(outDir, 'setup-finished-1280.png'), fullPage: true })

      const made = await servicesOf(biz.tenantId)
      const valet = made.find((s) => s.name === 'Conservatory Valet')
      const gutters = made.find((s) => s.name === 'Gutter Clearing')
      check('two services were made, once each', made.length === 2 && !!valet && !!gutters, made.map((s) => s.name))
      check('the priced one is live', gutters?.active === true)
      check('THE POINT: the unpriced one is NOT live', valet?.active === false, valet)
      const told = valet?.pricing_source_json as { kind?: string; text?: string; compiled?: boolean } | null
      check('and the words typed about its prices were kept with it, marked as not yet made into prices', told?.kind === 'typed' && told.text === 'About 4 a window, 45 minimum' && told.compiled === false, told)
      const offered = await http('GET', `${app}/api/public/widget/config?tenantKey=${await h.siteKey(biz)}`)
      check('customers are offered only the priced one', ((offered.json as { services?: Array<{ name: string }> }).services ?? []).map((s) => s.name).join() === 'Gutter Clearing', offered.json)

      // ---- the services page ----
      await page.goto(`${app}/app/services`, { waitUntil: 'networkidle' })
      const row = page.locator('[data-testid="service-row"]', { hasText: 'Conservatory Valet' })
      check(`the services page labels it "${NOT_PRICED_LABEL}"`, (await row.getByTestId('service-readiness').innerText()).trim() === NOT_PRICED_LABEL)
      check('and the priced service carries no such label', (await page.locator('[data-testid="service-row"]', { hasText: 'Gutter Clearing' }).getByTestId('service-readiness').count()) === 0)
      await row.getByTestId('service-set-prices').click()
      await page.getByTestId('what-you-told-us').waitFor({ timeout: 20_000 })
      check('"Set prices" opens the service at its prices, with "What you told us" and the words', (await page.getByTestId('told-text').innerText()).trim() === 'About 4 a window, 45 minimum')
      await page.getByTestId('told-run-again').click()
      await page.waitForFunction(() => (document.querySelector('[data-testid="pricing-description"]') as HTMLTextAreaElement | null)?.value !== '', undefined, { timeout: 5000 }).catch(() => undefined)
      check('"Run it again" puts the words into "Describe your pricing"', (await page.getByTestId('pricing-description').inputValue()) === 'About 4 a window, 45 minimum', await page.getByTestId('pricing-description').inputValue())
      await page.screenshot({ path: path.join(outDir, 'service-what-you-told-us-1280.png'), fullPage: true })
      check('no error was written to the browser’s console by any of this', shown.filter((line) => !/favicon|Failed to load resource/.test(line)).length === 0, shown.slice(0, 3))
      await ctx.close()
    } finally {
      await browser.close()
    }
  }

  exit = finish()
} catch (error) {
  console.error('\nThe check stopped:', error instanceof Error ? `${error.name}: ${error.message}` : error)
  finish()
  exit = 1
} finally {
  standIn.close()
}
process.exit(exit)
