import type { Metadata } from 'next'
import { SiteNav } from '@/components/marketing/SiteNav'
import { SiteFooter } from '@/components/marketing/SiteFooter'
import { ACCOUNT_DATA, ASK_KEEP_DAYS, ASSISTANT, ASSISTANT_NAME, PRODUCT_NAME, SUPPORT_EMAIL, operatorStatement } from '@qolumns/shared'
import { subProcessorSentence } from '@/lib/legal/sub-processors'
import { pageMetadata } from '@/lib/marketing/site-pages'
import { PAGE_VIEWS_BY } from '@/lib/page-views'

// T-223: the title, description, canonical address and social tags come from the one list of pages
export const metadata: Metadata = pageMetadata('/privacy')

const SECTIONS = [
  {
    title: '1. Who this covers',
    body: `This policy covers two groups: businesses with a ${PRODUCT_NAME} account, and their customers who submit enquiries through a widget, quote page or WhatsApp. The business you request a quote from is the controller of your enquiry; we process it on their behalf to produce and deliver the quote.`,
  },
  {
    title: '2. What we collect',
    // T-198: what is sent to Help and to the help assistant, and how long the assistant's questions are kept
    body: `For enquiries: contact details you provide (name, email, phone), job details, photos and documents you upload, and messages you send. For account holders: your login email, business configuration and billing details (payment cards are handled by Stripe and never touch our servers). When a business signs up we also keep how it found us: the site it came from, any campaign tags on the link it followed, and the first page of ours it opened. The sign-up page also asks “How did you hear about us?”. Answering is optional; if you do, we keep which of the six answers you picked. On our public pages we count page views, without cookies (see Cookies). We also collect basic technical logs (IP address, timestamps) for security and rate limiting. Messages you send to Help and to the help assistant are kept to answer you and to improve support; questions to the assistant and its answers are deleted after ${ASK_KEEP_DAYS} days.`,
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
    body: `Enquiry and quote data is kept while the business account remains active, so quotes stay accessible to both sides. Businesses can request deletion of individual enquiries. A business can download a copy of its data, and close its account, in its Settings. A closed account is deleted ${ACCOUNT_DATA.closeUndoDays} days after it is closed, with its enquiries, quotes, photos, documents, messages and sign-in; until then the business can sign in, download its data or keep the account. After the deletion we keep a record that it was done (the account’s reference number and the dates), our own log of anything our staff did on the account, and any web address of its own the business had with us, so that the address is not given to someone else at once. None of these holds a customer’s details.`,
  },
  {
    title: '7. Your rights',
    body: 'You can request access to, correction of, or deletion of your personal data. If you submitted an enquiry, the quickest route is to contact the business you were dealing with; you can also contact us directly and we will pass the request on or act where we are able to.',
  },
  {
    title: '8. Cookies',
    // T-223: page views on the public pages, counted without a cookie; the counter is named in lib/page-views.ts
    body: `On our own marketing pages (not the dashboard, and never on the quote pages and widgets our customers send to their customers) we may use the Meta Pixel and Meta Conversions API to measure our advertising; this sets Meta cookies, and the email you sign up with is sent to Meta only as a one-way hash. If your browser sends a Global Privacy Control signal, the Pixel is not loaded. To know how a new business found us, your browser tab remembers the site you came from, any campaign tags on the link and the first page you opened, until you close the tab. This is not a cookie, holds nothing that identifies you, and reaches us only if you sign up. We count visits to our public pages (the marketing pages and the sign-up page) with ${PAGE_VIEWS_BY}. It sets no cookie and stores nothing in your browser. For each page view it records the address of the page (with any campaign tags, and nothing else from the link), the page you came from, the kind of browser and device, and roughly where in the world the request came from. Visitors are told apart only by an anonymous code worked out from the request, which is discarded after a day; nothing follows you from site to site, and we send no other events. Page views are never counted in the dashboard, or on the quote pages and widgets our customers send to their customers. The dashboard uses strictly necessary cookies for login sessions. Anti-bot verification on quote submission may set a cookie from Cloudflare Turnstile solely to distinguish humans from bots.`,
  },
  {
    title: '9. Contact',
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
        <p className="mt-3 text-sm text-text-muted">Last updated: 2 December 2026</p>
        {/* T-177: who runs the product. The company number comes from NEXT_PUBLIC_COMPANY_NUMBER. */}
        <p className="mt-3 leading-relaxed text-text-secondary" data-testid="operator">
          {operatorStatement(process.env.NEXT_PUBLIC_COMPANY_NUMBER)}
        </p>
        <div className="tape-rule mt-8" />
        <div className="mt-10 space-y-8">
          {SECTIONS.map((section) => (
            <section key={section.title}>
              <h2 className="font-display text-lg font-bold text-text-primary">{section.title}</h2>
              <p className="mt-2 leading-relaxed text-text-secondary">{section.body}</p>
            </section>
          ))}
        </div>
      </section>
      <SiteFooter />
    </main>
  )
}
