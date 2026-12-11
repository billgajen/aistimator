import { formatMoney, preparedForLine } from '@qolumns/shared'
import { brandStyleVars } from '@/lib/color'

/**
 * T-241: the picture on Home's first phone screen (Docs/design/system.md, "Home's first phone screen"; design
 * option B, "price up close"). Shown under 640 px only; from 640 px the three-frame hero demo is the picture.
 *
 * The customer's side of the request (the form card: the template's question, its answer and one photo) and,
 * along one arrow, the estimate it becomes on their phone: the business's name, the total in large figures and
 * the estimate's own line saying the business confirms it first, then the two price lines. Every word and figure
 * is the default example's (lib/marketing/examples.ts) and the product's own lines, as in the hero demo.
 *
 * A server component with no script: the entrance is CSS (globals.css, "Home's phone picture"), once, finished by
 * 1.3 s; under reduced motion the global rule shows the finished picture. It is a picture: a screen reader gets
 * one sentence. Text inside is 12 px and up (system.md, Imagery and Motion).
 */
export interface PhoneHeroContent {
  businessName: string
  primaryColor: string
  serviceName: string
  question: string
  answer: string
  customerName: string
  lines: Array<{ label: string; amount: number }>
  total: number
  currency: 'USD' | 'GBP'
  locale: string
  /** The estimate's own line under the price ("… confirms it, then you can accept.") */
  acceptNote: string
  /** The estimate's label over the price */
  estimateLabel: string
  /** The request form's photo line and the 480 px room photo (public/demo) */
  photoLine: string
  photoSrc: string
}

/** The sample room photo at 480 px (about 8 KB): the only image in the phone's first screen */
export const PHONE_HERO_PHOTO = { src: '/demo/sample-room-to-paint-480.webp', width: 480, height: 358 } as const

export function phoneHeroLabel(c: Pick<PhoneHeroContent, 'businessName' | 'total' | 'currency' | 'locale'>): string {
  return `A customer’s request with a photo of a room becomes an estimate of ${formatMoney(c.total, c.currency, c.locale)} from ${c.businessName}, which the business confirms before the customer can accept.`
}

/** `photoLoading`: "lazy" where the picture starts under the fold (the sign-up page on a phone, T-242); Home's is above it */
export function PhoneHeroVisual({ content, className = '', photoLoading }: { content: PhoneHeroContent; className?: string; photoLoading?: 'lazy' }) {
  const money = (n: number) => formatMoney(n, content.currency, content.locale)
  return (
    <div role="img" aria-label={phoneHeroLabel(content)} className={`relative h-[284px] overflow-hidden ${className}`} data-testid="phone-hero-visual">
      {/* the customer's request: the template's question and answer, and one photo */}
      <div className="phone-hero-card absolute left-0 top-11 w-[164px] rounded-2xl border border-border bg-white p-3 shadow-warm-md" data-testid="phone-hero-card">
        <p className="text-xs font-semibold text-text-secondary">{content.serviceName}</p>
        <p className="mt-1.5 text-sm font-semibold leading-tight text-text-primary">{content.question}</p>
        <div className="mt-1.5 flex h-8 items-center rounded-lg border border-field bg-background px-2.5 text-sm text-text-primary">{content.answer}</div>
        {/* eslint-disable-next-line @next/next/no-img-element -- an 8 KB WebP served as it is, with its size set */}
        <img
          src={content.photoSrc}
          alt=""
          width={PHONE_HERO_PHOTO.width}
          height={PHONE_HERO_PHOTO.height}
          decoding="async"
          loading={photoLoading}
          className="mt-2.5 block h-20 w-[138px] rounded-lg border border-border object-cover"
          data-testid="phone-hero-photo"
        />
        <p className="mt-1.5 text-xs text-text-secondary">
          <span className="figure">1</span> {content.photoLine}
        </p>
      </div>

      {/* one arrow from the request to the estimate, drawn once */}
      <svg className="phone-hero-arrow absolute left-[60px] top-0 text-primary" width="100" height="104" viewBox="0 0 100 104" fill="none" aria-hidden="true">
        <path d="M10 38 C 22 4, 70 2, 86 90" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
        <path d="M77 82 L 86 92 L 93 80" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>

      {/* the estimate on the customer's phone, in the business's colour (system.md: the one device frame) */}
      <div
        className="phone-hero-phone absolute right-0 top-1.5 h-[320px] w-[208px] overflow-hidden bg-background shadow-warm-lg"
        style={brandStyleVars(content.primaryColor)}
        data-testid="phone-hero-phone"
      >
        {/* the estimate page's header, without the logo: in a frame this narrow the name keeps one line */}
        <div className="px-3 pb-2.5 pt-4">
          <p className="font-display text-sm font-bold leading-tight text-text-primary">{content.businessName}</p>
          <p className="mt-0.5 text-xs leading-4 text-text-muted">{preparedForLine(false, content.customerName)}</p>
        </div>
        <div className="phone-hero-price bg-primary px-3 py-3.5 text-on-primary" data-testid="phone-hero-price">
          <p className="text-xs font-semibold uppercase tracking-[0.14em]">{content.estimateLabel}</p>
          <p className="figure mt-1.5 text-display-xs font-medium leading-none" data-testid="phone-hero-total">{money(content.total)}</p>
          <p className="mt-2.5 text-xs leading-4">{content.acceptNote}</p>
        </div>
        <ul className="space-y-1.5 px-3 pt-3 text-xs leading-4 text-text-primary">
          {content.lines.map((line) => (
            <li key={line.label} className="flex justify-between gap-1.5">
              <span className="min-w-0">{line.label}</span>
              <span className="figure shrink-0 whitespace-nowrap">{money(line.amount)}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
