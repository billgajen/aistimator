/**
 * T-189: the outside companies that handle data for us, in one list.
 *
 * The Terms' data-processing section and the Privacy Policy's "Where data
 * lives" are both written from this, so the two cannot drift apart. Each
 * entry names the setting that proves the service is really used (a name in
 * `apps/web/.env.example`; a unit test holds the two together, in both
 * directions: a service with keys in that file is listed here, or is named in
 * NOT_SUB_PROCESSORS with the reason).
 *
 * Adding a provider to the product means adding it here in the same change.
 *
 * T-225 (E2): the review of 30 Nov 2026 found three companies the code sends data to that were
 * not here: Anthropic (the worker's second AI provider, T-203), OpenAI (the second voice engine,
 * T-211) and Expo (notifications to the app, T-196). They are added, with Sentry (error reports,
 * new in T-225). A provider's setting can now live in the worker (`in: 'worker'`, a name in
 * `apps/worker/wrangler.toml`), and the test reads that file too. The order is: always in use
 * first, then the ones used only in some cases, with Meta last (a test holds the sentence's end).
 */
export interface SubProcessor {
  name: string
  /** What it does for us, in plain words, as the pages print it */
  does: string
  /** A setting that belongs to this provider: a name in apps/web/.env.example, or in the worker's file */
  setting: string
  /** Where that setting is named. Left out: apps/web/.env.example. 'worker': apps/worker/wrangler.toml */
  in?: 'worker'
  /** Set when it handles data only for some businesses: the words that say which */
  onlyFor?: string
}

export const SUB_PROCESSORS: readonly SubProcessor[] = [
  { name: 'Supabase', does: 'the database and sign-in, held in the EU', setting: 'SUPABASE_SERVICE_ROLE_KEY' },
  { name: 'Cloudflare', does: 'storage of photos, documents and PDFs, the processing of each request, and the check that tells people from bots', setting: 'R2_BUCKET_NAME' },
  { name: 'Vercel', does: 'hosting of the website, the dashboard and the quote pages', setting: 'NEXT_PUBLIC_APP_URL' },
  { name: 'Google', does: 'the AI models that read a request’s photos and words and, on a call with the AI assistant, hear and answer the caller', setting: 'GEMINI_API_KEY' },
  { name: 'Anthropic', does: 'a second AI model that reads a request’s photos and words when the first is too busy to answer', setting: 'ANTHROPIC_API_KEY', in: 'worker' },
  { name: 'Postmark', does: 'sending email', setting: 'POSTMARK_API_TOKEN' },
  { name: 'DocRaptor', does: 'making the PDF of a quote', setting: 'DOCRAPTOR_API_KEY' },
  { name: 'Upstash', does: 'counting requests by network address for a few minutes, to stop abuse', setting: 'UPSTASH_REDIS_REST_URL' },
  { name: 'Stripe', does: 'payment for your own subscription, never your customers’ details', setting: 'STRIPE_SECRET_KEY' },
  { name: 'Sentry', does: 'technical reports of faults in our own software, with no photo or message in them and with email addresses and phone numbers removed', setting: 'SENTRY_DSN' },
  { name: 'OpenAI', does: 'hearing and answering the caller', setting: 'OPENAI_API_KEY', onlyFor: 'on a call with the AI assistant, if we move its voice to this provider' },
  // T-229: phone calls to the AI assistant's own number travel through Twilio (the caller's voice and number)
  // T-231: also a UK business's registration for its number (UK phone rules): the details the rules ask for, and identity documents only if asked
  { name: 'Twilio', does: 'phone calls to the AI assistant: the phone number, and the caller’s voice and number while the call lasts, with no recording kept; for a UK business, also what UK phone rules ask for to register it for the number: business name, company number, website, address, and an authorised person’s name, mobile and work email, and a sole trader’s photo ID and proof of address only if they are asked for', setting: 'TWILIO_ACCOUNT_SID', onlyFor: 'for a business in the United States, Canada or the UK that takes a phone number for its AI assistant' },
  // T-231: the UK's official register of companies, searched by name when a UK business sets up its phone line
  { name: 'Companies House', does: 'the company name typed, to find the company’s number and registered address on the official register', setting: 'COMPANIES_HOUSE_API_KEY', onlyFor: 'for a UK business that looks up its company when it sets up a phone line' },
  { name: 'Expo', does: 'notifications to that phone, which can name a customer and an accepted price, delivered by Apple’s or Google’s notification service', setting: 'EXPO_ACCESS_TOKEN', onlyFor: 'for a business that turns on notifications in the mobile app' },
  // T-226: the free postcode lookup for the service-area distance. Keyless; POSTCODE_LOOKUP=off switches both off
  { name: 'postcodes.io', does: 'a postcode, and nothing else, to work out distance for the service area', setting: 'POSTCODE_LOOKUP', onlyFor: 'for a UK business that sets a distance for its service area' },
  { name: 'Zippopotam.us', does: 'a postcode, and nothing else, to work out distance for the service area', setting: 'POSTCODE_LOOKUP', onlyFor: 'for a business outside the UK that sets a distance for its service area' },
  { name: 'Meta', does: 'WhatsApp messages to and from that number', setting: 'WHATSAPP_APP_SECRET', onlyFor: 'for a business that connects its WhatsApp number' },
]

/**
 * Settings in .env.example that belong to an outside service which is NOT a
 * sub-processor of customers' data, with why. (The prefix of the setting.)
 */
export const NOT_SUB_PROCESSORS: Readonly<Record<string, string>> = {
  // T-226 (Meta ads addendum): Meta receives this as a company in its own right, not as our processor
  META_PIXEL: 'Measures our own advertising on our marketing pages. Meta receives it as a company in its own right, not as our processor, and it never sees a business’s customers (Privacy Policy, Advertising measurement).',
  META_CAPI: 'The same: our own advertising only.',
  // T-233: the partner programme: a business's own sign-up, never its customers
  AFFONSO: 'Our partner programme (Affonso): counts visits from a partner’s link and credits the partner when the business that came from it signs up and pays us. It gets that business’s email, name and account id, never anything of a business’s customers (Privacy Policy, Advertising measurement).',
  // T-236: session recordings of our own marketing pages
  CLARITY: 'Microsoft Clarity records how visitors use our own marketing pages and sign-up page, with every form field hidden. It never sees the dashboard or a business’s customers (Privacy Policy, Advertising measurement).',
  INDEXNOW: 'Tells search engines which of our own public pages changed: a page’s address and our key, nothing about anyone.',
  OPS_ALERT: 'The owner’s own alert address and chat webhook: an alert carries ids, counts and an error’s name, never a customer’s details.',
  // T-228 (placed by T-238): a business's own Google Calendar
  GOOGLE_OAUTH: 'A business’s own Google Calendar, which the business chooses to connect (T-228): its busy times are read and its bookings written there at the business’s request, in the business’s own Google account.',
}

/**
 * T-225 (E2): every outside host the code names, by the family it belongs to. `provider` is a name
 * in SUB_PROCESSORS; `not` is the reason the host is not one (a link a person follows, a service
 * that gets nothing of a customer's). A unit test greps the code (web app, worker, shared) for
 * hosts and fails on one that is not placed here, so a new provider cannot arrive unlisted.
 */
export const OUTBOUND_HOSTS: Readonly<Record<string, { provider: string } | { not: string }>> = {
  'supabase.co': { provider: 'Supabase' },
  'r2.cloudflarestorage.com': { provider: 'Cloudflare' },
  'challenges.cloudflare.com': { provider: 'Cloudflare' },
  'generativelanguage.googleapis.com': { provider: 'Google' },
  'api.anthropic.com': { provider: 'Anthropic' },
  'api.openai.com': { provider: 'OpenAI' },
  'api.postmarkapp.com': { provider: 'Postmark' },
  'postmarkapp.com': { not: 'A link to Postmark’s documentation in a comment.' },
  'docraptor.com': { provider: 'DocRaptor' },
  'postcodes.io': { provider: 'postcodes.io' },
  'zippopotam.us': { provider: 'Zippopotam.us' },
  'upstash.io': { provider: 'Upstash' },
  'stripe.com': { provider: 'Stripe' },
  'exp.host': { provider: 'Expo' },
  'sentry.io': { provider: 'Sentry' },
  'graph.facebook.com': { provider: 'Meta' },
  'connect.facebook.net': { provider: 'Meta' },
  'facebook.com': { not: 'Links a person follows to Meta’s own pages: a business connecting WhatsApp, and Meta’s ad settings, which the Privacy Policy and the Cookies page point to (T-226).' },
  'wa.me': { not: 'A link a person taps to open WhatsApp; we send nothing to it.' },
  // T-236: Microsoft Clarity's tag and recorder, on our marketing pages and sign-up page only
  'clarity.ms': { not: 'Session recordings of our own marketing pages and sign-up page (T-236), every form field hidden; never the dashboard or a business’s customers.' },
  'affonso.io': { not: 'Our partner programme (T-233): its script on our marketing pages and sign-up page, and the one sign-up event from the dashboard; never a business’s customers.' },
  'api.twilio.com': { provider: 'Twilio' },
  'twilio.com': { provider: 'Twilio' },
  'company-information.service.gov.uk': { provider: 'Companies House' },
  'api.indexnow.org': { not: 'Our own public pages’ addresses, for search engines.' },
  // T-228 (placed by T-238): the business's own Google Calendar, connected by the business (NOT_SUB_PROCESSORS.GOOGLE_OAUTH)
  'accounts.google.com': { not: 'Where a business signs in to Google to connect its own calendar (T-228).' },
  'oauth2.googleapis.com': { not: 'Google’s sign-in for a business’s own calendar, connected by the business (T-228).' },
  'www.googleapis.com': { not: 'A business’s own Google Calendar, connected by the business: its busy times read, its bookings written (T-228).' },
  'apple.com': { not: 'A link to the app’s page in the App Store.' },
  'google.com': { not: 'A link to the app’s page in the Play store. (The AI models are on another address of Google’s, placed above.)' },
  'achrnews.com': { not: 'A source cited on a marketing page.' },
  'usemantel.com': { not: 'A source cited on a marketing page.' },
  'roofingcontractor.com': { not: 'A source cited on a marketing page.' },
  'alexhvac.com': { not: 'A source cited on a marketing page.' },
}

/** The provider an outside host belongs to (the longest family that fits), or undefined for a host not placed above */
export function outboundHostFamily(host: string): string | undefined {
  const name = host.toLowerCase()
  return Object.keys(OUTBOUND_HOSTS)
    .filter((family) => name === family || name.endsWith(`.${family}`))
    .sort((a, b) => b.length - a.length)[0]
}


/** One provider as a line of a list: "Postmark: sending email" */
export function subProcessorLine(p: SubProcessor): string {
  return p.onlyFor ? `${p.name}, ${p.onlyFor}: ${p.does}` : `${p.name}: ${p.does}`
}

/** The providers as one sentence, for the Privacy Policy */
export function subProcessorSentence(): string {
  const parts = SUB_PROCESSORS.map((p) => (p.onlyFor ? `${p.onlyFor}, ${p.name} (${p.does})` : `${p.name} (${p.does})`))
  return `${parts.slice(0, -1).join('; ')}; and, ${parts[parts.length - 1]}.`
}
