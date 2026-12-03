import { NextResponse } from 'next/server'
import { CALL_COLUMNS_FOR_BUSINESS, OUTCOME_WORDS, type CallRow } from '@/lib/assistant/calls'
import { whenLine } from '@/lib/assistant/notify'
import { emailProblem } from '@/lib/postmark'
import { isCallStatus } from '@/lib/assistant/call-status'
import { assistantFor, assistantNotFound, portalCall, setupWords } from '@/lib/assistant/portal'
import { businessTimeZone } from '@/lib/won'
import { regionFor } from '@qolumns/shared/src/countries'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

/**
 * GET /api/assistant/calls/:id
 * T-214: one of the business's calls: its notes, what her tools did, and the transcript. Never
 * what it cost us. Another business's call is not found.
 * T-215: and how she was set for that call, in words. That is kept beside the cost (a column a
 * business cannot read), so it is read here by the server and only its `setup` part is passed on.
 */
async function GET(_request: Request, { params }: { params: { id: string } }) {
  const mine = await assistantFor()
  if (!mine.ok) return mine.response
  const { data } = await mine.db.from('assistant_calls').select(CALL_COLUMNS_FOR_BUSINESS).eq('id', params.id).eq('tenant_id', mine.tenantId).maybeSingle()
  const row = data as unknown as CallRow | null
  if (!row) return assistantNotFound()
  const { data: kept } = await mine.db.from('assistant_calls').select('cost_json, notes_email_json').eq('id', params.id).eq('tenant_id', mine.tenantId).maybeSingle()
  const setup = setupWords((kept as { cost_json?: { setup?: Record<string, unknown> } | null } | null)?.cost_json?.setup)
  const { data: tenant } = await mine.db.from('tenants').select('region, country, time_zone').eq('id', mine.tenantId).maybeSingle()
  const region = regionFor((tenant as { region?: string } | null)?.region, (tenant as { country?: string | null } | null)?.country)
  return NextResponse.json({
    ...portalCall(row),
    when: whenLine(row.started_at, row.seconds, businessTimeZone(tenant as { time_zone?: string | null; region?: string | null } | null), region.locale),
    outcomeWord: row.kind === 'call_back_form' ? 'Call-back wanted (the form)' : (OUTCOME_WORDS[row.outcome ?? ''] ?? 'Call'),
    contact: row.contact_json,
    notes: row.notes_json,
    events: row.events_json ?? [],
    transcript: row.transcript_json ?? [],
    placedOn: row.placed_on,
    setup,
    // T-217: when the email with these notes did not go, the call says so, and what puts it right
    notesEmail: emailProblem((kept as { notes_email_json?: unknown } | null)?.notes_email_json, 'Her notes of this call'),
  })
}

/**
 * PATCH /api/assistant/calls/:id   { status }
 * T-216: the business says what it has made of a call: new, called_back, estimate_sent, booked or
 * done. One tap, from the call or from the list. Reading a call (GET, above) never changes it.
 * Another business's call is not found.
 */
async function PATCH(request: Request, { params }: { params: { id: string } }) {
  const mine = await assistantFor()
  if (!mine.ok) return mine.response
  const body = (await request.json().catch(() => null)) as { status?: unknown } | null
  if (!isCallStatus(body?.status)) return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: 'Choose a status.' } }, { status: 400 })
  const { data, error } = await mine.db.from('assistant_calls').update({ business_status: body.status }).eq('id', params.id).eq('tenant_id', mine.tenantId).select(CALL_COLUMNS_FOR_BUSINESS)
  if (error) return NextResponse.json({ error: { code: 'DB_ERROR', message: 'Could not save. Please try again.' } }, { status: 500 })
  const row = ((data ?? []) as unknown as CallRow[])[0]
  if (!row) return assistantNotFound()
  return NextResponse.json(portalCall(row))
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routeGET = jsonRoute(GET)
const routePATCH = jsonRoute(PATCH)
export { routeGET as GET, routePATCH as PATCH }
