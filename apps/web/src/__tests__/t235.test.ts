/**
 * T-235: WhatsApp go-live polish. By the ticket's parts:
 *   1  an estimate link's preview shows the business (its name and logo), never the product's sales image or line;
 *   2  a test message Meta failed to deliver says why, in the same words the send uses (one mapping);
 *   3  a wall's letter and its length on the floor plan never overlap, in any renderer;
 *   4  WhatsApp is live in the code, and the release reminder no longer fires;
 *   5  Murph reads a new email address back before sending, and the same answers are priced once.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { PRODUCT_NAME, floorPlanSvg, type RoomScanRoom } from '@qolumns/shared'
import { GENERIC_TITLE, previewNameFor, quotePreviewMetadata } from '@/lib/quote-preview'
import { META_ERROR } from '@/lib/whatsapp-graph'
import { TEST_SECTION_NOTE, TEST_SECTION_TITLE, deliveryFailureMessage, metaRefusal } from '@/lib/whatsapp-copy'
import { WHATSAPP_OPEN_IN_CODE, releaseAlertDue, whatsappOpenToAll } from '@/lib/marketing/whatsapp-release'
import { NO_NOTES, type CallSession } from '@/lib/assistant/session'
import { runTool, type ToolActions, type ToolOutcome } from '@/lib/assistant/tools'
import { call, priced } from './voice-fixture'

const ROOT = join(__dirname, '../../../..')
const code = (path: string) => readFileSync(join(ROOT, path), 'utf8')

describe('T-235 1: the estimate link preview', () => {
  it('names the business, says no price and no sales copy, and never falls back to the site image', () => {
    const named = quotePreviewMetadata({ name: 'Bluum Painting' }, 'qte_abc123', 'tok_1')
    expect(named.title).toBe('Your estimate from Bluum Painting')
    expect(named.openGraph?.images).toEqual([{ url: '/q/qte_abc123/preview-image?token=tok_1', width: 1200, height: 630, alt: 'Your estimate from Bluum Painting' }])
    const withLogo = quotePreviewMetadata({ name: 'Bluum Painting', logoUrl: '/api/public/logo/ast_logo01' }, 'qte_abc123', 'tok_1')
    expect(withLogo.openGraph?.images).toEqual([{ url: '/api/public/logo/ast_logo01', alt: 'Bluum Painting' }])
    // no link that opens: "Your estimate" and nothing about any business; the card is asked for with no token
    const generic = quotePreviewMetadata(null, 'qte_abc123', 'wrong')
    expect(generic.title).toBe(GENERIC_TITLE)
    expect(generic.openGraph?.images).toEqual([{ url: '/q/qte_abc123/preview-image', width: 1200, height: 630, alt: GENERIC_TITLE }])
    for (const meta of [named, withLogo, generic]) {
      const text = JSON.stringify(meta)
      expect(text).not.toContain(PRODUCT_NAME)
      expect(text).not.toMatch(/instant quotes|opengraph-image|twitter-image/i)
      // the words a customer reads: no price, no figure at all
      for (const words of [meta.title, meta.description, meta.openGraph?.title, meta.openGraph?.description]) expect(String(words)).not.toMatch(/£|\$|€|\d/)
      expect(meta.twitter).toBeTruthy()
    }
    // the page builds it from its own read (one read, shared), and the folder keeps its noindex
    const page = code('apps/web/src/app/q/[quoteId]/page.tsx')
    expect(page).toContain('export async function generateMetadata')
    expect(page).toContain('const firstRead = cache(')
    expect(code('apps/web/src/app/q/[quoteId]/layout.tsx')).toContain('robots: { index: false, follow: false }')
  })

  it('the name card reads the name only by the quote id AND its token, while the link works', async () => {
    const asked: string[] = []
    const db = (row: unknown) =>
      ({
        from: (table: string) => {
          asked.push(table)
          const chain = { select: () => chain, eq: () => chain, or: (filter: string) => (asked.push(filter), chain), maybeSingle: async () => ({ data: row }) }
          return chain
        },
      }) as never
    expect(await previewNameFor(db({ token_expires_at: null, tenants: { name: 'Bluum Painting' } }), 'qte_abc123', 'tok_1')).toBe('Bluum Painting')
    expect(asked.some((f) => /quote_token_hash\.eq\.[0-9a-f]{64}/.test(f))).toBe(true)
    expect(await previewNameFor(db(null), 'qte_abc123', 'wrong')).toBeNull()
    expect(await previewNameFor(db({ token_expires_at: '2020-01-01T00:00:00Z', tenants: { name: 'Bluum Painting' } }), 'qte_abc123', 'tok_1')).toBeNull()
    asked.length = 0
    expect(await previewNameFor(db({ token_expires_at: null, tenants: { name: 'X' } }), 'qte_abc123', null)).toBeNull()
    expect(asked).toEqual([]) // no token: nothing is read
  })
})

describe('T-235 2: why a test message was not delivered', () => {
  it('one mapping: the delivery check says what the send says for the same code; an unknown code is named', () => {
    expect(metaRefusal(META_ERROR.OUTSIDE_WINDOW)?.message).toContain('Send “Hi” from that phone to your business number first, then try again within 24 hours.')
    for (const known of [META_ERROR.OUTSIDE_WINDOW, META_ERROR.PAYMENT, META_ERROR.NAME_NOT_APPROVED, META_ERROR.TOKEN]) expect(deliveryFailureMessage(known)).toBe(metaRefusal(known)!.message)
    expect(deliveryFailureMessage(131026)).toBe('Meta did not deliver the message (code 131026).')
    expect(deliveryFailureMessage(null)).toBe('Meta did not deliver the message.')
    // the send route, the poll and the webhook use it; the card shows the poll's sentence and the new heading
    const send = code('apps/web/src/app/api/whatsapp/send/route.ts')
    expect(send).toContain('metaRefusal(result.errorCode)')
    expect(send).toContain('deliveryFailureMessage(errorCode)')
    expect(send).not.toContain('WhatsApp only lets a business message')
    expect(code('apps/web/src/app/api/whatsapp/webhook/route.ts')).toContain('update({ error_code: status.errorCode })')
    expect(code('supabase/migrations/00000000000070_t235.sql')).toContain('ADD COLUMN IF NOT EXISTS error_code INTEGER')
    const card = code('apps/web/src/components/whatsapp/ConnectedCard.tsx')
    expect(card).toContain('seen.message ||')
    expect(card).not.toContain('>Try it<')
    expect(TEST_SECTION_TITLE).toBe('Check your connection (optional)')
    expect(TEST_SECTION_NOTE).toBe(`Customers don’t need this. When a customer messages your number, ${PRODUCT_NAME} can reply to them.`)
  })
})

describe('T-235 3: the floor plan labels', () => {
  /** A room of `sides` walls of random lengths, turned by a random angle (seeded, so a failure repeats) */
  function room(seed: number, sides: number): RoomScanRoom {
    let s = seed
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647)
    const turnBy = rnd() * Math.PI * 2
    const points = Array.from({ length: sides }, (_, i) => {
      const a = turnBy + (i / sides) * Math.PI * 2
      const r = 1 + rnd() * 5
      return [Math.cos(a) * r, Math.sin(a) * r] as [number, number]
    })
    const walls = points.map((p, i) => {
      const q = points[(i + 1) % sides]!
      return { widthM: Math.hypot(q[0] - p[0], q[1] - p[1]), heightM: 2.4, start: p, end: q }
    })
    return { walls, openings: [], floors: [] } as unknown as RoomScanRoom
  }
  const num = (v: string) => Number(v)

  it('the letter ends before its length starts, for any length and angle, on the small and the enlarged plan', () => {
    let pairs = 0
    for (let seed = 1; seed <= 60; seed++) {
      for (const size of [120, 320, 640]) {
        const svg = floorPlanSvg(room(seed, 3 + (seed % 6)), seed % 2 ? 'imperial' : 'metric', { size })!
        // one element each: nothing for a renderer to centre on the same point
        expect(svg).not.toContain('<tspan')
        for (const m of svg.matchAll(/<text x="(-?[\d.]+)"[^>]*text-anchor="end"[^>]*>([A-Z]+)<\/text><text x="(-?[\d.]+)"[^>]*text-anchor="start"[^>]*>([^<]+)<\/text>/g)) {
          pairs++
          expect(num(m[3]!) - num(m[1]!), `${m[2]} / ${m[4]}`).toBeGreaterThanOrEqual(8)
        }
      }
    }
    expect(pairs).toBeGreaterThan(200)
  })
})

describe('T-235 4: WhatsApp is live in the code', () => {
  it('open to every business with no setting, and the release reminder is never due', () => {
    expect(WHATSAPP_OPEN_IN_CODE).toBe(true)
    expect(whatsappOpenToAll({})).toBe(true)
    for (const day of ['2026-12-11', '2026-12-13', '2027-01-30']) expect(releaseAlertDue(new Date(`${day}T12:00:00Z`), whatsappOpenToAll({}))).toBe(false)
  })
})

describe('T-235 5: Murph', () => {
  const deps = (price = vi.fn(async () => priced())) => ({ price, actions: undefined as ToolActions | undefined, allow: { estimates: true, bookings: true } })
  const after = (session: Partial<CallSession>, outcome: ToolOutcome): Partial<CallSession> => (outcome.ok && outcome.change ? { ...session, ...(outcome.change.notes && { notes: outcome.change.notes }), ...(outcome.change.contact && { contact: outcome.change.contact }) } : session)

  it('an email address taken on the call is read back, and sent only after the caller says yes', async () => {
    let session: Partial<CallSession> = { notes: { ...NO_NOTES, estimates: [{ service: 'Service A', total: 375, say: 'three hundred and seventy-five dollars' }], last: { serviceId: 'svc_a', answers: [] } } }
    session = after(session, await runTool(call({ session }), 'update_contact', { field: 'email', value: 'sam.carter@example.com' }, deps()))
    const first = await runTool(call({ session }), 'send_estimate', {}, deps())
    expect(first).toMatchObject({ ok: true, result: { status: 'READ BACK FIRST' }, change: { notes: { sendPending: true, estimateSent: false } } })
    expect((first as Extract<ToolOutcome, { ok: true }>).result.tellTheCaller).toContain('"sam dot carter at example dot com"')
    expect((first as Extract<ToolOutcome, { ok: true }>).wouldDo).toBeUndefined()
    session = after(session, first)
    const sent = await runTool(call({ session }), 'send_estimate', { confirmed: true }, deps())
    expect(sent).toMatchObject({ ok: true, result: { status: 'sent' }, change: { notes: { estimateSent: true, emailToConfirm: false } }, wouldDo: expect.stringContaining('sam.carter@example.com') })
    // an address on file from the form is not read back (she is never shown it)
    expect(await runTool(call(), 'send_estimate', {}, deps())).toMatchObject({ ok: false, code: 'NOTHING_TO_SEND' })
  })

  it('the same service and answers again: the last result, and the engine is not asked', async () => {
    const d = deps()
    const answers = [{ questionId: 'size', value: '12' }]
    const first = await runTool(call(), 'get_estimate', { serviceId: 'svc_a', answers }, d)
    expect(first.ok).toBe(true)
    const session = after({}, first)
    const again = await runTool(call({ session }), 'get_estimate', { serviceId: 'svc_a', answers }, d)
    expect(d.price).toHaveBeenCalledTimes(1)
    expect((again as Extract<ToolOutcome, { ok: true }>).result).toEqual((first as Extract<ToolOutcome, { ok: true }>).result)
    expect(again).not.toHaveProperty('engine') // no second estimate is recorded
    // different answers are priced
    await runTool(call({ session }), 'get_estimate', { serviceId: 'svc_a', answers: [{ questionId: 'size', value: '13' }] }, d)
    expect(d.price).toHaveBeenCalledTimes(2)
  })
})
