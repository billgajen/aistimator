/**
 * T-225 (E1), in the worker: a business's copy of its data.
 *
 *   - the zip writer's archive reads back: the central directory is walked, every file is inflated
 *     with Node's own zlib and its CRC-32 checked (no unzip program is used);
 *   - another business's rows can never be in a copy: every read is by the business's id, and a
 *     row that comes back with another id is thrown away even when the database ignores the filter;
 *   - no secret column is in a copy: none is in the list of what is read, and one that a read
 *     returns anyway is not written;
 *   - a copy is made once, stored under the business's own folder, kept for the stated days, and
 *     the email carries no file and no address of one;
 *   - the request that puts the zip in storage locally is signed as AWS's own example is.
 *
 * Nothing here is any business's data: the two businesses below are made up.
 */
import { inflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ACCOUNT_DATA, exportObjectKey, isDataExportJob, tenantFilePrefixes, type DataExportJob } from '@qolumns/shared'
import { EXPORT_LIMITS, buildExport, consumeDataExport, handleDataExportRequest, runDataExport, type ExportDeps } from '../data-export'
import { CSV_BOM, CustomerList, csvLine, pick, withoutWorkingKeys } from '../data-export-format'
import { signS3Request } from '../data-export-store'
import { EXPORT_FILES, EXPORT_TABLES, SECRET_COLUMN } from '../data-export-tables'
import { ZipWriter, crc32, joinParts } from '../zip'

// ---------------------------------------------------------------------------------------------
// reading a zip back, by hand
// ---------------------------------------------------------------------------------------------
function unzip(bytes: Uint8Array): Map<string, Buffer> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const end = bytes.length - 22
  expect(view.getUint32(end, true)).toBe(0x06054b50)
  const count = view.getUint16(end + 10, true)
  const directorySize = view.getUint32(end + 12, true)
  let at = view.getUint32(end + 16, true)
  expect(at + directorySize).toBe(end)
  const files = new Map<string, Buffer>()
  for (let i = 0; i < count; i++) {
    expect(view.getUint32(at, true)).toBe(0x02014b50)
    const flags = view.getUint16(at + 8, true)
    const method = view.getUint16(at + 10, true)
    const crc = view.getUint32(at + 16, true)
    const packedSize = view.getUint32(at + 20, true)
    const size = view.getUint32(at + 24, true)
    const nameLength = view.getUint16(at + 28, true)
    const local = view.getUint32(at + 42, true)
    const name = Buffer.from(bytes.subarray(at + 46, at + 46 + nameLength)).toString('utf8')
    expect(flags & 0x0800).toBe(0x0800)
    // the local header says the same as the directory
    expect(view.getUint32(local, true)).toBe(0x04034b50)
    expect(view.getUint16(local + 8, true)).toBe(method)
    expect(view.getUint32(local + 14, true)).toBe(crc)
    expect(view.getUint32(local + 18, true)).toBe(packedSize)
    expect(view.getUint32(local + 22, true)).toBe(size)
    const dataAt = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
    const packed = bytes.subarray(dataAt, dataAt + packedSize)
    const content = method === 8 ? inflateRawSync(packed) : Buffer.from(packed)
    expect([0, 8]).toContain(method)
    expect(content.length).toBe(size)
    expect(crc32(content)).toBe(crc)
    files.set(name, content)
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)
  }
  expect(at).toBe(end)
  return files
}

describe('T-225 E1: the zip writer', () => {
  it('knows the CRC-32 of a known string', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926)
    // in two pieces it is the same number
    const whole = new TextEncoder().encode('The quick brown fox')
    expect(crc32(whole.subarray(9), crc32(whole.subarray(0, 9)))).toBe(crc32(whole))
  })

  it('writes an archive that reads back, file for file (compressed)', async () => {
    const zip = new ZipWriter({ now: new Date('2026-12-02T10:20:30Z') })
    const long = 'a line of words, many times over\r\n'.repeat(5000)
    await zip.add('README.txt', 'hello')
    const entry = zip.entry('folder/quotes.json')
    for (let i = 0; i < 50; i++) await entry.write(long.slice(i * 3300, (i + 1) * 3300))
    await entry.close()
    await zip.add('ünï-cødé €.csv', `${CSV_BOM}naïve,£12\r\n`)
    await zip.add('empty.txt', '')
    const result = zip.finish()
    const bytes = joinParts(result.parts)
    expect(bytes.length).toBe(result.size)
    expect(result.files).toBe(4)
    const files = unzip(bytes)
    expect([...files.keys()]).toEqual(['README.txt', 'folder/quotes.json', 'ünï-cødé €.csv', 'empty.txt'])
    expect(files.get('README.txt')!.toString('utf8')).toBe('hello')
    expect(files.get('folder/quotes.json')!.toString('utf8')).toBe(long.slice(0, 50 * 3300))
    expect(files.get('ünï-cødé €.csv')!.toString('utf8')).toBe(`${CSV_BOM}naïve,£12\r\n`)
    expect(files.get('empty.txt')!.length).toBe(0)
    // the long file really was compressed
    expect(result.size).toBeLessThan(long.length / 10)
  })

  it('writes an archive that reads back when files are stored as they are', async () => {
    const zip = new ZipWriter({ compress: false })
    await zip.add('a.txt', 'stored, not compressed')
    await zip.add('b.bin', new Uint8Array([0, 1, 2, 250, 251, 252]))
    const files = unzip(joinParts(zip.finish().parts))
    expect(files.get('a.txt')!.toString('utf8')).toBe('stored, not compressed')
    expect([...files.get('b.bin')!]).toEqual([0, 1, 2, 250, 251, 252])
  })

  it('refuses a name that is not a plain file name, the same name twice, and a file left open', async () => {
    const zip = new ZipWriter()
    for (const name of ['', '/etc/passwd', '../up.txt', 'a//b', 'a\\b', './x']) expect(() => zip.entry(name)).toThrow()
    await zip.add('once.txt', '1')
    expect(() => zip.entry('once.txt')).toThrow()
    zip.entry('open.txt')
    expect(() => zip.finish()).toThrow()
  })
})

describe('T-225 E1: the CSV and JSON of a copy', () => {
  it('quotes what must be quoted, and never lets a cell be run as a formula', () => {
    expect(csvLine(['plain', 'has, comma', 'has "quotes"', 'two\nlines', null, undefined, 12.5, true])).toBe('plain,"has, comma","has ""quotes""","two\nlines",,,12.5,true\r\n')
    expect(csvLine(['=HYPERLINK("http://x","y")', '@SUM(A1)', '+cmd|x', '-2+3'])).toBe('"\'=HYPERLINK(""http://x"",""y"")",\'@SUM(A1),\'+cmd|x,\'-2+3\r\n')
    // a phone number and a negative amount are left as they are
    expect(csvLine(['+44 7700 900123', '-12.50', '+1 (555) 010-0199'])).toBe('+44 7700 900123,-12.50,+1 (555) 010-0199\r\n')
    expect(csvLine([{ a: 1 }, ['x', 'y']])).toBe('"{""a"":1}","[""x"",""y""]"\r\n')
  })

  it('copies only the named keys, and leaves our own working keys behind', () => {
    expect(pick({ a: 1, secret: 2, b: null }, ['b', 'a', 'missing'])).toEqual({ b: null, a: 1 })
    expect(withoutWorkingKeys({ total: 5, _fallback: true, _signals: [1] })).toEqual({ total: 5 })
    expect(withoutWorkingKeys(null)).toBeNull()
  })

  it('counts one person once across requests', () => {
    const list = new CustomerList()
    list.add({ name: 'Ada Quill', email: 'ADA@example.test', phone: '', address: '1 Old Road' }, '2026-01-02T00:00:00Z')
    list.add({ name: 'Ada Q.', email: 'ada@example.test', phone: '+44 7700 900001', address: '' }, '2026-03-04T00:00:00Z')
    list.add({ name: 'Ben', email: '', phone: '07700 900002' }, '2026-02-01T00:00:00Z')
    list.add({ name: '', email: '', phone: '' }, '2026-02-01T00:00:00Z')
    expect(list.rows()).toEqual([
      { name: 'Ada Q.', email: 'ada@example.test', phone: '+44 7700 900001', address: '1 Old Road', postcode: '', requests: 2, first_request: '2026-01-02T00:00:00Z', last_request: '2026-03-04T00:00:00Z' },
      { name: 'Ben', email: '', phone: '07700 900002', address: '', postcode: '', requests: 1, first_request: '2026-02-01T00:00:00Z', last_request: '2026-02-01T00:00:00Z' },
    ])
  })
})

describe('T-225 E1: what is read for a copy', () => {
  it('names no secret column and none of our own workings', () => {
    for (const source of Object.values(EXPORT_TABLES)) {
      expect(source.columns.length).toBeGreaterThan(0)
      for (const column of source.columns) expect(`${source.table}.${column}`).not.toMatch(SECRET_COLUMN)
    }
    // the ones the ticket names, by name
    const every = Object.values(EXPORT_TABLES).flatMap((source) => source.columns.map((column) => `${source.table}.${column}`))
    for (const never of [
      'quotes.quote_token_hash', 'quotes.previous_token_hash', 'quotes.link_token_hashes', 'quotes.pricing_trace_json', 'quotes.signals_json',
      'calendar_settings.feed_secret_hash', 'subscriptions.stripe_customer_id', 'subscriptions.stripe_subscription_id', 'request_leads.lead_token_hash',
      'assistant_calls.state_json', 'assistant_calls.cost_json', 'assistant_sources.r2_key', 'tenants.suspended_reason', 'tenants.signup_source',
    ]) {
      expect(every).not.toContain(never)
    }
    // and the tables that are never read at all
    const tables = Object.values(EXPORT_TABLES).map((source) => source.table)
    for (const table of ['assets', 'whatsapp_configs', 'quote_approval_tokens', 'push_devices', 'usage_counters', 'admin_activity_logs', 'user_profiles']) expect(tables).not.toContain(table)
  })

  it('reads every table by the business, and only the business’s own row of tenants', () => {
    for (const [name, source] of Object.entries(EXPORT_TABLES)) expect(source.scope).toBe(name === 'business' ? 'id' : 'tenant_id')
    expect(EXPORT_TABLES.business.table).toBe('tenants')
  })
})

// ---------------------------------------------------------------------------------------------
// a stand-in database: two businesses' rows, a log of every read, and a switch that makes it
// IGNORE "which business" (a broken or mis-written query), to prove the second line of defence
// ---------------------------------------------------------------------------------------------
type Row = Record<string, unknown>
interface Logged {
  table: string
  op: 'select' | 'update'
  columns: string
  filters: Array<[string, string, unknown]>
}

class FakeQuery implements PromiseLike<{ data: Row[] | null; error: { code: string } | null }> {
  private op: 'select' | 'update' = 'select'
  private columns = ''
  private values: Row = {}
  private filters: Array<[string, string, unknown]> = []
  private orderBy: string | null = null
  private max: number | null = null
  constructor(private readonly db: FakeDb, private readonly table: string) {}
  select(columns: string) {
    this.columns = columns
    return this
  }
  update(values: Row) {
    this.op = 'update'
    this.values = values
    return this
  }
  eq(column: string, value: unknown) {
    this.filters.push(['eq', column, value])
    return this
  }
  in(column: string, values: unknown[]) {
    this.filters.push(['in', column, values])
    return this
  }
  gt(column: string, value: unknown) {
    this.filters.push(['gt', column, value])
    return this
  }
  order(column: string) {
    this.orderBy = column
    return this
  }
  limit(n: number) {
    this.max = n
    return this
  }
  private run(): { data: Row[] | null; error: { code: string } | null } {
    this.db.log.push({ table: this.table, op: this.op, columns: this.columns, filters: this.filters })
    if (this.db.failOn === this.table) return { data: null, error: { code: 'XX000' } }
    const scoping = (column: string) => column === 'tenant_id' || (this.table === 'tenants' && column === 'id')
    let rows = (this.db.tables[this.table] ?? []).filter((row) =>
      this.filters.every(([kind, column, value]) => {
        if (this.db.ignoresBusiness && scoping(column)) return true
        if (kind === 'eq') return row[column] === value
        if (kind === 'in') return (value as unknown[]).includes(row[column])
        return String(row[column]) > String(value)
      })
    )
    if (this.op === 'update') {
      for (const row of rows) Object.assign(row, this.values)
      return { data: rows.map((row) => ({ ...row })), error: null }
    }
    if (this.orderBy) rows = [...rows].sort((a, b) => String(a[this.orderBy!]).localeCompare(String(b[this.orderBy!])))
    if (this.max !== null) rows = rows.slice(0, this.max)
    // every column comes back, as if the read had asked for all of them
    return { data: rows.map((row) => ({ ...row })), error: null }
  }
  then<A, B>(resolve?: ((value: { data: Row[] | null; error: { code: string } | null }) => A | PromiseLike<A>) | null, reject?: ((reason: unknown) => B | PromiseLike<B>) | null): PromiseLike<A | B> {
    return Promise.resolve(this.run()).then(resolve, reject)
  }
}

class FakeDb {
  log: Logged[] = []
  ignoresBusiness = false
  failOn: string | null = null
  emails: Record<string, string> = { 'user-a': 'owner-a@example.test', 'user-b': 'owner-b@example.test', 'admin-1': 'admin@example.test' }
  constructor(readonly tables: Record<string, Row[]>) {}
  from(table: string) {
    return new FakeQuery(this, table)
  }
  auth = { admin: { getUserById: async (id: string) => ({ data: { user: this.emails[id] ? { email: this.emails[id] } : null }, error: null }) } }
  get client(): SupabaseClient {
    return this as unknown as SupabaseClient
  }
}

const A = 'tnt_aaaaaaaaaaaaaaaaaaaaaaaa'
const B = 'tnt_bbbbbbbbbbbbbbbbbbbbbbbb'
const SECRETS = ['HASH-OF-A-LINK', 'FEED-SECRET', 'cus_STRIPEID', 'sub_STRIPEID', 'ENCRYPTED-TOKEN', 'TRACE-WORKINGS', 'ADMIN-NOTE', 'STORAGE-KEY']

function twoBusinesses(): FakeDb {
  const business = (id: string, name: string): Row => ({
    id, name, currency: 'GBP', is_demo: false, notification_email: `office@${name.toLowerCase().replace(/\W+/g, '')}.test`, branding_json: { primaryColor: '#123456' },
    suspended_reason: 'ADMIN-NOTE', signup_source: { utm: 'ADMIN-NOTE' }, created_at: '2026-01-01T00:00:00Z',
  })
  const quote = (id: string, tenant: string, request: string, who: string): Row => ({
    id, tenant_id: tenant, quote_request_id: request, service_id: `svc_${tenant}`, status: 'sent', document_type: 'estimate', is_test: false, created_at: '2026-05-01T09:00:00Z',
    customer_json: { name: who, email: `${who.toLowerCase().replace(/\W+/g, '.')}@example.test`, phone: '+44 7700 900100' },
    pricing_json: { currency: 'GBP', subtotal: 100, taxAmount: 20, total: 120, breakdown: [{ label: 'Work', amount: 100 }], _fallback: 'TRACE-WORKINGS' },
    content_json: { scopeSummary: `Work for ${who}`, _signals: ['TRACE-WORKINGS'], error: 'TRACE-WORKINGS' },
    quote_token_hash: 'HASH-OF-A-LINK', link_token_hashes: ['HASH-OF-A-LINK'], pricing_trace_json: { x: 'TRACE-WORKINGS' }, signals_json: { x: 'TRACE-WORKINGS' },
  })
  const request = (id: string, tenant: string, who: string): Row => ({
    id, tenant_id: tenant, service_id: `svc_${tenant}`, customer_name: who, customer_email: `${who.toLowerCase().replace(/\W+/g, '.')}@example.test`, customer_phone: '+44 7700 900100',
    job_address: `${who}'s house`, job_postcode: 'AB1 2CD', job_answers: [{ question: 'How big?', answer: 'Small' }], source_json: { type: 'widget', pageUrl: 'https://example.test/quote', demoIp: 'TRACE-WORKINGS', userId: 'ADMIN-NOTE' },
    created_at: '2026-05-01T08:59:00Z',
  })
  return new FakeDb({
    tenants: [business(A, 'Alder Works'), business(B, 'Birch Rival')],
    subscriptions: [
      { id: 's1', tenant_id: A, plan_id: 'pro', status: 'active', stripe_customer_id: 'cus_STRIPEID', stripe_subscription_id: 'sub_STRIPEID' },
      { id: 's2', tenant_id: B, plan_id: 'starter', status: 'active', stripe_customer_id: 'cus_STRIPEID', stripe_subscription_id: 'sub_STRIPEID' },
    ],
    calendar_settings: [{ id: 'c1', tenant_id: A, week_json: { mon: true }, feed_secret_hash: 'FEED-SECRET' }, { id: 'c2', tenant_id: B, week_json: { tue: true }, feed_secret_hash: 'FEED-SECRET' }],
    assistant_settings: [{ id: 'as1', tenant_id: A, enabled: true, greeting: 'Hello from Alder' }, { id: 'as2', tenant_id: B, enabled: true, greeting: 'Hello from Birch Rival' }],
    assistant_facts: [{ id: 'f1', tenant_id: A, topic: 'Hours', body: 'Alder opens at eight' }, { id: 'f2', tenant_id: B, topic: 'Hours', body: 'Birch Rival opens at nine' }],
    assistant_answers: [],
    assistant_sources: [{ id: 'so1', tenant_id: A, kind: 'document', name: 'alder.pdf', r2_key: 'STORAGE-KEY' }],
    widget_configs: [{ id: 'w1', tenant_id: A, service_id: null, config_json: { fields: ['alder field'] } }, { id: 'w2', tenant_id: B, service_id: null, config_json: { fields: ['Birch Rival field'] } }],
    services: [{ id: `svc_${A}`, tenant_id: A, name: 'Alder service', active: true, create_key: 'STORAGE-KEY' }, { id: `svc_${B}`, tenant_id: B, name: 'Birch Rival service', active: true }],
    service_pricing_rules: [{ id: 'r1', tenant_id: A, service_id: `svc_${A}`, rules_json: { rate: 40 } }, { id: 'r2', tenant_id: B, service_id: `svc_${B}`, rules_json: { rate: 999999 } }],
    quotes: [quote('qte_a1', A, 'req_a1', 'Ada Quill'), quote('qte_a2', A, 'req_a2', 'Cy Marsh'), quote('qte_b1', B, 'req_b1', 'Rival Customer')],
    quote_requests: [request('req_a1', A, 'Ada Quill'), request('req_a2', A, 'Cy Marsh'), request('req_b1', B, 'Rival Customer')],
    bookings: [{ id: 'b1', tenant_id: A, kind: 'visit', status: 'booked', contact_name: 'Ada Quill' }, { id: 'b2', tenant_id: B, kind: 'visit', status: 'booked', contact_name: 'Rival Customer' }],
    request_leads: [
      { id: 'l1', tenant_id: A, customer_name: 'Half Done', lead_token_hash: 'HASH-OF-A-LINK', completed_at: null, quote_id: null },
      { id: 'l2', tenant_id: A, customer_name: 'Finished One', completed_at: '2026-05-02T00:00:00Z', quote_id: 'qte_a1' },
      { id: 'l3', tenant_id: B, customer_name: 'Rival Lead', completed_at: null, quote_id: null },
    ],
    quote_feedback: [{ id: 'm1', tenant_id: A, quote_id: 'qte_a1', feedback_type: 'feedback', feedback_text: '=1+1 is it right?' }, { id: 'm2', tenant_id: B, quote_id: 'qte_b1', feedback_text: 'Rival message' }],
    assistant_calls: [
      { id: 'call_a', tenant_id: A, kind: 'customer', status: 'ended', contact_json: { name: 'Ada Quill', phone: '+44 7700 900100', demoVisitor: 'TRACE-WORKINGS' }, notes_json: { wanted: 'A visit' }, transcript_json: [{ who: 'caller', text: 'Hello Alder' }], state_json: { x: 'TRACE-WORKINGS' }, cost_json: { x: 'TRACE-WORKINGS' } },
      { id: 'call_b', tenant_id: B, kind: 'customer', status: 'ended', contact_json: { name: 'Rival Customer' }, notes_json: { wanted: 'Rival wants' } },
    ],
    user_profiles: [{ id: 'user-a', tenant_id: A, created_at: '2026-01-01' }, { id: 'user-b', tenant_id: B, created_at: '2026-01-01' }],
    data_exports: [],
  })
}

const allText = (files: Map<string, Buffer>): string => [...files.values()].map((file) => file.toString('utf8')).join('\n')

describe('T-225 E1: one business’s copy holds only that business', () => {
  it('writes every file, with this business’s rows in them', async () => {
    const db = twoBusinesses()
    const built = await buildExport(db.client, A, { now: new Date('2026-12-02T12:00:00Z') })
    const files = unzip(joinParts(built.zip.parts))
    expect([...files.keys()].sort()).toEqual(EXPORT_FILES.map((file) => file.name).sort())
    expect(built.counts).toEqual({ quotes: 2, customers: 2, services: 1, bookings: 1, unfinishedRequests: 1, messages: 1, calls: 1, cut: [] })
    expect(built.businessName).toBe('Alder Works')

    const quotes = JSON.parse(files.get('quotes.json')!.toString('utf8')) as Array<Record<string, unknown>>
    expect(quotes.map((quote) => quote.id)).toEqual(['qte_a1', 'qte_a2'])
    expect(quotes[0]).toMatchObject({
      status: 'sent',
      service: { name: 'Alder service' },
      customer: { name: 'Ada Quill' },
      request: { id: 'req_a1', jobAddress: "Ada Quill's house", answers: [{ question: 'How big?', answer: 'Small' }], from: { type: 'widget', pageUrl: 'https://example.test/quote' } },
      pricing: { total: 120, breakdown: [{ label: 'Work', amount: 100 }] },
      document: { scopeSummary: 'Work for Ada Quill' },
    })
    const csv = files.get('quotes.csv')!.toString('utf8')
    expect(csv.startsWith(CSV_BOM + 'id,created_at,status')).toBe(true)
    expect(csv).toContain('qte_a1,2026-05-01T09:00:00Z,sent,false,estimate,Alder service,Ada Quill,ada.quill@example.test,+44 7700 900100,Ada Quill\'s house,AB1 2CD,GBP,100,20,120')
    expect(files.get('customers.csv')!.toString('utf8')).toContain('Ada Quill,ada.quill@example.test,+44 7700 900100,Ada Quill\'s house,AB1 2CD,1,')
    expect(files.get('unfinished-requests.csv')!.toString('utf8')).toContain('Half Done')
    expect(files.get('unfinished-requests.csv')!.toString('utf8')).not.toContain('Finished One')
    // a customer's words that begin like a formula are written as text
    expect(files.get('customer-messages.csv')!.toString('utf8')).toContain("'=1+1 is it right?")
    const settings = JSON.parse(files.get('settings.json')!.toString('utf8')) as Record<string, Record<string, unknown>>
    expect(settings.business).toMatchObject({ id: A, name: 'Alder Works', currency: 'GBP' })
    expect(settings.plan).toEqual({ plan_id: 'pro', status: 'active' })
    expect(settings.form).toEqual({ fields: ['alder field'] })
    const services = JSON.parse(files.get('services.json')!.toString('utf8')) as Array<Record<string, unknown>>
    expect(services).toEqual([{ id: `svc_${A}`, name: 'Alder service', active: true, pricing: { rate: 40 }, form: null }])
    expect(files.get('README.txt')!.toString('utf8')).toContain('Photos and PDFs are not in it.')
  })

  it('asks for every table by this business’s id, with only the listed columns', async () => {
    const db = twoBusinesses()
    await buildExport(db.client, A)
    expect(db.log.length).toBeGreaterThan(12)
    const listed = new Map<string, Set<string>>()
    for (const source of Object.values(EXPORT_TABLES)) listed.set(source.table, new Set([...(listed.get(source.table) ?? []), ...source.columns, 'id', 'tenant_id', 'is_demo']))
    for (const read of db.log) {
      expect(read.op).toBe('select')
      const scope = read.table === 'tenants' ? 'id' : 'tenant_id'
      expect(read.filters.filter(([kind, column, value]) => kind === 'eq' && column === scope && value === A)).toHaveLength(1)
      // never a read of everything, and never a column that is not listed
      expect(read.columns).not.toContain('*')
      for (const column of read.columns.split(',').map((c) => c.trim())) expect(listed.get(read.table)!.has(column)).toBe(true)
    }
    expect(db.log.some((read) => JSON.stringify(read.filters).includes(B))).toBe(false)
  })

  it('holds nothing of the other business, and no secret, even from a database that returns too much', async () => {
    for (const ignoresBusiness of [false, true]) {
      const db = twoBusinesses()
      db.ignoresBusiness = ignoresBusiness
      const built = await buildExport(db.client, A)
      const text = allText(unzip(joinParts(built.zip.parts)))
      expect(text).toContain('Ada Quill')
      for (const theirs of [B, 'Birch Rival', 'Rival Customer', 'Rival Lead', 'Rival message', 'Rival wants', '999999', 'qte_b1', 'req_b1', 'owner-b@example.test']) expect(text).not.toContain(theirs)
      for (const secret of SECRETS) expect(text).not.toContain(secret)
      expect(built.counts.quotes).toBe(2)
    }
  })

  it('reads a long table a page at a time, and says so when it stops at the row limit', async () => {
    const db = twoBusinesses()
    db.tables.bookings = Array.from({ length: 25 }, (_unused, i) => ({ id: `bk_${String(i).padStart(3, '0')}`, tenant_id: A, kind: 'visit', status: 'booked' }))
    const all = await buildExport(db.client, A, { limits: { page: 10 } })
    expect(all.counts.bookings).toBe(25)
    expect(db.log.filter((read) => read.table === 'bookings')).toHaveLength(3)
    const some = await buildExport(db.client, A, { limits: { page: 10, maxRows: 20 } })
    expect(some.counts.bookings).toBe(20)
    expect(some.counts.cut).toEqual(['bookings'])
    expect(unzip(joinParts(some.zip.parts)).get('README.txt')!.toString('utf8')).toContain('bookings')
  })

  it('fails, in a code of our own, when a read fails or the copy would be too large', async () => {
    const db = twoBusinesses()
    db.failOn = 'quotes'
    await expect(buildExport(db.client, A)).rejects.toMatchObject({ name: 'ExportFailure', code: 'read_failed' })
    const big = twoBusinesses()
    await expect(buildExport(big.client, A, { limits: { maxZipBytes: 200 } })).rejects.toMatchObject({ code: 'too_large' })
    // a business that is not there
    await expect(buildExport(twoBusinesses().client, 'tnt_cccccccccccccccccccccccc')).rejects.toMatchObject({ code: 'read_failed' })
  })
})

describe('T-225 E1: the job', () => {
  const job: DataExportJob = { kind: 'data_export', exportId: 'exp_0123456789abcdef01234567', tenantId: A }
  function setUp(row: Row = {}) {
    const db = twoBusinesses()
    db.tables.data_exports = [{ id: job.exportId, tenant_id: A, status: 'queued', requested_by: 'user-a', requested_via: 'owner', ...row }]
    const stored: Array<{ key: string; bytes: Uint8Array }> = []
    const emails: Array<{ to: string; subject: string; html: string }> = []
    const deps: ExportDeps = {
      store: async (key, parts) => void stored.push({ key, bytes: joinParts(parts) }),
      email: async (to, message) => {
        emails.push({ to, ...message })
        return true
      },
      now: () => new Date('2026-12-02T12:00:00Z'),
    }
    return { db, stored, emails, deps }
  }

  it('makes the copy once, stores it in the business’s own folder and keeps it for the stated days', async () => {
    const { db, stored, emails, deps } = setUp()
    expect(await runDataExport(db.client, { APP_URL: 'https://app.example.test/' }, job, deps)).toBe('done')
    expect(stored).toHaveLength(1)
    expect(stored[0]!.key).toBe(exportObjectKey(A, job.exportId))
    expect(stored[0]!.key.startsWith(tenantFilePrefixes(A)[0]!)).toBe(true)
    expect(unzip(stored[0]!.bytes).has('quotes.csv')).toBe(true)
    const row = db.tables.data_exports![0]!
    expect(row).toMatchObject({ status: 'ready', r2_key: stored[0]!.key, size_bytes: stored[0]!.bytes.length, error_code: null, emailed_at: '2026-12-02T12:00:00.000Z' })
    expect(new Date(String(row.expires_at)).getTime() - new Date('2026-12-02T12:00:00Z').getTime()).toBe(ACCOUNT_DATA.exportLinkDays * 86_400_000)
    expect((row.counts_json as { quotes: number }).quotes).toBe(2)

    // the email: to the account that asked, with a link to Settings and nothing of the file itself
    expect(emails).toHaveLength(1)
    expect(emails[0]!.to).toBe('owner-a@example.test')
    expect(emails[0]!.html).toContain('https://app.example.test/app/settings#your-data')
    expect(emails[0]!.html).toContain('9 December 2026')
    expect(emails[0]!.html).not.toContain(stored[0]!.key)
    expect(emails[0]!.html).not.toContain('r2.cloudflarestorage')
    expect(emails[0]!.html).not.toContain('Ada Quill')

    // the same message delivered again does nothing
    expect(await runDataExport(db.client, {}, job, deps)).toBe('skipped')
    expect(stored).toHaveLength(1)
    expect(emails).toHaveLength(1)
  })

  it('emails the business, not the admin, when an admin asked', async () => {
    const { db, emails, deps } = setUp({ requested_by: 'admin-1', requested_via: 'admin' })
    expect(await runDataExport(db.client, {}, job, deps)).toBe('done')
    expect(emails.map((email) => email.to)).toEqual(['owner-a@example.test'])
    expect(emails[0]!.html).toContain('Our support team made a copy')
  })

  it('never claims another business’s job', async () => {
    const { db, stored, deps } = setUp()
    expect(await runDataExport(db.client, {}, { ...job, tenantId: B }, deps)).toBe('skipped')
    expect(stored).toHaveLength(0)
    expect(db.tables.data_exports![0]!.status).toBe('queued')
  })

  it('finishes the row as failed, with a code, when the copy cannot be made or stored', async () => {
    const reading = setUp()
    reading.db.failOn = 'services'
    expect(await runDataExport(reading.db.client, {}, job, reading.deps)).toBe('failed')
    expect(reading.db.tables.data_exports![0]).toMatchObject({ status: 'failed', error_code: 'read_failed' })
    expect(reading.emails).toHaveLength(0)

    const storing = setUp()
    storing.deps.store = async () => {
      throw new Error('storage said: secret detail')
    }
    expect(await runDataExport(storing.db.client, {}, job, storing.deps)).toBe('failed')
    expect(storing.db.tables.data_exports![0]).toMatchObject({ status: 'failed', error_code: 'store_failed' })
    expect(JSON.stringify(storing.db.tables.data_exports![0])).not.toContain('secret detail')
  })

  it('is still ready when the email cannot be sent', async () => {
    const { db, deps } = setUp()
    deps.email = async () => {
      throw new Error('no email today')
    }
    expect(await runDataExport(db.client, {}, job, deps)).toBe('done')
    expect(db.tables.data_exports![0]).toMatchObject({ status: 'ready' })
    expect(db.tables.data_exports![0]!.emailed_at).toBeUndefined()
  })

  it('gives a message back only when the row could not even be claimed, and only a few times', async () => {
    const { db, deps } = setUp()
    void deps
    db.failOn = 'data_exports'
    const calls: string[] = []
    const message = (attempts: number) => ({ body: job, attempts, ack: () => void calls.push('ack'), retry: () => void calls.push('retry') })
    await consumeDataExport(db.client, {}, message(1))
    await consumeDataExport(db.client, {}, message(EXPORT_LIMITS.deliveries))
    expect(calls).toEqual(['retry', 'ack'])
  })

  it('tells its own messages from every other kind on the queue', async () => {
    expect(isDataExportJob(job)).toBe(true)
    for (const other of [null, 'data_export', { kind: 'setup_job', jobId: 'sjob_123456', tenantId: A }, { kind: 'data_export', exportId: 'x', tenantId: A }, { kind: 'data_export', exportId: job.exportId }, { quoteId: 'q', quoteRequestId: 'r', tenantId: A }]) {
      expect(isDataExportJob(other)).toBe(false)
    }
    const bad = await handleDataExportRequest(new Request('http://worker.test/data-export/job', { method: 'POST', body: JSON.stringify({ exportId: '../etc', tenantId: A }) }), {})
    expect(bad.status).toBe(400)
  })
})

describe('T-225 E1: the signed request that stores a copy locally', () => {
  it('signs as AWS’s published example does (GET Object, Signature Version 4)', async () => {
    const headers = await signS3Request({
      method: 'GET',
      host: 'examplebucket.s3.amazonaws.com',
      path: '/test.txt',
      region: 'us-east-1',
      accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      now: new Date('2013-05-24T00:00:00Z'),
      payloadHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      headers: { range: 'bytes=0-9' },
    })
    expect(headers.Authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41'
    )
    expect(headers['x-amz-date']).toBe('20130524T000000Z')
    expect(headers.host).toBeUndefined()
  })
})
