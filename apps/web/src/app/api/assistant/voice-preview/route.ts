import { NextResponse } from 'next/server'
import { ASSISTANT_NAME, resolveModelRoute } from '@qolumns/shared'
import { assistantOpen } from '@/lib/assistant-open'
import { assistantAiKey } from '@/lib/assistant/ai-endpoint'
import { mintLiveToken } from '@/lib/assistant/live-token'
import { voicesOffered } from '@/lib/assistant/settings'
import { requireTenant } from '@/lib/auth-tenant'
import { checkRateLimit, rateLimitedResponse } from '@/lib/rate-limit'
import { getRegion } from '@qolumns/shared'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'

/**
 * POST /api/assistant/voice-preview   { voice }
 * T-214: a business hears one of the voices it can choose. The token is for one session that can
 * only say one line in that voice: no tools, no business information, no microphone. It uses none
 * of the business's minutes. Own business only; 404 when the assistant is not open for it.
 */
async function POST(request: Request) {
  const auth = await requireTenant()
  if (!auth.ok) return auth.response
  if (!assistantOpen(auth.tenantId)) return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Not found' } }, { status: 404 })
  const limit = await checkRateLimit('assistant_start', { key: `preview:${auth.tenantId}` })
  if (!limit.allowed) return rateLimitedResponse(limit)
  const body = (await request.json().catch(() => null)) as { voice?: unknown } | null
  const voice = typeof body?.voice === 'string' && voicesOffered().includes(body.voice) ? body.voice : null
  const route = resolveModelRoute('voice_call', process.env)
  const apiKey = assistantAiKey()
  if (!voice || !apiKey || route.provider !== 'gemini') return NextResponse.json({ error: { code: 'NOT_AVAILABLE', message: 'That voice cannot be played right now.' } }, { status: 400 })
  const { data: tenant } = await auth.supabase.from('tenants').select('name, region').eq('id', auth.tenantId).single()
  const name = String((tenant as { name?: string } | null)?.name ?? 'the business').replace(/["\n]/g, ' ').slice(0, 80)
  const minted = await mintLiveToken(apiKey, {
    model: route.model,
    voice,
    instruction: `You are a voice sample. When told to say your line, say exactly this and nothing else, warmly: "Hello there, I'm ${ASSISTANT_NAME}, ${name}'s AI assistant. How can I help?" Never say anything else.`,
    tools: [],
    language: getRegion((tenant as { region?: string } | null)?.region).speechLanguage,
  })
  if (!minted.ok) return NextResponse.json({ error: { code: 'NO_TOKEN', message: 'That voice cannot be played right now.' } }, { status: 502 })
  return NextResponse.json({ token: minted.token, model: route.model })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
