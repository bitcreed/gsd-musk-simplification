'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setup, run } = require('./helpers.cjs');
const { priceCut, effectivePrices, PRIORS: P, FAST_COST, CRITERION_SHARE } = require('../lib/pricing.cjs');

test('priors: the 2026-11-27 refresh (docs/stats.md)', () => {
  assert.deepEqual(P, { per_task: 95000, per_plan_overhead: 150000, per_phase: 4000000, per_quick_task: 450000, per_req: 600000 });
  assert.deepEqual([FAST_COST, CRITERION_SHARE], [45000, 0.06]);
});

test('pricing table', () => {
  const p = effectivePrices(null); // priors
  assert.equal(priceCut({ unit: 'flag', qty: 2 }, p).p50, 2 * P.per_task);
  for (const unit of ['file', 'flag', 'test', 'doc']) {
    assert.equal(priceCut({ unit, qty: 5 }, p).p50, 5 * P.per_task, unit);
    assert.equal(priceCut({ unit, qty: 400 }, p).p50, 5 * P.per_task, unit);
  }
  assert.equal(priceCut({ unit: 'task', qty: 12 }, p).p50, 12 * P.per_task);
  assert.equal(priceCut({ unit: 'criterion' }, p).p50, Math.round(P.per_phase * 0.06));
  assert.equal(priceCut({ unit: 'feature', point: 'plan:pre' }, p).p50, P.per_task);
  assert.equal(priceCut({ unit: 'feature', point: 'discuss:pre' }, p).p50, P.per_req);
  assert.equal(priceCut({ unit: 'milestone-phase' }, p).p50, P.per_phase);
  assert.equal(priceCut({ unit: 'phase-merge' }, p).p50, P.per_phase * 0.35);
  assert.equal(priceCut({ unit: 'plan-merge' }, p).p50, P.per_plan_overhead);
  assert.equal(priceCut({ unit: 'reroute-quick' }, p).p50, P.per_phase - P.per_quick_task);
  assert.equal(priceCut({ unit: 'reroute-fast' }, p).p50, P.per_phase - 45000);
  assert.equal(priceCut({ unit: 'step-skip' }, p), null);
  assert.equal(priceCut({ unit: 'task' }, p).basis, 'prior');
});

test('stats: net = gross − pass cost; mixed bases label prior; proposed is potential only', () => {
  const ctx = setup('proj', { transcripts: true });
  run(ctx, ['calibrate']);
  run(ctx, ['log', '--class', 'impl', '--unit', 'task', '--qty', '2', '--ref', 'T', '--reason', 'r', '--phase', '3', '--point', 'plan:pre']);
  run(ctx, ['log', '--class', 'scope', '--unit', 'req', '--ref', 'ALP-02', '--reason', 'r', '--phase', '3', '--point', 'discuss:pre']);
  run(ctx, ['log', '--class', 'ceremony', '--unit', 'step-skip', '--ref', 'research', '--reason', 'r', '--phase', '3']);
  run(ctx, ['log', '--class', 'impl', '--unit', 'dep', '--ref', 'lodash', '--reason', 'r', '--phase', '3', '--status', 'proposed']);

  const s = run(ctx, ['stats', '--phase', '3']);
  // per_task is harness (30k from the fit), per_req is a prior
  assert.equal(s.gross.p50, 2 * 30000 + P.per_req);
  assert.equal(s.gross.basis, 'prior');
  assert.equal(s.unpriced, 1);
  assert.equal(s.potential.p50, 30000);
  // fragments: discuss 400 chars = 100 tokens, plan 200 chars = 50 tokens, one run each (from the
  // ledger; transcript runs predate the first ledger row) + the musk-audit skill segment (3000)
  assert.deepEqual(s.pass_cost.injections, { discuss: 1, plan: 1 });
  assert.equal(s.pass_cost.fragment_tokens, 150);
  assert.equal(s.pass_cost.skill_tokens, 3000);
  assert.equal(s.pass_cost.tokens, 3150);
  for (const q of ['p25', 'p50', 'p75']) assert.equal(s.net[q], s.gross[q] - s.pass_cost.tokens);
  assert.match(run(ctx, ['stats', '--phase', '3'], { json: false }), /^net: p25 \S+ \/ p50 \S+ \/ p75 \S+ \(prior, n=2\)$/m);
});

test('stats: reinstated cut is subtracted from gross', () => {
  const ctx = setup('proj');
  run(ctx, ['log', '--class', 'impl', '--unit', 'task', '--ref', 'A', '--reason', 'r']);
  run(ctx, ['log', '--class', 'impl', '--unit', 'task', '--ref', 'B', '--reason', 'r']);
  run(ctx, ['reinstate', 'M-0001', '--reason', 'needed']);
  const s = run(ctx, ['stats']);
  assert.equal(s.gross_applied.p50, 2 * P.per_task);
  assert.equal(s.reinstated_value.p50, P.per_task);
  assert.equal(s.gross.p50, P.per_task);
  assert.equal(s.add_back_ratio, 0.5);
});

test('stats: rows logged under older priors still read; cuts are repriced, snapshots kept as recorded', () => {
  const ctx = setup('proj');
  const old = [
    { id: 'M-0001', ts: '2026-11-01T00:00:00Z', type: 'cut', class: 'ceremony', unit: 'plan-merge', ref: 'a+b', reason: 'r', phase: '3', status: 'applied', qty: 1 },
    { id: 'M-0002', ts: '2026-11-01T00:00:00Z', type: 'cut', class: 'scope', unit: 'criterion', ref: 'c', reason: 'r', phase: '3', status: 'applied', qty: 1 },
    { ts: '2026-11-02T00:00:00Z', type: 'snapshot', phase: '3', measured: { plans: 2, tasks: 4, tokens: null, cache_read: null, basis: 'none' },
      estimated: { cuts_applied: 2, reinstated: 0, add_back_ratio: 0, gross: { p25: 620000, p50: 620000, p75: 620000, basis: 'prior' }, pass_cost: 0, net: { p25: 620000, p50: 620000, p75: 620000, basis: 'prior' } } },
  ];
  const file = path.join(ctx.cwd, '.planning/musk/ledger.jsonl');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const text = old.map((r) => JSON.stringify(r) + '\n').join('');
  fs.writeFileSync(file, text);
  const s = run(ctx, ['stats', '--phase', '3']);
  assert.equal(s.gross.p50, P.per_plan_overhead + Math.round(P.per_phase * CRITERION_SHARE), 'priced at the current priors');
  assert.equal(fs.readFileSync(file, 'utf8'), text, 'reading never rewrites the ledger');
});

test('stats --record refreshes calibration and appends a snapshot row', () => {
  const ctx = setup('proj', { transcripts: true });
  run(ctx, ['log', '--class', 'ceremony', '--unit', 'plan-merge', '--ref', '3-02+3-04', '--reason', 'tiny', '--phase', '3', '--inferred']);
  const out = run(ctx, ['stats', '--record', '--phase', '3'], { json: false });
  // one line even under --raw: this lands in the orchestrator's context every phase
  assert.equal(out.trim().split('\n').length, 1);
  assert.match(out, /^musk: net .*1 inferred cut\(s\) unreviewed/);
  const rows = fs.readFileSync(path.join(ctx.cwd, '.planning/musk/ledger.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  const snap = rows[rows.length - 1];
  assert.equal(snap.type, 'snapshot');
  assert.equal(snap.phase, '3');
  assert.deepEqual(snap.measured, { plans: 4, tasks: 8, tokens: 6500, cache_read: 4000, basis: 'harness' });
  assert.equal(snap.estimated.gross.p50, 50000); // per_plan_overhead from the fit
  assert.ok(fs.existsSync(path.join(ctx.cwd, '.planning/musk/calibration.json')));
});

test('unknown subcommand is a usage error', () => {
  assert.throws(() => run(setup(), ['bogus']), /unknown subcommand/);
});

test('record names the manual step that is due, and only then', () => {
  const ctx = setup('proj', { transcripts: true });
  const pd = (p) => path.join(ctx.cwd, '.planning/phases', p);
  const rec = (phase) => run(ctx, ['stats', '--record', '--phase', phase], { json: false });

  // phase 5 unstarted and no milestone marker: the milestone pass is still worth running
  assert.match(rec('3'), /NEXT STEP for the user: \/gsd-musk-roadmap .*1 unstarted/);

  fs.writeFileSync(path.join(ctx.cwd, '.planning/config.json'), JSON.stringify({ musk: { milestone_pass: false } }));
  assert.doesNotMatch(rec('3'), /NEXT STEP/);

  // last phase verified while 3 and 4 already are: retro is due
  fs.writeFileSync(path.join(pd('03-alpha'), '03-VERIFICATION.md'), 'ok');
  fs.writeFileSync(path.join(pd('04-beta'), '04-VERIFICATION.md'), 'ok');
  assert.match(rec('5'), /NEXT STEP for the user: \/gsd-musk-retro/);

  // not the last one: nothing due
  fs.rmSync(path.join(pd('04-beta'), '04-VERIFICATION.md'));
  assert.doesNotMatch(rec('5'), /NEXT STEP/);

  // retro already written: nothing due
  fs.writeFileSync(path.join(pd('04-beta'), '04-VERIFICATION.md'), 'ok');
  fs.writeFileSync(path.join(ctx.cwd, '.planning/musk/RETRO-v1.1.md'), 'done');
  assert.doesNotMatch(rec('5'), /NEXT STEP/);
});

test('lean lane is priced as the ceremony it skips; reroute ranges stay ordered', () => {
  const p = effectivePrices(null);
  assert.equal(priceCut({ unit: 'lean-lane' }, p).p50, Math.round(P.per_phase * 0.05));
  assert.equal(priceCut({ unit: 'reroute-quick', reason: 'lean' }, p).p50, Math.round(P.per_phase * 0.05), 'pre-0.5.3 lean rows');
  const q = (p25, p50, p75) => ({ p25, p50, p75, n: 9, basis: 'harness' });
  const wide = effectivePrices({ prices: { per_phase: q(1000000, 1100000, 1200000), per_quick_task: q(100000, 1100000, 1200000) } });
  const r = priceCut({ unit: 'reroute-quick' }, wide);
  assert.ok(r.p25 <= r.p50 && r.p50 <= r.p75, JSON.stringify(r));
});

test('stats --phase counts only the cuts and passes of that phase\'s scope', () => {
  const ctx = setup('multi');
  const at = (ws) => ({ env: ws ? { GSD_WORKSTREAM: ws } : {} });
  const cut = ['log', '--class', 'impl', '--unit', 'task', '--ref', 'T', '--reason', 'r', '--phase', '7', '--point', 'plan:pre'];
  run(ctx, cut, at('alpha'));
  run(ctx, cut, at('beta'));
  run(ctx, ['pass', '--phase', '7'], at('beta'));
  // An older row without a workstream: alpha and beta both have a phase 7.
  fs.appendFileSync(path.join(ctx.cwd, '.planning/musk/ledger.jsonl'), JSON.stringify({ id: 'M-0050', ts: '2026-09-01T00:00:00Z', type: 'cut', class: 'impl', unit: 'task', ref: 'x', reason: 'r', phase: '7', status: 'applied', qty: 1 }) + '\n');
  const a = run(ctx, ['stats', '--phase', '7'], at('alpha'));
  assert.deepEqual([a.key, a.cuts.applied, a.ambiguous, a.pass_cost.injections.discuss], ['alpha:7', 1, 1, 0]);
  assert.equal(run(ctx, ['stats', '--phase', '7'], at('beta')).pass_cost.injections.discuss, 1);
  const w = run(ctx, ['stats', '--phase', '7', '--workstream', 'beta'], at('alpha'));
  assert.deepEqual([w.key, w.cuts.applied], ['beta:7', 1], '--workstream names the scope');
  run(ctx, ['record', '--phase', '7'], { ...at('beta'), json: false });
  const snap = fs.readFileSync(path.join(ctx.cwd, '.planning/musk/ledger.jsonl'), 'utf8').trim().split('\n').map(JSON.parse).at(-1);
  assert.deepEqual([snap.ws, snap.estimated.cuts_applied], ['beta', 1]);
});
