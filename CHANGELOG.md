# Changelog

## 0.7.1 (2026-12-31)

- **A large `--qty` no longer inflates the savings.** One row of `test`, `doc`, `file` or `flag` cuts is
  priced as at most 5 tasks; `stats` totals of ledgers with larger rows drop. The rows stay as logged, and
  the planner is told that `qty` counts pieces of work, not generated files.

## 0.7.0 (2026-12-24)

- **Measured costs are not lost.** `record` and `calibrate` no longer replace a measured
  `calibration.json` when they find no transcripts, or other and fewer ones (another Claude profile or
  machine): they keep it, add the phases measured higher here, and say so. Without transcripts, phases
  and prices come from the ledger's snapshots. A snapshot also stands in when only part of a phase's
  transcripts is left, and the fullest one is used, not the latest. Snapshots written by earlier
  versions may include tokens the `/gsd-fast` fix below removes, so they do so only when
  transcripts are known to be gone. Phase totals, and the prices built on them, can rise.
- **`calibration.json` holds no local path.** `transcript_dir` is gone: nothing read it, and the file
  is committed with `.planning/`. Rerun `musk calibrate` in projects you publish; the old value stays
  in their git history.
- **Two cuts under one id both count.** Branches or clones that each logged `M-0008` kept both rows,
  but only the first was read. The other is now listed as `M-0008~3fa9`. Totals of affected ledgers
  rise. New `reinstate`, `confirm` and `attribute` rows say which of the two they mean; older ones
  count for the first.
- **`stats` and `record --phase N` count one scope.** They summed the cuts of every workstream with a
  phase N. Snapshot rows already written keep their numbers.
- **Restarted phase numbers** (`/gsd-new-milestone --reset-phase-numbers`): the archived phase of the
  same number no longer counts as the current one (titles are compared in any script), so the milestone pass and the per-phase pass
  run, and new rows carry the new version.
- **Ticked phases.** The line after each verify no longer suggests the milestone pass for phases
  ticked in ROADMAP.md, and they do not hold back the retro. A plan or to-do bullet that mentions a
  phase does not tick or untick it. `milestone-check` drops `run` and `first_of_milestone`; use `pass_due`.
- **Mistyped arguments fail.** Unknown flags, flags without a value, unknown workstreams and a bad
  `--since` are errors instead of a wrong row in the ledger. `musk help` and `<sub> --help` print the
  arguments. The `commit` and `record` step hooks stay lenient.
- `record` without a phase number appends no empty snapshot and says why.
- `--workstream root` names the root scope.
- A failed commit is printed with its cause.
- Only commands that take a phase get one from their arguments (`/gsd-fast fix 2 typos` was phase 2).
- Trailing YAML comments in plan frontmatter are ignored.
- A project in a subfolder of a repo that has its own `.planning/` reads its own transcripts.
- `scripts/real-world-stats.cjs` works on projects without transcripts.
- The retro reports the milestone's numbers, not the project's, and still reviews every unreviewed cut. In `ask` mode, cuts you approved are
  no longer logged as inferred.
- README figures come from the 2026-11-27 refresh.

## 0.6.2 (2026-12-01)

- **Sessions started in a parent folder count.** A coordinator started in a workspace root (`/ws`)
  that works on the project (`/ws/app`) through subagents is filed under `/ws`'s transcript dir,
  so `calibrate`, `stats` and `scripts/real-world-stats.cjs` found none of it. They now also read
  the dirs of the project's ancestors, up to but not including `$HOME`, after the project's own
  and worktree dirs. From such a session they take only the project's share: main-file messages
  whose own line's `cwd` is in the project, and subagents with a line whose `cwd` is in the
  project, a spawn prompt or description naming the project's absolute path (a whole path:
  `/ws/app` never matches `/ws/app2`), or a kept subagent as their spawner. The coordinator's
  other work and unrelated subagents are skipped, and a session already read from the project's
  own dirs is not counted again. `calibration.json` reports `ancestor_transcript_sessions`. The
  project's own and worktree dirs are read as before.

## 0.6.1 (2026-11-28)

- **Priors recalibrated from the 2026-11-27 refresh** ([docs/stats.md](docs/stats.md)). Uncalibrated
  prices are now per_phase 4M (was 7M), per_req 600k (1M), per_task 95k (110k) and
  per_plan_overhead 150k (60k; a weak fit, see [docs/design.md](docs/design.md)). A cut criterion
  is 6% of a phase (8%): executors now take 31% of GSD tokens, not 40%. `reroute-fast` is
  per_phase − 45k (was − 20k), what a `/gsd-fast` orchestrator costs. per_quick_task stays 450k.
  **Savings estimated from 0.6.1 on are not comparable with earlier ones:** `stats` reprices
  prior-priced cuts on every run, while snapshot rows already in a ledger keep the estimate of
  their day. The ledger is not regenerated, and older rows read as before.
- **`scripts/real-world-stats.cjs` attributes workstream phases.** It used root-only phase lists,
  plan indexes and phase dirs, so on a project working in workstreams it found 1 executed phase
  where `calibrate` found 31, and its ceremony shape missed every workstream phase dir. It now
  takes its samples from `calibrate`'s own attribution (`samples()` in `lib/calibrate.cjs`) and
  reads every scope; `calibrate`'s output is unchanged. The unit-price table gains `calibrate`'s
  fit columns (per-plan overhead, per task), and `--samples` prints each project's raw per-unit
  samples for pooling across runs.

## 0.6.0 (2026-11-25)

- **Parallel workstreams.** musk treats the root `.planning/`, each live workstream and each
  archived one (`.planning/milestones/ws-<name>-<date>/`) as scopes of one project:
  - Archived workstream milestones are visible: calibrate attributes their tokens, `audit` finds
    their plans, `stats` maps their phases.
  - Hooks act on the scope that owns the phase. gsd-core runs `musk record` and the other step
    hooks without `--ws`, so `GSD_WORKSTREAM` could come from a stale pointer and a snapshot
    measured nothing, or a workstream milestone never got its milestone pass or retro reminder.
    `discuss:pre` now runs `milestone-check --phase <N>`.
  - `--milestone <version>` on `milestone-check`, `stats`, `list` and `audit` reaches a past
    milestone; the retro uses it. `list` and `stats` also filter by `--workstream`.
  - One calibration covers every scope. Workstream phases are keyed `<ws>:<N>` in `by_phase` (root
    phases keep the bare number), plans likewise, and `by_milestone` sums each milestone.
  - Transcripts name their workstream through `--ws` in command and `Skill` args, workstream paths
    in spawn prompts, and `gsd_run … --ws` calls. An agent naming a phase the project does not have
    is dropped; it used to take its parent's phase, which charged a whole other workstream's
    planners to a phase its driver's prompt mentioned.
- **Ledger rows carry `ws` and `milestone`.** Older rows are placed by phase when one milestone
  holds it; the rest show as `ambiguous`. New `musk attribute <id>... --milestone <version>`
  settles them (an append-only `attribute` row).
- **Quick-task cuts know their task.** The planner logs `--phase quick:<id>`; a cut is placed in
  the scope and milestone whose `quick/<id>-*` dir holds it (older rows: the `<id>: ` prefix of
  `ref`).
- **Measured costs outlive transcripts.** A phase whose transcripts Claude Code pruned keeps the
  cost its latest snapshot measured (`basis: "snapshot"`).

## 0.5.11 (2026-11-24)

- **Honors `CLAUDE_CONFIG_DIR`.** With Claude Code's config moved out of `~/.claude`, `stats`,
  `calibrate` and the retro found no transcripts, and `musk commit` outside gsd-tools looked
  for gsd-tools in the wrong place. Both now read `$CLAUDE_CONFIG_DIR` first, then `~/.claude`.

## 0.5.10 (2026-11-19)

- **Checked against gsd-core 1.22.0.** No code change; all tests pass on it. Core seam #6
  (`execute:pre` call site) landed upstream (#5848); musk still registers nothing there, so the
  seam table marks it landed and unused. 1.22.0's fixes to pinned-tag capability installs (#5408)
  and loop-hook skill identifiers (#5397) do not touch musk, which installs from a bare tag and
  declares no skill steps.

## 0.5.9 (2026-11-18)

- **Prompts call `gsd_run`, not bare `gsd-tools`.** On installs where `gsd-tools` on PATH is
  another package's CLI, every musk `log`, `pass` and `phase-check` call failed (unknown option
  `--phase`), so phases got no requirement pass. A test keeps bare `gsd-tools` out of prompt text.
- **`musk audit` flags two small plans as a merge candidate.** The planner rule merges plans of
  1–2 tasks, but audit only proposed groups of 3 tasks or fewer, so a 2 + 2 chain went unreported
  at retro.
- **Docs: updating musk without reinstalling gsd-core** (README "Update", core seam #11).

## 0.5.8 (2026-11-18)

- **A retro no longer leaves musk state uncommitted in another checkout** (#1). Each checkout
  keeps its own `.planning/musk/` since 0.5.6, so a `/gsd-musk-retro` that ran `calibrate` in the
  main checkout and the rest in a worktree left `calibration.json` dirty in the main checkout,
  while `musk commit` in the worktree printed `committed`; its figures also came from the other
  checkout's ledger. Three changes:
  - The retro skill runs every command from the checkout it is in (musk reads the project's
    transcripts from any checkout) and commits everything under `.planning/musk/`.
  - `musk calibrate` commits `.planning/musk/` like the other writers (JSON `commit: {ok,
    reason}`; `--out` commits nothing).
  - `musk commit`, `record` and `calibrate`, run from a linked worktree, name musk files left
    uncommitted in the main checkout (`foreign_dirty: {checkout, files}`) instead of hiding them
    behind their own verdict. musk never commits in the other checkout.
- **A leftover ledger lock is no longer committed.** `musk commit`, `musk record` and worktree
  ledger writes commit all of `.planning/musk/`, which swept in `.ledger.lock` when a writer had
  crashed or was mid-write. Every checkout of that branch then started with a held lock, and the
  commit carried the writer's hostname and pid. musk now writes `.planning/musk/.gitignore`
  (`.ledger.lock*`) next to `.gitattributes`. A lock committed before this fix is still tracked:
  `git rm --cached .planning/musk/.ledger.lock`.

## 0.5.7 (2026-11-13)

- **`/gsd-quick-batch` items are quick-task samples.** Stats attributed a quick task only inside a
  `/gsd-quick` segment, so a batch's orchestrator and the agents it spawned fell outside
  `per_quick_task`. A batch segment now owns its agents like `/gsd-quick` does, each agent counted
  with the item whose quick id it names (and its children with it); the batch's shared tokens (the
  orchestrator's turns, agents naming no item) are split evenly over the run's items. The planner's
  batch catalog no longer makes every planner look like the first item.
- A quick command's arguments no longer set a phase: `/gsd-quick-batch --jobs 3 …` or
  `/gsd-quick fix 2 typos` charged the orchestrator to phase 3 or 2 when that phase existed.
- **Docs: when `musk commit` runs.** gsd-core dispatches `execute:post` after phase execution and
  after `/gsd-quick --full` only; plain `/gsd-quick` and `/gsd-quick-batch` never do. Ledger rows
  their planners log in the main checkout stay uncommitted until the next `execute:post` (usually
  the next phase execution) or `musk record` sweeps them; rows logged in a linked worktree are
  committed at once. The docs said it ran after every `/gsd-quick`. This is an upstream gap,
  listed as core seam #10.
- **Docs: `/gsd-quick-batch` planners get musk's `plan:pre` rules.** Since gsd-core 1.21.0 each
  batch item's planner receives `into: planner` contributions; README and design.md said it did
  not, and core seam #8 is marked landed.

## 0.5.6 (2026-11-12)

- **Worktree ledger rows are committed with the plans they belong to.** A musk command run in a
  linked git worktree (an isolated planner or executor) used to append to the main checkout's
  `.planning/musk/ledger.jsonl`, where nothing committed the rows. It now writes the worktree's
  own ledger and commits each write on the worktree's branch, so the rows merge with that branch.
  A worktree without `.planning/` still falls back to the main checkout, as gsd-tools does.
- Cut ids made in a worktree carry a random suffix (`M-0007-3fa9c1`) so parallel worktrees never
  hand out the same id. Main-checkout ids stay `M-0007`; existing ids read unchanged.
- `.planning/musk/.gitattributes` declares `ledger.jsonl merge=union`, so branches that each
  appended rows merge without a conflict. It is written with the next ledger row.
- **Upgrading:** a project whose main checkout already holds uncommitted ledger rows written from
  worktrees should commit them once: `gsd-tools musk commit` in the main checkout.
