/**
 * T-218: how one item of the dashboard menu is drawn. The same panel is the phone menu, so there
 * is one answer for both.
 *
 *   an item              quiet text, a grey ground on hover
 *   the selected item    the mint pill, in the brand's green (every item, the highlighted one too)
 *   a highlighted item   ALWAYS on the `danger-light` ground (the owner's decision, 29 Nov 2026:
 *                        the assistant's item stands out), until it is the selected one. Its text is
 *                        the ink (13:1 on that ground) and its icon the `danger` red (5.2:1): no
 *                        new colour, only tokens (Docs/design/system.md).
 *
 * The count badge has its own ground (`NEEDS_YOU_MARK`), so it reads the same on all three.
 *
 * (Under `components` on purpose: Tailwind makes a class only when it finds it in `src/app` or
 * `src/components`.)
 */
export interface NavItemState {
  active: boolean
  /** The item that is always marked out (the assistant's) */
  highlighted?: boolean
}

export const NAV_ITEM_BASE = 'flex items-center gap-3 rounded-xl px-3 py-2.5 text-[15px] transition-colors'
export const NAV_ITEM_SELECTED = 'bg-mint text-primary font-semibold'
export const NAV_ITEM_REST = 'text-text-secondary font-medium hover:bg-surface hover:text-text-primary'
export const NAV_ITEM_HIGHLIGHTED = 'bg-danger-light text-text-primary font-semibold'

export const NAV_ICON_SELECTED = 'text-primary'
export const NAV_ICON_REST = 'text-text-muted'
export const NAV_ICON_HIGHLIGHTED = 'text-danger'

/** The token pairs behind each state, for the contrast test: [text, icon, ground] */
export const NAV_ITEM_TOKENS = {
  selected: ['primary', 'primary', 'mint'],
  highlighted: ['text-primary', 'danger', 'danger-light'],
} as const

/** Selected wins: a highlighted item that is the page on screen looks like every other selected item */
export function navItemClass({ active, highlighted }: NavItemState): string {
  return `${NAV_ITEM_BASE} ${active ? NAV_ITEM_SELECTED : highlighted ? NAV_ITEM_HIGHLIGHTED : NAV_ITEM_REST}`
}

export function navIconClass({ active, highlighted }: NavItemState): string {
  return `h-5 w-5 flex-shrink-0 ${active ? NAV_ICON_SELECTED : highlighted ? NAV_ICON_HIGHLIGHTED : NAV_ICON_REST}`
}
