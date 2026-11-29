/** T-154: the marketing links, shared by the desktop bar and the phone menu */
export const NAV_LINKS = [
  { href: '/features', label: 'Features' },
  { href: '/pricing', label: 'Pricing' },
  { href: '/trades', label: 'Who it’s for' },
  { href: '/demo', label: 'Try it as a customer' },
  { href: '/login', label: 'Log in' },
] as const

/** The header button's words at every width (T-165; T-155 had it below md only). In-page buttons say freeOfferLabel(). */
/**
 * T-219: the menu as it is drawn. Once the assistant is open to every business she has her own
 * page, and its link sits between Features and Pricing; until then the menu is `NAV_LINKS` as it was.
 */
export function navLinks(murph: { href: string; label: string } | null): ReadonlyArray<{ href: string; label: string }> {
  if (!murph) return NAV_LINKS
  const at = NAV_LINKS.findIndex((link) => link.href === '/pricing')
  return [...NAV_LINKS.slice(0, at), murph, ...NAV_LINKS.slice(at)]
}

export const HEADER_SHORT_CTA = 'Try it free'
