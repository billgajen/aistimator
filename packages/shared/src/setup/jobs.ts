/**
 * T-222: the AI work of setting a service up runs as a background job.
 *
 * On 30 Nov 2026 setup's pricing step asked the model inside a web request,
 * passed the web host's 60-second limit twice, and the page showed the host's
 * own error page as "Unexpected token 'A'… is not valid JSON". The services
 * were saved anyway, without their prices.
 *
 * So no web request waits for that work any more. A route checks the request,
 * writes a row in `setup_jobs`, hands the job to the worker's queue (the same
 * queue quotes are priced on) and answers at once with the job's id. The
 * worker does the AI work, with a time limit and one retry on every call, and
 * writes the result or a plain error. The page asks for the job's state every
 * two seconds, and picks the job up again after a reload.
 *
 * This file is what the web app, the worker and the pages agree on: the kinds
 * of job, what each takes and gives, the limits, how a long input is split,
 * and every sentence a business can be shown when one fails. Pure.
 */
import type { ServiceDraftConfig } from '../database.types'
import type { CompileRequest, CompileResult } from './compile'
import type { DocumentPricingInput, DraftedService, PricingDraft, RefineInput, RefineResult, ServiceDraftInput } from './prompts'

export const SETUP_JOB_KINDS = ['compile', 'site_services', 'document_services', 'document_pricing', 'draft', 'refine'] as const
export type SetupJobKind = (typeof SETUP_JOB_KINDS)[number]

export const isSetupJobKind = (value: unknown): value is SetupJobKind => typeof value === 'string' && (SETUP_JOB_KINDS as readonly string[]).includes(value)

export type SetupJobStatus = 'queued' | 'working' | 'done' | 'failed'

export interface SetupJobInputs {
  /** "Describe your pricing": a business's own words into prices and questions */
  compile: CompileRequest
  /** A website, or a typed description of the business, read for its services */
  site_services: { url?: string; text?: string }
  /** A price list document read for the business's services */
  document_services: { assetId: string }
  /** A document read for one service's prices */
  document_pricing: DocumentPricingInput & { assetId: string }
  /** A service drafted from its name and description */
  draft: ServiceDraftInput
  /** A draft changed by a typed instruction */
  refine: RefineInput
}

export interface SetupJobResults {
  compile: CompileResult
  site_services: { services: DraftedService[]; pagesRead: string[] }
  document_services: { services: DraftedService[] }
  document_pricing: { draft: PricingDraft }
  draft: { draft: ServiceDraftConfig }
  refine: RefineResult
}

/** What a job's run cost, kept on its row (the times of the report come from here; no words of the business) */
export interface SetupJobStats {
  /** Wall time of the run that finished the job, in ms */
  ms: number
  /** AI calls made, and how many of them were the one retry */
  calls: number
  retries: number
  /** How many parts the input was split into */
  parts: number
  /** The largest single input sent to the model, in characters (0 when a file itself was sent) */
  largestInputChars: number
  /** The longest single AI call, in ms */
  slowestCallMs: number
}

export type SetupJobErrorCode = 'timeout' | 'busy' | 'ai_failed' | 'ai_not_configured' | 'unreadable' | 'nothing_found' | 'invalid' | 'lost'

/** What a page is told about a job. Never the model's words, an error's text or a stack. */
export interface SetupJobView<K extends SetupJobKind = SetupJobKind> {
  id: string
  kind: K
  status: SetupJobStatus
  /** Where the job belongs on the page that asked for it, so a reload finds it again */
  slot: string | null
  result: SetupJobResults[K] | null
  error: { code: SetupJobErrorCode; message: string } | null
  createdAt: string
}

// ───────────────────────────── limits ─────────────────────────────

/**
 * The worst case of one job, by these numbers: its input in 8 parts, 4 at a time, is two rounds;
 * a round is at most one call and its retry (75 s + 45 s); reading a website or a document first
 * is at most 50 s. 2 x 120 + 50 = 290 s, inside what the page waits (5 minutes) and far inside the
 * queue consumer's own limit. A typical job is one call of 5 to 20 seconds.
 */
export const SETUP_JOB_LIMITS = {
  /** The page asks for a job's state this often */
  pollEveryMs: 2_000,
  /** After this long the page stops waiting and offers "Try again" (the job itself is bounded well inside it) */
  pageGivesUpAfterMs: 5 * 60_000,
  /**
   * One try of an AI call is given this long IN ALL, then really stopped: the request itself, and any
   * waiting for a busy provider in front of it. The one retry (a faster setting) gets `retryTimeoutMs`.
   */
  callTimeoutMs: 75_000,
  retryTimeoutMs: 45_000,
  /** How many parts of one job are sent to the model at the same time */
  partsAtOnce: 4,
  /** A job still not finished this long after it was made is answered as failed ("lost"), whatever its row says */
  lostAfterMs: 7 * 60_000,
  /** Rows are deleted after this many days */
  keepDays: 7,
  /** The queue tries a job that could not even be started this many times */
  deliveries: 3,
} as const

export const SETUP_INPUT_LIMITS = {
  /** A description typed or pasted ("Describe your pricing", "describe your services") */
  descriptionChars: 20_000,
  /** A price list longer than either of these is compiled in sections of at most this size */
  sectionLines: 25,
  sectionChars: 5_000,
  maxSections: 8,
  /** A website: pages read, characters kept of each, characters sent in one AI call, calls at most */
  sitePages: 12,
  sitePageChars: 12_000,
  siteGroupChars: 18_000,
  siteGroups: 8,
  /** A document: pages read, pages in one AI call, characters in one AI call, calls at most */
  documentPages: 40,
  documentGroupPages: 5,
  documentGroupChars: 18_000,
  documentGroups: 8,
  /** A document with no text of its own (a scan, a picture) is sent whole, up to this size */
  documentScanBytes: 7_000_000,
  /** An instruction typed to change a draft, and the draft it changes */
  refineMessageChars: 2_000,
  configChars: 120_000,
  /** A service's name and description, for a draft */
  nameChars: 200,
  serviceDescriptionChars: 4_000,
} as const

// ───────────────────────────── what a business is told ─────────────────────────────

const TRY_AGAIN = 'Nothing was saved. Try again.'

export const SETUP_JOB_MESSAGES: Record<SetupJobErrorCode, string> = {
  timeout: `This took longer than it should. ${TRY_AGAIN}`,
  busy: 'It is very busy just now, and this could not be done. Nothing was saved. Try again in a minute.',
  ai_failed: `We could not work that out just now. ${TRY_AGAIN}`,
  ai_not_configured: `This is not available right now. ${TRY_AGAIN}`,
  unreadable: `We could not read that. ${TRY_AGAIN}`,
  nothing_found: 'We found nothing to use there. Try describing it in your own words instead.',
  invalid: 'Something in that request was not right. Check it and try again.',
  lost: `We lost track of this. ${TRY_AGAIN}`,
}

/** What the page says while a job of each kind works, step by step (the steps follow the clock) */
export const SETUP_JOB_STEPS: Record<SetupJobKind, readonly string[]> = {
  compile: ['Reading your prices…', 'Making questions…', 'Checking…'],
  site_services: ['Reading your website…', 'Finding your services…', 'Checking…'],
  document_services: ['Reading your document…', 'Finding your services…', 'Checking…'],
  document_pricing: ['Reading your document…', 'Finding the prices…', 'Checking…'],
  draft: ['Drafting your service…', 'Checking…'],
  refine: ['Making the change…', 'Checking…'],
}

/** The step to show after `elapsedMs` of waiting: a new one every 8 seconds, the last one held */
export function setupJobStep(kind: SetupJobKind, elapsedMs: number): string {
  const steps = SETUP_JOB_STEPS[kind]
  return steps[Math.min(steps.length - 1, Math.max(0, Math.floor(elapsedMs / 8_000)))]!
}

/** A job the page should stop waiting for: finished either way */
export const isSetupJobOver = (status: SetupJobStatus): boolean => status === 'done' || status === 'failed'

/**
 * What a job's row means NOW. A job that is still "queued" or "working" long after it was made was
 * lost (a worker that died mid-run, a queue that never delivered): it is answered as failed, with
 * the plain "lost" message, so no page waits for ever.
 */
export function settledStatus(status: SetupJobStatus, createdAt: string | Date, now: number = Date.now()): SetupJobStatus {
  if (isSetupJobOver(status)) return status
  const made = typeof createdAt === 'string' ? Date.parse(createdAt) : createdAt.getTime()
  return Number.isFinite(made) && now - made > SETUP_JOB_LIMITS.lostAfterMs ? 'failed' : status
}

// ───────────────────────────── the queue message ─────────────────────────────

export interface SetupQueueJob {
  kind: 'setup_job'
  jobId: string
  tenantId: string
}

const ID = /^[A-Za-z0-9_-]{6,80}$/

export function isSetupQueueJob(body: unknown): body is SetupQueueJob {
  const job = body as Partial<SetupQueueJob> | null
  return !!job && job.kind === 'setup_job' && typeof job.jobId === 'string' && ID.test(job.jobId) && typeof job.tenantId === 'string' && ID.test(job.tenantId)
}

/** A page's own name for one press of a button, so pressing twice (or a retried request) makes one job */
export const isRequestKey = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(value)

/** Where a job belongs on a page: letters, digits and a few marks, kept short */
export const cleanSlot = (value: unknown): string | null => (typeof value === 'string' && /^[A-Za-z0-9_:.-]{1,120}$/.test(value) ? value : null)

// ───────────────────────────── splitting a long input (item 6) ─────────────────────────────

export interface TextSection {
  text: string
  lines: number
}

/**
 * A price list, in sections. A short one is one section. A long one is cut at its own blank
 * lines (a price list's headings sit above their lines), then packed into sections of at most
 * `sectionLines` lines and `sectionChars` characters; a block longer than that by itself is cut by
 * line. Every section after the first also starts with the list's opening lines, marked as
 * context: a list often says what its prices are per ("all prices per window") once, at the top.
 * Never more than `maxSections`: what is past that stays in the last section, which the model's
 * own limits then deal with (and the result names what was left out).
 */
export function splitPriceList(text: string, limits: { sectionLines: number; sectionChars: number; maxSections: number } = SETUP_INPUT_LIMITS): TextSection[] {
  const clean = text.replace(/\r\n?/g, '\n').trim()
  const countLines = (part: string) => part.split('\n').filter((line) => line.trim().length > 0).length
  if (countLines(clean) <= limits.sectionLines && clean.length <= limits.sectionChars) return [{ text: clean, lines: countLines(clean) }]

  // blocks: runs of lines between blank lines; a block too long by itself is cut by line
  const blocks: string[] = []
  for (const block of clean.split(/\n\s*\n/)) {
    const lines = block.split('\n').filter((line) => line.trim().length > 0)
    let run: string[] = []
    let size = 0
    for (const line of lines) {
      if (run.length > 0 && (run.length >= limits.sectionLines || size + line.length + 1 > limits.sectionChars)) {
        blocks.push(run.join('\n'))
        run = []
        size = 0
      }
      run.push(line.slice(0, limits.sectionChars))
      size += line.length + 1
    }
    if (run.length > 0) blocks.push(run.join('\n'))
  }

  const sections: string[] = []
  let current: string[] = []
  let lines = 0
  let chars = 0
  for (const block of blocks) {
    const blockLines = countLines(block)
    const full = current.length > 0 && (lines + blockLines > limits.sectionLines || chars + block.length + 2 > limits.sectionChars)
    if (full && sections.length < limits.maxSections - 1) {
      sections.push(current.join('\n\n'))
      current = []
      lines = 0
      chars = 0
    }
    current.push(block)
    lines += blockLines
    chars += block.length + 2
  }
  if (current.length > 0) sections.push(current.join('\n\n'))
  if (sections.length <= 1) return [{ text: clean, lines: countLines(clean) }]

  const opening = sections[0]!.split('\n').filter((line) => line.trim().length > 0).slice(0, 3).join('\n')
  return sections.map((section, index) => {
    const withContext = index === 0 ? section : `[The list opens with these lines. They are context only: they are compiled with part 1, do not compile them again.]\n${opening}\n\n[This part:]\n${section}`
    return { text: withContext, lines: countLines(section) }
  })
}

export interface PageText {
  /** A page's address, or "page 3" of a document */
  url: string
  text: string
}

/**
 * Pages in groups, one AI call a group: each page cut to `pageChars`, pages packed while a group
 * stays under `groupChars` (and `groupPages` pages, when given), never more than `maxGroups` groups.
 * Pages past the last group are named in `left`, so the result can say what was not read.
 */
export function groupPages(pages: readonly PageText[], limits: { pageChars: number; groupChars: number; maxGroups: number; groupPages?: number }): { groups: PageText[][]; left: string[] } {
  const groups: PageText[][] = []
  const left: string[] = []
  let current: PageText[] = []
  let size = 0
  for (const page of pages) {
    const text = page.text.trim().slice(0, limits.pageChars)
    if (!text) continue
    const full = current.length > 0 && (size + text.length > limits.groupChars || (limits.groupPages !== undefined && current.length >= limits.groupPages))
    if (full) {
      groups.push(current)
      current = []
      size = 0
    }
    if (groups.length >= limits.maxGroups) {
      left.push(page.url)
      continue
    }
    current.push({ url: page.url, text })
    size += text.length
  }
  if (current.length > 0 && groups.length < limits.maxGroups) groups.push(current)
  else for (const page of current) left.push(page.url)
  return { groups, left }
}

// ───────────────────────────── the business's own words (item 10) ─────────────────────────────

/**
 * What a service's prices were made from, kept with the service (`services.pricing_source_json`)
 * and shown on its pricing page as "What you told us". On 30 Nov 2026 a business typed its prices,
 * the compile timed out, and the words were gone: they were held nowhere.
 */
export interface PricingSource {
  kind: 'typed' | 'website' | 'document'
  /** What the business typed or pasted, as typed */
  text?: string
  /** The website the service was read from, and the pages read */
  url?: string
  pages?: string[]
  /** The document the prices were read from */
  assetId?: string
  fileName?: string
  /** When it was given (ISO) */
  at: string
  /** Whether prices were made from it: false when the pricing step failed, timed out or was skipped */
  compiled: boolean
}

export const PRICING_SOURCE_TEXT_MAX = SETUP_INPUT_LIMITS.descriptionChars

/** A pricing source as it may be saved: known kind, bounded text, nothing else carried along. Null when it is not one. */
export function cleanPricingSource(value: unknown): PricingSource | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Partial<PricingSource>
  if (raw.kind !== 'typed' && raw.kind !== 'website' && raw.kind !== 'document') return null
  const text = typeof raw.text === 'string' ? raw.text.slice(0, PRICING_SOURCE_TEXT_MAX) : undefined
  const url = typeof raw.url === 'string' ? raw.url.slice(0, 300) : undefined
  if (raw.kind === 'typed' && !text?.trim()) return null
  if (raw.kind === 'website' && !url?.trim() && !text?.trim()) return null
  if (raw.kind === 'document' && typeof raw.assetId !== 'string') return null
  const at = typeof raw.at === 'string' && Number.isFinite(Date.parse(raw.at)) ? raw.at : new Date().toISOString()
  return {
    kind: raw.kind,
    ...(text !== undefined && { text }),
    ...(url !== undefined && { url }),
    ...(Array.isArray(raw.pages) && { pages: raw.pages.filter((p): p is string => typeof p === 'string').slice(0, 20).map((p) => p.slice(0, 300)) }),
    ...(typeof raw.assetId === 'string' && { assetId: raw.assetId.slice(0, 80) }),
    ...(typeof raw.fileName === 'string' && { fileName: raw.fileName.slice(0, 200) }),
    at,
    compiled: raw.compiled === true,
  }
}
