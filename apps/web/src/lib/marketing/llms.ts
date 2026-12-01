/**
 * T-223 (D6): /llms.txt, the site in plain text for an AI that answers
 * questions about it: what the product is, who it is for, the plans and their
 * prices, the pages worth reading, and the direct questions.
 *
 * It is BUILT, each time, from the sources the pages themselves use: the plan
 * definitions (packages/shared/src/plans.ts, through `sitePlans`), the one list
 * of pages (lib/marketing/site-pages.ts), the questions the pages show
 * (lib/marketing/answers.ts) and WhatsApp's one release date. Nothing in it is
 * typed twice, so it cannot fall behind the site. What the site does not show
 * (the assistant, until she is open to every business) is not in it.
 *
 * The shape is the one llmstxt.org describes: a title, a one-line summary in a
 * quote, then sections of plain lists and links.
 */
import { PRODUCT_NAME, SUPPORT_EMAIL, freeOfferLabel, operatorStatement, type PlanDefinition } from '@qolumns/shared'
import type { FaqItem } from '@/components/marketing/Faq'
import { featuresAnswers, murphAnswers, planPriceWords, pricingAnswers } from './answers'
import { HERO } from './home-copy'
import { launched } from './launch'
import { MURPH_LINE, MURPH_WHO } from './murph-copy'
import { PLAN_CHANNEL_LINES, PLUS_TAX, lineMark, planLines, quotesLine, sitePlans, whatsappPhrase } from './plan-claims'
import { BILLING_NOTES } from './pricing-copy'
import { FOOTER } from './site-copy'
import { sitePages, siteUrl } from './site-pages'
import { WHO_FITS, WHO_HERO, WHO_OTHER } from './who-its-for'

type Env = Record<string, string | undefined>

/** One plan: its prices, its quotes a month, what it includes today, and what is not live yet with its mark */
export function llmsPlanLine(plan: PlanDefinition, today: Date): string {
  const lines = planLines(plan)
  const live = lines.filter((line) => line.live).map((line) => line.label)
  const soon = lines.filter((line) => !line.live).map((line) => `${line.label} (${lineMark(line, today)})`)
  return `- ${plan.name}: ${planPriceWords(plan)}, ${PLUS_TAX}. ${quotesLine(plan)}.${live.length ? ` Includes: ${live.join('; ')}.` : ''}${soon.length ? ` Not live yet: ${soon.join('; ')}.` : ''}`
}

/** Each question once, in the order first asked */
function once(items: FaqItem[]): FaqItem[] {
  const seen = new Set<string>()
  return items.filter((item) => (seen.has(item.q) ? false : (seen.add(item.q), true)))
}

export function llmsText(today: Date = new Date(), env: Env = process.env, plans: PlanDefinition[] = sitePlans()): string {
  const murph = launched('assistant', env)
  const whatsapp = whatsappPhrase(today)
  const pages = sitePages(env).filter((page) => page.sitemap)
  const questions = once([...pricingAnswers(today, plans), ...featuresAnswers(today), ...(murph ? murphAnswers(plans) : [])])
  const blocks: string[] = [
    `# ${PRODUCT_NAME}`,
    `> ${FOOTER.line} ${HERO.subline}`,
    operatorStatement(env.NEXT_PUBLIC_COMPANY_NUMBER),
    ['## What it is', `- ${HERO.headline}`, `- ${HERO.subline}`, `- ${HERO.smallLine}`, ...(murph ? [`- ${MURPH_WHO} ${MURPH_LINE}`] : []), ...(whatsapp ? [`- ${PLAN_CHANNEL_LINES.whatsapp.label}: ${whatsapp}. It is not live today.`] : [])].join('\n'),
    ['## Who it is for', `- ${WHO_HERO.heading} ${WHO_HERO.lede}`, ...WHO_FITS.points.map((point) => `- ${point.title}. ${point.text}`), `- ${WHO_FITS.quiet}`, `- ${WHO_OTHER.heading}`].join('\n'),
    ['## Plans and prices', `- ${freeOfferLabel()}.`, ...plans.map((plan) => llmsPlanLine(plan, today)), ...BILLING_NOTES.map((note) => `- ${note.text.startsWith(note.title) ? note.text : `${note.title}: ${note.text}`}`)].join('\n'),
    ['## Key pages', ...pages.map((page) => `- [${page.title}](${siteUrl(page.path, env)}): ${page.description}`)].join('\n'),
    ['## Common questions', ...questions.map((item) => `### ${item.q}\n${item.a}`)].join('\n\n'),
    ['## Contact', `- ${FOOTER.support} ${SUPPORT_EMAIL}`].join('\n'),
  ]
  return `${blocks.join('\n\n')}\n`
}
