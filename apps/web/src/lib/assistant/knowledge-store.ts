/**
 * T-216: what a business has given her to learn from, kept. Server only.
 *
 * Three tables, each row a business's own (`tenant_id` is in every question and every write):
 *   assistant_sources       the website, and each uploaded document, with its state
 *   assistant_source_texts  the text read from each page or document: what a look-up searches
 *   assistant_facts         short facts, used on a call only once the business has confirmed them
 *
 * A document's file is private in storage and goes when its row goes, with its text and every
 * fact drawn only from it (knowledge-rules.ts `withoutSource`). Reading a source never confirms
 * anything: what is drawn from it is kept unconfirmed.
 *
 * Nothing of a page's or a file's text is logged.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { ASSISTANT_KNOWLEDGE, type AssistantFactTopic } from '@qolumns/shared'
import { deleteFromR2, generateUploadUrl, isR2Configured, readObject } from '@/lib/r2'
import { checkUpload, claimedKind, storedType } from './file-rules'
import { drawFacts } from './knowledge-model'
import { readDocument, readSite } from './knowledge-read'
import { corpusFor, factsForHer, hashOf, looksLikePrice, mergeLearned, notesForHer, oneLine, sourceWords, topicOf, withoutSource, type Corpus, type Fact, type FactSource, type StoredText } from './knowledge-rules'
import { siteName } from './site-rules'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

export interface SourceRow {
  id: string
  tenant_id: string
  kind: 'website' | 'document'
  name: string
  url: string | null
  r2_key: string | null
  content_type: string | null
  size_bytes: number | null
  state: 'waiting' | 'reading' | 'done' | 'failed'
  reason: string | null
  pages_done: number
  pages_total: number
  text_chars: number
  read_at: string | null
  learned_at: string | null
  created_at: string
}

interface FactRow {
  id: string
  topic: string
  body: string
  origin: string
  sources_json: unknown
  is_price: boolean
  confirmed: boolean
  drawn_body: string | null
  dismissed_at: string | null
}

const SOURCE_COLUMNS = 'id, tenant_id, kind, name, url, r2_key, content_type, size_bytes, state, reason, pages_done, pages_total, text_chars, read_at, learned_at, created_at'
const FACT_COLUMNS = 'id, topic, body, origin, sources_json, is_price, confirmed, drawn_body, dismissed_at'

const factOf = (row: FactRow): Fact => ({
  id: row.id,
  topic: topicOf(row.topic),
  body: row.body,
  origin: row.origin === 'business' ? 'business' : 'learned',
  sources: Array.isArray(row.sources_json) ? (row.sources_json as FactSource[]).filter((s) => typeof s?.sourceId === 'string' && typeof s?.label === 'string') : [],
  isPrice: row.is_price === true,
  confirmed: row.confirmed === true,
  drawnBody: row.drawn_body,
  dismissed: Boolean(row.dismissed_at),
})

export async function listSources(db: Db, tenantId: string): Promise<SourceRow[]> {
  const { data, error } = await db.from('assistant_sources').select(SOURCE_COLUMNS).eq('tenant_id', tenantId).order('created_at', { ascending: true }).limit(40)
  if (error) throw new Error(`assistant sources: ${error.message}`)
  return (data ?? []) as SourceRow[]
}

export async function sourceById(db: Db, tenantId: string, id: string): Promise<SourceRow | null> {
  const { data } = await db.from('assistant_sources').select(SOURCE_COLUMNS).eq('tenant_id', tenantId).eq('id', id).maybeSingle()
  return (data as SourceRow | null) ?? null
}

/**
 * A business's facts, oldest first. The ones it deleted are left out unless `all` is asked for:
 * they are kept only so that reading their source again does not bring them back.
 */
export async function listFacts(db: Db, tenantId: string, { all = false }: { all?: boolean } = {}): Promise<Fact[]> {
  let query = db.from('assistant_facts').select(FACT_COLUMNS).eq('tenant_id', tenantId).order('created_at', { ascending: true }).limit(600)
  if (!all) query = query.is('dismissed_at', null)
  const { data, error } = await query
  if (error) throw new Error(`assistant facts: ${error.message}`)
  return ((data ?? []) as FactRow[]).map(factOf)
}

/** The stored text of a business, as read: every page and document that is done */
export async function storedTexts(db: Db, tenantId: string, sourceId?: string): Promise<StoredText[]> {
  let query = db.from('assistant_source_texts').select('source_id, label, body, position, assistant_sources!inner(kind, state)').eq('tenant_id', tenantId).order('position', { ascending: true }).limit(200)
  if (sourceId) query = query.eq('source_id', sourceId)
  const { data, error } = await query
  if (error) throw new Error(`assistant texts: ${error.message}`)
  return ((data ?? []) as unknown as Array<{ source_id: string; label: string; body: string; assistant_sources: { kind: 'website' | 'document' } | Array<{ kind: 'website' | 'document' }> }>).map((row) => ({
    sourceId: row.source_id,
    kind: (Array.isArray(row.assistant_sources) ? row.assistant_sources[0]?.kind : row.assistant_sources?.kind) ?? 'document',
    label: row.label,
    body: row.body,
  }))
}

/** What she is given as a call starts, and whether there is anything for a look-up to search */
export interface CallKnowledge {
  facts: Array<{ topic: AssistantFactTopic; body: string }>
  notes: string
  canLookUp: boolean
}

/** A business's knowledge for one call: its confirmed facts and notes under their caps. Never throws: a call starts without it. */
export async function loadKnowledge(db: Db, tenantId: string, notes: string | null | undefined): Promise<CallKnowledge> {
  try {
    const [facts, texts] = await Promise.all([listFacts(db, tenantId), db.from('assistant_source_texts').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId)])
    return { facts: factsForHer(facts).used.map((f) => ({ topic: f.topic, body: f.body })), notes: notesForHer(notes).text, canLookUp: (texts.count ?? 0) > 0 }
  } catch (error) {
    console.error('[Assistant] knowledge could not be loaded:', error instanceof Error ? error.name : 'unknown error')
    return { facts: [], notes: notesForHer(notes).text, canLookUp: false }
  }
}

/** The stored text one look-up is given */
export async function lookupCorpus(db: Db, tenantId: string): Promise<Corpus> {
  return corpusFor(await storedTexts(db, tenantId))
}

// ---------- the website ----------

/** The business's website row, made or set back to "reading". One website a business (the table holds it to one). */
export async function startWebsite(db: Db, tenantId: string, url: string): Promise<SourceRow> {
  const name = siteName(url)
  const existing = (await listSources(db, tenantId)).find((s) => s.kind === 'website')
  if (existing) {
    await db.from('assistant_sources').update({ name, url, state: 'reading', reason: null, pages_done: 0, pages_total: 0 }).eq('id', existing.id).eq('tenant_id', tenantId)
    return { ...existing, name, url, state: 'reading', reason: null, pages_done: 0, pages_total: 0 }
  }
  const made = await db.from('assistant_sources').insert({ tenant_id: tenantId, kind: 'website', name, url, state: 'reading' }).select(SOURCE_COLUMNS).single()
  if (made.error || !made.data) throw new Error(`assistant website: ${made.error?.message ?? 'not made'}`)
  return made.data as SourceRow
}

/** Replace a source's stored text with what was just read */
async function keepTexts(db: Db, tenantId: string, sourceId: string, texts: Array<{ label: string; url: string | null; body: string; hash: string }>): Promise<number> {
  await db.from('assistant_source_texts').delete().eq('tenant_id', tenantId).eq('source_id', sourceId)
  if (texts.length > 0) {
    const { error } = await db.from('assistant_source_texts').insert(texts.map((t, position) => ({ tenant_id: tenantId, source_id: sourceId, position, label: t.label, url: t.url, body: t.body, body_hash: t.hash })))
    if (error) throw new Error(`assistant texts: ${error.message}`)
  }
  return texts.reduce((sum, t) => sum + t.body.length, 0)
}

/**
 * Read the business's website into its row: progress as it goes, then the text. A site that
 * cannot be read keeps the text of its last good read and says why. Returns whether anything
 * changed since that last read (a monthly re-read with nothing new learns nothing new).
 */
export async function readWebsite(db: Db, tenantId: string, source: SourceRow, deps: Parameters<typeof readSite>[1] = {}): Promise<{ ok: boolean; changed: boolean }> {
  const progress = async (done: number, total: number): Promise<void> => {
    await db.from('assistant_sources').update({ pages_done: done, pages_total: total }).eq('id', source.id).eq('tenant_id', tenantId)
  }
  const read = await readSite(source.url ?? source.name, { ...deps, onProgress: progress })
  if (!read.ok) {
    await db.from('assistant_sources').update({ state: 'failed', reason: read.reason }).eq('id', source.id).eq('tenant_id', tenantId)
    return { ok: false, changed: false }
  }
  const { data: before } = await db.from('assistant_source_texts').select('body_hash').eq('tenant_id', tenantId).eq('source_id', source.id)
  const old = new Set(((before ?? []) as Array<{ body_hash: string | null }>).map((row) => row.body_hash))
  const changed = read.pages.length !== old.size || read.pages.some((page) => !old.has(page.hash))
  const chars = await keepTexts(db, tenantId, source.id, read.pages.map((page) => ({ label: page.label, url: page.url, body: page.text, hash: page.hash })))
  await db
    .from('assistant_sources')
    .update({ state: 'done', reason: null, pages_done: read.pages.length, pages_total: read.pages.length, text_chars: chars, read_at: new Date().toISOString(), ...(changed && { learned_at: null }) })
    .eq('id', source.id)
    .eq('tenant_id', tenantId)
  return { ok: true, changed }
}

// ---------- documents ----------

const safeName = (name: string) => name.replace(/[^a-zA-Z0-9.-]/g, '_').slice(-80)

/**
 * A document on its way: its row, and the one address its bytes may be sent to. The address is
 * good for exactly that many bytes of exactly that type (storage itself refuses anything else).
 */
export async function addDocument(db: Db, tenantId: string, file: { name: unknown; contentType: unknown; sizeBytes: unknown }): Promise<{ ok: true; id: string; uploadUrl: string; contentType: string } | { ok: false; status: number; message: string }> {
  if (!isR2Configured()) return { ok: false, status: 503, message: 'Uploads are not set up on this server.' }
  const have = (await listSources(db, tenantId)).filter((s) => s.kind === 'document').length
  const check = checkUpload(file, have)
  if (!check.ok) return { ok: false, status: 400, message: check.message }
  const contentType = storedType(check.kind)
  const key = `${tenantId}/assistant/${Date.now()}-${safeName(check.name)}`
  const { data, error } = await db.from('assistant_sources').insert({ tenant_id: tenantId, kind: 'document', name: check.name, r2_key: key, content_type: contentType, size_bytes: check.sizeBytes, state: 'waiting' }).select('id').single()
  if (error || !data) return { ok: false, status: 500, message: 'That could not be saved. Please try again.' }
  return { ok: true, id: (data as { id: string }).id, uploadUrl: await generateUploadUrl(key, contentType, 900, check.sizeBytes), contentType }
}

/** Read an uploaded document from storage into its row: its real kind from its bytes, then its text */
export async function readStoredDocument(db: Db, tenantId: string, source: SourceRow): Promise<{ ok: boolean; reason?: string }> {
  const fail = async (reason: string) => {
    await db.from('assistant_sources').update({ state: 'failed', reason }).eq('id', source.id).eq('tenant_id', tenantId)
    return { ok: false, reason }
  }
  if (source.kind !== 'document' || !source.r2_key) return fail('This is not a document.')
  await db.from('assistant_sources').update({ state: 'reading', reason: null }).eq('id', source.id).eq('tenant_id', tenantId)
  const claimed = claimedKind(source.name, source.content_type ?? '')
  if (!claimed) return fail('This is not a PDF, a Word document (.docx) or a text file.')
  let stored: Awaited<ReturnType<typeof readObject>>
  try {
    stored = await readObject(source.r2_key, ASSISTANT_KNOWLEDGE.documentBytes)
  } catch (error) {
    console.error('[Assistant] a document could not be fetched from storage:', error instanceof Error ? error.name : 'unknown error')
    return fail('We could not open the file. Remove it and upload it again.')
  }
  if (!stored) return fail('The file did not arrive. Remove it and upload it again.')
  if ('tooLarge' in stored) return fail(`The file is larger than ${Math.round(ASSISTANT_KNOWLEDGE.documentBytes / 1024 / 1024)} MB.`)
  const read = await readDocument(stored.bytes, claimed)
  if (!read.ok) return fail(read.reason)
  const chars = await keepTexts(db, tenantId, source.id, [{ label: source.name, url: null, body: read.text, hash: hashOf(read.text) }])
  await db.from('assistant_sources').update({ state: 'done', reason: read.cut ? 'This is a long document: she has the first part of it.' : null, pages_done: 1, pages_total: 1, text_chars: chars, read_at: new Date().toISOString(), learned_at: null }).eq('id', source.id).eq('tenant_id', tenantId)
  return { ok: true }
}

/**
 * Remove a source: its file from storage, its text (with the row), and every fact drawn only
 * from it. A fact drawn from another source as well stays, without this one.
 */
export async function removeSource(db: Db, tenantId: string, source: SourceRow): Promise<{ factsRemoved: number }> {
  // every fact, the deleted ones too: one drawn only from this source has nothing left to be kept for
  const cascade = withoutSource(await listFacts(db, tenantId, { all: true }), source.id)
  if (source.r2_key) {
    // the file first: a row that is gone could no longer say where its file is
    await deleteFromR2([source.r2_key]).catch((error) => console.error('[Assistant] a document could not be deleted from storage:', error instanceof Error ? error.name : 'unknown error'))
  }
  if (cascade.remove.length > 0) await db.from('assistant_facts').delete().eq('tenant_id', tenantId).in('id', cascade.remove)
  for (const fact of cascade.keep) await db.from('assistant_facts').update({ sources_json: fact.sources }).eq('tenant_id', tenantId).eq('id', fact.id)
  const { error } = await db.from('assistant_sources').delete().eq('tenant_id', tenantId).eq('id', source.id)
  if (error) throw new Error(`assistant source: ${error.message}`)
  return { factsRemoved: cascade.remove.length }
}

// ---------- facts ----------

/** The most text of one source the facts are drawn from */
const LEARN_CHARS = 200_000

/**
 * Draw the facts from one source's stored text and keep the new ones, UNCONFIRMED. A fact that
 * is already kept only gains the source. Returns how many new facts there are to confirm; `ok`
 * false means the model could not be asked, and the source can be tried again. A source is learned
 * from once: it is claimed before anything is drawn (and let go again if the model cannot be asked).
 */
export async function learnFrom(db: Db, tenantId: string, source: SourceRow, businessName: string, deps: Parameters<typeof drawFacts>[1] = {}): Promise<{ ok: boolean; added: number }> {
  // One learner a source: the first to mark it learned goes on, and anyone else asking at the same moment (a page
  // open twice, a button pressed twice) finds it taken and adds nothing. Without this two readers each keep the
  // same facts. A plain filter, never an `or`: the row that comes back is the one that was claimed.
  const { data: mine } = await db.from('assistant_sources').update({ learned_at: new Date().toISOString() }).eq('tenant_id', tenantId).eq('id', source.id).is('learned_at', null).select('id')
  if (!mine || mine.length === 0) return { ok: true, added: 0 }
  const release = () => db.from('assistant_sources').update({ learned_at: null }).eq('tenant_id', tenantId).eq('id', source.id)
  const texts = await storedTexts(db, tenantId, source.id)
  const corpus = corpusFor(texts, LEARN_CHARS)
  const drawn = await drawFacts({ business: businessName, what: source.kind === 'website' ? 'its website' : `the document ${source.name}`, sections: corpus.sections }, deps)
  if (!drawn.ok) {
    // the model could not be asked: the source is left to be learned from again
    await release()
    return { ok: false, added: 0 }
  }
  let added = 0
  // each section's facts are merged under that section's own name ("your website, FAQ page")
  for (const section of corpus.sections) {
    const found = drawn.facts.filter((f) => f.section === section.n)
    if (found.length === 0) continue
    const merge = mergeLearned(await listFacts(db, tenantId, { all: true }), found, { sourceId: source.id, label: section.label })
    if (merge.add.length > 0) {
      const { error } = await db.from('assistant_facts').insert(merge.add.map((f) => ({ tenant_id: tenantId, topic: f.topic, body: f.body, drawn_body: f.body, origin: 'learned', sources_json: f.sources, is_price: f.isPrice, confirmed: false })))
      if (error) throw new Error(`assistant facts: ${error.message}`)
      added += merge.add.length
    }
    for (const fact of merge.gain) await db.from('assistant_facts').update({ sources_json: fact.sources }).eq('tenant_id', tenantId).eq('id', fact.id)
  }
  return { ok: true, added }
}

export interface FactInput {
  body?: unknown
  topic?: unknown
  confirmed?: unknown
}

const factBody = (value: unknown): string | null => {
  const body = typeof value === 'string' ? oneLine(value, ASSISTANT_KNOWLEDGE.factLimit + 1) : ''
  return body.length >= 3 && body.length <= ASSISTANT_KNOWLEDGE.factLimit ? body : null
}

/** A fact the business types itself. It is the business's own word, so it is confirmed as it is added. */
export async function addFact(db: Db, tenantId: string, input: FactInput): Promise<{ ok: true } | { ok: false; message: string }> {
  const body = factBody(input.body)
  if (!body) return { ok: false, message: `A fact is one sentence, up to ${ASSISTANT_KNOWLEDGE.factLimit} characters.` }
  const { error } = await db.from('assistant_facts').insert({ tenant_id: tenantId, topic: topicOf(input.topic), body, origin: 'business', sources_json: [], is_price: looksLikePrice(body), confirmed: true, confirmed_at: new Date().toISOString() })
  return error ? { ok: false, message: 'That could not be saved. Please try again.' } : { ok: true }
}

/** Change a fact's words, its kind, or whether it is confirmed. Only what was sent changes. */
export async function updateFact(db: Db, tenantId: string, id: string, input: FactInput): Promise<{ ok: true } | { ok: false; message: string }> {
  const change: Record<string, unknown> = {}
  if (input.body !== undefined) {
    const body = factBody(input.body)
    if (!body) return { ok: false, message: `A fact is one sentence, up to ${ASSISTANT_KNOWLEDGE.factLimit} characters.` }
    change.body = body
    // the words are now the business's own: whether it is a price is read from them
    change.is_price = looksLikePrice(body)
  }
  if (input.topic !== undefined) change.topic = topicOf(input.topic)
  if (input.confirmed !== undefined) {
    if (typeof input.confirmed !== 'boolean') return { ok: false, message: 'That could not be saved.' }
    change.confirmed = input.confirmed
    change.confirmed_at = input.confirmed ? new Date().toISOString() : null
  }
  if (Object.keys(change).length === 0) return { ok: true }
  const { error } = await db.from('assistant_facts').update(change).eq('tenant_id', tenantId).eq('id', id).is('dismissed_at', null)
  return error ? { ok: false, message: 'That could not be saved. Please try again.' } : { ok: true }
}

/**
 * Delete a fact. One the business typed itself is gone. One she LEARNED is kept, unseen and
 * unused, for as long as its source is: otherwise the next reading of that source would bring it
 * straight back for the business to throw out again.
 */
export async function deleteFact(db: Db, tenantId: string, id: string): Promise<void> {
  await db.from('assistant_facts').update({ dismissed_at: new Date().toISOString(), confirmed: false, confirmed_at: null }).eq('tenant_id', tenantId).eq('id', id).eq('origin', 'learned')
  await db.from('assistant_facts').delete().eq('tenant_id', tenantId).eq('id', id).eq('origin', 'business')
}

/** Confirm every fact the business has looked at and left in the list */
export async function confirmAll(db: Db, tenantId: string): Promise<void> {
  await db.from('assistant_facts').update({ confirmed: true, confirmed_at: new Date().toISOString() }).eq('tenant_id', tenantId).eq('confirmed', false).is('dismissed_at', null)
}

// ---------- keeping it fresh ----------

/** The websites that were last read longer ago than `days`: the ones the daily job reads again. Oldest first, a few a day. */
export async function websitesDue(db: Db, now: Date = new Date(), days: number = ASSISTANT_KNOWLEDGE.rereadDays, most = 5): Promise<SourceRow[]> {
  const before = new Date(now.getTime() - days * 86_400_000).toISOString()
  const { data, error } = await db.from('assistant_sources').select(SOURCE_COLUMNS).eq('kind', 'website').neq('state', 'reading').lt('read_at', before).order('read_at', { ascending: true }).limit(most)
  if (error) throw new Error(`assistant websites due: ${error.message}`)
  return (data ?? []) as SourceRow[]
}

/** A re-read that could not be done still counts as this month's: the site is tried again next month, not every day */
export async function markTried(db: Db, tenantId: string, sourceId: string, now: Date = new Date()): Promise<void> {
  await db.from('assistant_sources').update({ read_at: now.toISOString() }).eq('tenant_id', tenantId).eq('id', sourceId)
}

/** How a source is named where a fact or an answer says where it came from */
export const sourceLabel = (source: Pick<SourceRow, 'kind' | 'name'>, page?: string): string => sourceWords(source.kind, source.kind === 'website' ? (page ?? source.name) : source.name)
