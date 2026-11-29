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

/**
 * T-219: presence on a wide screen. The cards keep their T-218 sizes; what grows is the business
 * itself. On the quote link page (never inside a business's own page, where the frame is the
 * business's to size) the logo and the name are larger from 640 px, the block is centred in the
 * height of the screen, and a soft tint of the business's own colour lies behind its name, fading
 * into the page before the cards.
 */
export const START_PRESENCE = {
  /** The logo: 56 px on a phone and in a frame; larger on the page from 640 px */
  logo: 'mx-auto mb-4 h-14 max-w-[200px] object-contain',
  logoHosted: 'mx-auto mb-4 h-14 max-w-[200px] object-contain sm:mb-6 sm:h-20 sm:max-w-[300px] lg:h-24',
  name: 'font-display text-2xl font-extrabold leading-tight text-text-primary sm:text-3xl',
  nameHosted: 'font-display text-2xl font-extrabold leading-tight text-text-primary sm:text-4xl lg:text-5xl',
  line: 'mt-3 text-lg text-text-secondary',
  lineHosted: 'mt-3 text-lg text-text-secondary sm:mt-4 sm:text-xl',
  /** The page while the choices are on show: a column, so the block can be placed in its height */
  page: ' relative flex flex-col',
  /** Above the block and under it: upper-middle on a phone (two parts to three), the middle from 640 px */
  above: 'flex-[2] sm:flex-1',
  below: 'flex-[3] sm:flex-1',
  /** The tint: the business's colour at a tenth, from the top of the page, gone by the middle of the screen */
  tint: 'pointer-events-none absolute inset-x-0 top-0 h-[55vh] bg-gradient-to-b from-primary/10 to-transparent',
  /** What stands on the tint is above it */
  over: 'relative',
} as const

/** The width of the block and the list's own classes, for the number of choices on show */
export function startLayout(count: number): { width: string; list: string } {
  return count === 4 ? { width: START_LAYOUT.grid, list: START_LAYOUT.listOfFour } : { width: START_LAYOUT.column, list: START_LAYOUT.list }
}
