import Link from 'next/link'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { DEMO_BUSINESS_NAME, freeOfferLabel } from '@qolumns/shared'
import { SiteNav } from '@/components/marketing/SiteNav'
import { SiteFooter } from '@/components/marketing/SiteFooter'
import { MurphDemo } from '@/components/marketing/murph/MurphDemo'
import { MurphCards, SampleCall, SampleNotes } from '@/components/marketing/murph/MurphParts'
import { MAIN_CTA, QUIET_LINK } from '@/lib/marketing/cta'
import { marketingExample } from '@/lib/marketing/examples'
import { launched } from '@/lib/marketing/launch'
import { MURPH_HOME, MURPH_PAGE, murphMinutes } from '@/lib/marketing/murph-copy'
import { COMING_SOON, sitePlans } from '@/lib/marketing/plan-claims'

/**
 * T-219: the assistant's own page. It is there only once she is open to every business
 * (`launched('assistant')`): until then this address is not found, and nothing links to it.
 *
 * In order: who she is, with the live demo; what she does (the four jobs, a little deeper each);
 * how she learns a business; her rules; how customers reach her; minutes on each plan; and what
 * she will do next, each marked as coming. The words are lib/marketing/murph-copy.ts; nothing a
 * plan decides is typed here.
 */

// the flag is read when the page is built, as the rest of the site reads it
export function generateMetadata(): Metadata {
  if (!launched('assistant')) return {}
  const { title, description } = MURPH_PAGE.meta
  return { title, description, alternates: { canonical: '/murph' }, openGraph: { title, description, type: 'website', url: '/murph' }, twitter: { card: 'summary_large_image', title, description } }
}

const WRAP = 'mx-auto max-w-container px-4 sm:px-6'
const H2 = 'font-display text-3xl font-extrabold tracking-tight text-text-primary sm:text-4xl'
const GREY = 'border-y border-border bg-surface'

function Items({ items, columns }: { items: ReadonlyArray<{ title: string; text: string }>; columns: string }) {
  return (
    <ul className={`mt-8 grid gap-4 ${columns}`}>
      {items.map((item) => (
        <li key={item.title} className="rounded-3xl border border-border bg-white p-6">
          <h3 className="font-display text-lg font-bold text-text-primary">{item.title}</h3>
          <p className="mt-2 text-sm leading-relaxed text-text-secondary">{item.text}</p>
        </li>
      ))}
    </ul>
  )
}

export default function MurphPage() {
  if (!launched('assistant')) notFound()
  const demo = marketingExample()
  const example = { businessName: DEMO_BUSINESS_NAME, customerName: demo.customerName, serviceName: demo.serviceName, question: demo.question, answer: demo.answer, total: demo.total }
  const minutes = murphMinutes(sitePlans())
  return (
    <main className="min-h-screen overflow-x-clip bg-background" data-testid="murph-page">
      <SiteNav />

      {/* 1. Who she is, with the live demo */}
      <section className="bg-mint py-14 sm:py-20" data-testid="murph-hero">
        <div className={`${WRAP} grid items-center gap-10 lg:grid-cols-2 lg:gap-16`}>
          <div>
            <h1 className="font-display text-display-sm font-extrabold text-text-primary sm:text-display-md">
              {MURPH_PAGE.hero.title} <span className="block text-primary">{MURPH_PAGE.hero.line}</span>
            </h1>
            <p className="mt-5 max-w-xl text-lg text-text-secondary">{MURPH_PAGE.hero.lead}</p>
            <p className="mt-6">
              <Link href="/signup" className={MAIN_CTA} data-testid="murph-signup" data-cta="main">
                {freeOfferLabel()}
              </Link>
            </p>
          </div>
          <div className="rounded-3xl border border-border bg-white p-6 shadow-warm-lg sm:p-8" data-testid="murph-demo-card">
            <h2 className="font-display text-2xl font-bold text-text-primary">{MURPH_HOME.demo.heading}</h2>
            <p className="mt-2 text-text-secondary">{MURPH_HOME.demo.line}</p>
            <div className="mt-6">
              <MurphDemo businessName={DEMO_BUSINESS_NAME} turnstileSiteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? null} sample={<SampleCall example={example} heading={MURPH_HOME.demo.sample} line={MURPH_HOME.demo.sampleLine} />} />
            </div>
          </div>
        </div>
      </section>

      {/* 2. What she does: the four jobs, a little deeper each, and what a business is sent */}
      <section className={`${WRAP} py-16 sm:py-20`} data-testid="murph-does">
        <h2 className={H2}>{MURPH_PAGE.does.heading}</h2>
        <div className="mt-8 grid items-start gap-8 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <MurphCards deep />
          <div>
            <p className="text-text-secondary">{MURPH_HOME.notes.line}</p>
            <div className="mt-4">
              <SampleNotes example={example} label={MURPH_HOME.notes.label} />
            </div>
          </div>
        </div>
      </section>

      {/* 3. How she learns a business */}
      <section className={`${GREY} py-16 sm:py-20`} data-testid="murph-learns">
        <div className={WRAP}>
          <h2 className={H2}>{MURPH_PAGE.learns.heading}</h2>
          <ol className="mt-8 grid gap-4 md:grid-cols-3">
            {MURPH_PAGE.learns.steps.map((step, i) => (
              <li key={step.title} className="rounded-3xl border border-border bg-white p-6">
                <span className="figure text-sm text-text-muted">{i + 1}</span>
                <h3 className="mt-2 font-display text-lg font-bold text-text-primary">{step.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-text-secondary">{step.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* 4. Her rules */}
      <section className={`${WRAP} py-16 sm:py-20`} data-testid="murph-rules">
        <h2 className={H2}>{MURPH_PAGE.rules.heading}</h2>
        <Items items={MURPH_PAGE.rules.items} columns="sm:grid-cols-2" />
      </section>

      {/* 5. How customers reach her */}
      <section className="bg-mint py-16 sm:py-20" data-testid="murph-reach">
        <div className={WRAP}>
          <h2 className={H2}>{MURPH_PAGE.reach.heading}</h2>
          <Items items={MURPH_PAGE.reach.items} columns="md:grid-cols-3" />
        </div>
      </section>

      {/* 6. Minutes on each plan: the plans' own numbers */}
      <section className={`${WRAP} py-16 sm:py-20`} data-testid="murph-minutes">
        <h2 className={H2}>{MURPH_PAGE.minutes.heading}</h2>
        <dl className="mt-8 grid max-w-2xl gap-4 sm:grid-cols-2">
          {minutes.plans.map((plan) => (
            <div key={plan.name} className="rounded-3xl border border-border bg-white p-6" data-testid="murph-plan-minutes">
              <dt className="font-display text-lg font-bold text-text-primary">{plan.name}</dt>
              <dd className="mt-1 text-text-secondary">
                <span className="figure text-3xl text-text-primary">{plan.minutes}</span> minutes a month
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-6 max-w-2xl text-text-secondary">{minutes.free}</p>
        <p className="mt-2 max-w-2xl text-sm text-text-secondary">{MURPH_PAGE.minutes.line}</p>
        <p className="mt-4">
          <Link href="/pricing" className={QUIET_LINK}>
            Compare the plans
          </Link>
        </p>
      </section>

      {/* 7. What is coming: each marked as coming, and never said as something she does today */}
      <section className={`${GREY} py-16 sm:py-20`} data-testid="murph-next">
        <div className={WRAP}>
          <h2 className={H2}>{MURPH_PAGE.next.heading}</h2>
          <ul className="mt-8 grid max-w-3xl gap-4 sm:grid-cols-2">
            {MURPH_PAGE.next.items.map((item) => (
              <li key={item.title} className="rounded-3xl border border-dashed border-field bg-white p-6" data-testid="murph-coming">
                <span className="inline-flex rounded-full border border-border bg-surface px-2.5 py-0.5 text-xs font-semibold text-text-secondary">{COMING_SOON}</span>
                <h3 className="mt-3 font-display text-lg font-bold text-text-primary">{item.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-text-secondary">{item.text}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* 8. The closing words: the page's second yellow button, as every page of the site has */}
      <section className="bg-primary py-16 text-white sm:py-20" data-testid="murph-closing">
        <div className={WRAP}>
          <h2 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">{MURPH_PAGE.closing.heading}</h2>
          <p className="mt-4 max-w-2xl text-lg font-semibold">{MURPH_HOME.mission}</p>
          <p className="mt-8">
            <Link href="/signup" className={MAIN_CTA} data-testid="murph-closing-signup" data-cta="main">
              {freeOfferLabel()}
            </Link>
          </p>
        </div>
      </section>

      <SiteFooter />
    </main>
  )
}
