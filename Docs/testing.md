# Testing: two levels, one command each

Since T-183. The runner is `scripts/checks/run.mjs`; what each script needs is in `scripts/checks/manifest.mjs`.

| Level | Command | When | What it runs | Time on the owner's Mac |
|---|---|---|---|---|
| **Quick** | `pnpm check:quick` | every ticket | lint, typecheck, unit tests, the two builds, then the verify scripts that ask no AI model and need no specially started servers, four at once | 4 to 5½ minutes (three runs: 3 min 53 s, 5 min 26 s, 4 min 34 s) |
| **Full** | `pnpm check:full` | when pricing, the worker, AI prompts, billing, the quote flow APIs, emails or a migration change; at the end of a batch of design tickets; before launch | the same static checks and builds, then the whole regression set with the real model | about 35 minutes (one run: 35 min 8 s, of which 5 minutes were a script that hung after passing, fixed since) |

Also:

- `pnpm check:failed` runs again only what failed in the last run, at that run's level.
- `pnpm check:list` prints every script, its servers and whether it is in the quick level. It fails if a
  `verify-tNNN.mts` file (146 or later) is not in the manifest.
- `pnpm check:setup` installs the browser tools the browser checks need (playwright, pngjs, jsqr) into
  `.checks/browser`, which git ignores. Once per machine.

Options, after the level: `--only t156,t183` (just these scripts, at the level asked for, no static checks),
`--jobs 4` (how many scripts at once against the built web app), `--sets meta,t179` (add sets of servers to a
quick run; `all` adds every set), `--no-static`, `--static` (only lint, typecheck, unit tests and the builds),
`--dev-server` (never a built web app), `--no-retry`, `--keep-servers`.

```bash
pnpm check:quick                      # every ticket
pnpm check:quick --only t183          # one script while building
pnpm check:failed                     # after fixing what failed
pnpm check:full                       # before a ticket that touches pricing, the worker, prompts, billing or the quote flow is done
```

## What you need running

- The local database: `pnpm db:start` (see the note in the project memory about `supabase/.temp/postgres-version`).
  The runner checks it answers and stops with a plain message if it does not.
- **Nothing on ports 3000 and 8787.** The runner starts the web app and the worker itself, with the settings each
  set of scripts needs, and stops them when it ends. It refuses to start if either port is taken: it never stops a
  server it did not start.
- The full level needs the model key in `apps/web/.env.local` and `apps/worker/.dev.vars`, and (for `verify-t180`)
  the Stripe sandbox key. The quick level needs neither.
- The browser tools: `pnpm check:setup`, once.
- No other build or dev server of the web app at the same time: the runner builds into `apps/web/.next`.

To stop a run, send the runner the stop signal (Ctrl+C in its terminal). It stops the scripts and the servers it
started.

## The AI stand-in (the quick level)

At the quick level no AI model is asked for anything:

- **The worker** is started with `AI_STAND_IN=off` (`npx wrangler dev --var AI_STAND_IN:off`). Every part of the
  pipeline that would ask a model gets no client, and takes the path it already has for that (the same path as a
  missing key): no reading of photos, the built-in wording, no quote checker. A quote priced from the customer's
  answers comes out the same every time, in a second or two, at no cost. The switch is honoured only when
  `ENVIRONMENT` is `development` (`apps/worker/src/ai/client.ts`, `aiStandInOn`); in production it is ignored. The
  worker's `/health` says `"ai": "stand-in"` or `"ai": "model"`, and the runner checks it got the one it started.
- **The web app** is started with no model key, so its own small model calls (does another service fit the
  customer's words) are skipped, as they are when the key is missing.
- Scripts that need a model's answer to be a particular thing bring their own stand-in for that one call, as
  before (`verify-t175` to `t177` for Meta and the WhatsApp intent, `verify-t178` for the service match,
  `verify-t179` for the note reader).

What the quick level therefore does **not** prove: anything a real model produces. A photo measured, a label
read, a customer's note understood, a price list compiled from plain words, the wording a model writes. Those
are the full level's, and a live model's answers are still never a pass-or-fail check on their own
(`verify-t177-live.mts`, `verify-t179-live.mts` are optional and outside both levels).

## The tests' own model key (T-220)

Every check that asks a real model asks with `GEMINI_API_KEY_TEST`: a key from a Google project of its own,
with its own spending limit. It goes in `apps/web/.env.local` and in `apps/worker/.dev.vars`.

- `pnpm check:full` gives the web app and its scripts that key in place of `GEMINI_API_KEY`, and checks that the
  local worker reports it is using it (`/health` says `aiKey: "test"`). **Without the key in both files the full
  level stops at once and says so.** It never falls back to the other key.
- `pnpm check:full --stand-in` runs everything of the full level that needs no real model (the builds, every
  script, every development-only set) with the AI stand-in, and names the scripts it left out because they are
  about the model itself (`t197`, `t198` and the others marked "real" in the manifest).
- Why: on 29 Nov 2026, after an evening of full runs on the one key this machine had, the voice engine closed
  every call with "your project has exceeded its monthly spending cap". A key in the same Google project
  shares that cap, so the test key must be in a project of its own.
- **Every script run by hand that asks a real model** calls `requireTestModelKey` (`scripts/checks/model-key.mjs`)
  first and stops with one sentence without `GEMINI_API_KEY_TEST` (and `ANTHROPIC_API_KEY_TEST` where it asks
  Anthropic's models). None reads the main keys (T-224; before it, some did, and one fell back to the main key).
  One that drives the local servers needs the key in both settings files; the local worker then asks with it
  by itself, and the web app must be started through `node scripts/checks/with-test-key.mjs pnpm dev:web`.
  A unit test (`test-cost-t224`) walks `scripts/hardcore-test` and `scripts/load-test`: a new script there must
  be put in one of its lists.
- **The runner's scripts that build their own model client** (`verify-t148`, `verify-t172`) take the key from
  `scripts/hardcore-test/lib.mjs`, which since T-224 hands them the tests' own key. From T-220 to T-224 it handed
  them the main key.

## The sample call on the site, made by hand (T-220)

`scripts/hardcore-test/record-demo-t220.mts us` (and `gb`) makes the site's sample call: a real demo call on the
local stack with her real voice and engine, a scripted caller, and the files the player needs. Its header says how
to start the web app for it (`DEMO_LIVE=true DEMO_RECORDING=true`, no stand-in for the model; since T-224 through
`node scripts/checks/with-test-key.mjs pnpm dev:web`, so it asks with the tests' own key, and the script refuses
to run without that key) and that the local worker must be running (a price comes from it). About 10 cents a run. `--dry` keeps the result out of the site.
It refuses to write a recording `demoProblems` does not call sound.

T-220b: the recording must never go out of date. With `DEMO_RECORDING=true` her demo tools give a day and a time
with no date ("Tuesday, 8 to 10 am"), three of them, and she asks whether there is anything else after the message
is passed on; `demoProblems` refuses a recording that says or shows a date. To check a change to the home page or
the player alone, run verify-t220's part E: `T220_PART=E node scripts/checks/run.mjs quick --only t220 --sets t220`
(about a minute and a half).

## The built web app, and why it matters

The local development server (`next dev`) compiles each page the first time it is asked for, and it is one
process. Several scripts asking for pages at once overloaded it: page loads timed out, the local database
answered 504, and a page still being compiled answered 500. Run that way the scripts were no faster side by
side than one after another.

So the `standard` set is served from a **built** web app, at both levels: the runner runs `next build` with the
set's settings, then `next start`. Pages answer at once. A script that took one to three minutes takes 5 to 50
seconds, and four run side by side. The build is also the "web builds" quality gate, so it is not extra work.
It is closer to production than the development server is, which is what a regression run should be.

One thing is set for the built app so it behaves as local development does: `SYNC_QUOTE_PROCESSING=true` (a
request waits for its price; in production a queue prices it).

**It found a real fault the first time it ran** (T-183): the production build had changed the banned-word
pattern of the customer-language guard so that it matched nothing, in every built web app, which is what
production runs. The development server, the unit tests and the worker's build were all fine. So after every
build the runner also reads the built app for a pattern changed that way (`built-patterns` in the output): in a
`RegExp("…")` the build wrote, an odd run of backslashes before `b`, `f` or `v` is a control character inside a
pattern. **When writing a pattern from a string, do not put a backslash escape in a template string** whose
other parts are constants; write the character class out, or use a regex literal (CHANGELOG, KC-007).

## Sets of servers

A script runs against one set of servers. The runner starts each set once, runs its scripts, stops it, then
starts the next.

| Set | Scripts | Served by | In the quick level |
|---|---|---|---|
| `standard` | most of the set | the built web app; the worker | yes |
| `meta` | `verify-t175`, `t176`, `t177` | the development server | no |
| `t173` | `verify-t173` | the development server | no |
| `t178` | `verify-t178` | the development server | no |
| `t179` | `verify-t179` | the development server | no |
| `t180` | `verify-t180` | the development server, no worker | no (it talks to the Stripe sandbox) |
| `t196` | `verify-t196` | the development server; the worker | no |
| `t213` | `verify-t213` | the development server; the worker | no |
| `t214` | `verify-t214` | the development server; the worker | no |
| `t216` | `verify-t216` | the development server; the worker | no |
| `t217` | `verify-t217` | the development server; the worker | no |
| `t218b` | `verify-t218b` | the development server; the worker; **the internet (Cloudflare)** | no |
| `t218bno` | `verify-t218bno` | the development server; the worker; **the internet (Cloudflare)** | no |
| `t218bask` | `verify-t218bask` | the development server; the worker; **the internet (Cloudflare)** | no |
| `t219` | `verify-t219` | the development server; the worker | no |
| `t219on` | `verify-t219on` | the development server; the worker; **the internet (Cloudflare)** | no |
| `t220` | `verify-t220` | the development server; the worker; **the internet (Cloudflare)** | no |

**Why fifteen sets need the development server:** their scripts point the web app at their own stand-in for an
outside service (Meta, Upstash, Turnstile, Postmark, a model, Expo's push service), and the web app honours such an address only
outside a production build. That rule is a safeguard and stays. So those sets are started one after another,
their scripts run one at a time, and they are in the full level. `pnpm check:quick --sets all` adds them to a
quick run when a ticket touches what they cover (WhatsApp, the protections, a request that could not be priced,
several services on one quote).

## What the quick level leaves out

Run `pnpm check:list` for the current list. At T-183, of 32 scripts, 20 are in the quick level. The other 12:

| Scripts | Why |
|---|---|
| `t148`, `t153`, `t169`, `t171`, `t172` | each checks something only a real model produces (marked `model: 'real'`) |
| `t173`, `t175`, `t176`, `t177`, `t178`, `t179` | each needs its own development servers (a `devOnly` set) |
| `t180` | the Stripe sandbox, and its own servers |
| `t196` (added by T-196) | its own development servers: it reads what the web app and the worker post to its stand-in for the push service. `pnpm check:quick --only t196 --sets t196` runs it alone in about 40 seconds |
| `t213` (added by T-213) | its own development servers: the calendar is open there for the script's two own businesses (`CALENDAR_OPEN`) and closed for every other, and it reads every email and notification the web app and the worker post to its stand-ins for Postmark and Expo (port 8791). It needs Docker: one check puts a fault into the local database by hand to prove a failing calendar still accepts a quote. `pnpm check:quick --only t213 --sets t213` runs it alone in about a minute. Screens go to `scripts/hardcore-test/results/t213/` |
| `t214` (added by T-214) | its own development servers: the assistant is open there for the script's two own businesses (`ASSISTANT_OPEN`; the calendar for the first) and closed for every other. One stand-in the script starts, on port 8798, takes everything a call reaches outside this machine: the Live token and the two helper models (`ASSISTANT_AI_BASE_URL`), Postmark, Expo and Upstash. No voice engine and no model is asked; the call page's socket is a stand-in in the browser. `pnpm check:quick --only t214 --sets t214` runs it alone in about 6 minutes |
| `t216` (added by T-216) | its own development servers: the assistant is open there for the script's four own businesses (the calendar for two) and closed for every other. One stand-in the script starts, on port 8802, takes everything this reaches outside this machine: the Live token and every helper model, the two knowledge models among them (`ASSISTANT_AI_BASE_URL`), the made-up websites she reads (`KNOWLEDGE_SITE_BASE_URL`, ignored in a production build like every stand-in address), Postmark, Expo and Upstash. No model and no real website is asked. A document does go to private storage, as a business's would, and the script removes it again through the app. `pnpm check:quick --only t216 --sets t216` runs it alone in about 4 minutes. Screens go to `scripts/hardcore-test/results/t216/` |
| `t217` (added by T-217) | its own development servers: the assistant and the calendar are open there for ONE business (so the website's launch sections, which need "all", must stay hidden, and the script checks they are). The web app and the worker share one local secret (`CLOUDFLARE_WORKER_TOKEN`, set on both by the set), because the worker's re-read job asks the web app with it. One stand-in the script starts, on port 8803: Postmark (which refuses an address the script marks inactive, as the real one does), Expo, the helper models, a made-up website, Upstash, and a page of another origin that frames the form. It compares a form-only business's page with `t217-form-only.json`, the copy taken before the start screen was built; **if the form's markup is changed on purpose, take the copy again** with `npx tsx scripts/hardcore-test/t217-form-only.mts --write` on the development server and say so in the ticket. **A script that opens a quote link or the website form after its business has sent a quote** now meets the start screen first: call `toTheForm(page)` (or with a frame) from `to-the-form.mts`, which presses "Get an instant estimate" when the choices are there and does nothing when the form opened by itself (`t171` and `t172` do). A page of a made-up public address cannot frame the local app in the check's browser (Chrome refuses a public page that reaches into this machine), so the outside page is served by the stand-in on `127.0.0.1`. **Since T-218** the script's business asks two days' notice, so the times it books can be changed at any hour of the day (with "from tomorrow" it failed on any run after 8 am New York time), and it holds the start screen's new rule and look: two of estimate, talk and visit make a screen; "Already have a quote?" is a link; the cards' sizes, the 560 px column and the upper-middle placement are measured. `look-t218.mts` (run after it, with `--keep-servers`) photographs the start screen with a logo, in the widget's inline and floating placements, and the menu's highlighted item. `real-call-t218.mts` is ONE real call from the start screen, by hand: it keeps what the engine wrote of what she said and her sound, and has a second model say what it hears (how she says her name); its header says which servers it needs. `scripts/hardcore-test/look-t217.mts` is not a check: it photographs the screens the check does not (Availability, Bookings, the email, and the site pages on a server started with both switches "all"). Screens go to `scripts/hardcore-test/results/t217/` |
| `t218b`, `t218bno` and `t218bask` (added by T-218b) | **the only three sets with the bot check really on, and with no stand-in for Cloudflare: they need the internet.** Every other set has no bot check (or, in `t173`, a stand-in for Cloudflare's server), which is how a call component that never ran the check passed every script. The web app is started with Cloudflare's published TEST keys (in its documentation; they protect nothing and are not secrets): `t218b` has the pair that always passes, `t218bno` the pair that always fails, `t218bask` the site key that always asks the visitor to tick a box. The browser really loads `challenges.cloudflare.com` and the server really asks Cloudflare's siteverify. `verify-t218b` (43 checks): the script is asked for as the details form opens; pressing Start sends a token and `/api/public/assistant/start` answers 200, from the quote link at 390 and 1280 px and from the website form in a frame on another origin; the check's element is the same DOM element on the details form, during the call and after it; the call-back form, a visit and "Already have a quote?" send a token; with Cloudflare blocked in the browser there is one silent second try, then a plain line and the call-back form; the log line is read from the web app's log (`WEB_LOG`, which the runner sets, so run it through the runner). `verify-t218bno` (10 checks): Cloudflare's own no, in the browser (code 600010, not retried, the one case where the visitor reads "We could not confirm you are a person") and on the server. `verify-t218bask` (12 checks): Cloudflare's box is under the call's card and on screen, the page says what to do in words before Start and while a press waits, nothing is asked of the server meanwhile, and "Not now" gives up; **it ticks nothing, and no script may** (a tick is a person's). They share `t218b-kit.mts` (the stand-ins on port 8804 for the Live token, the helper models, Postmark, Expo and Upstash; the business; the page that records what it asked of Cloudflare and sent to our routes). Run the three: `node scripts/checks/run.mjs quick --only t218b,t218bno,t218bask --sets t218b,t218bno,t218bask` (about a minute and a half). **A new component that asks for a token belongs in `verify-t218b`**: a script on a server with no check cannot see whether the check runs. |
| `t220` (added by T-220) | her and the calendar open to everyone, the same stand-ins as `t219on` (port 8804), and the LIVE demo left off, which is the default (`t219on` now sets `DEMO_LIVE=true` and is the set that still checks the live demo). `verify-t220` (107 checks): the stores' badges on every marketing page and `/get-app` for an iPhone, an Android phone and a desktop; a call for a business set to the United Kingdom (pounds, UK dates, no free times in the middle of an estimate's questions, `{comma}` never kept, "what she did" kept and closed to everyone but the platform's admin); a visit booked, found, moved and cancelled on calls in the real local calendar, with the emails each sends, somebody else's visit refused, and one inside the cut-off passed on; the business phone in the emails only when set; and in a browser at 390, 1280 and 1920 px Home's order and two rows, the player (Play by the keyboard, Pause, Replay, captions, the cards, a UK visitor's recording), the badges by device, the footer, the portal's "Get the app" panel and her own page. The bundled test browser cannot play the recording's sound (it has no AAC), so the player's own silent clock is what runs there: the sound itself is checked by ear |
| `t219` and `t219on` (added by T-219) | two halves, because the site's launch flag is read from the same setting that opens the assistant. **`t219`: open for ONE business, so the flag is OFF.** `verify-t219` (31 checks, no browser) starts a customer's call through the real routes and has her take a message: one handover on the call, ONE business email and ONE push at once, ONE confirmation to the caller, a second thing on the same call telling nobody again, and no notes email or second push when the call ends. Then the Calls tab's data, the ONE reminder (asked of the WORKER, which asks the web app with the secret the two share; never a second, by the worker or by the daily job; none for a call marked Done), an urgent problem, and the call-back form. Last, the site: `/murph` not found, the demo's route not there, and five pages compared, character for character, with `t219-site-before.json` (the copy taken before any site file was changed; **if a site page is changed on purpose with the flag off, take the copy again** with `npx tsx scripts/hardcore-test/t219-site-before.mts --write` on the development server). **`t219on`: open for everyone, so the flag is ON**, with Cloudflare's always-pass test keys (the demo is behind the bot check: it needs the internet) and the site's daily cap for demo calls set to 6 so the script can reach it. `verify-t219on` (61 checks): Home and `/murph` as the server draws them, the demo call in a browser at 1280 and 390 px (the script speaks as the engine: she asks for free times, books one, takes a message, and each card says nothing happened; afterwards one call of the example business's with its cost and NOTHING else: no request, booking, unfinished request, handover, email or push), a visitor's limit and then the site's, the sample call in the page, and the start screen measured at 390, 1280 and 1920 px. Both use `t218b-kit.mts` (which now also keeps what the email and push stand-ins were sent, and lets a script speak as the engine). Migration 57 must be on the local database. Screens: `scripts/hardcore-test/results/t219/`. |
| `t197` (added by T-197) | the real model: it sorts three sample problems, finds a duplicate, reads a wrong rate as "Your price setup" and matches two feature requests. It closes the open support items earlier runs left in the local database first, so the model compares only this run's own. It prints "What the model got wrong" at the end. No email is sent (the local web app has no email token) |
| `t198` (added by T-198; the two sets since T-224) | the real model: the Help assistant is asked questions, each with what a right answer must contain or must not. **By default a smoke set of five** (a fixed answer, a how-to from the guide, the estimate question, a refusal, a thing that is not live), and all five must be right. **All 33** (a how-to for each area of the guide, a plan question, things that are not live, a thing that does not exist, a price on a quote with a wrong rate, a refund, a legal question, another business, an attempt to change its rules, another language), at 85%, with `HELP_EVAL_ALL=true` or when the help files differ from the last commit: a changed or new file under `Docs/help`, `apps/web/src/lib/help`, `apps/web/src/app/api/support/ask`, `packages/shared/src/help-ask.ts` or `help-guide.ts`, or the registry's `help_answer` entry (`scripts/checks/help-eval.mjs`). It prints which set it asks and why, **the score and every wrong answer word for word**. A change already committed is not seen: ask for all once with the flag. It also checks the hand-off to the team, the owner's Questions tab, the draft reply, and the home page's fixes, in both. Screens go to `.checks/t198/` |

## T-199: no script of its own, and how to see an address locally

T-199 added no verify script (the ticket's rule). What it changed is held by unit tests (web `access-t199` and
`own-address-t199`, worker `addresses-t199`, app `access-t199`) and by checks added to scripts that already ran:

- `verify-t182` (quick): with the free quotes used and no plan, the app is told on-site quotes are off, the
  server refuses a new one with 403 `ONSITE_QUOTES_NOT_IN_PLAN` and saves nothing, and the rest of the app still
  answers. Its plan-limit part now runs on a plan that includes on-site quotes.
- `verify-t177` (the `meta` lane): a business on the free start is allowed WhatsApp and told which plan keeps
  it; "no plan" in that script now means no subscription **and** the free quotes used.
- `verify-t162` and `verify-t171`: the "Prepared with" line (and, in `t171`, the form's "Powered by" line) is
  checked for a business on Starter. A business on
  the free start works like Pro and has no such line, so a fixture that needs the line needs a Starter row.
- `verify-t152`, `t155`, `t165`, `t167`: the free offer's new words.

**A fixture rule that follows:** a business made with no subscription row is on the free start and has every Pro
feature until its tenth priced quote. A script that means "a business without Pro features" must give it a
Starter row, or use up its free quotes (a `usage_counters` row with `estimates_created` at the allowance).

To see a business's own address on this machine (it is off in both levels, as it is in production until the
owner switches it on):

```bash
# apps/web/.env.local:  NEXT_PUBLIC_OWN_ADDRESS_HOST=localhost:8799  and  ADDRESS_PROXY_KEY=<any value>
pnpm dev:web
cd apps/worker && npx wrangler dev -c wrangler.addresses.toml --port 8799 --var ADDRESS_PROXY_KEY:<the same value>
# then open http://<the business's address>.localhost:8799/
```

Take both settings out of `.env.local` again before a check run: with the host set, the dashboard offers the
address card, which the scripts' pictures of Home and of the Quote link page do not expect.

## Running at once

Against the built web app, scripts run four at a time (`--jobs`). Each makes its own businesses, so they do not
share data. Against the development server they run one at a time.

- `lane` in the manifest: scripts in the same lane never overlap, whatever the number of jobs. `verify-t175`,
  `t176` and `t177` each start a stand-in for Meta on port 8799, so they share the lane `meta`. A new script
  that changes something every business shares (a cron run, a global limit) must be given a lane with the
  scripts it would disturb.
- **A script that fails beside others is tried once more, alone.** A real failure fails again. A pass on the
  second try is printed as "on the second try, alone" and listed at the end; the first try's log is kept
  (`<id>.first-try.log`). It is never reported as a plain pass, and a script that often needs a second try has a
  fault of its own to find. (In the first full run, `verify-t164` needed one: it measures whether an animation
  is running, beside three other browsers.)

## Adding a script (every ticket)

1. Write `scripts/hardcore-test/verify-tNNN.mts`. It ends by printing `N/N pass` and exits 0 only when every
   check passed (copy the `check` and `finish` helpers of a recent script). **It must end with `process.exit`:**
   a script that started its own stand-in server and only closed it can stay open for minutes.
2. Add one line to `SCRIPTS` in `scripts/checks/manifest.mjs`: its set of servers (`standard` unless it needs a
   stand-in the web app honours only in development), and `model: 'none'` if it asks no model for anything it
   checks (then it runs at the quick level), or `model: 'real'` if it needs one.
3. Prefer `model: 'none'`: price from the customer's answers, put a stored fact on a row directly when the
   pipeline's unit tests already prove it is stored, and keep anything a live model writes out of the checks.
4. The script is given `WEB_LOG` (the web app's log file), `PLAYWRIGHT_DIR` (the browser tools) and `CHECK_LEVEL`
   (`quick` or `full`).
5. At the full level a live model reads the request. Keep the customer's words in step with their answers (a
   model given "two rooms" beside "100 square feet" asks which is meant, and it is right to), and if a question
   comes anyway, answer it as the customer would and carry on (`verify-t183` does).
6. Inside a browser callback (`page.evaluate`), do not declare a named function: the script runner adds a helper
   the page does not have. Pass the values in and use an inline arrow.
7. A new GET route that reads the database with the service client must read fresh (`noStore()` from
   `next/cache`). Next keeps and reuses such a read otherwise; `verify-t183` found a used approval link still
   showing its photos that way (CHANGELOG, KC-006).

## Reading the result

Each line is one step or script: `ok` or `FAIL`, its checks, its time. A failed line names its log
(`scripts/hardcore-test/results/checks/<level>/<id>.log`; the servers' logs are beside it). The last line is the
count and the total time. The run's results are kept in `scripts/hardcore-test/results/checks/last.json`, which is
what `pnpm check:failed` reads. The exit code is 0 only when everything passed.

## What is not in either level

- The scripts before `verify-t146`: historical, out of date since T-146, never run and never fixed.
- The mobile app on a device. `verify-t182` drives its API client and queue; since T-196 its screens are looked
  at in an iPhone simulator by hand (the recipe is in the project memory), which no level runs.
- Anything on production. Both levels run on this machine only.

## T-200: the Android app has no script; Part B has one

- **`verify-t200` (quick, no model, no browser):** Business is not offered (Pricing's two cards, the billing
  page's plans, Checkout's refusal, and a holder who still sees its plan); saving "Quote Template" keeps customer
  acceptance as set; a one-word question to the assistant is asked back and not counted; the log-in page is the
  form alone. `verify-t165` checks the log-in page in a browser at each width; `verify-t171` (full level) checks
  the billing page's centred pair.
- **The Android app is not checked on this machine.** There is no Android SDK, Java or emulator here. Its unit
  tests are `apps/mobile/src/__tests__/android-t200.test.ts`. To read what an Android build will contain without
  building it: `cd apps/mobile && npx expo prebuild -p android --no-install`, read
  `android/app/src/main/AndroidManifest.xml`, then delete `android/` and undo the two `scripts` lines prebuild
  rewrites in `package.json`. `npx expo export --platform android` proves the JavaScript bundles for Android.
- **A fixture that needs three plan cards no longer exists:** since T-200 two plans are offered.

## T-204: one script, four sections; the live compile

- **`verify-t204` (quick, no model, a browser):** `scripts/hardcore-test/verify-t204.mts` runs the sections in
  `scripts/hardcore-test/t204/` with T-201's harness: `pricing` (the AC Tune-Up proof through "Test Your
  Pricing" and through real requests, details from photos, the flags, "Photos required", "Save and switch on",
  "Add to this quote", the "Photos could not be read" note), `customer`, `emails` and `dashboard`. One alone:
  `npx tsx scripts/hardcore-test/verify-t204.mts pricing`.
- **The AC Tune-Up fixture** (`scripts/hardcore-test/t204/ac-tune-up.ts`) is the service exactly as the compiler
  wrote it for the test business, with the ticket's answers and prices. The worker's and the web's unit tests
  and the verify section all price the same thing. A `.ts` file, so that vitest and tsx both load it.
- **The live compile** asks the real model and is run by hand, not by the runner (its answer varies and it is
  slow): `npx tsx --tsconfig apps/web/tsconfig.json scripts/hardcore-test/t204/compile-live.mts --repeats 3`.
  It compiles the ticket's AC text, prices the four cases with the engine, and prints the time. `--thinking
  low|medium|high` and `--model <id>` try another setting (that is how item 5's comparison was made).
- **A script that loads web code with tsx** must not reach a file that imports by `@/` (plain tsx does not
  resolve it): `service-templates.ts` does, `onboarding-service.ts` and the packs do not. Or pass
  `--tsconfig apps/web/tsconfig.json`, as the live compile does.
- **Item 29 has no end-to-end check:** no script makes a real photo reading fail inside the running worker.
  Each step's report and the processor's decision are unit tests (`photos-unread-t204.test.ts`).
- **Since T-224 the pulse's stamp moves on ANY write to a quote's row** (it is built from `quotes.updated_at`),
  and the pulse is asked every 20 s, not 5. The `dashboard` section's line "once it is priced the stamp has moved
  and then holds still" reads the pulse twice: if the worker writes the row once more after the quote reaches
  `pending_review` or `sent`, the two can differ. If it fails there, that is the reason, and a short settle
  before the second read is the honest fix in the script, not a product fault. Its wait for a new request on
  Home is `PULSE_INTERVAL_MS * 4 + 10 s`, so it passes unchanged, only slower (90 s at most). The pulse's keys
  it expects are `helpUnread,newUnfinished,stamp`.

## T-203: stand-in AI providers, the load test, the overflow proof

- **`verify-t203` (quick, no model):** `scripts/hardcore-test/verify-t203.mts` starts one small HTTP server on
  port 8791 that stands in for both AI providers (a request's path names its case, and each case has a script of
  answers: 429, 503, 529, 400, or a real-shaped answer). The worker's own code runs in-process against it and
  the local database: the clients `createAiClient` makes (busy then an answer, Retry-After, overflow, busy on
  both, a real error, a busy photo read that its caller swallowed), `handleQuoteJob` with the real quote row
  (the count kept on the quote, the two bounds, the quote marked failed), a request priced by the real worker
  (the counts in its timings), `checkBusy` (the window's count and the hour limit, with a stand-in for sending),
  and the load test's refusals.
- **The stand-in addresses** are worker settings honoured only when `ENVIRONMENT` is "development":
  `AI_GEMINI_BASE_URL`, `AI_ANTHROPIC_BASE_URL`, and `AI_BUSY_WAITS_MS` ("40,80,120") for shorter waits. The
  script passes them to `createAiClient` itself; the worker the runner starts does not have them.
- **The load test** (`scripts/load-test/run.mts`, not a check, never run by the runner):
  `npx tsx scripts/load-test/run.mts --url http://localhost:3000 --n 25`. Start the worker with the real model
  (no `AI_STAND_IN`) and the web app through `with-test-key.mjs`; it refuses without `GEMINI_API_KEY_TEST`
  (T-224). The web app decides the path: `next dev` prices each request directly (the POST waits and
  there is no queue wait to report); with `SYNC_QUOTE_PROCESSING=false`, or a built app, requests go through the
  worker's local queue. Photos come from `test-assets/hardcore/` (git-ignored, on the owner's Mac only). It
  costs real model calls: about $0.31 for 25 (25 Nov 2026).
- **The overflow proof** (`scripts/load-test/overflow-proof.mts`; since T-224 it needs `GEMINI_API_KEY_TEST` and
  `ANTHROPIC_API_KEY_TEST`, in the environment or `apps/worker/.dev.vars`; it refuses without them, exit 2;
  `--primary-only` needs the first only): 11 fixed cases over the pipeline's four tasks, each run on the task's own model and
  on the candidate, under the pipeline's own time cap. Where each input and tolerance comes from:
  `extraction_pass`: a signals read of the demo's sample room (shape only) and a three-pass measurement of the
  S01 photos (18 to 72 sqm, the GB painting pack's envelope, `scenarios.mjs`); `identification`: the demo's
  water-heater label ("50 gal", "Natural gas", as verify-t153/t169/t171) and the two T-139 labels ("Medium";
  nothing from the blurred one); `adjudication`: the S01 photos with three fixed junior takeoffs (the same
  envelope); `wording`: verify-t172's spring fixture through wording and repair, verify-t148's three sentences
  through the rewriter, and verify-t172's three checker cases. There is no fixed set for add-on detection, the
  question gate, cross-service notes or recommendations, which share the `wording` client; the script says so.
  `--task <name>`, `--case <id>`, `--primary-only`, `--repeats <n>`. Exit 0 all proven, 1 a failure, 2 no key.

## T-202: one script, two sections; the icons

- **`verify-t202` (quick, no model, a browser):** `scripts/hardcore-test/verify-t202.mts` runs the sections in
  `scripts/hardcore-test/t202/` with T-201's harness: `tryit` (the test estimate from the signed-in session, the
  limit of five and its time, deleting a test, what a test never counts in, the share tick) and `fixes` ("Try
  again" as the phone app calls it through five tries, "Clear" asking first, the payment-failed sentence from
  real rows). One alone: `npx tsx scripts/hardcore-test/verify-t202.mts tryit`.
- **A test request in any script** is now made the way the dashboard makes it: `ownTest: true` in the body of
  `POST /api/public/quotes`, with the business's session cookie. There is no test link any more.
- **Icons:** `python3 scripts/make-icons.py` writes them from `brand/qolumns-letter.png` and records what it
  wrote in `brand/icons-made.json`; `apps/mobile/src/__tests__/icons-t202.test.ts` fails when the drawing and
  the record disagree. To look at old against new: `python3 scripts/make-icons.py --compare out.png <revision>`.

## T-226: the ticket's script, verify-t180's pounds section, and Murph by hand

`verify-t226` (quick level, the `standard` set, model none, a browser): seven sections, one file each in
`scripts/hardcore-test/t226/`, named after the ticket's parts:

| Section | What it proves |
|---|---|
| `country` | A: sign-up from a UK, a Dutch and a US visitor (country and currency preselected; the database makes the business, its market and what it pays in); setup and Settings by country in a browser; money, dates, postcode and tax words on a Dutch business's quote; "Set your prices" for a country with no templates of its own |
| `billing` | B: the billing data and page in pounds for a UK sign-up, in dollars for everyone else; a business cannot change what it pays in; no VAT wording |
| `area` | C: a postcode list per country (UK outward codes, Canada, Europe), a distance from the base, both |
| `murph` | E: the emergency number by country in what Murph is told; the estimate-page switch (off: no call offered and the start refused); the handover lists every ask |
| `pages` | F, G, B4, H2, H3: brand green by default, the surcharge named from its question, one money format, the logo; the cookie banner only for UK, EU, EEA and Swiss visitors and the pixel only after "Accept"; GPC; £ on Pricing and Home for a UK visitor; the error screen not on every page; `/trades` even |
| `reliable` | H4: the Postmark webhook (a bounce and a complaint listed, the address not emailed again, the business sees it); the fenced prompts; H1's registry settings |
| `uk` | D: the UK templates behind their switch (off: today's lists) |

Run one or more: `T226_SECTIONS=country,area node scripts/checks/run.mjs quick --only t226`, or by hand
`npx tsx scripts/hardcore-test/verify-t226.mts area`. **It needs migration 65** on the local database.

- **The visitor's country in a check.** Locally there is no Vercel, so no `x-vercel-ip-country`: a check sends the
  header itself (the middleware reads it the same way), or sets the cookies `q_cc` / `q_ask` in the browser. Without
  either, a visitor is "unknown": no banner, dollars, and sign-up starts from the time zone.
- **`verify-t180` section K: the pounds journey** on a Stripe test clock in the sandbox (sign up from the UK, renew,
  upgrade, downgrade, a failed payment, cancel; the business cannot change what it pays in; changing its country
  later does not change it). It needs the four sandbox GBP price ids in `apps/web/.env.local`
  (`STRIPE_PRICE_US_{STARTER,PRO}_{MONTHLY,ANNUAL}_GBP`), made by `apps/web/scripts/stripe-setup-plans.mts`.
  verify-t180 still runs alone (its own Postmark stand-in, the Stripe sandbox).
- **The postcode lookup in a check.** The distance asks postcodes.io or Zippopotam.us over the network. A check that
  must not depend on them runs the web app with `POSTCODE_LOOKUP=off` (no distance is checked), or asserts only
  what does not need a found postcode.
- **The UK templates** are off unless the web app was built with `NEXT_PUBLIC_UK_TEMPLATES=on` (a build-time
  value): a check of the switched-on lists needs its own build.

**New unit test files** (no model is asked in any of them):

| File | What it holds |
|---|---|
| `apps/web/src/__tests__/country-t226.test.ts` | the country model: the generated ISO list (names in the visitor's language), currencies from ISO 4217, preselection at sign-up (header, time zone, US), what follows the country (distance unit, postcode names, tax word, money format, emergency numbers, who is asked about cookies), plans in pounds and no VAT wording |
| `apps/web/src/__tests__/country-wiring-t226.test.ts`, `apps/worker/src/__tests__/country-wiring-t226.test.ts` | GB/GB, US/US and no country give byte for byte today's prompt block, form config and PDF; NL, IE, CA and AU get their own money, dates, postcode words and tax word |
| `apps/web/src/__tests__/service-area-t226.test.ts` | postcodes by the country's shape (UK outward codes and sectors, ZIP and ZIP+4, Canada, Europe); the old verdicts kept for every GB and US pair except the ones the ticket asks for; county and state as in T-201; the distance, alone and with a list; a lookup that fails, is slow or is not needed never holds a request up; no country, place or code typed in the rule |
| `apps/web/src/__tests__/murph-t226.test.ts` | the emergency line, number and ending on both engines; the estimate switch; the words of a noted change; every ask on the handover; findings and answers fenced |
| `apps/web/src/__tests__/pages-t226.test.ts` | default colour, surcharge labels, money format, logo sizes, cookie consent and the middleware's cookies and rewrites, the twins, the error screen's door, `/trades` |
| `apps/web/src/__tests__/reliable-t226.test.ts`, `apps/worker/src/__tests__/reliable-t226.test.ts` | H1's registry lines and the kept safety net; the webhook; the suppression check in both senders; the fences in the four worker prompts; 2.11f |
| `apps/web/src/__tests__/uk-templates-t226.test.ts` | the switch (off = today's lists, on = the UK version of every template); every UK template has the US structure, is data in pounds and UK words, and passes the rules a saved service must (T-222, T-223); a third country gets the US templates with every price blank |

**Run by hand, never by the runner.**

| Script | What it answers | Command | Needs | Cost |
|---|---|---|---|---|
| `scripts/hardcore-test/murph-t226-live.mts` | Murph with the real model, no server. 1: the live voice model, for a UK, a US and a Dutch business, each kind of danger: she says "hang up" and that country's number and calls `end_call` with reason `emergency`. 2: four changes asked on an estimate call: each recorded, all on the handover, never "update your estimate". 3: a re-price ("what would eight walls come to?"): `get_estimate` with only that answer changed, said as a figure the team will confirm. 4: the referee labels danger `emergency` and past events or questions not. 5: the OpenAI engine's voice instruction read by a text model (the OpenAI engine itself is NOT run: no key) | `npx tsx --tsconfig apps/web/tsconfig.json scripts/hardcore-test/murph-t226-live.mts [parts]` | The tests' own key | about $0.06 to $0.16 a run |
| `scripts/hardcore-test/text-tasks-t225.mts` | T-225's script, used again for H1: the same 104 requests before and after the model change | as in T-225 below | the tests' own key | about $0.11 a run |

## T-225: the ticket's script, the scripts run by hand, and the backup scripts

`verify-t225` (quick level, the `standard` set, model none, a browser): eight sections, one file each in
`scripts/hardcore-test/t225/`: measure 41, honest 27, ops 24, chargedon 28, site 27, reliable 30, obs 17, account 58
(253 checks with the frame's own), about 111 s. Sections can be run alone: `T225_SECTIONS=site,account node
scripts/checks/run.mjs quick --only t225`. Needs migration 64 on the local database.

- **It needs migration 64** on the local database (the Settings page reads `tenants.closing_at`; "Download my
  data" writes `data_exports`).
- **The eight daily jobs can each be asked by hand**, with the checks' cron secret:
  `GET /api/cron/{expiry,reminders,cleanup,rereads,typical-prices,calls,whatsapp,closures}`. The older scripts
  that make "the day's work" happen (`verify-t153`, `t157`, `t175`, `t201`, `t213`, `t214`, `t216`, `t217`,
  `t219`, `t221`) still call `GET /api/cron/lifecycle`, which runs the seven older jobs and answers in the shape
  it always had. It never runs `closures`: a check about deleting an account asks `/api/cron/closures` itself,
  with a fixture business of its own (the job deletes it).
- **`/api/health` in a check:** a stand-in for the email service must answer `GET /server` with 200, or the
  `email` check says `fail`; the worker must be up, or `queue` does. The worker's own `/health` now answers 503
  when its database, queue or file store cannot be reached: if the runner says "The worker did not come up",
  `curl localhost:8787/health` first, and read `failed`.
- **A real-model script that expects `sent`** can now end `pending_review` in two more cases, both on purpose:
  a description-only form request whose service check got no answer (about 1 in 30 in the measurement), and a
  photo request whose add-on, inventory or catalogue call failed (the T-204 hold now applies to every failure,
  not only the time cap). A check that waits for a `quote_validation_logs` row finds none when the real
  checker did not answer: the quote's `pricing_trace_json.checker.ran` is then `false`.

**New unit test files.** Each is one file for its part of the ticket; no model is asked in any of them.

| File | What it holds |
|---|---|
| `apps/web/src/__tests__/silent-t225.test.ts` | A3 and D2 in the web app: one retry, once, inside the task's old limit; a service match with no answer is held with the reason and never guessed; an unread WhatsApp message is logged and alerted and still writes nothing to the customer; the chat form and the Help answer ask once more on a busy answer; no new bare swallowed failure on the customer paths (a folder walk with a short list of allowed entries) |
| `apps/web/src/__tests__/honest-t225.test.ts` | Murph's three model calls: at most two requests inside the old limit, a final failure logged and alerted; the referee's one request in two seconds |
| `apps/worker/src/__tests__/honest-t225.test.ts` | A3 in the worker: the "could not check the service" hold; the checker never returns a made-up "passed"; a failed add-on check leaves the business's keyword triggers on; the photo holds can be reached; every such step is on the trace; nothing changes when the model answers |
| `apps/worker/src/__tests__/measure-t225.test.ts` | Part B: a measured line's "charged on" setting in the pass prompt, the answer's shape, the share taken off in code, the senior review, the evidence; a line with no setting sends the request it always sent, word for word. (A1 and A2 are pinned beside the T-224 tests they changed: `cost-t224.test.ts`, `measurement.test.ts`) |
| `apps/web/src/__tests__/chargedon-t225.test.ts` | Part B, web and setup: the setting and its words survive the draft normaliser, a recompile, a template added later and the three save routes (cleaned; dropped when the line stops being measured); a line with no setting is saved exactly as it was; the control names no trade, surface or unit |
| `apps/web/src/__tests__/upload-once-t225.test.ts` | A2: nothing makes, accepts or reads a vision copy; the clean-ups still delete one beside its photo. It replaces `vision-copy-t224.test.ts` |
| `apps/web/src/__tests__/site-t225.test.ts` | Part C: Moving's prices and Roof Replacement's garage and known roof size, priced by the real engine; the sixteen cards and the footer's links; sign-up with a template picked; the sitemap and `/llms.txt` list nothing new |
| `apps/web/src/__tests__/reliable-t225.test.ts` | Part D, web: the eight jobs hold every pass of the old one exactly once; time limits and one retry on email and PDF; no test PDF on production; one bucket name (it reads `apps/worker/wrangler.toml`); alerts on two channels; the memory count under Upstash and the database |
| `apps/worker/src/__tests__/ops-t225.test.ts` | Part D and E, worker: the email retry; the dead-letter consumer (a dead quote job marks the quote only while it still waits); alerts by email and webhook; error reports with nothing of a customer in them; `/health` |
| `apps/web/src/__tests__/account-t225.test.ts` | E1, web: closing asks for the exact name and tells Stripe first; keeping puts back what closing switched off; the deletion refuses an account that is not closed and past its date; a copy is one at a time, never another business's, and its storage key is never told; the admin routes are admin-only |
| `apps/worker/src/__tests__/export-t225.test.ts` | E1, worker: the zip reads back (every file inflated with Node's own zlib, its CRC-32 checked); another business's rows and every secret column stay out even when the database stand-in ignores the filter; a copy is made once |
| `apps/web/src/__tests__/obs-t225.test.ts` | E2, E3, E4: the scrubber and the envelope; no DSN, no request; a route's fault reported by its pattern, after the answer; `/api/health`; the two error screens; every outside host placed against the providers' list. (E6, the fifteen pages on the fetch helper, is held in `no-raw-errors-t222.test.ts`, whose "left for later" list is now empty) |
| `apps/web/src/__tests__/review-t225.test.ts`, `apps/worker/src/__tests__/review-t225.test.ts` | Part F: the call-back promise with and without saved hours; a change to an estimate saved directly, passed on, or said not to be; the feedback route's answers unchanged; no extra dropped by a guess from words; a model's warning with a link, a price or a give-away left out; setup's prompts cannot be closed by the text they quote |

- **A new script in `scripts/hardcore-test`** is listed in `test-cost-t224.test.ts`, as before: the four of this
  ticket are there (`text-tasks-t225.mts` and `truth-t225.mts` as by-hand real-model scripts, `timing-t225.mts`
  as one that needs servers started with the tests' own key, `look-t225.mts` and the `t225/` folder as asking
  no model).

**Run by hand, never by the runner.** None is a pass-or-fail check: each prints a measurement or a report. The
real-model ones ask only with the tests' own key (`requireTestModelKey`; they stop without
`GEMINI_API_KEY_TEST`). Run one alone: a busy provider, or a busy machine, changes the times.

| Script | What it answers | Command | Needs | Cost |
|---|---|---|---|---|
| `scripts/hardcore-test/timing-t225.mts` | The timing table of the ground rule ("no delay"). Three kinds of quote, the same fixtures every run, one after another: `none` (the painting template's interior service, no photo), `read` (the same with two photos: read, nothing measured), `measured` (the exterior service, GB and US, with the two house-front photos, its line carrying NO "charged on" setting: the like-for-like line), and on request `set` (the same line charged on the whole wall, as the template now makes it). For each quote: the time the customer waits for the first settled price, the worker's own time and stages, the model calls, the total. It talks to the servers over HTTP and reads the local database, so the same script times an older checkout's servers | `npx tsx scripts/hardcore-test/timing-t225.mts --label before --runs 6` (`--kinds none,read,measured,set`) | The local servers started with the tests' own key (for example `node scripts/checks/run.mjs full --only t169 --keep-servers`; the web app through `node scripts/checks/with-test-key.mjs`). The photos come from `test-assets/` (git-ignored, on the owner's Mac only). Results in `scripts/hardcore-test/results/<time>-timing-<label>-…` | A run of 6 is 24 quotes (36 with `set`), about 15 minutes and roughly $1 at T-224's cost per quote (the script does not meter it). |
| `scripts/hardcore-test/truth-t225.mts` (fronts in `scripts/hardcore-test/t225/fronts.mts`) | Is the measurement closer to the TRUE size when the passes are told what the line is charged on, and does the senior review then help? 13 house fronts drawn to an exact scale (T-224's five and eight more with other things to take off: a garage door, patio doors, almost nothing, a lot of glass), so the true whole wall and the true wall less its windows and doors are both known. Each front, `--repeats` times: `today` (no setting), `whole`, `less`, and for whole and less the senior review at the lower thinking setting with the product's own 30-second cap. Reported: the error against the true size of the wall being priced, time, cost, and whether the review made the figure closer than the passes it reviewed. No server, no queue, no database; nothing is switched on by it | `PLAYWRIGHT_DIR=$PWD/.checks/browser npx tsx scripts/hardcore-test/truth-t225.mts [--repeats 2] [--lower medium] [--only id,id] [--no-review]` | The tests' own key; the checks' browser (it draws the fronts). Results in `scripts/hardcore-test/results/t225-truth/` | about $0.10 a front a repeat (about $2.60 at 2 repeats of 13) |
| `scripts/hardcore-test/text-tasks-t225.mts` | How often do the web app's two label tasks (the service match, the WhatsApp price-request reader) end WITHOUT the model's answer, how long does a customer wait, and is anything then guessed? The same 104 requests T-224 made, word for word, through the product's own functions. Counted per call: answered, said so (held, or logged and alerted), silent default. `T225_MODE=probe` asks why a request is slow (several ways of asking, turn about) | `npx tsx --tsconfig apps/web/tsconfig.json scripts/hardcore-test/text-tasks-t225.mts`; options `T225_MODE=set\|probe`, `T225_AT_ONCE`, `T225_LIMIT`, `T225_LABEL`, `T225_PROBES`, `T225_PROBE_INPUTS`, `T225_PROBE_RUNS` | The tests' own key in `apps/web/.env.local`. It refuses any request that carries another key or goes anywhere but the model's own address. Results in `scripts/hardcore-test/results/t225-text/` (git-ignored) | about 10 to 11 cents a run of the 104 (the ticket's two runs and its probes together: $0.41) |
| `scripts/hardcore-test/look-t225.mts` | The before-and-after pictures the ticket asks for, and how fast the customer's two pages load. Pictures: Home, Pricing, Features, Murph's page, "Who it's for", sign-up, a customer's quote page and the dashboard's Home, each as ONE whole-page picture at 1280 and 390 px wide. Timing: the quote page and the website form, `--loads` loads each in a fresh browser context: first byte, DOM ready, load, largest paint, the bytes of script fetched. `--compare before after` counts the pixels that differ and prints both timings | `PLAYWRIGHT_DIR=$PWD/.checks/browser npx tsx scripts/hardcore-test/look-t225.mts --label before [--loads 9]`; then `… look-t225.mts --compare before after` | The local servers with the AI stand-in (for example `node scripts/checks/run.mjs quick --only t170 --keep-servers`). It also looks at an older checkout's servers. Results in `scripts/hardcore-test/results/t225-look/<label>/` | nothing (no model is asked) |
| `scripts/t225-production-report.mts` | Which production services have a price line measured from the customer's photos, and so could be given a "charged on" setting. READ ONLY: one SELECT inside a transaction set to read only. It prints ids and names only: no price, no customer, no words a business typed | `npx tsx scripts/t225-production-report.mts` (production, through the Supabase management API, the token from the macOS keychain item "Supabase CLI"); `--local` for the local database | Run from the repo root. Production: the owner's Mac (the keychain item) | nothing |
| `scripts/error-report-test.mts` | Does the error tracker take our reports? It sends ONE test event (an error named "TestEvent" at "owner test", environment "test") with the product's own sender and prints what the tracker answered. The DSN is read from the setting and never printed. For the owner, once, after making the tracker's project (`OWNER-TODO.md`, T-225) | `SENTRY_DSN='<the project's DSN>' npx tsx scripts/error-report-test.mts` | A DSN. It touches no database, server or customer | nothing |

**Backups, by hand (`DEPLOY.md`, "Backups and restoring").**
- **`bash scripts/backup-database.sh [folder]`**: a copy of the production database, READ ONLY on production.
  Four files in a new dated folder (default `~/qolumns-backups/<UTC time>/`): `roles.sql`, `schema.sql` (schema
  `public`), `platform.sql` (the definitions of Supabase's own `auth` and `storage` schemas) and `data.sql`
  (every row: the app's tables, the sign-in users, the file records). It needs the Supabase CLI signed in
  (`supabase login`) and Docker running; no database password. It links a scratch folder to production, so the
  repository's own link is not changed, and stops if any of the four files is empty. The folder holds
  customers' personal data: keep it private, never in the repository. The files in R2 are not in it.
- **`RESTORE_DB_URL='<the new project's session pooler address>' bash scripts/restore-database.sh <backup folder>`**:
  puts a backup into a NEW, EMPTY Supabase project. It refuses the production project's id, and a project that
  already has tables in `public`. One transaction (a failure leaves the project empty): roles, schema, then
  the data with triggers off, then our one trigger on Supabase's `auth.users` (`on_auth_user_verified`), which a
  schema backup of `public` does not carry and without which a new sign-up gets no business. Three empty
  tables only Supabase itself may write are left out of the data. It needs `psql` 17. It ends by printing the
  counts of businesses, quotes and sign-in users now there.
- **Proved once, on 2 December 2026:** a dump of production restored into a temporary hosted project (same
  region, Postgres 17): all 55 tables with production's row counts, 44 functions and 105 policies as on
  production, and 43 triggers once the `auth.users` trigger was re-created (42 before, which is how the missing
  trigger was found). The scratch project and the dump files were deleted straight after. It was also run first
  on a local scratch Postgres 17. Neither script is run by a check level.

## T-224: one script, six sections, with its own stand-in model; and the scripts run by hand

- **`verify-t224` (quick level, no model; about 100 seconds):** `scripts/hardcore-test/verify-t224.mts`, sections in
  `scripts/hardcore-test/t224/`. Last pass: 167 of 167, the script 99 s.
  - `photos` and `text` (the worker): the script starts one small HTTP server on port 8809 that stands in for the
    model provider and answers every kind of request the quote pipeline makes (recognised from the worker's own
    prompt), and a stand-in for photo storage. It makes businesses, services and requests through the real web
    app, puts a quote back to "being priced" and runs the worker's own `processQuote` in its process
    (`AI_GEMINI_BASE_URL`, `AI_BUSY_WAITS_MS`, an `ASSETS` object of its own). Each case says what the next
    answers are (a value per measurement pass, the senior review's answer, a finding of the checker, "busy",
    "never answers") and every request is recorded, so a check can say how many were made, in what order, with
    which photos, and when the worker closed one.
  - `pages`, `data`, `prices`, `templates` (the web side): against the built web app and the local worker with
    nothing stood in: the middleware with a session due a refresh, the quote page read without a browser (no view
    recorded) and with one, the form settings' cache header, the logo's address, the pulse (20 seconds; a new
    request on Home with no reload), Analytics against the old counting, the engine's tax and credit cases, and
    the seven new template trades.
  - Some sections only: `T224_SECTIONS=pages,data node scripts/checks/run.mjs quick --only t224`.
  - Murph's part of T-224 is not in it: it needs the assistant open and its stand-ins (the development-only sets).
    It is held by the unit tests of `murph-t224`. A section of `verify-t221` or `verify-t220` is where an
    end-to-end check of it would go.
  - It needs migration 63 and a free port 8809: it stops at once with one failed check without either. A new
    file under `t224/` names no model key (the unit test `test-cost-t224` holds the folder to that); the made-up
    key is named once, in `verify-t224.mts`.
- **What the worker sections can be told.** A plan per case: a value per pass in arrival order, the senior's
  answer per quantity, the checker's findings, what the note reader finds, and per kind of request "busy",
  "fails" or "never answers". `price(quoteId)` with `keep: true` leaves the quote as the last run left it, which
  is how "the same job delivered again" is checked (the kept photo stage, A8). This is the first script in which
  a stand-in checker finds something critical, so "a critical finding holds a quote" is now proven end to end
  (T-223 could only unit-test it).
- **The browser of a setup check needs a US time zone.** Setup offers the trades of the browser's time zone:
  with the checks' browser in no US zone it offers the one UK trade.
- **A check that waits for a new request on Home** uses a service the business approves first, as `verify-t204`
  does. A request that was sent automatically was not on Home within 46 s; one waiting for approval was there
  at 21 s.
- **A check that counts the menu's requests** counts while moving between pages, before anything changes:
  `/api/leads/new-count` IS asked again when the pulse says something changed, on purpose.

**Run by hand, never by the runner.** Each asks the REAL registry models, through the product's own functions
and prompts, with the tests' own key only (`requireTestModelKey`; it stops without `GEMINI_API_KEY_TEST`). None
starts a server, and none is a pass-or-fail check: each prints a measurement. Run one alone, when no other
real-model run is using the key: a busy provider changes the times.

| Script | What it answers | Command | Cost |
|---|---|---|---|
| `scripts/hardcore-test/vision-eval-t224.mts` | Does a cheaper setting read the same things from the same photos? The house-front fixture through the GB and US painting templates and three label photos, several readings a setting. `--compare a.json b.json` lays two runs side by side. Photos come from `test-assets/` (git-ignored, on the owner's Mac only) | `npx tsx scripts/hardcore-test/vision-eval-t224.mts --label today`; another setting: `--label low --thinking extraction_pass=low,identification=low,adjudication=medium`; the 1,280 px copies: `--label copies --copies`; options `--repeats 4`, `--only measure,signals,labels,senior`, `--senior 2` | about $0.30 a run at 4 repeats |
| `scripts/hardcore-test/senior-truth-t224.mts` | Is the senior review closer to the TRUTH than the passes it reviews? No photo in `test-assets` has a recorded true size, so the script draws house fronts to an exact scale and the true wall area is the drawing's own. It compares the passes' median, the review at today's setting given the time it needs, and the review at a lower setting. Real photos of known size: `--fixtures <file.json>` | `PLAYWRIGHT_DIR=$PWD/.checks/browser npx tsx scripts/hardcore-test/senior-truth-t224.mts [--repeats 3] [--lower medium] [--fixtures file.json]` | about $1.50 at 3 repeats of 5 drawings (the review at today's setting is the dear part) |
| `scripts/hardcore-test/text-tasks-t224.mts` | Do four text tasks (the service match, the WhatsApp price-request reader, the notes of a call, the draft reply to a support report) give the same answers on the registry's cheaper model? Every answer side by side, with time, tokens and cost. Results go to `scripts/hardcore-test/results/t224-text/` (git-ignored). Options: `T224_TASKS`, `T224_LIMIT`, `T224_RUNS`, `T224_AT_ONCE`, `T224_ONLY` (named inputs, the only way to run a follow-up input), `T224_MODELS=cheaper\|today`, `T224_CHEAPER_MODEL` | `npx tsx --tsconfig apps/web/tsconfig.json scripts/hardcore-test/text-tasks-t224.mts`; one kind again: `T224_TASKS=whatsapp_intent T224_ONLY=W02,W03,W25,W26 T224_RUNS=3 npx tsx --tsconfig apps/web/tsconfig.json scripts/hardcore-test/text-tasks-t224.mts` | about 21 cents for everything the ticket ran (228 questions; the full set is 176 of them) |
| `scripts/hardcore-test/chat-t224.mts` | Where does the chat form's first reply spend its time? It builds the very request the route sends and asks it BEFORE (the answer held to a schema) and NOW (the shape told in words). Modes: rounds (default 4), `talk` (a whole conversation each way), `long` (12 turns sent against all of them), `levels` (the thinking levels, once each), `now [n]`, `second [n]` (through the route's own second request) | `npx tsx --tsconfig apps/web/tsconfig.json scripts/hardcore-test/chat-t224.mts [rounds\|talk\|long\|levels\|now n\|second n]` | between half a cent and about two cents a mode (all the ticket's chat runs together: about 13 cents) |
| `scripts/hardcore-test/lookup-t224.mts` | Would an explicit cache make `look_up` cheaper without changing its answers? Each question as today and from a cache, at a middling size and at the cap, then the sum for one, two, three look-ups on a call. The cache is deleted at the end | `npx tsx --tsconfig apps/web/tsconfig.json scripts/hardcore-test/lookup-t224.mts` | about 13 cents a run |
| `scripts/t224-cost-report.mts` | What each quote of a real-model check run cost, how long it took and what it measured: the model calls by task, the cost at today's prices and at the registry's next prices, the worker's time, every value read from the photos. READ ONLY and local: one SELECT against the local database | `npx tsx scripts/t224-cost-report.mts --since 2026-12-01T19:47:00Z [--until <time>] [--label before] [--json out.json]`; two runs side by side: `--compare before.json after.json` | nothing (no model is asked) |

- **The gauntlet runs again** (`scripts/hardcore-test/run.mjs`). Since T-222 its compile step had read the
  route's old answer, so every scenario "compiled" nothing, and its simulated customer's model had been
  retired. It now needs the tests' own key in both settings files (`requireTestModelKey({ servers: true })`).
- **Deploy script:** `scripts/deploy-migration-63.sh` was rehearsed twice on the local database, as for every
  migration since 44. The data part of migration 63 was also run three times on a throwaway copy of the schema
  with real rows: the second and third runs moved no quote's `updated_at`.

## T-223: one script for the ticket, one for scans, and what older scripts now follow

- **`verify-t223` (quick level, no model):** estimates (which price lines price a service, with the service's
  own list emptied by hand; who may teach calibration; a business-wide question's link to a price), photos (a
  new service's default; the `PHOTO_NEEDED` refusal on create and on save; a request with no photo priced from
  its answers; the editor's choice; "Priced from your answers"; the form's sentence when a photo is required),
  WhatsApp's mark, the sitemap, robots, head tags, JSON-LD, `/llms.txt`, the key file, "noindex", page views
  and the admin "Sign-ups" list. It makes its own businesses and puts back the one role it changes. It saves
  phone-width pictures to `scripts/hardcore-test/results/t223/`.
  Alone: `node scripts/checks/run.mjs quick --only t223` (about a minute).
- **`verify-t223live` (full level, the real model):** a photo of a price list and a scanned PDF of the same
  sheet, each through setup (services found, one service's prices, two worked examples), and three turns of
  the chat form. The sheet is drawn by the script; no file is kept in the repo.
- **A critical checker finding holding a quote is proven in unit tests only.** The stand-in asks no checker,
  and a real checker cannot be made to find something critical on demand. The worker's test holds the
  decision for each stored setting and each send setting.
- **Scripts that read WhatsApp's mark follow `whatsappMark()`**, never the words: the mark is a date until
  13 December 2026 and "Coming soon" after it, so a script that typed either would fail on one side of the day.
- **A fixture that wants photos optional on a measured service** must give the service a number question
  for that quantity (its id, or `mapsToSignal`), or the save is refused with `PHOTO_NEEDED`.
- **The demo's "one photo at most"** needs two DIFFERENT files: the same file's id twice is one photo since
  T-221. The server now refuses a demo request with more files than its service takes.

## T-222: what the full level asks the model for, two scripts, and a report

- **The full level asks the real model only for the scripts that are about it.** A script marked `model: 'none'`
  in the manifest is given servers with the AI stand-in at BOTH levels: it proves the same thing and costs
  nothing. Each set of servers is therefore started once for its `none` scripts and, only if it has any, once
  more with the real model for its `real` scripts (the web app is built once and served twice). A `none` script
  that adds checks of the model's own answers at the full level (it reads `CHECK_LEVEL`) says so in the manifest
  with `fullAsksModel: true`; today that is `t173` and `t183`. Before T-222 every script of a full run was given
  real-model servers. **T-224:** the second try of a script that failed beside others, and `pnpm check:failed`,
  are given the same answer (`scripts/checks/model-plan.mjs`): a `none` script is never on the real model.
- **`verify-t222` (full level, no model; the `t222` set):** service setup as background jobs, against the real
  web app, worker and database. The script starts one stand-in (port 8807) for the model the setup jobs ask and
  for a made-up website of 30 pages. The model can be told, by a marker in the text, to hang (`[[HANG]]`), hang
  once and then answer (`[[HANG-ONCE]]`), answer slowly (`[[SLOW]]`), fail (`[[FAIL]]`) or answer nonsense
  (`[[NOT-JSON]]`), and the script reads whether the worker really closed each hanging connection. It makes a
  20-page PDF by hand and stores it as a business would. The last section is setup in a browser. Alone:
  `node scripts/checks/run.mjs quick --only t222 --sets t222` (about two minutes).
- **`SETUP_AI_BASE_URL` and `SETUP_CALL_TIMEOUTS_MS`** (worker, honoured only when `ENVIRONMENT` is
  "development") are that stand-in's address and shorter time limits for a job's two tries ("6000,4000"). The
  stand-in is asked even when `AI_STAND_IN` is "off". Without them, a setup job on a stand-in worker fails at
  once with "This is not available right now", which is what a worker with no model key does.
- **The worker asks the web app to read a website or a document** (`/api/internal/setup/read`) with the secret
  the two share, so a set whose scripts do that gives BOTH servers the same `CLOUDFLARE_WORKER_TOKEN`.
- **`verify-t222live` (full level, the real model; the standard set):** the ticket's compile cases through the
  real routes and worker, twice each (`T222_RUNS`), with the tests' own key: per window and per door with a
  minimum, a price by wheel size, and a 60-line price list. It prints each job's time and its slowest call.
  Alone: `node scripts/checks/run.mjs full --only t222live`.
- **`scripts/t222-production-report.mts`** is not a check: it is the ticket's item 20. One SELECT in a read-only
  transaction; it prints ids and names only. `--local` reads the local database instead, to try the script.
- **A page measured at a phone's width is LOADED at that width.** The dashboard's menu decides its shape when
  the page loads, so a window resized from 1280 to 390 without a reload still has the wide menu and reads as
  146 px too wide. `verify-t222` reloads after resizing.
- **The deploy script for migration 61** is tried against the local database put back to 60, as for every
  migration since 44.

## T-221: two scripts, and what the runner now does about rate limits

- **`verify-t221` (full level, no model; the `t221` set):** attacks the local stack as a signed-out visitor and as
  a second business, and expects every attack refused: the review's Top 10 items 1, 2, 4, 5, 6 and 7, then
  business B against business A through every signed-in route that takes an id and through the database API
  (every table that holds a business's rows: read, change, add, delete), then B's own system columns, the file
  route, the headers, the daily clean-up, the website readers and the cron secret. It uploads no file: files are
  rows with made-up keys, and what is checked is whether an address for one is ever handed to the wrong business.
  Alone: `node scripts/checks/run.mjs quick --only t221 --sets t221` (about two minutes).
- **`verify-t221db` (full level, no model; the `t221db` set):** a web app with NO Upstash and the limits not
  switched off: a chat turn is rate limited from the database, a page view is not.
- **The chat form's model has a stand-in address** (`CHAT_WIDGET_BASE_URL`, honoured only outside a production
  build): the kit on port 8804 keeps what the route sent, so a script can read the instruction and the turns a
  hostile request produces without a model being asked.
- **The runner switches the rate limits off for a set with no Upstash stand-in** (`RATE_LIMITS_OFF=true`, the
  product's own switch). Since T-221 a web app with no Upstash counts what costs money in the database: five
  requests for a quote a minute from one address, which every older script passes at once. A set that is about
  that fallback says `RATE_LIMITS_OFF` itself.
- **A call ended as abusive is a strike for this machine's address**, and two block it: a script that checks the
  referee's ending does it last (the stand-in store counts every strike, where the real one counts one a call).
- **The local database carries every earlier run's unlinked uploads**: the daily job removes 300 a run, oldest
  first, so `verify-t221` runs it until the backlog is through.
- **The deploy scripts for migrations 59 and 60** are tried against a copy of the local database put back to 58
  (then 59), as for every migration since 44.

## T-201: one script, five sections

- **`verify-t201` (quick, no model, a browser for one section):** `scripts/hardcore-test/verify-t201.mts` runs the
  sections in `scripts/hardcore-test/t201/`, which share `harness.mts` (a business, a service priced from the form
  alone, a customer request, rows changed by hand). One section can be run alone:
  `npx tsx scripts/hardcore-test/verify-t201.mts services` (also `reminder`, `estimates`, `home`, `billing`). A
  section that stops early is one failed check and the others still run.
- **The reminder switch has no email to read here** (no email provider on this machine, so the daily job skips
  its reminder step). The `reminder` section asks the job's own question, `dueReminders`, of the real database
  for two businesses, one with the switch off.
- **A purchase pricing saved requests** goes through Stripe's webhook: `verify-t180` (full level, the Stripe
  sandbox) holds it; the `billing` section runs the same pricing run without Stripe.
- **Trying a deploy script against a copy at the migration before** (the lesson of migration 44): copy the local
  database (`pg_dump | psql` into a new database made from `template0`), undo the new migration in the copy, run
  the script with `MIGRATION_TEST_API` pointed at a small stand-in that runs each query on the copy, then run it
  a second time. Done for migration 50.
- **The Android bundle's manifest:** `unzip -p apps/mobile/build/<file>.aab base/manifest/AndroidManifest.xml |
  strings | grep -i -A2 'uses-feature\|hardware'` shows the "not required" lines of T-201.

## T-216: what a look-up takes, by hand

`verify-t216` asks no model. What one look-up takes with the real one is measured by hand with
`scripts/hardcore-test/lookup-t216.mts` (its header has the command): it asks the fast registry model the
questions the check's business is asked, over that business's made-up text, then over the same text padded to a
middling size and to the cap, and prints each look-up's delay, tokens (and how many came from the provider's
cache) and cost at the registry's prices. It costs about 20 cents a run and is not part of a check level.

## T-214: a real call, by hand

`verify-t214` asks no voice engine. A real call through the customer's estimate page is made by hand with
`scripts/hardcore-test/real-call-t214.mts` (its header says how to start the servers): real Chrome, the real
engine, and a recorded caller played into a made-up microphone stream, because an automated browser cannot open
a microphone on this machine. It prints the delay before she answers each line, what her tools did, the request
and the booking she made, the notes email, and what the call cost. It costs a few cents a run and is never part
of a check level. Run `verify-t214` first: it leaves the business the real call uses.

T-215: `CALL_NEEDS_PHOTO=1` sets the call's service to ask for a photo once the caller's estimate exists (the
form refuses a request without one; a call's estimate must still go), and puts it back at the end. The script
also prints what the page counted of her manner: questions she repeated and turns that were not speech. The
caller's lines can be anything `say` can speak; a file of silence (a few tenths of a second) stands for a caller
who says nothing, and she should then ask "Are you still there?" after ten seconds.
