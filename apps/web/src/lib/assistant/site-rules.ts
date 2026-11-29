/**
 * T-216: which pages of a business's website she reads. Pure.
 *
 * One site, the business's own: the address it gave and pages on that same host, never a link
 * that leaves it. At most so many pages, the ones a customer's questions are answered on first
 * (about, services, questions, areas, contact). And only what the site's robots.txt lets a
 * visitor like us read.
 */
import { ASSISTANT_KNOWLEDGE } from '@qolumns/shared'

/** How we name ourselves to a site, and the name robots.txt rules are matched against */
export const READER_AGENT = 'qolumns-bot'
export const READER_USER_AGENT = `Mozilla/5.0 (compatible; ${READER_AGENT}/1.0; reads a business's own site at its request)`

/** The same host, with or without "www." */
export const sameSite = (a: URL, b: URL): boolean => a.hostname.replace(/^www\./i, '').toLowerCase() === b.hostname.replace(/^www\./i, '').toLowerCase()

/** One address for one page: no fragment, no query, no trailing slash */
export function pageKey(url: URL): string {
  const path = url.pathname.replace(/\/+$/, '') || '/'
  return `${url.hostname.replace(/^www\./i, '').toLowerCase()}${path.toLowerCase()}`
}

const NOT_A_PAGE = /\.(pdf|jpe?g|png|gif|webp|svg|ico|zip|mp4|mov|mp3|css|js|json|xml|docx?|xlsx?|pptx?)$/i
/** Pages that answer nothing a caller asks */
const NEVER = /\/(login|log-in|signin|sign-in|signup|sign-up|register|account|cart|basket|checkout|wp-admin|wp-login|admin|search|tag|tags|category|author|feed|cdn-cgi)(\/|$)/i

/** Words in a link's address or its text that say a caller's question is answered there, with their weight */
const WANTED: ReadonlyArray<[RegExp, number]> = [
  [/\bfaqs?\b|frequently|questions/i, 9],
  [/\babout\b|who-we-are|our-story|\bteam\b/i, 8],
  [/\bservices?\b|what-we-do|\bwork\b/i, 7],
  [/\bareas?\b|locations?|coverage|where-we/i, 7],
  [/\bcontact\b|opening|hours|find-us/i, 6],
  [/guarantee|warranty|terms|policy|policies|payment|booking|how-it-works|process/i, 6],
]

export interface SiteLink {
  url: string
  text: string
}

/** Every link in a page's HTML, as written */
export function linksIn(html: string): SiteLink[] {
  const out: SiteLink[] = []
  const anchor = /<a\s[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi
  let match: RegExpExecArray | null
  while ((match = anchor.exec(html)) !== null && out.length < 2000) out.push({ url: match[1] ?? '', text: (match[2] ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) })
  return out
}

/**
 * The pages to read after the first, most useful first: on the same site, a page (not a file),
 * not one of the never-read kinds, each once. A page nearer the top of the site wins a tie.
 */
export function pickPages(links: readonly SiteLink[], base: URL, seen: ReadonlySet<string>, most: number = ASSISTANT_KNOWLEDGE.websitePages): string[] {
  const scored = new Map<string, { url: string; score: number; depth: number }>()
  for (const link of links) {
    let url: URL
    try {
      url = new URL(link.url, base)
    } catch {
      continue
    }
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || !sameSite(url, base)) continue
    if (NOT_A_PAGE.test(url.pathname) || NEVER.test(url.pathname)) continue
    const key = pageKey(url)
    if (seen.has(key)) continue
    const subject = `${url.pathname} ${link.text}`
    const score = WANTED.reduce((sum, [word, weight]) => (word.test(subject) ? sum + weight : sum), 0)
    const depth = url.pathname.split('/').filter(Boolean).length
    const before = scored.get(key)
    if (!before || score > before.score) scored.set(key, { url: `${url.origin}${url.pathname}`, score, depth })
  }
  return [...scored.values()]
    .sort((a, b) => b.score - a.score || a.depth - b.depth || a.url.localeCompare(b.url))
    .slice(0, Math.max(0, most))
    .map((page) => page.url)
}

interface RobotsGroup {
  agents: string[]
  rules: Array<{ allow: boolean; path: string }>
}

function robotsGroups(text: string): RobotsGroup[] {
  const groups: RobotsGroup[] = []
  let current: RobotsGroup | null = null
  let lastWasAgent = false
  for (const raw of text.split(/\r?\n/).slice(0, 4000)) {
    const line = raw.replace(/#.*$/, '').trim()
    const at = line.indexOf(':')
    if (at < 0) continue
    const field = line.slice(0, at).trim().toLowerCase()
    const value = line.slice(at + 1).trim()
    if (field === 'user-agent') {
      // several user-agent lines in a row share the rules that follow
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] }
        groups.push(current)
      }
      current.agents.push(value.toLowerCase())
      lastWasAgent = true
    } else if ((field === 'allow' || field === 'disallow') && current) {
      current.rules.push({ allow: field === 'allow', path: value })
      lastWasAgent = false
    } else lastWasAgent = false
  }
  return groups
}

/** A robots.txt path rule as a pattern: "*" is anything, a "$" at the end is the end of the address */
function ruleMatches(rule: string, path: string): boolean {
  if (!rule) return false
  const end = rule.endsWith('$')
  const body = (end ? rule.slice(0, -1) : rule).split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')
  return new RegExp(`^${body}${end ? '$' : ''}`).test(path)
}

/**
 * May we read this path? The rules for our own name are used when the file has them, else the
 * rules for everyone ("*"). The longest rule that matches the path decides, and "allow" wins a
 * tie. No file, an empty file, or no rule that matches: yes.
 */
export function robotsAllows(robotsTxt: string | null | undefined, path: string, agent: string = READER_AGENT): boolean {
  if (!robotsTxt) return true
  const groups = robotsGroups(robotsTxt)
  const mine = groups.filter((g) => g.agents.some((a) => a !== '*' && agent.toLowerCase().includes(a)))
  const rules = (mine.length > 0 ? mine : groups.filter((g) => g.agents.includes('*'))).flatMap((g) => g.rules)
  let best: { allow: boolean; length: number } | null = null
  for (const rule of rules) {
    if (!ruleMatches(rule.path, path)) continue
    if (!best || rule.path.length > best.length || (rule.path.length === best.length && rule.allow)) best = { allow: rule.allow, length: rule.path.length }
  }
  return best ? best.allow : true
}

/** A website address as it is shown: no scheme, no "www.", no trailing slash */
export const siteName = (url: string): string => url.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/+$/, '')
