import { indexNowKey } from '@/lib/marketing/indexnow'

/**
 * T-223 (D7): GET /indexnow-key.txt. The IndexNow key file: plain text that
 * holds the key and nothing else, so a search engine can check that a ping came
 * from this site (lib/marketing/indexnow.ts has the rules). The key is the
 * INDEXNOW_KEY setting. With none set, the answer is 404.
 */
export const dynamic = 'force-dynamic'

export function GET(): Response {
  const key = indexNowKey()
  if (!key) return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })
  return new Response(key, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })
}
