/**
 * T-222 part C: no raw errors. And parts A and B as the web app holds them.
 *
 * On 30 Nov 2026 a page showed a business: Unexpected token 'A', "An error o"... is not valid JSON.
 * The request had passed the host's time limit, the host answered with its own page, and the page's
 * code read that as JSON and showed the parser's complaint.
 *
 *   7. every API route answers JSON for every outcome (the shared wrapper, and every route uses it);
 *   8. one client helper reads every answer, and returns a plain sentence whatever happened;
 *   9. no page that talks to an AI route can show an error's own text; the pages still to be
 *      moved onto the helper are a list that can only get shorter.
 *
 * No model, no network: `fetch` is a stand-in.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NextResponse } from 'next/server'
import { SETUP_JOB_MESSAGES } from '@qolumns/shared'
import { API_MESSAGES, PlainError, apiFetch, looksRaw, plainError } from '@/lib/api-fetch'
import { INTERNAL_ERROR_MESSAGE, isFrameworkSignal, jsonRoute } from '@/lib/api-route'
import { pseudoPages, readDocumentBytes } from '@/lib/setup-read'

const SRC = join(__dirname, '..')
const ROOT = join(SRC, '../../..')
const read = (path: string) => readFileSync(join(SRC, path), 'utf8')
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')

function walk(dir: string, keep: (file: string) => boolean, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (name === 'node_modules' || name === '__tests__') continue
    if (statSync(full).isDirectory()) walk(full, keep, out)
    else if (keep(full)) out.push(relative(SRC, full))
  }
  return out
}

/** The sentence a page showed on 30 Nov 2026, and the host's page it came from */
const THE_INCIDENT = `Unexpected token 'A', "An error o"... is not valid JSON`
const HOST_TIMEOUT_PAGE = 'An error occurred with your deployment\n\nFUNCTION_INVOCATION_TIMEOUT\n\nlhr1::abcde-1764500000000-0123456789ab'

const answer = (body: string, status: number, type = 'application/json') => new Response(body, { status, headers: { 'content-type': type } })
const stub = (impl: (url: string, init?: RequestInit) => Promise<Response>) => vi.stubGlobal('fetch', vi.fn((url: unknown, init?: RequestInit) => impl(String(url), init)))

describe('T-222 item 8: one client helper, and a plain sentence whatever happened', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('a JSON answer that is fine comes back as data', async () => {
    stub(async () => answer(JSON.stringify({ services: [1, 2] }), 200))
    expect(await apiFetch('/api/services')).toEqual({ ok: true, status: 200, data: { services: [1, 2] } })
  })

  it('sends a JSON body with its type, and an empty 204 is an answer', async () => {
    let seen: RequestInit | undefined
    stub(async (_url, init) => {
      seen = init
      return new Response(null, { status: 204 })
    })
    expect(await apiFetch('/api/x', { method: 'PATCH', json: { a: 1 } })).toEqual({ ok: true, status: 204, data: null })
    expect(seen?.body).toBe('{"a":1}')
    expect((seen?.headers as Record<string, string>)['Content-Type']).toBe('application/json')
  })

  it('THE INCIDENT: the host’s own time-limit page (not JSON) is a plain "too long", never a parser’s complaint', async () => {
    stub(async () => answer(HOST_TIMEOUT_PAGE, 504, 'text/plain'))
    const result = await apiFetch('/api/services/ai-draft/compile', { method: 'POST', json: {} })
    expect(result).toEqual({ ok: false, status: 504, code: 'TIMEOUT', message: API_MESSAGES.timeout })
    expect(JSON.stringify(result)).not.toContain('Unexpected token')
    expect(JSON.stringify(result)).not.toContain('An error o')
  })

  it('a crash page, a proxy’s HTML and a 200 that is not JSON are all "something went wrong on our side"', async () => {
    for (const [body, status, type] of [
      ['<!DOCTYPE html><html><body><h1>500</h1>Internal Server Error</body></html>', 500, 'text/html'],
      ['Bad Gateway', 502, 'text/plain'],
      ['<html>hello</html>', 200, 'text/html'],
      ['', 500, 'text/plain'],
    ] as const) {
      stub(async () => answer(body, status, type))
      const result = await apiFetch('/api/x')
      expect(result, `${status} ${type}`).toMatchObject({ ok: false, status, message: API_MESSAGES.server })
    }
  })

  it('no network: a plain sentence, not "Failed to fetch"', async () => {
    stub(async () => {
      throw new TypeError('Failed to fetch')
    })
    expect(await apiFetch('/api/x')).toEqual({ ok: false, status: 0, code: 'NETWORK', message: API_MESSAGES.network })
  })

  it('a request that takes too long is really stopped, and answered as a plain "too long"', async () => {
    let aborted = false
    stub(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            aborted = true
            reject(new DOMException('The operation was aborted.', 'AbortError'))
          })
        })
    )
    const started = Date.now()
    const result = await apiFetch('/api/x', { timeoutMs: 40 })
    expect(result).toEqual({ ok: false, status: 0, code: 'TIMEOUT', message: API_MESSAGES.timeout })
    expect(aborted).toBe(true)
    expect(Date.now() - started).toBeLessThan(2000)
  })

  it('a body that stops arriving half way is a plain sentence too', async () => {
    stub(async () => {
      const broken = new Response('x', { status: 200 })
      Object.defineProperty(broken, 'text', { value: async () => Promise.reject(new TypeError('network error')) })
      return broken
    })
    expect(await apiFetch('/api/x')).toMatchObject({ ok: false, message: API_MESSAGES.network })
  })

  it('our own refusals keep our own sentence; a 5xx, a 401 and a 429 without one get a plain one', async () => {
    stub(async () => answer(JSON.stringify({ error: { code: 'INVALID_INPUT', message: 'Service name is required' } }), 400))
    expect(await apiFetch('/api/x')).toEqual({ ok: false, status: 400, code: 'INVALID_INPUT', message: 'Service name is required' })
    stub(async () => answer(JSON.stringify({ error: { code: 'DB_ERROR' } }), 500))
    expect(await apiFetch('/api/x')).toMatchObject({ code: 'DB_ERROR', message: API_MESSAGES.server })
    stub(async () => answer(JSON.stringify({ error: { code: 'UNAUTHORIZED' } }), 401))
    expect(await apiFetch('/api/x')).toMatchObject({ message: API_MESSAGES.signedOut })
    stub(async () => answer(JSON.stringify({}), 429))
    expect(await apiFetch('/api/x')).toMatchObject({ code: 'HTTP_429', message: API_MESSAGES.tooMany })
    stub(async () => answer(JSON.stringify({ error: {} }), 422))
    expect(await apiFetch('/api/x', { fallback: 'That could not be saved.' })).toMatchObject({ message: 'That could not be saved.' })
    expect(await apiFetch('/api/x')).toMatchObject({ message: API_MESSAGES.refused })
  })

  it('a "message" that is really an error’s own text is never shown, whatever status carried it', async () => {
    for (const raw of [
      THE_INCIDENT,
      'TypeError: Cannot read properties of undefined (reading \'tenant_id\')',
      'Gemini API error: 503 {"error":{"code":503,"message":"The model is overloaded"}}',
      'fetch failed',
      'duplicate key value violates unique constraint "services_create_key_idx" 23505',
      '    at POST (/var/task/apps/web/.next/server/app/api/services/route.js:1:2345)',
      '<html><body>Bad gateway</body></html>',
      'x'.repeat(400),
    ]) {
      expect(looksRaw(raw), raw.slice(0, 40)).toBe(true)
      stub(async () => answer(JSON.stringify({ error: { code: 'FETCH_FAILED', message: raw } }), 400))
      const result = await apiFetch('/api/x', { fallback: 'That did not work.' })
      expect(result, raw.slice(0, 40)).toMatchObject({ ok: false, message: 'That did not work.' })
    }
    // and plain sentences are not mistaken for raw ones
    for (const plain of ['Service name is required', 'That file was not found. Upload it again.', ...Object.values(SETUP_JOB_MESSAGES), ...Object.values(API_MESSAGES), INTERNAL_ERROR_MESSAGE, 'description is too long (max 20,000 characters)']) {
      expect(looksRaw(plain), plain).toBe(false)
    }
  })

  it('a catch that must still say something says a sentence of ours, never the error’s', () => {
    expect(plainError(new TypeError('Failed to fetch'), 'This file did not upload.')).toBe('This file did not upload.')
    expect(plainError(new SyntaxError(THE_INCIDENT))).toBe(API_MESSAGES.server)
    expect(plainError(new PlainError('That file is too large.'), 'x')).toBe('That file is too large.')
    expect(plainError(new PlainError(THE_INCIDENT), 'Fallback.')).toBe('Fallback.')
    expect(plainError('a string', 'Fallback.')).toBe('Fallback.')
  })
})

describe('T-222 item 7: every API route answers JSON for every outcome', () => {
  const request = new Request('https://app.example.test/api/made-up?x=1', { method: 'POST' })

  it('a handler that throws answers 500 JSON with a plain sentence, and nothing of the error', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const wrapped = jsonRoute(async (_request: Request): Promise<Response> => {
      throw new Error('column "secret_thing" does not exist: a customer said something private')
    })
    const response = await wrapped(request)
    expect(response.status).toBe(500)
    expect(response.headers.get('content-type')).toContain('application/json')
    expect(await response.json()).toEqual({ error: { code: 'INTERNAL_ERROR', message: INTERNAL_ERROR_MESSAGE } })
    // logged: the method, the path and the error's NAME; never its message
    const logged = quiet.mock.calls.flat().join(' ')
    expect(logged).toContain('POST /api/made-up')
    expect(logged).toContain('Error')
    expect(logged).not.toContain('secret_thing')
    expect(logged).not.toContain('customer said')
    quiet.mockRestore()
  })

  it('a handler that ends without answering is JSON too; one that throws a value that is not an error likewise', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect((await jsonRoute(async (_request: Request) => undefined)(request)).status).toBe(500)
    const thrown = await jsonRoute(async (_request: Request): Promise<Response> => {
      throw 'a string'
    })(request)
    expect(await thrown.json()).toEqual({ error: { code: 'INTERNAL_ERROR', message: INTERNAL_ERROR_MESSAGE } })
    quiet.mockRestore()
  })

  it('a handler’s own answer passes through untouched, JSON or not, with its arguments', async () => {
    const json = await jsonRoute(async (_request: Request, context: { params: { id: string } }) => NextResponse.json({ id: context.params.id }, { status: 201 }))(request, { params: { id: 'svc_1' } })
    expect(json.status).toBe(201)
    expect(await json.json()).toEqual({ id: 'svc_1' })
    const text = await jsonRoute(async () => new Response('BEGIN:VCALENDAR', { headers: { 'content-type': 'text/calendar' } }))()
    expect(await text.text()).toBe('BEGIN:VCALENDAR')
  })

  it('the framework’s own signals (a redirect, "not found", "this cannot be made at build time") reach the framework', async () => {
    for (const digest of ['NEXT_REDIRECT;replace;/login;307;', 'NEXT_NOT_FOUND', 'DYNAMIC_SERVER_USAGE']) {
      const signal = Object.assign(new Error('signal'), { digest })
      expect(isFrameworkSignal(signal)).toBe(true)
      await expect(jsonRoute(async () => { throw signal })()).rejects.toBe(signal)
    }
    expect(isFrameworkSignal(new Error('an ordinary failure'))).toBe(false)
    expect(isFrameworkSignal(Object.assign(new Error('x'), { digest: '1234567' }))).toBe(false)
  })

  it('EVERY route file exports its handlers through the wrapper, and in no other way', () => {
    const routes = walk(join(SRC, 'app/api'), (file) => /[\\/]route\.ts$/.test(file))
    expect(routes.length).toBeGreaterThanOrEqual(160)
    const METHODS = '(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)'
    for (const file of routes) {
      const text = code(file)
      expect(text, file).toContain("import { jsonRoute } from '@/lib/api-route'")
      // no handler is exported bare
      expect(text, file).not.toMatch(new RegExp(`export\\s+(?:async\\s+)?function\\s+${METHODS}\\b`))
      expect(text, file).not.toMatch(new RegExp(`export\\s+(?:const|let|var)\\s+${METHODS}\\b`))
      // every handler the file defines is wrapped and exported under its own name
      const defined = [...text.matchAll(new RegExp(`^(?:async\\s+)?function\\s+(${METHODS})\\(`, 'gm'))].map((m) => m[1]!)
      expect(defined.length, file).toBeGreaterThan(0)
      for (const method of defined) {
        expect(text, `${file}: ${method}`).toContain(`const route${method} = jsonRoute(${method})`)
        expect(text, `${file}: ${method}`).toMatch(new RegExp(`export \\{[^}]*\\broute${method} as ${method}\\b[^}]*\\}`))
      }
    }
  })
})

describe('T-222 item 9: no page can show a raw error string or a JSON parse message', () => {
  const CLIENT = walk(SRC, (file) => /\.(ts|tsx)$/.test(file) && !/[\\/]app[\\/]api[\\/]/.test(file)).filter((file) => /^(app|components)[\\/]/.test(file) || file === 'lib/use-setup-job.ts' || file === 'lib/upload-document.ts')

  /** A page that talks to an AI route, to a setup job, or uploads the file one reads */
  const AI_ADDRESSES = ['/api/services/ai-draft', '/api/setup-jobs', '/api/services/preview-price', '/api/uploads/init']
  /**
   * Two older pages read their answer safely by hand and show a fixed sentence: PricingTest (T-204,
   * `.json().catch(() => null)`) and ProblemForm (T-197, through the help panel's own `postJson`,
   * which does the same). Held below as they are.
   */
  const READS_SAFELY_BY_HAND: Record<string, string> = { 'components/services/PricingTest.tsx': '.json().catch(() => null)', 'components/help/ProblemForm.tsx': 'postJson<' }

  it('every page that talks to an AI route, a setup job or the upload reads its answer through the one helper', () => {
    const callers = CLIENT.filter((file) => AI_ADDRESSES.some((address) => read(file).includes(address)))
    expect(callers.length).toBeGreaterThanOrEqual(7)
    for (const file of callers) {
      const text = code(file)
      if (file in READS_SAFELY_BY_HAND) {
        expect(text, file).toContain(READS_SAFELY_BY_HAND[file]!)
        expect(text, file).not.toMatch(/instanceof Error \? \w+\.message/)
        continue
      }
      // no answer of our API is read by hand
      expect(text, file).not.toMatch(/\bfetch\(\s*[`'"]\/api\//)
      expect(text, file).not.toMatch(/\.json\(\)/)
      // and no error's own text is put on screen
      expect(text, file).not.toMatch(/instanceof Error \? \w+\.message/)
      expect(text, file).not.toMatch(/\b(?:err|error|e)\.message\b/)
      expect(text, file).toMatch(/apiFetch|useSetupJob|uploadDocument/)
    }
  })

  it('the help panel’s own helper reads an answer safely too', () => {
    expect(code('components/help/parts.tsx')).toMatch(/\.json\(\)\.catch\(\(\) => null\)/)
  })

  it('setup, the services pages and the customer’s form show no error’s own text anywhere', () => {
    for (const file of [
      'components/onboarding/OnboardingFlow.tsx',
      'components/onboarding/CheckPricesStep.tsx',
      'components/onboarding/TestQuoteStep.tsx',
      'components/services/PricingComposer.tsx',
      'components/services/CompileReview.tsx',
      'components/services/AIDraftRefinementPanel.tsx',
      'components/services/BulkServiceUpload.tsx',
      'components/services/TemplatePicker.tsx',
      'app/(dashboard)/app/services/page.tsx',
      'components/embed/EstimateWidget.tsx',
      'lib/use-setup-job.ts',
      'lib/upload-document.ts',
    ]) {
      const text = code(file)
      expect(text, file).not.toMatch(/instanceof Error \? \w+\.message/)
      expect(text, file).not.toMatch(/Error: \$\{/)
    }
  })

  /**
   * Pages that still read an answer by hand and can put an error's own text on screen (a parser's
   * complaint on a non-JSON answer, the browser's "Failed to fetch"). T-222 left fifteen of them
   * FOR LATER, by the ticket's own word, on a list that could only get shorter. T-225 (E6) moved
   * all fifteen onto the helper, so the list is empty: a page that shows an error's own text now
   * fails the test below, whichever page it is.
   */
  const LEFT_FOR_LATER: string[] = []
  /** The fifteen that were on the list: each now reads every answer of our API through the helper */
  const MOVED_IN_T225 = [
    'app/(dashboard)/app/analytics/page.tsx',
    'app/(dashboard)/app/quotes/[quoteId]/trace/page.tsx',
    'app/(dashboard)/app/quotes/page.tsx',
    'app/(dashboard)/app/settings/billing/page.tsx',
    'app/(dashboard)/app/settings/branding/page.tsx',
    'app/(dashboard)/app/settings/page.tsx',
    'app/admin/activity/page.tsx',
    'app/admin/quotes/page.tsx',
    'app/admin/tenants/page.tsx',
    'components/analytics/FinalInvoiceCard.tsx',
    'components/home/WaitingForYou.tsx',
    'components/quotes/UnfinishedLeads.tsx',
    'components/settings/LogoUpload.tsx',
    'components/settings/NotificationsSettings.tsx',
    'components/share/FormFieldsBuilder.tsx',
  ]

  it('T-225: the fifteen pages once left for later hold to the same rules as the pages that talk to an AI route', () => {
    expect(LEFT_FOR_LATER).toEqual([])
    for (const file of MOVED_IN_T225) {
      const text = code(file)
      // no answer of our API is read by hand
      expect(text, file).not.toMatch(/\bfetch\(\s*[`'"]\/api\//)
      expect(text, file).not.toMatch(/\.json\(\)/)
      // and no error's own text is put on screen
      expect(text, file).not.toMatch(/instanceof Error \? \w+\.message/)
      expect(text, file).not.toMatch(/\b(?:err|error|e)\.message\b/)
      expect(text, file).toContain("import { apiFetch } from '@/lib/api-fetch'")
    }
  })

  it('the pages that can still show an error’s own text are exactly the list left for later: no new one, and none excused by mistake', () => {
    const found = CLIENT.filter((file) => /instanceof Error \? \w+\.message/.test(code(file))).sort()
    expect(found).toEqual([...LEFT_FOR_LATER].sort())
  })

  it('no route hands an exception’s own message to a page as its answer', () => {
    const routes = walk(join(SRC, 'app/api'), (file) => /[\\/]route\.ts$/.test(file))
    const offenders = routes.filter((file) => /message:\s*(?:\w+Error|error|err|e)\s+instanceof Error \? (?:\w+Error|error|err|e)\.message/.test(code(file)))
    expect(offenders).toEqual([])
  })
})

describe('T-222 part A: no slow AI work inside a web request', () => {
  const folder = 'app/api/services/ai-draft'
  const routes = [`${folder}/route.ts`, ...readdirSync(join(SRC, folder), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => `${folder}/${d.name}/route.ts`)]

  it('the six setup routes ask no model: each checks the request, starts a job and answers at once', () => {
    expect(routes).toHaveLength(6)
    for (const file of routes) {
      const text = code(file)
      expect(text, file).toContain('return jobStarted(await startSetupJob(')
      expect(text, file).not.toContain('generativelanguage')
      expect(text, file).not.toContain('GEMINI_API_KEY')
      expect(text, file).not.toContain('callGemini')
      expect(text, file).not.toMatch(/\bfetch\(/)
      // and none of them needs a long time limit any more
      expect(text, file).not.toContain('maxDuration')
    }
    const kinds = routes.map((file) => /kind: '(\w+)'/.exec(code(file))?.[1]).sort()
    expect(kinds).toEqual(['compile', 'document_pricing', 'document_services', 'draft', 'refine', 'site_services'])
  })

  it('there is no made-up "fallback draft" any more: a failed draft is a failed job, said plainly', () => {
    const text = read(`${folder}/route.ts`)
    expect(code(`${folder}/route.ts`)).not.toContain('getFallbackDraft')
    expect(code(`${folder}/route.ts`)).not.toContain('Service Delivery')
    expect(text).toContain('there is no "fallback draft" any more')
  })

  it('the web app’s own model helper for drafts is gone (the worker asks the model)', () => {
    expect(code(`${folder}/shared.ts`)).not.toContain('callGemini')
    expect(code(`${folder}/shared.ts`)).not.toContain('fetch(')
  })

  it('the job’s state is one business’s own, and the route that reads a site or a file for the worker is the worker’s alone', () => {
    const status = code('app/api/setup-jobs/[id]/route.ts')
    expect(status).toContain('const auth = await requireTenant()')
    expect(status).toContain('readSetupJob(auth.tenantId, id)')
    const lib = code('lib/setup-jobs.ts')
    // every read and write of a job is by the business's own id
    for (const fn of ['readSetupJob', 'openJobInSlot', 'markSetupJobSeen']) {
      const body = lib.slice(lib.indexOf(`export async function ${fn}(`))
      expect(body.slice(0, body.indexOf('\n}\n')), fn).toContain(".eq('tenant_id', tenantId)")
    }
    const internal = code('app/api/internal/setup/read/route.ts')
    expect(internal.indexOf("if (!fromTheWorker(request)) return fail(404, 'NOT_FOUND')")).toBeGreaterThan(0)
    expect(internal.indexOf('fromTheWorker(request)')).toBeLessThan(internal.indexOf('request.json()'))
    // T-221: a file is read only as the business it belongs to
    expect(internal).toContain(".eq('id', body.assetId).eq('tenant_id', body.tenantId)")
    expect(internal).not.toContain('generativelanguage')
  })

  it('the daily job deletes setup jobs after 7 days', () => {
    expect(code('app/api/cron/passes.ts')).toContain('await deleteOldSetupJobs(supabase, SETUP_JOB_LIMITS.keepDays)') // T-225: a pass of the clean-up job
  })

  it('the migration is additive: one new table a business can only read, and two new columns', () => {
    const sql = readFileSync(join(ROOT, 'supabase/migrations/00000000000061_t222_setup_jobs.sql'), 'utf8')
    const statements = sql.replace(/--.*$/gm, '')
    expect(statements).not.toMatch(/\bDROP\s+(TABLE|COLUMN)\b/i)
    expect(statements).not.toMatch(/\bALTER\s+COLUMN\b/i)
    expect(statements).toContain('ALTER TABLE setup_jobs ENABLE ROW LEVEL SECURITY')
    expect(statements).toContain('REVOKE ALL ON setup_jobs FROM anon')
    expect(statements).toContain('REVOKE ALL ON setup_jobs FROM authenticated')
    expect(statements).toMatch(/GRANT SELECT \([^)]*\) ON setup_jobs TO authenticated/)
    // the run's own figures are not for a business
    expect(/GRANT SELECT \(([^)]*)\) ON setup_jobs TO authenticated/.exec(statements)![1]).not.toContain('stats_json')
    expect(statements).not.toMatch(/GRANT (INSERT|UPDATE|DELETE|ALL)[^;]*ON setup_jobs TO authenticated/)
    expect(statements).toContain('UNIQUE (tenant_id, request_key)')
    expect(statements).toContain('ADD COLUMN IF NOT EXISTS pricing_source_json JSONB')
    expect(statements).toContain('ADD COLUMN IF NOT EXISTS create_key TEXT')
  })
})

describe('T-222 item 6: a document is read page by page, and a scan or a picture is sent whole', () => {
  const noFile = async () => null
  const aFile = async () => ({ url: 'https://storage.example.test/signed', mimeType: 'application/pdf' })

  it('text with no pages of its own is cut into runs at line ends', () => {
    const text = Array.from({ length: 200 }, (_, i) => `Item ${i + 1} ........ 40`).join('\n')
    const pages = pseudoPages(text, 1000)
    expect(pages.length).toBeGreaterThan(3)
    expect(pages.every((page) => page.length <= 1000)).toBe(true)
    expect(pages.join('\n')).toBe(text)
  })

  it('a text file comes back as pages; an empty file and a picture too large are plain sentences', async () => {
    const bytes = new TextEncoder().encode(Array.from({ length: 300 }, (_, i) => `Item ${i + 1} ........ 40`).join('\n'))
    const read = await readDocumentBytes(bytes, 'text/plain', noFile)
    expect(read.ok && 'pages' in read && read.pages.length).toBeGreaterThan(1)
    expect(await readDocumentBytes(new Uint8Array(0), 'application/pdf', noFile)).toMatchObject({ ok: false, code: 'unreadable' })
    const tooLarge = await readDocumentBytes(new Uint8Array(8_000_000), 'image/jpeg', aFile)
    expect(tooLarge).toMatchObject({ ok: false, code: 'unreadable' })
    expect(looksRaw((tooLarge as { message: string }).message)).toBe(false)
  })

  it('a picture is answered as "send the file itself", with where to fetch it', async () => {
    const picture = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
    expect(await readDocumentBytes(picture, 'image/jpeg', aFile)).toEqual({ ok: true, file: { url: 'https://storage.example.test/signed', mimeType: 'application/pdf' } })
    expect(await readDocumentBytes(picture, 'image/jpeg', noFile)).toMatchObject({ ok: false })
  })
})
