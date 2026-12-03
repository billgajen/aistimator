import { describe, expect, it } from 'vitest'
import { HERO, HERO_VARIANTS, heroFor } from '@/lib/marketing/home-copy'

describe("Home's hero matched to a Meta ad (?h=)", () => {
  it('a known key gives its headline and subline; any other value, or none, gives HERO', () => {
    expect(heroFor('lost-jobs')).toEqual({ headline: 'Some of your lost jobs never even called you.', subline: 'Show them your price instantly, from your own price list.' })
    for (const key of Object.keys(HERO_VARIANTS)) expect(heroFor(key)).toBe(HERO_VARIANTS[key as keyof typeof HERO_VARIANTS])
    for (const key of [undefined, null, '', 'anything-else', 'toString', '__proto__']) {
      expect(heroFor(key)).toEqual({ headline: HERO.headline, subline: HERO.subline })
    }
  })
})
