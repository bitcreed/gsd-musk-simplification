'use strict';

// The planning scopes of one project and the milestones they hold. The root .planning/ is one
// scope; each live workstream (.planning/workstreams/<ws>/) is another, and so is each archived
// workstream milestone (.planning/milestones/ws-<ws>-<YYYY-MM-DD>/, its phases under
// milestones/<v>-phases/). Phase numbers repeat across scopes, so a phase outside the root is
// keyed `<ws>:<N>`; a root phase keeps its bare `N`. Unknown -> null, never throw.

const path = require('node:path');
const P = require('./planning.cjs');

const ARCHIVE = /^ws-(.+)-(\d{4}-\d{2}-\d{2})$/;
const VERSIONED = /^(v\d+(?:\.\d+)*)-(ROADMAP\.md|phases|quick)$/;
const QUICK_REF = /^(\d{6}-[a-z0-9]{3})\b/;

const isDir = (deps, p) => { try { return deps.fs.statSync(p).isDirectory(); } catch { return false; } };
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const backlog = (p) => Number(p.split('.')[0]) >= 999;
const label = (m) => (m ? m.version || m.slug || null : null);

// Phase key: `<ws>:<N>` in a workstream, `N` at the root.
function key(ws, phase) {
  if (!phase) return null;
  return ws ? `${ws}:${phase}` : phase;
}

function cmpVersion(a, b) {
  const pa = String(a).replace(/^v/, '').split('.').map(Number);
  const pb = String(b).replace(/^v/, '').split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? -1) - (pb[i] ?? -1);
    if (d) return d;
  }
  return 0;
}

// [{ ws, dir, live, archived? }]: the root first, then live workstreams, then archived ones. An
// archived `ws-<name>-<date>` dir belongs to workstream <name>.
function scopes(deps, rootPlanDir) {
  const out = [{ ws: null, dir: rootPlanDir, live: true }];
  for (const n of P.list(deps, path.join(rootPlanDir, 'workstreams')).sort()) {
    const dir = path.join(rootPlanDir, 'workstreams', n);
    if (!/[/\\]|\.\./.test(n) && isDir(deps, dir)) out.push({ ws: n, dir, live: true });
  }
  for (const n of P.list(deps, path.join(rootPlanDir, 'milestones')).sort()) {
    const m = n.match(ARCHIVE);
    const dir = path.join(rootPlanDir, 'milestones', n);
    if (m && isDir(deps, dir)) out.push({ ws: m[1], dir, live: false, archived: m[2] });
  }
  return out;
}

// A live scope owns a phase it has a dir for under phases/, or that its ROADMAP.md lists.
function liveOwns(deps, dir, phase) {
  const want = P.normPhase(phase);
  if (!want) return false;
  if (P.phaseDirs(deps, dir).some((d) => !d.archived && d.phase === want)) return true;
  return P.strictPhases(P.read(deps, path.join(dir, 'ROADMAP.md'))).has(want);
}

// The scope a phase command works on. gsd-core runs step hooks without --ws, so GSD_WORKSTREAM may
// come from a stale pointer: its dir when it owns the phase, else the one live scope that does,
// else GSD_WORKSTREAM (or the root) as before. -> { ws, dir }
function phaseScope(deps, R, phase) {
  const env = { ws: R.ws || null, dir: R.planDir };
  const ph = P.normPhase(phase);
  if (!ph || liveOwns(deps, env.dir, ph)) return env;
  const owners = scopes(deps, R.rootPlanDir).filter((s) => s.live && s.dir !== env.dir && liveOwns(deps, s.dir, ph));
  return owners.length === 1 ? { ws: owners[0].ws, dir: owners[0].dir } : env;
}

// Milestone name from the first heading or bullet that names the version.
function nameFrom(text, v) {
  if (!text || !v) return null;
  const re = new RegExp(`\\b${esc(v)}\\b`);
  const line = text.split(/\r?\n/).find((l) => re.test(l) && /^(#{1,4}\s|\s*[-*]\s|\*\*)/.test(l));
  if (!line) return null;
  return line.replace(/^[\s\-*#]+/, '').replace(/^Roadmap:\s*/i, '').replace(/[\p{Extended_Pictographic}️]/gu, '').replace(/\*\*/g, '')
    .replace(re, '').trim().replace(/^Milestone\s*:\s*/i, '').replace(/^[-–—:]\s*/, '').replace(/\s(?:--|[-–—])\s.*$/, '').replace(/\(.*$/, '').trim() || null;
}

function phaseDirMap(deps, base) {
  const dirs = {};
  for (const n of P.list(deps, base)) {
    const m = n.match(/^(\d+(?:\.\d+)*)-/);
    if (m && isDir(deps, path.join(base, n))) dirs[P.normPhase(m[1])] = path.join(base, n);
  }
  return dirs;
}

// A scope's milestones: { version, name, slug, ws, scope, live, roadmap, phases, dirs, quickDir }.
// Archived ones come from milestones/<v>-ROADMAP.md, <v>-phases/ and <v>-quick/. Many archived
// roadmaps (and some phase archives) are cumulative copies, so a milestone's members are its phase
// dirs (else the phases its roadmap lists) less the phases an earlier milestone already holds,
// unless that leaves none (numbering restarted). A live scope adds its current milestone, less the
// phases it has archived; a phase whose name differs from the archived one of its number is a new
// phase (numbering restarted) and stays.
function scopeMilestones(deps, s) {
  const base = path.join(s.dir, 'milestones');
  const byV = new Map();
  for (const n of P.list(deps, base)) {
    const m = n.match(VERSIONED);
    if (!m) continue;
    const e = byV.get(m[1]) || {};
    byV.set(m[1], e);
    e[m[2] === 'ROADMAP.md' ? 'roadmap' : m[2]] = path.join(base, n);
  }
  const out = [];
  const claimed = new Set();
  for (const v of [...byV.keys()].sort(cmpVersion)) {
    const e = byV.get(v);
    const dirs = e.phases ? phaseDirMap(deps, e.phases) : {};
    const text = e.roadmap ? P.read(deps, e.roadmap) : null;
    const cand = (Object.keys(dirs).length ? Object.keys(dirs) : [...P.strictPhases(text)]).filter((p) => !backlog(p));
    const own = cand.filter((p) => !claimed.has(p));
    const phases = (own.length ? own : cand).sort(P.cmpPhase);
    phases.forEach((p) => claimed.add(p));
    out.push({ version: v, name: nameFrom(text, v), ws: s.ws, scope: s.dir, live: false, roadmap: e.roadmap || null, phases, dirs, quickDir: e.quick || null });
  }
  const current = () => {
    const cm = P.currentMilestone(deps, s.dir);
    if (!cm.version && !cm.name) return null;
    const dirs = {};
    for (const p of cm.phases) { const d = P.findPhaseDir(deps, s.dir, p); if (d && !d.archived) dirs[p] = d.dir; }
    const name = cm.name || nameFrom(P.read(deps, path.join(s.dir, 'ROADMAP.md')), cm.version);
    return { version: cm.version, name, ws: s.ws, scope: s.dir, roadmap: path.join(s.dir, 'ROADMAP.md'), phases: cm.phases, dirs, quickDir: null, notes: cm.notes };
  };
  if (!s.live) {
    // An archive whose phases stayed in phases/: one milestone, the one its ROADMAP/STATE name.
    const loose = phaseDirMap(deps, path.join(s.dir, 'phases'));
    if (!out.length) { const c = current(); if (c) out.push({ ...c, live: false, phases: c.phases.length ? c.phases : Object.keys(loose).sort(P.cmpPhase), dirs: { ...loose, ...c.dirs } }); }
    else if (out.length === 1 && Object.keys(loose).length) {
      const m = out[0];
      for (const [p, d] of Object.entries(loose)) { if (!m.dirs[p]) m.dirs[p] = d; if (!m.phases.includes(p)) m.phases.push(p); }
      m.phases.sort(P.cmpPhase);
    }
  } else {
    const c = current();
    if (c && !(c.version && byV.has(c.version))) {
      const listed = P.currentPhases(P.read(deps, c.roadmap));
      const past = out.map((m) => ({ dirs: m.dirs, listed: P.roadmapPhases(m.roadmap && P.read(deps, m.roadmap)) }));
      const titles = (map, p) => [...((map.get(p) || {}).titles || [])];
      const renumbered = (p) => {
        const now = titles(listed, p);
        if (!now.length && c.dirs[p]) now.push(P.dirTitle(c.dirs[p]));
        const then = past.flatMap((m) => [...titles(m.listed, p), ...(m.dirs[p] ? [P.dirTitle(m.dirs[p])] : [])]);
        return now.length > 0 && then.length > 0 && !now.some((a) => then.some((b) => P.sameName(a, b)));
      };
      const phases = c.phases.filter((p) => !claimed.has(p) || renumbered(p));
      if (!(c.phases.length && !phases.length)) out.push({ ...c, live: true, phases });
    }
  }
  for (const m of out) m.slug = P.slugify(m.version || m.name);
  return out;
}

// Everything musk needs to place a phase, quick task or ledger row in its scope and milestone.
function buildIndex(deps, rootPlanDir) {
  const list = scopes(deps, rootPlanDir);
  const byWs = new Map(); // ws ('' = root) -> { strict, loose, scopes }
  let milestones = [];
  for (const s of list) {
    const k = s.ws || '';
    const e = byWs.get(k) || { strict: new Set(), loose: new Set(), scopes: [] };
    byWs.set(k, e);
    e.scopes.push(s);
    for (const d of P.phaseDirs(deps, s.dir)) e.strict.add(d.phase);
    const roadmaps = [path.join(s.dir, 'ROADMAP.md')].concat(
      P.list(deps, path.join(s.dir, 'milestones')).filter((f) => /ROADMAP\.md$/.test(f)).map((f) => path.join(s.dir, 'milestones', f)));
    for (const f of roadmaps) for (const p of P.strictPhases(P.read(deps, f))) e.strict.add(p);
    for (const p of P.knownPhases(deps, s.dir)) e.loose.add(p);
    milestones.push(...scopeMilestones(deps, s));
  }
  // [inferred] A root roadmap that lists a workstream's milestone as current (its 🚧 bullet) does
  // not hold it: the live workstream with that version does.
  const wsLive = new Set(milestones.filter((m) => m.live && m.ws && m.version).map((m) => m.version));
  milestones = milestones.filter((m) => !(m.live && !m.ws && m.version && wsLive.has(m.version)));
  const all = new Set();
  for (const e of byWs.values()) { e.strict.forEach((p) => all.add(p)); e.loose.forEach((p) => all.add(p)); }

  const known = (ws) => {
    const e = byWs.get(ws || '');
    return e ? new Set([...e.strict, ...e.loose]) : null;
  };
  // Scopes (ws, '' = root) that own a phase: by dirs and roadmap listings, else by any mention.
  const owners = (phase) => {
    const out = [...byWs.entries()].filter(([, e]) => e.strict.has(phase)).map(([k]) => k);
    return out.length ? out : [...byWs.entries()].filter(([, e]) => e.loose.has(phase)).map(([k]) => k);
  };
  const sameWs = (m, ws) => (m.ws || null) === (ws || null);
  // Milestones holding a phase; `ws` undefined matches every scope.
  const milestonesFor = (phase, ws) => milestones.filter((m) => m.phases.includes(phase) && (ws === undefined || sameWs(m, ws)));
  // Milestones matching --milestone: by version, else by slug.
  const find = (v, ws) => {
    const want = String(v || '').trim();
    const hit = milestones.filter((m) => m.version === want || m.slug === P.slugify(want));
    return ws === undefined ? hit : hit.filter((m) => sameWs(m, ws));
  };
  // The milestone a new row in scope `ws` belongs to: the one holding the phase (the live one
  // first), else the scope's current milestone.
  const current = (ws, phase) => {
    const mine = milestones.filter((m) => sameWs(m, ws));
    const live = mine.find((m) => m.live) || null;
    if (phase) {
      const hit = mine.filter((m) => m.phases.includes(phase));
      if (hit.length) return label(hit.find((m) => m.live) || (hit.length === 1 ? hit[0] : null));
    }
    return label(live);
  };
  // Where quick task <id> ran: its quick/<id>-* dir in a live scope, an archive, or <v>-quick/.
  const quickSeen = new Map();
  const quick = (id) => (!id ? null : quickSeen.has(id) ? quickSeen.get(id) : quickSeen.set(id, findQuick(id)).get(id));
  const findQuick = (id) => {
    const has = (dir) => P.list(deps, dir).some((n) => n === id || n.startsWith(`${id}-`));
    for (const s of list) {
      const mine = milestones.filter((m) => m.scope === s.dir);
      const inV = mine.find((m) => m.quickDir && has(m.quickDir));
      if (inV) return { ws: s.ws, milestone: label(inV) };
      if (!has(path.join(s.dir, 'quick'))) continue;
      const pick = s.live ? mine.find((m) => m.live) : mine.slice().sort((a, b) => cmpVersion(b.version || '', a.version || ''))[0];
      return { ws: s.ws, milestone: label(pick) };
    }
    return null;
  };
  // A phase key for (phase, ws): ws-qualified when the ws is known, else by the one owning scope.
  // A phase several scopes own stays bare (`ambiguous`); one no scope knows is dropped (null).
  const keyFor = (phase, ws) => {
    if (!phase) return { key: null };
    if (ws && byWs.has(ws)) return { key: known(ws).has(phase) ? key(ws, phase) : null };
    const o = owners(phase);
    if (o.length === 1) return { key: key(o[0], phase) };
    if (o.length > 1) return { key: phase, ambiguous: true };
    return { key: all.has(phase) ? phase : null };
  };
  return { scopes: list, byWs, all, known, owners, milestones, milestonesFor, find, current, quick, keyFor };
}

// Scope and milestone of a ledger row (or a folded cut): { ws, milestone, quick?, ambiguous? }.
// A recorded (or `attribute`d) milestone wins. A quick cut follows its quick dir (the id from
// `quick`, else the `<id>: ` prefix older rows put in `ref`). An older row's phase gives its
// milestone when exactly one milestone holds that phase; several make it `ambiguous`.
function place(index, row) {
  const ws = row.ws || null;
  if (row.milestone) {
    const hit = index.find(row.milestone, row.ws === undefined ? undefined : ws);
    return { ws: row.ws !== undefined ? ws : (hit.length === 1 ? hit[0].ws || null : null), milestone: row.milestone };
  }
  if (row.phase === 'quick') {
    const id = row.quick || (String(row.ref || '').match(QUICK_REF) || [])[1] || null;
    const q = id ? index.quick(id) : null;
    return q ? { ws: q.ws || null, milestone: q.milestone, quick: id } : { ws, milestone: null, quick: id };
  }
  const ph = P.normPhase(row.phase);
  if (!ph) return { ws, milestone: null };
  const cands = index.milestonesFor(ph, ws ? ws : undefined);
  if (cands.length === 1) return { ws: cands[0].ws || null, milestone: label(cands[0]) };
  if (cands.length > 1) return { ws, milestone: null, ambiguous: cands.map((m) => (m.ws ? `${m.ws}:${label(m)}` : label(m))) };
  const o = ws ? [ws] : index.owners(ph);
  return { ws: ws || (o.length === 1 ? o[0] || null : null), milestone: null };
}

// Does a row for phase `ph` of scope `ws` belong to another milestone than `milestone`, one that had
// a phase of the same number? A recorded milestone that holds no such phase (renamed since, an
// interim release) decides nothing.
function otherMilestone(index, row, ph, ws, milestone) {
  const m = milestone && place(index, row).milestone;
  return Boolean(m) && m !== milestone && index.find(m, ws || null).some((x) => x.phases.includes(ph));
}

// Is a row about phase `ph` of scope `ws` in `milestone` (null when unknown)? 'yes', 'maybe' (the
// phase number is several scopes' or milestones', this one's among them) or null.
function phaseMatch(index, row, ph, ws, milestone) {
  if (P.normPhase(row.phase) !== ph) return null;
  const at = place(index, row);
  if (at.ambiguous) {
    const here = (m) => (milestone ? m === (ws ? `${ws}:${milestone}` : milestone) : ws ? m.startsWith(`${ws}:`) : !m.includes(':'));
    return at.ambiguous.some(here) ? 'maybe' : null;
  }
  return (at.ws || null) === (ws || null) && !otherMilestone(index, row, ph, ws, milestone) ? 'yes' : null;
}

// The phase key of a placed row: ws-qualified, or bare at the root and when ambiguous.
function rowKey(index, row) {
  const ph = P.normPhase(row.phase);
  if (!ph) return row.phase || null;
  const pl = place(index, row);
  return pl.ambiguous && !row.ws ? ph : key(pl.ws, ph);
}

module.exports = { key, cmpVersion, scopes, liveOwns, phaseScope, buildIndex, place, otherMilestone, phaseMatch, rowKey, QUICK_REF };
