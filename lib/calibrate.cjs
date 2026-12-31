'use strict';

const path = require('node:path');
const { planIndex, reqsByPhase, cmpPhase, normPhase } = require('./planning.cjs');
const { ATTRIBUTION, transcriptDir, transcriptDirs, ancestorDirs, scan } = require('./transcripts.cjs');
const { buildIndex, key: phaseKey, place, rowKey, otherMilestone } = require('./scopes.cjs');

const MIN_SAMPLES = 5;

function quantile(sorted, q) {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function summary(values) {
  if (values.length < MIN_SAMPLES) return null;
  const s = values.slice().sort((a, b) => a - b);
  return {
    p25: Math.round(quantile(s, 0.25)), p50: Math.round(quantile(s, 0.5)), p75: Math.round(quantile(s, 0.75)),
    n: s.length, basis: 'harness',
  };
}

function fit(points) {
  const n = points.length;
  if (n < 2) return null;
  const mx = points.reduce((s, p) => s + p.x, 0) / n;
  const my = points.reduce((s, p) => s + p.y, 0) / n;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const p of points) { sxx += (p.x - mx) ** 2; sxy += (p.x - mx) * (p.y - my); syy += (p.y - my) ** 2; }
  if (sxx === 0) return null;
  const b = sxy / sxx;
  const a = my - b * mx;
  return { a: Math.round(a), b: Math.round(b), r2: syy ? Number(((sxy * sxy) / (sxx * syy)).toFixed(3)) : 1, n };
}

function bump(obj, key, rec) {
  const e = obj[key] || (obj[key] = { runs: new Set(), tokens_total: 0, cache_read_total: 0, perRun: {} });
  e.runs.add(rec.run);
  e.tokens_total += rec.tokens;
  e.cache_read_total += rec.cache_read;
  e.perRun[rec.run] = (e.perRun[rec.run] || 0) + rec.tokens;
}

function finishBuckets(obj) {
  const out = {};
  for (const [k, e] of Object.entries(obj).sort((a, b) => b[1].tokens_total - a[1].tokens_total)) {
    const s = Object.values(e.perRun).sort((a, b) => a - b);
    out[k] = { runs: e.runs.size, tokens_total: e.tokens_total, cache_read_total: e.cache_read_total, p50_per_run: Math.round(quantile(s, 0.5)) };
  }
  return out;
}

// Only runs whose transcript shows a fragment tag are charged; `evidence: true` marks that format,
// others are filtered by date (stats.passCost). A run copied by resume or fork counts once. `keyOf`
// gives null for an unknown phase.
function injectionRuns(files, keyOf) {
  const runs = { discuss: new Map(), plan: new Map() };
  let anon = 0;
  const add = (kind, id, run) => {
    const key = id || `#${anon++}`;
    const prev = runs[kind].get(key);
    if (!prev) { runs[kind].set(key, run); return; }
    prev.tags = [...new Set([...prev.tags, ...run.tags])].sort();
    prev.phase = prev.phase || run.phase;
  };
  for (const f of files) {
    const first = f.msgs.length ? f.msgs[0] : null;
    const firstTs = first ? first.ts : null;
    const evs = f.events.filter((e) => e.cmd === '/gsd-discuss-phase');
    for (const e of evs) {
      const tags = [...(f.segTags[e.idx] || [])].sort();
      if (tags.length) add('discuss', e.ts && `${e.cmd}@${e.ts}`, { phase: keyOf(e.phase, e.ws) || (f.attr ? keyOf(f.attr.phase, f.attr.ws) : null), ts: e.ts, tags });
    }
    if (f.kind !== 'sub' || !f.tags.size) continue;
    const tags = [...f.tags].sort();
    const id = first && first.id;
    if (!evs.length && /\bdiscuss\b/i.test(f.description)) add('discuss', id && `agent:${id}`, { phase: keyOf(f.attr.phase, f.attr.ws), ts: firstTs, tags });
    if (f.agentType === 'gsd-planner') add('plan', id && `agent:${id}`, { phase: keyOf(f.attr.phase, f.attr.ws), ts: firstTs, tags });
  }
  return { evidence: true, discuss: [...runs.discuss.values()], plan: [...runs.plan.values()] };
}

// Per-unit samples before any quantile. cwd names whose transcripts are read; every scope of
// rootPlanDir is attributed against. Ledger snapshots stand in for pruned phases; `scanned` is null
// without transcripts.
function samples(deps, cwd, { since, rootPlanDir, rows = [] } = {}) {
  const index = buildIndex(deps, rootPlanDir);
  const known = { all: index.all, forWs: (ws) => index.known(ws) };
  const scanned = scan(deps, transcriptDirs(deps, cwd), { since: since || null, known, project: path.resolve(cwd), ancestors: ancestorDirs(deps, cwd) });
  const records = scanned ? scanned.records : [];

  // Phase key `<ws>:<N>`, ws from the command, prompt or a gsd-tools call, else the sole owning
  // scope; ambiguous ones stay bare.
  const ambiguous = new Set();
  const keyOf = (phase, ws) => {
    const k = index.keyFor(phase, ws);
    if (k.ambiguous) ambiguous.add(phase);
    return k.key;
  };
  for (const r of records) {
    const k = keyOf(r.phase, r.ws);
    const ws = k && k.includes(':') ? k.slice(0, k.lastIndexOf(':')) : null;
    r.phase = k;
    r.plan = k && r.plan ? phaseKey(ws, r.plan) : null;
  }
  const add = (obj, k, r, share = 1) => {
    const e = obj[k] || (obj[k] = { tokens: 0, cache_read: 0 });
    e.tokens += r.tokens * share;
    e.cache_read += r.cache_read * share;
  };
  const byPhase = {};
  const earliest = {};
  for (const r of records) {
    if (!r.phase) continue;
    add(byPhase, r.phase, r);
    if (r.ts && !(earliest[r.phase] <= r.ts)) earliest[r.phase] = r.ts;
  }

  // Retries summed; plan keys carry the ws.
  const plans = {};
  const reqs = {};
  for (const s of index.scopes) {
    for (const [k, v] of Object.entries(planIndex(deps, s.dir))) { const q = phaseKey(s.ws, k); if (plans[q] === undefined) plans[q] = v; }
    for (const [k, v] of Object.entries(reqsByPhase(deps, s.dir))) { const q = phaseKey(s.ws, k); if (!reqs[q]) reqs[q] = v; }
  }
  const perPlan = {};
  const executedPhases = new Set();
  for (const r of records) {
    if (r.agentType !== 'gsd-executor') continue;
    if (r.phase) executedPhases.add(r.phase);
    if (r.plan) add(perPlan, r.plan, r);
  }
  const points = Object.entries(perPlan)
    .filter(([k]) => plans[k] && Number.isFinite(plans[k].tasks) && plans[k].tasks > 0)
    .map(([k, e]) => ({ plan: k, x: plans[k].tasks, y: e.tokens, cache_read: e.cache_read }));
  const unmatched = Object.keys(perPlan).length - points.length;

  // Claude Code prunes transcripts by age, so a snapshot can stand in. Over live data only when it
  // holds more, is certainly this phase's and uses this ATTRIBUTION (an older one also needs proof
  // of pruning); never with --since.
  // Without live data prefer the fullest of the phase's own, not the latest, which may have seen
  // pruned transcripts.
  const snaps = {};
  const best = {};
  const measured = [];
  const firstSnap = {};
  for (const r of rows) {
    if (r.type !== 'snapshot' || !r.measured || !Number.isFinite(r.measured.tokens) || r.measured.basis !== 'harness') continue;
    const k = rowKey(index, r);
    if (!k) continue;
    const [ph, ws] = [normPhase(r.phase), r.ws || null];
    const rank = place(index, r).ambiguous ? 1 : otherMilestone(index, r, ph, ws, index.current(ws, ph)) ? 0 : 2;
    measured.push({ r, k, rank });
    if (rank === 2 && r.ts && !(firstSnap[k] <= r.ts)) firstSnap[k] = r.ts;
  }
  for (const { r, k, rank } of measured) {
    const live = byPhase[k];
    if (live && (since || rank < 2 || r.measured.tokens <= live.tokens || !(r.attribution >= ATTRIBUTION || earliest[k] > firstSnap[k]))) continue;
    if (snaps[k] && (rank < best[k] || (rank === best[k] && (rank === 2 ? r.measured.tokens < snaps[k].measured.tokens : r.ts < snaps[k].ts)))) continue;
    snaps[k] = r;
    best[k] = rank;
  }

  // Only executed phases count, so a merely discussed or planned one does not drag the median down.
  const phases = [...executedPhases].filter((p) => !snaps[p]).map((p) => ({ phase: p, tokens: byPhase[p].tokens, cache_read: byPhase[p].cache_read }));
  for (const [k, r] of Object.entries(snaps)) if (r.measured.plans > 0 || executedPhases.has(k)) phases.push({ phase: k, tokens: r.measured.tokens, cache_read: r.measured.cache_read || 0, basis: 'snapshot' });
  const perReq = phases.filter((p) => reqs[p.phase] && reqs[p.phase].length).map((p) => p.tokens / reqs[p.phase].length);

  const quick = {};
  for (const r of records) if (r.quick) add(quick, r.quick, r);
  // A /gsd-quick-batch run's shared tokens are split evenly over its items; a run with no
  // identifiable item adds no sample.
  const batchItems = {};
  for (const r of records) if (r.batch && r.quick) (batchItems[r.batch] || (batchItems[r.batch] = new Set())).add(r.quick);
  for (const r of records) {
    const items = r.batch && !r.quick && batchItems[r.batch];
    if (items) for (const q of items) add(quick, q, r, 1 / items.size);
  }

  return { index, scanned, keyOf, ambiguous, snaps, points, unmatched, phases, perReq, quick };
}

// null below MIN_SAMPLES or when slope or intercept is not positive, with why.
function fitPrices(points) {
  const out = { fit: points.length >= MIN_SAMPLES ? fit(points) : null, per_task: null, per_plan_overhead: null, notes: [] };
  const f = out.fit;
  if (!f) return out;
  if (f.b > 0) out.per_task = summary(points.map((p) => (p.y - f.a) / p.x));
  else out.notes.push(`fit slope ${f.b} <= 0: per_task left null`);
  if (f.a > 0) out.per_plan_overhead = summary(points.map((p) => p.y - Math.max(f.b, 0) * p.x));
  else out.notes.push(`fit intercept ${f.a} <= 0: per_plan_overhead left null`);
  return out;
}

function calibrate(deps, cwd, opts) {
  return measure(deps, cwd, opts).calibration;
}

// `ids`: the counted message ids, for saveCalibration().
function measure(deps, cwd, { since, rootPlanDir, planDir, rows = [] } = {}) {
  rootPlanDir = rootPlanDir || planDir || path.join(cwd, '.planning');
  const dir = transcriptDir(deps, cwd);
  const sinceIso = since ? new Date(since).toISOString() : null;
  const base = {
    version: 1,
    generated_at: deps.now().toISOString(),
    runtime: 'claude-code',
    worktree_transcript_dirs: 0,
    ancestor_transcript_sessions: 0,
    since: sinceIso,
    min_samples: MIN_SAMPLES,
  };
  const S = samples(deps, cwd, { since: sinceIso, rootPlanDir, rows });
  const { index, scanned, keyOf, snaps, points } = S;
  // No transcripts: only what the snapshots measured.
  const { files, records } = scanned || { files: [], records: [] };
  // Only dirs whose sessions passed the provenance check.
  base.worktree_transcript_dirs = scanned ? scanned.dirsUsed.filter((d) => d !== dir).length : 0;
  // Sessions filed under an ancestor's dir that worked on the project.
  base.ancestor_transcript_sessions = (scanned && scanned.ancestorSessions) || 0;
  const notes = records.length ? [] : [`no Claude Code transcripts ${since ? `since ${since}` : 'for this project'}; stats use priors where no snapshot has a price`];

  const byAgent = {};
  const byPhase = {};
  const phaseAgents = {};
  let tokens = 0;
  let cacheRead = 0;
  for (const r of records) {
    tokens += r.tokens;
    cacheRead += r.cache_read;
    bump(byAgent, r.bucket, r);
    if (r.phase) {
      bump(byPhase, r.phase, r);
      bump(phaseAgents[r.phase] || (phaseAgents[r.phase] = {}), r.bucket, r);
    }
  }
  if (S.ambiguous.size) notes.push(`${S.ambiguous.size} phase number(s) owned by several scopes with no workstream named (${[...S.ambiguous].sort(cmpPhase).join(', ')}): kept under the bare number`);
  if (S.unmatched) notes.push(`${S.unmatched} executed plan(s) not found in .planning (archived or renamed); excluded from the fit`);

  const fp = fitPrices(points);
  notes.push(...fp.notes);
  if (Object.keys(snaps).length) notes.push(`${Object.keys(snaps).length} phase(s) whose transcripts are gone or incomplete take the cost a snapshot measured`);
  const quick = Object.fromEntries(Object.entries(S.quick).map(([k, e]) => [k, e.tokens]));

  const injections = injectionRuns(files, keyOf);
  const byPhaseOut = {};
  for (const p of Object.keys(byPhase)) {
    byPhaseOut[p] = {
      tokens_total: byPhase[p].tokens_total,
      cache_read_total: byPhase[p].cache_read_total,
      by_agent_type: finishBuckets(phaseAgents[p]),
    };
  }
  for (const [k, r] of Object.entries(snaps)) {
    byPhaseOut[k] = { tokens_total: r.measured.tokens, cache_read_total: r.measured.cache_read || 0, by_agent_type: byPhaseOut[k] ? byPhaseOut[k].by_agent_type : {}, basis: 'snapshot', snapshot_ts: r.ts || null };
  }
  const sortedPhases = sortKeys(byPhaseOut);

  const byMilestone = {};
  for (const m of index.milestones) {
    if (!m.version && !m.name) continue;
    const keys = m.phases.map((p) => phaseKey(m.ws, p));
    let id = m.version || m.slug;
    if (byMilestone[id]) id = `${m.ws || 'root'}:${id}`;
    byMilestone[id] = { ws: m.ws || null, phases: keys };
  }

  const calibration = {
    ...base,
    ...(records.length ? { basis: 'harness' } : { basis: 'none', runtime: null }),
    sessions: files.filter((x) => x.kind === 'main').length,
    subagents: files.filter((x) => x.kind === 'sub').length,
    messages: records.length,
    last_message: records.reduce((a, r) => (!a || (r.ts || '') > (a.ts || '') ? r : a), null)?.id ?? null,
    totals: { tokens, cache_read: cacheRead, attributed_to_phase: Object.values(byPhase).reduce((s, e) => s + e.tokens_total, 0) },
    prices: {
      per_task: fp.per_task,
      per_plan_overhead: fp.per_plan_overhead,
      per_phase: summary(S.phases.map((p) => p.tokens)),
      per_quick_task: summary(Object.values(quick)),
      per_req: summary(S.perReq),
    },
    samples: {
      per_task: points.length, per_plan_overhead: points.length, per_phase: S.phases.length,
      per_quick_task: Object.keys(quick).length, per_req: S.perReq.length,
    },
    fit: fp.fit,
    by_agent_type: finishBuckets(byAgent),
    by_phase: sortedPhases,
    by_milestone: sumPhases(byMilestone, sortedPhases),
    injections,
    notes,
  };
  return { calibration, ids: new Set(records.map((r) => r.id)) };
}

function cmpKey(a, b) {
  const [wa, pa] = a.includes(':') ? [a.slice(0, a.lastIndexOf(':')), a.slice(a.lastIndexOf(':') + 1)] : ['', a];
  const [wb, pb] = b.includes(':') ? [b.slice(0, b.lastIndexOf(':')), b.slice(b.lastIndexOf(':') + 1)] : ['', b];
  return wa === wb ? cmpPhase(pa, pb) : (wa < wb ? -1 : 1);
}

function sortKeys(byPhase) {
  return Object.fromEntries(Object.keys(byPhase).sort(cmpKey).map((k) => [k, byPhase[k]]));
}

function calibrationPath(planDir) {
  return path.join(planDir, 'musk', 'calibration.json');
}

function readCalibration(deps, planDir) {
  try { return JSON.parse(deps.fs.readFileSync(calibrationPath(planDir), 'utf8')); } catch { return null; }
}

function writeCalibration(deps, file, cal) {
  deps.fs.mkdirSync(path.dirname(file), { recursive: true });
  deps.fs.writeFileSync(file, JSON.stringify(cal, null, 2) + '\n');
}

// A scan replaces a measured calibration if it read the same transcripts or as many messages; files
// without `last_message` need only half.
function covers(held, cal, ids) {
  if (!cal.messages) return false;
  if (held.last_message) return ids.has(held.last_message) || cal.messages >= held.messages;
  return cal.messages >= (held.messages || 0) / 2;
}

// A calibration the new scan does not cover (another profile or machine, renamed or pruned) is
// kept, updated with phases measured more fully.
function saveCalibration(deps, planDir, { calibration: cal, ids }) {
  const held = readCalibration(deps, planDir);
  const kept = Boolean(held) && held.basis === 'harness' && !covers(held, cal, ids);
  const calibration = !kept ? cal : cal.messages ? addPhases(held, cal) : held;
  if (calibration !== held) writeCalibration(deps, calibrationPath(planDir), calibration);
  return { calibration, kept };
}

function addPhases(held, cal) {
  const byPhase = { ...held.by_phase };
  for (const [k, p] of Object.entries(cal.by_phase)) if (!byPhase[k] || p.tokens_total > byPhase[k].tokens_total) byPhase[k] = p;
  return { ...held, by_phase: sortKeys(byPhase), by_milestone: sumPhases(cal.by_milestone, byPhase) };
}

function sumPhases(milestones, byPhase) {
  const total = (m, field) => m.phases.reduce((s, k) => s + (byPhase[k] ? byPhase[k][field] : 0), 0);
  return Object.fromEntries(Object.entries(milestones).map(([id, m]) => [id, { ...m, tokens_total: total(m, 'tokens_total'), cache_read_total: total(m, 'cache_read_total') }]));
}

module.exports = { MIN_SAMPLES, quantile, summary, fit, fitPrices, samples, calibrate, measure, calibrationPath, readCalibration, writeCalibration, saveCalibration };
