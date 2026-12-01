import { timingSafeEqual } from 'crypto'

/**
 * Is this request from our own worker? It carries the secret the web app already sends the worker
 * (CLOUDFLARE_WORKER_TOKEN). Outside production an unset secret is let through, as the worker
 * itself does. To anyone else an internal route is simply not there.
 */
export function fromTheWorker(request: Request): boolean {
  const expected = process.env.CLOUDFLARE_WORKER_TOKEN?.trim()
  if (!expected) return process.env.NODE_ENV !== 'production'
  const header = request.headers.get('authorization') ?? ''
  const given = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  return given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected))
}
