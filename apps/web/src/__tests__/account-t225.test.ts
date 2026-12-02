/**
 * T-225 (E1), in the web app: a business's copy of its data, and closing an account.
 *
 *   - closing asks for the business's name, exactly; a wrong name changes nothing and tells Stripe nothing;
 *   - closing tells Stripe first (the plan does not renew), then marks the account; if either
 *     fails, nothing is left half done; keeping the account clears the marks and puts back what
 *     closing switched off;
 *   - the deletion refuses an account that is not closed and past its date, in the database's
 *     function and again in the code; it deletes files before rows, never while a plan could
 *     still charge, and can be stopped and carried on;
 *   - a copy is one at a time and a few a day; another business's copy is "not there"; the file's
 *     place in storage is never told; an expired copy's file is deleted;
 *   - the admin routes are admin-only, and the business's routes are the signed-in owner's only.
 *
 * No network, no database, no Stripe: each is a stand-in below. The database stand-in follows the
 * four functions of migration 64 step for step; the functions themselves are proved on the local
 * stack by the ticket's verify script.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ACCOUNT_DATA, accountClosingEmail, accountDate, accountDeletedEmail, accountKeptEmail, closeNameMatches, exportObjectKey, exportReadyEmail, tenantFilePrefixes } from '@qolumns/shared'
import { closeAccount, keepAccount, readClosure, runAccountClosures, type AccountDb, type ClosureDeps, type PlanPort } from '@/lib/account/closure'
import type { PurgeDeps } from '@/lib/account/closure-purge'
import { CLOSE_COPY, EXPORT_COPY } from '@/lib/account/copy'
import { exportDownloadUrl, exportView, isOwnExportKey, listExports, purgeExpiredExports, startDataExport } from '@/lib/account/export'
import { mayManageAccount } from '@/lib/account/route-auth'
import { isTenantFolder } from '@/lib/account/tenant-files'

const SRC = join(__dirname, '..')
const ROOT = join(SRC, '../../..')
const read = (path: string) => readFileSync(join(SRC, path), 'utf8')
/** A file's code without its comments (a comment may name what the code must not do) */
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')

// ---------------------------------------------------------------------------------------------
// The database stand-in: tables in memory, the filters these files use, and the four functions
// ---------------------------------------------------------------------------------------------
type Row = Record<string, unknown>
type Answer = { data: unknown; error: { code: string } | null }

class Query implements PromiseLike<Answer> {
  private op: 'select' | 'insert' | 'update' | 'delete' = 'select'
  private values: Row = {}
  private tests: Array<(row: Row) => boolean> = []
  private orderBy: { column: string; ascending: boolean } | null = null
  private max: number | null = null
  private one: 'maybe' | 'single' | null = null
  constructor(private readonly db: FakeDb, private readonly table: string) {}
  select() {
    return this
  }
  insert(values: Row) {
    this.op = 'insert'
    this.values = values
    return this
  }
  update(values: Row) {
    this.op = 'update'
    this.values = values
    return this
  }
  delete() {
    this.op = 'delete'
    return this
  }
  eq(column: string, value: unknown) {
    this.tests.push((row) => row[column] === value)
    return this
  }
  in(column: string, values: unknown[]) {
    this.tests.push((row) => values.includes(row[column]))
    return this
  }
  lt(column: string, value: string) {
    this.tests.push((row) => row[column] != null && String(row[column]) < value)
    return this
  }
  lte(column: string, value: string) {
    this.tests.push((row) => row[column] != null && String(row[column]) <= value)
    return this
  }
  gte(column: string, value: string) {
    this.tests.push((row) => row[column] != null && String(row[column]) >= value)
    return this
  }
  is(column: string, value: null) {
    this.tests.push((row) => (row[column] ?? null) === value)
    return this
  }
  not(column: string, _operator: string, _value: null) {
    this.tests.push((row) => (row[column] ?? null) !== null)
    return this
  }
  order(column: string, options: { ascending?: boolean } = {}) {
    this.orderBy = { column, ascending: options.ascending !== false }
    return this
  }
  limit(n: number) {
    this.max = n
    return this
  }
  maybeSingle() {
    this.one = 'maybe'
    return this
  }
  single() {
    this.one = 'single'
    return this
  }
  private run(): Answer {
    this.db.log.push(`${this.op} ${this.table}`)
    if (this.db.failTables.has(this.table)) return { data: null, error: { code: 'XX000' } }
    const all = (this.db.tables[this.table] ??= [])
    if (this.op === 'insert') {
      if (this.table === 'data_exports' && all.some((row) => row.tenant_id === this.values.tenant_id && ['queued', 'working'].includes(String(row.status)))) return { data: null, error: { code: '23505' } }
      const row = { id: `exp_${String(all.length + 1).padStart(24, '0')}`, status: 'queued', created_at: new Date(this.db.now).toISOString(), ...this.values }
      all.push(row)
      return { data: this.one ? { ...row } : [{ ...row }], error: null }
    }
    let rows = this.op === 'select' && this.db.blindReads.has(this.table) ? [] : all.filter((row) => this.tests.every((test) => test(row)))
    if (this.op === 'update') for (const row of rows) Object.assign(row, this.values)
    if (this.op === 'delete') this.db.tables[this.table] = all.filter((row) => !rows.includes(row))
    if (this.orderBy) {
      const { column, ascending } = this.orderBy
      rows = [...rows].sort((a, b) => String(a[column] ?? '').localeCompare(String(b[column] ?? '')) * (ascending ? 1 : -1))
    }
    if (this.max !== null) rows = rows.slice(0, this.max)
    const copies = rows.map((row) => ({ ...row }))
    if (this.one) return { data: copies[0] ?? null, error: this.one === 'single' && copies.length === 0 ? { code: 'PGRST116' } : null }
    return { data: copies, error: null }
  }
  then<A, B>(resolve?: ((value: Answer) => A | PromiseLike<A>) | null, reject?: ((reason: unknown) => B | PromiseLike<B>) | null): PromiseLike<A | B> {
    return Promise.resolve(this.run()).then(resolve, reject)
  }
}

class FakeDb {
  log: string[] = []
  now = Date.parse('2026-12-02T12:00:00Z')
  failTables = new Set<string>()
  failRpc = new Set<string>()
  /** Tables whose reads come back empty (a row written between a read and a write) */
  blindReads = new Set<string>()
  emails: Record<string, string> = { 'user-a': 'owner-a@example.test', 'user-b': 'owner-b@example.test' }
  deletedUsers: string[] = []
  constructor(readonly tables: Record<string, Row[]>) {}
  from(table: string) {
    return new Query(this, table)
  }
  auth = {
    admin: {
      getUserById: async (id: string) => ({ data: { user: this.emails[id] ? { email: this.emails[id] } : null }, error: null }),
      deleteUser: async (id: string) => {
        if (this.deletedUsers.includes(id)) return { data: null, error: { status: 404, code: 'user_not_found' } }
        this.deletedUsers.push(id)
        return { data: {}, error: null }
      },
    },
  }
  private rows(table: string): Row[] {
    return (this.tables[table] ??= [])
  }
  private tenant(id: unknown): Row | undefined {
    return this.rows('tenants').find((row) => row.id === id)
  }
  private hasAdmin(id: unknown): boolean {
    return this.rows('user_profiles').some((row) => row.tenant_id === id && row.role === 'admin')
  }
  /** The four functions of migration 64, step for step */
  async rpc(name: string, args: Row): Promise<Answer> {
    this.log.push(`rpc ${name}`)
    if (this.failRpc.has(name)) return { data: null, error: { code: 'XX000' } }
    const id = args.p_tenant_id
    const tenant = this.tenant(id)
    const iso = new Date(this.now).toISOString()
    if (name === 'account_closure_begin') {
      if (!tenant) return { data: [{ started: false, reason: 'not_found', closing_since: null, deletes_after: null }], error: null }
      if (tenant.is_demo) return { data: [{ started: false, reason: 'demo', closing_since: null, deletes_after: null }], error: null }
      if (this.hasAdmin(id)) return { data: [{ started: false, reason: 'platform_admin', closing_since: null, deletes_after: null }], error: null }
      if (tenant.closing_at) return { data: [{ started: false, reason: 'already', closing_since: tenant.closing_at, deletes_after: tenant.delete_after }], error: null }
      const off = (table: string, column: string) => {
        const on = this.rows(table).filter((row) => row.tenant_id === id && row[column] === true)
        for (const row of on) row[column] = false
        return on
      }
      const sites = off('tenant_sites', 'is_active').map((row) => row.id)
      const state = { ...((args.p_state as Row) ?? {}), sites, assistant: off('assistant_settings', 'enabled').length > 0, whatsapp: off('whatsapp_configs', 'is_active').length > 0, sms: off('sms_configs', 'is_active').length > 0 }
      const deleteAfter = new Date(this.now + Number(args.p_days) * 86_400_000).toISOString()
      Object.assign(tenant, { closing_at: iso, delete_after: deleteAfter, closed_by: args.p_closed_by, closing_state: state, purge_started_at: null })
      return { data: [{ started: true, reason: 'ok', closing_since: iso, deletes_after: deleteAfter }], error: null }
    }
    if (name === 'account_closure_undo') {
      if (!tenant) return { data: [{ kept: false, reason: 'not_found', state: null }], error: null }
      if (!tenant.closing_at) return { data: [{ kept: false, reason: 'not_closing', state: null }], error: null }
      if (tenant.purge_started_at || this.rows('account_deletions').some((row) => row.tenant_id === id)) return { data: [{ kept: false, reason: 'too_late', state: null }], error: null }
      const state = (tenant.closing_state ?? {}) as { sites?: unknown[]; assistant?: boolean; whatsapp?: boolean; sms?: boolean }
      for (const row of this.rows('tenant_sites')) if (row.tenant_id === id && (state.sites ?? []).includes(row.id)) row.is_active = true
      if (state.assistant) for (const row of this.rows('assistant_settings')) if (row.tenant_id === id) row.enabled = true
      if (state.whatsapp) for (const row of this.rows('whatsapp_configs')) if (row.tenant_id === id) row.is_active = true
      if (state.sms) for (const row of this.rows('sms_configs')) if (row.tenant_id === id) row.is_active = true
      Object.assign(tenant, { closing_at: null, delete_after: null, closed_by: null, closing_state: null, purge_started_at: null })
      return { data: [{ kept: true, reason: 'ok', state }], error: null }
    }
    if (name === 'account_purge_claim') {
      const no = (reason: string): Answer => ({ data: [{ claimed: false, reason }], error: null })
      if (!tenant) return no('not_found')
      if (!tenant.closing_at || !tenant.delete_after) return no('not_closing')
      if (Date.parse(String(tenant.delete_after)) > this.now) return no('not_due')
      if (tenant.is_demo) return no('demo')
      if (this.hasAdmin(id)) return no('platform_admin')
      if (!this.rows('account_deletions').some((row) => row.tenant_id === id)) {
        this.rows('account_deletions').push({
          tenant_id: id, closed_by: tenant.closed_by, closing_at: tenant.closing_at, delete_after: tenant.delete_after, purge_started_at: iso, files_deleted: 0, files_done_at: null, rows_deleted_at: null,
          user_ids: this.rows('user_profiles').filter((row) => row.tenant_id === id).map((row) => row.id), notify_email: args.p_notify_email ?? null, finished_at: null,
        })
      }
      tenant.purge_started_at ??= iso
      return { data: [{ claimed: true, reason: 'ok' }], error: null }
    }
    if (name === 'account_purge_step') {
      const record = this.rows('account_deletions').find((row) => row.tenant_id === id)
      if (!record) return { data: null, error: { code: '42501' } }
      if (!tenant) {
        record.rows_deleted_at ??= iso
        return { data: 'done', error: null }
      }
      const due = tenant.closing_at && tenant.delete_after && Date.parse(String(tenant.delete_after)) <= this.now && tenant.purge_started_at && !tenant.is_demo
      if (!due || this.hasAdmin(id)) return { data: null, error: { code: '42501' } }
      const batch = Number(args.p_batch)
      const quotes = this.rows('quotes').filter((row) => row.tenant_id === id).slice(0, batch)
      this.tables.quotes = this.rows('quotes').filter((row) => !quotes.includes(row))
      if (quotes.length >= batch) return { data: 'more', error: null }
      for (const table of Object.keys(this.tables)) if (table !== 'account_deletions' && table !== 'tenants') this.tables[table] = this.rows(table).filter((row) => row.tenant_id !== id)
      this.tables.tenants = this.rows('tenants').filter((row) => row.id !== id)
      record.rows_deleted_at = iso
      return { data: 'done', error: null }
    }
    return { data: null, error: { code: 'PGRST202' } }
  }
  get client(): AccountDb {
    return this as unknown as AccountDb
  }
}

const A = 'tnt_aaaaaaaaaaaaaaaaaaaaaaaa'
const B = 'tnt_bbbbbbbbbbbbbbbbbbbbbbbb'
const NAME = 'Alder & Sons  Decorating'

function world(): FakeDb {
  return new FakeDb({
    tenants: [
      { id: A, name: NAME, is_demo: false, closing_at: null, delete_after: null, closed_by: null, closing_state: null, purge_started_at: null },
      { id: B, name: 'Birch Rival', is_demo: false, closing_at: null, delete_after: null, closed_by: null, closing_state: null, purge_started_at: null },
    ],
    user_profiles: [{ id: 'user-a', tenant_id: A, role: 'owner', created_at: '2026-01-01' }, { id: 'user-b', tenant_id: B, role: 'owner', created_at: '2026-01-01' }],
    subscriptions: [{ tenant_id: A, status: 'active', stripe_subscription_id: 'sub_A', cancel_at: null }],
    tenant_sites: [{ id: 'site_a1', tenant_id: A, is_active: true }, { id: 'site_a2', tenant_id: A, is_active: false }, { id: 'site_b1', tenant_id: B, is_active: true }],
    assistant_settings: [{ tenant_id: A, enabled: true }, { tenant_id: B, enabled: true }],
    whatsapp_configs: [{ tenant_id: A, is_active: false }, { tenant_id: B, is_active: true }],
    sms_configs: [],
    quotes: [{ id: 'q1', tenant_id: A }, { id: 'q2', tenant_id: A }, { id: 'q3', tenant_id: A }, { id: 'qb', tenant_id: B }],
    data_exports: [],
    account_deletions: [],
  })
}

function stripe(fail: Partial<Record<keyof PlanPort, boolean>> = {}) {
  const calls: string[] = []
  const call = (name: keyof PlanPort) => async (id: string) => {
    calls.push(`${name} ${id}`)
    if (fail[name]) throw Object.assign(new Error('stripe said no: card_declined for cus_SECRET'), { name: 'StripeError' })
  }
  const port: PlanPort = { endAtPeriodEnd: call('endAtPeriodEnd'), renewAgain: call('renewAgain'), cancelNow: call('cancelNow') }
  return { port, calls }
}

function deps(plan: PlanPort | null) {
  const emails: Array<{ to: string; subject: string; html: string; tag: string }> = []
  const closure: ClosureDeps = {
    plan,
    email: async (to, message, tag) => {
      emails.push({ to, subject: message.subject, html: message.html, tag })
      return true
    },
    appUrl: 'https://app.example.test',
  }
  return { closure, emails }
}

describe('T-225 E1: closing asks for the business’s name, exactly', () => {
  it('matches only the same letters, capitals and spaces (space at the ends is forgiven)', () => {
    expect(closeNameMatches(NAME, NAME)).toBe(true)
    expect(closeNameMatches(`  ${NAME} `, NAME)).toBe(true)
    for (const wrong of ['alder & sons  decorating', 'Alder & Sons Decorating', 'Alder and Sons  Decorating', 'Alder & Sons', '', '   ', null, undefined, 42, [NAME]]) expect(closeNameMatches(wrong, NAME)).toBe(false)
    // a business with no name cannot be closed by typing nothing
    expect(closeNameMatches('', '')).toBe(false)
    expect(closeNameMatches('', null)).toBe(false)
  })

  it('a wrong name changes nothing: Stripe is not told, the database is not asked to close', async () => {
    for (const by of ['owner', 'admin'] as const) {
      const db = world()
      const { port, calls } = stripe()
      const result = await closeAccount(db.client, { tenantId: A, by, confirmName: 'Alder & Sons Decorating' }, deps(port).closure)
      expect(result).toMatchObject({ ok: false, why: 'name', message: CLOSE_COPY.wrongName })
      expect(calls).toEqual([])
      expect(db.log).not.toContain('rpc account_closure_begin')
      expect(db.tables.tenants![0]!.closing_at).toBeNull()
    }
  })
})

describe('T-225 E1: closing an account', () => {
  it('tells Stripe first, then marks the account and switches off what takes new work, then emails the date', async () => {
    const db = world()
    const { port, calls } = stripe()
    const { closure, emails } = deps(port)
    const result = await closeAccount(db.client, { tenantId: A, by: 'owner', confirmName: NAME }, closure)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(calls).toEqual(['endAtPeriodEnd sub_A'])
    expect(db.log.indexOf('rpc account_closure_begin')).toBeGreaterThan(-1)
    expect(result.plan).toBe('will_not_renew')

    const tenant = db.tables.tenants![0]!
    const days = (Date.parse(String(tenant.delete_after)) - Date.parse(String(tenant.closing_at))) / 86_400_000
    expect(days).toBe(ACCOUNT_DATA.closeUndoDays)
    expect(days).toBe(14)
    expect(tenant.closed_by).toBe('owner')
    expect(result.view).toEqual({ closing: true, closedAt: tenant.closing_at, deleteAfter: tenant.delete_after, closedBy: 'owner', deletionStarted: false })
    // what takes new work is off, for this business only
    expect(db.tables.tenant_sites!.map((row) => row.is_active)).toEqual([false, false, true])
    expect(db.tables.assistant_settings!.map((row) => row.enabled)).toEqual([false, true])
    expect(db.tables.whatsapp_configs!.map((row) => row.is_active)).toEqual([false, true])
    expect(tenant.closing_state).toMatchObject({ plan: 'will_not_renew', sites: ['site_a1'], assistant: true, whatsapp: false })

    // the email: to the address the account signs in with, with the date and the way back
    expect(emails).toHaveLength(1)
    expect(emails[0]!.to).toBe('owner-a@example.test')
    expect(emails[0]!.subject).toBe('Your account will be deleted on 16 December 2026')
    expect(emails[0]!.html).toContain('https://app.example.test/app/settings#your-account')
    expect(emails[0]!.html).toContain('Keep my account')
    expect(emails[0]!.html).toContain('Your plan will not renew')

    // a second press does not close it twice, or move the date
    const again = await closeAccount(db.client, { tenantId: A, by: 'owner', confirmName: NAME }, closure)
    expect(again).toMatchObject({ ok: false, why: 'already' })
    expect(calls).toHaveLength(1)
    expect(emails).toHaveLength(1)
  })

  it('closes nothing when Stripe cannot be told, and shows a sentence of ours', async () => {
    const db = world()
    const { port } = stripe({ endAtPeriodEnd: true })
    const { closure, emails } = deps(port)
    const result = await closeAccount(db.client, { tenantId: A, by: 'owner', confirmName: NAME }, closure)
    expect(result).toMatchObject({ ok: false, why: 'billing', message: CLOSE_COPY.billing })
    expect(JSON.stringify(result)).not.toContain('card_declined')
    expect(db.log).not.toContain('rpc account_closure_begin')
    expect(db.tables.tenants![0]!.closing_at).toBeNull()
    expect(emails).toHaveLength(0)
    // a plan is running and billing is not set up on this server: the same refusal
    expect(await closeAccount(world().client, { tenantId: A, by: 'owner', confirmName: NAME }, deps(null).closure)).toMatchObject({ ok: false, why: 'billing' })
  })

  it('takes back what Stripe was told when the database then refuses', async () => {
    const db = world()
    db.failRpc.add('account_closure_begin')
    const { port, calls } = stripe()
    const result = await closeAccount(db.client, { tenantId: A, by: 'owner', confirmName: NAME }, deps(port).closure)
    expect(result).toMatchObject({ ok: false, why: 'failed' })
    expect(calls).toEqual(['endAtPeriodEnd sub_A', 'renewAgain sub_A'])
  })

  it('does not ask Stripe when there is no plan, or the plan is already ending', async () => {
    const none = world()
    none.tables.subscriptions = []
    const first = stripe()
    expect(await closeAccount(none.client, { tenantId: A, by: 'owner', confirmName: NAME }, deps(first.port).closure)).toMatchObject({ ok: true, plan: 'no_plan' })
    expect(first.calls).toEqual([])

    const ending = world()
    ending.tables.subscriptions![0]!.cancel_at = '2026-12-20T00:00:00Z'
    const second = stripe()
    expect(await closeAccount(ending.client, { tenantId: A, by: 'owner', confirmName: NAME }, deps(second.port).closure)).toMatchObject({ ok: true, plan: 'already_ending' })
    expect(second.calls).toEqual([])

    // a plan that has ended (or a test's plan row with no Stripe subscription) is no plan to stop
    const ended = world()
    Object.assign(ended.tables.subscriptions![0]!, { status: 'canceled', stripe_subscription_id: null })
    expect(await closeAccount(ended.client, { tenantId: A, by: 'owner', confirmName: NAME }, deps(null).closure)).toMatchObject({ ok: true, plan: 'no_plan' })
  })

  it('never closes the example business or a platform admin’s own, and Stripe is not told for them', async () => {
    const demo = world()
    demo.tables.tenants![0]!.is_demo = true
    const first = stripe()
    expect(await closeAccount(demo.client, { tenantId: A, by: 'admin', confirmName: NAME }, deps(first.port).closure)).toMatchObject({ ok: false, why: 'demo' })

    const admin = world()
    admin.tables.user_profiles![0]!.role = 'admin'
    const second = stripe()
    expect(await closeAccount(admin.client, { tenantId: A, by: 'owner', confirmName: NAME }, deps(second.port).closure)).toMatchObject({ ok: false, why: 'platform_admin' })
    expect([...first.calls, ...second.calls]).toEqual([])
    expect(admin.tables.tenants![0]!.closing_at).toBeNull()
  })
})

describe('T-225 E1: keeping an account (undo)', () => {
  async function closed() {
    const db = world()
    const first = stripe()
    await closeAccount(db.client, { tenantId: A, by: 'owner', confirmName: NAME }, deps(first.port).closure)
    return db
  }

  it('clears every mark, puts back exactly what closing switched off, and lets the plan renew again', async () => {
    const db = await closed()
    expect(db.tables.tenants![0]!.closing_at).not.toBeNull()
    const { port, calls } = stripe()
    const { closure, emails } = deps(port)
    const result = await keepAccount(db.client, { tenantId: A, by: 'owner' }, closure)
    expect(result).toMatchObject({ ok: true, plan: 'carries_on', view: { closing: false, deleteAfter: null, closedBy: null } })
    expect(db.tables.tenants![0]).toMatchObject({ closing_at: null, delete_after: null, closed_by: null, closing_state: null, purge_started_at: null })
    // the site that was on is on again; the one that was already off stays off; WhatsApp was off before and stays off
    expect(db.tables.tenant_sites!.map((row) => row.is_active)).toEqual([true, false, true])
    expect(db.tables.assistant_settings!.map((row) => row.enabled)).toEqual([true, true])
    expect(db.tables.whatsapp_configs!.map((row) => row.is_active)).toEqual([false, true])
    expect(calls).toEqual(['renewAgain sub_A'])
    expect(emails.map((email) => [email.to, email.subject])).toEqual([['owner-a@example.test', 'Your account is open again']])
    expect((await readClosure(db.client, A))?.view.closing).toBe(false)
    // and it is no longer due for deletion, ever
    db.now += 30 * 86_400_000
    const purge = await runAccountClosures(db.client, { budgetMs: 60_000, now: new Date(db.now), deps: purgeDeps().deps })
    expect(purge).toMatchObject({ due: 0, claimed: 0, carried: 0 })
    expect(db.tables.quotes).toHaveLength(4)
  })

  it('says what happened to the plan: ended while closed, still ending, or could not be set to renew', async () => {
    const ended = await closed()
    Object.assign(ended.tables.subscriptions![0]!, { status: 'canceled', stripe_subscription_id: null })
    expect(await keepAccount(ended.client, { tenantId: A, by: 'owner' }, deps(stripe().port).closure)).toMatchObject({ ok: true, plan: 'ended' })

    const failing = await closed()
    const result = await keepAccount(failing.client, { tenantId: A, by: 'owner' }, deps(stripe({ renewAgain: true }).port).closure)
    expect(result).toMatchObject({ ok: true, plan: 'not_resumed' })
    expect(failing.tables.tenants![0]!.closing_at).toBeNull()

    const wasEnding = world()
    wasEnding.tables.subscriptions![0]!.cancel_at = '2026-12-20T00:00:00Z'
    await closeAccount(wasEnding.client, { tenantId: A, by: 'owner', confirmName: NAME }, deps(stripe().port).closure)
    const port = stripe()
    expect(await keepAccount(wasEnding.client, { tenantId: A, by: 'owner' }, deps(port.port).closure)).toMatchObject({ ok: true, plan: 'still_ending' })
    expect(port.calls).toEqual([])
  })

  it('refuses for an open account, and once the deletion has started', async () => {
    expect(await keepAccount(world().client, { tenantId: A, by: 'owner' }, deps(null).closure)).toMatchObject({ ok: false, why: 'not_closing', message: CLOSE_COPY.notClosing })
    const db = await closed()
    db.now += 15 * 86_400_000
    await db.rpc('account_purge_claim', { p_tenant_id: A, p_notify_email: null })
    expect(await keepAccount(db.client, { tenantId: A, by: 'owner' }, deps(null).closure)).toMatchObject({ ok: false, why: 'too_late', message: CLOSE_COPY.tooLate })
    expect(db.tables.tenants![0]!.closing_at).not.toBeNull()
  })
})

// ---------------------------------------------------------------------------------------------
// the deletion
// ---------------------------------------------------------------------------------------------
function purgeDeps(over: Partial<PurgeDeps> = {}) {
  const files = new Map<string, string[]>()
  const order: string[] = []
  const sent: string[] = []
  const cancelled: string[] = []
  const base: PurgeDeps = {
    storage: true,
    listFiles: async (tenantId, prefix, max = 1000) => {
      if (!isTenantFolder(tenantId, prefix)) throw new Error('not a folder of this business')
      order.push(`list ${prefix}`)
      return (files.get(prefix) ?? []).slice(0, max)
    },
    deleteFiles: async (keys) => {
      order.push(`delete ${keys.length}`)
      for (const [prefix, held] of files) files.set(prefix, held.filter((key) => !keys.includes(key)))
      return keys.length
    },
    plan: { endAtPeriodEnd: async () => undefined, renewAgain: async () => undefined, cancelNow: async (id) => void (cancelled.push(id), order.push(`cancel ${id}`)) },
    emailDeleted: async (to) => {
      sent.push(to)
      order.push('email')
      return true
    },
    emailConfigured: true,
  }
  return { deps: { ...base, ...over }, files, order, sent, cancelled }
}

async function closedWorld(daysAgo: number) {
  const db = world()
  await closeAccount(db.client, { tenantId: A, by: 'owner', confirmName: NAME }, deps(stripe().port).closure)
  db.now += daysAgo * 86_400_000
  return db
}

describe('T-225 E1: the deletion refuses an account that is not past its date', () => {
  it('does nothing for an account closed 13 days ago, and nothing for an open one', async () => {
    const db = await closedWorld(13)
    const purge = purgeDeps()
    purge.files.set(`${A}/`, [`${A}/photo.jpg`])
    const result = await runAccountClosures(db.client, { budgetMs: 60_000, now: new Date(db.now), deps: purge.deps })
    expect(result).toMatchObject({ due: 0, claimed: 0, carried: 0, finished: 0, files: 0 })
    expect(purge.order).toEqual([])
    expect(db.tables.account_deletions).toHaveLength(0)
    expect(db.tables.quotes).toHaveLength(4)
    expect(db.deletedUsers).toEqual([])
  })

  it('is refused by the database’s own check even when the code is told the account is due', async () => {
    const db = await closedWorld(13)
    // the caller's clock is wrong by a month; the database's is not
    const purge = purgeDeps()
    const result = await runAccountClosures(db.client, { budgetMs: 60_000, now: new Date(db.now + 30 * 86_400_000), deps: purge.deps })
    expect(result).toMatchObject({ due: 1, claimed: 0, refused: 1, carried: 0 })
    expect(purge.order).toEqual([])
    expect(db.tables.tenants![0]!.purge_started_at).toBeNull()
    expect((await db.rpc('account_purge_claim', { p_tenant_id: A })).data).toEqual([{ claimed: false, reason: 'not_due' }])
    expect((await db.rpc('account_purge_claim', { p_tenant_id: B })).data).toEqual([{ claimed: false, reason: 'not_closing' }])
    // a step for a business that was never claimed raises, and deletes nothing
    expect((await db.rpc('account_purge_step', { p_tenant_id: B, p_batch: 500 })).error).toEqual({ code: '42501' })
    expect(db.tables.quotes).toHaveLength(4)
  })

  it('deletes no file for a business that has a deletion record but is not closed and past its date', async () => {
    const db = world()
    // a record that should never exist: an open business with one
    db.tables.account_deletions!.push({ tenant_id: B, files_deleted: 0, files_done_at: null, rows_deleted_at: null, user_ids: ['user-b'], notify_email: 'owner-b@example.test', finished_at: null, purge_started_at: '2026-12-01T00:00:00Z' })
    const purge = purgeDeps()
    purge.files.set(`${B}/`, [`${B}/photo.jpg`])
    const result = await runAccountClosures(db.client, { budgetMs: 60_000, now: new Date(db.now), deps: purge.deps })
    expect(result).toMatchObject({ carried: 1, waiting: 1, finished: 0, files: 0 })
    expect(purge.order).toEqual([])
    expect(purge.files.get(`${B}/`)).toHaveLength(1)
    expect(db.tables.tenants).toHaveLength(2)
    expect(db.deletedUsers).toEqual([])
    expect(purge.sent).toEqual([])
  })

  it('the migration checks the date in the database, in the claim and in every step', () => {
    const sql = readFileSync(join(ROOT, 'supabase/migrations/00000000000064_t225.sql'), 'utf8')
    const part = sql.slice(sql.indexOf('PART E1 (data export'), sql.indexOf('PART E1: end'))
    const fn = (name: string) => {
      const from = part.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`)
      expect(from).toBeGreaterThan(-1)
      return part.slice(from, part.indexOf('$$;', from))
    }
    expect(fn('account_purge_claim')).toMatch(/IF v_delete > now\(\) THEN\s+RETURN QUERY SELECT false, 'not_due'::TEXT;/)
    expect(fn('account_purge_claim')).toContain("'not_closing'")
    const step = fn('account_purge_step')
    expect(step).toContain('t.delete_after <= now()')
    expect(step).toContain('t.purge_started_at IS NOT NULL')
    expect(step.indexOf("RAISE EXCEPTION 'This account is not closed and past its deletion date'")).toBeLessThan(step.indexOf('DELETE FROM quotes'))
    expect(step.indexOf('DELETE FROM quotes')).toBeLessThan(step.indexOf('DELETE FROM quote_requests'))
    expect(step.indexOf('DELETE FROM quote_requests')).toBeLessThan(step.indexOf('DELETE FROM tenants'))
    // keeping the account clears all five marks
    expect(fn('account_closure_undo')).toMatch(/SET closing_at = NULL, delete_after = NULL, closed_by = NULL, closing_state = NULL, purge_started_at = NULL/)
    expect(fn('account_closure_undo')).toContain("'too_late'")
    // the example business and an admin's own are refused in the database too
    for (const name of ['account_closure_begin', 'account_purge_claim']) {
      expect(fn(name)).toContain("'demo'")
      expect(fn(name)).toContain("'platform_admin'")
    }
    // only the server: no function for a signed-in account, both tables behind row-level security, the marks guarded
    for (const name of ['account_closure_begin', 'account_closure_undo', 'account_purge_claim', 'account_purge_step']) {
      expect(fn(name)).toContain("coalesce(auth.jwt() ->> 'role', 'service_role') <> 'service_role'")
      expect(part).toMatch(new RegExp(`REVOKE ALL ON FUNCTION public\\.${name}\\([A-Z, ]+\\) FROM PUBLIC, anon, authenticated;`))
    }
    expect(part).toContain('ALTER TABLE data_exports ENABLE ROW LEVEL SECURITY;')
    expect(part).toContain('ALTER TABLE account_deletions ENABLE ROW LEVEL SECURITY;')
    expect(part).toContain('BEFORE INSERT OR UPDATE OF closing_at, delete_after, closed_by, closing_state, purge_started_at ON tenants')
    // a business may read its own copies' rows, but never where the file is
    expect(/GRANT SELECT \(([^)]*)\) ON data_exports TO authenticated;/.exec(part)?.[1]).not.toContain('r2_key')
    // additive: nothing existing is dropped or replaced
    expect(part.replace(/^--.*$/gm, '')).not.toMatch(/DROP (TABLE|COLUMN)|claim_plan_quote/)
  })
})

describe('T-225 E1: deleting an account that is past its date', () => {
  it('ends the plan, deletes the files, then the rows, then the sign-in, then sends the last email, and leaves only ids and dates', async () => {
    const db = await closedWorld(14.01)
    const purge = purgeDeps()
    purge.files.set(`${A}/`, [`${A}/1.jpg`, `${A}/1.jpg.small`, `${A}/pdfs/q.pdf`, `${A}/exports/exp_1.zip`])
    purge.files.set(`whatsapp/${A}/`, [`whatsapp/${A}/c1/m1`])
    purge.files.set(`${B}/`, [`${B}/theirs.jpg`])
    const result = await runAccountClosures(db.client, { budgetMs: 60_000, now: new Date(db.now), deps: purge.deps })
    expect(result).toMatchObject({ due: 1, claimed: 1, refused: 0, carried: 1, finished: 1, files: 5, waiting: 0, stoppedForBudget: false })

    // the order of what cannot be undone
    expect(purge.order[0]).toBe('cancel sub_A')
    expect(purge.order.indexOf('email')).toBe(purge.order.length - 1)
    const lastDelete = purge.order.lastIndexOf('delete 1')
    expect(db.log.indexOf('rpc account_purge_step')).toBeGreaterThan(db.log.indexOf('rpc account_purge_claim'))
    expect(lastDelete).toBeGreaterThan(-1)
    // only this business's three folders were ever listed
    expect([...new Set(purge.order.filter((step) => step.startsWith('list ')).map((step) => step.slice(5)))]).toEqual(tenantFilePrefixes(A))

    // gone: its files, its rows, its sign-in. Kept: the other business, whole.
    expect(purge.files.get(`${A}/`)).toEqual([])
    expect(purge.files.get(`whatsapp/${A}/`)).toEqual([])
    expect(purge.files.get(`${B}/`)).toEqual([`${B}/theirs.jpg`])
    expect(db.tables.tenants!.map((row) => row.id)).toEqual([B])
    expect(db.tables.quotes!.map((row) => row.id)).toEqual(['qb'])
    expect(db.tables.user_profiles!.map((row) => row.id)).toEqual(['user-b'])
    expect(db.tables.tenant_sites!.map((row) => row.id)).toEqual(['site_b1'])
    expect(db.deletedUsers).toEqual(['user-a'])
    expect(purge.sent).toEqual(['owner-a@example.test'])

    // the record: the id and the dates, and nothing of a person
    const record = db.tables.account_deletions![0]!
    expect(record).toMatchObject({ tenant_id: A, closed_by: 'owner', files_deleted: 5, notify_email: null, user_ids: [] })
    for (const date of ['closing_at', 'delete_after', 'purge_started_at', 'files_done_at', 'rows_deleted_at', 'finished_at']) expect(record[date]).toBeTruthy()
    expect(JSON.stringify(record)).not.toMatch(/example\.test|Alder|user-a/)

    // run again: nothing left to do
    const again = await runAccountClosures(db.client, { budgetMs: 60_000, now: new Date(db.now), deps: purge.deps })
    expect(again).toMatchObject({ due: 0, claimed: 0, carried: 0, finished: 0 })
    expect(purge.sent).toHaveLength(1)
  })

  it('waits, deleting nothing, while a plan is still running and Stripe cannot be told', async () => {
    const db = await closedWorld(15)
    const purge = purgeDeps({ plan: { endAtPeriodEnd: async () => undefined, renewAgain: async () => undefined, cancelNow: async () => Promise.reject(new Error('stripe is down')) } })
    purge.files.set(`${A}/`, [`${A}/1.jpg`])
    const result = await runAccountClosures(db.client, { budgetMs: 60_000, now: new Date(db.now), deps: purge.deps })
    expect(result).toMatchObject({ claimed: 1, carried: 1, waiting: 1, finished: 0, files: 0 })
    expect(purge.files.get(`${A}/`)).toHaveLength(1)
    expect(db.tables.quotes).toHaveLength(4)
    // the same with billing not set up on this server
    const none = await closedWorld(15)
    expect(await runAccountClosures(none.client, { budgetMs: 60_000, now: new Date(none.now), deps: purgeDeps({ plan: null }).deps })).toMatchObject({ waiting: 1, finished: 0 })
    expect(none.tables.tenants).toHaveLength(2)
    // a subscription Stripe no longer knows is nothing left to cancel
    const gone = await closedWorld(15)
    const missing = purgeDeps({ plan: { endAtPeriodEnd: async () => undefined, renewAgain: async () => undefined, cancelNow: async () => Promise.reject(Object.assign(new Error('No such subscription'), { code: 'resource_missing' })) } })
    expect(await runAccountClosures(gone.client, { budgetMs: 60_000, now: new Date(gone.now), deps: missing.deps })).toMatchObject({ finished: 1 })
  })

  it('can be stopped anywhere and carried on by the next run', async () => {
    const db = await closedWorld(20)
    const purge = purgeDeps()
    purge.files.set(`${A}/`, Array.from({ length: 2500 }, (_unused, i) => `${A}/f${i}`))
    // no time at all: the account is not even claimed
    expect(await runAccountClosures(db.client, { budgetMs: 0, now: new Date(db.now), deps: purge.deps })).toMatchObject({ due: 1, claimed: 0, carried: 0, stoppedForBudget: false })
    // a run whose rows cannot be deleted today: the files go, the rows wait
    db.failRpc.add('account_purge_step')
    const first = await runAccountClosures(db.client, { budgetMs: 60_000, now: new Date(db.now), deps: purge.deps })
    expect(first).toMatchObject({ claimed: 1, files: 2500, waiting: 1, finished: 0 })
    expect(purge.order.filter((step) => step.startsWith('delete'))).toEqual(['delete 1000', 'delete 1000', 'delete 500'])
    expect(db.tables.account_deletions![0]).toMatchObject({ files_deleted: 2500, rows_deleted_at: null, finished_at: null })
    expect(db.tables.account_deletions![0]!.files_done_at).toBeTruthy()
    expect(db.tables.tenants).toHaveLength(2)
    // the next day it carries on from the rows; the files are not listed again
    db.failRpc.clear()
    purge.order.length = 0
    const second = await runAccountClosures(db.client, { budgetMs: 60_000, now: new Date(db.now), deps: purge.deps })
    expect(second).toMatchObject({ due: 0, claimed: 0, carried: 1, finished: 1, files: 0 })
    expect(purge.order.filter((step) => step.startsWith('list'))).toEqual([])
    expect(db.tables.tenants!.map((row) => row.id)).toEqual([B])
  })

  it('finishes without the last email where there is no email service, and gives the address up after a week of failures', async () => {
    const none = await closedWorld(15)
    const quiet = purgeDeps({ emailConfigured: false })
    expect(await runAccountClosures(none.client, { budgetMs: 60_000, now: new Date(none.now), deps: quiet.deps })).toMatchObject({ finished: 1 })
    expect(quiet.sent).toEqual([])
    expect(none.tables.account_deletions![0]).toMatchObject({ notify_email: null })

    const failing = await closedWorld(15)
    const broken = purgeDeps({ emailDeleted: async () => false })
    expect(await runAccountClosures(failing.client, { budgetMs: 60_000, now: new Date(failing.now), deps: broken.deps })).toMatchObject({ waiting: 1, finished: 0 })
    expect(failing.tables.account_deletions![0]!.notify_email).toBe('owner-a@example.test')
    failing.now += 8 * 86_400_000
    expect(await runAccountClosures(failing.client, { budgetMs: 60_000, now: new Date(failing.now), deps: broken.deps })).toMatchObject({ finished: 1 })
    expect(failing.tables.account_deletions![0]!.notify_email).toBeNull()
  })

  it('names a business’s folders so that one business can never be the start of another, and refuses anything that is not an id', () => {
    expect(tenantFilePrefixes(A)).toEqual([`${A}/`, `whatsapp/${A}/`, `sms/${A}/`])
    for (const bad of ['', '/', 'a', '../x', `${A}/`, 'tnt aaaa', undefined as unknown as string]) expect(() => tenantFilePrefixes(bad)).toThrow()
    expect(isTenantFolder(A, `${A}/`)).toBe(true)
    for (const other of [`${B}/`, '', '/', A, `${A}`, `${A}/pdfs/`, 'whatsapp/']) expect(isTenantFolder(A, other)).toBe(false)
    expect(isTenantFolder('', '/')).toBe(false)
  })
})

// ---------------------------------------------------------------------------------------------
// the copy of the data, the web app's side
// ---------------------------------------------------------------------------------------------
describe('T-225 E1: asking for a copy', () => {
  const taken = { hand: async () => true, now: () => Date.parse('2026-12-02T12:00:00Z') }

  it('writes one row, hands only its id to the worker, and answers with a state and no storage key', async () => {
    const db = world()
    const handed: unknown[] = []
    const result = await startDataExport(db.client, { tenantId: A, userId: 'user-a', via: 'owner' }, { ...taken, hand: async (job) => (handed.push(job), true) })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(db.tables.data_exports).toHaveLength(1)
    expect(db.tables.data_exports![0]).toMatchObject({ tenant_id: A, requested_by: 'user-a', requested_via: 'owner', status: 'queued' })
    expect(handed).toEqual([{ exportId: result.export.id, tenantId: A }])
    expect(result.export).toMatchObject({ status: 'queued', by: 'owner', canDownload: false, keptUntil: null, message: EXPORT_COPY.working })
    expect(Object.keys(result.export).sort()).toEqual(['by', 'canDownload', 'createdAt', 'id', 'keptUntil', 'message', 'sizeBytes', 'status'])
  })

  it('makes one at a time, and a few a day', async () => {
    const db = world()
    expect((await startDataExport(db.client, { tenantId: A, userId: 'user-a', via: 'owner' }, taken)).ok).toBe(true)
    expect(await startDataExport(db.client, { tenantId: A, userId: 'user-a', via: 'owner' }, taken)).toMatchObject({ ok: false, why: 'in_progress', message: EXPORT_COPY.inProgress })
    // another business is not held up by it
    expect((await startDataExport(db.client, { tenantId: B, userId: 'user-b', via: 'owner' }, taken)).ok).toBe(true)
    expect(db.tables.data_exports).toHaveLength(2)

    for (const row of db.tables.data_exports!) row.status = 'ready'
    for (let i = 1; i < ACCOUNT_DATA.exportsPerDay; i++) {
      expect((await startDataExport(db.client, { tenantId: A, userId: 'user-a', via: 'owner' }, taken)).ok).toBe(true)
      for (const row of db.tables.data_exports!) row.status = 'ready'
    }
    expect(await startDataExport(db.client, { tenantId: A, userId: 'user-a', via: 'owner' }, taken)).toMatchObject({ ok: false, why: 'too_many', message: EXPORT_COPY.tooMany })
    // our support team's copy for the business is not stopped by the business's own number
    expect((await startDataExport(db.client, { tenantId: A, userId: 'admin-1', via: 'admin' }, taken)).ok).toBe(true)
    // a day later the business can ask again
    for (const row of db.tables.data_exports!) row.status = 'ready'
    expect((await startDataExport(db.client, { tenantId: A, userId: 'user-a', via: 'owner' }, { ...taken, now: () => taken.now() + 86_400_000 + 1000 })).ok).toBe(true)
  })

  it('two presses at the same moment make one copy (the database lets one row through)', async () => {
    const db = world()
    db.tables.data_exports!.push({ id: 'exp_other_press_0000000000000', tenant_id: A, status: 'queued', created_at: new Date(taken.now()).toISOString(), requested_via: 'owner' })
    // the read before the insert does not see the other press's row (it was written in between); the insert is then refused
    db.blindReads.add('data_exports')
    const handed: unknown[] = []
    const result = await startDataExport(db.client, { tenantId: A, userId: 'user-a', via: 'owner' }, { ...taken, hand: async (job) => (handed.push(job), true) })
    expect(result).toMatchObject({ ok: false, why: 'in_progress', message: EXPORT_COPY.inProgress })
    expect(db.tables.data_exports).toHaveLength(1)
    expect(handed).toEqual([])
  })

  it('fails the row at once, in plain words, when the worker does not take it; and that does not use up the day', async () => {
    const db = world()
    for (let i = 0; i < 5; i++) {
      expect(await startDataExport(db.client, { tenantId: A, userId: 'user-a', via: 'owner' }, { ...taken, hand: async () => false })).toMatchObject({ ok: false, why: 'not_started', message: EXPORT_COPY.notStarted })
    }
    expect(db.tables.data_exports!.every((row) => row.status === 'failed' && row.error_code === 'not_started')).toBe(true)
    expect((await startDataExport(db.client, { tenantId: A, userId: 'user-a', via: 'owner' }, taken)).ok).toBe(true)
  })

  it('a copy that never finished stops counting as open after half an hour', async () => {
    const db = world()
    db.tables.data_exports!.push({ id: 'exp_stuck_000000000000000000', tenant_id: A, status: 'working', requested_via: 'owner', created_at: new Date(taken.now() - ACCOUNT_DATA.exportLostAfterMs - 1000).toISOString() })
    expect(exportView(db.tables.data_exports![0] as never, taken.now())).toMatchObject({ status: 'failed', message: EXPORT_COPY.failed })
    expect((await startDataExport(db.client, { tenantId: A, userId: 'user-a', via: 'owner' }, taken)).ok).toBe(true)
    expect(db.tables.data_exports![0]).toMatchObject({ status: 'failed', error_code: 'lost' })
  })
})

describe('T-225 E1: downloading a copy', () => {
  const now = Date.parse('2026-12-05T12:00:00Z')
  const signed: Array<{ key: string; seconds: number; fileName: string }> = []
  const sign = async (key: string, seconds: number, fileName: string) => (signed.push({ key, seconds, fileName }), 'https://storage.example.test/signed?x=1')
  const ready = (over: Row = {}): Row => ({ id: 'exp_ready_0000000000000000000', tenant_id: A, status: 'ready', requested_via: 'owner', r2_key: exportObjectKey(A, 'exp_ready_0000000000000000000'), size_bytes: 1234, expires_at: '2026-12-09T12:00:00Z', created_at: '2026-12-02T12:00:00Z', ...over })
  beforeEach(() => void (signed.length = 0))

  it('gives the business an address that works for five minutes, for its own finished copy', async () => {
    const db = world()
    db.tables.data_exports!.push(ready())
    expect(await exportDownloadUrl(db.client, A, 'exp_ready_0000000000000000000', { sign, now: () => now })).toEqual({ ok: true, url: 'https://storage.example.test/signed?x=1', expiresInSeconds: 300 })
    expect(signed).toEqual([{ key: `${A}/exports/exp_ready_0000000000000000000.zip`, seconds: ACCOUNT_DATA.downloadUrlSeconds, fileName: 'my-data-2026-12-02.zip' }])
    expect(exportView(db.tables.data_exports![0] as never, now)).toMatchObject({ status: 'ready', canDownload: true, keptUntil: '9 December 2026', sizeBytes: 1234, message: null })
    expect((await listExports(db.client, A, now)).map((item) => item.id)).toEqual(['exp_ready_0000000000000000000'])
    expect(JSON.stringify(await listExports(db.client, A, now))).not.toContain('exports/')
  })

  it('another business’s copy is not there; a made-up id is not there', async () => {
    const db = world()
    db.tables.data_exports!.push(ready())
    for (const [tenant, id] of [[B, 'exp_ready_0000000000000000000'], [A, 'exp_nothing_00000000000000000'], [A, '../../etc/passwd'], [A, '']] as const) {
      expect(await exportDownloadUrl(db.client, tenant, id, { sign, now: () => now })).toMatchObject({ ok: false, why: 'not_found' })
    }
    expect(await listExports(db.client, B, now)).toEqual([])
    expect(signed).toEqual([])
  })

  it('refuses a copy past its date, one not finished, and a key that is not in the business’s own folder', async () => {
    const db = world()
    db.tables.data_exports!.push(ready())
    expect(await exportDownloadUrl(db.client, A, 'exp_ready_0000000000000000000', { sign, now: () => Date.parse('2026-12-09T12:00:01Z') })).toMatchObject({ ok: false, why: 'expired', message: EXPORT_COPY.expired })
    db.tables.data_exports![0]!.status = 'working'
    expect(await exportDownloadUrl(db.client, A, 'exp_ready_0000000000000000000', { sign, now: () => now })).toMatchObject({ ok: false, why: 'not_ready' })
    for (const key of [exportObjectKey(B, 'exp_ready_0000000000000000000'), `${A}/pdfs/quote.pdf`, `${A}/exports/../../${B}/x.zip`, null]) {
      Object.assign(db.tables.data_exports![0]!, { status: 'ready', r2_key: key })
      expect(await exportDownloadUrl(db.client, A, 'exp_ready_0000000000000000000', { sign, now: () => now })).toMatchObject({ ok: false, why: 'not_ready' })
    }
    expect(signed).toEqual([])
    expect(isOwnExportKey(A, exportObjectKey(A, 'exp_1234567'))).toBe(true)
    expect(isOwnExportKey('', '/exports/x.zip')).toBe(false)
  })

  it('says a sentence of ours when storage cannot make the address', async () => {
    const db = world()
    db.tables.data_exports!.push(ready())
    const result = await exportDownloadUrl(db.client, A, 'exp_ready_0000000000000000000', { sign: async () => Promise.reject(new Error('SignatureDoesNotMatch: secret')), now: () => now })
    expect(result).toEqual({ ok: false, why: 'storage', message: EXPORT_COPY.storage })
  })
})

describe('T-225 E1: the daily clean-up of copies', () => {
  it('deletes the file of a copy past its date, marks the row, and leaves the others', async () => {
    const db = world()
    const at = new Date('2026-12-20T00:00:00Z')
    db.tables.data_exports!.push(
      { id: 'exp_old_a', tenant_id: A, status: 'ready', r2_key: exportObjectKey(A, 'exp_old_a'), expires_at: '2026-12-10T00:00:00Z', created_at: '2026-12-03T00:00:00Z' },
      { id: 'exp_new_a', tenant_id: A, status: 'ready', r2_key: exportObjectKey(A, 'exp_new_a'), expires_at: '2026-12-25T00:00:00Z', created_at: '2026-12-18T00:00:00Z' },
      { id: 'exp_old_b', tenant_id: B, status: 'ready', r2_key: exportObjectKey(B, 'exp_old_b'), expires_at: '2026-12-11T00:00:00Z', created_at: '2026-12-04T00:00:00Z' },
      // a row whose key is not a copy in its own folder: the row is expired, the object is never touched
      { id: 'exp_odd_a', tenant_id: A, status: 'ready', r2_key: `${B}/1.jpg`, expires_at: '2026-12-10T00:00:00Z', created_at: '2026-12-03T00:00:00Z' },
      { id: 'exp_ancient', tenant_id: A, status: 'failed', r2_key: null, expires_at: null, created_at: '2026-08-01T00:00:00Z' }
    )
    const deleted: string[] = []
    const result = await purgeExpiredExports(db.client, { budgetMs: 10_000, now: at, deleteObjects: async (keys) => (deleted.push(...keys), keys.length) })
    expect(result).toEqual({ expired: 3, objects: 2, rows: 1, stoppedForBudget: false })
    expect(deleted.sort()).toEqual([exportObjectKey(A, 'exp_old_a'), exportObjectKey(B, 'exp_old_b')].sort())
    const byId = Object.fromEntries(db.tables.data_exports!.map((row) => [row.id, row]))
    expect(byId.exp_old_a).toMatchObject({ status: 'expired', r2_key: null })
    expect(byId.exp_new_a).toMatchObject({ status: 'ready' })
    expect(byId.exp_ancient).toBeUndefined()
  })

  it('keeps the row for tomorrow when storage fails, and stops when its time is used up', async () => {
    const db = world()
    db.tables.data_exports!.push({ id: 'exp_old_a', tenant_id: A, status: 'ready', r2_key: exportObjectKey(A, 'exp_old_a'), expires_at: '2026-12-10T00:00:00Z', created_at: '2026-12-03T00:00:00Z' })
    await expect(purgeExpiredExports(db.client, { budgetMs: 10_000, now: new Date('2026-12-20T00:00:00Z'), deleteObjects: async () => Promise.reject(new Error('storage down')) })).rejects.toThrow('storage down')
    expect(db.tables.data_exports![0]).toMatchObject({ status: 'ready' })
    expect(await purgeExpiredExports(db.client, { budgetMs: 0, now: new Date('2026-12-20T00:00:00Z'), deleteObjects: async () => 0 })).toMatchObject({ expired: 0, stoppedForBudget: true })
  })
})

// ---------------------------------------------------------------------------------------------
// the emails and the page
// ---------------------------------------------------------------------------------------------
describe('T-225 E1: the words', () => {
  it('the emails say the date, what happens and how to undo, in plain words', () => {
    const closing = accountClosingEmail({ businessName: '<b>Alder</b> & Sons', deleteAfter: '2026-12-16T12:00:00Z', settingsUrl: 'https://app.example.test/app/settings#your-account', by: 'admin', plan: 'no_plan' })
    expect(closing.subject).toBe('Your account will be deleted on 16 December 2026')
    expect(closing.html).toContain('Our support team closed')
    expect(closing.html).toContain('&lt;b&gt;Alder&lt;/b&gt; &amp; Sons')
    expect(closing.html).not.toContain('<b>Alder</b>')
    expect(accountKeptEmail({ businessName: 'Alder', settingsUrl: 'https://x.test', plan: 'ended' }).html).toContain('pick one in Settings, under Billing')
    const deleted = accountDeletedEmail()
    expect(deleted.html).toContain(`${ACCOUNT_DATA.closeUndoDays} days ago`)
    expect(deleted.html).not.toContain('data-role="keep-account"')
    const ready = exportReadyEmail({ businessName: 'Alder', settingsUrl: 'https://app.example.test/app/settings#your-data', expiresAt: '2026-12-09T12:00:00Z', by: 'owner' })
    expect(ready.html).toContain('Photos and PDFs are not in it.')
    expect(ready.html).toContain('9 December 2026')
    for (const email of [closing, deleted, ready]) {
      const words = email.html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ')
      expect(`${email.subject} ${words}`).not.toMatch(/!(?!\[)/)
      expect(email.html).toContain('data-role="email-card"')
    }
    expect(accountDate('2026-12-16T23:59:59Z')).toBe('16 December 2026')
    expect(accountDate(null)).toBe('')
  })

  it('every sentence a page can show is plain: no exclamation mark, no jargon, nothing an error would say', () => {
    for (const sentence of [...Object.values(EXPORT_COPY), ...Object.values(CLOSE_COPY)]) {
      expect(sentence).not.toMatch(/!|\bundefined\b|\bnull\b|error|exception|\{|\}|Stripe|R2|bucket|queue|worker/i)
      expect(sentence.length).toBeGreaterThan(3)
    }
    expect(EXPORT_COPY.intro).toContain('Photos and PDFs are not in it.')
    expect(CLOSE_COPY.when).toContain(`${ACCOUNT_DATA.closeUndoDays} days`)
    expect(EXPORT_COPY.how).toContain(`${ACCOUNT_DATA.exportLinkDays} days`)
  })

  it('the Settings section reads its answers through apiFetch, uses the danger style to close, and is never yellow', () => {
    const section = code('components/settings/DataAndAccount.tsx')
    expect(section).toContain("from '@/lib/api-fetch'")
    expect(section.replace(/apiFetch/g, '')).not.toMatch(/\bfetch\(|\.json\(\)|err(or)?\.message/)
    expect(section).toContain('bg-danger')
    expect(section).not.toMatch(/accent|yellow|butter|tape/)
    // the words come from the one file; the page types none of its own refusals
    expect(section).toContain("from '@/lib/account/copy'")
    // nothing of the server reaches the browser through it
    expect(section).not.toMatch(/lib\/account\/(closure|export|tenant-files)'|lib\/(r2|stripe|postmark)'/)
    expect(read('lib/account/copy.ts')).not.toMatch(/from '@\/lib\/(r2|stripe|postmark|supabase|queue)/)
    const settings = read('app/(dashboard)/app/settings/page.tsx')
    expect(settings).toContain("import { DataAndAccount } from '@/components/settings/DataAndAccount'")
    expect(settings).toContain('<DataAndAccount />')
    const notice = code('components/settings/ClosingNotice.tsx')
    expect(notice).toContain("from '@/lib/api-fetch'")
    expect(notice).not.toMatch(/accent|yellow/)
  })

  it('closing adds nothing to a customer’s path: no public route or page reads the new columns', () => {
    for (const file of [
      'lib/widget-config.ts', 'lib/quote-intake.ts', 'lib/quote-link.ts', 'lib/plan-limits.ts', 'lib/access.ts', 'lib/whatsapp-access.ts', 'lib/assistant/context.ts', 'lib/assistant/settings.ts',
      'app/api/public/quotes/route.ts', 'app/api/public/uploads/init/route.ts', 'app/api/public/leads/route.ts', 'app/api/public/widget/chat/route.ts',
    ]) {
      expect(read(file)).not.toMatch(/closing_at|delete_after|closing_state|purge_started_at|lib\/account/)
    }
    // the switch closing turns is the one those routes already read
    for (const file of ['lib/widget-config.ts', 'app/api/public/quotes/route.ts', 'app/api/public/uploads/init/route.ts', 'app/api/public/leads/route.ts', 'lib/assistant/context.ts']) expect(read(file)).toContain('is_active')
  })
})

// ---------------------------------------------------------------------------------------------
// the routes: who may call them
// ---------------------------------------------------------------------------------------------
const state = vi.hoisted(() => ({
  admin: false as boolean,
  user: null as { id: string } | null,
  profile: null as { tenant_id: string | null; role: string | null } | null,
  limited: false,
  adminClients: 0,
  calls: [] as string[],
}))

vi.mock('next/cache', () => ({ unstable_noStore: () => undefined }))
vi.mock('@/lib/admin', () => ({
  verifyAdmin: async () => (state.admin ? { userId: 'usr_admin', userEmail: '', supabase: {} } : null),
  logAdminActivity: async (_db: unknown, entry: { action: string }) => void state.calls.push(`log ${entry.action}`),
}))
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ allowed: !state.limited, retryAfterSeconds: state.limited ? 30 : 0 }),
  getClientIp: () => '203.0.113.9',
  rateLimitedResponse: () => new Response(JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'Too many tries in a short time. Please wait a minute and try again.' } }), { status: 429, headers: { 'Content-Type': 'application/json' } }),
}))
vi.mock('@/lib/queue', () => ({ askWorker: async () => ({ success: true }), isSyncProcessing: () => true }))
vi.mock('@/lib/r2', () => ({ isR2Configured: () => false, deleteFromR2: async () => 0, generateDownloadUrl: async () => 'https://storage.example.test/signed' }))
vi.mock('@/lib/postmark', () => ({ isPostmarkConfigured: () => false, sendEmail: async () => ({ success: true }) }))
vi.mock('@/lib/stripe', () => ({ isStripeConfigured: () => false, getStripeClient: () => null }))
vi.mock('@/lib/supabase/server', () => {
  const routeDb = { current: null as unknown }
  return {
    __routeDb: routeDb,
    createAdminClient: () => {
      state.adminClients++
      return routeDb.current
    },
    createClient: async () => ({
      auth: { getUser: async () => ({ data: { user: state.user } }) },
      from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: state.profile }) }) }) }),
    }),
  }
})

const post = (url: string, body?: unknown) => new Request(`http://app.test${url}`, { method: 'POST', ...(body !== undefined && { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }) })
const get = (url: string) => new Request(`http://app.test${url}`)
const errorOf = async (response: Response) => ((await response.json()) as { error?: { code?: string; message?: string } }).error

describe('T-225 E1: the admin routes are for a platform admin only', () => {
  let db: FakeDb
  beforeEach(async () => {
    Object.assign(state, { admin: false, user: null, profile: null, limited: false, adminClients: 0, calls: [] })
    db = world()
    const server = (await import('@/lib/supabase/server')) as unknown as { __routeDb: { current: unknown } }
    server.__routeDb.current = db
  })

  it('answers 403 to everyone else, before anything is read or changed', async () => {
    const account = await import('@/app/api/admin/tenants/[tenantId]/account/route')
    const copy = await import('@/app/api/admin/tenants/[tenantId]/data-export/route')
    const close = await import('@/app/api/admin/tenants/[tenantId]/close-account/route')
    const params = { params: { tenantId: A } }
    // a signed-in owner of that very business is still not an admin
    Object.assign(state, { user: { id: 'user-a' }, profile: { tenant_id: A, role: 'owner' } })
    const answers = [
      await account.GET(get(`/api/admin/tenants/${A}/account`), params),
      await copy.POST(post(`/api/admin/tenants/${A}/data-export`), params),
      await close.POST(post(`/api/admin/tenants/${A}/close-account`, { action: 'close', confirmName: NAME, reason: 'asked by email' }), params),
      await close.POST(post(`/api/admin/tenants/${A}/close-account`, { action: 'keep' }), params),
    ]
    for (const answer of answers) {
      expect(answer.status).toBe(403)
      expect((await errorOf(answer))?.code).toBe('FORBIDDEN')
    }
    expect(state.adminClients).toBe(0)
    expect(db.log).toEqual([])
    expect(db.tables.tenants![0]!.closing_at).toBeNull()
    expect(db.tables.data_exports).toHaveLength(0)
  })

  it('lets an admin start a copy (the business is the one emailed), close with a reason and the exact name, and keep; each is logged', async () => {
    state.admin = true
    const account = await import('@/app/api/admin/tenants/[tenantId]/account/route')
    const copy = await import('@/app/api/admin/tenants/[tenantId]/data-export/route')
    const close = await import('@/app/api/admin/tenants/[tenantId]/close-account/route')
    const params = { params: { tenantId: A } }

    const started = await copy.POST(post(`/api/admin/tenants/${A}/data-export`), params)
    expect(started.status).toBe(202)
    expect(db.tables.data_exports![0]).toMatchObject({ tenant_id: A, requested_via: 'admin', requested_by: 'usr_admin' })

    // no reason, or not the exact name: refused
    expect((await close.POST(post('/x', { action: 'close', confirmName: NAME }), params)).status).toBe(400)
    const wrong = await close.POST(post('/x', { action: 'close', confirmName: 'alder & sons  decorating', reason: 'asked by email' }), params)
    expect(wrong.status).toBe(400)
    expect((await errorOf(wrong))?.code).toBe('NAME')
    expect(db.tables.tenants![0]!.closing_at).toBeNull()
    expect((await close.POST(post('/x', { action: 'delete' }), params)).status).toBe(400)

    // (this business's plan row is one a test made: no Stripe subscription to stop)
    Object.assign(db.tables.subscriptions![0]!, { stripe_subscription_id: null })
    const closed = await close.POST(post('/x', { action: 'close', confirmName: NAME, reason: 'asked by email' }), params)
    expect(closed.status).toBe(200)
    expect(db.tables.tenants![0]).toMatchObject({ closed_by: 'admin' })
    expect(db.tables.tenants![0]!.closing_at).not.toBeNull()

    const seen = (await (await account.GET(get('/x'), params)).json()) as { closure: { closing: boolean; closedBy: string }; exports: Array<Record<string, unknown>>; businessName: string }
    expect(seen.closure).toMatchObject({ closing: true, closedBy: 'admin' })
    expect(seen.businessName).toBe(NAME)
    // the admin is shown a copy's state, never where it is
    expect(seen.exports).toHaveLength(1)
    expect(JSON.stringify(seen)).not.toMatch(/r2_key|exports\/|signed/)

    const kept = await close.POST(post('/x', { action: 'keep', reason: 'closed by mistake' }), params)
    expect(kept.status).toBe(200)
    expect(db.tables.tenants![0]!.closing_at).toBeNull()
    expect(state.calls).toEqual(['log data_export', 'log close_account', 'log keep_account'])

    // a business that is not there
    expect((await account.GET(get('/x'), { params: { tenantId: 'tnt_cccccccccccccccccccccccc' } })).status).toBe(404)
    expect((await copy.POST(post('/x'), { params: { tenantId: 'tnt_cccccccccccccccccccccccc' } })).status).toBe(404)
  })
})

describe('T-225 E1: the business’s own routes are the signed-in owner’s only', () => {
  let db: FakeDb
  beforeEach(async () => {
    Object.assign(state, { admin: false, user: null, profile: null, limited: false, adminClients: 0, calls: [] })
    db = world()
    const server = (await import('@/lib/supabase/server')) as unknown as { __routeDb: { current: unknown } }
    server.__routeDb.current = db
  })

  const routes = async () => ({
    copies: await import('@/app/api/tenant/data-export/route'),
    download: await import('@/app/api/tenant/data-export/[exportId]/download/route'),
    close: await import('@/app/api/tenant/close-account/route'),
    keep: await import('@/app/api/tenant/close-account/keep/route'),
  })

  it('answers 401 signed out, 403 for a role that is not the owner’s, 429 when limited: and reads nothing', async () => {
    const r = await routes()
    const every = () => [
      r.copies.GET(get('/api/tenant/data-export')),
      r.copies.POST(post('/api/tenant/data-export')),
      r.download.GET(get('/x'), { params: { exportId: 'exp_ready_0000000000000000000' } }),
      r.close.GET(get('/api/tenant/close-account')),
      r.close.POST(post('/api/tenant/close-account', { confirmName: NAME })),
      r.keep.POST(post('/api/tenant/close-account/keep')),
    ]
    for (const answer of await Promise.all(every())) expect(answer.status).toBe(401)
    Object.assign(state, { user: { id: 'user-x' }, profile: { tenant_id: A, role: 'staff' } })
    for (const answer of await Promise.all(every())) expect(answer.status).toBe(403)
    Object.assign(state, { profile: { tenant_id: null, role: 'owner' } })
    for (const answer of await Promise.all(every())) expect(answer.status).toBe(404)
    Object.assign(state, { profile: { tenant_id: A, role: 'owner' }, limited: true })
    for (const answer of await Promise.all(every())) expect(answer.status).toBe(429)
    expect(state.adminClients).toBe(0)
    expect(db.log).toEqual([])
    expect(mayManageAccount('owner')).toBe(true)
    for (const role of ['staff', 'viewer', '', null, undefined]) expect(mayManageAccount(role)).toBe(false)
  })

  it('acts only for the signed-in account’s own business, whatever the request says', async () => {
    // the routes read the real clock: the fake database's rows must be stamped by it too, or a copy made "at noon"
    // looks lost (30 minutes old) as soon as the test runs after half past twelve
    db.now = Date.now()
    const r = await routes()
    Object.assign(state, { user: { id: 'user-a' }, profile: { tenant_id: A, role: 'owner' } })
    Object.assign(db.tables.subscriptions![0]!, { stripe_subscription_id: null })
    // a body or an address that names another business changes nothing for it
    const started = await r.copies.POST(post(`/api/tenant/data-export?tenantId=${B}`, { tenantId: B }))
    expect(started.status).toBe(202)
    expect(db.tables.data_exports!.map((row) => row.tenant_id)).toEqual([A])
    expect((await r.copies.POST(post('/api/tenant/data-export'))).status).toBe(409)

    const wrong = await r.close.POST(post('/api/tenant/close-account', { confirmName: 'Birch Rival', tenantId: B }))
    expect(wrong.status).toBe(400)
    expect((await errorOf(wrong))?.message).toBe(CLOSE_COPY.wrongName)
    const closed = await r.close.POST(post('/api/tenant/close-account', { confirmName: NAME, tenantId: B }))
    expect(closed.status).toBe(200)
    expect(db.tables.tenants!.map((row) => Boolean(row.closing_at))).toEqual([true, false])

    const seen = (await (await r.close.GET(get('/api/tenant/close-account'))).json()) as { closure: { closing: boolean }; businessName: string; undoDays: number }
    expect(seen).toMatchObject({ closure: { closing: true }, businessName: NAME, undoDays: 14 })

    const kept = await r.keep.POST(post('/api/tenant/close-account/keep'))
    expect(kept.status).toBe(200)
    expect(db.tables.tenants!.every((row) => row.closing_at === null)).toBe(true)
    expect((await r.keep.POST(post('/api/tenant/close-account/keep'))).status).toBe(409)

    // another business's copy cannot be downloaded
    db.tables.data_exports!.push({ id: 'exp_theirs_000000000000000000', tenant_id: B, status: 'ready', r2_key: exportObjectKey(B, 'exp_theirs_000000000000000000'), expires_at: '2099-01-01T00:00:00Z', created_at: '2026-12-02T12:00:00Z' })
    expect((await r.download.GET(get('/x'), { params: { exportId: 'exp_theirs_000000000000000000' } })).status).toBe(404)
  })

  it('a platform admin’s own sign-in cannot close a business from Settings', async () => {
    const r = await routes()
    Object.assign(state, { user: { id: 'user-a' }, profile: { tenant_id: A, role: 'admin' } })
    const answer = await r.close.POST(post('/api/tenant/close-account', { confirmName: NAME }))
    expect(answer.status).toBe(403)
    expect((await errorOf(answer))?.code).toBe('PLATFORM_ADMIN')
    expect(db.tables.tenants![0]!.closing_at).toBeNull()
    // but it may download its own data
    expect((await r.copies.GET(get('/api/tenant/data-export'))).status).toBe(200)
  })
})
