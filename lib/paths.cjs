'use strict';

// Planning reads follow the checkout and GSD_WORKSTREAM. musk state lives in .planning/musk of the
// checkout (a worktree without .planning uses the main one). Transcripts are read for the main
// checkout.

const path = require('node:path');
const { execFileSync } = require('node:child_process');

// A project in a repo subfolder maps to that subfolder of the main checkout, never the repo root,
// which may be another project.
function gitInfo(deps, cwd) {
  let out;
  try {
    out = (deps.git || defaultGit)(cwd, ['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir', '--show-prefix']);
  } catch { return { main: cwd, linked: false }; }
  const [gitDir, common, prefix = ''] = String(out || '').split('\n').map((s) => s.trim());
  if (!common || path.basename(common) !== '.git') return { main: cwd, linked: false }; // Bare repo or unusual layout.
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

// No path tricks.
function envWorkstream(deps) {
  const ws = String((deps.env || process.env).GSD_WORKSTREAM || '').trim();
  return ws && !/[/\\]|\.\./.test(ws) ? ws : null;
}

function planningDir(deps, cwd) {
  const ws = envWorkstream(deps);
  const base = path.join(cwd, '.planning');
  return ws ? path.join(base, 'workstreams', ws) : base;
}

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

// Uncommitted musk files in the main checkout, seen from a linked worktree; advisory, never
// committed from here. Lock files are a live writer.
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
    if (/^[RC]/.test(e)) i++; // The rename source follows.
    const f = e.slice(3 + Math.max(0, e.slice(3).indexOf('.planning/musk/'))); // git prints it from the repo root.
    if (!/(^|\/)\.ledger\.lock/.test(f)) files.push(f);
  }
  return files.length ? { checkout: P.mainRoot, files: files.sort() } : null;
}

module.exports = { gitInfo, mainRoot, planningDir, resolve, foreignDirty };
