# /docs/02-api-contracts.md

## Conventions
- Base prefix: `/api`
- Hosting: All API routes run on Vercel (Next.js API routes), except the queue consumer which runs on Cloudflare Workers
- JSON only. `Content-Type: application/json`
- Auth (dashboard APIs): Supabase session cookie, or `Authorization: Bearer <supabase access token>` (T-137: the business app). A bearer is accepted only when its JWT role is `authenticated`; service-role/anon keys are ignored. Row-level security applies either way.
- Public widget APIs: `tenantKey` (public) + server-side domain allowlist checks
- Standard error envelope (example):
```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Invalid input", "details": [] } }

- HTTP status usage:
  - 400 validation
  - 401 unauth
  - 403 forbidden
  - 404 not found
  - 409 conflict (idempotency)
  - 429 rate limited
  - 500 server error

## Rate limits and the human check (T-173)
- Every public route counts the call before it reads or writes anything. The limits are in
  `apps/web/src/lib/rate-limit-config.ts` (per address, and per business, quote or email address; some scopes
  also by hour and by day). Over a limit: **429** with
  `{ "error": { "code": "RATE_LIMITED", "message": "Too many tries in a short time. Please wait a minute and try again.", "retryAfterSeconds": 42 } }`
  and a `Retry-After` header. With Upstash not configured, slow (500 ms) or failing, the call goes ahead.
  `RATE_LIMITS_OFF=true` turns every limit off.
- `POST /api/public/quotes`, `POST /api/public/leads` and `POST /api/auth/signup` take `turnstileToken`. With both
  Turnstile keys set, a token Cloudflare clearly rejects (not real, used or expired) is **403**
  `VERIFICATION_FAILED`. **A request with no token goes ahead** (T-178, AD-060), as does one whose token
  Cloudflare could not judge within 500 ms. With either key unset, or `TURNSTILE_OFF=true`, the field is ignored.
  They also take the hidden field `website`, which must be empty.
- The quote actions (`accept`, `decline`, `feedback`, `clarify`) are limited by address first, then, once the
  quote's link token has been checked, per quote and per business.
- `POST /api/public/uploads/init`: `sizeBytes` must be a whole number. The `uploadUrl` (and `smallUploadUrl`) is
  signed for exactly that size and the declared `contentType`; a PUT of anything else is refused by storage
  (403). (T-224's `visionUploadUrl` was removed in T-225.)

## Requests are never refused for what the customer wrote (T-178)
- `POST /api/public/quotes` **no longer returns `SERVICE_MISMATCH`** (400, with `suggestedService`). That code
  is gone; a client that still handles it simply never sees it.
- A request that carries any answered question, a `quantity` or any `assetIds` for the chosen service is
  accepted on that service whatever its `_project_description` says. The service matcher is not asked.
- A request whose only content is its description is judged by the matcher, which is given every active
  service's name, description, includes and excludes:
  - another of the business's services clearly fits → **200**, `status: "queued"`, the request is made on the
    chosen service. The suggestion is stored on the request and the priced quote is held for the business
    (`pending_review`, hidden from the customer) with the reason;
  - nothing the business offers fits → a general inquiry (**200**, `isGeneralInquiry: true`), or **400**
    `SERVICE_NOT_AVAILABLE` when the business switched general inquiries off. Both as before;
  - unsure, slow or failing → accepted as usual.
- When the request is saved but cannot be handed to the pricing worker: **200** with `status: "failed"`, the
  customer's link, and `warning`. The quote is marked failed and the business is emailed.
- `GET /api/public/quotes/{id}`: `customer.hasEmail` (boolean; never the address). On `status: "failed"` the page
  says the business has the request and will be in touch.
- `GET /api/quotes/{id}` (dashboard) adds `request` (`description`, `answers[] { label, value }`, `postcode`,
  `address`, `quantity`) and `serviceSuggestion` (`serviceId`, `serviceName`, `reason`, or `null`).
- `POST /api/admin/quotes/{id}/retry`: a signed-in platform admin, **or** the header `X-Retry-Code` holding the
  one-time code `scripts/retry-failed-quote.sh` wrote onto that quote (one quote, one use, ten minutes).
  Otherwise **403**. Only for `failed`, `queued` or `generating` quotes. **502** `QUEUE_FAILED` if the worker
  cannot be reached (the quote goes back to `failed`).
- `GET /quote/{slug}` (the quote link page) over its limit answers **429** with `Retry-After` and a plain HTML
  line. It used to answer 200 with the same words.

## One request, several services (T-179, AD-061)
A quote can carry up to two added services ("sections"), each priced from its own service's rules. One total,
tax once, one accept. No migration: the shape is in `Docs/03-data-model.md`.

- `GET /api/public/quotes/{id}` adds, once the customer can see a price:
  - `alsoAsked[]`: what else the customer asked for in their note. Each
    `{ id, words, serviceId | null, serviceName?, state: "offered" | "added" | "not_offered", price?, questions?, priceOnApproval? }`.
    `priceOnApproval` marks a service the business approves first (hold until approved): it never has a `price`.
    `price` (before tax) is present only when nothing more needs asking; `questions[]` are
    `{ key, label, type: "number" | "text" | "select" | "boolean", options?, unit?, prefill? }`. `prefill` is what
    the note said: a suggestion for the customer to confirm, never used unconfirmed. `not_offered` has no price.
  - `sections[]` on a combined quote: `{ serviceId, serviceName, main, lines[], minimum, subtotal, addedBy?, awaitingApproval? }`,
    the main service first. Absent on a single-service quote. A part with `awaitingApproval: true` has no
    price for the customer yet (`lines: []`, `subtotal: 0`): its service holds until approved and the business
    has not approved. It is left out of `pricing.subtotal`, `taxAmount`, `total` and the range, which are then
    the quote as it stood before the part was added; no `actions.pdfUrl` is given while a part waits.
  - `canChangeSections` (the customer can add or remove right now) and `serviceName` (the main service).
  - `pricing.subtotal`, `taxAmount` and `total` are the combined figures; `pricing.breakdown` stays the main
    service's lines.
- `POST /api/public/quotes/{id}/sections` `{ token, serviceId, answers?: [{ fieldId, value }] }`. Adds a service
  the customer asked for. The price comes from the worker's rules engine (no AI). Answers `{ ok, status }` and
  no figures (the page reads the quote again; a part waiting for approval has a price the customer may not
  see). **422** `ANSWERS_NEEDED` with `questions[]` when the service's own questions are not all answered
  (a pre-filled value does not count until it is sent). **404** `NOT_OFFERED` for a service the customer did not
  ask for or the business does not price; **409** `ALREADY_ADDED`, `TOO_MANY` (two is the limit) or
  `NOT_CHANGEABLE` (accepted, declined, or not visible to the customer); **503** `TRY_AGAIN` if the price could
  not be worked out.
- `DELETE /api/public/quotes/{id}/sections` `{ token, serviceId }`. Removes it again, before accepting.
- Both are protected like `/clarify` (AD-055, AD-060): counted by address before anything is read, then the
  link token is checked (**401**), then counted for the quote and for the business (**429**). Limits fail open.
- Adding a section moves the quote to the strictest review setting among its services: it stays sent only if
  every service sends automatically; otherwise it is `pending_review` again and cannot be accepted until the
  business approves. It stays visible to the customer (`review_hold: "shown"`): a service set to hold until
  approved hides only its own added part (`awaitingApproval`), never the price already seen. Removing the last
  added section puts the quote back exactly where it stood. The business gets one "Request updated" email per
  change, never a second quote.
- `POST /api/quotes/{id}/sections/price` (dashboard) `{ serviceId, answers? }`: what one of the business's other
  services costs as a section. Saves nothing. **200** `{ section }`, **422** `ANSWERS_NEEDED { questions }`,
  **404** `NOT_A_SERVICE` or `NO_PRICE`.
- `PATCH /api/quotes/{id}`: `pricing_json.sections[]` may be sent (each `{ serviceId, breakdown[] }`; at most
  two; each one of the business's own services, not the quote's own). Every subtotal, the tax and the total are
  worked out again on the server. Omitting a section removes it. `content_json.alsoAsked` is kept from the
  stored quote.
- `GET /api/app/quotes/{id}` (on-site app): `serviceName` lists every service on the quote ("A + B"), the total
  is the combined one, and each added service's lines follow the takeoff.
- Worker `POST /section` (token required, like `/reprice`) `{ quoteId, serviceId, answers? }` →
  `{ success, ready, section | questions }`. Reads only.
- Usage: adding or removing a section counts nothing. One request is one quote.

T-204 (the test price, the compile's flags, "Add to this quote"):
- `POST /api/services/preview-price` (dashboard) `{ service, values, serviceId? }`: the price on "Test &
  Publish". `service` is the body a save sends (saved or not); `values` are the sample answers by question id,
  a size to try under `sample:<signalKey>`, and a detail the photos would give under `photo:<signalKey>`. An
  empty value is no answer. → `{ price: { currency, lines[], subtotal, taxLabel?, taxRate?, taxAmount, total,
  notes[], steps[], unmeasured[] }, sampled[] }`. 401 signed out; 502 / 503 `PREVIEW_UNAVAILABLE` when the
  worker cannot be asked. Nothing is saved, no quote is made, nothing is counted.
- Worker `POST /preview` (token required, like `/section`) `{ tenantId, service, rules, fields, answers }` →
  `{ success, ...price }`. The pipeline in preview mode: no AI, no photos, read-only.
- `POST /api/services/ai-draft/compile` also answers `linked[]` (`{ stepId, name, what }`: what code tied after
  the model's answer) and `flags[]` (`{ kind: 'question_unused' | 'line_unlinked', message, … }`).
- "Add to this quote" has no route of its own: `POST /api/quotes/{id}/sections/price`, then
  `PATCH /api/quotes/{id}` with the section added and `sendToCustomer` true only when the customer already has
  the quote.
- `PATCH /api/services/{id}` may carry `active: true` with the rest of a save ("Save and switch on").
  `mediaConfig.minPhotos` is kept within 0 to 8 on every save.

## Billing (T-180, AD-062, AD-063)
Stripe is the seller (Managed Payments): it charges, adds the tax, sends the receipts. Our side is four signed-in
routes, one webhook and one admin route. Plan numbers come from `packages/shared/src/plans.ts`; price ids from the
`STRIPE_PRICE_<PLAN>_<INTERVAL>_USD` settings. No route here returns a card detail or a key.

- `GET /api/billing` → `{ subscription, usage, availablePlans, selectedPlanId, canCheckout, canManage,
  freeQuotesLeftLine, suspended }`. It reads only what the webhook stored; it never calls Stripe.
  - `subscription.status`: `active`, `trialing`, `past_due` (a payment failed and is being retried: the plan
    still works), `canceled` (had a plan, it ended) or `none`. `subscription.plan` is the plan the business has
    **now**: `null` for `none` and for `canceled`.
  - New in T-180: `interval` (`monthly` | `annual` | null), `cancelAt` (when a cancelled plan ends; it works
    until then; `cancelAtPeriodEnd` is true whenever it is set), `paymentFailed`, `endedPlanName`, and
    `testAccount` (a free test account: a plan with no Stripe customer; nothing to buy or manage).
  - `canCheckout`: the business has no plan now and is not a test account. `canManage`: it has a Stripe customer.
  - `freeQuotesLeftLine`: "2 free quotes left. Pick a plan to keep pricing every request." at 8 of 10, the same
    with "1 free quote" at 9; otherwise null.
  - `usage` is unchanged (`per` `total` for the free allowance, `month` for a plan).
- `POST /api/billing/checkout` `{ planId, interval?: "monthly" | "annual" }` → `{ checkoutUrl }`. A Managed
  Payments Checkout session for the plan's price. **409** `TEST_ACCOUNT` for a free test account; **409**
  `ALREADY_SUBSCRIBED` when the business has a paid plan (it changes plan in the portal); 404 `PLAN_NOT_FOUND`;
  400 `NO_STRIPE_PRICE` when the price setting is missing; 503 `STRIPE_NOT_CONFIGURED`. Stripe sends the
  business back to `/app/settings/billing?success=true&session_id=…` or `?canceled=true`.
- `POST /api/billing/confirm` `{ sessionId }` → `{ confirmed: boolean }`. Called by the billing page on the way
  back from Checkout: stores the plan from Stripe at once (the same function the webhook uses, so doing both
  changes nothing). **404** if the session is not this business's own.
- `POST /api/billing/portal` → `{ portalUrl }`. Stripe's customer portal: switch between Starter and Pro,
  monthly or yearly (an upgrade takes effect at once and the difference is charged then; a cheaper plan or
  yearly to monthly takes effect at the end of the paid period), cancel at the end of the paid period,
  change the card, past invoices. **400** `NO_CUSTOMER` when the business has never bought (and for a test
  account).
- `GET /api/billing/pending` → `{ pending: null | { planId, planName, interval, at } }`. A plan change that is
  waiting for the end of the paid period (a downgrade asked for in the portal). The billing page shows it as
  "Changes to <plan> on <date>." It is read from Stripe when asked and never stored; any trouble reading it
  is `pending: null`. It is null once the plan is set to end, and for a business with no paid plan.
- `GET /api/billing/notice` → `{ notice: null | { kind, line, action, actionLabel, email? } }`. The line the
  dashboard shows on every page: `payment_failed` ("Your payment didn't go through. Update your card to keep
  your quotes running.", `action: "portal"`) or `suspended` (`action: "email"`). Suspended wins.
- `POST /api/webhooks/stripe` (Stripe only; signed with `STRIPE_WEBHOOK_SECRET`). Handles exactly
  `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`,
  `invoice.payment_failed`, `invoice.paid`, and (T-191) `charge.refunded`, `charge.dispute.closed`; each re-reads
  from Stripe and stores the subscription (a full refund of the current period or a lost dispute cancels it
  first: AD-074). Answers
  `{ received: true }`; `{ received: true, duplicate: true }` for an event already handled (nothing is touched);
  `{ received: true, handled: false }` for any other event type; **400** for a missing or wrong signature;
  **500** when storing failed (Stripe sends it again).
- `POST /api/admin/tenants/:tenantId/suspend` `{ suspended: boolean, reason?: string }` (platform admin only;
  a reason is required to suspend) → `{ tenantId, suspended, changed }`. 403 for anyone else, 400 without a
  reason, 404, 400 `DEMO_BUSINESS`. Written to `admin_activity_logs`. `GET /api/admin/tenants` items carry
  `suspendedAt` and `testAccount`.
- Requests while a business has no room (the 10 free quotes are used, the plan's monthly number is reached, the
  plan has ended, or the business is suspended): `POST /api/public/quotes` still answers 200 with
  `status: "held"` and the neutral message; the quote is saved `pending_review` with `content_json.limitHold`.
  Nothing is lost and nothing about billing is shown to the customer.
- `POST /api/quotes/:quoteId/process` (price a held lead): **402** `PLAN_LIMIT_REACHED` when there is still no
  room, **403** `ACCOUNT_PAUSED` when the business is suspended. A lead priced here is now counted.
- `GET /api/whatsapp/config` `access.why` can also be `suspended`.

T-201 (billing, the service area, customer emails):

- **Held leads are priced when a plan is bought.** `POST /api/webhooks/stripe`: after `checkout.session.completed`
  stores a live plan, and after a `customer.subscription.updated` that starts a plan or changes it to another
  (`SyncResult.planStarted`), the business's held leads are sent for pricing (`lib/held-requests.ts`): oldest
  first, only those from the last 30 days, at most 20, each claimed against the plan (never as metered overage,
  never when the count could not be written), stopping at the first the plan has no room for. Each is then an
  ordinary queued request: the worker prices it and the service's review setting decides what the customer is
  sent. `POST /api/billing/confirm` (the return from Checkout) stores the plan and prices nothing. The route's
  answers are unchanged.
- `POST /api/quotes/:quoteId/process` takes the same steps for one lead. New: **400** `NOT_HELD` with "This
  request is already being priced" when the lead was taken a moment before (the write is conditional on its
  still being held, so two calls price it once and count it once).
- **The free allowance counts free quotes only.** `GET /api/billing` `usage.estimatesCreated` with
  `usage.per: "total"` is the number of quotes priced on the free start (`freeQuotesUsed`), not every quote
  ever priced; a business whose plan ended has the free quotes it never used. With `per: "month"` it is the
  month's count, as before.
- `POST /api/public/quotes` (and the WhatsApp assistant): **400** `OUTSIDE_SERVICE_AREA` now also for a
  "County/State" area, when the customer's ZIP code is in a state that is not on the business's list
  (`serviceAreaVerdict`, `packages/shared/src/service-area.ts`). Not checked, so never refused: no postal code,
  a code the region's table cannot place, an entry with no state. `PUT /api/tenant` keeps
  `serviceAreaValues` as written when `serviceAreaMode` is `county_state` (postal codes are still upper-cased).
- **`GET /api/public/logo/:assetId`** (public, read-only, no cookie): **302** to the picture (a signed address,
  good for an hour; the answer may be reused for 10 minutes) when the asset is the logo a business has set today
  (`tenants.branding_json.logoAssetId`); **404** for anything else, a customer's photo and a replaced or removed
  logo included. It is the address a customer email's logo points at.
- Emails to a customer (the worker's quote and estimate emails; the web app's quote, updated-quote and reminder
  emails) carry the business's logo when it has one, and "Powered by" only when the estimate page would show
  "Prepared with" (`canUse(access, 'no_badge')`).

## T-226: countries, plans in pounds, the service area, Murph's switches, consent, bounces

Migration 65 must be on the database before this web app and worker (their selects name `tenants.country`, the
service area's distance columns and `assistant_settings.estimate_calls`). Deploy order: migration 65, the worker,
the web app.

**Country and currency**
- **`POST /api/auth/signup`** takes three more optional fields: `country` (ISO 3166-1 alpha-2), `currency` (ISO
  4217) and `marketingConsent` (`"accepted" | "rejected"`, a UK, EU, EEA or Swiss visitor's cookie choice). The
  server keeps a country only when it is a real code, and a currency only when it is a real code (else the
  country's own); they go into the user's metadata, and the database's `handle_new_user()` makes the business with
  `country`, `region` (the market: GB for the United Kingdom, US for every other country), `currency` and
  `billing_currency` (GBP for GB, else USD). No country, or a bad one: US and USD, as before. `marketingConsent` is
  kept on the business (`tenants.marketing_consent`, server only). The answer is unchanged.
- **`GET /api/tenant`**: `tenant.country` (ISO alpha-2; for a row from before migration 65, its market's own).
  `tenant.region` is still the market.
- **`PUT /api/tenant`** takes `country`: a real ISO code (else **400** `INVALID_INPUT` "Choose your country from the
  list"); it also sets `region` to that country's market. `currency` must be an ISO 4217 code (else **400**
  `INVALID_INPUT` "Choose your currency from the list"); it was any three letters. A body with `region` and no
  `country` (an older page) sets the market's own country. A business can never set `billing_currency` (a guard
  trigger refuses it).
- **`GET /api/tenant/branding`** answers `country` too, and gives juniper (`#205E56`) as the colour of a business
  whose stored colour is the old default blue.
- Everything a customer reads is written in the business's country: money and dates, the postcode's name and
  example (`region.postalCodeLabel` "ZIP code", "Postcode", "Eircode", "PIN code" or "Postal code"), distance
  unit (miles in the US and the UK, else km), the tax word and the calling code. `region.code` in the form's config
  (`GET /api/public/widget/config`), the mobile app's bootstrap and Murph's facts stays the market. For a GB or US
  business in its own market every answer is byte for byte as before.

**Plans in pounds**
- **`GET /api/billing`**: `availablePlans[].currency` is `"gbp"` and `priceCents` 4900 / 9900 (annual 49000 /
  99000) for a business whose `billing_currency` is GBP; `"usd"` as before for everyone else.
- **`POST /api/billing/checkout`** sells in the business's `billing_currency`, with the GBP price ids
  (`STRIPE_PRICE_US_{STARTER,PRO}_{MONTHLY,ANNUAL}_GBP`); a missing id answers **400** `NO_STRIPE_PRICE` "This plan
  is not available for checkout yet", as for USD. The portal offers only the plans in the subscription's currency.

**The service area: `GET|PUT /api/tenant/service-area`** (signed in, the business's own row through its session)
- Answer to both: `{ serviceArea: { mode, values, distance: { base, radius, unit, found } | null }, country: {
  postalLabel, postalNoun, postalExample, unit }, lookupAvailable }`. `mode` is `none | postcode_allowlist |
  county_state`. `unit` is `mi | km`. `base` is the business's base postcode; `found` false means it was not found
  on a map (the distance then turns nobody away). `lookupAvailable`: the postcode lookup is on and covers the
  business's country.
- `PUT` body `{ mode, values: string[], distance: { base: string, radius: number } | null }`. `distance: null`
  clears the five distance columns. The unit is the country's at save. The base is looked up only when it is new or
  changed (4 s at most). A bad mode, a radius outside 1 to 1000 ("Enter a distance between 1 and 1000"), or an empty
  base: **400** `INVALID_INPUT` with a sentence. **500** `DB_ERROR` when it cannot be read or saved.
- `PUT /api/tenant` still takes `serviceAreaMode` and `serviceAreaValues` as before.
- **The rule** (`serviceAreaVerdict`): inside the list OR within the distance is inside; outside only when every
  part that is set says outside; anything that cannot be checked is not checked and never refused. Postcodes are
  matched by the country's own shape (a UK outward code covers its whole district and never a longer one, "ME16"
  but not "ME1" for ME16 9AH; Canada's first three characters; any leading digits for a number-only code). The
  customer's distance is from the request's postcode only, looked up beside the request's other work for a
  business with a distance, at most 1.5 s. Outside still answers **400** `OUTSIDE_SERVICE_AREA` on
  `POST /api/public/quotes` and WhatsApp's own words.

**Murph**
- **`GET /api/assistant`** `switches.estimateCalls` (boolean, default false); **`PUT /api/assistant`** takes
  `estimateCalls`.
- **`GET /api/public/quotes/:id`** has no `assistant` key when the business's estimate calls are off (so the
  estimate page offers no call; "Ask a question" stays). **`POST /api/public/assistant/start`** from an estimate
  (`{ quoteId, token }`) answers **404** `NOT_FOUND` when they are off; from the quote link or the website form it
  is unchanged.
- The call's start payload: `business.emergency { number, ambulance? }` (the country's), `limits.emergencyLineSeconds`
  (9). A new end reason and referee label `emergency`; a new ending trigger `her_emergency` (her own line). On an
  estimate call her instructions carry the estimate's findings and the answers it was priced from, fenced.

**The customer's pages**
- **`GET /api/public/quotes/:id`**: `branding.primaryColor` is absent when the business chose no colour (the
  stored old blue counts as none: the page keeps juniper); the widget config's `branding.primaryColor` is null in
  that case. Line labels: a stored "<answer> surcharge (+N%)" reads "<question>: <answer> (+N%)", and a rate inside
  a label is written in the business's money format (also in the PDF). Amounts never change.
- **`POST /api/marketing/event`** takes an optional `country` (the business's chosen country). For a visitor (by
  Vercel's country) or a country that needs consent, and no `q_consent=accepted` cookie, it sends nothing and
  answers `{ ok: true, sent: false }`, as when Meta is off. The Stripe webhook's Subscribe / StartTrial event for a
  business in those countries is sent only when `tenants.marketing_consent` is `accepted`.
- **The middleware** writes two first-party cookies, readable by script, `SameSite=Lax`, path `/`, `Secure` on
  https, only when Vercel gave a country and the value changed: `q_cc` (the visitor's country, two letters, 1 day:
  sign-up's first choice) and `q_ask` (`1` for a visitor from the UK, the EU, the EEA or Switzerland, 1 day). The
  banner writes `q_consent` (`accepted | rejected`, 180 days). For a visitor whose country pays in pounds it
  rewrites `GET|HEAD /` to `/gb` and `/pricing` to `/pricing/gb` (the address bar is unchanged); `/gb` and
  `/pricing/gb` are statically built twins, canonical to `/` and `/pricing`, not in the sitemap.

**Bounces and spam complaints: `POST /api/webhooks/postmark`**
- The secret `POSTMARK_WEBHOOK_SECRET`, as the password of basic auth (credentials in the webhook's URL) or in the
  `X-Postmark-Webhook-Secret` header, compared in constant time. Not set: **503**; none or wrong: **401**, before
  the body is read; not JSON: **400**; database failure: **500** (Postmark retries). Else **200** `{ ok: true,
  done: "suppress" | "reactivate" | "ignored" }`.
- A `Bounce` that Postmark marks `Inactive`, or of a lasting type (HardBounce, BadEmailAddress, ManuallyDeactivated),
  lists the address as `bounced`; a `SpamComplaint` as `spam_complaint`; a `SubscriptionChange` with
  `SuppressSending: false` removes it (with `true` and reason HardBounce or SpamComplaint, lists it). Anything else,
  a soft bounce included: ignored. It logs no address and no message text.
- Every email (the web app's and the worker's one `sendEmail`) checks the list beside the send, at most 400 ms; a
  listed address is not sent and answers `{ success: false, refused: "inactive" }`, as Postmark does for a
  deactivated one. A failed or slow read sends as before.
- **`GET /api/quotes/:quoteId`** answers `emailUndelivered: { address, reason: "bounced" | "spam_complaint" } |
  null` (read inside the route's existing parallel reads).

## T-225: reliability and SaaS basics (data export, closing an account, the daily jobs, health, alerts, error reports, "charged on")

Migration 64 must be on the database before this web app (its Settings page reads `tenants.closing_at`, and
"Download my data" writes `data_exports`). Deploy order: migration 64, the worker, the web app. A web app ahead
of the worker fails every copy at once with `NOT_STARTED`.

**A business's copy of its data ("Download my data")**
- These routes, and the three for closing an account below, need a signed-in account whose role may act for its business (`requireAccountOwner`,
  `apps/web/src/lib/account/route-auth.ts`): signed out **401** `UNAUTHORIZED`; no business **404** `NO_TENANT`;
  a role the code does not know **403** `FORBIDDEN`. Each call is counted for the business under the
  `address_check` scope (there is no scope of its own yet); over it, the usual **429** `RATE_LIMITED`.
  Every refusal is `{ "error": { "code", "message" } }`; the sentences a page shows are ours
  (`lib/account/copy.ts`), never an error's own text.
- **`GET /api/tenant/data-export`** → 200 `{ "exports": ExportView[], "keptDays": 7, "perDay": 3 }`: the
  business's five latest copies, newest first.
  `ExportView = { id, status, by, createdAt, keptUntil, sizeBytes, canDownload, message }`: `status` is
  `queued | working | ready | failed | expired`; `by` is `owner | admin`; `keptUntil` (a date in words) and
  `sizeBytes` are set only when `ready`; `message` is the one line to show under it, or null. A copy still open
  30 minutes after it was asked for is answered as `failed`, and a `ready` copy past its date as `expired`,
  whatever the row says. The storage key is never in an answer.
- **`POST /api/tenant/data-export`** (no body) → **202** `{ "export": ExportView }` with `status: "queued"`. The
  web app writes the row and hands `{ exportId, tenantId }` to the worker; the copy is made in the background.
  - **409 `IN_PROGRESS`**: a copy is already being made (one at a time; the database refuses a second open row).
  - **429 `TOO_MANY`**: three copies in 24 hours (`ACCOUNT_DATA.exportsPerDay`). A copy an admin started, and
    one that never started, do not count.
  - **503 `NOT_STARTED`**: the worker did not take it. The row is marked failed at once.
- **`GET /api/tenant/data-export/:exportId/download`** → 200 `{ "url", "expiresInSeconds": 300 }`,
  `Cache-Control: no-store`. `url` is a signed storage address that saves the zip as `my-data-<date>.zip`.
  **404 `NOT_FOUND`** (a made-up id, or another business's copy) · **410 `EXPIRED`** (the file was deleted on
  its date) · **409 `NOT_READY`** (still being made, or failed) · **503 `STORAGE`**.
- A copy is kept **7 days** (`ACCOUNT_DATA.exportLinkDays`), then the daily job `closures` deletes the file and
  marks the row `expired`. The "your data is ready" email goes to the login address of the account that asked
  (or, asked by an admin, the business's first account) and links to `/app/settings#your-data`: never the file
  or its address.
- **The worker, `POST /data-export/job`** (the shared worker token, like every job route):
  `{ "exportId", "tenantId", "mode" }`. `mode: "queue"` puts `{ "kind": "data_export", "exportId", "tenantId" }`
  on the `quote-jobs` queue and answers 202 `{ "success": true, "queued": true }` (a job the queue cannot take is
  run directly instead); `mode: "wait"` runs it now and answers 200 `{ "success": true, "outcome": "done" |
  "skipped" | "failed" }` (for checks; `skipped` = the row was not there to claim); any other mode (the web app
  sends `"direct"` when it prices in sync mode) runs it after the answer: 202 `{ "success": true, "queued":
  false }`. A body that is not a job: 400; no database settings: 503. The copy is made once: the first delivery
  claims the row (`queued` → `working`). The zip is stored at `<tenant>/exports/<export id>.zip`.

**Closing an account ("Close my account", "Keep my account")**
- The same auth and count as above.
- **`GET /api/tenant/close-account`** → 200 `{ "closure": ClosureView, "businessName", "undoDays": 14 }`.
  `ClosureView = { closing, closedAt, deleteAfter, closedBy, deletionStarted }` (`closedBy` is `owner | admin`;
  the times are ISO strings, null for an open account). 404 `NOT_FOUND` when the business is gone.
- **`POST /api/tenant/close-account`** `{ "confirmName" }` → 200 `{ "closure", "plan", "emailed" }`. `plan` is
  `will_not_renew` (Stripe was told `cancel_at_period_end: true`) | `already_ending` | `no_plan`. Stripe is told
  first, then the database is marked in one transaction (`account_closure_begin`); if the database then fails,
  Stripe is set back. From that moment the form, the quote link, Murph, WhatsApp and SMS take no new work
  (closing switches off `tenant_sites.is_active` and the three channel switches, which every public route
  already reads); estimates already sent still open. The account is deleted `undoDays` later.
  - **400 `NAME`**: `confirmName` is not the business's name exactly (capitals and spaces included). Nothing
    is changed and Stripe is not told.
  - **409 `ALREADY`** (the answer also carries `closure`) · **403 `DEMO`** · **403 `PLATFORM_ADMIN`** (a
    platform admin's own sign-in, or its business: refused in the route and in the database) ·
    **404 `NOT_FOUND`** · **503 `BILLING`** (Stripe could not be told; nothing was closed) · **500 `FAILED`**.
- **`POST /api/tenant/close-account/keep`** (no body) → 200 `{ "closure", "plan", "planLine", "emailed" }`. What
  closing switched off is switched back on, each as it was, and the marks are cleared. `plan` is `carries_on` |
  `ended` | `still_ending` | `not_resumed` | `no_plan`; `planLine` is the sentence for it, or null.
  **409 `NOT_CLOSING`** · **410 `TOO_LATE`** (the deletion has started) · 404 `NOT_FOUND` · 500 `FAILED`.
- The deletion itself has no route: the daily job `closures` runs it (below).

**The admin's side** (platform admins only; anyone else **403** `FORBIDDEN`)
- **`GET /api/admin/tenants/:tenantId/account`** → 200 `{ "tenantId", "businessName", "closure", "exports",
  "deletion", "undoDays" }`. `deletion` is the `account_deletions` record of a business that has been deleted
  (`tenant_id, closed_by, closing_at, delete_after, purge_started_at, files_deleted, rows_deleted_at,
  finished_at`), or null; for a deleted business `businessName` and `closure` are null and `exports` is empty.
  404 `NOT_FOUND` when there is neither a business nor a record. An admin is shown a copy's state, never the
  file or an address for it.
- **`POST /api/admin/tenants/:tenantId/data-export`** (no body) → 202 `{ "export" }` (the row has
  `requested_via = 'admin'`) · 409 `IN_PROGRESS` · 503 `NOT_STARTED` · 400 `DEMO_BUSINESS` · 404 `NOT_FOUND`.
  Written to `admin_activity_logs` as `data_export`, started or refused.
- **`POST /api/admin/tenants/:tenantId/close-account`**
  `{ "action": "close", "confirmName", "reason" }` or `{ "action": "keep", "reason"? }` → 200
  `{ "closure", "plan", "emailed" }`. The same steps and the same refusals as the business's own routes. A
  close needs a reason (the admin's note, 500 characters at most, never shown to the business) and the exact
  name; a missing reason or another `action` is 400 `VALIDATION_ERROR`. Written to `admin_activity_logs` as
  `close_account` / `keep_account`.

**The daily jobs (`GET /api/cron/<job>`)**
- The one daily job became eight, each a route of its own, scheduled once a day in `apps/web/vercel.json`
  (`apps/web/src/app/api/cron/jobs.ts` is the list; `apps/web/src/lib/cron-job.ts` runs them):

  | Job (route) | Schedule (UTC) | Passes, in order | Limit / budget |
  |---|---|---|---|
  | `/api/cron/expiry` | `0 8 * * *` | `expire` | 30 s / 10 s |
  | `/api/cron/reminders` | `10 8 * * *` | `bookings`, `handovers`, `quotes`, `emails` | 60 s / 40 s |
  | `/api/cron/cleanup` | `20 8 * * *` | `old-calls`, `counters`, `setup-jobs`, `uploads`, `demo` | 60 s / 40 s |
  | `/api/cron/rereads` | `30 8 * * *` | `websites` | 60 s / 40 s |
  | `/api/cron/typical-prices` | `40 8 * * *` | `fill` | 60 s / 40 s |
  | `/api/cron/calls` | `50 8 * * *` | `abandoned`, `unfinished` | 60 s / 40 s |
  | `/api/cron/whatsapp` | `55 8 * * *` | `renewal`, `release-alert` | 60 s / 40 s |
  | `/api/cron/closures` (new work) | `5 9 * * *` | `exports` (copies past their 7 days), `accounts` (closed accounts past their date) | 60 s / 40 s |

- Auth, as the old route: `Authorization: Bearer $CRON_SECRET`. No setting: **503** `NOT_CONFIGURED`; a wrong
  or missing secret: **401** `UNAUTHORIZED`.
- Answer: **200** `{ "job", "ok": true, "ms", "passes": { "<pass>": { "ok", "ms", "result" } } }`. A pass that
  threw has `{ "ok": false, "ms", "error": "<the error's name>" }`; a pass still running when the job's budget
  ended, and every pass after it, has `"error": "out of time"`. When any pass failed the same body is sent with
  `"ok": false` and status **500**, so the host's own list of runs shows it, and ONE `cron_failed` alert is
  raised for the job. A pass that throws does not stop the next. `result` is the pass's counts, or null when
  its feature is switched off.
- **`GET /api/cron/lifecycle`** still answers and is no longer scheduled. It runs the seven older jobs one after
  another (never `closures`), with no time budget of its own, and answers 200 in the shape it always had
  (`expired, remindersSent, remindersFailed, demoDeleted, uploadsDeleted, countersEmptied, whatsapp,
  bookingReminders?, assistant?, whatsappRelease?`) plus two keys: `replacedBy` (the seven addresses) and `jobs`
  (each job's report, as above). A failed pass no longer fails the whole answer.

**Health**
- **`GET /api/health`** (web; public, no sign-in; `HEAD` too) → **200**
  `{ "ok": true, "checks": { "database": "ok", "queue": "ok", "storage": "ok", "email": "ok" }, "at": "<ISO time
  of the run>" }`, or **503** with `"ok": false` and `"fail"` beside each failing check. The keys are exactly
  these. Four looks side by side, 2 s each; one answer is reused for 30 s on a server; `Cache-Control:
  no-store`. `database` is one small read; `queue` means the worker answers its own `/health` (the queue itself
  cannot be asked without sending it a job); `storage` is a read of a file that need not exist; `email` asks the
  email service about its own settings and sends nothing. A check whose service is not set up is `fail`. No
  error text, host or setting name is ever in the answer.
- **The worker, `GET /health`** (public, no token) → **200** or **503**:
  `{ "ok", "status": "ok" | "failing", "checks": { "database", "queue", "storage", "scheduled" }, "failed":
  ["database", …], "scheduledLastRunAt", "checkedAt", "env", "hasRedis", "hasSupabase", "hasGemini", "aiKey",
  "ai" }`. Each check is `ok | failed | missing | late | not_checked`: `database` is one read of the
  `ops_alerts` row `queue_watch`; `queue` and `storage` are `missing` without their binding, and `storage` also
  asks the file store for a file that need not exist; `scheduled` is checked in production only (`late` when
  the 5-minute check last ran over 15 minutes ago; elsewhere `not_checked`). It answered 200 always before
  T-225. 2 s a look; the answer is kept 30 s (5 s while failing). Names and states only.

**Alerts on two channels, and the new kinds**
- Every owner alert of the web app and the worker now goes by email (`ALERT_EMAIL`, as before) AND by a POST
  to `OPS_ALERT_WEBHOOK_URL` when that is set (an `https://` address; plain `http://` only outside production).
  Both are started together under the one hourly claim; with only the webhook set, alerts go there alone; with
  neither, alerts are off as before.
- The webhook's body is exactly `{ "text", "source", "at" }`, all strings
  (`packages/shared/src/ops-alert-webhook.ts`): `text` is the alert's email subject, then its details as
  `label: value` joined with ` | ` (each value cut to 200 characters, the text to 1,000), then "N more of this
  kind in the last hour" when some were held back; `source` is `"web"` or `"worker"`; `at` is an ISO time. Ids,
  counts, a job's name and an error's name only. 5 s limit, no retry, the answer's body is not read.
- New kinds (subjects in `packages/shared/src/ops-alerts.ts`): `cron_failed` "A daily job did not finish"
  (claimed per job, `cron_failed:<job>`), `email_failed` "An email could not be sent", `pdf_failed` "A PDF
  could not be made", `dead_letter` "A job ended in the dead-letter queue", `ai_no_answer` "A model gave no
  answer" (claimed per task, `ai_no_answer:<task>`).

**Error reports (outgoing, only when a DSN is set)**
- One POST per fault to the tracker's `/api/<project>/envelope/` (`packages/shared/src/error-report.ts`; no
  SDK): headers `Content-Type: application/x-sentry-envelope` and `X-Sentry-Auth`; three lines (the envelope
  header, the item header, the event). The event carries the error's name, its message and `where` after
  scrubbing (`scrubText`), the stack's frames, `release`, `environment`, tags of our own ids, and
  `sdk.settings.infer_ip: "never"`. Never a request body, header, cookie, query string or user. 3 s at most;
  never awaited in front of an answer; never throws.
- Sent by: any API route that throws (`jsonRoute`; `where` is the method and the route's PATTERN, such as
  `POST /api/quotes/[quoteId]/approve`), the two error screens in the browser (`NEXT_PUBLIC_SENTRY_DSN`), and
  the worker (an uncaught error of `fetch`, `queue` or `scheduled`, a quote marked failed, a dead letter).
  Settings: `SENTRY_DSN` (web server, worker), `NEXT_PUBLIC_SENTRY_DSN` (browser). Unset: nothing is sent.

**Emails and PDFs: a time limit and one retry**
- The web app's `sendEmail`: 8 s a request, one retry after 300 ms on no answer, 429 or 5xx; never on a
  refusal. The worker's: 5 s and 500 ms; an address the email service refuses comes back as
  `refused: 'inactive' | 'invalid'` and is not retried. A final failure that is not a refused address raises
  `email_failed` (the email's tag, the result, the tries; never an address).
- PDFs: 25 s a request to the PDF service, one retry after 500 ms on no answer, 429 or 5xx; a final failure
  raises `pdf_failed`. **On production (`VERCEL_ENV=production`) with no `DOCRAPTOR_API_KEY`,
  `POST /api/quotes/:id/pdf` and `GET /api/public/quotes/:id/pdf` answer 503 `PDF_NOT_CONFIGURED`** ("PDF
  generation is not configured") and no request is made: never a watermarked test document. With a key,
  production always makes real documents (`DOCRAPTOR_TEST_MODE` is not read there). Anywhere else: as before.

**The dead-letter queue**
- `quote-jobs-dlq` (locally `quote-jobs-local-dlq`) has a consumer in the worker
  (`apps/worker/src/dead-letters.ts`). A dead **quote job** marks its quote `failed` only while it is still
  `queued` or `generating`, with `content_json.error` = "We couldn't price this one. Please check it." (the
  business is emailed and its phones told once, as for any failed quote); a dead **setup job** ends its row
  `failed` with `error_code: 'lost'`; any other kind has nothing to mark. Every dead message raises one
  `dead_letter` alert and one error report, and is acknowledged. A job is never run again from there.
- The business's quote page shows that sentence for such a quote (`quoteTurn`'s `failed` case); it is the only
  stored reason ever shown to a business. The quote can be tried again like any failed quote.

**Uploads: the vision copy is gone**
- **`POST /api/public/uploads/init`** no longer takes `vision` and never answers `visionUploadUrl` (both were
  T-224's). A form still open in a browser tab from before the deploy that sends `vision` is not refused: the
  key is ignored and the photo is accepted as before. `small` / `smallUploadUrl` (T-172) are unchanged.
- The worker reads the original photo for every reader; its `VISION_COPY` setting and the trace line
  `pricing_trace_json.visionCopy` are gone.

**Sign-up with a template picked**
- **`POST /api/auth/signup`** takes an optional `template`: a template's id (lower-case letters, digits and
  hyphens, 60 characters at most). Anything else is ignored, never an error. It is kept in the new user's own
  details as `selected_template`, the way the plan is, and setup's first screen then opens with that template
  ticked (only when the registry knows the id). `/signup?template=<id>` is the address that sets it. No answer
  changed.

**Price lines: what a measured line is charged on**
- `POST /api/services`, `PATCH /api/services/:id` and `PUT /api/services/:id/pricing`: a price line
  (`workSteps[]`) may carry two optional keys, understood only on a line whose quantity is measured from
  photos (`quantitySource.type: "ai_signal"`):
  `"chargedOn": { "basis": "whole" }` or `{ "basis": "less", "less": "<what is taken off>" }`, and
  `"chargedOnChoice": { "whole", "less", "takenOff" }` (the words the choice is put to the business in).
- Both are stored cleaned (`packages/shared/src/charged-on.ts`): control characters and `< > { } ` "` removed,
  spaces joined, 80 characters at most; `less` with nothing named, or either key on a line that is not
  measured, is not stored. A line with neither key is stored exactly as sent.
- The compile job's result (`updatedConfig.pricing.workSteps[]`) may carry both. No migration.

**A request whose service could not be checked**
- `quote_requests.source_json` may carry **`"serviceUnmatched": true`**: the form asked the model whether the
  customer's description fits the service they chose (asked only when a description is all they gave) and got
  no answer, after one more try inside the same 8 s. `POST /api/public/quotes` answers as before (200
  `queued`, the chosen service, never a general inquiry, never a refusal). The worker prices it on the chosen
  service and holds it: `quality_gate_json` is `{ "action": "require_review", "reason": "We couldn't match the
  service: what the customer wrote could not be checked against \"<service>\". This price is for the service
  they chose. Check it is the right one before you send it." }`. When the model answers, nothing changed.
- The service match and the WhatsApp price-request reader ask the model at most twice inside their 8 s; the
  chat form (`POST /api/public/widget/chat`) and the Help answer ask once more on a 408, 429 or 5xx. No body
  or answer of any of these routes changed.

**The worker's results: a step that got no answer says so**
- `pricing_trace_json` may carry, only when a step asked a model and got no answer
  (`apps/worker/src/ai/no-answer.ts`): `checker: { "ran": false, "why" }` (nothing was checked and no "passed"
  row is written to `quote_validation_logs`), `wordingFallback: "<why>"` (the wording is the template),
  `addonDetection: "failed:<why>"` (the business's own keyword triggers decided the add-ons),
  `photoAddonDetection` and `inventoryDetection: "failed:<why>"` (the quote is also held, as for any photo that
  could not be read), `crossServiceDetection: "keywords_only"`, `recommendations: "failed"`. `why` is
  `error`, `timeout` (a cap or a hard-limit stop) or `bad_answer`. Absent when every step answered. A quote that
  stops to ask the customer a question carries them across in `signals_json._reprice.firstPass.noAnswer`.
- `content_json.photosUnread.steps[].why` may now be `timeout` for a request stopped at its hard limit (it read
  `error`), and `no_model` for the label step when no model is available to read a label.
- An extra the business priced is no longer dropped as "already part of the service" by a guess from words:
  when the customer's words or photos call for it, it is a line and in `pricing_json.recommendedAddons`;
  otherwise it is in `pricing_json.availableAddons`, unless a "not included" line of the business rules it out.
- A warning or a site-visit reason the photo-reading model wrote is left out of the customer's notes when it
  carries a web address, an email address, an amount of money or a give-away
  (`apps/worker/src/pricing/model-notes.ts`). Every other note is unchanged.
- A measured reading's evidence ends "; the whole of it, nothing taken off" or "; less <the business's words>"
  when its price line has a "charged on" setting (`Docs/07-measurement-engine.md`).

**Murph**
- `POST /api/public/assistant/tool`, `note_for_team` with `kind: "change_request"`: the result is
  `{ "status": "recorded", "tellTheCaller" }` when the change was saved on the estimate (as before);
  `{ "status": "passed on", "tellTheCaller" }` when it could not be (the estimate is accepted, expired, held…)
  and went to the business as a message handover instead; and `{ "status": "NOT PASSED ON", "tellTheCaller",
  "doNot" }` when nothing reached the team. The change is now saved by the estimate page's own function, called
  directly: no request to `POST /api/public/quotes/:quoteId/feedback`, whose own contract is unchanged.
- `request_person` and `take_message`: for a business with no saved Availability the promise in
  `tellTheCaller` (and on the handover, and in both emails) names no time: "…as soon as they are next
  available." With saved Availability it is "today" or "within one working day", as before.
- The notes of a call and the two knowledge models are asked at most twice inside the limit each already had;
  the referee keeps its one request in 2 s. No route's answer changed.

## T-224: cost and speed (the pulse, the form's settings, the estimate page, uploads, the editor's save)

Nothing a page reads changed its shape except where this section says so. Migration 63 must be on the database
before this web app: without it the pulse and `/api/analytics` answer 500.

**The dashboard**
- **`GET /api/quotes/pulse`** (signed in) → `{ "stamp": "1a2b3c4d", "newUnfinished": 2, "helpUnread": 0 }`.
  The keys are exactly these three; `Cache-Control: no-store`; signed out → 401. The dashboard asks every
  **20 s** while its tab is visible (it was 5 s), and 30 s after a failed ask.
  - `stamp` is eight hex characters. It changes when any quote of the business is made, changed or deleted
    (it is built from the last 20 values of `quotes.updated_at` and the exact count of the business's quotes),
    when the unfinished requests or the pending customer questions change, and, only for a business Murph is
    open for, when a finished call changes. A call still under way does not move it.
  - `newUnfinished` is the menu's badge, as before. `helpUnread` is new: the count behind the Help item's dot.
    It is not part of the stamp, so a support reply redraws no page.
  - It still answers no quote, name or figure.
- `GET /api/leads/new-count` and `GET /api/support/unread`: shapes unchanged. The menu reads each once when the
  dashboard loads (and `new-count` again when the stamp changes), no longer on every page change.
- `GET /api/analytics`, `GET /api/admin/tenants`, `GET /api/admin/tenants/:tenantId`: shapes unchanged. The
  figures are counted in the database by three functions (`Docs/03-data-model.md`). Up to 1,000 quotes the
  numbers are the same as before; above that they are now right (the old reads were cut at the database API's
  1,000 rows). A failed count answers as a failed read did: 500 `DB_ERROR` "Failed to fetch quotes" for
  Analytics, 0 for the admin pages.

**The request form's settings**
- **`GET /api/public/widget/config?tenantKey=`**: the body is unchanged, key for key, except the logo's address
  (below). A **200** now carries `Cache-Control: public, s-maxage=60, stale-while-revalidate=300`, so the answer
  may be up to a minute old, and one stale answer may be served once more within five minutes while a fresh one
  is fetched. No other status carries it (400, 403, 404, 429, 500).
  - **`&fresh=1`**: the same body with no such header. The dashboard's "Try it yourself" asks this way.
  - The answer depends on nothing about the visitor (no cookie, no header). The rate limit is counted in the
    route, before the read.
- `/quote/:slug` and `/embed/:tenantKey` read the settings on the server and hand them to the form, so the form
  makes no request to this route on its first load. They are always fresh. A later read by the form (its "Try
  again") asks the route as before. `/embed/:tenantKey` is now a server-rendered page; its server read is held
  to this route's own limit (`widget_config`), and over the limit the form's own request gets the 429.
- `GET /api/public/widget/status?tenantKey=` (T-227) → `{ "available": boolean }`, `Access-Control-Allow-Origin: *`. True only for a known key of an active site with at least one active service. A yes may be kept 60 s, a no 10 s; over the `widget_config` rate limit 503 `{ available: false, unknown: true }`. Used by qolumns-app.js before it draws anything.
- `/qolumns-app.js` (T-227; `/widget.js` is the same file), and `/iframe-loader.js` answer `Cache-Control: public, max-age=300, stale-while-revalidate=86400`.
  Both only create the frame; the form itself always comes fresh.

**The logo's address**
- `branding.logoUrl` in the form's settings, `business.logoUrl` in `GET /api/public/quotes/:id`, and `logoUrl`
  in `GET /api/tenant/branding` are now **`/api/public/logo/<assetId>`** (a relative address; the logo route
  described just above this section), in place of a freshly signed storage address. The route answers 302 to the picture with
  `Cache-Control: public, max-age=600`.
- The ownership check is unchanged and comes first at each of the three places (T-221): a logo id that points
  at another business's file gives no `logoUrl`, and that file's own address answers 404.
- Unchanged: emails (an absolute address), the PDF, `POST /api/tenant/logo` (a signed address for the picture
  just uploaded), `GET /api/app/account`. The example business still gets its shipped file.

**A customer's estimate page**
- `/q/:quoteId?token=` is drawn on the server with the estimate in it. It is sent with
  `Cache-Control: private, no-store` and stays `noindex`. No token, a wrong token and an expired link show the
  API's own messages at once, with no request to the API.
- `GET /api/public/quotes/:quoteId`: unchanged for a caller. **The view is recorded only by this request**
  (without `poll=1`), which the page's browser still makes on every visit. The server page's own read records
  nothing, so a mail scanner or a link preview that opens the link leaves `viewed_at` empty and the status
  `sent`.

**Uploads**
- **REMOVED IN T-225 (this bullet and the next are kept as the record of what T-224 built):** the form no
  longer makes a vision copy, the route neither takes `vision` nor answers `visionUploadUrl`, and the worker
  reads originals only. See "T-225" above.
- **`POST /api/public/uploads/init`** (T-224, removed): a photo's entry in `files` may carry
  `"vision": { "contentType": "image/webp", "sizeBytes": 234567 }`: the copy the browser made of it with its
  longest side at 1,280 px. When that is declared as `image/webp` or `image/jpeg` and at most 1,572,864 bytes
  (1,536 KB), the photo's entry in `uploads` also carries **`"visionUploadUrl"`**, a signed PUT address for the
  copy at `<key>.vision`, signed for exactly that size and type. Otherwise there is none and the photo is
  accepted as before. `vision` is optional: a client that does not send it (the mobile app, WhatsApp and SMS
  intake, the dashboard, any older page) works unchanged.
- A vision copy is not an asset: no row, no limit counted. The worker checks its first bytes and its size
  before it reads one, and reads one only when its `VISION_COPY` setting is `on` (the default is off). A label
  is always read from the original.
- `GET /api/app/quotes/:quoteId`: `photos` and `photoCount` unchanged (same order, same fallbacks); the
  addresses are signed side by side.
- `GET /api/public/quotes/:id/pdf` and the business's PDF download: unchanged. After a new PDF is stored and
  recorded, the quote's older PDFs are removed (not one made in the last two minutes). An address handed out
  earlier for an older PDF then answers storage's "not found".

**The quote editor's save, `PATCH /api/quotes/:id`**
- **400 `INVALID_REQUEST`** when the lines sent add up to less than zero: "These lines add up to less than zero.
  A total cannot be below zero: change or remove a line, then save again." Nothing is saved; the version and
  the price are unchanged. A discount on the main part larger than that part is still allowed when the whole
  quote stays at zero or more.
- **Tax follows the worker's rule:** tax is charged when the business charges tax AND the quote's service is
  not tax-exempt (`editedQuoteTax`, `packages/shared/src/tax.ts`). An untaxed quote is stored with no
  `taxLabel` and no `taxRate`, as the worker stores it. Before, saving a quote for a tax-exempt service added
  the business's tax.
- `pricing_json.taxRate` is stored clean (7, not 7.000000000000001), and the tax amount is worked out by
  `taxAmountOn`: whole pennies, a half penny up. The editor's preview and a quote with added services use the
  same function.

**The chat form, `POST /api/public/widget/chat`**
- Takes an optional `turnstileToken`, checked as `POST /api/public/leads` checks it (500 ms, fails open; no
  token goes ahead). Only a token Cloudflare clearly rejects is **403** `VERIFICATION_FAILED`. The page sends
  the token with each message until one has been answered.
- `extractedFields` in the answer is what the page sent plus what the model gave this turn: a field once
  collected is never dropped.
- When the model's answer is not a reply: 200 with `reply` "I'm sorry, I had trouble understanding. Could you
  try again?" and the `extractedFields` that were sent.
- The model is sent the last 12 turns of `conversationHistory` as turns, and the customer's own words from
  older turns as data. The route's limit on the model is still 30 s.

**Murph**
- No route's answer changed. A call's declared tools now follow the business's switches (`toolsFor`):
  `get_estimate` only when prices are "full"; `get_free_times` and `book_time` unless it is a real call on
  which she cannot book. `POST /api/public/assistant/tool` still answers a call for an undeclared tool with the
  same refusal as before (for example `NO_PRICE`).
- `POST /api/public/assistant/referee`: the same answer shape. A short, plainly harmless answer to her open
  question is labelled `on_topic` without the model being asked.

**The worker's results**
- The pricing engine's result may carry **`creditsOverPrice: { "by": 50 }`**: the credits came to more than
  everything else, by that amount. Subtotal, tax and total are then 0, never below, and the breakdown ends with
  one more entry, `{ "label": "Credit not applied (more than the price)", "amount": 50 }`, so the lines still
  add up. Absent on every other price. The quote is held: `quality_gate_json` is
  `{ "action": "require_review", "reason": "The credits on this estimate came to $50.00 more than everything
  else on it, …" }`. The final save stores the pricing fields by name and does not store `creditsOverPrice`
  itself; the reason carries the fact. `POST /api/services/preview-price` ("Test price") shows the zero total
  and the extra line.
- Two more reasons a quote is held for the business (`quality_gate_json.action` `require_review`):
  "The customer gave 400 sq ft for "…" (usually 20 to 150). That is outside the usual range for this service.
  The estimate is priced from the customer's own answer and nothing was changed: please check it before it is
  sent."; and "The quantity for "…" was not given, so it could only be priced as one. No price was sent. Ask the
  customer for it, or price this request yourself, then approve."
- `pricing_trace_json.photoStageReused: true`: this delivery of the job started from the photo stage an earlier
  delivery kept, and read no photo. (`pricing_trace_json.visionCopy`, T-224's line for copies read, went with
  the vision copy in T-225.)
- The second adjustment's sum in a trace step now starts from the first's result ("1200 × 1.1 = 1320").

**The model registry, `packages/shared/src/ai-models.json`**
- A model's price may carry **`next`**: `{ "from": "2027-01-01", "inputPerMTok": 1.5, "outputPerMTok": 7.5 }`,
  the price from that day. `estimateCostUsd(model, inputTokens, outputTokens, at = now)` uses it from that day
  on, so the cost recorded on a quote follows the price change with no code change.

**Pages and the session**
- The middleware checks the session only on the dashboard and setup, the admin pages, the sign-in and reset
  pages and the signed-in API. `/api/public/*`, `/api/webhooks/*`, `/api/cron/*`, `/api/internal/*`,
  `/api/marketing/*` and every public page get no session check and no `set-cookie`. Every redirect is as it
  was.
- `/get-app` is in neither `/sitemap.xml` nor `/llms.txt`. It still redirects.

## T-223 (tracking): the sign-up question, the admin's Sign-ups list, page views

- **`POST /api/auth/signup`** takes an optional `heardFrom`: the answer to "How did you hear about us?", as the
  id of one of six fixed choices: `email`, `search`, `ai`, `social`, `friend`, `other` (the ids and their words
  are in `apps/web/src/lib/signup-heard.ts`, read by the page, the server and the admin page). Anything else,
  or nothing, is kept as nothing; it is never required and never a reason to refuse. The `source` of T-189 is
  unchanged, except that a campaign tag carrying an "@" is now dropped.
- **`POST /api/auth/confirm`**, for a sign-up, writes that answer to `tenants.signup_heard_from` once, cleaned
  again (migration 62; server-only, a trigger refuses any other writer), beside the source. The two are written
  apart: one failing never loses the other, and neither stops the sign-in.
- **`GET /api/admin/signups?cursor=&limit=`** (platform admin only: 403 `FORBIDDEN` for anyone else). The
  newest businesses first, 50 a page (`limit` up to 100). The public demo business is left out.
  ```json
  {
    "items": [
      {
        "tenantId": "tnt_…",
        "name": "Harbor Lane Painting",
        "signedUpAt": "2026-12-01T08:00:00+00:00",
        "cameFrom": "newsletter / email · from example.org · first page /pricing",
        "heardFrom": "Google search",
        "testAccount": false,
        "steps": { "setup": true, "link": true, "request": false, "plan": false },
        "stepsDone": 2
      }
    ],
    "nextCursor": "2026-11-30T08:00:00+00:00"
  }
  ```
  - `cameFrom` is the one line `GET /api/admin/tenants` gives; `heardFrom` is the choice's words, or `null`.
  - `testAccount`: a free test account (`isFreeTestAccount`), as the business list marks one.
  - `steps` are worked out from rows already held (`apps/web/src/lib/signup-steps.ts`); nothing is recorded
    for them. `setup`: a service exists and the business confirmed its prices (the first two steps of its
    "Get set up" list). `link`: that list's "Share your quote link" step, by its own rule. `request`: a quote
    that is not a test (`quotes.is_test`) and was not made by the business itself (`isMadeByBusiness`).
    `plan`: a live subscription that Stripe holds (`active`, `trialing` or `past_due`, with a Stripe
    subscription id).
  - `nextCursor` is the last row's `created_at`, passed back as `cursor` for the older page; `null` when there
    is none. A `cursor` that is not such a timestamp is 400 `VALIDATION_ERROR`. A failed read is 500 `DB_ERROR`.
  - No customer's details are read or returned.
- **Page views have no route of ours.** On the marketing pages and the sign-up page only, and never on a
  laptop, the browser loads Vercel Web Analytics (`/_vercel/insights/*`, served by the host) and sends one page
  view per page: the path and the five campaign tags, nothing else of the address. No cookie, no custom event.

## T-189: templates, sign-up source, alerts

- **A service from a template** uses `POST /api/services` with the body setup sends (`servicePayload`); there
  is no new route. The list and its starting prices are built in the browser from the packs
  (`lib/service-templates.ts`).
- **`POST /api/auth/signup`** takes an optional `source`: `{ utm?: { source, medium, campaign, term, content },
  referrer?, landing?, at? }`. The server keeps only those keys, as short plain strings, the referrer as a host
  and the landing page as a path; anything else is dropped. It is never required and never a reason to refuse.
- **`POST /api/auth/confirm`**, for a sign-up, writes that source to `tenants.signup_source` once (migration
  45; server-only, a trigger refuses any other writer). A failure to write it never stops the sign-in.
- **`GET /api/admin/tenants`** items gain `cameFrom`: one line ("newsletter / email / launch · from
  example.org · first page /pricing", "came directly · first page /", or "Not recorded").
- **Alerts** have no route. The worker and the web app email `ALERT_EMAIL` (unset = off) through
  `claim_ops_alert(p_kind, p_every_seconds)` (migration 45, service role only), which returns `send` and
  `held_back`. Kinds: `quote_failed`, `worker_error`, `queue_backed_up`. The worker gains a `scheduled`
  handler (production: every 5 minutes) that reads waiting quotes and changes none.
  T-203 adds the kind `ai_busy` (counts only: busy retries, overflow calls, requests put back), raised by the
  same handler when a five-minute window has 20 busy retries or 5 overflow calls. No route and no new column.
  T-225 adds a second channel (a webhook) and five kinds (`cron_failed`, `email_failed`, `pdf_failed`,
  `dead_letter`, `ai_no_answer`): see "T-225" above.
- **The public quote's price lines**: the customer's page words an added line from the line's `source`
  (`seen` / `words`), not from `recommendationReason`, which is still sent and no longer shown.

## T-199: what a business can use, on-site quotes, a business's own address (AD-085, AD-086)

**What a business can use is one rule** (`businessAccess` / `canUse` in `packages/shared/src/access.ts`, read on
the server by `lib/access.ts`). No route checks a plan by itself. A business on a live plan has that plan's
features; a business that never had a subscription and has free quotes left has Pro's (the "free start");
anyone else has nothing that needs a plan. A read that fails answers "nothing".

On-site quotes (the app is open to every business; starting a quote in it is not):
- **`GET /api/app/bootstrap`** gains `onsiteQuotes: boolean` and `onsiteNotInPlan: { "heading": "On-site quotes
  are part of Pro", "text": "Your plan includes everything else in the app. To add on-site quotes, change your
  plan in your Qolumns account.", "button": "OK" }`. `roomScan` is now the same rule's answer. A server from
  before T-199 sends neither; the app then opens the form and the server decides.
- **`POST /api/app/quotes`** answers **403 `ONSITE_QUOTES_NOT_IN_PLAN`** for a business without on-site quotes,
  with `message` = the heading, a full stop, and the text above. Nothing is saved and nothing is counted. A
  send that already made its quote (the same `clientId`) is answered as before: nothing made is refused. (Until
  T-199 a business with no plan and no free quotes left had its on-site quote saved, not priced.)
- `403 ROOM_SCAN_NOT_IN_PLAN` (T-194) is unchanged in words; who gets it is now the rule's answer, so a business
  on the free start can scan.
- **`GET /api/app/account`**: `quoteLink` is the business's main link (its own address when it has one and can
  use it, else its quote link), and `alsoLink` is its quote link when the address is the main one, else null.
  `planName` is the plan held, and null on the free start. Still no price, upgrade or billing link.

Small additions for the "Pro" tag shown on the free start (null or absent otherwise):
- `GET /api/whatsapp/config` → `access.tag: "Pro" | null`.
- `GET /api/quotes/:id` → `roomScanTag: "Pro" | null`, beside `roomScan`.

A business's own address (`<name>.<our domain>`). Off until `NEXT_PUBLIC_OWN_ADDRESS_HOST` is set: then
`live` is false, nothing can be chosen and the public look-up answers 404.
- **`GET /api/tenant/address[?check=<name>]`** (signed in) → `{ "address": { "live", "host", "address": "bluum"
  | null, "canChoose", "later", "suggested", "links": { "main", "also": "…" | null, "quoteLink",
  "addressHostname": "bluum.qolumns.com" | null }, "planLine": "Get your own address, like bluum.qolumns.com, on
  Pro." | null, "tag": "Pro" | null }, "check?": { "name", "hostname", "state": "free" | "taken" | "invalid",
  "message": "bluum.qolumns.com is free" } }`. `check` is answered only when the business can choose. `taken`
  is another business's address, another business's current or former quote-link name, a held name, or a
  check that could not be made (never "free" on a failed read). `invalid`
  is the shape (3 to 30 characters, lowercase letters, numbers, single hyphens) and the reserved names. Limited
  to 120 a minute per business (`address_check`), failing open; over it, the usual 429.
- **`PUT /api/tenant/address`** `{ "address": "bluum" }` → the same `address` view. The business's one choice.
  **403 `PLAN_REQUIRED`** without the capability, **409 `ALREADY_CHOSEN`**, **409 `ADDRESS_TAKEN`**, **400
  `INVALID_ADDRESS`**, **409 `NOT_AVAILABLE`** while the feature is off. Written with the service role for the
  signed-in user's own business only, and logged in `own_address_changes`.
- **`PATCH /api/tenant/address`** `{ "later": true }` → the same view. "Later" on Home's card.
- **`PUT /api/admin/tenants/:tenantId/address`** `{ "address": "new-name" | null, "note?": "…" }` (platform
  admin) → `{ "tenantId", "address", "held": { "address": "old-name", "until": "<ISO date>" } | null }`. Changes
  or removes an address whatever the business's plan. The old name is held 90 days; the change is written to
  `own_address_changes` and `admin_activity_logs` (`change_address`). 403 for anyone else; 400 / 409 as above.
  `GET /api/admin/tenants` gains `slug` and `ownAddress` per business.
- **`GET /api/public/address/:name`** (public, read-only; for the Worker that serves the addresses) → `{ "slug":
  "bluum-painting", "serve": true | false }`, or **404** for nobody's address. `serve: false`: the business
  cannot use its address now, so the Worker answers with a redirect to `/quote/<slug>`. Reusable for 60 seconds
  (`s-maxage`); it reads fresh on every call.
- **`GET /api/tenant/slug?check=`** and **`PUT /api/tenant/slug`**: a name that is another business's address,
  or held, is now taken (`available: false`), and the eight newly reserved names are refused.

What the Worker on `*.<our domain>/*` answers (it is not part of the web app; `apps/worker/src/address-handler.ts`):
- `/` → the business's quote page, fetched from the main site, 200 at the address. `?…` is passed on.
- `/q/…`, `/room-model/…`, `/api/public/…`, `/_next/…`, `/brand/…`, `/photos/…`, the icons → passed through.
- any other path → **302** to the same path on the main address.
- an address whose business cannot use it, or a Worker with no `ADDRESS_PROXY_KEY` → **302** to the quote link.
- nobody's address or a reserved name → **302** to the main address. The main site not answering → **503** with
  `Retry-After: 10`.
- It never passes on `Cookie` or `Authorization`, and removes `Set-Cookie` from every answer. It sends
  `x-address-proxy-key` and `x-address-client-ip`; the web app counts its public limits against that address
  only when the key is right, and ignores both headers from anyone else.

## T-198: "Ask Qolumns" (the Help assistant) and the owner's Questions tab

The same rules as T-197's routes: every `/api/support/ask` route is the signed-in user's own business; every
`/api/admin/support/questions` route is the platform admin's. The assistant reads and answers: these routes
write one table (`help_questions`) and nothing else.

- **`GET /api/support/ask?page=/app/services`** → `{ "suggestions": [{ "entry": "services-add", "question":
  "How do I add a service?" }] }`: up to three, chosen from the business's own state. No AI is asked. Each is
  the heading of an entry in Docs/help.
- **`POST /api/support/ask`** `{ "question": "…", "conversationId": "<uuid>", "page": "/app/quotes/…" }` →
  `application/x-ndjson`, one JSON object a line, as the answer is written:
  - `{ "t": "text", "v": "…" }` for each piece of an answer in the model's own words;
  - last, `{ "t": "done", "id": "<question id>" | null, "outcome": "answered" | "not_sure" | "not_offered" |
    "broken" | "team" | "declined" | "failed" | "clarify", "text": "<the whole answer, as kept>", "actions":
    [{ "kind": "open", "href": "/app/services", "label": "Open Services" } | { "kind": "team" | "feature" |
    "problem", "label": "…" } | { "kind": "ask", "label": "<a question to ask next>" }], "rate": true }`.
  - For `not_sure`, `team` and `declined` there are no pieces: `text` is our own sentence. `failed` is "I
    couldn't answer just now." (any failure, or more than 20 seconds) with the report form offered.
  - **`clarify` (T-200): the question is asked back, not answered.** `text` is our one line ("Do you mean one of
    these? If not, tell me a little more.") and `actions` are two or three `ask` buttons, each the heading of a
    guide entry; pressing one posts its `label` as the next question. It happens for a question of one word
    with no earlier turn in the conversation (decided from the guide, no model is asked; with fewer than two
    entries that share a word with it, the model is asked as usual), and when the model's first line says
    `clarify` and names at least two entries it was given (fewer: the entries the question's words match are
    added; fewer than two even then: `not_sure`). There are no pieces, `id` is `null` and `rate` is `false`:
    **no row is written to `help_questions`, so it does not count against the daily limit** and is not in the
    owner's Questions tab. `clarify` is not a stored outcome (the table's CHECK is unchanged; no migration).
  - 400 `MISSING_QUESTION` / `TOO_LONG` (1,000 characters); 429 `DAILY_LIMIT` (60 a day per business, counted
    in the database; a count that cannot be read allows the question).
  - What the model is given: the help guide, the business's own state (plan, quotes used and allowed, its
    services, prices checked, link shared, WhatsApp connected, branding set, region, currency, the page), and,
    from a quote's page, that quote's lines, rates, quantities and where each quantity came from. Never a
    customer's name, email, phone, address, photos or message.
- **`POST /api/support/ask/:id`** `{ "rating": "yes" | "no" }` → `{ "success": true }`; 404 for a question that
  is not this business's.
- **`POST /api/support/reports`** also takes `{ "kind": "problem", "fromAssistant": "<conversation id>",
  "turns"?: [{ question, answer }], "context"? }`: "Send this to the Qolumns team". The report's words are the
  conversation as we kept it for this business (`turns` is used only when nothing was kept). The report is
  marked `from_assistant` and its questions point at it.
- **`GET /api/admin/support`** now also returns `"questions": [QuestionRow]` (newest first), and `count`
  includes the questions that need a look.
- **`GET /api/admin/support/questions/:id`** → `{ "question": {...} }`: the question, the answer, the guide
  entries used, the rating, the business and its plan, the page, the report it became, the same sitting.
  **`POST`** `{ "review"?: "guide_updated" | "nothing_to_do" | "open", "note"?: "…" }`.
- **`GET /api/admin/support/problems/:id`**: `sorting.fixTicket` is set only for a fault; `sorting.draftReply`
  for every other kind.
- **The worker's `POST /support/job`** also takes `"help": "…"` on a `support_sort` job: what the help guide says
  near the report's words (at most 9,000 characters). It is used only for the draft reply, which the worker asks
  for in a second call (`support_reply`) after the sorting is stored, and only when the kind is not a fault.
- **The phone app** uses `GET /api/support?quoteId=…` and `POST /api/support/reports` (`kind: "estimate"`) as
  they are, with its bearer token.

## T-197: Help, reports, feature requests, the support inbox

Every `/api/support` route is the signed-in user's own business (session cookie): 401 signed out; another
business's report is 404. Every `/api/admin/support` route is the platform admin's: 403 for anyone else. Errors
are `{ "error": { "code", "message" } }`; the message is written for the person to read.

**The business**
- **`GET /api/support`** → `{ "plan": "Free", "reports": [MyReport], "requests": [MyRequest], "unread": 1 }`,
  newest first. `MyReport`: `{ id, kind: "problem" | "estimate", body, choices, quoteId, isTest, status,
  statusLabel, setupHint: { line, rate, serviceId } | null, unread, createdAt }`. `MyRequest`: `{ id, text,
  status, statusLabel, createdAt }` (never who else asked or how many).
  `GET /api/support?quoteId=…` → `{ "reports": [...] }`: only the reports ON that estimate.
- **`GET /api/support/unread`** → `{ "count": 1 }` (the dot on the Help item).
- **`POST /api/support/reports`**
  - `{ "kind": "problem", "body": "…", "screenshotAssetId"?: "ast_…", "context"?: { page, quoteId, browser,
    screen, lastError } }`. The screenshot is an upload made through `POST /api/uploads/init` (an image, up to
    10 MB, the business's own). Of `context` only those keys are kept; the server adds the plan.
  - `{ "kind": "estimate", "quoteId": "qte_…", "choices": ["too_high", …], "body"?: "…", "expectedTotal"?: 750 }`.
    At least one choice; `body` is required with `other`. `expectedTotal` is recorded only.
  - → `{ "report": MyReport, "message": "Thanks, we’ve got it. You’ll see our reply here and by email." }`.
    The report is saved first; sorting follows in the worker and its failure changes nothing here.
  - 400 `MISSING_TEXT` / `MISSING_CHOICE` / `INVALID_TOTAL` / `INVALID_SCREENSHOT`, 404 `QUOTE_NOT_FOUND`,
    429 `DAILY_LIMIT` (20 reports a day per business; a count that cannot be read allows the report).
- **`GET /api/support/reports/:reportId`** → `{ "report": MyReport, "messages": [{ id, from: "business" | "team",
  body, createdAt }] }`. Opening it marks our reply as read.
- **`POST /api/support/reports/:reportId/messages`** `{ "body": "…" }` → `{ "message": {...} }`. A reply on a
  report we had closed sets it to `new` again.
- **`POST /api/support/features`**
  - `{ "text": "…" }` → `{ "step": "match", "matches": [{ id, title, summary }] }` (up to three; nothing is saved
    yet) or `{ "step": "saved", "voted": false, "message": "…" }`. The match step waits five seconds at most;
    after that, or on any failure, the request is saved as new.
  - `{ "text": "…", "voteFor": "<request id>" }` → `{ "step": "saved", "voted": true }`; 409 `ALREADY_VOTED`
    ("You’ve already asked for this."); 404 for a request that may not be offered.
  - `{ "text": "…", "different": true }` → saved as a new request.
  - 429 `DAILY_LIMIT` (20 a day per business).

**The owner (platform admin)**
- **`GET /api/admin/support`** → `{ "problems": [ProblemRow], "features": [FeatureRow], "count": 7 }`.
  Problems by priority (severity, businesses affected, age); a merged report is counted under the one it joined.
  Feature requests by votes, then by paying businesses. `?count=1` → `{ "count": 7 }` only (new items).
- **`GET /api/admin/support/problems/:id`** → `{ "problem": {...} }`: the business and plan, its words, the
  screenshot (a short-lived signed address), what was attached, the estimate cut down to line names, sums and
  the business's prices, the AI's sorting and draft fix ticket, look-alikes, merged reports, the thread.
- **`POST /api/admin/support/problems/:id`** `{ "action": … }`:
  `reply { body }` · `status { status }` (not `fixed`) · `fixed { message?, confirm }` (`confirm: false` →
  `{ "preview": { businesses, subject, html } }`; `true` sets every attached report to fixed and tells each
  attached business once → `{ ok, businesses, emailed }`) · `merge { into }` · `unmerge` · `approve { approved }`
  · `note { note }` · `sort` (one more try).
- **`GET /api/admin/support/features/:id`** → `{ "feature": {...} }` with the businesses that asked and their
  own words. **`POST`** `{ "action": … }`: `rename { title?, summary? }` · `status { status }` (not `shipped`) ·
  `shipped { confirm }` (preview, then set and email every business that voted, once) · `merge { into }` ·
  `split { voteId }`.

**The worker** (the web app's bearer token, like `/process`)
- **`POST /support/job`** `{ "kind": "support_sort" | "feature_title", "id": "…", "mode"?: "queue" | "wait" }` →
  202. `queue`: the job goes on the quote queue (production). Otherwise it runs after the answer is sent
  (`wait` answers with the outcome). A job is tried once and acknowledged whatever happened.
- **`POST /support/match`** `{ "words": "…" }` → `{ "success": true, "matches": [{ id, title, summary }] }`.
  Empty on any failure.

## T-196: won this month, the phone's notifications, the time zone

- **`GET /api/app/bootstrap`** gains `won`: `{ "headline": "Won this month: $12,400 from 7 jobs" | null,
  "onSite": "Plus $3,200 from 2 estimates you made on site." | null } | null`. The sentences are written by the
  server in the business's currency, the same ones Home shows (`packages/shared/src/won.ts`). `won` is null
  before the business's first accepted estimate, and when there is nothing to say this month; `headline` is null
  for a business that only quotes on site (its `onSite` then has no "Plus"). Optional query `?tz=<IANA name>`:
  the phone's time zone, kept the first time when the business has none.
- **`/api/app/push-token`** (session cookie or bearer; every row is the signed-in user's own):
  - `GET` → `{ "prefs": { "newRequest": true, "accepted": true, "question": true }, "registered": false }`
  - `PUT { "token": "ExponentPushToken[…]", "platform": "ios" | "android" }` registers this phone or refreshes
    it; a phone another user had signed in on moves to this user. A new phone starts with the user's switches.
    Same answer as `GET`. 400 `INVALID_TOKEN`, `INVALID_PLATFORM`. The user and business written are always
    the signed-in ones; anything else in the body is ignored.
  - `PATCH { "newRequest"?, "accepted"?, "question"? }` sets switches on every phone of the user. 400
    `INVALID_SWITCH`, `NO_CHANGE`; 409 `NO_DEVICE` when no phone is registered yet.
  - `DELETE { "token" }` forgets this phone (sign-out). Only the caller's own row can be deleted.
- **`POST /api/tenant/time-zone { "timeZone": "Europe/London" }`**: the dashboard reports the browser's zone;
  only the first one is kept. 400 `INVALID_TIME_ZONE`. `{ "ok": true, "kept": boolean }`.
- **Notifications have no route of their own.** They are sent beside the business's emails for three events
  and nothing else (`packages/shared/src/push.ts`): a customer's new request (the worker after pricing, a
  request held at the plan limit, a request that could not be priced), an accepted estimate
  (`POST /api/public/quotes/:id/accept`) and a question from "Ask a question"
  (`POST /api/public/quotes/:id/feedback` with `feedbackType: "feedback"`; a review request does not notify).
  Body: one sentence (customer name, service name or total). Data: `{ quoteId, event }`. Never the customer's
  message, address, phone or email. A failed send is logged with the quote id and counts, and never changes any
  route's answer. Settings: `EXPO_ACCESS_TOKEN` (optional, web and worker).

## T-202: the test estimate ("Try it yourself") and the "Share your quote link" tick

**A test request is marked from the business's own session, never from a web address.** T-150's test link
(`/quote/<slug>?test=<token>`, `POST /api/onboarding/test-link`, `testToken`) is gone.

- `GET /api/test-estimates` (signed in) →
  `{ "canStart": true, "reason": null, "limit": 5, "used": 1, "availableAt": null, "url": "/app/try-it", "now": "<ISO>" }`.
  May this business start a test now? `reason` is `"no_service"` (no service switched on) or `"limit"` (5 made in
  the last 24 hours; `availableAt` is when the next one frees up: the oldest of the five plus 24 hours). It
  changes nothing and gives out no code. `now` is the server's clock, for `GET /api/onboarding/test-quote?since=`.
  401 without a sign-in.
- Page `GET /app/try-it` (under `/app`, so the sign-in guard covers it; outside the dashboard's frame): the
  signed-in business's own request form, full screen, in test mode. Its address carries nothing. At the limit, or
  with no service switched on, it says so instead of showing the form.
- `POST /api/public/quotes` takes **`ownTest: true`** (sent only by the form on `/app/try-it`). The request is a
  test (`quotes.is_test = true`, outside the plan as before) **only if the request also carries the signed-in
  session of a user of the business the `tenantKey` belongs to** (the dashboard's cookie; a bearer sign-in counts
  too). Otherwise:
  - `ownTest` with no session, with another business's session, or with any value but `true` →
    **403** `TEST_NOT_SIGNED_IN` ("A test request can only be sent from your own dashboard. Sign in, then start it
    again from Home."). Nothing is saved: it is never taken as a real, counted request.
  - `testToken` (a tab left open on the old test link) → **403** `TEST_LINK_INVALID` ("This test link no longer
    works. Start a new test from your dashboard."), whatever else is sent.
  - the sixth test in 24 hours → **429** `TEST_LIMIT_REACHED` with `error.availableAt` (ISO). The page writes the
    time in the reader's own time zone.
  - the count could not be read → **503** `TEST_NOT_STARTED`.
  - A session without `ownTest` changes nothing: a signed-in business sending an ordinary request makes a real,
    counted one. `source.ownTest`, `source.test`, `source.isTest` and `source.is_test` are stripped, as before.
  - The day's count is taken in one step in the database (`claim_test_estimate`, migration 51) and given back
    (`release_test_estimate`) when the request is not saved (any answer but 200).
- `POST /api/public/leads` takes `ownTest` under the same rule: with the session → `{ "skipped": true }` (a test
  is never an unfinished request, and nothing is counted); without → 403; `testToken` → 403.
- `DELETE /api/quotes/:quoteId` (signed in) → `{ "deleted": true }`. **Only the business's own test.** A real
  quote → **409** `NOT_A_TEST`; another business's quote or an unknown id → 404; 401 without a sign-in. Removes
  the stored files (photos, their small copies, the PDF), their `assets` rows, the quote (logs, amendments,
  approval links and the push log cascade) and its `quote_requests` row. `tenants.test_estimate_times` is not
  touched: a deleted test still counts as one of the day's five.
- `GET /api/onboarding/test-quote?since=` is unchanged (setup's last step reads the test it is waiting for).
- `GET /quote/:slug` reads nothing from its address and records nothing: `?test=` and `?own=1` are ignored, and
  **`tenants.quote_link_first_visit_at` is no longer written**.
- `POST /api/tenant/share-event` takes `{ "event": "copied" | "shared" | "qr" }` (400 `INVALID_EVENT` otherwise;
  signed in only, cookie or the app's bearer). Each sets `tenants.quote_link_copied_at` once. The phone app calls
  it from "Copy link" and "Send the link" on its quote link screen; the dashboard sends `qr` when the QR code is
  downloaded.
- **"Share your quote link" is done** when `quote_link_copied_at` is set, or `quote_link_first_visit_at` is set
  (a business ticked by a visit before T-202 stays ticked), or the business has a real customer request (not a
  test, not a quote made in the app): `quoteLinkShared` in `apps/web/src/lib/setup-checklist.ts`, read by Home and
  by the help assistant's state.

## T-201: change password, Analytics, the benchmarks switch, the WhatsApp page
- `GET /api/tenant` returns `tenant.customerReminder` (boolean; true unless the business switched the reminder to
  its customers off). `PUT /api/tenant` accepts `customerReminder`: only `true` or `false` (**400**
  `INVALID_INPUT` for anything else; nothing is written). The reminder is sent by the daily job `GET /api/cron/reminders`
  (Vercel Cron; until T-225 it was a pass of `GET /api/cron/lifecycle`), which leaves out every quote of a
  business with it off.
- `POST /api/auth/change-password` `{ "currentPassword", "newPassword", "confirmPassword" }`. Signed-in only
  (**401** `UNAUTHORIZED` otherwise). Limited like log-in (by address and by the account's email) before anything
  is checked. **400** `VALIDATION_ERROR` when the current password is missing, the new one breaks sign-up's rules
  (8 characters at least, 72 bytes at most), the two new ones differ, or the new one equals the current one.
  **400** `WRONG_PASSWORD` ("Your current password is not right.") when the current password does not log in:
  it is checked on the server, with a client that keeps no session, before anything changes. `{ "ok": true }`
  when changed; the caller's session keeps working. The email address is not changed by any route.
- `GET /api/analytics` → `metrics` leaves setup tests (`is_test`) out of every figure. `quotesSent` is new: every
  quote that reached the customer, declined and expired ones included. `quotesViewed` is every quote that was
  opened (a `viewed_at`, or a status that implies it), whatever happened next. `conversionRate` is
  `quotesAccepted ÷ quotesSent`. `quotesPaid` is still answered; no page shows it while `PAYMENTS_LIVE`
  (`packages/shared/src/quote-status.ts`) is false. The rules: `apps/web/src/lib/analytics-metrics.ts`.
- `GET /api/tenant` and `PUT /api/tenant` → `tenant.benchmarksOptIn: boolean` (`PUT` already took
  `benchmarksOptIn`). It is `tenants.benchmarks_opt_in`: on for a business created after migration 50.
  `GET /api/learning/benchmarks` is unchanged: a business that is off gets `{ optedIn: false, benchmarks: [] }`
  and is in nobody's figures.
- `GET /api/whatsapp/config` → `connect.open: boolean` and `connect.soon: { mark, title, text, meanwhile, link }`.
  `open` is false while quotes inside WhatsApp are not live (the plan line's `live`,
  `apps/web/src/lib/marketing/plan-claims.ts`), unless `WHATSAPP_CONNECT_OPEN` names the business (a
  comma-separated list of business ids, or `all`) or, outside production, Meta is stood in for
  (`WHATSAPP_GRAPH_BASE_URL`). A business that is not connected and not open sees "Coming soon" on its WhatsApp
  page. The connect routes themselves are unchanged.

## Account routes (T-173)
The browser does not call Supabase's auth directly. All answer `{ "ok": true }` or the standard error envelope.
- `POST /api/auth/signup` `{ "email", "password", "businessName", "plan"?, "source"?, "heardFrom"?, "turnstileToken"?, "website"? }`
  (`source`: T-189; `heardFrom`: T-223, one of six ids or left out).
  Makes the unconfirmed account and emails its confirmation link through Postmark. The answer is the same when
  the address already has an account (that address is emailed "You already have an account"). 400 for a bad
  email, a password under 8 characters or no business name; 503 `EMAIL_NOT_SENT`.
- `POST /api/auth/login` `{ "email", "password" }`. Sets the session cookies. 401 `INVALID_LOGIN` (the same for a
  wrong password and an unknown address); 403 `EMAIL_NOT_CONFIRMED`.
- `POST /api/auth/forgot-password` `{ "email" }`. Emails a reset link if the address has an account; the answer
  is the same either way.
- `POST /api/auth/confirm` (a form post: `type` = `signup` | `recovery`, `token_hash`). Uses the link from an
  account email and answers **303**: to `/app` or `/reset-password`, or to `/login?notice=link-expired` /
  `/forgot-password?notice=link-expired`. It is the button on `/auth/confirm`; opening that page uses nothing up.
- `POST /api/auth/reset-password` `{ "password" }`. Signed-in only (the reset link signs the person in). 401 otherwise.
- `/api/admin/*` and `/admin` need the role `admin`, which no sign-up has (`lib/roles.ts`; migration 43).

## Room scan models (T-193, AD-076)

- `POST /api/app/room-models` (signed in, the app). Body `{ sizeBytes }` (whole bytes, at most 40 MB). Answers
  `{ modelId, uploadUrl }`: a signed PUT for exactly that size of `model/vnd.usdz+zip`, at
  `<tenant>/room-models/<modelId>.usdz`. The app puts `modelId` on the room in the quote's `scan`.
- The scan (`AppCreateQuoteRequest.scan`, `RoomScanPayload` version 1) may now carry, per wall and opening,
  `start` and `end` (`[x, z]` metres on the floor plane), and per room `ceilingHeightM` and `modelId` (a UUID).
  Each is optional; a bad one is left off and the sizes still count.
- The address of a model, `{ url }` signed for 10 minutes, only for a model in that quote's own scan (404
  otherwise): `GET /api/quotes/:quoteId/room-models/:modelId` (signed in, the quote's tenant);
  `GET /api/public/quotes/:quoteId/room-models/:modelId?token=` (the quote's token, not expired);
  `GET /api/public/approval/:token/room-models/:modelId` (an approval link that can still approve). The two
  public ones are limited to 30 a minute (`room_model`).
- Responses that now carry the scan: `QuoteDetailResponse.roomScan` and `AppQuoteView.roomScan` (`RoomScanView`;
  the app's also has `modelUrls`, by model id), `QuoteViewResponse.roomScan` (`CustomerRoomScanView`: no
  wall-by-wall list), the approval summary's `roomScan` and `roomModelPath`. `AppBootstrapResponse.region.unitSystem`
  is new.

## Room scan areas, rescan, plan (T-194, AD-077)

- A scanned room is an **area**: `RoomScanRoom.roomsCovered` (a whole number 1 to 40; absent = 1) and its `name`.
  `room_count` is filled with the rooms covered summed across the areas.
- `POST /api/app/quotes` with a `scan`, and the rescan below, answer **403 `ROOM_SCAN_NOT_IN_PLAN`** when the
  business's plan has no room scan (Pro and Business have it). `AppBootstrapResponse.roomScan` says which.
- `POST /api/app/quotes/:quoteId/scan` (signed in). Body `{ area, index? }`: `area` is a `RoomScanRoom` (with
  `modelId` when its model was uploaded); `index` replaces that area, none adds one. Only a quote made in the app
  (`source_json.type = 'app'`), not approved (status `pending_review` or `awaiting_clarification`, no `approved_at`;
  409 `INVALID_STATUS` otherwise). The quote is queued and priced again. Answers `{ success }`.
- `GET /api/app/room-models/:modelId` (signed in): `{ url }` signed for 10 minutes, for a model in the business's own
  folder (the app's "View in 3D" before the quote is sent).
- `/room-model#src=<signed url>&name=<area>`: the 3D viewer page the app opens; only addresses on our storage or the
  site itself are opened.
- `TakeoffEntry.scanMeasure` on a line the scan priced. `RoomScanView.pricing` (`kind`, `lines`, `sentence`),
  `AppQuoteView.roomScan.canScanAgain`. Per area the views now carry `roomsCovered`, `wallLength` (was `perimeter`),
  `wallLengthLessDoors`, `tallestWall`, lettered `walls`, `smallReturns`; totals carry `areas`.
  `CustomerRoomScanView` is `{ rooms: [{ name, roomsCovered, figures, planSvg?, modelId? }], priced }`.

## Security notes
- Quote view tokens have an expiry (`tokenExpiresAt`). Expired tokens return 403.
- Future hardening: Consider HMAC-signed tokens for quote view URLs to prevent enumeration.

⸻

Public APIs (Widget + Quote View)

POST /api/public/uploads/init

Create upload intent and get signed upload URL(s) for direct upload (PUT).
Request:

{
  "tenantKey": "tnt_abc123",
  "files": [
    { "fileName": "kitchen.jpg", "contentType": "image/jpeg", "sizeBytes": 234234 },
    { "fileName": "spec.pdf", "contentType": "application/pdf", "sizeBytes": 734234 }
  ]
}

Response:

{
  "uploads": [
    { "assetId": "ast_1", "uploadUrl": "https://...", "method": "PUT" },
    { "assetId": "ast_2", "uploadUrl": "https://...", "method": "PUT" }
  ]
}

Small photo copies (T-172). A photo's entry in `files` may carry `"small": { "contentType": "image/webp", "sizeBytes": 23456 }`:
the small copy the browser made of it (longest side 480 px). When that is declared as `image/webp` or `image/jpeg` and
at most 204,800 bytes, the photo's entry in `uploads` also carries `"smallUploadUrl"`, a signed PUT address for the
copy, at a key derived from the original's (`<key>.small`). Otherwise there is no `smallUploadUrl`; the photo itself
is accepted as before. `small` is optional and a client that does not send it (the mobile app, SMS and WhatsApp
intake, any older page) works unchanged. A small copy is not an asset: it has no row, counts toward no limit and is
never read by the AI. File size limits, the file count and the rate limit are unchanged.

Before a small copy is served, the server reads its first bytes and its size from storage: it must start as a WebP
or a JPEG and be within the limit. A copy that is missing or fails is never served; the original is.

Vision copies (T-224) were removed in T-225: the route no longer takes `"vision"` in a photo's entry and never
answers `"visionUploadUrl"`. An older page that still sends `vision` is not refused; the key is ignored.

POST /api/public/quotes

Create quote request (widget submission). Stores submission and enqueues job.
Request:

{
  "tenantKey": "tnt_abc123",
  "serviceId": "svc_cleaning",
  "customer": { "name": "Sam", "email": "sam@email.com", "phone": "+44..." },
  "job": {
    "address": "Optional",
    "postcodeOrZip": "SE1 1AA",
    "answers": [
      { "fieldId": "rooms", "value": 3 },
      { "fieldId": "urgency", "value": "standard" }
    ]
  },
  "assetIds": ["ast_1", "ast_2"],
  "source": { "type": "widget", "pageUrl": "https://client.com/quote" }
}

Response:

{
  "quoteId": "qte_123",
  "status": "queued",
  "quoteViewUrl": "https://app.yourdomain.com/q/qte_123?token=...",
  "tokenExpiresAt": "2026-02-25T12:00:00Z"
}

GET /api/public/quotes/:quoteId

Returns data for hosted quote view page (no auth, token required).
Query or header should include token, v1 uses query for simplicity:
	•	GET /api/public/quotes/qte_123?token=...
Response:

{
  "quoteId": "qte_123",
  "status": "sent",
  "documentType": "instant_estimate",
  "business": { "name": "Acme Services", "logoUrl": "https://..." },
  "customer": { "name": "Sam" },
  "pricing": { "currency": "GBP", "total": 180, "taxLabel": "VAT", "taxAmount": 30 },
  "breakdown": [{ "label": "Base service", "amount": 150 }],
  "notes": { "assumptions": [], "exclusions": [] },
  "validUntil": "2026-02-10",
  "assets": [{ "assetId": "ast_1", "type": "image", "viewUrl": "https://...", "smallUrl": "https://...&size=small" }],
  "actions": {
    "acceptUrl": "https://app.yourdomain.com/q/qte_123/accept?token=...",
    "payUrl": "https://app.yourdomain.com/q/qte_123/pay?token=..."
  }
}

T-146 additions to this response:
	•	`review`: `{ "state": "estimate" }` until the business approves, then `{ "state": "quote", "approvedAt": "…" }`. The page reads "This is an estimate based on your photos and details. {business} will review and confirm it." or "Reviewed and confirmed by {business}."
	•	`estimateRange`: `{ "low", "high" }` only on an unreviewed estimate with uncertain quantities. No label.
	•	`provisional` while `pending_review`: only when the engine measured a range. A flat price shows no number until it is approved.
	•	`pricing` NEVER carries `estimate` (grade/label/description), and `takeoff[]` rows carry no `evidence`. Both are business-only (`GET /api/quotes/:id`).
	•	T-171: `read?: string[]` is what was read or measured for the quote, in the customer's terms, a sentence each (`"From your tank's rating label: 50 gal, Natural gas"`, `"From your photos: about 919 sq ft (Exterior walls)"`). Only what is in the quote: a label reading the customer confirmed or that was used as read, a quantity a priced line took from photos or a scan. Never an amount, never the words read off a label, never a word of `customer-language.ts`. Absent when there is nothing, and withheld (like `takeoff`) while the price is a range. The customer's quote page draws these and no longer draws `takeoff` rows; `takeoff` is still returned for other readers.
	•	The token may be the current link or the one issued before approval (`quotes.previous_token_hash`). The same applies to accept, decline, feedback, pdf and asset routes. T-157: or any earlier link of the quote (`quotes.link_token_hashes`), see "T-157 quote actions" below.

POST /api/quotes/:quoteId/approve (T-146, dashboard cookie or app Bearer)
The business approves a quote awaiting its review. The quote is marked approved (`approved_at`/`approved_by`) and sent, and the customer is emailed a fresh link. The link they already hold keeps working.
200: `{ "status": "sent", "emailed": true|false, "emailError?" }`
400 `INVALID_STATUS` (not `pending_review`), 400 `NOT_PRICED` (lead held at the plan limit, price it first), 400 `WORDING_NEEDS_EDIT` (T-148: the unedited generated wording has banned customer words that only deleting the scope would remove; edit it first), 409 `ALREADY_SENT` (a second tap), 404 for another tenant's quote.
T-148: approving an unedited quote (`version` 1) first removes banned customer words from its generated wording and saves the result (`content_json`, plus `pricing_trace_json.wordingRepair`). An edited quote is sent as written.
`PATCH /api/quotes/:id` with `sendToCustomer: true` also counts as approval. A held quote's first send emails "Your quote from …", not "Updated quote".
T-156: every approval records how in `quotes.approved_via`: `dashboard` (cookie), `app` (Bearer), or `email_link` (below, with `approved_by` null). `approved_at` is when.

**One-tap approval from the review email (T-156, AD-041)**

The worker's "Review and approve: {customer} - {service} - {price}" email has an **Approve & send** button linking to `GET /approve/{token}`, plus "Open in dashboard to edit". A test request from setup has the subject prefixed "[Test] " and a banner at the top; demo requests send no email.
- **The token:** 43 URL-safe characters (256 random bits), one per email, in `quote_approval_tokens` (migration 37).
  - Only its sha256 is stored. It's bound to one quote and one tenant, expires after 72 hours, and works once.
  - A newer review email for the same quote replaces it (`invalidated_reason = 'replaced'`).
  - A database trigger invalidates it when the quote's status, version, pricing or wording changes by any route (`quote_changed`).
  - It approves its own quote and nothing else. It is not a session.
- `GET /approve/{token}` (page, no login): shows the business, customer, service, price or measured range, and scope summary. **Opening it never approves.** Headers: `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex, nofollow`, `Cache-Control: no-store`.
  - **T-183: while the link can still approve, the page shows what the price is judged by, in this order:** warnings ("Check the service", "Customer also asked for", "Worth checking"); every price line with its amount and where its quantity came from; on a combined quote each service's subtotal; tax; the one total; the customer's photos as small pictures; then the one button. The page and the review email are drawn from one result, `approvalDetail()` (`packages/shared/src/approval-detail.ts`). A used, replaced or expired link shows the short summary only.
  - **Where a quantity came from** is stored on each price line as `source` (`photos`, `label`, `answer`, `scan`, `details`, `calculated`, `fixed`, `words`, `choice`; `packages/shared/src/quantity-source.ts`), on the main service's lines and on a section's. A line the business typed or changed in the editor has none. The business reads it as "Measured from photos", "The customer's answer", "Your fixed price" and so on; a quote priced before T-183 is read from its takeoff.

GET /api/public/approval/:token/photos/:assetId (T-183; no auth; the token is the credential)
- One of the customer's photos for the approval page. `?size=small` serves the small copy when the photo has one (T-172).
- **302** to a signed storage address that lasts 5 minutes (`Cache-Control: private`, `Referrer-Policy: no-referrer`). Uploads stay private; there is no public address.
- Served only while the link can still approve (not used, replaced, expired or pressed too often), and only for a photo that is on the link's own quote's request and is an image of the link's own tenant. **Everything else is 404**, the same answer as a photo that does not exist.
- Opening a photo is not a press: nothing is counted against the link and nothing changes.
- Rate limit: scope `approval_photo`, 120 a minute per address and per link.
- The link's row is read fresh on every call (`noStore()`): a GET handler's database read is otherwise kept and reused by Next.

POST /api/public/approval/:token (no auth; the token is the credential)
- Rate limits:
  - per IP and per link: scope `approval_link`, 10 and 5 a minute (Upstash; fails open without it);
  - plus at most 10 presses per link, counted in the database, which holds without Redis.
- It ignores any body: the quote and tenant come from the token's own row. It then calls the same `approveQuote` as the dashboard and app, so the status guard, wording repair, customer email and kept customer link all behave the same.
- Response: `{ "outcome", "title", "body", "dashboardPath?", "emailed?" }`.
- Status by outcome:
  - 200 `approved` (`emailed: false` when the customer has no email address or email is off);
  - 409 `already_approved` (a second press, or approved elsewhere; nothing changes);
  - 410 `link_expired` (expired, replaced or invalidated);
  - 409 `not_awaiting` (declined, expired or withdrawn);
  - 400 `wording_needs_edit` (T-148);
  - 400 `not_priced` (held at the plan limit);
  - 429 `too_many` or `RATE_LIMITED`;
  - 404 `not_found` (unknown token, or a token whose tenant doesn't own the quote).
- No GET (405). Logs carry the quote id and outcome only.

Services: `POST /api/services` and `PATCH /api/services/:id` accept `autoSend: boolean` ("Send automatically", default false) and, from T-147, `holdUntilApproved: boolean` ("Hold until I approve", default false). Both off is the default mode, "Show the estimate, then I confirm it". Setting one clears the other. Unless auto-send is on, the worker holds every quote that would have been sent (`pending_review`) and emails the business "Review and approve: …". Quotes created in the business's own app send no such email.

T-148 customer wording repair:
	•	Every AI-generated text in the public payload (`notes.scopeSummary`, `notes.assumptions[]`, `notes.exclusions[]`, `notes.notes`, `signalRecommendations[].workDescription|costBreakdown|evidence`, `crossServicePricing[].reason|note|extractedDetails[]`) passes `shared/customer-language.ts`. The worker repairs it before storing: one rewrite call when the guard trips, then removal. Text the business typed is kept as written.
	•	`pricing_trace_json.wordingRepair` (`WordingRepairRecord`: path, found, rewriteCalled, rewriteError?, rewritten[], removed[], unresolved[]) is business-only: `GET /api/quotes/:id` and the trace page. The public API never returns it.

T-147 show, then confirm (supersedes the T-146 default; AD-035):
	•	The worker records why a `pending_review` quote is waiting in `quotes.review_hold`: `shown` (default mode: the customer already sees the estimate), `held` (service set to hold, or a quote the business created in its app), `check` (validation, quality gate, send-guard, the service's own review rule, or, from T-148, generated wording the repair could not clean). `NULL` on older rows and plan-limit lead holds. Only `shown` with a price above zero is shown early (`isShownEarly`, `shared/review-mode.ts`).
	•	`GET /api/public/quotes/:quoteId` for a shown-early quote: `status` stays `pending_review`; `review` is `{ "state": "estimate", "confirmationPending": true }`; `pricing`, `breakdown`, `takeoff` and `notes` (scope, assumptions, exclusions) carry the real figures; `estimateRange` is present only when the engine measured a range; no `provisional`; `acceptQuoteEnabled` is `false`. Every other `pending_review` quote is returned exactly as under T-146 (pricing zeroed, `provisional` only for a measured range).
	•	Viewing never moves a quote off `pending_review`. The first view after approval still records `sent` → `viewed`, even if the customer opened the estimate earlier.
	•	`POST /api/public/quotes/:quoteId/accept` returns 400 `INVALID_STATUS` until the business approves.
	•	`POST /api/public/quotes/:quoteId/feedback` accepts `feedbackType: "feedback"` (Ask a question) on a shown-early quote and leaves the status at `pending_review`. `approval_request` is still 400 there.
	•	After `POST /api/quotes/:quoteId/approve` the same link returns `review.state = "quote"` with `acceptQuoteEnabled` back to the tenant setting.
	•	Emails: a shown-early quote sends the customer "Your estimate from {business}" at once (worker, Postmark tag `estimate-customer`), saying the business will confirm. "Your quote from {business}" still goes on approval. The business "Review and approve" email gained the one-tap button and the hold line in T-156.

POST /api/public/quotes/:quoteId/accept

Marks quote accepted.
Request:

{ "token": "..." }

Response:

{ "status": "accepted", "acceptedAt": "2026-01-25T12:00:00Z" }

POST /api/public/quotes/:quoteId/pay/init

Creates Stripe checkout session if enabled and returns Checkout URL.
Request:

{ "token": "..." }

Response:

{ "checkoutUrl": "https://checkout.stripe.com/..." }


⸻

Dashboard APIs (Tenant + Config + Quotes)

GET /api/me

Returns current user and tenant context.
Response:

{ "userId": "usr_1", "tenantId": "tnt_1", "role": "admin" }

GET /api/tenant

Tenant settings summary.
Response:

{
  "tenantId": "tnt_1",
  "name": "Acme Services",
  "currency": "GBP",
  "tax": { "enabled": true, "label": "VAT", "rate": 0.2 },
  "serviceArea": { "mode": "postcode_allowlist", "values": ["SE1", "SE2"] }
}

PUT /api/tenant

Update tenant settings (currency, tax, service area).
Request:

{
  "currency": "GBP",
  "tax": { "enabled": true, "label": "VAT", "rate": 0.2 },
  "serviceArea": { "mode": "county_state", "values": ["Kent"] }
}

Response:

{ "ok": true }

T-157 quote actions that always work (dashboard cookie or app Bearer unless marked public; AD-042):
	•	**One rule per action**, in `packages/shared/src/quote-status.ts`, read by the button and by the route it calls:
		- Send again (`POST /api/quotes/:id/resend`): `sent`, `viewed`, `revised`, `expired`, and the customer has an email address. Otherwise 400 `INVALID_STATUS` or 400 `NO_EMAIL`; then 503 `EMAIL_NOT_CONFIGURED`. Every check runs before anything is written. A change made while sending → 409 `INVALID_STATUS`. A revised quote stays `revised` (`statusAfterResend`); anything else becomes `sent`.
		- Copy link (`POST /api/quotes/:id/link`) and Download PDF (`POST` and `GET /api/quotes/:id/pdf`): `sent`, `viewed`, `feedback_received`, `revised`, `accepted`, `paid`, `expired`. Otherwise 400 `INVALID_STATUS` (new on the PDF routes; the link route used to refuse `feedback_received` and `revised`).
		- Text link (`POST /api/sms/send-quote`): `sent`, `viewed`, `feedback_received`, `revised`, `expired` (unchanged), and an active SMS number (400 `SMS_NOT_CONFIGURED`). It now leaves a `revised` or `feedback_received` quote in that status instead of setting `sent`.
		- Edit (`PATCH /api/quotes/:id`): unchanged (not `accepted`, `paid`, `generating`, `queued`, `failed`).
	•	`GET /api/quotes/:quoteId` also returns `smsActive: boolean` (the tenant has an active row in `sms_configs`). The quote page shows "Text link" only when it is true.
	•	**What the AI understood and the customer's photos (T-169).**
		- `GET /api/quotes/:quoteId` also returns `photos: [{ id, url }]` (the customer's photos in the order sent; `url` is the path `/api/quotes/:quoteId/photos/:assetId`, never a storage address) and `understanding: { photos[], words[], alsoNoted[], asked[], checks[], checksBeforeChange }` (`QuoteUnderstanding` in `@qolumns/shared`). Each list item is `{ text, detail? }`; `asked` items are `{ question, answer | null }`. Every list can be empty; nothing is padded. **`checks` is always empty and `checksBeforeChange` always false today:** "Worth checking" is switched off (`SHOW_WORTH_CHECKING` in `apps/web/src/lib/quote-understanding.ts`) and the checker's log is not read for this route. When it is on, `checks` are the descriptions from the newest quote checker run for that quote that found something (`quote_validation_logs`, read for the caller's tenant only); `checksBeforeChange` is true when the quote's total is no longer the total the checker read. The checker's `found`, `expected` and suggested fix are never returned.
		- `GET /api/quotes/:quoteId/photos/:assetId` → 302 to a signed storage address that lasts 300 seconds (`Cache-Control: private`). 401 signed out. 404 `NOT_FOUND` when the quote is another tenant's, the asset is not one of that quote's request, the asset row is another tenant's, or it is not an image: the same answer as an id that does not exist. 503 `STORAGE_UNAVAILABLE` when storage is not configured. Neither the key nor the signed address is logged.
		- T-172: each entry of `photos` also has `smallUrl` (the same path with `?size=small`). `GET /api/quotes/:quoteId/photos/:assetId?size=small` and `GET /api/public/assets/:assetId?token=…&size=small` answer with the photo's small copy when it has one that passes the server's check, and with the original when it has not (a photo uploaded before T-172). Sign-in, tenant and token checks are the same for both sizes; both answer with a signed address. A public quote's `assets[]` carry `smallUrl` for photos.
		- `GET /api/quotes` items carry `photoUrl` (the first photo's path, or null).
		- Nothing here writes: no route in this ticket changes a quote, a price or the checker's log.
	•	**Links.** Every route that hands out a link still makes a new token (raw tokens are never stored), but the replaced one keeps working: a database trigger (migration 38) puts the old `quote_token_hash` at the front of `quotes.link_token_hashes` (no duplicates, the newest 10). All public token routes (`GET /api/public/quotes/:id`, accept, decline, feedback, pdf, clarify, assets) accept the current link, `previous_token_hash`, or any hash in that list. Expiry is unchanged: `token_expires_at` covers every link of the quote (410 `TOKEN_EXPIRED`).
	•	`POST /api/quotes/:quoteId/feedback/:feedbackId/answered` ("Mark as answered") → `{ "feedbackId", "feedbackStatus": "acknowledged" | "resolved", "quoteStatus", "pendingLeft" }`. Sets a pending question (or an old review request) to `acknowledged`. When the quote is `feedback_received` and nothing is pending, it goes back to `viewed`. Scoped to the signed-in user's tenant and to that quote: any other id is 404 `NOT_FOUND`. 401 when signed out. Pressing twice is harmless.
	•	`PATCH /api/quotes/:quoteId`:
		- `sendToCustomer: true` on a quote the customer already had (`sent`, `viewed`, `feedback_received`, `revised`) gives `revised`; it used to flip `revised` back to `sent`. A first send is still `sent`.
		- with `sendToCustomer: true` every pending `quote_feedback` row of the quote becomes `resolved`, not only `feedbackId`. A plain save still resolves only `feedbackId`.
		- T-204: `answerToCustomer` (optional plain text, cut at 2,000 characters) is the business's answer to the customer's pending question. It is used only with `sendToCustomer: true` and only while a `quote_feedback` row is `pending`; otherwise it is ignored. It is kept as one more entry of that save's `quote_amendments.changes_json` (`{ field: "answer_to_customer", path: <the question's id>, before: <the question>, after: <the answer>, type: "added" }`, no new column) and shown in the customer's email above the price.
		- each `pricing_json.breakdown[].amount` is rounded to 2 decimals (`roundMoney`: half away from zero) and `subtotal` is the sum of the rounded lines. Tax and total as before. `breakdown` must be an array (400 `INVALID_REQUEST`).
		- a line whose amount changed while its label is still exactly the engine's generated label loses that label's maths ("Exterior walls  £18 x 34.6(Sqm)" → "Exterior walls"). A label the business typed or changed is never rewritten.
		- the minimum charge (T-165, `editedBreakdown`): a `breakdown` entry with `kind: "minimum"` asks to keep the quote's minimum. The server ignores its `amount` and `minimumCharge`: it takes the minimum stored on the quote and works the top-up out again from the lines sent, so lines + entry = the minimum. It stores no entry when the lines total the minimum or more, when none was sent (the business removed it), or when the stored quote carries none (a quote without a minimum never gets one). Only the marker counts in what is sent; an unmarked line is a line.
	•	**The minimum charge (T-165).** `pricing.breakdown` in `GET /api/public/quotes/:quoteId` and `GET /api/quotes/:quoteId` may hold one entry `{ "label": "Minimum charge applied", "amount": 25, "kind": "minimum", "minimumCharge": 400 }`: the top-up to the business's minimum charge. Clients show it as the note "Minimum charge of $400.00 applied" above the total, never as a line (`splitMinimum`, `minimumChargeNote` in `@qolumns/shared`). `GET /api/onboarding/test-quote` returns `lines` without it and `minimumCharge` (number or null) beside them. `pricing.notes` no longer carries the sentence.
	•	`GET /api/public/quotes/:quoteId` (public) also returns `questionPending: true` while a question from the customer is unanswered. `POST …/accept` and `POST …/decline` (public) are allowed in `sent`, `viewed`, `revised` and `feedback_received`, as before; the page no longer hides them after a question. A second question while one is open is still refused (400 `INVALID_STATUS` from `feedback_received`).
	•	**Emails to the business** (quote accepted, customer question, quote declined, plan limit, held lead, and the worker's new-quote and review emails) go to `tenants.notification_email` when set, otherwise to the account email of the tenant's first user. The demo business gets none. The same address is the `Reply-To` on customer emails (worker, approve, edit and send, send again, reminder). Before T-157 the three public routes sent nothing unless the setting was filled, and the worker ignored the setting.
	•	**Sender name (T-159).** Every email's From header is built by `emailFromHeader` in `packages/shared/src/email-from.ts`: to a customer `"<tenant name> via Qolumns" <POSTMARK_FROM_EMAIL>`, to the business `"Qolumns" <POSTMARK_FROM_EMAIL>`. The tenant name is cleaned (no line breaks, control characters or angle brackets), cut to 60 characters and quoted, so it cannot change the address or add a header. `sendEmail` in both apps requires `from: { kind: 'customer', businessName } | { kind: 'business' }`. Reply-To is unchanged.
	•	The engine rounds every line amount where it is created, so stored `pricing_json.breakdown[].amount` and `pricing_trace_json.trace[].amount` have at most 2 decimals and the lines add up to `subtotal`. The label format is unchanged.

T-153 public demo ("Try it as a customer", /demo):
	•	The demo business is one tenant with `tenants.is_demo = true` (migration 36), created by `scripts/seed-demo-tenant.mts`. Only the service role can set or change the flag (a guard trigger refuses a user token, 42501). `quotes.is_demo` is copied from the tenant on insert by a trigger, whatever the caller sends. No tenant or public API accepts or returns either flag.
	•	`POST /api/public/quotes` to the demo business: Turnstile, honeypot, the `quotes` rate limit and upload limits as usual, then the demo limits, counted in the database: `DEMO_IP_LIMIT_PER_HOUR` (default 5) per IP (a salted hash, stored as `quote_requests.source_json.demoIp`) and `DEMO_DAILY_CAP` (default 200) in the last 24 h. Over either → 429 `{ error: { code: "DEMO_BUSY", reason: "ip_limit" | "daily_cap" } }` and nothing is created. A demo request is outside any plan and never counts as usage; test tokens don't apply.
	•	`POST /api/public/leads` to the demo business → `{ skipped: true }` (no unfinished lead).
	•	`GET /api/public/widget/config` for the demo business serves the shipped logo `/demo/example-home-services-logo.svg`.
	•	Demo quotes send no email (worker, accept, decline, feedback, reminders), use no adjudication model, read one photo at most, are never recorded for calibration, and are excluded from benchmarks and the admin tenant list.
	•	`GET /api/cron/lifecycle` pass 3 deletes demo quotes, requests and uploads (R2 objects first) older than 24 h; the response carries `demoDeleted: { quotes, requests, assets, objects }`. (Since T-225 the scheduled run is `GET /api/cron/cleanup`, pass `demo`; the old address still answers with `demoDeleted`.)

T-152 simpler dashboard:
	•	`PUT /api/tenant` accepts `pricesChecked: true` (the business confirmed its prices: setup's "These are my prices", or saving a service on Prices). It stamps `tenants.prices_checked_at`, which ticks "Check your prices" on Home. Nothing else sets it.
	•	`GET /api/billing` `usage.per`: `month` (a live plan, or the legacy GB 50 a month) or `total` (the free allowance: 10 priced quotes in total, never resets). With `total`, `estimatesCreated` is the sum over every month and `heldLeads` counts all held leads, not just this month's. Other fields unchanged.
	•	The plan limit (`checkPlanLimit`, used by `POST /api/public/quotes`, the WhatsApp/SMS intake and `POST /api/quotes/:id/process`) reads the same rule; its result carries `per`. Tests (T-150) and unfinished requests (T-151) still never increment the counters. Over the allowance → the T-134 lead hold.
	•	`GET /api/tenant/branding` also returns `region` (for the Branding placeholders).
	•	Dashboard URLs: `/app/services` → `/app/prices`, `/app/branding` → `/app/settings/branding`, `/app/billing` → `/app/settings/billing` (307, query kept). Stripe checkout and portal now return to `/app/settings/billing`. The mobile app API (`/api/app/*`) is unchanged.

T-151 customer flow:
	•	Contact rules (`lib/contact-rules.ts`, per business `tenants.contact_requirement`: `email` (default; phone optional) | `phone` (email optional) | `both`). A name is always required. Enforced by `POST /api/public/leads`, `POST /api/public/quotes` (replaces the old "name and email are required"; 400 `VALIDATION_ERROR` with `fields`) and the chat completion check. `PUT /api/tenant` accepts `contactRequirement`; `GET /api/tenant` returns it. `GET /api/public/widget/config` returns `contactRequirement` and `region.phoneExample` / `region.phoneHint`.
	•	`POST /api/public/leads` `{ tenantKey, serviceId, customer{name,email?,phone?}, turnstileToken?, website?, testToken?, source? }` → `{ leadId, leadToken }`: an unfinished request, saved when the contact step is done. Rate limit scope `leads` (20/min/IP, 300/min/tenant), Turnstile and honeypot as for submission. No AI, no usage. A valid `testToken` → `{ skipped: true }` and no row; an invalid one → 403.
	•	`PATCH /api/public/leads/:leadId` `{ tenantKey, leadToken, progress: contact|questions|photos|details, answers?, postcode?, assetIds? }` → `{ ok: true }`. Only the token holder, only while unfinished (404 otherwise); progress never moves back; answers are bounded plain values.
	•	`POST /api/public/quotes` accepts `leadId` + `leadToken`. On success the lead is closed (`quote_id`, `completed_at`), and so is any other open lead for the same customer (email or phone) and service from the last 24 h, so a reload can't leave a duplicate. A service with no questions of its own needs a non-empty `_project_description` (400 "Please describe the job."); with questions it is optional. WhatsApp/SMS intake don't apply this rule.
	•	`GET /api/leads?days=30` (dashboard) → `{ items: [{ leadId, customerName, customerEmail, customerPhone, serviceName, progress, progressLabel, answerCount, photoCount, postcode, createdAt, lastActiveAt }] }`: unfinished only, own tenant.
	•	**T-160, unfinished requests that clear** (dashboard cookie or app Bearer; own tenant only):
		- `GET /api/leads?days=30` leaves out requests marked done, adds `isNew` (not seen before) to each item, and returns `asOf` (when the list was read). Reading it changes nothing.
		- `GET /api/leads/new-count` → `{ count }`: unfinished requests not seen yet (the menu badge; Home's banner is the same count).
		- `POST /api/leads/seen` `{ asOf }` → `{ marked }`: marks the business's unseen requests started up to `asOf` as seen. A missing, invalid or future `asOf` means now.
		- `POST /api/leads/:leadId/done` → `{ ok: true }`: sets `handled_at`; the request leaves the list and every count. Repeating it is fine. Another business's request, a finished one or an unknown id → 404 `NOT_FOUND`.
	•	T-204 (the dashboard):
		- `GET /api/quotes/pulse` (signed in) → `{ stamp, newUnfinished }`. `stamp` is eight hex characters that change when anything the dashboard shows for this business changes (a new quote, a status, a version, sent / opened / accepted / declined / edited times, unfinished requests, pending customer questions). The dashboard asks every 5 s while its tab is visible and reads its data again only when the stamp differs. It answers no quote, name or figure. Signed out → 401. **T-224:** the answer is now `{ stamp, newUnfinished, helpUnread }`, asked every 20 s, and the stamp moves for any change to any of the business's quotes (see "T-224" above).
		- Unfinished requests are one entry per person per service (same email or phone, the same service, started within 24 hours of each other; `collapseLeads`). `GET /api/leads`, `GET /api/leads/new-count`, the `unfinished` tab count of `GET /api/quotes` and Home's banner all count entries, not rows. An item's `leadId` is the row that got furthest, `createdAt` is when the person first started and `lastActiveAt` their latest activity. `POST /api/leads/:leadId/done` marks every row of that entry.
		- `POST /api/public/leads`: when the same email or phone has an open request (not finished, not marked done) for that service from the last 24 hours, that row is used again: the same `leadId` comes back with a new `leadToken`, and the old token stops working. `PATCH /api/public/leads/:leadId`: answers, postcode and photos are saved only when `progress` is the furthest step reached so far.
		- `GET /api/quotes/:quoteId?trace=1` adds `firstPricing`: the quote's `pricing_json` before the business first edited it, or `null` for a quote never edited (the pricing trace page). The plain read now carries `quote.final_invoice_amount`, `final_invoice_recorded_at` and `final_invoice_note`.
		- `GET /api/tenant/branding` adds `preview: { currency, tax: { enabled, label, ratePercent }, badgeShown, badgeLine, sample: { serviceName, scopeSummary, assumptions, exclusions, lines: [{ label, amount }], own, taxExempt } }`: the business's own look for the Branding page's sketch.
		- `PUT /api/tenant` takes `trades: string[]` (template pack ids, up to four, or `['other']` alone) as well as `trade`. They are stored in `tenants.trade`, comma-separated, in the order picked. An unknown id, `other` with a trade, or more than four → 400 `INVALID_INPUT`.
		- `GET /api/learning/calibration` and `GET /api/analytics/accuracy` leave setup tests out. Calibration's `quotesSent` uses the same definition of "sent" as `GET /api/analytics` (declined, expired and questioned quotes included), and `amendedCount` counts quotes that were edited, not edits.
		- `GET /api/quotes?group=…` `counts.unfinished` follows the same rule (not finished, not done, last 30 days).
		- Signed out, all four answer 401.
	•	`POST /api/public/quotes/:quoteId/accept` accepts `details: { timing: asap|two_weeks|flexible, timingNote?, address, phone }` (all but the note required when `details` is sent; 400 with `fields`). Saved as `quotes.acceptance_json` and included in the business's acceptance email. A request without `details` (a page opened before T-151) accepts as before.
	•	`GET /api/public/quotes/:quoteId` returns `customer.phone` (the link holder's own number, to confirm on accept). `GET /api/quotes/:quoteId` now also returns `review_hold`, `is_test` and `acceptance_json`.
	•	`quote_requests.customer_email` is nullable (phone-only requests). Customer emails (worker estimate/quote emails, approve, edit-and-send, reminders) are skipped when there is no address; `POST /api/quotes/:id/resend` → 400 `NO_EMAIL` (T-157: "This customer gave no email address. Copy the link and send it to them another way.", checked before anything is written).

T-150 setup and test requests (dashboard cookie or app Bearer; tenant from the signed-in user).
**T-202 replaced the test link and `testToken` below: there is no `POST /api/onboarding/test-link` any more, and a
test is marked from the business's own session. See "T-202: the test estimate" above; the two lines are kept as
history.**
	•	`PUT /api/tenant` also accepts `trade` (a vertical pack id, `"other"`, or null) and `tradeOther` (≤ 200 chars, kept only when `trade` is `"other"`). An unknown trade → 400 `INVALID_INPUT`.
	•	`POST /api/onboarding/test-link` → `{ "url": "<origin>/quote/<slug>?test=<token>", "issuedAt", "expiresAt" }`. The token is an HMAC over the tenant id and a 2-hour expiry (key: `TEST_QUOTE_SECRET`, else derived from the service-role key). 401 when logged out.
	•	`GET /api/onboarding/test-quote?since=<ISO>` → `{ "quote": null }` or `{ "quote": { id, status, serviceName, currency, subtotal, taxAmount, taxLabel, total, lines[{label, amount}], scopeSummary } }`: the tenant's latest test request since the link was issued.
	•	`POST /api/onboarding/skip` → `{ "ok": true }`. Sets `tenants.onboarding_skipped_at`; `/app` stops redirecting to setup.
	•	`POST /api/public/quotes` accepts `testToken`. Valid for this tenant's key → the quote is created with `quotes.is_test = true`, skips the plan limit and lead hold, and is never counted (`estimates_created` in the web app, `estimates_sent` in the worker) or metered. Invalid, expired or another tenant's → 403 `TEST_LINK_INVALID`. More than 10 test requests per tenant in 24 h → 429 `TEST_LIMIT_REACHED`. Any `test` / `isTest` / `is_test` key a client puts in `source` is stripped.
	•	`GET /quote/:slug?test=<token>` shows a "Test mode" note when the token is valid for that tenant (an invalid one is ignored), and doesn't set the first-visit flag.
	•	`GET /api/quotes` items carry `isTest`. `GET /api/billing` returns `selectedPlanId` (the plan picked on the pricing page; pre-selection only, never checkout).

T-149 quote link (dashboard cookie or app Bearer; tenant from the signed-in user):
	•	`GET /api/tenant/slug[?check=<slug>]` → `{ "slug", "changeable", "random", "options?": string[], "check?": { "slug", "available", "reason?", "message?" } }`. T-174: `random` is true while the link still ends in the four generated characters and has never been replaced (decided on the server: generated ending, `slug_changed_at` empty, nothing in `tenant_slug_history`). `options` (only when `random`, and not on a `?check` call) is up to three clean links built from the business's own stored details (service area, trade, website name, region), each already checked free; it can be empty. `reason`: `too_short` | `too_long` | `invalid_characters` | `reserved` | `taken` (another business's current or former slug).
	•	`PUT /api/tenant/slug` `{ "slug" }` → `{ "slug", "changeable", "free" }`. Allowed once (`changeable: false`, `free: false`). T-174: replacing a `random` link is free and leaves the one change (`changeable: true`, `free: true`); the server decides that from the tenant's record, never from the request, and it happens once. The same format, reserved-word and never-reuse checks run either way. 400 `INVALID_SLUG`, 409 `SLUG_TAKEN`, 409 `ALREADY_CHANGED`. The old slug goes to `tenant_slug_history`: it keeps redirecting and can never be taken by anyone else. Writing `tenants.slug` directly is refused by a DB trigger (only the service role may change it).
	•	`POST /api/tenant/share-event` `{ "event": "copied" }` (T-202: or `"shared"`, or `"qr"`) → `{ "ok": true }`. Sets `tenants.quote_link_copied_at` once (home checklist).

Public page `GET /quote/:slug` (T-149): the business's hosted quote page, rendering the same widget as `/embed/:tenantKey` (AD-024), so submissions go through `POST /api/public/quotes` with that tenant's key under the same rate limits, Turnstile and honeypot. 200 for a current slug with an active site; 308 to `/quote/<current>` for a former slug; 404 for unknown, malformed or inactive. Rate limit scope `quote_page` (60/min/IP). The first view set `tenants.quote_link_first_visit_at` until T-202; a visit is no longer recorded. `/embed/:tenantKey`, `widget.js` and `iframe-loader.js` are unchanged.

CRUD /api/services

Create and manage services.
Service object:

{
  "serviceId": "svc_1",
  "name": "Patio Cleaning",
  "active": true,
  "documentTypeDefault": "instant_estimate"
}

T-189 (AD-070): `documentTypeDefault` is stored and returned but read by nothing: every quote has one style. A
create or update that sends it is accepted and the value ignored. `POST /api/services/ai-draft` no longer reads
`documentType`.

T-201, the service editor:

- `POST /api/services` takes an optional `active: false`, which creates the service switched off. "Add from a
  template" sends it (`templatePayload`); every other caller leaves it out and the service is created on.
- `POST /api/services` and `PATCH /api/services/:id` answer **400** `INVALID_INPUT` when a price line is a fixed
  amount with `optional: true` and no `triggerSignal`, no `when.fieldId` and no `quantitySource` (ticked "Only
  include when condition is met" with no question: the engine could never charge it). The message names the
  line. Nothing is written. A request with no price lines (for example `{ "active": false }`) is not checked.
- `draftConfig` may carry `"source": "manual"`: the editor's own draft for a service made by hand, kept so its
  questions are saved. `PATCH` now syncs the form's questions whenever `draftConfig` is sent, including an empty
  list or `null` (removing the last question takes it off the customer's form).
- `POST /api/services/ai-draft/compile` adds `leftOut` to its answer when the description held more than one
  service keeps: `{ "lines": ["…"], "questions": ["…"], "addons": ["…"], "adjustments": 0 }`, the names of what
  was cut (ten price lines, ten questions, ten add-ons, eight adjustments; the limits are unchanged). The field
  is absent when everything fitted.
- A draft from any of the `ai-draft` routes no longer holds a fixed line marked optional with nothing to decide
  when it applies: it comes back as an add-on of the same name and price.

PUT /api/services/:serviceId/pricing

Pricing config for a service.
Request:

{
  "baseFee": 50,
  "minimumCharge": 80,
  "addons": [
    { "addonId": "seal", "label": "Sealing", "price": 60 }
  ],
  "multipliers": [
    { "when": { "fieldId": "dirtLevel", "equals": "heavy" }, "multiplier": 1.25 }
  ]
}

Response:

{ "ok": true }

CRUD /api/widget-config

Widget fields and file rules.
Request:

{
  "fields": [
    { "fieldId": "rooms", "type": "number", "label": "Number of rooms", "required": true }
  ],
  "files": { "minPhotos": 2, "maxPhotos": 8, "maxDocs": 3 }
}

Response:

{ "ok": true }

GET /api/quotes

List quotes for dashboard. Response includes status and key timestamps.
Response (example):

{
  "items": [
    {
      "quoteId": "qte_123",
      "serviceName": "Patio Cleaning",
      "status": "sent",
      "createdAt": "2026-01-25T10:00:00Z",
      "sentAt": "2026-01-25T10:02:00Z",
      "viewedAt": null,
      "acceptedAt": null,
      "paidAt": null,
      "total": 180,
      "currency": "GBP"
    }
  ],
  "nextCursor": null
}

T-158 (whose turn it is, AD-043). Query: `search`, `status`, `limit`, `cursor`, and `group`:
	•	`group` = `needs_you` | `waiting` | `accepted` | `closed` | `all` filters by the groups in `packages/shared/src/quote-turn.ts` (`QUOTE_GROUP_STATUSES`: needs_you = `pending_review`, `feedback_received`, `failed`; waiting = `sent`, `viewed`, `revised`, `awaiting_clarification`; accepted = `accepted`, `paid`; closed = `declined`, `expired`). `queued` and `generating` are in no tab and come back under `all`.
	•	`group=default` resolves on the server: `needs_you` when it has any quote, otherwise `all`.
	•	With `group`, the response also carries `counts` (`{ needs_you, waiting, accepted, closed, unfinished, all }`) and `group` (the one used). The quote counts follow `search`; `unfinished` is the number of unfinished requests in the last 30 days (the same rows as `GET /api/leads`). An unknown group → 400 `INVALID_GROUP`.
	•	**Without `group` the response is as before**: every quote, no `counts`, no `group` (the mobile app's call).
	•	Items also carry `declinedAt`, `expiresAt` (the link's expiry) and `held` (saved but not priced: the plan limit was reached). They feed the label, detail line and next step (`quoteTurn`).
	•	`status=declined` is accepted (it was missing from the valid statuses, so that filter returned every quote).
	•	`search` matches the customer's name or email. Before T-158 every search answered 500: the filter compared JSON with `ilike`. The value is quoted, so commas and brackets are part of the search.
	•	Every query in the route (the list, the five quote counts, the unfinished count) is filtered by the caller's tenant.
	•	`GET /api/quotes/:quoteId` also returns `declined_at` and `token_expires_at` (the quote page's tracker).


⸻

Billing and Webhooks

See "Billing (T-180, AD-062, AD-063)" near the top of this file. The Stripe webhook is
`POST /api/webhooks/stripe` (this section used to give an address that never existed).


⸻

WhatsApp APIs (T-111, T-112; rewritten in T-175; T-176; T-177)

T-177, for every route below: WhatsApp is for a business whose plan includes the WhatsApp channel (the plan
definitions in `packages/shared/src/plans.ts` decide) and whose subscription is active or on trial
(`lib/whatsapp-access.ts`). Otherwise the routes that would connect or send answer 403 `PLAN_REQUIRED` (the plan
has no WhatsApp, or there is no plan) or 403 `ASSISTANT_PAUSED` (the subscription is not active): `POST connect`,
`PUT config`, `POST send`. Reading and disconnecting stay open, and a connection is never removed for this.

Every dashboard route below needs a signed-in user and acts on that user's own business only. The stored row
(`whatsapp_configs`) is server-only since migration 42: the routes read and write it with the service role. No
response ever carries an access token, an app secret or a PIN.

GET /api/whatsapp/config
The connection as the page shows it, and what the page needs to open Meta's Embedded Signup.

{
  "configured": true,
  "config": {
    "method": "embedded",            // or "manual"
    "phoneNumberId": "1065…", "displayPhoneNumber": "+1 555-0100", "verifiedName": "Kent Garage Doors",
    "isActive": true, "alsoOnBusinessApp": false, "connectedAt": "…",
    "token": { "state": "ok", "expiresAt": "…", "daysLeft": 60 },   // state: no_expiry | ok | expiring (< 14 days) | expired
    "registered": true, "messagesReady": false,
    "paymentUrl": "https://business.facebook.com/wa/manage/home/?waba_id=…"
  },
  "access": { "allowed": true, "why": null, "line": null },   // T-177. why: "plan" | "subscription"; line: the one line the page shows
  "connect": { "available": true, "appId": "…", "configId": "…", "graphVersion": "v27.0", "signupVersion": "v5" },
  "setup": { "webhookUrl": "https://qolumns.com/api/whatsapp/webhook", "verifyToken": "…" },   // manual method only
  "manualNeedsSecret": false
}

POST /api/whatsapp/connect   { "code", "wabaId"?, "phoneNumberId"?, "businessId"?, "onBusinessApp"? }
Finishes a connection started in Embedded Signup. `code` is from the login callback (it lives 30 seconds); the ids
are from Meta's message event and are never trusted: the server exchanges the code, asks Meta whose token it is,
reads the account's numbers with that token, and only connects a number Meta lists under it. Then it subscribes the
app to the account, registers the number (not a WhatsApp Business app number) and stores the token encrypted.
→ { "ok": true, "config": { … }, "registrationProblem": null | "…" }
T-177: after a successful connect the message template is looked for on Meta and created only if the account has
none with our name (best effort; it never fails the connect). The page runs Embedded Signup v5.
Errors: 400 INVALID_REQUEST, 403 NOT_YOUR_ACCOUNT / NOT_YOUR_NUMBER, 422 CODE_REFUSED / TOKEN_REFUSED / NO_NUMBER /
WHICH_NUMBER / WHICH_ACCOUNT, 502 META_REFUSED, 503 NOT_AVAILABLE. Nothing is saved on an error.

POST /api/whatsapp/status
Asks Meta how the connection stands (the number's name, whether a payment method is on the account, whether the
token is still good), stores it. → { "ok": true, "config": { … }, "problem": null | "…", "live": { … } }.
404 NOT_CONNECTED.
T-176: `live` is what Meta says at that moment and is never stored:
{ "nameStatus": "PENDING_REVIEW" | "APPROVED" | "AVAILABLE_WITHOUT_REVIEW" | "DECLINED" | "EXPIRED" | "NONE" | null,
  "hasPaymentMethod": true | false | null }. The page calls this once when it opens, and on "Check again".

GET /api/whatsapp/template   (T-176)
The business's one message template, "estimate_ready", as Meta has it now. Nothing is stored: Meta is asked each
time, with the business's own token, on its own WhatsApp account.
→ { "ok": true, "problem": null,
    "template": { "name": "estimate_ready", "language": "en_US",
                  "state": "none" | "pending" | "approved" | "rejected" | "paused" | "disabled" | "unknown",
                  "metaStatus": "PENDING" | … | null, "category": "UTILITY" | "MARKETING" | null,
                  "reason": null | "Meta read the wording as advertising.",
                  "text": "Your estimate from Kent Garage Doors is ready. Open it here: https://qolumns.com/q/…\n\nThank you …",
                  "managerUrl": "https://business.facebook.com/wa/manage/message-templates/?waba_id=…" } }
404 NOT_CONNECTED (no connection, or a manual one: templates belong to an account connected through Meta),
502 META_REFUSED.

POST /api/whatsapp/template   (T-176; REMOVED in T-177)
There is no route that creates a template on request any more. The template is set up when a business connects
(`ensureEstimateTemplate`, called by `POST /api/whatsapp/connect`): a template Meta already lists under our name,
in any language and any state, is used and nothing is created; with none, it is created (the wording is fixed,
with the business's name written in and the customer's link as its one variable). `GET` above only reads, so
opening the page can never create one. `state: "none"` means Meta has none for the account yet.

POST /api/whatsapp/register   { "pin"? }
Finishes registering a number Meta refused at connect time. `pin` is the number's own six-digit two-step PIN when
it has one. → { "ok": true, "config": { … } }. 400 INVALID_PIN, 422 REGISTRATION_REFUSED.

PUT /api/whatsapp/config   { "phoneNumberId", "displayPhoneNumber"?, "accessToken"?, "appSecret"?, "isActive"? }
The manual method (a business with its own Meta app). A new connection needs the token and the app secret; the
token is checked with Meta against the number, on the server, before anything is saved. Left empty on an update,
the stored token and secret are kept. 400 VALIDATION_ERROR, 409 NUMBER_IN_USE, 422 VERIFICATION_FAILED.

DELETE /api/whatsapp/config
Disconnect: asks Meta to stop sending us the account's messages (embedded connections) and deletes the row, and the
token with it. The number is not deregistered. → { "ok": true, "removed": true, "metaToldToStop": true }

POST /api/whatsapp/verify   { "useStored": true } | { "phoneNumberId", "accessToken" }
A read-only check of credentials with Meta. Nothing is stored.

POST /api/whatsapp/send   { "toPhone", "message", "conversationId"? }
Sends a text from the business's own number (the page's test message). 402 PAYMENT_NEEDED, 422 OUTSIDE_WINDOW
(the person has not messaged the number in the last 24 hours) / RECONNECT / NAME_IN_REVIEW (T-176: Meta's code
131037, the display name is not approved yet), 502 SEND_FAILED.
→ { "ok": true, "messageId": "wamid.…", "windowOpen": true | false }
T-176: Meta accepts a message to a phone outside the 24-hour window (200 and a message id) and then does not
deliver it; the refusal comes later on the status webhook. `windowOpen` says whether we hold a message from that
phone in the last 24 hours, so the page does not say "sent" about a message that will not arrive.

GET /api/whatsapp/send?messageId=wamid.…   (T-176)
What became of a message this business sent: { "status": "sent" | "delivered" | "read" | "failed" }, as Meta's
status webhook reported it. The business's own messages only. 400, 404 NOT_FOUND.

GET /api/whatsapp/webhook
Meta's handshake: answers `hub.challenge` when `hub.verify_token` matches `WHATSAPP_VERIFY_TOKEN`; otherwise 403.

POST /api/whatsapp/webhook
One address for every business's incoming messages.
T-177 (the silent assistant, AD-057):
- A message is answered only when it asks for a price for something the business offers. One AI call decides
  (registry task `whatsapp_intent`), given the business's services, what each includes and excludes, and its
  service area. Anything else, or any doubt or failure: no reply.
- A message that is not answered is stored without its text (`content` and `media_url` null): only that it
  arrived, from whom and when. The text is stored only when the message is part of a price request.
- A price request is answered in short fixed sentences that ask only for what is missing, then the link. When the
  request is made the conversation's `status` becomes `completed`, so the next message starts a new one.
- A business whose plan has no WhatsApp, or whose subscription is not active, gets no reply and the model is not
  asked.
- `smb_message_echoes` (a message the business sent from its own WhatsApp Business app; coexistence numbers
  only): the chat with that customer is left alone for 24 hours (`intake_data._ownerRepliedAt`), and a request
  under way is dropped. Only the customer's number and the time are read. Signed like a message.
- `X-Hub-Signature-256` is checked on every call (HMAC-SHA256 of the raw body). A call is acted on only when it is
  signed by the Meta app the number is connected through: the platform's app (`WHATSAPP_APP_SECRET`) for an
  embedded connection, the business's own app secret for a manual one. No signature, or one that proves nothing:
  401, and nothing is read from the call.
- A message is routed by `metadata.phone_number_id` to the one business whose row has that id, stored, and passed
  to the intake engine; replies are sent with that business's own token. A repeated delivery is ignored.
- On a number that stays on the WhatsApp Business app, a new conversation is answered only when the message asks
  for a quote, an estimate or a price.
- `account_update` with PARTNER_REMOVED, PARTNER_APP_UNINSTALLED, ACCOUNT_DELETED or ACCOUNT_OFFBOARDED (platform
  signature only) deletes the stored connection of that account.
- Other fields are ignored. Nothing about a customer is logged.
Response: { "received": true }

Response:

{ "ok": true }

⸻

Business app APIs (T-137)

Auth: `Authorization: Bearer <signed-in user's Supabase access token>`. Every dashboard API (e.g. `GET /api/quotes`) also accepts it.
The app uses the widget's public `GET /api/public/widget/config?tenantKey=` and `POST /api/public/uploads/init` with the tenant key from bootstrap.

GET /api/app/bootstrap
200: `{ "tenantName": "…", "tenantKey": "tkey_…", "currency": "USD", "region": { "code": "US", "locale": "en-US", "postalCodeLabel": "ZIP code" } }`
(T-196: also `won`, and the optional `?tz=`; see "T-196" above.)
T-206: a business with no site row gets one on this call (the dashboard's own `getOrCreateTenantKey`), so `tenantKey` is always answered. The old 409 `NO_SITE` ("Set up your website widget first") is gone. 503 `TRY_AGAIN` only when the row could be neither read nor made.

GET /api/app/account (T-184)
The app's Account tab: a small read of what the dashboard already shows.
200: `{ "businessName": "…", "logoUrl": "<signed address, a few minutes>" | null, "planName": "Pro" | null, "usage": { "used": 37, "limit": 200, "unlimited": false, "per": "month" | "total" }, "quoteLink": "https://…/quote/<slug>" | null, "supportEmail": "…" }`
- `planName` is null for a business on the free allowance; `usage.limit` is 0 and `unlimited` true when the plan has no limit; `per: "total"` is the free allowance, which never resets.
- **It never answers a price, an upgrade or a link to billing:** the app may not point at a purchase outside it.
- Tenant-scoped (RLS and an explicit filter); the limit is read by `checkPlanLimit`, the function that enforces it.

T-184 additions to `GET /api/app/quotes/:id` (all additive):
- `lines[].source` and `sections[].lines[].source`: where the line's quantity came from, in the business's words ("Measured from photos"); absent when not known.
- `photos[]` is `{ id, url, fullUrl }`: `url` the small copy (the photo itself when it has none), `fullUrl` the photo. `photoCount` is how many photos the request has, whether or not they were signed this time.
- `alsoAsked[]`: `{ words, serviceName?, state, stateWords }`, what else the customer asked for (T-179) and where each stands.
- `dates.approvedAt`.
- `request.answers[].value` is the option's label for a choice ("Standard (8 ft)"), on this route and on `GET /api/quotes/:id` (`answerText`, shared).

T-186: a quote the business made itself (`quote_requests.source_json.type` is `app`; `isMadeByBusiness` in `packages/shared/src/quote-turn.ts`). No customer is asked anything about it. All additive:
- `GET /api/app/quotes/:id`: `madeByBusiness: boolean`. `questions` is non-empty **only when the business is the one asked** (status `awaiting_clarification` on a quote it made); a customer's quote in that status carries `questions: []`, because the customer was asked. `pricing.certainty`: the one sentence about how sure the price is, or null (`certaintySentence`, shared). `pricing.estimate.reasons?: string[]`: why the price is not confirmed, most important first (absent on a quote priced before T-186). `lines[].source` reads "Your answer" on a quote the business made and "The customer's answer" otherwise.
- `GET /api/quotes` (the list): each item adds `madeByBusiness` and `openQuestions` (0 unless the business is the one asked). With `group=`, a quote the business made that has open questions is in `needs_you` and not in `waiting`, in the list and in `counts`.
- `GET /api/quotes/:id` (dashboard): `madeByBusiness`, and `businessQuestions: [{ id, question, type?, aiValue?, evidence?, options? }]` (empty unless the business is the one asked). The dashboard answers them with `POST /api/app/quotes/:id/answers`, the route the app uses.
- `GET /api/public/quotes/:id` (the customer's page): for such a quote `status` reads `pending_review`, `provisional.reason` is `pending_review` and no `clarificationQuestions` are returned. `POST /api/public/quotes/:id/clarify` answers 400 `INVALID_STATUS` for it.

T-188: questions with choices, a note with an answer, and answering for the customer. All additive:
- A question, wherever it is sent (`GET /api/app/quotes/:id` `questions[]`, `GET /api/quotes/:id` `businessQuestions[]`, `GET /api/public/quotes/:id` `clarificationQuestions[]`), may carry `choices: [{ label, value }]` (the answers to press, built by the worker from the business's own rules), `closed: true` (the choices are every possible answer: no typed answer is offered) and `answerKind: "number"`. The answer sent back is a choice's `value`. `options[]` and `aiValue` are still sent for a question that has them; a client draws `choices` first.
- `POST /api/app/quotes/:id/answers`: each answer may carry `note` (the business's own "Why (for your records)", up to 500 characters). It is stored with the answer in `quotes.clarification_answers_json` and returned only to the business, in `GET /api/quotes/:id` → `understanding.asked[].note`. No prompt is given it and no pricing rule reads it. `POST /api/public/quotes/:id/clarify` (the customer's) keeps `questionId` and `answer` only.
- `GET /api/app/quotes/:id` adds `customerQuestions[]` and `GET /api/quotes/:id` adds `customerQuestions[]`: the questions a customer was asked and has not answered (non-empty only on a customer's quote in `awaiting_clarification`). The business answers them with the same `POST /api/app/quotes/:id/answers` ("Answer for the customer").
- A line's `source` (in `lines[].source` and wherever a line's source is worded) can now be "From the photos" or "From the notes", for a line the product added. `pricing_json.breakdown[].source` has a new code, `seen`.

POST /api/app/quotes
Request: `{ "serviceId", "customer": { "name", "email?", "phone?" }, "job?": { "address?", "postcodeOrZip?", "answers": [{ "fieldId", "value" }] }, "assetIds?": [], "scan?", "clientRequestId?" }`
Same intake as `POST /api/public/quotes` (field and photo validation, plan limits, queue), without bot checks or the AI service match. `source_json = { "type": "app", "userId", "clientRequestId?" }`.
200: `{ "quoteId", "status": "queued" | "held", "quoteViewUrl", "tokenExpiresAt" }`. The app keeps `quoteViewUrl` (and its token) on the device. `held` = saved, not priced (the plan limit was reached, or the account is paused).
T-182:
- Only `customer.name` is required. `email` is optional (on site the link goes by the phone's share sheet); a malformed one is 400.
- `clientRequestId` (8 to 64 letters, digits, `-` or `_`; anything else is 400) makes a repeat safe. When this business already has a request with that id, nothing is made or counted and the answer is `{ "quoteId", "status", "alreadyCreated": true }` with no `quoteViewUrl` (raw links are never stored; the app asks `POST /api/quotes/:id/link` for one once the quote is approved). The lookup is by tenant: another business sending the same id gets a quote of its own.

GET /api/app/quotes/:quoteId
200 `AppQuoteView`: `{ id, status, businessName, serviceName, customerName, createdAt, pricing: { total, currency, estimate? }, takeoff: [], questions: [] }`. `questions` is non-empty only while `awaiting_clarification` (T-186: and only on a quote the business made; see above). 404 for another tenant's quote.
T-182 adds, all shaped in `apps/web/src/lib/app-quote-view.ts` from the shared rules:
- `mainServiceName`; `customer: { name, email, phone }` (null when not given); `dates: { sentAt, viewedAt, acceptedAt, paidAt, declinedAt, expiresAt }` (for the status wording in `quote-turn.ts`).
- `lines: [{ label, amount }]`: the main service's price lines, **without** the minimum top-up. `minimum?: { minimumCharge, topUp }` when a minimum applied (AD-048: a note, never a line). `totals: { subtotal, tax?: { label, amount }, total }`.
- `sections?: [{ serviceName, addedBy, subtotal, lines, minimum?, awaitingApproval? }]` and `mainSubtotal?` on a combined quote (T-179). `pricing.total` is the one total for everything. `takeoff` is the main service's only (until T-182 an added service's lines were appended to it).
- `held: true` for a request saved at the plan limit or by a paused account (no price).
- `request: { description, answers: [{ label, value }], postcode, address, quantity }`: what was sent, each answer under the business's own question (T-178).
- `photos: [{ id, url }]`: the request's photos (up to 10), each a signed storage address that lasts 5 minutes (the small copy when there is one). Only assets of this quote's request that belong to this tenant. Empty while the quote is `queued` or `generating`, and when storage is not set up. The dashboard's photo route answers with a redirect instead; a phone does not carry the sign-in across one.

The app also uses these dashboard routes with its bearer: `GET /api/quotes?group=`, `POST /api/quotes/:id/approve`, `POST /api/quotes/:id/link` (`{ "force": true }`), `POST /api/quotes/:id/process` (402 `PLAN_LIMIT_REACHED`, 403 `ACCOUNT_PAUSED`), `GET /api/billing/notice`, `PUT /api/quotes/:id/final-invoice`. None of them changed in T-182.

POST /api/app/quotes/:quoteId/answers
Request: `{ "answers": [{ "questionId", "answer" }], "quoteToken?": "…" }`
The business confirms on site: answers merge as confirmed form answers and the quote reprices deterministically (same path as the customer's clarify). `quoteToken` is forwarded to the worker only when it matches the stored hash (needed to email the customer their link). Measurement examples are recorded (T-123).
400 `INVALID_STATUS` unless `awaiting_clarification`; 404 for another tenant's quote.


T-201 (the quote link and estimates):
- `GET /api/public/quotes/:id` (the customer's page):
  - **No figure while the price is withheld.** `provisional` (the low and high) is sent only while `status` is `awaiting_clarification`, and not then for a service set to "Hold until I approve". It is never sent while `status` is `pending_review` (this replaces the T-146 line above, "`provisional` while `pending_review`: only when the engine measured a range", and the T-186 line that gave `provisional.reason: "pending_review"` for a quote the business made). A quote that waits for the business and was not shown early (`review_hold` `held` or `check`, or a quote the business made that is asking the business) answers with `pricing.total: 0`, empty `breakdown`, no `provisional`, no `estimateRange`, `pricing.notes: []`, `notes: { validityDays }` only (no `scopeSummary`, `assumptions`, `exclusions` or `notes`: a sentence can name a figure), no `crossServicePricing`, no `signalRecommendations`, no `actions.pdfUrl` and no `terms`. The rules are `customerSeesNoFigure` and `customerRangeAllowed` (`packages/shared/src/review-mode.ts`).
  - `actions.pdfUrl` is left out whenever exact prices are withheld (`awaiting_clarification` too).
  - `terms?: string`: the business's "Default Terms & Conditions" (`tenants.default_terms_text`), trimmed, at most 6,000 characters. Absent when the business has none and while the price is withheld. Read when the page is asked for; it is not copied onto the quote.
  - `review` is unchanged, but the page's line under the price now has three cases (`customerEstimateNote`, shared): approved → "Reviewed and confirmed by {business}."; `confirmationPending` → "This is an estimate based on your photos and details. {business} will review and confirm it."; sent automatically → "This is an estimate based on your photos and details."
- `GET /api/public/quotes/:id/pdf`: **404** `PDF_NOT_FOUND` while the price is withheld (`pending_review` not shown early, or `awaiting_clarification`), whether or not a PDF exists.
- `POST /api/quotes/:id/pdf` (dashboard): the PDF prints the business's terms after the price and the notes, under "Terms and conditions", when it has any.

T-205 (the business's answer on the customer's page):
- `GET /api/public/quotes/{id}` may carry `businessAnswer: { answer, question }`: the business's answer to the
  customer's question from the newest revision that had one (T-204's `answerToCustomer`), and the question it
  answers. Plain text. Absent when no revision carried one, while the price is withheld, and on `?poll=1`.
- `/support` is a public page (no sign-in): the App Store listing's Support URL.

T-204 (the customer's PDF, and where a refused ZIP goes):
- `GET /api/public/quotes/:id` → `actions.pdfUrl` is given whenever `customerCanDownloadPdf(status)` (shared `quote-status.ts`: `sent`, `viewed`, `feedback_received`, `revised`, `accepted`, `paid`, `expired`) and a PDF exists **or can be made** (the PDF service and storage are configured). It no longer needs a PDF the business made, and is never given for `pending_review`, shown early or not.
- `GET /api/public/quotes/:id/pdf?token=…`: with no PDF for the quote's current price, **it makes one**, stores it and records it (`quotes.pdf_asset_id`), then answers as before with a redirect to the file (5 minutes; the file saves as `Quote-<id>.pdf`). `&format=json` answers `{ "downloadUrl", "fileName" }` instead (the page's button). **404** `PDF_NOT_FOUND` unless `customerCanDownloadPdf(status)`; **429** by address for every call and, only when a PDF has to be made, for the quote (`quote_pdf`: 10 a minute and 60 an hour by address; 3 a minute and 10 an hour of makes for one quote); a failed make is **503** with one plain line, never the PDF service's own words. Limits fail open.
- `PATCH /api/quotes/:id` (the editor's save) now sets `pdf_asset_id` to null, as adding or removing a service did: the next download makes the PDF from what was saved.
- `POST /api/public/quotes`: `400 OUTSIDE_SERVICE_AREA` is unchanged. The form no longer shows its message on an error screen: it returns to the last step and prints `outsideAreaLine()` (shared `service-area.ts`) under the ZIP or postcode field.
- The waiting pages (`/q/:id` and the form's finished screen) call `GET /api/public/quotes/:id?poll=1` on the shared schedule `WAITING_POLL` (`packages/shared/src/waiting-poll.ts`): every 3 s for 3 minutes, then every 12 s, 16 minutes in all (125 calls at most; it was 150 over 10 minutes and 100 over 5).
- `POST /api/quotes/:id/process` also prices again a request that could not be priced (`status: "failed"`): 200 `{ "queued": true, "retried": true }`. **Nothing is claimed on the plan** (the request was counted when it arrived, and that count is not given back when pricing fails). **429** `RETRY_LIMIT` after five tries of one request by the business (`content_json.businessRetries`), **403** `ACCOUNT_PAUSED` for a suspended business, **502** `QUEUE_FAILED` when the worker cannot be reached (the quote stays failed). A quote that is neither failed nor held by the plan limit is still 400 `NOT_HELD`. The admin's `/api/admin/quotes/:id/retry` is unchanged and has no limit.
- (Replaced by T-202: a visit is no longer recorded at all, and `?own=1` is gone.) `GET /quote/:slug`: the first view sets `tenants.quote_link_first_visit_at` only when it is not the business's own: not with `?own=1` (the mark the dashboard's "Open" buttons add; the page removes it from the address bar), and not by a visitor signed in to that business. `?test=` (the setup test) never counted. A business's own address forwards the query, so the mark works there too.

T-224: the changes to `GET /api/public/quotes/:id` (the logo's address; who records a view), `PATCH /api/quotes/:id`
(the refusal below zero; tax) and `GET /api/public/widget/config` (the cache header, `fresh=1`) are in the "T-224"
section above.

T-223 (estimates, photos):
- `POST /api/services` and `PATCH /api/services/:id`: **400 `PHOTO_NEEDED`** when the service would be saved with
  photos optional (`mediaConfig.minPhotos` 0) while a price line's quantity can only come from a measurement of
  the photos and no question asks for it. `message` is one sentence naming the line ("… Add a question for it,
  or make photos required."). On `PATCH` it is asked only of a save that carries `mediaConfig`, prices or
  questions. `POST` with no `mediaConfig` decides the number itself: 0, or 1 when a price needs a photo.
- `PUT /api/services/:id/pricing`: `rules.workSteps`, when sent, is written to `services.work_steps` too.
- `POST /api/public/quotes`: a request with no photos is accepted whenever the service's `minPhotos` is 0, and
  the worker asks no model to look at a photo. For the demo business only, a request with more files than its
  service's `maxPhotos` is refused: 400 `VALIDATION_ERROR`, "This example takes 1 photo at most."
- `GET /api/public/quotes/:id`: `pricedFromAnswers?: true` when a price is shown, the request came with no
  photos, nothing was read or measured, and the business did not make the quote itself. The page then says
  "Priced from your answers" where the readings would be.
- `POST /api/public/quotes/:id/clarify`: unchanged for the customer. It no longer records a calibration example.
- `POST /api/app/quotes/:id/answers`: the business's confirmation is recorded as a calibration example with
  source `business` (not for a test request).
- A quote held by the checker carries `quality_gate_json: { action: "require_review", reason: "Our check of this
  estimate found a problem and changed nothing: …" }`.


## T-228 — Google Calendar and the calendar view

All signed-in routes answer 404 for a business the calendar is not open for (`calendarFor`). No route ever returns a token.

| Route | What |
|---|---|
| `GET /api/calendar/google/connect` | Redirects to Google's consent screen (scopes `calendar.events`, `calendar.calendarlist.readonly`, offline). Sets a 10-minute httpOnly state cookie. |
| `GET /api/calendar/google/callback?code&state` | State must match the cookie. Stores the connection (tokens encrypted), refreshes once, redirects to `/app/settings/calendar?google=connected\|cancelled\|denied\|failed`. |
| `GET /api/calendar/google` | `{ available, connected, account?, status?: 'ok'\|'reconnect', calendars?: [{ id, name, primary, readOnly }], busy?: string[], write?: string, showTitles?, refreshedAt? }` |
| `PATCH /api/calendar/google` | `{ busy: string[], write: string, showTitles: boolean }` (only calendars Google listed; none ticked = the main one; write must be writable). Refreshes. `409 NOT_CONNECTED` when not connected. |
| `DELETE /api/calendar/google` | Revokes the refresh token at Google, deletes the row, clears booking flags. |
| `GET /api/calendar/view?from=<ms>&to=<ms>` | At most 62 days. `{ zone, timeZone, locale, saved, google: { status, showTitles } \| null, bookings: PortalBooking[] (with googleFlag), busy: [{ start, end, title \| null }] }` |
| `PATCH /api/calendar/bookings/:id` `{ action: 'keep' }` | Clears a booking's Google flag and writes its event back at the booked time. |
| `DELETE /api/calendar/feed` | Turns the subscribe (ICS) link off; no new one is made. |
| `POST /api/internal/calendar/google-refresh` | The worker's 5-minute timer, `Authorization: Bearer <CLOUDFLARE_WORKER_TOKEN>` (404 otherwise). `{ businesses, ok, flagged }`. |

## T-229 — Murph on the phone (US and Canada)

The signed-in routes answer 404 for a business the assistant is not open for (`assistantFor`). Twilio's webhooks answer
404 unless `X-Twilio-Signature` checks out against `TWILIO_WEBHOOK_BASE_URL || NEXT_PUBLIC_APP_URL` + the path and
query, with `TWILIO_AUTH_TOKEN`. They answer TwiML (`text/xml`); a fault of ours still answers TwiML (the short "not
taking calls" line) and is logged with no number and no words.

| Route | What |
|---|---|
| `GET /api/assistant/phone` | `PhoneView` (T-230): `{ offer: 'offered'\|'not_country'\|'plan'\|'trial_used'\|'not_set_up', country: 'US'\|'CA'\|'GB'\|…, trial, businessPhone, placeholder, line: { number, display, rules: { path: 'keep'\|'own', takes: ('unanswered'\|'busy'\|'after_hours'\|'custom'\|'all')[], custom: { from, to } \| null }, ringPhone, ownNumber, test: { id, at, result } \| null, trialEndsAt } \| null }`. `trial`: the business has no live plan (a free account): it is offered one trial number. `trial_used`: its trial number has gone; a plan brings one back. `not_country`: outside the US, Canada and the UK (the UK too while `PHONE_UK_OPEN=false`). T-231: `uk` (a UK business with no line, offered): `{ approval: 'none'\|'pending'\|'approved'\|'rejected', details: UkDetails, search, refusal: { message, field, needsId } \| null, needsId, submittedAt }`; `none` carries the confirm screen's start (business name, website, phone, address from Settings; the signed-in person's name and email); `search` = Companies House key set. While `pending` (or `approved` without a line) the route asks Twilio at most once a minute, which may give the number; `null` elsewhere. `display` is international (`+1 415 555 0100`, `+44 20 8432 5794`). A waiting test past 60 s reads `not_reached`. |
| `POST /api/assistant/phone` `{ action: 'get_number' }` | One number a business. First a SPARE number we already hold in the business's country (Twilio `GET IncomingPhoneNumbers`: on no active line, its voice address empty, Twilio's demo or ours, its SMS address empty or the demo; the business phone's area code first), pointed at `/api/phone/voice` (`POST IncomingPhoneNumbers/{sid}`), kept with `from_pool`. Else buys a local one (area code, else anywhere in the country; a UK number with `BundleSid` and `AddressSid`). Kept with `trial` and `assigned_at`. `403 NOT_OFFERED`, `409 ALREADY`, `502 NONE_FREE\|PROVIDER` (each with `phone: PhoneView`). Rate limit `phone_action` (cost-bearing). |
| `POST /api/assistant/phone` `{ action: 'register', details }` (T-231) | A UK business sends its details for approval. `details` = `{ kind: 'company'\|'sole_trader', businessName, companyNumber, website, line1, line2, city, postcode, firstName, lastName, mobile, email }` (phone-uk.ts `checkUkDetails`: a company needs its 8-character number and a website; the mobile must be a UK mobile and not a number we provide, i.e. not on any phone_lines row nor held at Twilio). Then, at Twilio (Regulatory Compliance v2): read the GB local regulation (`GET Regulations?IsoCountry=GB&NumberType=local&EndUserType=business&IncludeConstraints=true`, kept an hour; a field we cannot fill or a document type it does not accept stops the sending, 503, owner alerted), `POST EndUsers` (Type business: business_name, business_registration_identifier `UK:CRN` with business_registration_number, or `OTHER` with none and a comment for a sole trader, business_website, first_name, last_name, phone_number, email, business_identity `INDEPENDENT_SOFTWARE_VENDOR`, is_subassigned `YES`), `POST Addresses.json` (21628/21629 → 400 on `line1`), `POST SupportingDocuments` (business_address, address_sids), `POST Bundles` (RegulationSid, Email = ALERT_EMAIL, StatusCallback = `/api/phone/bundle-status`), two `ItemAssignments`, `POST Evaluations` (noncompliant: nothing submitted; 400 with `errors` per field, or for a sole trader missing a number, `needsId`), `POST Bundles/{sid}` Status `pending-review`. A bundle sent before and not approved is deleted first. `400 VALIDATION_ERROR` with `errors: { field: message }`; `403 NOT_OFFERED`; `409 WAITING\|APPROVED\|ALREADY`; `502 PROVIDER`; `503 NOT_SET_UP` (no ALERT_EMAIL). Rate limit `phone_register` (6/min, 20/day a business). |
| `POST /api/assistant/phone` `{ action: 'id_upload', files: [{ kind: 'proof_of_identity'\|'proof_of_address', contentType, size }] }` (T-231) | Only when the registration is `rejected` with `needs_id`. PDF/JPG/PNG, ≤ 5 MB each. Answers `{ uploads: [{ kind, key, url, contentType }] }`: signed R2 PUT addresses (10 min, exact size and type), keys `<tenant>/phone-id/<uuid>.<ext>`. |
| `POST /api/assistant/phone` `{ action: 'send_id', files: [{ kind, key, contentType, documentType }] }` (T-231) | Keys must be in the business's own `phone-id/` folder; each file read back from R2 (≤ 5 MB) and its first bytes checked. Sent again as a person: the individual regulation, `EndUsers` Type individual (first_name, last_name, email, phone_number), the address, each file uploaded (`numbers-upload.twilio.com` multipart: `passport`\|`government_issued_document` with the names; `utility_bill`\|`tax_document`\|`rental_receipt` with the address), bundle, evaluation, submit. The keys are kept on the row until approval, then deleted from R2. |
| `GET /api/assistant/phone/companies?q=` (T-231) | "Find your company": Companies House `GET /search/companies?q=&items_per_page=10` (Basic auth, `COMPANIES_HOUSE_API_KEY`). `{ matches: [{ name, number, status, address: { line1, line2, city, postcode }, addressText }] }`, open companies only, at most 8; the same words are answered from a 5-minute cache; fewer than 2 letters: `[]` without asking. `404` when the key is not set; `502` when the register does not answer. Rate limit `company_search` (30/min, 300/day a business). |
| `POST /api/phone/bundle-status` (Twilio, T-231) | A UK registration's status changed. Signed form (`X-Twilio-Signature`): `Status` and `FailureReason` are taken. Otherwise (unsigned, or JSON) only the bundle id is read, and Twilio is asked (`GET Bundles/{sid}`; refused: the last `Evaluations`' failure reason). Statuses: draft/pending-review/in-review → pending; twilio-approved/provisionally-approved → approved; twilio-rejected → rejected. Approved: identity files deleted, the number given (a spare GB number moved with `BundleSid`+`AddressSid`, else one bought under the bundle in the business's area code, else London `Contains=4420*`), email "Your Murph phone line is ready". Rejected: the reason in plain words (Twilio's name taken out) on the field it names, email "one thing to fix", once per refusal. `PHONE_UK_HOLD=true`: no number given (owner alerted); `PHONE_UK_BUY=off`: none bought. Unknown bundle: 404. |
| `POST /api/assistant/phone` `{ action: 'test' }` | Calls the business's own number FROM its Murph number (`Url` = `/api/phone/test-leg?test=<id>`, `StatusCallback` = `/api/phone/test-status?test=<id>`); the line's test is `waiting`. `409 TEST_NOT_STARTED` when there is no own number or the call could not be placed. Same rate limit. |
| `PUT /api/assistant/phone` `{ rules?, ringPhone?, ownNumber? }` | `rules` as in `PhoneView` (phone-rules.ts `checkRules`): "All calls" with others is saved as "All calls" alone; a rule by time (`after_hours`, `custom`) on the keep path, and any rule on the own path but "All calls", needs `ringPhone`; custom times are `HH:MM`, every day, may run past midnight, never equal. The old `mode` (one of the five T-229 values) is still read as its rules; any other `mode` is `400`. Numbers are taken as people write them and stored E.164, in the business's country (US/Canada: NANP; UK: +44); `400 VALIDATION_ERROR` with `field` (`rules`, `ringPhone`, `ownNumber`) and a plain message when a number cannot be read, the ring phone is the Murph number, or (keep path) the own number. `404 NO_NUMBER`. `mode` is kept on the row as the nearest of the five, for readers of the table. |
| `POST /api/phone/voice` (Twilio) | A call to a Murph number. In order: a waiting test call (From = the Murph number → `ok`; From = the own number → `hidden`): a short line, hang up. Number released or Murph off: "not taking calls". No minutes: `<Gather input="speech">` asking for the reason, action `/api/phone/no-minutes?t=<ticket>`. Ring first (`ring_first`; `after_hours` within opening hours): `<Dial timeout=18 answerOnBridge callerId=<caller>>` the ring phone, action `/api/phone/after-dial`. Otherwise `<Connect><Stream url="<worker>/phone/stream"><Parameter name="ticket" value="<signed, 120 s>"/>`. |
| `POST /api/phone/after-dial` (Twilio) | `DialCallStatus` `completed`: hang up (the business took it). Anything else: as `voice`, never ringing again. |
| `POST /api/phone/no-minutes?t=<ticket>` (Twilio) | The ticket must be ours and its `CallSid` this call's. Records a `call_back_form` call (`placed_on: 'phone'`, the caller's number, "Said: …") and passes it on to the business; thanks the caller. |
| `POST /api/phone/test-leg`, `POST /api/phone/test-status` (Twilio) | Our own leg of a test call (a pause, then hang up), and its end: a test still waiting when it ends is `not_reached` (`failed` when Twilio could not place it). |
| `POST /api/internal/phone/start` `{ ticket }` | The worker, `Authorization: Bearer <CLOUDFLARE_WORKER_TOKEN>` (404 otherwise). Opens the call exactly as `/api/public/assistant/start` does (`beginCall`): the caller is counted by a salted hash of their number. Answers the start payload without prices, guard or instruction (`{ ok: true, callId, session, referee, token, model, limits, business, … }`), or `{ ok: false }` after redirecting the live call at Twilio (no minutes or too many calls at once → the no-minutes line; otherwise "not taking calls"). |
| `WS <worker>/phone/stream` | Twilio Media Streams (8 kHz μ-law, 20 ms frames). On `start` the worker asks the start route with the ticket, opens Gemini Live with the token, and carries sound both ways (16 kHz up, 24 kHz down), `clear` on barge-in. Tools, referee and the end report go to the same public routes a web call uses (`/api/public/assistant/tool`, `/referee`, `/progress`). The end report adds `timing: { connectMs, turnMs[] }` (kept in `cost_json.timing`). |

`assistant_calls.placed_on` may be `'phone'`; `contact_json.phone` is the caller's number (E.164) or null when it came
through as the business's own. The calls list (`PortalCall`) adds `phone: boolean` and `callerNumber` (for reading).
Daily job `closures` pass `phone-registrations` (T-231, first): every UK registration still pending, or approved without a number, not checked for 30 minutes is asked about at Twilio, and an approved one is given its number. Pass `phone-numbers`: releases (row kept as `released`) the number of a business whose
subscription is no longer live on Starter or Pro, or whose closed account is past its deletion date. T-230: a trial
number (no live plan when it was given) is released from two days before its next monthly charge (the day of the
month it was given, or the month's last day) unless the business is then on Starter or Pro. A number we bought is
deleted at Twilio; a spare one (`from_pool`) is only marked released and goes back to the spares.

### T-232: UK registration fixes (affiliate tracking dropped in T-232b)

- **`GET /api/assistant/phone/companies?q=`**: words that are a company number (6–8 digits, or 2 letters + 6 digits,
  spaces allowed) are looked up as `GET /company/{number}` (the profile; 404 → no match); anything else as before.
- **`POST /api/assistant/phone` `register`**: a limited company's name must end in Limited, Ltd, PLC, LLP,
  Cyfyngedig or Cyf (any case, a full stop allowed); a business with no website is sent with its quote page
  (`<NEXT_PUBLIC_APP_URL>/quote/<slug>`) as `business_website`, for a sole trader too.

### T-233: affiliate tracking (Affonso)

- **`POST /api/auth/confirm`**, for a sign-up, also sets `q_joined=1` (10 minutes, path `/`) when
  `NEXT_PUBLIC_AFFONSO_ID` is set and the request carries Affonso's `affonso_referral` cookie (the visitor came from a
  partner's link), no `Sec-GPC: 1`, and the cookie choice allows marketing (`q_ask` not 1, or `q_consent=accepted`).
- **`GET /api/tenant/joined`** (signed in) → `{ uid: <tenant id>, email: <sign-in email> | null, name: <business name>
  | null }`, `no-store`; 401 signed out. Asked only by the dashboard (`AffonsoJoined`) when `q_joined` is present; it
  removes the cookie, loads Affonso's pixel and calls `window.Affonso.signup({ email, externalUserId: uid, name })` once.
- **`POST /api/billing/checkout`**: the Checkout session's `metadata` and its `subscription_data.metadata` are
  `{ tenant_id, affonso_referral, userId }`: `userId` = the tenant id; `affonso_referral` = the request's
  `affonso_referral` cookie, or `''` when there is none, when it is not a plain value (at most 200 printable
  characters), with `Sec-GPC: 1`, or when the visitor was asked about cookies and did not accept.

### T-234: Murph's answers in any unit, no zero price, the estimate by email

- **`get_estimate`** (her tool, `POST /api/public/assistant/tool`): each answer is `{ questionId, value, confirmed? }`.
  For a number or a size, `value` is what the caller said, unit and all (`"8 ft"`, `"8'6\""`, `"two and a half
  metres"`, `"10 by 12 feet"`, `"20"`). The server converts it into the question's own unit (its label's, "Height (m)",
  else its signal's) with `readSpokenQuantity` (packages/shared/src/spoken-quantity.ts); a bare number is in the
  question's unit. New refusals: `CHECK_VALUE` (a value outside the usual range: the service signal's
  `envelope.absoluteMin/absoluteMax`, else a generic bound; the message holds the one question to ask, "Is that 8
  feet?"; sent again with `confirmed: true` it is used as given); `MISSING_ANSWERS` also for a needed answer the caller
  does not know. An optional answer the caller does not know is left out and named in the result's `leftOut`. The
  result may carry `sizes` (`["Height: 2.44 m"]`): sizes given with a unit, as they were used.
- **No price**: a service without a working price (`hasWorkingPrice`: none set, or every amount 0), or a total of 0
  or less from the engine, answers `ok` with `status: "NO PRICE"`, `tellTheCaller`, `next` and no amount, no
  `engine` and no `total`. It no longer refuses with `NO_PRICE` (that code is now only "estimates are switched off on
  a call"). The call's event is `{ kind: "estimate", data: { total: null, needsPrice: true, serviceId, answers } }`;
  the call's outcome is `needs_price` ("Price needed", needs action). No typical price is given for such a service.
- **`send_estimate`** with no email address on file: `ok` with `status: "EMAIL NEEDED"` (nothing is made, the call's
  one send is not used up); the call's notes get `sendPending`, and an event `email_needed`. `update_contact` (field
  email) then answers with `next: "Now call send_estimate…"`. **`end_call`** is refused with `SEND_PENDING` while a send
  is pending, unless a call back was arranged or the reason is abusive, emergency or off topic.
- **`POST /api/public/assistant/referee`**: the same answer shape. A goodbye followed by a request ("Bye. Send me an
  email.") is not a clear goodbye; her last line ending part way ("To email you the estimate,") or a pending send keeps
  the call open (`check`, not `end`).
- **The request form** (`/api/public/quotes` and `/api/app/quotes`, so WhatsApp's link too): a number answer sent as
  text with words or a unit is read by the same converter into the question's unit before it is checked and stored.

### T-235

- **`GET /q/:quoteId?token=…` (the customer's estimate page)** now sends its own link-preview metadata: `<title>` and
  `og:title` "Your estimate from <business name>", a neutral `description` (no price, no customer details), and
  `og:image` / `twitter:image` = the business's logo (`/api/public/logo/<id>`) or, with no logo, the name card below.
  With no token, a wrong one or one that has run out: "Your estimate" and the card with no name. Still `noindex`.
- **`GET /q/:quoteId/preview-image?token=…`** (new, public): a 1200×630 PNG, a plain card with the business's name
  for the quote's own token while the link works, otherwise "Your estimate". One small read; `Cache-Control:
  private, max-age=3600`.
- **`GET /api/whatsapp/send?messageId=…`**: a `failed` message now answers `{ status: 'failed', errorCode: number |
  null, message: string }`. `message` is the same sentence `POST /api/whatsapp/send` gives when Meta refuses at once
  (`metaRefusal` in `lib/whatsapp-copy.ts`; 131047: "… Send “Hi” from that phone to your business number first, then
  try again within 24 hours."); an unknown code: "Meta did not deliver the message (code N)." Other statuses are
  unchanged (`{ status }`).
- **WhatsApp webhook**: a `failed` status also stores Meta's error code in `whatsapp_messages.error_code` (migration
  70; the code only).
- **Murph's `send_estimate`** takes one optional argument, `confirmed` (boolean). When the email address was given on
  this call (`update_contact`, field email) and not yet read back, it answers `status: 'READ BACK FIRST'` with the
  address to read back and sends nothing; with `confirmed: true` after the caller's yes, it sends.
- **Murph's `get_estimate`** with the same service and answers as the estimate just priced answers the same result
  without asking the pricing engine (no second estimate event, no card).

### T-237: sign-up decides the country on the server

- **`POST /api/auth/signup`** takes an optional `timeZone` (the browser's IANA time zone, e.g. `Europe/London`). The
  form now sends `email`, `password`, `businessName`, `timeZone`, `marketingConsent`, and when present `plan`,
  `template`, `source`, `turnstileToken`, `website`.
- **`country` and `currency` in the body are no longer read** (they were T-226's form fields). The server decides them:
  the request's `x-vercel-ip-country` (cleaned), else the `q_cc` cookie, else `timeZone` (GB or US only, as
  `startingCountry`), else `US`; currency = the country's currency. They reach the new account's metadata (`country`,
  `currency`) as before, so `handle_new_user` is unchanged.
- The success answer is now `{ "ok": true, "country": "GB" }` (the decided country; the page sends it with Meta's
  CompleteRegistration for its consent check). A tripped honeypot still answers `{ "ok": true }`.
- `heardFrom` is still accepted and cleaned (T-223), but the form no longer sends it.

### T-238: clicks on partners' outreach links (`?p=<code>`)

- **`POST /api/marketing/partner-click`** (sent by our own pages with `navigator.sendBeacon`, a text body):
  `{ "code": "<4-6 of a-hjkmnp-z2-9>", "page": "/pricing" }`. Writes one row of `partner_clicks` (code, path, time).
  Answers `204` whether or not it wrote (a robot's user agent, another site's `Origin`, over the `partnerClick` limit,
  a failed write); `400` for a body that is not a click. Nothing about the visitor is stored.
- **`GET /api/partner-clicks?since=<ISO 8601 UTC>`** for the partners pipeline. `Authorization: Bearer
  <PARTNER_CLICKS_TOKEN>` (constant-time compare). Wrong or missing token `401`; missing or bad `since` (not a date and
  time ending `Z` or `+00:00`) `400`; no token set on the server `503`; any other method `405`. Always
  `Cache-Control: no-store`. No pagination.
  ```json
  { "until": "2026-12-07T21:00:00.123Z",
    "clicks": [ { "code": "k7m2pq", "first_clicked_at": "2026-12-01T09:12:03.004Z", "last_clicked_at": "2026-12-07T20:41:10.551Z", "count": 3 } ] }
  ```
  `clicks`: every code with at least one click at or after `since` and before `until` (the database's time when it
  answered: use it as the next `since`); `first_clicked_at`, `last_clicked_at` and `count` are of all time. Times are
  UTC, millisecond precision.

### T-239: Meta's sign-up events only from real sign-ups

- **`POST /api/auth/signup`** answers `{ "ok": true }` and nothing more on success, the same for a new address, one
  that already has an account, and a tripped honeypot (T-237's `country` is gone). For a new address the account's
  user metadata gets `signup_meta_event_id` (32 hex; none when the request has `Sec-GPC: 1`).
- **`POST /api/auth/confirm`** (kind `signup`), the first time a new account is confirmed: claims it in app metadata
  (`meta_registration: { at, allowed }`), then, if allowed, sends one server CompleteRegistration with the stored id
  and sets `q_registered=<id>` (10 minutes, not HttpOnly) when the pixel is on and the browser's cookie choice allows
  it. A claimed account sends nothing again. The redirect is unchanged (303 to `/app`).
- **`POST /api/marketing/event`** takes `{ "eventName": "StartSignup", "eventId": "<8-64 of A-Za-z0-9_->", "pageUrl"? }`
  only; any other `eventName` (CompleteRegistration included) is `400`. `200 { "ok": true, "sent": false }` and nothing
  sent for: no or a robot's user agent, an Origin (or, without one, a Referer) that is not ours, the `q_started`
  cookie, over `start_signup` (one per network address per 30 minutes), GPC, or no consent where it is asked. When
  taken: `200 { "ok": true, "sent": <bool> }` and `Set-Cookie: q_started=1; Max-Age=1800`. Over the shared
  `marketing` limit: `429` as before.
