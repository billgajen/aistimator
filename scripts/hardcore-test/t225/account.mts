// T-225, the "account" section of verify-t225 (E1): "Download my data" and closing an account,
// against the real servers (the built web app, the local worker, the local database). No model is
// asked, no email is sent (the built app has no stand-in for the email service: the emails' words
// are unit-tested), and Stripe is never called: every business here has no Stripe plan, so closing
// tells Stripe nothing (what closing asks of Stripe is unit-tested only).
//
// What it proves
//   A  a copy of a business's data: signed out it is refused; one at a time; the worker makes it
//      and the page's answer turns "ready"; the download address gives a zip of the twelve files,
//      with this business's quotes and nothing of another business and no secret; another business
//      cannot download it; the Settings page shows it and makes a new one; past its date the daily
//      job deletes the file and the download says "expired"
//   B  closing: the name must be typed exactly; what closing switches off (the form, the quote link,
//      the assistant) and what still works (an estimate already sent); the notice on every
//      dashboard page; "Keep my account" puts everything back; closing through the Settings form
//   C  an account closed but not past its date is not deleted, and the database itself refuses
//   D  past its date the daily job deletes the business, its rows, its sign-in and its stored files,
//      and keeps a record that names nobody; "Keep" once the deletion has started is "too late"
//   E  the platform admin's routes: refused to a business; for an admin a copy, a close and a keep,
//      each written to the admin's log; the admin's own business and the demo cannot be closed
//
// NOTE the local storage settings point at the real bucket, as photo uploads in every check do: the
// zips and the photo written here are under this run's own businesses' folders, and every one of
// them is deleted again before the section ends (the expiry pass and the deletion are what delete them).
import { readFileSync } from 'node:fs'
import { inflateRawSync } from 'node:zlib'
import path from 'node:path'
import type { Harness, Row } from '../t201/harness.mts'
import { ROOT, http } from '../lib.mjs'
import { EXPORT_FILES } from '../../../apps/worker/src/data-export-tables'
import { signS3Request } from '../../../apps/worker/src/data-export-store'
import { FORM_ANSWERS, browserCookies, createService, formService, get, request, sleep, type Biz } from './kit.mts'

const CRON = { authorization: 'Bearer local-cron-t153' }
const WORKER = 'http://localhost:8787'
const DAY = 86_400_000

/** The storage settings the web app runs on (read by name; no value is printed) */
function storageSettings(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of readFileSync(path.join(ROOT, 'apps/web/.env.local'), 'utf8').split('\n')) {
    const m = /^(R2_[A-Z_]+)=(.*)$/.exec(line)
    if (m) out[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
  }
  return out
}

/** Is there an object at this key in storage? (a signed HEAD over the S3 API: the status only) */
async function stored(key: string): Promise<number> {
  const s = storageSettings()
  if (!s.R2_ACCOUNT_ID || !s.R2_ACCESS_KEY_ID || !s.R2_SECRET_ACCESS_KEY || !s.R2_BUCKET_NAME) return -1
  const host = `${s.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`
  const where = `/${s.R2_BUCKET_NAME}/${key}`
  const headers = await signS3Request({ method: 'HEAD', host, path: where, region: 'auto', accessKeyId: s.R2_ACCESS_KEY_ID, secretAccessKey: s.R2_SECRET_ACCESS_KEY, now: new Date(), payloadHash: 'UNSIGNED-PAYLOAD' })
  const encoded = where.split('/').map((part) => encodeURIComponent(part)).join('/')
  return (await fetch(`https://${host}${encoded}`, { method: 'HEAD', headers })).status
}

/** The files of a zip, by name (stored or deflated), read from its central directory */
function unzip(zip: Buffer): Map<string, Buffer> {
  const files = new Map<string, Buffer>()
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (end < 0) return files
  const count = zip.readUInt16LE(end + 10)
  let at = zip.readUInt32LE(end + 16)
  for (let i = 0; i < count && zip.readUInt32LE(at) === 0x02014b50; i++) {
    const method = zip.readUInt16LE(at + 10)
    const size = zip.readUInt32LE(at + 20)
    const nameLength = zip.readUInt16LE(at + 28)
    const extraLength = zip.readUInt16LE(at + 30)
    const commentLength = zip.readUInt16LE(at + 32)
    const local = zip.readUInt32LE(at + 42)
    const name = zip.subarray(at + 46, at + 46 + nameLength).toString('utf8')
    const from = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
    const data = zip.subarray(from, from + size)
    files.set(name, method === 8 ? inflateRawSync(data) : Buffer.from(data))
    at += 46 + nameLength + extraLength + commentLength
  }
  return files
}

type ExportView = { id?: string; status?: string; canDownload?: boolean; by?: string }

export async function run(h: Harness): Promise<void> {
  const { check, section, rows, app, cfg } = h
  const admin = { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` }
  const count = async (table: string, query: string) => (await rows(table, `${query}&select=*`)).length

  const a = await h.business('t225acct')
  const b = await h.business('t225acct-other')
  const c = await h.business('t225acct-admin')
  const aSite = await h.siteKey(a)
  const service = await createService(a, formService())
  if (!service.live) throw new Error(`the fixture service is not live: ${JSON.stringify(service.made.json).slice(0, 300)}`)
  const q1 = await request(aSite, service.id, 'Petra Paperwork', FORM_ANSWERS())
  const q2 = await request(aSite, service.id, 'Otto Overview', FORM_ANSWERS('Paint the garage walls.', 60))
  const aTenant = (await rows('tenants', `id=eq.${a.tenantId}&select=name,slug`))[0] ?? {}
  const aName = String(aTenant.name ?? '')
  // the assistant is on, so closing has her to switch off (and keeping has her to put back)
  await h.sb.insert('assistant_settings', { tenant_id: a.tenantId, enabled: true })
  // a photo the business's customer uploaded: its file is in storage under the business's folder
  const init = await http('POST', `${app}/api/public/uploads/init`, { body: { tenantKey: aSite, files: [{ fileName: 'front.jpg', contentType: 'image/jpeg', sizeBytes: 64 }] } })
  const upload = (init.json as { uploads?: Array<{ assetId: string; uploadUrl: string }> } | null)?.uploads?.[0]
  const putPhoto = upload ? await http('PUT', upload.uploadUrl, { headers: { 'Content-Type': 'image/jpeg' }, body: new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 7)])) }) : null
  const photoKey = upload ? String((await rows('assets', `id=eq.${upload.assetId}&select=r2_key`))[0]?.r2_key ?? '') : ''
  check('the fixture: a business with a live service, two priced quotes, the assistant on and a customer\'s photo in storage', !!q1.id && !!q2.id && putPhoto?.ok === true && photoKey.startsWith(`${a.tenantId}/`) && (await stored(photoKey)) === 200, { q1: q1.sent.status, q2: q2.sent.status, init: init.status, put: putPhoto?.status, photoKey })

  // =========================================================================
  section('E1 (A). "Download my data": the worker makes a zip of the business\'s own data')
  // =========================================================================
  const signedOut = await http('GET', `${app}/api/tenant/data-export`)
  check('signed out, the list of copies is refused (401)', signedOut.status === 401, signedOut.status)

  // one copy at a time: a copy still being made (put there by hand, so that the worker cannot finish it first)
  const held = await h.sb.insert('data_exports', { tenant_id: a.tenantId, requested_by: a.userId, requested_via: 'owner' })
  const busy = await http('POST', `${app}/api/tenant/data-export`, { headers: a.cookie })
  check('while a copy is being made, asking for another is refused (409 IN_PROGRESS)', busy.status === 409 && (busy.json as { error?: { code?: string } } | null)?.error?.code === 'IN_PROGRESS', [busy.status, busy.json])
  // (marked as never started, so it does not count against the day's three)
  h.expectOk('the held copy put aside', await h.patch('data_exports', `id=eq.${String(held.id)}`, { status: 'failed', error_code: 'not_started', finished_at: new Date().toISOString() }))
  const started = await http('POST', `${app}/api/tenant/data-export`, { headers: a.cookie })
  const startedView = (started.json as { export?: ExportView } | null)?.export
  check('a press of "Download my data" starts a copy (202, "queued", not yet downloadable)', started.status === 202 && startedView?.status === 'queued' && startedView.canDownload === false, [started.status, started.json])
  check('…and the answer never says where the file is kept', started.ok && !/r2_key|exports\//.test(started.text), started.text)
  const exportId = String(startedView?.id ?? '')

  let views: ExportView[] = []
  for (let i = 0; i < 60; i++) {
    views = ((await http('GET', `${app}/api/tenant/data-export`, { headers: a.cookie })).json as { exports?: ExportView[] } | null)?.exports ?? []
    if (views[0]?.status !== 'queued' && views[0]?.status !== 'working') break
    await sleep(1000)
  }
  check('the worker makes it: the page\'s answer turns "ready", and it can be downloaded', views[0]?.id === exportId && views[0]?.status === 'ready' && views[0]?.canDownload === true, views[0])
  const exportRow = (await rows('data_exports', `id=eq.${exportId}&select=*`))[0] ?? {}
  const keptDays = (Date.parse(String(exportRow.expires_at)) - Date.parse(String(exportRow.finished_at))) / DAY
  const zipKey = String(exportRow.r2_key ?? '')
  check('…the file is kept in the business\'s own folder, for 7 days from when it was made', zipKey === `${a.tenantId}/exports/${exportId}.zip` && Math.abs(keptDays - 7) < 0.001, { r2_key: zipKey, keptDays })
  const again = await http('POST', `${WORKER}/data-export/job`, { body: { exportId, tenantId: a.tenantId, mode: 'wait' } })
  check('the same job handed to the worker again is not made twice ("skipped")', again.ok && (again.json as { outcome?: string } | null)?.outcome === 'skipped', again.json ?? again.text)

  const download = await http('GET', `${app}/api/tenant/data-export/${exportId}/download`, { headers: a.cookie })
  const address = download.json as { url?: string; expiresInSeconds?: number } | null
  check('the download is an address that works for five minutes', download.ok && typeof address?.url === 'string' && address.expiresInSeconds === 300, download.json)
  const zip = address?.url ? Buffer.from(await (await fetch(address.url)).arrayBuffer()) : Buffer.alloc(0)
  const files = unzip(zip)
  const names = [...files.keys()]
  check('…it gives a zip file', zip.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])), zip.subarray(0, 16).toString('hex'))
  check(`…holding the ${EXPORT_FILES.length} files the page and the README list, and no other`, names.length === EXPORT_FILES.length && EXPORT_FILES.every((file) => names.includes(file.name)), names)
  const quotesJson = files.get('quotes.json')?.toString('utf8') ?? ''
  check('…quotes.json has the business\'s two quotes', quotesJson.includes(q1.id) && quotesJson.includes(q2.id), quotesJson.slice(0, 300))
  const everything = [...files.values()].map((file) => file.toString('utf8')).join('\n')
  check('…nothing in it belongs to another business', !everything.includes(b.tenantId) && !everything.includes(c.tenantId), { other: everything.includes(b.tenantId), admin: everything.includes(c.tenantId) })
  check('…and no secret: no link\'s token hash, no customer\'s token', !/token_hash|quote_token/.test(everything) && !everything.includes(q1.token) && !everything.includes(q2.token), everything.match(/.{0,40}token.{0,40}/)?.[0])
  const otherDownload = await http('GET', `${app}/api/tenant/data-export/${exportId}/download`, { headers: b.cookie })
  check('another business asking for this copy is told it is not there (404)', otherDownload.status === 404, otherDownload.json)

  // the Settings page, in a browser
  const { browserDeps } = await import('../browser.mjs')
  const browser = await browserDeps().chromium.launch()
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
    await context.addCookies(browserCookies(a))
    const page = await context.newPage()
    await page.goto(`${app}/app/settings`, { waitUntil: 'networkidle' })
    const readyShown = await page.locator('[data-testid="data-export-latest"][data-status="ready"]').isVisible({ timeout: 10_000 }).catch(() => false)
    check('Settings shows "Your data", with the copy ready and a download button', (await page.locator('[data-testid="your-data"]').isVisible()) && readyShown && (await page.locator('[data-testid="data-export-download"]').isVisible()), await page.locator('[data-testid="your-data"]').innerText().catch(() => 'no "Your data" section'))
    await page.locator('[data-testid="data-export-start"]').click()
    let pageNew = false
    for (let i = 0; i < 60 && !pageNew; i++) {
      await sleep(1000)
      const latest = ((await rows('data_exports', `tenant_id=eq.${a.tenantId}&order=created_at.desc&limit=1&select=id,status`))[0] ?? {}) as Row
      pageNew = latest.id !== exportId && latest.status === 'ready' && (await page.locator('[data-testid="data-export-latest"][data-status="ready"]').isVisible())
    }
    check('…pressing "Download my data" there makes a new copy, and the page turns to "ready" by itself', pageNew, await page.locator('[data-testid="your-data"]').innerText().catch(() => ''))
    await context.close()
  } finally {
    await browser.close()
  }

  // past its date
  h.expectOk('date the first copy past its seven days', await h.patch('data_exports', `id=eq.${exportId}`, { expires_at: new Date(Date.now() - 60_000).toISOString() }))
  const expiry = await http('GET', `${app}/api/cron/closures`, { headers: CRON })
  const expiredPass = (expiry.json as { passes?: { exports?: { ok?: boolean; result?: { expired?: number } } } } | null)?.passes?.exports
  const expiredRow = (await rows('data_exports', `id=eq.${exportId}&select=status,r2_key`))[0] ?? {}
  check('the daily job deletes a copy past its date: its row says "expired" and holds no file', expiry.ok && expiredPass?.ok === true && Number(expiredPass.result?.expired) >= 1 && expiredRow.status === 'expired' && expiredRow.r2_key === null, { job: expiry.json, row: expiredRow })
  check('…the zip is gone from storage', (await stored(zipKey)) === 404, zipKey)
  const late = await http('GET', `${app}/api/tenant/data-export/${exportId}/download`, { headers: a.cookie })
  check('…and asking to download it says it has expired (410)', late.status === 410 && (late.json as { error?: { code?: string } } | null)?.error?.code === 'EXPIRED', late.json)

  // =========================================================================
  section('E1 (B). Closing an account, and keeping it')
  // =========================================================================
  const config = (fresh = true) => http('GET', `${app}/api/public/widget/config?tenantKey=${aSite}${fresh ? '&fresh=1' : ''}`)
  const quoteLink = `/q/${q1.id}?token=${encodeURIComponent(q1.token)}`
  const before = { config: (await config()).status, link: (await get(`/quote/${String(aTenant.slug)}`)).status }
  check('open: the form\'s settings and the business\'s quote link answer (200)', before.config === 200 && before.link === 200, before)

  const wrong = await http('POST', `${app}/api/tenant/close-account`, { headers: a.cookie, body: { confirmName: aName.toUpperCase() } })
  const stillOpen = (await rows('tenants', `id=eq.${a.tenantId}&select=closing_at`))[0]?.closing_at
  check('the name typed in other letters is refused (400 NAME), and nothing is closed', wrong.status === 400 && (wrong.json as { error?: { code?: string } } | null)?.error?.code === 'NAME' && stillOpen === null, [wrong.json, stillOpen])

  const closed = await http('POST', `${app}/api/tenant/close-account`, { headers: a.cookie, body: { confirmName: aName } })
  const closure = (closed.json as { closure?: { closing?: boolean; deleteAfter?: string }; plan?: string } | null) ?? {}
  const marks = (await rows('tenants', `id=eq.${a.tenantId}&select=closing_at,delete_after,closed_by,closing_state`))[0] ?? {}
  const graceDays = (Date.parse(String(marks.delete_after)) - Date.parse(String(marks.closing_at))) / DAY
  check('the name typed exactly closes it: it is deleted after 14 days, and with no plan Stripe is not asked', closed.ok && closure.closure?.closing === true && closure.plan === 'no_plan' && graceDays === 14 && marks.closed_by === 'owner', { answer: closed.json, graceDays })
  const siteRow = (await rows('tenant_sites', `tenant_key=eq.${aSite}&select=id,is_active`))[0] ?? {}
  const assistantOn = (await rows('assistant_settings', `tenant_id=eq.${a.tenantId}&select=enabled`))[0]?.enabled
  const state = (marks.closing_state ?? {}) as { sites?: string[]; assistant?: boolean }
  check('…the form and the assistant are switched off, and what was on is remembered', siteRow.is_active === false && assistantOn === false && state.assistant === true && (state.sites ?? []).includes(String(siteRow.id)), { site: siteRow, assistantOn, state })

  const quotesBefore = await count('quotes', `tenant_id=eq.${a.tenantId}`)
  const shut = { config: await config(), submit: await http('POST', `${app}/api/public/quotes`, { body: { tenantKey: aSite, serviceId: service.id, customer: { name: 'Nina Nolonger', email: 'nina.nolonger@example.com', phone: '(555) 225-0101' }, job: { postcodeOrZip: '63021', answers: FORM_ANSWERS() }, source: { type: 'widget' } } }), link: await get(`/quote/${String(aTenant.slug)}`), sent: await get(quoteLink) }
  check('while it is closing the form is refused (403 TENANT_INACTIVE)', shut.config.status === 403 && (shut.config.json as { error?: { code?: string } } | null)?.error?.code === 'TENANT_INACTIVE', shut.config.json)
  check('…a request sent to it is refused, and no quote is made', shut.submit.status === 403 && (await count('quotes', `tenant_id=eq.${a.tenantId}`)) === quotesBefore, [shut.submit.status, shut.submit.json])
  check('…the business\'s quote link is "not found"', shut.link.status === 404, shut.link.status)
  check('…but an estimate it already sent still opens for its customer', shut.sent.status === 200, shut.sent.status)
  const twice = await http('POST', `${app}/api/tenant/close-account`, { headers: a.cookie, body: { confirmName: aName } })
  check('closing it again is refused (409 ALREADY)', twice.status === 409, twice.json)

  {
    const browser = await browserDeps().chromium.launch()
    try {
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
      await context.addCookies(browserCookies(a))
      const page = await context.newPage()
      await page.goto(`${app}/app/settings`, { waitUntil: 'networkidle' })
      check('Settings shows the account as closing, with "Keep my account"', (await page.locator('[data-testid="your-account"][data-closing="true"]').isVisible({ timeout: 10_000 }).catch(() => false)) && (await page.locator('[data-testid="keep-account"]').isVisible()), await page.locator('[data-testid="your-account"]').innerText().catch(() => 'no section'))
      await page.goto(`${app}/app`, { waitUntil: 'networkidle' })
      const notice = page.locator('[data-testid="closing-notice"]')
      check('every dashboard page carries the notice: Home shows the deletion date and a "Keep" button', (await notice.isVisible({ timeout: 10_000 }).catch(() => false)) && (await page.locator('[data-testid="closing-notice-keep"]').isVisible()), await notice.innerText().catch(() => 'no notice'))
      await page.locator('[data-testid="closing-notice-keep"]').click()
      await notice.waitFor({ state: 'hidden', timeout: 10_000 }).catch(() => undefined)
      const kept = (await rows('tenants', `id=eq.${a.tenantId}&select=closing_at,delete_after,closed_by,closing_state,purge_started_at`))[0] ?? {}
      check('pressing "Keep my account" there clears every mark and the notice goes', Object.values(kept).every((value) => value === null) && !(await notice.isVisible()), kept)
      const back = { site: (await rows('tenant_sites', `id=eq.${String(siteRow.id)}&select=is_active`))[0]?.is_active, assistant: (await rows('assistant_settings', `tenant_id=eq.${a.tenantId}&select=enabled`))[0]?.enabled, config: (await config()).status }
      check('…the form and the assistant are back on, and the form answers again (200)', back.site === true && back.assistant === true && back.config === 200, back)
      const keepAgain = await http('POST', `${app}/api/tenant/close-account/keep`, { headers: a.cookie })
      check('keeping an account that is not closing is refused (409 NOT_CLOSING)', keepAgain.status === 409 && (keepAgain.json as { error?: { code?: string } } | null)?.error?.code === 'NOT_CLOSING', keepAgain.json)

      // closing through the Settings form
      await page.goto(`${app}/app/settings`, { waitUntil: 'networkidle' })
      await page.locator('[data-testid="close-account-start"]').click()
      const confirm = page.locator('[data-testid="close-account-confirm"]')
      const disabledEmpty = await confirm.isDisabled()
      await page.locator('#close-account-typed').fill(aName.toLowerCase())
      const disabledWrong = await confirm.isDisabled()
      await page.locator('#close-account-typed').fill(aName)
      const enabledRight = await confirm.isEnabled()
      check('the Settings form: "Close my account" stays disabled until the name is typed exactly', disabledEmpty && disabledWrong && enabledRight, { disabledEmpty, disabledWrong, enabledRight })
      const answered = page.waitForResponse((res) => res.url().endsWith('/api/tenant/close-account') && res.request().method() === 'POST', { timeout: 15_000 }).catch(() => null)
      await confirm.click()
      const response = await answered
      const posted = response ? `${response.status()} ${(await response.text().catch(() => '')).slice(0, 200)}` : 'no request was sent'
      const closingShown = await page.locator('[data-testid="your-account"][data-closing="true"]').isVisible({ timeout: 10_000 }).catch(() => false)
      const reclosed = (await rows('tenants', `id=eq.${a.tenantId}&select=closing_at`))[0]?.closing_at
      check('…pressing it closes the account, and the page says so', closingShown && typeof reclosed === 'string', { closingShown, reclosed, posted, message: await page.locator('[data-testid="close-account-message"]').innerText().catch(() => '') })
      await context.close()
    } finally {
      await browser.close()
    }
  }

  // =========================================================================
  section('E1 (C). Closed but not past its date: nothing is deleted, and the database refuses')
  // =========================================================================
  const notDue = await http('GET', `${app}/api/cron/closures`, { headers: CRON })
  const aStill = (await rows('tenants', `id=eq.${a.tenantId}&select=id,purge_started_at`))[0]
  check('the daily job runs and leaves the closing account alone: it is still there, its deletion not begun', notDue.ok && !!aStill && aStill.purge_started_at === null, { job: notDue.json, tenant: aStill })
  const claim = await http('POST', `${cfg.supabaseUrl}/rest/v1/rpc/account_purge_claim`, { headers: admin, body: { p_tenant_id: a.tenantId, p_notify_email: null } })
  check('the database refuses to start deleting it ("not_due")', claim.ok && JSON.stringify(claim.json) === JSON.stringify([{ claimed: false, reason: 'not_due' }]), claim.json ?? claim.text)
  const step = await http('POST', `${cfg.supabaseUrl}/rest/v1/rpc/account_purge_step`, { headers: admin, body: { p_tenant_id: b.tenantId, p_batch: 10 } })
  check('…and refuses a deletion step for an open account (42501), deleting nothing', !step.ok && (step.json as { code?: string } | null)?.code === '42501' && (await rows('tenants', `id=eq.${b.tenantId}&select=id`)).length === 1, step.json ?? step.text)
  const session = await h.sb.signIn(b.email, b.password)
  const asBusiness = { apikey: cfg.anonKey, Authorization: `Bearer ${String(session.access_token)}` }
  const selfClose = await http('PATCH', `${cfg.supabaseUrl}/rest/v1/tenants?id=eq.${b.tenantId}`, { headers: { ...asBusiness, Prefer: 'return=representation' }, body: { closing_at: new Date().toISOString(), delete_after: new Date(Date.now() - 60_000).toISOString() } })
  const selfRpc = await http('POST', `${cfg.supabaseUrl}/rest/v1/rpc/account_closure_begin`, { headers: asBusiness, body: { p_tenant_id: b.tenantId, p_closed_by: 'owner', p_days: 1 } })
  const bMarks = (await rows('tenants', `id=eq.${b.tenantId}&select=closing_at`))[0]?.closing_at
  check('a business signed in cannot date its own account through the database API, nor call the closing function', (!selfClose.ok || (Array.isArray(selfClose.json) && selfClose.json.length === 0)) && !selfRpc.ok && bMarks === null, { patch: [selfClose.status, selfClose.json], rpc: [selfRpc.status, selfRpc.json], closing_at: bMarks })

  // =========================================================================
  section('E1 (E). The platform admin\'s routes')
  // =========================================================================
  const adminRoutes = (who: Biz) => Promise.all([
    http('GET', `${app}/api/admin/tenants/${b.tenantId}/account`, { headers: who.cookie }),
    http('POST', `${app}/api/admin/tenants/${b.tenantId}/data-export`, { headers: who.cookie }),
    http('POST', `${app}/api/admin/tenants/${b.tenantId}/close-account`, { headers: who.cookie, body: { action: 'close', confirmName: b.name, reason: 'check' } }),
  ])
  const asOwner = await adminRoutes(c)
  check('a business that is not an admin is refused all three admin routes (403)', asOwner.every((res) => res.status === 403), asOwner.map((res) => res.status))
  h.expectOk('make the third business\'s sign-in a platform admin', await h.patch('user_profiles', `id=eq.${c.userId}`, { role: 'admin' }))
  try {
    const view = await http('GET', `${app}/api/admin/tenants/${b.tenantId}/account`, { headers: c.cookie })
    check('an admin reads where a business\'s account stands', view.ok, view.json)
    const adminExport = await http('POST', `${app}/api/admin/tenants/${b.tenantId}/data-export`, { headers: c.cookie })
    const adminExportId = String((adminExport.json as { export?: ExportView } | null)?.export?.id ?? '')
    const adminRow = (await rows('data_exports', `id=eq.${adminExportId}&select=requested_via`))[0] ?? {}
    check('…starts a copy of its data for it (202), marked as asked by an admin', adminExport.status === 202 && adminRow.requested_via === 'admin', adminExport.json)
    const noReason = await http('POST', `${app}/api/admin/tenants/${b.tenantId}/close-account`, { headers: c.cookie, body: { action: 'close', confirmName: b.name } })
    check('…closing a business needs a reason (400)', noReason.status === 400, noReason.json)
    const adminClose = await http('POST', `${app}/api/admin/tenants/${b.tenantId}/close-account`, { headers: c.cookie, body: { action: 'close', confirmName: b.name, reason: 'Asked by the business by email (check)' } })
    const bClosed = (await rows('tenants', `id=eq.${b.tenantId}&select=closing_at,closed_by`))[0] ?? {}
    check('…closes it with the name and a reason, marked as closed by an admin', adminClose.ok && typeof bClosed.closing_at === 'string' && bClosed.closed_by === 'admin', [adminClose.json, bClosed])
    const adminKeep = await http('POST', `${app}/api/admin/tenants/${b.tenantId}/close-account`, { headers: c.cookie, body: { action: 'keep' } })
    check('…and keeps it again', adminKeep.ok && (await rows('tenants', `id=eq.${b.tenantId}&select=closing_at`))[0]?.closing_at === null, adminKeep.json)
    const logged = (await rows('admin_activity_logs', `admin_user_id=eq.${c.userId}&resource_id=eq.${b.tenantId}&select=action`)).map((row) => String(row.action)).sort()
    check('each of the three is written to the admin\'s log', JSON.stringify(logged) === JSON.stringify(['close_account', 'data_export', 'keep_account']), logged)
    const own = await http('POST', `${app}/api/admin/tenants/${c.tenantId}/close-account`, { headers: c.cookie, body: { action: 'close', confirmName: c.name, reason: 'check' } })
    check('the admin\'s own business cannot be closed (403)', own.status === 403 && (await rows('tenants', `id=eq.${c.tenantId}&select=closing_at`))[0]?.closing_at === null, own.json)
    const demo = (await rows('tenants', 'is_demo=eq.true&select=id,name&limit=1'))[0]
    if (demo) {
      const demoClose = await http('POST', `${app}/api/admin/tenants/${String(demo.id)}/close-account`, { headers: c.cookie, body: { action: 'close', confirmName: String(demo.name), reason: 'check' } })
      check('…nor the public demo business (403 DEMO)', demoClose.status === 403 && (demoClose.json as { error?: { code?: string } } | null)?.error?.code === 'DEMO' && (await rows('tenants', `id=eq.${String(demo.id)}&select=closing_at`))[0]?.closing_at === null, demoClose.json)
    } else console.log('   (no demo business on the local database: its refusal is not checked here)')
    const list = await get('/admin/tenants', c.cookie)
    check('the admin\'s list of businesses, and a business\'s "Data and closing" page, open for the admin', list.status === 200 && (await get(`/admin/tenants/${b.tenantId}/account`, c.cookie)).status === 200, list.status)

    // the admin's copy of B is waited for (its zip is deleted with B below)
    for (let i = 0; i < 60; i++) {
      if ((await rows('data_exports', `id=eq.${adminExportId}&select=status`))[0]?.status === 'ready') break
      await sleep(1000)
    }
  } finally {
    h.expectOk('the admin\'s sign-in back to an owner', await h.patch('user_profiles', `id=eq.${c.userId}`, { role: 'owner' }))
  }

  // =========================================================================
  section('E1 (D). Past its date the account is deleted, and a record kept that names nobody')
  // =========================================================================
  const aZips = (await rows('data_exports', `tenant_id=eq.${a.tenantId}&r2_key=not.is.null&select=r2_key`)).map((row) => String(row.r2_key))
  const bZips = (await rows('data_exports', `tenant_id=eq.${b.tenantId}&r2_key=not.is.null&select=r2_key`)).map((row) => String(row.r2_key))
  // B (closed by the admin above, and kept) is closed again so its copy goes with it
  h.expectOk('close the second business again', await http('POST', `${app}/api/tenant/close-account`, { headers: b.cookie, body: { confirmName: b.name } }))
  for (const biz of [a, b]) h.expectOk('date the closing past its 14 days', await h.patch('tenants', `id=eq.${biz.tenantId}`, { closing_at: new Date(Date.now() - 15 * DAY).toISOString(), delete_after: new Date(Date.now() - 60_000).toISOString() }))
  // the first account's deletion is begun by hand: "Keep" in between is too late
  const begun = await http('POST', `${cfg.supabaseUrl}/rest/v1/rpc/account_purge_claim`, { headers: admin, body: { p_tenant_id: a.tenantId, p_notify_email: null } })
  check('past its date the database lets the deletion begin', begun.ok && JSON.stringify(begun.json) === JSON.stringify([{ claimed: true, reason: 'ok' }]), begun.json ?? begun.text)
  const tooLate = await http('POST', `${app}/api/tenant/close-account/keep`, { headers: a.cookie })
  check('…once begun, "Keep my account" is too late (410 TOO_LATE)', tooLate.status === 410 && (tooLate.json as { error?: { code?: string } } | null)?.error?.code === 'TOO_LATE', tooLate.json)

  const purge = await http('GET', `${app}/api/cron/closures`, { headers: CRON, timeoutMs: 70_000 })
  const accounts = (purge.json as { passes?: { accounts?: { ok?: boolean; result?: { claimed?: number; finished?: number; files?: number } } } } | null)?.passes?.accounts
  check('the daily job deletes both: it carries on the one begun and begins the other', purge.ok && accounts?.ok === true && Number(accounts.result?.finished) >= 2 && Number(accounts.result?.claimed) >= 1, purge.json)
  const left: Record<string, number> = {}
  for (const table of ['tenants', 'quotes', 'quote_requests', 'services', 'assets', 'user_profiles', 'tenant_sites', 'data_exports', 'assistant_settings']) {
    left[table] = (await count(table, table === 'tenants' ? `id=eq.${a.tenantId}` : `tenant_id=eq.${a.tenantId}`)) + (await count(table, table === 'tenants' ? `id=eq.${b.tenantId}` : `tenant_id=eq.${b.tenantId}`))
  }
  check('…nothing of either business is left in the database: the business, its quotes, requests, services, files, sign-in profiles, sites, copies and assistant', Object.values(left).every((n) => n === 0), left)
  const signIn = await http('POST', `${cfg.supabaseUrl}/auth/v1/token?grant_type=password`, { headers: { apikey: cfg.anonKey }, body: { email: a.email, password: a.password } })
  check('…the owner can no longer sign in', !signIn.ok, signIn.status)
  const inStorage = { photo: await stored(photoKey), zips: await Promise.all([...aZips, ...bZips].map((key) => stored(key))) }
  check('…the customer\'s photo and the copies of the data are gone from storage', inStorage.photo === 404 && inStorage.zips.length >= 2 && inStorage.zips.every((status) => status === 404), inStorage)
  const record = (await rows('account_deletions', `tenant_id=eq.${a.tenantId}&select=*`))[0] ?? {}
  check('…a record is kept: the id, the dates and when it finished, with no address and no sign-in left in it', typeof record.finished_at === 'string' && record.notify_email === null && Array.isArray(record.user_ids) && (record.user_ids as unknown[]).length === 0 && typeof record.delete_after === 'string', record)
  check('…and the admin\'s business beside them is untouched', (await count('tenants', `id=eq.${c.tenantId}`)) === 1 && (await count('user_profiles', `tenant_id=eq.${c.tenantId}`)) === 1)
}
