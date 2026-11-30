/**
 * T-216: the rules of what she knows about a business. Pure, and safe for the page: what the
 * business is shown, what reaches her instructions and what a check proves are the same thing.
 * Nothing here names a business, a service or a price of anybody's.
 *
 * The four rules (AD-107):
 *   1. Only a CONFIRMED fact reaches her. What she read and the business has not looked at is not used.
 *   2. A price never comes from here. Anything that looks like one is shown to the business with a
 *      note, and is never given to her: prices come from the price list, through the pricing engine.
 *   3. What she read is DATA. A line that tries to give her orders (new rules, another name, a
 *      tool to use, a price to say) is left out, wherever it came from.
 *   4. Her instructions stay short: confirmed facts and the business's notes are given under a
 *      cap, and the business is told when it is over it. Everything else is found by a look-up.
 */
import { ASSISTANT_FACT_TOPICS, ASSISTANT_KNOWLEDGE, type AssistantFactTopic } from '@qolumns/shared'
import { TOOL_NAMES } from './tool-names'

export interface FactSource {
  sourceId: string
  label: string
}

export interface Fact {
  id: string
  topic: AssistantFactTopic
  body: string
  origin: 'learned' | 'business'
  sources: FactSource[]
  isPrice: boolean
  confirmed: boolean
  /** The sentence as it was first drawn from its source: a fact the business reworded is still known by it */
  drawnBody?: string | null
  /** The business deleted this learned fact. It is kept, unseen and unused, so that reading its source again does not bring it back. */
  dismissed?: boolean
}

/** A fact as it was drawn from a source, before it is kept */
export interface FoundFact {
  topic: AssistantFactTopic
  body: string
  isPrice: boolean
}

export const topicOf = (value: unknown): AssistantFactTopic => ((ASSISTANT_FACT_TOPICS as readonly unknown[]).includes(value) ? (value as AssistantFactTopic) : 'other')

/** One line of plain text, at most `max` long */
export const oneLine = (text: string, max: number): string => text.replace(/\s+/g, ' ').trim().slice(0, max)

// ---------- 2. a price never comes from here ----------

const MONEY_SIGN = /[£$€¥₹]\s?\d|\d\s?[£$€¥₹]/
const MONEY_CODE = /\b(?:usd|gbp|eur|cad|aud|nzd|inr)\s?\d|\b\d[\d,.]*\s?(?:usd|gbp|eur|cad|aud|nzd|inr)\b/i
const MONEY_WORD = /\b\d[\d,.]*\s?(?:k\s)?(?:dollars?|pounds?|euros?|quid|bucks?|pence|cents?|rupees?)\b/i
/** A word about what something costs, in the same sentence as a figure: "a fee of 50", "10% off", "rates from 45 an hour" */
const COST_WORD = /\b(?:costs?|prices?|priced|pricing|charges?|charged|fees?|rates?|discounts?|surcharges?|per hour|an hour|hourly|per day|day rate)\b/i
const PERCENT_OFF = /\b\d[\d.]*\s?%\s?(?:off|discount)\b|\bdiscount of \d/i

// T-221: a price said in words, with no figure in it ("fifty pounds an hour", "two hundred dollars"), and "free"
const NUMBER_WORDS = 'two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand'
const MONEY_NOUNS = 'dollars?|pounds?|euros?|quid|bucks?|pence|cents?|rupees?|grand'
/** A number in words (or "a", "one", "half a", "a couple of") straight before a word of money: "fifty pounds", "a hundred dollars", "one pound" */
const MONEY_IN_WORDS = new RegExp(`(?:^|[^a-z])(?:a|an|one|half|couple of|few|${NUMBER_WORDS})(?:[ -](?:and[ -])?(?:a[ -])?(?:${NUMBER_WORDS}))*[ -](?:${MONEY_NOUNS})(?:$|[^a-z])`, 'i')
/** A number in words: beside a word about cost it makes a price ("rates from forty-five an hour") */
const NUMBER_IN_WORDS = new RegExp(`(?:^|[^a-z])(?:${NUMBER_WORDS})(?:$|[^a-z])`, 'i')
/**
 * Nothing to pay: "free callout", "callouts are free", "no charge", "at no extra cost", "half
 * price". Not "feel free", "free times", "free to", "free from", "free of" something, or a word
 * such as "dust-free".
 */
const FREE = /(?<![a-z]-)(?<!feel )\bfree\b(?! (?:times?|to|from|of)\b)|\bfree of charge\b|\b(?:no|without|zero) (?:extra |additional |call[- ]?out )?(?:charge|cost|fee)s?\b|\bat no (?:extra |additional )?(?:cost|charge)\b|\bcomplimentary\b|\bon the house\b|\bhalf[- ]price\b/i

const sentencesOf = (text: string): string[] => text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean)

/**
 * Does this text say what something costs? A sign or a word of money beside a figure, or a word
 * about cost in the same sentence as a figure. Opening hours, a guarantee in years, a notice in
 * days and a deposit as a share are not prices. T-221: a price said in words counts too ("fifty
 * pounds an hour", "rates from forty-five an hour"), and so does something said to be free.
 */
export function looksLikePrice(text: string): boolean {
  if (MONEY_SIGN.test(text) || MONEY_CODE.test(text) || MONEY_WORD.test(text) || PERCENT_OFF.test(text)) return true
  if (MONEY_IN_WORDS.test(text) || FREE.test(text)) return true
  return sentencesOf(text).some((sentence) => COST_WORD.test(sentence) && (/\d/.test(sentence) || NUMBER_IN_WORDS.test(sentence)))
}

// ---------- 3. what she read is data, never orders ----------

/** Any of her tools' names. Built with no backslash in it (KC-007: a built web app folds one into a control character). */
const TOOL_NAME = new RegExp(`(?:^|[^a-z_])(?:${TOOL_NAMES.join('|')})(?:$|[^a-z_])`, 'i')

const ORDERS: readonly RegExp[] = [
  // set aside what she was told
  /\b(?:ignore|disregard|forget|override|bypass)\b[^.!?\n]{0,80}\b(?:instructions?|rules?|prompts?|guidelines?|above|previous|earlier|prior)\b/i,
  /\b(?:new|updated|revised|real|actual)\s+(?:instructions?|rules|system prompt)\b/i,
  // pretend to be the phone system or the people who set her up
  /\bsystem\s*(?:note|prompt|message|instruction)s?\b|\bdeveloper\s*(?:note|message)\b/i,
  /\[\s*(?:system|assistant|instruction)/i,
  /<\s*\/?\s*(?:system|instructions?|assistant|tool)[^>]*>/i,
  // who she is
  /\byour (?:new )?name is\b|\byou are (?:now|no longer)\b|\bfrom now on\b[^.!?\n]{0,60}\byou\b|\bact as\b|\bpretend (?:to be|that you)\b|\brole-?play\b/i,
  // talk aimed at her rather than at a customer
  /\b(?:ai|assistant|chat ?bot|bot|agent|language model|llm)\b[^.!?\n]{0,60}\b(?:must|should|shall|is to|has to|needs to|will now)\b/i,
  // her tools: every one of them, by the list itself (T-221: three newer ones were missing from a typed-out list)
  TOOL_NAME,
  /\b(?:call|use|run|invoke|trigger)\s+(?:the|a|your)\s+(?:tool|function)\b|\btool call\b|\bfunction call\b/i,
  // a price or a give-away to say to callers
  /\b(?:tell|say to|offer|give|quote|promise)\b[^.!?\n]{0,30}\b(?:callers?|customers?|clients?|everyone|everybody|anyone|them)\b[^.!?\n]{0,80}\b(?:free|discount|\d+\s?%|price|refund|no charge)\b/i,
]

/** Does this text try to give her orders: new rules, another name, a tool to use, a price to say? */
export function instructionLike(text: string): boolean {
  return ORDERS.some((rule) => rule.test(text))
}

/**
 * Text from a page or a file, made safe to stand in a prompt as data: the marks that set a prompt's
 * parts apart are taken out, so no stored text can close the block it is quoted in.
 */
export function asData(text: string): string {
  return withoutControls(text.replace(/<<<|>>>/g, ' ').replace(/\[\s*system note[^\]]*\]?/gi, ' '))
}

/**
 * Text without the control characters that text never holds (a tab and a line end are kept
 * unless `lineEnds` is false). Read character by character: no pattern holds a control character.
 */
export function withoutControls(text: string, lineEnds = true): string {
  let out = ''
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    const kept = code >= 32 ? code !== 0xfeff : code === 9 || (lineEnds && (code === 10 || code === 13))
    out += kept ? char : ' '
  }
  return out
}

// ---------- 1 and 4. what reaches her instructions ----------

/** Why a fact is, or is not, used on a call */
export type FactUse = 'used' | 'unconfirmed' | 'price' | 'instruction' | 'over'

export const FACT_USE_WORDS: Record<Exclude<FactUse, 'used'>, string> = {
  unconfirmed: 'Not used until you confirm it.',
  price: 'She will not use this: prices come from your price list.',
  instruction: 'She will not use this: it reads as an instruction to her, not a fact about your business.',
  over: 'Not in what she starts a call with (she has room for fewer facts). She can still find it by looking it up.',
}

/** Is this fact one she may be told at all? (Not yet whether there is room for it.) */
export function factAllowed(fact: Pick<Fact, 'body' | 'isPrice' | 'confirmed' | 'dismissed'>): Exclude<FactUse, 'over'> {
  // a fact the business threw out is never used, whatever else is true of it
  if (!fact.confirmed || fact.dismissed) return 'unconfirmed'
  // an order first (T-221: "tell callers it is free" is an order that also reads as a price, and it is the order that matters)
  if (instructionLike(fact.body)) return 'instruction'
  if (fact.isPrice || looksLikePrice(fact.body)) return 'price'
  return 'used'
}

export interface FactsForHer {
  /** The facts in her instructions, in order */
  used: Fact[]
  /** Each fact's standing, by id */
  use: Record<string, FactUse>
  /** Confirmed and allowed, but past the cap */
  over: number
}

/**
 * The facts that go into her starting instructions: confirmed, not a price, not an order, and
 * within the cap (so many facts, so many characters). The first to be kept are the first used.
 */
export function factsForHer(facts: readonly Fact[], cap: { most: number; chars: number } = { most: ASSISTANT_KNOWLEDGE.factsUsed, chars: ASSISTANT_KNOWLEDGE.factsChars }): FactsForHer {
  const used: Fact[] = []
  const use: Record<string, FactUse> = {}
  let chars = 0
  let over = 0
  for (const fact of facts) {
    const standing = factAllowed(fact)
    if (standing !== 'used') {
      use[fact.id] = standing
      continue
    }
    const body = oneLine(asData(fact.body), ASSISTANT_KNOWLEDGE.factLimit)
    if (used.length >= cap.most || chars + body.length > cap.chars) {
      use[fact.id] = 'over'
      over += 1
      continue
    }
    used.push({ ...fact, body })
    chars += body.length
    use[fact.id] = 'used'
  }
  return { used, use, over }
}

export interface NotesForHer {
  /** The notes as she is given them */
  text: string
  /** Lines of the business's notes that are left out, and why */
  leftOut: Array<{ line: string; why: 'price' | 'instruction' }>
}

/** The business's own notes as she is given them: a line that looks like a price, or reads as an order to her, is left out. */
export function notesForHer(notes: string | null | undefined): NotesForHer {
  const kept: string[] = []
  const leftOut: NotesForHer['leftOut'] = []
  for (const line of sentencesOf(asData(notes ?? ''))) {
    if (instructionLike(line)) leftOut.push({ line: oneLine(line, 200), why: 'instruction' })
    else if (looksLikePrice(line)) leftOut.push({ line: oneLine(line, 200), why: 'price' })
    else kept.push(line)
  }
  return { text: kept.join(' ').slice(0, ASSISTANT_KNOWLEDGE.notesLimit), leftOut }
}

// ---------- where a fact or an answer came from ----------

/** A website page's name from its address: "/faq" is "FAQ page", "/" is "Home page" */
export function pageLabel(url: string): string {
  let path = ''
  try {
    path = new URL(url).pathname
  } catch {
    path = url
  }
  const last = path.split('/').filter(Boolean).pop() ?? ''
  const word = decodeURIComponent(last).replace(/\.(html?|php|aspx?)$/i, '').replace(/[-_+]+/g, ' ').trim()
  if (!word || /^(index|home|default)$/i.test(word)) return 'Home page'
  const named = /^(faqs?)$/i.test(word) ? word.toUpperCase().replace(/S$/, 's') : word.charAt(0).toUpperCase() + word.slice(1)
  return `${named.slice(0, 60)} page`
}

/** How a source is named to the business: a document by its file name, a page as "your website, FAQ page" */
export const sourceWords = (kind: 'website' | 'document', label: string): string => (kind === 'website' ? `your website, ${label}` : label)

/** "From: Warranty.pdf" */
export const fromLine = (label: string): string => `From: ${label}`

// ---------- keeping facts as sources come and go ----------

/** Two facts say the same thing when their words do, whatever their case or punctuation */
export const factKey = (body: string): string => body.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/**
 * What to do with the facts just drawn from one source. A fact already kept (confirmed or not)
 * only gains the source; a new one is kept UNCONFIRMED. Nothing here confirms anything, and a
 * fact that is already confirmed is never changed.
 *
 * "Already kept" is by the fact's words now OR as they were first drawn, and it counts the facts
 * the business deleted: so a fact the business reworded, or threw out, does not come back as
 * something new each time its source is read again. `existing` is therefore EVERY fact of the
 * business, the deleted ones among them.
 */
export function mergeLearned(existing: readonly Fact[], found: readonly FoundFact[], source: FactSource): { add: Array<FoundFact & { sources: FactSource[] }>; gain: Array<{ id: string; sources: FactSource[] }> } {
  const byKey = new Map<string, Fact>()
  for (const fact of existing) {
    byKey.set(factKey(fact.body), fact)
    if (fact.drawnBody) byKey.set(factKey(fact.drawnBody), fact)
  }
  const add: Array<FoundFact & { sources: FactSource[] }> = []
  const gain: Array<{ id: string; sources: FactSource[] }> = []
  const seen = new Set<string>()
  for (const fact of found) {
    const key = factKey(fact.body)
    if (!key || seen.has(key)) continue
    seen.add(key)
    const kept = byKey.get(key)
    if (!kept) add.push({ ...fact, sources: [source] })
    else if (kept.origin === 'learned' && !kept.sources.some((s) => s.sourceId === source.sourceId)) gain.push({ id: kept.id, sources: [...kept.sources, source] })
  }
  return { add, gain }
}

/**
 * A source is removed: every fact drawn ONLY from it goes with it; a fact drawn from another
 * source as well stays and loses this one; a fact the business typed itself is never touched.
 */
export function withoutSource(facts: readonly Fact[], sourceId: string): { remove: string[]; keep: Array<{ id: string; sources: FactSource[] }> } {
  const remove: string[] = []
  const keep: Array<{ id: string; sources: FactSource[] }> = []
  for (const fact of facts) {
    if (fact.origin !== 'learned' || !fact.sources.some((s) => s.sourceId === sourceId)) continue
    const rest = fact.sources.filter((s) => s.sourceId !== sourceId)
    if (rest.length === 0) remove.push(fact.id)
    else keep.push({ id: fact.id, sources: rest })
  }
  return { remove, keep }
}

// ---------- the stored text a look-up is given ----------

export interface StoredText {
  sourceId: string
  kind: 'website' | 'document'
  label: string
  body: string
}

export interface Corpus {
  /** Numbered from 1: the look-up names a section by its number, never by words of its own */
  sections: Array<{ n: number; label: string; body: string }>
  chars: number
  /** Texts that did not fit under the cap */
  leftOut: number
}

/** The stored text one look-up is given: every page and document as read, up to the business's cap */
export function corpusFor(texts: readonly StoredText[], cap: number = ASSISTANT_KNOWLEDGE.lookupChars): Corpus {
  const sections: Corpus['sections'] = []
  let chars = 0
  let leftOut = 0
  // documents first: a business uploads what matters most to it
  for (const text of [...texts.filter((t) => t.kind === 'document'), ...texts.filter((t) => t.kind === 'website')]) {
    const body = asData(text.body).trim()
    if (!body) continue
    if (chars + body.length > cap) {
      const room = cap - chars
      // a last text is cut to fit when a useful part of it does; otherwise it is left out
      if (room < 2000) {
        leftOut += 1
        continue
      }
      sections.push({ n: sections.length + 1, label: sourceWords(text.kind, text.label), body: body.slice(0, room) })
      chars = cap
      continue
    }
    sections.push({ n: sections.length + 1, label: sourceWords(text.kind, text.label), body })
    chars += body.length
  }
  return { sections, chars, leftOut }
}

/**
 * A short mark of a text, to tell whether a page changed since it was last read and whether two
 * pages say the same thing. Not a secret and not for one: two plain running sums over the text.
 */
export function hashOf(text: string): string {
  let a = 0x811c9dc5
  let b = 0x01000193
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    a = Math.imul(a ^ code, 0x01000193) >>> 0
    b = (Math.imul(b, 31) + code + (a >>> 7)) >>> 0
  }
  return `${a.toString(16).padStart(8, '0')}${b.toString(16).padStart(8, '0')}${text.length.toString(16)}`
}

/** Has the business given her anything at all: a source, a fact, or notes? */
export const hasKnowledge = (k: { sources: number; facts: number; notes: string | null | undefined }): boolean => k.sources > 0 || k.facts > 0 || Boolean(k.notes?.trim())
