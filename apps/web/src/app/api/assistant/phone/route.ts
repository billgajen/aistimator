import { NextResponse } from 'next/server'
import { isPhoneMode, rulesOfMode } from '@qolumns/shared'
import { assistantFor } from '@/lib/assistant/portal'
import { changeLine, getNumber, loadLine, phoneOfferFor, startTest } from '@/lib/phone/lines'
import { phoneView } from '@/lib/phone/view'
import { PHONE_PATHS, phoneUrl } from '@/lib/phone/webhook'
import { ukPart } from '@/lib/phone/uk-part'
import { register, sendIdentity } from '@/lib/phone/uk-register'
import { idUploadUrls, idFilesOf } from '@/lib/phone/uk-files'
import { checkRateLimit, getClientIp, rateLimitedResponse } from '@/lib/rate-limit'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const fail = (status: number, code: string, message: string, more: Record<string, unknown> = {}) => NextResponse.json({ error: { code, message }, ...more }, { status })

async function view(mine: Extract<Awaited<ReturnType<typeof assistantFor>>, { ok: true }>) {
  const offer = await phoneOfferFor(mine.db, mine.tenantId)
  // T-231: a UK business before its number: its registration (asked about while it waits, which may give the number)
  const uk = offer.country === 'GB' && offer.offer === 'offered' ? await ukPart(mine.db, mine.tenantId, mine.userId) : null
  const row = await loadLine(mine.db, mine.tenantId)
  return phoneView({ ...offer, row, onPhonePlan: !offer.trial && offer.offer !== 'plan', uk })
}

/**
 * GET /api/assistant/phone (T-229, T-230)
 * The Phone tab: whether a Murph number is offered (US, Canada; the UK behind its switch; paid plans and a free account's trial), the number,
 * which calls Murph takes, the phone rung first, and the last "Test it". Own business only.
 */
async function GET() {
  const mine = await assistantFor()
  if (!mine.ok) return mine.response
  return NextResponse.json(await view(mine))
}

/**
 * POST /api/assistant/phone   { action: 'get_number' | 'test' | 'register' | 'id_upload' | 'send_id' }
 * T-231: 'register' { details } sends a UK business's details for approval; 'id_upload' { files: [{ kind, contentType, size }] }
 * answers private upload addresses for a sole trader's photo ID and proof of address (only when a refusal asked for
 * them); 'send_id' { files: [{ kind, key, documentType, contentType }] } sends them.
 * "Get my Murph number" (bought from Twilio, in the business's area code where one is free), and
 * "Test it" (a call to the business's own number, to see that forwarding works and the caller's
 * number arrives). Both cost money: each is limited per business.
 */
async function POST(request: Request) {
  const mine = await assistantFor()
  if (!mine.ok) return mine.response
  const body = ((await request.json().catch(() => null)) ?? {}) as { action?: unknown }
  // T-231: a UK business sends its details for approval (free; limited on their own scope)
  if (body.action === 'register' || body.action === 'id_upload' || body.action === 'send_id') {
    const regLimit = await checkRateLimit('phone_register', { ip: getClientIp(request), key: mine.tenantId })
    if (!regLimit.allowed) return rateLimitedResponse(regLimit)
    const b = body as { details?: unknown; files?: unknown }
    if (body.action === 'id_upload') {
      const urls = await idUploadUrls(mine.db, mine.tenantId, b.files)
      if (!urls.ok) return fail(400, 'VALIDATION_ERROR', urls.message)
      return NextResponse.json({ uploads: urls.uploads })
    }
    const sent = body.action === 'register' ? await register(mine.db, mine.tenantId, b.details) : await (async () => {
      const files = idFilesOf(mine.tenantId, b.files)
      return files ? sendIdentity(mine.db, mine.tenantId, files) : ({ ok: false, status: 400, code: 'VALIDATION_ERROR', message: 'Add a photo ID and a proof of address.' } as const)
    })()
    if (!sent.ok) return fail(sent.status, sent.code, sent.message, { phone: await view(mine), ...('errors' in sent && sent.errors && { errors: sent.errors }) })
    return NextResponse.json(await view(mine))
  }
  const limit = await checkRateLimit('phone_action', { ip: getClientIp(request), key: mine.tenantId })
  if (!limit.allowed) return rateLimitedResponse(limit)
  if (body.action === 'get_number') {
    const got = await getNumber(mine.db, mine.tenantId, phoneUrl(PHONE_PATHS.voice))
    if (!got.ok) return fail(got.code === 'NOT_OFFERED' ? 403 : got.code === 'ALREADY' ? 409 : 502, got.code, got.message, { phone: await view(mine) })
    return NextResponse.json(await view(mine))
  }
  if (body.action === 'test') {
    const started = await startTest(mine.db, mine.tenantId, { leg: phoneUrl(PHONE_PATHS.testLeg), status: phoneUrl(PHONE_PATHS.testStatus) })
    if (!started.ok) return fail(409, 'TEST_NOT_STARTED', started.message, { phone: await view(mine) })
    return NextResponse.json(await view(mine))
  }
  return fail(400, 'INVALID_REQUEST', 'Unknown action.')
}

/**
 * PUT /api/assistant/phone   { rules?, ringPhone?, ownNumber? }: which calls Murph takes (T-230: { path, takes, custom }),
 * and the two numbers, in any way people write them. `mode` (T-229's five modes) is still read, as its rules.
 */
async function PUT(request: Request) {
  const mine = await assistantFor()
  if (!mine.ok) return mine.response
  const body = ((await request.json().catch(() => null)) ?? {}) as { rules?: unknown; mode?: unknown; ringPhone?: unknown; ownNumber?: unknown }
  if (body.rules === undefined && body.mode !== undefined && !isPhoneMode(body.mode)) return fail(400, 'VALIDATION_ERROR', 'Choose which calls go to her.', { field: 'rules' })
  const rules = body.rules !== undefined ? body.rules : isPhoneMode(body.mode) ? rulesOfMode(body.mode) : undefined
  const changed = await changeLine(mine.db, mine.tenantId, { rules, ringPhone: body.ringPhone, ownNumber: body.ownNumber })
  if (!changed) return fail(404, 'NO_NUMBER', 'Get your number first.')
  if (!changed.ok) return fail(400, 'VALIDATION_ERROR', changed.message, { field: changed.field })
  return NextResponse.json(await view(mine))
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
const routePOST = jsonRoute(POST)
const routePUT = jsonRoute(PUT)
export { routeGET as GET, routePOST as POST, routePUT as PUT }
