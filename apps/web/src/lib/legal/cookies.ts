/**
 * T-226 (the owner's Meta ads addendum): every cookie and browser-storage item the site uses, as ONE list,
 * for the Cookies page (app/cookies/page.tsx), and the ways to opt out of ad tracking that the Privacy Policy
 * and the Cookies page both print.
 *
 * Each name is read from the constant the code itself uses, where one is exported, so the page cannot name a
 * cookie the code no longer sets. The few that are not exported are written here and a unit test
 * (legal-t226.test.ts) checks that the code still uses them.
 *
 * Words only: nothing here changes what is set or when.
 */
import { CONSENT_ASK_COOKIE, CONSENT_COOKIE, CONSENT_MAX_AGE_SECONDS } from '@/lib/cookie-consent'
import { VISITOR_COUNTRY_COOKIE } from '@/lib/visitor-country'
import { FIRST_VISIT_KEY } from '@/lib/signup-source'
import { DEVICE_COOKIE, DEVICE_KEY } from '@/lib/assistant/config'
import { PAGE_VIEWS_BY } from '@/lib/page-views'
import { AFFONSO_DATA_COOKIE, AFFONSO_REFERRAL_COOKIE, AFFONSO_VISITOR_KEY, JOINED_COOKIE, JOINED_MAX_AGE_SECONDS } from '@/lib/affonso'
import { AFFILIATE_PROGRAM } from '@qolumns/shared'
import { START_SIGNUP_KEY } from '@/lib/start-signup'

export type StorageKind = 'Cookie' | 'Browser storage (local)' | 'Browser storage (this tab)' | 'No cookie'

export interface CookieItem {
  /** Its name, as the browser shows it */
  name: string
  kind: StorageKind
  /** Who sets it: us, or the company named */
  setBy: string
  /** Where on the site */
  where: string
  purpose: string
  /** How long it lasts */
  lasts: string
  /** Whether we ask first, in plain words */
  consent: string
}

const NEEDED = 'No. It is needed for the site to work.'
const CONSENT_DAYS = Math.round(CONSENT_MAX_AGE_SECONDS / (24 * 60 * 60))

export const COOKIE_ITEMS: readonly CookieItem[] = [
  {
    name: VISITOR_COUNTRY_COOKIE,
    kind: 'Cookie',
    setBy: 'Us',
    where: 'Our public pages',
    purpose: 'The country your connection comes from, as two letters and nothing else. The sign-up form uses it to suggest your country.',
    lasts: '1 day',
    consent: NEEDED,
  },
  {
    name: CONSENT_ASK_COOKIE,
    kind: 'Cookie',
    setBy: 'Us',
    where: 'Our public pages, for visitors from the United Kingdom, the European Union, Iceland, Liechtenstein, Norway and Switzerland',
    purpose: 'Says that we must ask you before any advertising cookie is set. It holds only the number 1.',
    lasts: '1 day',
    consent: NEEDED,
  },
  {
    name: CONSENT_COOKIE,
    kind: 'Cookie',
    setBy: 'Us',
    where: 'Our public pages, once you choose Accept or Reject',
    purpose: 'Remembers your cookie choice, so we do not ask on every page. At sign-up the choice is kept with the business’s account.',
    lasts: `${CONSENT_DAYS} days`,
    consent: NEEDED,
  },
  {
    name: 'sb-…-auth-token',
    kind: 'Cookie',
    setBy: 'Us, through Supabase',
    where: 'The dashboard and the sign-in pages',
    purpose: 'Keeps a business signed in. It is set only when you sign in.',
    lasts: 'Until you log out, or at most about 400 days, the most a browser keeps a cookie',
    consent: NEEDED,
  },
  {
    name: 'Cloudflare Turnstile',
    kind: 'Cookie',
    setBy: 'Cloudflare',
    where: 'The sign-up page, the request forms and quote links our customers share, and calls with the AI assistant',
    purpose: 'The check that tells people from bots. It may set a cookie or keep an item in its own frame, only for this check.',
    lasts: 'A short time, as Cloudflare sets it',
    consent: NEEDED,
  },
  {
    name: '_fbp, _fbc',
    kind: 'Cookie',
    setBy: 'Meta',
    where: 'Our marketing pages and the sign-up page only',
    purpose: 'Meta’s advertising cookies: they let Meta tell us whether our ads lead to visits and sign-ups (see Advertising measurement in the Privacy Policy). _fbc is set only when you arrive from one of our ads.',
    lasts: '90 days',
    consent: 'Yes, for visitors from the United Kingdom, the European Union, Iceland, Liechtenstein, Norway and Switzerland: set only after you choose Accept. Never set when your browser sends Global Privacy Control.',
  },
  {
    // T-233: the partner programme (lib/affonso.ts)
    name: `${AFFONSO_REFERRAL_COOKIE}, ${AFFONSO_DATA_COOKIE}, ${AFFONSO_VISITOR_KEY}, ${JOINED_COOKIE}`,
    kind: 'Cookie',
    setBy: `Affonso (${AFFONSO_REFERRAL_COOKIE}, ${AFFONSO_DATA_COOKIE}, and ${AFFONSO_VISITOR_KEY} in local storage) and us (${JOINED_COOKIE})`,
    where: `Our marketing pages and the sign-up page; ${JOINED_COOKIE} for a few minutes after you confirm your email`,
    purpose: `Our partner programme: ${AFFONSO_REFERRAL_COOKIE} is set only when you arrive from a partner’s link, and remembers which partner sent you, so they can be credited if your business signs up and pays us; ${AFFONSO_DATA_COOKIE} holds that partner’s offer, if there is one; ${AFFONSO_VISITOR_KEY} is a random number for this browser. ${JOINED_COOKIE} tells the dashboard to report that sign-up to Affonso once.`,
    lasts: `${AFFILIATE_PROGRAM.cookieDays} days (${AFFONSO_REFERRAL_COOKIE}, ${AFFONSO_DATA_COOKIE}); until you clear your browser’s storage (${AFFONSO_VISITOR_KEY}); ${Math.round(JOINED_MAX_AGE_SECONDS / 60)} minutes (${JOINED_COOKIE})`,
    consent: 'Yes, for visitors from the United Kingdom, the European Union, Iceland, Liechtenstein, Norway and Switzerland: set only after you choose Accept. Never set when your browser sends Global Privacy Control.',
  },
  {
    // T-236: Microsoft Clarity (lib/clarity.ts)
    name: '_clck, _clsk',
    kind: 'Cookie',
    setBy: 'Microsoft Clarity',
    where: 'Our marketing pages and the sign-up page only',
    purpose: 'Microsoft Clarity records how our pages are used (taps, clicks, scrolling and how the page looked) so we can see where they are unclear. Every form field is hidden from it, so nothing you type is recorded. _clck tells your visits apart with a random number; _clsk joins the pages of one visit. Clarity may also set its own cookies on clarity.ms.',
    lasts: '1 year (_clck), 1 day (_clsk)',
    consent: 'Yes, for visitors from the United Kingdom, the European Union, Iceland, Liechtenstein, Norway and Switzerland: set only after you choose Accept. Never set when your browser sends Global Privacy Control.',
  },
  {
    // T-236: StartSignup, once per visit (lib/start-signup.ts)
    name: START_SIGNUP_KEY,
    kind: 'Browser storage (this tab)',
    setBy: 'Us',
    where: 'Our marketing pages and the sign-up page',
    purpose: 'Remembers that this visit already told Meta that you started signing up, so it is told once. A random number, nothing about you. Kept only where Meta’s cookies are allowed.',
    lasts: 'Until you close the tab',
    consent: 'Yes, for visitors from the United Kingdom, the European Union, Iceland, Liechtenstein, Norway and Switzerland: kept only after you choose Accept. Never kept when your browser sends Global Privacy Control.',
  },
  {
    name: `${DEVICE_COOKIE} and ${DEVICE_KEY}`,
    kind: 'Cookie',
    setBy: 'Us',
    where: 'Calls with the AI assistant, on our site or a business’s quote link or form',
    purpose: 'A random number for this browser, kept as a cookie and in local storage, so that the limits on calls per day can stop abuse. It says nothing about who you are.',
    lasts: '400 days',
    consent: NEEDED,
  },
  {
    name: FIRST_VISIT_KEY,
    kind: 'Browser storage (this tab)',
    setBy: 'Us',
    where: 'Our public pages',
    purpose: 'Remembers the site you came from, any campaign tags on the link and the first page you opened, so we know how a new business found us. It holds nothing that identifies you and reaches us only if you sign up.',
    lasts: 'Until you close the tab',
    consent: NEEDED,
  },
  {
    name: 'qolumns.guide.watched.…, qolumns.guide.getting-started-hidden.…',
    kind: 'Browser storage (local)',
    setBy: 'Us',
    where: 'The dashboard and the Support page',
    purpose: 'Remembers which guide videos you watched, and whether you hid the “Getting started” card.',
    lasts: 'Until you clear your browser’s data for this site',
    consent: NEEDED,
  },
  {
    name: 'help-ask-conversation',
    kind: 'Browser storage (this tab)',
    setBy: 'Us',
    where: 'The dashboard’s Help panel',
    purpose: 'Keeps your questions and the answers on screen while you move between pages.',
    lasts: 'Until you close the tab',
    consent: NEEDED,
  },
  {
    name: 'qolumns-setup-v1:…',
    kind: 'Browser storage (this tab)',
    setBy: 'Us',
    where: 'The dashboard’s setup steps',
    purpose: 'Keeps what you typed in setup if the page reloads.',
    lasts: 'Until setup is finished or you close the tab',
    consent: NEEDED,
  },
  {
    name: 'Page views',
    kind: 'No cookie',
    setBy: PAGE_VIEWS_BY,
    where: 'Our public pages (the marketing pages and the sign-up page)',
    purpose: `We count visits to our public pages (the marketing pages and the sign-up page) with ${PAGE_VIEWS_BY}. It sets no cookie and stores nothing in your browser. It also counts a few presses and plays: which sign-up button was pressed, and whether a video was started, watched half way or to the end, named from a fixed list and never with anything you type. For each page view it records the address of the page (with any campaign tags, and nothing else from the link), the page you came from, the kind of browser and device, and roughly where in the world the request came from. Visitors are told apart only by an anonymous code worked out from the request, which is discarded after a day. Page views are never counted in the dashboard, or on the quote pages and widgets our customers send to their customers.`,
    lasts: 'Nothing is stored in your browser',
    consent: 'No. Nothing is stored in your browser.',
  },
]

export interface OptOut {
  key: string
  label: string
  text: string
  links?: readonly { href: string; label: string }[]
}

/** The ways to opt out of ad tracking (the Privacy Policy's Advertising measurement, and the Cookies page) */
export const AD_OPT_OUTS: readonly OptOut[] = [
  {
    key: 'cookie-settings',
    label: 'Cookie settings',
    text: 'If we asked you, choose “Cookie settings” at the foot of any page of ours and pick Reject. We ask visitors from the United Kingdom, the European Union, Iceland, Liechtenstein, Norway and Switzerland.',
  },
  {
    key: 'browser',
    label: 'Your browser',
    text: 'Anyone can block or delete cookies, or block third-party cookies, in their browser’s settings. With Meta’s cookies blocked, the Pixel cannot set or read them.',
  },
  {
    key: 'meta',
    label: 'Meta’s own settings',
    text: 'If you have a Facebook or Instagram account, Meta’s ad preferences decide which ads you see, and “Your activity off Meta technologies” in Meta’s Accounts Center (once called Off-Facebook activity) lets you see and disconnect what websites such as ours send to Meta.',
    links: [
      { href: 'https://www.facebook.com/adpreferences', label: 'Ad preferences' },
      { href: 'https://accountscenter.facebook.com/', label: 'Accounts Center' },
    ],
  },
  {
    key: 'gpc',
    label: 'Global Privacy Control',
    text: 'If your browser or an extension sends a Global Privacy Control signal, the Meta Pixel and Microsoft Clarity are not loaded on our pages and we send Meta no sign-up event from that browser, wherever you are.',
  },
]
