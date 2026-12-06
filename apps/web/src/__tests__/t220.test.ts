/**
 * T-220: the app's store badges, the fixes from the first real calls, visits moved on a call, the
 * business phone, the home page's section and the pre-made sample call.
 *
 *   stores     both addresses live in ONE module; a phone's own store comes first; /get-app sends a
 *              phone to its store; the app and "Coming soon" never appear together
 *   locale     a business's money and dates are written its own market's way wherever a call shows
 *              them, and a new business starts on the market its own time zone belongs to
 *   call       "{comma}" is never kept; no free times in the middle of an estimate's questions; a card
 *              waits for her to stop speaking; what she did is kept in order
 *   offers     only what the business has written
 *   visits     her own tools move and cancel the caller's OWN visit, after a yes; inside the cut-off
 *              it is passed on
 *   phone      shown and said only when the business has given one
 *   demo       the recorded sample call's timings, and the live demo off unless switched on
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { DEFAULT_REGION, formatMoney, getRegion, regionForTimeZone } from '@qolumns/shared'
import { GET as getApp } from '@/app/get-app/route'
import { APP_SECTION_HREF, APP_STORES, BADGE_MIN_HEIGHT, GET_APP_PATH, IOS_APP_ID, STORE_ATTRIBUTION, badgeBox, deviceOf, getAppTarget, showsQr, storeOrder } from '@/lib/app-stores'
import { cleanTranscript, outcomeOf } from '@/lib/assistant/calls'
import { CardHold } from '@/lib/assistant/card-hold'
import { DEMO_GREETING, DEMO_SAMPLE, demoActions, demoGreeting, demoLive, demoRecording, sampleWhen } from '@/lib/assistant/demo'
import { generateHandoverCustomerEmailHtml } from '@/lib/assistant/email-templates'
import { didFromEvents } from '@/lib/assistant/handover'
import { buildBackendInstruction, buildInstruction, buildVoiceInstruction, type CallSetup } from '@/lib/assistant/instructions'
import { moneyWords } from '@/lib/assistant/money-words'
import { notesFromRecord } from '@/lib/assistant/notes'
import { isTestSlot } from '@/lib/assistant/slots'
import { cardTimes, timelineOf, timelineRows } from '@/lib/assistant/timeline'
import { TIMES_NOT_NOW, TOOL_NAMES, runTool, timesAllowed, type ToolActions } from '@/lib/assistant/tools'
import { heardText, spokenText } from '@/lib/assistant/turn-rules'
import { VISIT_NOT_CONFIRMED, VISIT_NOT_ON_THIS_CALL, VISIT_NOT_THEIRS, VISIT_TOO_LATE_WORDS, phoneDigits, sameCustomer, tooLateForTheTeam } from '@/lib/assistant/visit-change'
import { BUSINESS_PHONE_ERROR, businessPhoneOf } from '@/lib/business-phone'
import { generateBookingEmailHtml } from '@/lib/calendar/email-templates'
import { dayLabel } from '@/lib/calendar/words'
import { MURPH_HOME } from '@/lib/marketing/murph-copy'
import { DEMO_CARD_TIMES, DEMO_MAX_SECONDS, demoAt, demoCallFor, demoCalls, demoCardShown, demoProblems, namesADate, type DemoCall } from '@/lib/marketing/murph-demo'
import { PLAN_APP, PLAN_CHANNEL_LINES, UPCOMING, appAvailability, isLive, soonMark, upcomingFaq } from '@/lib/marketing/plan-claims'
import { sampleFormat, visitorRegion } from '@/lib/marketing/visitor-region'
import { testModelKeys } from '../../../../scripts/checks/model-key.mjs'
import { NOW, business, call, priced } from './voice-fixture'

const ROOT = path.resolve(__dirname, '../../../..')
const WEB = 'apps/web/src'
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8')
const files = (folder: string, keep: RegExp = /\.(ts|tsx)$/): string[] =>
  readdirSync(path.join(ROOT, folder)).flatMap((name) => {
    const full = `${folder}/${name}`
    if (statSync(path.join(ROOT, full)).isDirectory()) return name === 'node_modules' || name === '__tests__' ? [] : files(full, keep)
    return keep.test(name) ? [full] : []
  })
const setup = (over: Partial<CallSetup> = {}): CallSetup => ({ hasEmail: true, hasPhone: true, basedIn: '', generalAdvice: true, typical: [], noTypical: [], real: true, canBook: true, ...over })
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36'
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15'
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'

// ---------------------------------------------------------------------------
describe('T-220 A: the app is in both stores', () => {
  it('both badges always; a phone’s own store first; the QR code on a desktop only', () => {
    expect(deviceOf(IPHONE)).toBe('ios')
    expect(deviceOf(IPAD)).toBe('ios')
    expect(deviceOf(ANDROID)).toBe('android')
    expect(deviceOf(MAC)).toBe('other')
    expect(deviceOf(WINDOWS)).toBe('other')
    expect(deviceOf(null)).toBe('other')
    // an iPad that asks for desktop sites calls itself a Mac: its touch points tell
    expect(deviceOf(MAC, 5)).toBe('ios')
    expect(storeOrder(deviceOf(IPHONE)).map((s) => s.id)).toEqual(['ios', 'android'])
    expect(storeOrder(deviceOf(ANDROID)).map((s) => s.id)).toEqual(['android', 'ios'])
    expect(storeOrder(deviceOf(WINDOWS)).map((s) => s.id)).toEqual(['ios', 'android'])
    expect([showsQr('ios'), showsQr('android'), showsQr('other')]).toEqual([false, false, true])
    expect([APP_STORES.ios.alt, APP_STORES.android.alt]).toEqual(['Download on the App Store', 'Get it on Google Play'])
  })

  it('/get-app sends an iPhone to the App Store, Android to Google Play, and anything else to the home page’s section about the app', async () => {
    const to = (ua: string | null) => getApp(new NextRequest(`https://example.test${GET_APP_PATH}`, ua ? { headers: { 'user-agent': ua } } : {}))
    for (const [ua, target] of [[IPHONE, APP_STORES.ios.url], [IPAD, APP_STORES.ios.url], [ANDROID, APP_STORES.android.url], [MAC, `https://example.test${APP_SECTION_HREF}`], [null, `https://example.test${APP_SECTION_HREF}`]] as const) {
      const response = await to(ua)
      expect(response.status, String(ua)).toBe(302)
      expect(response.headers.get('location'), String(ua)).toBe(target)
      expect(response.headers.get('cache-control')).toBe('no-store')
    }
    expect([getAppTarget('ios'), getAppTarget('android'), getAppTarget('other')]).toEqual([APP_STORES.ios.url, APP_STORES.android.url, '/#the-app'])
    expect(read(`${WEB}/app/page.tsx`)).toContain('<section id={APP_SECTION_ID}')
    // the portal's own home is /app: the redirect could not be given that address
    expect(GET_APP_PATH).toBe('/get-app')
  })

  it('the two addresses and the app’s id are typed in ONE module, and nowhere else in the product', () => {
    expect(APP_STORES.ios.url).toBe(`https://apps.apple.com/app/qolumns-quotes-estimates/id${IOS_APP_ID}`)
    expect(APP_STORES.android.url).toBe('https://play.google.com/store/apps/details?id=com.qolumns.app')
    const typed = /apps\.apple\.com|play\.google\.com\/store|6839379619/
    const elsewhere = [...files(WEB), ...files('packages/shared/src'), ...files('apps/worker/src')].filter((file) => file !== `${WEB}/lib/app-stores.ts` && typed.test(read(file)))
    expect(elsewhere).toEqual([])
    // the Smart App Banner is the portal's only, and takes the id from the module
    // (T-223: the portal's head also says noindex, beside the app's id)
    expect(read(`${WEB}/app/(dashboard)/app/layout.tsx`)).toContain('itunes: { appId: IOS_APP_ID },')
    for (const page of ['app/layout.tsx', 'app/page.tsx', 'app/murph/page.tsx', 'app/q', 'app/quote', 'app/embed'].flatMap((p) => (p.endsWith('.tsx') ? [`${WEB}/${p}`] : files(`${WEB}/${p}`)))) expect(read(page), page).not.toMatch(/itunes|apple-itunes-app/)
  })

  it('the badges are the stores’ own files, at one height of 40 px or more, with a quarter of that height clear round them', () => {
    expect(statSync(path.join(ROOT, 'apps/web/public/badges/app-store.svg')).size).toBeGreaterThan(5000)
    expect(statSync(path.join(ROOT, 'apps/web/public/badges/google-play.png')).size).toBeGreaterThan(3000)
    expect(read('apps/web/public/badges/app-store.svg')).toContain('<title>Download_on_the_App_Store_Badge_US-UK_RGB_blk')
    for (const height of [40, 48]) {
      const apple = badgeBox(APP_STORES.ios, height)
      const google = badgeBox(APP_STORES.android, height)
      // the artwork itself is `height` tall in both; Apple's file has no clear space, Google's carries it
      expect(apple.height).toBe(height)
      expect(apple.pad).toBe(height / 4)
      expect(Math.round((google.height * APP_STORES.android.art.height) / APP_STORES.android.file.height)).toBe(height)
      // (Google's own clear space is 41 px of a 168 px badge: a hair under a quarter, and the hair is added)
      expect(google.pad).toBeLessThan(0.5)
      // so each takes the same room: the badge and a quarter of its height above and below
      expect(Math.abs(apple.height + apple.pad * 2 - google.height)).toBeLessThan(1.5)
    }
    expect(badgeBox(APP_STORES.ios, 20).height).toBe(BADGE_MIN_HEIGHT)
    const badges = read(`${WEB}/components/stores/StoreBadges.tsx`)
    expect(badges).toContain('target="_blank" rel="noopener"')
    expect(badges).toContain('alt={store.alt}')
    expect(STORE_ATTRIBUTION.join(' ')).toMatch(/trademarks of Apple Inc\..*App Store is a service mark of Apple Inc\..*Google Play and the Google Play logo are trademarks of Google LLC\./)
    expect(read(`${WEB}/components/marketing/SiteFooter.tsx`)).toContain('data-testid="store-attribution">{STORE_ATTRIBUTION.join(\' \')}')
  })

  it('the app and "Coming soon" never appear together: its one flag is live, and every place draws from it', () => {
    expect(PLAN_CHANNEL_LINES.mobile_app.live).toBe(true)
    expect([isLive('app'), soonMark('app'), PLAN_APP.live]).toEqual([true, null, true])
    expect(appAvailability()).toBe('On iPhone and Android')
    const question = upcomingFaq().find((item) => item.q === 'Is there an app?')!
    expect(question.a).toMatch(/^Yes, on iPhone and Android\./)
    expect(question.a).not.toMatch(/coming soon/i)
    expect(question.badges).toBe(true)
    expect(JSON.stringify(UPCOMING.app)).not.toMatch(/coming|soon/i)
    // nothing on the site or in the portal types the mark: a typed "coming soon" beside the app could not follow the flag
    const typed = [...files(`${WEB}/app`), ...files(`${WEB}/components`)].filter((file) => /coming soon/i.test(read(file).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')))
    expect(typed).toEqual([])
    // the help guide's pages give the app's "live" answer, which has no "coming soon" in it
    const guide = read('Docs/help/08-mobile-app-room-scan.md')
    for (const block of guide.match(/\{\{#live app\}\}[\s\S]*?\{\{\/live\}\}/g) ?? []) expect(block).not.toMatch(/\{\{soon\}\}|coming soon/i)
    // what is still to come keeps its mark, untouched
    // (T-223: WhatsApp's mark carries its release date until the day, and is "Coming soon" from it)
    // T-235: WhatsApp is live too, so it carries no mark either; the assistant's page keeps its own
    expect(isLive('whatsapp')).toBe(true)
    expect(soonMark('whatsapp', new Date('2099-01-01T00:00:00Z'))).toBeNull()
    expect(read(`${WEB}/app/murph/page.tsx`)).toContain('{COMING_SOON}')
  })

  it('where the badges are: Home’s app section, every footer, the question, Pricing, Features, and the portal’s "Get the app"', () => {
    expect(read(`${WEB}/components/marketing/home/AppSection.tsx`)).toContain('<StoreBadges className="mt-3" qr={<AppQr />} />')
    expect(read(`${WEB}/lib/app-stores.ts`)).toContain("export const APP_LINE = 'Quote, approve and follow every job from your phone.'")
    expect(read(`${WEB}/components/marketing/SiteFooter.tsx`)).toContain('<StoreBadges size="small"')
    expect(read(`${WEB}/components/marketing/Faq.tsx`)).toContain('{item.badges ? <StoreBadges size="small"')
    expect(read(`${WEB}/app/pricing/page.tsx`)).toContain('<StoreBadges size="small"')
    expect(read(`${WEB}/app/features/page.tsx`)).toContain("item.key === 'app' ? <StoreBadges")
    expect(read(`${WEB}/app/(dashboard)/layout.tsx`)).toContain('<GetTheApp')
    const panel = read(`${WEB}/components/stores/GetTheApp.tsx`)
    expect(panel).toContain('role="dialog" aria-modal="true"')
    expect(panel).toContain('<StoreBadges className="mt-5" qr={<AppQr />}')
    // a customer's pages say nothing of the app: it is for businesses
    for (const file of [...files(`${WEB}/app/q`), ...files(`${WEB}/app/quote`), ...files(`${WEB}/app/embed`), ...files(`${WEB}/components/embed`), ...files(`${WEB}/components/quote`)]) expect(read(file), file).not.toMatch(/StoreBadges|app-stores|GetTheApp/)
  })
})

// ---------------------------------------------------------------------------
describe('T-220 B6: money and dates the business’s own way', () => {
  it('one test a market: what she says, what is written, and how a day is written', () => {
    const markets = [
      { code: 'US', currency: 'USD', said: 'three thousand five hundred and seventy-five dollars', written: '$3,575.00', day: 'Sunday, November 29' },
      { code: 'GB', currency: 'GBP', said: 'three thousand five hundred and seventy-five pounds', written: '£3,575.00', day: 'Sunday 29 November' },
    ] as const
    for (const m of markets) {
      const region = getRegion(m.code)
      expect(region.currency, m.code).toBe(m.currency)
      expect(moneyWords(3575, region.currency), m.code).toBe(m.said)
      expect(formatMoney(3575, region.currency, region.locale), m.code).toBe(m.written)
      expect(dayLabel('2026-11-29', region.locale), m.code).toBe(m.day)
      // the call's notes and what is passed on are written the same way
      const events = [{ at: '', kind: 'estimate' as const, text: 'Interior painting', data: { total: 3575 } }]
      expect(notesFromRecord(events, { name: 'Alex', email: null, phone: null }, { currency: region.currency, locale: region.locale }).prices, m.code).toEqual([`Interior painting: ${m.written}`])
      expect(didFromEvents(events, { currency: region.currency, locale: region.locale }), m.code).toEqual([`Priced Interior painting at ${m.written}`])
      // her instructions name the business's own unit of money, never a code
      const told = buildInstruction(business({ region: m.code, locale: region.locale, currency: region.currency }), setup())
      expect(told, m.code).toContain(`in ${m.code === 'US' ? 'dollars' : 'pounds'}. Never say a currency code such as ${m.currency}.`)
    }
  })

  it('the estimate card on a call carries the business’s own locale, so a caller’s browser cannot rewrite its money', async () => {
    const uk = getRegion('GB')
    const outcome = await runTool(call({ business: { region: 'GB', locale: uk.locale, currency: 'GBP' } }), 'get_estimate', { serviceId: 'svc_a', answers: [{ questionId: 'size', value: '3' }] }, { price: async () => priced({ currency: 'GBP' }) })
    expect(outcome.ok && outcome.card).toMatchObject({ type: 'estimate', currency: 'GBP', locale: 'en-GB' })
    expect(read(`${WEB}/components/assistant/CallCards.tsx`)).toContain('const locale = card.locale ?? pageLocale')
    // a made-up free time is said back in the business's own date order too (it was the United States' for everyone)
    const slot = '2026-11-30T08:00'
    expect(isTestSlot(slot, { timeZone: 'Europe/London', locale: 'en-GB', now: NOW })?.label).toBe('Monday 30 November, 8 am to 10 am')
    expect(isTestSlot(slot, { timeZone: 'America/New_York', locale: 'en-US', now: NOW })?.label).toBe('Monday, November 30, 8 am to 10 am')
    const booked = await demoActions({ timeZone: 'Europe/London', locale: 'en-GB', name: 'Example' }, () => NOW).book('visit', slot, { name: '', email: null, phone: null })
    expect(booked).toEqual({ ok: true, when: 'Monday 30 November, 8 am to 10 am' })
  })

  it('a new business starts on the market its own time zone belongs to; a saved one is never changed by it', () => {
    expect(DEFAULT_REGION).toBe('US')
    for (const zone of ['Europe/London', 'Europe/Belfast', 'Europe/Jersey', 'Europe/Isle_of_Man']) expect(regionForTimeZone(zone), zone).toBe('GB')
    for (const zone of ['America/New_York', 'America/Los_Angeles', 'Pacific/Honolulu']) expect(regionForTimeZone(zone), zone).toBe('US')
    // where the zone does not settle it, nothing is assumed
    for (const zone of ['Europe/Paris', 'Asia/Kolkata', 'Australia/Sydney', '', null, undefined]) expect(regionForTimeZone(zone), String(zone)).toBeNull()
    const flow = read(`${WEB}/components/onboarding/OnboardingFlow.tsx`)
    expect(flow).toContain('if (initialTrade !== null || initialRegion !== DEFAULT_REGION) return')
    expect(flow).toContain('const fromZone = regionForTimeZone(zone)')
    // Settings tells a business whose time zone and region disagree, and changes nothing by itself
    const settings = read(`${WEB}/app/(dashboard)/app/settings/page.tsx`)
    // T-226: compared with the market of the saved country
    expect(settings).toContain('{zoneRegion && zoneRegion !== marketOf(country) ? (')
    expect(settings).toContain('data-testid="region-mismatch"')
  })

  it('the site’s samples follow the visitor’s market: its time zone first, then its language, else the default', () => {
    expect(visitorRegion('Europe/London', ['en-US'])).toBe('GB')
    expect(visitorRegion('America/Chicago', ['en-GB'])).toBe('US')
    expect(visitorRegion('Europe/Paris', ['en-GB', 'fr'])).toBe('GB')
    expect(visitorRegion('Europe/Paris', ['fr-FR'])).toBe('US')
    expect(visitorRegion(null)).toBe('US')
    expect(sampleFormat('GB')).toEqual({ region: 'GB', currency: 'GBP', locale: 'en-GB', timeZone: 'Europe/London' })
    expect(sampleFormat('US')).toEqual({ region: 'US', currency: 'USD', locale: 'en-US', timeZone: 'America/New_York' })
    expect(read(`${WEB}/components/marketing/murph/SampleNotes.tsx`)).toContain('{ currency: format.currency, locale: format.locale }')
    expect(read(`${WEB}/components/marketing/screens/LaunchScreens.tsx`)).toContain('const locale = getRegion(useVisitorRegion()).locale')
  })
})

// ---------------------------------------------------------------------------
describe('T-220 B7, B8: the transcript, the free times and the cards', () => {
  it('"{comma}" and its kind are never kept or shown; nothing else of what the caller said is touched', () => {
    expect(heardText('yes{comma} two bedrooms{period}')).toBe('yes, two bedrooms.')
    expect(heardText('is that with paint {question mark}')).toBe('is that with paint?')
    expect(heardText('well {pause} about four{comma}maybe five')).toBe('well about four, maybe five')
    expect(heardText('{COMMA} right{exclamation mark}')).toBe(', right!')
    expect(heardText('It is 12.5 metres, roughly.')).toBe('It is 12.5 metres, roughly.')
    expect(heardText('an unfinished {com')).toBe('an unfinished')
    const kept = cleanTranscript([{ who: 'caller', at: 3, text: 'three rooms{comma} standard ceilings{period}' }, { who: 'caller', at: 5, text: '{comma}' }, { who: 'her', at: 6, text: 'Of course.' }])
    expect(kept.map((line) => line.text)).toEqual(['three rooms, standard ceilings.', 'Of course.'])
    // and a block of code she once wrote into her speech is never speech
    expect(spokenText('```json {"answers": , "serviceId": "svc_1"} ```')).toBe('')
    expect(spokenText('One moment. ```json {"a": 1} ``` Here it is.')).toBe('One moment. Here it is.')
  })

  it('no free times, and no card, in the middle of an estimate’s questions: she has to say why, and it is checked against the call', async () => {
    expect(timesAllowed('caller_asked', { estimates: 0, hasQuote: false })).toBe(true)
    expect(timesAllowed('no_estimate_wanted', { estimates: 0, hasQuote: false })).toBe(true)
    expect(timesAllowed('after_estimate', { estimates: 0, hasQuote: false })).toBe(false)
    expect(timesAllowed('after_estimate', { estimates: 1, hasQuote: false })).toBe(true)
    expect(timesAllowed('after_estimate', { estimates: 0, hasQuote: true })).toBe(true)
    for (const why of [undefined, null, '', 'because', 'during_questions']) expect(timesAllowed(why, { estimates: 3, hasQuote: true }), String(why)).toBe(false)

    const slots = [{ id: '1796000000000-1796003600000', when: 'Monday, November 30, 10 am to 12 pm' }]
    const freeTimes = vi.fn(async () => ({ zone: 'Eastern Time', slots }))
    const deps = { price: async () => priced(), actions: { freeTimes } as unknown as ToolActions, allow: { estimates: true, bookings: true } }
    // on her own, during the questions: nothing is looked up, nothing is shown, and she is told to carry on
    for (const args of [{}, { kind: 'visit' }, { why: 'after_estimate' }]) {
      const outcome = await runTool(call(), 'get_free_times', args, deps)
      expect(outcome, JSON.stringify(args)).toEqual({ ok: true, result: { status: 'not_now', whatToDo: TIMES_NOT_NOW } })
      expect(outcome.ok && outcome.card, JSON.stringify(args)).toBeUndefined()
    }
    expect(freeTimes).not.toHaveBeenCalled()
    expect(TIMES_NOT_NOW).toMatch(/Do not apologise, do not say you got ahead of yourself, do not mention times, and do not ask the same question again\./)
    // the caller asked: the times, and their card
    const asked = await runTool(call(), 'get_free_times', { why: 'caller_asked' }, deps)
    expect(asked).toMatchObject({ ok: true, card: { type: 'times', slots } })
    // after an estimate has really been given on this call
    const given = call({ session: { notes: { estimates: [{ service: 'Service A', total: 1200, say: 'x' }], visit: null, estimateSent: false, contactChanged: [] } } })
    expect(await runTool(given, 'get_free_times', { why: 'after_estimate' }, deps)).toMatchObject({ ok: true, card: { type: 'times' } })
    // a bad date is still turned away first, as it always was
    expect(await runTool(call(), 'get_free_times', { fromDate: 'next Tuesday' }, deps)).toMatchObject({ ok: false, code: 'INVALID_ARGUMENT' })
    // her instructions and the tool say the same thing
    const told = buildInstruction(business(), setup())
    expect(told).toContain('Never while you are still asking the questions for an estimate: finish those, and give the estimate, first.')
    expect(told).toContain('Never apologise for it, never say you got ahead of yourself, and never ask the same question again.')
    expect(buildVoiceInstruction(business(), setup())).toContain('never say you got ahead of yourself')
    expect(buildBackendInstruction(business(), setup())).toContain('Never call it while the questions for an estimate are still being asked.')
  })

  it('a card that arrives while she is speaking waits until she stops; one that arrives in a silence is shown at once', () => {
    vi.useFakeTimers()
    try {
      const shown: string[] = []
      const hold = new CardHold<string>((card) => shown.push(card), 5000)
      hold.arrive('estimate', false)
      expect(shown).toEqual(['estimate'])
      hold.arrive('times', true)
      hold.arrive('done', true)
      expect([shown.length, hold.waiting]).toEqual([1, 2])
      hold.turnEnded()
      expect(shown).toEqual(['estimate', 'times', 'done'])
      expect(hold.waiting).toBe(0)
      // a held card is never lost: with no end of her turn it is let go after the longest wait
      hold.arrive('late', true)
      vi.advanceTimersByTime(4999)
      expect(shown).toHaveLength(3)
      vi.advanceTimersByTime(2)
      expect(shown).toEqual(['estimate', 'times', 'done', 'late'])
    } finally {
      vi.useRealTimers()
    }
    const client = read(`${WEB}/lib/assistant/call-client.ts`)
    expect(client).toContain('if (json.card) this.cardHold.arrive({ at, card: json.card }, this.herPlaying)')
    expect(client).toContain('this.timers.push(setTimeout(() => !this.herPlaying && this.cardHold.turnEnded(), CARD_SETTLE_MS))')
  })

  it('"What she did": each tool with its time and outcome, and each card with when it came up, in order, for the platform’s admin only', () => {
    const timeline = timelineOf({
      tools: [
        { at: 12.4, name: 'get_free_times', ok: true, status: 'not_now', ms: 20 },
        { at: 30.1, name: 'get_estimate', ok: true, card: 'estimate', ms: 640 },
        { at: 55, name: 'book_time', ok: false, code: 'UNKNOWN_SLOT', ms: 31 },
        { at: -1, name: 'x', ok: true, ms: 1 },
        { name: 'no time', ok: true },
      ],
      cards: [{ type: 'estimate', at: 30.2, shownAt: 33.9 }, { type: 'done', title: 'Visit booked', at: 60, shownAt: 60 }, { type: 12 }],
    })
    expect(timeline.tools.map((t) => t.name)).toEqual(['get_free_times', 'get_estimate', 'book_time'])
    expect(timelineRows(timeline).map((row) => [row.at, row.what, row.ok, row.label, row.note])).toEqual([
      [12.4, 'tool', true, 'get_free_times', 'not_now · 20 ms'],
      [30.1, 'tool', true, 'get_estimate', 'ok · 640 ms · made a card (estimate)'],
      [33.9, 'card', true, 'The estimate came up on the screen', 'held 3.7 s until she stopped speaking'],
      [55, 'tool', false, 'book_time', 'not ok: UNKNOWN_SLOT · 31 ms'],
      [60, 'card', true, 'A confirmation: Visit booked came up on the screen', 'shown at once'],
    ])
    expect(cardTimes('nonsense')).toEqual([])
    expect(timelineOf(null)).toEqual({ tools: [], cards: [] })
    const route = read(`${WEB}/app/api/admin/voice-test/timeline/route.ts`)
    expect(route.indexOf('const admin = await voiceTestAdmin()')).toBeLessThan(route.indexOf('createAdminClient()'))
    expect(route).toContain('if (!admin) return notThere()')
    // nothing of who called or what was said is read for it
    expect(route).not.toMatch(/contact_json|transcript_json|events_json|notes_json/)
    // and a business cannot read the column: it is not among the columns granted to a signed-in user
    const migration = read('supabase/migrations/00000000000058_t220_business_phone.sql')
    expect(migration).toContain('ALTER TABLE assistant_calls ADD COLUMN IF NOT EXISTS timeline_json JSONB;')
    expect(migration).not.toMatch(/GRANT|DROP|RENAME|ALTER COLUMN/)
  })
})

// ---------------------------------------------------------------------------
describe('T-220 B9: she offers only what the business has written', () => {
  it('her rule, and what it rests on: a service’s own lists and what the team told her', () => {
    for (const told of [buildInstruction(business(), setup()), buildVoiceInstruction(business(), setup())]) {
      expect(told).toContain('Never tell a caller that we supply, bring or include something, or that we do something extra, unless a service\'s description or its "Included" list, or what the team has told you about us, says so')
      expect(told).toContain('If it is not written there, say the team will confirm it: never a yes, and never a no.')
      // what she may confirm is the business's own configuration, as written
      expect(told).toContain('  Included: Part one')
      expect(told).toContain('  Not included: Part nine')
    }
    const withFact = buildInstruction(business(), setup({ facts: [{ id: 'f1', topic: 'other', body: 'We bring all materials.', origin: 'learned', sources: [], isPrice: false, confirmed: true }] as never }))
    expect(withFact).toContain('- About us: We bring all materials.')
    // the rule names no trade and no business's own word
    expect(read(`${WEB}/lib/assistant/instructions.ts`)).not.toMatch(/paint|boiler|plumb|roof/i)
  })
})

// ---------------------------------------------------------------------------
describe('T-220 C11: she moves and cancels the caller’s own visit', () => {
  const visit = { id: 'bkg_1', when: 'Tuesday 1 December, 2 to 4 pm', canChange: true }
  const actions = (over: Partial<ToolActions> = {}): ToolActions => ({ findVisits: async () => [visit], changeVisit: async () => ({ ok: true, did: 'moved', when: 'Thursday 3 December, 10 am to 12 pm', was: visit.when }), ...over }) as ToolActions
  // T-221: as on a call started from the customer's own estimate page (`visits`), the only call on which she has these two tools
  const deps = (over: Partial<ToolActions> = {}) => ({ price: async () => priced(), actions: actions(over), allow: { estimates: true, bookings: true, visits: true } })

  // T-221 (the owner's decision): it was "matched by the email or the phone on this call, however either was typed"
  it('only the customer’s own: booked for this call’s quote, or with exactly the email or the phone that quote records', () => {
    const booking = { contact_email: 'Dana@Example.com ', contact_phone: '+1 (555) 201-3434' }
    expect(sameCustomer(booking, { email: 'dana@example.com', phone: null })).toBe(true)
    // the same number however its spaces, brackets and dashes were typed: every digit the same
    expect(sameCustomer(booking, { email: null, phone: '1 555 201 3434' })).toBe(true)
    expect(sameCustomer(booking, { email: null, phone: '+1-555-201-3434' })).toBe(true)
    // T-221: a number that only ENDS alike is another number: no match on the last digits
    expect(sameCustomer(booking, { email: null, phone: '555 201 3434' })).toBe(false)
    expect(sameCustomer({ contact_email: null, contact_phone: '07700 900123' }, { email: null, phone: '+44 7700 900123' })).toBe(false)
    expect(sameCustomer({ contact_email: null, contact_phone: '+1 212 555 0199' }, { email: null, phone: '312-555-0199' })).toBe(false)
    expect(phoneDigits('+1 (555) 201-3434')).toBe('15552013434')
    // T-221: or the visit was booked for that very quote, whatever details it was booked with
    expect(sameCustomer({ quote_id: 'qte_1', contact_email: 'partner@example.com', contact_phone: null }, { quoteId: 'qte_1', email: 'dana@example.com', phone: null })).toBe(true)
    expect(sameCustomer({ quote_id: 'qte_2', contact_email: 'partner@example.com', contact_phone: null }, { quoteId: 'qte_1', email: 'dana@example.com', phone: null })).toBe(false)
    expect(sameCustomer({ quote_id: null, contact_email: null, contact_phone: null }, { quoteId: null, email: null, phone: null })).toBe(false)
    // somebody else's
    expect(sameCustomer(booking, { email: 'someone@example.com', phone: '(555) 201-9999' })).toBe(false)
    // a customer with no details matches nothing, and neither does a booking with none
    expect(sameCustomer(booking, { email: null, phone: null })).toBe(false)
    expect(sameCustomer({ contact_email: null, contact_phone: null }, { email: '', phone: '' })).toBe(false)
    expect(phoneDigits('12345')).toBe('')
    // the filter is on the server, in the one place visits are read for her; T-221: who the customer is comes from
    // the quote's own row for this business, and nothing typed or said on the call is handed to it
    const code = read(`${WEB}/lib/assistant/actions.ts`)
    expect(code).toContain('export async function quoteVisits(db: Db, tenantId: string, quoteId: string | null | undefined, now: Date = new Date()): Promise<BookingRow[]> {\n  if (!quoteId) return []')
    expect(code).toContain("await db.from('quotes').select('id, customer_json').eq('id', quoteId).eq('tenant_id', tenantId).maybeSingle()")
    expect(code).toContain('return ((data ?? []) as BookingRow[]).filter((b) => sameCustomer(b, { quoteId, email: on.email, phone: on.phone }))')
    expect(code).toContain("const booking = (await quoteVisits(db, tenantId, session.quoteId)).find((b) => b.id === visitId)\n        if (!booking) return { ok: false, why: 'not_theirs' }")
    expect(code).not.toMatch(/callersVisits|sameCustomer\(b, contact\)/)
  })

  it('T-221: on a call that is not from the customer’s own estimate page she has neither tool: both are refused before anything is looked up', async () => {
    const findVisits = vi.fn(async () => [visit])
    const changeVisit = vi.fn(async () => ({ ok: true as const, did: 'cancelled' as const, when: visit.when, was: visit.when }))
    for (const allow of [{ estimates: true, bookings: true }, { estimates: true, bookings: true, visits: false }]) {
      const elsewhere = { ...deps({ findVisits, changeVisit }), allow }
      expect(await runTool(call(), 'find_visit', {}, elsewhere)).toMatchObject({ ok: false, code: 'NOT_ON_THIS_CALL', message: VISIT_NOT_ON_THIS_CALL })
      expect(await runTool(call(), 'change_visit', { visit: 'bkg_1', action: 'cancel', confirmed: true }, elsewhere)).toMatchObject({ ok: false, code: 'NOT_ON_THIS_CALL', message: VISIT_NOT_ON_THIS_CALL })
    }
    expect(findVisits).not.toHaveBeenCalled()
    expect(changeVisit).not.toHaveBeenCalled()
    expect(VISIT_NOT_ON_THIS_CALL).toContain('offer to have someone call them back about it (request_person). Never describe a booking.')
  })

  it('she finds it, says it back, and changes nothing without a yes', async () => {
    const findVisits = vi.fn(async () => [visit])
    const found = await runTool(call(), 'find_visit', {}, deps({ findVisits }))
    // T-221: the look-up is handed nothing of the caller's: whose visits they are is the server's to read from the quote
    expect(findVisits.mock.calls).toEqual([[]])
    expect(found).toMatchObject({ ok: true, result: { status: 'found', visits: [{ id: 'bkg_1', when: visit.when, canChangeOnThisCall: true }] } })
    expect(JSON.stringify(found)).toMatch(/Say the visit back to the caller, by its day and time, and ask them to confirm it is the one, before changing anything\./)
    const changeVisit = vi.fn(async () => ({ ok: true as const, did: 'moved' as const, when: 'x', was: 'y' }))
    for (const confirmed of [undefined, false, 'yes']) {
      const refused = await runTool(call(), 'change_visit', { visit: 'bkg_1', action: 'cancel', confirmed }, deps({ changeVisit }))
      expect(refused, String(confirmed)).toMatchObject({ ok: false, code: 'NOT_CONFIRMED', message: VISIT_NOT_CONFIRMED })
    }
    expect(changeVisit).not.toHaveBeenCalled()
    // none of her own: she is told to say so and to describe nothing
    const none = await runTool(call(), 'find_visit', {}, deps({ findVisits: async () => [] }))
    expect(none).toMatchObject({ ok: true, result: { status: 'none', tellTheCaller: "I can't find a visit booked under your details." } })
    // it takes no argument: she cannot ask for somebody's visit by a name, a number or an id
    expect(await runTool(call(), 'find_visit', { email: 'other@example.com' }, deps())).toMatchObject({ ok: false, code: 'INVALID_ARGUMENT' })
    expect(TOOL_NAMES).toContain('find_visit')
    expect(TOOL_NAMES).toContain('change_visit')
  })

  it('move and cancel: through the calendar, with a card and the words to say', async () => {
    const changeVisit = vi.fn(async (_id: string, action: 'move' | 'cancel') => (action === 'move' ? { ok: true as const, did: 'moved' as const, when: 'Thursday 3 December, 10 am to 12 pm', was: visit.when } : { ok: true as const, did: 'cancelled' as const, when: visit.when, was: visit.when }))
    const moved = await runTool(call(), 'change_visit', { visit: 'bkg_1', action: 'move', slot: '1796000000000-1796007200000', confirmed: true }, deps({ changeVisit }))
    // T-221: the visit, what to do and the new time, and nothing else: no caller's details go with it
    expect(changeVisit.mock.calls.at(-1)).toEqual(['bkg_1', 'move', '1796000000000-1796007200000'])
    expect(moved).toMatchObject({ ok: true, card: { type: 'done', title: 'Visit moved', text: 'Thursday 3 December, 10 am to 12 pm' }, result: { status: 'moved', tellTheCaller: "That's moved: Thursday 3 December, 10 am to 12 pm. You'll get an email to confirm it." } })
    const cancelled = await runTool(call(), 'change_visit', { visit: 'bkg_1', action: 'cancel', confirmed: true }, deps({ changeVisit }))
    expect(changeVisit.mock.calls.at(-1)).toEqual(['bkg_1', 'cancel', null])
    expect(cancelled).toMatchObject({ ok: true, card: { type: 'done', title: 'Visit cancelled', text: visit.when }, result: { status: 'cancelled' } })
    // the call's record of it: under "Booked or sent", and the business has nothing left to do
    const events = [{ at: '', kind: 'visit_moved' as const, text: 'Thursday 3 December, 10 am to 12 pm (it was Tuesday 1 December, 2 to 4 pm)' }, { at: '', kind: 'visit_cancelled' as const, text: 'Friday 4 December, 8 to 10 am' }]
    const notes = notesFromRecord(events, null, { currency: 'GBP', locale: 'en-GB' })
    expect(notes.done).toEqual(['Visit moved: Thursday 3 December, 10 am to 12 pm (it was Tuesday 1 December, 2 to 4 pm)', 'Visit cancelled: Friday 4 December, 8 to 10 am'])
    expect(outcomeOf(events, [])).toEqual({ outcome: 'visit_changed', needsAction: false })
    // the real thing uses the calendar's own two functions and its usual email and notice
    const code = read(`${WEB}/lib/assistant/actions.ts`)
    for (const mark of ["await cancelBooking(db, tenantId, booking.id, 'customer')", 'await moveBooking(db, state, booking, picked)', "await tellBusiness(db, { kind: 'moved', booking: now", "await tellCustomer(db, { kind: 'cancelled', booking: now"]) expect(code).toContain(mark)
  })

  it('somebody else’s booking is refused; inside the cut-off nothing changes and it becomes a handover', async () => {
    const notTheirs = await runTool(call(), 'change_visit', { visit: 'bkg_other', action: 'cancel', confirmed: true }, deps({ changeVisit: async () => ({ ok: false, why: 'not_theirs' }) }))
    expect(notTheirs).toMatchObject({ ok: false, code: 'UNKNOWN_VISIT', message: VISIT_NOT_THEIRS })
    expect(VISIT_NOT_THEIRS).toContain('Say nothing about it.')
    const promise = 'Someone from Harlow Works will call you back today.'
    const tooLate = await runTool(call(), 'change_visit', { visit: 'bkg_1', action: 'move', slot: '1796000000000-1796007200000', confirmed: true }, deps({ changeVisit: async () => ({ ok: false, why: 'too_late', promise }) }))
    expect(tooLate).toMatchObject({ ok: true, result: { status: 'passed_on', changed: false, tellTheCaller: `${VISIT_TOO_LATE_WORDS} ${promise}` }, card: { type: 'done', title: 'Passed to the team', text: promise } })
    expect(tooLateForTheTeam('move', 'Tuesday 1 December, 2 to 4 pm')).toBe('Wants to move the visit booked for Tuesday 1 December, 2 to 4 pm. It is inside your cut-off, so nothing was changed on the call. Please call them.')
    // the cut-off is the calendar's own, the one a customer has on their booking page, and the handover is the usual one
    const code = read(`${WEB}/lib/assistant/actions.ts`)
    expect(code).toContain('if (!customerCanChange(booking, state.availability.cutoffHours)) {')
    expect(code).toContain("const passed = await pass({ kind: 'call_back', text, about: 'their visit' })")
    // a business that has switched bookings off: she changes nothing
    const changeVisit = vi.fn(async () => ({ ok: true as const, did: 'cancelled' as const, when: visit.when, was: visit.when }))
    const off = await runTool(call(), 'change_visit', { visit: 'bkg_1', action: 'cancel', confirmed: true }, { ...deps({ changeVisit }), allow: { estimates: true, bookings: false, visits: true } })
    expect(off).toMatchObject({ ok: false, code: 'UNKNOWN_VISIT' })
    expect(changeVisit).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
describe('T-220 C12: the business’s own phone number', () => {
  it('optional, tidied, and refused when it is not a phone number', () => {
    expect(businessPhoneOf('  020 7946  0000 ')).toEqual({ ok: true, phone: '020 7946 0000' })
    expect(businessPhoneOf('+1 (415) 555-0100')).toEqual({ ok: true, phone: '+1 (415) 555-0100' })
    for (const empty of ['', '   ', null, undefined]) expect(businessPhoneOf(empty), String(empty)).toEqual({ ok: true, phone: null })
    for (const bad of ['call me', '12345', '020 7946 0000 ext 9 or ask for Sam', '<b>02079460000</b>', 2079460000]) expect(businessPhoneOf(bad).ok, String(bad)).toBe(false)
    expect(BUSINESS_PHONE_ERROR).toMatch(/or leave it empty\.$/)
    expect(read('supabase/migrations/00000000000058_t220_business_phone.sql')).toContain('ALTER TABLE tenants ADD COLUMN IF NOT EXISTS business_phone TEXT;')
  })

  it('shown only when set: the customer’s confirmation, the booking emails, and what she can say', () => {
    const confirmation = (phone: string | null) => generateHandoverCustomerEmailHtml({ businessName: 'Harlow Works', firstName: 'Dana', promise: 'Someone from Harlow Works will call you back today.', wants: 'A call about the start date.', contact: { email: 'hello@harlow.example', phone } })
    expect(confirmation('020 7946 0000')).toContain('If anything changes, call 020 7946 0000 or email')
    expect(confirmation(null)).not.toMatch(/\bcall \d|0000/)
    const time = { day: 'Tuesday 1 December', window: '2 to 4 pm', zone: 'United Kingdom Time', about: 'about 1 hour' }
    const booking = (businessPhone: string | null) => generateBookingEmailHtml({ kind: 'booked', businessName: 'Harlow Works', customerName: 'Dana', serviceName: 'A visit', time: time as never, businessPhone })
    expect(booking('020 7946 0000')).toContain('Reply to this email, or call 020 7946 0000, to reach Harlow Works.')
    expect(booking(null)).toContain('Reply to this email to reach Harlow Works.')
    expect(booking(null)).not.toContain('or call')
    for (const told of [buildInstruction(business({ phone: '020 7946 0000' }), setup()), buildVoiceInstruction(business({ phone: '020 7946 0000' }), setup())]) expect(told).toContain('Our phone number: 020 7946 0000. Give it only when the caller asks how to reach us by phone, or asks for a number: say "You can also call us on"')
    for (const told of [buildInstruction(business(), setup()), buildVoiceInstruction(business(), setup()), buildBackendInstruction(business(), setup())]) expect(told).not.toMatch(/Our phone number|You can also call us on/)
  })
})

// ---------------------------------------------------------------------------
describe('T-220 E: the pre-made sample call, and the live demo off by default', () => {
  const calls = demoCalls()

  it('a recording for each market: sound, under 90 seconds, and every time in it in order', () => {
    expect(Object.keys(calls).sort()).toEqual(['GB', 'US'])
    for (const demo of Object.values(calls) as DemoCall[]) {
      expect(demoProblems(demo), demo.region).toEqual([])
      expect(demo.duration, demo.region).toBeLessThan(DEMO_MAX_SECONDS)
      expect(statSync(path.join(ROOT, 'apps/web/public', demo.audio)).size, demo.region).toBeGreaterThan(200_000)
      expect(demo.business).toBe('Example Home Services')
      // she gives a price, books a visit and passes a message on
      expect(demo.cards.map((c) => c.card.type), demo.region).toEqual(['estimate', 'times', 'done', 'handover'])
      expect(demo.made.model).toBeTruthy()
      expect(demo.made.costUsd).toBeGreaterThan(0)
      // the owner's copy rules hold for what is said in it
      const said = demo.lines.map((line) => line.text).join(' ')
      expect(said).not.toMatch(/receptionist|\badmin\b|teammate|phone line/i)
    }
    // each market's money, as she said it and as the cards write it
    expect(JSON.stringify(calls.GB)).toMatch(/pounds/)
    expect(JSON.stringify(calls.GB)).not.toMatch(/dollars|\$/)
    expect(JSON.stringify(calls.US)).toMatch(/dollars/)
    expect(JSON.stringify(calls.US)).not.toMatch(/pounds|£/)
    expect(demoCallFor('GB')!.region).toBe('GB')
    expect(demoCallFor('US')!.region).toBe('US')
    // a market with no recording of its own hears the default one; with none at all there is no player
    expect(demoCallFor('GB', { US: calls.US! })!.region).toBe('US')
    expect(demoCallFor('GB', {})).toBeNull()
  })

  it('T-220b: nothing in a recording goes out of date, its card shows three times, and she asks before the goodbye', () => {
    for (const demo of Object.values(calls) as DemoCall[]) {
      // no date said, and none shown (not in a card's words, and not in a time's id)
      const everything = JSON.stringify({ lines: demo.lines, cards: demo.cards })
      expect(everything, demo.region).not.toMatch(/January|February|March|April|June|July|August|September|October|November|December|\d{4}-\d{2}-\d{2}|\d(st|nd|rd|th)\b/)
      const times = demo.cards.find((c) => c.card.type === 'times')!.card as { slots: Array<{ id: string; when: string }> }
      expect(times.slots.length, demo.region).toBeGreaterThanOrEqual(2)
      expect(times.slots.length, demo.region).toBeLessThanOrEqual(DEMO_CARD_TIMES)
      // a day and a time: "Tuesday, 8 to 10 am"
      for (const slot of times.slots) expect(slot.when, demo.region).toMatch(/^(Mon|Tues|Wednes|Thurs|Fri)day, \d{1,2}( am| pm)? to \d{1,2} (am|pm)$/)
      // "Visit booked": the time with a full stop, then on its own line that nothing was booked
      const booked = demo.cards.find((c) => c.card.type === 'done')!.card as { title: string; text: string; note?: string }
      expect(booked.title).toBe('Visit booked')
      expect(booked.text, demo.region).toBe(`${times.slots[0]!.when}.`)
      expect(booked.note).toBe('In a real call this would be booked.')
      // the turn before the goodbye: the promise, her question, then the caller's last line
      const texts = demo.lines.map((line) => `${line.who}: ${line.text}`)
      const lastCaller = demo.lines.map((line) => line.who).lastIndexOf('caller')
      expect(texts[lastCaller], demo.region).toBe("caller: No, that's everything. Thanks, bye.")
      expect(texts[lastCaller - 1], demo.region).toMatch(/^her: .*Is there anything else I can help with\?$/)
      expect(texts.slice(0, lastCaller).join(' '), demo.region).toContain('Someone from Example Home Services will get back to you today.')
      // what the business is sent does not carry her question
      expect(JSON.stringify(demo.cards.find((c) => c.card.type === 'handover')), demo.region).not.toMatch(/anything else/i)
    }
    expect(DEMO_CARD_TIMES).toBe(3)
    // the rules a recording is held to, each caught
    const us = calls.US!
    const wrong = (change: (demo: DemoCall) => void) => { const copy = JSON.parse(JSON.stringify(us)) as DemoCall; change(copy); return demoProblems(copy) }
    expect(wrong((d) => { d.lines[2]!.text = 'We can come on Monday, November 30th.' })).toContain('line 3 names a date')
    expect(wrong((d) => { const t = d.cards.find((c) => c.card.type === 'times')!.card as { slots: Array<{ id: string; when: string }> }; t.slots = [1, 2, 3, 4].map((n) => ({ id: `time-${n}`, when: 'Tuesday, 8 to 10 am' })) })).toContain('card 2 offers 4 times: over 3')
    expect(wrong((d) => { const t = d.cards.find((c) => c.card.type === 'times')!.card as { slots: Array<{ id: string; when: string }> }; t.slots[0]!.id = '2026-12-01T08:00' })).toContain('card 2 names a date')
    expect(wrong((d) => { delete (d.cards.find((c) => c.card.type === 'done')!.card as { note?: string }).note })).toContain('card 3 (the booking) does not say, on a line of its own, that nothing was booked')
    expect(wrong((d) => { const i = d.lines.map((l) => l.who).lastIndexOf('caller'); d.lines[i - 1]!.text = 'Someone will get back to you today.' })).toContain('the caller says they are finished before she has asked whether there is anything else')
    for (const text of ['Monday, November 30', 'the 1st', '1 December', 'May 4', '4th of May', '2026-12-01T08:00']) expect(namesADate(text), text).toBe(true)
    for (const text of ['Tuesday, 8 to 10 am', 'How may I help you today?', 'The first one works for me.', 'one thousand two hundred dollars']) expect(namesADate(text), text).toBe(false)
    // the player never draws more than three, whatever a file holds
    const eight = { type: 'times' as const, kind: 'visit' as const, zone: 'Eastern Time', slots: Array.from({ length: 8 }, (_, n) => ({ id: `time-${n}`, when: 'Tuesday, 8 to 10 am' })) }
    expect((demoCardShown(eight) as typeof eight).slots).toHaveLength(3)
    expect(read(`${WEB}/components/marketing/murph/DemoPlayer.tsx`)).toContain('moment.cards.slice(-1).map(demoCardShown)')
  })

  it('T-220b: while the sample is recorded her demo tools give a day and a time, three of them, and she is given the question to ask', async () => {
    expect(demoRecording({})).toBe(false)
    expect(demoRecording({ DEMO_RECORDING: 'true', NODE_ENV: 'development' })).toBe(true)
    expect(demoRecording({ DEMO_RECORDING: 'true', NODE_ENV: 'production' })).toBe(false)
    expect(sampleWhen({ weekday: 'Tuesday', start: '08:00', end: '10:00' })).toBe('Tuesday, 8 to 10 am')
    expect(sampleWhen({ weekday: 'Wednesday', start: '10:00', end: '12:00' })).toBe('Wednesday, 10 am to 12 pm')
    expect(sampleWhen({ weekday: 'Tuesday', start: '13:00', end: '15:00' })).toBe('Tuesday, 1 to 3 pm')
    // Monday 30 November 2026: the first made-up day is the Tuesday
    const now = () => new Date('2026-11-30T15:00:00Z')
    for (const business of [{ timeZone: 'America/New_York', locale: 'en-US', name: 'Example Home Services' }, { timeZone: 'Europe/London', locale: 'en-GB', name: 'Example Home Services' }]) {
      const sample = demoActions(business, now, true)
      const free = await sample.freeTimes('visit', null)
      expect(free!.slots.map((s) => s.when)).toEqual(['Tuesday, 8 to 10 am', 'Tuesday, 1 to 3 pm', 'Wednesday, 10 am to 12 pm'])
      expect(await sample.book('visit', free!.slots[0]!.id, { name: '', email: null, phone: null })).toEqual({ ok: true, when: 'Tuesday, 8 to 10 am' })
      expect(await sample.takeMessage('The gate is locked.')).toEqual({ promise: `Someone from Example Home Services will get back to you today. ${DEMO_SAMPLE.anythingElse}` })
      // a live demo call (not the recording) is as it was: every time, with its date, and no question added
      const live = demoActions(business, now, false)
      expect((await live.freeTimes('visit', null))!.slots.length).toBeGreaterThan(8)
      expect((await live.freeTimes('visit', null))!.slots[0]!.when).toMatch(/December/)
      expect(await live.takeMessage('x')).toEqual({ promise: 'Someone from Example Home Services will get back to you today.' })
    }
    expect(DEMO_SAMPLE.anythingElse).toBe('Is there anything else I can help with?')
    // the route is not told: the tools read the switch themselves, and a production build never has it
    expect(read(`${WEB}/lib/assistant/demo.ts`)).toContain('sample: boolean = demoRecording()')
  })

  it('the player’s moments: the words begun, who is speaking, and the cards that have come up', () => {
    const demo: DemoCall = {
      region: 'US', audio: '/x.m4a', duration: 20, business: 'Example', made: { on: '2026-11-29', model: 'm', voice: 'v', costUsd: 0.1 },
      lines: [{ who: 'her', start: 0, end: 4, text: 'Hello.' }, { who: 'caller', start: 4.5, end: 8, text: 'A price, please.' }, { who: 'her', start: 9, end: 15, text: 'That comes to one thousand two hundred dollars.' }, { who: 'her', start: 15, end: 19.5, text: 'Shall I email it?' }],
      cards: [{ at: 9.2, card: { type: 'estimate', service: 'S', currency: 'USD', total: 1200, lines: [], note: '' } }, { at: 16, card: { type: 'handover', action: 'Read the message', promise: 'Today.' } }],
    }
    expect(demoAt(demo, 0)).toMatchObject({ speaking: 'her', cards: [], ended: false })
    expect(demoAt(demo, 0).lines).toHaveLength(1)
    // a pause between two lines: nobody is speaking, and nothing new has appeared
    expect(demoAt(demo, 4.2)).toMatchObject({ speaking: null })
    expect(demoAt(demo, 4.2).lines).toHaveLength(1)
    expect(demoAt(demo, 5).speaking).toBe('caller')
    // the estimate's card comes up as she says the price, not before
    expect(demoAt(demo, 9.1).cards).toHaveLength(0)
    expect(demoAt(demo, 9.3).cards.map((c) => c.type)).toEqual(['estimate'])
    expect(demoAt(demo, 16.5).cards.map((c) => c.type)).toEqual(['estimate', 'handover'])
    expect(demoAt(demo, 16.5).lines).toHaveLength(4)
    expect(demoAt(demo, 20)).toMatchObject({ ended: true, speaking: null })
    expect(demoAt(demo, -3).lines).toHaveLength(1)
    // a recording that is too long, out of order or missing a part is refused
    expect(demoProblems({ ...demo, duration: 95, lines: demo.lines.map((l) => ({ ...l })) })).toEqual(expect.arrayContaining(['it is 95.0 s long: over 90', 'it has too few lines to be a call', 'no free-times card: she offers no times', 'no confirmation card: nothing is booked']))
  })

  it('nothing is made when a page opens: the file is asked for on Play, and the page works with the sound off', () => {
    const player = read(`${WEB}/components/marketing/murph/DemoPlayer.tsx`)
    expect(player).toContain('<audio ref={audio} preload="none"')
    expect(player).toContain("if (call && el.getAttribute('src') !== call.audio) el.src = call.audio")
    // it never opens a call, a socket or a model
    expect(player).not.toMatch(/fetch\(|WebSocket|AssistantCall|getUserMedia/)
    // Play, Pause and Replay are buttons; captions are on to begin with; the sound can be off; a file that will not play does not stop it
    for (const mark of ['data-testid="murph-player-play"', 'data-testid="murph-player-pause"', 'data-testid="murph-player-replay"', 'const [captions, setCaptions] = useState(true)', 'aria-pressed={captions}', 'aria-pressed={sound}', '() => runSilently(at)']) expect(player).toContain(mark)
    expect(player).not.toMatch(/onClick=\{[^}]*\}\s*role="button"|<div[^>]*onClick/)
    expect(MURPH_HOME.hear.heading).toBe('Hear Murph take a call')
    expect(MURPH_HOME.hear.line).toBe('A sample call with a made-up business')
    // reduced motion is the whole site's rule (globals.css), and the player adds no motion of its own outside it
    expect(read(`${WEB}/app/globals.css`)).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*animation-duration: 0\.01ms !important/)
    expect(player).not.toMatch(/scrollIntoView|behavior: 'smooth'/)
  })

  it('the live demo is off unless a deployment switches it on, and keeps its limits when it is', () => {
    expect(demoLive({})).toBe(false)
    for (const value of ['', 'false', '0', 'off', 'yes']) expect(demoLive({ DEMO_LIVE: value }), value).toBe(false)
    expect(demoLive({ DEMO_LIVE: 'true' })).toBe(true)
    expect(demoLive({ DEMO_LIVE: ' TRUE ' })).toBe(true)
    const route = read(`${WEB}/app/api/public/assistant/demo/route.ts`)
    expect(route).toContain("if (!launched('assistant') || !demoLive()) return fail(404, 'NOT_FOUND', 'Not found')")
    expect(route.indexOf('!demoLive()')).toBeLessThan(route.indexOf('decideDemoCall(await demoCallCounts('))
    const hear = read(`${WEB}/components/marketing/murph/MurphHear.tsx`)
    expect(hear).toContain('{hasDemoCall() ? <DemoPlayer calls={demoCalls()} words={MURPH_HOME.hear.player} className="flex-1" /> : sample}')
    expect(hear).toMatch(/\{demoLive\(\) \? \(\s*<div[^>]*data-testid="murph-demo-card">/)
    // the greeting of a demo call is the demo's own, except while the sample is being recorded on a developer's machine
    expect(demoGreeting({})).toBe(DEMO_GREETING)
    expect(demoGreeting({ DEMO_RECORDING: 'true', NODE_ENV: 'development' })).toBeNull()
    expect(demoGreeting({ DEMO_RECORDING: 'true', NODE_ENV: 'production' })).toBe(DEMO_GREETING)
  })

  it('Home: her section is straight after "Set up in minutes" (T-220b), in two rows, with the way to her page a button', () => {
    const home = read(`${WEB}/app/page.tsx`)
    const order = ['data-testid="homeowners"', 'data-testid="notices"', 'data-testid="control"', 'data-testid="setup"', 'data-testid="murph"', 'data-testid="murph-row-hear"', 'data-testid="murph-pick-time"', 'data-testid="murph-more"', 'data-testid="add-it-section"', 'data-testid="app"', 'data-testid="plans"'].map((mark) => home.indexOf(mark))
    expect(order.every((place) => place > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    // row 1: the two headings share a row and the two cards share the next, so the cards start and end level
    expect(home).toContain('lg:grid-cols-2 lg:grid-rows-[auto_1fr]" data-testid="murph-row-hear"')
    expect(home).toContain('<MurphHear example={murphExample} />')
    expect(home).toContain('<SampleNotes example={murphExample} label={MURPH_HOME.notes.label} />')
    // row 2: centred on each other
    expect(home).toMatch(/className="mt-16 grid items-center gap-10 sm:mt-20 lg:grid-cols-2 lg:gap-12" data-testid="murph-pick-time"/)
    expect(home).toMatch(/<Link href=\{MURPH_PATH\} className=\{QUIET_BUTTON\} data-testid="murph-more">/)
    // T-220b: the tag above the headline is gone, and her section still has its own address (#murph)
    expect(home).not.toContain('<a href={`#${MURPH_SECTION_ID}`}')
    expect(home).toContain('<section id={MURPH_SECTION_ID}')
  })
})

// ---------------------------------------------------------------------------
describe('T-220 C10: the tests’ own model key', () => {
  it('read from each local server’s own settings, an environment variable winning; never printed, never production’s', () => {
    const env = (given: Record<string, string>) => given as unknown as NodeJS.ProcessEnv
    expect(testModelKeys('/nowhere', env({}))).toEqual({ web: null, worker: null })
    expect(testModelKeys('/nowhere', env({ GEMINI_API_KEY_TEST: ' k-test ' }))).toEqual({ web: 'k-test', worker: null })
    const runner = read('scripts/checks/run.mjs')
    // the full level asks the real model only with it, and stops, saying so, without it
    expect(runner).toContain('webEnv.GEMINI_API_KEY = testModelKeys(ROOT).web')
    expect(runner).toContain("if (wanted === 'model' && health.aiKey !== 'test') throw new Error(")
    expect(runner).toMatch(/if \(!keys\.web \|\| !keys\.worker\) \{[\s\S]*process\.exit\(2\)/)
    // the key's value is never put into anything the runner says
    expect(runner).not.toMatch(/\$\{(keys\.(web|worker)|testModelKeys\([^)]*\)\.(web|worker))\}/)
    expect(read('apps/web/.env.example')).toContain('# GEMINI_API_KEY_TEST=')
  })
})
