/**
 * T-223 parts C and D: WhatsApp's release date, and the site as a search
 * engine or an AI's answer finds it.
 *
 * C  one date, one pure function for the mark: "Releasing 13 December" before
 *    the date, the plain "Coming soon" from the date onward, nothing once
 *    WhatsApp is open to every business; the owner's reminder, once a day.
 * D  one list of pages drives the sitemap, every page's head tags, /llms.txt
 *    and the addresses sent to IndexNow; robots.txt; structured data whose
 *    prices are the plan definitions'; the direct questions.
 *
 * No network and no model. Where a default reads the clock, the clock is set.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ASSISTANT, FREE_ALLOWANCE, PLANS, PRODUCT_NAME, SUPPORT_EMAIL, freeOfferLabel, offeredPlans, type PlanDefinition } from '@qolumns/shared'
import robots from '@/app/robots'
import sitemap from '@/app/sitemap'
import { GET as keyFile } from '@/app/indexnow-key.txt/route'
import { GET as llmsRoute } from '@/app/llms.txt/route'
import { Soon } from '@/components/marketing/Soon'
import { helpFacts, helpGuide, planSentence } from '@/lib/help/guide'
import { CLAIM_WORDS, recordedClaims } from '@/lib/marketing/ai-claims'
import { ANSWERS_MAX, ANSWERS_MIN, HOME_QUESTIONS, costAnswer, featuresAnswers, murphAnswers, pricingAnswers } from '@/lib/marketing/answers'
import { FAQ as HOME_FAQ } from '@/lib/marketing/home-copy'
import { INDEXNOW_KEY_PATH, INDEXNOW_KEY_RULE, indexNowKey } from '@/lib/marketing/indexnow'
import { llmsText } from '@/lib/marketing/llms'
import { MURPH_FAQ } from '@/lib/marketing/murph-copy'
import { COMING_SOON, PLAN_APP, PLAN_CHANNEL_LINES, PLAN_FEATURE_LINES, isLive, isSoonMark, lineMark, sitePlans, soonMark, upcomingFaq, whatsappMark, whatsappPhrase } from '@/lib/marketing/plan-claims'
import { PRICING_FAQ, compareGroups } from '@/lib/marketing/pricing-copy'
import { DESCRIPTION_UNDER, ROBOTS_AGENTS, ROBOTS_DISALLOW, SIGNUP_PATH, SOCIAL_IMAGE, TITLE_UNDER, pageMetadata, siteOrigin, sitePages, sitemapUrls } from '@/lib/marketing/site-pages'
import { SITE_CURRENCY, faqLd, ldJson, ldPrice, organizationLd, softwareLd, websiteLd } from '@/lib/marketing/structured-data'
import { TRADES, tradeHref } from '@/lib/marketing/trades'
import { RELEASE_ALERT_DAYS_BEFORE, WHATSAPP_OPEN_IN_CODE, WHATSAPP_RELEASE_DATE, daysToRelease, releaseAlertDue, releaseDay, releaseLabel, releasePhrase, whatsappOpenToAll } from '@/lib/marketing/whatsapp-release'
import { RELEASE_ALERT_EVERY_SECONDS, RELEASE_ALERT_KIND, raiseReleaseAlert, releaseAlertEmail, releaseDistance, type ReleaseAlertDeps } from '@/lib/marketing/whatsapp-release-alert'
import { WHATSAPP_SOON_COPY, whatsappConnectOpenFor, whatsappSoonCopy } from '@/lib/whatsapp-open'

const SRC = join(__dirname, '..')
const ROOT = join(SRC, '..', '..', '..')
const APP = join(SRC, 'app')
const read = (path: string) => readFileSync(join(SRC, path), 'utf8')
const fromRoot = (path: string) => readFileSync(join(ROOT, path), 'utf8')
/** Source without comments: a rule written in a comment is not the code */
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')

/** A day relative to the release date, at noon UTC: day(-2) is two days before it */
const day = (offset: number, date: string = WHATSAPP_RELEASE_DATE) => new Date(Date.parse(`${date}T12:00:00Z`) + offset * 86_400_000)
const BEFORE = day(-10)
const TWO_BEFORE = day(-2)
const ON_THE_DAY = day(0)
const AFTER = day(5)
const DATED = `Releasing ${releaseDay()}`

/** The site as it is with everything shown: the assistant open to every business, at an address of its own */
const SHOWN = { ASSISTANT_OPEN: 'all', CALENDAR_OPEN: 'all', NEXT_PUBLIC_APP_URL: 'https://site.example/' }
const HIDDEN = { NEXT_PUBLIC_APP_URL: 'https://site.example' }

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

// ---------------------------------------------------------------------------------------------
// C1, C2, C3: the label
// ---------------------------------------------------------------------------------------------
describe('T-223 C: one date, and one pure function for WhatsApp’s mark', () => {
  it('the date is one value, a real day, and the mark is made from it: day and month, never a year', () => {
    expect(WHATSAPP_RELEASE_DATE).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(Number.isNaN(Date.parse(`${WHATSAPP_RELEASE_DATE}T00:00:00Z`))).toBe(false)
    expect(releaseDay('2026-12-13')).toBe('13 December')
    expect(releaseDay('2027-01-05')).toBe('5 January')
    expect(releaseLabel({ today: new Date('2026-12-01T09:00:00Z'), open: false, plain: 'Coming soon', date: '2026-12-13' })).toBe('Releasing 13 December')
    expect(DATED).not.toMatch(/\d{4}/)
  })

  it('no page, component or help page types the date or the dated words: only the one file holds them', () => {
    const typed = /Releasing \d|\b13 December\b|December 13\b/
    const offenders: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name)
        if (name === 'node_modules' || name === '__tests__') continue
        if (statSync(full).isDirectory()) walk(full)
        else if (/\.(ts|tsx)$/.test(name) && !full.endsWith('guide-pages.generated.ts') && typed.test(readFileSync(full, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1'))) offenders.push(full.slice(SRC.length + 1))
      }
    }
    walk(SRC)
    expect(offenders).toEqual([])
    for (const name of readdirSync(join(ROOT, 'Docs', 'help')).filter((file) => /^\d{2}-.*\.md$/.test(file))) expect(typed.test(fromRoot(`Docs/help/${name}`)), name).toBe(false)
    // the date itself is written once
    expect(code('lib/marketing/whatsapp-release.ts').match(/'\d{4}-\d{2}-\d{2}'/g)).toEqual([`'${WHATSAPP_RELEASE_DATE}'`])
  })

  it.each([
    ['well before the date', BEFORE, DATED],
    ['two days before the date', TWO_BEFORE, DATED],
    ['the day before', day(-1), DATED],
    ['on the date', ON_THE_DAY, COMING_SOON],
    ['after the date', AFTER, COMING_SOON],
  ])('%s, not open: the mark', (_when, today, expected) => {
    expect(releaseLabel({ today, open: false, plain: COMING_SOON })).toBe(expected)
  })

  it('open to every business: no mark, whatever the day', () => {
    for (const today of [BEFORE, TWO_BEFORE, ON_THE_DAY, AFTER]) {
      expect(releaseLabel({ today, open: true, plain: COMING_SOON })).toBeNull()
      expect(releasePhrase({ today, open: true, plain: COMING_SOON })).toBeNull()
    }
  })

  it('a date in the past is never shown: from the first moment of the date (UTC) the mark is the plain one', () => {
    const lastMoment = new Date(Date.parse(`${WHATSAPP_RELEASE_DATE}T00:00:00Z`) - 1)
    const firstMoment = new Date(Date.parse(`${WHATSAPP_RELEASE_DATE}T00:00:00Z`))
    expect(releaseLabel({ today: lastMoment, open: false, plain: COMING_SOON })).toBe(DATED)
    expect(releaseLabel({ today: firstMoment, open: false, plain: COMING_SOON })).toBe(COMING_SOON)
    for (let offset = 0; offset < 400; offset += 7) expect(releaseLabel({ today: day(offset), open: false, plain: COMING_SOON })).toBe(COMING_SOON)
    expect(daysToRelease(BEFORE)).toBe(10)
    expect(daysToRelease(ON_THE_DAY)).toBe(0)
    expect(daysToRelease(AFTER)).toBe(-5)
  })

  it('the same in a sentence: "releasing on 13 December", then "coming soon"', () => {
    expect(releasePhrase({ today: BEFORE, open: false, plain: COMING_SOON })).toBe(`releasing on ${releaseDay()}`)
    expect(releasePhrase({ today: ON_THE_DAY, open: false, plain: COMING_SOON })).toBe('coming soon')
  })

  it('C2: "open to every business" follows the switch in the code AND WHATSAPP_CONNECT_OPEN=all; a list of businesses is not everyone', () => {
    expect(WHATSAPP_OPEN_IN_CODE).toBe(false)
    expect(whatsappOpenToAll({})).toBe(false)
    expect(whatsappOpenToAll({ WHATSAPP_CONNECT_OPEN: 'tnt_one,tnt_two' })).toBe(false)
    expect(whatsappOpenToAll({ WHATSAPP_CONNECT_OPEN: 'all' })).toBe(true)
    expect(whatsappOpenToAll({ WHATSAPP_CONNECT_OPEN: ' tnt_one , all ' })).toBe(true)
    // the plan line's live flag IS that answer, so the mark, Pricing's table, the help guide and the Connect button agree
    expect(code('lib/marketing/plan-claims.ts')).toMatch(/get live\(\): boolean \{\s*return whatsappOpenToAll\(\)/)
    expect(code('lib/whatsapp-open.ts')).toContain("live: isLive('whatsapp')")
    expect(whatsappConnectOpenFor('tnt_x', { live: true, openFor: null, standIn: false })).toBe(true)
  })

  it('C2: with the setting at "all" the mark goes by itself, everywhere that draws it', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: BEFORE })
    expect(isLive('whatsapp')).toBe(false)
    expect(soonMark('whatsapp')).toBe(DATED)
    expect(renderToStaticMarkup(createElement(Soon, { of: 'whatsapp' }))).toContain(DATED)
    vi.stubEnv('WHATSAPP_CONNECT_OPEN', 'all')
    expect(isLive('whatsapp')).toBe(true)
    expect(PLAN_CHANNEL_LINES.whatsapp.live).toBe(true)
    expect(soonMark('whatsapp')).toBeNull()
    expect(whatsappMark()).toBeNull()
    expect(lineMark(PLAN_CHANNEL_LINES.whatsapp)).toBeNull()
    expect(renderToStaticMarkup(createElement(Soon, { of: 'whatsapp' }))).toBe('')
    expect(renderToStaticMarkup(createElement(Soon, { line: PLAN_CHANNEL_LINES.whatsapp }))).toBe('')
    // Pricing's table: the row is a tick in its own group, and no group is left holding it as "to come"
    const rows = compareGroups(sitePlans()).flatMap((group) => group.rows.map((row) => ({ group: group.id, ...row })))
    const row = rows.find((entry) => entry.label === PLAN_CHANNEL_LINES.whatsapp.label)!
    expect(row.group).toBe('reach')
    expect(row.cells).toContain(true)
    expect(row.cells.some((cell) => typeof cell === 'string')).toBe(false)
    // Home's question no longer says it is still to come
    expect(upcomingFaq()[0]!.a).not.toMatch(/coming soon|releasing/i)
    // the help guide's flag follows
    expect(helpFacts().live.whatsapp).toBe(true)
  })

  it('C1: every place that marks WhatsApp shows the date before it, and the plain mark from it', () => {
    for (const [today, mark, phrase] of [
      [BEFORE, DATED, `releasing on ${releaseDay()}`],
      [AFTER, COMING_SOON, 'coming soon'],
    ] as const) {
      // the site's mark (Home's setup step, "Add it anywhere", Features) and a plan card's line
      expect(soonMark('whatsapp', today)).toBe(mark)
      expect(lineMark(PLAN_CHANNEL_LINES.whatsapp, today)).toBe(mark)
      expect(whatsappMark(today)).toBe(mark)
      expect(whatsappPhrase(today)).toBe(phrase)
      // Pricing's compare table
      const soon = compareGroups(sitePlans(), {}, today).find((group) => group.id === 'soon')!
      const row = soon.rows.find((entry) => entry.label === PLAN_CHANNEL_LINES.whatsapp.label)!
      expect(row.cells.filter((cell) => typeof cell === 'string')).toEqual([mark])
      expect(isSoonMark(mark)).toBe(true)
      // the dashboard's WhatsApp page (what /api/whatsapp/config sends it)
      expect(whatsappSoonCopy(today)).toEqual({ ...WHATSAPP_SOON_COPY, mark })
      // Home's question
      expect(upcomingFaq(today)[0]!.a).toContain(`on your own business number, is ${phrase}.`)
      // the help guide's two facts, and its plan list
      const facts = helpFacts(offeredPlans(), today)
      expect(facts.tokens['whatsapp.soon']).toBe(mark)
      expect(facts.tokens['whatsapp.when']).toBe(phrase)
      const pro = offeredPlans().find((plan) => plan.channels.includes('whatsapp'))!
      expect(planSentence(pro, today).includes(`(releasing on ${releaseDay()})`)).toBe(today === BEFORE)
    }
    expect(code('app/api/whatsapp/config/route.ts')).toContain('soon: whatsappSoonCopy(),')
    expect(code('app/pricing/page.tsx')).toContain('isSoonMark(cell)')
    expect(isSoonMark('50')).toBe(false)
  })

  it('the help guide says WhatsApp’s own mark wherever it says when, and is built again when the mark changes', () => {
    const pages = readdirSync(join(ROOT, 'Docs', 'help')).filter((file) => /^\d{2}-.*\.md$/.test(file))
    let used = 0
    for (const file of pages) {
      const text = fromRoot(`Docs/help/${file}`)
      // inside a {{#soon whatsapp}} block the plain {{soon}} is never used: it could not carry the date
      for (const block of text.match(/\{\{#soon whatsapp\}\}[\s\S]*?\{\{\/soon\}\}/g) ?? []) {
        expect(block.includes('{{soon}}'), `${file}: {{soon}} inside a WhatsApp block`).toBe(false)
        if (/\{\{whatsapp\.(soon|when)\}\}/.test(block)) used++
      }
      // and WhatsApp's tokens are never used outside one (they would say "soon" about something live)
      const outside = text.replace(/\{\{#soon whatsapp\}\}[\s\S]*?\{\{\/soon\}\}/g, '')
      expect(/\{\{whatsapp\.(soon|when)\}\}/.test(outside), `${file}: a WhatsApp date outside its block`).toBe(false)
    }
    expect(used).toBeGreaterThan(10)
    const before = helpGuide(undefined, BEFORE)
    expect(before.entries.some((entry) => entry.body.includes(`releasing on ${releaseDay()}`))).toBe(true)
    expect(helpGuide(undefined, BEFORE)).toBe(before) // built once while the mark is the same
    const after = helpGuide(undefined, AFTER)
    expect(after).not.toBe(before)
    expect(after.entries.some((entry) => /releasing/i.test(entry.body))).toBe(false)
    expect(after.entries.some((entry) => entry.body.includes(`marked "${COMING_SOON}"`))).toBe(true)
  })

  it('every other "coming soon" is exactly what it was: only WhatsApp’s mark carries a date', () => {
    for (const today of [BEFORE, AFTER]) {
      const notLive = { label: 'Something else', live: false, found: '' }
      expect(lineMark(notLive, today)).toBe(COMING_SOON)
      expect(lineMark(PLAN_FEATURE_LINES.multiple_users!, today)).toBe(COMING_SOON)
      expect(lineMark(PLAN_APP, today)).toBe(isLive('app') ? null : COMING_SOON)
      for (const key of ['app', 'roomScan', 'ownAddress'] as const) expect(soonMark(key, today)).toBe(isLive(key) ? null : COMING_SOON)
    }
    expect(COMING_SOON).toBe('Coming soon')
    // the assistant's page marks what she will do next with the plain words
    expect(code('app/murph/page.tsx')).toContain('{COMING_SOON}')
  })

  it('a page that shows the mark is made again within the hour, so it cannot stay as built past the date', () => {
    for (const file of ['app/page.tsx', 'app/pricing/page.tsx', 'app/features/page.tsx', 'app/llms.txt/route.ts']) expect(code(file), file).toMatch(/export const revalidate = 3600\b/)
  })
})

// ---------------------------------------------------------------------------------------------
// C3: the owner's reminder
// ---------------------------------------------------------------------------------------------
describe('T-223 C3: the owner’s reminder, once a day', () => {
  it('due from two days before the date, on it and after it, and never once WhatsApp is open', () => {
    expect(RELEASE_ALERT_DAYS_BEFORE).toBe(2)
    expect(releaseAlertDue(BEFORE, false)).toBe(false)
    expect(releaseAlertDue(day(-3), false)).toBe(false)
    expect(releaseAlertDue(TWO_BEFORE, false)).toBe(true)
    expect(releaseAlertDue(day(-1), false)).toBe(true)
    expect(releaseAlertDue(ON_THE_DAY, false)).toBe(true)
    expect(releaseAlertDue(AFTER, false)).toBe(true)
    for (const today of [BEFORE, TWO_BEFORE, ON_THE_DAY, AFTER]) expect(releaseAlertDue(today, true)).toBe(false)
  })

  const deps = (over: Partial<ReleaseAlertDeps> = {}) => {
    const sent: Array<{ to: string; subject: string; html: string; text: string }> = []
    const claims: Array<[string, number]> = []
    const all: ReleaseAlertDeps = {
      to: 'owner@example.com',
      open: false,
      claim: async (kind, every) => {
        claims.push([kind, every])
        return { send: true }
      },
      send: async (email) => {
        sent.push(email)
        return true
      },
      memory: { last: null },
      ...over,
    }
    return { all, sent, claims }
  }

  it('not due: nothing is claimed and nothing is sent', async () => {
    const { all, sent, claims } = deps()
    expect(await raiseReleaseAlert(BEFORE, all)).toBe('not_due')
    expect(await raiseReleaseAlert(TWO_BEFORE, { ...all, open: true })).toBe('not_due')
    expect(claims).toEqual([])
    expect(sent).toEqual([])
  })

  it('due: one email to the alert address, claimed under its own kind for most of a day', async () => {
    const { all, sent, claims } = deps()
    expect(await raiseReleaseAlert(TWO_BEFORE, all)).toBe('sent')
    expect(claims).toEqual([[RELEASE_ALERT_KIND, RELEASE_ALERT_EVERY_SECONDS]])
    expect(RELEASE_ALERT_EVERY_SECONDS).toBeGreaterThanOrEqual(12 * 3600)
    expect(RELEASE_ALERT_EVERY_SECONDS).toBeLessThan(24 * 3600) // the daily job is never held back by a few minutes' drift
    expect(sent).toHaveLength(1)
    expect(sent[0]!.to).toBe('owner@example.com')
    expect(sent[0]!.subject).toContain(PRODUCT_NAME)
    expect(sent[0]!.text).toContain(`"Releasing ${releaseDay()}"`)
    expect(sent[0]!.text).toContain('WHATSAPP_CONNECT_OPEN')
  })

  it('once a day: a second call the same day is held by the database’s claim', async () => {
    let claimed = false
    const { all, sent } = deps({
      claim: async () => {
        const send = !claimed
        claimed = true
        return { send }
      },
    })
    expect(await raiseReleaseAlert(TWO_BEFORE, all)).toBe('sent')
    expect(await raiseReleaseAlert(new Date(TWO_BEFORE.getTime() + 3600_000), all)).toBe('held')
    expect(await raiseReleaseAlert(new Date(TWO_BEFORE.getTime() + 7200_000), all)).toBe('held')
    expect(sent).toHaveLength(1)
  })

  it('once a day even when the database cannot answer: this process remembers the last one', async () => {
    const { all, sent } = deps({ claim: async () => null })
    expect(await raiseReleaseAlert(TWO_BEFORE, all)).toBe('sent')
    expect(await raiseReleaseAlert(new Date(TWO_BEFORE.getTime() + 3600_000), all)).toBe('held')
    expect(await raiseReleaseAlert(new Date(TWO_BEFORE.getTime() + 86_400_000), all)).toBe('sent')
    expect(sent).toHaveLength(2)
    const thrown = deps({
      claim: async () => {
        throw new Error('database down')
      },
    })
    expect(await raiseReleaseAlert(ON_THE_DAY, thrown.all)).toBe('sent')
  })

  it('off without an alert address; a refused send is "failed"; it never throws', async () => {
    const none = deps({ to: '  ' })
    expect(await raiseReleaseAlert(TWO_BEFORE, none.all)).toBe('off')
    expect(none.claims).toEqual([])
    expect(await raiseReleaseAlert(TWO_BEFORE, deps({ send: async () => false }).all)).toBe('failed')
    expect(
      await raiseReleaseAlert(
        TWO_BEFORE,
        deps({
          send: async () => {
            throw new Error('no')
          },
        }).all
      )
    ).toBe('failed')
  })

  it('the email says what the site shows now, and never promises a date that has passed', () => {
    expect(releaseDistance(2)).toBe('is in 2 days')
    expect(releaseDistance(1)).toBe('is tomorrow')
    expect(releaseDistance(0)).toBe('is today')
    expect(releaseDistance(-1)).toBe('was yesterday')
    expect(releaseDistance(-4)).toBe('was 4 days ago')
    const before = releaseAlertEmail(TWO_BEFORE)
    expect(before.subject).toContain('is in 2 days')
    expect(before.text).toContain(`say "Releasing ${releaseDay()}"`)
    const after = releaseAlertEmail(AFTER, { environment: 'preview' })
    expect(after.subject).toContain('(preview)')
    expect(after.subject).toContain('was 5 days ago')
    expect(after.text).toContain('now say "Coming soon", with no date')
    expect(after.text).not.toContain('say "Releasing')
    expect(after.html).toContain('WhatsApp is not open yet')
  })

  it('the daily job makes the one call, and the email goes to the owner’s alert address only', () => {
    const job = code('app/api/cron/passes.ts') // T-225: a pass of the whatsapp job
    expect(job.match(/sendReleaseAlert\(/g)).toHaveLength(1)
    expect(job).toContain('const whatsappRelease = await sendReleaseAlert(supabase)')
    const alert = code('lib/marketing/whatsapp-release-alert.ts')
    expect(alert).toContain('to: env.ALERT_EMAIL')
    expect(alert).toContain("supabase.rpc('claim_ops_alert'")
    expect(alert).toContain("tag: 'ops-alert'")
    // nothing in it reads a business or a customer
    expect(alert).not.toMatch(/\.from\('(tenants|quotes|user_profiles)'\)|customer_json|notification_email/)
  })
})

// ---------------------------------------------------------------------------------------------
// D1, D2: the one list, the sitemap and robots.txt
// ---------------------------------------------------------------------------------------------
/** Does a robots.txt rule (with * and a closing $) match this address? */
const ruleMatches = (rule: string, address: string): boolean => new RegExp(`^${rule.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}`).test(address)
const closed = (address: string): boolean => ROBOTS_DISALLOW.some((rule) => ruleMatches(rule, address))

describe('T-223 D1: the sitemap comes from the one list of pages', () => {
  it('every page the ticket names is in the list, each trade from the trades themselves', () => {
    const paths = sitePages(SHOWN).map((page) => page.path)
    for (const path of ['/', '/pricing', '/features', '/murph', '/trades', '/painting', '/support', '/get-app', '/privacy', '/terms']) expect(paths, path).toContain(path)
    for (const trade of TRADES) expect(paths, trade.slug).toContain(tradeHref(trade))
    expect(new Set(paths).size).toBe(paths.length)
  })

  it('the sitemap is the list: same addresses, same order, whole, and nothing else', () => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://site.example')
    vi.stubEnv('ASSISTANT_OPEN', 'all')
    const urls = sitemap().map((entry) => entry.url)
    expect(urls).toEqual(sitemapUrls())
    expect(urls).toEqual(
      sitePages()
        .filter((page) => page.sitemap)
        .map((page) => `https://site.example${page.path === '/' ? '' : page.path}`)
    )
    expect(urls[0]).toBe('https://site.example')
    expect(urls).toContain('https://site.example/murph')
    expect(urls).not.toContain(`https://site.example${SIGNUP_PATH}`)
    expect(code('app/sitemap.ts')).toContain('sitemapUrls()')
    // a page added to the list is in the sitemap with no other edit: the file names no page itself
    expect(code('app/sitemap.ts')).not.toMatch(/['"`]\/[a-z]/)
  })

  it('the site’s address is the app’s own setting, never typed', () => {
    expect(siteOrigin({ NEXT_PUBLIC_APP_URL: 'https://site.example/' })).toBe('https://site.example')
    expect(siteOrigin({})).toBe('http://localhost:3000')
    for (const file of ['lib/marketing/site-pages.ts', 'lib/marketing/structured-data.ts', 'lib/marketing/llms.ts', 'lib/marketing/answers.ts', 'app/sitemap.ts', 'app/robots.ts', 'app/llms.txt/route.ts']) expect(code(file), file).not.toMatch(/qolumns\.com/i)
  })

  it('a page the site does not show is in no sitemap: the assistant’s, until she is open to every business', () => {
    expect(sitePages(HIDDEN).some((page) => page.path === '/murph')).toBe(false)
    expect(sitePages({ ...HIDDEN, ASSISTANT_OPEN: 'tnt_one,tnt_two' }).some((page) => page.path === '/murph')).toBe(false)
    expect(sitemapUrls(HIDDEN).some((url) => url.includes('murph'))).toBe(false)
    expect(() => pageMetadata('/murph', HIDDEN)).toThrow(/not in the list/)
  })

  it('nothing in the sitemap is closed to crawlers', () => {
    for (const page of sitePages(SHOWN).filter((entry) => entry.sitemap)) expect(closed(page.path), page.path).toBe(false)
  })
})

describe('T-223 D2: robots.txt', () => {
  const load = () => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://site.example')
    const file = robots()
    return { file, rules: Array.isArray(file.rules) ? file.rules : [file.rules] }
  }

  it('names the eight crawlers, each allowed, and has a rule for everyone else', () => {
    const { rules } = load()
    expect([...ROBOTS_AGENTS]).toEqual(['Googlebot', 'Bingbot', 'GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'PerplexityBot', 'ClaudeBot', 'Google-Extended'])
    const named = rules.flatMap((rule) => (Array.isArray(rule.userAgent) ? rule.userAgent : [rule.userAgent ?? '*']))
    for (const agent of ROBOTS_AGENTS) expect(named, agent).toContain(agent)
    expect(named).toContain('*')
    for (const rule of rules) {
      expect(rule.allow).toBe('/')
      // a crawler that finds its own name reads only its own rules, so each group carries the closed paths
      expect(rule.disallow).toEqual([...ROBOTS_DISALLOW])
    }
  })

  it('closes every address the ticket lists, and any address that carries a token', () => {
    for (const address of [
      '/app',
      '/app/quotes',
      '/app/settings/billing',
      '/admin',
      '/admin/support',
      '/api/public/widget/config',
      '/q/qte_1',
      '/q/qte_1/clarify',
      '/quote/some-business',
      '/approve/abc',
      '/embed/tnt_1',
      '/visit/bkg_1',
      '/room-model',
      '/auth/callback',
      '/auth/confirm',
      '/design',
      '/demo',
      '/q/qte_1?token=abc',
      '/anything?x=1&token=abc',
      '/pricing?token=abc',
    ])
      expect(closed(address), address).toBe(true)
  })

  it('leaves the marketing pages, sign-up, the files crawlers need and the site’s own images open', () => {
    for (const address of [...sitePages(SHOWN).map((page) => page.path), '/signup?plan=plan_us_pro', '/login', '/data-deletion', '/sitemap.xml', '/robots.txt', '/llms.txt', INDEXNOW_KEY_PATH, '/apple-icon.png', '/opengraph-image.png', '/_next/static/chunks/main.js', '/brand/qolumns-wordmark.svg', '/approved-trades', '/questions'])
      expect(closed(address), address).toBe(false)
  })

  it('points to the sitemap at the site’s own address', () => {
    expect(load().file.sitemap).toBe('https://site.example/sitemap.xml')
  })

  it('the dashboard and a customer’s estimate also send noindex themselves', () => {
    expect(code('app/(dashboard)/app/layout.tsx')).toMatch(/robots: \{ index: false, follow: false \}/)
    expect(code('app/q/[quoteId]/layout.tsx')).toMatch(/robots: \{ index: false, follow: false \}/)
    // the token-bearing pages that already did, still do
    for (const page of ['app/approve/[token]/page.tsx', 'app/visit/[bookingId]/page.tsx', 'app/room-model/page.tsx', 'app/(try)/app/try-it/page.tsx']) expect(code(page), page).toMatch(/robots: \{ index: false, follow: false/)
    // the sign-in check is untouched by this ticket's robots work: no rule about crawlers lives in the middleware
    expect(read('middleware.ts')).not.toMatch(/robots|noindex/i)
  })
})

// ---------------------------------------------------------------------------------------------
// D3: every marketing page's head tags
// ---------------------------------------------------------------------------------------------
/** Every page file under src/app, as [file relative to app, its address] */
function pageFiles(dir = APP, rel = ''): Array<{ file: string; path: string }> {
  const out: Array<{ file: string; path: string }> = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    const at = rel ? `${rel}/${name}` : name
    if (statSync(full).isDirectory()) out.push(...pageFiles(full, at))
    else if (name === 'page.tsx') {
      const path = `/${rel
        .split('/')
        .filter((segment) => segment && !/^\(.*\)$/.test(segment))
        .join('/')}`
      out.push({ file: at, path })
    }
  }
  return out
}

/** Public pages that are not marketing pages, each with why it is not in the list */
const NOT_MARKETING: Record<string, string> = {
  '/login': 'an account page: nothing to find in a search',
  '/forgot-password': 'an account page',
  '/reset-password': 'an account page, reached from an emailed link',
  '/data-deletion': 'how to have data deleted: a page for Meta’s and the stores’ forms and the footer, not named among the marketing pages',
  // T-226 (B4): the pounds twins of Home and Pricing. The middleware rewrites a UK visitor to them; their
  // canonical address is Home's and Pricing's (pageMetadata('/'), pageMetadata('/pricing')), so they are not pages of their own
  '/gb': 'Home in pounds for a UK visitor, reached only by the middleware’s rewrite of /',
  '/pricing/gb': 'Pricing in pounds for a UK visitor, reached only by the middleware’s rewrite of /pricing',
}

describe('T-223 D3: every marketing page has a unique title, a description, a canonical address and social tags', () => {
  const pages = sitePages(SHOWN)

  it('titles are unique and under 60 characters; descriptions are under 155', () => {
    expect(TITLE_UNDER).toBe(60)
    expect(DESCRIPTION_UNDER).toBe(155)
    const problems: string[] = []
    const titles = new Map<string, string>()
    for (const page of pages) {
      if (!page.title.trim()) problems.push(`${page.path}: no title`)
      if (page.title.length >= TITLE_UNDER) problems.push(`${page.path}: title is ${page.title.length} characters: ${page.title}`)
      if (!page.description.trim()) problems.push(`${page.path}: no description`)
      if (page.description.length >= DESCRIPTION_UNDER) problems.push(`${page.path}: description is ${page.description.length} characters`)
      if (page.description.length < 40) problems.push(`${page.path}: description is too short to say anything (${page.description.length})`)
      if (titles.has(page.title)) problems.push(`${page.path} and ${titles.get(page.title)} share a title`)
      titles.set(page.title, page.path)
    }
    expect(problems).toEqual([])
  })

  it('the helper gives each page all of it: title, description, canonical, Open Graph and Twitter, with the preview picture', () => {
    for (const page of pages.filter((entry) => entry.kind === 'page')) {
      const meta = pageMetadata(page.path, SHOWN)
      expect(meta.title, page.path).toBe(page.title)
      expect(meta.description, page.path).toBe(page.description)
      expect(meta.alternates?.canonical, page.path).toBe(page.path)
      const og = meta.openGraph as Record<string, unknown>
      expect(og, page.path).toMatchObject({ title: page.title, description: page.description, url: page.path, type: 'website', siteName: PRODUCT_NAME })
      expect(og.images, page.path).toEqual([{ url: SOCIAL_IMAGE.openGraph, width: 1200, height: 630, alt: PRODUCT_NAME }])
      const twitter = meta.twitter as Record<string, unknown>
      expect(twitter, page.path).toMatchObject({ card: 'summary_large_image', title: page.title, description: page.description })
      expect(twitter.images, page.path).toEqual([{ url: SOCIAL_IMAGE.twitter, alt: PRODUCT_NAME }])
      // a page is never told to stay out of search
      expect(meta.robots, page.path).toBeUndefined()
    }
    // the picture the tags name is the one the app ships, and its alt is the file's own
    expect(existsSync(join(APP, 'opengraph-image.png'))).toBe(true)
    expect(existsSync(join(APP, 'twitter-image.png'))).toBe(true)
    expect(read('app/opengraph-image.alt.txt').trim()).toBe(SOCIAL_IMAGE.alt)
    expect(read('app/twitter-image.alt.txt').trim()).toBe(SOCIAL_IMAGE.alt)
    // addresses are made whole from the site's own address (the root layout's metadataBase)
    expect(code('app/layout.tsx')).toContain("metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000')")
  })

  it('REPO-WIDE: every page of the list takes its tags from the helper, and types none of its own', () => {
    const problems: string[] = []
    for (const page of pages.filter((entry) => entry.kind === 'page')) {
      if (!existsSync(join(APP, page.file))) {
        problems.push(`${page.path}: ${page.file} does not exist`)
        continue
      }
      const source = code(`app/${page.file}`)
      if (!/export (const metadata: Metadata = pageMetadata\(|function generateMetadata\()/.test(source)) problems.push(`${page.file}: no metadata from the helper`)
      if (!source.includes('pageMetadata(')) problems.push(`${page.file}: does not call pageMetadata`)
      // nothing beside the helper sets a head tag by hand
      if (/\b(openGraph|twitter|alternates|canonical)\s*:/.test(source)) problems.push(`${page.file}: types a head tag of its own`)
      if (/export const metadata: Metadata = \{/.test(source)) problems.push(`${page.file}: a typed metadata object`)
    }
    expect(problems).toEqual([])
  })

  it('REPO-WIDE: a public page that is not in the list fails here, so a new page is added in one place', () => {
    const listed = new Set(pages.map((page) => page.path))
    const listedFiles = new Set(pages.map((page) => page.file))
    const missing = pageFiles()
      .filter((page) => !closed(page.path) && !(page.path in NOT_MARKETING))
      .filter((page) => !listed.has(page.path) && !listedFiles.has(page.file))
      .map((page) => `${page.path} (${page.file})`)
    expect(missing).toEqual([])
    // and the exceptions are real pages, still outside the list
    for (const path of Object.keys(NOT_MARKETING)) {
      expect(pageFiles().some((page) => page.path === path), path).toBe(true)
      expect(listed.has(path), path).toBe(false)
    }
    // the one address in the list with no page of its own is a redirect, and says so
    expect(pages.filter((page) => page.kind === 'redirect').map((page) => page.path)).toEqual(['/get-app'])
    expect(existsSync(join(APP, 'get-app/route.ts'))).toBe(true)
  })

  it('/signup?plan=… is canonical to /signup, from a layout of its own (the page file is not touched)', () => {
    const meta = pageMetadata(SIGNUP_PATH, HIDDEN)
    expect(SIGNUP_PATH).toBe('/signup')
    expect(meta.alternates?.canonical).toBe('/signup')
    expect(String(meta.alternates?.canonical)).not.toContain('?')
    const layout = code('app/(auth)/signup/layout.tsx')
    expect(layout).toContain('export const metadata: Metadata = pageMetadata(SIGNUP_PATH)')
    expect(read('app/(auth)/signup/page.tsx')).not.toMatch(/pageMetadata|canonical/)
    // it is in the list for its tags, and not in the sitemap
    expect(sitePages(HIDDEN).find((page) => page.path === '/signup')!.sitemap).toBe(false)
    // its description is the free offer in the site's own words: no number typed
    expect(meta.description).toContain(freeOfferLabel())
  })

  it('a trade page and the assistant’s page get theirs from the same helper', () => {
    expect(code('app/trades/[trade]/page.tsx')).toContain('pageMetadata(tradeHref(trade))')
    expect(code('app/painting/page.tsx')).toContain('pageMetadata(tradeHref(trade))')
    expect(code('app/murph/page.tsx')).toMatch(/if \(!launched\('assistant'\)\) return \{\}\s*return pageMetadata\(MURPH_PATH\)/)
    for (const trade of TRADES) expect(pageMetadata(tradeHref(trade), HIDDEN).title).toBe(trade.metaTitle)
  })
})

// ---------------------------------------------------------------------------------------------
// D4: structured data
// ---------------------------------------------------------------------------------------------
describe('T-223 D4: structured data, built from the plan definitions and the pages’ own words', () => {
  it('Home: Organization and WebSite, at the site’s own address', () => {
    const organization = organizationLd(SHOWN)
    expect(organization).toMatchObject({ '@context': 'https://schema.org', '@type': 'Organization', name: PRODUCT_NAME, url: 'https://site.example', email: SUPPORT_EMAIL })
    expect(String(organization.logo)).toMatch(/^https:\/\/site\.example\/brand\//)
    expect(existsSync(join(SRC, '..', 'public', String(organization.logo).replace('https://site.example/', '')))).toBe(true)
    expect(websiteLd(SHOWN)).toMatchObject({ '@type': 'WebSite', name: PRODUCT_NAME, url: 'https://site.example' })
    const home = code('app/page.tsx')
    expect(home).toContain('<JsonLd id="organization" data={organizationLd()} />')
    expect(home).toContain('<JsonLd id="website" data={websiteLd()} />')
  })

  it('Pricing: SoftwareApplication whose offers ARE the plans the site shows, at plans.ts’s prices', () => {
    const plans = sitePlans()
    const software = softwareLd(plans, SHOWN)
    expect(software).toMatchObject({ '@type': 'SoftwareApplication', name: PRODUCT_NAME, applicationCategory: 'BusinessApplication' })
    const offers = software.offers as Array<{ name: string; price: string; priceCurrency: string; priceSpecification?: { billingDuration: string; price: string } }>
    const expected: Array<[string, string]> = [['Free start', '0.00']]
    for (const plan of plans) {
      const definition = PLANS.find((entry) => entry.id === plan.id)!
      expected.push([`${definition.name}, monthly`, (definition.monthlyPrice[SITE_CURRENCY]! / 100).toFixed(2)])
      if (definition.annualPrice) expected.push([`${definition.name}, yearly`, (definition.annualPrice[SITE_CURRENCY]! / 100).toFixed(2)])
    }
    expect(offers.map((offer) => [offer.name, offer.price])).toEqual(expected)
    for (const offer of offers) expect(offer.priceCurrency).toBe(SITE_CURRENCY)
    for (const offer of offers.filter((entry) => entry.priceSpecification)) {
      expect(offer.priceSpecification!.price).toBe(offer.price)
      expect(offer.priceSpecification!.billingDuration).toBe(offer.name.endsWith('monthly') ? 'P1M' : 'P1Y')
    }
    // a plan that is not offered is in no offer
    const names = offers.map((offer) => offer.name).join(' ')
    for (const plan of PLANS.filter((entry) => !entry.offered)) expect(names).not.toContain(`${plan.name},`)
    // no rating and no review: there is none to state
    expect(JSON.stringify(software)).not.toMatch(/aggregateRating|review/i)
    expect(ldPrice(4900)).toBe('49.00')
    expect(ldPrice(4950)).toBe('49.50')
  })

  it('a changed plan changes the structured data: no price is typed in it', () => {
    const changed: PlanDefinition[] = sitePlans().map((plan, i) => (i === 0 ? { ...plan, name: 'Solo', monthlyPrice: { USD: 5900 }, annualPrice: { USD: 59000 } } : plan))
    const offers = softwareLd(changed, SHOWN).offers as Array<{ name: string; price: string }>
    expect(offers.find((offer) => offer.name === 'Solo, monthly')!.price).toBe('59.00')
    expect(offers.find((offer) => offer.name === 'Solo, yearly')!.price).toBe('590.00')
    const source = code('lib/marketing/structured-data.ts')
    for (const plan of offeredPlans()) {
      expect(source).not.toContain(`'${plan.name}`)
      expect(source).not.toContain(String(plan.monthlyPrice.USD! / 100))
    }
    expect(code('app/pricing/page.tsx')).toContain('<JsonLd id="software" data={softwareLd(plans)} />')
  })

  it('FAQPage: the questions a page shows, word for word, on the three pages that have them', () => {
    const answers = pricingAnswers(BEFORE)
    const ld = faqLd(answers)
    expect(ld['@type']).toBe('FAQPage')
    expect((ld.mainEntity as Array<{ name: string; acceptedAnswer: { text: string } }>).map((entry) => [entry.name, entry.acceptedAnswer.text])).toEqual(answers.map((item) => [item.q, item.a]))
    // each page gives the same list to its questions and to its structured data
    expect(code('app/pricing/page.tsx')).toContain('<JsonLd id="faq" data={faqLd(answers)} />')
    expect(code('app/pricing/page.tsx')).toContain('<Faq heading={PRICING_FAQ_HEADING} items={answers} />')
    expect(code('app/features/page.tsx')).toContain('<JsonLd id="faq" data={faqLd(answers)} />')
    expect(code('app/features/page.tsx')).toContain('items={answers}')
    expect(code('app/murph/page.tsx')).toContain('<JsonLd id="faq" data={faqLd(answers)} />')
    expect(code('app/murph/page.tsx')).toContain('items={answers}')
    // the assistant's page (and so her structured data) is not drawn at all until she is open to every business
    expect(code('app/murph/page.tsx')).toMatch(/if \(!launched\('assistant'\)\) notFound\(\)\s[\s\S]*murphAnswers/)
  })

  it('the script element cannot be closed by a word in an answer', () => {
    expect(ldJson({ text: '</script><b>' })).toBe('{"text":"\\u003c/script>\\u003cb>"}')
    expect(code('components/marketing/JsonLd.tsx')).toContain('type="application/ld+json"')
  })
})

// ---------------------------------------------------------------------------------------------
// D5: the direct questions
// ---------------------------------------------------------------------------------------------
describe('T-223 D5: direct questions on Pricing, Features and the assistant’s page', () => {
  const sets = (today: Date) => ({ pricing: pricingAnswers(today), features: featuresAnswers(today), murph: murphAnswers() })

  it('five to seven questions a page, none asked twice on a page, every answer a few plain sentences', () => {
    expect([ANSWERS_MIN, ANSWERS_MAX]).toEqual([5, 7])
    for (const [name, items] of Object.entries(sets(BEFORE))) {
      expect(items.length, name).toBeGreaterThanOrEqual(ANSWERS_MIN)
      expect(items.length, name).toBeLessThanOrEqual(ANSWERS_MAX)
      expect(new Set(items.map((item) => item.q)).size, name).toBe(items.length)
      for (const item of items) {
        expect(item.q.endsWith('?'), item.q).toBe(true)
        expect(item.q.length, item.q).toBeLessThan(70)
        const sentences = item.a.split(/(?<=[.!?])\s+/).filter(Boolean).length
        expect(sentences, item.q).toBeGreaterThanOrEqual(2)
        expect(sentences, item.q).toBeLessThanOrEqual(4)
        expect(item.a.length, item.q).toBeLessThan(420)
        // plain: no dash used as punctuation in an answer, no exclamation
        expect(item.a, item.q).not.toMatch(/—|!/)
      }
    }
  })

  it('the questions written for this ticket are answered in two or three sentences', () => {
    const existing = new Set([...PRICING_FAQ.map((item) => item.q), ...HOME_FAQ.map((item) => item.q), ...MURPH_FAQ.map((item) => item.q), ...upcomingFaq(BEFORE).map((item) => item.q)])
    const written = Object.values(sets(BEFORE))
      .flat()
      .filter((item) => !existing.has(item.q))
    expect(written.length).toBeGreaterThanOrEqual(8)
    for (const item of written) {
      const sentences = item.a.split(/(?<=[.!?])\s+/).filter(Boolean).length
      expect(sentences === 2 || sentences === 3, `${item.q}: ${sentences} sentences`).toBe(true)
    }
  })

  it('what it costs comes from the plan definitions, and the free estimates from the free allowance', () => {
    const cost = costAnswer()
    for (const plan of sitePlans()) {
      expect(cost).toContain(`${plan.name} is $${plan.monthlyPrice.USD! / 100} a month`)
      if (plan.annualPrice) expect(cost).toContain(`$${plan.annualPrice.USD! / 100} a year`)
      expect(cost).toContain(`${plan.quoteLimit} quotes a month on ${plan.name}`)
    }
    expect(cost).toContain('plus tax')
    const changed = sitePlans().map((plan, i) => (i === 0 ? { ...plan, name: 'Solo', monthlyPrice: { USD: 5900 }, annualPrice: undefined, quoteLimit: 75 } : plan))
    expect(costAnswer(changed)).toContain('Solo is $59 a month and ')
    expect(costAnswer(changed)).toContain('75 quotes a month on Solo')
    expect(pricingAnswers(BEFORE)[0]).toEqual({ q: `How much does ${PRODUCT_NAME} cost?`, a: cost })
    const free = pricingAnswers(BEFORE).find((item) => item.q === 'Can I try it for free?')!
    expect(free.a).toContain(`${FREE_ALLOWANCE.US!.quotes} priced quotes free, with no card`)
    // no price, number of quotes or of minutes is typed in the answers' own file
    const source = code('lib/marketing/answers.ts')
    expect(source).not.toMatch(/\$\d/)
    expect(source).not.toMatch(/\b\d+ (priced )?(quotes|estimates|minutes|days)\b/)
    for (const plan of offeredPlans()) expect(source).not.toContain(`'${plan.name}`)
  })

  it('nothing invented: where the site already has the question, the entry is that one', () => {
    const pricing = pricingAnswers(BEFORE)
    expect(pricing.slice(1, 1 + PRICING_FAQ.length)).toEqual([...PRICING_FAQ])
    expect(pricing.at(-1)).toEqual(upcomingFaq(BEFORE)[0])
    const features = featuresAnswers(BEFORE)
    for (const q of Object.values(HOME_QUESTIONS)) {
      const home = HOME_FAQ.find((item) => item.q === q)
      expect(home, `Home no longer asks "${q}"`).toBeDefined()
      expect(features.find((item) => item.q === q)!.a).toBe(home!.a)
    }
    expect(features.slice(-2)).toEqual(upcomingFaq(BEFORE))
    expect(murphAnswers().slice(0, MURPH_FAQ.length)).toEqual(MURPH_FAQ.map((item) => ({ q: item.q, a: item.a })))
    // who sets the price, and how photos are used, in the site's own words
    expect(features.find((item) => item.q === 'Who sets the price?')!.a).toContain('Every price is calculated from the prices you set')
    expect(features.find((item) => item.q.includes('photos'))!.a).toContain('Photos are stored privately and used only to prepare the estimate.')
    // the minutes and the days are the plans' and the assistant's own figures
    const minutes = murphAnswers().find((item) => item.q.startsWith('How many minutes'))!.a
    for (const plan of sitePlans()) expect(minutes).toContain(String(plan.assistantMinutes))
    expect(minutes).toContain(`${ASSISTANT.freeMinutesTotal} minutes in all`)
    expect(murphAnswers().find((item) => item.q === 'Are calls recorded?')!.a).toContain(`deleted after ${ASSISTANT.keepDays} days`)
  })

  it('a sentence about what the product reads or works out is written through says(), like every claim on the site', () => {
    const claims = recordedClaims()
    const unregistered = Object.values(sets(BEFORE))
      .flat()
      .map((item) => item.a)
      .filter((text) => CLAIM_WORDS.test(text) && !claims.has(text))
    expect(unregistered).toEqual([])
  })

  it('no customer numbers, no ratings, no "trusted by"', () => {
    for (const today of [BEFORE, AFTER]) {
      for (const item of Object.values(sets(today)).flat()) {
        expect(`${item.q} ${item.a}`, item.q).not.toMatch(/\b\d[\d,]* (businesses|customers|contractors|companies|users)\b|trusted by|rated|stars?\b|testimonial/i)
      }
    }
  })

  it('WhatsApp: its release date comes from the one config value; nothing says it is live before it is', () => {
    const live = /\b(now|already) (live|open|available)\b|\bis (live|open|available)\b|\bWhatsApp (is|are) (live|here|open|available)\b|\bconnect your (own )?(business )?(WhatsApp )?number (today|now)\b/i
    for (const [today, phrase] of [
      [BEFORE, `releasing on ${releaseDay()}`],
      [TWO_BEFORE, `releasing on ${releaseDay()}`],
      [ON_THE_DAY, 'coming soon'],
      [AFTER, 'coming soon'],
    ] as const) {
      const about = Object.values(sets(today))
        .flat()
        .filter((item) => /whatsapp/i.test(`${item.q} ${item.a}`))
      expect(about.length).toBeGreaterThanOrEqual(2) // Pricing and Features both answer it
      for (const item of about) {
        expect(item.a, item.q).toContain(`is ${phrase}.`)
        expect(item.a, item.q).not.toMatch(live)
        // what does work today is said first, and it is the link
        expect(item.a, item.q).toMatch(/^Yes, today, by link:/)
      }
    }
    // a past date is never in an answer
    for (const item of Object.values(sets(AFTER)).flat()) expect(item.a).not.toContain(releaseDay())
  })

  it('the assistant is never said to answer a phone: customers talk to her on the web', () => {
    // the owner's rule from T-219, word for word, on these answers too
    const claim = /\b(answers?|answering|pick(s|ing)? up|takes?) (your|the|my|every|a|all your) (business |own |office )?(phones?|phone calls?|phone line|line|number)\b|\bphone line\b|\banswer(s|ing)? (your |the )?phones?\b/i
    const words = Object.values(sets(BEFORE))
      .flat()
      .flatMap((item) => [item.q, item.a])
    expect(words.filter((text) => claim.test(text))).toEqual(['Does she answer my phone?'])
    const phone = murphAnswers().find((item) => item.q === 'Does she answer my phone?')!
    expect(phone.a).toMatch(/^Not yet\./)
    expect(murphAnswers().some((item) => /on the web/.test(item.a))).toBe(true)
    // nothing about her on Pricing's or Features' questions unless a page that is shown says it
    for (const item of [...pricingAnswers(BEFORE), ...featuresAnswers(BEFORE)]) expect(`${item.q} ${item.a}`).not.toMatch(/Murph|assistant\b/i)
  })
})

// ---------------------------------------------------------------------------------------------
// D6: /llms.txt
// ---------------------------------------------------------------------------------------------
describe('T-223 D6: /llms.txt is built from the same sources', () => {
  it('says what it is, who it is for, the plans and prices, the pages and the questions', () => {
    const text = llmsText(BEFORE, SHOWN)
    expect(text.startsWith(`# ${PRODUCT_NAME}\n\n> `)).toBe(true)
    for (const heading of ['## What it is', '## Who it is for', '## Plans and prices', '## Key pages', '## Common questions', '## Contact']) expect(text).toContain(heading)
    for (const plan of sitePlans()) {
      expect(text).toContain(`- ${plan.name}: $${plan.monthlyPrice.USD! / 100} a month`)
      expect(text).toContain(`${plan.quoteLimit} quotes a month`)
    }
    expect(text).toContain(`- ${freeOfferLabel()}.`)
    for (const page of sitePages(SHOWN).filter((entry) => entry.sitemap)) expect(text).toContain(`- [${page.title}](https://site.example${page.path === '/' ? '' : page.path}): ${page.description}`)
    // every question the three pages ask is there once; where two pages ask the same one, with the first page's answer
    const asked = new Map<string, string>()
    for (const item of [...pricingAnswers(BEFORE), ...featuresAnswers(BEFORE), ...murphAnswers()]) if (!asked.has(item.q)) asked.set(item.q, item.a)
    expect(asked.size).toBeGreaterThan(15)
    for (const [q, a] of asked) {
      expect(text).toContain(`### ${q}\n${a}`)
      expect(text.split(`### ${q}\n`).length - 1, q).toBe(1)
    }
    expect(text).toContain(SUPPORT_EMAIL)
  })

  it('a changed plan or a changed page list changes the file: nothing in it is typed twice', () => {
    const changed = sitePlans().map((plan, i) => (i === 0 ? { ...plan, name: 'Solo', monthlyPrice: { USD: 5900 }, annualPrice: { USD: 59000 }, quoteLimit: 75 } : plan))
    const text = llmsText(BEFORE, SHOWN, changed)
    expect(text).toContain('- Solo: $59 a month or $590 a year, plus tax. 75 quotes a month.')
    expect(text).toContain('Solo is $59 a month or $590 a year')
    const source = code('lib/marketing/llms.ts')
    expect(source).not.toMatch(/\$\d/)
    expect(source).not.toMatch(/qolumns\.com/i)
    for (const plan of offeredPlans()) expect(source).not.toContain(`'${plan.name}`)
    expect(existsSync(join(SRC, '..', 'public', 'llms.txt'))).toBe(false) // no hand-typed file can shadow the route
  })

  it('what the site does not show is not in it: the assistant, until she is open to every business', () => {
    const hidden = llmsText(BEFORE, HIDDEN)
    expect(hidden).not.toMatch(/Murph/)
    expect(hidden).not.toContain('/murph')
    const shown = llmsText(BEFORE, SHOWN)
    expect(shown).toContain('https://site.example/murph')
    expect(shown).toContain('Murph is your always-on assistant')
  })

  it('WhatsApp’s line follows the date and the switch, and never says it is live before it is', () => {
    expect(llmsText(BEFORE, HIDDEN)).toContain(`${PLAN_CHANNEL_LINES.whatsapp.label}: releasing on ${releaseDay()}. It is not live today.`)
    expect(llmsText(BEFORE, HIDDEN)).toContain(`(${DATED})`)
    const after = llmsText(AFTER, HIDDEN)
    expect(after).toContain(`${PLAN_CHANNEL_LINES.whatsapp.label}: coming soon. It is not live today.`)
    expect(after).not.toContain(releaseDay())
    vi.stubEnv('WHATSAPP_CONNECT_OPEN', 'all')
    const open = llmsText(BEFORE, { ...HIDDEN, WHATSAPP_CONNECT_OPEN: 'all' })
    expect(open).not.toContain('It is not live today.')
    expect(open).not.toMatch(/releasing on/i)
  })

  it('the route answers plain text, built by that one function', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: BEFORE })
    const answer = llmsRoute()
    expect(answer.status).toBe(200)
    expect(answer.headers.get('content-type')).toBe('text/plain; charset=utf-8')
    expect(await answer.text()).toBe(llmsText(BEFORE))
    expect(code('app/llms.txt/route.ts')).toContain('llmsText()')
  })
})

// ---------------------------------------------------------------------------------------------
// D7: IndexNow
// ---------------------------------------------------------------------------------------------
interface PingScript {
  INDEXNOW_ENDPOINT: string
  INDEXNOW_KEY_PATH: string
  INDEXNOW_KEY_RULE: RegExp
  keyFrom(env: Record<string, string | undefined>, envFileText?: string): string | null
  locsOf(xml: string, host: string): string[]
  pingBody(input: { origin: string; key: string; urls: string[] }): { host: string; key: string; keyLocation: string; urlList: string[] }
  run(input: { env: Record<string, string | undefined>; envFileText?: string; origin: string; fetch: (url: string, init?: RequestInit) => Promise<Response>; log: (line: string) => void; dryRun?: boolean }): Promise<{ ok: boolean; sent: boolean; reason: string; urls?: string[] }>
}
const loadPing = async (): Promise<PingScript> => (await import(/* @vite-ignore */ pathToFileURL(join(ROOT, 'scripts', 'indexnow-ping.mjs')).href)) as PingScript

/** A made-up key in the right form: letters, digits and dashes */
const KEY = 'a1b2c3d4-e5f6-7890-abcd-ef0123456789'

describe('T-223 D7: IndexNow', () => {
  it('the key file: 404 with no key, and with a key that breaks the rules', async () => {
    vi.stubEnv('INDEXNOW_KEY', '')
    expect(keyFile().status).toBe(404)
    for (const bad of ['short', 'has spaces in it', 'not/allowed/characters', 'x'.repeat(129)]) {
      vi.stubEnv('INDEXNOW_KEY', bad)
      expect(indexNowKey()).toBeNull()
      const answer = keyFile()
      expect(answer.status, bad).toBe(404)
      expect(await answer.text()).not.toContain(bad)
    }
  })

  it('the key file: with the key set, plain text that holds the key and nothing else', async () => {
    vi.stubEnv('INDEXNOW_KEY', ` ${KEY} `)
    const answer = keyFile()
    expect(answer.status).toBe(200)
    expect(answer.headers.get('content-type')).toBe('text/plain; charset=utf-8')
    expect(await answer.text()).toBe(KEY)
    expect(INDEXNOW_KEY_PATH).toBe('/indexnow-key.txt')
    expect(existsSync(join(APP, 'indexnow-key.txt', 'route.ts'))).toBe(true)
    // the key is a setting: named in both example files, with no value
    for (const file of ['.env.example', 'apps/web/.env.example']) expect(fromRoot(file)).toMatch(/^# INDEXNOW_KEY=$/m)
  })

  it('the ping script and the site hold the same rules', async () => {
    const script = await loadPing()
    expect(script.INDEXNOW_KEY_PATH).toBe(INDEXNOW_KEY_PATH)
    expect(script.INDEXNOW_KEY_RULE.source).toBe(INDEXNOW_KEY_RULE.source)
    expect(script.INDEXNOW_ENDPOINT).toBe('https://api.indexnow.org/indexnow')
    expect(script.keyFrom({ INDEXNOW_KEY: KEY })).toBe(KEY)
    expect(script.keyFrom({}, `OTHER=1\nINDEXNOW_KEY="${KEY}"\n`)).toBe(KEY)
    expect(script.keyFrom({}, '# INDEXNOW_KEY=\n')).toBeNull()
    expect(script.keyFrom({ INDEXNOW_KEY: 'short' })).toBeNull()
  })

  it('with no key the script sends nothing, asks nothing of the network, and says so', async () => {
    const script = await loadPing()
    const lines: string[] = []
    const fetched: string[] = []
    const result = await script.run({ env: {}, origin: 'https://site.example', fetch: async (url) => (fetched.push(url), new Response('')), log: (line) => lines.push(line) })
    expect(result).toEqual({ ok: true, sent: false, reason: 'no_key' })
    expect(fetched).toEqual([])
    expect(lines.join(' ')).toMatch(/no INDEXNOW_KEY is set.*Nothing sent\./)
  })

  const xml = (urls: string[]) => `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((url) => `<url><loc>${url}</loc></url>`).join('')}</urlset>`
  const site = (served: string, urls: string[], posts: Array<{ url: string; body: unknown }>, status = 200) => async (url: string, init?: RequestInit) => {
    if (url.endsWith('/sitemap.xml')) return new Response(xml(urls))
    if (url.endsWith(INDEXNOW_KEY_PATH)) return served ? new Response(served) : new Response('Not found', { status: 404 })
    posts.push({ url, body: JSON.parse(String(init?.body)) })
    return new Response('', { status })
  }

  it('with the key, it sends the sitemap’s own addresses, on this host only, with where the key file is; the key is never printed', async () => {
    const script = await loadPing()
    const lines: string[] = []
    const posts: Array<{ url: string; body: unknown }> = []
    const urls = sitemapUrls(SHOWN)
    const result = await script.run({ env: { INDEXNOW_KEY: KEY }, origin: 'https://site.example', fetch: site(`${KEY}\n`, [...urls, 'https://elsewhere.example/page'], posts), log: (line) => lines.push(line) })
    expect(result.ok).toBe(true)
    expect(result.sent).toBe(true)
    expect(posts).toEqual([{ url: 'https://api.indexnow.org/indexnow', body: { host: 'site.example', key: KEY, keyLocation: 'https://site.example/indexnow-key.txt', urlList: urls } }])
    expect(lines.join('\n')).not.toContain(KEY)
    expect(lines.join(' ')).toContain(`${urls.length} addresses of site.example sent: received.`)
  })

  it('it sends nothing when the site does not serve that key, and says a refusal plainly', async () => {
    const script = await loadPing()
    for (const served of ['', 'another-key-0123456789']) {
      const lines: string[] = []
      const posts: Array<{ url: string; body: unknown }> = []
      const result = await script.run({ env: { INDEXNOW_KEY: KEY }, origin: 'https://site.example', fetch: site(served, ['https://site.example/pricing'], posts), log: (line) => lines.push(line) })
      expect(result).toEqual({ ok: false, sent: false, reason: 'key_not_served' })
      expect(posts).toEqual([])
      expect(lines.join(' ')).toContain('Nothing sent.')
      expect(lines.join(' ')).not.toContain(KEY)
    }
    const lines: string[] = []
    const refused = await script.run({ env: { INDEXNOW_KEY: KEY }, origin: 'https://site.example', fetch: site(KEY, ['https://site.example/pricing'], [], 403), log: (line) => lines.push(line) })
    expect(refused.ok).toBe(false)
    expect(refused.sent).toBe(false)
    expect(lines.join(' ')).toContain('refused: the key was not found on the site')
    // a dry run reads the site and sends nothing
    const posts: Array<{ url: string; body: unknown }> = []
    const dry = await script.run({ env: { INDEXNOW_KEY: KEY }, origin: 'https://site.example', fetch: site(KEY, ['https://site.example/pricing'], posts), log: () => undefined, dryRun: true })
    expect(dry).toMatchObject({ ok: true, sent: false, reason: 'dry_run', urls: ['https://site.example/pricing'] })
    expect(posts).toEqual([])
  })

  it('the deploy script deploys first, pings only after a deploy that went through, and never connects a repository', () => {
    const script = fromRoot('scripts/deploy-web.sh')
    const run = script
      .split('\n')
      .filter((line) => !line.trim().startsWith('#'))
      .join('\n')
    expect(run).toContain('set -euo pipefail')
    expect(run).toContain('npx vercel deploy --prod --yes')
    expect(run.indexOf('npx vercel deploy --prod --yes')).toBeLessThan(run.indexOf('node scripts/indexnow-ping.mjs'))
    expect(run).not.toMatch(/git connect|vercel link|--force/)
    // a ping that fails never fails the deploy that is already done
    expect(run).toMatch(/if ! node scripts\/indexnow-ping\.mjs; then/)
    // the site's name comes from the one file the deploy scripts read
    expect(fromRoot('scripts/indexnow-ping.mjs')).toContain("'packages', 'shared', 'src', 'domains.json'")
    expect(fromRoot('scripts/indexnow-ping.mjs').replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/qolumns\.com/i)
  })
})
