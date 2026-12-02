/**
 * DocRaptor API Client
 *
 * Converts HTML to PDF using the DocRaptor service.
 * https://docraptor.com/documentation
 *
 * T-225 (D3): on the live site a PDF is a real document or it is not made. With no
 * DOCRAPTOR_API_KEY this client used to fall back to the service's free test mode, whose
 * documents carry a watermark, and it did so silently: a key left out of the live site's settings
 * meant customers were handed watermarked test documents and nobody was told. Now, in production
 * (VERCEL_ENV=production):
 *   - no key: PDFs are "not set up" (`isDocRaptorConfigured()` is false, so every caller shows what
 *     it always showed for that), an error is logged and the owner is alerted;
 *   - a key: real documents, always. DOCRAPTOR_TEST_MODE is not read there.
 * Anywhere else (a developer's machine, the checks, a preview) test documents are made exactly as
 * before: with no key, or with DOCRAPTOR_TEST_MODE=true.
 *
 * T-225 (D2): each request has a time limit and a busy or failing service (no answer, 429, 5xx)
 * is asked once more. A document that still could not be made is logged and the owner is alerted.
 */
import type { OpsAlert } from '@qolumns/shared'

const DOCRAPTOR_API_URL = 'https://docraptor.com/docs'

/**
 * How long the service has to make one document, and the wait before the one second try. A large
 * quote takes it a few seconds; the routes that make a PDF may run for 60. Two tries and the wait
 * between them are 50.5 seconds at most, where before there was no limit at all.
 */
export const DOCRAPTOR_TIMEOUT_MS = 25_000
export const DOCRAPTOR_RETRY_WAIT_MS = 500

type Env = Record<string, string | undefined>

export interface DocRaptorOptions {
  /** Document name (for reference, not the filename) */
  name: string
  /** HTML content to convert */
  html: string
  /** Use test mode (free, watermarked). Never honoured in production. */
  test?: boolean
  /** Page size: 'A4', 'Letter', etc. */
  pageSize?: string
  /** Page orientation: 'portrait' or 'landscape' */
  orientation?: 'portrait' | 'landscape'
}

export interface DocRaptorResult {
  success: boolean
  pdf?: Buffer
  error?: string
}

export interface DocRaptorSetup {
  /** Can a document be made here at all? */
  configured: boolean
  /** Are documents test documents (free, watermarked)? Never true in production. */
  testMode: boolean
  production: boolean
  /** The live site has no key: an error, never a test document */
  missingInProduction: boolean
}

/** What the settings say, read when asked (not once at start-up). Pure; no value of a setting is in the answer. */
export function docRaptorSetup(env: Env = process.env): DocRaptorSetup {
  const hasKey = Boolean(env.DOCRAPTOR_API_KEY)
  const production = env.VERCEL_ENV === 'production'
  if (production) return { configured: hasKey, testMode: false, production, missingInProduction: !hasKey }
  // Use test mode when no API key or explicitly set
  return { configured: true, testMode: env.DOCRAPTOR_TEST_MODE === 'true' || !hasKey, production, missingInProduction: false }
}

/** Said once per server instance, not on every page that asks whether PDFs are set up */
let missingKeySaid = false

function sayKeyIsMissing(): void {
  if (missingKeySaid) return
  missingKeySaid = true
  console.error('[PDF] DOCRAPTOR_API_KEY is not set on the live site: no PDF is made (a test document is never given in its place)')
  void raisePdfAlert({ kind: 'pdf_failed', details: { Why: 'DOCRAPTOR_API_KEY is not set on the live site', Result: 'no PDF is made' } })
}

/** The owner's alert about PDFs. Started, never waited for; never throws. */
async function raisePdfAlert(alert: OpsAlert): Promise<void> {
  try {
    const { alertInBackground } = await import('./ops-alert')
    alertInBackground(alert)
  } catch {
    /* an alert never fails its caller */
  }
}

/** Test hook: forget that the missing key was said */
export function resetDocRaptorForTesting(): void {
  missingKeySaid = false
}

/**
 * Check if DocRaptor is configured. On the live site that needs the key (and its absence is said
 * and alerted, once per server instance); anywhere else it is always true, as it was.
 */
export function isDocRaptorConfigured(): boolean {
  const setup = docRaptorSetup()
  if (setup.missingInProduction) sayKeyIsMissing()
  return setup.configured
}

/** One request's answer, and whether asking again could help */
interface PdfTry {
  result: DocRaptorResult
  transient: boolean
  /** `HTTP 503`, or an error's name */
  what: string
}

async function requestPdf(apiKey: string, options: DocRaptorOptions, test: boolean): Promise<PdfTry> {
  try {
    const response = await fetch(DOCRAPTOR_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${Buffer.from(apiKey + ':').toString('base64')}`,
      },
      body: JSON.stringify({
        user_credentials: apiKey,
        doc: {
          name: options.name,
          document_type: 'pdf',
          document_content: options.html,
          test,
          prince_options: {
            media: 'print',
            baseurl: process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000',
          },
        },
      }),
      signal: AbortSignal.timeout(DOCRAPTOR_TIMEOUT_MS),
    })

    if (!response.ok) {
      const errorText = await response.text()
      console.error('DocRaptor error:', response.status, errorText)
      return {
        result: { success: false, error: `DocRaptor API error: ${response.status} - ${errorText}` },
        // busy (429) or a fault of the service's own (5xx); any other answer refuses this document, and asking again changes nothing
        transient: response.status === 429 || response.status >= 500,
        what: `HTTP ${response.status}`,
      }
    }

    const arrayBuffer = await response.arrayBuffer()
    return { result: { success: true, pdf: Buffer.from(arrayBuffer) }, transient: false, what: 'made' }
  } catch (error) {
    // no answer: no connection, or the time limit above
    const name = error instanceof Error && error.name ? error.name : 'unknown error'
    console.error('DocRaptor request failed:', name)
    return { result: { success: false, error: error instanceof Error ? error.message : 'Unknown error' }, transient: true, what: name }
  }
}

/**
 * Generate a PDF from HTML using DocRaptor
 */
export async function generatePdf(options: DocRaptorOptions): Promise<DocRaptorResult> {
  const setup = docRaptorSetup()
  if (setup.missingInProduction) {
    sayKeyIsMissing()
    return { success: false, error: 'PDF generation is not configured' }
  }
  const apiKey = process.env.DOCRAPTOR_API_KEY || 'YOUR_API_KEY_HERE' // DocRaptor allows test mode without key
  // on the live site a document is never a test document, whatever the caller or the settings ask
  const test = setup.production ? false : (options.test ?? setup.testMode)

  let last = await requestPdf(apiKey, options, test)
  let tries = 1
  if (!last.result.success && last.transient) {
    console.warn(`[PDF] the document was not made (${last.what}); asking once more`)
    await new Promise((resolve) => setTimeout(resolve, DOCRAPTOR_RETRY_WAIT_MS))
    last = await requestPdf(apiKey, options, test)
    tries = 2
  }
  if (!last.result.success) {
    console.error(`[PDF] not made: ${last.what}${tries > 1 ? ' (after a second try)' : ''}`)
    await raisePdfAlert({ kind: 'pdf_failed', details: { Why: 'the PDF service did not make a document', Result: last.what, Tries: tries } })
  }
  return last.result
}
