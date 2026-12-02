/**
 * T-195: the "Who it's for" page (/trades, the URL kept), as data. It says
 * that any business can add its own services and prices, with templates as a
 * head start: the page used to read as if only six trades were served.
 *
 * The template cards are their own list (pack id, label, a line from the
 * customer's side, an optional page), so a template needs no landing page to
 * appear; their order is the pack registry's (lib/vertical-packs), and a test
 * keeps the two in step. Each customer line is checked against its pack's own
 * questions in that test. A sentence about what the product reads or works
 * out is written through `says` (Docs/design/ai-capabilities.md).
 */
import { PRODUCT_NAME } from '@qolumns/shared'
import { says } from './ai-claims'

export const WHO_META = {
  // T-223: under 60 and under 155 characters, as every page's are (lib/marketing/site-pages.ts)
  title: `Estimates for Any Business That Prices Jobs | ${PRODUCT_NAME}`,
  description: 'Your customer fills in a short form, adds photos and sees an estimate in your prices. Start from a ready-made template or add your own services.',
} as const

export const WHO_HERO = {
  heading: 'For any business that prices jobs.',
  lede: 'Your customer fills in a short form, adds a photo or two, and sees an estimate in your prices, while you’re still on another job. You get the lead before they ask the next company.',
} as const

export const WHO_FITS = {
  heading: 'Where it works best',
  points: [
    { title: 'Customers already ask you for prices', text: 'Through your website, your quote link or a QR code.' },
    { title: 'The job can be priced from a few answers and photos', text: 'Replacements, installs and other jobs with a known price list.' },
    { title: 'You can’t always answer straight away', text: 'You’re on a job, driving, or it’s 9 at night. Your customer still sees an estimate.' },
  ],
  quiet: 'Less suited to emergency call-outs and fault-finding, where nobody can price the job before seeing it.',
} as const

export interface TemplateCard {
  /** The vertical pack it starts from (lib/vertical-packs) */
  packId: string
  label: string
  /** One line from the customer's side: what they do on the form */
  customer: string
  /**
   * T-225: also a link in the site footer's "Who it's for" (lib/marketing/template-links.ts). For a
   * template with no page of its own: one with a page is in the footer already.
   */
  footer?: boolean
}

/** In the pack registry's order (a test checks it) */
/**
 * T-196: a card's line of services. Nothing when the template's only service
 * has the card's own name (it would say the title twice). The "·" between
 * two names is tied to the name before it by a space that does not break, so
 * a line never starts with one.
 */
export function cardServiceLine(label: string, serviceNames: string[]): string | null {
  const names = serviceNames.map((n) => n.trim()).filter(Boolean)
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
  if (names.length === 0 || (names.length === 1 && same(names[0] ?? '', label.trim()))) return null
  return names.join('\u00A0· ')
}

export const TEMPLATE_CARDS: readonly TemplateCard[] = [
  { packId: 'water-heater-us', label: 'Water heaters', customer: 'The customer photographs the label on the tank and says where it is.' },
  { packId: 'hvac-replacement-us', label: 'HVAC', customer: 'The customer photographs the rating plate. For a mini-split, they say how many rooms.' },
  { packId: 'electrical-us', label: 'Electrical', customer: 'The customer photographs the panel label and says how far the charger is from it.' },
  { packId: 'plumbing-fixtures-us', label: 'Plumbing', customer: 'The customer counts the toilets, faucets and disposals to replace.' },
  { packId: 'garage-doors-us', label: 'Garage doors', customer: 'The customer picks the door size and style, or the number of springs.' },
  { packId: 'painting-decorating-us', label: 'Painting', customer: 'The customer counts the rooms, or photographs the outside walls.' },
  { packId: 'fencing-us', label: 'Fence installation', customer: 'The customer gives the length, height and material.' },
  { packId: 'junk-removal-us', label: 'Junk removal', customer: 'The customer photographs the pile and picks how much of a truck it fills.' },
  { packId: 'pressure-washing-us', label: 'Pressure washing', customer: 'The customer picks what needs cleaning and how big it is.' },
  // T-225: the seven templates of T-224. No page of their own yet: the card and the footer link go to sign-up with the template picked.
  { packId: 'cleaning-us', label: 'Cleaning', customer: 'The customer counts the bedrooms and bathrooms and picks the kind of clean.', footer: true },
  { packId: 'moving-us', label: 'Moving', customer: 'The customer picks the size of the home, the stairs and how far.', footer: true },
  { packId: 'pest-control-us', label: 'Pest control', customer: 'The customer picks the size of the home and where to treat.', footer: true },
  { packId: 'roofing-us', label: 'Roofing', customer: 'The customer picks the problem, or gives the size of the home for a new roof.', footer: true },
  { packId: 'handyman-us', label: 'Handyman', customer: 'The customer books hours, or counts the small jobs.', footer: true },
  { packId: 'landscaping-us', label: 'Landscaping and lawn care', customer: 'The customer picks the size of the yard, or counts the plants.', footer: true },
  { packId: 'tree-care-us', label: 'Tree care', customer: 'The customer counts the trees by height, or the stumps by width.', footer: true },
]

export const WHO_TEMPLATES = {
  heading: 'Ready-made templates',
  lede: 'A head start, not a limit. Start from one and change anything: services, questions and prices. The rates are typical ones to make your own.',
  seeHow: 'See how it works',
  start: 'Start with this template',
} as const

/**
 * The ways setup offers to add a business, in setup's own order and words (components/onboarding/TradeStep.tsx:
 * a template, or "Something else" → "Read my website" / "I'll describe it"). Each with what happens next.
 */
export const WHO_OTHER = {
  id: 'other',
  heading: 'Any business can add its own services and prices.',
  text: 'Not on the list? You don’t need a template. Add your business in minutes, then change anything.',
  ways: [
    { title: 'Start from a template', text: 'Pick the closest trade. Its services, questions and typical prices are filled in for you to change.' },
    { title: says(['service-draft'], 'Read my website'), text: says(['service-draft'], 'Give your website’s address. Your services are drafted from it for you to check and price.') },
    { title: 'I’ll describe it', text: says(['service-draft', 'price-sentence'], 'Say what you offer and how you charge, in your own words. It becomes services and prices for you to check.') },
  ],
  likeLabel: 'Businesses like:',
  // T-225: four of these now have a template and a card above (tree work, lawn care, handyman jobs, moving), so four others took their places
  like: ['Gutter cleaning', 'Pool cleaning', 'Flooring', 'Window cleaning', 'Car detailing', 'Carpet cleaning', 'Appliance installation', 'Deck building', 'Dog grooming', 'Chimney sweeping'],
} as const

export const WHO_CLOSING = { heading: 'Never lose a lead to a slower quote.' } as const
