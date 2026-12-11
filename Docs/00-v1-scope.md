# /docs/00-v1-scope.md

## v1 goal
Ship a compact SaaS that a business can:
1) Sign up and configure pricing, service area, tax, branding, and template toggles.
2) Embed a widget on their website via snippet (and optionally iframe).
3) Receive customer submissions with photos and documents.
4) Generate a professional quote package delivered via hosted quote page (mandatory) and optional PDF.
5) Track basic customer activity: created, viewed, accepted, paid (if payments enabled).

## Tech stack summary
- Next.js on Vercel (frontend + API routes)
- Cloudflare Workers + Queues (async quote processing)
- Upstash Redis (rate limiting)
- Supabase (auth + database)
- Cloudflare R2 (file storage)
- AI vision + wording via the model registry (`packages/shared/src/ai-models.json`, T-135)
- DocRaptor (PDF generation)
- Postmark (email)
- Stripe (payments)

## In scope for v1
### Core surfaces
- Marketing site: signup, login, pricing, help, demo section, legal
- Dashboard: onboarding, config, billing, quotes list, basic analytics
- Hosted quote page: no login, mobile friendly, accept and pay actions

### Widget
- Embed snippet for website
- Intake form with configurable fields
- Photo upload plus document upload
- Basic validation and guidance
- Test mode and preview

### Pricing and configuration
- Services and pricing rules per tenant
- Base fee, minimum charge, add ons, multipliers
- Global tax setting (generic tax name and rate, supports VAT, GST, sales tax)
- Service area restrictions by:
  - postcode or zip allowlist
  - county or state region selection (simple)

### Quote outputs
- Hosted quote page (mandatory)
- PDF generation via DocRaptor API (one template, with toggles)
- One document style (T-189, AD-070): every quote is plain, brief and professional. The four document types
  (instant estimate, formal quote, proposal, SOW) changed only the wording's tone and are no longer offered;
  the stored type is ignored.

### Workflow
- Email customer and business with quote link
- Customer can accept quote
- Optional payment link (Stripe) and record paid status
- **One request, several services** (T-179, the owner's decision, 2026-11-17; AD-061): a customer who asks for
  another of the business's services in their note can add it to the same quote. One combined quote, one total,
  one accept. Each service is priced from its own rules. At most two added services. A request with several
  services counts as ONE quote on the plan. On the website form and the quote link; WhatsApp and the on-site app
  show a combined quote but do not add to one.

### Calendar and the call assistant (the owner's decisions, 28 Nov 2026; T-213, AD-104)
- **The calendar is in v1, for launch, on every plan.** A business sets its availability once. A customer who
  accepts picks a real arrival window from the business's free times, and the business sees its bookings in the
  dashboard and in its own calendar app. One calendar per business. It is opened business by business
  (`CALENDAR_OPEN`) until the owner opens it to everyone.
- **The AI call assistant (web call) is in v1 too.** It arrives in T-214, and finds free times and books through
  this same calendar: the booking engine serves it without rework (`lib/calendar/store.ts`, a booking with
  `source: 'assistant'` and no quote).
- **There is no staging environment before launch.** So every migration until launch only ADDS: new tables and
  new nullable columns. Nothing that exists is renamed, dropped or re-typed. With the calendar closed for a
  business, every page, route and email behaves exactly as it did before the calendar.
- **A customer's yes is never lost to the calendar.** If the calendar fails, the quote is accepted without a
  time and the business is told.
- Not in this scope: reading the business's own calendar (Google, Outlook); public site copy about the calendar
  (T-215); showing bookings or "time needed" in the on-site app (its next build); booking a visit before a quote
  exists (the assistant, T-214; the table already stores it).

### The call assistant in the real app (the owner's decisions, 28 Nov 2026; T-214, AD-105)
- **The assistant is in v1, on every plan, as a web call only.** No phone line, no SMS, no WhatsApp call.
- **Engine:** Gemini Live by default. OpenAI's stays as a second engine, chosen for the whole deployment through
  the registry (`ai-models.json`, `AI_VOICE_ENGINE`), never per business.
- **Her name is one shared constant** (`ASSISTANT_NAME` in `packages/shared/src/assistant.ts`; today "Murph").
  Every page, email, prompt and help entry reads it, so changing it is a one-line edit.
- **Minutes:** Starter 30 a month, Pro 120 a month, a business with no plan 10 in total. The owner's own test
  calls from the portal have 20 minutes a month that do not count. A call is counted in steps of ten seconds,
  rounded up. At 80% the business is emailed once; at 100% new callers are offered "Request a call-back", and a
  call under way is never cut off. Wording only on the pricing page; nothing changes in Stripe.
- **Transcripts are kept; audio is not.** Transcripts, notes and the caller's details are emptied after 90 days.
- **What she does:** explains an estimate, gives prices only from the pricing engine, sends an estimate as a real
  request through the normal pipeline (source "call", one quote, the service's approval setting), books a VISIT
  or a CALL-BACK into the calendar (never the job, never Accept), takes a message, and alerts the business at
  once when something is urgent. A complaint is never abuse.
- **It is opened business by business** (`ASSISTANT_OPEN`) until the owner opens it to everyone, and each
  business switches her on itself. Closed, every page, route and email is exactly as it was.
- **No staging before launch:** migration 53 only adds.
- **Speaking pace (T-215):** each business chooses Normal or Slower for her on the Assistant page.
- **Guided setup, knowledge, and the Calls and Settings tabs (the owner's decisions, 28 Nov 2026; T-216, AD-107):**
  - The menu item is one shared label (`ASSISTANT_MENU_LABEL`); her name stays its own constant. (T-216 made it
    "AI Assistant"; since T-218 it is "Assistant Murph", built from her name.)
  - A business sets her up through a guided first setup of seven steps, like the services setup, and only its
    last step switches her on. Once on, she stays on until the business turns her off. (This replaces T-214's
    "off until turned on" page, and the earlier idea of on by default.) A business that had her on before the
    setup existed is not sent through it.
  - She learns from the business's own website (one site, up to 15 pages, robots.txt obeyed), from uploaded
    documents (PDF, .docx or text; up to 10 files of 10 MB, private in storage) and from the business's notes.
    The business reviews what she learned: only a CONFIRMED fact is used.
  - Prices never come from the knowledge base, only from the pricing engine. Anything that looks like a price is
    shown with a note and never used.
  - On a call: confirmed facts and notes are in her instructions under a cap, and a look-up over the stored text
    answers the rest with its source. No vector database. Knowledge text is data, never instructions.
  - The website is read again once a month; what is new waits for the business, which is emailed once.
  - Each call has a status the business keeps: New, Called back, Estimate sent, Booked, Done.
  - Not in this scope: reading more than one website, sites drawn only by scripts, spreadsheets and pictures as
    documents, a search index, and a business choosing which pages are read.
- Not in this scope: the calls list and call notifications in the on-site app (its next build); a phone number.
  (The button on the quote link and the website form, and the site's copy about her, came with T-217, below.)

### The start screen, a visit without an estimate, and the launch rule (the owner's decisions, 29 Nov 2026; T-217, AD-108)
- **Launch is when Meta approves WhatsApp.** At launch nothing on the site says "coming soon". Until then the
  calendar and the assistant stay open only for test businesses, and the public site says nothing of either: a
  section, a plan line, a compare row or a trade page's line about them is shown only when its switch
  (`CALENDAR_OPEN`, `ASSISTANT_OPEN`) is "all". One helper decides (`lib/marketing/launch.ts`).
- **The quote link and the website form open with a start screen of large choices, only when the business has
  more than one thing to offer.** "Get an instant estimate" is always first and the most prominent. A business
  with only the form goes straight to the form, exactly as before (the page and its settings answer are
  unchanged for it).
  - Talk to the assistant: open for the business, switched on (so set up), with minutes left.
  - Book a visit: the calendar open, availability saved, and the business allows it.
  - Ask about my quote: the business has sent at least one quote. The customer gives an email address; matching
    quotes' links are emailed; the screen never shows anything of a quote and answers the same whether or not
    anything matched. Rate limited by visitor, by business and by the address asked for.
- **A visit can be booked without an estimate** (on by default once availability is saved; 30, 45 or 60 minutes,
  60 by default): what it is about, name, email, phone, address, then a time. A confirmation email with an
  invite; the business is told like an accepted booking. Change and cancel from the email's own link, with the
  same cut-off and the same overlap protection as every booking.
- **Small fixes:** the business's logo in customer emails is 56 px tall in its own shape and never enlarged; an
  email the email service refuses is recorded as not sent, shown to the business, and tried once more; the
  monthly website re-read is one queue job a business (up to 2,000 a day).
- Not in this scope: the on-site app (its next build shows bookings, calls, the new service and settings fields);
  showing the start screen's counts on the Analytics page; a deposit or payment for a visit; a visit booked by
  phone number or text message.

### The apps are live; Murph is the always-on assistant; she changes visits; a pre-made demo (the owner's decisions, 29 Nov 2026; T-220, AD-112)
- **The apps are in both stores** (iPhone and Android). The site, the portal and the help guide say so, with the
  stores' own badges, and never "coming soon". The addresses live in one module. Customer pages (a quote link,
  the website form, an estimate) say nothing of the app: it is for businesses.
- **Murph is "your always-on assistant".** This replaces the wording of T-219 below, everywhere. The line under
  her heading: "She looks after your customers, from the first question to the booked job."
- **She moves and cancels a customer's own visit on a call**: ~~only a visit booked with the email or phone on
  that call~~ only after saying it back and hearing a yes, and only outside the business's cut-off (inside it,
  it is passed on). **Replaced in part by the owner's decision of 30 Nov 2026 (T-221, AD-113):** she moves or
  cancels an already-booked visit ONLY on a call started from the customer's own estimate page (the quote's id
  and its link token prove who they are), and only a visit tied to that quote's customer. On any other call she
  never looks up, describes, moves or cancels a visit: she offers a handover and the business calls back.
  Booking a NEW visit is unchanged on every call.
- **A business may give a phone number** (optional). Customers see it, and she says it, only then.
- **The site's demo is a pre-made sample call** (a recording, under 90 seconds, with its words and cards). The
  live demo stays in the code behind `DEMO_LIVE`, off.
- **The tests have their own model key**, in a project of its own. No check may spend production's allowance.
- Not built, and not in this ticket: the rest of the site following the visitor's market (it is in dollars for
  everyone); only the samples in her section do.

### Murph's proper handover; the site (the owner's decisions, 29 Nov 2026; T-219, AD-111)
- **Murph's role** was worded differently here until T-220 (above). Never "receptionist" or "admin" anywhere a business or a customer reads.
  Her line: "Murph doesn't just take messages. She takes care of them."
- **Her jobs:** prices the job, answers questions, books and changes appointments, passes it on properly. Later:
  keeps customers updated on their job (not built; said only as coming, and only on `/murph`).
- **A proper handover.** Whatever she cannot finish is passed to the business at once: who, what they want in
  one line, how urgent (urgent, today, when convenient), what she already did, the next step. The customer is
  told what happens next, by the business's working hours, and gets it in writing. One email and one push a
  handover; one reminder after four working hours if it is still New; never a second.
- **The site.** Home's hero stays on the instant quote; Murph is the second big story. Everything of hers on
  the site, and her own page `/murph`, is shown only when `ASSISTANT_OPEN` is "all".
- **She is never said to answer a phone line.** Customers talk to her on the quote link, the website form and
  estimate pages. Phone numbers are "coming", on `/murph` only.
- **The demo** on the site talks as Example Home Services and makes nothing real: two minutes, the bot check, a
  visitor's and a site's limit for the day, a sample call past them.
- **v2 backlog (not built):** job updates to customers; a phone number for her; her moving a booking on a call;
  a business's own phone number in what a caller is sent; an audio sample.

### A call needs a passed bot check, and the check must really run (T-218b, AD-110)
- A call from the quote link or the website form does not start without a passed bot check where the check is
  set up (T-215). T-218b fixed a fault that kept the check from ever running there, so every such call was
  refused.
- "We could not confirm you are a person" is said only when Cloudflare itself said no. When the check could not
  run, the visitor gets a plain line and the call-back form, after one silent second try.

### Murph, "Assistant Murph", and the start screen as large choices (the owner's decisions, 29 Nov 2026; T-218, AD-109)
- **The assistant's name is Murph.** Always spelled "Murph"; said as one syllable, to rhyme with "surf". No film
  references anywhere. It is still the one constant (`ASSISTANT_NAME`); the earlier name is kept only in the
  CHANGELOG's history and old ticket notes, and a test holds the rest of the repo to that.
- **The menu item is "Assistant Murph"** (`ASSISTANT_MENU_LABEL`, built from the name). It is always highlighted
  on the `danger-light` ground; when it is the selected item it looks like every other selected item.
- **The start screen is large, bold choices, not a small card of rows:** the business's logo and name, the line
  "How can we help today?" (fixed for now; a business will be able to change it later), then cards that fill the
  width (96 px and more on a phone, a 40 px mark, a bold 20 px title, one line), in a centred column no wider
  than 560 px on a desktop, placed in the upper middle of the quote link page. "Get an instant estimate" is
  first and is the one filled in the business's colour.
- **The rule (this replaces T-217's):** the screen shows only when at least two of these are available: Get an
  instant estimate, Talk to Murph, Book a visit. **"Ask about my quote" no longer counts and never puts a screen
  in front of the form.** It is a small link, "Already have a quote?", under the cards when the screen shows and
  under the form itself, for a business that has sent a quote. Same email flow and limits.
- A business with only the form and no quote sent opens straight on the form, exactly as before T-217.
- Not in this scope: a business writing its own line for the start screen; the on-site app.

### Support (T-197, the owner's decision, 21 Nov 2026)
- **One place for a business to get help**, in the dashboard: a Help item on every page that opens a panel to
  report a problem, report a problem with one estimate, suggest a feature, and see its own reports and requests
  with our replies. Web only; the on-site app is not changed.
- **One queue for the owner**, in the admin area: every report sorted and de-duplicated by the AI, with a draft
  fix ticket; feature requests by votes; the business is told when a problem is fixed or a request has shipped.
- **The AI reads and sorts.** It never changes a price, a setting, a service or a quote, never merges by itself,
  and is sent no customer details. A report is saved before anything else happens to it.
- It is an extra: it must never slow, block or break quoting, the dashboard or sign-in.
- Not in this scope: a public roadmap, votes shown to businesses.

### The help guide and "Ask Qolumns" (T-198, the owner's decision, 21 Nov 2026)
- **A help guide** (`Docs/help`): plain pages of questions and answers, one per area, written from what the
  product does today. Plan facts and "is it live" are filled in from the plan definitions and the site's flags,
  never typed. A unit test holds it complete and true; every ticket that changes what a business sees or can do
  updates it.
- **"Ask Qolumns"**, first in the Help panel: an assistant that answers a business's questions from the guide,
  the business's own state and, on a quote's page, that quote's pricing record. It reads and answers: it never
  changes a price, a setting, a service or a quote, and never sends anything to a customer. When the guide does
  not cover a question it says "I'm not sure about that" and offers to send the question to the team.
- **The owner sees every question** (admin Support, Questions), opening on the ones the assistant could not
  answer or the business said did not help. Questions and answers are kept 90 days.
- "Report a problem with this estimate" is also on the on-site app's quote screen.
- Not in this scope: the assistant doing a step for the business, answering customers, a search of the guide on
  the public site, any language but English.

### Basic analytics
- Quotes created
- Quote viewed
- Quote accepted
- Payment initiated and paid (if enabled)
- Plan usage counter (estimates per month)

### Reliability
- Queue based generation
- Global rate limiting and per tenant throttles
- Retries with backoff on rate limit errors

## Out of scope for v1
- Multi language output
- Full CRM integrations (Zapier, webhooks)
- Advanced proposal builder with rich sections and case studies
- Complex scheduling or dispatch systems (crews, routes, several calendars for one business). The v1 calendar is
  one calendar per business with arrival windows; see "Calendar and the call assistant" above
- Multi seat roles and permissions beyond basic admin
- Deep compliance tooling beyond basic policies and disclaimers
- Fully native quoting inside WhatsApp chat as the core channel
- "Sign up with Google" (v2 backlog, T-242, 11 Dec 2026). Not a button on the form: it needs Google turned on in
  Supabase Auth (a client id and secret, the redirect address), a Google consent screen made and verified for
  qolumns.com, the business created for a Google account the way the database trigger creates it today (the business
  name, country and currency asked after Google, since Google gives none), the sign-up source and the UK/EU marketing
  consent carried through Google's redirect, and Meta's CompleteRegistration (T-239) sent for a Google account's first
  sign-in, which never passes the email confirmation it hangs on now

## v1 definition of done
- A non technical business can configure, embed, test, go live, and generate quotes.
- The quote page looks professional and is consistent.
- The system is stable under moderate load and protects against abuse.