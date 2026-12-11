# Production deploy — us-launch (T-133 → T-136, T-134, queue processing)

**Deadline: before 2026-12-01.** On that day Google reroutes `gemini-2.5-flash` to
`gemini-3.5-flash-lite` (measured at ≈3× the real wall area in T-135) and
`gemini-2.5-pro` to `gemini-3.8-flash`. Production runs the old 2.5 code until this ships.

Production: web `https://qolumns.com` since T-174 (Vercel project `estimator-web`; the earlier address
`https://estimator-web-phi.vercel.app` keeps serving),
worker `https://estimator-worker-production.billgajen.workers.dev`, Supabase `ygsuzeveesgrafgpkrev`.
Run every command from the repo root unless the step says otherwise.

**Why this order:** migration 26 must be in before any new code runs, because the new code selects
`tenants.region`. The new worker **requires** the shared token, so the web app must already send it:
the web deploys first (still in sync mode), then the worker, then the switch to the queue. Production keeps
working at every step.

| # | Step | Touches production |
|---|---|---|
| 0 | Workers Paid | done (owner, 2026-11-08) |
| 1 | Local checks | no |
| 2 | Read-only production checks | read only |
| 3 | Create the two queues | Cloudflare |
| 4 | Migrations 26, 27, 28 | Supabase |
| 5 | Shared worker token | Cloudflare + Vercel env |
| 6 | Other Vercel env vars | Vercel env |
| 7 | Merge to `main` and deploy the web app (still sync) | Vercel |
| 8 | Deploy the worker (queues + token auth) | Cloudflare |
| 9 | Switch to queue processing | Vercel env + redeploy |
| 10 | Smoke test | production data (two test accounts) |

---

## 1. Local checks

```bash
pnpm typecheck && pnpm lint && pnpm -r test && pnpm build
```
Last run (2026-11-08, `us-launch` @ the queue commit): typecheck ✓, lint ✓ (only the existing `<img>`
warnings), tests web 63 ✓ and worker 336 ✓, builds ✓. The queue path was also run end to end locally
(simulated Cloudflare Queue, token auth on): S08 submission **3.3 s** (sync was 78 s), clarify 0.5 s,
consumer priced both runs, £435.54 exact.

## 2. Read-only production checks

```bash
npx vercel env ls production
(cd apps/worker && npx wrangler secret list --env production)
```
Note down:
- Vercel: is `CLOUDFLARE_WORKER_URL` there? (It must be.) Is `CLOUDFLARE_WORKER_TOKEN` there? (It will be replaced in step 5.)
  Are `POSTMARK_API_TOKEN` and `POSTMARK_FROM_EMAIL` there? (Needed by step 9.)
- Either list: **no** `AI_MODEL_*` and **no** `ADJUDICATION_MODEL`. A pin like that overrides the model
  registry. If the worker has `ADJUDICATION_MODEL`, remove it:
  `(cd apps/worker && npx wrangler secret delete ADJUDICATION_MODEL --env production)`

## 3. Create the queues

```bash
(cd apps/worker && npx wrangler queues create quote-jobs && npx wrangler queues create quote-jobs-dlq)
```
Both must print "Created queue". If one says it already exists, that's fine.

## 4. Migrations 26, 27, 28

```bash
bash scripts/deploy-migrations-26-28.sh
```
The script reads the management-API token from the keychain, as for migrations 24–25. It **refuses to run
unless production is at exactly 25**, then applies 26 → 27 → 28 one file at a time and records each in
`supabase_migrations.schema_migrations` straight away. Each file is one transaction, so a failure leaves
that file fully unapplied. Never re-run 27 by hand after it has succeeded: its triggers and policies aren't idempotent.

Expected last line: `region_cols 2`, `gb_tenants` = `all_tenants` (every existing business is backfilled
to GB), `sms_tables 4`, `us_plans 3`, `legacy_active 0`.

## 5. Shared worker token

One line, so the same value reaches both sides:
```bash
T="$(openssl rand -hex 32)"; (cd apps/worker && printf '%s' "$T" | npx wrangler secret put CLOUDFLARE_WORKER_TOKEN --env production) && npx vercel env rm CLOUDFLARE_WORKER_TOKEN production --yes 2>/dev/null; printf '%s' "$T" | npx vercel env add CLOUDFLARE_WORKER_TOKEN production --sensitive --yes; unset T
```
The live worker ignores the secret until step 8, and the live web app ignores the new env until step 7 redeploys it.
Check that `npx vercel env ls production | grep CLOUDFLARE_WORKER_TOKEN` shows it.

## 6. Other Vercel env vars

| Variable | Value |
|---|---|
| `SMS_TEST_MODE` | `true` until Twilio and A2P 10DLC are ready (texts are logged, never sent) |
| `POSTMARK_API_TOKEN`, `POSTMARK_FROM_EMAIL` | **Required before step 9, on Vercel AND the worker.** The worker sends the "estimate ready" email; the web app sends the others. Customers who close the widget get their estimate only by email. Worker: `(cd apps/worker && printf '%s' 'VALUE' \| npx wrangler secret put NAME --env production)` |
| `STRIPE_PRICE_US_{STARTER,PRO,BUSINESS}_{MONTHLY,ANNUAL}_USD` | Optional now: test-mode ids from `apps/web/scripts/stripe-setup-plans.mts`. Without them checkout returns `NO_STRIPE_PRICE`, but the pricing page still renders |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` | Leave unset (`/api/sms/webhook` returns 503 without them) |
| `SYNC_QUOTE_PROCESSING` | Leave at `true` for now. Step 9 changes it |

Vercel pattern: `printf '%s' 'VALUE' | npx vercel env add NAME production --sensitive --yes`.

Checked 2026-11-08 (step 2): neither side has Postmark set, the worker has no `AI_MODEL_*`/`ADJUDICATION_MODEL`, and Vercel has `CLOUDFLARE_WORKER_URL` but no `CLOUDFLARE_WORKER_TOKEN`.

## 7. Merge `us-launch` into `main` and deploy the web app (still sync)

```bash
git checkout main && git pull --ff-only
git merge --no-ff us-launch -m "Merge us-launch: region layer, model registry, SMS, US plans, queue processing"
pnpm typecheck && pnpm -r test
git push origin main
```
If Vercel → estimator-web → Settings → Git shows the GitHub repo connected, the push deploys production.
Wait for that deployment to say **Ready**. If not, run `npx vercel deploy --prod` from the repo root.
Then open `https://qolumns.com/pricing` and check that it loads.

## 8. Deploy the worker

```bash
(cd apps/worker && npx wrangler deploy --env production)
curl -s https://estimator-worker-production.billgajen.workers.dev/health
curl -s -o /dev/null -w "%{http_code}\n" -X POST https://estimator-worker-production.billgajen.workers.dev/process -d '{}'
```
The deploy output must list `QUOTE_JOBS: quote-jobs` as a producer and `quote-jobs` as a consumer. Expected
results: health returns `"status":"ok"`, and the unauthenticated `/process` returns **401**. Anything else, stop.

## 9. Switch to queue processing

```bash
npx vercel env rm SYNC_QUOTE_PROCESSING production --yes; printf '%s' 'false' | npx vercel env add SYNC_QUOTE_PROCESSING production --yes
npx vercel deploy --prod
```
Leave `(cd apps/worker && npx wrangler tail --env production)` running in a second terminal for step 10.

## 10. Production smoke test

Use two new test accounts (signup defaults to US; the onboarding region picker sets GB). For each one:
onboarding → pick the region → apply the painting pack → Widget page → open the hosted widget link
(`/embed/<tenantKey>`) → submit an exterior job with 2 photos of a house front.

**Queue path** (both quotes)
- [ ] The widget switches to "Preparing your estimate" within a few seconds (no long spinner)
- [ ] `wrangler tail` shows `POST /trigger 200`, then `[Worker] Processing job: quoteId=…, retry=0/3`
- [ ] "Open the estimate page" shows the preparing panel and turns into the estimate without a reload
- [ ] The customer email arrives (Postmark)

**GB painting quote** (`Painting & Decorating (UK)`, region GB)
- [ ] `£`, `VAT` when tax is on, day/month dates, postcode wording, grade seal, takeoff in sqm
- [ ] Breakdown sums to the subtotal, and total = subtotal + tax

**US painting quote** (`Painting (US)`, region US)
- [ ] `$`, `Sales tax`, US date order, ZIP code label in the widget, quantities in sq ft
- [ ] Rates are still the `TODO-OWNER` placeholders. Check the format, not the figures

**Models actually used** (Supabase → SQL editor):
```sql
select id, status,
       pricing_trace_json->'aiUsage'->'byTask' as by_task,
       pricing_trace_json->'aiUsage'->'estimatedCostUsd' as usd
from quotes order by created_at desc limit 2;
```
- [ ] Every `model` is `gemini-3.8-flash` or `gemini-3.1-pro-preview`. **No `gemini-2.5-*`**

**Pricing page** (`/pricing`, signed out)
- [ ] Starter $49, Pro $99, Business $199 a month; annual $490 / $990 / $1,990 ("two months free")
- [ ] The Pro card says 14-day free trial, card required
- [ ] With the Stripe ids set: "Start 14-day trial" opens Stripe test checkout (card 4242 4242 4242 4242)

## Rollback

- **Queue misbehaving:** set `SYNC_QUOTE_PROCESSING=true` and run `npx vercel deploy --prod`. The new worker
  still serves `/process` (with the token). This is the fastest lever, but photo quotes over 60 s will time out again.
- Web: Vercel → Deployments → promote the previous production deployment.
- Worker: `(cd apps/worker && npx wrangler rollback --env production)`. The old worker ignores the token.
- Migrations stay in place. They are additive and the old code ignores the new columns and tables. A full rollback
  puts production on the 2.5 models again, so only do it before 1 December.

---

# What T-242 changed (11 December 2026)

The sign-up page continues Home's story, phone first (Docs/CHANGELOG.md, T-242, AD-254 to AD-256): a line over the
fields ("10 free quotes · No card needed · No contract", from FREE_ALLOWANCE), Home's phone picture under the form on a
phone and beside it from 1024 px (dollars; pounds for a UK visitor), "Next: add your services and prices, then share
your quote link." under the button, and the Vercel event `signup_form_focus` once per page load. Sign-up now has its own
frame (`app/(signup)`); log-in, forgot and reset are unchanged. **Web only. No migration, no worker change, no setting.**
**Roll back:** promote estimator-3tglygdk4 (T-241). Nothing else to undo.

**Deployed 2026-12-11:** web **estimator-dik8b2tdm** by `bash scripts/deploy-web.sh` from main at commit ce44c6a,
aliased to qolumns.com, IndexNow sent (16 addresses). It replaced estimator-5j5pjf9nx (commit ccb17fa, deployed the
same hour): there the card's fade-in held the largest paint back (LCP 1.7–2.6 s against 1.29 s before), so the card no
longer fades in and the picture's photo loads lazily. Checked after: /, /signup, /login, /api/health 200; /signup has
the line, the picture and the next-step line, /login none of them. Speed on live (`t242-speed.mts`, slow 4G, CPU 4x,
390 x 844, 7 runs after, 5 before): cookie choice stored, first paint and LCP 1320 ms (before 1292 ms), INP 64 ms
(before 88 ms), the element the next-step line; as this UK visitor with the banner shown, LCP 2088 ms (before 1992 ms),
the element the banner's text. Within the speed rule (+28 ms and +96 ms). Found on live, not changed: a UK/EU visitor
who has not answered the cookie banner has the button covered by it at 390 x 664 (banner 406–648 px, button 483–523 px);
the Business name field is clear. It was covered before T-242 too.

---

# What T-241 changed (10 December 2026)

Home's first phone screen, design option B "price up close" (Docs/CHANGELOG.md, T-241, AD-251 to AD-253): under 640 px
the ad's headline (26 px, two lines), one fixed subline, a picture drawn in code (the form card with the 8 KB room photo,
an arrow, the $1,200.00 estimate), one full-width yellow button and "No contract. Cancel any time."; the header's "Try it
free" hidden on Home on a phone; the hero photograph not shown and not downloaded under 640 px. From 640 px nothing
changed. **Web only. No migration, no worker change, no setting.**
**Roll back:** promote estimator-rnap0rloe (Clarity, 8 Dec). Nothing else to undo.

**Deployed 2026-12-10:** web **estimator-3tglygdk4** by `bash scripts/deploy-web.sh` from main at commit 617baa5,
aliased to qolumns.com, IndexNow sent (16 addresses). Checked after: /, /pricing, /features, /signup, /api/health and
/?h=every-job 200. `verify-t241` against qolumns.com from this machine (a UK visitor: the UK twin and the cookie
banner): 93/117, every failure the UK view itself (pounds instead of $1,200.00; the banner's three links above the fold
and its text the largest paint); the motion, the header button on Home and Pricing, and every hero box at 640, 768,
1024 and 1280 px equal to before all pass on live. The US view (no banner, dollars) passed 117/117 on the built app.
Speed on live after (`t241-speed.mts`, slow 4G, CPU 4x, 5 runs): with a cookie choice stored (as a US visitor sees it)
LCP 1712 ms on / and 1748 ms on /?h=10pm, the element the headline, the photograph never fetched; as this UK visitor
(banner shown) LCP 2624 / 2524 ms, the element the banner's text. Before (same profile, same machine, banner shown):
LCP 2372 / 2360 ms, the painter photograph.

---

# What T-239 changed (8 December 2026)

Meta's sign-up events come only from real sign-ups (Docs/CHANGELOG.md, T-239, AD-247 to AD-249). CompleteRegistration
is sent once by the server at a new account's first email confirmation (and by the dashboard's pixel with the same
id); the sign-up page and `/api/marketing/event` no longer send it, and the sign-up answer is `{ ok: true }` for every
address. StartSignup: our own pages, people only, one per visitor and per address per 30 minutes. **Web only. No
migration, no worker change.**
**Roll back:** promote estimator-6wy46it6l (T-238). Nothing to undo in the database (the claim is in Auth's app
metadata; accounts claimed meanwhile simply keep it).

**Deployed 2026-12-08:** web **estimator-niag0hidh** by `bash scripts/deploy-web.sh` from main at commit 4a02e4f,
IndexNow sent. Checked after, sending nothing to Meta and making no sign-up: /, /pricing, /signup, /api/health 200;
CompleteRegistration to `/api/marketing/event` from our origin in a phone browser's user agent → 400; StartSignup from
curl → 200 `{ sent: false }`; from another site → no `q_started` cookie.

---

# What T-238 changed (7–8 December 2026)

Clicks on partners' outreach links (`?p=<code>`): recorded by the browser (sendBeacon after load, then `?p=` removed),
read by the partners pipeline at `GET /api/partner-clicks?since=` with `PARTNER_CLICKS_TOKEN`; footer "Partners";
one Privacy Policy line; the 12 failing web test files and verify-t165/t201/t225/t177 fixed (Docs/CHANGELOG.md, T-238,
AD-244 to AD-246). **Migration 71, then web. No worker change.**
**Roll back:** promote estimator-bmx0jrdqk (T-237). The migration is additive and can stay (to remove it:
`DROP FUNCTION partner_clicks_since(timestamptz); DROP TABLE partner_clicks;`).

**Deployed 2026-12-08:** migration 71 run by the owner (`bash scripts/deploy-migration-71.sh`: latest 71, tables 57 → 58,
policies 106, businesses 11 and quotes 33 unchanged, row security on, no public grants, nothing callable by the public),
then web **estimator-6wy46it6l** at ~09:57 UTC by `bash scripts/deploy-web.sh` from main at commit fa2fe3d, IndexNow sent.
`PARTNER_CLICKS_TOKEN` set in Vercel Production (sensitive) before the deploy; a copy in this Mac's keychain, item
"Qolumns PARTNER_CLICKS_TOKEN". Checked after: a phone browser on https://qolumns.com/?p=k7m2pq&utm_source=check sent
ONE beacon after load with `{"code":"k7m2pq","page":"/"}` (answered by the checking browser, so no row was written),
the bar ended on /?utm_source=check, no cookie or storage held the code, canonical https://qolumns.com, footer link
to https://qolumnspartners.affonso.io. The endpoint: 200 `{"until":…,"clicks":[]}` with no-store; no token 401, a
wrong one 401, no since 400, POST 405. The beacon route: a robot 204 (nothing written), a bad code 400. Privacy line
live. /, /pricing, /signup, /api/health 200.

---

# What T-237 changed (7 December 2026)

Sign-up asks only Business name, Email and Password (Docs/CHANGELOG.md, T-237, AD-243). The server decides the country
and currency (the request's country, the q_cc cookie, the browser's time zone, US) and passes them to handle_new_user as
before. "How did you hear about us?" is gone from the form; old answers stay. **Web only. No migration, no worker
change.** **Roll back:** promote estimator-jrmmswph1 (T-236).

**Deployed 2026-12-07 ~20:21 UTC:** web estimator-bmx0jrdqk by `bash scripts/deploy-web.sh` from main at commit 29caad7,
aliased to qolumns.com, IndexNow sent. Checked after (a phone-sized browser, nothing submitted): /signup shows
Business name, Email, Password and "Create account", and no Country, Currency or "How did you hear about us?".
/, /signup, /privacy, /api/health 200.

---

# What T-236 changed (7 December 2026)

What ad visitors do on our marketing pages (Docs/CHANGELOG.md, T-236, AD-239 to AD-242): a pixel PageView on every page
change inside the site, `StartSignup` once a visit (browser and server, one event id), and named events for the page-view
counter (`cta_click`, `video_play`/`video_half`/`video_end`). **Web only. No migration, no worker change.** Microsoft
Clarity was built but NOT shipped (Home's INP more than 10% worse with it; local branch `t236-with-clarity`).
**Roll back:** promote estimator-iao3isq9m (T-235).

**Deployed 2026-12-07 ~14:23 UTC:** web estimator-jrmmswph1 by `bash scripts/deploy-web.sh` from main at commit fd775f7,
aliased to qolumns.com, IndexNow sent. Checked after, in a browser that stood in for Meta's and Vercel's scripts and
blocked our event route (so nothing reached Meta or Vercel), choice "accepted" (this machine is asked: q_ask=1):
/pricing → /features (footer link) → the first main button → /signup gave 3 PageViews, ONE StartSignup to the pixel,
one route request with the same id and no email, and `cta_click {cta: "hero"}` through the counter's filter; no Clarity.
The counter's script on production is `/7c3dfbedb1cb5fde/script.js` (Vercel's project address, identical to
`/_vercel/insights/script.js`), so Web Analytics is on. Route: StartSignup with Sec-GPC → `sent:false`; an event off the
list → 400. /, /pricing, /features, /signup, /privacy, /cookies, /api/health 200.

---

# What T-235 changed (6 December 2026)

WhatsApp go-live polish (Docs/CHANGELOG.md, T-235, AD-234 to AD-238): an estimate link previews as the business, a
test message's delivery failure says why (one mapping of Meta's codes), the floor plan's letter and length never
overlap, WhatsApp live in the code, Murph reads a new email address back before sending and prices the same answers
once. **Migration 70, then the web app. No worker change** (its bundle is byte-for-byte the same as before).
**Roll back:** web = promote estimator-d2u5nwd8n (T-233); migration 70 is additive (one nullable column) and can stay.
The mobile app's floor plan fix needs a new app build (no over-the-air updates).

**Deployed 2026-12-06 ~21:48 UTC:** backup ~/qolumns-backups/2026-12-06T21-14-47Z; migration 70 by
`scripts/deploy-migration-70.sh`, run by the owner (rehearsed locally from 69 and again at 70; on production Before/After
matched: policies 106, businesses 11, messages 15 with an unchanged fingerprint, quotes 33; new_column 0 → 1, integer,
nullable, codes_kept 0); web estimator-iao3isq9m by `bash scripts/deploy-web.sh` from main at commit 43b1cb2, aliased to
qolumns.com, IndexNow sent. Checked after: /q/<id> with no token answers "Your estimate", og:image = its own card, noindex;
/q/<id>/preview-image 200 image/png (the first request, within a minute of the alias, was 404; every one after 200);
/api/whatsapp/send?messageId= 401 signed out; /, /pricing, /features, /api/health 200; Pricing has no "Releasing 13
December".

---

# What T-234 changed (6 December 2026)

Murph phone call fixes from a real UK test call (Docs/CHANGELOG.md, T-234, AD-228 to AD-233): no zero or empty price,
any unit through one shared converter, "I don't know", an unusual value checked once, the estimate by email waits for
an address, a goodbye followed by a request or her line cut off does not end the call. **Web deploy, no migration, no new
setting.** The worker has one change (`apps/worker/src/phone/call.ts`: her `end_call` is not acted on while her last line
is cut off); deployed separately, below. Everything else, the referee's goodbye rule and the `end_call` refusal while a
send waits included, is in the web app. **Roll back:** web = promote estimator-7nsjr8cdc (T-232b); worker = `npx wrangler
rollback d03de065-a578-4539-b6e2-dc794d489bfd --env production` (T-229).

**Deployed 2026-12-06 ~19:22 UTC:** web estimator-3smz0vrj7 by `bash scripts/deploy-web.sh`, aliased to qolumns.com,
IndexNow sent. Deployed from a clean worktree of commit 1ae33d4 (T-234 alone): the uncommitted T-233 (Affonso) was NOT
deployed. Checked after: /, /privacy 200 (no Affonso text), /app/services 307 signed out, the tool route 401 without a call.

**Worker deployed 2026-12-06 ~20:36 UTC:** 347205d9-5e91-4691-81f5-98b5cff1f73c (`cd apps/worker && npx wrangler deploy
--env production`), from a clean worktree of commit 4809f3c (`pnpm install --frozen-lockfile`), so the uncommitted T-233
stayed out. It replaced d03de065 (T-229; T-230 to T-232 changed no worker code). Checked after: the worker's /health 200,
/ 401 without the token; qolumns.com/api/health 200.

---

# What T-233 added (6 December 2026)

Affiliate tracking with Affonso (Docs/CHANGELOG.md, T-233, AD-222 to AD-227). **Web only: no migration, no worker
change** (`bash scripts/deploy-web.sh`). New setting: `NEXT_PUBLIC_AFFONSO_ID` = the `data-affonso` value of Affonso's
snippet (public; read at build time: set it in Vercel Production BEFORE the deploy; without it nothing of Affonso loads
and the banner shows only for the pixel). **Roll back:** promote the previous web deployment (estimator-3smz0vrj7,
T-234, which has no Affonso); then nothing loads Affonso, and Checkout sends only `tenant_id` again.

**Deployed 2026-12-06 ~20:51 UTC:** web estimator-d2u5nwd8n by `bash scripts/deploy-web.sh` from main at commit 98b6296,
aliased to qolumns.com, IndexNow sent; `NEXT_PUBLIC_AFFONSO_ID` set in Vercel Production by the owner before it. No
worker change. Checked after, with fresh headless Chromium on production (the banner showed, so the visitor was asked):
on /?via=t233check and /signup, before a choice no request to affonso.io, no pixel tag, no `window.Affonso`, cookies only
`q_cc` and `q_ask`; after "Accept" the pixel (cdn.affonso.io/js/pixel.min.js) loaded, `window.Affonso` existed and, from
the partner link, `api.affonso.io/v1/track` was called; after "Reject", nothing from Affonso. The made-up partner code set
no `affonso_referral` cookie (Affonso gives a click id only for a real partner link: the owner's test, OWNER-TODO T-233).

---

# What T-232b changed (5 December 2026)

Reditus dropped (Docs/CHANGELOG.md, T-232b, AD-221). **Web only: no migration, no worker change**
(`bash scripts/deploy-web.sh`). `NEXT_PUBLIC_REDITUS_ID` removed from Vercel Production before the deploy. Checkout, the
Stripe customer, the confirm route, the cookie banner and the Privacy and Cookies pages are back to before T-232; the
Affiliate Terms and the UK fixes stay. **Roll back:** promote estimator-hrm3aln27 (T-232, with Reditus: it was built with
the id, so it would load Reditus again).

**Deployed 2026-12-05 ~14:50 UTC:** web estimator-7nsjr8cdc. Checked after, with ?red=test: a fresh headless Chromium
on home, pricing and sign-up (accepting the banner, which names Meta only) and the owner's signed-in Chrome on the
dashboard: no request to getreditus.com, no `_gr_id` or `q_joined` cookie, no `gr` on the page; /privacy and /cookies
without Reditus; /affiliate-terms says "through our affiliate platform".

---

# What T-232 added (5 December 2026)

Affiliate tracking (Reditus), the Affiliate Terms, small UK fixes (Docs/CHANGELOG.md, T-232). **Web only: no migration, no
worker change** (`bash scripts/deploy-web.sh`). New setting: `NEXT_PUBLIC_REDITUS_ID` (public, read at build time: set it
before the deploy; without it nothing of Reditus loads and the banner shows only for the pixel). **Roll back:** promote
the previous web deployment (estimator-jbkz923yr, the T-231 fix).

**Deployed 2026-12-05 ~13:55 UTC:** web estimator-hrm3aln27 (NEXT_PUBLIC_REDITUS_ID set in Production first).
Checked after: /affiliate-terms 200, /affiliatterms 308, footer link; https://qolumns.com/?red=test from the UK: the banner
names Meta and Reditus, nothing from Reditus before a choice, after Accept v2.js and its page view (tr.getreditus.com),
`_gr_id` on .qolumns.com for 60 days. The test sign-up is the owner's (OWNER-TODO T-232).

---

# What T-231 added (5 December 2026)

UK phone lines: each UK business registers itself, with Companies House lookup (Docs/CHANGELOG.md, T-231). **Order: back
up, migration 69 (`bash scripts/deploy-migration-69.sh`, additive: the new table phone_registrations), then the web app
(`bash scripts/deploy-web.sh`). No worker change.** The T-231 web app needs migration 69 (a UK business's Phone tab reads
the table). Settings (names only): `COMPANIES_HOUSE_API_KEY` (optional: without it "Find your company" is hidden);
`ALERT_EMAIL` must be set (a bundle names it for Twilio's notices); `PHONE_UK_HOLD`, `PHONE_UK_BUY`, `PHONE_UK_OPEN`
(OWNER-TODO T-231). `TWILIO_GB_BUNDLE_SID` and `TWILIO_GB_ADDRESS_SID` are no longer read. **Roll back:** promote
estimator-6vwg17rww (T-230); migration 69 can stay. **Deployed 5 Dec 2026, about 09:45 UTC:** backup
~/qolumns-backups/2026-12-05T09-38-26Z; migration 69 (Before/After matched: policies 106, businesses 11, numbers 2 with an
unchanged fingerprint, calls 19, quotes 31; new table 1; row security on; no client can touch it); `PHONE_UK_HOLD=true`
added to Production; web estimator-fpilx77ht, aliased to qolumns.com, IndexNow sent. After the deploy: /, /gb,
/api/health 200; /api/assistant/phone and /api/assistant/phone/companies 401 signed out; /api/phone/bundle-status 404 for
a registration that is not ours. **Fix deployed 5 Dec 2026, about 10:18 UTC (web only, estimator-jbkz923yr, commit c4c80bd; roll back = promote estimator-fpilx77ht):** the confirm screen sends what its fields show, a limited company's name must end in Limited or Ltd, addresses are made with AutoCorrectAddress=false (CHANGELOG "T-231 fix"). After it: /, /api/health 200; /api/assistant/phone 401 signed out; /api/phone/bundle-status 404 for a registration that is not ours.

---

# What T-230 added (4 December 2026)

Phone tab, numbers by country, trial numbers, Settings in groups (Docs/CHANGELOG.md, T-230). **Order: back up, migration
68 (`bash scripts/deploy-migration-68.sh`, additive: phone_lines gains rules_json, trial, from_pool, assigned_at), then
the web app (`bash scripts/deploy-web.sh`). No worker change.** The T-230 web app needs migration 68. New settings (names
only, all optional; UK numbers stay off without them): `PHONE_UK_OPEN`, `TWILIO_GB_BUNDLE_SID`, `TWILIO_GB_ADDRESS_SID`.
**Roll back:** promote the previous web deployment in Vercel (estimator-ny9i166jt, T-229); migration 68 is additive
and can stay (the T-229 web app ignores the new columns). **Deployed 4 Dec 2026, about 22:05 UTC:** backup ~/qolumns-backups/2026-12-04T21-57-10Z; migration 68 by `scripts/deploy-migration-68.sh` (Before/After matched: policies 106, businesses 11, numbers 2 with an unchanged fingerprint, calls 18, quotes 31; new columns 4; no client can touch phone_lines); web estimator-6vwg17rww by `bash scripts/deploy-web.sh`, aliased to qolumns.com, IndexNow sent. No worker change. **Roll back:** web = promote estimator-ny9i166jt (T-229); migration 68 is additive and can stay. After the deploy: /, /gb, /api/health 200; /api/assistant/phone 401 signed out (GET and PUT); an unsigned /api/phone/voice 404. No number bought, no call made, nothing signed in was tried on production.

---

# What T-227 added (3 December 2026)

"Get it live" and qolumns-app.js (Docs/CHANGELOG.md, T-227). Web only. **Deployed 3 Dec 2026, about 20:40 UTC: web only** (no migration, no worker change), `bash scripts/deploy-web.sh` -> estimator-7092ja5xz, aliased to qolumns.com, IndexNow sent. Commit 9a9ea36, not pushed. **Roll back:** promote estimator-b7wyedzxy (T-226) in Vercel; nothing else to undo. After the deploy: /, /api/health, /qolumns-app.js, /widget.js (the same file), /iframe-loader.js answer 200; /app/quote-link redirects to /app/get-it-live; /api/public/widget/status answers `{"available":false}` for an unknown key with `Access-Control-Allow-Origin: *`. No real business's key was tried on production and no request was sent. Checks before it: lint 0, typecheck 0, build-worker 0, the web unit tests 139 files / 4200 tests, build-web and verify-t227 42/42 (quick level, ~1 min 15 s); Murph's change: unit tests only (stand-in). The full level and the other quick-level scripts were not run (the ticket's speed rule); their edits for the new page and script are untested until the next quick run.

---

# What T-226 added (2 December 2026)

The order for T-226: **migration 65, then the worker, then the web app.** Back up the database first
(`bash scripts/backup-database.sh`, "Backups and restoring" below). Migration 65 is applied the way 64 was (its
script follows `scripts/deploy-migration-64.sh`). **Deployed 3 Dec 2026, about 14:40 UTC, in order:** production backed up (`~/qolumns-backups/2026-12-03T14-39-41Z`, 88 tables), migration 65 by `scripts/deploy-migration-65.sh` (rehearsed the same day on a local copy at 64 and again at 65; on production every Before/After figure as expected: 9 columns, 2 triggers, the 4 UK businesses pay in pounds, no Stripe customer moved, counts and fingerprint unchanged), then the worker (version 2a77f29d, health ok), then the web app (estimator-b7wyedzxy, `bash scripts/deploy-web.sh`, IndexNow sent). Production is at migration 65. Commits 93d841d and 46bd145, pushed on the owner's word on 3 Dec. Checks before it: quick level 45 of 45 (11 min 21 s; the web unit tests passed on a rerun after one repo-scan test timed out under load), Murph's full-level scripts t214, t216, t218b, t218bno, t218bask, t219, t219on (t219on passed on a rerun, 61 of 61, after a cold-server page timeout), the real-model emergency check 24 of 24; the full level was skipped on the owner's word (only Murph's instruction lines changed since it passed).

```bash
bash scripts/backup-database.sh
# migration 65 (supabase/migrations/00000000000065_t226.sql), by its deploy script
(cd apps/worker && npx wrangler deploy --env production)
bash scripts/deploy-web.sh
```

The migration is additive: nine nullable columns on `tenants` (`country`, `billing_currency`, five for the
service area's distance, `marketing_consent`, `marketing_consent_at`), `assistant_settings.estimate_calls`
(default false), the table `email_suppressions`, two guard triggers, and `handle_new_user()` replaced by the same
function reading the sign-up form's country and currency. It backfills `country` (GB market → GB, US market → US)
and `billing_currency` (a business with a Stripe customer → USD; the rest by market). The web app and worker of
T-225 run unchanged against it. **The web app and worker of T-226 NEED it:** their selects name
`tenants.country` and the distance columns, and PostgREST refuses an unknown column, so a web app ahead of the
migration fails the form, the quote link, the quote page and Murph at once. Without `email_suppressions` every
email still goes (the read fails open) but logs a warning on each send. To go back: web and worker to T-225's; the
migration can stay (each part's "to go back" lines are in the file).

After the migration every business's calls from its estimate are OFF (`estimate_calls` false): switch them on in
Assistant Murph, Settings, for any business that should keep them (OWNER-TODO, T-226 step 6).

## Settings added by T-226 (names only)

| Name | Where | Needed? | What it is |
|---|---|---|---|
| `STRIPE_PRICE_US_STARTER_MONTHLY_GBP`, `STRIPE_PRICE_US_STARTER_ANNUAL_GBP`, `STRIPE_PRICE_US_PRO_MONTHLY_GBP`, `STRIPE_PRICE_US_PRO_ANNUAL_GBP` | Vercel, Production (and the sandbox values locally) | **REQUIRED for a UK business to start a plan** | The Stripe price ids of Starter and Pro in pounds, made by `apps/web/scripts/stripe-setup-plans.mts` (tax-inclusive while `PLAN_TAX.vatRegistered` is false). Missing: checkout answers `400 NO_STRIPE_PRICE` for a business that pays in pounds |
| `POSTMARK_WEBHOOK_SECRET` | Vercel, Production | for the bounce webhook | The secret of `POST /api/webhooks/postmark` (basic auth's password, or the `X-Postmark-Webhook-Secret` header). Unset: the webhook answers 503 and nothing is marked; emails go as before |
| `NEXT_PUBLIC_UK_TEMPLATES` | Vercel, Production | off until the owner says | `on` shows the UK templates to UK businesses. Read at build time: redeploy after changing it |
| `POSTCODE_LOOKUP` | Vercel | optional | `off` switches the free postcode lookup off (postcodes.io, Zippopotam.us; keyless): no distance is checked. Unset = on |

The worker needs no new setting. `NEXT_PUBLIC_META_PIXEL_ID` is unchanged; since T-226 the pixel waits for consent
from UK, EU, EEA and Swiss visitors.

## After the T-226 deploy, signed out

- From a UK connection `/` and `/pricing` show £49 and £99 and "Prices for UK businesses"; from elsewhere $49 and
  $99 and "Prices in US dollars" (the country is the one Vercel gives the request).
- `POST https://qolumns.com/api/webhooks/postmark` with no secret answers 401 once `POSTMARK_WEBHOOK_SECRET` is set
  (503 before).
- `/gb` and `/pricing/gb` answer 200 (the pound twins; canonical to `/` and `/pricing`).

---

# Since launch: what T-225 added (2 December 2026)

The steps above are the one-time launch. This part is what every later deploy and the day-to-day running need
since T-225. The order for T-225 itself: **migration 64, then the worker, then the web app.**

```bash
bash scripts/deploy-migration-64.sh                      # refuses unless production is at 63 (or already has 64)
(cd apps/worker && npx wrangler queues list)             # see "Before a worker deploy" below, FIRST
(cd apps/worker && npx wrangler deploy --env production)
bash scripts/deploy-web.sh
```

`scripts/deploy-migration-64.sh` was rehearsed twice on the local database, the migration's own "to go back"
steps included. The migration is additive (two tables, five empty columns on `tenants`, one guard trigger,
four functions); the web app and worker of T-224 run unchanged against it. The web app of T-225 NEEDS it (its
Settings page reads `tenants.closing_at`). A web app ahead of the worker fails every "Download my data" at once
with "could not start": safe, but useless, so keep the order.

## Settings added or changed by T-225 (names only)

| Name | Where | Needed? | What it is |
|---|---|---|---|
| `DOCRAPTOR_API_KEY` | Vercel, Production | **REQUIRED for PDFs** | Since T-225 the live site never makes a watermarked test PDF. Without the key no PDF is made at all: see below |
| `DOCRAPTOR_TEST_MODE` | Vercel | no longer read on production | On production a key always means real documents. Anywhere else it works as before |
| `OPS_ALERT_WEBHOOK_URL` | Vercel, Production AND a worker secret | optional | A second place the owner's alerts go, beside `ALERT_EMAIL`: an `https://` webhook that takes a JSON post `{ text, source, at }` (a Slack incoming webhook; a Discord webhook with `/slack` on the end). Unset = email only, exactly as before. With it set and no `ALERT_EMAIL`, alerts go to the webhook alone |
| `SENTRY_DSN` | Vercel, Production AND a worker secret | optional | Error reports from the API routes and from the worker (our own small sender, no SDK). Unset = nothing is sent |
| `NEXT_PUBLIC_SENTRY_DSN` | Vercel, Production | optional | The same DSN, for the two error screens in the browser. It is baked in at build time: redeploy the web app after setting it |
| `R2_BUCKET_NAME` | Vercel | unchanged | If it is not set, the web app now falls back to the bucket the worker is bound to (`R2_DEFAULT_BUCKET` in `packages/shared/src/r2-bucket.ts`); before T-225 the fallback named a bucket no worker reads |
| `CRON_SECRET` | Vercel | already set | All eight daily jobs use it |

Worker secrets: `(cd apps/worker && npx wrangler secret put OPS_ALERT_WEBHOOK_URL --env production)` and the
same for `SENTRY_DSN`. Vercel: `printf '%s' 'VALUE' | npx vercel env add NAME production --sensitive --yes`
(`NEXT_PUBLIC_SENTRY_DSN` without `--sensitive`: it is public by design). Account closing and the data copies
need no new setting.

**PDFs without `DOCRAPTOR_API_KEY` on production.** A quote that already has its PDF still downloads it. A
quote without one shows the customer NO "Download PDF" button (the page offers it only when a PDF exists or
one can be made). The PDF route called directly answers `503 PDF_NOT_CONFIGURED`, which is what the
dashboard's own "Download PDF" gets for a quote with no PDF yet. The log says
`[PDF] DOCRAPTOR_API_KEY is not set on the live site`, and the owner's alert "A PDF could not be made" goes out
once per server instance (and at most once an hour).

## The daily jobs: eight, each with its own address and time

The one daily job (`/api/cron/lifecycle`) became eight, scheduled in `apps/web/vercel.json`. Each is
`GET /api/cron/<job>` with `Authorization: Bearer $CRON_SECRET`. On the Hobby plan each fires once a day, at
some minute of its hour.

| Job | Schedule (UTC) | What it does |
|---|---|---|
| `expiry` | `0 8 * * *` | quotes whose link has run out are marked expired |
| `reminders` | `10 8 * * *` | booking reminders, Murph's handover reminders, quote reminders, one more try of a refused email |
| `cleanup` | `20 8 * * *` | old calls' words (90 days), run-out counters, old setup jobs, uploads never linked, the demo's requests |
| `rereads` | `30 8 * * *` | businesses' websites due a re-read are handed to the worker's queue |
| `typical-prices` | `40 8 * * *` | Murph's typical price per service, where missing or out of date |
| `calls` | `50 8 * * *` | calls nobody ended: ended, their notes written and sent |
| `whatsapp` | `55 8 * * *` | WhatsApp connections renewed, and the release-date reminder |
| `closures` | `5 9 * * *` | NEW: expired data copies removed; closed accounts past their date deleted |

- After a deploy: Vercel, the project, "Cron Jobs" should list eight. The next morning each should have a run
  with status 200. A job with a failed step answers **500** (so it shows there) and raises the alert "A daily
  job did not finish", once an hour per job.
- `/api/cron/lifecycle` still answers and still does the seven older jobs' work when called by hand (the
  checks call it); it is no longer scheduled and never runs `closures`.
- Each run writes one log line per step: `[Cron] <job>/<step> ok in N ms: …`.

## Before a worker deploy: the dead-letter queue

Since T-225 the worker also consumes `quote-jobs-dlq` (a job the queue gave up: its quote is marked "could not
be priced" for the business if it still had no price, and the owner is alerted). Two things first, both in
`apps/worker`:

```bash
npx wrangler queues list                 # `quote-jobs-dlq` must be in the list
npx wrangler queues info quote-jobs-dlq  # how many messages are already waiting in it
```

1. **The queue must exist.** Step 3 above creates it. If it is missing: `npx wrangler queues create quote-jobs-dlq`
   BEFORE the deploy. A deploy that names a consumer for a queue that does not exist is refused, and may leave
   the new code live with the consumer not attached.
2. **Look at what is in it.** Nothing read this queue before T-225, and a queue keeps messages for days. On the
   first deploy the new consumer receives that backlog: each dead quote job still "queued" or "generating" is
   marked failed and its business emailed (late, but true), and each message raises one alert (at most one an
   hour). If you would rather start empty: `npx wrangler queues purge quote-jobs-dlq` before the deploy.
   On 2 Dec 2026 production's `quote-jobs-dlq` existed (made 8 Nov) and no quote of 31 was waiting (queued or
   generating), nor any setup job: whatever it still held could mark no quote failed; at most an alert.

## Health addresses (for an uptime monitor, and for you)

| Address | Healthy | Not healthy |
|---|---|---|
| `https://qolumns.com/api/health` | `200 { ok: true, checks: { database, queue, storage, email }, at }`, each `"ok"` | `503`, `"fail"` beside the check that failed |
| `https://estimator-worker-production.billgajen.workers.dev/health` | `200 { ok: true, status: "ok", checks: { database, queue, storage, scheduled }, failed: [] … }` | `503`, `status: "failing"`, `failed` names the checks |

- Both are public, read-only, send no email, ask no AI model, and keep their answer for 30 seconds. Neither
  ever prints a value, a host or an error's words: names and states only.
- Web: `queue` means "the worker answers its health address" (a queue cannot be asked anything without sending
  it a job). A check whose service is not set up says `fail`.
- Worker: `scheduled` is `late` (and the answer 503) in production when the 5-minute check has not run for 15
  minutes. `curl -s …/health` after a worker deploy should show `"status":"ok"`, as step 8 above expects.
- When the web address goes down, open it in a browser: database = Supabase, queue = the worker on
  Cloudflare, storage = R2, email = Postmark.

## Backups and restoring

**Nothing is backed up automatically today.** Production is on Supabase's Free plan, which keeps no backups:
the management API's backup list for the project is empty and point-in-time recovery is off (checked 2 Dec
2026). Until the plan changes, the only backup is the one you take by hand.

**Taking a backup** (read-only on production; needs the Supabase CLI signed in with `supabase login`, and
Docker running; no database password):

```bash
bash scripts/backup-database.sh            # writes ~/qolumns-backups/<UTC date and time>/
bash scripts/backup-database.sh /some/private/folder
```

It writes four files into a new dated folder: `roles.sql` (the database roles), `schema.sql` (the app's
tables, functions, policies and triggers), `platform.sql` (the definitions in Supabase's own `auth` and
`storage` schemas) and `data.sql` (every row: the app's tables, the sign-in users, the file records). The
folder holds customers' personal data: keep it private and encrypted, never in the repository, and delete
copies you no longer need.

**How often, until the plan changes** (your choice; the recommendation): **before every migration, and once a
week.** Everything since the last backup is lost if the project is lost.

**The other option: Supabase's Pro plan.** From $25 a month, with "Daily backups stored for 7 days", restored
from the Supabase dashboard. Point-in-time recovery is an add-on on Pro and above, "$100 per month per 7 days
retention". The Free plan lists automatic backups as "Not included", and also says "Free projects are paused
after 1 week of inactivity". (Read on supabase.com/pricing on 2 Dec 2026; check the page for today's figures.)
With Pro, keep `backup-database.sh` for the copy before a migration.

**What is NOT in a database backup, with or without Pro:**
- **The files in Cloudflare R2**: customers' photos and documents, PDFs, logos, the data-copy zips. The
  backup holds their records, not the files. R2 has no versioning and no copy set up for this bucket, so a
  deleted or lost file is gone. (Setting that up is a decision still to take: see OWNER-TODO, T-225.)
- **Supabase's auth settings**: the site URL, the redirect addresses, the email templates.
- **Settings and secrets**: Vercel's environment variables, the worker's secrets.
- **Stripe and Postmark**: their own data stays with them.

**Restoring** (into a NEW, EMPTY Supabase project only; the script refuses production's project and refuses a
project that already has tables). It needs `psql` version 17 and the new project's Session pooler connection
string with its database password:

1. Create a new Supabase project, in the same region, on the same Postgres version (17).
2. `RESTORE_DB_URL='postgresql://postgres.<ref>:<password>@<host>:5432/postgres' bash scripts/restore-database.sh <backup folder>`
   It runs the roles, the schema and the data in ONE transaction (a failure leaves the project empty), leaves
   out three empty tables that only Supabase itself may write, and re-creates our one trigger on Supabase's
   `auth.users` table, `on_auth_user_verified`. A backup of the app's schema does not carry that trigger, and
   without it a new sign-up gets no business. It then prints the number of businesses, quotes and sign-in
   users, and how many auth triggers it re-created (expect 1).
3. By hand, in the new project's dashboard: the auth settings (site URL, redirect addresses, email templates),
   as production had them.
4. Point the product at the new project: in Vercel `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   and `SUPABASE_SERVICE_ROLE_KEY`; on the worker the secrets `SUPABASE_URL` and `SUPABASE_SERVICE_KEY`. Then
   deploy the worker and the web app.
5. Change `PROJECT_REF` in the deploy-migration scripts and in `scripts/backup-database.sh` to the new project
   before the next migration or backup.
6. Check: sign in as a business, open a quote, send a test request. Photos and PDFs open only if the R2 bucket
   is the same one and still has its files.

**Proved once, on 2 Dec 2026.** A backup of production was restored into a temporary hosted project
(`qolumns-restore-proof`, same region, Postgres 17): all 55 tables came back with production's row counts (the
app's 51, the sign-in users and identities, the storage buckets and objects; 454 rows in all), with 44
functions and 105 policies as on production, and 43 triggers once the auth trigger was re-created (42 before:
that is how the missing trigger was found). The scratch project was deleted straight afterwards, and the dump
files too. The same restore was done first on a local scratch Postgres 17.
