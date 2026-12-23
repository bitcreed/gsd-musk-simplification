'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setup, run } = require('./helpers.cjs');
const { attribute, projectSlug } = require('../lib/transcripts.cjs');
const { PRIORS } = require('../lib/pricing.cjs');

test('project slug replaces every non-alphanumeric char', () => {
  assert.equal(projectSlug('/home/u/projects/python/my_app.x'), '-home-u-projects-python-my-app-x');
});

test('calibrate: dedupes streamed chunks by message.id and buckets orchestrator segments', () => {
  const ctx = setup('proj', { transcripts: true });
  const c = run(ctx, ['calibrate']);
  assert.equal(c.basis, 'harness');
  assert.equal(c.sessions, 1);
  // msg_m1 appears twice (1000 each) but counts once: 1000 + 2000 + 500
  assert.equal(c.by_agent_type['orchestrator:/gsd-plan-phase'].tokens_total, 3500);
  assert.equal(c.by_agent_type['orchestrator:/gsd-plan-phase'].runs, 1);
  assert.equal(c.by_agent_type['orchestrator:/musk-audit'].tokens_total, 3000);
  assert.equal(c.by_agent_type['gsd-executor'].runs, 6);
  assert.equal(c.by_agent_type['gsd-executor'].tokens_total, 610000);
  assert.equal(c.totals.tokens, 3500 + 3000 + 4000 + 610000 + 30000 + 9000);
  assert.equal(c.totals.cache_read, 1000 * 14);
  const written = JSON.parse(fs.readFileSync(path.join(ctx.cwd, '.planning/musk/calibration.json'), 'utf8'));
  assert.equal(written.totals.tokens, c.totals.tokens);
});

test('calibrate: subagents attributed to phase/plan (meta, tool_result link, dispatch marker, parent inheritance)', () => {
  const c = run(setup('proj', { transcripts: true }), ['calibrate']);
  // gp1 has no meta.json: linked through the parent's tool_result agentId -> general-purpose, phase 1
  assert.equal(c.by_agent_type['general-purpose'].tokens_total, 4000 + 9000);
  // phase 1 = gp1 + e1 + e2a + e2b + e3 + planner p1 (inherits phase 1 from gp1)
  assert.equal(c.by_phase['1'].tokens_total, 4000 + 80000 + 110000 + 140000 + 30000);
  assert.equal(c.by_phase['1'].by_agent_type['gsd-planner'].tokens_total, 30000);
  assert.equal(c.by_phase['2'].tokens_total, 110000 + 170000); // e4 via [gsd:dispatch], e5 via description
  assert.equal(c.by_phase['3'].tokens_total, 6500); // main-session segments with <command-args>3
  assert.deepEqual(c.injections.plan.map((p) => p.phase), ['1']);
});

test('attribute: description beats prompt; unique PLAN path gives plan', () => {
  assert.deepEqual(attribute('Execute plan 04 of phase 11', 'phases/09-x'), { phase: '11', plan: '11-04', quick: null, ws: null });
  assert.deepEqual(attribute('Execute plan 07.1-03', ''), { phase: '7.1', plan: '7.1-03', quick: null, ws: null });
  assert.deepEqual(attribute('Plan it', 'see 01-01-PLAN.md and 01-02-PLAN.md'), { phase: null, plan: null, quick: null, ws: null });
  assert.equal(attribute('Quick task: tidy', 'Run .planning/quick/260901-abc-tidy').quick, '260901-abc');
});

test('calibrate: regression fit gives per_task and per_plan_overhead', () => {
  const c = run(setup('proj', { transcripts: true }), ['calibrate']);
  // executor tokens per plan = 50k + 30k * tasks (1-02 is two runs summed)
  assert.deepEqual({ a: c.fit.a, b: c.fit.b, n: c.fit.n }, { a: 50000, b: 30000, n: 5 });
  assert.deepEqual(c.prices.per_task, { p25: 30000, p50: 30000, p75: 30000, n: 5, basis: 'harness' });
  assert.deepEqual(c.prices.per_plan_overhead, { p25: 50000, p50: 50000, p75: 50000, n: 5, basis: 'harness' });
  // two executed phases, one quick task: below n=5 -> null
  assert.equal(c.prices.per_phase, null);
  assert.equal(c.prices.per_quick_task, null);
  assert.equal(c.samples.per_phase, 2);
});

test('calibrate: --since drops older messages; --out redirects the file', () => {
  const ctx = setup('proj', { transcripts: true });
  const out = path.join(ctx.tmp, 'scratch', 'cal.json');
  const c = run(ctx, ['calibrate', '--since', '2027-01-01T00:00:00Z', '--out', out]);
  assert.equal(c.totals.tokens, 0);
  assert.ok(fs.existsSync(out));
  assert.equal(fs.existsSync(path.join(ctx.cwd, '.planning/musk/calibration.json')), false);
  assert.equal(ctx.commits, undefined, 'a scratch file is not committed');
  assert.equal(c.commit, undefined);
});

test('calibrate: commits the project calibration like any other musk write', () => {
  const ctx = setup('proj');
  const c = run(ctx, ['calibrate']);
  assert.deepEqual(c.commit, { ok: true, reason: 'committed' });
  assert.deepEqual(ctx.commits, [{ cwd: ctx.cwd, message: 'docs(musk): calibration', files: ['.planning/musk/'] }]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(ctx.cwd, '.planning/musk/calibration.json'), 'utf8')).commit, undefined, 'the verdict is not written into the file');
  assert.equal(run(ctx, ['calibrate'], { json: false }).trim().split('\n').some((l) => /not committed/.test(l)), false, 'text says nothing on success');

  const off = setup('proj');
  fs.writeFileSync(path.join(off.cwd, '.planning/config.json'), JSON.stringify({ commit_docs: false }));
  assert.equal(run(off, ['calibrate']).commit.reason, 'skipped_commit_docs_false');
  assert.equal(off.commits, undefined);

  const bad = setup('proj');
  const text = run(bad, ['calibrate'], { json: false, deps: { commit: () => ({ ok: false, reason: 'failed', error: 'x' }) } });
  assert.match(text, /\(musk files not committed: failed: x\)/);
});

test('calibrate: no transcripts -> basis none; stats fall back to labelled priors', () => {
  const ctx = setup('proj');
  const c = run(ctx, ['calibrate']);
  assert.equal(c.basis, 'none');
  assert.equal(c.prices.per_task, null);
  const s = run(ctx, ['stats']);
  assert.deepEqual(s.prices.per_task, { p25: PRIORS.per_task, p50: PRIORS.per_task, p75: PRIORS.per_task, n: 0, basis: 'prior' });
  assert.equal(s.prices.per_phase.basis, 'prior');
});

const calFile = (ctx) => path.join(ctx.cwd, '.planning/musk/calibration.json');
const onDisk = (ctx) => JSON.parse(fs.readFileSync(calFile(ctx), 'utf8'));
const addRows = (ctx, rows) => {
  fs.mkdirSync(path.dirname(calFile(ctx)), { recursive: true });
  fs.appendFileSync(path.join(ctx.cwd, '.planning/musk/ledger.jsonl'), rows.map((r) => JSON.stringify(r) + '\n').join(''));
};
const snapshot = (phase, tokens, ts = '2026-08-01T00:00:00Z', basis = 'harness') => ({ ts, type: 'snapshot', phase, measured: { plans: 2, tasks: 4, tokens, cache_read: 7, basis }, estimated: {} });
// Another Claude profile, or a machine that has no transcripts of this project.
const elsewhere = (ctx) => ({ env: { CLAUDE_CONFIG_DIR: path.join(ctx.tmp, 'other-profile') } });

test('no transcripts here: a measured calibration.json is kept, --out still writes', () => {
  const ctx = setup('proj', { transcripts: true });
  run(ctx, ['calibrate']);
  const before = onDisk(ctx);
  addRows(ctx, [snapshot('5', 5000000)]);

  const line = run(ctx, ['record', '--phase', '3'], { ...elsewhere(ctx), json: false });
  assert.deepEqual(onDisk(ctx), before);
  assert.equal(line.trim().split('\n').length, 1);
  assert.match(line, /no transcripts found here; kept the earlier calibration/);
  const snap = fs.readFileSync(path.join(ctx.cwd, '.planning/musk/ledger.jsonl'), 'utf8').trim().split('\n').map(JSON.parse).at(-1);
  assert.deepEqual([snap.phase, snap.measured.basis, snap.measured.tokens], ['3', 'none', null], 'nothing was measured now');

  const c = run(ctx, ['calibrate'], elsewhere(ctx));
  assert.deepEqual([c.basis, c.kept], ['none', true]);
  assert.deepEqual(onDisk(ctx), before);
  assert.match(run(ctx, ['calibrate'], { ...elsewhere(ctx), json: false }), /kept the earlier/);
  fs.mkdirSync(path.join(ctx.tmp, 'other-profile', 'projects', projectSlug(ctx.cwd)), { recursive: true });
  run(ctx, ['calibrate'], elsewhere(ctx));
  assert.deepEqual(onDisk(ctx), before, 'an empty transcript dir is no measurement either');

  const out = path.join(ctx.tmp, 'cal.json');
  run(ctx, ['calibrate', '--out', out], elsewhere(ctx));
  assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).basis, 'none');
});

// One /gsd-verify-work session of `tokens` for phase 3 in another profile; `id`: its message.
function otherSession(ctx, tokens, id = 'other_1', n = 1) {
  const dir = path.join(ctx.tmp, 'other-profile', 'projects', projectSlug(ctx.cwd));
  fs.mkdirSync(dir, { recursive: true });
  const usage = { input_tokens: tokens, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 };
  fs.writeFileSync(path.join(dir, `${id}.jsonl`), [
    { type: 'user', timestamp: '2026-09-02T00:00:00Z', message: { role: 'user', content: '<command-name>/gsd-verify-work</command-name>\n<command-args>3</command-args>' } },
    ...Array.from({ length: n }, (_, i) => ({ type: 'assistant', timestamp: `2026-09-02T00:01:${String(i).padStart(2, '0')}Z`, message: { id: `${id}_${i}`, role: 'assistant', content: [], usage } })),
  ].map((l) => JSON.stringify(l) + '\n').join(''));
}

test('a few sessions of another profile add their phases to a fuller calibration.json, never replace it', () => {
  const ctx = setup('proj', { transcripts: true });
  run(ctx, ['calibrate']);
  const before = onDisk(ctx);
  otherSession(ctx, 4000);
  const line = run(ctx, ['record', '--phase', '3'], { ...elsewhere(ctx), json: false });
  assert.deepEqual(onDisk(ctx), before);
  assert.match(line, /fewer transcripts here than the earlier calibration\.json measured; kept it/);
  assert.equal(line.trim().split('\n').length, 1);

  otherSession(ctx, 90000);
  assert.equal(run(ctx, ['calibrate'], elsewhere(ctx)).kept, true);
  const merged = onDisk(ctx);
  assert.equal(merged.by_phase['3'].tokens_total, 90000, 'the phase that was worked on here');
  assert.deepEqual([merged.by_phase['1'], merged.prices, merged.messages], [before.by_phase['1'], before.prices, before.messages]);
  assert.equal(merged.by_milestone['v1.1'].tokens_total, before.by_milestone['v1.1'].tokens_total + 90000 - 6500);

  // Back in the first profile, its own transcripts win again, also when some were pruned since.
  fs.rmSync(path.join(ctx.home, '.claude', 'projects', projectSlug(ctx.cwd), 'sess-1', 'subagents', 'agent-e5.jsonl'));
  const own = run(ctx, ['calibrate']);
  assert.equal(own.kept, undefined);
  assert.ok(own.messages < before.messages);
  assert.equal(onDisk(ctx).messages, own.messages);

  // Once the other profile has more, it takes over. A file without last_message (an earlier
  // version's) is replaced by any scan with at least half of its messages.
  otherSession(ctx, 10, 'other_1', own.messages);
  assert.equal(run(ctx, ['calibrate'], elsewhere(ctx)).kept, undefined);
  const { last_message: last, ...old } = before;
  assert.ok(last);
  for (const [n, kept] of [[Math.ceil(before.messages / 2), undefined], [Math.ceil(before.messages / 2) - 1, true]]) {
    fs.writeFileSync(calFile(ctx), JSON.stringify(old));
    otherSession(ctx, 10, 'other_1', n);
    assert.equal(run(ctx, ['calibrate'], elsewhere(ctx)).kept, kept, `${n} of ${before.messages}`);
  }
});

test('calibrate --since after the last session says so instead of blaming the project', () => {
  const ctx = setup('proj', { transcripts: true });
  run(ctx, ['calibrate']);
  const text = run(ctx, ['calibrate', '--since', '2030-01-01'], { json: false });
  assert.match(text, /no transcripts since 2030-01-01; kept the earlier calibration\.json/);
  assert.doesNotMatch(text, /no Claude Code transcripts for this project|no transcripts found here/);
});

test('no transcripts and no measured file: phases and prices come from the ledger snapshots', () => {
  const ctx = setup('proj');
  addRows(ctx, ['1', '2', '3', '4', '5'].map((p) => snapshot(p, Number(p) * 1000000)));
  const c = run(ctx, ['calibrate']);
  assert.equal(c.basis, 'none');
  assert.equal(c.by_phase['2'].tokens_total, 2000000);
  assert.equal(c.by_milestone['v1.1'].tokens_total, 12000000);
  assert.equal(c.prices.per_phase.p50, 3000000);
  assert.equal(c.prices.per_task, null);
  assert.equal(onDisk(ctx).by_phase['2'].basis, 'snapshot');
  assert.equal(run(ctx, ['stats', '--phase', '2']).measured.tokens, 2000000);
});

test('a snapshot larger than what is left of a phase\'s transcripts stands in for them', () => {
  const ctx = setup('proj', { transcripts: true }); // phase 1: 364k live, phase 2: 280k, phase 3: 6.5k
  addRows(ctx, [snapshot('1', 3000000), snapshot('1', 200000, '2026-08-09T00:00:00Z'), snapshot('2', 1000), snapshot('3', 9000000, undefined, 'none')]);
  const c = run(ctx, ['calibrate']);
  assert.deepEqual([c.by_phase['1'].tokens_total, c.by_phase['1'].basis], [3000000, 'snapshot'], 'the fullest one, not the latest');
  assert.equal(c.by_phase['1'].by_agent_type['gsd-planner'].tokens_total, 30000, 'the live agents stay visible');
  assert.deepEqual([c.by_phase['2'].tokens_total, c.by_phase['2'].basis], [280000, undefined]);
  assert.equal(c.by_phase['3'].tokens_total, 6500, 'an unmeasured snapshot never stands in');
  assert.equal(c.samples.per_phase, 2, 'phase 1 is one sample');
  assert.equal(c.totals.tokens, 3500 + 3000 + 4000 + 610000 + 30000 + 9000);
  assert.equal(run(ctx, ['calibrate', '--since', '2020-01-01']).by_phase['1'].tokens_total, 364000, '--since asks for a part');
  run(ctx, ['record', '--phase', '1'], { json: false });
  assert.equal(run(ctx, ['stats', '--phase', '1']).measured.basis, 'snapshot');
});

test('an executed phase stays a sample when a snapshot without plans stands in for it', () => {
  const ctx = setup('proj', { transcripts: true });
  const snap = snapshot('1', 3000000);
  addRows(ctx, [{ ...snap, measured: { ...snap.measured, plans: 0 } }]);
  const c = run(ctx, ['calibrate']);
  assert.deepEqual([c.by_phase['1'].basis, c.samples.per_phase], ['snapshot', 2]);
});

test('a snapshot from before an attribution fix stands in only for transcripts that are gone', () => {
  const ctx = setup('proj', { transcripts: true }); // sessions of 2026-09-01
  const late = '2026-09-02T00:00:00Z';
  addRows(ctx, [snapshot('1', 3000000, late)]);
  assert.equal(run(ctx, ['calibrate']).by_phase['1'].tokens_total, 364000, 'it may hold tokens that are not the phase\'s');
  addRows(ctx, [{ ...snapshot('1', 2000000, late), attribution: 2 }]);
  assert.equal(run(ctx, ['calibrate']).by_phase['1'].tokens_total, 2000000, 'pruned since');
  addRows(ctx, [snapshot('1', 1000, '2026-08-01T00:00:00Z')]);
  assert.equal(run(ctx, ['calibrate']).by_phase['1'].tokens_total, 3000000, 'an even earlier one saw transcripts that are gone');
  run(ctx, ['record', '--phase', '3'], { json: false });
  const snap = fs.readFileSync(path.join(ctx.cwd, '.planning/musk/ledger.jsonl'), 'utf8').trim().split('\n').map(JSON.parse).at(-1);
  assert.deepEqual([snap.attribution, snap.measured.tokens], [2, 6500]);
});

test('calibration.json, committed with the project, holds no local path', () => {
  const ctx = setup('proj', { transcripts: true });
  run(ctx, ['calibrate']);
  assert.equal(fs.readFileSync(calFile(ctx), 'utf8').includes(ctx.tmp), false);
  assert.equal(onDisk(ctx).transcript_dir, undefined);
});
