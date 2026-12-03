/**
 * T-204: making a quote's PDF, in one place.
 *
 * Until now only the business could make one (Quotes → "Download PDF"), and
 * the customer's page offered a PDF only if the business happened to have made
 * it. The customer's own "Download PDF" needs the same document without that
 * step, so the making moved here: the dashboard's route and the customer's
 * public route both call `makeQuotePdf`.
 *
 * A PDF is made once and kept (`quotes.pdf_asset_id`). Anything that changes
 * the price clears that column (an edit saved in the dashboard, a service
 * added or removed), so the next download makes a new one.
 *
 * T-224: when a new one is made, the quote's earlier PDFs are removed from
 * storage (`removeOldQuotePdfs`). They used to stay for ever: each one is the
 * document for a price the quote no longer has, and nothing points at it.
 *
 * Who may have it is not decided here: the routes ask the shared rules
 * (`canDownloadQuotePdf`, `customerCanDownloadPdf`) before they call this.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { DEFAULT_PRIMARY_COLOR, customerRoomScanView, roomScanOfAnswers } from '@qolumns/shared'
import { regionFor, resolveCountryContext } from '@qolumns/shared/src/countries'
import type { QuotePricing, QuoteContent, TenantBranding, TenantTemplate } from '@qolumns/shared'
import { generatePdf, isDocRaptorConfigured } from '@/lib/docraptor'
import { generateQuotePdfHtml, type QuotePdfData } from '@/lib/pdf-template'
import { customerTerms } from '@/lib/quote-terms'
import { uploadToR2, generateDownloadUrl, isR2Configured, deleteFromR2 } from '@/lib/r2'
import { ownLogoKey } from '@/lib/tenant-assets'

/** Can a PDF be made and kept here at all? (The customer's page offers the button only then.) */
export function quotePdfCanBeMade(): boolean {
  return isDocRaptorConfigured() && isR2Configured()
}

export type MadeQuotePdf =
  | { ok: true; pdf: Buffer; fileName: string; assetId: string | null; r2Key: string | null }
  | { ok: false; status: number; code: 'QUOTE_NOT_FOUND' | 'PDF_NOT_CONFIGURED' | 'PDF_GENERATION_FAILED'; message: string }

/** T-193: the scan stored with the quote's request, as the customer sees it */
function pdfRoomScan(quote: { quote_requests?: unknown; content_json?: unknown }, tenant: { region?: string | null; country?: string | null; unit_system?: string | null }): Pick<QuotePdfData, 'roomScan'> {
  const request = ((r: unknown) => (Array.isArray(r) ? r[0] : r))(quote.quote_requests) as { job_answers?: unknown } | null
  const scan = roomScanOfAnswers(request?.job_answers)
  if (!scan) return {}
  const region = resolveCountryContext(tenant)
  return { roomScan: customerRoomScanView(scan, region.unitSystem, region.locale, { takeoff: (quote.content_json as { takeoff?: unknown } | null)?.takeoff ?? [] }) }
}

/** Where a quote's PDFs are stored: `<business>/pdfs/<quote>-<when it was made>.pdf` */
export const quotePdfKeyPrefix = (ownerId: string, quoteId: string): string => `${ownerId}/pdfs/${quoteId}-`

/** Is this stored key one of this quote's PDFs made here? The whole key is checked: the prefix, a number, ".pdf". */
export function isQuotePdfKey(key: unknown, ownerId: string, quoteId: string): key is string {
  const prefix = quotePdfKeyPrefix(ownerId, quoteId)
  return typeof key === 'string' && key.startsWith(prefix) && /^[0-9]+[.]pdf$/.test(key.slice(prefix.length))
}

/** A value as a LIKE pattern that matches only itself (`%`, `_` and the escape sign are ordinary letters in it) */
const likeLiteral = (value: string): string => value.replace(/[\\%_]/g, (sign) => `\\${sign}`)

/** When a quote's PDF was made, read from its key (the number in it is the time it was stored). Null for any other key. */
export function quotePdfMadeAt(key: unknown, ownerId: string, quoteId: string): number | null {
  if (!isQuotePdfKey(key, ownerId, quoteId)) return null
  const at = Number(key.slice(quotePdfKeyPrefix(ownerId, quoteId).length).replace(/[.]pdf$/, ''))
  return Number.isSafeInteger(at) && at > 0 ? at : null
}

/** The most old PDFs removed in one go (a quote has one or two; what is left goes the next time) */
const OLD_PDFS_PER_RUN = 50

/**
 * A PDF made less than this long before the new one is left alone. Two people can ask for the same
 * quote's PDF in the same moment (the business and its customer): each makes one, and neither may
 * remove the other's while it is being handed over. Making one takes seconds and a request is
 * stopped after a minute, so two minutes covers it. What is left is removed the next time.
 */
export const OLD_PDF_MARGIN_MS = 2 * 60 * 1000

/**
 * T-224: remove the PDFs a quote had before the one just made: each stored
 * object, then its row. Returns how many went.
 *
 * Called only after the new PDF is stored, has its row, and the quote points
 * at it. What may go is decided narrowly:
 *   - only this business's rows of type "pdf" whose key is exactly this
 *     quote's (`isQuotePdfKey`), so never a photo, a document or a logo;
 *   - never the PDF just made (not its row, not its key), and never one made
 *     within two minutes of it (`OLD_PDF_MARGIN_MS`): that one may be another
 *     request's, being handed over right now;
 *   - never a row that any quote still points at (`quotes.pdf_asset_id`,
 *     which is the only thing that can point at a PDF's row).
 *
 * The object goes first and the row after it, as the daily clean-up does: if
 * storage fails the row stays, and the next PDF made for this quote tries
 * again. It never throws and never fails the PDF that was just made: a miss
 * is logged with the quote's id and nothing else (no key, no address).
 */
export async function removeOldQuotePdfs(
  supabase: SupabaseClient,
  made: { tenantId: string; quoteId: string; keepAssetId: string; keepKey: string },
  deleteObjects: (keys: string[]) => Promise<number> = deleteFromR2
): Promise<number> {
  const { tenantId, quoteId, keepAssetId, keepKey } = made
  try {
    // the new PDF's own key says when it was made; without that nothing can be called "older"
    const newMadeAt = quotePdfMadeAt(keepKey, tenantId, quoteId)
    if (newMadeAt === null) return 0
    const { data: rows, error: readError } = await supabase
      .from('assets')
      .select('id, r2_key')
      .eq('tenant_id', tenantId)
      .eq('type', 'pdf')
      .like('r2_key', `${likeLiteral(quotePdfKeyPrefix(tenantId, quoteId))}%`)
      .neq('id', keepAssetId)
      .limit(OLD_PDFS_PER_RUN)
    if (readError) throw new Error('read')
    // older than the new one by the margin; a key that is not this quote's PDF has no time and is never touched
    const before = newMadeAt - OLD_PDF_MARGIN_MS
    const older = ((rows ?? []) as Array<{ id: string; r2_key: string | null }>).filter((row) => {
      const madeAt = quotePdfMadeAt(row.r2_key, tenantId, quoteId)
      return typeof row.id === 'string' && row.id !== keepAssetId && row.r2_key !== keepKey && madeAt !== null && madeAt <= before
    })
    if (older.length === 0) return 0

    const { data: pointing, error: pointingError } = await supabase.from('quotes').select('pdf_asset_id').in('pdf_asset_id', older.map((row) => row.id))
    if (pointingError) throw new Error('read')
    const inUse = new Set(((pointing ?? []) as Array<{ pdf_asset_id: string | null }>).map((row) => row.pdf_asset_id))
    const gone = older.filter((row) => !inUse.has(row.id))
    if (gone.length === 0) return 0

    await deleteObjects(gone.map((row) => row.r2_key as string))
    const { error: deleteError } = await supabase.from('assets').delete().in('id', gone.map((row) => row.id)).eq('tenant_id', tenantId).eq('type', 'pdf')
    if (deleteError) throw new Error('delete')
    return gone.length
  } catch (error) {
    console.error('[PDF] an older PDF could not be removed, quote:', quoteId, error instanceof Error ? error.name : 'unknown error')
    return 0
  }
}

/** The file's name: what the business's and the customer's download are both called */
export function quotePdfFileName(quoteId: string): string {
  return `Quote-${quoteId}.pdf`
}

/**
 * Make the PDF for a quote, store it and record it on the quote.
 *
 * `supabase` decides what can be read: the signed-in business's client (its
 * own rows only) or the admin client after a quote link's token was checked.
 * `tenantId`, when given, must own the quote. With no storage configured
 * (a development machine) the document is still returned, unsaved.
 */
export async function makeQuotePdf(supabase: SupabaseClient, quoteId: string, tenantId?: string): Promise<MadeQuotePdf> {
  let query = supabase
    .from('quotes')
    .select(`
      *,
      tenants!tenant_id (
        id,
        name,
        region,
        country,
        unit_system,
        branding_json,
        template_json,
        default_terms_text
      ),
      services!service_id ( name ),
      quote_requests!quote_request_id ( job_answers )
    `)
    .eq('id', quoteId)
  if (tenantId) query = query.eq('tenant_id', tenantId)
  const { data: quote, error: quoteError } = await query.single()

  if (quoteError || !quote) return { ok: false, status: 404, code: 'QUOTE_NOT_FOUND', message: 'Quote not found' }
  if (!isDocRaptorConfigured()) return { ok: false, status: 503, code: 'PDF_NOT_CONFIGURED', message: 'PDF generation is not configured' }

  const tenant = quote.tenants as {
    id: string
    name: string
    region?: string | null
    country?: string | null
    unit_system?: string | null
    branding_json: TenantBranding | null
    template_json: TenantTemplate | null
    default_terms_text?: string | null
  }

  const branding: TenantBranding = {
    logoAssetId: null,
    primaryColor: DEFAULT_PRIMARY_COLOR,
    footerNotes: null,
    ...(tenant.branding_json || {}),
  }

  const template: TenantTemplate = {
    showLineItems: true,
    includeAssumptions: true,
    includeExclusions: true,
    validityDays: 30,
    ...(tenant.template_json || {}),
  }

  const pricing = quote.pricing_json as QuotePricing
  const content = quote.content_json as QuoteContent
  const customer = quote.customer_json as { name: string; email: string; phone?: string }

  let validUntil: string | undefined
  if (template.validityDays && quote.created_at) {
    const createdDate = new Date(quote.created_at)
    createdDate.setDate(createdDate.getDate() + template.validityDays)
    validUntil = createdDate.toISOString()
  }

  let logoUrl: string | undefined
  if (branding.logoAssetId && isR2Configured()) {
    // T-221: the logo is this business's own image, looked up by the business as well as by its id
    const logoKey = await ownLogoKey(supabase, tenant.id, branding.logoAssetId)
    if (logoKey) logoUrl = await generateDownloadUrl(logoKey)
  }

  const pdfData: QuotePdfData = {
    quoteId: quote.id,
    businessName: tenant.name,
    logoUrl,
    branding,
    template,
    customer,
    pricing,
    content,
    createdAt: quote.created_at,
    validUntil,
    locale: regionFor(tenant.region, tenant.country).locale, // T-133; T-226: by country
    // T-179: the first section's heading on a combined quote
    serviceName: (quote.services as { name?: string } | null)?.name,
    // T-193: the room scan's sizes and floor plans, in the business's units
    ...pdfRoomScan(quote, tenant),
    // T-201: the business's "Default Terms & Conditions", when it has any
    terms: customerTerms(tenant.default_terms_text),
  }

  const result = await generatePdf({ name: `Quote-${quoteId}`, html: generateQuotePdfHtml(pdfData) })
  if (!result.success || !result.pdf) {
    console.error('PDF generation failed:', result.error)
    return { ok: false, status: 500, code: 'PDF_GENERATION_FAILED', message: result.error || 'Failed to generate PDF' }
  }

  const fileName = quotePdfFileName(quoteId)
  if (!isR2Configured()) {
    // Development without storage: the caller may still hand the document back
    console.warn('[PDF] R2 not configured: the PDF is not stored')
    return { ok: true, pdf: result.pdf, fileName, assetId: null, r2Key: null }
  }

  const ownerId = (quote.tenant_id as string | null) ?? tenant.id
  const r2Key = `${ownerId}/pdfs/${quoteId}-${Date.now()}.pdf`
  try {
    await uploadToR2(r2Key, result.pdf, 'application/pdf')
  } catch (error) {
    // made, but it could not be stored: nothing can be handed over, and nothing is recorded
    console.error('PDF storage failed:', error instanceof Error ? error.name : 'unknown error')
    return { ok: false, status: 500, code: 'PDF_GENERATION_FAILED', message: 'The PDF could not be stored' }
  }

  const { data: asset, error: assetError } = await supabase
    .from('assets')
    .insert({
      tenant_id: ownerId,
      type: 'pdf',
      file_name: fileName,
      content_type: 'application/pdf',
      size_bytes: result.pdf.length,
      r2_key: r2Key,
    })
    .select()
    .single()

  if (assetError || !asset) {
    // The document is in storage and can be handed over now; it is simply made again next time
    console.error('Failed to create PDF asset record:', assetError)
    return { ok: true, pdf: result.pdf, fileName, assetId: null, r2Key }
  }

  // Recorded only on the version it was made from: a price saved in the meantime keeps no stale PDF
  let record = supabase.from('quotes').update({ pdf_asset_id: asset.id }).eq('id', quoteId).eq('tenant_id', ownerId)
  if (typeof quote.version === 'number') record = record.eq('version', quote.version)
  const { data: recorded, error: recordError } = await record.select('id')
  // T-224: the quote now points at the new PDF, so the ones it had before can go. Not when it was not
  // recorded (the price was saved again in the meantime, or the write failed): then nothing is removed,
  // and the next PDF made for this quote clears up, this one included.
  if (!recordError && (recorded ?? []).length > 0) {
    await removeOldQuotePdfs(supabase, { tenantId: ownerId, quoteId, keepAssetId: asset.id as string, keepKey: r2Key })
  }
  return { ok: true, pdf: result.pdf, fileName, assetId: asset.id as string, r2Key }
}
