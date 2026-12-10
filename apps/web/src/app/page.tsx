import Link from 'next/link'
import type { Metadata } from 'next'
import { DEMO_BUSINESS_NAME, DEMO_LOGO_PATH, DEMO_PRIMARY_COLOR, DEMO_SLUG, freeOfferLabel, FREE_ALLOWANCE, shortDate } from '@qolumns/shared'
import { sitePlans, upcomingFaq } from '@/lib/marketing/plan-claims'
import { LAUNCH_HEADING, launchSections, launched } from '@/lib/marketing/launch'
import { MURPH_FAQ, MURPH_HOME, MURPH_PATH, MURPH_SECTION_ID } from '@/lib/marketing/murph-copy'
import { CallScreenPicture, MurphCards } from '@/components/marketing/murph/MurphParts'
import { MurphHear } from '@/components/marketing/murph/MurphHear'
import { SampleNotes } from '@/components/marketing/murph/SampleNotes'
import { PickTimePicture, StartScreenPicture } from '@/components/marketing/screens/LaunchScreens'
import { PlanCards } from '@/components/marketing/PlanCards'
import { Faq } from '@/components/marketing/Faq'
import { AppSection } from '@/components/marketing/home/AppSection'
import { APP_SECTION_ID } from '@/lib/app-stores'
import { SiteNav } from '@/components/marketing/SiteNav'
import { SiteFooter } from '@/components/marketing/SiteFooter'
import { FounderNote } from '@/components/marketing/FounderNote'
import { HeroDemo } from '@/components/marketing/home/HeroDemo'
import { WatchButton } from '@/components/guide/WatchButton'
import { SetupSteps } from '@/components/marketing/home/SetupSteps'
import { WhatItNotices } from '@/components/marketing/home/WhatItNotices'
import { HeroPhoto } from '@/components/marketing/home/HeroPhoto'
import { PHONE_HERO_PHOTO, PhoneHeroVisual } from '@/components/marketing/home/PhoneHeroVisual'
import { ScenePhoto } from '@/components/marketing/ScenePhoto'
import { CLOSING_PHOTO } from '@/lib/marketing/photos'
import { PriceSentence } from '@/components/marketing/home/PriceSentence'
import { AddItAnywhere } from '@/components/marketing/home/AddItAnywhere'
import { listPacks } from '@/lib/vertical-packs'
import { templateTrades, tradeHref } from '@/lib/marketing/trades'
import { appQuoteLines, marketingExample } from '@/lib/marketing/examples'
import { exampleAmount, exampleLocale } from '@/lib/marketing/example-money'
import { pagePlanCurrency } from '@/lib/marketing/plan-currency'
import { MAIN_CTA, QUIET_BUTTON, QUIET_LINK } from '@/lib/marketing/cta'
import { controlSentence, HERO, heroFor, HERO_DEMO, HERO_DEMO_FRAMES, MESSAGE_LINE, NOTICES, OTHER_TRADES, SETUP, CONTROL, STATISTICS, ADD_IT, PRICING_HEADING, PLANS_SECTION, FAQ, HOME_FAQ_UPCOMING_AFTER, FINAL_CTA, FINAL_QUIET_LINK, WATCH, PHONE_HERO } from '@/lib/marketing/home-copy'
import { pageMetadata } from '@/lib/marketing/site-pages'
import { organizationLd, websiteLd } from '@/lib/marketing/structured-data'
import { JsonLd } from '@/components/marketing/JsonLd'

// T-223: the title and description are PAGE_META's (lib/marketing/home-copy.ts); the canonical address and the
// Open Graph and Twitter tags come with them from the one helper every marketing page uses
export const metadata: Metadata = pageMetadata('/')

// T-223: one mark on this page changes with the day (when quotes inside WhatsApp are released), so the page
// is made again at most once an hour and can never stay as it was built past that date
export const revalidate = 3600

const H2 = 'font-display text-3xl font-extrabold tracking-tight text-text-primary sm:text-4xl'
const WRAP = 'mx-auto max-w-container px-4 sm:px-6'
/**
 * T-241: the hero's yellow button (MAIN_CTA's look). Under 640 px it is the full width, 56 px tall, with 16 px
 * words (Home's first phone screen); from 640 px it is MAIN_CTA exactly. Written here, not in lib/marketing/cta.ts,
 * because Tailwind reads class names only from app/ and components/.
 */
const HERO_MAIN_CTA = 'motion-press inline-flex min-h-[56px] w-full items-center justify-center rounded-lg border border-on-accent bg-accent px-6 py-3 text-center text-base font-semibold text-on-accent sm:min-h-[48px] sm:w-auto sm:text-sm'

/**
 * T-165 home page: show the product, do not describe it (Docs/design/system.md
 * decides the look; audit.md sections 1 and 4 say what was missing).
 *
 * One idea per section, and no two neighbours share a layout or a background
 * (T-167 order):
 *   1 hero (paper): the words over the hero photograph, the one yellow button, and the product demo (three frames of one height, T-168)
 *   2 what homeowners want (grey): three large figures in three columns (T-168), one column on a phone
 *   2b the assistant (mint), once she is open to every business: who she is, four cards, the sample call in its player
 *      beside what a business is sent, the time picker, and the way to her own page (T-219; here since T-220)
 *   3 what it notices (paper): the message line and four examples, each with its real screen
 *   4 your prices (mint): a sentence that turns into price lines (the one moment)
 *   5 set up in minutes (paper): three steps beside their screens; the trade links sit in step 1
 *   6 add it anywhere (grey): five ways, each with its picture; two are still to come (T-187)
 *   7 the on-site app (mint): words beside two of its screens; the two stores' badges and a QR code (T-220)
 *   8 plans (paper): two cards, centred, the same component as Pricing (T-187)
 *   9 questions (grey): a centred column
 *  10 who is behind this (when filled in)
 *  11 the closing band: one button and one quiet link, over an evening photograph (T-170)
 * Whatever is not live yet (quotes inside WhatsApp, the on-site app, the room scan) is drawn from
 * lib/marketing/plan-claims.ts with its "Coming soon" mark; nothing on this page says it is live.
 * Copy: lib/marketing/home-copy.ts. Screens: the product's own parts, at true size.
 */
// `params.h`: only on the prebuilt twins for an ad's key (app/h/[h], app/gb/h/[h]); Home itself has none
export default function HomePage({ params }: { params?: { h?: string } } = {}) {
  const hero = heroFor(params?.h)
  // T-228 (D1): on the UK twins (app/gb) the examples are in pounds, at UK-sensible amounts (example-money.ts)
  const currency = pagePlanCurrency()
  const locale = exampleLocale(currency)
  // the water-heater example the sections below are built on, and the hero demo's own short example
  // (the default one, interior painting since T-187: one question, the price from the template's rates)
  const example = marketingExample(HERO_DEMO.trade, currency)
  const demo = marketingExample(undefined, currency)
  const hvac = marketingExample('hvac', currency)
  const trades = templateTrades(listPacks('US').filter((p) => p.region === 'US').map((p) => p.id))
  const free = FREE_ALLOWANCE.US!.quotes
  const appOrigin = (process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/$/, '')
  const quoteLink = `${appOrigin}/quote/${DEMO_SLUG}`
  const form = {
    businessName: DEMO_BUSINESS_NAME,
    logoUrl: DEMO_LOGO_PATH,
    primaryColor: DEMO_PRIMARY_COLOR,
    serviceName: example.serviceName,
    question: HERO_DEMO.question,
    answer: HERO_DEMO.answer,
  }
  // T-187: the on-site app's screens show the same example jobs, at the templates' own prices
  const appRows = [
    { customer: demo.customerName, service: demo.serviceName, total: demo.total, status: 'pending_review' as const, when: 'just now' },
    { customer: example.customerName, service: example.serviceName, total: example.total, status: 'sent' as const, when: '2 hours ago' },
    { customer: hvac.customerName, service: hvac.serviceName, total: hvac.total, status: 'viewed' as const, when: 'yesterday' },
  ]
  const appQuote = { customer: demo.customerName, service: demo.serviceName, total: demo.total, lines: appQuoteLines(currency), receivedOn: shortDate(new Date().toISOString(), { locale }) ?? '' }
  // T-219: the assistant's part of this page (her section, her tile, her questions, the mission line) is
  // drawn only once she is open to every business. Until then the page is, character for character, what it was.
  const murph = launched('assistant')
  const murphExample = { businessName: DEMO_BUSINESS_NAME, customerName: demo.customerName, serviceName: demo.serviceName, question: demo.question, answer: demo.answer, total: demo.total }
  const faq = [...FAQ.slice(0, HOME_FAQ_UPCOMING_AFTER), ...upcomingFaq(), ...FAQ.slice(HOME_FAQ_UPCOMING_AFTER), ...(murph ? MURPH_FAQ : [])]

  // T-241: the picture on Home's first phone screen (under 640 px): the hero demo's own example, from the request to its estimate
  const phoneHero = {
    businessName: DEMO_BUSINESS_NAME,
    primaryColor: DEMO_PRIMARY_COLOR,
    serviceName: demo.serviceName,
    question: demo.question,
    answer: demo.answer,
    customerName: demo.customerName,
    lines: demo.lines,
    total: demo.total,
    currency,
    locale,
    acceptNote: HERO_DEMO_FRAMES.acceptNote(DEMO_BUSINESS_NAME),
    estimateLabel: 'Your estimate',
    photoLine: 'photo added',
    photoSrc: PHONE_HERO_PHOTO.src,
  }

  // the hero's words and its demo: the same in production and on a hero-test preview.
  // T-241: under 640 px (Home's first phone screen) the line under the headline is the same for every ad, the
  // picture is PhoneHeroVisual, the button is the full width with "No contract. Cancel any time." under it, and
  // "Try it as a customer" and the video link sit on one row below the fold; the small line and the three-frame
  // demo are shown from 640 px only. From 640 px every part is as it was.
  const heroBody = (
    <>
      <div className="max-w-3xl">
        <h1 className="font-display text-display-xs font-extrabold text-text-primary sm:text-display-md lg:text-display-lg">{hero.headline}</h1>
        <p className="mt-2 max-w-2xl text-base text-text-secondary sm:mt-4 sm:text-lg">
          {/* each sentence kept whole, so the two lines break between sentences */}
          <span className="sm:hidden" data-testid="hero-subline-phone">
            {PHONE_HERO.subline.split(/(?<=\.) /).map((sentence, i) => (
              <span key={sentence}>{i > 0 ? ' ' : ''}<span className="whitespace-nowrap">{sentence}</span></span>
            ))}
          </span>
          <span className="hidden sm:inline">{hero.subline}</span>
        </p>
        <PhoneHeroVisual content={phoneHero} className="mt-3 sm:hidden" />
        <div className="mt-3 flex flex-col gap-3 sm:mt-6 sm:flex-row sm:flex-wrap sm:items-center" data-testid="hero-actions">
          <Link href="/signup" className={HERO_MAIN_CTA} data-testid="hero-signup" data-cta="main">
            <span className="sm:hidden">{PHONE_HERO.button}</span>
            <span className="hidden sm:inline">{freeOfferLabel()}</span>
          </Link>
          <p className="-mt-1.5 text-center text-sm text-text-muted sm:hidden" data-testid="hero-trust">{PHONE_HERO.trust}</p>
          {/* on a phone one row under the fold; from 640 px the wrapper drops away and both join the button's row */}
          <div className="mt-20 flex flex-wrap items-center gap-x-4 gap-y-2 sm:contents" data-testid="hero-more">
            <Link href="/demo" className={QUIET_BUTTON} data-testid="hero-demo">
              Try it as a customer
            </Link>
            {/* T-208: the product in a minute, in a window over the page: words only, quieter than the two buttons */}
            <WatchButton id="hero" words={WATCH.hero} className="sm:px-2" />
          </div>
        </div>
        <p className="hero-small-line mt-3 hidden text-xs text-text-muted sm:block">{HERO.smallLine}</p>
      </div>
      <div className="mt-10 hidden sm:block lg:mt-12">
        <HeroDemo
          content={{
            businessName: DEMO_BUSINESS_NAME,
            logoUrl: DEMO_LOGO_PATH,
            primaryColor: DEMO_PRIMARY_COLOR,
            serviceName: demo.serviceName,
            question: demo.question,
            answer: demo.answer,
            customerName: demo.customerName,
            lines: demo.lines,
            total: demo.total,
            currency,
            locale,
            frames: HERO.frames,
            playAgain: HERO_DEMO_FRAMES.playAgain,
            acceptNote: HERO_DEMO_FRAMES.acceptNote(DEMO_BUSINESS_NAME),
            sentNote: HERO_DEMO_FRAMES.sentNote,
            screens: HERO_DEMO_FRAMES.screens,
          }}
        />
      </div>
      
    </>
  )

  // T-241: phoneCta={false}: on a phone Home's first screen has one button, the hero's
  return (
    <main className="min-h-screen overflow-x-clip bg-background">
      <SiteNav phoneCta={false} />

      {/* 1. Hero. T-168, T-170: a band with the hero photograph. From 768 px the photograph is the band's
          background, fading into paper under the words, and the demo frames sit half on it; under 768 px it
          fills the top of the band and fades down into paper, with the headline over the faded part
          (globals.css, "scene photographs"). */}
      <section className="hero-band home-hero" data-testid="hero">
        <HeroPhoto />
        <div className={`${WRAP} hero-inner pb-16 pt-8 sm:pt-14`}>{heroBody}</div>
      </section>

      {/* 2. What homeowners want: the second thing a visitor sees. T-168: three columns side by side again
          (the large figure, the short line under it, then its source); one column on a phone */}
      <section className="border-y border-border bg-surface py-16 sm:py-20" data-testid="homeowners">
        <div className={WRAP}>
          <h2 className={H2}>What homeowners want</h2>
          <div className="mt-10 grid gap-10 md:grid-cols-3 md:gap-0 md:divide-x md:divide-border-strong" data-testid="statistics">
            {STATISTICS.map((s) => (
              <figure key={s.url} className="md:px-8 md:first:pl-0 md:last:pr-0">
                <p className="figure text-display-md font-medium leading-none text-primary lg:text-display-xl">{s.figure}</p>
                <blockquote className="mt-4 text-base text-text-primary">{s.text}</blockquote>
                <figcaption className="mt-3 text-xs text-text-secondary">
                  Source:{' '}
                  <a href={s.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center font-semibold text-primary underline underline-offset-2 sm:min-h-0">
                    {s.source}
                  </a>
                </figcaption>
              </figure>
            ))}
          </div>
        </div>
      </section>

      {/* 3. What it notices: the message, and four real examples each with its real screen (T-167) */}
      <section className={`${WRAP} py-16 sm:py-24`} data-testid="notices">
        <div className="max-w-3xl">
          <h2 className={H2}>{NOTICES.heading}</h2>
          <p className="mt-4 font-display text-2xl font-bold text-text-primary sm:text-3xl" data-testid="message-line">{MESSAGE_LINE}</p>
        </div>
        <WhatItNotices
          examples={NOTICES.examples}
          heater={example}
          painting={marketingExample('painting', currency)}
          range={{ low: exampleAmount(HERO_DEMO.rangeBeforeConfirming.low, currency), high: exampleAmount(HERO_DEMO.rangeBeforeConfirming.high, currency) }}
          currency={currency}
          locale={locale}
          business={{ name: DEMO_BUSINESS_NAME, primaryColor: DEMO_PRIMARY_COLOR }}
        />
      </section>

      {/* 4. Your prices: the one moment */}
      <section className="bg-mint py-16 sm:py-20" data-testid="control">
        <div className={WRAP}>
          <h2 className={`${H2} text-center`}>{CONTROL.heading}</h2>
          <div className="mt-10">
            <PriceSentence lead={CONTROL.sentenceLead} parts={controlSentence(currency)} listTitle={CONTROL.listTitle} replay={CONTROL.replay} />
          </div>
          {/* One column, like the rest of this section: the next section is a row of three */}
          <ul className="mx-auto mt-10 max-w-xl divide-y divide-primary border-y border-primary" data-testid="control-points">
            {CONTROL.points.map((p) => (
              <li key={p.title} className="py-4">
                <h3 className="font-display text-base font-bold text-text-primary">{p.title}</h3>
                <p className="mt-1 text-sm text-text-secondary">{p.text}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* 5. Set up in minutes: the trade pages are linked from step 1 */}
      <section className={`${WRAP} py-16 sm:py-20`} data-testid="setup">
        <h2 className={H2}>{SETUP.heading}</h2>
        <p className="mt-3 max-w-2xl text-text-secondary">{SETUP.lead}</p>
        {/* T-208: the first setup guide, in the same window as the hero's video */}
        <div className="mt-1 flex justify-start">
          <WatchButton id="add-service" words={WATCH.setup} />
        </div>
        <SetupSteps
          steps={SETUP.steps}
          screenLabels={SETUP.screens}
          trades={trades.map((t) => t.label)}
          chosenTrade={trades.find((t) => t.slug === HERO_DEMO.trade)?.label ?? trades[0]?.label ?? ''}
          serviceName={example.serviceName}
          prices={example.lines}
          currency={currency}
          quoteLink={quoteLink}
          tradeLinks={[...trades.map((t) => ({ label: t.label, href: tradeHref(t) })), { label: OTHER_TRADES, href: '/signup', other: true }]}
          elsewhere={SETUP.elsewhere}
        />
      </section>

      {/* 5b. Murph, the second big story (the hero stays on the instant quote). T-220b: straight after "Set up in
          minutes" (it was after "What homeowners want"), and no tag above the hero's headline. Who she is, the four
          things she does, then two rows: the sample call in its player beside what a business is sent (level, the
          same height), and the time a customer picks beside its picture; then the way to her own page. Only once
          she is open to every business. */}
      {murph && (
        <section id={MURPH_SECTION_ID} className="scroll-mt-20 bg-mint py-16 sm:py-20" data-testid="murph">
          <div className={WRAP}>
            <h2 className={H2}>{MURPH_HOME.heading}</h2>
            <p className="mt-3 max-w-2xl text-lg text-text-secondary" data-testid="murph-line">{MURPH_HOME.line}</p>
            <div className="mt-10">
              <MurphCards />
            </div>
            {/* row 1: on a desktop two columns whose headings share one row and whose cards share the next, so the
                cards start level and end level; on a phone the four stack in reading order */}
            <div className="mt-14 grid gap-x-12 gap-y-5 lg:grid-cols-2 lg:grid-rows-[auto_1fr]" data-testid="murph-row-hear">
              <div className="lg:col-start-1 lg:row-start-1">
                <h3 className="font-display text-2xl font-bold text-text-primary">{MURPH_HOME.hear.heading}</h3>
                <p className="mt-2 text-text-secondary">{MURPH_HOME.hear.line}</p>
              </div>
              <div className="min-w-0 lg:col-start-1 lg:row-start-2">
                <MurphHear example={murphExample} />
              </div>
              <div className="mt-9 lg:col-start-2 lg:row-start-1 lg:mt-0">
                <h3 className="font-display text-2xl font-bold text-text-primary">{MURPH_HOME.notes.heading}</h3>
                <p className="mt-2 text-text-secondary">{MURPH_HOME.notes.line}</p>
              </div>
              <div className="min-w-0 lg:col-start-2 lg:row-start-2">
                <SampleNotes example={murphExample} label={MURPH_HOME.notes.label} />
              </div>
            </div>
            {/* row 2: the words and the picture, centred on each other */}
            {launched('calendar') && (
              <div className="mt-16 grid items-center gap-10 sm:mt-20 lg:grid-cols-2 lg:gap-12" data-testid="murph-pick-time">
                <div>
                  <h3 className={H2}>{MURPH_HOME.pickTime.heading}</h3>
                  <p className="mt-3 max-w-xl text-lg text-text-secondary">{MURPH_HOME.pickTime.line}</p>
                </div>
                <div>
                  <PickTimePicture />
                  <p className="sr-only">{MURPH_HOME.pickTime.screen}</p>
                </div>
              </div>
            )}
            <p className="mt-12 sm:mt-14">
              <Link href={MURPH_PATH} className={QUIET_BUTTON} data-testid="murph-more">
                {MURPH_HOME.more}
              </Link>
            </p>
          </div>
        </section>
      )}

      {/* 6. Add it anywhere: five ways, two of them still to come (T-187) */}
      <section id={ADD_IT.id} className="scroll-mt-20 border-y border-border bg-surface py-16 sm:py-20" data-testid="add-it-section">
        <div className={WRAP}>
          <h2 className={H2}>{ADD_IT.heading}</h2>
          <p className="mt-3 max-w-2xl text-text-secondary">{ADD_IT.lead}</p>
          <AddItAnywhere
            shown={ADD_IT.shown}
            screenLabels={ADD_IT.screens}
            quoteLink={quoteLink}
            form={form}
            chat={{ serviceName: demo.serviceName, customerName: demo.customerName, link: `${appOrigin.replace(/^https?:\/\//, '')}/q/…` }}
            appRows={appRows.slice(0, 2)}
            voice={murph ? { ...MURPH_HOME.tile, picture: <CallScreenPicture businessName={DEMO_BUSINESS_NAME} /> } : null}
          />
        </div>
      </section>

      {/* 6b. T-217: the AI Assistant and the calendar. Drawn only once each is open to every business
          (lib/marketing/launch.ts): until then there is no section here, and no "coming soon". On paper, between
          a grey section and a mint one; words on one side, the real start screen (or time picker) on the other. */}
      {/* T-219: once the assistant is launched she has her own section above (with the time picker under
          it), so this one is not drawn as well; with only the calendar launched it is as it was. */}
      {!murph && launchSections(sitePlans()).length > 0 && (
        <section className={`${WRAP} py-16 sm:py-20`} data-testid="launch">
          <div className="grid items-center gap-10 lg:grid-cols-2 lg:gap-20">
            <div>
              <h2 className="font-display text-3xl font-extrabold tracking-tight text-text-primary sm:text-4xl">{LAUNCH_HEADING}</h2>
              <div className="mt-6 space-y-8">
                {launchSections(sitePlans()).map((section) => (
                  <div key={section.id} data-testid="launch-feature" data-feature={section.id}>
                    <h3 className="font-display text-xl font-bold text-text-primary">{section.title}</h3>
                    <ul className="mt-2 space-y-1.5 text-text-secondary">
                      {section.lines.map((line) => <li key={line}>{line}</li>)}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
            <div>
              {launched('assistant') ? <StartScreenPicture businessName={DEMO_BUSINESS_NAME} choices={['estimate', 'talk', ...(launched('calendar') ? (['visit'] as const) : [])]} /> : <PickTimePicture />}
              <p className="sr-only">{launchSections(sitePlans())[0]!.screen}</p>
            </div>
          </div>
        </section>
      )}

      {/* 7. The on-site app (T-187): not live; every word about it comes from plan-claims with its mark */}
      <section id={APP_SECTION_ID} className="scroll-mt-20 bg-mint py-16 sm:py-20" data-testid="app">
        <div className={WRAP}>
          <AppSection listRows={appRows} quote={appQuote} currency={currency} locale={locale} />
        </div>
      </section>

      {/* 8. Plans: two cards, centred, the same component as Pricing (T-187) */}
      <section className={`${WRAP} py-16 text-center sm:py-20`} data-testid="plans">
        <h2 className={H2}>{PRICING_HEADING}</h2>
        <p className="mt-3 text-text-secondary" data-testid="plans-free">
          <span className="figure">{free}</span> {PLANS_SECTION.free}
        </p>
        <PlanCards className="mt-10" />
        <p className="mt-6">
          <Link href="/pricing" className="inline-flex min-h-[44px] items-center text-sm font-semibold text-primary underline underline-offset-4 hover:text-primary-hover">
            {PLANS_SECTION.compare}
          </Link>
        </p>
      </section>

      {/* 9. Questions: a centred column (T-187) */}
      <section className="border-t border-border bg-surface py-16 sm:py-20" data-testid="questions">
        <Faq heading="Questions" items={faq} />
      </section>

      {/* 10. Who is behind this (renders nothing until lib/marketing/founder.ts is filled in) */}
      <FounderNote />

      {/* 11. The closing band: one button style and one quiet link. T-170: an evening photograph behind it, with
          the same treatment as the hero on juniper: the words are light, on the side that is solid juniper */}
      <section className="hero-band closing-band text-white" data-testid="closing">
        <ScenePhoto photo={CLOSING_PHOTO} testId="closing-photo" />
        <div className={`${WRAP} hero-inner pb-16 md:py-24`}>
          <h2 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">{FINAL_CTA}</h2>
          {murph && <p className="mt-4 max-w-2xl text-lg font-semibold text-white" data-testid="closing-mission">{MURPH_HOME.mission}</p>}
          <div className="mt-8 flex flex-col items-start gap-2">
            <Link href="/signup" className={MAIN_CTA} data-testid="closing-signup" data-cta="main">
              {freeOfferLabel()}
            </Link>
            <Link href="/demo" className={`${QUIET_LINK} text-white`} data-testid="closing-demo">
              {FINAL_QUIET_LINK}
            </Link>
          </div>
        </div>
      </section>

      <SiteFooter />
      {/* T-223: who runs the site and what the site is, as structured data. Nothing a person sees, and last in
          the page so the navigation stays the first thing in it (the wrapping rule in globals.css looks for that). */}
      <JsonLd id="organization" data={organizationLd()} />
      <JsonLd id="website" data={websiteLd()} />
    </main>
  )
}
