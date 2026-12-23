# musk: a subtraction pass for GSD

> "The most common error of a smart engineer is to optimize a thing that should not exist."
> — Elon Musk, Starbase tour with Everyday Astronaut (2021)

Most of GSD pushes toward *more*: every requirement covered, every gap filled, every phase fully
discussed, researched, planned in 3–5 plans, checked, verified. This capability adds the
missing question, **should this exist, and at what size?**, and asks it wherever GSD plans:

| Level | When | What gets cut |
|---|---|---|
| Milestone | first discuss or plan of a milestone (one-shot), or `/gsd-musk-roadmap` | whole phases (to backlog), merges, unowned requirements |
| Requirements | every `discuss:pre`; again at `plan:pre` for any phase with no recorded pass (proposed only: the requirement list is fixed by then) | requirements and success criteria with no owner; over-broad ones narrowed |
| Ceremony | every `discuss:pre` | small phases take the **lean lane**: short discuss, no researcher, one plan |
| Implementation & plans | every `plan:pre` (also `/gsd-quick` and each `/gsd-quick-batch` item, gsd-core ≥ 1.21.0) | tasks, flags, layers, shims, docs, tests nobody asked for; fewest plans (≤3 tasks → one plan) |
| Process | `/gsd-musk-retro` at milestone end | gates and steps that cost tokens and never caught anything |

Every cut goes into `.planning/musk/ledger.jsonl`, and every phase's pass leaves a `pass` row, cuts or not. A phase that reaches planning with no pass row (discuss skipped, or a hand-driven discuss that missed the hook) gets the pass at `plan:pre`. The ledger lives beside GSD's own planning docs: a command run in a linked git worktree (an isolated subagent) writes the worktree's ledger and commits it on the worktree's branch, so the rows merge with the plans they belong to. Planning reads follow the active workstream; a command for a phase (the hooks run without `--ws`) reads the workstream that owns that phase. Parallel workstreams share one ledger, and each row records its workstream and milestone. `gsd_run musk stats` prices the cuts from
**your own measured token usage** (Claude Code transcripts of this project) and subtracts the
pass's own cost. Transcripts of Claude Code worktrees under the project count too, and so does
the project's share of sessions started in a parent folder (a workspace-root coordinator).

## Why musk is a must-have

**1. GSD has no brake.** Each part of GSD is built to add, not to remove:
- gap-analysis wants every requirement covered
- nyquist fills test gaps
- the api-coverage checkpoint defaults to full coverage
- researchers surface "table stakes" features
- planners add defensive code, flags and layers
- plan sizing only ever *splits*

Each of these is reasonable alone. Together they ratchet one way. Nothing in the loop asks whether
something should exist. Musk is that question, asked where it's cheapest: before discussing,
before planning, before executing.

**2. Deletion is the cheapest optimisation there is.** A requirement cut before discuss costs
nothing, while the same requirement built costs its share of a whole phase: discuss, research,
plans, checks, execution, verification, review and UAT. Measured on 2026-11-27 across 16 real GSD
projects (641M tokens, [docs/stats.md](docs/stats.md#refresh-2026-11-27-spend-over-the-transcripts-present-then)), the medians are:

| Unit | Median cost |
|---|---|
| Executed task | 95k tokens |
| Requirement | 614k |
| Phase | 3.85M |

The pass costs about **1,000 tokens** of injected text per phase. So one deleted task pays for about
a hundred phases of it, and one deferred requirement pays for about six hundred.

**3. Ceremony is a fixed cost that doesn't scale down.** In the same data:
- Executors, the agents that write the code, spend only **31%** of GSD's tokens. The other 69% is
  orchestration, planning, research, checking and verification. That is an upper bound, and not
  all of it is waste.
- **43% of plans carry only 1–2 tasks**, yet each one still pays for its own executor spawn,
  SUMMARY, state updates and commit.
- A median phase directory holds **18 artifacts**. Musk's
**lean lane** gives small phases the flow they deserve: no questioning, no researcher or pattern mapper, one plan.
The planner rules stop 1-task plans from being written at all. Honest sizing: only about 5% of
real phases are small enough for the lean lane. As built, it saves about 5% of a small phase's
tokens, roughly 0.2% of all phase tokens; with the merged plans, ceremony savings come to an
estimated 3.4%. Rerouting small phases to `/gsd-quick` outright would raise that to about 7%, but
needs core seam #3 (see
[docs/stats.md](docs/stats.md) for the arithmetic). The bigger lever is point 2, cutting
scope before it's built. That can't be estimated from history; the ledger will measure it.

**4. It follows Musk's order, which is the part people get wrong.** They optimise first, then
automate, and only later notice the thing shouldn't exist. Musk runs the steps in order:
1. Make every requirement name an **owner**.
2. **Delete** the unowned.
3. **Simplify** only what survived.
4. Then **accelerate** and **automate**, applied at the retro to GSD's own process: which
   gates cost tokens and never caught anything.

**5. It is safe to leave on.**
- Its ledger writes are locked and append-only, and its commits name only its own files.
- Scope cuts are reversible: items move to v2 or the backlog, never into the void.
- Every cut is logged with its original text, and reinstating one is a single command.
- Security mitigations, locked decisions, your explicit asks and guarding tests are never cut.
- Implementation cuts never remove a sourced requirement.
- Unattended cuts are marked `inferred` and come up for review at the retro.

**Five weeks, measured.** On 12 projects (752M tokens), musk's estimated net saving was
**3.8% of spend for the median project** and 5.9% in aggregate, at a cost of about 0.3% of spend.
Of 217 cuts reviewed at retros, 15.7% were restored. Details: [docs/stats.md](docs/stats.md#in-use-weeks-15-2026-09-29-to-2026-11-03).

**6. It measures itself honestly.** Every cut is priced from **your own** token usage, parsed
from this project's Claude Code transcripts. Prices are p25–p75 ranges, labelled `harness`
(measured) or `prior` (default), and the pass's own cost is subtracted. The **add-back ratio** is
the self-correcting signal: 0% means it's too timid, above 30% too aggressive. Musk expects you
to add back about 10%. If you never do, it didn't cut enough.

**7. Zero workflow change.** You keep using plain GSD. Musk is on in every project once
installed, and it tells you when a manual step is due. Nothing else asks for your attention.

## Install

```bash
node ~/.claude/gsd-core/bin/gsd-tools.cjs capability install \
  https://github.com/bitcreed/gsd-musk-simplification.git#v0.6.2 --scope global
node ~/.claude/gsd-core/bin/gsd-tools.cjs capability set musk --on --runtime claude   # stage the skills now
```

That's it: it is on in every GSD project, existing ones included. Opt a project out with
`gsd_run config-set musk.enabled false`.

The skills appear as `/gsd-musk-roadmap` and `/gsd-musk-retro`. GSD prefixes third-party skill stems with `gsd-`.

## Update

Run the same two commands with the new tag. The second one matters: `capability install` updates
the code, but the skills in `~/.claude/skills/gsd-musk-*` keep the old text until they are restaged.

```bash
node ~/.claude/gsd-core/bin/gsd-tools.cjs capability install \
  https://github.com/bitcreed/gsd-musk-simplification.git#vX.Y.Z --scope global --yes
node ~/.claude/gsd-core/bin/gsd-tools.cjs capability set musk --on --runtime claude   # restage the skills
```

Reinstalling gsd-core doesn't help: at the same version its installer copies nothing. gsd-core
doesn't record the restaged skills' hashes ([core seam #11](docs/core-seams.md)), so its next
update reports the `gsd-musk-*` skills as local edits and backs them up to `gsd-local-patches/`.
Don't reapply those: the update restages the installed musk's skills itself.

The capability ships a command module (`gsd_run musk …`), so the installer asks for consent.
The module reads `.planning/` and this project's transcripts under `~/.claude/projects/<slug>/`
(plus `<slug>--claude-worktrees-*` for Claude Code worktrees, and the dirs of parent folders below
`$HOME`, from which it takes only what ran in or names the project).
It sends nothing anywhere. Its ledger and `calibration.json` (token totals per phase and agent type)
are committed with `.planning/`, so they are published wherever you push that.

## Configure

| Key | Default | |
|---|---|---|
| `musk.enabled` | `true` | installing is the opt-in; set `false` per project to opt out |
| `musk.scope_cuts` | `defer` | `defer`: apply reversibly without asking (the item moves to v2/backlog, gets a `[deferred]` decision, and is marked inferred). `propose`: log only. `ask`: ask per batch. |
| `musk.lean_lane` | `true` | small phases skip gray-area questioning and research, and get one plan |
| `musk.milestone_pass` | `true` | run the milestone pass automatically at the first discuss or plan of a milestone, while unstarted phases remain |

The pass never cuts:
- threat or security mitigations
- locked decisions
- anything you asked for in this milestone
- tests that guard behaviour that remains
- corrections to existing docs or claims that are now wrong
- contract and registry entries for new entry points
- api-coverage rows (it writes an `OPT-OUT` instead)

## Using it day to day

You keep using plain GSD commands. What changes:

- Discuss runs cut work before gathering context. Cuts show up as `D-NN [deferred]` decisions in
  CONTEXT.md, and as requirements moved to v2/Future in REQUIREMENTS.md.
- Small phases skip the gray-area questions and the researcher. Their RESEARCH.md says
  "Research not needed".
- Phases get fewer, fuller plans.
- After each verify, one line reports the running net savings and how many cuts are still
  unreviewed.

You don't need to remember the manual steps. The line printed after each verify names one only
when it is due, and asks the agent to list it in its next steps:

| Suggested step | When |
|---|---|
| `/gsd-musk-retro` | the milestone's last phase is verified and no retro exists yet. It reviews the `inferred` cuts that `defer` mode applied without asking, and reports savings and process findings. |
| `/gsd-musk-roadmap` | the milestone pass never ran (discuss was skipped, or musk was installed mid-milestone) and unstarted phases remain |

At the start of a milestone, the milestone pass runs by itself.

## Numbers

`gsd_run` is gsd-core's launcher for `gsd-tools.cjs`. If it isn't on your PATH, use `node ~/.claude/gsd-core/bin/gsd-tools.cjs` in its place. A bare `gsd-tools` can resolve to a different package's CLI.

```bash
gsd_run musk calibrate          # measure this project's token costs from transcripts
gsd_run musk stats [--phase N] [--milestone vX.Y]  # cuts, add-back ratio, gross / pass cost / net (p25–p75)
gsd_run musk list [--milestone vX.Y] [--workstream W]  # the ledger
gsd_run musk reinstate M-0007 --reason "needed for export"
gsd_run musk confirm M-0003 M-0004 --reason "reviewed at retro"   # keep cuts applied without your approval
gsd_run musk attribute M-0005 --milestone v1.2   # place an older cut whose phase number two milestones share
gsd_run musk help               # every subcommand with its arguments
```

`--milestone` also reaches an archived milestone, workstream ones included
(`.planning/milestones/ws-<name>-<date>/`): `milestone-check`, `stats` and `audit --phase N` take it.
gsd-tools consumes `--ws` itself, so through `gsd_run` name a workstream with `--workstream`.

Each price carries a `basis`:
- `harness`: measured in this project, with at least 5 samples.
- `prior`: a rough default used until enough history exists.

Deleted work is counterfactual: it never ran, so a "saving" is always an estimate. The stats show
ranges rather than a single number.

**Add-back ratio** (reinstated ÷ applied) is the self-tuning signal:
- about 10%: healthy
- 0%: too timid
- above 30%: too aggressive

## Design

See [docs/design.md](docs/design.md) for the hook map, why each hook sits where it does (verified against gsd-core since 1.15),
the ledger schema and the pricing model. [docs/core-seams.md](docs/core-seams.md) lists the gsd-core
changes that would let this go further.
