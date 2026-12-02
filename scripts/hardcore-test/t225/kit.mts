// T-225: small things the sections of verify-t225 share. Local stack only; nothing here asks a model,
// sends an email or reaches production.
//
//   listener()   a small HTTP server on a free port that records every request it is sent and answers
//                with whatever the section says (the alert webhook, the error tracker, the email service)
//   webLog()     the lines the built web app wrote to its log since a mark (WEB_LOG, as the runner sets it)
//   …and T-224's helpers, so a section imports from one place.
import http from 'node:http'
import { existsSync, readFileSync, statSync } from 'node:fs'
import type { AddressInfo } from 'node:net'

export { FORM_ANSWERS, FORM_FIELDS, FORM_STEPS, browserCookies, createService, formService, get, priced, reasonOf, request, sleep, totalOf, words, type Biz, type Json } from '../t224/kit.mts'

/** One request a listener received */
export interface Heard {
  method: string
  path: string
  headers: http.IncomingHttpHeaders
  body: string
  at: number
}
export interface Reply {
  status: number
  body?: string
  headers?: Record<string, string>
  /** hold the answer this long, ms */
  delayMs?: number
}
export interface Listener {
  url: string
  port: number
  heard: Heard[]
  /** What the next requests are answered with (default 200 "{}"); a function sees each request */
  answer: (reply: Reply | ((request: Heard) => Reply)) => void
  close: () => Promise<void>
}

/** A listener on a free port of 127.0.0.1 */
export async function listener(): Promise<Listener> {
  const heard: Heard[] = []
  let reply: Reply | ((request: Heard) => Reply) = { status: 200, body: '{}' }
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const row: Heard = { method: req.method ?? '', path: req.url ?? '', headers: req.headers, body: Buffer.concat(chunks).toString('utf8'), at: Date.now() }
      heard.push(row)
      const r = typeof reply === 'function' ? reply(row) : reply
      const send = () => {
        if (res.destroyed) return
        res.writeHead(r.status, { 'Content-Type': 'application/json', Connection: 'close', ...(r.headers ?? {}) })
        res.end(r.body ?? '')
      }
      if (r.delayMs) setTimeout(send, r.delayMs)
      else send()
    })
  })
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    heard,
    answer: (next) => {
      reply = next
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

/** The web app's log (the runner writes it to WEB_LOG): a mark now, and the lines written after it */
export function webLog(): { lines: () => string[]; known: boolean } {
  const file = process.env.WEB_LOG ?? ''
  const known = !!file && existsSync(file)
  const from = known ? statSync(file).size : 0
  return {
    known,
    lines: () => (known ? readFileSync(file).subarray(from).toString('utf8').split('\n').filter(Boolean) : []),
  }
}

/** A JSON body, or null */
export function json<T = Record<string, unknown>>(text: string): T | null {
  try {
    return JSON.parse(text) as T
  } catch {
    return null
  }
}
