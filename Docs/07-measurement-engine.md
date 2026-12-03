# The Measurement Engine — V3 Estimation Core

> **Status:** North star for the estimation core, agreed 2026-07-18. Extends `06-v2-strategy.md`.
> **One-line:** Stop guessing quantities — measure them, grade them, and show the work like a
> world-class estimator (Goldman-grade documents, AACE-style estimate classes).

## Why the V2 core was not enough

A quote is `quantity × rate`. Rates are business-configured and deterministic (AD-001). Therefore
**the entire accuracy problem reduces to producing trustworthy quantities** — and the V2 core got
them in the weakest possible way: one vision call guessing an absolute number, with confidence
self-reported by the same model that guessed. Live testing proved the failure shape: the same
photos produced *no estimate*, then 50 sqm, then 60 sqm across three runs (bug #10, the £480
3-storey quote). Guardrails around a guess are still a guess.

Professional cost engineering solved this decades ago:
- **AACE estimate classes** — every estimate declares its precision (Class 5 ±50% → Class 1 ±5%)
  and upgrades as information improves.
- **Quantity takeoff** — every quantity is listed *with how it was measured*.
- **Method transparency** — the document shows its work; that's what makes a number defensible.

## Architecture — seven stages

### M1 — Scene inventory
Per photo: what surface/object is shown, which KNOWN-SIZE reference objects are visible
(door 1.981×0.762 m UK, brick+mortar course 75 mm, standard fence panel 1.83 m, window, car,
person), photo quality, which guided-capture angle it satisfies. Output: a scene graph.

### M2 — Anchored takeoff (AI compares, code calculates — AD-024 for vision)
Extraction prompts stop asking "how many sqm?" (VLMs are weak at absolutes) and instead ask for
**reference-relative components**: "the wall is ~4.2 door-widths wide and ~3.4 door-heights tall."
Deterministic code converts reference units to metres and computes areas/counts/lengths.
Reference-object dimension tables ship in **vertical packs as pure data**.

### M3 — Ensemble: variance IS the confidence
N=3 independent M2 passes (temperature-varied Flash). Deterministic statistics: median + coefficient
of variation (CoV). CoV ≤ threshold → accept median with measured confidence f(CoV).
Self-reported model confidence is no longer trusted for quantities.

**T-225: the passes start together again (T-224's "two first, a third only on disagreement", AD-125, is
undone).** `measureQuantities` starts every pass at the same moment, as it did before T-224. When the first
two to finish agree on every quantity within the CoV threshold, the rest are stopped, and stopping a pass
cancels its request at the model (the stop signal T-224 added is kept). The agreement rule is unchanged.
*Why undone:* under T-224 a quote whose first two passes disagreed waited one whole pass longer (17 to 25
seconds, 3 to 5 of 14 measured quotes), and the ground rule of T-225 is that no estimate takes longer than
before. What T-224 saved (a third pass asked and then thrown away) is kept as far as the provider allows: a
pass that is not needed is cancelled the moment two agree. `FIRST_PASSES` is gone.

**T-224: the photos are read once per quote, not once per delivery (AD-124).** A job is delivered again when a
model was busy or a step failed. What the photo stage produced (the readings, the measurements, the labels,
the calibration used, what the stage cost) is kept on the quote in `quotes.vision_stage_json` as soon as the
stage ends cleanly, and a later delivery of the same job starts from it: no photo is read and no model is asked
about photos again (`pricing_trace_json.photoStageReused`). It is kept only for the same photos, service,
measured lines, expected facts and answers; never when a photo step failed or a model was busy during the
stage; never read on a reprice, a preview or an added section; and emptied when the quote is stored.

**T-225: every reader reads the original photo.** T-224 built a 1,280 px copy of each photo uploaded from the
form (`<key>.vision`) and left its reading switched off, because the copies gave values in today's range and
no saving in model cost (below). T-225 removed it: the form makes and uploads no copy, the upload route hands
out no address for one, and the worker's `VISION_COPY` setting and its copy reader are gone. Copies were
uploaded to production for one day (2 Dec 2026); the clean-ups still delete a copy beside its photo
(`visionPhotoKey`, the one export left of `packages/shared/src/vision-photo.ts`).

### M4 — Adjudication (stakes-based model routing)
When passes disagree (high CoV) or the provisional estimate value is high, a STRONGER reasoning
model receives the passes' reasoning + photos and resolves the *cause* of disagreement ("pass A
included the garage elevation; pass B did not"), returning a final measurement and, when needed,
what would resolve it (a missing angle, a customer question).
**Routing rule: measurement spend scales with estimate value.** Config-driven tiers behind a
provider-agnostic interface (Gemini Flash → Gemini Pro; Claude vision pluggable).

**T-224: one senior review for all the quantities of a quote that need one (AD-126).**
`adjudicateMeasurements` sends ONE request. For one quantity it is the single request exactly as it has always
read, byte for byte. For several it begins "There are N targets to review", names each quantity with its
passes, sends the photos once, and the answer is `{ results: [...] }`: each quantity takes its own answer. The
system prompt is unchanged. The cap of a review of several is 1.5 times the cap of one
(`adjudicationBatchTimeoutMs`). Two agreeing passes on a line worth a lot are still reviewed, as three were.

Measured before T-224 changed anything: at today's setting the senior review ran past its own 30 s cap in 8 of
12 tries. Each such try costs about $0.09 and is not recorded on the quote, because the request is cancelled,
and its answer is discarded.

**Switched off in T-224 (the owner's decision, 1 Dec 2026).** Judged against house fronts drawn to an exact
scale (`scripts/hardcore-test/senior-truth-t224.mts`; no test photo has a recorded true size), the review and the
passes turned out to measure two different things: a pass measures the whole wall (width × height), the review
takes the windows and doors off. Against the wall less openings the review's median error was 4% and the passes'
22%; against the whole wall the passes' was 8% and the review's 23%. The review is asked for only some quotes, so
with it working those customers were priced on about a fifth less wall than the rest. It is therefore not called
(`SENIOR_REVIEW_DEFAULT = false`; `SENIOR_REVIEW=on` on the worker brings it back): every quote takes the
passes' median, and a quantity whose passes disagree is still put to the customer. It returns when the passes
measure the wall the business's rate is for, from the business's configuration (a follow-up, not in T-224).

### What a measured price line is charged on (T-225)

**The setting.** A price line whose quantity is measured from photos (`quantitySource.type === 'ai_signal'`)
can say what the business's rate is for: `WorkStepConfig.chargedOn = { basis: 'whole' | 'less', less?: string }`
(`packages/shared/src/charged-on.ts`). `whole` = the whole of what is measured, with nothing taken off. `less`
= that, less what the business takes off, in the business's own words (for the painting templates: "windows
and doors"; at most 80 characters, cleaned by `cleanTakenOff`). It lives inside the price line's own JSON, in
all three places a service's lines are stored, so there is no migration. `chargedOnChoice` (`{ whole, less,
takenOff }`) is beside it: the words the dashboard shows for the two options. It is never read by a
measurement or by pricing. No trade, surface or unit is named in code: the words are the business's or the
template's.

**A line with no setting is measured exactly as before.** Its request to the model and the shape of the
answer are word for word what they were (a unit test pins both). Every service made before T-225 has no
setting until its business chooses, and neither does a service made from a template: the two painting templates'
exterior line carries the two options in plain words but no setting, so setup asks. (Measured 2 Dec 2026 with
`timing-t225.mts`: told "the whole wall", the passes measured the templates' test front about half as large again as
with no setting; in GB every such quote passed the template's plausible range, 36 sq m a storey, written for the
painted area, and was cut to it and asked back. A default would have changed new businesses' prices.)

**How the passes use it.** `buildPassPrompt` adds one sentence under a target that has a setting. Both
settings ask for the outline in the SAME words ("measure the full outline (overall width × overall height)"):
- `whole`: "CHARGED ON THE WHOLE OF IT: … Take NOTHING off for anything set into it or standing in front of
  it."
- `less`: "CHARGED ON IT LESS: <the business's words>. FIRST measure the full outline …, taking NOTHING off …
  THEN give in "deductedShare" the share of that outline (a number from 0 to 1) taken up by: <the words>."
  The answer's shape gains that one number, only for such a target (`measurementSchemaFor`).

**Code takes the share off, never the model (AD-024).** `computeAnchoredValue(unit, pass, chargedOn)` works
the outline out from the reference object as before and, for `less`, multiplies by `1 - deductedShare`. The
share is held between 0 and 0.9 (`MAX_DEDUCTED_SHARE`); anything else counts as nothing taken off.

**What the evidence says.** A measurement's evidence ends "; the whole of it, nothing taken off" or "; less
<words>" (`chargedOnNote`). The business reads it on the quote page under "What Qolumns understood"
("Measured across 3 photos; less windows and doors."). The customer's page does not show the evidence text.

**The confirm question says which size is being confirmed.** When the quality gate asks the customer to
confirm a measured size and the line has a setting, the question reads "From your photos and details, we
estimated wall area sqm (less windows and doors): 61. Is that right?" (the words in brackets are read back
from the evidence). A line with no setting is asked as before.

**The kept photo stage (AD-124).** The fingerprint that decides whether a retry may reuse the photo stage
includes the setting, only when one is set, so quotes in flight at the deploy keep their fingerprint.

**Measured against true sizes (2 Dec 2026).** `scripts/hardcore-test/truth-t225.mts` draws 13 house fronts to
an exact scale (`t225/fronts.mts`: T-224's five and eight more: a garage door, patio doors, almost no
openings, a lot of glass, a double garage; windows and doors take up 3% to 42% of the wall) and measures each
twice a setting through the worker's own functions and prompts, with the real registry models and the tests'
own key. The drawings, both tables and every row are kept in `Docs/measurements/t225-truth/`.

| Error against the TRUE size: median (mean, worst), 26 measurements | The wall priced is the WHOLE wall | The wall priced is the wall LESS windows and doors |
|---|---|---|
| Before: the passes with no setting (every service made before T-225) | 18% (20%, 43%) | 21% (21%, 72%) |
| After: the passes told the line's setting | 4% (8%, 30%) | 7% (10%, 36%) |
| After, with the senior review where the product calls it | not called | 5% (8%, 32%) |

| | No setting | Whole | Less |
|---|---|---|---|
| Time of the passes: median (slowest) | 20 s (55 s) | 9 s (20 s) | 11 s (14 s) |
| Cost of one measurement | $0.0237 | $0.0101 | about $0.012 |

- **With no setting the passes measure neither wall reliably.** On the same front one run gives the whole wall
  and the next gives it less its openings (the template's signal says "paintable wall area", which a pass reads
  either way). "A line with no setting is measured exactly as before" therefore means it keeps that ambiguity:
  18% to 21% median error whichever wall the business means. Setting a line removes it.
- **Told the setting, the passes are also faster and cheaper** (they think less).
- **The wording of "less" matters.** A first wording described the outline in its own words and misread a wide
  front's outline by a third more often than "whole" did. The final wording asks for the outline in the same
  words as "whole", then the share: mean error 12% to 10%, worst 61% to 36%.
- One front (detached, 11.0 m wide) is still misread by one or two passes in three under every setting, today's
  included. That is the passes' own spread, and it is what the review catches.
- **Limits.** The fronts are drawings, not photos in bad light, and no test photo has a recorded true size.

### The senior review since T-225: a second opinion, only for a line charged on "less"

`seniorReviewFor(env, chargedOn, reason)` and `SENIOR_REVIEW_BY_SETTING` in `apps/worker/src/ai/measurement.ts`
decide, per quantity, whether the review is asked. The review is told the same setting as the passes
(`chargedOnForReview`), and each junior line it is shown says the share taken off.

| The price line | Is the review asked? | Why (the truth set above; review at "medium", 30 s cap) |
|---|---|---|
| No setting | Never | T-224's decision stands: the review cannot know which wall is priced |
| Charged on the whole | Never | The product would have called it for 4 of 26 (passes that disagree): closer on none, further on one (one answer 63% out). The passes alone are within 4% (median) |
| Charged on it less | Yes, when the passes disagree or only one was usable | Called for 5 of 52 measurements: closer on all 5 (the passes 17% to 36% out, the review 2% to 12%), answering in 11 to 15 seconds |
| Any line, because it is worth a lot ("high stakes", passes agree) | Never | Asked about passes that already agreed, the review was no closer on average (mean error 10% to 15% against 8% to 11%) and now and then far out (121%, 53%) |

- The review runs at the registry's `adjudication` thinking level, "medium" since T-225 (it was "default": at
  that setting 8 of 12 reviews of real photos ran past the 30-second cap and were thrown away). Every review
  in the truth set answered inside 30 seconds (78 of 78).
- `SENIOR_REVIEW=on` on the worker asks it for every quantity it was asked for before T-224; `off` for none.
- Honest limit: five called measurements is a small sample.
- AD-138 ("the review is not called until it measures what the passes measure") is met for a line with a
  setting, and still holds for a line without one.

### M5 — Plausibility envelope (deterministic, ships in packs)
Bounds computed from facts the customer already gave (form answers) + pack envelope tables:
e.g. `wall_area_sqm` for a front elevation = width [4–12 m] × height [storeys × 2.3–3.0 m].
- Measurement outside envelope → REJECTED before pricing → clarification.
- Vision failed entirely → the envelope itself prices a **Grade C estimate** (range from bounds).
  A silent quantity-1 or "no estimate" is now structurally impossible.

**T-224: the envelope is for what the PHOTOS gave. A customer's own number is never cut to it (AD-127).** A
quantity the customer gave on the form, confirmed in answer to a question, or that came from a room scan
(source `form`, or basis `confirmed` or `scanned`) is priced as given, also when it is outside the usual range.
The quote then waits for the business with the reason ("The customer gave 400 sq ft for "…" (usually 20 to
150). That is outside the usual range for this service. …", `implausibleAnswerHoldReason`). Until T-224 such an
answer was cut to the range without a word, so a large job described correctly was under-priced. A value the
photos gave outside the range is still cut to it and the customer is asked, as before.

### M6 — Interval quantities → graded estimates
Quantities are `{low, best, high, basis: measured|adjudicated|envelope|confirmed, cov}`.
The deterministic engine prices all three. Every quote carries a **declared grade**:
- **C — Concept**: envelope-based or high variance. Wide honest range, prominent upgrade path.
- **B — Measured**: anchored takeoff with acceptable CoV. Tight range (±10–15%).
- **A — Confirmed**: driver quantities human-confirmed (customer one-tap or business). Exact price.

### M7 — Value-of-information questioning
`priceSpread(q) = price(high_q) − price(low_q)` per uncertain quantity. Ask ONLY the top question(s)
where `spread > max(10% of total, £75)`, max 2. Questions exist to move money-driving quantities to
`confirmed` — i.e. to upgrade the grade — not to satisfy a confidence threshold.

### Learning loop — measurement memory
A quantity **the business confirmed** is stored as a per-tenant measurement example: what the photos
measured, and what the business says is true. Later measurements of the same service and quantity use
those examples in two ways: a few are shown to the measuring model, and code applies a correction factor.

**Who may teach it (T-223).** Only the business:
- `business`: the signed-in business's own answer on site, in the app (`POST /api/app/quotes/:id/answers`).
- `amendment`: the business's own change to a measured quantity. (The value exists; nothing writes it yet.)

A customer's answer on the public estimate page (`clarification`) prices **that customer's own estimate
and nothing else**. Until T-223 it was stored as an example too, under the same name as the business's, so
three answers on a public page could halve or double every later measurement of that service (the 30 Nov
2026 review). The public route no longer records anything; the worker reads `business` and `amendment`
rows alone (`CONFIRMED_EXAMPLE_SOURCES`). Rows stored before T-223 are all named `clarification` and cannot
be told apart, so none of them is learned from: **every service starts again at factor 1**, and learns
from the business's on-site confirmations from then on. A test request and the demo business teach nothing.

**The factor.** The median of confirmed ÷ measured, held between 0.5 and 2. It is 1 (no correction)
until there are at least `MIN_CONFIRMED_EXAMPLES` (3) business-confirmed examples for that quantity, and
when the median is within 3% of 1. The factor used for each measured quantity is kept on the quote:
`pricing_trace_json.measurementCalibration` = `[{ signalKey, factor, confirmedExamples }]`.

## What the thinking level does to a measurement (T-224)

Measured on 1 Dec 2026 with `scripts/hardcore-test/vision-eval-t224.mts`: the real registry models, the worker's
own functions and prompts, the tests' own key. The house-front photos (fixture S01) went through the GB and the
US painting templates, six readings a setting; three label photos were read six times each. One reading proves
nothing: on today's settings the same house front measures 625 to 841 sq ft from run to run, so every setting
is judged on its median and its range.

| Setting | GB wall area (median) | US wall area (median) | Cost of a measurement | Verdict |
|---|---|---|---|---|
| Passes at the registry's "default" (today) | 65 sq m (range 48 to 80) | 740 sq ft | $0.0196 | today |
| Passes at "low" | 110 sq m (range 107 to 116) | 1,273 sq ft | $0.0052 | **rejected**: the values move about 70% |
| Passes at "medium" | 63.3 sq m (today 65.1) | 731 sq ft | the same tokens and cost as today | the same values; nothing gained |
| Today's level, reading the 1,280 px copies | 56.5 sq m (today 65.1) | 774 sq ft | $0.0212 | values in today's range; no saving |

- **"Low" does not measure the same wall.** It is cheaper because it thinks less, and the area it returns is a
  different area. A cheaper wrong quantity is a wrong price: a quote is quantity × rate.
- **"Medium" is what the provider's default already is for this model**, so setting it changes nothing.
- **Label reading at "low":** one of six readings of the water-heater label lost the fuel (six of six today).
  At "medium": six of six on all three labels, at the same cost as today. Left at "default".
- **Smaller pictures are not cheaper.** The provider charges an image the same whatever its pixel size. The
  copies' medians sit inside the spread of repeated runs on the originals. The only possible gain is transfer
  time for large phone photos, which the fixtures (web-sized pictures) cannot show.
- So no thinking level of the measurement stages was changed by T-224. The senior review's level is the
  subject of the comparison against true sizes above.
- T-225 removed the 1,280 px copies (the fourth row is history), and set the senior review's level to "medium"
  on the evidence of its own truth set (above). The passes' level is unchanged.

**Rule for the next change:** a model, a thinking level or a picture size of a measuring stage is changed only
after this script shows the same medians and ranges on the same photos, several readings a setting.

## The country, the customer's words, and a figure an answer changed (T-226)

- **Reference sizes follow the market, not the country.** A business now has a country (`tenants.country`) and a
  market (`tenants.region`, GB or US). The reference objects of M1 and M2 and the plausible ranges stay the
  market's; the unit a quantity is shown in follows the business's units, and its country's when it chose none
  (metric everywhere but the US). No measuring prompt, pass or level was changed.
- **The customer's words are fenced in every worker prompt** (AD-174): the wording prompt, the signals prompts, the
  checker and the senior review take what a customer typed inside a `CUSTOMER_TEXT` block that says it is
  something to read, never an instruction, after any `<<<` or `>>>` has been taken out of it. Ordinary text gives
  the same prompt as before apart from the block's two lines.
- **A summary never states a figure a later answer changed** (AD-175). When a customer's answer to a confirm
  question changes a measured quantity, the quote is priced again with no model, so the first wording kept the old
  figure. `apps/worker/src/ai/summary-figures.ts` now writes the new figure into the summary, the notes and the
  assumptions wherever a number is followed by that line's own unit and is within 10% of the old figure, at the
  precision the words used. Any other number is left alone. With the real wording model: the old figure stayed in
  8 of 8 summaries before, in 0 of 8 after.

## The document (Goldman-grade delivery)
Reference number (EST-YYYY-NNNN) · client & validity block · **grade badge** · the number (or graded
range) + one action on top · **quantity takeoff table** ("Wall area: 60 sqm — measured against
door-frame reference, 3 passes agreeing ±8%") · investment breakdown · assumptions/exclusions ·
acceptance block · prepared-by. Simple above the fold; audit-grade beneath. Print-perfect PDF.
The takeoff-with-method table is the flagship differentiator — no competitor shows measurement basis.

## Model strategy summary
| Task | Default | Escalation |
|---|---|---|
| M1/M2 passes | Gemini Flash ×3 | — |
| M4 adjudication | — | Gemini 2.5 Pro (provider-agnostic; Claude vision pluggable) |
| Compile (T-104) | Pro-tier | — |
| Wording/docs | Flash | — |
Escalation triggers: CoV above threshold, estimate value above tenant-configurable bar.

## Build order
- **T-116 Plausibility envelopes** — pack data + deterministic bounds + worker integration
  (reject/clamp, envelope-fallback Grade C pricing, clarification wiring). Pure code+data; kills the
  silent-wrong-quantity class outright.
- **T-117 Ensemble extraction** — N-pass quantities, CoV-based measured confidence replacing
  self-reported confidence for quantities.
- **T-118 Anchored takeoff** — reference tables in packs, component-measurement prompts, code-side
  geometry.
- **T-119 Adjudication tier** — provider-agnostic model routing by stakes.
- **T-120 Interval pricing + grades** — engine, quote page, PDF.
- **T-121 VOI questioning** — replaces threshold-based clarification.
- **T-122 The document** — takeoff table, grade badge, reference numbers, acceptance block.
- **T-123 Measurement memory** — few-shot from confirmed jobs.

## Non-negotiables carried forward
AD-001 (AI never sets prices — now extended: AI never even *finalizes a quantity* without either
measured agreement, envelope plausibility, or human confirmation) · AD-024 (AI compares, code
calculates) · anti-hardcoding (references, envelopes, thresholds all ship as pack/tenant data).
