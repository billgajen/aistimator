import type { Metadata } from 'next'
import Link from 'next/link'
import { SiteNav } from '@/components/marketing/SiteNav'
import { SiteFooter } from '@/components/marketing/SiteFooter'
import { AFFILIATE_PROGRAM, AFFILIATE_TERMS_PATH, GOVERNING_LAW, OPERATOR, PRODUCT_NAME, SUPPORT_EMAIL, operatorStatement, registeredOfficeLine } from '@qolumns/shared'
import { pageMetadata } from '@/lib/marketing/site-pages'

/**
 * T-232: the terms for partners who refer businesses to us through our affiliate platform (not yet chosen,
 * T-232b). Based on an affiliate-terms template (version 1.0), written in the plain style of /terms, under English law instead of the template's Dutch
 * law. The figures come from AFFILIATE_PROGRAM (packages/shared/src/affiliate.ts).
 */
export const metadata: Metadata = pageMetadata(AFFILIATE_TERMS_PATH)

const P = AFFILIATE_PROGRAM
const LINK = 'font-semibold text-primary underline underline-offset-2 hover:text-primary-hover'

interface Section {
  title: string
  body: string
  points?: string[]
}

const AFFILIATE_SECTIONS: Section[] = [
  {
    title: '1. Who these terms are between',
    body: `These terms apply when you join the ${PRODUCT_NAME} partner programme through our affiliate platform. They are between you (“partner”) and ${OPERATOR.name} (“we”, “us”), which runs ${PRODUCT_NAME}. You can be a company or a person.`,
  },
  {
    title: '2. Joining',
    body: `You apply through our affiliate platform and accept these terms. Your place in the programme starts when we accept your application. We may turn down any application. Being a partner is not exclusive: we may work with other partners and promote ${PRODUCT_NAME} ourselves. These terms do not make us partners in law, a joint venture or each other’s agents, and neither of us can sign anything for the other.`,
  },
  {
    title: '3. What you get',
    body: `For each business you refer that becomes a paying customer, we pay you ${P.commissionPercent}% of every payment it makes to us for a ${PRODUCT_NAME} plan, on any plan, monthly or yearly, for ${P.commissionMonths} months from its first payment.`,
    points: [
      `A business counts as yours when it signs up within ${P.cookieDays} days of clicking your referral link, in the same browser, and our affiliate platform records it.`,
      'Commission is worked out on what the business actually paid us, without tax, discounts, or any amount we refund or that is taken back by its bank.',
      'There is no commission for a business that was already our customer before you referred it, that came to us without your link, or that was referred in breach of these terms or the law.',
      'Our affiliate platform records referrals and works out commission. What it records is what counts.',
    ],
  },
  {
    title: '4. How you are paid',
    body: `Commission is paid in US dollars through our affiliate platform, once a month, as soon as your balance reaches $${P.payoutThresholdUsd}. Below that, it carries over to the next month. The platform shows you what you are owed each month and may issue the invoice for you. Tell us within one week if anything in it is wrong; after that it is final. The amounts we pay include any VAT or other tax, and you are responsible for your own tax and for any fees to receive the money.`,
  },
  {
    title: '5. What you must and must not do',
    body: 'When you promote us, you must:',
    points: [
      'follow the law where you and the people you reach are, including advertising and data-protection law;',
      `describe ${PRODUCT_NAME} honestly: no promise we do not make, no price we do not charge, nothing you cannot back up;`,
      'use the latest materials, prices and logos we give you, as we give them, and follow our reasonable requests about how you promote us;',
      'keep your partner account to yourself.',
    ],
  },
  {
    title: '6. What is not allowed',
    body: 'You must not:',
    points: [
      'refer yourself, your own business, or anyone else in a way that games the tracking (self-referrals);',
      `bid on or buy search ads for “${PRODUCT_NAME}” or any name, misspelling or domain of ours, on Google Ads or any similar service, or run other ads that compete with our own or could be mistaken for us;`,
      'send spam: no unsolicited email, text or messages, and no bought lists;',
      'promote us on sites or channels that are unlawful, misleading or offensive.',
    ],
  },
  {
    title: '7. If the rules are broken',
    body: 'If you break section 5 or 6, or misuse referral links or tracking, we may end your place in the programme at once, without notice, and you lose any commission not yet paid. We may also ask businesses you referred how you promoted us, and end the agreement if what we hear would harm our name.',
  },
  {
    title: '8. Ending the agreement',
    body: `Either of us can end it at any time, by email or through our affiliate platform, with effect at once. If we end it without a reason under section 7, or because you did not accept a change to these terms, you keep earning commission on the businesses you already referred until their ${P.commissionMonths} months end. We may instead pay you once, within 30 days: your average monthly commission over the last three months, times the months left.`,
  },
  {
    title: '9. Our name and yours',
    body: `You may use the ${PRODUCT_NAME} name and logo only to promote us, in the way we allow. Nothing in these terms gives either of us any rights in the other’s names, logos or work. We may name you as a partner on our site and in our promotion, with your name and logo.`,
  },
  {
    title: '10. Liability',
    body: 'We are liable only for direct loss we cause by failing to keep these terms, and never for lost profit, lost savings, lost data, harm to reputation or a business interruption. Our total liability is limited to the commission we paid you in the three months before the event. Neither limit applies where the law does not allow it, or to loss caused deliberately or recklessly by our management. Tell us in writing within 30 days of finding a loss. Neither of us is liable for failing to perform because of events outside our control, such as a power, internet or network failure, an attack on our systems, a natural disaster or war.',
  },
  {
    title: '11. Confidentiality',
    body: 'Keep confidential what we share with you that is marked confidential or is clearly meant to be, and we will do the same for you, unless it is already public, you had it already, you got it from someone free to share it, or the law makes you share it (then tell us first if you can). When the agreement ends, delete or return it if asked.',
  },
  {
    title: '12. Changes',
    body: 'We may change these terms. We will tell you by email or through our affiliate platform, and a change takes effect two weeks later. If you do not accept it, you can end the agreement before then.',
  },
  {
    title: '13. The rest',
    body: `These terms are governed by ${GOVERNING_LAW}, and its courts decide any dispute, unless the law where you live says otherwise. “In writing” includes email and messages through our affiliate platform. If a part of these terms cannot be enforced, the rest still applies, and that part is read as closely as the law allows. We may pass this agreement to another company; you may not without our written permission. Questions: email ${SUPPORT_EMAIL}.`,
  },
]

export default function AffiliateTermsPage() {
  return (
    <main className="min-h-screen bg-background">
      <SiteNav />
      <section className="mx-auto max-w-3xl px-6 py-16" data-testid="affiliate-terms">
        <h1 className="font-display text-4xl font-extrabold tracking-tight text-text-primary">Affiliate Terms</h1>
        <p className="mt-3 text-sm text-text-muted">Last updated: 5 December 2026</p>
        <p className="mt-3 leading-relaxed text-text-secondary" data-testid="operator">
          {operatorStatement(process.env.NEXT_PUBLIC_COMPANY_NUMBER)} {registeredOfficeLine()}
        </p>
        <p className="mt-3 leading-relaxed text-text-secondary">
          In short: {P.commissionPercent}% of what each business you refer pays us, for {P.commissionMonths} months, counted for {P.cookieDays} days after
          a click on your link, paid through our affiliate platform once you reach ${P.payoutThresholdUsd}. These terms are for partners; businesses using{' '}
          {PRODUCT_NAME} have the{' '}
          <Link href="/terms" className={LINK}>
            Terms of Service
          </Link>
          .
        </p>
        <div className="tape-rule mt-8" />
        <div className="mt-10 space-y-8">
          {AFFILIATE_SECTIONS.map((section) => (
            <section key={section.title}>
              <h2 className="font-display text-lg font-bold text-text-primary">{section.title}</h2>
              <p className="mt-2 leading-relaxed text-text-secondary">{section.body}</p>
              {section.points ? (
                <ul className="mt-3 list-disc space-y-2 pl-5 leading-relaxed text-text-secondary">
                  {section.points.map((point) => (
                    <li key={point}>{point}</li>
                  ))}
                </ul>
              ) : null}
            </section>
          ))}
        </div>
      </section>
      <SiteFooter />
    </main>
  )
}
