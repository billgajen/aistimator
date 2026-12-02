/**
 * T-225 (E1): a business's copy of its data, made in the background.
 *
 * The web app writes a row in `data_exports` and hands its id to this worker (the queue in
 * production, directly in local development: the same way a setup job travels). Here the copy is
 * made and the row is finished: `ready` with where the zip is and when it expires, or `failed`
 * with a code of our own.
 *
 * The rules:
 *   - A copy is made ONCE. The row is claimed by a write that only succeeds while it is still
 *     "queued"; a second delivery of the same message finds it claimed and does nothing.
 *   - ONLY this business's rows. Every read is by the business's own id, with exactly the columns
 *     listed in data-export-tables.ts, and a row that comes back carrying another business's id is
 *     thrown away before anything is written.
 *   - No secret and none of our own workings: what is not in that list is not read.
 *   - Rows are read a page at a time and each file is compressed as it is written, so a business
 *     with many quotes does not have to fit in memory as text.
 *   - The zip is stored privately, under the business's own folder. Nobody is sent the file or an
 *     address of it: the email says it is ready, and the business downloads it signed in.
 *
 * Only ids, counts, sizes and times are logged: never a row.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { ACCOUNT_DATA, EXPORT_CONTENTS_LINE, PRODUCT_NAME, errorNameOf, exportObjectKey, exportReadyEmail, isDataExportJob, type AccountActor, type DataExportJob } from '@qolumns/shared'
import { CUSTOMER_COLUMNS, CustomerList, csvHeader, csvRow, pick, pickObject, withoutWorkingKeys } from './data-export-format'
import { storeExport, type ExportStoreEnv } from './data-export-store'
import { DOCUMENT_KEYS, EXPORT_FILES, EXPORT_TABLES, SOURCE_KEYS, type ExportTable } from './data-export-tables'
import { sendEmail } from './email/postmark'
import { getSupabaseClient } from './supabase'
import { ZipWriter, type ZipEntry, type ZipResult } from './zip'

export { isDataExportJob }
export type { DataExportJob }

type Db = Pick<SupabaseClient, 'from' | 'auth'>
type Row = Record<string, unknown>

export interface DataExportEnv extends ExportStoreEnv {
  APP_URL?: string
  POSTMARK_API_TOKEN?: string
  POSTMARK_FROM_EMAIL?: string
  SUPABASE_URL?: string
  SUPABASE_SERVICE_KEY?: string
  QUOTE_JOBS?: { send(body: DataExportJob): Promise<unknown> }
}

export const EXPORT_LIMITS = {
  /** Rows read at a time */
  page: 500,
  /** The most rows of one kind in a copy. Past it the copy says so in its README and stops there. */
  maxRows: 50_000,
  /** Ids in one "these rows" read (they travel in the request's address) */
  idsPerRead: 100,
  /** The largest zip made, compressed. Past it the job fails in plain words. */
  maxZipBytes: 60 * 1024 * 1024,
  /** Deliveries of a job that could not even be started before it is given up */
  deliveries: 3,
} as const

export type ExportErrorCode = 'read_failed' | 'too_large' | 'store_failed' | 'failed'

/** A copy that ends with a code of our own */
export class ExportFailure extends Error {
  constructor(readonly code: ExportErrorCode) {
    super(`data export failed: ${code}`)
    this.name = 'ExportFailure'
  }
}

/** The columns asked for: the listed ones, and the business's id so each row can be checked */
const selectOf = (source: ExportTable): string => [...new Set([...source.columns, ...(source.scope === 'tenant_id' ? ['id', 'tenant_id'] : ['id'])])].join(', ')

/** Is this row this business's? A row that is not is never written, whatever the read returned. */
const isOwn = (row: Row | null | undefined, source: ExportTable, tenantId: string): row is Row => !!row && (source.scope === 'id' ? row.id === tenantId : row.tenant_id === tenantId)

async function readOne(db: Db, source: ExportTable, tenantId: string): Promise<Row | null> {
  const { data, error } = await db.from(source.table).select(selectOf(source)).eq(source.scope, tenantId).limit(1)
  if (error) throw new ExportFailure('read_failed')
  const row = ((data ?? []) as unknown as Row[])[0]
  return isOwn(row, source, tenantId) ? pick(row, source.columns) : null
}

/** A table's rows for this business, a page at a time in id order. `cut` is told when the row limit stopped it. */
async function* readPages(db: Db, source: ExportTable, tenantId: string, limits: { page: number; maxRows: number }, cut?: () => void): AsyncGenerator<Row[]> {
  let after: string | null = null
  let read = 0
  for (;;) {
    let query = db.from(source.table).select(selectOf(source)).eq('tenant_id', tenantId).order('id', { ascending: true }).limit(limits.page)
    if (after !== null) query = query.gt('id', after)
    const { data, error } = await query
    if (error) throw new ExportFailure('read_failed')
    const rows = (data ?? []) as unknown as Row[]
    if (rows.length > 0) yield rows.filter((row) => isOwn(row, source, tenantId)).map((row) => pick(row, source.columns))
    if (rows.length < limits.page) return
    after = String(rows[rows.length - 1]!.id)
    read += rows.length
    if (read >= limits.maxRows) {
      cut?.()
      return
    }
  }
}

async function readAll(db: Db, source: ExportTable, tenantId: string, limits: { page: number; maxRows: number }, cut?: () => void): Promise<Row[]> {
  const out: Row[] = []
  for await (const page of readPages(db, source, tenantId, limits, cut)) out.push(...page)
  return out
}

/** The requests these quotes came from, by id, and still only this business's */
async function requestsFor(db: Db, tenantId: string, ids: string[], idsPerRead: number): Promise<Map<string, Row>> {
  const source = EXPORT_TABLES.requests
  const found = new Map<string, Row>()
  for (let at = 0; at < ids.length; at += idsPerRead) {
    const { data, error } = await db.from(source.table).select(selectOf(source)).eq('tenant_id', tenantId).in('id', ids.slice(at, at + idsPerRead))
    if (error) throw new ExportFailure('read_failed')
    for (const row of (data ?? []) as unknown as Row[]) if (isOwn(row, source, tenantId)) found.set(String(row.id), pick(row, source.columns))
  }
  return found
}

/** A JSON file that is one array, written an item at a time */
class JsonArrayFile {
  private count = 0
  constructor(private readonly entry: ZipEntry) {}
  async push(item: unknown): Promise<void> {
    await this.entry.write(`${this.count === 0 ? '[\n' : ',\n'}${JSON.stringify(item)}`)
    this.count++
  }
  async close(): Promise<void> {
    await this.entry.write(this.count === 0 ? '[]\n' : '\n]\n')
    await this.entry.close()
  }
}

const QUOTE_CSV = [
  'id', 'created_at', 'status', 'is_test', 'document_type', 'service', 'customer_name', 'customer_email', 'customer_phone', 'job_address', 'job_postcode',
  'currency', 'subtotal', 'tax', 'total', 'sent_at', 'viewed_at', 'accepted_at', 'declined_at', 'decline_reason', 'paid_at', 'final_invoice_amount', 'business_notes',
] as const
const SERVICE_CSV = ['id', 'name', 'active', 'description', 'document_type_default', 'created_at', 'updated_at'] as const
const CALL_CSV = [
  'id', 'kind', 'placed_on', 'status', 'business_status', 'started_at', 'ended_at', 'seconds', 'outcome', 'needs_action', 'contact_name', 'contact_email', 'contact_phone',
  'quote_id', 'made_quote_id', 'booking_id',
] as const

/** A call's plain columns in calls.json (its contact, notes, transcript and what was passed on are added under their own names) */
const CALL_JSON = EXPORT_TABLES.calls.columns.filter((column) => !column.endsWith('_json'))

const obj = (value: unknown): Row => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Row) : {})

export interface ExportCounts {
  quotes: number
  customers: number
  services: number
  bookings: number
  unfinishedRequests: number
  messages: number
  calls: number
  /** Kinds of row the copy stopped short on (the row limit) */
  cut: string[]
}

export interface BuiltExport {
  zip: ZipResult
  counts: ExportCounts
  businessName: string
  isDemo: boolean
}

/**
 * Read one business's rows and write them into a zip. Reads only; writes nothing to the database.
 * Throws `ExportFailure` when a read fails or the copy would be too large.
 */
export async function buildExport(db: Db, tenantId: string, options: { now?: Date; limits?: Partial<Record<keyof typeof EXPORT_LIMITS, number>>; compress?: boolean } = {}): Promise<BuiltExport> {
  const now = options.now ?? new Date()
  const limits: Record<keyof typeof EXPORT_LIMITS, number> = { ...EXPORT_LIMITS, ...options.limits }
  const zip = new ZipWriter({ now, compress: options.compress })
  const counts: ExportCounts = { quotes: 0, customers: 0, services: 0, bookings: 0, unfinishedRequests: 0, messages: 0, calls: 0, cut: [] }
  const cut = (what: string) => () => void counts.cut.push(what)
  const open: ZipEntry[] = []
  const start = (name: string): ZipEntry => {
    const entry = zip.entry(name)
    open.push(entry)
    return entry
  }
  const roomLeft = () => {
    if (zip.bytesHeld + open.reduce((sum, entry) => sum + entry.bytesHeld, 0) > limits.maxZipBytes) throw new ExportFailure('too_large')
  }

  // ---- the business, its settings, its plan, its calendar, its assistant ----
  const business = await readOne(db, EXPORT_TABLES.business, tenantId)
  if (!business) throw new ExportFailure('read_failed')
  // (whether it is the example business is asked on its own: that column is not one a copy holds)
  const demoRead = await db.from('tenants').select('id, is_demo').eq('id', tenantId).limit(1)
  const isDemo = ((demoRead.data ?? []) as unknown as Row[]).some((row) => row.id === tenantId && row.is_demo === true)

  const [plan, calendar, assistant, facts, answers, sources, formSettings] = [
    await readOne(db, EXPORT_TABLES.plan, tenantId),
    await readOne(db, EXPORT_TABLES.calendar, tenantId),
    await readOne(db, EXPORT_TABLES.assistant, tenantId),
    await readAll(db, EXPORT_TABLES.assistantFacts, tenantId, limits, cut('assistant facts')),
    await readAll(db, EXPORT_TABLES.assistantAnswers, tenantId, limits, cut('assistant answers')),
    await readAll(db, EXPORT_TABLES.assistantSources, tenantId, limits, cut('assistant sources')),
    await readAll(db, EXPORT_TABLES.formSettings, tenantId, limits, cut('form settings')),
  ]
  const formOf = new Map(formSettings.map((row) => [row.service_id === null || row.service_id === undefined ? '' : String(row.service_id), row.config_json ?? null]))
  await zip.add(
    'settings.json',
    `${JSON.stringify({ madeAt: now.toISOString(), business, plan, form: formOf.get('') ?? null, calendar, assistant: { settings: assistant, taught: facts, answers, sources } }, null, 2)}\n`
  )

  // ---- services, with their prices and form questions ----
  const services = await readAll(db, EXPORT_TABLES.services, tenantId, limits, cut('services'))
  const rules = await readAll(db, EXPORT_TABLES.pricingRules, tenantId, limits, cut('prices'))
  const rulesOf = new Map(rules.map((row) => [String(row.service_id), row.rules_json ?? null]))
  const serviceName = new Map(services.map((row) => [String(row.id), typeof row.name === 'string' ? row.name : '']))
  counts.services = services.length
  await zip.add('services.csv', csvHeader(SERVICE_CSV) + services.map((row) => csvRow(SERVICE_CSV, row)).join(''))
  await zip.add('services.json', `${JSON.stringify(services.map((row) => ({ ...row, pricing: rulesOf.get(String(row.id)) ?? null, form: formOf.get(String(row.id)) ?? null })), null, 2)}\n`)

  // ---- quotes, each with its request; and from the requests, the customers ----
  const customers = new CustomerList()
  const quotesCsv = start('quotes.csv')
  const quotesJson = new JsonArrayFile(start('quotes.json'))
  await quotesCsv.write(csvHeader(QUOTE_CSV))
  for await (const page of readPages(db, EXPORT_TABLES.quotes, tenantId, limits, cut('quotes'))) {
    const requestIds = [...new Set(page.map((quote) => quote.quote_request_id).filter((id): id is string => typeof id === 'string' && id.length > 0))]
    const requests = await requestsFor(db, tenantId, requestIds, limits.idsPerRead)
    for (const quote of page) {
      const request = requests.get(String(quote.quote_request_id)) ?? null
      const customer = obj(quote.customer_json)
      const pricing = obj(quote.pricing_json)
      const who = {
        name: request?.customer_name ?? customer.name,
        email: request?.customer_email ?? customer.email,
        phone: request?.customer_phone ?? customer.phone,
        address: request?.job_address ?? customer.address,
        postcode: request?.job_postcode,
      }
      if (quote.is_test !== true) customers.add(who, request?.created_at ?? quote.created_at)
      await quotesCsv.write(
        csvRow(QUOTE_CSV, {
          ...quote,
          service: serviceName.get(String(quote.service_id)) ?? '',
          customer_name: who.name,
          customer_email: who.email,
          customer_phone: who.phone,
          job_address: who.address,
          job_postcode: who.postcode,
          currency: pricing.currency,
          subtotal: pricing.subtotal,
          tax: pricing.taxAmount,
          total: pricing.total,
        })
      )
      await quotesJson.push({
        id: quote.id,
        status: quote.status,
        documentType: quote.document_type,
        isTest: quote.is_test === true,
        isGeneralInquiry: quote.is_general_inquiry === true,
        version: quote.version,
        createdAt: quote.created_at,
        sentAt: quote.sent_at,
        viewedAt: quote.viewed_at,
        acceptedAt: quote.accepted_at,
        declinedAt: quote.declined_at,
        declineReason: quote.decline_reason,
        paidAt: quote.paid_at,
        service: { id: quote.service_id, name: serviceName.get(String(quote.service_id)) ?? null },
        customer: pickObject(quote.customer_json, ['name', 'email', 'phone', 'address']),
        request: request && {
          id: request.id,
          createdAt: request.created_at,
          customerName: request.customer_name,
          customerEmail: request.customer_email,
          customerPhone: request.customer_phone,
          jobAddress: request.job_address,
          jobPostcode: request.job_postcode,
          jobQuantity: request.job_quantity,
          answers: request.job_answers,
          from: pickObject(request.source_json, SOURCE_KEYS),
        },
        pricing: withoutWorkingKeys(quote.pricing_json),
        document: pickObject(quote.content_json, DOCUMENT_KEYS),
        questions: quote.clarification_questions_json ?? null,
        answers: quote.clarification_answers_json ?? null,
        acceptance: quote.acceptance_json ?? null,
        timeNeeded: quote.time_needed ?? null,
        businessNotes: quote.business_notes,
        finalInvoice: quote.final_invoice_amount === null || quote.final_invoice_amount === undefined ? null : { amount: quote.final_invoice_amount, recordedAt: quote.final_invoice_recorded_at, note: quote.final_invoice_note },
      })
      counts.quotes++
    }
    roomLeft()
  }
  await quotesCsv.close()
  await quotesJson.close()
  open.length = 0

  counts.customers = customers.size
  await zip.add('customers.csv', csvHeader(CUSTOMER_COLUMNS) + customers.rows().map((row) => csvRow(CUSTOMER_COLUMNS, row as unknown as Row)).join(''))

  // ---- the row-like rest ----
  const rowsFile = async (name: string, source: ExportTable, what: string, keep: (row: Row) => boolean = () => true): Promise<number> => {
    const columns = source.columns
    const entry = start(name)
    let written = 0
    await entry.write(csvHeader(columns))
    for await (const page of readPages(db, source, tenantId, limits, cut(what))) {
      const kept = page.filter(keep)
      if (kept.length > 0) await entry.write(kept.map((row) => csvRow(columns, row)).join(''))
      written += kept.length
      roomLeft()
    }
    await entry.close()
    open.length = 0
    return written
  }
  counts.bookings = await rowsFile('bookings.csv', EXPORT_TABLES.bookings, 'bookings')
  counts.unfinishedRequests = await rowsFile('unfinished-requests.csv', EXPORT_TABLES.leads, 'unfinished requests', (row) => !row.completed_at && !row.quote_id)
  counts.messages = await rowsFile('customer-messages.csv', EXPORT_TABLES.messages, 'messages')

  // ---- the assistant's calls ----
  const callsCsv = start('calls.csv')
  const callsJson = new JsonArrayFile(start('calls.json'))
  await callsCsv.write(csvHeader(CALL_CSV))
  for await (const page of readPages(db, EXPORT_TABLES.calls, tenantId, limits, cut('calls'))) {
    for (const call of page) {
      const contact = obj(call.contact_json)
      await callsCsv.write(csvRow(CALL_CSV, { ...call, contact_name: contact.name, contact_email: contact.email, contact_phone: contact.phone }))
      await callsJson.push({
        ...pick(call, CALL_JSON),
        contact: pickObject(call.contact_json, ['name', 'email', 'phone']),
        notes: call.notes_json ?? null,
        transcript: call.transcript_json ?? null,
        passedOn: call.handover_json ?? null,
      })
      counts.calls++
    }
    roomLeft()
  }
  await callsCsv.close()
  await callsJson.close()
  open.length = 0

  await zip.add('README.txt', readme(now, counts))
  const result = zip.finish()
  if (result.size > limits.maxZipBytes) throw new ExportFailure('too_large')
  return { zip: result, counts, businessName: typeof business.name === 'string' ? business.name : '', isDemo }
}

/** The first file to open: what each file is, how many rows, and what is not here */
export function readme(now: Date, counts: ExportCounts): string {
  const lines = [
    `Your ${PRODUCT_NAME} data`,
    `Made on ${now.toISOString().slice(0, 10)}.`,
    '',
    EXPORT_CONTENTS_LINE,
    'The CSV files open in any spreadsheet program. The JSON files hold the same things in full, for another program to read.',
    '',
    'What is in this zip',
    ...EXPORT_FILES.map((file) => `  ${file.name}: ${file.what}`),
    '',
    'How many',
    `  Quotes: ${counts.quotes}`,
    `  Customers: ${counts.customers}`,
    `  Services: ${counts.services}`,
    `  Bookings: ${counts.bookings}`,
    `  Unfinished requests: ${counts.unfinishedRequests}`,
    `  Customer messages: ${counts.messages}`,
    `  Calls: ${counts.calls}`,
    ...(counts.cut.length > 0 ? ['', `This copy holds the first ${EXPORT_LIMITS.maxRows} of: ${counts.cut.join(', ')}. Write to us for the rest.`] : []),
    '',
    'This file holds your customers’ contact details. Keep it somewhere safe.',
    '',
  ]
  return lines.join('\r\n')
}

interface ClaimedExport {
  id: string
  tenant_id: string
  requested_by: string | null
  requested_via: string | null
}

/** The address a "your data is ready" email goes to: the account that asked, or (asked by an admin) the business's first account */
async function accountEmail(db: Db, tenantId: string, claimed: ClaimedExport): Promise<string | null> {
  let userId: string | null = null
  if (claimed.requested_via !== 'admin' && claimed.requested_by) {
    const { data } = await db.from('user_profiles').select('id, tenant_id').eq('id', claimed.requested_by).eq('tenant_id', tenantId).limit(1)
    userId = (((data ?? []) as unknown as Row[])[0]?.id as string | undefined) ?? null
  }
  if (!userId) {
    const { data } = await db.from('user_profiles').select('id, tenant_id').eq('tenant_id', tenantId).order('created_at', { ascending: true }).limit(1)
    userId = (((data ?? []) as unknown as Row[])[0]?.id as string | undefined) ?? null
  }
  if (!userId) return null
  const { data } = await db.auth.admin.getUserById(userId)
  return data?.user?.email ?? null
}

export interface ExportDeps {
  store: (key: string, parts: Uint8Array[]) => Promise<void>
  /** true when the email was handed to the email service */
  email: (to: string, message: { subject: string; html: string }) => Promise<boolean>
  now: () => Date
}

export function exportDeps(env: DataExportEnv): ExportDeps {
  return {
    store: (key, parts) => storeExport(env, key, parts),
    email: async (to, message) => {
      if (!env.POSTMARK_API_TOKEN || !env.POSTMARK_FROM_EMAIL) return false
      const sent = await sendEmail({ apiToken: env.POSTMARK_API_TOKEN, fromEmail: env.POSTMARK_FROM_EMAIL }, { from: { kind: 'business' }, to, subject: message.subject, htmlBody: message.html, tag: 'data-export' })
      return sent.success
    },
    now: () => new Date(),
  }
}

export type ExportOutcome = 'done' | 'failed' | 'skipped'

/**
 * Make one copy. 'skipped': the row was not there to claim (made already, or being made).
 * Throws only when the claim itself could not be asked (the queue then delivers it again).
 */
export async function runDataExport(db: Db, env: DataExportEnv, job: DataExportJob, deps: ExportDeps = exportDeps(env)): Promise<ExportOutcome> {
  const started = deps.now()
  const claim = await db
    .from('data_exports')
    .update({ status: 'working', started_at: started.toISOString() })
    .eq('id', job.exportId)
    .eq('tenant_id', job.tenantId)
    .eq('status', 'queued')
    .select('id, tenant_id, requested_by, requested_via')
  if (claim.error) throw new Error(`data export: the job could not be claimed (${claim.error.code ?? 'no code'})`)
  const claimed = ((claim.data ?? []) as unknown as ClaimedExport[])[0]
  if (!claimed || claimed.tenant_id !== job.tenantId) return 'skipped'

  const finish = (values: Row) => db.from('data_exports').update(values).eq('id', job.exportId).eq('tenant_id', job.tenantId).eq('status', 'working')
  try {
    const built = await buildExport(db, job.tenantId, { now: started })
    const key = exportObjectKey(job.tenantId, job.exportId)
    try {
      await deps.store(key, built.zip.parts)
    } catch (error) {
      console.error(`[Export] ${job.exportId} could not be stored (${errorNameOf(error)})`)
      throw new ExportFailure('store_failed')
    }
    const finished = deps.now()
    const expiresAt = new Date(finished.getTime() + ACCOUNT_DATA.exportLinkDays * 86_400_000).toISOString()
    const done = await finish({ status: 'ready', r2_key: key, size_bytes: built.zip.size, counts_json: built.counts, expires_at: expiresAt, finished_at: finished.toISOString(), error_code: null })
    if (done.error) throw new ExportFailure('failed')
    console.log(`[Export] ${job.exportId} ready: ${built.zip.files} files, ${built.zip.size} bytes, ${finished.getTime() - started.getTime()} ms`)

    // the email is a courtesy: the copy is ready on the Settings page whether or not it goes
    try {
      const to = built.isDemo ? null : await accountEmail(db, job.tenantId, claimed)
      if (to) {
        const by: AccountActor = claimed.requested_via === 'admin' ? 'admin' : 'owner'
        const settingsUrl = `${(env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '')}/app/settings#your-data`
        if (await deps.email(to, exportReadyEmail({ businessName: built.businessName, settingsUrl, expiresAt, by }))) {
          await db.from('data_exports').update({ emailed_at: deps.now().toISOString() }).eq('id', job.exportId).eq('tenant_id', job.tenantId)
        }
      }
    } catch (error) {
      console.error(`[Export] ${job.exportId}: the email could not be sent (${errorNameOf(error)})`)
    }
    return 'done'
  } catch (error) {
    const code: ExportErrorCode = error instanceof ExportFailure ? error.code : 'failed'
    console.error(`[Export] ${job.exportId} failed (${code}, ${errorNameOf(error)})`)
    await finish({ status: 'failed', error_code: code, finished_at: deps.now().toISOString() })
    return 'failed'
  }
}

const json = (body: unknown, status: number): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/**
 * POST /data-export/job  { exportId, tenantId, mode }: the web app has written the row; this only
 * starts the work, and answers at once.
 *   mode "queue"  the job goes on the queue, like a quote in production
 *   mode "wait"   it runs now and the answer says how it ended (checks)
 *   otherwise     it runs after the answer is sent (local development)
 * A job the queue cannot take is run directly instead.
 */
export async function handleDataExportRequest(request: Request, env: DataExportEnv, ctx?: { waitUntil(work: Promise<unknown>): void }): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { exportId?: unknown; tenantId?: unknown; mode?: unknown } | null
  const job = { kind: 'data_export', exportId: body?.exportId, tenantId: body?.tenantId }
  if (!isDataExportJob(job)) return json({ error: 'Invalid request body' }, 400)
  if (body?.mode === 'queue' && env.QUOTE_JOBS) {
    try {
      await env.QUOTE_JOBS.send(job)
      return json({ success: true, queued: true }, 202)
    } catch (error) {
      console.error(`[Worker] A data export could not be queued (${errorNameOf(error)}); running it directly`)
    }
  }
  const supabase = getSupabaseClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY)
  if (!supabase) return json({ error: 'Supabase not configured' }, 503)
  const work = runDataExport(supabase, env, job).catch((error) => {
    console.error(`[Worker] Data export error: ${errorNameOf(error)}`)
    return 'failed' as const
  })
  if (body?.mode === 'wait' || !ctx) return json({ success: true, outcome: await work }, 200)
  ctx.waitUntil(work)
  return json({ success: true, queued: false }, 202)
}

/** One message off the queue. A copy is made once; only a run that could not even claim its row is given back, a few times. */
export async function consumeDataExport(db: Db, env: DataExportEnv, message: { body: DataExportJob; attempts: number; ack(): void; retry(options?: { delaySeconds?: number }): void }): Promise<void> {
  try {
    await runDataExport(db, env, message.body)
    message.ack()
  } catch (error) {
    console.error(`[Worker] Data export error: ${errorNameOf(error)}`)
    if (message.attempts < EXPORT_LIMITS.deliveries) message.retry({ delaySeconds: 30 })
    else message.ack()
  }
}
