/**
 * T-220: where the mobile app is, in the two stores. THE ONE PLACE: no page, email or script types a
 * store address or the app's id (a unit test reads the source for them).
 *
 * The badges are the stores' own artwork, as downloaded on 29 Nov 2026 and never redrawn, recoloured,
 * cropped or given an effect:
 *   public/badges/app-store.svg    Apple's "Download on the App Store", black, English
 *                                  (developer.apple.com/app-store/marketing/guidelines: the file its
 *                                  own marketing tools serve). No clear space in the file: the
 *                                  component keeps a quarter of the badge's height round it.
 *   public/badges/google-play.png  Google's "Get it on Google Play", English (play.google.com's own
 *                                  badge file; Google's badge page links no SVG). 646 x 250, of which
 *                                  the badge is 564 x 168: the clear space Google asks for (a quarter
 *                                  of the badge's height) is part of the file.
 * Both stores ask for a badge at least 40 px tall on a screen.
 *
 * Pure and client-safe.
 */

export type StoreId = 'ios' | 'android'

export interface Store {
  id: StoreId
  url: string
  /** The badge's alt text: the words on it */
  alt: string
  badge: string
  /** The file's own size, and the badge inside it (a file may carry its clear space) */
  file: { width: number; height: number }
  art: { width: number; height: number }
}

/** The app's id in Apple's store (the Smart App Banner needs it by itself) */
export const IOS_APP_ID = '6839379619'

export const APP_STORES: Record<StoreId, Store> = {
  ios: {
    id: 'ios',
    url: `https://apps.apple.com/app/qolumns-quotes-estimates/id${IOS_APP_ID}`,
    alt: 'Download on the App Store',
    badge: '/badges/app-store.svg',
    file: { width: 119.66407, height: 40 },
    art: { width: 119.66407, height: 40 },
  },
  android: {
    id: 'android',
    url: 'https://play.google.com/store/apps/details?id=com.qolumns.app',
    alt: 'Get it on Google Play',
    badge: '/badges/google-play.png',
    file: { width: 646, height: 250 },
    art: { width: 564, height: 168 },
  },
}

/** The smallest a badge may be drawn on a screen (both stores' rule) */
export const BADGE_MIN_HEIGHT = 40
/** Clear space round a badge: a quarter of its height (both stores' rule) */
export const BADGE_CLEAR_SPACE = 0.25

/**
 * How an image of a badge is drawn `height` px tall with its clear space kept: the image's own
 * size, and the space the component still has to add round it (none where the file carries it).
 */
export function badgeBox(store: Store, height: number): { width: number; height: number; pad: number } {
  const tall = Math.max(BADGE_MIN_HEIGHT, height)
  const scale = tall / store.art.height
  const inFile = (store.file.height - store.art.height) / 2 / store.art.height
  const round = (n: number) => Math.round(n * 100) / 100
  return { width: round(store.file.width * scale), height: round(store.file.height * scale), pad: round(Math.max(0, BADGE_CLEAR_SPACE - inFile) * tall) }
}

/** The address the QR code and every "get the app" link point at: it sends a phone to its own store */
export const GET_APP_PATH = '/get-app'
/** Where anything that is not a phone is sent: the home page's section about the app */
export const APP_SECTION_ID = 'the-app'
export const APP_SECTION_HREF = `/#${APP_SECTION_ID}`

export type Device = 'ios' | 'android' | 'other'

/**
 * Which kind of device a browser says it is. An iPad that asks for desktop sites calls itself a
 * Mac: only the page can tell (it has touch points), so the page passes them.
 */
export function deviceOf(userAgent: string | null | undefined, touchPoints = 0): Device {
  const ua = userAgent ?? ''
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios'
  if (/Macintosh/i.test(ua) && touchPoints > 1) return 'ios'
  if (/Android/i.test(ua)) return 'android'
  return 'other'
}

/** Both badges, always: a phone's own store first, and the App Store first on anything else */
export function storeOrder(device: Device): Store[] {
  return device === 'android' ? [APP_STORES.android, APP_STORES.ios] : [APP_STORES.ios, APP_STORES.android]
}

/** The QR code is for a desktop: a phone is already holding the thing the code is for */
export const showsQr = (device: Device): boolean => device === 'other'

/** Where GET_APP_PATH sends a device */
export function getAppTarget(device: Device): string {
  return device === 'ios' ? APP_STORES.ios.url : device === 'android' ? APP_STORES.android.url : APP_SECTION_HREF
}

/**
 * The lines both companies ask for wherever their badges appear (the site's footer, and the
 * portal's panel). Apple: the credit lines of its App Store marketing guidelines, "Legal
 * requirements" (the wording for use outside the United States). Google: its badge guidelines' line.
 */
export const STORE_ATTRIBUTION: readonly string[] = [
  'Apple and the Apple logo are trademarks of Apple Inc., registered in the U.S. and other countries. App Store is a service mark of Apple Inc., registered in the U.S. and other countries.',
  'Google Play and the Google Play logo are trademarks of Google LLC.',
]

/** What the app is for, in one line, wherever the badges are shown to a business */
export const APP_LINE = 'Quote, approve and follow every job from your phone.'
