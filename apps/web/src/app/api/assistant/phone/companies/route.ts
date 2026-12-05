import { NextResponse } from 'next/server'
import { assistantFor } from '@/lib/assistant/portal'
import { searchCompanies } from '@/lib/phone/companies-house'
import { checkRateLimit, getClientIp, rateLimitedResponse } from '@/lib/rate-limit'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

/**
 * GET /api/assistant/phone/companies?q=<words>   (T-231)
 * "Find your company": open companies on the UK register (Companies House) whose name fits the
 * words, with number and registered address. Signed in, own business; limited per business; 404
 * when the register's key is not set (the screen then offers typing the details only).
 */
async function GET(request: Request) {
  const mine = await assistantFor()
  if (!mine.ok) return mine.response
  const limit = await checkRateLimit('company_search', { ip: getClientIp(request), key: mine.tenantId })
  if (!limit.allowed) return rateLimitedResponse(limit)
  const q = new URL(request.url).searchParams.get('q') ?? ''
  const found = await searchCompanies(q)
  if (!found.ok) {
    return found.reason === 'off'
      ? NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Not found' } }, { status: 404 })
      : NextResponse.json({ error: { code: 'PROVIDER', message: 'The register did not answer. Try again, or enter the details yourself.' } }, { status: 502 })
  }
  return NextResponse.json({ matches: found.matches }, { headers: { 'Cache-Control': 'private, no-store' } })
}

const routeGET = jsonRoute(GET)
export { routeGET as GET }
