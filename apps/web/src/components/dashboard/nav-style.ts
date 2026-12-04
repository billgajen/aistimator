/**
 * T-218: how one item of the dashboard menu is drawn. The same panel is the phone menu, so there
 * is one answer for both.
 *
 *   an item              quiet text, a grey ground on hover
 *   the selected item    the mint pill, in the brand's green (every item, the highlighted one too)
 *   a highlighted item   T-229 (the owner's decision, 4 Dec 2026, replacing T-218's pink ground):
 *                        drawn like every other item, and only its icon is marked out, inside a
 *                        small filled circle of the accent yellow (`NAV_ICON_MARK`), the icon in
 *                        `on-accent` ink (9.7:1). The circle is there whether or not the item is the
 *                        selected one. No new colour, only tokens (Docs/design/system.md).
 *
 * The count badge has its own ground (`NEEDS_YOU_MARK`), so it reads the same on all of them.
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

export const NAV_ICON_SELECTED = 'text-primary'
export const NAV_ICON_REST = 'text-text-muted'
/** The highlighted item's icon: smaller, in ink, inside its circle */
export const NAV_ICON_HIGHLIGHTED = 'text-on-accent'
/** T-229: the small filled circle the highlighted item's icon sits in. It takes the room of an ordinary icon (20 px), so the labels stay in line. */
export const NAV_ICON_MARK = '-m-1 inline-flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-accent'

/** The token pairs behind each state, for the contrast test: [text, icon, ground] */
export const NAV_ITEM_TOKENS = {
  selected: ['primary', 'primary', 'mint'],
} as const
/** The highlighted icon and its circle, for the contrast test: [icon, ground] */
export const NAV_ICON_MARK_TOKENS = ['on-accent', 'accent'] as const

/** Every item, the highlighted one too, is drawn the same; selected wins */
export function navItemClass({ active }: NavItemState): string {
  return `${NAV_ITEM_BASE} ${active ? NAV_ITEM_SELECTED : NAV_ITEM_REST}`
}

export function navIconClass({ active, highlighted }: NavItemState): string {
  if (highlighted) return `h-4 w-4 flex-shrink-0 ${NAV_ICON_HIGHLIGHTED}`
  return `h-5 w-5 flex-shrink-0 ${active ? NAV_ICON_SELECTED : NAV_ICON_REST}`
}
