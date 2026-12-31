# musk — design and interface contract

A third-party GSD capability that adds a **subtraction pass** to GSD's planning loop, based on
Musk's five-step algorithm: (1) make requirements less dumb, (2) delete, (3) simplify,
(4) accelerate, (5) automate — in that order. It also steers GSD toward the **least ceremony**
that gets a phase done.

Every GSD mechanism pushes toward *more*: gap-analysis wants every REQ covered, nyquist fills
test gaps, planners add defensive code, flags, abstractions. Nothing asks "should this exist?"
This capability asks that question at every planning level where GSD exposes a hook, and it
records the answer so the savings can be measured.

## Where it acts (verified against gsd-core since 1.15)

| Level | Point / surface | Kind | What happens |
|---|---|---|---|
| Milestone | `discuss:pre` and the `plan:pre` safety net (gated by `musk.milestone_pass`; run when `milestone-check` reports `pass_due`) + manual `/gsd-musk-roadmap` | contribution → orchestrator, skill | Challenge every remaining phase and REQ of the milestone: delete, defer, merge. |
| Requirements | `discuss:pre` | contribution → orchestrator | Owner check: every REQ in the phase traces to a source (user, PROJECT.md, ADR). Ownerless → scope cut, recorded in CONTEXT.md as a `[deferred]` decision when CONTEXT.md is written. Ends with `musk pass --phase N` (a `pass` row, cuts or not). |
| Safety net | `plan:pre` | contribution → planner (first line of the planner rules; `plan:pre` has no orchestrator role) | `musk phase-check --phase N`: one line when the phase has a pass record; otherwise it prints a plan-time pass for the planner to run before it plans. Every scope cut there is only proposed (`--status proposed`), stays in scope and is planned, and is written nowhere but the ledger and the planner's return: the host read the phase's requirement IDs before the planner started and gives that list to the plan checker and the coverage gate (core seam 9), and the planner leaves CONTEXT.md's Deferred Ideas out of its plans. When the milestone pass is due, it first tells the planner to run `gsd-musk-roadmap auto`. Catches phases planned without discuss, or whose discuss never rendered hooks. |
| Phase ceremony | `discuss:pre` (gated by `musk.lean_lane`) | contribution → orchestrator | Small phase → lean lane: no gray-area questioning, one plan. It writes a "research not needed" RESEARCH.md, a PATTERNS.md from its scout and a draft VALIDATION.md, so plan-phase skips the researcher (§5) and the pattern mapper (§7.8) and its Nyquist gate (§7.5) finds the file it requires. |
| Implementation + plan count | `plan:pre` | contribution → planner | Add nothing without a source. Fewest plans (≤3 tasks → one). Log omissions. (Also reaches the planners of `/gsd-quick` and, since gsd-core 1.21.0, of each `/gsd-quick-batch` item.) |
| Commit | `execute:post` (phase execution and `/gsd-quick --full`) | step → command `musk commit` | Commit `.planning/musk/` through `gsd-tools query commit`, which applies `commit_docs`, so musk's files land in history when GSD commits its own. Upstream gap ([core-seams.md](core-seams.md) #10): plain `/gsd-quick` dispatches `execute:post` only with `--full`, and `/gsd-quick-batch` never does, so rows their planners log in the main checkout stay uncommitted until the next `execute:post` (usually the next phase execution) or `musk record` sweeps them. Rows logged in a linked worktree are committed at once (see Location). |
| Measurement | `verify:post` | step → command `musk record` | Snapshot the phase's measured cost, commit it, print one line (net, unreviewed inferred cuts, a due manual step). |
| Process (steps 4–5) | manual `/gsd-musk-retro` | skill | Add-back ratio, net savings, which gates/steps cost tokens and never caught anything → config suggestions. |

### Why not the places the original notes proposed

- `plan:post` → `checker` contribution: **dead letter.** `plan:post` fires after the
  checker/revision loop (plan-phase §13e), and no host injects `into: checker` anywhere.
- Deleting inside the planner: `gsd-planner.md` authority limits ("it gets planned. Period.")
  and plan-checker Dimension 7b (`simplified`/`minimal`/`stub`/`skip for now` = BLOCKER) fight
  it. So scope cuts are settled **before** planning as recorded decisions; the planner only
  gets *implementation* guidance that never reduces a sourced requirement.
- `verify:post` contribution: `verify:post` dispatches `step` only.
- A `D-NN: removed REQ-12` decision does **not** satisfy gap-analysis/verifier. A scope cut must
  move the REQ out of the phase (ROADMAP `Requirements:` line + REQUIREMENTS.md v2/Out of Scope).
- Third-party `agents[]` are never staged, so all LLM work runs through skills or host roles.

### Left out on purpose

No `discuss:post` fragment (the discuss:pre text already governs the CONTEXT.md
write), the `plan:post` `musk-audit` skill step (a skill load plus tool calls every phase to fix
what the planner rule prevents; `/gsd-musk-retro` reports tiny plans via `musk audit` instead),
and no `advise` ceremony mode. The milestone and lean-lane text are separate contributions
gated by config, so a disabled branch costs nothing, and the `verify:post` step prints one line
instead of the stats JSON. musk applied to itself cut its injected text from 6.1k to 3.6k chars
per phase.

## Rules the prompt surfaces encode

1. **Two classes of cut.** *Scope* (drop/defer a REQ, phase, or success criterion) follows
   `musk.scope_cuts`: `defer` (default: apply reversibly, mark inferred, never delete text),
   `propose` (write proposals, change nothing), `ask` (ask the user). *Implementation*
   (fewer tasks/files/layers/deps/flags/abstractions not demanded by any source) is always
   applied — it never removes a sourced requirement.
2. **Recorded, never silent.** Every cut → one ledger row via `gsd_run musk log`.
3. **Never cut:** threat-model / security mitigations, locked decisions (`D-NN` in CONTEXT.md
   the user made), tests that guard behaviour that remains, corrections to docs that have become
   wrong, contract or registry entries for new entry points, api-coverage rows (emit `OPT-OUT`
   with reason instead), anything the user explicitly asked for in this milestone.
4. **Order:** delete before simplify. Never optimise what should have been deleted.
5. **Add-back:** a reinstated cut is logged with `musk reinstate`. ~10% add-back is healthy;
   0% means the pass is too timid, >30% too aggressive.
6. **Budget:** the pass must cost less than it removes. Fragments stay short; `musk stats`
   reports net = gross − pass cost.

## Config keys

Declared with types in `capability.json`; what each does is in the README's *Configure* table.

## Data files (in the project)

**Location.** musk state (ledger, calibration, `MILESTONE-*`/`RETRO-*` markers) lives where GSD writes its own planning docs: the `.planning/musk/` of the checkout the command runs in. A linked git worktree (an isolated agent) with a checked-out `.planning/` writes its own ledger, and each ledger write there (`log`, `pass`, `confirm`, `reinstate`) is committed on the worktree's branch at once, since whoever merges and reaps the worktree never sweeps up uncommitted files; the rows reach the base branch with the plans they justify. Like gsd-tools, a worktree without `.planning/` falls back to the main checkout (the parent of `git rev-parse --git-common-dir`). Transcripts are always read for the main checkout; a project in a subfolder of its repo with its own `.planning/` is that subfolder there, not the repo root. Before 0.5.6 a worktree wrote the main checkout's ledger, where the rows stayed uncommitted. Since each checkout holds its own state, commands of one run spread over two checkouts (a retro that ran `calibrate` in the main checkout and `confirm` in a worktree) read and commit different files. So `commit`, `record` and `calibrate` run from a linked worktree with its own `.planning/` also list musk files left uncommitted in the main checkout: JSON `foreign_dirty: {checkout, files}`, a text line (`record`: appended to its one line). Lock files are left out. It is advisory: musk never commits in another checkout. Planning reads (ROADMAP, STATE, phases, config) follow the checkout the command runs in and `GSD_WORKSTREAM` (`.planning/workstreams/<ws>/`, its config.json over the root one). A workstream ROADMAP.md that names one milestone and has no 🚧 marker owns all its phases.

**Scopes** (`lib/scopes.cjs`). A project's planning scopes are the root `.planning/`, each live workstream and each archived one (`.planning/milestones/ws-<ws>-<YYYY-MM-DD>/`, phases under its `milestones/<v>-phases/`). All share the root `.planning/musk/`. gsd-core runs step hooks without `--ws`, and gsd-tools sets `GSD_WORKSTREAM` from `--ws` or a session pointer that may be stale. So a command given a phase (`record`, `phase-check`, `pass`, `log`, `audit`, `milestone-check --phase`) reads the scope that owns it: `GSD_WORKSTREAM`'s when that scope has the phase's dir under `phases/` or lists it in its ROADMAP.md (`### Phase N:` or a `Phase N:` bullet), else the one live scope that does, else `GSD_WORKSTREAM` or the root. A phase only an archive holds resolves to that archive. `.planning/.gsd-ws-arg` is `/gsd-new-milestone`'s scratch file and is never read. A milestone's phases: archived ones from `milestones/<v>-phases/` dirs, else from `<v>-ROADMAP.md`, less phases an earlier milestone of the scope holds (archived roadmaps are often cumulative); a live scope adds its current milestone. After `/gsd-new-milestone --reset-phase-numbers` two milestones hold the same number: a live phase whose ROADMAP title (or dir slug) differs from the archived one's stays in the current milestone, and an archived dir stands in for a current phase only when it is in that version's archive, the live roadmap ticks the phase, or the names (the dir's slug, the archive's roadmap title) match. A root 🚧 line naming a live workstream's version is that workstream's milestone, not the root's.

**Ids.** The main checkout's lock serialises the writers of one branch, so its cut ids are `M-0007`. A worktree sees only its own branch's ledger, so its ids get a random suffix (`M-0007-3fa9c1`) and stay unique across parallel worktrees. `.planning/musk/.gitattributes` (written with the first row) declares `ledger.jsonl merge=union`, so branches that each appended rows merge without a conflict. Two branches or clones of a main checkout can still log different cuts under one id. When read, the first keeps the id; the other (its `ts` or `ref` differs) is listed as `M-0007~<4 hex of its ts and ref>` with `duplicate_of`, an id `confirm`, `reinstate` and `attribute` accept. Follow-up rows carry the same 4 hex as `cut`, so one logged before the merge stays with its own cut; an older row without it belongs to the first cut, the only one the versions that wrote it could see. An exact copy of a row stays one cut.

- `.planning/musk/ledger.jsonl` — one JSON object per line, append-only. Rows:
  ```json
  {"id":"M-0007","ts":"2026-09-29T14:00:00Z","type":"cut","class":"scope|impl|ceremony",
   "unit":"<unit>","ref":"REQ-12","reason":"no owner; inferred by researcher",
   "phase":"3","point":"discuss:pre","status":"applied|proposed|rejected","qty":1,"inferred":true}
  {"id":"M-0007","cut":"3fa9","ts":"...","type":"reinstate","reason":"needed for export"}
  {"id":"M-0007","cut":"3fa9","ts":"...","type":"attribute","milestone":"v1.2","ws":"<ws>|null"}
  {"ts":"...","type":"pass","phase":"3","point":"discuss:pre|plan:pre"}
  {"ts":"...","type":"snapshot","phase":"3", ...measured + estimated numbers...}
  ```
  `cut`, `pass` and `snapshot` rows carry `ws` (outside the root) and `milestone`
  (the resolved scope's, when known). A quick-task cut has `phase: "quick"` and `quick: <id>`.
  Older rows are placed when read: a recorded or `attribute`d milestone first; a quick cut by its
  `quick/<id>-*` dir (the id from `quick`, else the `<id>: ` prefix of `ref`) in any scope, live
  (that scope's current milestone) or archived (the archive's); otherwise the one milestone that
  holds the phase number. Several such milestones make the row `ambiguous` until an `attribute`
  row settles it.
  `unit` vocabulary:
  - scope: `milestone-phase`, `req`, `criterion`, `feature`
  - impl: `task`, `file`, `dep`, `flag`, `abstraction`, `layer`, `test`, `doc`
  - ceremony: `lean-lane`, `reroute-quick`, `reroute-fast`, `plan-merge`, `phase-merge`, `step-skip`
  `qty` (default 1) lets one row stand for several identical units (e.g. 3 tasks).
- `.planning/musk/.ledger.lock` — held while a writer reads, allocates an id and appends. It names
  its owner (pid, host, token, time). It is reclaimed only when the owner's pid is gone on this
  host, or after 10 minutes for another host or an unreadable owner; never for age alone, since a
  paused writer still holds it. Release checks the token. `.planning/musk/.gitignore` (written with the first write)
  keeps it out of the commits that sweep `.planning/musk/`.
- `.planning/musk/calibration.json` — written by `musk calibrate` (see below).
- `.planning/musk/MILESTONE-<slug>.md` — one-shot marker + report of the milestone pass.

## Command family: `gsd-tools musk <sub>`

Router: `musk-router.cjs`, export `routeMuskCommand({ args, cwd, raw, error, deps })`, where
`args[0] === 'musk'`, `args[1]` is the subcommand. Pure CommonJS, Node ≥ 20, zero dependencies.
All output is plain text unless `--json` (or `raw`) is given, then a single JSON document.

| Sub | Args | Effect |
|---|---|---|
| `log` | `--class --unit --ref --reason [--phase N\|quick:<id>] [--milestone] [--point] [--status applied] [--qty 1] [--inferred]` | Append a cut row with its `ws` and `milestone`; print its id. Validates class/unit vocabulary. |
| `reinstate` | `<id> --reason` | Append a reinstate row. |
| `confirm` | `<id>... [--reason]` | Append a confirm row per id: a cut applied without approval (`inferred`) is reviewed and kept. `list` shows `confirmed` and `unreviewed`; the ledger is never rewritten. |
| `attribute` | `<id>... --milestone vX.Y [--workstream W]` | Append an `attribute` row per id: the cut belongs to that milestone (and its workstream). All ids are checked first. |
| `list` | `[--phase N\|quick[:<id>]] [--class C] [--milestone vX.Y] [--workstream W] [--json]` | Current state of cuts (reinstated ones marked), each placed with `ws`, `milestone` or `ambiguous`. |
| `pass` | `--phase N [--point discuss:pre]` | Append a `pass` row: the per-phase pass ran for N. |
| `phase-check` | `--phase N [--json]` | `recorded` when the ledger has a pass row for N (or, for older ledgers, a discuss:pre cut or lean-lane row), or N's CONTEXT.md mentions musk. A row of an earlier milestone's phase N does not count. Otherwise prints the plan-time pass (scope cuts proposed only) and the `pass` command to finish with. Non-numeric phase or `musk.enabled: false` → no-op. |
| `milestone-check` | `[--phase N] [--milestone vX.Y] [--json]` | `{milestone, phases, phases_started, marker, marker_exists, notes, pass_due, config}` — `config` holds the `musk.*` settings in effect (project over defaults), so skills never look them up separately. `pass_due` is true when the marker does not exist, the pass is enabled and a phase is left to trim: one with no CONTEXT.md or PLAN.md that ROADMAP.md does not tick `[x]`. `notes` say how the milestone was recognized. `--phase`: the milestone of the scope that owns the phase; `--milestone`: that milestone, archived ones included (its `marker` slug names the retro file too). `ws` when the scope is a workstream. |
| `audit` | `--phase N [--milestone vX.Y] [--json]` | Deterministic plan metrics for the phase: plans, tasks per plan, waves, files per plan, `merge_candidates` (same wave or linear chain, disjoint-or-overlapping files; a group's combined task count stays ≤ 3, except two plans of ≤ 2 tasks each, which the planner rule merges anyway), `total_tasks`, `quick_eligible` (total_tasks ≤ 3 and one plan's worth). |
| `calibrate` | `[--since <ISO>] [--out <file>] [--json]` | Read Claude Code transcripts for this project only; write `calibration.json` and commit `.planning/musk/` like `commit` does (JSON `commit: {ok, reason}`; text notes only a failure). A measured file is kept when this scan finds none, or other and fewer transcripts (JSON `kept: true`). `--out` always writes, elsewhere, and commits nothing. |
| `stats` | `[--phase N] [--milestone vX.Y] [--workstream W] [--json] [--record]` | Report counts, add-back ratio, estimated gross savings (p25/p50/p75), pass cost, net. `--milestone` sums that milestone's cuts and phase costs (`measured`) and counts cuts that may be its own but are `ambiguous`. `--phase` counts only the rows of that phase's own scope and milestone; older rows that may be another's are `ambiguous`. `--record` appends a `snapshot` row. |
| `record` | `--phase N` | The `verify:post` step: refresh calibration, append a `snapshot` row, commit `.planning/musk/`, print one line. Without a phase number it appends no row and says so. A stored figure carries `attribution`, the version of the attribution rules that counted it. Same as `stats --record` (manifest commands may not carry flags). |
| `commit` | `[--message]` | The `execute:post` step (phase execution, `/gsd-quick --full`): commit `.planning/musk/` through `gsd-tools query commit`. Skips when the invoking checkout's effective `commit_docs` is `false` (workstream config over the root, as gsd-core merges them). Reports musk files left dirty in the main checkout (see Location). |
| `help` | | The arguments of every subcommand; `<sub> --help` for one. |

A flag a subcommand does not know, a flag without its value and an unknown workstream are errors, so
a slip never reaches the append-only ledger. `--workstream root` names the root scope (unless a workstream has that name). `commit` and `record` ignore unknown flags and take a
missing `--phase` as none: a rejected step hook is skipped, and its commit with it. Every subcommand
accepts `--phase`, `--raw`, `--json`, `--ws` and `--workstream`.

### Calibration (Claude Code runtime)

- Transcript dir: `~/.claude/projects/<slug>/` where slug = absolute project path with every
  non-alphanumeric char replaced by `-`. This project's dir is read, plus the dirs of Claude Code
  worktrees under it (`<slug>--claude-worktrees-*`), which Claude Code files separately. The slug
  is lossy (`/a/.claude/worktrees/x` and `/a--claude-worktrees-x` share it), so a session counts
  only when its recorded `cwd` is in the project (own dir) or under `<project>/.claude/worktrees/`
  (worktree dirs). Then the dirs of the project's ancestors, up to but not including `$HOME`: a
  coordinator session started in a workspace root (`/ws`) that works on the project (`/ws/app`)
  through subagents is filed under `/ws`'s slug. From such a session only the main file's lines
  whose own `cwd` is in the project count, plus the subagents with a line whose `cwd` is in the
  project, a spawn prompt or description naming the project's absolute path as a whole path
  (`/ws/app` never matches `/ws/app2`), or a kept subagent as their spawner. Nothing else in the
  session counts; a session id already read from the project's own dirs is not read again.
  `calibration.json` reports `ancestor_transcript_sessions`. Other runtimes →
  `calibration.json` with `basis: "none"`, stats fall back to priors.
- Tokens per assistant message = `input_tokens + cache_creation_input_tokens + output_tokens`;
  `cache_read_input_tokens` reported separately (it is cheap, never mixed into the headline).
  Dedupe streamed chunks by `message.id`, within a file and across files (history copied by a
  resume or fork): the most complete usage wins, the first copy keeps its attribution.
- Attribute subagent transcripts (`<session>/subagents/agent-<id>.jsonl`, linked from the
  parent's `Agent` tool_use / tool_result) to `subagent_type` and — by parsing the spawn prompt —
  to phase (`phases/<NN>-…`) and plan (`<NN>-<PP>-PLAN.md`).
- One calibration covers every scope. Phase keys in `by_phase`: a bare `N` for a root phase, `<ws>:<N>`
  for a workstream's (live or archived; `ws-<name>-<date>` is `<name>`); plan keys likewise. The
  workstream comes from `--ws` in the command or `Skill` args, from a spawn prompt's
  `.planning/workstreams/<ws>/` or `milestones/ws-<ws>-<date>/` path, or from a segment's
  `gsd_run … --ws <ws>` call, and is inherited like the phase. A phase is valid only in that
  workstream. Without one, a phase one scope owns goes to that scope; one several own keeps the bare
  key and is counted in a note. An agent whose own description or prompt names a phase nobody has
  is dropped, never given its parent's phase. `by_milestone` sums each milestone's phases:
  `{version: {ws, phases, tokens_total, cache_read_total}}`.
- Claude Code prunes transcripts by session age, so a phase loses them bit by bit. The fullest
  `measured` total its snapshots recorded stands in, marked `basis: "snapshot"`, when it exceeds what
  the transcripts still show (with `--since`: when they show nothing); `by_agent_type` keeps the
  live agents. A snapshot records only the phase's own transcript totals, never a snapshot-derived
  figure. Live data is replaced only by a snapshot that is certainly this phase's: not one of an
  earlier milestone's phase of the same number, nor one that names no milestone or workstream when
  several have the number. A snapshot without the current `attribution` (`ATTRIBUTION` in
  `lib/transcripts.cjs`, raised when a fix takes tokens from phases) may hold too much, so it replaces
  live data only when all of that is newer than the phase's first snapshot, which proves pruning. Without live data the phase's own
  snapshots come first, then unclear ones, then an earlier milestone's.
- A run that finds no transcripts (another `$CLAUDE_CONFIG_DIR`, another machine) has `basis: "none"`
  and builds phases and prices from the snapshots. It never overwrites a measured
  `calibration.json`: `calibrate` and `record` keep that file and say so. They also keep it when
  they find other transcripts and fewer messages (a session in a second profile), and then add
  only the phases measured higher there. `last_message`, the id of the newest message counted, tells:
  a scan that still finds it reads the same transcripts and replaces the file, whatever was pruned.
  A file without it is replaced by a scan with at least half of its messages.
- `calibration.json` is committed with `.planning/`, so it holds no local path.
- Attribute main-session tokens to the GSD command in effect (`<command-name>/gsd-…` user
  messages or a `Skill` call), to catch orchestrator cost per phase. A musk run is bounded: it
  ends after its `musk commit` call (also one in an agent it spawned: the run ends when that agent
  finishes), at another GSD command, or at a human message whose reply does no musk work (no
  `gsd-tools musk`, `gsd_run musk` or `"$GSD_TOOLS" musk` call, nothing written under
  `.planning/musk/`). Task notifications and compaction summaries are not human messages. The
  interrupted command then resumes (a musk skill invoked inside a command keeps its phase), so
  host work after a musk run is not charged to musk. The GSD skills musk's own skills invoke
  (`/gsd-phase`, `/gsd-capture`, `/gsd-review-backlog`: applying or restoring a cut) stay in the run.
- Ownership follows the spawn graph: agents spawned during a musk run, and their children, are
  charged to it, also when a `gsd-*` agent invoked the musk skill. Host work is not: an agent of a
  phase type (executor, planner, verifier, …), one whose description names a phase, plan or
  milestone step, or whose prompt runs a phase or milestone command, and an agent's own GSD
  command other than the ones above. A quick task is one sample: the `/gsd-quick` segment plus every agent spawned inside
  it, down to grandchildren, whatever quick id their prompts carry.
- A `/gsd-quick-batch` segment owns its agents the same way, but as one sample per item: an agent
  belongs to the item whose quick id it names (its description `Plan <id>: …`, `Item quick id:
  <id>`, `quick-batch item <id>`, else the first `quick/<id>` path; the planner's batch catalog
  lists every id, so the item markers come first), and its children follow it. The batch's shared
  tokens, the orchestrator's own turns and any agent naming no item, are split evenly over the
  run's identified items, so a batch item carries its share of orchestration as a `/gsd-quick`
  task carries its whole orchestrator. [inferred] An even split, not per-item weighting: the
  orchestrator's turns serve all items at once. A run with no identifiable item adds no sample; its
  tokens stay in `orchestrator:/gsd-quick-batch`. Only commands that
  take a phase (`*-phase`, `verify-work`, `code-review`, `autonomous`, `undo --phase`, …) get one from their arguments;
  a number in any other command's (`--jobs 3`, "fix 2 typos") is not a phase.
- Derived prices (only when n ≥ 5 samples in this project, else `null`):
  `per_task`, `per_plan_overhead` (least-squares fit of executor tokens = a + b·tasks),
  `per_phase` (all attributed tokens of a phase), `per_quick_task`, `per_req`
  (per_phase / reqs in phase), each as `{p25,p50,p75,n}`.
- Priors (used when a price is `null`, always labelled `basis: "prior"`; rounded pooled p50s from
  the 2026-11-27 refresh in [stats.md](stats.md), 16 projects with transcripts): per_task 95k,
  per_plan_overhead 150k, per_phase 4M, per_quick_task 450k, per_req 600k. per_plan_overhead is
  the weakest: it is the intercept side of a fit with r² 0.03, where task count barely varies, so
  it cannot really separate plan cost from task cost (pooled 157k; 7 of the 8 projects with a fit
  are above the 60k it replaced). These are rough and exist only so a fresh project shows an
  order of magnitude. Up to 0.6.0 they were 110k, 60k, 7M, 450k and 1M (August–September data,
  with `criterion` at 0.08 and `reroute-fast` at − 20k); savings estimated since 0.6.1 are not
  comparable with earlier ones.

### Pricing a cut

| Unit | Price |
|---|---|
| `task`, `abstraction`, `layer`, `dep` | `per_task × qty` |
| `test`, `doc`, `file`, `flag` | `per_task × qty`, at most 5 per row: a large count of these is no measure of work |
| `req`, `feature` (scope) | `per_req × qty` |
| `feature` logged at `plan:pre` | `per_task × qty`: a left-out feature is about a task of work |
| `criterion` | `per_phase × 0.06 × qty`: one of a median 5 criteria per phase × the executor's 31% share of GSD tokens; the phase's fixed ceremony stays |
| `milestone-phase`, `phase-merge` | `per_phase × qty` (phase-merge saves one phase's overhead: use `per_phase × 0.35`) |
| `plan-merge` | `per_plan_overhead × qty` |
| `lean-lane` | `per_phase` × 0.05 (the researcher and pattern mapper it skips: (3.4% + 0.9%) / 82.5% GSD-attributed, [stats.md](stats.md); older `reroute-quick` rows with reason `lean` are priced the same) |
| `reroute-quick` | `per_phase` p25/p50/p75 − `per_quick_task` p75/p50/p25 (floor 0, so the range stays ordered) |
| `reroute-fast` | `per_phase` − 45k (a `/gsd-fast` run's orchestrator: 44k, n=13) |
| `step-skip` | `null` (reported as a count) |

Only `status: applied` and not-reinstated cuts count toward savings; proposed cuts are shown
separately as "potential". A reinstated cut's price is subtracted from gross and counted in the
add-back ratio (`reinstated / applied`).

**Pass cost** = Σ fragment tokens (chars/4) × the runs each fragment was injected into, plus
measured tokens of `musk-*` skill runs where attributable. A discuss or planner run counts when a
musk fragment tag (`<musk>`, `<musk_lean>`, `<musk_milestone>`) appears in its transcript, and
only the fragments whose tags appear are charged, so runs from before musk was installed and
fragments whose `when` was off cost nothing. A run copied into several transcripts (resume, fork)
counts once. The ledger fills in where transcripts are missing: one run per `pass` row at a
point (discuss or plan), or one per phase with cuts at that point and no pass row. Per phase the
evidenced runs keep their tags and ledger runs are added only for the shortfall. Calibrations
written before 0.5.4 have no tags; for those, runs before the first ledger row are ignored.
Net = gross − pass cost. Every number carries its `basis` (`harness` | `prior`) and `n`.

## Known limitations

- **Restarted phase numbers.** `by_phase`, and the sums built on it, key a phase by number and
  workstream only, so two milestones' phase 1 share one token total. A restarted phase that keeps
  its archived namesake's title is taken for the same phase.
- **Workstream identity.** Milestone markers and retro files match by version or name, so two
  workstreams that reuse a milestone version share them. A transcript that never names its
  workstream, for a phase number several scopes have, stays under the bare number. Older ledger
  rows for such a phase stay `ambiguous` until `musk attribute` places them; a root quick task
  logged without a milestone is placed in the root's current milestone, if any.
- **Roadmap formats.** Bracketed phase ids (`[DEMO.01] 01`) and requirement lists continued on the
  lines below `**Requirements**:` are not parsed. Such phases get no pass detection or phase
  attribution, and per-requirement prices use a smaller denominator.
- **Phase-level `commit_docs`.** `musk commit` honours `commit_docs: false` in the checkout's and the
  workstream's config, not a phase-level override, because `.planning/musk/` carries no phase.
