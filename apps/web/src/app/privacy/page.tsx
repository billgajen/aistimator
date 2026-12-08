import type { Metadata } from 'next'
import Link from 'next/link'
import { SiteNav } from '@/components/marketing/SiteNav'
import { SiteFooter } from '@/components/marketing/SiteFooter'
import { ACCOUNT_DATA, ASK_KEEP_DAYS, ASSISTANT, ASSISTANT_NAME, PRODUCT_NAME, SUPPORT_EMAIL, operatorStatement, registeredOfficeLine, COOKIES_PATH, AFFILIATE_PROGRAM } from '@qolumns/shared'
import { AD_OPT_OUTS } from '@/lib/legal/cookies'
import { subProcessorSentence } from '@/lib/legal/sub-processors'
import { pageMetadata } from '@/lib/marketing/site-pages'
import { PAGE_VIEWS_BY } from '@/lib/page-views'

// T-223: the title, description, canonical address and social tags come from the one list of pages
export const metadata: Metadata = pageMetadata('/privacy')

interface Section {
  title: string
  id?: string
  body: string
  /** T-226: a link after the body: "{before} {label} {after}" */
  link?: { href: string; before: string; label: string; after: string }
  /** T-226: the list of ways to opt out of ad tracking, after the body */
  optOut?: boolean
}

const LINK = 'font-semibold text-primary underline underline-offset-2 hover:text-primary-hover'

const SECTIONS: Section[] = [
  {
    title: '1. Who this covers',
    body: `This policy covers two groups: businesses with a ${PRODUCT_NAME} account, and their customers who submit enquiries through a widget, quote page or WhatsApp. The business you request a quote from is the controller of your enquiry; we process it on their behalf to produce and deliver the quote.`,
  },
  {
    title: '2. What we collect',
    // T-198: what is sent to Help and to the help assistant, and how long the assistant's questions are kept
    body: `For enquiries: contact details you provide (name, email, phone), job details, photos and documents you upload, and messages you send. For account holders: your login email, business configuration and billing details (payment cards are handled by Stripe and never touch our servers). When a business signs up we also keep how it found us: the site it came from, any campaign tags on the link it followed, and the first page of ours it opened. We set a new business’s country and currency from the country your connection comes from (or, failing that, your browser’s time zone); you can change both in Settings. Businesses that signed up before 7 December 2026 may have answered “How did you hear about us?”; we keep which of the six answers they picked. On our public pages we count page views, without cookies (see Cookies). Links in our partner outreach can carry a short code (?p=…): when you open one, your browser tells us that code, the page and the time, so we know which partner’s message brought you; no cookie is set for it and your IP address is not kept with it. We also collect basic technical logs (IP address, timestamps) for security and rate limiting. Messages you send to Help and to the help assistant are kept to answer you and to improve support; questions to the assistant and its answers are deleted after ${ASK_KEEP_DAYS} days.`,
  },
  {
    title: '3. How photos and AI are used',
    body: 'Photos and enquiry text are processed by AI models to read the job details and measurements used to prepare the estimate. Photos are used only to prepare the estimate. The measurements taken from them, never the photos, can improve the accuracy of that business’s own future estimates. We do not use your photos to train public AI models, and we do not sell your data. Where a business has connected its WhatsApp number, a message sent to that number is read by an AI model to see whether it asks for a price for one of that business’s services. A message that does not is not answered by us and its text is not kept; only that it arrived, from which number and when is recorded.',
  },
  {
    // T-214: a call with a business's AI assistant. (For the owner's lawyer list: OWNER-TODO, T-214.)
    title: '4. Calls with the AI assistant',
    body: `Some businesses offer a voice call on the web with ${ASSISTANT_NAME}, an AI assistant. Before a call starts you are told that she is an AI assistant and that the call is transcribed. During the call your voice is sent to the AI model that hears and answers you. We keep a written transcript of the call and notes made from it, for the business, so that it can follow up. We do not keep the audio. Transcripts and notes are deleted after ${ASSISTANT.keepDays} days. She gives prices only from the business’s own price list. A business may teach its assistant from its own website and from documents it uploads. The text of that website and of those documents is kept privately, and is used only to answer the callers of that business: never another business's callers, and never to set a price.`,
  },
  {
    title: '5. Where data lives',
    // T-189: the providers are read from the one list the Terms' data-processing section prints
    body: `Data is handled for us by these providers, each only for the job named: ${subProcessorSentence()} Uploads are stored privately and served only via time-limited signed links or the controlled quote page. Each business sees only its own customers’ details and photos; no other business can.`,
  },
  {
    title: '6. How long we keep it',
    // T-225 (E1): what is built: a copy by "Download my data" in Settings, closing with days to undo it, what is deleted and what stays
    // T-226 (1.15b): the bounced and complained addresses (email_suppressions) are by address, not by business, and stay after a deletion
    body: `Enquiry and quote data is kept while the business account remains active, so quotes stay accessible to both sides. Businesses can request deletion of individual enquiries. A business can download a copy of its data, and close its account, in its Settings. A closed account is deleted ${ACCOUNT_DATA.closeUndoDays} days after it is closed, with its enquiries, quotes, photos, documents, messages and sign-in; until then the business can sign in, download its data or keep the account. After the deletion we keep a record that it was done (the account’s reference number and the dates), our own log of anything our staff did on the account, and any web address of its own the business had with us, so that the address is not given to someone else at once. None of these holds a customer’s details. One list is kept apart from any account: an email address our emails to it bounced from for good, or whose owner marked one of our emails as spam, so that we never email it again. It holds the address, the reason and the date, and an address leaves it when the email service reports it active again.`,
  },
  {
    title: '7. Your rights',
    body: 'You can request access to, correction of, or deletion of your personal data. If you submitted an enquiry, the quickest route is to contact the business you were dealing with; you can also contact us directly and we will pass the request on or act where we are able to.',
  },
  {
    title: '8. Cookies',
    id: 'cookies',
    // T-223: page views on the public pages, counted without a cookie (lib/page-views.ts)
    // T-226 (G): visitors from the UK, the EU/EEA and Switzerland are asked first
    // T-226 (Meta ads addendum): a summary here; every cookie and browser-storage item is on /cookies
    body: `We use a few cookies and similar browser storage. Most are needed for the site to work: signing in to the dashboard, the check that tells people from bots, and remembering your cookie choice and the country your connection comes from. On our marketing pages and the sign-up page we also use Meta’s advertising cookies, Microsoft Clarity’s cookies and, when you arrive from a partner’s link, our partner programme’s cookies (see Advertising measurement); if you visit from the United Kingdom, the European Union, Iceland, Liechtenstein, Norway or Switzerland, they are set only if you choose Accept. We count page views on our public pages with ${PAGE_VIEWS_BY}, which sets no cookie and stores nothing in your browser, and with it a few presses and plays from a fixed list (which sign-up button was pressed; whether a video was started, watched half way or to the end), never with anything you type.`,
    link: { href: COOKIES_PATH, before: 'Our', label: 'Cookies page', after: 'lists each one: who sets it, what it is for, how long it lasts, and whether we ask first.' },
  },
  {
    title: '9. Advertising measurement',
    id: 'advertising',
    // T-226 (Meta ads addendum): what the code sends (lib/meta-capi.ts, components/marketing/MetaPixel.tsx, the
    // sign-up event route and the Stripe webhook's Subscribe event). Meta is a recipient in its own right, not
    // our processor, so it is here and not in the providers' list of section 5 (which the Terms also print).
    body: `To see whether our ads work, we use the Meta Pixel and the Meta Conversions API on our own marketing pages and the sign-up page. Never in the dashboard, and never on the quote pages and forms our customers send to their customers. Meta receives: the pages of ours you visit, with your network address, the kind of browser and Meta’s own cookies; when you press a sign-up button or open the sign-up page, once a visit, an event saying you started signing up, with nothing about you; when you sign up, the sign-up event, with the email you sign up with only as a one-way hash, which cannot be turned back into the address; and when a business buys a plan, that event and its amount, with the billing email hashed in the same way. Meta receives this as a company in its own right, under its own privacy policy, not as a provider working for us: Meta Platforms Ireland Limited for people in the United Kingdom and the European Economic Area, and Meta Platforms, Inc. everywhere else. If you visit from the United Kingdom, the European Union, Iceland, Liechtenstein, Norway or Switzerland, we ask first: the Pixel is not loaded, and no Meta cookie is set, unless you choose Accept. "Accept" and "Reject" are offered side by side and your choice is kept for 180 days. For a business in those countries, its sign-up and its subscription are sent to Meta only if it accepted. Visitors from elsewhere are not asked. Our partner programme runs on Affonso. When you arrive from a partner’s link, Affonso’s script on our marketing pages and the sign-up page sets a cookie that remembers which partner sent you, for ${AFFILIATE_PROGRAM.cookieDays} days. If your business then signs up, the dashboard tells Affonso once, with your email, your business name and your account’s id, so the partner can be credited; when the business buys a plan, our Stripe checkout carries the same partner reference, and Affonso reads from our Stripe account what that business pays us, to work out the partner’s commission. It never receives anything of a business’s customers. To see where our pages are unclear, we also use Microsoft Clarity on our marketing pages and the sign-up page, never in the dashboard and never on the quote pages and forms our customers send to their customers: it records how a visit goes (taps, clicks, scrolling and how the page looked), with every form field hidden so that nothing you type is recorded, and Microsoft Corporation provides it under its own terms. The same choice applies to all of this: from the countries above, nothing is set or sent unless you choose Accept, and never when your browser sends Global Privacy Control.`,
    optOut: true,
  },
  {
    title: '10. Contact',
    // T-175: the address is written out (it is also where a deletion request goes; Meta's app settings link here)
    body: `Privacy questions or requests, including a request to delete your data: email ${SUPPORT_EMAIL}, or contact us through your dashboard. A business can also download a copy of its data and close its account itself, in Settings. A business that has connected its WhatsApp number can remove our access at any time with Disconnect on its WhatsApp page.`,
  },
]

export default function PrivacyPage() {
  return (
    <main className="min-h-screen bg-background">
      <SiteNav />
      <section className="mx-auto max-w-3xl px-6 py-16">
        <h1 className="font-display text-4xl font-extrabold tracking-tight text-text-primary">
          Privacy Policy
        </h1>
        <p className="mt-3 text-sm text-text-muted">Last updated: 8 December 2026</p>
        {/* T-177: who runs the product. The company number comes from NEXT_PUBLIC_COMPANY_NUMBER. */}
        <p className="mt-3 leading-relaxed text-text-secondary" data-testid="operator">
          {operatorStatement(process.env.NEXT_PUBLIC_COMPANY_NUMBER)}{' '}
          {/* T-226: the registered office, next to the company number (the footer's line stays as it is) */}
          <span data-testid="registered-office">{registeredOfficeLine()}</span>
        </p>
        <div className="tape-rule mt-8" />
        <div className="mt-10 space-y-8">
          {SECTIONS.map((section) => (
            <section key={section.title} id={section.id}>
              <h2 className="font-display text-lg font-bold text-text-primary">{section.title}</h2>
              <p className="mt-2 leading-relaxed text-text-secondary">{section.body}</p>
              {section.link ? (
                <p className="mt-3 leading-relaxed text-text-secondary">
                  {section.link.before}{' '}
                  <Link href={section.link.href} className={LINK} data-testid="privacy-cookies-link">
                    {section.link.label}
                  </Link>{' '}
                  {section.link.after}
                </p>
              ) : null}
              {section.optOut ? (
                <div className="mt-4" data-testid="ad-opt-out">
                  <h3 className="font-semibold text-text-primary">How to opt out of ad tracking</h3>
                  <ul className="mt-2 list-disc space-y-2 pl-5 leading-relaxed text-text-secondary">
                    {AD_OPT_OUTS.map((way) => (
                      <li key={way.key} data-testid={`opt-out-${way.key}`}>
                        <span className="font-semibold text-text-primary">{way.label}.</span> {way.text}
                        {way.links
                          ? way.links.map((link) => (
                              <span key={link.href}>
                                {' '}
                                <a href={link.href} className={LINK} target="_blank" rel="noopener noreferrer">
                                  {link.label}
                                </a>
                              </span>
                            ))
                          : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </section>
          ))}
        </div>
      </section>
      <SiteFooter />
    </main>
  )
}
