'use strict';

// Append-only rows: cut, reinstate, confirm, attribute, pass, snapshot.

const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const { normPhase } = require('./planning.cjs');

const UNITS = {
  scope: ['milestone-phase', 'req', 'criterion', 'feature'],
  impl: ['task', 'file', 'dep', 'flag', 'abstraction', 'layer', 'test', 'doc'],
  ceremony: ['lean-lane', 'reroute-quick', 'reroute-fast', 'plan-merge', 'phase-merge', 'step-skip'],
};
const STATUSES = ['applied', 'proposed', 'rejected'];

function ledgerPath(planDir) {
  return path.join(planDir, 'musk', 'ledger.jsonl');
}

function readLedger(deps, planDir) {
  let text;
  try { text = deps.fs.readFileSync(ledgerPath(planDir), 'utf8'); } catch { return []; }
  const rows = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try { rows.push(JSON.parse(line)); } catch { /* a torn line is skipped, never fatal */ }
  }
  return rows;
}

// merge=union keeps both branches' ledger rows; .gitignore keeps the lock files out of commits.
function ensureDir(deps, planDir) {
  const dir = path.join(planDir, 'musk');
  deps.fs.mkdirSync(dir, { recursive: true });
  for (const [f, text] of [['.gitattributes', 'ledger.jsonl merge=union\n'], ['.gitignore', '.ledger.lock*\n']]) {
    if (!deps.fs.existsSync(path.join(dir, f))) deps.fs.writeFileSync(path.join(dir, f), text);
  }
  return dir;
}

// A torn last line must not swallow this row: start on a fresh line.
function append(deps, planDir, row) {
  ensureDir(deps, planDir);
  const file = ledgerPath(planDir);
  let sep = '';
  try {
    const { size } = deps.fs.statSync(file);
    if (size > 0) {
      const fd = deps.fs.openSync(file, 'r');
      try {
        const b = Buffer.alloc(1);
        deps.fs.readSync(fd, b, 0, 1, size - 1);
        if (b[0] !== 0x0a) sep = '\n';
      } finally { deps.fs.closeSync(fd); }
    }
  } catch { /* no ledger yet */ }
  deps.fs.appendFileSync(file, sep + JSON.stringify(row) + '\n');
}

// Makes read, id allocation and append atomic. Synchronous: gsd-tools rejects async routers.
// Age alone never proves a holder dead: reclaim only when its pid is gone on this host, or after
// FOREIGN_STALE_MS for another host or unreadable owner.
const LOCK_WAIT_MS = 10000;
const FOREIGN_STALE_MS = 10 * 60 * 1000;

function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

// `id` names this exact lock instance.
function readLock(deps, lock) {
  const st = deps.fs.statSync(lock);
  let owner = null;
  try { owner = JSON.parse(deps.fs.readFileSync(lock, 'utf8')); } catch { /* directory, torn or empty */ }
  if (!owner || typeof owner.token !== 'string') owner = null;
  return { id: owner ? owner.token : `stat:${st.ino}:${st.mtimeMs}:${st.size}`, owner, mtimeMs: st.mtimeMs };
}

function lockIsStale(deps, info, me) {
  const o = info.owner;
  if (o && o.host === me.host) return Number.isInteger(o.pid) && o.pid !== me.pid && !(deps.pidAlive || pidAlive)(o.pid);
  const since = o && Number.isFinite(Date.parse(o.ts)) ? Date.parse(o.ts) : info.mtimeMs;
  return Date.now() - since > FOREIGN_STALE_MS;
}

function reclaim(deps, lock, judged, token) {
  const moved = `${lock}.stale-${token}`;
  try { deps.fs.renameSync(lock, moved); } catch { return false; /* gone or taken meanwhile */ }
  let got;
  try { got = readLock(deps, moved); } catch { got = null; }
  if (got && got.id === judged) { deps.fs.rmSync(moved, { recursive: true, force: true }); return true; }
  // Put a newer holder's lock back unless yet another has appeared.
  try {
    const content = deps.fs.readFileSync(moved, 'utf8');
    deps.fs.writeFileSync(lock, content, { flag: 'wx' });
  } catch { /* not a file, or a newer lock exists */ }
  deps.fs.rmSync(moved, { recursive: true, force: true });
  return false;
}

function withLock(deps, planDir, fn) {
  const dir = ensureDir(deps, planDir);
  const lock = path.join(dir, '.ledger.lock');
  const me = {
    pid: deps.pid || process.pid,
    host: (deps.hostname || os.hostname)(),
    token: crypto.randomBytes(12).toString('hex'),
  };
  const start = Date.now();
  for (;;) {
    try {
      deps.fs.writeFileSync(lock, JSON.stringify({ ...me, ts: new Date().toISOString() }), { flag: 'wx' });
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    let info;
    try { info = readLock(deps, lock); } catch { continue; /* released meanwhile */ }
    if (lockIsStale(deps, info, me) && reclaim(deps, lock, info.id, me.token)) continue;
    if (Date.now() - start > LOCK_WAIT_MS) {
      const o = info.owner;
      throw new Error(`ledger lock busy: ${lock}${o ? ` (held by pid ${o.pid} on ${o.host} since ${o.ts}; delete it if that process is not musk)` : ''}`);
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
  }
  try { return fn(); } finally {
    try { if (readLock(deps, lock).id === me.token) deps.fs.rmSync(lock, { force: true }); } catch { /* gone */ }
  }
}

// The lock serialises only one checkout: linked worktrees add a random suffix (M-0007-3fa9c1). Two
// branches or clones can still share a number; cuts() tells them apart.
function nextId(rows, { suffix = null } = {}) {
  let max = 0;
  for (const r of rows) {
    const m = r.type === 'cut' && String(r.id || '').match(/^M-(\d+)(?:-[0-9a-z]+)?$/);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `M-${String(max + 1).padStart(4, '0')}${suffix ? `-${suffix}` : ''}`;
}

function idSuffix(deps) {
  return (deps.randomBytes || crypto.randomBytes)(3).toString('hex');
}

function parsePhase(v) {
  if (v === undefined || v === null) return {};
  const q = String(v).match(/^quick(?::(\S+))?$/);
  if (q) return q[1] ? { phase: 'quick', quick: q[1] } : { phase: 'quick' };
  return { phase: normPhase(v) || String(v) };
}

function where(row, { ws, milestone } = {}) {
  if (ws) row.ws = ws;
  if (milestone) row.milestone = milestone;
  return row;
}

function buildCut(rows, opts, ts, { suffix = null, at = {} } = {}) {
  const cls = opts.class;
  if (!UNITS[cls]) return { error: `--class must be one of ${Object.keys(UNITS).join('|')}` };
  if (!UNITS[cls].includes(opts.unit)) return { error: `--unit for class ${cls} must be one of ${UNITS[cls].join('|')}` };
  if (!opts.ref) return { error: '--ref is required' };
  if (!opts.reason) return { error: '--reason is required' };
  const status = opts.status || 'applied';
  if (!STATUSES.includes(status)) return { error: `--status must be one of ${STATUSES.join('|')}` };
  const qty = opts.qty === undefined ? 1 : Number(opts.qty);
  if (!Number.isInteger(qty) || qty < 1) return { error: '--qty must be a positive integer' };
  const row = { id: nextId(rows, { suffix }), ts, type: 'cut', class: cls, unit: opts.unit, ref: opts.ref, reason: opts.reason };
  if (opts.phase !== undefined) Object.assign(row, parsePhase(opts.phase));
  where(row, at);
  if (opts.point) row.point = opts.point;
  row.status = status;
  row.qty = qty;
  row.inferred = Boolean(opts.inferred);
  return { row };
}

function buildReinstate(rows, id, reason, ts) {
  if (!id) return { error: 'usage: musk reinstate <id> --reason <text>' };
  if (!reason) return { error: '--reason is required' };
  const cut = findCut(cuts(rows), id);
  if (!cut) return { error: `no cut with id ${id}` };
  if (cut.reinstated) return { error: `${id} is already reinstated` };
  return { row: { id, cut: cutHash(cut), ts, type: 'reinstate', reason } };
}

function buildConfirm(rows, id, reason, ts) {
  if (!id) return { error: 'usage: musk confirm <id>... [--reason <text>]' };
  const cut = findCut(cuts(rows), id);
  if (!cut) return { error: `no cut with id ${id}` };
  if (cut.reinstated) return { error: `${id} is reinstated; nothing to confirm` };
  return { row: { id, cut: cutHash(cut), ts, type: 'confirm', reason: reason || 'confirmed by the user' } };
}

// Places a cut in a milestone and workstream after the fact, since phase numbers repeat across
// milestones.
function buildAttribute(rows, id, milestone, ws, ts) {
  if (!id) return { error: 'usage: musk attribute <id>... --milestone <version> [--ws <name>]' };
  if (!milestone) return { error: '--milestone is required' };
  const cut = findCut(cuts(rows), id);
  if (!cut) return { error: `no cut with id ${id}` };
  return { row: { id, cut: cutHash(cut), ts, type: 'attribute', milestone, ws: ws || null } };
}

const cutHash = (c) => crypto.createHash('sha256').update(`${c.ts}|${c.ref}`).digest('hex').slice(0, 4);
const derivedId = (c) => `${c.duplicate_of || c.id}~${cutHash(c)}`;

// `hash` (a follow-up row's `cut`) picks among cuts sharing an id.
function findCut(folded, id, hash = null) {
  const own = hash && folded.find((c) => (c.duplicate_of || c.id) === id && cutHash(c) === hash);
  if (own) return own;
  return folded.find((c) => c.id === id) || (/~/.test(String(id)) ? folded.find((c) => derivedId(c) === id) : null) || null;
}

// `unreviewed`: applied without approval, neither confirmed nor reinstated. A `confirmed` field or
// a cleared `inferred` flag also reads as confirmed.
// merge=union can keep two cuts under one id: the first keeps it, later ones get a content-derived
// id (`M-0008~3fa9`), stable under any line order. A follow-up row without `cut` means the first.
function cuts(rows) {
  const byId = new Map();
  for (const r of rows) {
    if (r.type === 'cut' && r.id) {
      const held = byId.get(r.id);
      const id = !held ? r.id : held.ts === r.ts && held.ref === r.ref ? null : derivedId(r);
      if (id && !byId.has(id)) {
        byId.set(id, { ...r, id, ...(held ? { duplicate_of: r.id } : {}), qty: Number(r.qty) || 1, reinstated: false, confirmed: Boolean(r.confirmed) });
      }
      continue;
    }
    if (!['confirm', 'attribute', 'reinstate'].includes(r.type)) continue;
    const c = findCut([...byId.values()], r.id, r.cut);
    if (!c) continue;
    if (r.type === 'confirm') {
      c.confirmed = true;
      c.confirm_reason = r.reason || null;
    } else if (r.type === 'attribute') {
      c.milestone = r.milestone;
      if (r.ws) c.ws = r.ws; else delete c.ws;
      c.attributed = true;
    } else {
      c.reinstated = true;
      c.reinstate_reason = r.reason || null;
      c.reinstate_ts = r.ts || null;
    }
  }
  const out = [...byId.values()];
  for (const c of out) c.unreviewed = Boolean(c.inferred) && c.status === 'applied' && !c.confirmed && !c.reinstated;
  return out;
}

// Records that the subtraction pass ran, cuts or not.
function buildPass(opts, ts, at = {}) {
  const phase = normPhase(opts.phase);
  if (!phase) return { error: 'pass requires --phase N' };
  return { row: where({ ts, type: 'pass', phase, point: opts.point || 'discuss:pre' }, at) };
}

// A pass row, or a discuss:pre cut or lean-lane reroute. Rows of another workstream or of an
// earlier milestone's same-numbered phase do not count.
function passRecorded(rows, phase, ws, wsOf, isOther = () => false) {
  const want = normPhase(phase);
  const mine = (r) => {
    if (isOther(r)) return false;
    if (ws === undefined) return true;
    const rw = r.ws || (wsOf ? wsOf(r) : null) || null;
    return rw === (ws || null) || (!r.ws && !rw);
  };
  return rows.some((r) => normPhase(r.phase) === want && mine(r) && (
    r.type === 'pass'
    || (r.type === 'cut' && (r.point === 'discuss:pre' || /^(reroute-|lean-lane$)/.test(r.unit)))));
}

module.exports = { UNITS, STATUSES, ledgerPath, readLedger, append, withLock, nextId, idSuffix, parsePhase, buildCut, buildReinstate, buildConfirm, buildAttribute, buildPass, passRecorded, cuts };
