'use strict';

/**
 * musk-router.cjs — `gsd-tools musk <sub>` command family.
 *
 * routeMuskCommand({ args, cwd, raw, error, deps }): args[0] === 'musk', args[1] = subcommand.
 * Synchronous (the gsd-tools dispatcher rejects Promise-returning routers). Output is plain text,
 * or a single JSON document when --json / --raw / `raw` is given.
 *
 * deps (all optional, for tests): fs, homedir(), now(), stdout(str), capRoot, and for the ledger
 * lock pid, hostname(), pidAlive(pid).
 */

const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');

const ledger = require('./lib/ledger.cjs');
const planning = require('./lib/planning.cjs');
const { auditPhase } = require('./lib/audit.cjs');
const cal = require('./lib/calibrate.cjs');
const { computeStats, snapshotRow } = require('./lib/stats.cjs');
const { milestoneStatus } = require('./lib/milestone.cjs');
const { dueStep } = require('./lib/reminders.cjs');
const { muskConfig } = require('./lib/config.cjs');
const paths = require('./lib/paths.cjs');
const scopes = require('./lib/scopes.cjs');

// gsd-tools consumes `--ws` itself (into GSD_WORKSTREAM), so `--workstream` is the spelling that
// reaches musk through gsd_run; both are accepted.
const VALUE_FLAGS = new Set(['class', 'unit', 'ref', 'reason', 'phase', 'point', 'status', 'qty', 'since', 'out', 'message', 'milestone', 'ws', 'workstream']);
const BOOL_FLAGS = new Set(['json', 'raw', 'inferred', 'record', 'help']);
// Every subcommand takes these: gsd-core runs the step hooks as `musk <sub> --phase "N" --raw`.
const COMMON_FLAGS = ['phase', 'raw', 'json', 'ws', 'workstream', 'help'];
// Subcommand -> its arguments, as `musk help` prints them. The flags named here (and the common
// ones) are the ones it accepts.
const USAGE = {
  commit: '[--message <text>]',
  record: '--phase <N> [--milestone <v>]',
  log: '--class <scope|impl|ceremony> --unit <unit> --ref <text> --reason <text> [--phase <N|quick:<id>>] [--milestone <v>] [--point <hook>] [--status <applied|proposed|rejected>] [--qty <n>] [--inferred]',
  reinstate: '<id> --reason <text>',
  confirm: '<id>... [--reason <text>]',
  attribute: '<id>... --milestone <v> [--workstream <name>]',
  list: '[--phase <N|quick[:<id>]>] [--class <class>] [--milestone <v>] [--workstream <name>] [--json]',
  pass: '--phase <N> [--milestone <v>] [--point <hook>]',
  'phase-check': '--phase <N> [--json]',
  'milestone-check': '[--phase <N>] [--milestone <v>] [--workstream <name>] [--json]',
  audit: '--phase <N> [--milestone <v>] [--json]',
  calibrate: '[--since <ISO date>] [--out <file>] [--json]',
  stats: '[--phase <N>] [--milestone <v>] [--workstream <name>] [--record] [--json]',
  help: '',
};
const SUBS = Object.keys(USAGE);
const flagsOf = (sub) => new Set([...COMMON_FLAGS, ...[...USAGE[sub].matchAll(/--([a-z]+)/g)].map((m) => m[1])]);
const usage = (sub) => `musk ${sub} ${USAGE[sub]}`.trim();
// Step hooks (onError: skip): a rejected argument would silently stop the ledger commits, so they
// ignore flags they do not know and take a --phase without a value (an unset variable) as none.
const HOOKS = new Set(['commit', 'record']);

// -> { flags, pos, error }. With `sub`, only that subcommand's flags are allowed.
function parseArgs(argv, sub) {
  const flags = {};
  const pos = [];
  const allowed = SUBS.includes(sub) ? flagsOf(sub) : null;
  const nameOf = (a) => (/^--([^=]+)/.exec(a) || [])[1];
  const isFlag = (a) => a.startsWith('--') && (VALUE_FLAGS.has(nameOf(a)) || BOOL_FLAGS.has(nameOf(a)));
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { pos.push(a); continue; }
    const name = nameOf(a);
    const eq = a.indexOf('=');
    if (allowed && !allowed.has(name) && !HOOKS.has(sub)) {
      return { flags, pos, error: `unknown flag --${name} for ${sub}; usage: ${usage(sub)}` };
    }
    if (VALUE_FLAGS.has(name)) {
      if (eq !== -1) flags[name] = a.slice(eq + 1);
      else if (i + 1 < argv.length && !isFlag(argv[i + 1])) flags[name] = argv[++i];
      else if (name === 'phase' && HOOKS.has(sub)) flags.phase = '';
      else return { flags, pos, error: `--${name} needs a value (--${name}=<text> for one that starts with --)` };
    } else if (eq !== -1 && BOOL_FLAGS.has(name)) return { flags, pos, error: `--${name} takes no value` };
    else flags[name] = true;
  }
  return { flags, pos };
}

function makeDeps(deps = {}) {
  return {
    fs: deps.fs || fs,
    homedir: deps.homedir || os.homedir,
    now: deps.now || (() => new Date()),
    stdout: deps.stdout || ((s) => process.stdout.write(s)),
    capRoot: deps.capRoot || __dirname,
    env: deps.env || process.env,
    git: deps.git,
    commit: deps.commit || gsdCommit,
    // ledger lock owner identity and liveness (lib/ledger.cjs defaults to the real ones)
    pid: deps.pid,
    hostname: deps.hostname,
    pidAlive: deps.pidAlive,
    randomBytes: deps.randomBytes,
  };
}

const fmtTok = (n) => (n === null || n === undefined ? 'n/a' : Math.abs(n) >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : `${Math.round(n / 1e3)}k`);
const fmtQ = (q) => (q ? `p25 ${fmtTok(q.p25)} / p50 ${fmtTok(q.p50)} / p75 ${fmtTok(q.p75)} (${q.basis}, n=${q.n})` : 'null');

function textList(cuts) {
  if (!cuts.length) return 'No cuts recorded.';
  return cuts.map((c) => [
    c.id, c.class, c.unit, c.qty > 1 ? `x${c.qty}` : '', c.status, c.reinstated ? '[REINSTATED]' : '', c.unreviewed ? '[UNREVIEWED]' : '', c.duplicate_of ? `[DUPLICATE ID ${c.duplicate_of}]` : '',
    c.phase ? `phase ${c.ws ? `${c.ws}:` : ''}${c.phase}` : '', c.milestone || '', c.ambiguous ? `[AMBIGUOUS ${c.ambiguous.join('|')}]` : '', c.ref, '-', c.reason,
  ].filter(Boolean).join(' ')).join('\n');
}

function textStats(s) {
  return [
    `musk stats${s.milestone ? ` — ${s.milestone}` : ''}${s.phase ? ` — phase ${s.key || s.phase}` : ''}`,
    ...(s.measured ? [`measured: ${fmtTok(s.measured.tokens)} over ${s.measured.phases.length} phase(s) (${s.measured.basis})`] : []),
    ...(s.ambiguous ? [`ambiguous: ${s.ambiguous} cut(s) whose milestone is unclear; settle with musk attribute`] : []),
    `cuts: ${s.cuts.applied} applied, ${s.cuts.proposed} proposed, ${s.cuts.rejected} rejected, ${s.cuts.reinstated} reinstated`,
    `add-back ratio: ${s.add_back_ratio === null ? 'n/a' : (s.add_back_ratio * 100).toFixed(0) + '%'}`,
    `gross savings: ${fmtQ(s.gross)}`,
    `potential (proposed): ${fmtQ(s.potential)}`,
    `unpriced units: ${s.unpriced}`,
    `pass cost: ${fmtTok(s.pass_cost.tokens)} (fragments ${fmtTok(s.pass_cost.fragment_tokens)} over ${s.pass_cost.injections.discuss} discuss + ${s.pass_cost.injections.plan} plan runs, skills ${fmtTok(s.pass_cost.skill_tokens)})`,
    `net: ${fmtQ(s.net)}`,
  ].join('\n');
}

const keptText = (c, since) => (c.messages ? 'fewer transcripts here than the earlier calibration.json measured; kept it'
  : `no transcripts ${since ? `since ${since}` : 'found here'}; kept the earlier calibration.json`);
function textCalibration(c, file) {
  const lines = [`calibration (${c.basis}) -> ${file}`];
  if (c.basis === 'harness') lines.push(`${c.sessions} sessions, ${c.subagents} subagents, ${fmtTok(c.totals.tokens)} tokens (+${fmtTok(c.totals.cache_read)} cache read)`);
  for (const [k, v] of Object.entries(c.prices)) lines.push(`${k}: ${fmtQ(v)}${v ? '' : ` (n=${(c.samples || {})[k] ?? 0}; prior used)`}`);
  if (c.fit) lines.push(`fit executor tokens = ${c.fit.a} + ${c.fit.b}·tasks (r2 ${c.fit.r2}, n=${c.fit.n})`);
  (c.notes || []).forEach((n) => lines.push(`note: ${n}`));
  return lines.join('\n');
}

// Commit musk's own files the way every GSD step commits its docs: through `gsd-tools query
// commit`, which applies commit_docs and skips cleanly when there is nothing to commit. It can
// exit 0 and still report a failure, so the verdict comes from its JSON `reason`.
const COMMIT_OK = /^(committed|nothing_to_commit|skipped_)/;
function gsdCommit(cwd, message, files) {
  const main = require.main && require.main.filename;
  const configDir = String(process.env.CLAUDE_CONFIG_DIR || '').trim() || path.join(os.homedir(), '.claude');
  const tools = main && /gsd-tools\.cjs$/.test(main) ? main : path.join(configDir, 'gsd-core', 'bin', 'gsd-tools.cjs');
  const r = spawnSync(process.execPath, [tools, 'query', 'commit', message, '--files', ...files], { cwd, encoding: 'utf8', timeout: 60000 });
  return commitVerdict(r.status, `${r.stdout || ''}`, `${r.stderr || ''}`, r.error);
}

// The line of stderr that names the cause: the `Error:` one of a node crash (which ends in node's
// version banner), else the last.
const errorLine = (stderr) => {
  const lines = stderr.split('\n').map((l) => l.trim()).filter((l) => l && !/^Node\.js v\d/.test(l));
  return lines.find((l) => /^\w*Error\b.*:/.test(l)) || lines.pop();
};
// `spawnError`: the child never ran or was stopped (a timeout).
function commitVerdict(status, stdout, stderr = '', spawnError = null) {
  let res = null;
  try { res = JSON.parse(stdout); } catch { /* text mode */ }
  const reason = (res && res.reason) || (stdout.match(/"reason":\s*"([^"]+)"/) || [])[1] || stdout.trim().split('\n').pop() || (status === 0 ? 'committed' : 'failed');
  const ok = status === 0 && COMMIT_OK.test(reason);
  const error = ok ? undefined : ((res && res.error) || (spawnError && spawnError.message) || errorLine(stderr));
  return error ? { ok, reason, error } : { ok, reason };
}

// A commit verdict in one line, its cause included.
const verdictText = (c) => (c.ok || !c.error ? c.reason : `${c.reason}: ${String(c.error).replace(/\s+/g, ' ').trim().slice(0, 300)}`);

// commit_docs as the INVOKING checkout sets it. musk state may be committed in the main checkout
// (a worktree without .planning), where gsd-tools sees the main checkout's policy; a worktree or
// workstream that turned docs commits off must not have musk commit them anyway. Resolved as gsd-core's loadConfig does: the workstream
// config deep-merged over the root one, then the flat key before `planning.commit_docs`.
function deepMerge(base, over) {
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' ? deepMerge(base[k], v) : v;
  }
  return out;
}
function commitDocsOff(d, P) {
  let cfg = {};
  for (const dir of new Set([P.rootPlanDir, P.planDir])) {
    try { cfg = deepMerge(cfg, JSON.parse(d.fs.readFileSync(path.join(dir, 'config.json'), 'utf8')) || {}); } catch { /* absent or unreadable: next */ }
  }
  const v = cfg.commit_docs !== undefined ? cfg.commit_docs : cfg.planning && cfg.planning.commit_docs;
  return v === false;
}

function commitMusk(d, P, message) {
  const rel = path.relative(P.stateRoot, path.join(P.stateDir, 'musk')) || '.planning/musk';
  if (!d.fs.existsSync(path.join(P.stateDir, 'musk'))) return { ok: true, reason: 'nothing_to_commit' };
  if (commitDocsOff(d, P)) return { ok: true, reason: 'skipped_commit_docs_false' };
  try { return d.commit(P.stateRoot, message, [rel + '/']); } catch (e) { return { ok: false, reason: 'failed', error: e.message }; }
}

function routeMuskCommand({ args, cwd, raw, error, deps } = {}) {
  const d = makeDeps(deps);
  const fail = (msg) => {
    if (typeof error === 'function') return error(`musk: ${msg}`);
    throw new Error(`musk: ${msg}`);
  };
  const sub = /^(--help|-h)$/.test((args || [])[1]) ? 'help' : (args || [])[1];
  const { flags, pos, error: argError } = parseArgs((args || []).slice(2), sub);
  const json = Boolean(raw || flags.json || flags.raw);
  const root = cwd || process.cwd();
  // planDir: planning reads (this checkout + workstream). stateDir: musk's ledger, calibration and
  // markers, in this checkout's .planning like GSD's own docs (lib/paths.cjs).
  const P = paths.resolve(d, root);
  const { planDir, stateDir, rootPlanDir } = P;
  // A linked worktree (an isolated agent) is merged and reaped by someone else, who never sweeps
  // up its uncommitted files: each ledger write is committed on the worktree's branch at once.
  const wtCommit = (what) => {
    if (!P.linked) return '';
    const c = commitMusk(d, P, `docs(musk): ${what}`);
    return c.ok ? '' : ` (musk files not committed: ${verdictText(c)})`;
  };
  // Commands that print a commit verdict also name musk files left dirty in the main checkout,
  // where a command of the same run may have written (issue #1); "committed" must not hide them.
  const foreignLine = (f) => `musk: uncommitted musk files in ${f.checkout}: ${f.files.join(', ')}. Commit them from that checkout (gsd_run musk commit).`;
  const idOpts = { suffix: P.linked ? ledger.idSuffix(d) : null };
  const now = () => d.now().toISOString();
  const emit = (obj, text) => d.stdout((json ? JSON.stringify(obj, null, 2) : text) + '\n');

  if (!SUBS.includes(sub)) return fail(`unknown subcommand ${JSON.stringify(sub)}; expected one of ${SUBS.join(', ')}`);
  if (sub === 'help' || flags.help) {
    const text = (sub === 'help' ? SUBS.filter((x) => x !== 'help') : [sub]).map(usage).join('\n');
    return emit({ usage: text }, text);
  }
  if (argError) return fail(argError);

  // Scopes: the root, live and archived workstreams (lib/scopes.cjs), read once on first use.
  let idx = null;
  const index = () => idx || (idx = scopes.buildIndex(d, rootPlanDir));
  const place = (r) => scopes.place(index(), r);
  const keyOf = (r) => scopes.rowKey(index(), r);
  // A phase command works on the scope that owns the phase (hooks run without --ws).
  const scopeFor = (phase) => scopes.phaseScope(d, P, phase);
  let wsFlag = flags.ws !== undefined ? flags.ws : flags.workstream;
  if (wsFlag === 'root' && !index().byWs.has('root')) wsFlag = ''; // the root, as errors name it
  if (wsFlag && !index().byWs.has(wsFlag)) return fail(`no workstream ${wsFlag} (${[...index().byWs.keys()].filter(Boolean).join(', ') || 'this project has none'})`);
  // --milestone -> its index entry; null without the flag; an error when unknown or ambiguous.
  const milestoneEntry = () => {
    if (!flags.milestone) return { entry: null };
    let hit = index().find(flags.milestone, wsFlag === undefined ? undefined : (wsFlag || null));
    if (hit.length > 1 && P.ws && hit.some((m) => m.ws === P.ws)) hit = hit.filter((m) => m.ws === P.ws);
    if (!hit.length) return { error: `no milestone ${flags.milestone}${wsFlag ? ` in workstream ${wsFlag}` : ''}` };
    if (hit.length > 1) return { error: `milestone ${flags.milestone} is in several scopes (${hit.map((m) => m.ws || 'root').join(', ')}); add --workstream <name>` };
    return { entry: hit[0] };
  };
  const label = (m) => m.version || m.slug;
  // Where a phase lives: { ws, dir, milestone }. The live scope that owns it, else the one
  // milestone (an archived one) that holds it.
  const phaseHome = (ph) => {
    const sc = scopeFor(ph);
    if (scopes.liveOwns(d, sc.dir, ph)) return { ...sc, milestone: index().current(sc.ws || null, ph) };
    const held = index().milestonesFor(ph);
    return held.length === 1 ? { ws: held[0].ws || null, dir: held[0].scope, milestone: label(held[0]) } : { ...sc, milestone: null };
  };
  // ws and milestone recorded on a new row for this phase (or quick task).
  const rowScope = (phaseArg, entry) => {
    if (entry) return { ws: entry.ws, milestone: label(entry) };
    const pp = ledger.parsePhase(phaseArg);
    if (pp.quick) { const q = index().quick(pp.quick); if (q) return q; }
    const ph = pp.phase && pp.phase !== 'quick' ? planning.normPhase(pp.phase) : null;
    if (!ph) return { ws: P.ws || null, milestone: index().current(P.ws || null, null) };
    const h = phaseHome(ph);
    return { ws: h.ws || null, milestone: h.milestone };
  };

  if (sub === 'commit') {
    // execute:post step: sweeps the ledger rows and calibration written during planning and
    // execution into history, as GSD does with its own artifacts. gsd-core dispatches it after
    // phase execution and `/gsd-quick --full` only: plain /gsd-quick and /gsd-quick-batch never
    // do (an upstream gap), so their main-checkout rows wait for the next execute:post.
    const r = commitMusk(d, P, flags.message || 'docs(musk): ledger and calibration');
    const f = paths.foreignDirty(d, P);
    return emit(f ? { ...r, foreign_dirty: f } : r, `musk: commit ${verdictText(r)}` + (f ? `\n${foreignLine(f)}` : ''));
  }

  if (sub === 'log') {
    const { entry, error: mErr } = milestoneEntry();
    if (mErr) return fail(mErr);
    const at = rowScope(flags.phase, entry);
    const { row, error: err } = ledger.withLock(d, stateDir, () => {
      const r = ledger.buildCut(ledger.readLedger(d, stateDir), flags, now(), { ...idOpts, at });
      if (r.row) ledger.append(d, stateDir, r.row);
      return r;
    });
    if (err) return fail(err);
    const note = wtCommit(`${row.id} ${row.class} cut`);
    return emit(note ? { ...row, warning: note.trim() } : row, row.id + note);
  }

  if (sub === 'confirm') {
    // Append-only, like reinstate: never rewrite a cut row.
    if (!pos.length) return fail('usage: musk confirm <id>... [--reason <text>]');
    // All ids are checked before any row is written, so a typo confirms nothing.
    const { added, error: err } = ledger.withLock(d, stateDir, () => {
      const rows = ledger.readLedger(d, stateDir);
      const out = [];
      for (const id of pos) {
        const r = ledger.buildConfirm(rows, id, flags.reason, now());
        if (r.error) return { error: r.error };
        rows.push(r.row);
        out.push(r.row);
      }
      out.forEach((row) => ledger.append(d, stateDir, row));
      return { added: out };
    });
    if (err) return fail(err);
    const note = wtCommit(`confirm ${added.map((r) => r.id).join(' ')}`);
    return emit(added, added.map((r) => `${r.id} confirmed`).join('\n') + note);
  }

  if (sub === 'reinstate') {
    const { row, error: err } = ledger.withLock(d, stateDir, () => {
      const r = ledger.buildReinstate(ledger.readLedger(d, stateDir), pos[0], flags.reason, now());
      if (r.row) ledger.append(d, stateDir, r.row);
      return r;
    });
    if (err) return fail(err);
    const note = wtCommit(`reinstate ${row.id}`);
    return emit(row, `${row.id} reinstated${note}`);
  }

  if (sub === 'attribute') {
    // Append-only: places cuts in a milestone (and its workstream) after the fact.
    if (!pos.length) return fail('usage: musk attribute <id>... --milestone <version> [--workstream <name>]');
    if (!flags.milestone) return fail('--milestone is required');
    const { entry, error: mErr } = milestoneEntry();
    if (mErr) return fail(mErr);
    const { added, error: err } = ledger.withLock(d, stateDir, () => {
      const rows = ledger.readLedger(d, stateDir);
      const out = [];
      for (const id of pos) {
        const r = ledger.buildAttribute(rows, id, label(entry), entry.ws, now());
        if (r.error) return { error: r.error };
        out.push(r.row);
      }
      out.forEach((row) => ledger.append(d, stateDir, row));
      return { added: out };
    });
    if (err) return fail(err);
    const note = wtCommit(`attribute ${added.map((r) => r.id).join(' ')}`);
    return emit(added, added.map((r) => `${r.id} -> ${r.ws ? `${r.ws} ` : ''}${r.milestone}`).join('\n') + note);
  }

  if (sub === 'list') {
    if (flags.class && !ledger.UNITS[flags.class]) return fail(`--class must be one of ${Object.keys(ledger.UNITS).join('|')}`);
    const { phase, quick } = flags.phase !== undefined ? ledger.parsePhase(flags.phase) : {};
    const { entry, error: mErr } = milestoneEntry();
    if (mErr) return fail(mErr);
    const want = entry ? label(entry) : null;
    const cuts = ledger.cuts(ledger.readLedger(d, stateDir))
      .map((c) => { const p = place(c); return { ...c, ws: p.ws || null, milestone: p.milestone || null, ...(p.quick && !c.quick ? { quick: p.quick } : {}), ...(p.ambiguous ? { ambiguous: p.ambiguous } : {}) }; })
      .filter((c) => !phase || c.phase === phase)
      .filter((c) => !quick || c.quick === quick)
      .filter((c) => !flags.class || c.class === flags.class)
      .filter((c) => !want || c.milestone === want)
      .filter((c) => wsFlag === undefined || c.ws === (wsFlag || null));
    return emit(cuts, textList(cuts));
  }

  if (sub === 'pass') {
    const { entry, error: mErr } = milestoneEntry();
    if (mErr) return fail(mErr);
    const { row, error: err } = ledger.buildPass(flags, now(), rowScope(flags.phase, entry));
    if (err) return fail(err);
    ledger.withLock(d, stateDir, () => ledger.append(d, stateDir, row));
    const note = wtCommit(`phase ${row.phase} pass`);
    return emit(row, `musk: pass recorded for phase ${row.phase}${note}`);
  }

  if (sub === 'phase-check') {
    // Safety net run at plan:pre: a phase whose discuss skipped the pass (discuss skipped, a
    // hand-driven workflow, an older ledger in a worktree) gets the pass text now.
    const phase = planning.normPhase(flags.phase);
    const sc = scopeFor(phase);
    const config = muskConfig(d, sc.dir, rootPlanDir);
    if (config.enabled === false) return emit({ phase, recorded: null, action: 'none' }, 'musk: disabled');
    if (!phase) return emit({ phase: flags.phase ?? null, recorded: null, action: 'none' }, `musk: no phase check for ${flags.phase ?? '(none)'}`);
    // The milestone pass is due here too: discuss is optional, and a project planned straight from
    // its roadmap would otherwise never get it (the verify:post reminder only reaches the user).
    const ms = milestoneStatus(d, sc.dir, stateDir, rootPlanDir, root).report;
    // The host read this phase's requirement IDs before the planner started and hands the same
    // list to the plan checker and the coverage gate, so a requirement deferred from here would be
    // flagged as missing. At plan time this phase's requirement cuts are therefore proposals only.
    const msLine = ms.pass_due ? `musk: the milestone pass never ran. Before anything else, invoke skill \`gsd-musk-roadmap\` with \`auto ${phase}\`, but leave phase ${phase}'s own requirements in place (log their cuts with --status proposed), then continue below.\n` : '';
    const rows = ledger.readLedger(d, stateDir);
    const { milestone } = phaseHome(phase);
    const isOther = (r) => scopes.otherMilestone(index(), r, phase, sc.ws, milestone);
    let evidence = ledger.passRecorded(rows, phase, sc.ws || null, (r) => place(r).ws, isOther) ? 'ledger' : null;
    if (!evidence) {
      const pd = planning.currentPhaseDirs(d, sc.dir)(phase);
      const ctxFile = pd && (() => { try { return d.fs.readdirSync(pd.dir).find((f) => /CONTEXT\.md$/.test(f)); } catch { return null; } })();
      if (ctxFile && /\bmusk\b/i.test(d.fs.readFileSync(path.join(pd.dir, ctxFile), 'utf8'))) evidence = 'context';
    }
    if (evidence) return emit({ phase, recorded: true, evidence, action: ms.pass_due ? 'run-milestone-pass' : 'none' }, `${msLine}musk: pass recorded for phase ${phase}`);
    // Not the discuss:pre text: that one defers cuts into CONTEXT.md's Deferred Ideas, which the
    // planner must leave out of its plans while the checker still demands every requirement ID.
    const text = [
      `musk: no subtraction pass recorded for phase ${phase}. Run it now, before you plan. The phase's requirement IDs are fixed and the plan checker demands each one, so scope cuts are proposals only:`,
      `1. Each requirement and success criterion needs an owner: a user statement, a PROJECT.md goal, a SPEC or ADR, or an owned item's dependency. Flag those that are ownerless, duplicated or nice-to-have; never security mitigations, locked decisions, anything the user asked for, tests guarding behaviour that remains, or api-coverage rows.`,
      `2. Log each: \`gsd_run musk log --class scope --unit req|criterion --ref "<ID>: <full text>" --reason "<why>" --phase ${phase} --point plan:pre --status proposed --inferred\``,
      `3. Keep every flagged item in scope and plan it in full. Write it nowhere else: not to CONTEXT.md (no Deferred Ideas, no D-NN), REQUIREMENTS.md or ROADMAP.md.`,
      `4. In your return, list the proposals (M-id, ID, reason) for the user to approve.`,
      `Implementation cuts follow your musk planner rules as usual. When done (also when nothing was flagged): gsd_run musk pass --phase ${phase} --point plan:pre`,
    ].join('\n');
    return emit({ phase, recorded: false, evidence: null, action: ms.pass_due ? 'run-milestone-pass' : 'run-pass', milestone_pass_due: ms.pass_due, instructions: msLine + text }, msLine + text);
  }

  if (sub === 'milestone-check') {
    // --milestone: a past (archived) or other milestone; --phase: the scope that owns the phase.
    const { entry, error: mErr } = milestoneEntry();
    if (mErr) return fail(mErr);
    const sc = entry ? { ws: entry.ws, dir: entry.scope } : flags.phase !== undefined ? scopeFor(flags.phase) : { ws: P.ws, dir: planDir };
    const r = milestoneStatus(d, sc.dir, stateDir, rootPlanDir, root, entry, sc.ws).report;
    return emit(r, Object.entries(r).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v && typeof v === 'object' ? Object.entries(v).map(([a, b]) => `${a}=${b}`).join(' ') : v}`).join('\n'));
  }

  if (sub === 'audit') {
    if (flags.phase === undefined) return fail('audit requires --phase N');
    const ph = planning.normPhase(flags.phase);
    const { entry, error: mErr } = milestoneEntry();
    if (mErr) return fail(mErr);
    // The phase dir: in --milestone's archive, else in the scope that owns the phase, else in the
    // one milestone (live or archived) that holds it.
    let at = null;
    if (entry) {
      if (!entry.dirs[ph]) return fail(`phase ${flags.phase} has no dir in milestone ${flags.milestone}`);
      at = { dir: entry.dirs[ph], ws: entry.ws, milestone: label(entry) };
    } else {
      const sc = scopeFor(ph);
      const own = ph && planning.findPhaseDir(d, sc.dir, ph);
      const held = ph ? index().milestonesFor(ph).filter((m) => m.dirs[ph]) : [];
      if (own) at = { dir: own.dir, ws: sc.ws };
      else if (held.length === 1) at = { dir: held[0].dirs[ph], ws: held[0].ws, milestone: label(held[0]) };
    }
    const r = { ...auditPhase(d, planDir, flags.phase, { dir: at ? at.dir : null, root: rootPlanDir }), ...(at && at.ws ? { ws: at.ws } : {}), ...(at && at.milestone ? { milestone: at.milestone } : {}) };
    const text = [
      `phase ${r.phase}: ${r.plans} plans, ${r.total_tasks ?? '?'} tasks, ${r.waves} waves, quick_eligible=${r.quick_eligible}`,
      ...r.per_plan.map((p) => `  ${p.id} wave ${p.wave} tasks ${p.tasks} files ${p.files}`),
      ...r.merge_candidates.map((g) => `  merge candidate (${g.reason}): ${g.plans.join(' + ')} = ${g.tasks} tasks`),
    ].join('\n');
    return emit(r, text);
  }

  if (sub === 'calibrate') {
    if (flags.since !== undefined && Number.isNaN(Date.parse(flags.since))) return fail('--since must be an ISO date');
    const m = cal.measure(d, P.mainRoot, { since: flags.since, rootPlanDir, rows: ledger.readLedger(d, stateDir) });
    const c = m.calibration;
    // --out writes elsewhere (e.g. a scratch dir) instead of the project's calibration.json.
    if (flags.out) {
      const file = path.resolve(flags.out);
      cal.writeCalibration(d, file, c);
      return emit(c, textCalibration(c, file));
    }
    const file = cal.calibrationPath(stateDir);
    const { kept } = cal.saveCalibration(d, stateDir, m);
    // The project's calibration is musk state like the ledger: committed where it was written.
    const commit = commitMusk(d, P, 'docs(musk): calibration');
    const f = paths.foreignDirty(d, P);
    const text = textCalibration(c, file) + (kept ? `\n${keptText(c, flags.since)}` : '') + (commit.ok ? '' : ` (musk files not committed: ${verdictText(commit)})`) + (f ? `\n${foreignLine(f)}` : '');
    return emit({ ...c, ...(kept ? { kept } : {}), commit, ...(f ? { foreign_dirty: f } : {}) }, text);
  }

  // stats; `record` is the verify:post step (`stats --record` before 0.5.3: a manifest command
  // may not carry flags, so that form was rejected by conforming hosts).
  if (sub === 'record') flags.record = true;
  let calibration = cal.readCalibration(d, stateDir);
  let fresh = null; // this run's own measurement, the only one a snapshot records
  let kept = false;
  const rows = ledger.readLedger(d, stateDir);
  if (flags.record) {
    // [inferred] verify:post refreshes calibration first so the snapshot measures the phase that
    // just finished; it costs CPU seconds, not model tokens.
    const m = cal.measure(d, P.mainRoot, { rootPlanDir, rows });
    fresh = m.calibration;
    ({ calibration, kept } = cal.saveCalibration(d, stateDir, m));
  }
  const { entry, error: mErr } = milestoneEntry();
  if (mErr) return fail(mErr);
  const ph = flags.phase !== undefined ? planning.normPhase(flags.phase) : null;
  // The phase's scope: --milestone's, --workstream's, else where the phase lives (verify:post runs
  // without --ws).
  const wsScope = !entry && ph && wsFlag !== undefined ? index().scopes.find((s) => (s.ws || '') === wsFlag) : null;
  const sc = entry ? { ws: entry.ws, dir: entry.scope, milestone: label(entry) }
    : wsScope ? { ws: wsScope.ws, dir: wsScope.dir, milestone: index().current(wsScope.ws, ph) }
      : ph ? phaseHome(ph) : { ws: P.ws, dir: planDir, milestone: null };
  const opts = {
    phase: flags.phase, place, keyOf,
    ...(ph ? { key: scopes.key(sc.ws, ph), match: (r) => scopes.phaseMatch(index(), r, ph, sc.ws, sc.milestone) } : {}),
    ...(entry ? { milestone: label(entry), ws: entry.ws || null, keys: new Set(entry.phases.map((p) => scopes.key(entry.ws, p))) } : {}),
    ...(!entry && wsFlag !== undefined ? { ws: wsFlag || null } : {}),
  };
  const s = computeStats(d, rows, calibration, opts);
  if (flags.record) {
    // A snapshot keeps one phase's cost. verify:post also runs from milestone-level commands, which
    // have no phase, and STATE.md's current one can be another: without a phase there is no row.
    if (ph) {
      const snap = snapshotRow(s, auditPhase(d, sc.dir, ph), fresh, now(), { ws: sc.ws, milestone: sc.milestone });
      ledger.withLock(d, stateDir, () => ledger.append(d, stateDir, snap));
    }
    // The verify:post step runs this with --raw into the orchestrator's context on every phase,
    // so it prints one line whatever the output mode.
    const pending = ledger.cuts(rows).filter((c) => c.unreviewed).length;
    const due = dueStep(d, sc.dir, s.phase, stateDir, rootPlanDir);
    let line = `musk: net ${fmtQ(s.net)}` + (pending ? `; ${pending} inferred cut(s) unreviewed` : '');
    if (due) line += `. NEXT STEP for the user: ${due.skill} (${due.why}). List it in the next steps you show.`;
    else if (pending) line += ', reviewed by /gsd-musk-retro at milestone end';
    if (!ph) line += flags.phase ? `; ${flags.phase} is not a phase number, so no snapshot` : '; no phase given, so no snapshot: pass --phase <N>';
    if (kept) line += `; ${keptText(fresh)}`;
    // verify:post: commit this phase's measurements with the rest of the phase's docs.
    const c = commitMusk(d, P, ph ? `docs(musk): phase ${ph} measurements` : 'docs(musk): calibration');
    if (!c.ok) line += ` (musk files not committed: ${verdictText(c)})`;
    const f = paths.foreignDirty(d, P);
    if (f) line += `; uncommitted musk files in ${f.checkout} (${f.files.length}): commit them from that checkout`;
    d.stdout(line + '\n');
    return;
  }
  return emit(s, textStats(s));
}

module.exports = { routeMuskCommand, parseArgs, commitVerdict };

if (require.main === module) {
  // Standalone: node musk-router.cjs <sub> [...] [--cwd <project>]
  const argv = process.argv.slice(2);
  let cwd = process.cwd();
  const i = argv.indexOf('--cwd');
  if (i !== -1) { cwd = path.resolve(argv[i + 1]); argv.splice(i, 2); }
  try {
    routeMuskCommand({ args: ['musk', ...argv], cwd });
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exitCode = 1;
  }
}
