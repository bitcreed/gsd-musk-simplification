'use strict';

// A milestone that restarted its phase numbers (/gsd-new-milestone --reset-phase-numbers): v1.0's
// phases 1-2 are archived under milestones/v1.0-phases/ and v2.0 has new phases 1-2, so a number
// alone no longer names a phase.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setup, run } = require('./helpers.cjs');
const { projectSlug } = require('../lib/transcripts.cjs');

const V1 = '## v1.0 Base\n\n- [x] **Phase 1: Setup** - done\n- [x] **Phase 2: Core** - done\n';
const V2 = (one = ' ') => `# Roadmap: demo

## Milestones

- ✅ **v1.0 Base** - Phases 1-2 (shipped 2026-08-01)
- 🚧 **v2.0 Next** - Phases 1-2 (in progress)

## Phases

<details>
<summary>✅ v1.0 Base (Phases 1-2) - SHIPPED</summary>

- [x] Phase 1: Setup (3/3 plans)
- [x] Phase 2: Core (2/2 plans)

</details>

### 🚧 v2.0 Next (In Progress)

- [${one}] **Phase 1: Billing** - new
- [ ] **Phase 2: Export** - new
`;

function restarted() {
  const ctx = setup('fresh');
  const plan = path.join(ctx.cwd, '.planning');
  fs.rmSync(path.join(plan, 'phases'), { recursive: true });
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(plan, rel)), { recursive: true }); fs.writeFileSync(path.join(plan, rel), text); };
  put('STATE.md', '---\nmilestone: v2.0\n---\n');
  put('ROADMAP.md', V2());
  put('milestones/v1.0-ROADMAP.md', V1);
  for (const d of ['01-setup/01', '02-core/02']) {
    put(`milestones/v1.0-phases/${d}-CONTEXT.md`, 'D-01 [deferred]: cut by musk M-0001\n');
    put(`milestones/v1.0-phases/${d}-01-PLAN.md`, '---\nwave: 1\n---\n<task>\n');
    put(`milestones/v1.0-phases/${d}-VERIFICATION.md`, 'ok\n');
  }
  const rows = (...list) => put('musk/ledger.jsonl', list.map((r) => JSON.stringify(r) + '\n').join(''));
  return { ctx, put, rows };
}
const old = (extra) => ({ ts: '2026-08-01T00:00:00Z', milestone: 'v1.0', phase: '1', ...extra });

test('archived phases of the same number do not count as started', () => {
  const { ctx } = restarted();
  const mc = run(ctx, ['milestone-check']);
  assert.deepEqual([mc.milestone, mc.phases, mc.phases_started, mc.pass_due], ['v2.0 Next', ['1', '2'], [], true]);
});

test('the current milestone keeps its restarted phases, and new rows carry its version', () => {
  const { ctx } = restarted();
  assert.equal(run(ctx, ['pass', '--phase', '1']).milestone, 'v2.0');
  assert.deepEqual(run(ctx, ['stats', '--milestone', 'v2.0']).measured.phases, ['1', '2']);
  assert.deepEqual(run(ctx, ['milestone-check', '--milestone', 'v1.0']).phases, ['1', '2']);
});

test('phase-check: a pass row or CONTEXT.md of the archived phase is no evidence for the new one', () => {
  const { ctx, rows } = restarted();
  assert.equal(run(ctx, ['phase-check', '--phase', '1']).recorded, false, 'the archived CONTEXT.md mentions musk');
  rows(old({ type: 'pass', point: 'discuss:pre' }));
  assert.equal(run(ctx, ['phase-check', '--phase', '1']).recorded, false);
  run(ctx, ['pass', '--phase', '1']);
  assert.equal(run(ctx, ['phase-check', '--phase', '1']).recorded, true);
  rows({ ts: '2026-07-01T00:00:00Z', type: 'pass', phase: '1', point: 'discuss:pre' });
  assert.equal(run(ctx, ['phase-check', '--phase', '1']).recorded, true, 'a row without a milestone keeps counting');
});

test('record: archived VERIFICATION.md files do not finish the new milestone', () => {
  const { ctx, put } = restarted();
  put('phases/01-billing/01-01-PLAN.md', '---\nwave: 1\n---\n<task>\n');
  put('phases/01-billing/01-VERIFICATION.md', 'ok\n');
  put('ROADMAP.md', V2('x'));
  const line = run(ctx, ['record', '--phase', '1'], { json: false });
  assert.match(line, /NEXT STEP for the user: \/gsd-musk-roadmap .*1 unstarted/);
});

test('a phase the current milestone finished and archived early still counts as started', () => {
  const { ctx, put } = restarted();
  // Continued numbering: v1.0's archive holds phase 3 of the milestone that is still running.
  put('ROADMAP.md', V2().replace('Phases 1-2 (in', 'Phases 3-5 (in').replace('Phase 1: Billing', 'Phase 3: Billing').replace('Phase 2: Export', 'Phase 4: Export') + '- [x] **Phase 5: Renamed since**\n');
  put('milestones/v1.0-phases/03-billing/03-01-PLAN.md', '---\nwave: 1\n---\n');
  put('milestones/v1.0-phases/05-old-name/05-01-PLAN.md', '---\nwave: 1\n---\n');
  put('milestones/v2.0-phases/04-anything/04-01-PLAN.md', '---\nwave: 1\n---\n');
  assert.deepEqual(run(ctx, ['milestone-check']).phases_started, ['3', '4', '5'], 'by title, by version dir, by tick');
});

test('restarted numbers under a shipped heading instead of a <details> block', () => {
  const { ctx, put } = restarted();
  put('ROADMAP.md', V2().replace(/<details>[\s\S]*<\/details>/, '### ✅ v1.0 Base\n\n- [x] **Phase 1: Setup**\n- [x] **Phase 2: Core**'));
  assert.deepEqual([run(ctx, ['milestone-check']).phases_started, run(ctx, ['milestone-check']).pass_due], [[], true]);
});

test('a restarted phase the roadmap does not title is told apart by its dir', () => {
  const { ctx, put } = restarted();
  put('ROADMAP.md', '# Roadmap\n\n- 🚧 **v2.0 Next** - Phases 1-2 (in progress)\n');
  put('phases/01-billing/01-01-PLAN.md', '---\nwave: 1\n---\n');
  put('phases/02-core/02-01-PLAN.md', '---\nwave: 1\n---\n');
  assert.deepEqual(run(ctx, ['stats', '--milestone', 'v2.0']).measured.phases, ['1'], 'phase 2 kept its archived name');
});

test('a row whose milestone does not hold the phase counts for the phase', () => {
  const { ctx, rows } = restarted();
  rows(old({ type: 'pass', point: 'discuss:pre', milestone: 'v1.9' }));
  assert.equal(run(ctx, ['phase-check', '--phase', '1']).recorded, true);
});

test('milestone-check of an archived milestone reads the ticks in its shipped section', () => {
  const { ctx, put } = restarted();
  fs.rmSync(path.join(ctx.cwd, '.planning/milestones/v1.0-phases'), { recursive: true });
  put('milestones/v1.0-ROADMAP.md', '# Roadmap\n\n### ✅ v1.0 Base\n\n- [x] **Phase 1: Setup**\n- [x] **Phase 2: Core**\n\n## Phase Details\n\n### Phase 1: Setup\n### Phase 2: Core\n');
  const mc = run(ctx, ['milestone-check', '--milestone', 'v1.0']);
  assert.deepEqual([mc.phases, mc.pass_due], [['1', '2'], false]);
});

test('an early archived phase is recognized by a title in any script', () => {
  const { ctx, put } = restarted();
  put('ROADMAP.md', V2().replace('Phases 1-2 (in', 'Phases 3-5 (in').replace('Phase 1: Billing', 'Phase 3: 請求').replace('Phase 2: Export', 'Phase 4: Экспорт') + '- [ ] **Phase 5: 検索**\n');
  put('milestones/v1.0-ROADMAP.md', V1 + '- [x] **Phase 3: 請求**\n- [x] **Phase 4: Экспорт**\n- [x] **Phase 5: 輸出**\n');
  // gsd-core's slugs: CJK titles leave none, Cyrillic ones are transliterated.
  for (const d of ['03-/03', '04-eksport/04', '05-/05']) put(`milestones/v1.0-phases/${d}-01-PLAN.md`, '---\nwave: 1\n---\n');
  assert.deepEqual(run(ctx, ['milestone-check']).phases_started, ['3', '4'], 'phase 5 has another name now');
  assert.equal(run(ctx, ['pass', '--phase', '3']).milestone, 'v1.0', 'its archive holds it');
  assert.equal(run(ctx, ['pass', '--phase', '5']).milestone, 'v2.0');
  fs.rmSync(path.join(ctx.cwd, '.planning/milestones/v1.0-ROADMAP.md'));
  assert.deepEqual(run(ctx, ['milestone-check']).phases_started, ['3', '5'], 'no name left to compare');
});

test('stats --phase leaves out the cuts of the archived phase of the same number', () => {
  const { ctx, rows } = restarted();
  const cut = { type: 'cut', class: 'impl', unit: 'task', ref: 'x', reason: 'r', status: 'applied', qty: 1 };
  rows(old({ ...cut, id: 'M-0001' }), { ...cut, id: 'M-0002', ts: '2026-07-01T00:00:00Z', phase: '1' });
  run(ctx, ['log', '--class', 'impl', '--unit', 'task', '--ref', 'y', '--reason', 'r', '--phase', '1']);
  const s = run(ctx, ['stats', '--phase', '1']);
  assert.deepEqual([s.cuts.applied, s.ambiguous], [1, 1]);
  assert.equal(run(ctx, ['stats', '--phase', '1', '--milestone', 'v1.0']).cuts.applied, 1);
});

test('calibrate: the archived phase\'s snapshot does not stand in for the new phase\'s transcripts', () => {
  const { ctx, rows } = restarted();
  const measured = { plans: 1, tasks: 1, tokens: 9000000, cache_read: 0, basis: 'harness' };
  rows(old({ type: 'snapshot', measured, estimated: {} }));
  assert.equal(run(ctx, ['calibrate']).by_phase['1'].tokens_total, 9000000, 'nothing newer is known');
  const dir = path.join(ctx.home, '.claude', 'projects', projectSlug(ctx.cwd));
  fs.mkdirSync(dir, { recursive: true });
  const usage = { input_tokens: 500, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 };
  fs.writeFileSync(path.join(dir, 's1.jsonl'), [
    { type: 'user', timestamp: '2026-09-01T00:00:00Z', message: { role: 'user', content: '<command-name>/gsd-plan-phase</command-name>\n<command-args>1</command-args>' } },
    { type: 'assistant', timestamp: '2026-09-01T00:00:01Z', message: { id: 'm1', role: 'assistant', content: [], usage } },
  ].map((l) => JSON.stringify(l) + '\n').join(''));
  assert.equal(run(ctx, ['calibrate']).by_phase['1'].tokens_total, 500);
  // A row that names no milestone may be the archived phase's as well.
  const { milestone, ...unplaced } = old({ type: 'snapshot', measured, estimated: {}, attribution: 2 });
  rows(unplaced);
  assert.equal(run(ctx, ['calibrate']).by_phase['1'].tokens_total, 500);
});

test('calibrate: without transcripts, a phase\'s own snapshot beats the archived one\'s', () => {
  const { ctx, rows } = restarted();
  const snap = (tokens, ts, extra = {}) => ({ ...old({ type: 'snapshot', measured: { plans: 1, tasks: 1, tokens, cache_read: 0, basis: 'harness' }, estimated: {} }), ts, ...extra });
  const tokens = (...list) => { rows(...list); return run(ctx, ['calibrate']).by_phase['1'].tokens_total; };
  const [v1, v2] = [snap(9000000, '2026-08-01T00:00:00Z'), snap(2000000, '2026-09-01T00:00:00Z', { milestone: 'v2.0' })];
  assert.equal(tokens(v1, v2), 2000000);
  assert.equal(tokens(v2, v1), 2000000);
  assert.equal(tokens(v1, v2, snap(1000, '2026-09-09T00:00:00Z', { milestone: 'v2.0' })), 2000000, 'the fullest of its own');
  const unplaced = (s) => ({ ...s, milestone: undefined });
  assert.equal(tokens(v1, unplaced(v1), unplaced(v2)), 2000000, 'unclear ones: the latest, most likely the current phase\'s');
});
