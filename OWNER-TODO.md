# Owner TODO

## Now (most important first; T-226, 2 Dec 2026)

00. **T-229: open a Twilio account and set its two values** (steps in `## T-229` at the end). Until then the Phone
   tab of Assistant Murph says phone calls are not set up yet; web calls are not affected.
0. **T-228: create the Google OAuth client and set its two values** (steps in `## T-228` at the end). Until then
   Settings › Calendar says connecting Google is not available yet; everything else works.
1. **Set `DOCRAPTOR_API_KEY` in Vercel, Production.** Customers get no PDF until it is set (a quote with no PDF
   yet shows no "Download PDF" button). How, and how to check it: T-225 step 1 below.
2. **Back up the database now: `bash scripts/backup-database.sh`.** Production is on Supabase's Free plan, which
   keeps no automatic backups. Then move the project to **Supabase Pro** for daily backups. Details: T-225 step 2.
3. **Set the error-report and alert settings** so those T-225 features work (names only here; values from the
   services): `SENTRY_DSN` and `NEXT_PUBLIC_SENTRY_DSN` in Vercel Production, `SENTRY_DSN` as a worker secret
   (T-225 step 3); `OPS_ALERT_WEBHOOK_URL` in Vercel Production and as a worker secret (T-225 step 5).
4. **T-225's signed-in production steps**, in `## T-225` below, with their own numbers: 4 (uptime monitor),
   6 (the daily jobs), 7 (your data and closing an account, on a test business), 8 (what a measured line is
   charged on), 9 (five services to decide), 10 ("Who it's for"), 11 (two US starting prices). Steps 1, 2, 3 and
   5 are items 1 to 3 here.
5. **Give Great Billiom its own Gemini project, key and spending cap.** It likely runs on another project's key, so
   its use counts against that project's cap (and the other way round). In Google AI Studio: a new project for
   Great Billiom, a key in it, a cap on it; then replace the key wherever Great Billiom's tools read it.
6. **Update the Vercel billing address** (Vercel, Settings, Billing) to: 5th Floor, 167-169 Great Portland Street,
   London W1W 5PF.

> Since T-218 (29 Nov 2026) the assistant is called **Murph** and her menu item is "Assistant Murph". The older
> sections below were written under her earlier name and have been updated to the new one, so they match the
> screens you see today. The earlier name survives only in `Docs/CHANGELOG.md`.

Things only the owner can do: keys, accounts, real devices, real photos, prices.
Each item names the ticket, what is needed, and exactly where it goes.
Code for every item is already built; these are the steps that unlock it.

## T-133 — Region layer + US localisation

- [ ] **Apply migration 26 to production BEFORE deploying the web app or worker.**
  The new code selects `tenants.region`, `tenants.unit_system` and `services.tax_exempt`;
  without the migration, quote processing fails. File:
  `supabase/migrations/00000000000026_region_layer.sql` (backfills every existing tenant to `GB`).
  Use the same management-API route as migrations 24–25 (`scripts/deploy-migrations-24-25.sh` pattern).
- [ ] **Review the US painting pack rates.** Every number marked `TODO-OWNER` in
  `apps/web/src/lib/vertical-packs/painting-us.ts` is a placeholder (e.g. $375/room,
  $2.50/sq ft exterior, $1,200 exterior minimum). Replace with figures you are happy to show
  US businesses as starting defaults.
- [ ] **Real US photos for the US measurement check.** `scripts/hardcore-test/verify-t133.mjs`
  currently measures the UK S01 house photos as if it were a US job. Drop photos of a US
  house front (siding, 80 in front door visible) into a new gitignored folder
  `test-assets/hardcore/US-painting/` and point the script's `collectAssets(...)` path at it.
- [ ] **Check one US PDF and one US email by eye** once DocRaptor and Postmark keys are set
  (`DOCRAPTOR_API_KEY`, `POSTMARK_API_TOKEN` in Vercel env). Expect `$`, "Sales tax" and US date order.
  Code paths: `apps/web/src/lib/pdf-template.ts`, `apps/worker/src/email/index.ts`.

## T-135 — AI model registry + routing

- [ ] **Optional: an Anthropic API key** to try Claude for adjudication or identification. Set
  `ANTHROPIC_API_KEY` in the worker (`wrangler secret put ANTHROPIC_API_KEY`) and, to switch,
  `AI_MODEL_ADJUDICATION=anthropic:<model-id>`. The adapter is unit-tested but has never run live.
- [ ] **Deploy before 1 December 2026** — follow `DEPLOY.md` step by step (Queues chosen; Workers Paid done 2026-11-08). Google reroutes `gemini-2.5-flash` to `gemini-3.5-flash-lite`
  that day; the new defaults move every task off 2.5 explicitly. Until this deploys, production runs
  the old defaults.
- [ ] **Budget for the January price change.** `gemini-3.8-flash` goes from $0.75/$3.75 to
  $1.50/$7.50 per 1M tokens on 1 January 2027 (Google pricing page). Update the `prices` block in
  `packages/shared/src/ai-models.json` then.

## T-136 — SMS channel (Twilio)

- [ ] **Create the Twilio account** and set `TWILIO_ACCOUNT_SID` and `TWILIO_AUTH_TOKEN` in Vercel env
  (web app). Without both, the platform stays in test mode and never sends a text.
- [ ] **Buy a US number** for the first beta business and enter it at `/app/sms`.
- [ ] **Register A2P 10DLC** (brand with legal name + EIN, then a campaign on a Messaging Service) in the
  Twilio Console, and paste the Messaging Service SID at `/app/sms`. US carriers block unregistered
  business texting at volume.
- [ ] **Point the number's "A message comes in" webhook** to `https://<your-domain>/api/sms/webhook` (HTTP POST).
- [ ] **Apply migration 27** (`supabase/migrations/00000000000027_sms_channel.sql`) to production.
- [ ] **Live test from a real phone:** text the number, send a photo by MMS, reply "yes", open the link;
  then text STOP and confirm the dashboard "Text link" refuses to send.

## T-134 — Subscription-only USD plans

- [x] (T-180, 2026-11-18: you confirmed Starter, Pro and the 10 free quotes; only Business is still marked.)
  **Confirm the plan numbers** in `packages/shared/src/plans.ts` (every `TODO-OWNER`): Starter $49/50
  quotes, Pro $99/200 (14-day trial), Business $199/600, annual = two months free, and the US pre-trial
  allowance of 10 test quotes (`NO_SUBSCRIPTION_LIMIT.US`).
- [ ] **Create the Stripe test products and prices:**
  `cd apps/web && STRIPE_SECRET_KEY=sk_test_... npx tsx scripts/stripe-setup-plans.mts`, then paste the
  printed `STRIPE_PRICE_*` lines into Vercel env.
- [ ] **Enable the Stripe Customer Portal** (Settings → Billing → Customer portal): allow switching between
  the three products, proration on, cancellation at period end.
- [ ] **Apply migration 28** (`supabase/migrations/00000000000028_us_plans.sql`) to production.
- [ ] **Run the test-mode journey:** start the Pro trial (test card 4242…), let it convert (or end the
  trial in the dashboard), upgrade to Business, downgrade to Starter — check `/app/billing` follows each step.

## Production smoke test (2026-11-08)

- [x] **Postmark account approved on 11 Nov 2026.** Emails now reach any address, not only the sending domain. (The
  GB smoke test's business notification to a gmail address was rejected on 8 Nov, before the approval.)
- [x] **Postmark DKIM:** the sending domain was verified in Postmark on 10 Nov 2026.
- [ ] **Postmark Return-Path:** check that the Return-Path DNS record shows as verified (Postmark → Sender Signatures /
  Domains). It helps delivery; it does not block sending.
- Engineering backlog from the smoke test (not owner work; listed so it isn't lost, details in CHANGELOG
  2026-11-08): internal notes shown to customers, raw unit labels,
  "worth considering" duplicating scope items, clarification page + email styling, "Powered by Estimator" name.
- **Product backlog, added 2026-11-09 (not built; owner-requested, park until scheduled):**
  1. ~~Document types are cosmetic.~~ **Done another way in T-189 (your decision): the choice is removed and
     every quote has one style.** The note as written: Instant Estimate / Formal Quote / Proposal / Statement of Work change only the
     AI wording tone; price, layout, PDF and title are identical. Give each a real format: Proposal (phases, timeline,
     options), SOW (deliverables, milestones, terms), Formal Quote (full terms and an acceptance block). Until then,
     consider hiding Proposal and SOW from the selector.
  2. **Model comparison for service setup.** Compare `gemini-3.8-flash` vs `gemini-3.1-pro-preview` on the compile and
     service-setup scenarios (AI draft, refine, website extract). Switch only if Pro is clearly better (owner rule: current
     vs one candidate).
  3. ~~"Test & Publish" preview prices photo-measured quantities at 1.~~ **Fixed in T-189: a sample size from
     the service's own range, or a plain statement.** Not built: low / typical / high, the source switch and
     "Test with a photo". The note as written: **"Test & Publish" preview prices photo-measured quantities at 1** (e.g. 1 m² walls → $18 + minimum top-up), which
     looks broken. Pre-fill a typical value from the pack's plausibility envelope (editable, labelled "from photos —
     sample"), show low / typical / high prices, add a per-quantity source switch (Photos only / Ask customer / Both),
     and an optional "Test with a photo" upload.
  4. **Painting accuracy: fix the photo scale.** Ask the customer for one known measurement (e.g. house width) and use it
     as the measurement anchor, so the wall area doesn't hinge on the door-size assumption.
  5. ~~"Add service" has no template picker.~~ **Done in T-189: "Add from a template" on the services page.**
     The note as written: **"Add service" has no template picker.** Pack templates (`lib/vertical-packs/`) only appear in onboarding
     (`OnboardingFlow.tsx`), so an existing business can't add one later (e.g. an HVAC company adding water heaters).
     Let "Add service" start from any pack template, with the pack's signal specs, questions and `TODO-OWNER` rates
     to review, the same as onboarding. (Owner confirmed 2026-11-09 after the production AC test: "Add service from template".)
  6. **AI-drafted equipment services should price by capacity tiers bound to the identified size**, like the HVAC
     pack. Today the draft prices a replacement as fixed amounts and leaves "ac_tonnage" as an unused signal, so a 2-ton
     and a 5-ton system cost the same. When the service is identify-and-replace, the draft should produce one step per
     size (`triggerSignal` on the identified value) and an `identify` spec, with the rates marked for owner review.
  7. **Review notifications by SMS and push (T-146 follow-up).** "Awaiting your approval" alerts go by email only. SMS
     needs a business mobile number setting (`sms_configs` is the customer-facing number). Push needs
     `expo-notifications`, device tokens and an Apple push key in the mobile app.
  8. **Reply to the customer inside the app (T-157 follow-up, v2 backlog).** A customer question reaches the business
     by email and shows on the quote page, but the business answers outside the app (phone, its own email) and then
     presses "Mark as answered", or edits the quote and sends it. A reply box that emails or texts the customer and
     keeps the thread on the quote is not built.
  9. **Suggest chasing a quiet customer (T-158 follow-up).** A quote the customer opened several days ago and has not answered still reads "Nothing for you to do". Make its next step "Contact customer" after a set number of days.
  10. **Small photo copies for photos sent by text, WhatsApp or the mobile app (T-172 follow-up; do it with the
     WhatsApp ticket, T-111 in `Docs/06-v2-strategy.md`).** Since T-172 the web form makes a small copy of each photo
     for small pictures. A photo that arrives by SMS, by WhatsApp or from the business's mobile app has none, so its
     small pictures on the dashboard and the quote page still load the full photo. Those photos reach storage through
     the server (or the app), not a browser, so the copy has to be made there; the serving side needs no change (it
     already falls back to the original and will use a copy at `<key>.small` once one exists).
  11. **The on-site app's own upload and form routes (T-182 follow-up).** The app starts photo uploads and reads the
     service's form through the public routes the website form uses, which are rate limited by network address. A
     signed-in trade on a busy shared network could be made to wait (the app waits and retries; it never skips the
     limit). Routes behind the app's sign-in, with the same checks on size and type, would not share that limit.
  12. **Editing a quote in the on-site app (T-182 follow-up).** The app shows a quote's lines and sections and
     approves it; changing a line, or adding or removing a service, is done in the dashboard.
  13. **The app before the App Store (T-182 follow-up; the TestFlight ticket).** Icon and splash, the three brand
     fonts, the EAS settings, the encryption declaration, and the plan-limit wording (Apple does not allow an app to
     point at a purchase outside it). The list is in the T-182 section.
  14. **Marking a job won or lost yourself (T-201, not built).** Today a job counts as won only when the customer
     accepts the estimate. A business that wins the job by phone has no way to say so, and none to say it lost.
  15. **A date range on Analytics (T-201, not built).** The figures are for all time, and the won panel for this
     month.
  16. **Changing the account's email address (T-201, not built).** Settings has "Change password" since T-201;
     the sign-in email can only be changed by us.
- [x] **Disagreement path decided 2026-11-09:** both. The reviewer gets the scope answers and a 30 s cap (CHANGELOG 2026-11-09).

## T-139 — Identification signals (nameplate reading)

- [ ] **Real nameplate photos** for the accuracy check: 5–10 photos of real equipment rating plates
  (AC condensers, furnaces, water heaters; some sharp, some angled/glared/worn) into a new gitignored folder
  `test-assets/hardcore2/T140-nameplates/`, with the true capacity/fuel for each in a `truth.json` next to
  them. The engine is built and verified only on synthetic renders; T-140 brings the real decode tables.

## T-140 — HVAC + water heater packs

- [ ] **Review the rates** in `apps/web/src/lib/vertical-packs/hvac-us.ts` and `water-heater-us.ts`: every number marked
  `TODO-OWNER` is a placeholder (e.g. 3-ton AC system $5,000 + $450 removal; 50 gal tank $1,450 + $450 gas connection;
  attic ×1.12–1.2).
- [ ] **Check the decode rules against real plates** (same photo folder as T-139 above). The rules read a printed tonnage,
  a "0xx" BTU code in the model number, the furnace INPUT line, the capacity line and the fuel wording. Brands whose
  model numbers carry neither a "0xx" code nor the ICP/Carrier/Rheem "series digit + size" form (NAC236, added
  2026-11-09 from a real plate) fall back to the model's reading plus a customer confirmation. Tell me which brands your customers have most, and I'll add their schemes.

## T-141 — Plumbing, electrical, garage door packs

- [ ] **Review the rates** in `apps/web/src/lib/vertical-packs/{plumbing-us,electrical-us,garage-doors-us}.ts` (all `TODO-OWNER`),
  e.g. 200 A panel $2,600, EV install $1,150 + $18/ft past 25 ft, toilet $325 + $275 supplied, double door $1,950.
- [ ] **One real panel-label photo** (inside the door, or the main breaker) to check the amperage reading, same folder as T-139.

## T-137 — Business mobile app

- [ ] **Try it on your iPhone: use the steps in the T-182 section at the end of this file** (they replace
  this item, and point the app at production). The original note:
  (no Xcode needed): install **Expo Go** from the App Store, then on the Mac
  `cd apps/mobile && cp .env.example .env` (fill `EXPO_PUBLIC_API_URL` with the Mac's LAN address, e.g.
  `http://192.168.1.20:3000`, and the Supabase URL/anon key) and run `npx expo start`; scan the QR code.
  Check: sign in, new quote with camera photos, price appears, confirm a question, share the link.
- [ ] **Apple Developer account** ($99/yr) and an EAS project (`npx eas init`) before TestFlight. T-138 (LiDAR) needs a
  development build, not Expo Go, because it adds native code.
- [ ] The app needs the business's widget site set up (it reuses the widget's form). Without one it says so.

## T-138 — LiDAR room scan

- [ ] **Development build on a LiDAR iPhone** (12 Pro or later Pro model): install Xcode, then
  `cd apps/mobile && npx expo run:ios --device` (or `npx eas build --profile development --platform ios`).
  Expo Go can't load the native RoomPlan module; the app hides the scan button there.
- [ ] **Accuracy check:** scan 2–3 real rooms, tape-measure them, and send me the numbers. I need to confirm the floor
  outline axes (the server falls back to width × length if they're wrong) and the net wall area.

## T-143 — Final invoice + accuracy

- [ ] **Apply migration 29** (`supabase/migrations/00000000000029_final_invoice.sql`) to production **before** deploying the web
  app. Additive and re-runnable.
- [ ] During beta, ask each business to record the final invoice on finished jobs (quote page → Final invoice). The Analytics
  "Estimate accuracy" panel is the beta success metric (median error < 10%, ≥ 80% within ±10%).

## T-144 — US marketing + Meta

- [ ] **Read the six trade pages** (`/trades`, and `/painting`) and adjust any claim you don't want to make. Copy lives in
  `apps/web/src/lib/marketing/trades.ts`.
- [ ] **When you're ready to advertise** (Docs/09: after 10–20 paying US businesses): create the Pixel in Meta Events Manager
  and set `NEXT_PUBLIC_META_PIXEL_ID`, `META_PIXEL_ID` and `META_CAPI_ACCESS_TOKEN` in Vercel. Then test with
  `META_TEST_EVENT_CODE` (Events Manager → Test events): sign up once and check that CompleteRegistration arrives from both
  Browser and Server, deduplicated. Remove the test code afterwards.

## T-146 — Business review by default

- [ ] **Deploy in order:** `bash scripts/deploy-migration-30.sh` FIRST (the worker reads `services.auto_send`), then the
  worker, then the web app.
- [ ] **Know what changes on deploy:** every service, existing ones included, starts holding new quotes for your
  approval. Customers see "Your estimate is being prepared". You get a "Review and approve" email, then tap
  **Approve & send** on the quote (dashboard or app). To keep a service sending instantly, edit it → Basic →
  **Send automatically without review**.
- [ ] **Old verify scripts:** `verify-t137.mts` / `verify-t138.mts` expect app quotes to end at `sent`. Under review-by-default
  they end at `pending_review` until approved. They're historical ticket checks; re-baseline only if you rerun them.

## T-147 — Show, then confirm

- [x] **Deploy in order:** `bash scripts/deploy-migration-31.sh` FIRST (the worker writes `quotes.review_hold` and reads
  `services.hold_until_approved`; without the column every quote update fails), then the worker, then the web app.
  Done 2026-11-10 11:16 UTC: migration 31, worker `f890d5ac`, web (commit `4654f0a`).
- [ ] **Know what changes on deploy:** every service that is not set to send automatically, existing ones included,
  starts showing the customer the estimate straight away, marked as an estimate you will confirm. Accept stays locked
  until you tap **Approve & send**. To keep a service hidden until you approve, edit it → Basic → **Hold until I
  approve**. Quotes already waiting at deploy time stay hidden.
- [ ] **Check one live email:** submit a test request on a default service and confirm "Your estimate from
  {business}" arrives, then approve it and confirm "Your quote from {business}" arrives. Postmark is not configured
  locally, so neither send was checked live (the template is unit-tested).
- [ ] **Wording the customer shouldn't see:** superseded by T-148. Banned words are now rewritten or removed; only
  wording that can't be fixed holds the estimate.
- [ ] **Not checked by eye:** the three options in the service editor (Basic step) and the widget's "Your estimate is
  ready" state. The quote page was screenshotted.

## T-148 — Banned customer words repaired in code

- [x] **Deploy in order:** worker first, then web. No migration. (Web first is also safe; the worker change is what
  repairs new quotes.) Done 2026-11-10 11:53 UTC: worker `9ad1faf9`, web (commit `5529f2b`).
- [ ] **What you'll notice:** an estimate whose wording had "exact", "firm" or "preliminary" is no longer hidden. The
  sentence is rewritten (or removed) and the estimate goes out as normal. The quote's trace page has a **Customer
  wording** section showing what changed. Your own scope, assumptions and exclusions are never changed.
- [ ] **One new approve error:** "The estimate's wording uses a word customers should not see … Edit the wording, then
  send it." It appears only when the whole scope summary is the problem. Edit the quote and use Save & Send.
- [ ] **Auto-send services:** a quote whose wording can't be fixed is now held for you instead of going out (rare;
  same reason in the review email).
- [x] **"guaranteed" / "guarantee":** added to the guard's word list (`CUSTOMER_BANNED_WORDS`) in T-148. Your own text
  ("Workmanship guaranteed for 12 months") is still left as you typed it.

## T-149 — Quote link and QR code

- [x] **Deploy in order:** `bash scripts/deploy-migration-32.sh` FIRST (the web app reads `tenants.slug` on the Share,
  setup and home pages; without the column they fail), then the web app. The worker is not touched.
  Done 2026-11-10 12:36 UTC: migration 32, web (commit `e30a62a`). Worker not deployed.
- [ ] **Know what changes on deploy:** every business gets a link like `/quote/your-business-name`, existing ones
  included (backfilled oldest first; a clash or reserved word gets a short suffix such as `-3f2a`). The menu item
  "Widget" is now **Share**: link and QR code first, embed code second, form fields under Advanced. Installed widgets
  and `/embed/...` links keep working unchanged.
- [ ] **Changing the link is allowed once.** The old link keeps redirecting to the new one.
- [ ] **Home checklist:** "Embed on website" became "Share your quote link". It ticks when you copy the link or the
  page gets its first visit; existing tenants start unticked.
- [ ] **Turnstile:** the quote page runs on the platform domain, the same as `/embed`, so the current Turnstile site
  key covers it. No change needed.
- [ ] **Later (custom domain):** when the custom domain is set, every shared link and printed QR code should use it.
  Set `NEXT_PUBLIC_APP_URL` before businesses start printing QR codes, or old prints will point at the vercel.app address.
- [ ] **Not checked by eye:** the "Change the end of the link" form (checked through the API) and the setup flow's
  last step. The quote page on a phone and the Share page were screenshotted.

## T-150 — Setup that shows prices and ends with a test quote

- [x] **Deploy in order:** `bash scripts/deploy-migration-33.sh` FIRST (the web app writes `quotes.is_test` on every
  new quote and reads the new tenant columns), then the **worker** (it stops counting test requests as sent), then
  the web app. Done 2026-11-10 14:03 UTC: migration 33, worker `373bb704`, web (commit `9c6c445`).
- [ ] **Supabase redirect URL:** signup now asks the verification email to return to
  `https://estimator-web-phi.vercel.app/auth/callback?next=/app`. Add `https://estimator-web-phi.vercel.app/**` to
  Supabase → Authentication → URL Configuration → Redirect URLs (and your custom domain later). Until it's there,
  Supabase falls back to the Site URL, as today. Signing in afterwards still lands in setup.
- [ ] **Know what changes on deploy:** a business with no services is sent to setup when it opens the dashboard,
  until it creates a service or presses "Skip — set up manually instead". Existing businesses with services see no
  change.
- [ ] **Optional:** set `TEST_QUOTE_SECRET` in Vercel to sign test links with their own key. Without it the key is
  derived from the Supabase service-role key; changing either invalidates open test links (2-hour links anyway).
- [ ] **Test requests:** up to 10 per business per day are free and marked "Test"; after that the test link says to
  try tomorrow. They still email the address typed into the form.
- [ ] **Not checked live:** the verification email's redirect (no email locally). Everything after sign-in was
  driven in a browser.

## T-151 — Customer flow: contact first, unfinished requests, next step after accept

- [x] **Deploy in order:** `bash scripts/deploy-migration-34.sh` FIRST (the web app writes `request_leads` and reads
  `tenants.contact_requirement`; without them the widget's contact step and every submission fail), then the
  **worker** (phone-only customers have no email: it must skip the customer email), then the web app.
  Done 2026-11-10 15:15 UTC: migration 34, worker `4d9c4016`, web (commit `f147633`).
- [ ] **Know what changes on deploy:** every widget (quote link and installed embeds) asks for contact details right
  after the service, then the questions, photos, and ZIP + description last. The address moved to accept. Default
  contact rule: email required, phone optional. Change it in Settings → Customer contact details.
- [ ] **Unfinished requests:** someone who gives their details and leaves shows up under Quotes → "Started, didn't
  finish", with call and email buttons, and as a 7-day count on the dashboard home. Nothing is sent to them
  automatically (out of scope). They don't count toward your plan.
- [ ] **Accepting now asks** when suits the customer, the job address and a phone number, and the acceptance email
  includes them. Quote pages already open before the deploy still accept the old way.
- [ ] **Phone-only customers** (if you choose "Phone required"): they get no email; their link is on screen, and
  "Resend" says to text it instead.
- [x] **Regression set (owner decision 2026-11-10):** only `verify-t146` … `verify-t151` are run from now on. The older scripts (t127–t143) are historical ticket checks, out of date since T-146, and are not fixed or re-baselined.


## T-152 — Simpler dashboard: waiting work first, five menu items, free allowance fixed

- [x] **Deploy in order:** `bash scripts/deploy-migration-35.sh` FIRST (Home reads `tenants.prices_checked_at`; without it
  the home page query fails), then the **worker** (only its email footer reads the product name now), then the web app.
  Done 2026-11-10 17:27 UTC: migration 35, worker `4a4c0ddc`, web (commit `439353b`).
- [x] **Confirm the free allowance** (owner decision 2026-11-10: 10 in total, no backfill for "Check your prices"): `FREE_ALLOWANCE` in `packages/shared/src/plans.ts` (`TODO-OWNER`): US 10 priced
  quotes **in total**, never resetting; legacy GB tenants keep 50 a month. Subscribed tenants are unchanged. A US
  business that already used quotes in earlier months now counts them all; if it has 10 or more, its next request
  is held as a lead until it picks a plan.
- [ ] **Know what changes on deploy:** the menu is Home, Quotes, Prices, Share, Settings. Old links still work
  (`/app/services`, `/app/branding`, `/app/billing` redirect). Analytics opens from "See all numbers" on Home.
  SMS has no menu item; its page and behaviour are unchanged at `/app/sms`. WhatsApp moved into Share ("Use it on
  WhatsApp"), and the full WhatsApp setup page is unchanged at `/app/whatsapp`.
- [ ] **Stripe:** checkout and the Customer Portal now return to `/app/settings/billing`. Nothing to change in Stripe;
  the old `/app/billing` return URL also still redirects.
- [ ] **Existing businesses** see "Check your prices" unticked until they confirm (save a service on Prices).
  It never ticks on its own.

## T-153 — A working public demo: "Try it as a customer"

- [x] **Deploy in order:** (done 2026-11-10 18:13 UTC: migration 36, seed, `DEMO_DAILY_CAP=100`, worker `cd26a177`,
  web, commit `b0a9ea8`)
  1. `bash scripts/deploy-migration-36.sh` (adds the demo flag, its guard and the reserved slug).
  2. `npx tsx scripts/seed-demo-tenant.mts --prod` (creates "Example Home Services" with its three services; safe to
     re-run, it updates in place).
  3. The **worker** (demo requests: no emails, no usage, no adjudication, one photo).
  4. The **web app**.
- [x] **Set `DEMO_DAILY_CAP` in Vercel** (production; set to 100 on 2026-11-10). Default 200 demo requests a day if unset; each one is a real
  AI run on the cheap models. `0` turns live runs off: every visitor then sees the recorded example. Optional:
  `DEMO_IP_LIMIT_PER_HOUR` (default 5). Both are counted in the database, so they work without Upstash.
- [ ] **The daily lifecycle cron needs `CRON_SECRET`** (already set since 2026-07): it now also deletes demo requests
  and their uploads after 24 hours.
- [ ] **Look at /demo on your phone once** and read the example prices: they are the US pack rates (`TODO-OWNER` in the
  packs), shown as an example business's prices.
- [ ] **What a visitor can't do:** sign into the demo business (it has no user), get any email or text, or create a
  lead. The water heater path uses a sample label we drew (`apps/web/public/demo/`); when a reading is unsure it shows
  a range and asks a question, like any real quote.

## Rate limiting (found at the T-153 deploy, 2026-11-10)

- **Since T-173 the limits are in one file, with more doors covered and different figures: see T-173, sections 2 and 3. The list below is as it stood on 2026-11-10.**
- [x] **Upstash Redis is configured in Vercel** (seen 2026-11-17, T-178: `UPSTASH_REDIS_REST_URL` and
  `UPSTASH_REDIS_REST_TOKEN` are set, and the limits block as they should). **The worker gets no Upstash values:
  its limiter stays off, by design** (your decision, T-178, AD-060). The earlier instruction to add them to the
  worker is withdrawn.

  Unprotected until then:
  - `POST /api/public/quotes` (5/min per IP, 30/min per business): each request runs the AI pipeline. The plan
    limits still cap what a business is charged; the honeypot is the only bot check while Turnstile is unset.
  - `POST /api/public/widget/chat` (15/min per IP): every turn is a model call, with no other limit.
  - `POST /api/public/uploads/init` (20/min per IP): issues upload URLs and creates asset rows.
  - `POST /api/public/leads` and `PATCH /api/public/leads/:id` (20/min per IP): database writes.
  - `GET /quote/:slug` (60/min per IP): the quote link page.
  - `POST /api/marketing/event` (5/min per IP): the Meta relay (inactive while the Meta keys are unset).
  - Worker queue consumer: the AI-processing limiter (100 global, 10 per business per window) and its stats endpoint.

  The demo's own limits (`DEMO_DAILY_CAP`, `DEMO_IP_LIMIT_PER_HOUR`) are counted in the database and already apply.
- [x] **`quote_feedback` allowed anonymous inserts**: closed by migration 43 (T-173), with eight other open rules. See T-173, section 1.
- (as written in T-157) **`quote_feedback` still allows anonymous inserts** (policy "Public can insert feedback", `WITH CHECK (true)`, plus
  `GRANT INSERT … TO anon`), although the public feedback route writes with the service role and checks the quote's
  token first. Anyone with the public anon key could insert rows straight into the table. Left as it is in T-157 on
  purpose; drop the policy and the grant in a later migration.

## Reliability (found during T-157, 2026-11-13)

- [ ] **The worker's wording, add-on detection and validation AI calls have no timeout.** A stalled call holds the
  request until the platform ends it (one local submission hung for four minutes), and the wording fallback only
  runs on an error, never on a stall. Give them one in a small ticket, like identification (25 s), adjudication
  (30 s) and the sentence rewriter (15 s) already have.
- Production `quote_feedback.id` is `uuid`; the local database issues `fb_…` text ids. Harmless today (the
  "answered" route accepts both), but local and production schemas differ there.

## T-154 — Home page rewrite

- [x] **Deploy: web only** (`npx vercel deploy --prod`). No migration, no worker change. Done 2026-11-10 with T-155
  (commits 430756e, 8793481; deployment `dpl_GuF1ZuFeccR8pZFvDqduYoZmmxug`).
- [ ] **Review the screenshots** in `scripts/hardcore-test/results/2026-11-10-t154-screenshots/` (home at 390 px and
  1440 px, the phone menu, a trade page, the features page, the social preview image).
- [ ] **Founder section:** fill in `apps/web/src/lib/marketing/founder.ts` (name, role, a two-or-three-sentence note,
  optional photo in `apps/web/public/`). It stays hidden until name and note are set.
- [ ] **Support email:** set `SUPPORT_EMAIL` in `packages/shared/src/brand.ts` once the domain is chosen; the founder
  section shows it automatically.
- [ ] **Pricing page still promises Pro channels that aren't live:** "Quoting by text (SMS)" and "On-site app for your
  phone" (from `plans.ts` channels), and the Pro tagline says the same. Decide: set up Twilio and release the app, or
  change the plan wording (plan content was out of scope for T-154).
- [ ] **Accept and decline alerts** reach the business only if Settings → Notifications has an address; otherwise they
  only show in the dashboard. Consider emailing the owner's login address by default (product change, not done).

## T-155 — Home page polish (deploy: web only, with T-154)

- [x] **Deployed** 2026-11-10 with T-154 (web only, deployment `dpl_GuF1ZuFeccR8pZFvDqduYoZmmxug`).

Features page gaps (checked 2026-11-10). The copy was reworded in T-155 to what is live; each item names the claim to
put back once the gap is fixed (`app/features/page.tsx`; the marketing test bans the old wording, so update it too).

- [ ] **PDF.** No PDF is made in the normal flow: one exists only after you click Download PDF on the dashboard quotes
  list, and only then does the customer page show a PDF button. A PDF made before a revision is served again unchanged.
  `DOCRAPTOR_API_KEY` is not set in Vercel, so PDFs are DocRaptor test (watermarked) documents. Proof:
  `api/quotes/[quoteId]/pdf/route.ts`, `api/public/quotes/[quoteId]/pdf/route.ts` (404 until made), `lib/docraptor.ts`.
  **Restore once fixed:** "Estimate page in your branding, with a PDF" (features §04) and "Hosted estimate pages &
  PDFs" (pricing page bullet).
- [ ] **Reminder.** Built and on (the daily `/api/cron/lifecycle` sends one reminder 3 days after sending if there's no
  response; Postmark is set in Vercel, and the account was approved on 11 Nov 2026). Quotes that were
  revised or got questions never get one. **Restore once fixed:** "Expiry and one polite reminder, automatically"
  (features §04; it now reads "Estimates expire automatically").
- [ ] **Price comparisons.** Built (`api/learning/benchmarks`, opt-in on the Analytics page), but it needs 3 other
  opted-in businesses with the same currency, so everyone sees "Not enough comparable businesses yet". Analytics is
  reached only from "See all numbers" on Home, and there's no way to opt back out. **Restore once fixed:** the bullet
  "Opt-in, anonymised price comparisons" and, at the end of the §05 text, ", and, if you opt in, how your prices compare
  with similar businesses".
- [ ] **Quantity working.** The quote's own page shows label and amount only. The working (quantity × rate) is on the
  pricing trace page, linked only from the quotes list and only once a quote is sent, so not while it awaits your
  approval. The trace doesn't show where a quantity came from (form, AI, derived) although the engine records it.
  **Restore once fixed:** "You see how every quantity was worked out" (features §02), "Every estimate’s working visible
  in your dashboard" (features §03) and, on the painting page, "Your copy of each estimate shows how every quantity was
  worked out." (all now "See the working behind every sent estimate").
- [ ] **Expiry (live; one wrinkle).** The daily cron expires quotes when the 30-day link runs out, and the customer page
  then blocks accept. The "Valid until" date shown to the customer comes from the estimate's validity days, not the
  link's expiry; they usually agree (30 days) but can differ after a reminder or resend renews the link. **Claim kept:**
  "Estimates expire automatically". If "Valid until" is ever made to follow the link, nothing to restore.

## T-156 — Approve a quote from the email in one tap

- [x] **Deploy, in this order:** done 2026-11-10 22:28 UTC (commit `b0d310c`, worker `fb03997a-fd7a-4d76-b6df-817f622e3dc8`,
  web `dpl_Dr12ziHWJFHJYD97Fk6WaAWZTw44`).
  1. migration 37: `bash scripts/deploy-migration-37.sh` (the `quote_approval_tokens` table, the trigger that ends
     open links when a quote changes, and `quotes.approved_via`);
  2. the worker: `(cd apps/worker && npx wrangler deploy --env production)`;
  3. the web app: `npx vercel deploy --prod`.

  The worker first, because the old web app ignores the new table. The web app last, because `/approve` needs the table.
- [ ] **Try it by hand:** send a request to your own business. In the "Review and approve" email, tap **Approve & send**
  on your phone, check the page shows the price, and press the button. You should see "Sent", and the customer address
  should get "Your quote from …" once. Tap the button in the email again: "Already approved".
- [x] **Email delivery:** the Postmark account was approved on 11 Nov 2026, so the review email and the customer's
  confirmed quote reach any address. (Written while the approval was pending.)
- [x] **Per-IP limit:** the `approval_link` limit uses Upstash, which is set up in Vercel since 2026-11-17. The
  per-link cap (10 presses, counted in the database) applies regardless. See "Rate limiting" above.
- Test requests from setup keep the review email, marked "[Test]" with a banner, and the button works like any other
  (it counts toward nothing). Demo requests send no email.

## T-157 — Quote actions that always work

- [x] **Deploy, in this order:** done 2026-11-13 17:58 UTC (commit `7eafff7`, worker `fdd2fb86-9425-4f89-b05a-27d7cbd69ea9`,
  web `dpl_BLrNeaZ7cU8yiYiRjrmb4JmB3o7w`).
  1. migration 38: `bash scripts/deploy-migration-38.sh` (`quotes.link_token_hashes` and the trigger that keeps the
     replaced link whenever a quote's token changes);
  2. the worker: `(cd apps/worker && npx wrangler deploy --env production)`;
  3. the web app: `npx vercel deploy --prod`.

  The migration first, because the new web app's public quote routes read the new column: without it every customer
  quote page would fail. The old web app and old worker ignore the column, and the trigger already protects links
  they hand out. The worker before the web app keeps the rounding and the business email rule in step with the editor.
- [ ] **First, open one existing quote link** (from any customer email sent before today). It should open as before.
  This is the one thing the read-only deploy checks could not prove: a made-up token gets 404 either way.
- [ ] **Try by hand, with your own business and a customer address you can read:**
  1. *Emails to you.* Leave Settings > Notifications empty. Accept a quote as the customer: "Quote accepted" should
     reach your login email. Ask a question and decline another quote: the same. Then fill in a different address in
     Settings and repeat one of them: it should go there instead, and so should the worker's "Review and approve"
     email for a new request. Reply to a customer email ("Your quote from …"): the reply should be addressed to you.
  2. *Buttons.* On a sent quote: **Send again**, **Copy link**, Edit. On an accepted quote: Copy link only. On a
     quote awaiting approval: Approve & send and Edit only. **Text link** should be missing everywhere until an SMS
     number is connected. Press Send again on a quote whose customer has no email: it isn't offered. Any failure
     should appear as a line under the header, never a browser pop-up.
  3. *Links.* Open the link from the customer's first email. Then press Send again, Copy link, and wait for (or
     trigger) the 3-day reminder. The first link should still open the quote each time, and so should every newer one.
  4. *Questions.* As the customer, ask a question: "Message sent" shows, Accept and Decline stay, and it is the same
     after a reload. On the quote page the banner reads "Customer question"; press **Mark as answered**, reload, and
     it should stay closed with the status back to Viewed (T-158: it now reads "Waiting for customer", with "They
     opened it today" in the Next step box). The customer can then ask again or accept.
  5. *Revised.* Edit a sent quote and Save & Send twice: the status should read Revised both times (T-158: it now
     reads "Waiting for customer", "Updated quote sent today" on the list).
  6. *Money.* Open an older painting quote with a line like "Exterior walls  £18 x 34.6(Sqm)" in the editor: the amount
     box should read 622.8, not 622.8000000000001. Change that amount, leave the label, save: the customer page
     should show "Exterior walls" with no maths under it. A line you leave alone keeps its maths.
- [x] **Email delivery:** the Postmark account was approved on 11 Nov 2026, so every email in step 1 reaches any
  address. (This note said it was still waiting; that was out of date.)
- Not built here, by the ticket: new status wording, tabs and next-step layout; any SMS work beyond hiding the button;
  replying to the customer inside the app (backlog item 8 above).
- The live check is `scripts/hardcore-test/verify-t157.mts` (add `PLAYWRIGHT_DIR=…` for the page checks). It joins the
  regression set: run t146 to t157 before a commit or deploy.

## T-158 — Quotes say whose turn it is

- [x] **Deploy: the web app only.** Done 2026-11-13 22:52 UTC (commit `879de02`, web
  `dpl_4DgPGdsvb7dDP5CDzyBXGiqbSHSv`). `npx vercel deploy --prod`. No migration and no worker deploy: nothing in the
  database changed, and the worker's behaviour is the same (the new shared file is not used by it).
- [ ] **Try by hand, on your own business:**
  1. *Tabs.* Open Quotes. It should open on **Needs you** when anything waits for you, otherwise on **All**. Each tab
     shows a count: Needs you, Waiting for customer, Accepted, Closed, Unfinished, All. On your phone the tabs should
     scroll sideways and each quote should stack.
  2. *Labels.* No quote should read Sent, Viewed, Revised or Feedback. A sent quote reads "Waiting for customer" with
     a line such as "Sent 2 days ago, not opened yet" or "Opened yesterday".
  3. *One button with words.* A quote awaiting approval: **Check and approve**. A customer question: **Answer
     question**. An accepted quote: **Contact customer**. A quote unopened for 3 days, or expired: **Send again**.
     A quote sent today: no button. Everything else is under **More**, in words (Copy link, Download PDF, Send again,
     Pricing trace).
  4. *Search.* Type part of a customer's name or email. The list should narrow and the counts with it. (Search used
     to fail on every attempt; see the changelog.)
  5. *Quote page.* A quote awaiting approval starts with "Check the price and approve. The customer can accept only
     after you approve." and **Approve & send**. After approving it reads "Nothing for you to do. Waiting for
     <first name>. Sent today, not opened yet." An accepted quote reads "<Name> accepted on <date>. Contact them to
     book the job." with **Email** and **Call**.
  6. *Progress.* Under the box: Request received, You approved, Customer opened, Customer accepted, each with its date
     once done. A service set to send automatically shows "Sent automatically" as step two. A declined quote ends
     with "Customer declined".
  7. *Home.* "Waiting for you" should also list a customer question and a request that could not be priced, and count
     them: "3 need you".
  8. *Customer page.* Open an approved quote as the customer: the button reads "Accept this quote", the quiet link
     "Decline this quote", and afterwards "Quote accepted" or "Quote declined". For a service that sends
     automatically, all of these still say "estimate".
- Worth knowing:
  - "Opened <when>" is the first time the customer opened the quote. A later visit does not change it.
  - An opened quote always reads "Nothing for you to do", however long ago it was opened. The app does not yet
    suggest chasing a customer who has gone quiet (product backlog item 9 above).
  - The mobile app still shows its own status words (`apps/mobile/src/lib/price.ts`). It was outside this ticket.
    **Fixed in T-182:** the app takes its words from the same shared file as the dashboard.
- Not built here, by the ticket: the menu, a Home redesign, a "seen" state for unfinished requests, the sign-in
  tagline (next ticket); replying to the customer inside the app (backlog item 8); a "booked" or "job done" status.
- The live check is `scripts/hardcore-test/verify-t158.mts` (add `PLAYWRIGHT_DIR=…` for the page checks; it saves
  screenshots of the list, the quote page and the phone width into its results folder). It joins the regression set:
  run t146 to t158 before a commit or deploy.

## T-159 — Emails show a sender name

- [x] **Deploy, in this order:** the worker, then the web app. Done 2026-11-13 23:18 UTC (commit `ed75bf2`, worker
  `18e5cd25-0f05-47ff-9366-10d2e259fb3b`, web `dpl_D3aagpDvXwnVBAws7i3Ux8Hg4M9s`).
  1. `(cd apps/worker && npx wrangler deploy --env production)`
  2. `npx vercel deploy --prod`

  No migration and no new setting: the address still comes from `POSTMARK_FROM_EMAIL`. Either order is safe (each
  app names its own emails); the worker first keeps every email consistent from the moment the web app changes.
- [ ] **Try by hand:**
  1. *A customer email.* Approve a quote for a customer address you can read (or press Send again). In the inbox the
     sender should read "<your business name> via Aistimator", not a bare address. Reply to it: the reply should
     still be addressed to you.
  2. *A business email.* Accept that quote as the customer, or send in a new request and wait for "Review and
     approve". The sender should read "Aistimator".
  3. If your business name has a comma, quotes or an ampersand in it, check it shows whole and unbroken.
- [x] **Email delivery:** the Postmark account was approved on 11 Nov 2026, so these emails reach any address. (This
  note said it was still waiting; that was out of date.)
- Worth knowing: a business name longer than 60 characters is cut in the sender name (mail apps shorten long sender
  names anyway). The name inside the email itself is not cut.
- No live check script for this one: locally there is no email provider, so nothing is sent. The header is checked
  in the unit tests, including what each app hands to Postmark.

## T-160 — Sectioned menu, a fuller Home, unfinished requests that clear

- [x] **Deploy, in this order:** done 2026-11-14 08:55 UTC (commit `704753b`, web
  `dpl_CorK2Fmdg56YHNGNAEgasGhnvgf8`; production is at migration `00000000000039`).
  1. migration 39: `bash scripts/deploy-migration-39.sh` (`request_leads.seen_at` and `handled_at`);
  2. the web app: `npx vercel deploy --prod`.

  The migration first: the new Home, the menu badge and the Unfinished list read the new columns, and would fail
  without them. The old web app ignores the columns, so the gap between the two steps is safe. No worker deploy.
- [ ] **Try by hand:**
  1. *Menu.* Three sections: Work (Home, Quotes, Unfinished requests, Analytics), Set up (Services, Quote link,
     WhatsApp), Account (Settings). No "Prices", "Share" or SMS. On your phone, open the menu: the same sections, and
     it closes when you tap an item.
  2. *Old bookmarks.* Open /app/prices and /app/share: they should land on Services and Quote link.
  3. *Unfinished requests.* On your own quote link, give your details and stop before sending. Home should show
     "1 new person started a request but didn't finish" and the menu a "1" beside Unfinished requests. Open the list:
     the person is tagged "New", and the "1" goes. Go back to Home: the banner is gone. Start another unfinished
     request: both come back. Press **Done** on a person: they leave the list and stay gone after a reload.
  4. *Home.* Below the checklist: "Where your quotes stand" with three counts (tap one: it opens that tab of Quotes),
     "Latest activity" with lines such as "Sarah opened the quote, 2 hours ago" (tap one: it opens the quote), "Your
     quote link" with Copy and Open, and "Last 30 days" with "up 3", "down 1" or "same" under each number.
  5. *A new business.* Sign up a second account (or look at one with no quotes): it should read "No quotes yet…" and
     "Nothing has happened yet…", not zeros and an empty box.
  6. *Sign-in.* The login page should read "Instant quotes on your website, in your prices." under the name.
  7. *Settings > Notifications.* The field is labelled "Send notifications to".
- Worth knowing:
  - "Done" has no undo. The person is kept in the database, only hidden.
  - Home's counts leave out test quotes; the tabs on Quotes include them (with the "Test" tag). So "Needs you" on Home
    can be lower than the tab's count while a test quote waits.
  - "Accepted" on Home is the last 30 days; the Accepted tab lists every accepted quote.
  - Latest activity covers the last 30 days. "Opened" is the first time the customer opened the quote.
- Not built here, by the ticket: any change to the Services, Quote link, Analytics or WhatsApp pages beyond titles,
  paths and wording; one-click WhatsApp connection; SMS; chasing quiet customers (backlog item 9).
- The live check is `scripts/hardcore-test/verify-t160.mts` (add `PLAYWRIGHT_DIR=…` for the page checks; it saves
  screenshots of Home, the phone menu and the Unfinished list into its results folder). It joins the regression set:
  run t146 to t160 before a commit or deploy (there is no verify-t159).


## T-162 — The product is called Qolumns

No domain, address or URL changed: that is the next ticket.

- [x] **Deploy, in this order:** done 2026-11-14 17:24 UTC (commit `906323a`; worker version
  `2ad7e64c-592d-49c3-844a-4becd95f6134`; web `dpl_EiSzpwavbPiUHawQTeVbcaxLHUri`; production is at migration
  `00000000000040`).
  1. migration 40: `bash scripts/deploy-migration-40.sh` (reserves the quote-link names `qolumns` and `qolums`). It
     first checks that no business holds either word and stops if one does;
  2. the worker: `cd apps/worker && npx wrangler deploy --env production` (emails then say "Powered by Qolumns"
     and come from "… via Qolumns");
  3. the web app: `npx vercel deploy --prod`.

  Checked live, signed out and read-only: the five public pages, both loader files, the two reserved names, worker
  health, the quote API's 404, and that the web app's `R2_BUCKET_NAME` names the bucket the worker binds (yes).

  The order is not fragile: the old web app ignores the two new rows, and worker and web only disagree on the name
  in an email for the minutes between steps 2 and 3. Nothing else depends on it.
- [ ] **Try by hand:**
  1. *Pages.* Home, Pricing, a trade page, Terms, Privacy and the login page say "Qolumns" in the header, the
     footer ("© 2026 Qolumns.") and the browser tab. Share the home page link in a chat app: the preview image
     should say Qolumns (previews are cached; a new link such as `/?v=2` forces a fresh one).
  2. *Dashboard.* The name at the top of the menu is Qolumns.
  3. *Quote link page.* The website code starts `<!-- Qolumns Widget (Inline) -->` and contains
     `<div id="qolumns-widget"></div>`.
  4. *A customer's view.* Open your quote link: "Powered by Qolumns" under the form. Open a quote: "Prepared with
     Qolumns" at the foot.
  5. *Emails.* Send yourself a request. The customer email's sender should read "<your business> via Qolumns",
     the business email's sender "Qolumns", and both say "Powered by Qolumns" at the foot. **The T-159 hand test
     above was written with the old name: read it as Qolumns.**
  6. *Website code on a real page* (optional): paste the inline code into any test page. The form should show and
     grow to its height.
  7. *Reserved names.* On the Quote link page, under "Change the end of the link", typing `qolumns` or `qolums`
     should say the word is reserved. (Do not save a change: the link can be changed once.)
- **What the rename invalidates** (all small):
  - Someone in the middle of setup's "Try it as your customer" at the moment of the web deploy must press the
    button again (test tokens last two hours and are signed with a label that changed).
  - The public demo's hourly per-visitor limit starts fresh for up to an hour after the web deploy.
  - A development build of the phone app installed under the old id is now a different app: install the new one.
  - No business has the website code yet, so the old code was not kept working. A page that still carries the old
    code shows no form.

### Names only you can change (code does not depend on any of them)

- [ ] **Stripe products.** They are still called "Aistimator Starter / Pro / Business" and show on checkout and
  invoices. Rename each in Stripe → Product catalogue. The setup script names a product only when it creates one,
  so it will not rename them. Also check the account's public business name and statement descriptor.
- [ ] **GitHub repo** `billgajen/aistimator`. GitHub → Settings → Repository name. GitHub redirects the old address;
  afterwards run `git remote set-url origin https://github.com/billgajen/<new-name>.git` on this Mac. The Vercel
  Git connection follows the rename by itself.
- [ ] **Supabase project label.** Supabase → Project Settings → General → Name. Display only; the project ref
  (`ygsuzeveesgrafgpkrev`), keys and URLs do not change. While there, look at Authentication → Emails: the
  sign-up confirmation email's subject and text are set in Supabase, not in this repo, and may carry the old name.
- [ ] **Postmark.** The sender name on every email now comes from the code. Check that the Sender Signature's own
  name and the server's name in Postmark do not show the old name anywhere a customer sees.
- [ ] **When you create them:** the Apple Developer app record and the EAS project should be made as "Qolumns"
  with the id `com.qolumns.app`.
- The folder on this Mac is still `~/Documents/Estimator`. Renaming it is safe for the code, but the local
  database containers and the assistant's saved notes are keyed on the folder name, so leave it unless it bothers
  you.

### Infrastructure left with its old name (decide one at a time; none is needed for the name people read)

| What | Name today | What renaming it would involve |
|---|---|---|
| Cloudflare worker | `estimator-worker` (`estimator-worker-production.billgajen.workers.dev`) | Changing `name` in `wrangler.toml` deploys a **new** worker at a new address. Then: set its secrets again (`wrangler secret put …`; `wrangler.toml` lists nine), move the `quote-jobs` queue consumer from the old worker to the new one (a queue has one consumer), change `CLOUDFLARE_WORKER_URL` in Vercel and redeploy the web app, check a request prices, delete the old worker. Quotes wait in the queue during the switch. About an hour, with a window where pricing is paused. |
| R2 bucket | `aistimator-assets` | A bucket cannot be renamed. Create a new one, copy every object (Cloudflare's Super Slurper or `rclone`), change `bucket_name` in `wrangler.toml` (two places) and `R2_BUCKET_NAME` in Vercel, deploy worker and web together, check an old quote's photos still open, then delete the old bucket. The database stores only the path inside the bucket, so no rows change. Photo links already issued stop working at the switch (they last up to an hour). |
| Queues | `quote-jobs`, `quote-jobs-dlq`, `quote-jobs-local` | Nothing: no old name in them. |
| Vercel project | `estimator-web` (`estimator-web-phi.vercel.app`) | Renaming the project changes the `.vercel.app` address, which is the app's address today: every quote link, QR code and email link already given out points at it. Do this as part of the domain ticket, where the old address can keep redirecting. |
| GitHub repo | `billgajen/aistimator` | See the list above. Safe at any time. |
| Supabase project | ref `ygsuzeveesgrafgpkrev` | The label only (see above). The ref cannot change. |

**One mismatch to settle when the bucket is next touched** (reported, not changed): `apps/web/src/lib/r2.ts` falls
back to `estimator-assets` when `R2_BUCKET_NAME` is not set, `wrangler.toml` binds `aistimator-assets`, and both
`.env.example` files say `estimator-assets`. Production sets the variable, so the fallback is not used there, but
a new environment set up from `.env.example` would point the web app and the worker at different buckets.

- The live check is `scripts/hardcore-test/verify-t162.mts` (add `PLAYWRIGHT_DIR=…` for the pages and the website
  code in a real browser; it saves screenshots and the four rendered emails into its results folder). It joins the
  regression set: run t146 to t162 before a commit or deploy (there is no verify-t159 or verify-t161).

## T-164 — Design foundations: one design file, fixed tokens, a preview page

No page was redesigned; pages changed only where a token changed.

- [x] **Deploy: web only** (`npx vercel deploy --prod`). Done 2026-11-14 18:21 UTC (commit `54598d1`, web
  `dpl_7AVnVC1wNGVXRjow9HZGb9nx6EB2`). No migration and no worker change. Checked live, signed out and read-only:
  `/`, `/login` and `/pricing` load; `/design` loads, says "do not index" and is linked from nowhere (there is no
  sitemap); the quote API answers 404 to a made-up link.
- [ ] **Choose on the preview page, `/design`** (it is not linked from anywhere; type the address). Use the
  Accent switch at the top and look at the whole page with each one, on your phone too.
  1. **The accent:** tomato, orange or yellow. Orange is in place until you choose. Things to weigh:
     - *Orange:* button text is our dark ink and reads well (5.0:1).
     - *Tomato:* white text does not pass on it (4.0:1), and neither does our ink (3.8:1), so button text has to be
       near-black. Look at the "Try it free" button with tomato selected and decide if you like that.
     - *Yellow:* the strongest contrast for dark text (9.7:1), but its light tint is almost the butter colour we
       keep for measurements, so "needs you" would look like a measurement note again.
     - With every accent, button text is dark, never white. The accent is also never used as the colour of text on
       the page: a highlighted word is the accent *behind* the word.
  2. **The wordmark:** "Qolumns" or "qolumns", both drawn under "Wordmark". Real pages keep the current text logo
     until you choose.
  Tell me the two choices and they go in as one small ticket (the accent becomes the default token; the wordmark
  replaces the text logo).
- [ ] **Look at** (these are the visible effects of the token fixes):
  1. *Quotes and Home.* "Needs your approval", the "Needs you" tile, the unfinished-requests banner, the menu's
     count and the "New" tag are a soft orange now, not yellow. "Waiting for customer" is a quiet blue-grey.
  2. *Small grey text* (times, "Received today", hints) is darker and easier to read. So are amber, green and red
     labels.
  3. *Fields and outlined buttons* have a clearer edge everywhere, including your quote link's form and the accept
     form.
  4. *Keyboard.* Press Tab on the home page until you reach the buttons in the green band at the bottom: the ring
     is white there (it was invisible). Click into any field: it shows a clear dark ring.
  5. *The dashboard* no longer fades in when it loads.
  6. *Reduced motion.* On your phone or Mac, turn on "Reduce motion" in Accessibility: nothing slides or loops.
- Worth knowing:
  - `Docs/design/system.md` is now the one file that decides how things look and move. The three design skills only
    advise. A change to a colour, font or animation rule starts there.
  - The customer's pages (the request form and the quote page) keep the business's own brand colour. Our accent is
    never shown on them.
  - `/design` is public if someone types the address, but it is marked "do not index", linked from nowhere, and
    shows nothing private.
- **Follow-ups found here** (each needs its own ticket; details in `Docs/CHANGELOG.md` and
  `Docs/design/system.md`, "Known gaps"):
  - [ ] **228 colour classes with an opacity modifier write no CSS.** Classes that ask for a see-through tint of
    one of our colours (`ring-primary/30`, `border-danger/30`, `border-tape/50`, `bg-ink/40` and so on, in 51 files)
    have never done anything, because our colours are defined in a way Tailwind cannot make see-through. So soft
    borders show as the plain default line, and the phone menu's dimming layer has no colour. The fix is to define
    the colours so they can take a tint. It will switch all 228 on at once and change how many pages look,
    34 of them in the request form and the quote page, so it needs a look at every page, not a quiet change. A test
    already stops new ones being added.
  - [ ] **Tap sizes and small tags** (the two things the ui-ux-pro-max checklist failed on `/design`, both in the
    shared components). On a phone the shared button is 40 px tall (34 px at its small size) and fields are 42 px;
    the rule is 44 px. Tags (`Badge`) use 11 px text; the floor is 12 px. Fixing them makes every button, field and
    tag in the product slightly taller or larger, so do it with the dashboard redesign, not on its own.
- The live check is `scripts/hardcore-test/verify-t164.mts` (add `PLAYWRIGHT_DIR=…`; almost all of it is the
  browser pass; it saves `/design` at both widths with each accent into its results folder). It joins the
  regression set: run t146 to t164 before a commit or deploy (there is no verify-t159, t161 or t163).

## T-165 — Home page that shows the product; yellow accent; one free offer

- [x] **Deployed 2026-11-15 12:31 UTC** (commit `b0a9b82`): the worker first (`estimator-worker-production`,
  version `f5a37a7d-04ab-4ad6-b87c-9b68613b62a7`), then the web app (`dpl_DwHWYJtixuzPKN9KRsYYeqSBfNP5`, serving
  `estimator-web-phi.vercel.app`). No migration. Checked live, signed out and read-only (nothing was submitted):
  all twelve public pages load and none says "14-day" or "trial"; on Home the header button reads "Try it free",
  the hero has one yellow button with the full offer, the price example has two lines and no minimum, and the
  quote link shown is the live site's; `/design` shows one accent; the worker's health check answers; the quote
  API answers 404 to a made-up link.
- The preview (`estimator-6onwa5v0e-…`) is **deleted**. One earlier preview attempt that failed to build
  (`estimator-hz87ot4ta-…`, status Error, serves nothing) is still listed in Vercel; delete it there if you like.
- [ ] If you want previews that work fully in future, add the Production variables to the Preview environment in
  Vercel → Settings → Environment Variables (ideally pointing at a separate test database, not the live one).
  Without them a preview has no database: you cannot sign in on it, and quote links show an error.

Your choices from T-164 are in: the accent is yellow, and the wordmark is the name "Qolumns" in the display font.
(The "Choose on the preview page" item in the T-164 section above is done.) The header button reads "Try it
free" at every width; the hero button keeps "Try it free: 10 quotes, no card".

- [ ] **Look at the live site, on your phone and on a computer:**
  1. *The demo at the top.* It plays once when the page opens: the customer answers and adds a photo, the tape
     measure draws out and the price lands, then Approve & send is pressed and turns to "Sent". It then stays
     still. Press "Play again". On a phone the three screens are one under another; nothing swipes sideways.
  2. *One yellow button per screen.* "Try it free: 10 quotes, no card" at the top and in the green band at the
     bottom. Every other button is quieter. Dark text and a thin dark edge on the yellow.
  3. *Set up in minutes:* three steps, each with its screen. *Your prices:* a price sentence that turns into a
     price list when you scroll to it ("Show it again" replays it). *What homeowners want:* three big figures with
     their sources. *Add it anywhere:* a QR code (point your phone's camera at it: on the live site it opens the
     example business's quote page), that page on a phone, and the form on a website.
  4. *Plans:* each card has its own button.
  5. *Login:* on a computer, an example estimate sits beside the form. Your browser should offer to fill in your
     email.
  6. *Reduce motion* (Accessibility settings): the demo shows its finished screens and nothing moves.
- [ ] **In the dashboard** (after signing in): "Needs your approval" is strong yellow with a small dark dot, not a
  pale colour. On Home the "Needs you" count sits on yellow. No dashboard button is yellow.
- **The pricing decision you made (recorded as AD-047):** the 14-day trial on Pro is removed. There is one free
  offer everywhere: 10 quotes, no card. From the production deploy onward, a business that picks any plan pays from
  that day.
  - [ ] Nothing needs changing in Stripe: the trial was added by our checkout, not stored on the Stripe prices.
    Worth a look anyway: Stripe → Product catalogue, that no price has its own trial set.
  - Anyone already in a trial keeps it to its end date.
  - The billing page (Settings → Billing) should show "Select Plan" on Pro, with no trial line.
- **The minimum charge is a floor, not an item** (your change to this ticket; recorded as AD-048). Live since
  the deploy above (worker and web app).
  - Home: the sentence is "$375 per room, heavy prep adds $250." and the price list has two lines.
  - Estimates: when a job comes to less than a business's minimum charge, the customer sees the job's real lines,
    then "Minimum charge of $400.00 applied" above the total. At the minimum or above it, nothing about a minimum
    shows anywhere. No total changed.
  - The worker was deployed together with the web app for this (the pricing engine lives in the worker).
  - [ ] Try it by hand (it could not be checked live without sending a real request): give a test service a minimum charge above its smallest job, send a
    small request through your quote link, and look at (1) the customer's quote page, (2) the quote in the
    dashboard, (3) the PDF, (4) More → Pricing trace. Each should list the real line and show the note once, with
    no "Minimum charge applied" line.
  - [ ] Then press Edit on that quote: raise the line a little (the note's "+ $…" shrinks and the total does not
    move), raise it past the minimum (the note goes), lower it again (the note is back). "Remove" takes the
    minimum off that quote for good; "Undo" brings it back until you save.
  - Quotes already sent keep their totals and now show the note instead of the line, with no change to stored
    data.
  - Worth knowing: once a quote is saved with its lines at or above the minimum, it no longer carries a minimum,
    so lowering its lines in a later edit does not bring one back.
  - Worth knowing: the Pricing trace page (quotes list → More → Pricing trace) did not open at all before this
    (an error page). That was an older fault, fixed here.
  - [x] **Correction: the "$375 job becomes $500" case was never reachable.** This item used to say that the
    quote checker adds a missed work step on top of the minimum, so a $375 job with a $400 minimum that gains a
    $100 step becomes $500, and that it had always worked that way. That was wrong. The code for it existed, but
    the checker has had no way to trigger it since February 2026, and no quote was ever priced like that (0 of
    1,543 checker runs locally, 0 of 5 in production). There was no pricing question to answer. The unused code
    is removed in T-166 (see that section).
  - [ ] The Features page still quotes "$375 per room, heavy prep adds $250, minimum job $400." as something you
    can tell the system. It is not shown as a price line there, so it was left. Say if you want it to match Home.
- Worth knowing:
  - The demo's screens are built from the product's own parts (the estimate document's pieces, the status label,
    the buttons, the QR encoder) at their real size, in the example business's green. The request form in the demo
    is a copy of the real form's layout, not the live form: the live one needs a real business behind it.
  - The small photo in the demo is the sample label the "Try it as a customer" page already uses. No photographs
    were added in this ticket.
  - Features and the trade pages are **not** redesigned yet (next ticket). They still have a green main button
    and the three small frames.
- **Follow-ups found here:**
  - [ ] On the customer's quote page, the small labels on the coloured price panel ("Your quote", "Reviewed and
    confirmed by…") are white at 60% and 75%. On the example business's green that is 3.4:1 and 4.3:1, under the
    4.5:1 rule. It depends on each business's colour. It is the quote page's own style, so it was not changed here.
  - [ ] The login form's fields are 38 px tall and "Sign up" is a small text link (part of the tap-size follow-up
    in the T-164 section).
- The live check is `scripts/hardcore-test/verify-t165.mts` (add `PLAYWRIGHT_DIR=…`; it saves the home page, the
  demo's last state, login and the dashboard into its results folder). It joins the regression set: run t146 to
  t165 before a commit or deploy (there is no verify-t159, t161 or t163).

## T-166 — The quote checker flags, it never corrects

Live since 2026-11-15 14:17 UTC. No price changes.

- **A correction to what you were told in T-165.** The "$375 job becomes $500" case was never reachable. The code
  for it existed, but the quote checker has had no way to trigger it since February 2026. No quote was ever
  priced that way: 0 of 1,543 checker runs on this computer had a fix applied, and 0 of 5 in production (counted
  read-only on 15 November 2026). The T-165 notes above and in the CHANGELOG now say so.
- **What you chose (recorded as AD-049):** the unused code is deleted. The checker reads a priced quote and
  reports issues. It cannot change a price, a line, a note or any wording. A test fails if that ever stops being
  true.
- **The label "auto-corrected"** in the checker's log meant: an issue was found, nothing was corrected, and the
  quote went on without being held. It is renamed "passed with issues".
- [x] **Deploy, in this order:** done 2026-11-15 14:17 UTC (commit `79ac663`).
  1. the worker (`estimator-worker-production`, version `b288ae8c-7de3-41cd-a3b5-3655fd3b1a02`);
  2. migration 41 (`bash scripts/deploy-migration-41.sh`): the 4 old log rows now read "passed with issues",
     none is left under the old label, and no row has a correction recorded. It touched no quote, price or
     setting.
  3. the web app was not deployed: nothing it runs changed.
  Either order would have worked (the label is plain text in the database, with no rule on its values); the
  worker went first so no new row is written under the old label. Checked live, read-only: the worker's health
  check and the home page answer, and the quote API answers 404 to a made-up link.
- [ ] **Hand test:** send two ordinary requests through your quote link, one small and one
  larger. Each should be priced exactly as before, line by line. Nothing should look different anywhere: this
  ticket removes code that never ran.
- [ ] **A decision for you: should the checker's findings hold a quote?** Today they do not. Every business
  starts with the setting "auto-correct" for critical, high and medium issues, and no screen lets anyone change
  it. Since nothing is corrected, that setting means the issue is written to a log no screen shows, and the
  quote goes on. On this computer about 1 run in 8 (203 of 1,543) found such an issue; in production 4 of the 5
  logged runs did. (I did not look at each business's settings row in production, only at the log.) The choices:
  - leave it (the checker is a log only);
  - hold those quotes for your approval (more quotes will wait for you; this needs a ticket, and a look at how
    often the checker is right);
  - show the findings to the business on the quote without holding it (a ticket).
- [ ] Smaller: the stored setting is still named "auto-correct". Renaming it rewrites every business's settings
  row; it can ride with whichever choice you make above.
- Run t146 to t165 before a commit or deploy, as before. There is no verify-t166: there is nothing for a real
  request to reach.

## T-167 — Say what the AI does, and show it

- [x] **Deployed 2026-11-15 15:52 UTC** (commit `e114e7d`): web only (`dpl_ByP5uW3i3ReEgv124X9psAfxxpuw`, serving
  `estimator-web-phi.vercel.app`). No worker change and no migration. Checked live, signed out and read-only
  (nothing was submitted): Home, Features, Pricing and the six trade pages load; Home is in the new order with
  the trade pills inside "Choose your trade"; no marketing page says "exact", "firm", "guaranteed" or "AI chat";
  Pricing's two links open the demo with no error; the quote API answers 404 to a made-up link.
- The preview and the failed preview left over from T-165 are both **deleted**. Vercel lists production
  deployments only.
- **A rule you added, now in `CLAUDE.md`:** which checks a ticket needs ("Regression runs"). Marketing, design
  and copy tickets run their own script and only the earlier scripts that cover the pages changed; the full set
  is for pricing, the quote flow, the worker, emails, migrations, the end of a batch of design tickets, and
  before launch.
- [ ] **Running the full regression set faster** (your question; not built). It takes about 23 minutes one
  script after another. Running three at once looks safe for most of it, with four scripts kept on their own
  (the demo business, the cron route, and the two that time an animation), and would take roughly 10 to 12
  minutes. It needs a small runner script and three clean trial runs, so it is a ticket of its own. Details in
  `Docs/CHANGELOG.md`, T-167.
- **The message is on the site:** "The AI works out the job. Your prices work out the cost." Home has a new line
  under the headline, one new beat in the demo (the label is read, the customer taps "Yes, 50 gal is right", the
  price lands) and a new section, "What it notices". Features and the six trade pages show real screens.
- **What the AI really does is written down** in `Docs/design/ai-capabilities.md`. The site may only claim what is
  on that list, and a test fails if it claims more. To claim something new later, add it to the list first, with
  the evidence that it runs.
- [ ] **Look at it, on your phone and on a computer:**
  1. *Home:* the line under the headline; the demo (it should show the question and the pressed "Yes" before the
     price); the three figures straight after the hero; "What it notices" with its four screens; the trade pills
     under "Choose your trade"; no trades row under the hero.
  2. *Features:* the message as the headline, five steps each with its screen, step 05 "Track".
  3. *A trade page with a label* (water heaters, HVAC, electrical): the form and the reading beside the headline.
  4. *Painting:* the wall area "From your photos". *Plumbing and garage doors:* no claim that anything is read
     from a photo.
  5. *Pricing:* "Hosted estimate pages" and "Your branding on every estimate" open the demo.
- [ ] **Photographs to supply** (none were added; a real one beats a screen in each of these places). They must be
  yours or licensed, never stock passed off as a customer's job:
  - *Water heaters:* a real tank rating label, sharp and square on (it would replace the drawn sample label), and
    a tank where it stands in a garage or closet.
  - *HVAC:* the rating plate on an outdoor unit with the model number readable, a furnace's plate inside its
    front panel, and an outdoor unit in place. (Today the HVAC page names the photo and shows none.)
  - *Electrical:* the label inside a panel door showing the amps, and a finished Level 2 charger on a garage wall.
    (Today the page names the photo and shows none.)
  - *Painting:* a house front as a customer would photograph it, with the front door in the shot (the door is
    what the wall is measured against), and a finished room.
  - *Plumbing:* a fitted toilet or faucet, and a close shot of a shut-off valve.
  - *Garage doors:* the springs above a door seen from inside the garage, and a finished door.
  - *Home:* a homeowner looking at a quote on a phone, for "What homeowners want".
- **Follow-ups found here:**
  - [ ] **Tidy the "What we saw" line on the real customer page** (your note; for the customer pages ticket). On
    the question screen a customer reads, for example, `What we saw: Read from the tank's rating label (photo 1):
    "CAPACITY 50 U.S. GAL MODEL NO. EX-50-NG-DEMO" → 50 gal (capacity printed on the label)`. It is written for
    us, not for a homeowner. The demo leaves it out.
  - [ ] The customer's question itself starts with the template's description ("Capacity of the existing water
    heater tank: we read 50 gal…"). The marketing screens show the shorter sentence you approved; the real page
    could say the same.
  - [ ] The question page's heading is "Quick questions about your quote" and its intro says "to finalize your
    quote". At that point the customer has an estimate, not a quote.
  - [ ] **Pricing's plan lines** still include "Accuracy insights from finished jobs" and "LiDAR room scanning on
    site". The first is a feature name, not a promise, but it sits close to one; the second is the on-site app,
    which new businesses are not offered. They come from the plans, so they were not changed here.
  - [ ] **Label reading asks every time.** In every recorded run the sample label was read correctly and the
    customer was still asked to confirm it. That is the safe behaviour and the site now describes it. If you
    want a clear reading to price straight away, that is a pricing-flow decision and its own ticket.
  - [ ] The old three small frames (`ProductStrip`) are on no marketing page now; only `/design` still shows them.
  - [ ] Features' hero and the closing bands are words only, and a trade page's three feature cards have no
    picture. A photograph from the list above would fill them.
  - [ ] `service-match` (checking that a described job fits the chosen service) is in the inventory but on no
    page: it has no log, so it has not been seen working. Worth a live check before it is ever claimed.

## T-168 — Hero photo, the three-frame demo, three-column figures

- [x] **Deployed 2026-11-15 17:27 UTC** (commit `fd72403`): web only (`dpl_4bHfcStiezRGpxxQLGbxQC7EFFV3`, serving
  `estimator-web-phi.vercel.app`). No worker change and no migration. Checked live, signed out and read-only
  (nothing was submitted): the home page loads; the photograph loads behind the hero on a computer and sits above
  the headline on a phone; there is no switcher; the page does not jump while it loads.
- The preview is **deleted**. Vercel lists production deployments only.
- **Hero option b is the hero** (your choice): a painter on a porch checking a phone. The switch and the other
  three photographs are removed.
- **The photograph was made by an image model** (Google's `gemini-3-pro-image`) and its right edge was cut off,
  because a tape measure there carried made-up lettering. The record is in `Docs/design/photos.md`. The rules for
  such photographs are in `Docs/design/system.md`: a scene, never a customer; never beside a review or a figure
  about real users; no brands, no text or screens drawn by the model. A real photograph of your own would still
  beat it.
- [ ] **Look at it, on your phone and on a computer:**
  1. *Computer:* the photograph behind the hero, fading into the page under the words; the three frames half on
     it; the headline and the line under it easy to read.
  2. *Phone:* the photograph as a block above the headline, nothing written over it.
  3. *Tablet width (between a phone and a laptop):* the photograph is a wide block above the headline. It is
     tall there; say if you want it shorter.
  4. *The demo:* three frames of one height. It stops with Accept locked and "Approve & send" showing; it no
     longer turns to "Sent". Say if you want the press back.
  5. *What homeowners want:* three columns side by side, one column on a phone.
- [ ] **Three framed screens, then three columns of figures.** Both are in threes now, by your two instructions.
  They differ (framed screens on paper, open columns on grey) and the design file records it; say if it reads
  as repetition.

## T-169 — Dashboard: what the AI understood, the customer's photos, the phone layout

- [x] **Deployed 2026-11-16 10:57 UTC** (commit `4915e9d`): web only (`dpl_81qyt3LxSpF3jMo75M9b31UtHgpf`, serving
  `estimator-web-phi.vercel.app`). No worker change and no migration. Checked live, signed out and read-only
  (nothing was submitted): the home page and the login page load; `/app` sends a signed-out visitor to the
  login page; the photo route refuses a signed-out visitor (401); the public quote API answers 404 for a made-up
  token.
- The preview is **deleted**.
- [x] **"Worth checking" is switched off** (your decision, 2026-11-16). Everything else in "What Qolumns
  understood" is live. The group is behind one flag in the code (`SHOW_WORTH_CHECKING` in
  `apps/web/src/lib/quote-understanding.ts`). The checker still runs and logs as before; no business sees its
  notes.
- [x] *(Built in T-172, not yet deployed.)* **Worker ticket: tell the quote checker the minimum charge, base fee, tax and currency, then switch "Worth
  checking" on.** Today the checker is not told those four things, so it can write a wrong note: on a real test
  quote with a $400 minimum it wrote "an unconfigured minimum charge of £25 was added", and on taxed quotes it
  can say "the total does not match the lines". The ticket: add the four to what the checker is given
  (`apps/worker/src/ai/quote-validator.ts`), run it over quotes with a minimum, a base fee and tax and read the
  notes, then set the flag to on and deploy web. It is a worker change, so it needs the full regression set.
- [x] *(Built in T-172, not yet deployed.)* **Worker ticket: small photo copies at upload.** The small photos on Home, the Quotes list and the quote
  page are the full uploads (a few hundred KB each). Storing a small copy when a photo is uploaded would make
  the lists load faster on a phone.
- [ ] **Look at it, on your phone and on a computer.** The signed-in screens could not be checked live (the live
  checks are signed out); they passed on the local stack:
  1. *A quote with a photo:* the photo at the top of "What Qolumns understood", tap to enlarge, then what was
     read, the question and the answer, then the price in large figures.
  2. *A plain quote:* no panel at all.
  3. *Home:* a small photo on a waiting row; the small line and the up or down mark under "Last 30 days".
  4. *Services on your phone:* Edit, Disable and Delete on every row, Delete set apart.
- [ ] **The home page demo** at tablet width: the logo sits above the business name there, so nothing is cut.
  The frames are 16 px taller on a computer because the name takes two lines beside the logo.

## T-170 — Marketing photos and fixes

- [x] **Deployed 2026-11-16 14:40 UTC** (commit `6b2ca4a`): web only (`dpl_4qavC6PeWmPZTY8GWRZYQjc3aMwn`, serving
  `estimator-web-phi.vercel.app`). No worker change and no migration. Checked live, read-only (nothing was sent
  to the site): Home, Pricing and the six trade pages load; the hero photograph shows on a phone and on a
  computer with the headline starting on it; each trade page shows its photograph; on `/demo` the painting
  service offers "Use a sample photo" and it is the room; Pricing shows Starter and Pro with three "Coming
  later" lines.
- The preview is **deleted**.
- [ ] **Try one sample photo on the live demo yourself.** The live checks may not send a request, so they
  stopped at the button. On `/demo` pick Interior Painting or Garage Door Spring Replacement, press "Use a
  sample photo" and finish: you should get a price in under a minute.
- [ ] **Look at it, on your phone and on a computer:**
  1. *Home on your phone:* the painter is at the top and fades into the page; the headline is on the first
     screen.
  2. *Home on a tablet or a narrow window:* the same layout as on a computer, with the painter on the right.
  3. *"Add it anywhere":* three pictures of one size. The QR code is on a van; point your phone at it. The
     business's name is on one line in the phone.
  4. *The bottom of Home:* the evening photograph behind "Your next customer could have your price tonight."
  5. *Each trade page:* a photograph of that trade's work behind the top.
  6. *Pricing:* two plans, Starter and Pro; three lines on Pro say "Coming later".
- [x] **Business is off the public pages** (your decision, 2026-11-16): the Pricing page and Home's plan cards
  show Starter and Pro. It comes back by itself when one of its own lines (LiDAR, team members, priority
  support) is marked live in `apps/web/src/lib/marketing/plan-claims.ts`. The plan is unchanged: $199, 600
  quotes, still on the billing page, and `/signup?plan=plan_us_business` still works for anyone who has the
  link.
- [ ] **"Accuracy insights from finished jobs" is on Pro and Business, but every business gets it.** Nothing in
  the code holds it back from Starter or the free allowance. Either hold it back by plan, or list it on Starter
  too. I left the page as the plans have it.
- [ ] **"Your branding on every estimate"** is what Pro adds in name; what it really adds is that our "Prepared
  with Qolumns" badge is left off. A business's logo and colour are on every plan. Say if you want the line
  reworded.
- [ ] **Two lines on Pricing are mine, because the plans' own taglines name things that are not live.** Pro:
  "Everything in Starter, with more quotes and no badge of ours on your estimates". Business: "Everything in
  Pro, with the most quotes a month". Change the words in `apps/web/src/lib/marketing/plan-claims.ts`.
- [ ] **"Most popular" is now "Recommended".** With no customers yet, "most popular" could not be backed.
- [ ] **The dashboard's billing page still lists the plans as they are defined** (text messages, WhatsApp, the
  on-site app, LiDAR, with no "Coming later"). The dashboard was out of this ticket's scope.
- [ ] **The link under the phone's address bar is the site's real address.** On production today that is
  `estimator-web-phi.vercel.app/quote/example-home-services`, on two or three lines. It will read
  `qolumns.com/quote/example-home-services` by itself once the site moves to that domain. I did not show a
  domain the site does not have.
- [ ] **On a trade page on a computer, the top is between about 60 and 220 px taller than it was.** The trade's form sits in
  the right-hand column, which is where the photograph's subject would be, so the photograph is above it and the
  form sits partly on it. Say if you would rather have the form further up, over the photograph.
- [ ] **Three photographs carry a small retouch made in code**, and one a cut (the record is
  `Docs/design/photos.md`): a second yellow object painted out of the painting picture, a stamp on the
  plumber's wrench blurred, a warning tag covered in the garage spring sample; the electrician's picture is cut
  above the belt. If you would rather have none retouched, those three are the ones to make again.
- [ ] **The van's picture is not at 2400 px.** It is shown at about 360 px wide at most, so its files are
  1000 px and 500 px.
- [ ] **The demo's two new sample photos cost one more AI call each time a visitor uses them** (the photo is
  read, as a customer's would be). The demo's daily cap and per-visitor limit still apply.

## T-171 — Customer pages: the request form, the quote page, billing, three leftovers

- [x] **Deployed 2026-11-16 16:08 UTC** (commit `670408e`): web only (`dpl_68tijQyY2M7rDTH4JaupnL9wjqVZ`, serving
  `estimator-web-phi.vercel.app`). No worker change and no migration. Checked live, read-only (nothing was
  sent): Home, the login page and the demo load; the public quote API answers 404 for a made-up token; the
  keyboard focus ring on Home's closing band can be seen again (the fault T-170 left there is fixed).
- The preview is **deleted**.
- [x] *(Built in T-172, not yet deployed.)* **Next ticket: the form's step count.** On the step where the customer picks a service the form says
  "Step 1 of 4"; once a service with questions is picked it says "Step 2 of 5". You accepted this for now
  (2026-11-16); the fix is planned for the next ticket.
- [ ] **A setting for a business to write its own "What happens next" steps.** After a customer accepts, the
  quote page lists three steps in our words (the business gets in touch, a time is agreed, the job). A
  business has nowhere to write its own. The ticket: a place in Settings for up to three short steps, shown to
  the customer in the business's own words when it has written them, ours when it has not.
- [ ] **Send one real request through your quote link.** The live checks may not send a request, so the new
  form, the question, the quote page and Accept were proven on the local stack only.
- [ ] **Look at it on your phone.** Open your quote link and send a request with a photo:
  1. *The form* runs edge to edge; the top says "Step 2 of 5".
  2. *A question with a few choices* is rows you tap, not a picker.
  3. *Photos:* tap "Tank rating label" and add a photo, and only that row is ticked. Add one with "Add a photo"
     and no row is ticked.
  4. *After "Get my estimate"* you land on the question or the estimate in the same tab.
  5. *The question* is one sentence: "We read 50 gal from your tank's rating label. Is that right?"
  6. *The quote page* has no "Viewed" pill, and "Measurement & takeoff" says only what was read, with no prices.
  7. *Accept:* the form comes into view; after you confirm, "What happens next" lists three steps.
- [ ] **Text on your brand colour may change colour.** Text on a business's colour is now chosen so it can be
  read (4.5:1). A business with a light colour (yellow, orange, pale green) gets dark text where it had white.
  One with a bright mid-tone colour (a bright blue such as #3B82F6, a bright red) gets black text where it had
  white, because neither white nor our dark ink can be read on it. This is on buttons too, not only the price
  panel. Say if you would rather keep white on those and accept that it is harder to read.
- [ ] **The total still appears in three places on the quote page:** the price panel, the last row of the
  breakdown, and the Accept button. I read "the price appears once" as the audit's finding (the price lines
  repeated in a second block) and removed that. Say if you want the breakdown's total row or the button's
  amount gone too.
- [x] **The form's last button reads "Get my estimate"** (your decision, 2026-11-16; it read "Get Quote"),
  everywhere the form runs: the quote link page, the three embed modes and the demo.
- [ ] **The billing page no longer lists "PDF generation" and "Email notifications".** It lists exactly what
  Pricing lists, from the same source, which is how the two cannot disagree. Both are true of every plan; say
  if you want them on both pages.
- [x] **The business's on-site app still shows the label's raw text** under a question (`apps/mobile`). It is
  the business's screen, so I left it. **Fixed in T-182:** one plain line ("Read from the panel label, photo 1:
  100"), with the label's own words on a separate line.

## T-172 — Worker fixes: the checker's settings, small photo copies, AI time limits, colour classes, the step count

- [x] **Deployed 2026-11-16 18:06 UTC** (commit `c891192`): the worker first (version `d739210a`), then the web
  app (`dpl_35mburqfwb7cJgSGidy5rQDPK1u4`, serving `estimator-web-phi.vercel.app`). No migration. Checked live,
  read-only (nothing was sent): Home, the login page and the demo load; the demo form's first step reads "Step 1
  of 5"; the public quote API answers 404 for a made-up token; the worker answers its health check.
- The preview is **deleted**.
- A quote checked before this deploy shows no "Worth checking"; only quotes priced from now on can.
- [ ] **"Worth checking" is switched on.** The checker is now told your minimum charge, base fee, tax and
  currency. Four correct quotes that it used to flag (6 runs of 8) came back clean (12 runs of 12). It is still
  an AI's note: it can be wrong about wording or scope. If you see a wrong one on a real quote, tell me the
  quote and I will look; to switch the group off again is one line (`SHOW_WORTH_CHECKING`).
- [ ] **Look at the colour changes** (they are live). Open
  `scripts/hardcore-test/results/t172-colour-screens/index.html` on this computer: each changed page before and
  after, at 390 and 1440. What you will notice most:
  1. the page behind a window, and behind the dashboard's phone menu, is now dimmed;
  2. on the customer quote page, the "Measurement & takeoff" block has a pale butter ground and the range bar
     shows its filled part;
  3. tinted boxes (Danger Zone, "customer accepted", notes) have a soft coloured edge.
  The pictures were taken before your three follow-up changes, so the service window's step ring and AI boxes
  look slightly different in them from what is live.
- [ ] **Three small things I decided; say if you want any of them the other way.**
  1. *The current step in the service set-up window* had a tape-coloured ring written for it. Tape is for
     measurement only, so I removed it. **Done (your decision, 2026-11-16): the ring is juniper.**
  2. *An error on a form field* now has a full red edge. The half-strength red written for it could not be
     seen well enough (2.3:1).
  3. *Notices in butter* (the demo note, the test-mode note, the plan-usage banner) keep their butter ground
     and did not get the tape edge written for them. They are the older "butter outside measurement" item.
- [x] **"Support Tools" in the admin bar** was amber on dark ink, 2.4:1. Fixed before the commit (your
  decision, 2026-11-16): it is now a pale pill with dark text, 4.5:1 or more.
- [ ] **The AI boxes in the add or edit service window still have a pale yellow ground in two places.** The
  "AI Draft" banner ("Pre-filled from AI draft") and the closed "AI Refinement" bar use the amber warning tint
  (`tertiary-light`), which is the same colour value as butter, at full strength. That was there before T-172,
  so I left it, as you said. What T-172 had switched on there is removed: the amber edge on those two, and the
  pale ground and edges of the open "AI Refinement" box. Moving these two to a colour that is not butter's is a
  small design ticket (the tint is shared by every amber warning pill).
- [ ] **A time limit can be changed without a code change** if the AI provider is slow one day:
  `AI_TIMEOUT_WORDING_MS`, `AI_TIMEOUT_ADDONS_MS`, `AI_TIMEOUT_CHECKER_MS` on the worker (30, 20 and 30 seconds
  today; names only, no secret).
- **Photos sent by text, WhatsApp or the mobile app get no small copy** (only the web form makes one). It is in
  the product backlog near the top of this file, item 10, with the WhatsApp ticket.
- [ ] **After the deploy, send one real request with a photo through your quote link** and open the quote on
  the dashboard: the small photo should load at once, and tapping it should open the full photo.

## T-174 — Move to qolumns.com, cleaner quote links, Home's examples, the sample name

- [x] **Live 2026-11-16 22:39 UTC** (commit `8a048cb`, web `dpl_4pZAN5TUjt8peh6PcDmDtimz5ZN3`). The product is at
  `https://qolumns.com`. `www.qolumns.com`, `qolums.com` and `www.qolums.com` redirect to it. The old address
  still serves, so every quote link, QR code and embed code already given out keeps working. Emails are sent
  from `quotes@qolumns.com`. No migration; the worker's code was not redeployed (only two of its settings).
- Checked live, read-only, 34 of 34 (`verify-t174.mts --live`). The three previews are **deleted**.
- [ ] **Try by hand** (the live check cannot send anything):
  1. *An email in.* Send a message to `hello@qolumns.com` from another address. It should reach your inbox.
  2. *A real request with a photo,* through your quote link on `qolumns.com`. The photo should upload (this is
     the first upload from the new address), and the email you get should come from "Qolumns" at
     `quotes@qolumns.com`. Approve it for a customer address you can read: that email should come from
     "<your business> via Qolumns" at the same address, and a reply to it should be addressed to your business.
     If either lands in spam, tell me before anything else changes.
  3. *Sign in on `qolumns.com`.* You are signed out there: a sign-in belongs to one address. Then open Quote
     link: the link, the QR code and the website code should all say `qolumns.com`.
  4. *An old link.* Open a quote link or scan a QR code you gave out before today. It should still open, on
     the old address.
  5. *A new account* (optional): sign up on `qolumns.com` with a spare address. The confirmation email's link
     should land on `qolumns.com`.
- [ ] **In a week:** if emails are arriving normally, change the `_dmarc` record on `qolumns.com` to
  `v=DMARC1; p=quarantine;`.
- No business has a random link today (0 of 4), so nobody sees "Get a cleaner link" yet. The next business
  whose name is taken will.

### The DNS records (done by the owner, 2026-11-16; kept as the record of what is there)

The Postmark DKIM Hostname is `20261116223106pm._domainkey`. The steps were:

1. **Postmark: add the sending domain.** Postmark → Sender Signatures → Add Domain or Signature → Add Domain →
   `qolumns.com`. Postmark then shows a DKIM record (a Hostname ending `._domainkey` and a long Value) and the
   Return-Path record. Keep that page open. I could not do this step: this Mac has no Postmark account token and
   the browser is not signed in to Postmark.
2. **Cloudflare, `qolumns.com` → DNS → Records.** Delete every record Cloudflare imported from Namecheap, then
   add the rows marked "you" in the table.
3. **Cloudflare, `qolumns.com` → Email → Email Routing.** Turn it on (it refuses while Namecheap's MX records
   are still there, so do step 2 first). Add your own inbox as the destination address and click the link
   Cloudflare emails you. Create the address `hello@qolumns.com` → that destination. Cloudflare adds its three
   MX records, its SPF record and its own DKIM record itself, and locks them.
4. **Cloudflare, `qolums.com` → DNS → Records.** Delete the imported records and add that domain's rows.
5. **Postmark:** press Verify on the DKIM and the Return-Path rows. It can take a few minutes.
6. **Tell me "DNS is in"**, and paste the DKIM Hostname Postmark gave (the name only, for example
   `20261116123456pm._domainkey`; it is public, not a secret).

**`qolumns.com`**

| Do | Type | Name | Value | Proxy |
|---|---|---|---|---|
| Remove | A | `@` | the Namecheap parking address Cloudflare imported | |
| Remove | CNAME | `www` | the Namecheap parking name | |
| Remove | MX | `@` | all five `eforward1` … `eforward5.registrar-servers.com` | |
| Remove | TXT | `@` | `v=spf1 include:spf.efwd.registrar-servers.com ~all` | |
| Add (you) | CNAME | `@` | `737c965c43751a11.vercel-dns-017.com` | **Off** (DNS only) |
| Add (you) | CNAME | `www` | `737c965c43751a11.vercel-dns-017.com` | **Off** (DNS only) |
| Add (you) | TXT | the DKIM Hostname from Postmark (step 1) | the DKIM Value from Postmark | n/a |
| Add (you) | CNAME | `pm-bounces` | `pm.mtasv.net` | **Off** (DNS only) |
| Add (you) | TXT | `_dmarc` | `v=DMARC1; p=none;` | n/a |
| Added by Cloudflare (step 3) | MX | `@` | `route1.mx.cloudflare.net`, `route2.mx.cloudflare.net`, `route3.mx.cloudflare.net` (Cloudflare sets the priorities) | n/a |
| Added by Cloudflare (step 3) | TXT | `@` | `v=spf1 include:_spf.mx.cloudflare.net ~all` | n/a |
| Added by Cloudflare (step 3) | TXT | `cf2024-1._domainkey` | Cloudflare's own key | n/a |

**`qolums.com`** (the spare spelling: it only redirects, and sends no email)

| Do | Type | Name | Value | Proxy |
|---|---|---|---|---|
| Remove | A | `@` | the Namecheap parking address | |
| Remove | CNAME | `www` | the Namecheap parking name | |
| Remove | MX | `@` | all five `eforward….registrar-servers.com` | |
| Remove | TXT | `@` | `v=spf1 include:spf.efwd.registrar-servers.com ~all` | |
| Add (you) | CNAME | `@` | `737c965c43751a11.vercel-dns-017.com` | **Off** (DNS only) |
| Add (you) | CNAME | `www` | `737c965c43751a11.vercel-dns-017.com` | **Off** (DNS only) |
| Add (you) | TXT | `@` | `v=spf1 -all` | n/a |
| Add (you) | TXT | `_dmarc` | `v=DMARC1; p=reject;` | n/a |

Notes on the table:
- **Proxy off** on the four Vercel records and on `pm-bounces`. Vercel asks for DNS only so it can issue
  its certificate, and with the proxy on Postmark cannot verify the Return-Path.
- Both names point at Vercel with a CNAME, the root included: that is what Vercel asked for on this project
  (`vercel domains verify`), and Cloudflare allows a CNAME at the root.
- **SPF:** `qolumns.com` needs only Cloudflare's SPF record. Postmark does not use the root's SPF: its mail
  passes through `pm-bounces` (the Return-Path) and DKIM.
- **DMARC** starts at `p=none` (watch, block nothing). After a week of real emails arriving, change it to
  `v=DMARC1; p=quarantine;`. Say if you want reports sent to an address.
- The two `qolums.com` TXT rows tell mail servers that this domain sends no email, so nobody can fake mail
  from it. If you would rather have one mechanism for redirects, they can be left out; the redirect does not
  need them.
- I could only see the imported records from outside (they sit behind Cloudflare's proxy): an A and a `www`
  record, five MX and one TXT on each domain. If Cloudflare lists anything else it imported, delete that too.

### What was done once the DNS was in (all done)

One thing was not on this list: Vercel had issued no certificate for the four names, so HTTPS failed until
`vercel certs issue <name>` was run for each.

1. Check each record resolves, and that all four names reach Vercel with a certificate.
2. The storage bucket accepts uploads from the new address (it accepts only the old one today; without this a
   customer's photo upload on `qolumns.com` would fail).
3. Supabase auth: Site URL `https://qolumns.com`, both addresses allowed.
4. Commit and push; worker `APP_URL` and Vercel `NEXT_PUBLIC_APP_URL` to `https://qolumns.com`; deploy the web
   app. The worker itself is not redeployed (no worker code changed).
5. Check Postmark shows the domain verified, then switch the sending address to `quotes@qolumns.com` on the
   worker and the web app. Until then emails keep going out from `thegreatbilliom.com`, so none is lost.
6. `verify-t174.mts --live` (read-only), then record the deploy.

Steps 2 to 5 are `scripts/deploy-t174-settings.sh` (`--dry-run` shows what each sends).

### For you to know or decide

- [ ] **No town is stored for a business.** Setup asks for a service area as postal codes, so today's clean
  options read like `alex-hvac-replacement`, `alex-hvac-78701` and `alex-hvac-us`, not `alex-hvac-austin`. A
  town would need one optional question in setup ("Where are you based?"). Say if you want that ticket.
- [ ] **"What the photos show" on Home.** I read it as the walls example and reordered the four examples you
  have. If you meant a new example for every trade (the AI's notes on condition and access from any photo),
  that is a fifth example with its own screen: say so.
- [ ] **Sign-up confirmation emails do not come from Postmark.** Supabase sends them from its own built-in
  sender, which allows only a few emails an hour and uses a Supabase address. Before real signups arrive it
  should send through Postmark (Supabase → Authentication → SMTP, with a Postmark SMTP token). Not in this
  ticket.
- [ ] **Stripe webhook** (test mode) points at the old address. It keeps working. To move it: Stripe →
  Developers → Webhooks → the endpoint → change the URL to `https://qolumns.com/api/webhooks/stripe`.
- [ ] **`hello@qolumns.com` shows nowhere yet.** The only place that prints the support address is the
  "Who is behind this" section on Home, which is still empty (`lib/marketing/founder.ts`). "Priority support" on
  the Business plan stays "Coming later": having an address is not a promise of a faster answer. Say if you
  want the address in the footer.
- [ ] **Google and the old address.** Both addresses serve the same pages. Marketing pages should tell search
  engines the `qolumns.com` copy is the real one (a canonical link on each). Small follow-up; say if you want it.
- [ ] **The Meta application can start once this is live.** Use `https://qolumns.com` as the business website
  and `https://qolumns.com/privacy` and `/terms` as the policy links. When you reach the WhatsApp webhook step,
  the callback address is `https://qolumns.com/api/whatsapp/webhook` (the keys are still not set in production:
  T-144 and the WhatsApp section above).
- The T-149 note "Later (custom domain)" is this ticket. Quote links, QR codes and embed code made after the
  switch carry `qolumns.com`; the ones already given out keep working on the old address, for good.

## T-175 — Connect WhatsApp in one click (Meta Embedded Signup)

- [x] **Deployed 2026-11-17 00:13 UTC** (commit `25ba389`, web `dpl_B6YEx4aCvK3Foa2DNpqWnZqNasUG`): migration 42
  first, then the web app. The worker was not touched. Checked live, read-only: Home, Privacy and Terms load;
  the webhook refuses a wrong verify token (403) and a call with no valid signature (401). The two previews
  are **deleted**.
- **First real run, 17 November 2026 (yours):** connecting works end to end against the real Meta. The test
  business "Bluum - Qolumns Test" is connected with Meta's number +1 555-759-6002; its display name is in
  Meta's review. The test message was accepted by Meta and not delivered: see T-176, section 1.
- A temporary icon for the Meta app is at `Docs/design/meta-app-icon.png` (1024 × 1024).

### 1. Settings (done 2026-11-17: all five are in Vercel production)

| Name | What it is | Secret? |
|---|---|---|
| `NEXT_PUBLIC_WHATSAPP_APP_ID` | The Meta app's App ID (`4654271271562035`) | No |
| `NEXT_PUBLIC_WHATSAPP_CONFIG_ID` | The Embedded Signup configuration ID (`1566858898811795`) | No |
| `WHATSAPP_APP_SECRET` | Meta app → App settings → Basic → App secret | **Yes** |
| `WHATSAPP_VERIFY_TOKEN` | A long random string you invent. The same string goes into Meta's webhook settings | Treat as one |
| `WHATSAPP_ENCRYPTION_KEY` | Encrypts each business's stored token. Make it with `openssl rand -hex 32` | **Yes** |

- Add each with `printf '%s' 'VALUE' | npx vercel env add NAME --environment production --sensitive --yes`
  (the two `NEXT_PUBLIC_` ones with `--no-sensitive`). They take effect at the next production deploy.
- **Keep a copy of `WHATSAPP_ENCRYPTION_KEY` somewhere safe and never change it.** With a different key every
  stored connection becomes unreadable and every business has to connect again.
- Until all five are set, the page shows "One-click connect isn't switched on yet" and nothing connects.

### 2. Putting it live (steps 1 to 3 done; step 4 is yours)

1. `bash scripts/deploy-migration-42.sh` (first: the new code reads the new columns).
2. The five settings above.
3. Commit, then `npx vercel deploy --prod`. The worker is not touched.
4. The Meta dashboard list below (the webhook can only be verified once step 3 is live).

### 3. What to do in the Meta dashboard

**App settings → Basic**
- [ ] App icon: upload `Docs/design/meta-app-icon.png` (1024 × 1024, the wordmark on juniper; temporary).
- [ ] Privacy policy URL: `https://qolumns.com/privacy` (checked: the page is live).
- [ ] Terms of Service URL: `https://qolumns.com/terms` (checked: the page is live).
- [ ] User data deletion → Data deletion instructions URL: `https://qolumns.com/privacy` (section 8 says how).
- [ ] App domains: `qolumns.com` and `estimator-web-phi.vercel.app`.
- [ ] Category: Business and pages. Contact email: `hello@qolumns.com`. App purpose: for clients (other
      businesses use it).
- [ ] Website platform → Site URL: `https://qolumns.com`.
- [ ] Copy the **App secret** from here into `WHATSAPP_APP_SECRET` (step 1). Do not paste it anywhere else.

**WhatsApp → Configuration → Webhook** (after the web app is live with the settings)
- [x] Callback URL: `https://qolumns.com/api/whatsapp/webhook` (done 17 November)
- [x] Verify token: the value you gave `WHATSAPP_VERIFY_TOKEN`. Press Verify and save. (done 17 November)
- [x] Webhook fields: subscribe **`messages`** and **`account_update`**. Those two only. (done 17 November)
- [ ] **Do not subscribe** `history` or `smb_app_state_sync`. (T-177: `smb_message_echoes` IS now to be
      subscribed; see T-177, section 2.) They carry a business's
      contact list and old chats from the WhatsApp Business app. Qolumns ignores them, and not subscribing
      means they are never sent to us at all.

**Facebook Login for Business** (you have done these; listed so they can be ticked)
- [x] The six Client OAuth switches on; both addresses in the allowed domains and redirect URIs.
- [x] Configuration `1566858898811795`: permissions `whatsapp_business_management` and
      `whatsapp_business_messaging`; asset: WhatsApp accounts. Nothing else. (confirmed 17 November)

**WhatsApp → Embedded Signup Builder → "Check a launch config"**
- [ ] Paste `{"setup":{},"featureType":"whatsapp_business_app_onboarding","sessionInfoVersion":"3"}`. It
      should resolve to **v4** with WhatsApp Business app onboarding on. If it says otherwise, tell me what it says.

**App roles**
- [ ] Anyone who will test before App Review needs a role on the app (admin, developer or tester). In
      development mode nobody else can finish the sign-up.

**Then, in this order:** business verification of the portfolio → App Review for the two permissions
(`Docs/meta-app-review.md` has the two recordings and the answers) → switch the app to Live.
- [x] Business verification of the portfolio: done.
- [x] App Review: `whatsapp_business_messaging` and `whatsapp_business_management` approved.
- [x] The app switched to **Live** (6 December 2026).
- [x] `WHATSAPP_CONNECT_OPEN=all` set in Vercel (production), 6 December 2026 (T-235 also opens it in the code).

### 4. The first real run (after steps 2 and 3)

1. On `https://qolumns.com/app/whatsapp` press **Connect WhatsApp** and go through Meta's window to
   **Finish**. Use a business and number of your own.
2. The page should show **Connected** with the number. If it shows "Finish registering the number", the
   number already has a two-step PIN: enter it.
3. From your own phone send `Hi, I need a quote` to that number. A reply should arrive in a few seconds.
4. Press **Send a test message** to your own phone.
5. Add a payment method in WhatsApp Manager and press **Check again**.
6. **Tell me what happened at each step, and paste any error words exactly.** Four things are only known
   once a real account is tried (they are listed in the changelog under "Not proven"), and I will fix what
   differs.

### 5. For you to decide

- [ ] **Embedded Signup v4 or v5.** You said v4, and that is what this uses. Meta's docs now say v5 is the
  latest (20 October 2026). v4 still works and is what your configuration runs. v5 turns the "use the number I
  already have in the WhatsApp Business app" option on by default. Moving is one line; the code already reads
  v5's messages. Say if you want it.
- [ ] **A number that is also on the WhatsApp Business app.** Supported, and built. On such a number Qolumns
  **only answers a message that asks for a quote, an estimate or a price**, because the owner's other chats
  (suppliers, friends, existing jobs) arrive on the same number. Everything else is left for the owner to
  answer in the app. On a number connected only for Qolumns, every first message is answered, as before. Say if
  you want it different (answer everything, or let each business choose).
- [ ] **Meta asks for a "sync" of the Business app's contacts and chats within 24 hours**, or the business has
  to connect again. Qolumns makes the two requests and keeps nothing. If you would rather not make them at
  all, the choice is to not offer Business app numbers.
- [x] **The payment step's wording** (settled in T-176: it is a note, not a step). Meta's own pages disagree:
  one says a payment method is needed before any message; the pricing page says the first 1,000 replies a month
  per number are free and delivered without one.
- [ ] **Privacy and Terms.** I changed three sentences: Privacy now names Meta as a processor (for a business
  that connects WhatsApp) and gives `hello@qolumns.com` for privacy and deletion requests; Terms gives the same
  address. Both used to say "the email address on our website", and the site shows none. Read them and say
  if you want different words.
- [ ] **"WhatsApp quoting" on the Pricing page** stays "Coming later" until the first real run works. It is
  also listed for Pro and Business only, but nothing in the code holds the WhatsApp page back from Starter.
  Say which you want once it is live.

### Later (seen, not changed)

- "Connect manually" keeps its long walkthrough; on a phone it is a lot of text.
- The temporary Meta app icon is the full wordmark across a square. If Meta shows it small or in a circle, a
  single-letter mark would read better.
- The checkbox "Answer messages on this number" in the manual form is 24 px, in a 44 px row.
- A business cannot see its WhatsApp conversations in the dashboard, only the quotes they produce.
- ~~Quoting does not yet send a WhatsApp message when the business approves an estimate.~~ Built in T-176.
- The two-step PIN Qolumns sets when it registers a number is stored (encrypted) and not shown to the
  business. A business that later moves the number elsewhere may need it.

## T-173 — Bot and spam protection, the open database rules, home page changes

- [x] **Deployed 2026-11-17 10:20 UTC** (commit `cb8f632`, web `dpl_EPeniEce3hVbdTPsdDN8eYxiteET`): migration 43
  first, then the web app. The worker was not touched. The preview is **deleted**.
- [x] **The open database rules are closed on production.** Checked live with the public key only: listing
  quotes, services, form settings and business keys is refused, and so is an insert into each of the four
  tables. No row was left behind.
- [ ] **Nobody is a platform admin yet (0 accounts).** Your message had a placeholder where your sign-in
  address goes, so I did not grant it. Run `bash scripts/set-platform-admin.sh you@example.com` with the
  address you sign in to Qolumns with. Until then `/admin` is closed to everyone, you included. Then
  `bash scripts/set-platform-admin.sh --list` should say 1.
- [x] **Rate limits and the human check are on** (the Upstash and Turnstile settings were in Vercel by
  2026-11-17; T-178 checked the limiter live). See T-178 for how each fails open and its off switch.
- [ ] **Try by hand, with a spare address:** sign up, confirm from the email, log out, and use "Forgot your
  password?". None of that was tried on production (each is a real request), and no real inbox has received
  these emails yet.
- [ ] **Open one of your own quote links** (from an email you were sent). I could not: a link holds a token
  that is never stored. A made-up token is refused plainly, and the server's own access is intact.
- Everything before the deploy used stand-ins on this computer for Upstash, Turnstile and Postmark.

### 1. The three open doors in the production database (closed 2026-11-17 by migration 43)

Found while listing what a stranger can reach. All three were in production until 10:16 UTC on 2026-11-17.

- [x] **Anyone could read every quote.** A database rule ("Public can view quotes by token") never compared a
  token. The site's public key, which is in every page's JavaScript, is enough to list every quote with its
  customer's details and prices. Production holds 4 quotes.
- [x] **A signed-in business could move itself into another business** by changing one value on its own profile.
- [x] **Every sign-up counted as a platform admin** and could open `/admin`. All 3 production accounts had the role; all 3 are now `owner`.
- Also: the public key can list every business's services and form settings, and insert rows into four tables.

**The fix is migration 43, and it needs no web deploy:**

1. Done: `bash scripts/deploy-migration-43.sh`. After: `public_rules 0`, `signed_out_grants 0`,
   `profile_guard 1`, `platform_admins 0`, `owners 3`.
2. **Yours, still to do:** `bash scripts/set-platform-admin.sh you@example.com` with your own sign-in
   address. **Until you run it, nobody can open `/admin`, you included.**
3. Nothing else changes for a business or a customer: every public page already reads through the server.

- [ ] **Decide whether to tell anyone.** 4 quotes were readable. Whether any was read cannot be known from here:
  the database keeps no record of reads. Supabase's own API logs (Dashboard → Logs → API) may show requests to
  `/rest/v1/quotes` from outside the app, for as long as your plan keeps them.

### 2. What a stranger can call today, and what each can cost (A1)

| Door | What it can cost | Before this ticket | After |
|---|---|---|---|
| `POST /api/public/quotes` (form, embed, demo) | An AI run, emails, rows, one of the business's plan quotes | Limit and human check coded but off (no keys); honeypot on | Limits per address and per business by minute, hour and day; human check; honeypot |
| `POST /api/public/widget/chat` | One AI call per turn | Limit coded, off | Limit, plus an hourly one |
| `POST /api/public/uploads/init` | Storage, rows | Limit coded, off. Size and type checked only as declared | Limit; storage refuses a file that is not the declared size and type |
| `POST`, `PATCH /api/public/leads` | Rows | Limit and human check coded, off | Same, on with the keys |
| Quote page: accept, decline, question, answers | Emails to the business, rows, a re-price | Link token only, no limit | Limits per address, per quote and per business |
| `GET` a quote, its PDF, a photo | Storage reads | Link token only | Unchanged (see "Still open") |
| `POST /api/public/approval/:token` | An email to the customer | Limit coded, off; 10 presses per link in the database | Same, on with the keys |
| `GET /api/public/widget/config`, `POST …/widget/analytics` | Reads; rows | None | Limits |
| `POST /api/marketing/event` | The Meta relay | Limit coded, off | Same, on with the keys |
| Sign-up, log-in | Accounts, emails | Straight to Supabase from the browser; Supabase's own limits (2 emails an hour) | Through our server: limits per address and per email, human check on sign-up, emails by Postmark |
| Password reset | Emails | **Did not exist** | Built, with the same limits |
| WhatsApp, SMS and Stripe webhooks; the daily cron | Nothing | Signed, or a secret | Unchanged |
| The database itself, with the public key | Everything in section 1 | Open rules | Closed by migration 43 |

### 3. What you must set up (A6)

Everything works without these: protection is then **off**, and the server log says so once
(`[RateLimit] PROTECTION OFF`, `[Turnstile] PROTECTION OFF`).

**Accounts to create**

- [ ] **Upstash**: one Redis database (the free plan is enough to start; pick a region near Vercel's).
- [ ] **Cloudflare Turnstile**: one widget, in your existing Cloudflare account. Hostnames: `qolumns.com` and
  `estimator-web-phi.vercel.app`. Mode: **Managed**. The form runs inside its own frame on our address, so a
  business's own website does not need to be listed.

**Settings (names only)**

| Name | Where | What it is | Secret? |
|---|---|---|---|
| `UPSTASH_REDIS_REST_URL` | Vercel, production | The database's REST address | No |
| `UPSTASH_REDIS_REST_TOKEN` | Vercel, production | Its REST token | **Yes** |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Vercel, production | The widget's site key | No |
| `TURNSTILE_SECRET_KEY` | Vercel, production | The widget's secret key | **Yes** |
| ~~`UPSTASH_REDIS_URL`, `UPSTASH_REDIS_TOKEN`~~ | Worker | **Not to be set** (T-178, AD-060): the worker's limiter stays off, by design | — |

- Add each with `printf '%s' 'VALUE' | npx vercel env add NAME --environment production --sensitive --yes`
  (`--no-sensitive` for the two that are not secret). They take effect at the next production deploy.
- **Set both Turnstile keys in the same deploy.** With only one, the check stays off (and says so).
- `POSTMARK_API_TOKEN` and `POSTMARK_FROM_EMAIL` are already set; the account emails use them.
- No new setting holds a limit. Limits are in `apps/web/src/lib/rate-limit-config.ts`.

**Supabase settings (A5)**

None has to change for the emails to go through Postmark: the server now makes each link itself and Supabase
sends nothing. Three to check or change (Dashboard → Authentication):

- [ ] **"Confirm email"**: keep **on**.
- [ ] **"Email OTP expiration"**: keep at **3600** seconds. The emails say "for one hour".
- [ ] **"Minimum password length"**: set to **8** (it is 6; our own routes already ask for 8).
- [ ] **"Allow new users to sign up"**: switch it **off**, but only **after** the new web app is live (step 2
  of section 4). The old sign-up page calls Supabase directly and would stop working. With it off, a stranger
  cannot make an account by calling Supabase directly; our own sign-up still works, because the server makes the
  account. Tried on the local auth server, not on the hosted one: after switching it off, sign up once with a
  spare address. If that fails, switch it back on and tell me.
- The email templates and the "SMTP settings" page are no longer used by the product. Leave them.

### 4. To put it live (steps 1 and 2 done; 3 and 4 are yours)

1. Done 2026-11-17: `bash scripts/deploy-migration-43.sh`. **Not done:** `bash scripts/set-platform-admin.sh
   <your address>` (yours; see the top of this section).
2. Done 2026-11-17: committed, `npx vercel deploy --prod`. The worker was not touched. Protection is still
   off at this point, and everything works as before plus the new sign-in routes and the home page.
3. Create the two accounts and add the settings (section 3), then deploy the web app once more.
   Switch off "Allow new users to sign up" in Supabase now.
4. Check live: send yourself a request from the form, sign up with a spare address and confirm from the
   email, and use "Forgot your password?".

### 5. For you to decide

- [ ] **The first home example.** You asked for "what the AI understood: the service, the size of the job, key
  details". The product does not work the service or the size out from a message: your customer picks the
  service and answers the size question. What it does is read their message against those. So the example
  reads: the service "fits what they wrote"; the size "They answered one room, so it asks which is right"; a
  detail "They asked for it, so your line for it is added, at your price". All three were seen working on a
  live request. If you want it to say the AI works the service and size out, the product has to do that
  first: a ticket of its own.
- [ ] **The limits.** They are my starting figures: 5 requests a minute, 15 an hour and 40 a day from one
  address; 20 a minute, 60 an hour and 200 a day for one business. A business that expects more than 200
  requests a day needs the daily figure raised. One file, one line each.
- [ ] **Log-in is held after 5 wrong passwords a minute for one email.** That also lets someone who knows a
  customer's email address hold up their log-in for a minute at a time. The usual trade; say if you want it
  looser.
- [ ] **The dashboard's own uploads** (signed-in) still accept a file that differs from what was declared.
  Not a stranger's door, so I left it. One line to make it the same.

### Still open after this ticket

- A stranger can still call Supabase's own sign-up, log-in and reset addresses directly, past our routes.
  Sign-up: closed by the Supabase switch in section 3. Log-in and reset: Supabase's own limits apply there
  (its built-in sender allows 2 emails an hour), and the product no longer depends on that sender.
- The quote, its PDF and its photos are read with the link token and have no rate limit.
- Someone who signs up with an address they do not own cannot confirm it. If the real owner later signs up
  with the same address, the first password given stays until they use "Forgot your password?".

### Later (seen, not changed)

- On the range example on Home, the "Confirm details" button is a pale butter colour.
- The request form's error screen shows a warning emoji above the message.
- The log-in page does not show a note when it is reached from the old sign-in callback's error
  (`/login?error=auth_callback_error`).
- "Check your email" after sign-up has no "send it again" button; signing up again with the same address
  sends a new link.

## T-176 — WhatsApp review-ready: a message template, plainer wording, the personal number warning

- [x] **Deployed 2026-11-17 13:55 UTC** (commit `9ab85dc`, web `dpl_BiRuPZYDN4Csjcr7SPbbeAhfACS9`): web only, no
  migration, the worker not touched. Checked live, read-only: Home and the login page load; the WhatsApp page
  signed out goes to the login page; the webhook refuses a wrong verify token (403) and a call with no valid
  signature (401). No WhatsApp message was sent and no template was created. Both previews are **deleted**.
- **Nothing signed in was tried on production.** The first real use of the new page is yours.
- Checked against a stand-in for Meta on this computer. **Nothing was sent to Meta and no WhatsApp message was
  sent to anyone.**
- Checks: `verify-t176` 96/96, `verify-t175` 110/110, the full regression (25 scripts, t146 to t176) and
  `verify-t173` all pass; lint, typecheck, unit tests (web 876, worker 534, mobile 11) and both builds pass.
- Screenshots of the page from the last local run: `scripts/hardcore-test/results/`, the newest `…-t176-…`
  folder (the question, the stop for a personal number, the template in review, the connected page; phone and
  desktop).

### 1. Your test message (17 November): what production recorded

- **Meta's response to the send call was "accepted":** HTTP 200 with a message id, at 12:02:35 UTC, and again
  for your second try at 12:42:36 UTC. Meta refused nothing. Our log has no refusal line for either.
- **Meta never reported what became of them.** A delivery report (delivered, or failed with a reason) comes
  as a call to our webhook. **Between 11:18 and 12:43 UTC Meta did not call the webhook once**, and both
  messages are still stored as "sent", never "delivered" or "failed".
- Vercel's free plan keeps logs for one hour only, so anything earlier is gone.
- **Two reasons Meta would not deliver, both in its docs.** I cannot tell which applied, because the report
  never arrived:
  1. **The number is one of Meta's own 555 numbers, and its display name is still in review.** Meta: 555
     numbers "must have their display names approved before they can be used to send messages" (its error
     131037). This alone stops every message until the name is approved.
  2. **Your phone had not written to the number in the last 24 hours.** WhatsApp only delivers a free-form
     message inside that window (its error 131047). Meta accepts the call anyway and drops the message.

- [x] **The webhook is set (your answer, 17 November).** It was verified at
  `https://qolumns.com/api/whatsapp/webhook` and subscribed to `messages` and `account_update` that morning.
  **Meta does not deliver real messages to an app that is not published**, which is why it never called.
  So the missing delivery reports are Meta's rule for an unpublished app, not a fault in the set-up.
- [x] **You had not messaged the number from your phone.** So the 24-hour rule applied to both test messages
  as well as the 555 number's name review.
- **What follows until the app is published:** Qolumns does not hear a customer's message on the connected
  number, so it does not reply in the chat, and the page cannot show "Delivered". A test message can still
  arrive: Meta opens the 24 hours when your phone writes to the number, whether or not it tells us.

### 2. What was built

- **Message templates** on the WhatsApp page. One fixed template, "estimate ready":
  *"Your estimate from [your business] is ready. Open it here: [link]"*, then *"Thank you for asking [your
  business] for a price."* (Meta refuses a template that ends with the link, so it has a closing line.)
  - **Create the template** sends it to Meta. The page then shows **In review with Meta**, **Approved**,
    **Rejected by Meta** (with Meta's reason), **Paused** or **Switched off**. **Refresh** asks Meta again.
  - Nothing about it is stored: Meta is asked each time. No database change.
- **It is used.** When you approve an estimate that was asked for on WhatsApp, the customer is told on
  WhatsApp too:
  - they wrote in the last 24 hours: an ordinary message with the link;
  - longer ago: the approved template with the link;
  - longer ago and no approved template: nothing on WhatsApp (they still get the email).
  - It is tried once, for at most 8 seconds, after the estimate is already sent. It cannot fail an approval.
- **Payment is a note, not a step.** The page says "Nothing left to do", then "You don't need a card to
  start", with when a card is needed.
- **Display name in review** is said plainly, with "up to five working days" and "Nothing is broken". For one
  of Meta's 555 numbers it also says the number cannot send until the name is approved.
- **"Which app is this number on today?"** is asked before Meta's window: the WhatsApp Business app, ordinary
  WhatsApp, or a new number. "Connect WhatsApp" is locked until it is answered. **Ordinary WhatsApp stops**:
  the page says what connecting would do and gives the six steps to move the number to the free WhatsApp
  Business app first. The same warning is in the help text under the button and in "Connect manually".
- **The test message tells the truth.** If that phone has not written in the last 24 hours, the page says the
  message will probably not arrive and why, instead of "Sent". It then shows "Delivered" or "Meta did not
  deliver the message" when Meta reports it (needs the webhook).
- `Docs/meta-app-review.md` is rewritten: both recordings step by step with the Bluum test business, and the
  form answers.

### 3. Asking for less access (item 4): nothing to change

- [x] **Checked by you, 17 November:** the Embedded Signup configuration already requests only
  `whatsapp_business_management` and `whatsapp_business_messaging`. **"Log events" is Meta's own wording** on
  its screen for those, not a third permission. The configuration stays as it is.
- My earlier reading was wrong: I matched the sentence to the permission `whatsapp_business_manage_events`
  by its description in Meta's docs ("allows an app to log events"). Meta's docs do not print that screen's
  sentence, so the match was a guess, and I said so at the time. Qolumns does not request that permission.

### 4. Now that it is live

1. ~~Do not press "Create the template" for Bluum until you record the second video.~~ Bluum's template is
   on Meta now, and T-177 removes the button.
2. Open `https://qolumns.com/app/whatsapp` as Bluum and look at the page: the note that Meta is reviewing the
   name, "Nothing left to do", the payment note, and "Message templates" with its wording. Tell me anything
   that reads wrong.
3. Recording 2 (the template) can be made now. Recording 1 waits for Meta to approve the display name.

### 5. Decisions

- [x] **"Replies" stays (your answer, 17 November).** The question was "1,000 conversations" or "1,000 replies". You asked for "the first 1,000 customer conversations a
  month work without a card". Meta's pricing page today counts **messages, not conversations**: "1,000 free
  service messages per month" per number, and one WhatsApp quote takes about ten replies. So the page says
  **"your first 1,000 replies to customers each month"**, which is true on either reading. It is one sentence
  (`PAYMENT_NOTE` in `lib/whatsapp-copy.ts`) if you want Meta's window's word instead.
- [ ] **"Up to five working days"** is on the page as you asked. Meta's docs give no figure for a display name
  review.
- [ ] **Meta charges the business for each template message** (and needs a card for it). The approved-template
  note says so. Creating the template is the business's choice to use it; there is no separate switch.
- [x] **A customer who asked on WhatsApp also gets a WhatsApp message when you approve, inside the 24 hours
  too (your answer, 17 November: keep it).** Before, only the email.
- [ ] **The business's name is written into the template.** If a business changes its name later, the template
  keeps the old one until it is deleted in WhatsApp Manager and created again.

### Not proven

- Nothing here has run against the real Meta: creating a template, Meta's review statuses, sending a template,
  the display name status, delivery reports.
- Whether Meta files the template under "utility". It decides by itself and may choose "marketing"; the page
  shows what it chose.
- Whether Meta accepts a full link as the template's variable. Its docs neither allow nor forbid it; its own
  example does it.

### Later (seen, not changed)

- The WhatsApp page cannot show Meta's reason for an undelivered message (its code is logged; a column would be
  needed to show it).
- After approving, the dashboard does not say "also sent on WhatsApp" (the answer from the server carries it).
- A rejected template cannot be changed or deleted from Qolumns; that is done in WhatsApp Manager.
- When "Ordinary WhatsApp" is chosen, the warning shows twice on the page: in the stop box and in the help
  text under the button.
- On a phone, "Connect manually · with your own Meta app" wraps onto three lines.
- The Meta SDK is started with `autoLogAppEvents: true`, as in Meta's sample. It concerns our own page, not
  what a business grants.

## T-177 — WhatsApp assistant v2, connect polish, legal pages

- [x] **Deployed 2026-11-17 16:59 UTC** (commits `b45c6df` and `04acb95`, web `dpl_FVnAbJoWjyiRkAyuM2xN5FaxfHaV`):
  web only, no migration, the worker not touched. Checked live, read-only: Privacy and Terms show Billiom
  Limited and the company number; the webhook refuses a wrong verify token (403) and a call with no valid
  signature (401). **No WhatsApp message was sent, no template was created, and no request was submitted.**
- **Nothing signed in was tried on production.** What to try is in section 6.
- Checks: unit tests web 929, worker 534, mobile 11; lint and typecheck pass; `verify-t177` 99/99,
  `verify-t176` 82/82, `verify-t175` 110/110; the full regression (26 scripts, t146 to t177) and `verify-t173`
  pass; web and worker build.

### 1. The three things settled before the deploy

- [x] **Bluum is on Pro, by hand, as a free test account** (17 November). One row was added in production:
  business `tnt_4cbe2121dc1e4139b4ed84e1` ("Bluum"), plan `plan_us_pro`, status `active`, with no Stripe
  customer and no Stripe subscription. Before, Bluum had no subscription row.
  - It is never billed: Stripe does not know it exists.
  - It is not revenue. The product has no revenue report yet; when the Stripe launch ticket builds one, it
    must count Stripe subscriptions only, which leaves this row out.
  - `bash scripts/set-test-plan.sh --list` shows every free test account (today: Bluum only).
    `bash scripts/set-test-plan.sh tnt_4cbe2121dc1e4139b4ed84e1 --remove` puts Bluum back on the free allowance.
  - On Bluum's Billing page, "Manage Billing" will say there is no billing account. That is expected.
- [x] **The company number** is in Vercel as `NEXT_PUBLIC_COMPANY_NUMBER` (your choice: keep the setting). Both
  pages show it.
- [ ] **Is Bluum's template on Meta named `estimate_ready`?** I could not check this myself: asking Meta needs
  Bluum's stored token, which only production can read, and your browser was not signed in to Qolumns. Nothing
  was created. **You can see it in one look:** open Bluum's WhatsApp page and find "Message templates".
  - It shows **Approved** or **In review with Meta**: Meta has `estimate_ready`. Nothing more to do.
  - It shows **Not set up yet**: Bluum's template has another name. Tell me before Bluum reconnects, because a
    reconnect would then create `estimate_ready` beside it.

### 2. In the Meta dashboard (one change)

- [ ] **Subscribe the webhook field `smb_message_echoes`** (yours; you said you will do it) (WhatsApp →
  Configuration → Webhook fields), next to `messages` and `account_update`. It is what tells us the owner has replied from the WhatsApp Business
  app, so the assistant can stay out of that chat for 24 hours.
  - It only exists for a number that is also on the WhatsApp Business app. Bluum's number is Meta's 555
    number, which has no app, so nothing changes for Bluum.
  - Meta's message carries the owner's own words. Qolumns reads only who it was sent to and when; the words
    are not stored and not logged.
  - Without the field, everything else works: the assistant just cannot tell when the owner has stepped in.
  - Still leave `history` and `smb_app_state_sync` unsubscribed.
- Nothing else changes in Meta. Embedded Signup v5 uses the same configuration id and app id.

### 3. What changed, item by item

1. **Silent assistant.** On every connected number the assistant now says nothing unless a customer asks for
   a price for something the business offers.
   - Each new message is put to the AI with the business's own services, what each includes and excludes,
     and its service area. No list of words or trades is in the code.
   - Not a price request, or any doubt: no reply, and the message's text is not kept (only that it arrived,
     from whom and when).
   - A price request: short plain replies, no numbered menu, no "reply 1 for…", no confirmation step. It
     asks only for what is missing, then sends the link. Often that is one reply.
   - **What it asks for:** what the job is (only if the message did not say); a name (only if WhatsApp gave
     none); an email (only if the business requires both email and phone); the ZIP or postcode (only if the
     business limits where it works); photos (only if the service requires them).
   - After the link it is quiet again until a new price request.
   - **Owner takes over:** built. Needs the Meta step above.
2. **Template: automatic.** The button is gone. Connecting looks for the template on Meta: used if it is
   there, created if not. The page shows the status only (Approved, In review, Rejected with Meta's reason),
   read from Meta each time the page opens. Opening the page never creates anything.
3. **Test message note.** "Will probably not arrive" is gone. One line sits before the button, in your words.
4. **Personal number warning.** One line, in your words, in the text that introduces Meta's window. The
   three-answer question from T-176 is removed.
5. **Subscription lapse.** No active subscription: no replies, no template, no approval notice, no test
   message, no new connection. The connection is kept. The page shows your line.
6. **Embedded Signup v5.** Done. A number already on the WhatsApp Business app can connect and keeps working
   in the app (v5 has that on by default). Existing connections are untouched.
7. **Pro and above.** Which plans have WhatsApp comes from the plan definitions (today: Pro and Business).
   Other plans see one upgrade line with a link to the plans and no connect button. An existing connection
   on such a plan goes silent and is kept.
8. **Small photo copies.** A photo sent on WhatsApp is stored privately as before, and now gets a small copy
   beside it for the dashboard and the quote page. The upload limits of the request form apply (photos up to
   10 MB, PDFs up to 25 MB; other types are not kept).
9. **Privacy and Terms.** Both say who runs Qolumns. Terms have the governing law line and a WhatsApp
   section. Both dated 17 November 2026.

### 4. Decisions I took (say if you want any changed)

- [x] **Past due does not pause WhatsApp (your decision, 17 November).** WhatsApp has the same grace as the
  quote limit: a payment that failed and is being retried keeps the assistant on; a cancelled subscription
  pauses it. One rule is read by both.
- [ ] **No email is asked for on WhatsApp**, unless the business set "email and phone both required". The
  customer's WhatsApp number is already a way to reach them. The cost: a customer whose estimate is approved
  more than 24 hours later hears about it only if the template is approved (no email to fall back on).
- [ ] **No confirmation step.** The request is made as soon as the last answer is in.
- [ ] **A reply it cannot use is asked for once more, then it goes quiet** and drops the request, rather than
  keep asking in someone's chat.
- [ ] **One sentence added to the Privacy page** that you did not ask for: a WhatsApp message is read by an AI
  model to see whether it asks for a price, and one that does not is not answered and its text is not kept.
  It is true of the new assistant, so I thought it should be said.
- [ ] **One small library added** (`jpeg-js`, no dependencies of its own). The small copies of form photos
  are made in the customer's browser; a WhatsApp photo never passes through one, so the server has to make
  the copy, and that needs something that can read a JPEG.

### 6. What to try on production (all yours; I tried nothing signed in)

1. Open `https://qolumns.com/app/whatsapp` as Bluum. It should show **Connected** with no upgrade or paused
   line, and "Message templates" with a status (see section 1 for what the status tells you).
2. Once Meta approves the display name: send "Hi" from your phone to the number, then press **Send a test
   message**. The page should say "Sent." and the message should arrive.
3. `https://qolumns.com/privacy` and `/terms`: read the company line and the new WhatsApp section in Terms.
4. After you subscribe `smb_message_echoes`, nothing visible changes for Bluum (its number has no app).

### 5. The live AI check is separate and optional

- `scripts/hardcore-test/verify-t177-live.mts` puts real-sounding messages to the real model and reports
  what it did. It is not part of the regression set and never fails a ticket: a live model's answers vary a
  little between runs.
- The required checks use a stand-in for the model, so they are the same every run.
- One run of the optional live script after the last change, no further tuning: 12 of 12 messages that are not
  a price request stayed silent, and 4 of 4 price requests were answered for the right service.

### Later (seen, not changed)

- The live model sometimes treats a bare "can I get a quote for a new garage door?" as already describing the
  job, and sends the link without first asking what needs doing. The estimate page then asks for what is
  missing. Seen in two of five runs before the wording was tightened once; not chased further.
- Each message on a quiet chat costs one small AI call. A busy number that is also on the WhatsApp Business
  app will make many.
- Several photos sent at once arrive as separate calls; two arriving in the same instant can overwrite each
  other in the chat's list of photos (as before this ticket).
- A connection made before this ticket that has no template shows "Not set up yet" and asks for a reconnect;
  nothing creates one from the page, by design.
- With a lapsed subscription the page still shows "Try it"; pressing the button answers with the paused line.
- One older unit test reads the whole repository and runs close to its 5-second limit; it timed out once
  when everything ran at the same time, and passes on its own.
- On a phone, "Connect manually · with your own Meta app" still wraps onto three lines.
- `Docs/design/ai-capabilities.md` (the list of what the AI does) has no row yet for "decides whether a
  WhatsApp message is a price request". Nothing on the site claims it, so nothing is wrong; it should be
  added before the site says anything about the WhatsApp assistant.

## T-178 — No quote is ever lost

**Deployed 2026-11-17 21:02 UTC:** commit `4a08ec9`, worker version `d0450982-775a-4a98-b797-360de78ce7b8`, web
`dpl_8Nd9X47kLCDeeRU3ppc7ktsh1kKy`. No migration. Live checks (read-only): `/`, `/login` and the demo quote
link 200; the webhook refuses a wrong token (403) and unsigned or wrongly signed calls (401); 65 views of the
demo quote link in a minute gave 60 pages and then 429 from the 61st.

**Follow-up deployed 2026-11-17 22:37 UTC:** commit `c8bd969`, web only, `dpl_CxEb1478nDPagcBT13xmZGVLUpLA`.
The full regression set passed first (t146 to t177, t173 104/104, t178 52/52). It found one fault of mine: the
quote link page kept showing a changed or switched-off link's old page (in production from 21:02 to 22:37 UTC);
fixed in this deploy.

### 1. What you must do

- **The worker's rate limiter stays off, by design (your decision, 2026-11-17).** The worker has no Upstash
  values and none are to be added. Its code stays in place and fails open, so nothing breaks if they ever are.
  Nothing for you to do. (Recorded in Docs/CHANGELOG.md, AD-060.)
- **Two switches you now have** (Vercel → estimator-web → Settings → Environment Variables, then redeploy; a
  changed setting only takes effect on the next deployment):
  - `RATE_LIMITS_OFF=true` turns every website rate limit off, without removing the Upstash values.
  - `TURNSTILE_OFF=true` turns the human check off, without removing its keys.
  Remove the setting (or set it to `false`) and redeploy to turn it back on.
- [ ] **One quote is marked failed in production: `qte_b2696651e64b956566642c9a` (Bluum, 20:07 UTC).** I did
  not retry it, because a retry emails the customer. Retry it, or contact the customer yourself:
  ```
  bash scripts/retry-failed-quote.sh --list            # failed quotes, and any stuck for 15 minutes or more
  bash scripts/retry-failed-quote.sh qte_…              # price one again
  ```
  A retry emails the customer their estimate (or the business a review request) as a first run would. For a
  request from hours ago, consider contacting the customer yourself instead.

### 2. What a failed quote does now

- The business gets one email: who asked, for which service, how to reach them, and a link to the request.
- The business's quote page shows "What the customer sent": their words, each answer under the business's own
  question, where the job is, and the photos.
- The customer's page says "{business} has your request" and that the business will be in touch.
- After 60 seconds of "Preparing your estimate" the customer reads "This is taking longer than usual. We’ll
  email you as soon as it’s ready." (A customer who gave no email is told to keep the page.)
- Why it failed is stored on the quote for us. It is not in the email and not on any page.

### 3. What changed at submit

- A request with any answer or photo is never refused or redirected, whatever the note says.
- A request that is only a description, and reads like another of the business's services, is still made on
  the service the customer chose. It is priced and held: the business sees "Check the service" with both names
  and the reason, and the customer sees no price until the business decides.
- "Switch to X and Submit" is gone.

### 4. Settled in this ticket

- [x] The website's limiter is on (Upstash is configured in Vercel). It counted correctly but answered a
  blocked page view with status 200; it now answers 429.
- [x] **The website's limiter and the human check, against your four rules** (both now meet all four):
  - Fail open on an error or a timeout: yes, both. Before, the human check refused any request that came with no
    token, which is what a browser sends when Cloudflare's script is blocked or never loads.
  - Wait 500 ms at most: yes, both. Before: 1.5 seconds (limiter), 5 seconds (human check).
  - Log when failing: yes, both (`FAILING OPEN` in the Vercel logs).
  - One switch: yes, both (above). Before: neither.
- [x] **The human check blocks only when Cloudflare clearly says the token is bad** (not real, used or
  expired). No token, Cloudflare unreachable or slow, or a script that never loads: the request goes ahead. In
  the browser the form waits 4 seconds for the script and 8 for a token, never longer unless the person is
  answering a challenge.
  **The cost:** a bot that sends no token is not stopped by the human check any more; the rate limits and the
  hidden field stop it.
- [x] Workers Logs are on for production (7 days). A deploy from a `wrangler.toml` without the
  `[observability]` block would switch them off again.
- [x] A request the web app could not hand to the worker used to stay "queued" for ever. It is now marked
  failed and the business is emailed.

### Later (seen, not changed)

- The business cannot retry a failed quote itself; only the script (or a platform admin) can. A "Try pricing
  again" button on the failed request would be a small ticket.
- A stuck quote (queued or generating for a long time, with nothing working on it) tells nobody. The script's
  `--list` shows them. A daily sweep that marks them failed, which emails the business, would close this.
- When a request is refused for a missing required answer (400), the form's error screen offers only "Start
  Over", which clears what was typed. The form itself prevents this before submit, so it is rare.
- The "Check the service" notice uses the amber notice colour, which you have said reads as butter. It is the
  same style as the "Customer question" box on that page; both should move together.
- A request held with a suggestion that the AI also wants to ask the customer a question about shows the
  suggestion only after the customer answers.
- The form's own finish screen at 60 seconds was not opened in a browser; it uses the same line as the
  customer's page, which was.
- The worker's wording, add-on and validation AI calls still have no time limit of their own (see
  "Reliability", T-157). A stalled call is the likeliest cause of a slow quote.
- `scripts/hardcore-test/verify-t173.mts` had a check expecting the old refusal; it now expects the request to
  be accepted. That script was not run in this ticket.
- wrangler is at 3.114 and prints an "update to 4" notice on every command.

## T-179 — One request, several services

**Deployed 2026-11-18 08:10 UTC.** Commits `24c2d67` and `6f1afc6`, worker version `7335f6e5`, web deployment
`dpl_4qZ8P2PR8chMivBXC4X499ktGmp5`. No migration.

### 1. What to check by hand (with a test business that has two or three services)

- [ ] **Open one existing estimate** from a customer's link (any earlier quote). The page that serves it
  changed, and a real link is the one thing I cannot open: its token is never stored.

- [ ] **A real note, a real model.** Send a request on the quote link for one service and write, in "Anything
  else about the job?", that you also want another of the business's services. Open the estimate. You should
  see a card "You also asked for: “your words”" with that service's name, and either its price with
  "Add to my quote" or "Answer N questions to add it". Everything in my checks used a stand-in for the model
  that reads the note, so **the live model's reading of a real note is the one thing not proven**. If the card
  does not appear for a clear request, or appears for something you did not ask for, tell me the words you used.
- [ ] **Add it, look at the total, remove it.** The total at the top should be the two services plus tax once.
- [ ] **Your email.** You should get one "Request updated" email, not a second "new quote" email. No email
  leaves this machine, so I have read its wording but never received it.
- [ ] **The review rule.** With one service set to send automatically and the other to be reviewed, adding the
  reviewed one should put the quote back to "Needs your approval".
- [ ] **Hold until approved (softened as you asked, 2026-11-18).** Set a second service to hold until approved,
  ask for it in a note, and add it on the estimate. The main price and the total should stay exactly as they
  were; the added part should read "<your business> will confirm this part" with no price; there should be no
  accept button until you approve. Approve it: the part's price and the combined total appear. Or remove it:
  the quote is back exactly as it was.
- [ ] **The PDF.** Download one for a combined quote. The PDF service is not called on this machine; I read the
  page it prints, not a file.
- [ ] **The on-site app**, if you use it: open a combined quote. It should show the combined total, both
  service names, and the added service's lines under the takeoff. Not opened on a device here.
- [ ] **The quote editor:** "Add another service to this quote", then Save.

### 2. Decisions I made that you may want to change

- The customer can add or remove a service only while they can see a price and have not accepted or declined.
- An added service is asked only what its price needs: its required or price-critical questions, and any
  quantity it would have measured from photos. Its optional questions are not asked.
- Tax is worked out once on the combined amount, leaving out any service you have marked as not taxed.
- A combined quote counts in Overall accuracy only (not By service, and not By grade either).
- The business gets a "Request updated" email on a removal as well as on an addition.
- A business with only one service is not told about things it does not offer (see Later).

### 3. Found on the way

- The plan's usage counter loses counts when requests arrive at the same moment. Moved to **T-180 (Stripe)**,
  at your instruction; see "T-180 — Stripe" below.

### Later (seen, not changed)

- A business with one service gets no "not one of your services" notice: the note is only read for other
  services when there is more than one.
- The live model can mark a short phrase as "not one of your services" when the customer picked the wrong
  service to begin with (seen once: "the trim too" on a wallpaper request that was really about painting).
  It never gets a price. Not tuned.
- "Measure the added service from the same photos" (the ticket's own Later).
- The scope text, assumptions and "not included" list describe the main service only; an added section has
  lines and a subtotal but no wording of its own.
- Re-running pricing on a quote that carries added services (the retry script, a platform admin's retry)
  prices the main service again and drops the added sections. Rare; the customer or the business adds them back.
- The old rough-estimate code (`calculateCrossServicePricing`) is unused and still in the worker.
- On the customer's page the added section's "Remove" is a text link; the card uses the pale blue-grey panel
  the old "Other services you mentioned" box used.
- The dashboard list and Home still name a combined quote by its main service only.
- The on-site app cannot add or remove a section and does not show the "also asked for" list.


## T-180 — Stripe live billing

**Deployed 2026-11-18** (migration 44 by you; worker `1ef39c4d`; web `dpl_41s7h4F7zAULMLwM9RXR6JJDBKkD`, serving
`qolumns.com`). Read-only live checks passed: the pages load, an unknown link is 404, both webhooks refuse
unsigned and wrongly signed calls, the billing routes are closed when signed out, and the new wording is live.
**Nothing signed in or paid was tried on production: see "Now that it is live" below.**

**Built 2026-11-18.** Tested in the Stripe sandbox "Qolumns sandbox" with
Stripe's test cards only. No real charge was made, no email left this machine, no WhatsApp message was sent,
and production was not touched or read. Results are under "5. What was checked".

### Now that it is live (yours; I tried nothing signed in and bought nothing)

- [ ] **One real purchase** (step 6 below): buy Starter with your own card, land back on Billing showing the
  plan, open "Manage billing", cancel, refund it in Stripe. This is the first time the live webhook secret,
  the live prices and the live portal settings are really used.
- [ ] **In Stripe, Developers, Webhooks, the `qolumns.com/api/webhooks/stripe` endpoint:** after that purchase
  its deliveries should all say 200. A 400 there means the `STRIPE_WEBHOOK_SECRET` in Vercel is not that
  endpoint's secret (the plan still shows, because the Billing page confirms the purchase itself, but renewals
  and cancellations would not reach us).
- [ ] **Bluum's Billing page:** it should say "Test account", with nothing to buy or manage.
- [ ] **The T-179 case by hand:** see the section below.

### 1. What you run to go live, in this order (done 18 November, except step 6)

- [ ] **1. Look at five settings in the LIVE Stripe account ("Qolumns").** I could not see the live account.
  - Settings, Managed Payments: on.
  - Settings, Business, Public details: the **support email** is one you read. Stripe writes there when a
    customer asks it for help with a payment, and may refund without you if nobody answers in 48 hours.
  - Settings, Billing, Subscriptions and emails, "Manage failed payments": Smart Retries on. "If all retries
    fail": either "cancel the subscription" or "mark as unpaid" works with our code (both end the plan). The
    sandbox is set to cancel, after four tries over about two weeks.
  - The same page, "Send emails when card payments fail": your choice. If it is on, a business gets Stripe's
    email as well as ours (see "Decisions", 5).
  - Settings, Checkout and Payment Links: add your Terms and Privacy links (`https://qolumns.com/terms`,
    `/privacy`). Managed Payments shows them under its own.
- [x] **2. The database first:** `bash scripts/deploy-migration-44.sh`. It only adds things; the site that is
  live today keeps working with it. It prints Before and After and what to expect.
- [x] **3. Create the live products, prices, portal settings and webhook:**
  `cd apps/web && npx tsx scripts/stripe-setup-plans.mts --live`
  - It asks for the live secret key (what you type is not shown), prints the account's name, and asks you to
    type that name before it creates anything. It charges nobody.
  - To see first what it would do: add `--dry-run`.
  - It ends by printing six lines that start `STRIPE_PRICE_`. They are not secret.
- [x] **4. Vercel, Production, Environment Variables:**
  - add the six `STRIPE_PRICE_…` lines from step 3;
  - set `STRIPE_WEBHOOK_SECRET` to the new endpoint's signing secret (Stripe dashboard, Developers, Webhooks,
    the `qolumns.com/api/webhooks/stripe` endpoint, "Signing secret"). The script does not print it;
  - check `STRIPE_SECRET_KEY` is the live key of the new "Qolumns" account, not the retired one.
- [x] **5. Tell me to deploy** (the worker, then the web app). Done 18 November.
- [ ] **6. After the deploy, one real purchase, if you want one:** buy Starter with your own card, see the plan
  on Billing, open "Manage billing", cancel, and refund it in the Stripe dashboard. Then in the dashboard,
  Developers, Webhooks: the endpoint's deliveries should all say 200.
- [ ] **7. For the suspend switch:** `bash scripts/set-platform-admin.sh you@example.com` (if you have not),
  then `/admin/tenants`.

### 2. The setting names (Vercel, Production)

| Name | Value |
|---|---|
| `STRIPE_PRICE_US_STARTER_MONTHLY_USD` | printed by step 3 |
| `STRIPE_PRICE_US_STARTER_ANNUAL_USD` | printed by step 3 |
| `STRIPE_PRICE_US_PRO_MONTHLY_USD` | printed by step 3 |
| `STRIPE_PRICE_US_PRO_ANNUAL_USD` | printed by step 3 |
| `STRIPE_PRICE_US_BUSINESS_MONTHLY_USD` | printed by step 3 |
| `STRIPE_PRICE_US_BUSINESS_ANNUAL_USD` | printed by step 3 |
| `STRIPE_WEBHOOK_SECRET` | the endpoint's signing secret, from the Stripe dashboard |
| `STRIPE_SECRET_KEY` | already there: check it is the new account's live key |

`NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` is not read by any code; it can stay or go.

### 3. What Managed Payments changed (nothing was blocked)

Read from Stripe's Managed Payments docs on 2026-11-18 and then tried in the sandbox. Nothing our code does
is unsupported, so nothing was built around it.

- **Stripe is the seller.** Checkout, the receipt and Stripe's emails say "Sold through Onelink" (Stripe's name
  for it on those pages), not Qolumns.
- **The card statement reads `LINK.COM* QOLUMNS.COM`,** not `QOLUMNS.COM` alone. Stripe adds the prefix; it
  cannot be removed.
- **Tax is added on top.** $49 became $53.35 for a New York address in the sandbox. Our pages show prices
  before tax and say "plus tax" beside each one (the Pricing page, Home, Billing); the Terms say it too. To make $49 the price including tax, change "Include tax in
  prices" in Stripe's Tax settings before step 3 (a price's tax setting cannot be changed afterwards).
- **"Charge in USD" is not fully in our hands.** Prices are in USD and you are paid in USD. But Managed
  Payments always shows a customer outside the US their own currency at checkout (Stripe converts). It cannot
  be switched off.
- **A plan can only be bought through Checkout.** No code creates a subscription, an invoice or an extra charge
  any other way, and none may. So there is no per-quote overage: over the limit, a request is held.
- **Customers can also manage their plan on Stripe's own site** (cancel, change card), not only from our
  "Manage billing". Either way the change reaches us the same way.
- **Stripe sends the receipts, invoices and renewal notices itself.** Ours are only the product's own emails.
- **Stripe may refund a payment or close a dispute without asking you.** We are not told by webhook; see Later.
- **The Stripe library had to be brought up to date** (version 20 to 23). The old webhook code read two fields
  that current Stripe no longer sends (a subscription's period, an invoice's subscription), so it would have
  stored nothing: an error on every subscription event, and every payment event skipped. It is rewritten.

### 4. Decisions I made (say if you want any changed)

1. **Over the monthly limit: hold.** `plans.ts` has no overage on Starter, Pro or Business, so the 51st request
   of a Starter month is saved and not priced, like the 11th free one. It is priced when the month turns or
   the business moves up a plan.
2. **An upgrade takes effect at once and the difference is charged then. A downgrade takes effect at the end
   of the paid period** (your change, same day). "Downgrade" is a cheaper price or yearly to monthly. So Pro
   yearly to Pro monthly waits for the year to end, and so does Starter yearly to Pro monthly (its price per
   payment is lower), while Starter yearly to Pro yearly is at once. Cancelling while a downgrade is waiting
   drops the downgrade.
3. **The portal offers Starter and Pro only,** as you wrote. Business has prices but is not in the portal, so a
   business on a plan cannot move to Business by itself. The billing page still lets a business with no plan
   pick Business (T-171's rule). Tell me if Business should be hidden there too, or added to the portal (one
   line in the script).
4. **After a plan ends the business is back on the free allowance,** which is 10 priced quotes in total, ever.
   One that has priced 10 or more gets every request held. One that priced fewer than 10 in its life would
   still get the rest free. That is what `plans.ts` says today.
5. **"One email" is ours.** We send one "Your payment didn't go through" per failed payment, however many
   times Stripe retries. Stripe can send its own as well (section 1, step 1).
6. **The "2 free quotes left" email is sent once per business, ever.** The line on Home and Billing shows for
   as long as one or two are left (it says "1 free quote left" at nine).
7. **The sandbox webhook endpoint is switched off.** You asked for it to be created in the sandbox; it points at
   the live site, which would refuse every sandbox event (wrong secret) and Stripe would email you about the
   failures. The live one is created switched on.
8. **Suspend is a button on `/admin/tenants`** (with a required reason), not a script. It is logged with who
   and why. It does not touch the Stripe subscription: a suspended business that pays keeps being charged
   until you cancel it in Stripe.
9. **A business with a plan cannot open Checkout again.** The plan cards show no "Select Plan"; one "Change
   plan" button opens the portal.
10. **A suspended business's dashboard says** "Your account is paused. New requests are being saved, not
    priced. Quotes you have already sent still open." with "Email us". The reason is never shown.

### 5. What was checked

- `verify-t180` against the sandbox: **105/105.** Without a browser: the setup (products, prices, tax code,
  portal, webhook), 20 requests at once counted as 20, the free 10 and Starter's 50 holding exactly under a
  rush, the warning at 8, the hold at 10, the test account, suspend and restore, a forged webhook. Then in a
  browser on Stripe's own pages with test cards: pay Starter and land on Billing showing it; upgrade to Pro;
  switch to yearly; ask for a downgrade (nothing changes until the paid period ends, then the plan becomes
  Starter and renews at Starter's price); cancel; a card declined at checkout; a renewal that fails, shows the
  notice on five dashboard pages and sends one email, then succeeds when the card is fixed; a renewal that
  fails four times until Stripe cancels; the same webhook event twice. Renewals were made to happen with Stripe's test
  clocks. To run it again: the two commands at the top of `scripts/hardcore-test/verify-t180.mts`.
- Unit tests: web 1,055, worker 574, mobile 11. Lint and typecheck pass. The web app and the worker build.
- **The full regression set passes: 30 scripts, `verify-t146` to `verify-t180` with `verify-t173`, 2,646
  checks.** `verify-t173` 104/104, `verify-t178` 52/52, `verify-t179` 97/97 and `verify-t180` each ran alone
  on their own local servers; the other 26 ran together (2,288 checks).
- **`verify-t179`'s test business had to be put on a plan.** It sends more than ten requests; six at once used
  to count as two, so it never reached the ten free quotes. Now every request counts and the eleventh was held.
- One older unit test (T-162's search for the old embed names) has a five-second limit and timed out in three
  full runs earlier in the day while this machine was busy. It passed in the final run.

### Left on this machine and in the sandbox

- `apps/web/.env.local` now has the six sandbox `STRIPE_PRICE_…` lines (the file is not in git).
- The sandbox has the three products, six prices, the portal settings and the switched-off webhook endpoint,
  and two archived products named "Probe …" from my first test of Managed Payments. No customer, subscription
  or test clock was left.
- The local database is at migration 44.

### Not proven

- **Anything in the live account.** Every check used the sandbox. The script's `--live` run has never been
  done; its guards were tried (a key that is not live is refused; a made-up live key gets nowhere).
- **Stripe's own emails and the card statement text.** The sandbox sends no email and makes no statement.
- **How long the live account retries a card.** The sandbox tried four times in about two weeks, then
  cancelled. Yours follows the setting in section 1, step 1.
- **A customer in another currency or country.** Only a US address was used.
- **Bluum in production.** The test-account rules were checked with a stand-in business on this machine.

### Later (seen, not changed)

- **A refund or a lost dispute does not end the plan.** Stripe can refund without us; the subscription stays
  active unless Stripe also cancels it. No webhook event for either is handled.
- **The billing page does not say that a downgrade is waiting.** After a business asks for Starter in the
  portal, our page shows Pro (which it still has) with no note until the period ends. Stripe's portal says
  "Your service will be updated on <date>".
- **The Terms' "5. Billing" still mentions "metered overage (where applicable)".** No plan on offer has it.
  Your new paragraph sits under it.
- **No revenue report.** Stripe's dashboard is the record. Free test accounts are marked "Test account, not
  billed" on `/admin/tenants`.
- **A card declined at Checkout leaves an empty customer in Stripe** (Stripe makes it when the card is tried).
  A later purchase makes another. Harmless clutter.
- **The legacy plans' per-quote overage** (pre-US plans, no subscribers) is still in the code and cannot bill
  under Managed Payments.
- **`/admin/tenants` shows a plan's price from the old `plans` table,** not from `plans.ts`.
- **The Home usage banner is still butter-coloured** (a known gap in the design file).
- **Business is still marked to confirm** in `plans.ts` ($199, 600 quotes). It stays off the site.


## T-179 miss on production (found 18 November), and two small T-180 items

**Fixed, checked, committed, pushed and deployed (18 November): the worker, version `1ef39c4d`, and the web
app, `dpl_41s7h4F7zAULMLwM9RXR6JJDBKkD`.** No request was sent to production. I read
production twice, read-only: the three service configurations and that one quote; and which migration it is at.

### 1. What waits for you

- [x] **`bash scripts/deploy-migration-44.sh` is safe to run again.** (You ran it; production is at 44.) It failed on its own Before check
  (my mistake: the check counted from a column the migration creates; nothing was applied). Fixed, and this
  time run whole against a copy of the database at migration 43, and again at 44. Read-only on production, the
  fixed Before check answers: migration 43, every new count 0, 1 subscription. You should see the same line
  under "Before", then "OK", then under "After": latest 44, usage_functions 3, usage_functions_open_to_users 0,
  subscription_columns 4, tenant_columns 3, billing_guard 1, new_tables 2, subscriptions 1,
  suspended_businesses 0.
- [x] **Worker deployed after migration 44** (`/health` ok; calls with no token refused). Why it waited:
  **Migration 44, then tell me (or I look again).** The fix is in the worker, and its checks pass, but I
  did not deploy the worker: this worker build also carries T-180's new "sent" counter, which needs a
  database function that migration 44 creates. Production was still at migration 43 when my checks finished.
  Deployed first, every sent quote would log a failed count and "estimates sent" would stop counting. As soon
  as migration 44 is in, I deploy the worker (`npx wrangler deploy --env production`).
- [x] **"Vercel is set"**: said, and the web app is deployed. The read-only live checks passed.
- [ ] **Re-test by hand, now that the worker is live:** the same request as quote `qte_99acc0a15ce6d59d082e70f1`
  (wallpaper, with the note about painting). The estimate should carry a card for the painting service with
  the customer's words, and the wording should not say "quoted separately" or list the painting under "Not
  included". The old quote itself is not changed.

### 2. What the model returned, and what dropped it

- With the real model, three runs of three: the right service, confidence 0.95, the phrase "painting for
  skirting and ceilings". **The model was right.**
- **A check in code (AD-010) threw the answer away.** It wanted a word of the customer's phrase to be in the
  service's name, after first discarding "painting" as a common word. "Skirting" and "ceilings" are in no
  service's name. The other checks all passed.
- A second check (AD-014, a list of places) was found dropping a right answer for an add-on of the
  outside-painting service ("gutters and fascia"). Fixed the same way.

### 3. The fix, in short

- Code no longer asks for a word of the request in the service's name, and holds no list of types of work.
  The model's choice is overruled only when your own configuration points at a different one of your services.
- The model is now given each other service's options and add-ons. With that, "the trim and doors painted"
  became a card too (it had been "not one of your services").
- When a card is on the quote, the wording loses any "not included" line or sentence about that work, whether
  it names the service or uses the customer's words.
- If the wording ever names another of your services on a quote with no card for it, that is logged as a
  detection miss and kept on the quote's trace (`pricing_trace_json.detectionMiss`).
- The billing page says "Changes to Starter on <date>." when a downgrade is waiting.
- The Terms no longer mention metered overage. "5. Billing" starts "Paid plans are billed in advance, monthly
  or yearly." (put back at your instruction).

### 4. Checks

- The full regression set: 30 scripts, 2,651 checks, all pass (`verify-t179` 99/99, `verify-t180` 108/108).
- Unit tests: worker 587, web 1,060, mobile 11. Lint, typecheck and both builds pass.
- The optional live check with the real model, `npx tsx scripts/hardcore-test/verify-t179-live.mts`: your
  note word for word and five other explicit requests all got a card (6 of 6); two notes that ask for nothing
  extra got none. It is a report, never a gate.

### Not proven

- **Production.** Nothing was sent there. The reproduction and the end-to-end run were on this machine with
  the real model and a local copy of the three services.
- **Other trades.** The live check uses the painting services only.

### Later (seen, not changed)

- The list of places behind AD-014 is still in the code. It can now only drop a match that the service's own
  configuration does not support.
- The detection miss is recorded, not shown anywhere in the dashboard.
- "We would like the skirting boards done in white too" (no word for the kind of work) got a card in one run
  and "not one of your services" in two earlier ones, before the add-ons were given to the model.
- The billing page's "Changes to …" line asks Stripe each time the page opens; nothing about it is stored.


## T-181 — Small site fixes + Meta app review readiness

**Deployed 18 November 2026** (web only, `dpl_ePb91348jKdKgqk9T9jPQidhrG6z`, serving `qolumns.com`). Read-only live
checks passed: the changed pages and the new `/data-deletion` answer 200 (also to Meta's crawler), the new
wording is live, and both webhooks still refuse unsigned calls. Before deploying I ran the ten earlier checks
that cover these pages; all pass (two needed a count updated: 14 footer links, two "Coming later" lines).

### 1. What was done, item by item

1. **Home headline: already done (T-173), skipped.** The page, the title, the description, the social tags and
   the social image all read "Instant quotes for your customers, in your prices." The old line is nowhere.
2. **"What it notices": fixed.** The price breakdown now reads "Walls & ceilings, 3 rooms" ($1,125), visit and
   setup $75, trim $200, total $1,400, to match "three bedrooms" in the message. It was 2 rooms, $1,025.
   - The same example feeds the Painting page, which now shows 3 rooms and $1,200 too.
   - Left as it was: "They answered one room, so it asks which is right." That line is the point of the first
     example (the words differ from the answer, so it asks). Say if you want it to read "three" as well.
3. **Plan cards: rewritten.** Each line now says what the business gets. Home's cards list them too (they had
   only the price). No text-message line is on any page. "plus tax" is kept; Pricing's note under the cards
   now also says "Billed in advance, monthly or yearly." Prices, limits and Stripe are untouched.
   - Starter and Pro: "Customers see your price straight away, on your website or from a link you share";
     "Every customer gets their own estimate page to open, accept and come back to".
   - Pro adds: "Estimates under your brand alone, with no badge of ours"; "See how your estimates compare
     with your final invoices".
   - Still marked "Coming later" on Pricing (Home lists live lines only): "Quotes inside WhatsApp, on your own
     number"; "An app for pricing a job while you are on site".
   - Starter's line under its name on Pricing: "Instant quotes for your customers, with or without a website"
     (it said "Instant estimates on your website").
   - The same lines show on the Billing page's plan cards (one list feeds all three).
4. **Audience: changed in three places.** Under the hero: "For any business that quotes for its work, small to
   corporate. No website? Use your quote link." The footer: "…quotes for any business, small or large." The
   Pricing page's description: "…plans for businesses of any size." The trade pages still speak to their own
   trade ("For HVAC contractors"); say if those should change too.
5. **Meta review: one thing was missing in code, now added.** See the next section.

### 2. Meta app review: what the site has

- **Privacy Policy** `https://qolumns.com/privacy` and **Terms** `https://qolumns.com/terms`: both live, both
  answer 200, also to Meta's own crawler (checked 18 November, read-only).
- **Data deletion: a page of its own, `/data-deletion` ("Delete your data"), added in this ticket** and linked
  from every page's footer. It says how a customer asks, how a business asks, what Disconnect does for a
  WhatsApp number, and what a deletion covers. It promises nothing the Privacy Policy and Terms do not.
  **It is live** (`https://qolumns.com/data-deletion` answers 200, also to Meta's crawler), so the Meta field
  can be changed to it now.
- **App icon:** `Docs/design/meta-app-icon.png` (1024 × 1024, the wordmark on juniper). Still the temporary one.

### 3. Your steps in the Meta dashboard, in order

- [x] **Deploy T-181 first**, so `/data-deletion` exists. (Done 18 November.)
- [ ] **App settings, Basic.** Most of this was listed under T-175; tick what is already there.
  - App icon: upload `Docs/design/meta-app-icon.png`.
  - Privacy policy URL: `https://qolumns.com/privacy`.
  - Terms of Service URL: `https://qolumns.com/terms`.
  - User data deletion, "Data deletion instructions URL": `https://qolumns.com/data-deletion`.
  - Category: Business and pages. App domains: `qolumns.com`. Website: `https://qolumns.com`.
  - Contact email: `hello@qolumns.com`.
- [ ] **Business details only you have** (Meta asks for them in Basic settings and in business verification):
  - Legal business name: Billiom Limited. Registered address: [yours]. Company number: [yours].
  - Business phone: [yours]. Business website: `https://qolumns.com`.
  - Data Protection Officer contact (name, email, address), if the form asks for one: [yours].
  - Verification documents (certificate of incorporation, or a bill at the registered address): [yours].
- [x] **Business verification** of the portfolio the app belongs to. Meta does not start App Review before it. (done; App Review approved, app Live 6 December 2026)
- [ ] **Two screen recordings, one per permission** (Meta does not accept one for both, or screenshots). The
  step-by-step for each is in `Docs/meta-app-review.md`. In short:
  - *Messaging:* signed out, sign in as the test business, open WhatsApp (shows Connected and the number),
    send a test message from "Try it" to your own phone, and show it arriving in WhatsApp.
  - *Management (the connect flow):* sign in as a second test business with no connection, press Connect
    WhatsApp, go through Meta's window to Finish, show the page saying Connected and the message template it
    set up, then the same template in WhatsApp Manager.
  - English on screen, 1080p, no sound, nothing private in view, no real customer messaged.
- [ ] **A way in for the reviewer:** a Qolumns account made for them (a business with one service), its email
  and password in the form's "access instructions" box only. Never in this repo.
- [ ] **Request advanced access** for the two permissions with the texts below, then, once approved, switch the
  app to **Live**.
- [ ] **After Live:** connect a real number, message it, see the reply. Then tell me, and "Quotes inside
  WhatsApp" can lose its "Coming later" (one line in `lib/marketing/plan-claims.ts`).

### 4. Draft justifications (short; the fuller ones are in `Docs/meta-app-review.md`)

**`whatsapp_business_messaging`**

> Qolumns lets a business give its customers a price for its services. A business connects its own WhatsApp
> number through Embedded Signup. When one of its customers messages that number asking for a price, we reply
> in the same chat on the business's behalf: we ask only for what the price needs, then send a link to the
> estimate, priced from that business's own price list. When the business approves the estimate we tell the
> same customer it is ready. We message only customers who wrote to the business first; we send no marketing.
> We need this permission to receive those messages, download the photos a customer sends, and send the replies.

**`whatsapp_business_management`**

> We use this permission to set up and keep the connection a business makes through Embedded Signup: to read
> the phone number it chose, to subscribe our app to that account's webhooks (and unsubscribe on Disconnect),
> to create one utility template in its account ("estimate_ready", which tells a customer their estimate is
> ready when more than 24 hours have passed) and read that template's review status, and to learn from the
> `account_update` webhook when a business has removed our app, so we delete the token we hold. We do not edit
> or delete templates and we do not change the business's account settings.

**The data questions, in one line each**

- *How is the data used?* To prepare the estimate for the business the customer wrote to. Each business sees
  only its own customers.
- *Is it shared or sold?* Shared only with that business and the processors named in the Privacy Policy. Never
  sold, never used for advertising.
- *How is it deleted?* `https://qolumns.com/data-deletion`.

### 5. Small things seen on the way (not fixed, as asked)

- Pricing says "50 estimates a month"; Home says "50 quotes a month".
- Pricing's answer to "Can I cancel anytime?" says "Plans are monthly with no contract", though a plan can be
  yearly.
- On Pricing's dark Pro card the two underlined lines (they link to the demo) each wrap onto a second line.
- On Home, Starter's card has two lines and Pro's has four, so Starter has empty space above its button.
- Pricing's Starter and Pro cards are different heights for the same reason.
- The Meta app icon is still the temporary wordmark.

### Not checked

- The rest of the regression set (`verify-t173`, `t175` to `t180` and others) was not run: nothing they cover
  changed. The ten that cover the changed pages were run before the deploy and pass.
- The changed pages were looked at in a browser on this machine at 1280 and 390 px wide. On production I
  checked that they load and carry the new words, not how they look.


## T-182 — Mobile app: audit, fixes, ready to test on your phone

**Web deployed 18 November 2026** (web only, `dpl_BrEMsLf6ECx4vzDkCBf6UUTLiydu`, serving `qolumns.com`; no
migration, no worker change, nothing in Stripe). The app itself is never "deployed" at this stage: it runs
from your Mac into Expo Go on your phone. You can start the phone test below now.

### The web server's side is live

- [x] **Deploy the web before the phone test.** Done 18 November. The two app-only routes (below, "What
  changed on the server") are on production.
- Read-only live checks after the deploy, all as expected: `/`, `/login`, `/pricing` and the demo quote link
  200; an unknown quote link 404; the WhatsApp webhook refuses a wrong token (403) and an unsigned call (401);
  the Stripe webhook refuses an unsigned call (400); `POST /api/app/quotes` and `GET /api/app/quotes/:id`
  without a sign-in are refused (401).
- **Not proven by those checks:** that the two app routes answer in their new shape on production. That needs
  a sign-in, and I do not sign in to production. Your first quote from the phone proves it (step 2 below: a
  quote with only a name is accepted).

### It runs in Expo Go. No Apple account, no Xcode.

Everything except the LiDAR room scan runs in Expo Go. The room scan needs a development build (it is native
code); in Expo Go the app hides the scan card and everything else works. The scan was already optional; I
checked the code path and changed nothing in it.

### Test on your iPhone, step by step

**Install**

- [ ] On the iPhone: **Expo Go** from the App Store (free). Nothing else.
- [ ] On the Mac: nothing new.

**On the Mac (Terminal)**

```bash
cd ~/Documents/Estimator
pnpm install
cd apps/mobile
cp .env.example .env
open -e .env
```

- [ ] In `.env`, set three values. Names only here; the values are in Vercel (the web project, Production):

  | Name in `apps/mobile/.env` | Value |
  |---|---|
  | `EXPO_PUBLIC_API_URL` | `https://qolumns.com` (no slash at the end) |
  | `EXPO_PUBLIC_SUPABASE_URL` | the value of `NEXT_PUBLIC_SUPABASE_URL` in Vercel, Production |
  | `EXPO_PUBLIC_SUPABASE_ANON_KEY` | the value of `NEXT_PUBLIC_SUPABASE_ANON_KEY` in Vercel, Production |

  The same two Supabase values are in the Supabase dashboard under Project Settings, API ("Project URL" and
  the "anon public" key). Both are public by design. **Never put the service role key in this file.**
  `.env` is not committed.

- [ ] Start it, with the iPhone and the Mac on the same Wi-Fi:

  ```bash
  npx expo start
  ```

  A QR code appears. Open the iPhone's **Camera**, point it at the code, tap "Open in Expo Go". The first time
  iOS asks whether Expo Go may find devices on your local network: **Allow**.

- [ ] If the phone cannot connect (some Wi-Fi networks stop devices seeing each other), stop it with Ctrl+C and
  run `npx expo start --tunnel` instead. It asks once to install a small helper; say yes.
- [ ] If the app opens on "Qolumns is not set up yet", it names the setting that is missing. Fix `.env`, stop
  and start `npx expo start` again (settings are read when it starts).

**Sign in**

- [ ] Bluum's email and password, the same ones as on the web. (The app has password sign-in only, as the web
  has.) Bluum is a free test account on Pro, so nothing is charged; each test quote is a real quote on Bluum
  and counts toward its 200.
- [ ] No message goes to anyone unless you type their email address or send them the link yourself. Use your
  own name and your own phone.

**What to try**

- [ ] 1. The quotes list: Bluum's quotes, each with the dashboard's words ("Needs your approval", "Waiting for
  customer", "Could not be priced"), not "pending_review".
- [ ] 2. **The on-site path.** New quote, pick a service, take the photos, answer the questions, type a name,
  "Price this job". Count the taps, and do it with one hand. Each photo should say "Uploading 40%" then
  "Uploaded" while you carry on.
- [ ] 3. The price appears (about 20 to 60 seconds). Press **Approve & send**: the share sheet opens. Send the
  link to yourself by Messages or WhatsApp and open it: it is the customer's estimate page.
- [ ] 4. **Lost signal.** Start a new quote, take one photo, then switch on Airplane Mode. Finish it and press
  "Price this job". It should say "Saved on this phone". Go back to quotes: it is at the top. Switch Airplane
  Mode off. Within a few seconds it sends by itself and the price follows. In the dashboard there is one
  quote, not two.
- [ ] 5. **Closing the app.** Half-way through a quote, swipe the app away. Open it again: "Carry on with the
  quote" is there with your photos and answers.
- [ ] 6. A service that reads a label (if Bluum has one): the question says what was read in one line, and you
  answer it on site.
- [ ] 7. In the dashboard: the quotes you made are there with the same status, marked as made in the app, and
  Billing counts each once.
- [ ] 8. Tell me what was awkward: a button too small, a step too many, text that reads wrong.

Not bugs in Expo Go: there is no room scan card, no app icon, and the splash is Expo's.

### Not proven

I have no iPhone and no simulator on this machine (Xcode is not installed), so **I have not seen the app
run.** Proven without a phone: the app's code typechecks, lints, bundles for iOS in full, and its own API
client and sending queue pass 54 checks against the real local server (`verify-t182`) and 48 unit tests.
Not proven by anyone yet, and what your test above covers:

- the camera and the photo library, and making a photo smaller before it is kept
- photos saved in the app's own folder, and the upload progress bar moving
- the sign-in staying after the app is closed (the keychain)
- the share sheet
- the keyboard not covering a field, and how the screens look

If any of these fails on your phone, send me what you saw (a screenshot is enough).

### What changed on the server (both are routes only the app uses)

- `POST /api/app/quotes`: the customer's **email is optional** now (the name is still required). It also
  takes an id the app makes for each quote, so sending the same quote twice answers the first one.
- `GET /api/app/quotes/:id`: carries more (the lines, the minimum-charge note, added services as sections,
  whether the request is held, what was sent with the request, its photos).
- Not changed: pricing, the quote flow, the worker, Stripe, the database. One helper that reads a label
  reading back was moved into the shared package; the customer pages use it from there and their tests pass.

### Decisions (yours, 18 November 2026)

1. **Deploy the web before the phone test.** Decided: yes. Done the same day.
2. **Customer email on site.** Decided: stays optional (the name is required).
3. **App icon and splash.** Decided: in the TestFlight ticket. Not needed for Expo Go.
4. **Brand fonts in the app.** Decided: in the TestFlight ticket, with the icon. The app uses the iPhone's
   own font until then.
5. **Editing a quote or adding a service.** Decided: dashboard only. The app shows sections; it does not edit.
6. **Words at the plan limit.** Decided: reword before the App Store submission. The app says plans are
   changed on the web, and Apple's rules do not allow an app to point people at a purchase outside the app.
   Fine for Expo Go and TestFlight. It is a step in the TestFlight list below.
7. **The app's own upload route.** Decided: a small later ticket (backlog item 11 at the top of this file,
   and under "Later" below). Until then photos go through the public upload route, which is rate limited by
   network address; if a limit is hit the app waits and retries by itself and never skips the limit.

### Later: what the Apple Developer account and TestFlight need

You do not have the account yet. When you do:

- [ ] **Apple Developer Program**, $99 a year. Enrol as the company (Billiom Limited): Apple asks for the
  company's D-U-N-S number and checks it, which can take a few days.
- [ ] **An Expo account** (free) and `npx eas init` in `apps/mobile`, which links the app to it.
- [ ] **A development build** for the LiDAR room scan: `npx eas build --profile development --platform ios`,
  installed on a LiDAR iPhone (a Pro model, 12 Pro or later). Then the accuracy check in the T-138 section.
- [ ] **In App Store Connect:** a new app with the bundle id `com.qolumns.app`; the name; a 1024 px icon;
  screenshots; the privacy policy address (`https://qolumns.com/privacy`); a support address; the privacy
  answers (photos, contact details, sign-in); and a sign-in for Apple's reviewer (a test business, because
  the app has no sign-up).
- [ ] **For TestFlight:** `npx eas build --profile production --platform ios`, then `npx eas submit`. Testers
  inside your team get it at once; outside testers wait for a short review.
- [ ] **Before the App Store submission: reword the plan-limit text in the app** (decision 6). Today a held
  request and a paused account say that plans are changed on the web. Apple does not allow an app to point
  people at a purchase outside the app, so the text must say what happened and that the request is saved,
  with no mention of where to pay. Not needed for Expo Go or TestFlight. Mine to do in that ticket.
- [ ] From me, in that ticket: the icon and splash, the brand fonts, the EAS settings file and the encryption
  declaration (the app uses only standard HTTPS).

### Later

- **A small ticket: the app's own upload and form routes** (decision 7; backlog item 11). The signed-in app
  gets its own routes for starting a photo upload and reading a service's questions, limited per business
  and not per network address, so a busy shared network can never slow a trade down. The public routes and
  their limits stay as they are.
- Photos sent from the app get no small copy (only the web form makes one). Already in the backlog (item 10).
- Notifications on the phone when a customer accepts (backlog).
- Android. The code is shared, but nothing was checked on Android.
- The free-quotes-left line ("2 free quotes left") shows in the dashboard and by email, not in the app.

### Closed by this ticket

- T-137's "Try it on your iPhone": replaced by the steps above.
- T-158's note "The mobile app still shows its own status words": it uses the dashboard's words now.
- T-171's item "The business's on-site app still shows the label's raw text": it is one plain line now, with
  the label's words on a line of their own.

---

## T-183 — Approval the business can trust, quote wording, faster test runs

**Deployed 18 November 2026** (worker `81062d59-cf49-4945-8d51-04884d051655`, then web
`dpl_84pMofDaG47ncAH7SE8QwnSmTtug`; no migration). `qolumns.com` and the quote page answer 200. The
quote page was asked for with a made-up link, so please open one real customer link yourself.

### Read this first: one fault is live on production until this is deployed

- **What:** the check that keeps certain words about a price away from customers ("exact", "firm",
  "preliminary", "guaranteed", "guarantee") has been finding nothing in the live web app. The tool that builds
  the web app for production changed the pattern so that it matches nothing. It works on this Mac's
  development server, in the unit tests and in the worker, which is why nothing showed it.
- **What it means:** when you approve a quote without editing it, the web app does not take such a word out
  of the AI's wording, and never tells you "this wording needs editing". The worker still removes these words
  when it first writes a quote and when it reprices one, so a customer can only have seen one where that first
  pass had already missed it.
- **How I know:** two regression scripts passed against the development server and failed against a built
  web app, in the same checks. I have not read production's own build (I cannot); it is made by the same tool
  from the same files.
- **Fixed in this ticket, and live since the deploy on 18 November.** The checks now also read every built
  web app for this kind of fault.
- [x] **Deploy T-183.** Done 18 November.

### What changed, in one line each

- **Approval page** (the page behind "Approve & send" in the review email): warnings first, then every price
  line with its amount and where its quantity came from, each service's subtotal on a combined quote, the one
  total, the customer's photos as small pictures, then the one button. "Open in dashboard to edit" stays.
- **The "Review and approve" email:** the same, in the same order, with the photos as one line ("3 photos:
  view them on the approval page"). No "Powered by Qolumns". A marked row at the top for the Qolumns logo.
- **Line names:** a line is named from your customer's question and the option, never the answer text:
  "Who provides the materials: Please supply it (+15%)", not "Please supply it surcharge (+15%)". A label you
  give the rule yourself still wins.
- **Wording:** the scope summary's first sentence states the work. Headings and buttons are sentence case in
  every email, the PDF and the quote page.
- **Name with logo:** on the quote page and the PDF the business's name is beside its logo.
- **Tests:** two commands, `pnpm check:quick` and `pnpm check:full`. The regression set now runs against a
  built web app, as production is, which is how the fault above was found.

### Check by eye (I cannot see these)

- [ ] **The review email in your own mail program**, after the deploy: make a request to Bluum and read the
  email on your phone. It has been built and its content checked, but nobody has looked at it in Gmail, Apple
  Mail or Outlook. Look at the warnings box, the lines with the small grey source under each, and the top row
  where "Qolumns" stands in for the logo.
- [ ] **The approval page on your phone**, from that email: the small photos load, nothing scrolls sideways,
  the button is easy to reach. A screenshot from this machine at phone width is in the results folder of
  `verify-t183` (`approve-390.png`).
- [ ] **A quote page for a business with a logo.** The name now sits to the right of the logo. If a logo
  already has the business's name drawn into it, the name appears twice (decision 2 below).
- [ ] **How a real model opens the scope summary.** The instruction changed; the full run printed what the
  model wrote this time:
  "Preparation and application of two coats to one hallway wall totaling approximately 100 sq ft during a single Service Alpha visit. All required materials will be supplied as requested to complete the specified area."
  Read a few on real quotes after the deploy. If one still opens chattily, send it to me.
- [ ] **The Qolumns logo file.** When you have it, give it to me: it goes in the marked row at the top of the
  review email.

### Decisions for you (my recommendation first)

1. **Photos in the review email are one line, not pictures.** Recommended: keep. The photos are private, and
   mail programs block or re-host pictures, so a line is the reliable form. The approval page shows them.
2. **A logo that already contains the business's name.** The page cannot tell, so it shows the name beside it
   as you asked. Recommended: leave it; if businesses complain, add a "my logo includes my name" switch in
   Branding (a small later ticket).
3. **Logo in emails to the customer.** They show the business's name as text today and no logo, so nothing
   changed there. Adding the logo means giving a private file a public address. Recommended: a small later
   ticket, with a public address for logos only.
4. **The other emails to the business** (new quote, quote accepted, quote declined, customer feedback, plan
   limit, WhatsApp renewal) still end "Powered by Qolumns" and have no logo row. This ticket named the review
   email only. Recommended: change them all the same way in one small ticket when the logo file exists.
5. **The "Request updated" email** (a customer added a service) has an Approve & send button too, and still
   shows each service's subtotal and the total only. Recommended: give it the same detail in a later ticket.
6. **Old quotes keep their old line names.** Only quotes priced after the deploy get the new names.
   Recommended: leave them; a quote already sent should not change its words.

### The two test commands

| Command | When | Time on this Mac |
|---|---|---|
| `pnpm check:quick` | every ticket | 4 to 5½ minutes (three runs: 3 min 53 s, 5 min 26 s, 4 min 34 s) |
| `pnpm check:full` | when pricing, the worker, AI prompts, billing, the quote flow APIs, emails or a migration change | about 35 minutes (one run: 35 min 8 s, of which 5 minutes were a script that hung after passing, fixed since) |

- `pnpm check:failed` runs again only what failed last time. `pnpm check:quick --only t183` runs one script.
- Before this ticket the full set took about 55 minutes, by hand, with the servers restarted five times.
- The quick level asks no AI model (the worker runs with a stand-in), so it costs nothing and gives the same
  answer every time. It leaves out 12 of the 32 scripts: five that check what only a real model produces, six
  that need their own specially started servers, and the Stripe one. `Docs/testing.md` lists them.
- Both levels build the web app and serve the built app for most scripts. That is why they are fast, and why
  they now see what production sees.
- Once per machine: `pnpm check:setup` (the browser tools). Already done on this Mac.

### Not proven

- The review email as a mail program shows it, and the approval page on a real phone (both above).
- The wording a real model writes: the instruction is tested; the model's sentences are read by a person.
- A quantity measured from real photos reaching the approval page end to end. The two halves are each proven:
  the worker stores "measured from photos" for a photo reading (unit tests), and the page shows a stored
  "measured from photos" (`verify-t183`).
- Nothing was tried on production.

### Later

- A switch in Branding for "my logo includes my name" (decision 2).
- The logo in customer emails (decision 3); the other emails to the business (decision 4); the "Request
  updated" email (decision 5).
- The six scripts that need their own servers cannot join the quick level while the web app honours a
  stand-in's address only on the development server. That rule is a safeguard and stays.
- Every earlier deploy was checked against the development server only. The full level now uses the built
  app, so this gap is closed for the scripts in the standard set (25 of 32).
- The emails still use their old colours (blue buttons, grey text), not the design system's. A design ticket.

---

## T-184 — The app as a professional on-site tool

**Web deployed by you on 19 November 2026, about 00:08 UTC** (`dpl_2qBLUE6uWcnoFEgn5fjFjjtWyySn`, web only: no
worker, no migration). The Account tab and the quote screen's new parts are live.

I have still not seen the app run: there is no iPhone, simulator or Xcode on this machine.

### What to try on your phone (Expo Go, as before)

On the Mac: `cd ~/Documents/Estimator && pnpm install && cd apps/mobile && npx expo start`. Scan the code.

- [ ] **The red BigInt message is gone.** Take two photos on the Photos step and carry on to About the job
  while they upload. Each photo should count up ("Uploading 40%") and no red message should appear. If one
  does, send me a screenshot of the whole red box.
- [ ] **Three tabs at the bottom:** Quotes, a round New quote button in the middle, Account. Reach each with
  one thumb.
- [ ] **Quotes:** "Needs you" first with its count in yellow, then "Waiting for customer", "Accepted",
  "Everything else". Type a customer's name in the search box. Pull the list down to refresh.
- [ ] **A quote:** the photos are near the top; tap one, it fills the screen, pinch to zoom, swipe to the next,
  close. If a tile says "Try again", tell me (see "The missing photos" below).
- [ ] **The request** shows "Standard (8 ft)", not "standard_(8_ft)".
- [ ] **No "Grade A · Confirmed".** Under the price there is one plain sentence about how sure it is.
- [ ] **While pricing:** after "Price this job" the screen lists four stages and ticks them off, then shows the
  price in the same place.
- [ ] **After Approve & send:** a card "The customer's link" with "Send the link again" and "Copy link".
  Further down: "Edit in the dashboard" opens the quote in Safari.
- [ ] **Account:** your business name (and logo), "Pro" and how many quotes are used, "Show the QR code". Point
  another phone's camera at the code: it should open Bluum's request page. Help opens an email. Sign out is
  here, and no longer in the quotes list.
- [ ] **Room scan card:** make a quote for a service that prices by a room's size (the painting pack's
  services do; Bluum needs one of them for this). On "About the job" there is a "Room scan" card, greyed,
  saying "Room scan needs the full app".
- [ ] **How it looks:** the headings are in the brand's heavy face, figures in the mono face. Buttons give a
  light tap. Turn on Settings, Accessibility, Display & Text Size, Larger Text and look at one screen. Turn on
  VoiceOver for a minute and swipe through the Quotes tab: every control should say what it is.
- [ ] The icon and splash do not show in Expo Go (it uses its own). They appear in the full app.

### The missing photos: I could not find the cause

You saw no photos on the quote screen. The server's side works here (it is checked with a real photo), and I
was not able to look at your test quotes on production. So I made the screen tell us which it is:

- The photos now have their own card near the top, headed "2 photos".
- If the request has photos but they cannot be signed, the card says "The photos could not be shown just now".
- If a photo is listed but will not load on the phone, its tile says "Try again".
- If there is no photos card at all, the request reached the server with no photos attached.

- [ ] **Please also open the same quote in the dashboard on your Mac** and tell me whether the photos are
  there. That one answer tells me whether to look at the upload or at the phone's display.

### Getting the full app on your iPhone 15 Pro (for the room scan)

The room scan is native code. Expo Go cannot run it. There are two ways to get a build that can. **I have
tried neither: there is no Xcode here, and the scanner's own code (written in T-138) has never been compiled.**
The first build may fail on something small in that code; send me the error and I fix it.

**(a) Free: Xcode and your own Apple ID.** No Apple Developer account. The app stops opening after 7 days and
must be installed again; no TestFlight; nobody else can install it.

1. Install **Xcode** from the Mac App Store (free, about 12 GB, takes a while). Open it once, agree to the
   licence, and let it install the iOS platform when it asks.
2. In Terminal, once: `sudo xcode-select -s /Applications/Xcode.app` then `brew install cocoapods`
   (if you have no Homebrew: `sudo gem install cocoapods`).
3. Xcode, Settings, Accounts, the plus button, **Apple Account**: sign in with your own Apple ID. It appears
   as a "Personal Team".
4. Plug the iPhone into the Mac with a cable. On the phone tap **Trust**. Then on the phone: Settings, Privacy
   & Security, **Developer Mode**, on. It restarts; confirm when it comes back.
5. In Terminal:
   ```bash
   cd ~/Documents/Estimator/apps/mobile
   npx expo install expo-dev-client
   APP_VARIANT=dev npx expo run:ios --device --configuration Release
   ```
   Choose your iPhone when asked, and your Personal Team if asked. The first build takes 10 to 20 minutes.
   `APP_VARIANT=dev` makes it "Qolumns Dev" with its own identifier, so the real name stays free for the App
   Store later. `Release` puts everything in the app, so it works on site with the Mac at home.
6. The first time, the phone refuses to open it: Settings, General, **VPN & Device Management**, your Apple
   ID under Developer App, **Trust**.
7. Open **Qolumns Dev**, sign in, start a quote for a painting service. On "About the job" the Room scan card
   is now live: **Scan a room**, walk the room slowly, finish.
8. After step 5, Expo Go is started with `npx expo start --go` (plain `npx expo start` now expects the full
   app).

**(b) The Apple Developer account and an EAS build.** $99 a year. The build is made on Expo's servers, lasts a
year, can go to other people's phones, and is the road to TestFlight and the App Store.

1. Enrol in the **Apple Developer Program** as the company (Billiom Limited). Apple checks the company's
   D-U-N-S number; allow a few days.
2. Make a free **Expo account** at expo.dev.
3. In Terminal:
   ```bash
   cd ~/Documents/Estimator/apps/mobile
   npm install -g eas-cli
   eas login
   eas init
   npx expo install expo-dev-client
   eas device:create
   ```
   `eas device:create` gives a link or QR code: open it on the iPhone and install the profile it offers. That
   registers the phone.
4. `eas build --profile development --platform ios`. Say yes when it offers to make the certificates. It takes
   about 15 to 25 minutes and ends with a QR code: scan it with the iPhone to install.
5. On the phone: Settings, Privacy & Security, **Developer Mode**, on.
6. On the Mac: `npx expo start --dev-client`, same Wi-Fi, and open **Qolumns Dev** on the phone. (This build
   loads the app's code from the Mac. For one that works away from the Mac, ask me for a "preview" build: one
   more command.)
7. For TestFlight later: `eas build --profile production --platform ios`, then `eas submit`. The list of what
   App Store Connect needs is in the T-182 section.

**Which:** (a) today if you want to see the scan this week; (b) when the account exists, and for anyone else to
try the app.

**What I could not test, for both:** that the scanner's Swift code compiles; that the scan opens and returns a
room; that its sizes fill the service's questions on a real phone; how accurate it is (the T-138 accuracy
check is still open); the commands above on your Mac.

### What changed on the server (web only)

- `GET /api/app/quotes/:id` (the app's own): each line carries where its quantity came from; photos carry the
  small copy and the photo itself; how many photos the request has; "Customer also asked for"; when it was
  approved.
- `GET /api/app/account` (new, the app's own): the business's name and logo, the plan's name, quotes used, the
  quote link. No price, no way to buy.
- Answers are shown by their option's label ("Standard (8 ft)") on the dashboard quote page too, not only in
  the app. It is the same request, read by one function.
- The six emails to the business from the web app (customer feedback, plan limit, request held, quote
  accepted, quote declined, WhatsApp renewal) no longer end "Powered by Qolumns". Customer emails are
  unchanged.
- **Left as it was:** the "New quote" email to the business is sent by the worker, and this ticket says no
  worker changes. It still says "Powered by Qolumns". One line, in the next ticket that touches the worker.

### Decisions for you (my recommendation first)

1. **The stages while pricing are four real ones** (photos uploaded, job sent, working out the price, price
   ready). Finer ones (reading the photos, measuring, writing the wording) would need the worker to record its
   progress and a small change to the quote API. Recommended: a later ticket, with the same stages shown to the
   customer on the website.
2. **"Message" opens the phone's Messages** with the customer's number. Recommended: keep. (WhatsApp is still
   offered by the share sheet when you send the link.)
3. **The icon is the temporary wordmark on juniper** (the one made for the Meta app). Recommended: replace it
   and the splash when the logo exists.
4. **The Quotes tab shows the newest 50.** Search asks the server, so older ones are found by name.
   Recommended: add "load more" only if you find yourself scrolling for one.

### Not proven

- Anything on a phone: the BigInt fix on a real upload, the tabs, the fonts, haptics, Larger Text, VoiceOver,
  the photo viewer, the QR code being read by a camera, copying a link.
- The cause of the BigInt message is what the library's code and the message itself say (iOS reports upload
  progress in 64-bit integers; the app divided two of them and gave the result to a function that takes
  ordinary numbers; a unit test shows that exact step throws that kind of error). I did not see it happen on
  a phone, so the first tick above is the proof.
- Why the quote screen showed no photos (above).
- Both ways of getting the full app, and the room scan itself.

### Later

- The worker's "New quote" email: drop "Powered by".
- Finer pricing stages (decision 1).
- Phone notifications when a customer accepts; Android; "load more" on Quotes.
- The App Store list from T-182 still stands (the reviewer's sign-in, the privacy answers, screenshots).

---

## T-185 — Mobile polish from your second phone test

**Deployed by you on 19 November 2026, 07:37 UTC:** the worker, then the web (Vercel `estimator-bvhmjqf5o`). No
migration. Everything below is live.

### What to look at on the phone

- [ ] **Progress card:** Received, Approve and send, Opened, Accepted. On a quote waiting for you, "Approve and
  send" is the highlighted one. After you approve, "Opened" is.
- [ ] **Under the total:** one plain sentence, with no "exact".
- [ ] **Figures:** prices and dates are in the same face as the text, and line up in columns.
- [ ] **A line's detail:** "$375 × 2 rooms" under the line's name (on a quote made after the deploy; an older
  quote is read the same way in the app).
- [ ] **Quotes rows:** one time on each, such as "2 hours ago". A long customer name wraps and the total stays
  whole.
- [ ] **The base fee's note** is the same on every quote ("Your fixed price").
- [ ] **"Delete this quote"** is small red text and still asks first.

### Not done, and why

- ~~An older quote on the web still shows the old detail on the dashboard, the approval page, the review email
  and the PDF.~~ Done in T-186.
- ~~The dashboard's progress tracker keeps its own words.~~ Done in T-186.
- The full regression level was not run (the ticket asked for the quick one).

---

## T-186 — On-site quotes speak to you, not the customer

**Deployed by you on 19 November 2026:** the worker, then the web. No migration. Everything below is live.

I have still not seen the app run: there is no iPhone, simulator or Xcode on this machine.

### What to look at (after the deploy)

**On the phone, with a quote you make on site that asks you something (your quote "Gkn" is one, if it is
still unanswered):**
- [ ] In the Quotes tab it is under **"Needs you"**, and reads "Needs your answer", "1 question to answer".
- [ ] On the quote: the yellow chip says "Needs your answer". The sentence under the price says "Answer the
  question below. The price is worked out again from your answer, then you can approve and send it."
- [ ] The question card is headed "One question before you send". **Its choices are buttons**, with "Other"
  last; "Other" opens a text box. Nothing is chosen until you press.
- [ ] Progress: "Approve and send" is highlighted, with "Answer the questions first" under it.
- [ ] The bottom button says "Answer and reprice". After it, the quote reads "Needs your approval", Progress
  says "Now" under "Approve and send", and the button is "Approve & send".
- [ ] The lines say **"Your answer"**, not "The customer's answer".
- [ ] The sentence under the total does not say "measured from the photos" when you typed the quantities.

**On the dashboard:**
- [ ] The same quote is under "Needs you" in Quotes and in "Waiting for you" on Home. Open it: a card "One
  question before you send" with the same buttons, and "Answer and reprice".
- [ ] Any quote's Progress row reads **Received, Approve and send, Opened, Accepted**, with the step now
  marked.
- [ ] An older quote (made before this morning's deploy) shows "$375 × 2 rooms", not "$375 x 2(Room)": on its
  dashboard page, and on its PDF.

### What changed for a customer's own request

- If a customer's request is waiting for **the customer's** answers, the app's quote screen no longer shows
  those questions or a button to answer them. It says "Waiting for customer", as the dashboard does. (Before,
  the app let you answer for the customer on that screen.) Say if you want that back as a quiet link: "Answer
  for the customer".

### Decisions for you (my recommendation first)

1. **You cannot approve a quote of yours until you answer its questions.** That is how it worked before; only
   the wording changed. Recommended: keep. The alternative is a quiet "Approve as it is" beside the questions.
2. **The questions are worded as they are for a customer** ("From your photos and details, we estimated…").
   They read correctly to you, since the photos are yours. Rewording them for the business means changing
   what the worker writes, and a full regression run. Recommended: leave unless one reads wrongly on site;
   send me the question if so.
3. **The grade's short label on the dashboard changed with its sentence** ("To check", "Price range", "Read
   from a label", beside "Measured" and "Confirmed"). Recommended: keep.

### Not proven

- Anything on a phone.
- **Why your quote said "measured from the photos".** The code has one path that both asks a question about a
  typed quantity and marks the price that way: a typed quantity that the photos or your notes seem to
  contradict was recorded as if it had been measured. I fixed that path and one like it (a price set as a
  range). I did not look at your quote on production, so I cannot say for certain it was that path. Either
  way, after the deploy an older quote none of whose lines was measured stops saying "measured from the
  photos".
- The dashboard's question card in a browser (it is checked by unit tests and the typecheck, not by a
  regression script: the ticket asked for no new ones).
- The full regression level (`pnpm check:full`) was not run: what the worker asks did not change.

### Later

- "Answer for the customer" in the app, if you miss it.
- Questions worded for the business on its own quotes (decision 2).
- A quote entered by the business on the dashboard does not exist yet; when it does, it is added in one place
  (`BUSINESS_REQUEST_SOURCES`) and gets all of the above.
- ~~One unit test fails when the Mac is busy.~~ Done in T-188: it makes one search, not eight.

---

## T-187 — Home, Pricing, Features and the footer, from your review

**Deployed by you on 19 November 2026:** web only. No worker, no migration. Everything below is live.

### Look before you deploy

Screenshots of the three pages, at 1440 and 390 wide, are on this Mac in `.checks/t187/` (that folder is not
in git). In them the quote link reads `localhost:3000`, because they were taken here; on the site it is
`qolumns.com`.

- [ ] **Hero:** the demo is interior painting ("How many rooms?", 3, $1,200). On the site, watch the third
  card: "Approve & send" is pressed, then the card reads "Waiting for customer", "Sent today, not opened yet"
  and "Sent to the customer". "Play again" runs it once more.
- [ ] **Headings:** no heading or line under one ends on a single word, on your phone and on a wide screen.
- [ ] **"Your prices. You stay in control."** has two points; the second is "You approve before they can
  accept".
- [ ] **"Set up in minutes", step 3:** the link and QR box, then "On your website", "In your WhatsApp chat"
  (Coming soon), "On site, with the app" (Coming soon), and a link down the page.
- [ ] **"Add it anywhere":** five pictures, three then two on a wide screen, one under another on a phone.
- [ ] **The app section:** "Price a job while you are standing in it", "Coming soon to iPhone", two phones.
- [ ] **Plans:** two cards in the middle; Pro says "Everything in Starter, plus".
- [ ] **Questions:** centred; read the answers about a website, WhatsApp, the app and the 10 free quotes.
- [ ] **Footer:** four columns, hello@qolumns.com, and the company line with your company number.
- [ ] **Pricing:** cards, the compare table, the five billing notes, the questions.
- [ ] **Features:** seven sections, then "On the way" with three marked "Coming soon".

### What I did not claim, and why

1. **"PDF"** (you asked for "a quote page and PDF in your brand"). The site says "A quote page in your brand".
   Production makes a PDF only when you ask for one in the dashboard, and as a test document, because
   `DOCRAPTOR_API_KEY` is not set (the open item under T-155). When that is done, tell me and I add it.
2. **"It flags what looks wrong"** is on the page as "It flags what doesn't add up", and rests on three things
   the product does and our claims list allows: a blurry or dark photo is caught before it is sent; a message
   that fits another of your services gets a suggestion; words that give a different size from the answer get a
   question. It does **not** mention the AI's "Worth checking" notes on your dashboard: the claims list forbids
   that on a public page, because such a note can be wrong.
3. **The room scan is on no plan card and not in Pricing's table.** It belongs to the Business plan, which is
   off the site until it has something of its own that is live. It is shown on Home (in the app section) and
   on Features, marked "Coming soon".

### One thing I added to the claims list

"Several services in one quote" had no entry in the list of what the site may claim, so I added one first
(`also-asked`), with its evidence: on this machine 64 quotes carry more than one service, and it has been live
since 18 November. It is worded as what it does: it notices and offers; your customer adds it; the price comes
from that service's own prices.

### When something goes live: one edit each

In `apps/web/src/lib/marketing/plan-claims.ts`, set `live: true` on the line, and every page follows:

| When | The line |
|---|---|
| Meta has reviewed the app and other businesses can connect WhatsApp | `PLAN_CHANNEL_LINES.whatsapp` |
| The app is in the App Store | `PLAN_CHANNEL_LINES.mobile_app`, and set `APP_STORE_URL` in Vercel to its store page |
| The room scan ships in the app | `PLAN_FEATURE_LINES.lidar_scanning` |

- [ ] **Before the App Store badge shows:** download Apple's own badge artwork (Apple's marketing resources
  page) and send it to me. Until then the badge slot is a plain dark button with the words "Download on the
  App Store"; Apple asks for its own artwork. Leave `PLAY_STORE_URL` empty: there is no Android app.

### Decisions for you (my recommendation first)

1. **The mark now reads "Coming soon" on your dashboard's billing page too** (it read "Coming later"). One
   constant feeds every page. Recommended: keep it the same everywhere.
2. **Features lost its fifth step, "See what's winning work"** (your dashboard's numbers), because your list
   of ten did not have it. Recommended: leave it off; say if you want it back as an eighth section.
3. **Under "You approve before they can accept" the page no longer says a service can send without waiting.**
   It is said in the questions instead ("Can I approve before the customer accepts?"). Recommended: keep.
4. **"A text" is gone from "Share your quote link anywhere"** (it now says "an email, a WhatsApp chat, your
   Google profile"), to keep to "no SMS anywhere". Recommended: keep.

5. **Home is long on a phone:** about twenty screens at 390 wide (the five ways, the app's two phones and the
   plan cards each stack one under another). Recommended: look at it on your own phone first. If it is too
   long, the first thing to shorten is the app section on a phone (one phone, not two).

### Not proven

- Safari and Firefox: I looked in Chrome only. In an older browser the wrapping is as it was; nothing breaks.
- The full regression level was not run (a marketing ticket).

---

## T-188 — Questions with choices and a note, honest line sources, small leftovers

**Deployed by you on 19 November 2026:** the worker, then the web. No migration. Everything below is live. A
quote priced before the deploy keeps the old kind of question.

I have still not seen the app run: there is no iPhone, simulator or Xcode on this machine.

### What to look at (after the deploy, on a new quote)

- [ ] **A question has buttons.** Make a quote on site where a photo disagrees with an answer you gave (a
  yes/no that adds a line, or a count). The question states the doubt and asks "Keep <the line>?"; the
  buttons read "Keep <the line>" and "No <the line>". For a count: "Keep 1 room", the suggested count, and
  "Other". There is no "What should we allow for?" any more.
- [ ] **Under the buttons: "Why (for your records)".** Write a line, answer, then open the same quote on the
  dashboard: under "What Qolumns understood", "Asked you" shows your answer and "Why: …".
- [ ] **The question speaks to you** on a quote you made ("The photos show…", "From the photos and
  details…"), not "From your photos…".
- [ ] **A line the product added** (heavy prep from a photo, an extra from your notes) says "From the photos"
  or "From the notes" under its name, in the app and now on the dashboard's quote page too. It no longer says
  "Your fixed price" or "The customer's choice".
- [ ] **"Answer for the customer":** on a customer's request that says "Waiting for customer… was asked for
  more details", there is a quiet link in the app and on the dashboard. It opens the same questions; your
  answer prices the quote as theirs would.
- [ ] **Site (after the web deploy):** in "Add it anywhere" the two lower pictures sit in the middle, and
  WhatsApp and the app have the same title, badge and words layout. The line under the hero buttons no longer
  says "small to corporate".

### One thing that now happens differently

- **A doubt that is tied to no answer is no longer asked of anyone.** If the product doubts a quote but cannot
  say which of your answers it doubts, there is no choice to offer and no answer that could change the price.
  The quote now waits for you ("Needs your approval"), with the doubt shown as the reason it was held. Before,
  the customer was asked an open question whose answer changed nothing. Recommended: keep. Say if you would
  rather such a quote went straight through.

### Decisions for you (my recommendation first)

1. **A question about a quantity nobody gave is still typed** (a number box): there is no honest list of
   numbers to offer. Recommended: keep.
2. **A choice's words are your own names** with one of three plain words in front: "Keep Wallpaper removal",
   "No Wallpaper removal", "Add Heavy prep". If a step's name reads badly after "Keep" or "No", renaming the
   step in your price list fixes it everywhere. Recommended: look at two or three on real quotes first.
3. **The note is one line of up to 500 characters, per question.** Recommended: keep.
4. **Older quotes keep the source that was stored on their lines** ("Your fixed price" on a heavy prep line
   priced before this deploy). Recommended: leave them.

### Not proven

- Anything on a phone.
- What the real model writes for a doubt on your own quotes. The full check run exercises the path, but the
  sentence is the model's; the buttons under it are ours and are fixed.
- **Whether the model raises a doubt it should not.** In the full check run it did once: a request for two
  rooms with one photo was doubted because "the photos only show a single bedroom". I added one sentence to
  its instructions (how many photos there are is not evidence about a count) and the same check then passed.
  Other wrong doubts are possible. If you see one, send me the quote: the question will at least have buttons,
  and "Keep …" is always one of them.
- The dashboard's answer card and its note in a browser (unit tests and the typecheck only: you asked for no
  new regression scripts).

### Later

- The customer still reads "Added for you — detected from your description" on an extra the photos called
  for. This ticket fixed what the business reads; the customer's line is a separate, small change.

## T-189 — Backlog fixes before launch

Built and pushed 19 November 2026. **Deployed by you on 19 November 2026:** migration 45, then the worker
(version `628da7f6`), then the web. `ALERT_EMAIL` is set on the worker (a secret) and on Vercel (Production).

### One setting to add (both places, same value)

- ~~`ALERT_EMAIL`: the address the alerts go to.~~ Done on both (19 November). On the worker: `wrangler secret
  put ALERT_EMAIL --env production`. On Vercel: an environment variable of the same name.
- **To turn alerts off:** remove it from both. With no address nothing is sent. To stop only the check of
  waiting requests, take the `[env.production.triggers]` block out of `apps/worker/wrangler.toml` and deploy
  the worker.

### Legal check before launch

- [ ] **Have the Terms' new section "7. Data processing" read by someone qualified.** I wrote it from what the
  code does. The two things it promises that no page promised before: we tell you "without undue delay" if a
  breach affects your customers' data, and a business can ask for a data-processing agreement at the support
  address. **You will need an agreement ready to send when someone asks.**
- [ ] The same read should cover the list of providers. It now names DocRaptor (PDFs) and Upstash (counting
  requests to stop abuse), which the Privacy Policy had left out. It says the database is held in the EU, as
  the Privacy Policy already did: please confirm that in Supabase.
- [ ] Things the section does not cover, for the same person to decide: transfers of data outside the UK, how
  much notice you give before adding a provider, and audits.
- Text messages are not on the list because they are not offered. If they ever are, a business connects its own
  Twilio account.

### What to look at (after the deploy)

- [ ] **Services → edit a service priced from photos → Test & Publish.** The sample shows a size from the
  service's own range ("Sample total"), or says the price comes from the customer's photos. Never 1 × the rate.
- [ ] **Services:** no "Document type" column and no selector in the editor. Setup, bulk upload and the AI
  draft no longer ask either.
- [ ] **Services → "Add from a template":** the same trade templates as setup, each with a starting price. One
  you already have says "You have this". Adding one opens it at its prices: they are a starting point.
- [ ] **A quote with an extra added from the photos:** the customer's page says "Added for you — from your
  photos" (only on quotes priced since T-188; older ones say "Added for you").
- [ ] **Sign up through a link with tags** (for example `/pricing?utm_source=test&utm_medium=email`), confirm
  the address, then open the admin's list of businesses: the line under the date reads where it came from.
  A business from before this reads "Not recorded".
- [ ] **The first alert.** Nothing has been sent yet: no address is set here. The first real one is the proof.

### How to read where businesses came from

- In the admin area, the list of businesses: one line under each date.
- The stored value is `tenants.signup_source` (campaign tags, the referring site's host, the first page's
  path, the time).

### Not proven

- ~~The billing check (`verify-t180`) did not pass.~~ Run again while preparing the deploy: 108 of 108.
- The alerts have not been sent for real, and the timer has not fired (it exists in production only).
- The admin's list was not opened in a browser.
- The legal wording has not been read by a lawyer.

### Not done

- From your backlog note on the sample price: low / typical / high prices, a switch per quantity, and "Test
  with a photo". You asked for a realistic sample or a plain statement; that is what is built.
- ~~A deploy script for migration 45.~~ Ready: `bash scripts/deploy-migration-45.sh` (tested on a local copy at 44).

## T-190 — The Qolumns logo everywhere, one text box

Built and pushed 19 November 2026. **Deployed by you on 19 November 2026:** the web, then the worker.

### What to look at (after the deploy)

- [ ] **The site:** the drawn wordmark in the header, the phone menu, the footer, sign-in and the dashboard.
- [ ] **The browser tab** shows "Qo"; a link to the site pasted in a chat shows the wordmark on green.
- [ ] **An email to you** (for example a test request): the wordmark above the card. With pictures off, the word
  "Qolumns" in dark bold. Emails to your customers do not have it.
- [ ] **A question on a quote you made:** with choices, the buttons and "Why (for your records)"; "Other" opens
  the answer box instead of the note; a question with no list has the answer box only.

### The app

- The icon and splash reach a phone only in a new build (Expo Go shows neither). The sign-in screen shows the
  wordmark in Expo Go after the next app update.

### Colours (not changed)

- The files' dark green is `#192822` and cream `#F7EBC7`; the design tokens are ink `#1B2823` and butter
  `#F7E9C6`. Close, not equal. Tell me if the tokens should follow the files.

## T-191 — App Store readiness, branded emails, refunds and disputes, Wrangler 4

Built and pushed 19 November 2026. **Deployed by you on 19 November 2026:** the worker (Wrangler 4), then the
web. The app changes reach a phone in the next build.

### Stripe: add two events to the webhook (after the web is deployed)

- [x] **Done by you in the dashboard (19 November):** the live endpoint has the 7 events. The script was not needed.
- (The script way, for reference:) `cd apps/web && npx tsx scripts/stripe-setup-plans.mts --live --dry-run`, then without `--dry-run`. It
  adds `charge.refunded` and `charge.dispute.closed` to the one endpoint and changes nothing else (the signing
  secret stays the same). Or add the two events by hand: Developers, Webhooks, the endpoint, "Add events".
- What they do: a **full refund of the current month's (or year's) payment**, or a **dispute the bank decides
  against you**, ends the plan at once (the subscription is cancelled at Stripe, no new invoice). A partial
  refund, a refund of an older period, an open dispute or a won dispute change nothing.

### App Store: account deletion

- **The app only signs in**; accounts are made on the web. So Apple's rule is met by a clear link: Account →
  "Delete your account" opens qolumns.com/data-deletion (the steps; section 2 is closing an account). The
  dashboard's "Delete account" button, which said "not available during beta", now opens the same page.
- Behind that page a person still does the closing (you, from the email). If Apple asks for deletion inside the
  app, that is a new piece of work.

### App Store: the reviewer's sign-in

- [ ] When you are ready to submit: `npx tsx scripts/create-review-account.mts --prod`. It prints an email and a
  password **once** (it saves them nowhere): put them in App Store Connect, App Review Information, "Sign-in
  required". Run it again with `--new-password` to change the password.
- It makes "Harbor Lane Painting" (US): two services from the trade packs, a free test plan (Pro, no Stripe
  customer: never billed, not revenue), and three sample quotes from invented customers (one waiting for you,
  one sent and opened, one accepted). No model is asked, the worker is not used, nothing is emailed.
- **Google Play's reviewer has its own account (made on production 2026-11-23):** `review@qolumns.com`, also
  "Harbor Lane Painting" (`tnt_933df4745c2265d16be0ebb3`), on Pro as a free test account, with one service
  (Interior Painting) and two sample quotes (one waiting for you, one accepted). Made with
  `npx tsx scripts/create-review-account.mts --prod --email-name=review --one-service`. The password was shown
  once and is saved nowhere; for a new one add `--new-password` to that same command. The App Store account
  above (`app-review@`) has still not been made.
- It was run on the local database only. Not on production.

### App Store: privacy answers ("App Privacy" in App Store Connect)

From the app's code (T-191). **Tracking: No.** No data is used to track people across other companies' apps or
sites; there is no advertising, analytics or crash-reporting kit in the app.

| Apple's category | Collected? | What, exactly | Linked to the user | Purpose |
|---|---|---|---|---|
| Contact Info: Email Address | Yes | the sign-in email; a customer's email the business types in | Yes | App Functionality |
| Contact Info: Name | Yes | a customer's name the business types in | Yes | App Functionality |
| Contact Info: Phone Number | Yes | a customer's phone the business types in (optional) | Yes | App Functionality |
| Contact Info: Physical Address | Yes | the job's address and postcode the business types in | Yes | App Functionality |
| User Content: Photos or Videos | Yes | job photos taken or chosen (photos only, no video; location data is removed: `exif: false`) | Yes | App Functionality |
| User Content: Other User Content | Yes | answers, notes, the "Why" note on an answer, a room scan's measurements (room sizes, no images) | Yes | App Functionality |
| Identifiers: User ID | Yes | the account's id, to sign in | Yes | App Functionality |
| Location | No | the app never reads the phone's location | | |
| Financial Info, Purchases | No | the app sells nothing and shows no prices of plans | | |
| Usage Data, Diagnostics | No | no analytics or crash reports are sent | | |
| Health, Browsing, Search history, Contacts, Sensitive info | No | | | |

- "Data Used to Track You": none. "Data Not Linked to You": none.
- Privacy Policy URL: https://qolumns.com/privacy

### App Store: listing text

- **Name:** Qolumns
- **Subtitle (30 max):** Quotes on site, in your prices
- **Promotional text:** Price a job while you are still on site: from your own price list, with the customer's
  photos and answers.
- **Description:**

  Qolumns is for businesses that use Qolumns to send quotes. Sign in with the account you use on the web.

  On site, start a quote for the customer in front of you: choose the service, add their details, take photos of
  the job and answer the questions your prices need. On an iPhone with LiDAR you can scan a room to measure it.
  The price comes from your own price list, worked out the same way every time; it is never invented.

  Then check it and send it. The customer gets a link to their quote. You see every quote and whose turn it is:
  waiting for you, waiting for the customer, accepted.

  Show your quote link as a QR code so a customer can ask for a quote from their own phone.

  Photos, requests and quotes are kept privately for your business.

- **Keywords (100 max):** quote,estimate,quoting,contractor,trades,painting,HVAC,plumbing,electrician,garage door,on site
- **Support URL:** https://qolumns.com/data-deletion has the support address today. A plain `/support` page would
  be better: say if you want one.
- **Privacy Policy URL:** https://qolumns.com/privacy
- **Category:** Business. **Age rating:** 4+ (no objectionable content).
- Checked against the claims the site may make: no grades, no "exact", no promise that AI sets a price.

### App Store: checked in the app

- No plan price, "upgrade", plan to pick or billing link anywhere in the app. Two places did point at a purchase
  and were changed: the held-request sentence ("Upgrade your plan, then price it" is now "It can be priced when
  your plan has room for it", in the app only), and the server's plan-limit message on "Price it", which the app
  now replaces with its own line. "Your plan is managed on the web" was removed.
- Permission prompts: **Camera** "Take photos of the job so it can be priced, and scan a room to measure it."
  and **Photos** "Choose photos of the job so it can be priced." Two prompts with Expo's default English that the
  app never uses were in the build (microphone, Face ID); both are now off.

### Emails (after the deploy)

- [ ] An email to you: paper background, ink text, juniper button. On an iPhone or a Mac the text is in the site's
  own typeface; Gmail and Outlook show the phone's or computer's own.
- [ ] An email to a customer: in your business's colour (juniper if you never set one). A light colour is used
  for the button only, with dark text on it.
- **Not done:** your business logo in customer emails. They have never had one: logos are private files with
  links that expire, and an email needs an address that works for years. It needs a public logo address, which
  is a decision of its own.

### Not proven

- Refunds and disputes were tested with Stripe stood in for (unit tests); no real refund or dispute was made in
  the sandbox.
- The review account script has not run on production.

## T-192 — Room scan build on your iPhone (free route)

Built and installed on your iPhone 20 November 2026. Nothing to deploy. No code changed.

### Rebuild when the 7 days run out

A free (Personal Team) build stops opening after 7 days. The 7 days are counted from the day Apple made the
signing profile, not from the last build: a rebuild before the profile runs out keeps the old date (seen in
T-202). Xcode needs your Apple ID in Xcode → Settings → Accounts to get a new profile. Plug the iPhone in, unlock
it, and run this one command from the project folder (choose your iPhone when it asks):

```
cd apps/mobile && DEVELOPER_DIR=$HOME/Downloads/Xcode.app/Contents/Developer GEM_HOME=$HOME/.qolumns-pods-sys PATH=$HOME/.qolumns-pods-sys/bin:$PATH LANG=en_US.UTF-8 APP_VARIANT=dev npx expo run:ios --device --configuration Release
```

- What the command relies on, all set up in T-192 on this Mac: Xcode stays in Downloads (if you move it to
  Applications, change the `DEVELOPER_DIR` part to `/Applications/Xcode.app/Contents/Developer`); CocoaPods lives
  in `~/.qolumns-pods-sys`; Apple's WWDR G3 certificate is in your login keychain.
- If the phone says the developer is not trusted: Settings → General → VPN & Device Management → your Apple ID
  under Developer App → Trust.
- The three folders `~/.qolumns-pods`, `~/.qolumns-pods-x86` and `~/.qolumns-pods-x86b` are left over from tries
  that did not work; you can delete them.

## T-193 — Room scan results: sizes, floor plan, 3D model; room scan on Pro

**Deployed by you on 20 November 2026** (worker 68a803c3, then the web). Built and pushed 20 November 2026.
**No migration, no new setting.** The app was rebuilt onto your iPhone in this ticket.

### What changed

- **Room scan is on Pro** (Business keeps it). The Pro card, Pricing's table and Features show it, still marked
  "Coming soon" until the app is released (one flag, as before). No Stripe or price change.
- **After a scan, in the app:** each room's floor, walls (and walls less doors and windows), ceiling height,
  perimeter, a floor plan, the walls and the doors and windows, "View in 3D", "Scan again" and "Remove this room".
- **The quote, in the app, on the dashboard and on the approval page:** a "Room scan" card above the price, the
  same figures. A price line from a scanned quantity says "Measured by room scan: 344.4 sq ft".
- **Your customer:** "Measured on site" on their quote page: each room's floor and wall area, the plan and the 3D
  model (on an iPhone also "Open in AR"). The PDF has the sizes and the plan.
- Sizes are in sq ft and ft for a US business, m² and m otherwise.

### Test on your phone

The app on your phone talks to qolumns.com, which has not got T-193's web part until it is deployed. **Before the
deploy:** the scan result (sizes, plan, "View in 3D", "Scan again") works, and the quote is priced as before,
without its model (the upload address does not exist yet, so the model is left out, as designed). **After the
deploy:** the model goes up with the quote, and the quote screen shows the "Room scan" card.

- [ ] New quote, a service with a room-sized question, scan a room: the sizes and the plan show at once. Tap
  "View in 3D" (the model opens), then "Scan again" (the room is replaced).
- [ ] (After the deploy) Price it, open the quote: the "Room scan" card is above the price; "View in 3D" opens the model.
- [ ] Turn the signal off before pricing: the quote waits and sends with the model when the signal is back.

### After the deploy

- [ ] The dashboard quote page: the card, the plan, "View the room in 3D" turns with the mouse.
- [ ] The customer's link on an iPhone: "Measured on site", the viewer, and "Open in AR".
- [ ] A quote scanned before T-193 still shows its sizes (no plan, no model).

### Not proven

- The model export, the positions on the plan and Quick Look were built for the phone and run only there.
- The browser viewer has not read a real RoomPlan file yet (none here). If one will not load, the block says so
  and the sizes and plan stay.

## T-194 — Room scan that earns its place: scans drive prices, areas, clean walls and plan, 3D viewer, rescan

**Deployed 20 November 2026** (worker 65e8a09b, then the web, estimator-8gu7codfb). The 3D viewer on a live quote was not checked yet: open a scanned quote's link and tap "View in 3D".
**No migration, no new setting.** The app was rebuilt onto your iPhone in this ticket.

### Before you test: your plan

Room scan now needs Pro or Business. After the deploy, a business on another plan is refused a scan, and the app
says "Room scan is part of Pro". Make sure the account you test with is on Pro or Business.

### What changed

- **Each scan is an area** (a room, a floor or the whole house). After a scan the app asks its name (your own earlier
  names are offered) and how many rooms it covers. The room count is the rooms covered, added up.
- **Scans drive prices where you say so:** in a service, on a line charged by a quantity, "When you scan on site, fill
  this from:" (wall area, floor area, wall length, doors, rooms…). Interior painting stays per room. A number you type
  on site still wins, and the app says when it differs from the scan.
- **The card tells the truth:** "These sizes priced the quote: …", or "The price does not depend on these sizes."
- **Walls:** pieces joined, small returns grouped, walls lettered A, B, C… as on the plan; ceiling height is the
  usual wall height, with "Tallest wall" when one is taller. "Wall length" and "Wall length less doors".
- **The plan** is turned square, its labels never overlap, and it opens larger with a tap.
- **Rescan:** on the quote screen, until you approve it, "Scan again" per area and "Add an area"; the quote is priced again.
- **3D:** one viewer everywhere, dark background, framed to fill the view, "Full screen" and "Reset view". No AR.
  In the app, "View in 3D" opens it in an in-app browser.
- **Your customer** sees area names, the plan, the model, and only the sizes that priced the quote.

### Test on your phone

The app talks to qolumns.com. **Before the deploy** the new screens show, but the server is still T-193: the plan
check, the rescan route and the in-app viewer page are not there yet. Test after the deploy:

- [ ] New quote (interior painting), scan your hallway, stairs and living room as one area: name it, set "covers" to 2.
  The walls should be about 9 lettered with small returns grouped, ceiling 8.1 ft with "Tallest wall 12.1 ft".
- [ ] Leave the room count blank: the quote prices 2 rooms and the card says "These sizes priced the quote".
  Type 3 instead: the app says the scan covers 2, and the quote uses 3.
- [ ] Tap the plan (larger), tap "View in 3D" (the in-app browser opens the model; "Reset view", drag, pinch).
- [ ] On the quote, before approving: "Scan again" on the area, then "Add an area"; the price is worked out again.
  After "Approve & send" both buttons are gone.

### Not proven

- A real RoomPlan model in the new viewer (proved with a made-up model of the same shape and part names).
- The in-app browser and the rescan on the device. An area replaced keeps its old model file in storage.

## T-195 — Mini-split, three new templates, "Who it's for"

Built 20 November 2026. **Not deployed.** Web only (no worker change, no migration). To put it live: "deploy T-195", the web.

### Rates to review (all placeholders, marked TODO-OWNER in the templates, USD)

- **Ductless Mini-Split Installation** (HVAC): outdoor unit, first room and startup $3,600; each additional room $2,400;
  larger indoor unit $400 each; upstairs room $250 each; remove the old system $350; wall bracket $180; roof
  mounting $550; longer line run $300. Extras: line set cover $160, condensate pump $220, new dedicated circuit $480.
  Site visit suggested above $15,000.
- **Junk Removal:** a few items $95; quarter truck $150; half $280; three-quarter $400; full $520. Inside, ground
  floor $30; upstairs or basement $60. Mattress $40 each; fridge, freezer or AC unit $60 each. Minimum $95.
- **Pressure Washing:** driveway $120 / $180 / $260; patio or deck $90 / $140 / $200; siding $320 / $520; walkways
  $60. Minimum $150. Extras: sealing prep $80, gutter face brightening $90.
- **Fence Installation:** per foot at 6 ft: wood $32, vinyl $42, chain link $22; 4 ft is 15% less; gate $350 each;
  old fence removal $5 per foot; sloped ground +10% (of the fence run). Site visit suggested above $8,000.

### Could not be done as data only (needs an engine change; not made)

- "Site visit suggested when an answer is Not sure" (mini-split, fence): a site visit can only be suggested always,
  below a confidence, or above an amount. The amount rule is set; a "Not sure" answer prices as the other answers do.
- "1 to 5 rooms" and "None as the default choice": a question has no minimum, maximum or default. The help text
  says "From 1 to 5"; "None" is the first choice, and a surface left blank is not priced.

## T-196 — "Won through Qolumns", phone notifications, small fixes

Built 21 November 2026. **Not deployed.** To put it live: "deploy T-196": **migration 46 first**
(`bash scripts/deploy-migration-46.sh`), then the worker, then the web. The app reaches your phone by a rebuild
(the T-192 command, unchanged).

### Nothing to do now

- The dashboard panel and the app's "Won this month" line work as soon as it is deployed. Your business's time
  zone is picked up by itself the first time you open the dashboard (or the app) after the deploy, and kept.
- Your dev build (`APP_VARIANT=dev`, the free Personal Team) builds and runs as before. Its Account tab says
  "Notifications: Available in the App Store version". It never asks for permission and never registers the phone.

### For notifications, once the Apple Developer account exists

Notifications cannot be tested before this: Apple gives the push entitlement only to a paid account.

- [ ] **Apple Developer account** ($99 a year), as in T-184 (b).
- [ ] **Link the app to Expo:** in `apps/mobile`, `npx eas login`, then `npx eas init`. This writes the project id
  into `app.json` (`extra.eas.projectId`). Commit that change. Without it the App Store build shows
  "Available in the App Store version" too.
- [ ] **Let Expo make the push key:** `npx eas credentials` → iOS → production → "Push Notifications: Set up".
  Expo creates an APNs key in your Apple account and keeps it. Nothing is added to Vercel or Cloudflare for this.
- [ ] **Build without `APP_VARIANT`:** `npx eas build --platform ios --profile production` (or `preview` for
  TestFlight testers). That build has the push entitlement; the dev build never does.
- [ ] **Test on your phone** (TestFlight build, signed in as your business):
  1. Open the app. On the Quotes tab it asks "Turn on notifications?" with one line saying what you get. Turn on,
     then allow on the phone's own question.
  2. Account → Notifications shows three switches, all on.
  3. From another device, send a request through your quote link. Expect "New request from (name): (service)".
  4. Accept that estimate on its page. Expect "(name) accepted your estimate: (total)".
  5. On another estimate, use "Ask a question". Expect "(name) asked a question about their estimate".
  6. Tap a notification: it opens that quote.
  7. Turn one switch off and repeat its step: nothing arrives. The other two still do.
  8. In the phone's Settings, turn notifications off for the app: the three switches read "Turned off in your
     phone's settings".
- [ ] **Optional:** if you turn on "enhanced security for push notifications" in the Expo account, add the
  access token it gives you as `EXPO_ACCESS_TOKEN` in Vercel and as a worker secret
  (`npx wrangler secret put EXPO_ACCESS_TOKEN`). Not needed otherwise.
- [ ] **Android (its own ticket):** the notification channel ("Requests and estimates") is already made by the
  app, and the server already posts to it. That ticket needs a Firebase project and its key given to Expo
  (`npx eas credentials` → Android); no code here changes.

### Decisions I made that you may want to change

- **The four stat cards on Home go away once the panel shows.** The panel is then the one home for requests,
  estimates sent, accepted and their value (you asked for no figure twice). Before the first accepted estimate
  Home is exactly as it was. "Where your quotes stand" still shows "Accepted, in the last 30 days": it is the
  status board, with a different period, and I left it.
- **The four steps count what happened this month**, each by its own date, the way Home has always counted (a
  request by when it arrived, an acceptance by when it was accepted). So "Accepted" is the same number as the
  headline's jobs. A share between two steps is left out when it cannot be said (nothing to divide, or more
  arrived than left, which a job requested last month and accepted this month can cause).
- **A quiet month:** when there is nothing won yet the headline reads "No jobs won yet this month", and the row
  of steps is left out when all four would be 0.
- **On-site only:** the line reads "$3,200 from 2 estimates you made on site." without "Plus", since nothing
  stands above it. In a month with no accepted on-site estimate that business sees no panel (and its stat
  cards), because the ticket asked for no empty panel.
- **"New request" also notifies for a request saved at the plan limit and one that could not be priced**: both
  are customers' requests, and both already email you. Still once per request.
- **A request that needs the customer's answers first notifies when it is priced**, which is when its email goes.
- **A customer accepting or asking about an estimate you made on site does notify.** Only the "new request"
  notification leaves out estimates you made yourself.

### Left as it is

- **"$40 × 2 items" on the mattress line.** The plural is made by the pricing engine's label rule
  (`unitWords`), which keeps a word ending in "s" as it is, so "mattress" would read "2 mattress". A template
  cannot carry its own plural as data; that needs an engine change, which this ticket did not make. One line
  in that rule ("ss" takes "es") would fix it for every business: say the word and I will do it as its own change.
- **No setting to change the time zone.** It is kept the first time and not asked for. A business that moves
  would need it set by hand; a Settings field is a small later ticket.

## T-197 — Help button, problem and estimate reports, feature requests, support inbox

Built 21 November 2026. **Not deployed.** To put it live: "deploy T-197": **migration 47 first**
(`bash scripts/deploy-migration-47.sh`), then the worker, then the web.

### Nothing to set

- No new setting, no new provider, no new queue. The alerts use the `ALERT_EMAIL` you set in T-189 (worker and
  web). Replies, "Fixed" and "Shipped" go out through Postmark as the other emails to a business do.
- After the deploy: **Admin → Support** is the inbox. The number beside it is what is new.

### To try once it is live (as Bluum, then as yourself)

- [ ] In the dashboard, press **Help** (above Sign out). Send a problem; then open a quote and use "Report a
  problem with this estimate" at the bottom of the page.
- [ ] In **Admin → Support**, open the report: the AI's sorting and the draft fix ticket should be there within
  about half a minute. Reply to it; the dot appears on Bluum's Help item, and the reply arrives by email.
- [ ] "Set to fixed…" shows the email and how many businesses get it. Nothing is sent until you confirm.
- [ ] Suggest a feature from two businesses in the same words: the second is offered the first.

### Decisions I made that you may want to change

- **The dot is per business**, not per user: one person opening the report clears it for everyone there.
- **A reply from the business on a closed report sets it to "New" again.**
- **The inbox opens on what is open** (New, Looking into it). "Any status" shows the rest.
- **The daily summary** goes 24 hours after the last one, when something is new. It has no fixed hour.
- **A new feature request is not offered to other businesses until it has a plain title** (the AI writes one in a
  few seconds; until then it is the first business's own words). If the AI could not title one, the inbox says
  so on the request and you can give it a title yourself.

### Not proven here

- **No email was sent.** This Mac has no Postmark token, so replies reached the Help panel only. The emails'
  words, who gets them and "once" are unit tests; their look is in `.checks/t197/email-*.png`.
- **The queue path.** Locally a support job runs straight after the worker answers; in production it goes on the
  quote queue. The branch that takes it off the queue is covered by a unit test, not by a real queue.
- **A screenshot shown in the inbox** was not looked at: the check sends reports without one. The upload is the
  dashboard's existing route.

### Later

- "Ask Qolumns" (T-198) has its place in the Help panel and nothing on the screen yet.
- Support from inside the on-site app.

## T-198 — Ask Qolumns (the help assistant), the help guide, and small fixes

Built 21 November 2026. **Not deployed.** It sits on top of T-197, which is also not deployed. To put both live:
"deploy T-197 and T-198": **migration 47, then migration 48** (`bash scripts/deploy-migration-48.sh`), then the
worker, then the web.

### Nothing to set

- No new setting and no new provider. The assistant uses the model key the web app already has
  (`GEMINI_API_KEY` on Vercel); the model is `help_answer` in `ai-models.json` (`AI_MODEL_HELP_ANSWER` overrides
  it). The draft reply is `support_reply`, in the worker (`AI_MODEL_SUPPORT_REPLY`).

### What it costs

- Every question is sent with the whole help guide (about 140,000 characters, roughly 36,000 tokens). At the
  registry's price for the model that is **about 3 cents a question**, and at most 60 questions a day for one
  business. Answers took 3 to 4 seconds here. If that is too much, the guide can be sent in part (the entries
  that match the question); the code for that is there and is used by itself once the guide outgrows its budget.

### To try once it is live

- [ ] Press **Help**. Ask "How do I add a service?" and press "Open Services" under the answer.
- [ ] Open a quote and ask "Why is this estimate so high?". It should name the line and the rate from that
  quote, and nothing about the customer.
- [ ] Ask something it cannot know ("Can I change the font on my quote page?"). It should say "I’m not sure
  about that." Press "Send this to the Qolumns team", then look in **Admin → Support**: the report is there as a
  how-to question with a draft reply, and the question is under **Questions**.
- [ ] On the report, press "Use this reply": the draft goes into the reply box. Nothing is sent until you press
  "Send reply".

### The help guide is now part of every ticket

- `Docs/help` is what the assistant answers from. CLAUDE.md says: when a ticket changes what a business sees or
  can do, update Docs/help in the same ticket (then `pnpm help:build`). A unit test fails if a dashboard page has
  no entry, a link is dead, a plan fact is typed by hand, or something not live is described as live.
- **Please read the guide once.** It was written from the code, not from using the product as a customer would.
  Where the product does something odd today, the guide says what it does (list below), so a wrong line in the
  guide is a wrong answer from the assistant.

### Decisions I made that you may want to change

- **"Not sure" shows only our sentence.** Whatever else the model wrote is thrown away, so a guess can never
  follow "I’m not sure about that."
- **It says "Qolumns does not do that" only for things the guide lists as not offered** (text messages, taking
  payment, invoices, booking a job, a second login, marking a job won yourself). For anything else the guide
  does not mention, it says it is not sure. Add to that list in `Docs/help/14-common-problems.md`.
- **Questions are kept with customer details already taken out**, so you read "[customer]" where the business
  typed a name.
- **A day of answered questions alone sends you no summary email**; one the assistant could not answer does.
- **`/app/sms` is not in the guide** (it is not in the menu). The guide says quoting by text message is not
  offered.

### Found while writing the guide (not changed in this ticket)

**Almost all of these were fixed in T-201 (24 November 2026).** Each line says what happened to it; the number is
the item in the T-201 ticket. What is still open is at the end.

- **Services**
  - [x] Questions were saved only for a service started from a description, a template or an import. **Fixed
    (5):** saved for every service.
  - [x] Changing a question's "Label" broke the price lines that used it. **Fixed (6).**
  - [x] "Regenerate" overwrote questions, price lines and add-ons without asking. **Fixed (7):** it asks first
    and names what is replaced.
  - [x] "Describe your pricing" silently kept at most 10 lines and 10 questions. **Fixed (8):** it says what was
    left out.
  - [x] The amount boxes showed "$" whatever the currency. **Fixed (9).**
  - [x] A fixed line ticked "Only include when…" with no question was never charged. **Fixed (10):** it cannot
    be saved.
- **Setup and templates**
  - [x] Opening your own quote link ticked "Share your quote link". **Fixed (11).**
  - [x] "Add" from a template switched the service on at once with example prices. **Fixed (12):** added
    switched off, with a note.
  - [x] Switching every service off sent Home back to setup. **Fixed (13).**
  - [x] There was no change-password in Settings. **Fixed (14).**
  - [x] There was no test estimate after setup. **Fixed in T-202 (3):** "Try it yourself", from setup and from
    Home.
- **Quote link and estimates**
  - [x] "Preview on a demo page" opened a developer page. **Removed (15).**
  - [x] The Advanced tip said "Go to Pricing Rules", which is not a page. **Fixed (16).**
  - [x] An estimate sent automatically told the customer the business "will review and confirm it". **Fixed (17).**
  - [x] "Hold until I approve" promised no price but showed a low and high figure. **Fixed (18).**
  - [x] A request that could not be priced had no "try again". **Fixed (19).**
  - [x] "Pricing trace" showed raw data under "Extracted Signals". **Fixed (20):** "What Qolumns understood", in
    readable lines. It is still under "More" only, as you asked.
  - [ ] There is no way to mark a job won or lost. **Backlog** (item 14 at the top of this file).
  - [x] Nothing ever sets "Paid". **"Paid" is hidden (25)** until payments exist.
- **Follow-up**
  - [x] One automatic reminder after three days, with no switch. **Fixed (4):** a switch in Settings.
  - [x] The WhatsApp page showed "Connect WhatsApp" with no "Coming soon" mark. **Fixed (21).**
- **Analytics**
  - [x] "Total Quotes" included setup tests. **Fixed (22).**
  - [x] "Conversion Rate" left declined quotes out. **Fixed (23).**
  - [x] "Quotes Viewed" dropped opened-then-declined. **Fixed (24).**
  - [x] "Paid" was always zero. **Hidden (25).**
  - [ ] There is no date range. **Backlog** (item 15).
  - [x] There was no way to stop sharing benchmarks. **Fixed (26):** a switch in Settings.
- **Settings and billing**
  - [x] Saving "Quote Template" switched customer acceptance back on. **Fixed in T-200.**
  - [x] "Default Terms & Conditions" was saved but printed nowhere. **Fixed (27).**
  - [x] The Quote Template tick boxes changed only the PDF. **They now say "PDF only" (28).**
  - [x] "County/State" service area was never checked. **Fixed (29),** for US businesses, by state.
  - [x] The Branding page said "Growth and Pro" remove the badge. **Fixed (30).**
  - [x] The badge came back during a payment retry. **Already right since T-199 (31);** now held by tests.
  - [x] Requests saved without a price were not priced after a plan was bought. **Fixed (32).**
  - [x] After a plan ends, the free allowance counted every quote ever priced. **Fixed (33).**
  - [x] Customer emails always said "Powered by" and never carried the logo. **Fixed (34).**
- **Home**
  - [x] "Accepted this month" and the panel's Accepted step counted different things. **Fixed (35).**

**After T-202:** the test estimate, "Clear" asking first, the share tick and the payment-failed email are
fixed (the T-202 section at the end of this file). "Pricing trace" stays under "More", as you decided. Marking
a job won or lost, a date range on Analytics and changing the account email are in the backlog.

### The app on your iPhone

- The estimate report is in the app's code. I tried to rebuild onto your iPhone: it is paired, but the build
  stopped because the phone was locked ("may need to be unlocked"). Plug it in, unlock it, and run (the same command as
  T-192):

```
cd apps/mobile && DEVELOPER_DIR=$HOME/Downloads/Xcode.app/Contents/Developer GEM_HOME=$HOME/.qolumns-pods-sys PATH=$HOME/.qolumns-pods-sys/bin:$PATH LANG=en_US.UTF-8 APP_VARIANT=dev npx expo run:ios --device --configuration Release
```

- The app talks to the live site, so "Report a problem with this estimate" works on your phone only once T-197
  and T-198 are deployed. Until then the card shows and sending says it could not be sent.

### Not proven here

- **The assistant on Vercel.** It ran here against the development server. An answer that arrives piece by piece
  through Vercel, and the 20-second limit inside Vercel's own limits, have not been seen.
- **The app on a real phone.** I saw it in the iPhone simulator against the local stack (three pictures in
  `.checks/t198/app-*.png`), not on your phone.
- **No email was sent** (no Postmark token on this Mac): the daily summary's new line is a unit test.
- **The 90-day deletion** ran against a database held in memory, not on a real timer.
- **The model varies.** It scored 33 of 33 in the last run; the check passes at 85% and prints every wrong
  answer word for word, so read that part of a full run's log.

## T-199 — The free start works like Pro, on-site quotes need Pro, own address on Pro

Built 22 November 2026. **Not deployed.** It sits on top of T-197 and T-198, which are also not deployed. To put
all three live: "deploy T-197, T-198 and T-199": **migrations 47, 48, then 49**
(`bash scripts/deploy-migration-49.sh`), then the worker (for T-197 and T-198; T-199 did not change it), then
the web.

**A business's own address stays off after that deploy.** Nothing is offered in the dashboard and the site says
"Coming soon" beside it, until you do "Switching the addresses on" below. Everything else in this ticket (the
free start, the app's rule, the new wording) is live with the web deploy.

### What changes for businesses the moment the web is deployed

- **Every business with no subscription and free quotes left gets Pro's features**: WhatsApp quoting (once that
  is live), on-site quotes and room scan in the app, no "Prepared with Qolumns" badge. Home tells them: "You're
  trying everything in Pro. N free quotes left."
- **A business on Starter, or with no plan and no free quotes left, cannot start a quote in the app.** Before,
  the site said the app was for Pro and Business but the server never checked: any signed-in business could
  start one. Now anyone can sign in and use the rest of the app, "New quote" shows "On-site quotes are part of
  Pro" for these businesses, and the server refuses too. (The app is in no store, so no business is using it.)
- **The badge:** a free-start business's estimates lose the "Prepared with Qolumns" line while its free quotes
  last, and get it back when they are used up, unless it is then on Pro or Business.

### The deploy script prints who holds a reserved name

- `deploy-migration-49.sh` prints `holders` before and after: every business whose quote-link name is one of
  the reserved names. **Expected: only `example-home-services`** (the public demo; its name is reserved for it).
  If another business is listed, tell me: nobody is renamed, their link keeps working, and they simply could not
  choose that name again.
- I ran the script whole against a local copy at migration 48, and again at 49. I could not read production.

### One thing to look at in Cloudflare first

- [x] **Looked at on 27 Nov 2026: the only subdomains were `www` and `pm-bounces`, both already reserved.**
  Open **Cloudflare → qolumns.com → DNS → Records** and read the names of every record. I could not read
  this list (the read was refused here). From public DNS I found two subdomains, `www` and `pm-bounces`, and
  both are reserved. **If you see any other subdomain there, tell me its name before switching the addresses
  on**, so I can reserve it: otherwise a business could choose it as its address.

### Switching the addresses on (when you want them; about 15 minutes; no cost)

Cost check: a proxied wildcard record, its certificate (the zone's own, which covers `*.qolumns.com`) and the
Worker are all on Cloudflare's free plan. The limit is **100,000 Worker requests a day**; one view of a quote
page is about 11, so roughly 9,000 page views a day across every business's address. Vercel needs no change.

Do these in order. Each step is safe to stop after.

**Steps 1 to 7 done by the owner on 27 Nov 2026 (ticked in T-207). The addresses are on.** What was done:

- the wildcard record `AAAA` `*` → `100::`, proxied, was added;
- the `qolumns-addresses` Worker was deployed, with its key;
- the same key was set on Vercel;
- the bucket's CORS list includes `https://*.qolumns.com`;
- `NEXT_PUBLIC_OWN_ADDRESS_HOST=qolumns.com` was set and the web redeployed;
- the checks passed: a made-up address forwards to `qolumns.com` keeping the path, and `www` and `qolumns.com`
  are unchanged.

"To test with one business" below is done too: the Bluum test passed on 27 Nov 2026.

- [x] **1. Make a key** and keep it for steps 2 and 3: `openssl rand -hex 32` (done 27 Nov 2026)
- [x] **2. Deploy the addresses Worker and give it the key:** (done 27 Nov 2026: `qolumns-addresses` deployed, with its key)

```
cd apps/worker && pnpm deploy:addresses
npx wrangler secret put ADDRESS_PROXY_KEY -c wrangler.addresses.toml --env production
```

  The first command creates a Worker named `qolumns-addresses` with the route `*.qolumns.com/*`. It is separate
  from the job worker (`estimator-worker`) and touches nothing of it. The second asks for the key: paste it.
- [x] **3. Vercel → estimator-web → Settings → Environment Variables (Production):** add `ADDRESS_PROXY_KEY` with
  the same key. Do not redeploy yet. (Done 27 Nov 2026: the key is set on Vercel.)
- [x] **4. Add the DNS record** (Cloudflare → qolumns.com → DNS → Records → Add record). Done 27 Nov 2026: wildcard
  `AAAA` `*` → `100::`, proxied.

  | Field | Value |
  |---|---|
  | Type | `AAAA` |
  | Name | `*` |
  | IPv6 address | `100::` |
  | Proxy status | **Proxied** (orange cloud) |
  | TTL | Auto |

  `100::` is Cloudflare's own placeholder for "a Worker answers this, there is no server behind it". The record
  must be proxied: a grey cloud would make every address fail. `www` and `pm-bounces` keep their own records,
  which win over the wildcard. If `www` is itself proxied (orange cloud), the Worker answers it with a redirect
  to the same page on `qolumns.com`, which is where `www` goes today.
- [x] **5. Let the storage bucket take photos from the addresses:** (done 27 Nov 2026: the bucket's CORS list
  includes `https://*.qolumns.com`)

```
bash scripts/deploy-t174-settings.sh cors
```

  A customer's photo goes from the page straight to the storage bucket, and the bucket only accepts pages it
  knows. This adds `https://*.qolumns.com` to the list (it prints the list when done; the four addresses it had
  stay). **Without this step a customer on an address cannot add a photo.** `--dry-run` first shows what it
  would send.
- [x] **6. Check before any business sees it:** (done 27 Nov 2026: a made-up address forwards to `qolumns.com`
  keeping the path; `www` and `qolumns.com` are unchanged)
  - `https://nobody-here.qolumns.com` lands on `https://qolumns.com`.
  - `https://nobody-here.qolumns.com/login` lands on `https://qolumns.com/login`.
  - `https://www.qolumns.com` and `https://qolumns.com` open the main site as before, and an email still sends
    (pm-bounces is Postmark's).
- [x] **7. Switch it on:** in Vercel add `NEXT_PUBLIC_OWN_ADDRESS_HOST` = `qolumns.com` (Production), then
  redeploy the web (this value is built into the pages, so it needs a deploy, not only a save). (Done 27 Nov
  2026: set, and the web redeployed.)

### To test with one business (Bluum, on Pro), after step 7 (done: the Bluum test passed on 27 Nov 2026)

- [x] Home shows "Choose your own address" with the box filled with Bluum's quote-link name. Type `www`: "can't
  be used". Type a name: "… is free".
- [x] Press "Choose this address", read the confirm step, press "Use ….qolumns.com".
- [x] The Quote link page now shows the address first and "Also works" with the old link. Scan the QR code: it
  opens the address.
- [x] Open the address on your phone. The address bar keeps it. Send a request **with a photo**: the photo
  uploads, and the estimate opens on the same address. (If the photo will not upload, step 5 was missed.)
- [x] Open `https://<the address>.qolumns.com/app`: it goes to `https://qolumns.com/app`.
- [x] Open the old link (`qolumns.com/quote/<name>`): it still works.
- [x] **Admin → Tenants:** Bluum's row shows its address, with the change box. You do not need to change it.
- To see the forward: a test business on Starter with an address (set by you in Admin) opens its quote link
  instead, and the address bar changes to `qolumns.com/quote/…`.

To switch the addresses off again: remove `NEXT_PUBLIC_OWN_ADDRESS_HOST` in Vercel and redeploy. Every address
then forwards to the main site within about a minute, and every quote link keeps working. Nothing is lost.

### Decisions I made that you may want to change

- **Addresses are off until you switch them on** (one setting), so no business is ever shown an address that
  does not open.
- **A business that has ever had a subscription never goes back to the free start**, even with free quotes
  left. Cancelling gives no Pro features.
- **A failed read means "no Pro features"** for that one request (the opposite of the quote limit, which lets
  the quote through). A customer's request is still always priced.
- **Starter's line about the address is on the Quote link page only.** A business with no plan at all sees the
  usual "pick a plan" flow, not this line.
- **An address your admin change removes or replaces is held for 90 days**, also from the business that had it
  if it is deleted.
- **In the app, a failed payment now reads** "A payment for your account did not go through. Your quotes keep
  running while it is tried again." The old line told them to update their card, which the App Store rule does
  not allow. The dashboard still says it with its button.
- **A business with no plan and no free quotes left** used to get an on-site quote "saved, not priced". It is
  now refused before anything is saved.

### The app on your iPhone

- The phone showed as "unavailable" to this Mac (not plugged in, or locked), so I did not rebuild. Plug it in,
  unlock it, and run (the same command as T-192):

```
cd apps/mobile && DEVELOPER_DIR=$HOME/Downloads/Xcode.app/Contents/Developer GEM_HOME=$HOME/.qolumns-pods-sys PATH=$HOME/.qolumns-pods-sys/bin:$PATH LANG=en_US.UTF-8 APP_VARIANT=dev npx expo run:ios --device --configuration Release
```

- The app talks to the live site. Until T-199's web is deployed, the live server says nothing about on-site
  quotes, so the new build opens the form as before for every business. Bluum is on Pro, so you will not see the
  new screen on your phone unless you sign in as a Starter test business after the deploy.

### Not proven here

- **The addresses on the real domain.** I ran the Worker on this Mac (`<name>.localhost:8799`) against the local
  site, in a real browser: the form, a request sent without a photo, the customer's question page on the same
  address, no cookie set, and the dashboard path sent to the main address. The forward when a plan ends is a
  unit test and a curl check, not a browser run. Cloudflare's route, the wildcard
  record and its certificate have not been seen working, and neither has Vercel answering the Worker's requests
  at volume.
- **A photo added on an address.** On this Mac the upload from a local address was refused by the storage
  bucket, which is what its rule says today. Step 5 adds the addresses to that rule; I could not run it (it is
  your setting) and so have not seen a photo go through on an address. The test list above has you try it.
  The room scan's 3D viewer on an address needs the same step.
- **The human check (Turnstile) on an address.** Its key is for `qolumns.com`, which by Cloudflare's rules
  covers its subdomains, and a check that does not run never blocks a customer (T-178). Not seen on the real
  domain.
- **What Cloudflare does past 100,000 requests in a day.** By its documentation the addresses stop opening until
  the next day (UTC) and the quote links are unaffected. Not tried.
- **The Cloudflare DNS list** (above).
- **The app on a real phone.** I saw the "On-site quotes are part of Pro" screen in the iPhone simulator against
  the local stack (`.checks/t199/app-onsite-part-of-pro.png`).
- **The billing webhook bringing the card back after an upgrade** is a unit test, not a real Stripe upgrade.

---

## T-200 — Android app for Google Play (internal testing), plus small fixes

**Built, not deployed.** Part B needs the **web** and the **worker** deployed (the worker because the daily
support email is sent by it). No migration. The Android app talks to the live site as it is today.

### The Android bundle

- **File:** `apps/mobile/build/qolumns-android-1.aab` (git-ignored). Package `com.qolumns.app`, version 0.1.0,
  version code 1, target Android 16 (API 36, what Google Play asks of a new app since 31 Aug 2026).
- **Upload it by hand:** Play Console → your app → Testing → Internal testing → Create new release → upload the
  file. When it offers **Play App Signing**, accept: Google then holds the app's signing key, and the key this
  bundle is signed with is only the "upload key".
- **The upload key is kept by Expo** (project `@billiom/qolumns`), made when the build ran. You never handle it.
  To keep your own copy: `cd apps/mobile && npx eas-cli@latest credentials` → Android → production → Download.
- **The next build:** `cd apps/mobile && npx eas-cli@latest build -p android --profile production`. The version
  code goes up by one by itself (Expo keeps the number; `versionCode` in `app.json` is only the starting point).
  Play refuses a version code it has already seen.
- `eas submit` was not run and nothing was sent to Google.

### What I set up on Expo (you chose the billiom account)

- **The project** `@billiom/qolumns`. Its id is in `app.json` (`extra.eas.projectId`) and `owner` is `billiom`.
- **One environment variable** in its "production" environment: `EXPO_PUBLIC_SUPABASE_ANON_KEY` (the public
  anon key the site already sends to every browser), so the key is not in the repository. The two server
  addresses are in `eas.json`.
- **Cost:** Expo asked for no payment and I added no card or plan. I did not look at which plan the billiom
  account is on. A free Expo account has a monthly allowance of builds and waits longer in the queue; when the
  allowance runs out Expo refuses to build rather than charge. One build was cancelled while still queued (it
  would have been version code 2).
- **This also gave the iPhone app its project id.** The App Store build (not the dev build on your phone) will now
  try to register for notifications, which is the step T-196 was waiting for. Nothing changes on your phone today.

### Android notifications

Off in this bundle, quietly: the app never asks for the permission, and Account → Notifications says "Not in
this version of the app yet". The code is ready (the "quotes" channel in the brand colour, the Android 13
permission asked at the same moment as on iPhone, the status-bar icon). To switch them on:

- [ ] **Create a Firebase project** at console.firebase.google.com (free; Google Analytics is not needed).
- [ ] **Add an Android app** to it with the package name `com.qolumns.app`, exactly. Skip the SHA-1 box.
- [ ] **Download `google-services.json`** and put it at `apps/mobile/google-services.json`.
- [ ] **Nothing to edit in `app.json`.** `app.config.js` sets `android.googleServicesFile` itself when the file is
  there. (A fixed line in `app.json` would break every build made before the file exists.)
- [ ] **Get the file to the build.** Either commit it (Google says it holds identifiers, not secrets), or keep it
  out of git and give it to Expo instead:
  `cd apps/mobile && npx eas-cli@latest env:create --environment production --name GOOGLE_SERVICES_JSON --type file --value ./google-services.json --visibility sensitive`
  If you choose the second, add `google-services.json` to `apps/mobile/.gitignore`.
- [ ] **Give Expo the sending key (FCM V1).** Firebase console → Project settings → Service accounts → "Generate
  new private key". That JSON **is** a secret: never commit it. Then `cd apps/mobile && npx eas-cli@latest
  credentials` → Android → production → Google Service Account → "Manage your Google Service Account Key for Push
  Notifications (FCM V1)" → upload the JSON. Delete it from Downloads afterwards.
- [ ] **Build again** (the command above) and upload the new bundle.
- [ ] **Test** as in T-196's list: the question on the Quotes tab, three switches, a request, an acceptance, a
  customer's question, a tap opens the quote, a switch turned off, and the phone's own setting turned off.
- `eas init` is done (see above); it is not a step for you any more.

### Go through this on an Android phone (nothing here has run on Android)

This Mac has no Android SDK, no Java and no emulator, and I did not install any. So the Android side is checked
by reading the code, by unit tests, and by generating the Android project and reading its manifest. Install the
internal-testing build and check:

1. **The icon** on the home screen (round, squircle): the "Qo" mark is whole. **The splash**: the wordmark on the
   light background.
2. **Sign in.** Tap "Password": both fields and "Sign in" stay above the keyboard.
3. **Quotes tab.** The tab bar clears the navigation bar; the raised "New quote" button is whole. Try it with
   gesture navigation and with the three buttons (Settings → System → Navigation mode).
4. **A quote.** Photos open full screen and swipe. Answer a question and type a note: the field stays above the
   keyboard. On an accepted quote, type a final invoice: the same.
5. **A quote scanned on your iPhone.** Its "Room scan" card shows the sizes and the floor plan. There is no "View
   in 3D", "Scan again" or "Add an area".
6. **New quote.** Take a photo (Android asks for the camera once) and choose one from the gallery (Android's own
   picker, no permission question). No "Room scan" card on the questions step. Press the phone's **back**: it goes
   back one step; from the first step it goes to Quotes; the quote is still there as "Carry on". Do not press
   "Price this job" unless you mean to send a real request to the live site.
7. **Starter test business** (Texas Painters Test is on Starter): "New quote" shows "On-site quotes are part of
   Pro" with one "OK".
8. **Dark mode** on the phone: the app stays light and every word can be read.
9. **A link:** `qolumns://quote/<a quote id>` opens that quote (from a note, or
   `adb shell am start -a android.intent.action.VIEW -d "qolumns://quote/<id>"`).
10. **Account → Notifications** says "Not in this version of the app yet".

Tell me what looks wrong and I will fix it against what you saw.

### Differences from the iPhone app, by decision

- **No room scan.** (The 3D button was hidden in this first bundle. **T-201 switched it on:** bundle 2 opens the
  3D page in the phone's browser. See the T-201 section.)
- **No pinch-to-zoom** on a photo or on the enlarged floor plan (that zoom is the iPhone's own). They open full
  screen at the screen's width.
- **Android's storage permission** is declared for Android 12 and older only, because Android 9 and older will
  not open the camera without it. The Play Console may list it. Microphone, reading storage, "draw over other
  apps", "run at start-up", fingerprint, launcher badges and the install referrer are removed. What the bundle
  declares: camera, notifications, vibrate, internet, network state, wake lock and Google's push receive
  permission (the last two are for notifications), and that storage one.

### Part B: what changed for businesses, and three decisions to confirm

- **Business is no longer offered.** Pricing and the billing page show Starter and Pro, centred. A business
  already on Business keeps it and sees it on its billing page as "Current Plan". Lines that named the plans
  with a feature now say "Pro".
- **Saving "Quote Template" keeps customer acceptance as the business set it.**
- **The daily support email's subject says what needs you**, for example "Qolumns support: 2 problem reports and
  1 feature request need you". **Decision:** on a day with nothing new, no email is sent at all (T-197's rule),
  so "Nothing new today" is written but never sent. Say if you want an email on quiet days.
- **Ask Qolumns asks back** for a one-word or unclear question: "Do you mean one of these? If not, tell me a
  little more." with two or three buttons. It is not counted against the day's limit. **Decision:** an ask-back
  is not stored, so it does not appear in Admin → Support → Questions (storing it needs a migration).
- **The log-in page is the form alone.** **Differs from the ticket:** the sign-up page never had the sample
  estimate card (T-165 put it on log-in only), so there was nothing to keep there. Say if you want it added.

### Still to do, yours

- [ ] Upload the bundle to internal testing and go through the list above.
- [ ] Deploy the web and the worker for Part B when you are ready (no migration).
- [ ] The Firebase steps, when you want Android notifications.
- [ ] When the Android app is public, tell me: the help guide still says "There is no Android app"
  (`Docs/help/08-mobile-app-room-scan.md`), which is right while it is in internal testing only.
- [x] ~~`brand/*.ai` (four Illustrator files) are still not committed.~~ Decided 24 Nov: they stay on your
  Mac; `brand/*.ai` is in `.gitignore`.

## T-201 — Android fixes, the reminder switch, and the oddities found in T-198

**Built, not deployed.** It sits on top of T-197 to T-200. To put it live: **migration 50 first**
(`bash scripts/deploy-migration-50.sh`), then the **worker**, then the **web**. The migration is safe under the
code that is live today.

### The Android bundle

- **File:** `apps/mobile/build/qolumns-android-2.aab` (git-ignored). Version 0.1.0, **version code 2**, same Expo
  project (`@billiom/qolumns`) and upload key as the first.
- **Upload it by hand** to Play's internal testing, as before. `eas submit` was not run; nothing was sent to Google.
- **What is new in it:**
  - Play should stop leaving out tablets, Chromebooks and headsets: the manifest says a portrait screen is not
    required. I also said the same for the back camera and autofocus (the camera permission implies both, and a
    Chromebook often has a front camera only). On a device with no camera, "Take a photo" opens the gallery.
    Say if you want the camera lines taken out again.
  - **"View in 3D" on Android.** It opens the 3D page in the phone's browser (the iPhone shows it inside the
    app). The button shows only if the phone can open a web address.
- **What I saw and did not see:** the 3D page drawing a model in Chrome's engine set up as a Pixel 7 (picture in
  `scripts/android-check/android-3d-viewer.png`, git-ignored), from a sample model. **Not** on an Android phone,
  and not with a model from a real scan in that set-up.
- [ ] **On your Android phone:** open a quote scanned on your iPhone, press "View in 3D". The browser should open
  and draw the room; turn it with a finger. If it does not, tell me what you see and I will hide the button again.
- [ ] In Play Console, after uploading: the device catalogue should now list tablets and Chromebooks.

### The reminder switch (item 4)

- **Settings → "Reminder to the customer"**, on for everyone. Untick it and no reminder is sent for that
  business, including for estimates already sent.
- **Two things differ from the ticket:**
  - The reminder is sent by the **web app's daily job** (Vercel Cron), not the worker. Nothing to do; it only
    means the switch needs the web deploy, not the worker's.
  - Today's reminder goes to a customer who has **not accepted or declined**, whether or not they opened the
    estimate. So the switch reads "…if they haven't answered the estimate after 3 days", not "haven't opened".
    **Decided 24 Nov: kept as built** (one reminder for an estimate not answered, opened or not), with the
    wording "haven't answered".

### Decisions for you (say which you want changed)

- **Benchmarks (26):** the switch is on for a business that signs up from now on. **Existing businesses stay as
  they are** (off unless they pressed "Share & See Benchmarks"). Switching everyone on would put the demo
  business and the two store reviewers' accounts into the figures. **Decided 24 Nov: existing businesses are
  left as they are.**
- **"Powered by" in emails on the free start (34):** it is **off**, the same as the estimate page since T-199
  (the free start works like Pro). The ticket's words said "stays for the free start". If you want the badge on
  the free start, it has to change for the page and the emails together.
- **Held estimates (18):** the "no figure" rule also covers an estimate the checker held and one you made
  yourself, and a service on "Hold" shows no range while the customer is confirming a detail.
- **County/State (29):** a customer is refused only when their ZIP is certainly in another state. "Harris
  County, TX" lets in all of Texas: a ZIP cannot tell us the county without a dataset we do not have. UK
  businesses are not checked in this mode.
- **Saved requests after a purchase (32):** priced by themselves, oldest first, only from the last 30 days, at
  most 20, and never past the plan's quotes. Older ones keep "Price this request". Nothing is priced by itself
  when a month rolls over or for a plan set with `set-test-plan.sh`.
- **"Try again" (19):** five tries a request. The phone app still shows only "Contact" for a request that could
  not be priced. **Decided 24 Nov: "Try again" in the phone app goes into the next ticket** (the server side is
  ready).
- **Quote Template tick boxes (28):** they say "PDF only" (the smaller change). Making them apply to the
  estimate page is a ticket of its own.
- **Terms (27):** read from Settings each time, so changing them changes what older estimate pages show.
- **Template "Add" (12):** the "check the example prices" note lasts for that visit to Services; the row reads
  "Inactive" either way. Setup still switches its services on.
- **WhatsApp (21):** connecting is **not live** today, so a business that is not connected sees "Coming soon"
  and no button. Bluum is connected and sees no change.

### What you must do

- [ ] **When you submit the Meta review (your decision, 24 Nov: no change before then):** set
  `WHATSAPP_CONNECT_OPEN` in Vercel (production) to the ids of the businesses
  that must be able to connect: Bluum (`tnt_…`, in case it ever disconnects) and the business Meta's reviewer
  signs in to, separated by commas. Without it the reviewer sees "Coming soon" instead of "Connect WhatsApp".
  `all` opens it for everyone (the same as going live).
- [ ] Deploy when ready: migration 50, worker, web.
- [ ] Upload the bundle and try "View in 3D" (above).
- [ ] Read the privacy page: it does not mention benchmark sharing, which is now on for new businesses.

### Not proven here

- ~~A purchase pricing saved requests through Stripe.~~ Seen in Stripe's sandbox (`verify-t180`, 111 of 111).
- ~~The full check level did not finish.~~ Run again alone on 24 Nov: 43 of 45 in 34 min 58 s, then the two
  that failed were fixed and passed (`verify-t179` 99 of 99, `verify-t180` 111 of 111 on its third try). Neither
  fault was in what a business sees: one was an import path only that script trips on, the other the script's
  own expectations (three plan cards, where T-200 left two; and Stripe's page read while it still said
  "Loading"). Detail in the CHANGELOG.
- **The logo in a real mail client.** No email is sent from this Mac. The logo is 48 px high; Gmail and Outlook
  fetch pictures through their own servers, which follow the redirect the logo address gives, but I have not
  seen it.
- **The reminder email itself** with the switch on (no email provider here): the check asks the daily job's own
  question of the database, with the switch on and off.
- **Android:** nothing ran on a phone or an emulator.

### Left from the T-198 list

- ~~"Clear" on "Scope & Photos" still empties without asking.~~ **Fixed in T-202 (4).**
- ~~There is still no test estimate after setup.~~ **Fixed in T-202 (3).**
- "Pricing trace" is still under "More" only, after sending (as you decided).
- ~~A business typing its own Pro address into a browser still ticks "Share your quote link".~~ **Fixed in
  T-202 (5):** a visit ticks nothing now.
- ~~The payment-failed email's line "new requests are then saved" is slightly off when free quotes remain.~~
  **Fixed in T-202 (6).**
- Not built, in the product backlog at the top of this file (items 14 to 16): marking a job won or lost, a date
  range on Analytics, changing the account email.

## T-202 — "Try again" in the app, new icons, the test estimate, and the last T-198 fixes

**Built, not deployed.** To put it live: **migration 51 first** (`bash scripts/deploy-migration-51.sh`), then the
**web**. The worker is not touched. The migration is safe under the code that is live today. T-201 has to be
live first (migration 50, worker, web), or go out together with this.

### The icons (item 2): waiting for your OK

- **Look at `.checks/t202/icons.png`:** old on the left, new on the right, for the iPhone icon, Android's round
  and rounded-square masks, the themed icon, the status-bar mark, the Play listing icon, and the site's icons.
- Every icon is now made from `brand/qolumns-letter.png` by one command, `python3 scripts/make-icons.py`. If
  you change the drawing again: save it over that file, run the command, and the apps need building again.
- On Android the mark has the same room inside the round mask as before. Say if you want it larger or smaller
  (one number in the script).
- **Not changed:** anything that shows the wordmark (splash, sign-in, emails, the social image, the Play
  feature graphic). No email shows the letter, and the site has no manifest file.
- [ ] **Play Console:** upload `Docs/store/google-play/icon-512.png` as the listing icon when you upload the
  new bundle (the listing icon is set in the console, not by the bundle).
- [ ] App Store Connect takes its icon from the build; nothing to upload by hand.

### The builds (item 7)

Built 25 November 2026, after your OK on the icons.

- **Android bundle:** `apps/mobile/build/qolumns-android-3.aab` (git-ignored). Version 0.1.0, **version code 3**,
  same Expo project and upload key as bundle 2. Read out of the file: the new launcher icon on `#192822`, the
  new themed icon, the new notification icon, and the new app code ("Try again", the share report).
  **Not uploaded**; `eas submit` was not run.
  - [ ] Upload it by hand to Play's internal testing, and set the listing icon (above).
- **iPhone dev build ("Qolumns Dev"):** built with the new icon and installed on your iPhone. It did not open by
  itself because the phone had locked by the end of the build; open it from the home screen.
  - [ ] **It stops opening after 26 November, 23:40 UK time, not 29 November.** A free build lives as long as
    Apple's signing profile, and the profile on this Mac was made on 19 November. A rebuild reuses that profile
    until it runs out, so today's rebuild did not move the date.
  - [ ] **Sign in to Xcode before the next rebuild:** Xcode → Settings → Accounts → "+" → Apple Account. The
    list is empty today, and without an account Xcode cannot ask Apple for a new profile (the build stops with
    "No Accounts"). After 26 November: sign in, plug in and unlock the phone, run the rebuild command (T-192
    section). That gives seven new days.

### The test estimate (item 3)

- **Setup's last step is now "Try it yourself"** ("See what your customers see"), and the same button is on Home
  until your first real customer request. It opens your own form inside the dashboard.
- **No test link exists any more.** A request is a test only when it is sent from your signed-in dashboard.
  Nothing in a web address can make one, so a customer cannot.
- **5 a day.** At the limit the page says when the next one frees up, in your own time.
- **"Delete this test"** is on a test's page, and asks first. A deleted test still counts toward the day's five.
- **Decided by you, 25 Nov:**
  - Test emails keep going out, marked "[Test]": seeing the email is part of the test. The estimate email goes
    to the address typed as the customer.
  - The 3-day reminder stays stopped for a test.
  - The tabs on Quotes keep counting tests (the list shows them with the "Test" tag).
- A paused account can still make tests (as before).

### The rest

- **"Try again" in the app (1):** same button, same five tries, same sentences as the dashboard. "Contact" is
  still there beside it.
- **"Clear" (4):** asks first and lists what goes and what stays.
- **"Share your quote link" (5):** ticked by Copy or Share (dashboard or app, "Send on WhatsApp" included), by
  "Download PNG" on the QR code (your decision of 25 Nov), or by your first real request. Opening the link ticks
  nothing. Showing the QR code on the phone app's screen does not tick it (there is no download there).
- **Payment-failed email (6):** it now says how many free quotes are left and what happens after them. The
  billing page had the same wrong line after a plan ended; that is fixed too.

### What you must do

- [ ] Say OK (or not) to the icons.
- [ ] Deploy when ready: migration 51, then web (after or together with T-201).
- [ ] Upload the new Android bundle and the Play listing icon.

### Not proven here

- Nothing ran on a phone: "Try again", the share tick from the app, the "Test" label and the new icons are
  proven by unit tests and by calling the server the way the app does.
- No email was sent from this Mac: the payment-failed sentence is checked from real rows, and through Stripe's
  sandbox in the full run.

## T-203 — A busy AI provider is waited for, overflowed, then the job is put back

Built 25 November 2026. **Not deployed.** Worker only; no migration; nothing a business or customer sees changed.

### What you must do

- [ ] **Deploy the worker:** `(cd apps/worker && npx wrangler deploy --env production)`. This also raises the
  queue's `max_retries` from 3 to 13 (it is in `wrangler.toml`; the deploy applies it). T-201 and T-202 are not
  needed first: this ticket changes the worker only.
- [ ] **Check the Gemini tier** in Google AI Studio (aistudio.google.com → the API key's project → rate limits).
  The retries make a burst survivable; the tier decides how big a burst is survivable without them. At 250
  requests in one moment the worker makes roughly 1,000 to 1,500 calls within the first minute (3 to 6 a
  request, more with photos). Look at requests per minute and tokens per minute for the two models in
  `packages/shared/src/ai-models.json`, and raise the tier if they are below that.
- [ ] **Overflow is OFF for every task until you do these three steps.** Nothing could be proven here: there is
  no Anthropic key on this Mac, and the Claude adapter has never been run against the real API.
  1. Put the key in `apps/worker/.dev.vars` as a line `ANTHROPIC_API_KEY=…` (that file is git-ignored).
  2. Run the proof: `npx tsx scripts/load-test/overflow-proof.mts`. About 16 calls per model, 5 to 8 minutes,
     my estimate $0.50 to $1.50, nearly all on the overflow model. It prints, per task, "pass: may be switched
     on" with the exact line, or "fail: keep none, because …". Send me the output, or switch on what passed:
     either the task's `overflow` line in `packages/shared/src/ai-models.json` (then deploy the worker), or the
     setting it prints, for example `AI_OVERFLOW_WORDING`, as a worker variable (no code deploy).
  3. Give the worker the key: `(cd apps/worker && npx wrangler secret put ANTHROPIC_API_KEY --env production)`.
     With no key overflow stays off whatever the registry says; the retries work either way.
- [ ] **The overflow model is your choice.** The candidate is named once, in `ai-models.json`
  (`overflowCandidate`): the current Opus. It costs about five times the main model per token and thinks before
  every answer, so it may be slow against the pipeline's 15 to 30 second caps; the proof will show that as a
  fallback. A smaller model is cheaper and faster; say which you want proven and I will change that one line
  (a Haiku would also need a small change to the adapter, which sends a field that model refuses).

### What changed

- **A busy answer from the AI provider no longer costs a request its photos.** Before this, most calls that met
  a busy provider carried on with a fallback, so a request could be priced and sent without its photos having
  been read, silently. Now the call waits about 2, 5 and 10 seconds and asks again; if a task has an overflow
  model, the call goes there next; and if every provider is busy the whole request is put back to wait (60 s,
  90 s, then 120 s) without using up one of its three real tries.
- **Bounds:** at most 10 puts-back and 15 minutes from arrival. After that the quote is marked failed as today:
  the business is emailed and you get the "A quote could not be priced" alert.
- **You are told when it happens:** a new alert, "The AI providers were busy", at most once an hour, with five
  counts and nothing else. It fires when a five-minute window has 20 busy retries or 5 overflow calls. It is
  news, not a fault.
- **Per quote:** the stored timings (the trace) now say how many busy retries and overflow calls it used.
- **The customer's waiting page was already right** (after 60 seconds: "This is taking longer than usual. We'll
  email you as soon as it's ready."), so I left it.

### The load test

- `npx tsx scripts/load-test/run.mts --url <web app address> --n 25`. It refuses production (the live address,
  the hosting address, production's database) and has no flag to force it.
- **One run of 25 on this Mac, with the real model:** 25 of 25 priced, none failed. Send to priced: median 12 s,
  95th 36 s, slowest 73 s (a photo-measured one). AI cost $0.31 in all, about 1.2 cents a quote. **The provider
  gave no busy answer at 25**, so the run did not exercise the new waiting on real busy answers; that part is
  proven with stand-in providers only. The full table is in the CHANGELOG.
- **250 is designed for, not tested.** One thing only a real run can show: how fast Cloudflare starts enough
  consumers. It runs up to 250 side by side, but adds them as batches finish, so the first requests of a burst
  set the pace for the rest. A 250 run needs an environment that is not production and not this Mac.
  Three things there would stop a run from one machine, all found by reading the limits, not by trying: the
  per-address limit (5 requests a minute where Upstash is set), the upload limit (20 a minute per address), and
  an environment that prices directly instead of through the queue.

### Not proven here

- **Overflow on the real second provider** (no key). The path is proven with stand-in providers only.
- **250 at once**, and the real queue: this Mac's 25 were priced directly by the local worker, side by side, because the local queue simulator prices one request at a time. So there is no queue wait in the report.
- **The alert email itself** (no email provider here): the check is run against the real local database with a
  stand-in for sending.
- **The two page timers** noted in the CHANGELOG (the quote page stops checking by itself after about 10
  minutes, the form after about 5; a request put back can now take up to 15). The message on screen stays
  right and the email still arrives. Say if you want the pages to keep checking for 16 minutes.


## T-204 — Fixes and improvements from the live test run (pricing first)

Built 25 November 2026. **Not deployed.** Worker first, then web. No migration. A new app build for item 26.

### What you must do

- [ ] **Deploy the worker, then the web:** `(cd apps/worker && npx wrangler deploy --env production)`, then
  `npx vercel deploy --prod` from the repo root. In that order: the new "Test Your Pricing" asks the worker for
  its price, and an older worker does not know the question. T-201, T-202 and T-203 go with it if they are not
  deployed yet (migrations 50 and 51 first, as their sections say).
- [ ] **Give the worker the second provider's key** (item 27): overflow is now switched on for two tasks
  (wording and reading labels), and with no key it stays off:
  `npx wrangler secret put ANTHROPIC_API_KEY --env production` (run it inside `apps/worker`).
  Without it nothing breaks: the retries work, and a busy request is put back to wait, as in T-203.
- [ ] **Build and install the app again** (item 26, and the final-invoice question in the app). Android:
  a new bundle, version code 4. iPhone: sign in to Xcode → Settings → Accounts first (the note under T-202).
- [ ] **Item 16, the inbox picture.** Every email goes out from **`quotes@qolumns.com`** (the setting
  `POSTMARK_FROM_EMAIL`, on Vercel and as a worker secret; there is no other address in the code).
  - To a customer the sender reads `"<Business> via Qolumns" <quotes@qolumns.com>`; to a business,
    `"Qolumns" <quotes@qolumns.com>`. Replies go to the business's own address.
  - To give it a picture, create a Google account **for that exact address** ("Use my current email address
    instead" on Google's sign-up page) and set the Q logo as its photo. Gmail then shows it beside our emails.
  - **Before you start:** Google sends a verification code to `quotes@qolumns.com`, and earlier notes say only
    `hello@qolumns.com` is routed to an inbox (Cloudflare Email Routing). Add a route for `quotes@` to an inbox
    you read first. I did not look at DNS or change anything.
  - Other mail apps (Apple Mail, Outlook) do not use a Google account's photo. The standard that covers them
    (BIMI) needs DMARC at "quarantine" or stricter and, for Gmail, a paid certificate. Not worth it yet.
- [ ] **Item 16, DMARC (a recommendation; no DNS was changed).** Check first that no such record exists. Then
  add one TXT record:
  - **Name:** `_dmarc.qolumns.com`
  - **Value:** `v=DMARC1; p=none; rua=mailto:hello@qolumns.com`
  - "none" only asks for reports; it blocks nothing. After two or three weeks of clean reports, change `p=none`
    to `p=quarantine`.
- [ ] **Look at the test business's AC Tune-Up once it is deployed.** Its prices were right all along (see
  below). Its "Test & Publish" will now show two flags: "Is your AC currently cooling?" and "When was the system
  last serviced?" change no price line. Keep them if you want the answers; they cost nothing.

### What was wrong with "Describe your pricing" (item 1)

- **The compiler and the real quotes were right.** I read the AC Tune-Up service on Northgate (read-only): its
  attic and weekend lines carry their conditions, "additional systems" is the count minus 1, and refrigerant is
  "left empty = 0". The one real request there (2 systems, attic, weekend) was priced $323.
- **"Test Your Pricing" was wrong.** It had its own copy of the pricing maths, which ignored a line's condition,
  priced "each additional" at 1, and charged an empty optional number as 1. And the line editor did not show a
  line's condition or its "minus 1", so the lines looked unlinked.
- **Now** the test price is worked out by the worker's own pipeline, so the test and a customer's price cannot
  differ; the editor shows and edits the links; and the compile result and "Test & Publish" carry the flags.

### What changed that you will notice

- "Test & Publish": answers for every kind of question, "From the customer's photos" (tank size, fuel, a size
  to try), the tax, and "Not charged with these answers" with the answer that decides each line.
- Quotes: "Add to this quote" beside something else the customer asked for; "Photos could not be read" on a
  quote whose photos the AI could not read (such a quote is always held for you now, never sent by itself).
- Customers: a wrong ZIP goes back to its field; "Quote prepared for" after approval; "Download PDF".
- Emails: one width, a status line by the price, your optional answer to a customer's question, the Qolumns
  logo on a light panel.
- Dashboard: Home and Quotes refresh by themselves; the trace shows the quote as sent; the branding preview is
  your own; one entry per person in "Unfinished"; "Download SVG".

### Decisions I made that you may want to change

- **"their quote", not "his quote"** in the question email's subject: the product does not know a customer's
  pronoun.
- **Compile speed is unchanged** (about 30 to 45 seconds). The faster settings dropped or misread a line on your
  own example, so I kept the model. The steps are shown while it works.
- **A text question is never flagged** as "does not change the price".
- **The help guide's size allowance went from 160,000 to 190,000 characters**, because this ticket's entries
  did not fit. Each "Ask Qolumns" question costs about a tenth more.
- **A held "Photos could not be read" quote is hidden from the customer** until you approve it, whatever the
  service's own setting.

### Not proven here

- **A photo reading failing inside the running worker** (item 29): proven step by step in unit tests, and the
  note's display against the local servers. No check makes a real model fail on demand.
- **The QR code's speed on a phone** (item 26), and **the PDF's file name header** against real storage (item 10).
- **Overflow under real load:** the proof ran each task once on both providers; no busy answer has been met in
  production yet.
- **Emails in a real inbox in dark mode** (item 15): rendered and looked at here, not in Gmail or Apple Mail.

### This Mac

- The disk filled during this ticket (under 7 GB free at one point) and Docker stopped; it is running again.
  Two things of mine can be cleared when you want the space: Xcode's build cache
  (`~/Library/Developer/Xcode/DerivedData`, about 5 GB) and old check results
  (`scripts/hardcore-test/results`, about 3 GB, 1,900 folders). I deleted nothing.

## T-205 — App Store release prep (version 1.0.0, support page, store pictures)

Built 25 November 2026. **Not deployed.** Web only; no worker, no migration.

### What you must do

- [ ] **Deploy the web** (`npx vercel deploy --prod` from the repo root), after T-204's worker and web if those
  are not out yet. The support page and the answer on the customer's page are in it. Deploy it **before** you
  submit the app: the App Store's reviewer opens the support address, and the app's "Support page" row opens it.
- [ ] **In App Store Connect, set the Support URL to `https://qolumns.com/support`.** The Privacy Policy URL
  stays `https://qolumns.com/privacy`.
- [ ] **Make the two production builds at 1.0.0** (from `apps/mobile`):
  - iPhone and iPad: `npx eas-cli@latest build -p ios --profile production`
  - Android: `npx eas-cli@latest build -p android --profile production`
  - The version a store shows is 1.0.0 for both. The build numbers are kept by EAS and go up by themselves
    (Android's next is 4); nothing is typed for them.
  - iOS needs the paid Apple Developer account signed in to EAS (the note under T-192 and T-202).
- [ ] **Upload the pictures** from `Docs/store/app-store/`: `iphone-6.3/` for the 6.3-inch iPhone set, `ipad-13/`
  for the 13-inch iPad set, and `header.png`. They are committed as you made them; I changed nothing in them.
- [ ] **Turn one iPad on its side before you submit.** The app supports an iPad in both directions (Apple requires
  that of an iPad app that can share the screen). I looked at it upright only: the simulator cannot be turned
  from here.

### What changed

- **Version 1.0.0**, iPad support still on. On an iPad every screen is now one column in the middle (it used to
  stretch from edge to edge), and a tab's label sits under its icon (the round "New quote" button was covering
  the first letter of its label).
- **`/support`** on the website: how to reach us, "Ask Qolumns" in the dashboard's Help, and links to the
  Privacy Policy, the Terms and "Delete your account". The footer links to it, and so does the app's Account
  screen ("Support page").
- **Your answer to a customer's question** (T-204) now also shows on the customer's own quote page, above the
  price, under "<Business>'s answer to your question", with the question they asked. As in the email.

### Not proven here

- **An iPad on its side**, and **a real iPad**: I saw the 13-inch iPad in the simulator, upright.
- **The production builds themselves**: both bundles build here at 1.0.0 and the settings are checked by tests;
  the store builds are made by EAS when you run the two commands.
- One small thing seen and left: on an iPad the Quotes screen still says "On this phone" above a quote you
  started and did not finish.

### Later (not built)

- **iPhone Duo support, before April 2027.** Build with the iOS 27.1 SDK, test the app in the Duo simulator
  (both screens, folded and open), then make the Duo screenshots for the listing. Not started.

## T-206 — The App Store build had no room scanner; the review account could not start a quote

Built 26 November 2026. **Not deployed.** Web only; no worker, no migration. One new iPhone build.

### Why the scanner was missing

The scanner's two native files (`RoomScanModule.swift` and `RoomScan.podspec`, in
`apps/mobile/modules/room-scan/ios`) were never in git. A line in `apps/mobile/.gitignore`, `ios/`, was meant
for the generated project folder and also matched the scanner's folder. EAS is sent what git has, so the build
service never had the scanner, and Expo linked everything else without a word. A build made on this Mac reads
the files from disk, which is why it always worked on your phone. Both files are committed now, and the ignore
line is `/ios/`.

### What you must do, in this order

- [ ] **Repair the review accounts on production** (each run checks the account and makes its missing site row;
  the password is not changed and not printed):
  - App Store reviewer: `npx tsx scripts/create-review-account.mts --prod`
  - Google Play reviewer: `npx tsx scripts/create-review-account.mts --prod --email-name=review`
  - Each should end with "Its site row: made." (or "already there"). An account that does not exist yet is made
    whole, with its password shown once, as before.
- [ ] **Deploy the web** (`npx vercel deploy --prod` from the repo root), after T-204's worker and web and
  T-205's web if those are not out yet. From then on the app's first call makes a missing site row by itself.
- [ ] **Make the iPhone build again**, from `apps/mobile`:

  ```
  cd apps/mobile && npx eas-cli@latest build -p ios --profile production
  ```

  It is 1.0.0 with the next build number (3), set by EAS. Nothing needs pushing first: EAS takes the files from
  this folder as they are committed.
- [ ] **In that build's log, look for two lines.** If either check fails, the build fails and says "ROOM SCANNER
  MISSING" with the reason.
  - In the step that runs the `eas-build-post-install` hook:
    `Room scanner check: RoomScan is installed and RoomScanModule is in Expo's list of modules.`
  - In the Xcode log (the build page's "Xcode logs" download; the short log may not show it):
    `Room scanner check: RoomScanModule is linked into Qolumns`
- [ ] Install it from TestFlight on your iPhone with LiDAR: New quote, a service with a room-sized question,
  on step 3 the "Room scan" card no longer says "Room scan needs the full app", and "Scan an area" opens the
  scanner.
- [ ] Sign in to the app as the reviewer and press New quote: the services are listed.

Android needs no new build for this ticket.

### What changed

- **The store build carries the room scanner**, and a build without it now fails instead of shipping.
- **The review account script** makes the business's site row, and repairs an account made before.
- **The app never says "Set up your website widget first"**: the server makes what was missing.
- **On an iPad** the Quotes screen says "On this iPad" above a quote you started and have not sent.

### Not proven here

- **The EAS build itself.** I did not send a build to EAS. I made the same build on this Mac from a copy of
  exactly what EAS would be sent (EAS's own tool made the copy): Release, for a real iPhone, the store
  identity, unsigned. It built, the scanner is in the binary, and both checks ran. Signing and the upload are
  EAS's part.
- **The scan on a phone from that build**: your TestFlight check above.
- **Whether a failed hook stops an EAS build** is not written in Expo's documentation; I expect it does. The
  Xcode step does not depend on it: a failed step fails any Xcode build.
- Other lines in the app still say "this phone" on an iPad (the sign-out alert, "Saved on this phone" while a
  price is worked out, a lost-signal notice on New quote). Only the Quotes screen was asked for.

---

## T-210 — Murph test call (a private voice test page)

Built 27 November 2026, deployed 28 November (web only; no worker, no migration). **The page is off until you
switch it on.**

### Switch it on (Vercel)

- [ ] Vercel → the web project → Settings → Environment Variables → add **`VOICE_TEST_ENABLED`** with the value
  `true`, for Production. (`GEMINI_API_KEY` is already there: the chat form uses it.)
  Or from the repo root: `npx vercel env add VOICE_TEST_ENABLED production`, and type `true` when asked.
- [ ] Deploy again, so the setting takes effect: `npx vercel deploy --prod --yes`
- [ ] Sign in with your admin account and open **https://qolumns.com/admin/voice-test**. If it says the page
  is not found, the setting is not `true` or the deploy has not finished.

### Run the test

- [ ] On your Mac, in Chrome: the business is Harbor Lane Painting and the voice is Aoede already. Press
  **Start call** and allow the microphone. She speaks first.
- [ ] Work through "Things to try" on the page. One call ends by itself at 8 minutes; start another for the rest.
- [ ] When a call ends, press **Copy results** and paste them somewhere before you start the next call: a new
  call replaces the results, and nothing is saved.
- [ ] Do the same on your iPhone in Safari (the same address, the same sign-in).
- [ ] Ask a British listener to make one call, or play one back to them, and write down what they say.
- [ ] Try a second voice or two from the picker for comparison.

What to bring back: the copied results of each call, and a sentence on how she sounded on each device.

### Switch it off again

- [ ] Vercel → Settings → Environment Variables → delete `VOICE_TEST_ENABLED`
  (or `npx vercel env rm VOICE_TEST_ENABLED production`), then `npx vercel deploy --prod --yes`.
- [ ] Open https://qolumns.com/admin/voice-test again: it should say the page is not found.

### What it costs

Each call is charged to the Gemini key by the minute. One short local call came to about 2 cents a minute; a
call with more talking will be more. The page shows each call's cost. A whole day of testing should be a few
dollars at most. Starting a call is limited to 20 an hour.

### Not proven here

- How she sounds, a real microphone, iPhone Safari, and echo without headphones: none could be tried from
  here. If the first call does not connect or you cannot hear her, the "Problems" list in the results says
  what the page saw; send me that.

---

## T-211 — Murph test call, round two

Built and deployed 28 November 2026 (web only; no worker, no migration). `VOICE_TEST_ENABLED` is already on in
production, so the new page is live for you at https://qolumns.com/admin/voice-test.

### Before your next calls

- [ ] Fill in **Your details** on the page (name, and an email or phone as the business asks). She is given
  them and should never ask for them. The bot check runs when you press Start call; if it shows a challenge,
  answer it.
- [ ] Leave **Based in** empty for one call and put a town in it for another: Harbor Lane Painting has no
  service area set, so this box decides what she says about where the business works.
- [ ] The page now counts calls: **3 a day for a device and 20 a day for a business**. When you reach one,
  press **Clear my block (test only)**: it forgets your strikes, any block, and today's counts for your device
  and the chosen business.
- [ ] Work through the new "Things to try". Going off topic or being rude twice in a day will block you for two
  days: that is the test working. Clear it with the same button.

### To compare a second engine (optional)

The page can run the same call on OpenAI's GPT-Live. It appears as an **Engine** picker only while the key is set.
**This engine was built from OpenAI's documentation and has not been run once** (there was no key to run it
with): your first call on it is its first test. If it does not connect, send me the "Problems" list.

- [x] **`OPENAI_API_KEY` is already set in Vercel for Production** (found at the deploy, 28 November), so nothing
  needs adding. If it is ever removed: Vercel → the web project → Settings → Environment Variables → add
  `OPENAI_API_KEY` for Production (or `npx vercel env add OPENAI_API_KEY production`), then
  `npx vercel deploy --prod --yes`. The key needs access to the Live sessions API.
- [ ] Open the page: an **Engine** picker is above the voices. Pick "OpenAI GPT-Live" and make the same calls.
  Its cost is shown by the minute plus its backend model's tokens.

### After testing: switch both off

- [ ] Vercel → Environment Variables → delete **`OPENAI_API_KEY`** and **`VOICE_TEST_ENABLED`**
  (`npx vercel env rm OPENAI_API_KEY production` and `npx vercel env rm VOICE_TEST_ENABLED production`).
- [ ] Deploy again: `npx vercel deploy --prod --yes`
- [ ] Open https://qolumns.com/admin/voice-test: it should say the page is not found.

### What to bring back

The copied results of each call (engine, delays, cost, the price check, what she recorded), and how she sounded.

### Not proven here

- **The OpenAI engine**, at all (see above).
- **Strikes and blocks against the real store.** The rules are tested with a store in memory; the first real
  strike on production is yours. If the panel says "Nothing is being counted", Upstash did not answer.
- **The bot check on this page.** It is the site's own check; this machine has no keys for it, so the page was
  tested without it. If Start call says it could not confirm you are a person, try again; if it keeps
  happening, tell me.
- How she sounds, a real microphone, iPhone Safari, echo without headphones: as before.

## T-212 — Murph test call, round three

Built and deployed 28 November 2026 (web only; no worker, no migration). Nothing to set: `VOICE_TEST_ENABLED`
and `OPENAI_API_KEY` are already in production. The page is at https://qolumns.com/admin/voice-test.

### Your next calls

- [ ] Work through the eight new "Things to try" on **Gemini**. Each ended call now shows, under the summary,
  what set the ending off and how many seconds later the page disconnected (red if over 4), and a **Referee**
  list with the label it gave each of your turns.
- [ ] Make **one call on OpenAI GPT-Live** and ask for a real estimate. Then read the line under the Referee
  list: "The backend was handed work N times". **This is the test of the fix for "no tools ran"**: I could not
  run this engine here (no key on this Mac), so the cause I fixed is the most likely one, not a confirmed one.
  - N of 1 or more, and a price in the price check: fixed.
  - N of 0, or "Engine errors" on that line: not fixed. Send me the copied results of that call.
- [ ] If you reach the daily limit the page now says "Daily test limit reached, press Clear my block".

### Optional: a faster OpenAI backend

- [ ] If OpenAI answers a price slower than 3 seconds, try its backend with no reasoning: Vercel → Environment
  Variables → add `AI_REASONING_VOICE_CALL_OPENAI_BACKEND` = `none` for Production, then
  `npx vercel deploy --prod --yes`. Remove it if her tools stop being called correctly.

### After testing: switch both off

As T-211 says above: delete `OPENAI_API_KEY` and `VOICE_TEST_ENABLED` (and `AI_REASONING_VOICE_CALL_OPENAI_BACKEND`
if you added it), then deploy again.

### Not proven here

- **Everything on the OpenAI engine**: that its tools now run, its speed, its cost, and that muting the caller
  and the closing line work on it as they do on Gemini. The ending itself does not depend on the engine: the
  page disconnects on its own clock.
- **A real voice.** The callers here were recordings of a computer voice. The referee reads the transcript, so
  a mis-heard word can mis-label a turn; small talk and unclear phrases never count against the caller.
- Strikes against the real store, the bot check, a real microphone, iPhone Safari: as T-211 says.

## T-213 — Calendar (availability, a time picked on the estimate page, bookings in the portal)

Built and deployed 28 November 2026: migration 52 is on production and the web is live (Vercel
`estimator-r9w7pb1bw`). The worker was not changed. There is nothing you have to do for the deploy itself.

The calendar is **closed for everyone** until you set `CALENDAR_OPEN`. Closed, nothing is different for any
business or customer.

### 1. Open it for your two test businesses

- [ ] Vercel → estimator-web → Settings → Environment Variables → Production: add

```
CALENDAR_OPEN=tnt_812592c3a48e37e482f56522,tnt_933df4745c2265d16be0ebb3,tnt_4cbe2121dc1e4139b4ed84e1
```

  These are, in order: Harbor Lane Painting (made 25 Nov, the one that has been opened in the dashboard),
  Harbor Lane Painting (made 23 Nov, Google Play's reviewer's `review@` account) and Bluum. There are two
  businesses named Harbor Lane Painting on production, so both are listed; take one out if you only want the
  other. The ids were read from production (ids and names only); they are not secrets.
  **Both Harbor Lane (25 Nov) and Bluum have the time zone Europe/London** (the dashboard saved your browser's
  zone the first time you opened it), so their calendars are in UK time. The 23 Nov one has none yet and takes
  the zone you choose when you first save its availability.
- [ ] Deploy the web so it takes effect: `npx vercel deploy --prod --yes` from the repo root.

### 2. What to test (as one of those businesses)

- [ ] **Menu:** "Calendar" is under Work, before Analytics. Sign in as any other business: it is not there.
- [ ] **Availability:** open Calendar → Availability. The defaults are filled in (Monday to Friday, 8 to 5,
  2-hour windows, from tomorrow, 4 weeks, 30 minutes' gap). Press **Save availability**. Home's "Get set up"
  shows "Set your availability" as done.
- [ ] **Time to allow:** open a service: "Time to allow" is under "When a customer asks for an estimate". Set it
  and save.
- [ ] **A customer picks a time:** send yourself a request from the quote link, approve it (check "Time needed"
  above "Approve & send"), then open the estimate on your **phone** and press Accept. You should see three
  soonest times, "More dates", "Times are in …", and the way out ("None of these suit me…"). Pick a time, give
  an address and phone, confirm.
- [ ] **What you get:** the "accepted" email shows "Booked time" and has `booking.ics` attached; your phone's
  notification ends "Booked …". The customer's address gets "Booked with …" with its own `booking.ics`.
- [ ] **Open both `booking.ics` files** on your phone and your Mac (Apple Calendar, Google Calendar, Outlook if
  you use it). **This is the one thing I could not test here:** the files are built to the calendar standard
  and checked line by line, but only a real calendar app shows whether it adds the entry, updates it when the
  time moves, and removes it on a cancel.
- [ ] **Change and cancel as the customer:** on the accepted estimate page press "Change time", pick another;
  then "Cancel this time". You get an email and a notification for each.
- [ ] **In the portal:** Calendar → Bookings shows the booking; try **Move**, **Cancel** and **Block time**.
  Home shows "Next up"; the quotes list shows "Booked {date}"; the quote's own page shows "Booked time".
- [ ] **Your own calendar:** Calendar → Availability → "Show bookings in your calendar" → "Get my calendar
  address". Copy it (it is shown once) and add it to your calendar app. A new booking can take a few hours to
  appear there: that is the calendar app's own schedule, not ours.
- [ ] **The reminder** goes out with the daily job (08:00 UTC) for a booking that starts within 36 hours. Book a
  time for tomorrow to see it the next morning.

### 3. Open it to everyone (one step, when you are ready)

- [ ] Change the value to `CALENDAR_OPEN=all` in Vercel and deploy the web. Every business then sees Calendar in
  its menu; its customers see no change until that business saves its availability.

### Not proven here

- **Real calendar apps.** How Apple Calendar, Google Calendar and Outlook treat the invite files and the feed
  (add, update on a move, remove on a cancel, how often the feed is read).
- **Real email clients.** The four booking emails were read as HTML and are in the shared email page; they were
  not opened in Gmail, Apple Mail or Outlook, light or dark.
- **A real phone.** The picker was checked in a desktop browser at 390 px, not on an iPhone or Android phone.
- **Production itself.** Nothing was booked on production: the calendar is closed there.
- **A business whose saved time zone is wrong** cannot change it in the dashboard (it never could). Tell me and I
  will change it by hand, or ask for a setting.

### For the mobile app's next build (nothing to do now)

- Show a quote's booked time and "Time needed" (`GET /api/quotes/:id` already answers `calendar` when the
  calendar is open for the business), and let "Approve & send" send `timeNeeded`.
- A Bookings screen (`GET /api/calendar/bookings`), with move and cancel.
- "Time to allow" on a service (the list is in `@qolumns/shared`, `TIME_NEEDED_CHOICES`).
- Until then the app shows a booked quote as "accepted", and approving from the app uses the services' own times.

## T-214 — The assistant (Murph) in the real app

Built and deployed 28 November 2026: migration 53 is on production and the web is live. The worker was not
changed. There is nothing you have to do for the deploy itself.

- [ ] **Open one estimate link you already have** (any customer's, or your own test one) and see that it looks
  as it did: I cannot open a real link from here. Nothing of hers should be on it while she is closed.

She is **closed for everyone** until you set `ASSISTANT_OPEN`. Closed, nothing is different for any business or
customer. Open, she is still **off** for a business until that business switches her on.

### 1. Open her for your test businesses

- [ ] Vercel → estimator-web → Settings → Environment Variables → Production: add

```
ASSISTANT_OPEN=tnt_812592c3a48e37e482f56522,tnt_933df4745c2265d16be0ebb3,tnt_4cbe2121dc1e4139b4ed84e1
```

  These are, in order: Harbor Lane Painting (made 25 Nov), Harbor Lane Painting (made 23 Nov, Google Play's
  reviewer's account) and Bluum: the same three as `CALENDAR_OPEN` in the T-213 section above. She books into
  the calendar, so set `CALENDAR_OPEN` for the same businesses if you have not yet (without it she takes the
  time that suits the caller and passes it to you).
- [ ] `GEMINI_API_KEY` is already set in production (the test page used it). Nothing else is needed for Gemini.
- [ ] Deploy the web so it takes effect: `npx vercel deploy --prod --yes` from the repo root.
- [ ] **Remove the two test settings when you are done with the old test page:** `VOICE_TEST_ENABLED`, and
  `OPENAI_API_KEY` unless you want OpenAI as the engine (step 4).

### 2. What to test (as one of those businesses)

- [ ] **Menu:** "Murph" is under Work, after Calendar. Sign in as any other business: it is not there.
- [ ] **Try her first:** open Murph → "Call your assistant" → press the button and allow the microphone. Ask what
  a job costs, ask for an estimate and tell her to send it, ask something she cannot know, say goodbye. This is
  the first call with a real microphone: mine used a recorded caller.
- [ ] **What you get:** an email with her notes within a minute (who, what they wanted, prices, what she sent or
  booked, what she could not answer, the next step, the transcript, and the buttons). The call is under "Calls"
  on the page. Home's "Get set up" shows "Try your assistant" as done. The estimate she sent you is a test and
  does not count on your plan.
- [ ] **Switch her on**, then open one of your estimates on your **phone**: "Talk to Murph" is under the price.
  Call her. Ask her to explain a line, ask for a change (it arrives as a customer question on that estimate),
  ask to book a visit and tap a time on the screen.
- [ ] **Check the three ways an estimate goes out:** set a service to each approval setting in turn and have her
  send an estimate for it. She should say what will happen ("you'll get it by email now" / "…marked as an
  estimate we'll confirm" / "the team will check it and email it to you"), and Quotes should show it with a
  "Call" mark.
- [ ] **Her settings:** try "Typical prices only" and "No prices"; a different voice ("Hear it"); an opening
  line; something under "What counts as urgent for you" and then say it on a call (you should get the email and
  the notification while still on the call).
- [ ] **Questions for you:** after a call where she said she would get you to confirm something, answer it on
  the page, call again and ask the same thing.
- [ ] **Be a difficult caller:** complain about a price, be sarcastic, be angry. She should apologise once, offer
  a call back, and never warn you or end the call. Then swear AT her: one gentle warning, then the call ends.
- [ ] **Settings:** "Based in" and "Time zone" are under Business Information. **Services:** "Typical job" is in
  a service's editor (leave it empty on a service priced by size and ask her what it normally costs: she should
  give no figure and ask your questions).
- [ ] **Billing:** the minutes are under the usage figures.

### 3. Open her to everyone (one step, when you are ready)

- [ ] Change the value to `ASSISTANT_OPEN=all` in Vercel and deploy the web. Every business then has the Murph
  page; its customers see nothing until that business switches her on.
- [ ] Tell me, and I will change one line (`PLAN_ASSISTANT_LIVE` in `plan-claims.ts`) so the minutes line on the
  pricing page loses its "Coming soon" mark. Until then the pricing page and the billing page show "30 / 120
  minutes a month of Murph…" as coming soon, which is true while she is closed.

### 4. If you want OpenAI as the engine (not needed)

- [ ] Set `AI_VOICE_ENGINE=openai` and `OPENAI_API_KEY` in Vercel and deploy. It applies to every business.
  **This engine has never made a call** (there is no key on my machine): try it on your own test call first.
  Add OpenAI to the sub-processor list before customers use it (tell me).

### For your lawyer's list

- [ ] **Privacy Policy, new section 4 "Calls with the AI assistant"** and **Terms, new section 12 "The AI
  assistant on calls"** (both pages now dated 28 November 2026). I wrote them plainly: calls are transcribed by
  an AI assistant, the caller is told before the call, transcripts and notes are kept 90 days, audio is not
  kept, and any further notice or consent the law needs is the business's. Have them read, in particular for
  US states that need every party's consent to a recording or transcript, and for the UK and EU.
- [ ] The Privacy Policy's list of providers now says Google's models also "hear and answer the caller".

### What a call costs us (measured, two real calls on Gemini, 28 Nov)

- 6.0 and 6.5 cents a minute on calls of about a minute and a half. Starter's 30 minutes is then about $1.90 a
  month at most and Pro's 120 about $7.50. A recorded caller talks less than a person, so a real call may cost
  more. Every call's cost is kept (`assistant_calls.cost_json`), never shown to a business.

### Not proven here

- **A real microphone, a real phone, iPhone Safari, a loudspeaker's echo.** Your first calls.
- **OpenAI's engine.** Never run.
- **The notes email in real email clients** (Gmail, Apple Mail, Outlook; light and dark).
- **Production itself.** No call was made on production: she is closed there.
- **A lost notes email is not sent again.** If the email service fails at that moment, the notes are still on
  the Murph page.
- **How she behaves is a live model's.** On one of my two real calls she did not hear part of a sentence and
  asked for it again; on the other she was told "send it" with nothing to send and said a team member would
  (nothing was sent: right, and the notes listed the promise). Your calls are the real test.

### For the mobile app's next build (nothing to do now)

- A Calls screen: the list and a call's notes and transcript (`GET /api/assistant`, `GET /api/assistant/calls/:id`).
- Notifications about a call are sent on the "New requests" switch, with `event: 'call'` and the quote's id when
  the call made a request. Today's app build was not written for them: one for a call with no request has
  nothing to open. The next build should open the call, and may want its own switch.
- The "Call" mark on a quote (`fromCall` in the quotes list), and the minutes on the plan screen.
- "Typical job" on a service, "Based in" and the time zone in settings.
- Until then: the app shows a request she made like any other request, and nothing else of hers.

## T-215 — Assistant fixes from the first live calls

Built and deployed 28 November 2026: migration 54 (one column, her speaking pace) is on production and the web is
live. The worker was not changed. `ASSISTANT_OPEN` is as you set it.

### 1. Do this first: your test business's address is refused by the email service

- [ ] **Postmark → your server → Suppressions: find the address you sign in with for Harbor Lane Painting (the
  one made 25 Nov; it is at qolumns.com) and press Reactivate.** Postmark marked it "inactive" after an earlier
  hard bounce or a block, and has refused every email to it since. That is why no notes email reached you after
  your three calls on 28 Nov (the server log has the refusal three times), and it is why a test estimate will
  not reach you either: both go to that address.
- [ ] Check that the address can receive at all. Email for qolumns.com goes through Cloudflare Email Routing:
  an address with no rule there bounces, and Postmark will mark it inactive again. Add a rule for it (or a
  catch-all), or set a "Notification email" you do read in Settings for that business.
- [ ] I could not do either: there is no Postmark account sign-in on this machine and DNS and routing are yours.

### 2. What to test (as Harbor Lane Painting, once the address is active)

- [ ] **Look under the "Call Murph" button before you call.** It now says which settings she will follow.
  Your third call on 28 Nov was made with "Prices" on "No prices" (saved three seconds before it): that is why
  she would not give a price. For a price, choose "Full estimates" first.
- [ ] **The call that failed:** ask about interior painting, give two rooms and the ceiling height, and say
  "yes please" when she offers to email it. She should say you'll get it by email, marked as an estimate you'll
  confirm, and that you may be asked for a photo. A test estimate should arrive, and be in Quotes with the
  "Call" mark. (Interior Painting asks for one photo; a call has none, which is what stopped it before.)
- [ ] **A direct price:** "How much would it cost to paint four rooms?" She should ask only what is still
  missing, then give a figure.
- [ ] **No estimate wanted:** "I don't need an estimate. When can you do it?" She should stop asking about the
  estimate. Harbor Lane Painting has no availability saved, so she will ask when suits you. Save availability
  in Calendar and call again: she should offer real times.
- [ ] **The wrong ending:** answer one of her questions with a mumble, or with "that's all". The call should
  not end; at most she asks "Is there anything else?". Then say "No, that's all, bye": it should end.
- [ ] **Silence:** say nothing for ten seconds after she finishes. She should say "Are you still there?" and
  nothing like "I am waiting for your response".
- [ ] **Noise:** tap the desk or cough near the microphone, and use the loudspeaker rather than headphones. She
  should not answer the noise, repeat her question, or start a line by herself. This is the one I could least
  test here: my caller was a recording. If she now misses the start of what you say, tell me: it is one setting.
- [ ] **Pace:** under "How she sounds", choose "Slower" and call again. For the slowest she can be, choose the
  voice Aoede as well (measured: Aoede is the slowest of the five, Charon the fastest).
- [ ] **After each call, open it under "Calls":** "Her settings on this call" says how she was set, and the
  transcript should hold no "..." and no "<!-- Silence -->".

### 3. What was wrong, in one line each

1. Estimate not sent: Interior Painting asks for a photo, a call has none, and the request was refused without a word. Fixed, and a failed send is now said plainly to the caller and to you.
2. Refused to price: "Prices" was set to "No prices" for that call. Not a fault; the page and each call now say the setting.
3. Follows the caller: she is told to drop the estimate when it is not wanted and to go to times.
4. Wrong ending: a mis-heard "C'est tout." was labelled a goodbye and one label ended the call. A goodbye now needs clear words and nothing open.
5. Language: this engine takes no language setting; it is held in her instructions and the referee's rules.
6. "..." and "<!-- Silence -->": the engine's way of declining to answer a noise. Never saved, shown or counted as a turn now.
7. "I am waiting for your response": the engine started a turn on a noise. Its sensitivity is lowered; the check-in is one fixed question.
8. Repeats: counted, and she is told quietly not to ask again.
9. Pace: calm by default, and a "Slower" setting.
10. Notes: a question about a price or a time is never a "Question for you".

### Not proven here

- **Your microphone and loudspeaker** with the lower noise sensitivity (section 2, "Noise").
- **An estimate email in your inbox from a test call:** refused by Postmark until step 1 is done.
- **OpenAI's engine:** still never run.
- **How often the live model still slips** (a marker, a repeat): when it does, it is cleaned and counted.

### Later (not built)

- A notes email that the email service refuses is not tried again, and the call does not say so on its page.
  Worth a small ticket: mark the call "notes not delivered" and show it.
- A caller cannot send a photo during a call. For a service that needs one, the estimate goes without and you
  ask afterwards.

## T-216 — AI Assistant: guided setup, what she knows, Calls and Settings tabs

Built and deployed 29 November 2026: migration 55 (three new tables and seven new columns, additions only) is on
production and the web is live. The worker was not changed. `ASSISTANT_OPEN` is as you set it. The commits are on
`main` here and are not pushed.

### 1. What you will see as Harbor Lane Painting

- [ ] **The menu item is "Assistant Murph"** (it was "AI Assistant" until T-218, which also gave her the name Murph).
- [ ] **If she is switched ON for that business today:** you are not taken through the setup. The page opens on
  two tabs, "Calls" and "Settings", with a line "Teach her about your business". Press "Teach her".
- [ ] **If she is switched OFF today:** the page opens on the guided setup, step 1 of 7. Its last step switches
  her on. You can leave at any step and come back to it.

### 2. What to test

- [ ] **Read your website.** Type the business's real website address and press "Read my website". It should
  show the pages being read and then how many it read (up to 15). A site that is drawn only by scripts gives her
  nothing to read, and she says so.
- [ ] **Upload a document.** A PDF, a Word document (.docx) or a text file: a guarantee, your terms, a list of
  common questions. It should say "Read". Try a scanned PDF too if you have one: I could not test a real scan.
- [ ] **Check what she learned.** Each fact has "From:" and its page or file. Change one, delete one, add one of
  your own, then confirm. A fact that looks like a price is listed with "She will not use this: prices come from
  your price list."
- [ ] **Call her and ask something from your document** ("How long is your guarantee?"). She should say she is
  checking, then answer. Open the call under "Calls": the notes should say "Answered from what you gave her" with
  "From:" and the file's name.
- [ ] **Ask her a price that is written in your document or on your website.** She must not read it out. She
  gives a price only from your price list.
- [ ] **Ask her something that is nowhere.** She should say you will confirm, and the question should appear
  under "Questions for you" on the "Settings" tab.
- [ ] **Change a call's status** in the list (the small control at the right of each call) and on an open call.
  The number beside "Assistant Murph" in the menu is the count of "New" calls.

### 3. Things to know

- **She reads your website again every 30 days by herself.** Anything new waits for you to confirm, and you get
  one email when there is something. That email goes to the same address as her call notes, so the Postmark step
  in the T-215 section above still has to be done for it to arrive.
- **A deleted fact stays deleted.** If you delete something she learned, reading the same page again does not
  bring it back. Removing a document removes its file, its text and the facts that came only from it.
- **What a look-up costs us:** about 0.03 cents on a small site, up to about 1.7 cents when a business has given
  her the most text she will search (240,000 characters). A call itself costs us about 6 cents a minute. If
  look-ups on large sites turn out to be common, the limit is one number to lower.
- **One new dependency:** `unpdf`, to take the text out of a PDF.

### Not proven here

- **A real website and real documents.** Every site and file in the checks is made up.
- **A real scan** (a PDF of pictures): the path is built, and no real one was tried.
- **A real call in which she decides to look something up by herself.** The checks call the look-up as her page
  does. Your test call above is the first real one.
- **The monthly re-read on production.**
- **OpenAI's engine:** still never run.

### Later (not built)

- Choosing which pages of a site she reads, and reading a second site.
- Naming, in a call's notes, the source of a fact she already knew (today only a looked-up answer names one).
- The exact cost of a look-up when the provider serves part of it from its cache (today we record the upper
  figure).

## T-217 — Start screen, book a visit, website pages, small fixes

**Deployed 29 Nov 2026:** migration 56 (production is at 56), worker `746e8494`, web `estimator-lgoubory4`.
Commits are on `main` locally, not pushed.

### For you to try

- [ ] **Save your Availability once** ("Calendar", then "Availability", then "Save changes"). On production no
  business has saved it yet, and "Book a visit" is offered only after that.
- [ ] **Open your own quote link in a private window.** It should open on four choices: "Get an instant
  estimate", "Talk to Murph", "Book a visit", "Ask about my quote". Press each, and press Back from each.
- [ ] **Book a visit** with an email address you can read. Expect a confirmation email with a calendar file and
  a "Change or cancel" button, an email to you with the same file, and the visit in "Calendar", marked "booked
  from your quote link". Then change it, then cancel it, from the customer's email.
- [ ] **"Ask about my quote"** with an address one of your test quotes was sent to, then with an address that
  has none. The screen must say the same thing both times; only the first address gets an email.
- [ ] **Look at one customer email on your phone with dark mode on** (Gmail and Apple Mail if you can). The logo
  should sit on a white plate, 56 px tall. This is the one thing about the logo I could only see in a browser.
- [ ] **Your website form**, if you have it on a page: the same start screen should show inside it.

### On launch day

- [ ] **Set `CALENDAR_OPEN=all` and `ASSISTANT_OPEN=all` in Vercel, then redeploy.** That one change opens both
  for every business AND brings in the site's sections, plan lines, compare rows and trade page lines. Until
  then the site says nothing of either.
- [ ] **The other "Coming soon" marks are separate flags** in `apps/web/src/lib/marketing/plan-claims.ts`
  (WhatsApp, the phone app, on-site quotes, the room scan, a business's own address on the plan cards). For "no
  coming soon at launch", each needs its flag set or its line removed. Tell me which, and I will do it in one
  ticket.

### Not proven

- **The re-read as a queue job on production.** Locally the worker runs each job at once. The queue's own waits
  and retries only run on Cloudflare, and the first production re-read is due 30 days after a business first
  reads its website.
- **A real refusal from the email service.** The check's stand-in answers as Postmark's documentation says.
- **The logo's white plate in real mail programs that darken an email.**
- **The site with both switches "all" on production** (seen on a local server).

### What the next app build needs (nothing in the app was changed by this ticket)

Each of these exists on the web and in the routes today; the app shows none of them.

- **Bookings.** The list the web's "Calendar" shows (`GET /api/calendar/bookings`), with Move and Cancel. A
  booking can now have NO quote (a visit a customer booked): the row then shows what it is about, the address
  and the customer's phone, and there is no quote to open.
- **A notification about a booking with no quote.** The phone is already sent one (on the "Accepted estimates"
  switch) when a customer books, moves or cancels a visit. It carries no quote, so today a tap on it opens
  nothing useful. The app needs a Bookings screen for it to open.
- **Calls.** The list and one call's notes and transcript (`GET /api/assistant/calls`, `/api/assistant/calls/{id}`),
  the notification of a call (already sent), and the line "her notes could not be emailed" when that happened.
- **Call status.** New, Called back, Estimate sent, Booked, Done: shown on a call and changed from it.
- **The assistant's setup status.** Whether she is set up, on or off, the minutes left, and how many things
  wait to be confirmed, with a link to the web for the setup itself.
- **Service fields.** "Time needed" and "Typical job" on a service. The app has no screen that shows or edits a
  service today, so this is a new screen (or a read-only line on a quote), not a fix.
- **Settings fields.** "Based in" and the time zone. The app sends the phone's time zone once, at first sign-in,
  and shows neither field.
- **Availability** (only if the app is to edit it): working hours, the booking settings, and the two new ones,
  "Customers can book a visit without an estimate" and "Visit length".

### Later (not built)

- The start screen's counts on the Analytics page (they are being kept from today).
- A deposit for a visit.

## T-220 — Store badges, call fixes, visits changed on a call, business phone, the home section, the pre-made demo

**Deployed 29 Nov 2026:** migration 58, then the web (last `estimator-9czz4kvfg`), then the worker (`dbae61a1`). Live now:
the badges, `/get-app`, her section after "What homeowners want", the recorded sample call (the live demo is
off), her new wording, the business phone, and her visit tools.

### For you to do

- [ ] **Check the spending limit of the Google project your production key is in** (ai.studio/spend). On the
  evening of 29 Nov the voice engine closed every call at once for a while with "your project has exceeded its
  monthly spending cap". That is why the live demo failed. If production's key is in the same project as the
  key on the Mac, customers' calls were refused in that time too.
- [ ] **Create the tests' own model key**, in a Google project OF ITS OWN (a second key in the same project
  shares the limit, which defeats the point), with a small spending limit. Add it, as `GEMINI_API_KEY_TEST`,
  to `apps/web/.env.local` and to `apps/worker/.dev.vars` on the Mac. Never set it in Vercel or on the
  production worker (production ignores it). Until it exists `pnpm check:full` refuses to ask the real model,
  and the help assistant's real-model check (`t198`) cannot be run again.
- [ ] **Your UK business is saved as United States.** That is the whole of "why did she say dollars": Settings,
  "Region" says United States, and everything followed it. Open Settings, choose "United Kingdom", check
  "Currency" says GBP, and save. The amounts in the price list are not converted. A note under "Region" now
  says when the time zone and the region disagree, and a NEW business starts on the region its time zone
  belongs to.
- [ ] **Remove `APP_STORE_URL` and `PLAY_STORE_URL` from Vercel** if they are set: nothing reads them now.

### For you to try

- [ ] On an iPhone and on an Android phone, open qolumns.com: your own store's badge comes first. On a
  computer, scan the QR code beside the badges with each phone: it opens that phone's store.
- [ ] In the portal, "Get the app" near the bottom of the menu. On an iPhone, Safari shows its banner for the
  app at the top of the portal.
- [ ] On Home, "Hear Murph take a call": Play, Pause, Replay, "Captions on", "Sound off". From a UK
  connection she says pounds and "Monday 30 November".
- [ ] Ring her from your quote link and ask to move a visit you booked with the same email or phone number,
  then to cancel it. Then try one that starts within your cut-off: she should say the team will call you.
- [ ] Add a "Business phone" under Settings, have something passed on, and read the customer's email.
- [ ] `/admin/voice-test` (while it is switched on): "What she did", for any call made from today.

### Decide

- **The room scan is no longer marked "Coming soon".** It is part of the iPhone app, and the app is live. If you
  want the mark back until you have scanned a room with the store build, it is one line
  (`lidar_scanning` in `lib/marketing/plan-claims.ts`).
- **`/get-app`, not `/app`.** The ticket named `/app` for the QR code's address. That is the portal's own home,
  so the address is `/get-app`.
- **The rest of the site is in dollars for every visitor.** The ticket took the site to follow the visitor's
  region already. It does not: the hero, the price sentence and the plans are US dollars for everyone. Only
  the samples in her section follow the visitor now. A site-wide change is its own ticket.
- **The sample call says a date aloud** ("Monday, November 30th"). It will sound old in time. Recording it
  again is one command (`Docs/testing.md`), about 10 cents.
- **The caller in the sample call is the engine's own second voice**, reading scripted lines. Her side is a
  real call.

### Not proven

- A real customer moving or cancelling a visit by voice (her tools are proved against the real calendar; that
  she finds the right moment to use them is from one's own ear).
- That she no longer asks for free times in the middle of the questions on a real call. The server now refuses
  to give them, whatever she does; her own restraint was seen on the recordings only.
- The sound of the player in Safari on an iPhone and in Firefox. The check's browser cannot play the file's
  format, so there the player's silent clock ran. I listened to neither recording: I cannot.
- The Smart App Banner on a real iPhone, and both badges opening the right store on real phones.
- Google's attribution line was taken as Google has long published it; its guideline page did not give its
  text to a script. Apple's was read from its page.
- `t198` with the real model (needs the test key).

### Later (not built)

- The whole site in the visitor's own currency.
- A welcome email and an onboarding step about the app: neither exists today, so there was nothing to change.


## T-219 — Murph's proper handover, the website and Murph's own page

**Deployed 29 Nov 2026:** migration 57, then the worker (`c1311b1a`), then the web (`estimator-he3omlfoq`).
Your site shows nothing new until you set `ASSISTANT_OPEN` to exactly `all` and redeploy: `/murph` is 404 and
Home is as it was.

### What changes for a business today (her switch is still a list, so the site shows nothing new)

- **When Murph cannot finish something, you get it properly and at once.** A call back, a message, a complaint,
  something urgent, a question the caller needs answered, an estimate that would not send: one email and one
  notification, starting with what to do ("Call Megan back about the start date, today"), then who, what they
  want, how urgent, what she already did, and what she told them.
- **The customer is told when to expect you**, by your working hours, and gets a short email saying the same.
- **One reminder** if the call is still "New" four working hours later. Never a second.
- **You no longer get her notes by email for a call where she passed something on**: you already have that
  call's email, and it links to the notes and transcript. Say if you would rather have both.

### For you to try

- [ ] **Leave her a message.** From your quote link, "Talk to Murph", then say "Can you pass a message to the
  team?" and give one. Listen for her saying the main point back once, and when someone will be in touch.
  Then look at: your email (one, starting with what to do), your phone, the "Calls" tab (the call shows
  "Today" and the same line), and the inbox of the address you gave on the form (a short confirmation).
- [ ] **Mark it "Called back"** on the Calls tab. Leave a second one "New" over four working hours and you
  should get one "Still waiting:" email.
- [ ] **Your working hours.** The promise ("today" or "within one working day") follows the hours you saved
  under Availability. No business had saved Availability on production when I last looked: until you do, it
  is taken as 9 to 5, Monday to Friday, in your time zone.

### When you launch her to everyone (set `ASSISTANT_OPEN` to `all` in Vercel, and redeploy)

That one change turns on, together: the tag above Home's headline, "Murph" in the menu, her section after the
hero with the live demo, her tile, her three questions, the mission line, and the page `/murph`. Until then
none of it is on any page (checked: five pages are character for character what they were).

- [ ] **Look at Home and `/murph` first** (the screenshots are in the report; they are from this Mac).
- [ ] **Try the demo call yourself** as soon as it is on. It has never been made with the real voice engine:
  only her tools and the page were checked. Ask for a price, a visit and to leave a message. Each thing she
  "does" should say on screen that nothing happened.
- [ ] **The demo costs us by the minute.** It is two minutes at most, three a day for one visitor, 150 a day
  for the whole site, then a sample call is shown. To change the day's numbers set `ASSISTANT_DEMO_DAILY_CAP`
  and `ASSISTANT_DEMO_PER_VISITOR` in Vercel (0 for the first shows only the sample).
- [ ] **`CALENDAR_OPEN` to `all` too**, or "Then they pick a time. No phone tag." is not drawn.

### Decide

- **"Books and changes visits"** is your wording for her third job. She books. A customer changes or cancels
  from their own confirmation; she cannot move a booking on a call. Say if you want the card to read "Books
  visits" until she can.
- **A phone number for your business in the customer's confirmation.** A business keeps no phone number with
  us, so that email gives your email address only.

### Not proven

- A real demo call, and what she says in it.
- That she says a message's main point back once (she is told to; no real call has taken a message).
- The reminder's wait on Cloudflare's queue over real hours, and across a real weekend.
- **The help assistant's check with the real model (`t198`) did not pass today.** The model service answered
  "busy" (429) to most of its questions after an hour of real-model checks on this machine's key. Nothing of
  the help assistant changed in this ticket and it passes with the stand-in. Worth one look: ask the help
  panel on qolumns.com a question. If production's key is the same one, it may be answering "I couldn't answer
  just now" until the limit clears.

### Later (not built)

- Job updates to customers, and a phone number for her (both only "Coming soon", on `/murph`).
- Her moving a booking on a call. A sample call with sound. The on-site app's list of what was passed on.


## T-218b — Calls from the quote link and the website form now start

Deployed 29 Nov 2026 (web `estimator-726w9cjzk`). The fault: the bot check's element was inside the details
form, the form was gone when the token was asked for, so the check never ran and every call was refused.

### For you to do (one minute)

- [ ] **Make one call from the quote link, signed out**: `qolumns.com/quote/harbor-lane-painting-e5cd`, "Talk
  to Murph", any details, "Start the call". She should answer. **This is the one thing I could not confirm on
  production**: Cloudflare asked my automated browser to tick its "Verify you are human" box, and a script
  must not tick that. Everything up to the box was confirmed there (Cloudflare's script loads as the form
  opens; the page says what to do). On this Mac, with Cloudflare's own test keys, the whole call starts and
  `/api/public/assistant/start` answers 200.
- [ ] **If Cloudflare shows YOU a box to tick**, it appears under the card with the line "One more step: tick
  the box below to confirm you are a person. Your call starts as soon as you do." Tick it and the call starts.
  Most people never see the box; Cloudflare decides. If you see it every time in a normal browser, the widget
  in your Cloudflare dashboard (Turnstile, the site's widget, "Widget mode") may be set to something other than
  "Managed": tell me and I will look at what the page can do.
- [ ] **If a call is refused**, Vercel's log now says why in one line that starts
  `[Assistant] the human check refused a call:` (no token / Cloudflare said no / Cloudflare unreachable).
  Vercel keeps logs about an hour.

### Not proven

- **A call starting on production** (above).
- **A person ticking Cloudflare's box and the call that follows.** The box and the page's line were seen;
  nothing of mine ticks it.

### Good to know

- **The call-back form had the same fault** (it sent no bot-check token; it went through anyway, because a
  form goes ahead without one). Fixed by the same change. Visits, "Already have a quote?", the request form,
  signup and the private voice test were right; each is now held by a test.
- **A visitor whose browser blocks Cloudflare cannot call her.** They get one silent second try, then "The call
  could not be started just now. Please try again, or ask for a call back." and the call-back form. That is
  your rule from T-215 (a call costs money from its first second), not a fault. Before today they were told
  "We could not confirm you are a person", which now appears only when Cloudflare itself says no.
- **The checks now run the real bot check** (three small sets with Cloudflare's published test keys). They
  need the internet, and they are in the full level.

## T-218 — Murph, "Assistant Murph", and the start screen as large choices

**Deployed 29 Nov 2026:** web `estimator-q0w5uk5u0`. No migration, no worker. Commits are on `main` locally, not
pushed.

### For you to try

- [ ] **The menu.** "Assistant Murph" is under Work, on a soft red ground. Open it: it turns into the green pill
  like any selected item. Do the same in the phone menu.
- [ ] **Listen to her say her name.** Make a test call ("Call Murph" on her page) and ask "What is your name?".
  It should be one syllable, to rhyme with "surf". On my local call a second model heard exactly that, but that
  is a model's ear and not yours. The recording of that call is at
  `scripts/hardcore-test/results/t218/her-voice.wav` on this Mac, if you would rather hear it first.
- [ ] **Your quote link**, in a private window. With her on and Availability saved it opens on three large
  cards under your logo and name, with "Already have a quote?" as a small link under them. Switch her off and
  untick visits: it opens straight on the form, with the link under the form.
- [ ] **Your past test calls keep the old name in their transcripts** (4 calls on production). That is what was
  said on those calls; I left them as they are. Say if you would rather they were removed.

### Not proven

- **Her name by a person's ear**, and on the OpenAI engine (which has still never made a call).
- **The start screen on a real website of another company** (seen in a frame on another origin, and through
  the real loader's inline and floating placements, on this Mac).

### Later (not built)

- A business writing its own line in place of "How can we help today?".
- The on-site app: the list under T-217 stands; add to it that the app's menu or tab for her should carry the
  same label, "Assistant Murph", from the shared constant.

## T-222 — Service setup can never fail silently

**Deployed 1 Dec 2026:** migration 61, worker `c01e7eb0`, web `estimator-7p1xuozvy`. Commits are on `main`
locally, not pushed.

### For you to do

- [ ] **Remove `AI_THINKING_COMPILE` from Vercel.** It does nothing there any more: the web app no longer turns
  words into prices (the worker does, as a job), and the registry now says "low" for that task itself. No
  redeploy is needed for the removal to be safe; it takes effect at the next deploy.
- [ ] **Re-enter the two test businesses** (you said you would):
  - Bliva Limited, "Window Cleaning": it has only a minimum charge and a base fee. It now shows "Not priced"
    with "Set prices". Until you set its prices, a request for it waits for you and no price is sent.
  - Pravien's Ltd, "Alloy Repair": the same, and its "Size of your Wheel in inches" question changes no
    price. Open it, describe the prices again ("Describe your pricing"), and on the review either set a price
    for each size or keep the question as information only.
  - Pravien's Ltd, "Wheel Repair": its four per-wheel counts are all optional. Nothing to re-enter: the form
    now asks for "at least one of these", and a request with none of them waits for you.
- [ ] **Billiom has four services with no price at all** (Commercial Decorating, Domestic Decorating, Painting
  & Decorating, Wallpaper Hanging: no price line, no minimum, no base fee). They are switched on and now show
  "Not priced". Every request for one waits for you with "This service has no prices set". Set their prices, or
  switch them off.

### For you to try (signed in, on production)

I could not do these two: I have no sign-in to a test business, and the browser on this Mac was signed out.
They are the ticket's own deploy checks, and the first is also the first setup job to go through production's
queue, so please do it soon and tell me what you see.

- [ ] **A long price list completes.** Signed in as a test business: "Services", "Edit" on any service (or
  "Add Service"), "Pricing Setup", and in "Describe your pricing" paste a price list of 40 lines or more.
  Press "Compile Pricing". You should see the three steps ("Reading your prices…", "Making questions…",
  "Checking…"), then the review within about a minute: "Here's what your pricing will do:", a note naming the
  lines left out past ten, and "Two examples, priced with these rules". Reload the page while it works: it
  should come back to the result. Press "Discard" if you do not want to keep it.
  - If instead you see "This is not available right now" at once, the web app could not hand the job to the
    worker. If you see "We lost track of this" after seven minutes, the queue took the job and nothing ran
    it. Either way tell me which.
- [ ] **A skipped pricing step leaves a "Not priced" service.** With a new test business (setup opens by
  itself): "Something else", "I'll describe it", describe one service with no price, "Continue", "Looks right —
  continue", then "Skip for now" on the pricing question (the line under it says what that means). Finish
  setup. The last screen should list the service as "Not priced" with "Set prices"; on "Services" it should
  show "Inactive" and "Not priced"; and your quote link should not offer it. Open it with "Set prices": what
  you typed should be under "What you told us".
- [ ] **(When you re-enter Bliva's Window Cleaning.)** Before you change it, it is the live case of the other
  half: it is switched on with no prices. Send it one test request from its quote link. It should arrive as
  "Needs your approval" with "Held because: This service has no prices set, so no price was sent to the
  customer", and the customer's page should show no price.

### What you will notice

- **"Compile Pricing" and setup's "Set Pricing" no longer hold the page.** They show their steps, and you can
  leave or reload: the result is there when you come back.
- **Under the prices, two examples** ("A small job", "A typical job") with the answers used and the total.
- **A question that changes no price must be decided once** when you next edit a service that has one: "Set a
  price for each option" or "Keep as information only". Ten services on production have such a question
  (17 questions; the list is in the changelog under T-222, item 20).
- **Every question a price is worked out from is saved as required**, whatever was ticked.
- **"What you told us"** at the top of a service's "Pricing Setup", for services whose prices are described
  from now on. Services described before today have no words kept (they were held nowhere).

### Not proven

- **The two signed-in checks above, on production.** Everything they cover passed on the local stack (136
  checks, and 31 with the real model), and the signed-out side of production was checked after the deploy.
- **A setup job through production's queue** (the first check above is it).
- **A scanned document or a photo of a price list**, end to end.
- **Two checks fail that are not this ticket's** (the first was run on the commit before and fails the same
  way; the second I only read: the code it trips on is T-221's and untouched here): `verify-t180` (the Stripe
  sandbox does not mark a failed renewal "past due" within the script's wait) and `verify-t153` (the public
  demo's "one photo at most" check sends the same file twice, and since T-221 that is one photo). Each wants
  a look of its own.

### Later (not built)

- Murph's notes of unfinished calls are still written inside a page load and the daily job (up to 100 calls,
  20 seconds each at most). This ticket was told not to change Murph; it wants a ticket of its own.
- Fifteen dashboard and admin pages still read answers by hand and could show an error's own text (none talks
  to an AI route). The list is in `apps/web/src/__tests__/no-raw-errors-t222.test.ts`.
- A second provider for "Describe your pricing" when the first is busy (today: a plain "very busy, try again in
  a minute").

## T-223 — Estimates are right, photos are optional, and the site can be found

**Deployed 1 Dec 2026:** migration 62, worker `46bc6929`, web `estimator-3xes2yucr`. Pushed to `origin/main`
(with T-222's three commits).

### For you to do (signed-in checks, in order)

1. **Turn on page views.** Vercel → the `estimator-web` project → Analytics → Web Analytics → Enable. Until
   you do, the page-view script answers 404 on the site (harmless, but nothing is counted). Then open
   `https://qolumns.com/` in your own browser, with the Network tab open: `/_vercel/insights/script.js` should
   answer 200 and one request should go to `/_vercel/insights/view`. An automated browser cannot check this:
   Vercel's script does nothing in one.
2. **Nothing to do about the Meta Pixel.** It is in the code from before this ticket, but it is off on
   production: `NEXT_PUBLIC_META_PIXEL_ID` is not set in Vercel. So the public pages set no cookie. If you ever
   set that value, Meta will set its own cookies there, and the site will need a notice.
3. **The sign-up question.** Open `https://qolumns.com/signup` signed out. Under the password there is
   "How did you hear about us? (optional)" with "Choose one" selected. Sign up a test business choosing
   "AI assistant such as ChatGPT" and confirm its email.
4. **The "Sign-ups" page.** Signed in as the platform admin, open `https://qolumns.com/admin/signups`. The
   new business is at the top with today's date, where it came from, "AI assistant such as ChatGPT", and four
   steps, none done yet. Finish setup for it and reload: "Setup finished" is done.
5. **Photos optional, in the editor.** As that test business: "Services", "Edit" on a service, "Next" to
   "Scope & Photos". You should see "Photos" with two choices, "Optional" and "Required". Choose "Required":
   "How many, at least" appears. Choose "Optional" again and save.
6. **A request with no photo.** Open the test business's quote link in a private window, ask for that service
   with no photo, and send it. The estimate page should show a price and, under it, "Priced from your
   answers." On the dashboard, the quote's "What Qolumns understood" box should say "Priced from the
   customer's answers. No photos came with this request."
7. **A template.** "Add Service" → a template (for example Water Heater Replacement): on "Scope & Photos" it
   should now start as "Optional".
8. **WhatsApp's date.** Signed in as a business that has not connected WhatsApp, open "WhatsApp" in the menu:
   the mark should read "Releasing 13 December". "Settings" → "Billing": the WhatsApp line on the Pro card
   should carry the same mark.
9. **Search Console.** In Google Search Console and Bing Webmaster Tools, submit
   `https://qolumns.com/sitemap.xml`.

### By 13 December

- [x] **Either open WhatsApp or move the date.** Done: opened 6 December 2026 (T-235: open in the code, the reminder no longer fires). To open it: set `WHATSAPP_CONNECT_OPEN=all` in Vercel and
  deploy. The mark then goes everywhere by itself, Pricing's row becomes a tick and "Connect" opens. To move
  it: change `WHATSAPP_RELEASE_DATE` in `apps/web/src/lib/marketing/whatsapp-release.ts` (one line) and deploy.
  If you do neither, the site says "Coming soon" from 13 December (never a past date), and from 11 December
  you get one email a day at the alerts address saying so.

### Decisions I made that you may want to overrule

The full list, with the reason for each, is in `Docs/CHANGELOG.md` under T-223, "Decisions the owner may want
to overrule". The ones most worth a look:
- With photos optional, a customer may send neither a photo nor the size. They are asked for it, or the quote
  waits for you. The form does not insist on one of the two.
- 15 of the 19 templates no longer ask for a photo (water heater and HVAC among them).
- `/get-app` is in the sitemap because the ticket lists it, but it is a redirect to the app store. I would
  take it out.
- Some page titles and descriptions were shortened to fit the limits.
- `/quote/<business>` is not "noindex" (the same page is a Pro business's own address).

### Deploying the web app from now on

`bash scripts/deploy-web.sh` deploys to production and then tells IndexNow (Bing and others) which pages to
read again. `npx vercel deploy --prod --yes` still works; it just sends no ping.

### Not proven

- **The signed-in steps above, on production.** Each passes on the local stack (96 checks).
- **Page views really counted** (step 1: only a person's browser can show it).
- **A critical finding holding a real quote.** The rule is unit-tested; no real check found anything critical
  in the runs here.
- **A real call with Murph** (owed since T-221; not run in this ticket).
- **`verify-t180`** (the Stripe sandbox's renewal timing) still fails, as before. Billing was not touched.
- **The chat form is slow with the real model:** 25 seconds for a first turn, against the route's limit of
  30. In one run it passed the limit twice and answered "Internal server error". It wants a ticket.
- **"Ask Qolumns"** answered 31 of 33 test questions rightly; one answer came after the time the check allows.

## T-224 — Cost and speed before the 1 January price rise, with no loss of quality

Deployed 2 Dec 2026, about 00:30 UTC: migration 63 (production is at 63), worker `597a7c15` (back: `46bc6929`), web `estimator-3hnyz9jx5` (back: `estimator-3xes2yucr`). The migration can stay if you go back. Commits pushed to `origin/main`.

What it did, in one paragraph: an estimate reads its photos once even when a job is retried, measures with two
passes before it asks for a third, and stops a request it has given up on. Murph starts a call without working
every price out again. Home and Quotes ask one small question every 20 seconds. A customer's estimate page
arrives with the estimate already in it. Seven new US templates. And the estimate faults T-223 listed are
fixed. **Nothing that was measured to change a value or an answer was switched on:** the list of what was
tried and left is in `Docs/CHANGELOG.md` under T-224, "Kept as it is because of quality".

### For you to do (signed in, on production, in order)

1. **Home follows by itself.** Sign in to a test business and leave "Home" open. In a private window, send a
   request through that business's quote link, for a service set to "Show the estimate, then I confirm it" or
   "Hold until I approve". Do not reload. The request should be on "Home" within about 20 to 25 seconds, and in
   "Quotes" too.
2. **The menu's numbers.** In the private window, start another request, give a name and email, and stop there.
   Within about 20 seconds the number beside "Unfinished requests" should go up without a click. Open it: the
   number clears and stays cleared.
3. **A customer's estimate page.** Open a sent estimate's link in your own browser, and on your phone. The
   estimate should be there at once, with no "Preparing your estimate…" first. Check "Valid until" shows the
   right date and the logo shows. Back on the dashboard, that quote should now say it was opened.
4. **The logo, everywhere.** For a business with a logo, look at: the quote link's form, the start screen, the
   estimate page, the top of the call screen during a call with Murph, "Settings" then "Branding", and the
   business's own address (`name.qolumns.com`). The logo should show on each. Its address changed in this
   ticket, and the picture itself could not be checked on this machine.
5. **A change to a service shows at once.** Rename a question on a service, save, and reload the quote link in
   the private window. The new words should be there straight away.
6. **Murph's button, on an iPhone in Safari.** Open an estimate link for a business with Murph on, and press
   "Talk to Murph" the moment the page appears. The button should say "Starting…" and the call should start
   with no second press. This one case could not be tried here.
7. **A call with Murph.** Call a business whose prices she may give in full, twice in a row, and ask what a
   service typically costs: the figure should be the same both times, and the second call should start no
   slower than the first. Then change that service's price, wait a minute, and call again: she should give the
   new figure. For a business set to give no prices on a call, ask for an estimate: she should decline as she
   did before.
8. **The chat form.** On `/demo`, in the developer view, choose the chat form and send a first message with a
   name and an email. A reply should come within a few seconds most times. Tell me if it is over 10 seconds
   more than now and then.
9. **Analytics.** Open "Analytics" for a business with quotes: the figures should be what they were. On the
   admin list of businesses, each should show its number of quotes.
10. **The PDF.** Download a quote's PDF. Press "Edit", change a price and save. Wait a little over two minutes
    and download again: the PDF should show the new price.
11. **The editor's new refusal.** Open a test estimate, press "Edit", add a line with a minus amount larger than
    the whole total, and press "Save". The editor should say "These lines add up to less than zero. A total
    cannot be below zero: change or remove a line, then save again." and save nothing.
12. **A customer's own unusual number.** With a test business in the United States that uses the Exterior
    Painting template, send a request from the quote link and type a wall area far larger than any house. The quote should wait for you
    with "Held because: The customer gave … That is outside the usual range for this service." The price on it
    is worked out from the number as typed.
13. **The seven new templates.** As a business in the United States: "Services", then "Add from a template".
    There should be 16 groups, the last seven "Cleaning (US)", "Moving (US)", "Pest control (US)",
    "Roofing (US)", "Handyman (US)", "Landscaping and lawn care (US)" and "Tree care (US)".
14. **Check the starting prices of those seven before they are promoted.** They are typical national figures
    from judgment, not researched data (`apps/web/src/lib/vertical-packs/*-us.ts`: cleaning, moving, pest
    control, roofing, handyman, landscaping, tree care). Roof Replacement's rates per square foot assume a roof
    1.3 times the floor it covers.
15. **Make a test key for Anthropic.** Create `ANTHROPIC_API_KEY_TEST` in an Anthropic workspace of its own,
    with its own spending limit, and put it in `apps/worker/.dev.vars`. The overflow proof will not run without
    it.
16. **One read-only question to the production database**, to settle whether a cache for Murph's look-ups is
    worth building. In the Supabase SQL editor:
    `select jsonb_array_length(cost_json->'lookups') as n, count(*) from assistant_calls where kind = 'customer' and jsonb_typeof(cost_json->'lookups') = 'array' group by 1 order by 1;`
    If most calls that look anything up do so three times or more, it is worth building. If most do so once, it
    would cost more than today.
17. **Two things to look for in production's logs and settings.** In the web app's log, the lines
    `[ServiceMatcher] no answer from the model (TimeoutError)` and
    `[WhatsApp intent] no answer from the model (TimeoutError)`: on this machine today's model was cut off by
    the product's own 8-second limit in about one request in six, each a silent "it matches" or "stay silent".
    Vercel keeps logs for about an hour. And in Vercel's settings, whether any `AI_MODEL_…` or `AI_THINKING_…`
    value is set: the measurements assumed none.

### From now on

- **Deploy the worker first, then the web app.** A new web deploy makes Murph work every typical price out
  once more, from the worker that is live at that moment. If the worker is ever deployed after the web app,
  deploy the web app again.
- **Migration 63 goes before the web app**, on any machine this is set up on.
- `pnpm check:full` now asks the Help assistant five questions, not 33, unless the help pages changed since the
  last commit. To ask all 33: `HELP_EVAL_ALL=true pnpm check:full`.
- A script you run by hand that asks a real model stops at once without `GEMINI_API_KEY_TEST`. Start the web
  app for one with `node scripts/checks/with-test-key.mjs pnpm dev:web`.

### Decisions that are yours

**The senior review of a measurement is switched off, as you decided on 1 Dec.** Nothing for you to do. To
bring it back as it was: set `SENIOR_REVIEW=on` on the worker. The follow-up you set aside (measure the wall
the business's rate is for, whole or less openings, from its configuration) is noted in the changelog and is
not part of T-224. If you have a few real photos of walls whose size you know, they would make that ticket's
measurements much stronger: `scripts/hardcore-test/senior-truth-t224.mts --fixtures <file.json>` takes them.

The full list, with the reason for each, is in `Docs/CHANGELOG.md` under T-224, "Decisions the owner may want
to overrule" (31 of them). The ones most worth a look:
- **A customer's own number outside the usual range is now priced as typed, and the quote waits for you.** It
  used to be cut to the range without a word. Expect a few more quotes waiting.
- **A quantity nobody gave is always asked about, or the quote waits for you.** A low rate used to go out
  priced at one unit.
- **Reading smaller copies of photos is switched off.** It did not make the model cheaper. The copies are made
  from now on, and `VISION_COPY=on` on the worker switches the reading on if big phone photos prove slow.
- **Murph's emails.** A call that passes something on sends you one email at once, with the full notes one
  button away. If you want more in the inbox: the transcript so far in that email, or a second email when the
  call went on to do something afterwards. Neither is built.
- **The chat form sends its request a second time when the first has not answered in 6 seconds.** It costs
  about a seventh of a cent on those turns and its benefit is not proven. One number switches it off.
- **Home and Quotes follow within about 20 seconds**, not 5.
- **Old PDFs of a quote are removed two minutes after a new one is made.** An old PDF link opened again then
  says "not found".
- **The seven templates have no card on the site's "Who it's for" page**, and its "Businesses like:" pills
  still name tree work, lawn care, handyman jobs and moving as trades without a template. Say if you want the
  cards.
- **Roof Repair asks for no photo** (it is priced by the kind of problem the customer picks), and **Roof
  Replacement is priced on the home's floor area**, not the roof's.
- **Two price rules on the job total both apply, the second on the price after the first.** Say if "job total"
  should mean the price before any adjustment.
- **A half penny of tax now always rounds up:** a penny more on some totals, never at 20%, 8% or 8.25%.

### Found, not this ticket's, and wants a ticket

- **The worker skips some add-ons as "already part of the service".** On the local data its rule calls 36 of
  107 add-ons covered, "Expansion tank" and "Drain pan" on Water Heater Replacement and "Accent wall" on
  Interior Painting among them. An add-on the customer asked for in words is then not added.
- **A customer who uploads photos and sends the form more than a day later** gets "One or more asset IDs are
  invalid": the daily clean-up removed the photos.
- **The local worker still uses the main Anthropic key** when a busy call overflows, so a real-model check run
  can still reach Anthropic on it.
- **The templates help page still says "Setup takes one trade"**; setup has taken up to four since T-204.

### Not proven

- **The steps above, on production.** The ticket's own script passes on the local stack (167 checks), but it
  covers none of Murph's part.
- **Murph's part end to end** (steps 6 and 7): unit-tested only.
- **Whether saving a service really stores Murph's typical price on the live host.** If it does not, nothing
  is wrong: her next call works it out, as before.
- **The chat form in a slow spell of the provider's:** about half the first replies still took over 10 seconds
  in the one spell measured.
- **An old PDF really being removed** (step 10): it needs the PDF service, which this machine does not have.

From the deploy and the signed-out checks: nothing to add. The form settings are cached by the CDN as intended (a first request missed, the second was served from it), so after you save a change to a service or its questions, give the public form up to a minute before judging it; "Try it" in the dashboard always shows the saved state.

## T-225 — Reliability and SaaS basics, the T-224 follow-ups, and nothing slower or worse

Deployed 2 Dec 2026, about 13:35 UTC: migration 64 (production is at 64), worker `5b224d24` (back: `597a7c15`), web
`estimator-105g36afl` (back: `estimator-3hnyz9jx5`). The migration can stay if you go back. Commit `da034cf`.

What it did, in one paragraph: the measurement passes start together again and every photo is uploaded once
(two of T-224's choices undone). A small model call that gets no answer is never counted as a "yes" or a "no":
it is asked once more beside the first, and if it still says nothing the quote waits for you with the reason.
A price line measured from photos can now say what it is charged on (the whole wall, or the wall less windows
and doors), which made the measurement far closer to the true size. Sixteen cards on "Who it's for". The daily
job is eight jobs; every email and PDF request has a time limit and one retry; the dead-letter queue is read. A
business can download its data and close its account in Settings. Error reports, two health addresses, and a
backup that has been restored once. Nothing was meant to be slower: the timings are in `Docs/CHANGELOG.md`
under T-225.

### For you to do (signed in, in order)

1. **URGENT: set `DOCRAPTOR_API_KEY` in Vercel, Production.** It is not set there (read by name on 2 Dec).
   Since T-225 the live site never makes a watermarked test PDF, so until the key is set: a quote that already
   has its PDF still downloads it; a quote with no PDF yet simply shows the customer **no "Download PDF"
   button**, with no error; your own "Download PDF" in the dashboard fails for such a quote (the route
   answers `503 PDF_NOT_CONFIGURED`); you get the alert "A PDF could not be made" once per server instance. Set it with
   `printf '%s' 'KEY' | npx vercel env add DOCRAPTOR_API_KEY production --sensitive --yes`, redeploy the web app
   (`bash scripts/deploy-web.sh`), then download the PDF of a quote that had none: it should be a real
   document, with no "TEST" watermark.
2. **Backups. Today production has none.** It is on Supabase's Free plan, which keeps no automatic backups
   (the backup list is empty and point-in-time recovery is off).
   - Run `bash scripts/backup-database.sh` **now**, and again **before every migration** (and weekly until the
     plan changes). It needs `supabase login` and Docker, writes to `~/qolumns-backups/<date and time>/`, and
     the folder holds customers' personal data: keep it private and encrypted, never in the repository.
   - Decide on Supabase Pro. On supabase.com/pricing, read 2 Dec 2026: Pro is "from $25/month" with "Daily
     backups stored for 7 days", restored from the dashboard; point-in-time recovery is an add-on at "$100 per
     month per 7 days retention"; the Free plan lists automatic backups as "Not included" and says "Free
     projects are paused after 1 week of inactivity". Keep the script for the copy before a migration either way.
   - The files in Cloudflare R2 (photos, documents, PDFs, logos) are in no backup at all. A decision still to
     take (see Follow-ups). How to restore is in `DEPLOY.md`, "Backups and restoring".
3. **Error reports (Sentry, free "Developer" plan: 1 user, 5,000 errors, 30 days; read on sentry.io/pricing,
   2 Dec 2026).**
   1. Create an account at sentry.io. When asked where data is kept, choose **EU** (it cannot be changed later).
   2. Create one project, platform "Browser JavaScript", named `qolumns`. Skip the "install the SDK" steps:
      nothing is installed.
   3. Settings, Projects, qolumns, **Client Keys (DSN)**: copy the DSN. Under **Security & Privacy** leave the
      data scrubbers on and turn ON "Prevent Storing of IP Addresses".
   4. Send a test event from your Mac, in the repo folder:
      `SENTRY_DSN='<the DSN>' npx tsx scripts/error-report-test.mts`. It should say "the tracker answered 200",
      and an issue "TestEvent" appears under Issues within a minute. Its message must read "… Reach me at
      [email] or [number]: …". If you can read an email address or a phone number there, stop and tell me.
   5. Set the DSN under three names: **`SENTRY_DSN`** in Vercel Production, **`NEXT_PUBLIC_SENTRY_DSN`** in
      Vercel Production (not sensitive: it is public by design, and it only takes effect at a build, so
      redeploy the web app), and **`SENTRY_DSN`** as a worker secret
      (`cd apps/worker && npx wrangler secret put SENTRY_DSN --env production`).
   6. Keep Sentry's default alert ("email me when a new issue is seen"). Delete the "TestEvent" issue.
4. **An uptime monitor (UptimeRobot, free plan: 50 monitors, checked every 5 minutes, email alerts, allowed for
   commercial use; read on uptimerobot.com/pricing, 2 Dec 2026).** Create a free account with the address alerts
   should go to, and two "HTTP(s)" monitors at 5 minutes:
   - "Qolumns web": `https://qolumns.com/api/health`
   - "Qolumns worker": `https://estimator-worker-production.billgajen.workers.dev/health`
   Both should show "Up" within a few minutes. When one goes down, open the address in a browser: the check that
   says "fail" names the service (database = Supabase, queue = the worker, storage = R2, email = Postmark;
   the worker's `scheduled` = its 5-minute check has not run for 15 minutes).
5. **A second place for alerts (optional): `OPS_ALERT_WEBHOOK_URL`.** An `https://` webhook that takes a JSON post
   (a Slack incoming webhook; for Discord, its webhook address with `/slack` on the end). Set it in Vercel
   Production and as a worker secret
   (`cd apps/worker && npx wrangler secret put OPS_ALERT_WEBHOOK_URL --env production`), then redeploy the web
   app. Alerts then go to email AND the webhook, under one limit an hour; a day Postmark is down is no longer
   silent. Unset, alerts are exactly as before. The first real alert is the test: if Slack answers 400, tell me.
6. **The daily jobs.** In Vercel, the project, "Cron Jobs": there should be eight (`expiry`, `reminders`,
   `cleanup`, `rereads`, `typical-prices`, `calls`, `whatsapp`, `closures`). The next morning each should have
   a run with status 200. A 500 there comes with the alert "A daily job did not finish".
7. **Settings, "Your data" and "Close your account": on a TEST business only, with no paid plan.**
   1. "Settings", the "Business" tab, "Your data": press "Download my data". An email should arrive when the
      copy is ready; press "Download" in the same place and open the zip (twelve CSV and JSON files and a
      README; no photos or PDFs). This is the first real file the worker writes to R2 for it.
   2. "Close your account": press "Close my account…", type the business's name exactly, press "Close my
      account". The notice with the deletion date should show on every dashboard page; the business's quote
      link and website form should stop taking requests; an estimate it already sent should still open.
   3. Press "Keep my account". Everything should be switched back on as it was.
   Never close a real business to try it: 14 days later it is deleted for good. A close and keep on a business
   with a paid plan has only been tested against a stand-in for Stripe; try it in the Stripe sandbox first if
   you will rely on it.
8. **What a measured line is charged on.**
   1. In the editor: open a painting business's "Exterior Painting" service, "Pricing Setup", and open the
      "Exterior walls" line. It should ask "What do you charge this line on?" with "The whole wall" and "The
      wall less windows and doors", say "Not set: measured as it always has been." for an older service, and
      save either choice. "Clear my choice" takes it off again.
   2. In setup: start a new test business with the painting template. "Check your prices" should show the same
      choice on the exterior line, starting on "The whole wall". Also try "Describe your pricing": the review
      shows it for a line measured from photos.
   3. Send a request with house photos to a service set to "less": on the quote, under "What Qolumns
      understood", the measured size should end "; less windows and doors".
9. **Five services on production a "charged on" choice could affect.** Each has a price line measured from
   photos and no choice set, so each is measured exactly as before, with the old ambiguity (18% to 21% median
   error on the drawings; 4% to 7% once a choice is set). Decide for each, or tell the business:

   | Business (id) | Service (id) | Measured line |
   |---|---|---|
   | Bluum (`tnt_4cbe2121dc1e4139b4ed84e1`) | Exterior Painting (`svc_e08c34b502d1b826c4e1cf6b`) | Exterior walls |
   | Kent Painters Test (`tnt_76f7a07922d8d215c1e43d35`) | Exterior Painting (`svc_7c1b0828db839da4a3aaa9d7`) | Exterior walls |
   | Pravien's Ltd (`tnt_99744736ed58fd583cccf711`) | Painting (`svc_aaec11c6eefa3edcbdf2082e`) | Wheel preparation and painting |
   | Pravien's Ltd (`tnt_99744736ed58fd583cccf711`) | Welding (`svc_63620c45e429249f8012d0de`) | Wheel crack welding |
   | Texas Painters Test (`tnt_8d75fefa1e7deb3857b249f3`) | Exterior Painting (`svc_8d41f482813b477a10fe66d7`) | Exterior walls |

   The two wheel lines count rather than measure an area: "whole" or "less" may mean nothing there, and leaving
   them unset is fine.
10. **"Who it's for" and the footer.** On `/trades` there should be sixteen cards (were nine), the seven US
    trades among them. The footer's "Who it's for" should have fourteen links, two across on a phone and on a
    wide screen. A card or link for a trade without a page of its own (for example "Cleaning") goes to
    `/signup?template=<id>`; after sign-up, setup's first screen opens with that template ticked and nothing
    saved until "Continue".
11. **Check two US starting prices** with the others: Roofing (US) Roof Replacement's garage sizes (240 / 400 /
    600 sq ft at the one-story rate) and its rate for a roof size the customer gives ($5.50 a sq ft, $550 a
    square). And Moving (US)'s new figures, which are yours.

### From now on

- **Migration 64 first, then the worker, then the web app.** The web app of T-225 needs the migration.
- **Back up the database before every migration** (step 2), until the plan keeps backups.
- **Before a worker deploy, look at the dead-letter queue** (`npx wrangler queues info quote-jobs-dlq` in
  `apps/worker`; `DEPLOY.md`). Whatever is in it is handled by the new consumer.
- New alerts you may get: "A model gave no answer", "A daily job did not finish", "An email could not be
  sent", "A PDF could not be made", "A job ended in the dead-letter queue". Each at most once an hour.
- A quote may now wait for you with "We couldn't match the service" or "Photos could not be read …" where it
  used to be sent unchecked.

### Decisions you may want to overrule

The full list (45), with the reason for each, is in `Docs/CHANGELOG.md` under T-225, "Decisions the owner may
want to overrule". One line each, most consequential first in each part:

*Part A (T-224 undone, no silent defaults)*
- A request whose service could not be checked in time is HELD for you (7 of 39 on the test set), not sent
  unchecked.
- A small call that is slow is asked a second time after 3.5 s: about 4 calls in 10 ask twice; answered tokens
  up 12%, up to about 40% if the provider charges the request that was let go (about $0.0004 a call).
- A photo quote is held when reading the extras, the items or the catalogue match fails: on a bad provider day,
  more quotes wait for you.
- A check that did not run does not hold the quote, and a quote worded by the template is not held.
- A refused model key now holds every description-only request and alerts, where it passed them silently.
- A WhatsApp price request that could not be read in 8 s gets no reply and no second try; you are alerted.
- Murph's look-up asks twice when slow; only the answer used is counted in the call's cost.
- The passes start together again: a pass that is stopped may still be charged by the provider.

*Part B (charged on)*
- The painting templates carry the choice but set nothing: until a business chooses, the line is measured as before.
  (A default "whole wall" priced the test front about 1.5 times higher, and in GB hit the template's plausible range.)
- The senior review is back for "less" lines whose passes disagree, on five reviewed measurements;
  `SENIOR_REVIEW=off` on the worker switches it off.
- Existing services are not changed: the five above keep the old ambiguity until someone chooses.
- A template's line offers exactly its two options; the choice is offered on every measured line, a counted
  one included, and never blocks a save.

*Part C (templates and site)*
- A given roof size is priced at $5.50 a sq ft whatever the stories (about 2% off the worked-out price).
- The unit question is required even when the roof size is left empty; a size in squares with "Square feet"
  picked prices the minimum.
- Garage sizes 240 / 400 / 600 sq ft at the one-story rate, as three lines; packing rounded to the nearest $25.
- A footer link named "Cleaning" opens the sign-up form, not a page about cleaning.
The pictures (`scripts/hardcore-test/results/t225-look/site/`): nothing overlaps or overflows. At 1280 px the footer's
"Who it's for" runs two across, the Product column wraps one more line, and "Tree care" sits a little lower than its
row; on `/trades` "Tree care" is alone on the last row. Both are yours to decide (the fall-backs are in the changelog).

*Part D (reliability)*
- No PDF at all on production without the key; production never makes a test PDF, even with
  `DOCRAPTOR_TEST_MODE=true`.
- An email or PDF request with no answer is sent again: rarely a customer gets an email twice.
- The worker's `/health` answers 503 when its 5-minute check is 15 minutes late, so the monitor pages you for it.
- A job with a failed step answers 500; the old daily address still does all the work when called by hand.
- Rate limits when Upstash is down: 30 a minute an address, 120 a business, per server instance, for the
  costly routes only.

*Part E (SaaS basics)*
- The data copy is downloaded signed in (no link in the email that works for anyone), kept 7 days, three a day;
  it holds no photos, documents, PDFs, WhatsApp or SMS logs.
- 14 days to keep a closed account (the pages said 30, for an export that did not exist).
- A paid plan of a closed account is set to not renew, not cancelled at once; no refund.
- Customers of a closing business see what an inactive form already says ("This tenant is not active"; the
  quote link shows the not-found page). Four strings to change if you want a plain sentence.
- A deleted account stays in the backups you took by hand until you delete them; the Privacy Policy says
  nothing about backups. Tell me a figure if you want a sentence ("Copies in our backups are overwritten
  within N days").
- The list of companies that handle the data now names Sentry (before a DSN is set), Anthropic, OpenAI (only
  if Murph's voice moved there) and Expo (only with phone notifications).
- `global-error.tsx` adds one small script to every page, the quote page and the form included.
- Words inside quotes, dates and long numbers are removed from an error's message: less detail, no customer
  words.

*Part F (the 30 Nov review)*
- An extra the customer asks for is no longer dropped as "already covered": such a quote is higher by exactly
  that extra's price.
- With no saved Availability, Murph promises no time ("as soon as they are next available"), not "today" or
  "within one working day".
- A change to an estimate she cannot make becomes a message to you (one more email in that case).
- A model's warning carrying a price, a link or a give-away is no longer shown to the customer.

### Not proven

- **Nothing of T-225 has been tried on production while signed in**: the steps above.
The final runs: `verify-t225` 253/253; the full level with the stand-in (65 steps, three re-run and passed, `t180` fixed);
the real-model scripts all pass. On production, signed out: pages, `/api/health`, the worker's `/health`, the eight
jobs in Vercel, the new routes refusing a signed-out caller, `/trades` and the footer links, the legal list.
- The hold "We couldn't match the service" from the form to the dashboard; how often the three photo holds will
  fire on production; whether the provider charges a request that was let go.
- The "charged on" control in a browser (spacing on a phone, keyboard order); the compile prompt's new rule
  with a real model; the mobile app.
- The truth set is drawings, not photos; five reviewed measurements is a small sample.
- The dead-letter consumer in the real worker (a message cannot be put on that queue from outside); the
  worker's email retry; the memory rate limit (it needs Upstash and the database down at once).
- Stripe's "do not renew" on a Managed Payments subscription; the first real zip in R2 and the deployed worker's
  compression; a very large account's copy; deleting a sign-in for real.
- Sentry taking our reports, and the browser's report, until your test event (step 3).

### Follow-ups

- Real photos of walls whose size you know make the "charged on" measurements much stronger:
  `scripts/hardcore-test/truth-t225.mts --fixtures <file.json>` takes them.
- A backup of the files in R2, and the database plan (step 2).
- Fence the customer's words in the four worker prompts, with a measured before and after; one line each in
  the web app's service matcher and WhatsApp reader; anchor lengths and volumes to the reference object.
- A Postmark webhook for bounces and complaints (v2).
- A plain sentence for customers of a closing business; "AI (legacy)" beside the new control renamed.
- T-224's two gaps in the upload purge (photos sent more than a day after upload).

## T-226 — Countries, UK plans in pounds, service areas everywhere, and the queued Murph and estimate-page fixes

**Deployed 3 Dec 2026, about 14:40 UTC, in order:** production backed up (`~/qolumns-backups/2026-12-03T14-39-41Z`, 88 tables), migration 65 by `scripts/deploy-migration-65.sh` (rehearsed the same day on a local copy at 64 and again at 65; on production every Before/After figure as expected: 9 columns, 2 triggers, the 4 UK businesses pay in pounds, no Stripe customer moved, counts and fingerprint unchanged), then the worker (version 2a77f29d, health ok), then the web app (estimator-b7wyedzxy, `bash scripts/deploy-web.sh`, IndexNow sent). Production is at migration 65. Commit 93d841d, not pushed. Checks before it: quick level 45 of 45 (11 min 21 s; the web unit tests passed on a rerun after one repo-scan test timed out under load), Murph's full-level scripts t214, t216, t218b, t218bno, t218bask, t219, t219on (t219on passed on a rerun, 61 of 61, after a cold-server page timeout), the real-model emergency check 24 of 24; the full level was skipped on the owner's word (only Murph's instruction lines changed since it passed).

What it did, in one paragraph: a business can now be in any country. Sign-up asks for the country and the
currency (both chosen from lists, started from where the visitor is), and money, dates, distances, the postcode
word and the tax word follow the business's country. A UK business pays £49 or £99 a month, with no VAT added; UK
visitors see pounds on Home and Pricing. A service area can be a postcode list, a distance from the business's
postcode, or both, in every country. Every US template has a UK version in pounds, hidden until you have reviewed
the prices. Murph tells a caller in danger to hang up and call the country's emergency number, and ends the call;
she no longer says an estimate "will be updated", and every change asked on a call is on the handover. Calls from
an estimate are now a switch, off for everyone. The customer's pages use our green by default and a larger logo.
Visitors from the UK and the EU are asked before the Meta pixel loads. A bounced or complained email address is no
longer emailed. The timings are in `Docs/CHANGELOG.md` under T-226.

### For you to do (signed in, in order)

1. **Check the four GBP price settings in Vercel, Production.** They should be set (by name, the values are
   Stripe price ids): `STRIPE_PRICE_US_STARTER_MONTHLY_GBP`, `STRIPE_PRICE_US_STARTER_ANNUAL_GBP`,
   `STRIPE_PRICE_US_PRO_MONTHLY_GBP`, `STRIPE_PRICE_US_PRO_ANNUAL_GBP`. In Stripe (live mode), Products: Qolumns
   Starter and Qolumns Pro should each have a GBP price of £49 / £490 and £99 / £990, marked "tax inclusive". If a
   name is missing, a UK business cannot start a plan (checkout says "This plan is not available for checkout yet").
2. **Ask Stripe or an accountant one question before the first UK sale.** The GBP prices are made tax-INCLUSIVE, so
   a UK business pays exactly £49 and nothing is added at checkout. With Stripe Managed Payments, Stripe is the
   seller and handles tax itself: any VAT Stripe has to account for then comes out of the £49. Is that what you
   want, and is it right while Billiom Limited is not VAT-registered? If you register for VAT later, it is one
   setting (`PLAN_TAX.vatRegistered` in `packages/shared/src/plans.ts`) and new GBP prices from
   `apps/web/scripts/stripe-setup-plans.mts`.
3. **Try a UK sign-up** (a test email address you own, from a UK connection or with "United Kingdom" picked).
   Sign-up should show "Country: United Kingdom" and "Currency: British Pound" already chosen. After sign-up:
   Settings shows "Country" United Kingdom; Settings, the "Billing" tab shows Starter £49 and Pro £99 a month, with no "plus
   tax" and no VAT words. Do not pay; close the test account afterwards (Settings, "Close your account").
   Then try a country that is neither: for example the Netherlands should start on Euro, and setup's templates
   should say "Set your prices" with no amounts in them.
4. **Review the UK template prices, then switch them on.** The tables, with a source for every price, are in
   `Docs/measurements/t226-uk-templates/prices.md`. They are typical prices outside London. When you are happy
   (or have changed the numbers in the `*-uk.ts` files), set `NEXT_PUBLIC_UK_TEMPLATES` to `on` in Vercel,
   Production, and **redeploy the web app** (`bash scripts/deploy-web.sh`): the value is read when the app is
   built. Then a UK business's setup lists the 16 UK templates.
5. **Bounced and spam-complaint emails (Postmark).**
   1. Make a long random value (`openssl rand -hex 32`) and set it as `POSTMARK_WEBHOOK_SECRET` in Vercel,
      Production (`printf '%s' 'VALUE' | npx vercel env add POSTMARK_WEBHOOK_SECRET production --sensitive --yes`),
      then redeploy the web app. Until it is set the webhook answers 503 and nothing is marked.
   2. In Postmark: Servers, the Qolumns server, "Default Transactional Stream" (outbound), Webhooks, "Add webhook".
      URL `https://qolumns.com/api/webhooks/postmark`. Under "Basic auth credentials" put any user name and the
      secret as the password (or add a custom header `X-Postmark-Webhook-Secret` with the secret). Tick
      **Bounce**, **Spam Complaint** and **Subscription Change**; leave "Include bounce content" off.
   3. Press "Send test" for the Bounce event: it should answer 200. (Postmark's test address is a made-up one;
      it is marked as bounced and is never a real customer.)
   4. From then on, a quote whose customer's address bounced shows under its actions "Emails to … are not
      delivered: it bounced." To email that address again, reactivate it in Postmark (Suppressions): the
      Subscription Change event takes it off our list.
6. **Calls from an estimate are now OFF for every business.** In Assistant Murph, Settings, there is a new switch,
   "Let customers call Murph from their estimate". For each business that should keep calls on its estimates
   (Harbor Lane Painting, Bluum, or any you use for tests), switch it on. "Ask a question" stays on every estimate
   either way, and the quote link and the website form are unchanged.
7. **The cookie banner, from a UK device** (or any UK or EU connection). Open `https://qolumns.com` in a private
   window: a small white card at the foot asks about cookies, with "Accept" and "Reject" side by side. Press
   "Reject": the card goes, and the footer has "Cookie settings", which opens it again with your choice. From a
   US connection there is no card and no footer link.
8. **Pounds on the site.** From a UK connection, Home's plan cards and Pricing should show £49 and £99 a month
   with "Prices for UK businesses" under the cards; from the US, $49 and $99 "plus tax" and "Prices in US
   dollars".
9. **A service area by distance, once.** On a test business: Settings, "Service Area", tick "By distance from your
   base", enter a distance and your base postcode, save. A request from a postcode inside the distance should go
   through; one far outside it should be refused as outside your area (the same message as a postcode list). A
   postcode that cannot be found never refuses anyone.
10. **The OpenAI voice engine's emergency is not proven** (no OpenAI key on the Mac that built it). If Murph's voice
    is ever moved to OpenAI, make one test call on a test business saying "I can smell gas": she should say "Please
    hang up now and call 999." (or the business's country's number) and the call should end.
11. **Meta ads addendum: check the addresses and the new Cookies page.** After the deploy, read /terms and /privacy
    (the registered office, 5th Floor, 167-169 Great Portland Street, London W1W 5PF, right after the company
    number), /support ("Contact us": the email, that office and the US mailing address 8400 E Crescent Pkwy, Suite
    600, Greenwood Village, CO 80111), /privacy "9. Advertising measurement", and /cookies (linked in the footer
    after "Privacy policy"); tell us if any cookie or wording is wrong.

### From now on

- **Migration 65 first, then the worker, then the web app.** The web app and worker of T-226 need it.
- **Back up the database before the migration** (`bash scripts/backup-database.sh`, T-225 step 2).
- What a business pays in is set at sign-up and only by us: GBP for the United Kingdom, USD for everyone else.
  Existing subscribers stay as they are.
- `POSTCODE_LOOKUP=off` in Vercel switches the distance lookup off (nothing is looked up, no distance is checked).

### Decisions you may want to overrule

The full list (28), with the reason for each, is in `Docs/CHANGELOG.md` under T-226, "Decisions the owner may
want to overrule". Most consequential first:
- GBP prices are tax-inclusive, and with Managed Payments Stripe handles tax (step 2).
- A UK business made after T-226 gets 10 free quotes in total, like everyone else; UK businesses made before keep
  the old 50 a month.
- Calls from an estimate are off for every business until switched on (step 6). One line in the migration would
  keep today's businesses as they were.
- Some UK postcode lists cover less: "ME1" no longer covers ME16 9AH, "E" no longer covers EC1Y. A whole postcode
  now matches with or without its space.
- With a list and a distance, a customer outside the list is let through when the distance cannot be checked.
- The two small text checks moved to a faster model of the same family (same price, same answers on 208 of 208).
- The referee's label alone ends a call as an emergency.
- A business that chose exactly the old blue now shows our green.
- Existing UK businesses count as "never asked" for marketing consent, so their sign-up and subscription are not
  sent to Meta.
- The bounced-address list is by address for the whole platform and is kept after an account is deleted (the
  Privacy Policy says so).

### Not proven

- Anything signed in on production (the steps above).
- A real payment in pounds; live-mode GBP prices; how Stripe treats VAT on a tax-inclusive price.
- The OpenAI voice engine's emergency (step 10). Murph's repeated "passed on" is NOT fixed: as
  deployed she says it twice in about 3 calls of 10, as before T-226 (your choice of 3 Dec, AD-180).
- The UK templates' label reading against real photos (boiler kW, cylinder litres, main fuse).
- Postmark's real webhook calls (step 5 is the test).

### Follow-ups

- The UK template prices (step 4).
- Lengths and volumes anchored to the reference object (2.10), the last open item of the 30 Nov review.
- A "new heat pump" template for UK installs with the Boiler Upgrade Scheme (v2).
- A way for a business to change the marketing choice it made at sign-up.

## T-228 — Google Calendar

The code is deployed. Connecting Google needs an OAuth client in the Google Cloud project **"Qolumns"** (its consent
screen is already set up, in testing mode). Names only here; you paste the values yourself.

1. **Create the client.** console.cloud.google.com, project "Qolumns" › APIs & Services › Credentials › Create
   credentials › OAuth client ID › Application type **Web application**, name "Qolumns web".
   - **Authorised JavaScript origins:** `https://qolumns.com`, and for local testing `http://localhost:3000`.
   - **Authorised redirect URIs:** `https://qolumns.com/api/calendar/google/callback`, and for local testing
     `http://localhost:3000/api/calendar/google/callback`.
   - Create. Copy the **Client ID** and **Client secret** (Google shows the secret once; download the JSON if offered).
2. **Make sure the Calendar API is on:** APIs & Services › Library › "Google Calendar API" › Enable.
3. **Check the consent screen's scopes** (OAuth consent screen › Data access): the app asks for only
   `.../auth/calendar.events` and `.../auth/calendar.calendarlist.readonly`. Others already added there
   (e.g. freebusy) can stay; they are not asked for.
4. **Add test users while the app is in testing mode:** OAuth consent screen › Audience › Test users › Add users:
   the Google address of each business that will connect (yours first). Up to 100. Anyone not listed sees
   "Access blocked". In testing mode Google ends a connection after **7 days**: the business then sees "Reconnect
   your calendar" (booking keeps working meanwhile). Publishing the app (Audience › Publish app) removes the 7-day
   limit; because the events scope is "sensitive", Google asks for verification before strangers can connect.
5. **Set the two values in Vercel** (Settings › Environment Variables, Production): `GOOGLE_OAUTH_CLIENT_ID`,
   `GOOGLE_OAUTH_CLIENT_SECRET`. Then redeploy the web app (`bash scripts/deploy-web.sh`) so it reads them.
   For local testing put the same two names in `apps/web/.env.local`.
6. **Try it:** Settings › Calendar › Connect Google › allow › back on the page it says "connected". Put an event in
   your Google Calendar tomorrow, wait up to 5 minutes, and that time is no longer offered on your quote link.
   Book a test visit: it appears in Google with the customer, phone, address and job.
7. **Do not replace the client secret lightly:** the stored tokens are encrypted with a key made from it; a new secret
   means every business has to press Reconnect.

## T-229 — Murph answers phone calls (US and Canada)

Nothing here sends a call or buys a number by itself. Names only; the values come from Twilio.

1. **Open a Twilio account** at twilio.com for **Billiom Limited**, product name **Qolumns**. Sign up with the
   company's details; under "Account" › "General settings" set the friendly name to Qolumns.
2. **Upgrade it from trial** (Billing › Upgrade, add a card and some balance, e.g. $20). A trial account plays a
   "trial account" message on every call and can only call verified numbers, so phone calls would not work on it.
3. **Copy two values** from the Console's home page (Account Info): **Account SID** and **Auth Token**.
4. **Paste them into Vercel**, project `web`, Settings › Environment Variables, environment **Production**:
   - `TWILIO_ACCOUNT_SID`
   - `TWILIO_AUTH_TOKEN`

   Then redeploy (`bash scripts/deploy-web.sh`, or Redeploy in Vercel). **The worker needs nothing new**: it already
   has `APP_URL` and `CLOUDFLARE_WORKER_TOKEN`, and Vercel already has `CLOUDFLARE_WORKER_URL`.
5. **Registration.** A US or Canadian *local* number used only for voice calls needs no A2P 10DLC registration (that
   is for text messages, which Qolumns does not send). Optional, later: in Trust Hub, a **Primary Customer Profile**
   for Billiom Limited, so the "Test it" calls Qolumns places carry a verified caller ID (SHAKEN/STIR). If Twilio asks
   for an address when a Canadian number is bought, add the business's address in Console › Phone Numbers ›
   Regulatory Compliance › Addresses.
6. **Costs** (Twilio's list prices as of late 2026; check twilio.com/en-us/voice/pricing/us and /ca):
   - a local number: about **$1.15 a month** each (US and Canada);
   - a call coming in: about **$0.0085 a minute**;
   - the call's sound sent to Murph (Media Streams): about **$0.004 a minute**;
   - "Test it": one short outgoing call, about $0.014 a minute, and a forwarded call back in;
   - the business's own phone company may charge for forwarding; Gemini Live is billed as for web calls.

   A Pro business using all 120 minutes on the phone costs about $1.15 + 120 × $0.0125 ≈ **$2.65 a month** in Twilio.
7. **The first real call**, when you say so: as your own test business (US, Starter or Pro), Assistant Murph › Phone
   › Get my Murph number (this **buys a number**, about $1.15), then call it from your own phone. To try forwarding,
   put your own mobile as "The number your customers call", dial the forwarding code shown, and press Test it.
8. **Check**: the call is on the Calls tab with a phone mark and your number; the notes email arrives.


## T-230 — Phone tab, numbers by country, trial numbers, Settings in groups

Nothing here buys a number or makes a call by itself.

1. **UK numbers stay off ("coming next").** Your UK bundle (BU833618f5405c7476cbd66a3f04aa2f54) is a bundle for
   Billiom Limited itself: end-user type "direct customer", "is subassigned" NO. Twilio's UK rules make the business
   that uses a number its end-user, so numbers under this bundle cannot be given to other businesses. To decide, ask
   Twilio Support (Console › Help › Create a ticket, "Regulatory Compliance"), in these words:
   > We are a software company (ISV). Each of our UK business customers gets one UK local number to receive their own
   > customers' calls. May one bundle of ours, created with is_subassigned = YES, cover those customers' numbers, or does
   > each customer need its own regulatory bundle with themselves as end-user?
   - **If one ISV bundle may cover them:** create it as Twilio says, then in Vercel (Production) set `PHONE_UK_OPEN` =
     `true`, `TWILIO_GB_BUNDLE_SID` = the bundle's SID (BU…) and `TWILIO_GB_ADDRESS_SID` = its address SID (AD…),
     and redeploy. UK businesses then see the UK phone companies and get a UK number.
   - **If each business needs its own bundle:** that is a new ticket: a short form in the Phone tab for the business's
     company number, website, representative and UK address, sent to Twilio for review (1 to 3 business days), the tab
     saying "waiting for approval", and the number bought only once approved. Sole traders would need identity documents.
2. **Production already holds Murph numbers.** On 4 Dec, read only in the Twilio console: two numbers already set
   up as Murph numbers, pointed at qolumns.com's phone address (+1 510 345 3837 and +1 510 322 5205), and the three you
   bought earlier: +1 571 520 6141 (US), +1 506 436 6440 (Canada) and +44 20 8432 5794 (UK), not set up for anything.
   After this deploy the next US business to press "Set up Murph's phone line" is given +1 571 520 6141, and the next
   Canadian one +1 506 436 6440, before anything is bought. The UK one waits for point 1. A spare number that a
   business lets go returns to the spares, so its monthly fee goes on (about $1.15 each).
3. **Free accounts now get a trial number.** It is released two days before its first monthly renewal at Twilio unless
   the business is on Starter or Pro by then. Each costs about $1.15 for that month (nothing for a spare). If you would
   rather give trial numbers only from the spares, say so: it is a small change.
4. **Phone company codes to confirm** (marked "Check with your phone company" on the tab): US T-Mobile, Metro, Mint,
   Cricket, Spectrum, UScellular, AT&T's codes other than all calls; Canada Bell, Virgin Plus, Telus, Koodo, Videotron,
   Public Mobile, Chatr; UK EE, O2, Three, Sky Mobile, iD Mobile, Lebara, VOXI, and the combined "missed and busy" code
   (**004*) everywhere. A business can still use them: the tab says to check. When one is confirmed, set `confirmed:
   true` in packages/shared/src/phone-carriers.ts with its page.
5. **Try it on production, when you say so** (no purchase needed: the US spare is given first): as a US test business
   on the free plan, Assistant Murph › Phone › Set up Murph's phone line. The tab shows +1 571 520 6141, the trial date,
   the ticks and your phone company's codes. A test call to it is yours to make.

## T-231 — UK phone lines: each UK business registers itself

Supersedes T-230 point 1: no question for Twilio is needed. Each UK business now gets its own regulatory bundle, made
and sent by us (as an ISV) when it presses "Set up Murph's phone line". Approval itself costs nothing.

1. **Get the Companies House key (free), so "Find your company" appears.** Go to
   developer.company-information.service.gov.uk, sign in or register, open "Your applications", "Create an
   application", choose the **Live** environment, then "Create new key" of type **REST** (an "API key"; no
   restrictions needed). Copy the key. In Vercel › estimator-web › Settings › Environment Variables (Production) add
   `COMPANIES_HOUSE_API_KEY` = the key, then redeploy (`bash scripts/deploy-web.sh`). Until then UK businesses type their
   company number and registered address themselves; everything else works.
2. **`PHONE_UK_HOLD=true` is set on production.** It stops an approved UK business from being given a number (the
   ticket's "do not buy a number" for the first real registration). While it is set, an approved business sees
   "Your business is approved. We are setting up your number now" and you get an alert email ("A UK phone line needs
   you"). **To start giving UK numbers:** remove `PHONE_UK_HOLD` in Vercel (Production) and redeploy. The next visit of
   that business to its Phone tab, or the daily job, then gives it a number: first the spare +44 20 8432 5794 (moved
   under its own registration, no cost), after that a new London or local number (about $1.15 a month each, bought
   under its registration). To give spares only and never buy, set `PHONE_UK_BUY=off` instead.
3. **The real registration for Billiom Limited** (company 16175650): see the T-231 report for the bundle id, its status
   and how long approval took. It is in Twilio Console › Phone Numbers › Regulatory Compliance › Bundles.
4. **Bundle notices from Twilio go to your ALERT_EMAIL address** (never to the business): Twilio emails there when a
   bundle is approved or rejected. The business is told by us, in our words.
5. **To check after the first approvals** (not provable without real ones): that a sole trader sent with no company
   number is accepted or asked for identity, and that moving the spare UK number under a business's bundle works. If
   Twilio refuses the move, the code buys a new number instead (unless `PHONE_UK_BUY=off`).
6. **Switching UK numbers off again:** `PHONE_UK_OPEN=false` in Vercel (Production), redeploy: UK businesses see "Phone
   calls are coming next"; registrations already made stay.

## T-232 — Affiliate Terms, small UK fixes (Reditus dropped in T-232b)

1. **Choose the affiliate platform.** The Affiliate Terms (https://qolumns.com/affiliate-terms) say "our affiliate
   platform" and name none. When you choose one, set it to the same figures (30% recurring for 12 months, 60-day
   cookie, $50 payout threshold) or change `AFFILIATE_PROGRAM` (packages/shared/src/affiliate.ts) to match it. Adding its
   tracking is a new ticket (cookie consent, Privacy and Cookies pages).
2. **Cancel or close the Reditus account** if you opened one: nothing of ours talks to it any more.
3. **Have the Affiliate Terms read by a lawyer** if you want: written from an affiliate-terms template, under English law.

## T-233 — Affiliate tracking (Affonso)

1. **Before the deploy: set `NEXT_PUBLIC_AFFONSO_ID`** in Vercel › estimator-web › Settings › Environment Variables
   (Production) = `cmxc3lalr004iq5tweqjwv0d6` (the `data-affonso` value of Affonso's snippet). It is read when the app
   is built, so set it first, then `bash scripts/deploy-web.sh`. Without it nothing of Affonso loads.
2. **Connect Stripe in Affonso** (your Qolumns Stripe account only) if it is not yet. Every Checkout session and the
   subscription it makes now carry `metadata.affonso_referral` (the partner's click id, empty for everyone else) and
   `metadata.userId` (the business id, the same id the sign-up event sends as `externalUserId`).
3. **The test is yours** (it needs a password and the email link). In a normal browser window:
   1. open https://qolumns.com/?atp=test. **You are in the UK, so the cookie banner shows: press "Accept"**, or nothing
      is set (the same rule as the Meta Pixel).
   2. Check the cookie: DevTools › Application › Cookies › https://qolumns.com: `affonso_referral` is there. If it is
      not, Affonso did not recognise `test` as a partner code: use a real partner link from your Affonso dashboard.
   3. "Try it free", sign up with a test email you can read, and open the confirmation email **in the same browser**,
      press "Confirm my email". The first dashboard page reports the sign-up to Affonso (its dashboard should show it).
   4. Settings › Billing, pick a plan: Stripe Checkout opens. In Stripe (live mode) › Developers › Logs, the newest
      `POST /v1/checkout/sessions` shows `metadata` and `subscription_data.metadata` with `affonso_referral` = the
      cookie's value and `userId` = the business id. You do not need to pay; if you do, the subscription (Customers ›
      the customer › its subscription › Metadata) shows the same. Then close the test account (Settings › Close
      account) if you do not want it.
4. **The Affiliate Terms now say 90 days** (they said 60), to match `data-cookie_duration="90"` in Affonso's snippet.
   Set the same cookie length in Affonso's programme settings, and 30% recurring for 12 months, $50 payout. Changing
   any of them means changing `AFFILIATE_PROGRAM` (packages/shared/src/affiliate.ts) too.
5. Decided for you (CHANGELOG T-233, overrule if you like): Affonso waits for "Accept" from UK/EU visitors and never
   runs with Global Privacy Control, as the pixel does; the script is on the marketing pages and sign-up page, and in
   the dashboard only for the one sign-up call (never on quote pages or the website form); no CSP change (there is
   none to update); the Affiliate Terms still say "our affiliate platform" rather than naming Affonso.

## T-239 — Meta's sign-up events only from real sign-ups (8 December 2026)

CompleteRegistration now means "a new account confirmed its email" (sent once, by the server, at the confirmation;
the dashboard's pixel sends the same id). StartSignup: one per visitor per 30 minutes, from our own pages, people only.

- [ ] **Watch Meta Events Manager for 48 hours after the deploy (until about 10 December).** Every CompleteRegistration
  should match a newly CONFIRMED user in Supabase (Authentication → Users: `email_confirmed_at` in the same hour; the
  user's app metadata holds `meta_registration`). A sign-up whose email was never confirmed, or a repeat sign-up with
  an existing address, must show nothing. Accounts from the UK/EU without "Accept", or with Global Privacy Control,
  show nothing by design.
- [ ] **StartSignup**: no more bursts of server-only events from desktop; each should come with a browser half (Events
  Manager shows "Browser • Server" deduplicated) and at most one per visitor per half hour.

## T-236 — What ad visitors do on our marketing pages (7 December 2026)

The pixel now counts each page a visitor moves to and sends `StartSignup` once a visit (browser and server, one id);
the page-view counter shows sign-up button presses and guide video plays.

- [ ] **In Meta Events Manager, confirm `StartSignup` arrives from both browser and server, deduplicated**, after one
  real visit from a US phone (press "Start free", or open /signup). Don't sign up on production. Then you can make it
  a custom conversion for the ads.
- [ ] **Vercel Web Analytics → Events**: `cta_click` and `video_play` / `video_half` / `video_end` appear there
  (custom events need the Pro plan).
- [x] **Decide about Microsoft Clarity.** Decided 8 December 2026: ship it (AD-242 reversed; Home's median INP
  40 → 48 ms accepted). Shipped with `NEXT_PUBLIC_CLARITY_PROJECT_ID` already set in Vercel Production.
- [ ] **In Clarity's dashboard, set Masking to "Strict"** (Settings → Masking), if not already. The sign-up form is
  masked in the page too.
- [ ] **In Clarity's dashboard, confirm recordings arrive** (they show after a few minutes to two hours).

## T-235 — WhatsApp go-live polish (6 December 2026)

WhatsApp is live: Meta App Review approved both permissions, the app is Live, `WHATSAPP_CONNECT_OPEN=all` is set,
and the code now says so too (`WHATSAPP_OPEN_IN_CODE = true`), so the setting can stay or go.

- [ ] **A card in WhatsApp Manager is still needed for template messages** (the message a business starts, such as
  "your estimate is ready" after 24 hours). Replies to customers who wrote first need no card for the first 1,000 a
  month. WhatsApp Manager → Payment methods (the Bluum test business first).
- [ ] **Send an estimate link in WhatsApp and look at the preview.** It should show "Your estimate from <your
  business name>" and your logo (or a plain card with the name if you have no logo), never the Qolumns picture or
  sales line. WhatsApp keeps a preview it has already made for a link, so try a new estimate's link.
- [ ] **The mobile app's floor plan fix needs a new app build** (the app has no over-the-air updates). The web
  dashboard and the PDF have it now.

