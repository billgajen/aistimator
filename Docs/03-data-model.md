# /docs/03-data-model.md

## Notes
- Supabase Postgres with RLS enforced on all tenant data tables.
- Use `tenant_id` on every tenant owned table.
- Use stable ids with prefixes: `tnt_`, `svc_`, `qte_`, `ast_`.

## Core tables

### tenants
- id (pk)
- name
- region (text, 'US' | 'GB'; default 'US' for new tenants, existing tenants backfilled 'GB' — T-133, AD-025)
- unit_system (text, 'imperial' | 'metric', nullable — null means the region default)
- currency (ISO code; defaults from region, overridable)
- tax_enabled (bool)
- tax_label (text, e.g. VAT, GST, Sales tax; null means the region's label)
- tax_rate (numeric, 0 to 1)
- service_area_mode (enum: none, postcode_allowlist, county_state)
- service_area_values (jsonb)
- created_at

### tenant_sites
Used for embed security.
- id
- tenant_id
- domain (text)
- tenant_key (public key for widget)
- is_active

### services
- tax_exempt (bool, default false — T-133: service skips the tenant tax line)
- id
- tenant_id
- name
- active
- document_type_default (enum)
- created_at
- draft_config (jsonb): the service's draft, which is where its questions live (`suggestedFields`). T-201: a
  service made by hand in the editor now gets one too, marked `"source": "manual"`, so its questions are saved;
  a draft with no `source` came from an AI draft, a template or an import (the ones marked "AI Draft"). No
  migration: existing rows are read as they are.
- T-201, a question's keys: `suggestedFields[].fieldId` (the customer's answer) and `.mapsToSignal` (the fact it
  gives) are set once and kept when the label changes. Price lines (`quantitySource.fieldId` / `.signalKey`,
  `triggerSignal`, `when.fieldId`, formulas) and adjustments (`multipliers[].when.fieldId`) refer to those keys,
  never to the label (`apps/web/src/lib/service-questions.ts`). Existing services keep the keys they have.

### service_pricing_rules
- id
- tenant_id
- service_id
- rules_json (jsonb) includes baseFee, minimum, addons, multipliers
- updated_at

### widget_configs
- id
- tenant_id
- config_json (jsonb) fields list and file constraints
- updated_at

### assets
- id
- tenant_id
- quote_id (nullable until attached)
- type (enum: image, document, pdf)
- file_name
- content_type
- size_bytes
- r2_key
- created_at

### quote_requests
Raw submission.
- id
- tenant_id
- service_id
- customer_name (text, not null)
- customer_email (text, not null)
- customer_phone (text, nullable)
- job_postcode (text, nullable)
- job_address (text, nullable)
- job_answers (jsonb) — variable form answers
- asset_ids (jsonb)
- source_json (jsonb)
- created_at

### quotes
The generated quote record for delivery and tracking.
- id
- tenant_id
- quote_request_id (fk -> quote_requests.id)
- service_id
- customer_json (jsonb)
- pricing_json (jsonb) total, tax, currency, breakdown
- document_type
- content_json (jsonb) scope summary, notes, optional sections
- status (enum: queued, generating, sent, viewed, accepted, paid, expired, failed)
- quote_token_hash (for public access: the newest link)
- previous_token_hash (text, nullable; T-146: the link issued before approval, still accepted)
- link_token_hashes (text[], not null, default '{}'; T-157, migration 38: the sha256 of every earlier link of the quote, newest first, no duplicates, at most 10. Written only by the trigger `quotes_keep_link_tokens` (BEFORE UPDATE): when `quote_token_hash` changes, the hash it replaces goes to the front. A link stays valid until the quote's links expire; AD-042)
- token_expires_at (timestamptz; covers every link of the quote)
- pdf_asset_id (nullable)
- created_at
- sent_at
- viewed_at
- accepted_at
- paid_at
- updated_at (timestamptz; T-224, migration 63): when the row last changed. Set by the database alone. See "quotes: when
  a quote last changed, and the photo stage kept between deliveries" below.
- vision_stage_json (jsonb, nullable; T-224, migration 63): the worker's, and null except while a quote is being priced.
  See the same section.

Money in `pricing_json` (T-157): every `breakdown[].amount` has at most 2 decimals, rounded half away from zero where the line is created (`roundMoney` in `packages/shared/src/money.ts`), and `subtotal` is the sum of the rounded lines. Quotes stored before T-157 may hold unrounded amounts (622.8000000000001); there is no data migration, the editor and the edit route round them on the next save.

The minimum charge in `pricing_json` (T-165, AD-048): when a job's lines total less than the business's minimum charge, the difference is one entry of `breakdown`: `{ "label": "Minimum charge applied", "amount": 25, "kind": "minimum", "minimumCharge": 400 }`. It is the only entry with a `kind`. The lines plus that entry equal `subtotal`. It is never shown as a line: read a breakdown through `splitMinimum` (`packages/shared/src/minimum-charge.ts`), which gives the job's lines and the minimum that applied (or null). At or above the minimum there is no such entry. Quotes stored before T-165 hold the same top-up as an unmarked line with that label (or one line "Minimum charge"), and the sentence "Minimum charge of … applied" among `notes`; they are read the same way, with no data migration.

### quote_feedback
A customer's question on a quote (migration 17). Older rows may be review requests (`approval_request`), which customers can no longer send from the page.
- id
- quote_id (fk -> quotes.id)
- tenant_id
- feedback_type (feedback | approval_request)
- feedback_text
- status (pending | acknowledged | resolved): `acknowledged` = the business pressed "Mark as answered" (T-157); `resolved` = the business edited the quote and sent it
- created_at

### quote_validation_logs (migration 12; T-166, migration 41)
One row per run of the AI quote checker: the quote as priced, the issues found, and what they led to.
Business screens do not read it.
- outcome: `passed` | `passed_with_issues` | `sent_for_review` | `blocked`. `passed_with_issues` = issues were
  found and logged and the quote went on as priced, not held (it was called `auto_corrected` before T-166;
  nothing was ever corrected, and migration 41 renames the old rows).
- corrections_applied: unused, always null. The checker never corrects a quote (AD-049).
- `tenants.validation_settings` decides what each severity leads to. The stored value `auto_correct` (the
  default) is a legacy name for "log the issues and let the quote go on".

- **T-223: only a critical finding holds a quote.** A critical finding that stands (one the quote itself does
  not prove wrong) always holds the quote for the business, whatever `tenants.validation_settings` says and
  whatever the service's send setting is: `sent_for_review` (or `blocked` where the stored setting is `block`).
  Anything less never holds one, whatever is stored: `passed_with_issues`. The stored per-severity settings
  (`onHighIssue` and the rest) no longer decide anything; `enabled` and `requireManualReviewAbove` still do.
  The sentence the business reads is in `quotes.quality_gate_json.reason`; it is carried through a
  clarification round in the reprice snapshot (`signals_json`, `checkerHoldReason`).

### measurement_examples (T-123, migration 22; T-223, migration 62)
What the photos measured against what was confirmed, per business, service and quantity.
- source: `business` (T-223: the signed-in business's own answer on site), `amendment` (the business's own
  change to a measured quantity; nothing writes it yet), `clarification` (a customer's answer; rows from
  before T-223 only).
- **Calibration learns from `business` and `amendment` rows only** (the worker's `CONFIRMED_EXAMPLE_SOURCES`).
  The public estimate page records nothing here since T-223. A test request and the demo business teach nothing.
- The factor used on a quote is kept in `quotes.pricing_trace_json.measurementCalibration`:
  `[{ signalKey, factor, confirmedExamples }]` (factor 1 = no correction). See `Docs/07-measurement-engine.md`.

### services: price lines and photos (T-223)
- **Which price lines price a service.** `services.work_steps` when it holds any; otherwise
  `service_pricing_rules.rules_json.workSteps`. An empty list counts as none. One function decides it
  everywhere (`pricedStepsOf`, `packages/shared/src/priced-steps.ts`). The editor writes both places, and so
  does `PUT /api/services/:id/pricing`.
- **`media_config.minPhotos`.** 0 = photos are optional (the default for a new service since T-223). A new
  service asks for a photo only when a price line's quantity can come from nowhere but a measurement of the
  photos (`photoNeed`, `packages/shared/src/photo-need.ts`). A service saved with no `media_config` at all
  (before photo settings existed) is still read as 1. No stored service was changed by T-223.

### quotes: when a quote last changed, and the photo stage kept between deliveries (T-224, migration 63)
- **`updated_at`** (timestamptz, default `NOW()`). The trigger `quotes_touch_updated_at` (BEFORE INSERT OR UPDATE,
  every row) sets it to `clock_timestamp()` whoever makes the change, and overwrites any value a client sent. So
  the database alone says when a quote last changed. It is nullable, like every new column of the ticket, but is
  never null: the default fills a new row and the trigger stamps every new row and every change, one that
  changes nothing included.
  - Migration 63 filled existing rows with the latest of their own event times (made, sent, opened, accepted,
    paid, declined, edited, approved, reminded, final invoice recorded), never "now". `token_expires_at` is left
    out: it is a time in the future, not something that happened. The fill is skipped once the column exists,
    so running the migration again stamps nothing.
  - The dashboard's pulse reads it: the last 20 values and the exact count of the business's quotes, from the
    index `idx_quotes_tenant_updated_at` (AD-134).
  - BEFORE triggers on `quotes` run in name order: `quotes_inherit_demo`, `quotes_keep_link_tokens`,
    `quotes_system_guard` (migration 60), `quotes_touch_updated_at`, `quotes_vision_stage_guard`. A change the
    guard refuses raises before anything is stamped. **A later trigger whose name sorts after
    `quotes_touch_updated_at` must not write `updated_at`. A bulk UPDATE of `quotes` in a later migration stamps
    every row "now".**
- **`vision_stage_json`** (jsonb, nullable). What the photo-reading stage of a quote being priced produced, kept
  so that a later delivery of the same job reads no photo again (AD-124): the readings with measurements and
  labels merged, the calibration used, the stage's model usage and times, and a fingerprint of what it depends
  on (the photos in order, the service, its measured lines, the facts expected, the customer's answers). The
  worker writes it when the stage ends cleanly and empties it when the quote is stored. It is null for every
  quote that is not in the middle of being priced. The trigger `quotes_vision_stage_guard` (BEFORE UPDATE OF
  that column) lets only the service role write it.
- **In `pricing_json` (T-224):** a quote whose credits came to more than everything else has subtotal, tax and
  total 0, and one more `breakdown` entry, `{ "label": "Credit not applied (more than the price)", "amount": … }`,
  so the lines still add up. `taxRate` is stored clean (7, not 7.000000000000001); a quote stored before T-224
  with such a figure keeps it until it is edited. A quote for a tax-exempt service has no `taxLabel` and no
  `taxRate`, after an edit too.
- **In `pricing_trace_json` (T-224):** `photoStageReused: true` when a delivery started from the kept photo
  stage. (`visionCopy`, T-224's line for copies read, is no longer written since T-225. The stage's
  fingerprint also includes a measured line's "charged on" setting, only when one is set.)

### services: Murph's typical price (T-224, migration 63)
- **`typical_price_json`** (jsonb, nullable): the typical price Murph may say for the service, as the pricing
  engine last worked it out, with a fingerprint of everything it came from (AD-131):
  `{ "v": 1, "fp": "<sha-256>", "at": "<when>", "result": { "ok": true, "currency", "total", "basis", "lines" } }`
  or `"result": { "ok": false, "why": "needs_photos" | "no_price" | "per_unit" }`. "Could not be worked out
  just now" is never stored.
- The web app uses it only when `fp` is today's: the service's row, its rules and its questions exactly as the
  worker is sent them, the business's region, units, currency and tax, the locale, the web app's build, and
  `TYPICAL_STORE_VERSION`. Anything else is worked out as before, then stored. Null: none worked out yet.
- Written after a save of the service, its pricing, Murph's settings, the business settings or the form's
  questions, by the daily job (`fillTypicalPrices`), and by a call that meets a service with none. Storing it
  moves `services.updated_at`; nothing in the web app reads that. No guard: it is the business's own figure about
  its own service.

### Count functions (T-224, migration 63)
Three read-only functions (`LANGUAGE sql STABLE`, no `SECURITY DEFINER`). `EXECUTE` is revoked from everyone and
granted to `service_role` only: they are told which business to count, so the server calls them with its own
client after the route's own auth check, never with an id that came from the browser.
- `quote_analytics_counts(p_tenant_id TEXT)` → one row: `total_quotes, quotes_sent, quotes_viewed,
  quotes_accepted, quotes_paid`. Setup tests (`is_test`) are in no figure. The rules are those of
  `packages/shared/src/quote-outcomes.ts`, and a unit test reads the function's text and holds it to that code.
- `quote_counts_for_tenants(p_tenant_ids TEXT[])` → `(tenant_id, quotes)`: every quote, tests included. A
  business with none has no row.
- `quote_status_counts(p_tenant_id TEXT)` → `(status, quotes)`: every quote.

### assets: copies and PDFs (T-224)
- T-224 gave a photo uploaded from the form a **vision copy** in storage at `<key>.vision` (longest side 1,280
  px, WebP or JPEG, at most 1,536 KB), beside the 480 px copy at `<key>.small` (T-172). **T-225 removed it:**
  none is made or read any more (see "Storage (T-225)"). Neither copy is an asset: no row, no limit counted.
  Every clean-up that removes a photo still removes both keys with it.
- **A quote's older PDFs are removed when a new one is made and recorded** (`removeOldQuotePdfs`). They are
  found by what they are: this business, `type = 'pdf'`, a key of exactly `<business>/pdfs/<quote>-<digits>.pdf`.
  Never the new one, never one made in the last two minutes, never a row any `quotes.pdf_asset_id` points at.

### tenants: country and the plan currency (T-226, migration 65)
(Migration 65, `supabase/migrations/00000000000065_t226.sql`, is the whole of T-226's database change, one marked
section per part: nine nullable columns on `tenants`, one column on `assistant_settings`, one table, two guard
triggers and `handle_new_user()` replaced; additive only. Production goes from 64 to 65. The web app and worker of
T-225 read and write none of it; those of T-226 need it.)
- country (text, nullable, `^[A-Z]{2}$`): where the business is, ISO 3166-1 alpha-2. Money and dates, distance
  unit, postcode word and format, tax word, calling code and emergency number follow it
  (`packages/shared/src/countries`). Backfilled: GB market → `GB`, US market → `US`. Read it as nullable and fall
  back to `countryOfMarket(region)`.
- region (unchanged, `GB | US`): now only the MARKET (templates, reference sizes, and 50 free quotes a month for a GB business made
  before T-226: `allowanceRegion` in `plans.ts`); set from the
  country (`GB` for the United Kingdom, `US` for every other).
- currency (unchanged): the business's quoting currency, preselected from its country; since T-226 an ISO 4217 code
  chosen from a list.
- billing_currency (text, nullable, `USD | GBP`): what the business pays its plan in. Set once by
  `handle_new_user()` (GBP for a UK sign-up, else USD); **server only** (trigger `tenants_billing_currency_guard`).
  Backfilled: a business with a Stripe customer → USD (it keeps what it has); the rest by market.
- `handle_new_user()` reads the user metadata `country` and `currency` (checked by the sign-up route); missing or
  malformed: US and USD, as before.

### tenants: the service area's distance (T-226, migration 65)
`service_area_mode` and `service_area_values` are unchanged. "Both" is a list mode plus a radius; no flag.
- service_area_base (text, ≤ 300): the business's base postcode, as saved.
- service_area_base_lat, service_area_base_lng (double, nullable, both or neither, range-checked): its centre, from
  the free postcode lookup when saved; null = not found (the distance then refuses nobody).
- service_area_radius (numeric, 0 < r ≤ 1000) and service_area_radius_unit (`mi | km`, the country's at save):
  both or neither; null = no distance.
- Written by the signed-in business's own row through `PUT /api/tenant/service-area`; nothing secret or billed, no
  guard. All null on existing rows, so every verdict is as before.

### tenants: marketing consent (T-226, migration 65)
- marketing_consent (text, nullable, `accepted | rejected`): the marketing-cookie choice made at sign-up; null =
  never asked (every business before T-226, and any business outside the UK, EU, EEA and Switzerland).
  Server-side Meta events for a business in those countries are sent only when `accepted`.
- marketing_consent_at (timestamptz): when it was recorded.
- **Server only** (trigger `tenants_marketing_consent_guard`, on insert and update). Written once, when the address
  is confirmed, by `lib/signup-choices.ts` from the user metadata `signup_marketing_consent`.

### assistant_settings: calls from an estimate (T-226, migration 65)
- estimate_calls (boolean, not null, default **false**): "Let customers call Murph from their estimate". Off, the
  estimate page offers no call and the start route refuses one from an estimate; the quote link and the website
  form do not depend on it. Every business starts OFF after the migration. Written through the server, as the
  other switches (signed-in clients can only read the table, migration 53).

### email_suppressions (T-226, migration 65)
Addresses not to email again. Written only by `POST /api/webhooks/postmark`; read by the server beside each send
and for the quote page's line. By address, for the whole platform (not by business), and not removed when an
account is deleted.
- email (text, primary key, lower case, 3 to 320 characters)
- reason (`bounced | spam_complaint`)
- detail (text, ≤ 60, nullable): the email service's kind of bounce, never a message's text
- created_at, updated_at
- RLS on, all privileges revoked from `anon` and `authenticated`, no policy: the service role only. A row is
  removed when Postmark reports the address reactivated (SubscriptionChange).

### Stored in JSON, with no migration (T-226)
- `assistant_calls.handover_json` may carry `emailedItems` (the asks already emailed to the business); the call's
  session notes may carry `changes` (how many changes were asked on the call).

### data_exports (T-225, migration 64)
One row for each copy of its data a business asks for ("Download my data"). The web app writes the row, the
worker makes the zip, and the daily job `closures` removes it when it expires.
(Migration 64, `supabase/migrations/00000000000064_t225.sql`, is the whole of T-225's database change: two
tables, five columns on `tenants`, one guard trigger and four functions, additive only. Production goes from 63
to 64. The web app and worker of T-224 read and write none of it; the web app of T-225 needs it.)
- id (text, pk, prefix `exp_`)
- tenant_id (references tenants, ON DELETE CASCADE)
- requested_by (uuid, nullable): the signed-in account that asked, the business's own or a platform admin's
- requested_via (`owner` | `admin`, default `owner`)
- status (`queued` | `working` | `ready` | `failed` | `expired`, default `queued`)
- r2_key (text, nullable): where the zip is, `<tenant>/exports/<export id>.zip`, in private storage. Never given
  to a browser; emptied when the copy expires
- size_bytes (bigint), counts_json (jsonb: how many rows of each kind went in; counts only)
- error_code (text): a code of our own, never an error's text. From the web app: `not_started` (the worker did
  not take it), `lost` (still open 30 minutes later). From the worker: `read_failed`, `too_large` (over 60 MB
  compressed), `store_failed`, `failed`
- expires_at (the zip is deleted after this: finished + 7 days), emailed_at, started_at, finished_at
- created_at, updated_at (trigger `data_exports_updated_at`, BEFORE UPDATE, `update_updated_at_column()`)
- Indexes: `data_exports_one_open_idx` UNIQUE (tenant_id) WHERE status IN ('queued', 'working'): one copy at a
  time for a business, refused by the database; `data_exports_tenant_idx` (tenant_id, created_at DESC);
  `data_exports_expiry_idx` (expires_at) WHERE status = 'ready'.
- RLS on. `anon`: nothing. `authenticated`: SELECT only, of its own business's rows (policy "Businesses can
  view own data exports"), and only these columns: `id, tenant_id, requested_via, status, size_bytes,
  counts_json, error_code, expires_at, emailed_at, started_at, finished_at, created_at, updated_at`. **`r2_key`
  and `requested_by` are not granted.** Only the service role writes.
- A `failed` or `expired` row is removed 90 days after it was made.
- What is in the zip, and what is left out on purpose (our own workings, secrets, files), is one list:
  `apps/worker/src/data-export-tables.ts`.

### tenants: an account that is being closed (T-225, migration 64)
Five columns, all null for an open account:
- `closing_at` (timestamptz): when the account was closed. While set, the form, the quote link, Murph, WhatsApp
  and SMS take no new work, because closing switched them off (below); no public route reads this column.
- `delete_after` (timestamptz): the account and its data are deleted once this has passed (closing + 14 days,
  `ACCOUNT_DATA.closeUndoDays`). Until the deletion starts the account can be kept.
- `closed_by` (text): `owner` or `admin`.
- `closing_state` (jsonb): what closing switched off, so that keeping the account puts back exactly that:
  `{ "sites": [ids], "assistant": bool, "whatsapp": bool, "sms": bool, "plan": "will_not_renew" |
  "already_ending" | "no_plan" }`.
- `purge_started_at` (timestamptz): set when the deletion has started. From then the account cannot be kept.
- Index `tenants_delete_after_idx` (delete_after) WHERE closing_at IS NOT NULL.
- **Trigger `tenants_closing_guard`** (BEFORE INSERT OR UPDATE OF those five columns): any writer but the
  service role that sets or changes one is refused (42501). A business cannot close, keep or date its own
  account through the database API.

### account_deletions (T-225, migration 64)
The record that an account was deleted: its id and the dates, nothing about the business or a person.
- tenant_id (text, pk; no foreign key: the row outlives the business it names)
- closed_by, closing_at, delete_after, purge_started_at (default now)
- files_deleted (integer: stored files removed so far), files_done_at, rows_deleted_at, finished_at
- user_ids (uuid[]: the sign-ins still to delete) and notify_email (where the last email goes): held only
  while the deletion is under way, emptied when it is finished
- Index `account_deletions_open_idx` (purge_started_at) WHERE finished_at IS NULL.
- RLS on, no policy, no grant to `anon` or `authenticated`: the service role only.

### Closing and deleting an account: four functions (T-225, migration 64)
All `LANGUAGE plpgsql`, `SET search_path = public`, no `SECURITY DEFINER`. `EXECUTE` is revoked from PUBLIC,
`anon` and `authenticated` and granted to `service_role` only, and each also refuses (42501) a caller whose JWT
role is not the service role.
- `account_closure_begin(p_tenant_id TEXT, p_closed_by TEXT, p_days INTEGER, p_state JSONB DEFAULT '{}')` →
  one row `(started BOOLEAN, reason TEXT, closing_since TIMESTAMPTZ, deletes_after TIMESTAMPTZ)`. One
  transaction: sets the marks, and switches off `tenant_sites.is_active`, `assistant_settings.enabled`,
  `whatsapp_configs.is_active` and `sms_configs.is_active`, remembering which were on in `closing_state`
  (merged over `p_state`, what the caller already asked of Stripe). `reason`: `ok` | `already` (with the dates
  of the closing under way) | `not_found` | `demo` | `platform_admin` (a business that has an account with the
  platform's `admin` role). `p_closed_by` must be `owner` or `admin`, `p_days` 1 to 90.
- `account_closure_undo(p_tenant_id TEXT)` → `(kept BOOLEAN, reason TEXT, state JSONB)`. Puts back exactly
  what closing switched off (a site that was off before closing stays off) and clears all five marks. `reason`:
  `ok` | `not_found` | `not_closing` | `too_late` (the deletion has started, or a deletion record exists).
- `account_purge_claim(p_tenant_id TEXT, p_notify_email TEXT DEFAULT NULL)` → `(claimed BOOLEAN, reason TEXT)`.
  The point of no return, and the first place the date is checked, on the database's own clock. Writes the
  `account_deletions` row (with the business's sign-in ids and the address for the last email) and stamps
  `purge_started_at`. `reason`: `ok` | `not_found` | `not_closing` | `not_due` | `demo` | `platform_admin`.
- `account_purge_step(p_tenant_id TEXT, p_batch INTEGER DEFAULT 500)` → TEXT `'more'` | `'done'`. One step, one
  transaction, at most `p_batch` rows (1 to 5,000) of each large table; the caller repeats it until `done`. It
  raises 42501 and deletes nothing unless the account was claimed, is closed, is past its date, is not the
  example business and has no platform admin. Order: `quotes` (their bookings, amendments, approval links,
  messages and logs go with them), `quote_requests`, `whatsapp_messages`, `sms_messages`, then the WhatsApp and
  SMS conversations, configs and opt-outs and `measurement_examples` (tables with the business's id and no
  link to it), `assistant_calls`, `assets`, then the `tenants` row itself: everything else is linked to it
  ON DELETE CASCADE (services, prices, form settings, leads, the calendar, the assistant, support messages,
  usage, the plan's row, profiles, copies of its data).
- **What stays after a deletion:** `account_deletions` (the proof), `own_address_changes` (its link is ON DELETE
  SET NULL by design, so an address stays held, without the business's id), `admin_activity_logs` (what an
  admin did) and `stripe_events` (no business in them).
- **Outside the database**, in this order (`runAccountClosures`, `apps/web/src/lib/account/closure.ts`): the
  plan is ended in Stripe first (if that fails the account waits: never deleted while a plan could charge);
  the stored files under the business's three folders (`<tenant>/`, `whatsapp/<tenant>/`, `sms/<tenant>/`);
  the rows, by `account_purge_step`; each sign-in (`auth.users`); the last email; then `user_ids` and
  `notify_email` are emptied. It can stop anywhere and carry on the next day from the record's own columns.

### Stored in JSON, with no migration (T-225)
- **A measured price line: what it is charged on.** A price line (`WorkStepConfig`) whose quantity is measured
  from photos (`quantitySource.type = 'ai_signal'`) may carry `chargedOn`: `{ "basis": "whole" }` or
  `{ "basis": "less", "less": "<the business's words for what is taken off>" }`, and `chargedOnChoice`:
  `{ "whole", "less", "takenOff" }`, the words the choice is put to the business in (a template's, or the AI
  draft's). Both live in all three places price lines are kept: `services.work_steps`,
  `service_pricing_rules.rules_json.workSteps` and `services.draft_config.pricing.workSteps`. Stored cleaned
  (80 characters at most; control characters and `< > { } ` "` removed), and only on a measured line. **A line
  with no `chargedOn` is measured exactly as before T-225**; no stored service was changed. Only `chargedOn`
  is read by the measurement (`Docs/07-measurement-engine.md`); `chargedOnChoice` is shown on the dashboard
  and read by nothing that prices.
- **`quote_requests.source_json.serviceUnmatched: true`**: the form could not check the customer's description
  against the service they chose (the model gave no answer). The worker holds such a quote for the business.
- **`quotes.content_json.error`** of a quote the queue gave up (its job ended in the dead-letter queue):
  "We couldn't price this one. Please check it." It is the only stored reason the dashboard shows a business.
- **`quotes.pricing_trace_json`**, only when a step asked a model and got no answer: `checker: { ran: false,
  why }`, `wordingFallback`, `addonDetection`, `photoAddonDetection`, `inventoryDetection`,
  `crossServiceDetection: 'keywords_only'`, `recommendations: 'failed'` (the values are in
  `Docs/02-api-contracts.md`, "T-225"). `signals_json._reprice.firstPass.noAnswer` carries them across a
  question to the customer. `visionCopy` (T-224) is no longer written.
- **`quote_validation_logs`**: a check that did not finish writes no row. Before, it wrote a row that said
  "passed".
- **A new user's own details (`auth.users`, user metadata) may hold `selected_template`**: the id of a
  template picked on the site, beside `selected_plan`. Setup's first screen ticks it only when the registry
  knows the id; nothing is saved from it.
- **`admin_activity_logs.action`** gains `data_export`, `close_account`, `keep_account`.
- **`ops_alerts`** (migration 45; one row per kind, written by `claim_ops_alert`): new claim keys
  `cron_failed:<job>` (one an hour for each daily job), `email_failed`, `pdf_failed`, `dead_letter`,
  `ai_no_answer:<task>` (one an hour for each task). The column is free text: no migration. The worker's
  `GET /health` reads the row `queue_watch`, which the 5-minute check writes at every run.

### Storage (T-225)
- **A business's copy of its data**: `<tenant>/exports/<export id>.zip`, private, read only through a 5-minute
  signed address made for the signed-in business. Deleted 7 days after it was made, and with the account.
- **The vision copy is gone.** Nothing makes, accepts or reads `<key>.vision` any more (T-224 made them; no
  reader was ever switched on). Copies were uploaded on production for one day, 2 December 2026, between the
  T-224 and T-225 deploys; `visionPhotoKey` (`packages/shared/src/vision-photo.ts`) is kept only so that the
  three clean-ups (uploads never linked, a deleted test estimate, the demo) still delete such a copy beside
  its photo. The 480 px copy at `<key>.small` (T-172) is unchanged.
- **One bucket name**: the web app's fallback when `R2_BUCKET_NAME` is not set is now `R2_DEFAULT_BUCKET`
  (`packages/shared/src/r2-bucket.ts`), the bucket the worker's `wrangler.toml` binds. A unit test holds the two
  together.

### request_leads (T-151, migration 34; T-160, migration 39)
A request saved the moment the customer gives their contact details, before they finish. Not a quote: it never
runs AI, never counts toward usage, and is not in the quote pipeline (AD-038).
- id (`lead_…`)
- tenant_id, service_id (nullable)
- customer_name, customer_email, customer_phone (at least one of email or phone)
- progress (contact | questions | photos | details), job_answers (jsonb), job_postcode, asset_ids (jsonb), source_json
- lead_token_hash (the customer's own token for updating it)
- quote_id, completed_at: set when the request is submitted and becomes a quote. Finished leads are never listed.
- seen_at (timestamptz, null; T-160): when the business first saw it. Null = new. The Home banner and the menu badge
  count only new ones. Set by `POST /api/leads/seen` when the Unfinished list is opened.
- handled_at (timestamptz, null; T-160): when the business pressed "Done". A handled request leaves the list and
  every count. Set by `POST /api/leads/:leadId/done`.
- created_at, updated_at

Listed = `completed_at` is null, `handled_at` is null, started in the last 30 days. New = listed and `seen_at` is null.
The rule is `apps/web/src/lib/unfinished-leads.ts`, used by the list, the tab count, the banner and the badge.
RLS: the business can read its own rows and cannot write. Leads are written by the public API, and `seen_at` and
`handled_at` by signed-in dashboard routes, both with the service role and a tenant filter.
Indexes: `(tenant_id, created_at desc)` where not completed; the same where also not handled and not seen (the count).

### quote_versions (optional v1, or v2)
- id
- quote_id
- version_number
- diff_json
- created_at

### plans
- id
- name
- monthly_estimate_limit
- features_json

### subscriptions
- id
- tenant_id
- plan_id
- stripe_customer_id
- stripe_subscription_id
- status
- current_period_end

T-180 (migration 44): `billing_interval` (`monthly` | `annual`), `cancel_at` (when a cancelled plan ends),
`payment_failed_at` and `payment_failed_notified_at` (the failed payment now being retried, and its one email).
One row per business, written only by `lib/billing-sync.ts` from what Stripe says. `status` is one of active,
trialing, past_due (the plan still works) or canceled ("no plan"; the Stripe customer id is kept, the Stripe
subscription id is cleared). A row with no Stripe customer and no Stripe subscription is a free test account.

T-199 (AD-085): **what a business can use is read from this row by one rule** (`businessAccess`,
`packages/shared/src/access.ts`), never by a query of its own. A live row gives its plan's features. **No row at
all**, with free quotes left (`usage_counters`, every month together, against the allowance that never resets),
gives Pro's features: the free start. A row that is not live gives none, and ends the free start for good.

### usage_counters
- id
- tenant_id
- period_yyyymm
- estimates_created
- estimates_sent
- plan_estimates_created (T-201, migration 50): of `estimates_created`, the quotes counted against a monthly limit
  (a plan's). The rest were free quotes
- created_at

T-180 (migration 44, AD-063): never read-then-written. `claim_plan_quote(tenant, period, limit, per)` checks the
limit and adds one in a single step, one business at a time; `release_plan_quote` gives a claim back;
`increment_usage_counter` adds one to a counter with no limit (estimates sent). Service role only.

T-201 (migration 50): **the free quotes a business has used are the quotes priced on the free start, not every
quote ever**: `estimates_created - plan_estimates_created`, every month together (`freeQuotesUsed`,
`packages/shared/src/plans.ts`; `claim_plan_quote` counts the same way for `per = 'total'`). A claim against a
monthly limit (`per = 'month'`) adds one to both columns. So a business whose plan ends still has the free
quotes it never used. `release_plan_quote(tenant, period, per)` is told which kind of claim it gives back. The
migration fills the new column once, for businesses that have a `subscriptions` row: a month's quotes made on or
after the day that row was created are taken as the plan's.

### stripe_events (T-180, migration 44)
- id (Stripe's event id), type, received_at, processed_at (null until its handler finished)
- The webhook's ledger: a repeated event is answered without being handled again. Service role only.

### admin_activity_logs (T-180, migration 44)
- id, admin_user_id, action, resource_type, resource_id, details_json, created_at
- What a platform admin did (suspend, restore, retry, view; T-225: `data_export`, `close_account`,
  `keep_account`). The admin area had written to this table since it
  was built, but no migration created it until 44. Service role only.

### tenants: billing columns (T-180, migration 44)
- `suspended_at`, `suspended_reason`: the platform admin's suspend switch (new requests held, WhatsApp silent,
  sent quotes still open). `free_warning_sent_at`: the one "2 free quotes left" email.

### push_devices (T-196, migration 46)
- token (primary key: the phone's Expo push token), tenant_id, user_id, platform (`ios` | `android`)
- notify_new_request, notify_accepted, notify_question (the user's three switches; all true by default, kept the
  same on every phone of one user)
- last_ticket_id (the id Expo gave the last notification sent to this phone; its receipt is read before the next
  send, and a phone Expo reports as gone is deleted), created_at, updated_at
- Row-level rules: a user reads, adds, changes and deletes **only their own rows** (`user_id = auth.uid()`, in
  their own business). Not another business, not another user of the same business, not signed out. The server
  registers a token with the service role, because a phone that changes hands moves its token to the new user.

### push_events (T-196, migration 46)
- quote_id, event_key (`new_request`, `accepted`, or `question:<the question's id>`), tenant_id, created_at;
  primary key (quote_id, event_key)
- A row is written before a notification is sent, and an event that is already there is not sent again: one
  notification per event, whatever is repriced, re-sent or run twice. Service role only (no policy).

### tenants: time zone (T-196, migration 46)
- `time_zone`: the business's time zone as an IANA name (`Europe/London`). Null until the dashboard or the app
  first reports it, then kept (never overwritten by a later report). "This month" on Home starts at the business's
  midnight; until the column is set, the region's zone is used (`RegionDefinition.timeZone`).

### tenants: sharing rates in the benchmarks (T-115, migration 21; T-201, migration 50)
- `benchmarks_opt_in` (boolean): the business's per-unit and hourly rates are in the anonymous benchmarks, and it
  sees them in return. Since migration 50 the column's default is **true**: a business created from then on starts
  with it on, and Settings → Business has the switch. Migration 50 changes no existing row: a business that never
  pressed "Share & See Benchmarks" stays off, and so do the demo business and the store reviewers' accounts,
  which their scripts set to false.

### tenants: where a sign-up came from (T-189, migration 45; T-223, migration 62)
- `signup_source` (jsonb, nullable; T-189): the first visit of the person who signed up:
  `{ utm: { source, medium, campaign, term, content }, referrer (a host), landing (a path), at }`. Held in the
  browser tab until sign-up (no cookie), cleaned by the server twice, written once when the address is confirmed.
  Null for a business from before T-189 or one that arrived with none. T-223: a campaign tag that carries an "@"
  is not kept.
- `signup_heard_from` (text, nullable; T-223): the answer to the sign-up page's optional "How did you hear about
  us?", as the id of one of six fixed choices (`email`, `search`, `ai`, `social`, `friend`, `other`; the list is
  `apps/web/src/lib/signup-heard.ts`). Null when the person chose nothing, and for a business from before T-223.
  A check keeps it to 1 to 40 characters; which ids are allowed is the server's to say, so a new choice needs no
  migration.
- Both are written only by the service role: the triggers `tenants_signup_source_guard` and
  `tenants_signup_heard_guard` refuse a business changing either on its own row (42501). They are for the
  owner's own reading (`/admin/tenants`, `/admin/signups`); no product behaviour depends on them.
- The admin's Sign-ups page records nothing: its four steps are read from `services`, `prices_checked_at`,
  `quote_link_copied_at` / `quote_link_first_visit_at`, `quotes.is_test` with `quote_requests.source_json`, and
  `subscriptions` (`apps/web/src/lib/signup-steps.ts`).

### tenants: the day's test estimates (T-202, migration 51)
- `test_estimate_times` (timestamptz[], not null, default `{}`): when each test estimate of the last 24 hours was
  started ("Try it yourself"). A business may make 5 in 24 hours. The count is kept on the business, not worked
  out from `quotes.is_test` rows, because a business can delete a test (`DELETE /api/quotes/:id`): a deleted test
  still counts. Starts empty for every business (a test made before migration 51 is not counted again).
  - Written only by the service role: the trigger `tenants_test_estimate_guard` (the pattern of `signup_source`,
    migration 45) refuses a business changing it on its own row.
  - `claim_test_estimate(p_tenant_id, p_limit)` → `(claimed, claimed_at, used, available_at)`: drops entries older
    than 24 hours, and adds now if fewer than `p_limit` are left, holding the business's row meanwhile (two
    requests at once cannot both take the last place). `available_at` is the oldest of the newest `p_limit` plus
    24 hours, null while there is room. `release_test_estimate(p_tenant_id, p_claimed_at)` removes that one
    moment (a test that was not saved). Both are for the service role only (revoked from `PUBLIC`, `anon`,
    `authenticated`).
- `quotes.is_test` (migration 33) is unchanged: it is what marks a test. T-202 changes who can set it: the
  server, when the request body says `ownTest: true` and the request carries the signed-in session of that
  business (before: a signed code in the quote page's address).
- `quote_link_first_visit_at` (migration 35) is **no longer written** (T-202): a visit to the quote link is not
  recorded. It is still read: a business ticked by a visit before T-202 keeps "Share your quote link" ticked.
  `quote_link_copied_at` is set by Copy and, since T-202, by Share (dashboard or phone app).

### tenants: the reminder to the customer (T-201, migration 50)
- `customer_reminder_enabled` (boolean, not null, default **true**): the one automatic reminder a customer gets
  when an estimate has waited three days with no answer. Settings → "Reminder to the customer" writes it
  (`PUT /api/tenant` `customerReminder`). The daily job (`/api/cron/lifecycle`) reads it inside its question
  "which quotes are due?" (`lib/quote-reminders.ts`): a quote of a business with it off is never returned. Off
  covers every quote not yet reminded (`quotes.reminder_sent_at` is null), including ones already sent.

### support_reports (T-197, migration 47)
- id (uuid), tenant_id, user_id (who sent it; kept as null when the user is removed)
- kind: `problem` ("What went wrong?") | `estimate` (a report on one estimate)
- body (the business's own words), choices (an estimate report's ticks: `too_high`, `too_low`, `wrong_reading`,
  `missed`, `extra`, `wording`, `other`)
- expected_total, currency: "What should the total have been?" **Recorded only.** Nothing that prices, sends or
  shows an estimate reads it (a unit test fails if anything outside the support code names it).
- quote_id (the estimate, by id: nothing is copied out of the quote), is_test
- screenshot_asset_id (an `assets` row of the same business: private storage, an image within the upload limit)
- context_json: `{ page, quoteId?, plan?, browser?, screen?, lastError? }`. Only these keys are kept.
- status: `new` | `looking` | `fixed` | `answered` | `not_a_fault` (the business reads `new` as "Sent")
- setup_hint: `{ line, rate, serviceId }` or null: the one thing the sorter shows the business ("This may be down
  to your prices: {line} is set to {rate}"), written from the business's own setup
- reply_unread (a reply from us nobody at the business has opened: the dot on the Help item), created_at,
  updated_at
- Row-level rules: a business **reads its own rows and may add one** (its own user, its own business, status
  `new`, nothing of ours on it, and only its own estimate and upload). It cannot change or delete a report. Not
  another business, not signed out.

### support_report_internal (T-197, migration 47)
- report_id (primary key), title, summary, ai_kind (`fault` | `how_to` | `billing` | `feature` | `other`),
  severity (`high` | `medium` | `low`), similar_json (`[{ id, confidence }]`, up to three open problems that look
  the same), likely_cause (`setup` | `ai_reading` | `fault` | `unknown`; estimate reports only), evidence,
  fix_ticket (the draft, in the house format), service_template (the template the estimate's service matches by
  name, or null)
- sort_state (`waiting` | `sorted` | `failed`), sort_attempts, sorted_at
- merged_into (another report), merged_at, approved_at ("Approved for fixing"), owner_note,
  fixed_emailed_at (when this business was told the problem is fixed: once)
- **Service role only (no policy).** A business can never read the AI's sorting, the ticket or the note.

### support_messages (T-197, migration 47)
- id, report_id, tenant_id, author (`business` | `team`), user_id, body, created_at
- Row-level rules: a business reads its own threads and adds **its own side** on its own report. Our replies
  are written by the server.

### help_questions (T-198, migration 48)
Every question a business put to "Ask Qolumns" (the assistant in the Help panel), with the answer it was given.
- id, tenant_id, user_id, conversation_id (the questions of one sitting; made in the browser)
- question (the business's own words **after** customer details are taken out: every email and phone number,
  and the name and address of the customer of the quote it was asked from), answer (null when no answer came)
- outcome: `answered` | `not_sure` | `not_offered` | `broken` | `team` | `declined` | `failed`
- entries (TEXT[]: the ids of the Docs/help entries the answer rested on), page (the dashboard path it was asked
  from), quote_id (when that page was a quote's)
- rating: `yes` | `no` | null ("Did this answer it?")
- review: `open` | `guide_updated` | `nothing_to_do`, owner_note (the owner's side; never shown to a business)
- report_id (the support report it became, when the business pressed "Send this to the Qolumns team"), model
- created_at, updated_at
- **Row-level rules: none, and nothing is granted to a signed-in user.** Only the server reads or writes it,
  always for the signed-in user's own business (the question, the rating) or for the platform admin (the
  Questions tab). A business's conversation is kept in its own browser for the session.
- **Kept 90 days** (`ASK_KEEP_DAYS`): the worker's timer deletes older rows once a day (`helpCleanup`).
- Needs the owner's eye (`needsAttention`): `review = 'open'` and (`outcome = 'not_sure'` or `rating = 'no'`).
- Hangs off `tenants(id) ON DELETE CASCADE`.

Two columns added by the same migration:
- `support_reports.from_assistant` (boolean, default false): the report was made with "Send this to the Qolumns
  team". The sorter files it as a how-to question whatever the model calls it.
- `support_report_internal.draft_reply` (text): for a report whose kind is not a fault, the AI's draft reply,
  written a few seconds after the sorting (null until then, and when no usable draft came).
  `fix_ticket` is now written only when the kind is a fault. Nothing sends a draft: the owner edits and sends it.

### feature_requests and feature_votes (T-197, migration 47)
- feature_requests: id, title, summary, title_source (`words` = still the first business's own words, never
  shown to another business | `ai` | `owner`), status (`under_review` | `planned` | `shipped` | `not_planned`),
  merged_into, reviewed_at (when the owner first opened it), created_at, updated_at. Not tied to one business.
- feature_votes: id, request_id, tenant_id, user_id, body (the business's own words), shipped_emailed_at (when
  this business was told it shipped: once), created_at. **Unique (request_id, tenant_id): one vote per business
  per request.**
- Row-level rules: a business reads **its own votes** and **the requests it voted for**, and writes neither
  (the server writes both for the signed-in user's business). It can never read who else asked or how many.

Every one of the five hangs off `tenants(id) ON DELETE CASCADE` (directly or through its report): when a closed
account's data is deleted after the export window, its reports, threads and votes go with it. A feature request
that loses its last vote this way stays, with no business on it, for the owner.

### tenants: its own address (T-199, migration 49)
- own_address (text, null until chosen): the name in `<name>.<our domain>`. Its own field: it is not `slug`
  (the quote-link name), and choosing it does not use up the quote link's one change. 3 to 30 characters,
  lowercase letters, numbers and single hyphens (a check constraint). Unique where not null.
- own_address_chosen_at: when it was chosen, or last changed by an admin.
- own_address_later_at: when the business pressed "Later" on Home's card; cleared when a plan that includes the
  address starts.
- **Only the service role writes the three** (the trigger `tenants_own_address_guard` refuses anyone else). The
  business chooses once, through the server; afterwards only the admin area changes it.
- **One name, one business, across `own_address` and `slug`.** `own_address_taken(candidate, for_tenant)` is true
  for a reserved name, another business's address, another business's current or former quote-link name, and a
  held name. `tenant_slug_taken` (migration 32) now also refuses another business's address and a held name. The
  same trigger checks both on insert and update, under a lock per name, so two requests for one name take turns.
  A business may use its own quote-link name as its address.
- Whether an address is **served** is not stored: it is the one rule (`businessAccess`, `packages/shared/src/access.ts`),
  read each time. A business that loses the capability keeps its address; it forwards to the quote link until
  the business has the capability again.
- `reserved_slugs` gains `cdn`, `dev`, `email`, `m`, `pm-bounces`, `q`, `staging`, `status`. The whole list is
  `RESERVED_NAMES` (`packages/shared/src/own-address.ts`); a unit test checks the database's copy against it.
  A business that already holds one as its quote-link name keeps it.

### own_address_changes (T-199, migration 49)
Every choice and every change of an address, and the hold on a changed one.
- id, tenant_id (**`ON DELETE SET NULL`**, so a held name stays held when the business is deleted)
- old_address, new_address (either may be null: the first choice has no old one; a removal has no new one)
- changed_from: `business` (its one choice) | `admin` (the owner's change, from the admin area)
- changed_by (the user), note (the admin's own, up to 500 characters)
- held_until: until when `old_address` may not be taken by another business (90 days after an admin's change;
  null for a first choice). `own_address_held(candidate, for_tenant)` reads it.
- created_at
- **Row-level rules: none, and nothing is granted to a signed-in or signed-out user.** Only the server reads or
  writes it. An admin's change is also written to `admin_activity_logs` (`change_address`).

## Indexes
- quotes: (tenant_id, created_at desc), (tenant_id, status), (quote_request_id);
  T-224: (tenant_id, updated_at desc) `idx_quotes_tenant_updated_at`, the dashboard's pulse
- quote_requests: (tenant_id, created_at desc), (customer_email), (job_postcode);
  T-224: (tenant_id, customer_email) `idx_quote_requests_tenant_customer_email`, "has this customer asked before?"
- services: T-224: (tenant_id) where `active` `idx_services_tenant_active`
- assistant_calls: T-224: (tenant_id, updated_at desc) where `status = 'ended'` `assistant_calls_ended_updated_idx`,
  the pulse's question about finished calls (a call under way is not in it)
- quote_feedback: (tenant_id, status) where `status = 'pending'` (migration 17): the pending questions' count
- assets: (tenant_id, created_at desc)
- tenant_sites: (tenant_key), (domain)
- T-226 (migration 65): email_suppressions: primary key (email); no other new index (the new tenants columns
  are read with the business's row).
- T-225 (migration 64): data_exports: unique (tenant_id) where `status in ('queued','working')`
  `data_exports_one_open_idx`, (tenant_id, created_at desc) `data_exports_tenant_idx`, (expires_at) where
  `status = 'ready'` `data_exports_expiry_idx`; tenants: (delete_after) where `closing_at is not null`
  `tenants_delete_after_idx`; account_deletions: (purge_started_at) where `finished_at is null`
  `account_deletions_open_idx`

## RLS
- All tenant tables restricted by `tenant_id` for authenticated users.
- **Signed-out callers (the public key) hold no privilege on any table, and there is no rule for "public"**
  (migration 43, T-173, AD-054). The public quote view, the form and every other public page read and write
  through the server (service role), which checks the quote's link token or the business's key.
- `user_profiles`: `role` is `owner` (every sign-up) or `admin` (the platform's own role; granted only by
  `scripts/set-platform-admin.sh`). A guard trigger lets only the service role change `id`, `tenant_id` or
  `role`; a user can change its own `display_name`.
- `subscriptions`: read by the business, written by the server only.
- Guarded columns on `tenants`: `slug` (migration 32), `is_demo` (migration 36), `suspended_at`, `suspended_reason`
  and `free_warning_sent_at` (migration 44), `own_address`, `own_address_chosen_at` and `own_address_later_at`
  (migration 49), `closing_at`, `delete_after`, `closed_by`, `closing_state` and `purge_started_at`
  (migration 64, `tenants_closing_guard`).
- `data_exports` (migration 64): a business reads its own rows without `r2_key` and `requested_by` (a column
  grant); the server only writes. `account_deletions` (migration 64): no rule and no grant; the server only.
- `own_address_changes` (migration 49): no rule and no grant; the server only.
### WhatsApp channel (migration 25; T-175, migration 42)
- whatsapp_configs: one row per business, **server-only** (no policy or grant for a signed-in browser since
  migration 42). tenant_id (unique), phone_number_id (unique: the webhook routes by it), display_phone_number,
  verified_name, access_token_encrypted, is_active, connection_method (manual | embedded), waba_id, business_id,
  number_kind (new_number | business_app), token_expires_at, expiry_warned_at, app_secret_encrypted (manual only),
  registered_at, registration_pin_encrypted, messages_ready_at, connected_at. Every `_encrypted` value is
  AES-256-GCM under `WHATSAPP_ENCRYPTION_KEY` (lib/whatsapp-crypto.ts); values from before T-175 are AES-256-CBC
  and still read.
- whatsapp_conversations, whatsapp_messages: the tables are unchanged (migration 25). How they are used changed
  in T-177 (no migration):
  - a conversation's `status` becomes `completed` when its request is made, so the next message from that
    customer starts a new conversation;
  - `intake_data` also holds `_ownerRepliedAt` (when the business last replied to that customer from its own
    app), `_retries`, and `_quoteId` (the quote the chat produced);
  - an inbound message the assistant did not answer has `content` and `media_url` null; an outbound message's
    stored text never carries the token of an estimate's link.
- A photo sent in a chat (WhatsApp, SMS) is an `assets` row like any other; since T-177 a JPEG also has a small
  copy in storage at `<r2_key>.small` (no row, as for a form photo).
- T-178 (no migration, no new column): three things kept in existing JSON columns.
  - `quote_requests.source_json.serviceSuggestion` (`serviceId`, `serviceName`, `reason`): the request form
    thought another of the business's services fits a description-only request. The worker reads it and holds
    the quote for review.
  - `quotes.content_json.error`, `failedAt`, `failedNotifiedAt` on a failed quote: why (for us only), when, and
    when the business was emailed about it. `failedNotifiedAt` is what keeps it to one email.
  - `quotes.content_json.busy` (T-203; `requeues`, `busyRetries`, `overflowCalls`, `lastAt`, `lastRun`): only
    while a request waits after being put back because an AI provider was busy on every provider. The queue
    consumer reads it to tell busy requeues from real tries; pricing the quote writes its content over it.
  - `quotes.content_json.photosUnread` (T-204; `steps[]` of `{ step: 'photos' | 'measurement' | 'label' |
    'extras', why: 'error' | 'timeout' | 'bad_answer' | 'not_loaded' | 'no_model' }`, `at`): a photo reading
    failed, so the quote was held for the business (`pending_review`, `review_hold: 'check'`) and is never sent
    by itself. Shown as "Photos could not be read". Never the provider's words.
  - A price line's `quantitySource` `{ type: 'derived', formula: 'max(0, <question> - 1)' }` is "each
    additional"; `missingMeansZero` on a `form_field` source, and any optional number question, means "left
    empty = 0" (T-204, `packages/shared/src/pricing-links.ts`).
  - `quotes.pricing_trace_json.timings` (T-203 additions): `busyRetries` and `overflowCalls` (always, 0 when
    none, over every run of the job), `busyRequeues` and `lastRun` (when it was put back), `finishedAt`.
  - `quotes.content_json.retryCode` (`hash`, `expiresAt`): the hash of the one-time code
    `scripts/retry-failed-quote.sh` writes; the retry route removes it as it uses it.
  - There is no `quotes.error_message` column. Code that wrote one had its whole update refused.
- T-179 (no migration, no new column): a combined quote (AD-061; `packages/shared/src/quote-sections.ts`).
  - `quotes.pricing_json.breakdown` is the MAIN service's lines, exactly as on any quote.
  - `quotes.pricing_json.sections[]` are the added services (at most two): `serviceId`, `serviceName`,
    `breakdown[]` (that service's lines, with its own marked minimum entry while its floor applies), `subtotal`,
    `taxExempt?`, `addedBy` (`customer` | `business`), `addedAt`, `answers[]` (`key`, `label`, `value`),
    `awaitingApproval?` (the customer added it and its service, or the main one, holds until approved: while
    the quote is `pending_review` the customer sees no price for this part). The key
    is absent on a single-service quote, which is how every older quote stays as it was.
  - `quotes.pricing_json.subtotal`, `taxAmount` and `total` are the combined figures: main + every section, tax
    worked out once on the taxed amount (a tax-exempt service's section is left out of it).
  - `quotes.content_json.alsoAsked[]`: what else the customer asked for (`id`, `words`, `serviceId` | null,
    `serviceName`, `state`, `price?`, `questions?`, `priceOnApproval?`). Written by the worker on the first pass; replaces
    `crossServicePricing`, which only quotes made before T-179 carry.
  - `quotes.content_json.sectionsBefore` (`status`, `approvedAt`, `reviewHold`): where a sent quote stood before
    a customer's added service sent it back for review; used to put it back if they remove it.
  - `quotes.service_id` stays the main service: analytics count the quote under it. Accuracy counts a combined
    quote in Overall only.

### SMS channel (T-136, migration 27)
- sms_configs: tenant_id (unique), phone_number (E.164, unique), messaging_service_sid, is_active, a2p_brand_registered, a2p_campaign_registered
- sms_conversations: same shape as whatsapp_conversations + consent_notice_sent
- sms_messages: provider_message_id, direction, message_type, from/to, content, media_url, segments, status (received | sent | test | blocked_opt_out | failed)
- sms_opt_outs: tenant_id + phone (unique), opted_out, last_keyword — checked before every send; only the customer's START clears it
