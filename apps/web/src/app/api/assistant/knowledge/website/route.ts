import { failed, knowledgeAnswer, refused, teachingFor } from '@/lib/assistant/knowledge-route'
import { listSources, readWebsite, startWebsite } from '@/lib/assistant/knowledge-store'
import { validatePublicUrl } from '@/lib/website-extract'
import { jsonRoute } from '@/lib/api-route'

export const dynamic = 'force-dynamic'
// reading up to fifteen pages, a few at a time
export const maxDuration = 60

/**
 * POST /api/assistant/knowledge/website   { url? }
 * T-216: read the business's own website: the address it gives (or, with none, the one it gave
 * before: "Read again"). One site, the same host only, up to fifteen pages, robots.txt obeyed.
 * The page asks GET /api/assistant/knowledge while this runs, to show how far it has got. What is
 * read is kept as text; its facts are drawn afterwards (…/learn) and wait for the business.
 */
async function POST(request: Request) {
  const asked = await teachingFor()
  if (!asked.ok) return asked.response
  const { mine } = asked
  try {
    const body = (await request.json().catch(() => null)) as { url?: unknown } | null
    const before = (await listSources(mine.db, mine.tenantId)).find((s) => s.kind === 'website')
    const given = typeof body?.url === 'string' && body.url.trim() ? body.url.trim().slice(0, 300) : (before?.url ?? '')
    const checked = validatePublicUrl(given)
    if (!checked.ok) return refused(400, 'Type your website address as it appears in a browser, such as www.yourbusiness.com.')
    const url = checked.url.toString()
    const source = await startWebsite(mine.db, mine.tenantId, url)
    // the address is kept on the business too, so the next place that asks for it can fill it in
    await mine.db.from('tenants').update({ website_url: url }).eq('id', mine.tenantId)
    const read = await readWebsite(mine.db, mine.tenantId, source)
    return knowledgeAnswer(mine, { read: read.ok })
  } catch (error) {
    return failed('reading a website', error)
  }
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
