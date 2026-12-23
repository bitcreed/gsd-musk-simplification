'use strict';

// Where musk reads planning artifacts and where it keeps its own state.
//
// - Planning reads (ROADMAP, STATE, phases, config) follow the checkout and the workstream the
//   command runs in: <cwd>/.planning, or <cwd>/.planning/workstreams/<ws> when GSD_WORKSTREAM is
//   set (gsd-tools sets it from --ws or the active-workstream pointer).
// - musk state (ledger, calibration, milestone/retro markers) lives where GSD writes its own
//   planning docs: <cwd>/.planning/musk. A linked git worktree with a checked-out .planning keeps
//   its rows on its own branch, committed with the plans they justify and merged with them; only a
//   worktree without .planning falls back to the main checkout, as gsd-tools does.
// - Transcripts are read for the main checkout (the parent of `git rev-parse --git-common-dir`, or
//   the project's subfolder of it), whose project dir also covers its Claude Code worktrees.

const path = require('node:path');
const { execFileSync } = require('node:child_process');

// -> { main, linked }: main checkout (cwd outside git, in a bare repo or when main has no
// .planning) and whether cwd is a linked worktree (its git dir differs from the common dir). A
// project in a subfolder of its repo (cwd has its own .planning) is that subfolder of the main
// checkout, never the repo root, which may be another project.
function gitInfo(deps, cwd) {
  let out;
  try {
    out = (deps.git || defaultGit)(cwd, ['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir', '--show-prefix']);
  } catch { return { main: cwd, linked: false }; }
  const [gitDir, common, prefix = ''] = String(out || '').split('\n').map((s) => s.trim());
  if (!common || path.basename(common) !== '.git') return { main: cwd, linked: false }; // bare repo or unusual layout
  const linked = path.resolve(gitDir) !== path.resolve(common);
  const has = (dir) => deps.fs.existsSync(path.join(dir, '.planning'));
  const sub = prefix && has(cwd);
  if (sub && !linked) return { main: cwd, linked };
  const main = path.resolve(path.dirname(common), sub ? prefix : '');
  return { main: has(main) ? main : cwd, linked };
}

function mainRoot(deps, cwd) {
  return gitInfo(deps, cwd).main;
}

function defaultGit(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 });
}

// GSD_WORKSTREAM when it names a workstream dir (no path tricks), else null.
function envWorkstream(deps) {
  const ws = String((deps.env || process.env).GSD_WORKSTREAM || '').trim();
  return ws && !/[/\\]|\.\./.test(ws) ? ws : null;
}

function planningDir(deps, cwd) {
  const ws = envWorkstream(deps);
  const base = path.join(cwd, '.planning');
  return ws ? path.join(base, 'workstreams', ws) : base;
}

// { root, mainRoot, stateRoot, linked, ws, planDir, rootPlanDir, stateDir }: stateDir is the
// .planning dir that holds musk/, inside the checkout stateRoot; ws is GSD_WORKSTREAM's.
function resolve(deps, cwd) {
  const g = gitInfo(deps, cwd);
  const own = deps.fs.existsSync(path.join(cwd, '.planning'));
  const stateRoot = own ? cwd : g.main;
  return {
    root: cwd,
    mainRoot: g.main,
    stateRoot,
    linked: own && g.linked,
    ws: envWorkstream(deps),
    planDir: planningDir(deps, cwd),
    rootPlanDir: path.join(cwd, '.planning'),
    stateDir: path.join(stateRoot, '.planning'),
  };
}

// Uncommitted musk files in the main checkout, seen from a linked worktree with its own state:
// { checkout, files } or null. A command run in the other checkout writes there, and only a
// `musk commit` from there sweeps it up; this checkout's commit verdict must not hide that.
// Advisory: never committed from here. Lock files are a live writer, not orphaned state.
function foreignDirty(deps, P) {
  if (!P.linked || P.mainRoot === P.stateRoot) return null;
  let out;
  try {
    out = String((deps.git || defaultGit)(P.mainRoot, ['status', '--porcelain', '-z', '--untracked-files=all', '--', '.planning/musk']) || '');
  } catch { return null; }
  const files = [];
  const parts = out.split('\0');
  for (let i = 0; i < parts.length; i++) {
    const e = parts[i];
    if (e.length < 4) continue;
    if (/^[RC]/.test(e)) i++; // the rename source follows
    const f = e.slice(3 + Math.max(0, e.slice(3).indexOf('.planning/musk/'))); // git prints it from the repo root
    if (!/(^|\/)\.ledger\.lock/.test(f)) files.push(f);
  }
  return files.length ? { checkout: P.mainRoot, files: files.sort() } : null;
}

module.exports = { gitInfo, mainRoot, planningDir, resolve, foreignDirty };
