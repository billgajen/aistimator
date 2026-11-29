/**
 * T-216: what she knows, as the business sees it in the portal. Server only, and it only reads.
 *
 * One answer for the setup's steps and for the Settings tab's "What she knows": the website and
 * documents with their state, every fact with whether it is used and why not, what of the notes
 * is left out, and how much stored text a look-up has. Every row is the business's own.
 */
import { unstable_noStore as noStore } from 'next/cache'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ASSISTANT_KNOWLEDGE, type AssistantFactTopic } from '@qolumns/shared'
import { listFacts, listSources, storedTexts } from './knowledge-store'
import { corpusFor, factsForHer, notesForHer, type FactUse } from './knowledge-rules'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is not typed with the schema
type Db = SupabaseClient<any, any, any>

export interface SourceView {
  id: string
  kind: 'website' | 'document'
  name: string
  state: 'waiting' | 'reading' | 'done' | 'failed'
  /** Why it could not be read, or a note on a read that was cut short */
  reason: string | null
  pagesDone: number
  pagesTotal: number
  readAt: string | null
  /** Its facts have been drawn from its text */
  learned: boolean
}

export interface FactView {
  id: string
  topic: AssistantFactTopic
  body: string
  origin: 'learned' | 'business'
  /** Where it came from, in words: "Warranty.pdf", "your website, FAQ page"; empty for one the business typed */
  from: string[]
  confirmed: boolean
  use: FactUse
}

export interface KnowledgeView {
  sources: SourceView[]
  facts: FactView[]
  counts: { facts: number; waiting: number; used: number; over: number; price: number }
  /** Sources that are read and whose facts are still to be drawn */
  toLearn: number
  notesLeftOut: Array<{ line: string; why: 'price' | 'instruction' }>
  /** The stored text a look-up is given: how much, the most it may be, and how many texts did not fit */
  lookUp: { chars: number; cap: number; leftOut: number }
  limits: { pages: number; documents: number; documentMb: number; notes: number; fact: number; factsUsed: number }
}

export async function knowledgeView(db: Db, tenantId: string, notes: string | null): Promise<KnowledgeView> {
  // read fresh, always: asked from a GET route while a website is being read, to show how far it has got
  noStore()
  const [sources, facts, texts] = await Promise.all([listSources(db, tenantId), listFacts(db, tenantId), storedTexts(db, tenantId)])
  const forHer = factsForHer(facts)
  const corpus = corpusFor(texts)
  const count = (use: FactUse) => facts.filter((f) => forHer.use[f.id] === use).length
  return {
    sources: sources.map((s) => ({ id: s.id, kind: s.kind, name: s.name, state: s.state, reason: s.reason, pagesDone: s.pages_done, pagesTotal: s.pages_total, readAt: s.read_at, learned: Boolean(s.learned_at) })),
    facts: facts.map((f) => ({ id: f.id, topic: f.topic, body: f.body, origin: f.origin, from: f.sources.map((s) => s.label), confirmed: f.confirmed, use: forHer.use[f.id] ?? 'unconfirmed' })),
    counts: { facts: facts.length, waiting: count('unconfirmed'), used: count('used'), over: forHer.over, price: count('price') },
    toLearn: sources.filter((s) => s.state === 'done' && !s.learned_at).length,
    notesLeftOut: notesForHer(notes).leftOut,
    lookUp: { chars: corpus.chars, cap: ASSISTANT_KNOWLEDGE.lookupChars, leftOut: corpus.leftOut },
    limits: { pages: ASSISTANT_KNOWLEDGE.websitePages, documents: ASSISTANT_KNOWLEDGE.documents, documentMb: Math.round(ASSISTANT_KNOWLEDGE.documentBytes / 1024 / 1024), notes: ASSISTANT_KNOWLEDGE.notesLimit, fact: ASSISTANT_KNOWLEDGE.factLimit, factsUsed: ASSISTANT_KNOWLEDGE.factsUsed },
  }
}
