/**
 * T-236: "started signing up", for the Meta Pixel and the Conversions API (custom event `StartSignup`).
 *
 * Once per visit (this tab: sessionStorage), whichever comes first: a press of a main sign-up button, or the
 * sign-up page opening. A press followed by the sign-up page, even after a full reload, is one event, because
 * the mark is kept in the tab. The event id is made here and goes to both halves, so Meta counts it once.
 *
 * Also which sign-up button was pressed, for the page-view counter's `cta_click`: the links carry `data-cta`
 * ("main" on a page's own buttons, "nav", "menu", "footer"). Of a page's main buttons the first is the hero's
 * and any other the closing one, so the pages need no second attribute.
 */
export const START_SIGNUP_KEY = 'qolumns.start-signup'
export const START_SIGNUP_EVENT = 'StartSignup'
// T-239: the 30-minute window, shared with the event route (which must not bring in this file)
export { START_SIGNUP_COOKIE, START_SIGNUP_WINDOW_SECONDS, startSignupPending } from './start-signup-window'

export type SignupCta = 'hero' | 'closing' | 'nav' | 'menu' | 'footer'

/** The sign-up button a press landed on, or null when it was not one */
export function ctaOf(target: Element | null, doc: Pick<Document, 'querySelector'>): SignupCta | null {
  const link = target?.closest('a[data-cta]')
  if (!link) return null
  const kind = link.getAttribute('data-cta')
  if (kind === 'main') return doc.querySelector('[data-cta="main"]') === link ? 'hero' : 'closing'
  return kind === 'nav' || kind === 'menu' || kind === 'footer' ? kind : null
}

type Store = Pick<Storage, 'getItem' | 'setItem'>

/**
 * The first start of this visit: a new event id, and the tab remembers it. Null when this visit already
 * started (or the tab keeps nothing, so that a browser without storage cannot send one per page).
 */
export function claimStartSignup(store: Store | null, newId: () => string): string | null {
  if (!store) return null
  try {
    if (store.getItem(START_SIGNUP_KEY)) return null
    const id = newId()
    store.setItem(START_SIGNUP_KEY, id)
    return id
  } catch {
    return null
  }
}
