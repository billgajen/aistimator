/**
 * T-221 A1, A3: one business must never reach another's files.
 * The Top 10's items 1 and 5: a logo or PDF id pointing at another business's file, and a request
 * that names another customer's upload.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MAX_REQUEST_ASSETS, checkRequestAssets, isUploadKey } from '@/lib/request-assets'
import { ownAssetKey, ownLogoKey } from '@/lib/tenant-assets'
import { fakeDb, has } from './t221-helpers'

const ROOT = join(__dirname, '..', '..', '..', '..')
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8')

describe('T-221 A1: a stored file is looked up by its business as well as by its id', () => {
  it('ownAssetKey asks for the id, THIS business and the kind: another business\'s file is not found', async () => {
    const { db, calls } = fakeDb((asked) => ({ data: has(asked, 'eq', 'tenant_id', 'tnt_a') ? { r2_key: 'tnt_a/branding/logo-1.png' } : null }))
    expect(await ownLogoKey(db, 'tnt_a', 'ast_1')).toBe('tnt_a/branding/logo-1.png')
    expect(calls[0]!.table).toBe('assets')
    expect(has(calls[0]!, 'eq', 'id', 'ast_1')).toBe(true)
    expect(has(calls[0]!, 'eq', 'tenant_id', 'tnt_a')).toBe(true)
    expect(has(calls[0]!, 'eq', 'type', 'image')).toBe(true)
    // business B pointing its logo at business A's file: asked for as B's, so nothing comes back
    expect(await ownLogoKey(db, 'tnt_b', 'ast_1')).toBeNull()
    expect(await ownAssetKey(db, 'tnt_a', 'ast_9', 'pdf')).not.toBeNull()
    expect(has(calls[2]!, 'eq', 'type', 'pdf')).toBe(true)
  })

  it('no business, no id or an id that is not text reads nothing at all', async () => {
    const { db, calls } = fakeDb(() => ({ data: { r2_key: 'x' } }))
    expect(await ownAssetKey(db, null, 'ast_1', 'image')).toBeNull()
    expect(await ownAssetKey(db, 'tnt_a', '', 'image')).toBeNull()
    expect(await ownAssetKey(db, 'tnt_a', { id: 'ast_1' }, 'image')).toBeNull()
    expect(calls).toHaveLength(0)
  })

  it('every route the review named reads a logo or a PDF through it, and none by id alone', () => {
    const files = [
      'apps/web/src/app/api/tenant/branding/route.ts',
      'apps/web/src/app/api/public/widget/config/route.ts',
      'apps/web/src/app/api/public/quotes/[quoteId]/route.ts',
      'apps/web/src/lib/quote-pdf.ts',
      'apps/web/src/app/api/public/quotes/[quoteId]/pdf/route.ts',
      'apps/web/src/app/api/quotes/[quoteId]/pdf/route.ts',
    ]
    for (const file of files) {
      const text = read(file)
      expect(text, file).toMatch(/ownLogoKey\(|ownAssetKey\(/)
      expect(text, file).not.toMatch(/\.eq\('id', (?:branding|brandingJson)\.logoAssetId\)/)
      // a PDF's id is never the only thing asked for
      for (const m of text.matchAll(/\.eq\('id', quote\.pdf_asset_id\)([\s\S]{0,120})/g)) expect(m[1], file).toContain(".eq('tenant_id'")
    }
    // the public quote page lists only its own business's files
    expect(read('apps/web/src/app/api/public/quotes/[quoteId]/route.ts')).toMatch(/\.eq\('tenant_id', quote\.tenant_id\)\s*\.in\('id', assetIds\)/)
    // the worker's fallback read and its re-link are held to the quote's business and to unlinked files
    const worker = read('apps/worker/src/quote-processor.ts')
    expect(worker).toMatch(/\.eq\('tenant_id', quote\.tenant_id\)\s*\.is\('quote_request_id', null\)\s*\.in\('id', quoteReq\.asset_ids\)/)
    expect(worker).not.toMatch(/\.update\(\{ quote_request_id: quote\.quote_request_id \}\)\s*\.in\('id'/)
  })

  it('saving a logo: the id must be one of this business\'s own images', () => {
    const text = read('apps/web/src/app/api/tenant/branding/route.ts')
    const put = text.slice(text.indexOf('export async function PUT'))
    expect(put).toMatch(/branding\.logoAssetId !== undefined && branding\.logoAssetId !== null[\s\S]{0,200}ownLogoKey\(supabase, profile\.tenant_id, branding\.logoAssetId\)/)
    expect(put.indexOf('ownLogoKey(')).toBeLessThan(put.indexOf('updates.branding_json ='))
  })
})

describe('T-221 A3: the files of a request', () => {
  const rows = (ids: string[], key = (id: string) => `tnt_a/170000000-${id}.jpg`) => ids.map((id) => ({ id, r2_key: key(id) }))

  it('asks for this business\'s own, unlinked photos and documents; all found means all good', async () => {
    const { db, calls } = fakeDb(() => ({ data: rows(['ast_1', 'ast_2']) }))
    expect(await checkRequestAssets(db, 'tnt_a', ['ast_1', 'ast_2', 'ast_1'])).toEqual({ ok: true, ids: ['ast_1', 'ast_2'] })
    const asked = calls[0]!
    expect(has(asked, 'eq', 'tenant_id', 'tnt_a')).toBe(true)
    expect(has(asked, 'is', 'quote_request_id', null)).toBe(true)
    expect(has(asked, 'in', 'type', ['image', 'document'])).toBe(true)
    expect(has(asked, 'in', 'id', ['ast_1', 'ast_2'])).toBe(true)
  })

  it('a file another request holds, or another business\'s, is simply not among the rows: refused', async () => {
    const { db } = fakeDb(() => ({ data: rows(['ast_1']) }))
    expect(await checkRequestAssets(db, 'tnt_a', ['ast_1', 'ast_taken'])).toEqual({ ok: false, why: 'invalid' })
  })

  it('a database error refuses the request (it used to go ahead unchecked)', async () => {
    const { db } = fakeDb(() => ({ data: null, error: { code: '57014' } }))
    expect(await checkRequestAssets(db, 'tnt_a', ['ast_1'])).toEqual({ ok: false, why: 'unavailable', code: '57014' })
    const intake = read('apps/web/src/lib/quote-intake.ts')
    expect(intake).toContain("code: 'ASSETS_UNAVAILABLE'")
    expect(intake).not.toContain("console.error('Failed to validate assets:', assetsError)")
  })

  it('a logo, a PDF or the assistant\'s own reading is never a request\'s file; ids that are not text, or too many, are refused before any read', async () => {
    expect(isUploadKey('tnt_a', 'tnt_a/170000-photo.jpg')).toBe(true)
    expect(isUploadKey('tnt_a', 'tnt_a/dashboard/170000-photo.jpg')).toBe(true)
    expect(isUploadKey('tnt_a', 'whatsapp/tnt_a/conv/1_2')).toBe(true)
    for (const key of ['tnt_a/branding/logo-1.png', 'tnt_a/pdfs/qte_1-1.pdf', 'tnt_a/assistant/1-terms.pdf', '', null]) expect(isUploadKey('tnt_a', key), String(key)).toBe(false)
    const logo = fakeDb(() => ({ data: rows(['ast_logo'], () => 'tnt_a/branding/logo-1.png') }))
    expect(await checkRequestAssets(logo.db, 'tnt_a', ['ast_logo'])).toEqual({ ok: false, why: 'invalid' })
    const none = fakeDb(() => ({ data: [] }))
    expect(await checkRequestAssets(none.db, 'tnt_a', undefined)).toEqual({ ok: true, ids: [] })
    expect(await checkRequestAssets(none.db, 'tnt_a', [])).toEqual({ ok: true, ids: [] })
    expect(await checkRequestAssets(none.db, 'tnt_a', 'ast_1')).toEqual({ ok: false, why: 'invalid' })
    expect(await checkRequestAssets(none.db, 'tnt_a', ['ast_1', 7])).toEqual({ ok: false, why: 'invalid' })
    expect(await checkRequestAssets(none.db, 'tnt_a', Array.from({ length: MAX_REQUEST_ASSETS + 1 }, (_, i) => `ast_${i}`))).toEqual({ ok: false, why: 'invalid' })
    expect(none.calls).toHaveLength(0)
  })

  it('the linking update is held to the business and to unlinked rows, in both places that link', () => {
    expect(read('apps/web/src/lib/quote-intake.ts')).toMatch(/\.update\(\{ quote_request_id: quoteRequest\.id \}\)\s*\.eq\('tenant_id', tenantId\)\s*\.is\('quote_request_id', null\)\s*\.in\('id', assetIds\)/)
    expect(read('apps/web/src/lib/messaging/intake-engine.ts')).toMatch(/\.update\(\{ quote_request_id: quoteRequest\.id \}\)\s*\.eq\('tenant_id', tenantId\)\s*\.is\('quote_request_id', null\)/)
  })
})

describe('T-221 A2: a quote\'s system columns are written by the server\'s own client', () => {
  it('each portal route that sets a status, a link or an approval writes it through createAdminClient()', () => {
    const files = [
      'apps/web/src/app/api/app/quotes/[quoteId]/answers/route.ts',
      'apps/web/src/app/api/quotes/[quoteId]/feedback/[feedbackId]/answered/route.ts',
      'apps/web/src/app/api/quotes/[quoteId]/link/route.ts',
      'apps/web/src/app/api/quotes/[quoteId]/resend/route.ts',
      'apps/web/src/app/api/quotes/[quoteId]/route.ts',
      'apps/web/src/app/api/sms/send-quote/route.ts',
      'apps/web/src/lib/quote-approval.ts',
    ]
    for (const file of files) {
      const text = read(file)
      // every UPDATE of `quotes` that names a guarded column is made by the admin client, and still names the business
      for (const m of text.matchAll(/(\S+)\s*\.from\('quotes'\)\s*\.update\(([\s\S]{0,400}?)\)\s*\.eq\('id'[\s\S]{0,80}?\.eq\('tenant_id'/g)) {
        if (/status|quote_token_hash|updatePayload|approved_at/.test(m[2]!)) expect(m[1], file).toBe('createAdminClient()')
      }
      expect(text, file).toContain("createAdminClient()\n")
    }
  })

  it('migration 60 guards the columns and takes direct writes of the calendar away', () => {
    const sql = read('supabase/migrations/00000000000060_t221_server_only_writes.sql')
    for (const column of ['tenant_id', 'status', 'quote_token_hash', 'pdf_asset_id', 'is_test', 'accepted_at', 'acceptance_json', 'approved_by', 'link_token_hashes']) expect(sql, column).toContain(`NEW.${column} IS DISTINCT FROM OLD.${column}`)
    expect(sql).toContain("coalesce(auth.jwt() ->> 'role', 'service_role') <> 'service_role'")
    expect(sql).toMatch(/REVOKE INSERT, DELETE[^;]* ON quotes FROM authenticated/)
    expect(sql).toMatch(/REVOKE ALL ON bookings FROM authenticated;\s*GRANT SELECT ON bookings TO authenticated/)
    expect(sql).toContain("column_name NOT IN ('feed_secret_hash')")
    const first = read('supabase/migrations/00000000000059_t221_security.sql')
    expect(first).toContain('ALTER FUNCTION get_current_tenant_id() SET search_path = public')
    expect(first).toContain('REVOKE ALL ON FUNCTION tenant_slug_taken(TEXT, TEXT) FROM PUBLIC, anon, authenticated')
    expect(first).toContain('NEW.slug_changed_at IS DISTINCT FROM OLD.slug_changed_at')
  })
})
