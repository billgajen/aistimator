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

**T-224: two passes first, a third only when they disagree (AD-125).** `measureQuantities` starts two passes
together (`FIRST_PASSES = 2`). A third is asked only when those two do not agree on every quantity within the
same CoV threshold, or when one of them failed or saw nothing. The agreement rule is unchanged: it is the one
the three passes were already judged by. When two disagree, the third starts after them, so that quote takes
one pass longer; when they agree, the third is never asked or paid for.

**T-224: the photos are read once per quote, not once per delivery (AD-124).** A job is delivered again when a
model was busy or a step failed. What the photo stage produced (the readings, the measurements, the labels,
the calibration used, what the stage cost) is kept on the quote in `quotes.vision_stage_json` as soon as the
stage ends cleanly, and a later delivery of the same job starts from it: no photo is read and no model is asked
about photos again (`pricing_trace_json.photoStageReused`). It is kept only for the same photos, service,
measured lines, expected facts and answers; never when a photo step failed or a model was busy during the
stage; never read on a reprice, a preview or an added section; and emptied when the quote is stored.

**T-224: which picture is read.** A photo uploaded from the form also has a copy with its longest side at
1,280 px (`<key>.vision`). When the worker's `VISION_COPY` setting is `on`, the photo notes, the measurement
passes and the senior review read that copy where a usable one exists; a label or nameplate is ALWAYS read from
the original; a photo with no copy (sent by chat, from the mobile app or the dashboard, or uploaded before
T-224) is read from the original. **The default is off: every reading is of the original.** The copies gave
values in today's range and no saving in model cost (below).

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

**Rule for the next change:** a model, a thinking level or a picture size of a measuring stage is changed only
after this script shows the same medians and ranges on the same photos, several readings a setting.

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
