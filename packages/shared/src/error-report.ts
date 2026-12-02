/**
 * T-225 (E3): one small sender of errors to an error tracker that speaks Sentry's protocol.
 *
 * No SDK. Sentry's own package adds tens of kilobytes to every page it is loaded on; what we need
 * is one request per fault, so this file builds that request by hand. It uses only `fetch` and
 * `crypto.randomUUID` (with a fallback), so the same code runs in Node, the edge runtime, a
 * Cloudflare Worker and the browser.
 *
 * WHAT IS SENT, and nothing else:
 *   - the error's name, and its message after `scrubText` (below), cut short;
 *   - where its stack points: file, function, line and column of at most 30 frames;
 *   - `where` (a method and a route pattern, or "page" and a path with no query), the release (a
 *     commit), the environment, and a few short tags.
 * WHAT IS NEVER SENT: a request's body, headers, cookies or query string; a user or a business; a
 * customer's message, email, phone or photo; breadcrumbs; local variables; the host's name. The
 * event also tells the tracker not to work out the sender's network address
 * (`sdk.settings.infer_ip: "never"`).
 *
 * The wire format follows Sentry's developer documentation as read on 2 Dec 2026 (envelopes,
 * envelope items, event payloads, errors, stack trace, SDK interface, transport/authentication):
 *
 *   POST {protocol}://{host}{path}/api/{projectId}/envelope/
 *   X-Sentry-Auth: Sentry sentry_version=7, sentry_key={publicKey}, sentry_client=qolumns-report/1
 *   Content-Type: application/x-sentry-envelope
 *
 *   {"event_id":"<32 hex>","sent_at":"<RFC 3339, UTC>","dsn":"<the DSN>","sdk":{…}}\n
 *   {"type":"event","length":<bytes>,"content_type":"application/json"}\n
 *   {<the event>}\n
 *
 * `reportError` never throws, waits three seconds at most, and does nothing at all when the DSN is
 * missing or malformed. A DSN holds a public key only; it is not a secret.
 */

export interface ErrorReportContext {
  /** A method and a route pattern ("POST /api/quotes/[quoteId]"), a job's name, or "page /app/quotes" */
  where: string
  /** The commit this code was built from */
  release?: string
  environment?: string
  /** A few short facts (a job's kind, a status). Each value goes through `scrubText` */
  tags?: Record<string, string>
}

export const ERROR_REPORT_CLIENT = 'qolumns-report/1'
export const ERROR_REPORT_TIMEOUT_MS = 3000
/**
 * The longest message an event carries, the longest of any other string, and how many frames and
 * tags. (Plain numbers, one by one, on purpose: this file's top level holds nothing but functions
 * and literals, so the web app's bundler can see it has no effect of its own and leaves it out of
 * every page that does not ask for it by this file's own path. Keep it that way.)
 */
export const ERROR_REPORT_MAX_MESSAGE = 300
export const ERROR_REPORT_MAX_TEXT = 200
export const ERROR_REPORT_MAX_FRAMES = 30
export const ERROR_REPORT_MAX_TAGS = 12

/** The few things of the platform this file uses, typed here (this package is compiled with no browser or Node types) */
interface Platform {
  fetch?: (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: unknown }) => Promise<{ body?: { cancel(): Promise<void> } | null }>
  AbortController?: new () => { abort(): void; signal: unknown }
  TextEncoder?: new () => { encode(text: string): { length: number } }
  crypto?: { randomUUID?: () => string }
  setTimeout?: (run: () => void, ms: number) => unknown
  clearTimeout?: (timer: unknown) => void
}

function platform(): Platform {
  return globalThis as unknown as Platform
}

export interface ParsedDsn {
  publicKey: string
  host: string
  projectId: string
  /** Where an envelope is posted */
  endpoint: string
}

/** `https://<publicKey>@<host>/<projectId>` (a path before the project id is kept). Null when it is anything else */
export function parseDsn(dsn: string | undefined | null): ParsedDsn | null {
  if (typeof dsn !== 'string') return null
  const match = /^(https?):\/\/([A-Za-z0-9]+)(?::[A-Za-z0-9]+)?@([A-Za-z0-9.-]+(?::[0-9]+)?)((?:\/[A-Za-z0-9._-]+)*)\/([0-9]+)\/?$/.exec(dsn.trim())
  if (!match) return null
  const [, protocol, publicKey, host, path, projectId] = match
  if (!protocol || !publicKey || !host || !projectId) return null
  return { publicKey, host, projectId, endpoint: `${protocol}://${host}${path ?? ''}/api/${projectId}/envelope/` }
}

/** Our own opaque ids: a short prefix, an underscore and 24 hex characters ("qte_…", "tnt_…"). They name a row and open nothing */
const OWN_ID = /[a-z]{2,5}_[0-9a-f]{24}(?![0-9A-Za-z])/g
const OWN_ID_WHOLE = /^[a-z]{2,5}_[0-9a-f]{24}$/

export function isOwnId(value: string): boolean {
  return OWN_ID_WHOLE.test(value)
}

function countDigits(text: string): number {
  let count = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code >= 48 && code <= 57) count++
  }
  return count
}

/** Everything that is not one of our own ids goes through here */
function scrubPiece(piece: string): string {
  return (
    piece
      // an address's query and fragment (a signed link's signature lives there)
      .replace(/[?#][^\s"'`<>)\]]*=[^\s"'`<>)\]]*/g, '')
      // a signed token: three runs joined by dots, the first starting "eyJ"
      .replace(/eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}(?:\.[A-Za-z0-9_-]*)?/g, '[token]')
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, '[email]')
      // "Bearer abc", "token=abc", "api_key: abc"
      .replace(/(bearer|basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi, '$1 [token]')
      .replace(/((?:api[_-]?key|access[_-]?key|token|secret|password|passwd|signature|authorization|cookie|session|dsn)["']?\s*[=:]\s*)["']?[^\s"'`,;&)]+["']?/gi, '$1[token]')
      // keys by the way they start
      .replace(/(?:sk|pk|rk|whsec|sbp|ghp|gho|xoxb|xoxp|key|AIza)[_-]?[A-Za-z0-9_-]{16,}/g, '[token]')
      // a row id that is not ours (a signed-in person's id is one of these)
      .replace(/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g, '[id]')
      // any long run with no gap, and a shorter one that mixes letters and digits
      .replace(/[A-Za-z0-9_+=-]{32,}/g, '[token]')
      .replace(/[A-Za-z0-9_-]{20,}/g, (run) => (countDigits(run) > 0 && countDigits(run) < run.length ? '[token]' : run))
      // a phone number: seven digits or more, with or without spaces, dots, dashes and brackets
      .replace(/\+?\(?[0-9][0-9 ().-]{5,}[0-9]/g, (run) => (countDigits(run) >= 7 ? '[number]' : run))
      // a database's "Key (column)=(value)": the value is somebody's
      .replace(/=\([^)\n]*\)/g, '=([value])')
  )
}

/**
 * Words inside quotes are somebody's words (a parser repeats what it was given; a database repeats
 * the value it refused). One word in quotes is a name of ours (a column, a constraint) and stays.
 * The marks are paired in order. When they cannot be paired (an odd number of them), everything
 * from the first to the last is taken out, since nothing says which parts were inside.
 */
function withoutQuoted(text: string, mark: string): string {
  const parts = text.split(mark)
  if (parts.length < 3) return text
  if (parts.length % 2 === 0) return `${parts[0]}${mark}[text]${mark}${parts[parts.length - 1]}`
  return parts.map((part, i) => (i % 2 === 1 && /\s/.test(part) ? '[text]' : part)).join(mark)
}

function withoutQuotedWords(text: string): string {
  return withoutQuoted(withoutQuoted(text, '"'), '`').replace(/(^|[^A-Za-z0-9])'([^'\n]*)'(?![A-Za-z0-9])/g, (whole: string, before: string, inside: string) => (/\s/.test(inside) ? `${before}'[text]'` : whole))
}

/**
 * The one scrubber. From any text: no email address, no phone-like number, nothing that looks
 * like a key, a token or a signed link's query, no row id but our own, no run of quoted words;
 * then one line, cut to `max` characters.
 */
export function scrubText(text: unknown, max: number = ERROR_REPORT_MAX_TEXT): string {
  if (typeof text !== 'string' || text === '') return ''
  // long before the cut, so that half a token at the cut's edge cannot survive; and quoted words first, over the
  // whole text, so that an id of ours in the middle of somebody's sentence cannot split the sentence in two
  const source = withoutQuotedWords(text.slice(0, 4000))
  let out = ''
  let last = 0
  for (const match of source.matchAll(OWN_ID)) {
    const start = match.index ?? 0
    // "our own id" only when it stands alone: not the tail of a longer run
    const before = start > 0 ? source.charCodeAt(start - 1) : 32
    const alone = !((before >= 48 && before <= 57) || (before >= 65 && before <= 90) || (before >= 97 && before <= 122) || before === 95 || before === 45)
    if (!alone) continue
    out += scrubPiece(source.slice(last, start)) + match[0]
    last = start + match[0].length
  }
  out += scrubPiece(source.slice(last))
  const oneLine = out.replace(/\s+/g, ' ').trim()
  return oneLine.length > max ? `${oneLine.slice(0, Math.max(0, max - 1))}…` : oneLine
}

/**
 * A path as it may be sent: no query, no fragment, and each part kept only when it is a plain
 * word of the address or one of our own ids. Anything else (a token in a link, a person's id, a
 * number) becomes "[id]".
 */
export function scrubPath(path: unknown): string {
  if (typeof path !== 'string' || path === '') return '/'
  const bare = path.split(/[?#]/)[0] ?? ''
  const parts = bare
    .split('/')
    .filter((part) => part !== '')
    .slice(0, 12)
    .map((part) => {
      if (isOwnId(part)) return part
      if (part.length > 40 || !/^[A-Za-z0-9._()[\]-]+$/.test(part)) return '[id]'
      return scrubText(part, 40) === part ? part : '[id]'
    })
  return `/${parts.join('/')}`
}

export interface ReportFrame {
  filename: string
  function?: string
  lineno?: number
  colno?: number
  in_app: boolean
}

function frameFile(file: string): string {
  // a script's address or a file's path: ours, not a person's. Without its query, and never an email or a signed token
  const bare = (file.split(/[?#]/)[0] ?? '').replace(/eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}(?:\.[A-Za-z0-9_-]*)?/g, '[token]').replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, '[email]')
  return bare.length > ERROR_REPORT_MAX_TEXT ? `…${bare.slice(bare.length - ERROR_REPORT_MAX_TEXT + 1)}` : bare
}

/** The frames of an error's `stack`, oldest first (the order the protocol asks for), the newest 30 */
export function stackFrames(stack: unknown): ReportFrame[] {
  if (typeof stack !== 'string') return []
  const frames: ReportFrame[] = []
  for (const line of stack.split('\n').slice(0, 200)) {
    // "    at fn (file:12:34)" and "    at file:12:34"; then "fn@file:12:34"
    const v8 = /^\s*at (?:async )?(?:(.+?) \()?(.+?):([0-9]+):([0-9]+)\)?\s*$/.exec(line)
    const other = v8 ? null : /^\s*([^@]*)@(.+?):([0-9]+):([0-9]+)\s*$/.exec(line)
    const found = v8 ?? other
    if (!found) continue
    const [, fn, file, lineno, colno] = found
    if (!file) continue
    const name = fn ? scrubText(fn, 100) : ''
    frames.push({
      filename: frameFile(file),
      ...(name && { function: name }),
      lineno: Number(lineno),
      colno: Number(colno),
      in_app: !file.includes('node_modules') && !file.startsWith('node:'),
    })
    if (frames.length >= ERROR_REPORT_MAX_FRAMES) break
  }
  return frames.reverse()
}

function newEventId(): string {
  try {
    const made = platform().crypto?.randomUUID?.()
    if (made) return made.replace(/-/g, '')
  } catch {
    /* no such thing here: made by hand below */
  }
  let id = ''
  for (let i = 0; i < 32; i++) id += Math.floor(Math.random() * 16).toString(16)
  return id
}

function byteLength(text: string): number {
  const Encoder = platform().TextEncoder
  if (Encoder) return new Encoder().encode(text).length
  // no encoder here: count the bytes of UTF-8 by hand
  let bytes = 0
  for (const character of text) {
    const point = character.codePointAt(0) ?? 0
    bytes += point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4
  }
  return bytes
}

export interface ErrorEnvelope {
  url: string
  headers: Record<string, string>
  body: string
  eventId: string
}

/**
 * The request for one error: where it goes, its headers and its body. Pure (but for the id and the
 * time), so a test can read exactly what would leave. Null when the DSN is missing or malformed.
 */
export function buildErrorEnvelope(dsn: string | undefined | null, error: unknown, context: ErrorReportContext, now: Date = new Date()): ErrorEnvelope | null {
  const target = parseDsn(dsn)
  if (!target) return null

  const isError = typeof error === 'object' && error !== null
  const named = isError ? (error as { name?: unknown }).name : undefined
  const said = isError ? (error as { message?: unknown }).message : typeof error === 'string' ? error : undefined
  const type = scrubText(typeof named === 'string' && named ? named : 'Error', 80) || 'Error'
  const value = scrubText(typeof said === 'string' ? said : '', ERROR_REPORT_MAX_MESSAGE) || 'No message'
  const frames = stackFrames(isError ? (error as { stack?: unknown }).stack : undefined)
  const where = scrubText(context.where, ERROR_REPORT_MAX_TEXT) || 'unknown'

  const tags: Record<string, string> = {}
  for (const [key, tag] of Object.entries(context.tags ?? {}).slice(0, ERROR_REPORT_MAX_TAGS)) {
    const name = key.replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 32)
    const text = scrubText(tag, ERROR_REPORT_MAX_TEXT)
    if (name && text) tags[name] = text
  }

  const eventId = newEventId()
  // a commit and an environment's name are ours, and are taken only in their own plain shape (a commit is 40 hex characters, which the scrubber would rightly take for a key anywhere else)
  const release = typeof context.release === 'string' && /^[A-Za-z0-9._@+-]{1,64}$/.test(context.release) ? context.release : ''
  const environment = typeof context.environment === 'string' && /^[A-Za-z0-9._-]{1,40}$/.test(context.environment) ? context.environment : ''
  const sdk = { name: 'qolumns.javascript', version: '1.0.0' }
  const event = {
    event_id: eventId,
    timestamp: now.getTime() / 1000,
    platform: 'javascript',
    level: 'error',
    transaction: where,
    ...(release && { release }),
    ...(environment && { environment }),
    tags,
    exception: {
      values: [{ type, value, mechanism: { type: 'generic', handled: false }, ...(frames.length > 0 && { stacktrace: { frames } }) }],
    },
    // "never": the tracker must not work out the sender's network address from the request
    sdk: { ...sdk, settings: { infer_ip: 'never' } },
  }
  const payload = JSON.stringify(event)
  const body = `${JSON.stringify({ event_id: eventId, sent_at: now.toISOString(), dsn: (dsn as string).trim(), sdk })}\n${JSON.stringify({ type: 'event', length: byteLength(payload), content_type: 'application/json' })}\n${payload}\n`
  return {
    url: target.endpoint,
    headers: {
      'Content-Type': 'application/x-sentry-envelope',
      'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${target.publicKey}, sentry_client=${ERROR_REPORT_CLIENT}`,
    },
    body,
    eventId,
  }
}

/**
 * Send one error. Never throws, never waits longer than three seconds, and makes no request when
 * the DSN is missing or malformed. Whether the tracker took it is not reported back: a fault in
 * reporting a fault must not become a second fault.
 */
export async function reportError(dsn: string | undefined, error: unknown, context: ErrorReportContext): Promise<void> {
  const web = platform()
  let timer: unknown
  try {
    const envelope = buildErrorEnvelope(dsn, error, context)
    if (!envelope || typeof web.fetch !== 'function' || !web.AbortController || !web.setTimeout) return
    const controller = new web.AbortController()
    timer = web.setTimeout(() => controller.abort(), ERROR_REPORT_TIMEOUT_MS)
    // called as a plain function: a browser and a Worker both refuse `fetch` taken off another object
    const send = web.fetch
    const response = await send(envelope.url, { method: 'POST', headers: envelope.headers, body: envelope.body, signal: controller.signal })
    // the answer is not needed; let its connection go
    await response.body?.cancel().catch(() => undefined)
  } catch {
    /* not reported: nothing else may fail because of it */
  } finally {
    if (timer !== undefined) web.clearTimeout?.(timer)
  }
}
