/**
 * T-225: where a template's card or link goes on the site.
 *
 * A template with a page of its own (lib/marketing/trades.ts) goes to that
 * page. One without goes to sign-up with the template in the address
 * (/signup?template=…, lib/signup-template.ts), so setup's first screen opens
 * with it ticked. These are LINKS, not pages: the one list of pages
 * (site-pages.ts) is not touched, sign-up is in it once, and so the sitemap,
 * /llms.txt and IndexNow list nothing new.
 *
 * The footer's "Who it's for" lists the templates with a page (as before) and
 * then the cards marked `footer` here, in the cards' order, which is the
 * template order.
 */
import { SIGNUP_TEMPLATE_PARAM } from '@/lib/signup-template'
import { SIGNUP_PATH } from './site-pages'
import { TRADES, tradeHref } from './trades'
import { TEMPLATE_CARDS } from './who-its-for'

/** Sign-up, with this template picked */
export const signupWithTemplate = (packId: string): string => `${SIGNUP_PATH}?${SIGNUP_TEMPLATE_PARAM}=${encodeURIComponent(packId)}`

/** A template's own page, when it has one */
export const templatePage = (packId: string) => TRADES.find((t) => t.packId === packId)

/** Where a template's card or link goes: its own page, or sign-up with it picked */
export function templateHref(packId: string): string {
  const page = templatePage(packId)
  return page ? tradeHref(page) : signupWithTemplate(packId)
}

export interface TemplateLink {
  packId: string
  label: string
  href: string
}

/** The footer's links for the templates that have no page of their own */
export function footerTemplateLinks(): TemplateLink[] {
  return TEMPLATE_CARDS.filter((card) => card.footer === true && !templatePage(card.packId)).map((card) => ({ packId: card.packId, label: card.label, href: signupWithTemplate(card.packId) }))
}
