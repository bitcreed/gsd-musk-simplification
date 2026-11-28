# Real-world GSD cost stats

Measured on one developer's GSD projects. The first sections describe **plain GSD** before musk:
14 projects (12 with Claude Code transcripts), 2026-08-20 to 2026-09-29, labelled A–N. *In use*
measures musk itself on 12 projects, labelled P1–P12. *Refresh, 2026-11-27* re-measures spend over
the transcripts present then (mostly the last 30 days), labelled R1–R16. The three label sets are
independent: R1 is not A or P1. Labels carry no project details on purpose. For current agent
shares and unit prices, read the refresh; the August–September tables below are kept as measured.

Regenerate: `node scripts/real-world-stats.cjs <project-dir>...` (read-only, zero deps, uses `lib/`).

Headline tokens = `input + cache_creation + output`. `cache_read` is reported separately.

## Cost per unit (p25 / **p50** / p75, n)

| Project | Executed task | Phase | Quick task | Requirement | Fit r² (exec ~ tasks) |
| --- | --- | --- | --- | --- | --- |
| **Pooled** | 90k / **112k** / 146k (n=465) | 3.70M / **6.87M** / 8.86M (n=56) | 287k / **455k** / 651k (n=228) | 639k / **1.04M** / 1.66M (n=56) | 0.139 (n=465) |
| A | 98k / **103k** / 118k (n=29) | 835k / **1.63M** / 5.99M (n=7) | 253k / **382k** / 550k (n=55) | 193k / **299k** / 678k (n=7) | 0.588 (n=29) |
| B | 83k / **104k** / 137k (n=231) | 4.27M / **6.98M** / 8.60M (n=21) | 388k / **513k** / 823k (n=19) | 716k / **871k** / 1.60M (n=21) | 0.223 (n=231) |
| C | 75k / **90k** / 117k (n=15) | – (n=4) | – (n=3) | – (n=4) | 0.077 (n=15) |
| E | 95k / **112k** / 129k (n=16) | 6.58M / **6.97M** / 8.46M (n=6) | 203k / **287k** / 384k (n=7) | 1.18M / **1.94M** / 3.89M (n=6) | 0.01 (n=16) |
| H | 102k / **134k** / 182k (n=124) | 8.90M / **10.32M** / 14.33M (n=8) | 277k / **458k** / 605k (n=61) | 1.31M / **1.57M** / 2.07M (n=8) | 0.048 (n=124) |
| I | 103k / **128k** / 150k (n=46) | 6.01M / **6.60M** / 7.67M (n=9) | 360k / **574k** / 696k (n=14) | 959k / **1.10M** / 1.20M (n=9) | 0.052 (n=46) |
| J | – (n=0) | – (n=0) | 401k / **528k** / 815k (n=56) | – (n=0) | – |
| N | – (n=0) | – (n=0) | 183k / **271k** / 424k (n=12) | – (n=0) | – |

Projects D, F, K and L have fewer than 5 samples in every column. They count toward the pooled figures.

**Cache reads (p50):** 5.03M per task, 287M per phase and 15.8M per quick task. That is about 40×
the headline tokens. In total that is 28.4G cache-read tokens against 699M headline tokens.

## Where the tokens go (pooled, share of all 699M tokens)

| Bucket | Share | | Bucket | Share |
| --- | --- | --- | --- | --- |
| `gsd-executor` | **33%** | | `gsd-plan-checker` | 2% |
| `gsd-planner` | 14% | | `gsd-security-auditor` | 2% |
| `general-purpose` (non-GSD) | 13% | | `gsd-code-fixer` | 2% |
| `orchestrator:/gsd-quick` | 5% | | `orchestrator:/gsd-plan-phase` | 2% |
| `main` (outside any GSD command) | 4% | | `orchestrator:/gsd-progress` | 2% |
| `gsd-phase-researcher` | 3% | | `orchestrator:/gsd-capture` | 1% |
| `gsd-verifier` | 3% | | `orchestrator:/gsd-fast` | 1% |
| `gsd-code-reviewer` | 3% | | `gsd-pattern-mapper` | 1% |
| `orchestrator:/gsd-execute-phase` | 2% | | `orchestrator:/gsd-discuss-phase` | 1% |
| other (39 buckets, each ≤1%) | 6% | | | |

GSD-attributed buckets (`gsd-*` agents plus `orchestrator:/gsd-*`) hold 572M tokens, 82% of the total.
**Executor: 40% of GSD tokens. Ceremony share (everything else): 60%.** This is an upper bound.
Not all ceremony is waste. Verifier, reviewer and security gates catch real defects. `/gsd-quick` and
`/gsd-fast` orchestrators and `gsd-code-fixer` also do implementation work. Counting those
three as work gives a ceremony share of about 50%.

| Project | Executed plans | Executor / GSD | Ceremony (upper bound) |
| --- | --- | --- | --- |
| A | 29 | 36% | 64% |
| B | 231 | 47% | 53% |
| C | 15 | 29% | 71% |
| E | 16 | 42% | 58% |
| H | 124 | 41% | 59% |
| I | 46 | 36% | 64% |

## Ceremony shape (`audit` logic over every phase dir with ≥1 plan)

| Project | Phases | Plans/phase p50 | Tasks/plan p50 | Plans with 1–2 tasks | Phases ≤3 tasks (lean-eligible) | Phases with merge candidates | Files/phase dir p25/p50/p75 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Pooled** | 157 | 4 | 3 | **40%** | **7%** | **10%** | 9 / 14 / 22 |
| A | 24 | 4 | 3 | 40% | 17% | 13% | 8 / 11 / 21 |
| B | 23 | 9 | 3 | 27% | 0% | 0% | 23 / 29 / 39 |
| C | 20 | 3 | 2 | 61% | 5% | 10% | 10 / 13 / 17 |
| D | 16 | 2.5 | 2 | 60% | 6% | 0% | 6 / 9 / 13 |
| E | 18 | 4 | 3 | 47% | 6% | 11% | 11 / 15 / 24 |
| F | 8 | 3 | 2 | 69% | 13% | 13% | 8 / 10 / 11 |
| G | 11 | 3 | 2 | 69% | 18% | 36% | 8 / 10 / 13 |
| H | 10 | 11.5 | 3 | 27% | 0% | 0% | 20 / 33 / 42 |
| I | 8 | 6.5 | 3 | 29% | 0% | 13% | 21 / 23 / 27 |
| J | 5 | 5 | 2 | 52% | 0% | 20% | 11 / 13 / 15 |
| K | 5 | 2 | 2 | 100% | 20% | 0% | 7 / 7 / 8 |
| L | 5 | 4 | 2 | 79% | 0% | 40% | 13 / 14 / 14 |
| M | 3 | 5 | 3 | 24% | 0% | 0% | 13 / 17 / 19 |
| N | 1 | 3 | 8 | 0% | 0% | 0% | 12 / 12 / 12 |

Plan sizes (pooled, n=993 plans): 1 task 2%, 2 tasks 38%, 3 tasks 55%, 4 tasks 3%, 5 tasks 1%,
6+ tasks 1%. Planners pack almost every plan to 2–3 tasks and then add more plans. A phase is
therefore rarely ≤3 tasks, but it often has 4–12 small plans. Each plan comes with its own
executor spawn, SUMMARY and checker pass. The p50 plans per phase ranges from 2 to 11.5
across projects.

## Illustrative estimate (NOT measured)

This applies `lib/pricing.cjs` to the audited shape, using pooled measured prices: `per_phase` p50
6.87M and `per_quick_task` p50 455k, both measured on this machine. `per_plan_overhead` uses the 60k
prior, because it is not separable (see caveats).

| Cut | Arithmetic | p50 |
| --- | --- | --- |
| 11 lean-eligible phases → `reroute-quick` | 11 × (6.87M − 455k); p25/p75 33.5M / 94.3M | 70.6M |
| 12 surplus plans in merge groups (non-lean phases) → `plan-merge` | 12 × 60k | 0.7M |
| **Upper estimate** | 71.3M ÷ (157 phases × 6.87M = 1.08G) | **≈7%** |
| Lower bound: lean lane only drops researcher + pattern-mapper | 11 × 5% of phase tokens × 6.87M + 0.7M | 4.5M ≈ **0.4%** |

So the lean lane and plan merges alone are worth roughly **0.4–7%** of phase spend. The lean lane
as built reaches only the lower bound: it skips questioning, research and pattern mapping but still plans, executes
and verifies. The upper row prices a real reroute to `/gsd-quick`, which needs core seam #3. Since
0.5.5, `lib/pricing.cjs` prices a lean phase at 5% of `per_phase`: the researcher (3%) and pattern
mapper (1%) it skips, over the 82% of tokens GSD attributes ((3% + 1%) / 82% ≈ 4.9%). The larger
lever is in the measured structure, not in this estimate. 60% of GSD tokens are non-executor,
and planning costs 14% on its own, before any scope is cut (69% and 19% in the refresh below). Scope cuts (a deleted requirement
≈ 1.04M, a deleted phase ≈ 6.87M) are not estimated here; the next section measures them in use.

## In use, weeks 1–5 (2026-09-29 to 2026-11-03)

musk v0.3–v0.5 ran on 12 projects of one developer, all with `scope_cuts: defer`. The ledger is
measured; savings are estimates (deleted work never ran), priced with v0.5.4's `lib/pricing.cjs`
from each project's own transcripts (`harness`) or the priors above (`prior`, fewer than 5 samples).
P1–P10 keep the labels of the first table (2026-09-29 to 2026-10-24, labelled by spend rank then);
P11 and P12 were added later.

| Project | Spend | Cuts | Restored | Est. net p50 | Net ÷ spend | musk's own cost ÷ spend | Basis |
| --- | --- | --- | --- | --- | --- | --- | --- |
| P1 | 211M | 95 | 15 | 16.7M | 7.9% | 0.2% | harness |
| P2 | 77M | 26 | 3 | 1.3M | 1.6% | 0.5% | harness |
| P3 | 107M | 37 | 2 | 7.6M | 7.1% | 0.4% | harness |
| P4 | 43M | 13 | 0 | 8.6M | 19.9%¹ | 0.7% | prior |
| P5 | 40M | 34 | 3 | 3.2M | 8.0% | 0.9% | harness |
| P6 | 56M | 44 | 7 | 2.6M | 4.7% | 0.3% | prior |
| P7 | 21M | 9 | 0 | 0.7M | 3.6% | 0.1% | harness |
| P8 | 33M | 16 | 0 | 1.1M | 3.4% | 0.4% | harness |
| P9 | 91M | 25 | 0 | 0.7M | 0.8% | 0.1% | harness |
| P10 | 9M | 4 | 0 | 0.4M | 4.0% | 0.9% | prior |
| P11 | 56M² | 7 | 3 | 1.3M | 2.4% | <0.1% | prior |
| P12 | 9M | 3 | 1 | 0.1M | 0.9% | 0.9% | harness |
| **All** | **752M** | **313** | **34** | **44.3M** | **5.9%** aggregate, **3.8%** median | **0.3%** | |

How the table was built. Claude Code deletes transcripts after 30 days, so the sessions before
about 2026-10-06 are gone from this machine. Spend is therefore the spend measured for the first
table (up to 2026-10-25 03:41 UTC, when it was taken) plus all tokens since, which are all still
present. musk's own cost is likewise the cost measured then plus the cost since (fragments from
transcripts, with the ledger filling in missing runs, plus musk skill runs). Prices come from the transcripts that remain, so a P1–P10 cut
from the first weeks can price differently than in the first table. P6, for example, now has
enough executed plans for a measured task price (about 40k, against the 110k prior), which halves
its estimate.

¹ Inflated: two plan steps were logged as `phase-merge` (priced at 35% of a phase each) and two
plan-level features at milestone level. Without them P4 is about 4%.
² Developed on another machine with musk v0.3.1, so its transcripts are not on this one. The row is
priced from the ledger and a v0.5.4 `calibration.json` checked into the project. That calibration
ends at 2026-10-31 23:11 UTC, so the row counts ledger rows to the end of that night's retro and
leaves out the 16 rows written on v0.5.4 from 2026-11-01 (14 cuts for phases 10–12, two pass rows).
Its spend is the whole transcript history, not just the window.

Earlier versions of this table covered P1–P10 to 2026-10-24: 474M spend, 226 cuts, 36.9M net, 7.8%
aggregate, 5.7% median, own cost 0.4% (after the 0.5.3 and 0.5.4 corrections; v0.5.0 reported 8.2%
aggregate and own cost 1.0%).

**Review.** Eleven projects ran `/gsd-musk-retro`. The retro reinstated cuts that git history showed
were rebuilt, confirmed the ones that held, and asked the user about scope cuts. Of the 217 cuts
reviewed, **34 were restored (15.7%)**, inside the 5–20% band musk treats as healthy. What came
back:

- corrections to existing docs that had become wrong (legal and compliance docs above all)
- contract or registry entries for new entry points
- a few tests and flags that review or validation asked for
- two scope cuts the user overruled

The first two are now on the planner's never-cut list (v0.4.5).

**What the five weeks showed:**
- **Typical saving about 4% of spend** (median 3.8%, aggregate 5.9%), with a tail to about 8% on
  projects with roadmap bloat. musk's own cost is about 0.3% of spend, so on these estimates it
  pays for itself about 18×.
- **Most of the value is scope and implementation cuts.** The lean lane fired once in five weeks,
  consistent with the 7% eligibility estimate above.
- **Reminders depend on the verify:post step, which rarely ran.** One project recorded 3
  snapshots for 24 verified phases, another 20 for 40. In one project, 5 milestones closed without
  the retro reminder ever firing. The cause was musk's: the step was `musk stats --record`, and
  gsd-core only runs step commands without flags, so the runs that happened were agents skipping
  that check. 0.5.3 renamed it `musk record`. A core milestone hook (CORE-SEAMS #4) would still
  make the retro reminder independent of phase verification.

## Refresh, 2026-11-27: spend over the transcripts present then

Re-measured on musk v0.6.0 over 20 GSD projects, 16 with Claude Code transcripts (R1–R16, ranked
by spend; the 4 without count only toward the ceremony shape). Records run from 2026-09-17 to
2026-11-28 UTC; 580M of the headline tokens (90%) are from the last 30 days. **641M headline
tokens, 20.9G cache reads** (33×). The August–September tables above are not rewritten: they came
from other transcripts, which Claude Code has since deleted. A second Claude Code account on this
machine holds another 86M headline tokens for six of these projects; `calibrate` reads one config
dir (`$CLAUDE_CONFIG_DIR`), so they are not counted.

How it was built: `musk calibrate --out <scratch> --json` in each project (it writes only
the `--out` file) for agent shares, unit prices and the fit, and `scripts/real-world-stats.cjs` for
the ceremony shape. Pooled quantiles are over the concatenated samples, which `calibrate` does not
print, so they were read from a scratch copy that also emits them. The script's own unit-price
table was not used: up to 0.6.0 it attributed phases without workstream scopes, and on R1 it
found 1 executed phase where `calibrate` finds 31. Since 0.6.1 the script attributes through
`calibrate`'s own code (`samples()` in `lib/calibrate.cjs`) and reproduces the pooled unit-price
row below exactly, fit columns included; `--samples` prints the raw per-unit samples for pooling.
Its ceremony shape and cache reads also missed workstream phases; they are corrected below.

### Where the tokens go (share of all 641M)

| Bucket | Share | Aug–Sep | Avg per run |
| --- | --- | --- | --- |
| `gsd-executor` | **25.9%** | 33% | 213k |
| `gsd-planner` | **19.4%** | 14% | 309k |
| `general-purpose` (non-GSD) | 12.2% | 13% | 65k |
| `main` (outside any GSD command) | 5.0% | 4% | |
| `orchestrator:/gsd-quick` | 3.9% | 5% | 92k |
| `orchestrator:/gsd-execute-phase` | 3.9% | 2% | 154k |
| `gsd-code-reviewer` | 3.5% | 3% | 178k |
| `gsd-phase-researcher` | 3.4% | 3% | 391k |
| `gsd-verifier` | 3.1% | 3% | 127k |
| `orchestrator:/gsd-code-review` | 2.0% | ≤1% | 86k |
| `orchestrator:/gsd-plan-phase` | 1.7% | 2% | 126k |
| `gsd-plan-checker` | 1.6% | 2% | 82k |
| `gsd-code-fixer` | 1.4% | 2% | 183k |
| `orchestrator:/gsd-discuss-phase` | 1.2% | 1% | 113k |
| `gsd-debugger` | 1.1% | ≤1% | 344k |
| `gsd-security-auditor`, `orchestrator:/gsd-progress`, `gsd-pattern-mapper`, `orchestrator:/gsd-secure-phase` | 0.9% each | 2%, 2%, 1%, ≤1% | |
| other (39 buckets, each ≤0.7%) | 7.2% | | |

GSD-attributed buckets hold 529M tokens, 82.5% of the total (82% before). **Executor: 31% of GSD
tokens (40% before). Ceremony share: 69% (60% before)**, the same upper bound as above; counting
the `/gsd-quick` and `/gsd-fast` orchestrators and `gsd-code-fixer` as work gives about 62% (50%
before). The planner now costs three quarters of what the executor does (0.42 before), at 309k
per run. Per project, the executor takes 20–45% of GSD tokens and the planner 16–28% (the eight
projects with at least 5 executed plans).

### Cost per unit (p25 / **p50** / p75, n)

| Project | Executed task | Phase | Quick task | Requirement | Per-plan overhead (fit) | Per task (fit) | Fit r² |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Pooled** | 73k / **95k** / 120k (n=434) | 2.50M / **3.85M** / 5.43M (n=97) | 324k / **472k** / 628k (n=325) | 325k / **614k** / 1.13M (n=92) | 103k / **157k** / 222k (n=434) | 3k / **25k** / 51k | 0.033 |
| R1 | 69k / **96k** / 138k (n=97) | 2.07M / **3.70M** / 5.06M (n=31) | 396k / **497k** / 612k (n=114) | 433k / **748k** / 1.14M (n=31) | 138k / **186k** / 272k | **10k** | 0.011 |
| R2 | 78k / **95k** / 119k (n=156) | 2.58M / **3.54M** / 5.67M (n=22) | 206k / **343k** / 502k (n=20) | 356k / **551k** / 845k (n=22) | 120k / **175k** / 231k | **22k** | 0.027 |
| R3 | 61k / **83k** / 117k (n=58) | 3.33M / **4.56M** / 4.93M (n=10) | 404k / **494k** / 761k (n=23) | 215k / **718k** / 1.13M (n=9) | 55k / **98k** / 187k | **32k** | 0.039 |
| R4 | 80k / **90k** / 124k (n=35) | 2.73M / **5.07M** / 5.61M (n=9) | 313k / **428k** / 573k (n=72) | 100k / **506k** / 546k (n=5) | 234k / **267k** / 327k¹ | –¹ | 0.001 |
| R5 | 77k / **103k** / 126k (n=58) | 3.91M / **5.67M** / 7.78M (n=8) | 281k / **441k** / 675k (n=28) | 658k / **1.27M** / 2.46M (n=8) | 43k / **99k** / 172k | **47k** | 0.067 |
| R6 | 71k / **90k** / 104k (n=5) | 1.49M / **2.53M** / 3.70M (n=8) | 298k / **526k** / 918k (n=41) | 299k / **412k** / 685k (n=8) | 213k / **256k** / 271k¹ | –¹ | 0.015 |
| R7 | 78k / **97k** / 105k (n=15) | 4.15M / **4.46M** / 4.47M (n=5) | – (n=4) | 493k / **497k** / 829k (n=5) | 0k / **50k** / 73k | **85k** | 0.29 |
| R8 | – (n=0) | – (n=2) | 99k / **248k** / 380k (n=14) | – (n=2) | – | – | – |
| R9 | 80k / **103k** / 110k (n=10) | – (n=1) | – (n=0) | – (n=1) | 59k / **89k** / 144k | **53k** | 0.293 |
| R10 | – (n=0) | – (n=1) | 206k / **551k** / 673k (n=6) | – (n=1) | – | – | – |

R11–R16 (each under 3M) have fewer than 5 samples in every column; they count toward the pooled
figures. *Executed task*, *phase*, *quick task* and *requirement* are the units defined under
Method. The fit columns come from `calibrate`'s least-squares fit `executor = a + b·tasks` per
plan: *per-plan overhead* is each plan's executor tokens minus `b·tasks`, *per task* is
`(executor − a) ÷ tasks`; the pooled row fits all 434 plans at once (a = 172k, b = 31k).

¹ The fit's slope is ≤ 0, so `calibrate` leaves `per_task` null and the overhead is the plan's
whole executor cost.

**Read the fit with care.** r² is at most 0.29, and 98% of executed plans have 2 or 3 tasks, so
task count barely varies and the fit cannot tell plan cost from task cost: it puts most of a
plan's executor tokens (p50 234k) into the intercept. Even so, 60k sits at or below the p50 of
every project but one, and the 157k pooled figure is 2.6× it (0.8×–4.5× across the eight
projects with a fit).

**Cache reads (p50):** 3.63M per executed task, 120M per phase and 13.2M per quick task (the 0.6.1
script, re-run 2026-11-28; the 0.6.0 script, without R1's workstream phases, gave 3.66M, 124M and
12.8M).

### Ceremony shape (`audit` logic, 18 projects with planned phases)

317 phases, p50 5 plans per phase and 3 tasks per plan. 43% of plans have 1–2 tasks, 5% of phases
are lean-eligible (≤3 tasks), and 49% of phases have merge candidates under v0.5.9's wider rule
(see Method). Files per phase dir p25/p50/p75: 12 / 18 / 26. Plan sizes (n=2013 plans): 1 task
2%, 2 tasks 41%, 3 tasks 54%, 4 tasks 2%, 5 tasks 1%, 6+ tasks under 1%.

Corrected with the 0.6.1 script on 2026-11-28. The 0.6.0 script read only root and archived
milestone phase dirs, not workstream ones, and counted 279 phases and 1817 plans (44%, 5% and 51%
in the ratios above); the estimate below uses those counts.

### Illustrative estimate, refreshed (NOT measured)

Same arithmetic as above with the pooled refresh prices (`lib/pricing.cjs`).

| Cut | Arithmetic | p50 |
| --- | --- | --- |
| 15 lean-eligible phases → `reroute-quick` | 15 × (3.85M − 472k); p25/p75 28.1M / 76.6M | 50.7M |
| 218 surplus plans in merge groups (non-lean phases) → `plan-merge` at the 60k prior | 218 × 60k | 13.1M |
| the same at the pooled fit | 218 × 157k; p25/p75 22.5M / 48.4M | 34.2M |
| Lean lane as built (`lean-lane`, 5% of a phase) | 15 × 5% × 3.85M | 2.9M |

Against 279 phases × 3.85M = 1.07G: about **1.5–5.9%** at the 60k prior and **3.5–7.9%** at the
fitted overhead (lower bound: lean lane plus merges; upper: reroute plus merges). The prior
undervalues each `plan-merge` cut about 2.6× (0.8–4.5× by project); merges now outweigh the lean
lane, though part of that is the wider merge rule. The lean-lane price still holds: researcher
3.4% plus pattern mapper 0.9% over 82.5% GSD-attributed is 5.2%.

With the corrected shape (317 phases, 15 lean-eligible, 243 surplus plans in merge groups) at the
fitted 157k the range is about **3.4–7.3%** of a 1.22G baseline (lean lane 2.9M or reroute 50.6M,
plus 243 × 157k = 38.2M of merges).

Not refreshed: musk's own savings (*In use*); they need a new `/gsd-musk-retro` pass per project.

### Priors adopted in 0.6.1

`lib/pricing.cjs` now prices uncalibrated units with this refresh, rounded: per_phase 7M → **4M**
(pooled p50 3.85M, n=97), per_req 1M → **600k** (614k, n=92), per_task 110k → **95k** (95k,
n=434), per_plan_overhead 60k → **150k** (fit 157k; 7 of the 8 projects with a fit are above 60k,
but the fit is weak, r² 0.03), `criterion` share 0.08 → **0.06** (5 criteria per phase × the
executor's 31% of GSD tokens, 40% before) and `reroute-fast` per_phase − 20k → **− 45k** (the
`/gsd-fast` orchestrator averages 44k per run, n=13). per_quick_task stays 450k (472k measured,
within 5%), and the lean-lane share stays 5% (5.2%).

Savings estimated after 0.6.1 are not comparable with earlier ones: prior-priced cuts are repriced
whenever `stats` runs, so a milestone's gross falls (a dropped phase is worth 4M, not 7M), and the
`estimated` block of every snapshot row already in a ledger keeps the prices of its day. Ledger rows
are append-only and are not regenerated; compare a project's savings only across one price set.

## Method and caveats

- **Transcripts:** `~/.claude/projects/<slug>/<session>.jsonl` plus `<session>/subagents/agent-*.jsonl`
  for each project dir. This is Claude Code only, and only for the exact project path. Worktrees
  and clones under other paths are not included. One clone of a project was dropped because it
  duplicated another project's `.planning`. 12 projects have transcripts: 699M headline tokens
  from 2026-08-20 to 2026-09-29.
- **Dedup:** streamed chunks are deduplicated by `message.id`, first within each file and then
  across all files. The last chunk's usage wins.
- **Attribution** (`lib/transcripts.cjs`): subagents map to their `subagent_type`. Phase and plan
  come from the spawn description and prompt. Main-session tokens map to the `/gsd-*` command in
  effect. 80% of headline tokens are attributed to a phase or a quick task, and 82% to a GSD
  bucket. The 13% `general-purpose` bucket is mostly coordinator subagents that dispatch GSD commands.
  It is excluded from both the ceremony numerator and the denominator. Project F reaches only 3%
  attribution because its execution ran from a clone that has no transcripts.
- **Units:** *task* = executor tokens of one plan (retries summed) ÷ its task count, and it
  includes per-plan overhead. *Phase* = all attributed tokens of a phase that had at least one
  executor run. *Requirement* = phase ÷ requirement IDs on its ROADMAP line. *Quick task* =
  tokens attributed to one quick-task id. Plans archived or renamed out of `.planning` are
  excluded. Since 0.5.7 each `/gsd-quick-batch` item is a quick task too, carrying an even share
  of its batch's orchestration ([design.md](design.md)); the August–September numbers predate
  that, the refresh includes it.
- **n-threshold:** a quantile is shown only when n ≥ 5 (`MIN_SAMPLES`). Pooled quantiles are
  taken over the concatenated samples, not over project medians.
- **Plan overhead is not separable.** The least-squares fit `executor = a + b·tasks` has r² from
  0.01 to 0.59 (pooled 0.14), and two projects give a negative intercept. Task count explains
  little of executor cost, so per-plan overhead cannot be split from per-task cost in this data.
  The estimate therefore uses the 60k prior (0.6.1 raises the prior to 150k from the refresh). The refresh fits the same model per project (r² 0.001
  to 0.29) and reads its intercept as an overhead, with that warning attached.
- **Lean-eligible** = the phase's plans total ≤3 tasks. This uses the same rule as
  `audit.quick_eligible`, applied to every phase dir with plans. Merge candidates use `audit`'s
  rule (combined ≤3 tasks, same wave or linear chain); since v0.5.9 two plans of 1–2 tasks each
  are a candidate too, so the refresh's merge-candidate share is not comparable with the 10%
  above. Artifact count = all files under the phase dir, recursively.
- Anonymised: projects are labelled by letter, language and phase count (all phase dirs,
  including archived and unplanned ones).
