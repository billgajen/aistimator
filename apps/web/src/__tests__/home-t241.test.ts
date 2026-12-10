/**
 * T-241: Home's first phone screen (design option B, "price up close"; Docs/design/system.md, "Home's first phone
 * screen"). Under 640 px only; from 640 px the hero is as it was (verify-t241 holds it to the live site's boxes).
 */
import { describe, it, expect } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync, statSync } from 'fs'
import { join } from 'path'
import { DEMO_BUSINESS_NAME, DEMO_PRIMARY_COLOR, FREE_ALLOWANCE } from '@qolumns/shared'
import { HERO, HERO_DEMO_FRAMES, HERO_HEADLINE_MAX, HERO_KEYS, HERO_VARIANTS, PHONE_HERO } from '@/lib/marketing/home-copy'
import { marketingExample } from '@/lib/marketing/examples'
import { PHONE_HERO_PHOTO, PhoneHeroVisual, phoneHeroLabel } from '@/components/marketing/home/PhoneHeroVisual'
import { NO_PHOTO_ON_PHONE, PHONE_MEDIA } from '@/components/marketing/home/HeroPhoto'
import config from '../../tailwind.config'

const ROOT = join(__dirname, '..', '..', '..', '..')
const WEB = join(ROOT, 'apps/web')
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8')
const code = (rel: string) =>
  read(rel)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, '')
    .replace(/(^|[^:'"`])\/\/.*$/gm, '$1')

const demo = marketingExample(undefined, 'USD')
const content = {
  businessName: DEMO_BUSINESS_NAME,
  primaryColor: DEMO_PRIMARY_COLOR,
  serviceName: demo.serviceName,
  question: demo.question,
  answer: demo.answer,
  customerName: demo.customerName,
  lines: demo.lines,
  total: demo.total,
  currency: 'USD' as const,
  locale: 'en-US',
  acceptNote: HERO_DEMO_FRAMES.acceptNote(DEMO_BUSINESS_NAME),
  estimateLabel: 'Your estimate',
  photoLine: 'photo added',
  photoSrc: PHONE_HERO_PHOTO.src,
}

describe('T-241: the words', () => {
  it('every hero headline is 60 characters or fewer, so it stays in two lines on a 390 px phone', () => {
    expect(HERO_HEADLINE_MAX).toBe(60)
    const all = [HERO.headline, ...HERO_KEYS.map((k) => HERO_VARIANTS[k].headline)]
    expect(all).toHaveLength(6)
    for (const headline of all) expect(headline.length, headline).toBeLessThanOrEqual(HERO_HEADLINE_MAX)
  })

  it('"Every job is different" is shortened with its meaning kept (it was 64 characters)', () => {
    expect(HERO_VARIANTS['every-job'].headline).toBe('"Every job is different." You can still give a price online.')
    expect(HERO_VARIANTS['every-job'].headline).toHaveLength(60)
  })

  it('the phone subline is the same for every ad, the button names the free offer, the trust line says no contract', () => {
    expect(PHONE_HERO).toEqual({
      subline: 'They send a photo. They get your price. You approve.',
      button: `Try it free: ${FREE_ALLOWANCE.US!.quotes} quotes, no card`,
      trust: 'No contract. Cancel any time.',
    })
    expect(PHONE_HERO.button).toBe('Try it free: 10 quotes, no card')
    for (const said of Object.values(PHONE_HERO)) expect(said).not.toMatch(/exact/i)
  })
})

describe('T-241: the page under 640 px', () => {
  const page = code('apps/web/src/app/page.tsx')

  it('Home hides the header\'s button on a phone; no other page does', () => {
    expect(page).toContain('<SiteNav phoneCta={false} />')
    for (const other of ['apps/web/src/app/pricing/page.tsx', 'apps/web/src/app/features/page.tsx', 'apps/web/src/components/marketing/TradeLanding.tsx', 'apps/web/src/app/demo/page.tsx']) {
      expect(code(other), other).not.toContain('phoneCta')
    }
  })

  it('the phone parts are under 640 px only, and the photograph, the small line and the three frames from 640 px', () => {
    expect(page).toContain('<span className="sm:hidden" data-testid="hero-subline-phone">')
    expect(page).toContain('<span className="hidden sm:inline">{hero.subline}</span>')
    expect(page).toContain('<PhoneHeroVisual content={phoneHero} className="mt-3 sm:hidden" />')
    expect(page).toContain('<p className="-mt-1.5 text-center text-sm text-text-muted sm:hidden" data-testid="hero-trust">{PHONE_HERO.trust}</p>')
    expect(page).toContain('<p className="hero-small-line mt-3 hidden text-xs text-text-muted sm:block">{HERO.smallLine}</p>')
    expect(page).toContain('<div className="mt-10 hidden sm:block lg:mt-12">')
    // one button: the phone's words under 640 px, the full offer from 640 px; the same link, its tracking kept
    expect(page).toMatch(/<Link href="\/signup" className=\{HERO_MAIN_CTA\} data-testid="hero-signup" data-cta="main">\s*<span className="sm:hidden">\{PHONE_HERO\.button\}<\/span>\s*<span className="hidden sm:inline">\{freeOfferLabel\(\)\}<\/span>/)
    expect(page).toContain('text-display-xs font-extrabold text-text-primary sm:text-display-md lg:text-display-lg')
  })

  it('the headline on a phone is 26 px, a step of the scale', () => {
    const sizes = (config.theme!.extend as { fontSize: Record<string, [string, Record<string, string>]> }).fontSize
    expect(sizes['display-xs']).toEqual(['1.625rem', { lineHeight: '1.1', letterSpacing: '-0.01em' }])
  })

  it('the hero photograph is not shown on a phone, and not downloaded: the phone source is an empty image', () => {
    expect(PHONE_MEDIA).toBe('(max-width: 639px)')
    expect(NO_PHOTO_ON_PHONE).toMatch(/^data:image\/gif;base64,/)
    expect(code('apps/web/src/components/marketing/home/HeroPhoto.tsx')).toContain('<source media={PHONE_MEDIA} srcSet={NO_PHOTO_ON_PHONE} />')
    const css = read('apps/web/src/app/globals.css')
    expect(css).toMatch(/@media \(max-width: 639px\) \{\s*\.home-hero > \.hero-photo \{ display: none; \}\s*\.home-hero > \.hero-inner \{ padding-top: 1\.25rem; \}/)
    expect(css).toContain('.hero-photo picture { display: contents; }')
  })
})

describe('T-241: the picture', () => {
  const html = renderToStaticMarkup(createElement(PhoneHeroVisual, { content }))

  it('shows the real painting example: its question and answer, the total and both price lines, the estimate\'s own line', () => {
    expect(demo.total).toBe(1200)
    for (const said of ['Interior Painting', 'How many rooms?', '>3<', '$1,200.00', 'Walls &amp; ceilings, 3 rooms', '$1,125.00', 'Visit and setup', '$75.00', 'Estimate prepared for Alex R.', 'Example Home Services confirms it, then you can accept.', 'Your estimate']) {
      expect(html, said).toContain(said)
    }
  })

  it('is a picture with one sentence for a screen reader, and no link or button inside', () => {
    expect(html).toMatch(/^<div role="img" aria-label="[^"]+"/)
    expect(phoneHeroLabel(content)).toBe('A customer’s request with a photo of a room becomes an estimate of $1,200.00 from Example Home Services, which the business confirms before the customer can accept.')
    expect(html).not.toMatch(/<a |<button/)
    expect(html.match(/<img /g)).toHaveLength(1)
    expect(html).toContain('alt=""')
  })

  it('is a server component: no script of its own', () => {
    expect(read('apps/web/src/components/marketing/home/PhoneHeroVisual.tsx')).not.toContain("'use client'")
  })

  it('its one image is the room photo at 480 px, 8 KB at most, with its size set', () => {
    expect(PHONE_HERO_PHOTO).toEqual({ src: '/demo/sample-room-to-paint-480.webp', width: 480, height: 358 })
    expect(statSync(join(WEB, 'public', PHONE_HERO_PHOTO.src)).size).toBeLessThanOrEqual(8_200)
    expect(html).toContain('width="480" height="358"')
  })

  it('moves once, finished by 1.3 s: transform, opacity and the arrow\'s stroke only, no loop', () => {
    const css = read('apps/web/src/app/globals.css')
    const block = css.slice(css.indexOf("/* ---- T-241: Home's phone picture"), css.indexOf("The home page's product demo"))
    const runs = [...block.matchAll(/animation: (phone-hero-[a-z]+) (var\(--motion-enter\)|\d+ms) var\(--ease-(?:enter|move)\) (\d+)ms both;/g)]
    expect(runs.map((r) => r[1])).toEqual(['phone-hero-card', 'phone-hero-draw', 'phone-hero-rise'])
    const ms = (d: string) => (d === 'var(--motion-enter)' ? 250 : parseInt(d, 10))
    expect(runs.map((r) => ms(r[2]!) + parseInt(r[3]!, 10))).toEqual([550, 1050, 1300])
    expect(block).not.toMatch(/infinite|alternate/)
    const props = new Set([...block.matchAll(/(?:from|to) \{ ([a-z-]+):/g)].map((m) => m[1]))
    expect([...props].sort()).toEqual(['opacity', 'stroke-dashoffset'])
    expect(block).toMatch(/@keyframes phone-hero-card \{ from \{ opacity: 0; transform: translateX\(-14px\); \}/)
  })
})

describe('T-241: the design system decides first', () => {
  it('system.md has the phone hero, its 26 px size and its motion', () => {
    const md = read('Docs/design/system.md')
    expect(md).toContain('| `text-display-xs` | 26 px |')
    expect(md).toContain("**Home's first phone screen (T-241")
    expect(md).toContain("**On a phone (under 640 px, T-241) Home's hero entrance is the picture's**")
  })
})
