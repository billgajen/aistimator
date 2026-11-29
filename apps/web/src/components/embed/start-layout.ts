/**
 * T-218: how the start screen's choices are laid out. Classes only, kept in one place so the rule
 * can be tested. (This file is under `components` on purpose: Tailwind makes a class only when it
 * finds it in `src/app` or `src/components`, so a class written only in `src/lib` would not exist.)
 */
/**
 * Large cards that fill the width. On a phone each is at least 96 px tall with a 40 px mark, a
 * bold 20 px title and one line. From 640 px they sit in a centred column no wider than 560 px;
 * four choices (none today: there are three at most) would sit two by two.
 */
export const START_LAYOUT = {
  column: 'mx-auto w-full max-w-[560px]',
  grid: 'mx-auto w-full max-w-[560px] sm:max-w-[720px]',
  list: 'grid grid-cols-1 gap-3 sm:gap-4',
  listOfFour: 'grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4',
  card: 'flex w-full items-center gap-4 rounded-3xl border-2 px-5 py-5 text-left transition active:scale-[0.995] focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2',
  /** The estimate: filled in the business's colour, a little taller, the one that stands out (each kind holds its own least height: two on one element would fight) */
  cardFirst: 'min-h-[112px] border-primary bg-primary text-on-primary shadow-warm-md hover:bg-primary-hover',
  cardOther: 'min-h-[96px] border-field bg-white text-text-primary hover:border-primary hover:bg-surface',
  mark: 'h-10 w-10 shrink-0',
  title: 'block font-display text-xl font-bold leading-tight',
  line: 'mt-1 block text-[15px] leading-snug',
} as const

/** The width of the block and the list's own classes, for the number of choices on show */
export function startLayout(count: number): { width: string; list: string } {
  return count === 4 ? { width: START_LAYOUT.grid, list: START_LAYOUT.listOfFour } : { width: START_LAYOUT.column, list: START_LAYOUT.list }
}
