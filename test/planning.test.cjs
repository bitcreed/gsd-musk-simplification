'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setup, run } = require('./helpers.cjs');
const { parseFrontmatter, normPhase, sameName } = require('../lib/planning.cjs');

test('milestone-check: phases with CONTEXT/PLAN are started; the pass stays due for the rest', () => {
  const r = run(setup('proj'), ['milestone-check']);
  assert.equal(r.milestone, 'v1.1 Lean');
  assert.deepEqual(r.phases, ['3', '4', '5']);
  assert.deepEqual(r.phases_started, ['3', '4']);
  assert.equal(r.pass_due, true, 'phase 5 is still unstarted');
  assert.equal(r.marker, path.join('.planning', 'musk', 'MILESTONE-v1.1.md'));
});

test('milestone-check: pass_due on a fresh milestone, not once the marker exists', () => {
  const ctx = setup('fresh');
  const r = run(ctx, ['milestone-check']);
  assert.deepEqual(r.phases_started, []);
  assert.equal(r.marker_exists, false);
  assert.equal(r.pass_due, true);
  assert.deepEqual([r.run, r.first_of_milestone], [undefined, undefined], 'pass_due is the one verdict');
  fs.mkdirSync(path.join(ctx.cwd, '.planning/musk'), { recursive: true });
  fs.writeFileSync(path.join(ctx.cwd, r.marker), '# done\n');
  const again = run(ctx, ['milestone-check']);
  assert.equal(again.marker_exists, true);
  assert.equal(again.pass_due, false);
});

test('milestone-check never throws without a ROADMAP', () => {
  const ctx = setup('fresh');
  fs.rmSync(path.join(ctx.cwd, '.planning/ROADMAP.md'));
  const r = run(ctx, ['milestone-check']);
  assert.equal(r.pass_due, false);
  assert.ok(r.notes.length);
});

test('audit: linear chain merge + quick_eligible', () => {
  const r = run(setup(), ['audit', '--phase', '4']);
  assert.equal(r.plans, 3);
  assert.equal(r.total_tasks, 3);
  assert.equal(r.waves, 3);
  assert.deepEqual(r.merge_candidates, [{ plans: ['4-01', '4-02', '4-03'], tasks: 3, reason: 'linear-chain', files_overlap: true }]);
  assert.equal(r.quick_eligible, true);
});

test('audit: same-wave merge; large phase not quick-eligible', () => {
  const r = run(setup(), ['audit', '--phase', '03']);
  assert.equal(r.plans, 4);
  assert.equal(r.total_tasks, 8);
  assert.deepEqual(r.per_plan.map((p) => p.tasks), [2, 1, 3, 2]);
  assert.deepEqual(r.merge_candidates, [{ plans: ['3-02', '3-04'], tasks: 3, reason: 'same-wave', files_overlap: true }]);
  assert.equal(r.quick_eligible, false);
});

test('audit: two small plans merge even past the 3-task cap; small beside large does not', () => {
  const r = run(setup(), ['audit', '--phase', '6']);
  assert.deepEqual(r.per_plan.map((p) => p.tasks), [2, 3, 3, 2, 2]);
  assert.deepEqual(r.merge_candidates, [{ plans: ['6-04', '6-05'], tasks: 4, reason: 'linear-chain', files_overlap: false }]);
});

test('audit: unplanned phase reports zero plans and null quick_eligible', () => {
  const r = run(setup(), ['audit', '--phase', '5']);
  assert.equal(r.plans, 0);
  assert.equal(r.quick_eligible, null);
  assert.throws(() => run(setup(), ['audit']), /--phase/);
});

test('frontmatter: inline, quoted and block lists, nested map', () => {
  const fm = parseFrontmatter('---\nwave: 2\ndepends_on: ["07.1-01", 07.1-02]\nfiles_modified:\n  - a.py\n  - "b.py"\nestimate:\n  tasks: 3\n---\n');
  assert.equal(fm.wave, 2);
  assert.deepEqual(fm.depends_on, ['07.1-01', '07.1-02']);
  assert.deepEqual(fm.files_modified, ['a.py', 'b.py']);
  assert.equal(fm.estimate.tasks, 3);
  assert.equal(normPhase('07.1'), '7.1');
  assert.equal(normPhase('Python'), null);
});

test('muskConfig: project keys (nested or flat) over capability.json defaults', () => {
  const { muskConfig } = require('../lib/config.cjs');
  const ctx = setup('proj');
  const deps = { fs, capRoot: path.join(__dirname, '..') };
  const planDir = path.join(ctx.cwd, '.planning');
  fs.writeFileSync(path.join(planDir, 'config.json'), '{}');
  assert.deepEqual(muskConfig(deps, planDir), { enabled: true, scope_cuts: 'defer', lean_lane: true, milestone_pass: true });
  fs.writeFileSync(path.join(planDir, 'config.json'), JSON.stringify({ musk: { scope_cuts: 'ask' }, 'musk.lean_lane': false }));
  assert.deepEqual(muskConfig(deps, planDir), { enabled: true, scope_cuts: 'ask', lean_lane: false, milestone_pass: true });
});

test('milestone-check: bold current-milestone line lists phases; a roadmap without milestones is one', () => {
  const ctx = setup('proj');
  const rm = path.join(ctx.cwd, '.planning/ROADMAP.md');
  const st = path.join(ctx.cwd, '.planning/STATE.md');
  fs.writeFileSync(st, '---\nmilestone: v0.12\n---\n');
  fs.writeFileSync(rm, '# App — Roadmap\n\n## Current Milestone\n\n**v0.12 — Routines** (phases 3-4, 4.1; more 5-5 added 2026-10-01; phase 6 added; Milestone 9 aside)\n\n### Phase 3: A\n### Phase 4: B\n### Phase 4.1: C\n### Phase 5: D\n### Phase 6: E\n### Phase 9: F\n');
  assert.deepEqual(run(ctx, ['milestone-check']).phases, ['3', '4', '4.1', '5', '6']);
  fs.writeFileSync(st, '');
  fs.writeFileSync(rm, '# Roadmap: tool\n\n### Phase 1: A\n### Phase 2: B\n');
  const r = run(ctx, ['milestone-check']);
  assert.deepEqual(r.phases, ['1', '2', '3', '4', '5', '6']); // roadmap phases plus the fixture's phase dirs
  assert.match(r.marker, /MILESTONE-tool\.md$/);
});

test('frontmatter: trailing YAML comments are not part of the value', () => {
  const fm = parseFrontmatter(['---', 'wave: 1  # same wave as 02', 'depends_on: []  # none', 'requirements: # filled by the planner', '  - R-1 # first', '  - "R #2"',
    'files_modified: [a#b.md, "c # d"] # two', "title: it's fine # really", 'estimate: # guess', '  tasks: 3 # or 4', 'empty: "" # x', '---', ''].join('\n'));
  assert.deepEqual(fm, { wave: 1, depends_on: [], requirements: ['R-1', 'R #2'], files_modified: ['a#b.md', 'c # d'], title: "it's fine", estimate: { tasks: 3 }, empty: '' });
});

// proj's milestone v1.1 with its phase list replaced: phases 3 and 4 are started, 5 is not.
function bullets(ctx, lines) {
  const rm = path.join(ctx.cwd, '.planning/ROADMAP.md');
  const text = fs.readFileSync(rm, 'utf8').replace(/- \[ \] \*\*Phase 3[\s\S]*?\n\n/, `${lines.join('\n')}\n\n`);
  fs.writeFileSync(rm, text);
}
const record = (ctx, phase) => run(ctx, ['record', '--phase', phase], { json: false });

test('a ticked plan bullet that mentions a phase does not tick that phase', () => {
  const ctx = setup('proj');
  bullets(ctx, ['- [ ] **Phase 3: Alpha** - x', '  - [x] 03-01-PLAN.md — base used by Phase 5', '- [ ] **Phase 4: Beta**', '- [ ] **Phase 5: Gamma**']);
  assert.equal(run(ctx, ['milestone-check']).pass_due, true);
  for (const b of ['- [x] **Phase 5: Gamma**', '- [x] ~~**Phase 5: Gamma**~~ superseded', '* [X] Phase 05 — Gamma']) {
    const t = setup('proj');
    bullets(t, ['- [ ] **Phase 3: Alpha** - x', '- [ ] **Phase 4: Beta**', b]);
    assert.equal(run(t, ['milestone-check']).pass_due, false, b);
  }
});

test('a ticked phase bullet counts in its common Markdown forms; a to-do that mentions the phase does not untick it', () => {
  const due = (...lines) => {
    const ctx = setup('proj');
    bullets(ctx, ['- [ ] **Phase 3: Alpha** - x', '- [ ] **Phase 4: Beta**', ...lines]);
    return run(ctx, ['milestone-check']).pass_due;
  };
  for (const b of ['[Phase 5: Gamma](x)', '**[Phase 5: Gamma](x.md)**', '✅ **Phase 5: Gamma**', '**~~Phase 5: Gamma~~**', '*Phase 5: Gamma*', '**v1.1 Phase 5: Gamma**']) {
    assert.equal(due(`- [x] ${b}`), false, b);
    assert.equal(due(`- [ ] ${b}`), true, b);
  }
  assert.equal(due('- [x] **Phase 5: Gamma**', '- [ ] Phase 5 UAT on a phone'), false);
  assert.equal(due('- [x] **Phase 5: Gamma**', '- [ ] **Phase 5: Gamma**'), true, 'listed open as well: not done');
  assert.equal(due('- [x] **Phase 5: Gamma**', '- [ ] **Phase 5** - Gamma'), true);
});

test('names: the same phase in any script, shortened, reworded or as an ASCII slug', () => {
  for (const [a, b] of [['請求', '請求'], ['Счета и оплата', 'счета-и-оплата'], ['Über Menü', 'ber-men'], ['Über Menü', 'uber-menu'], ['Billing', 'billing-v2'], ['Billing export rework', 'export-and-billing'], ['—', '—']]) assert.equal(sameName(a, b), true, `${a} / ${b}`);
  for (const [a, b] of [['請求', '輸出'], ['請求 API', '検索 API'], ['Billing', 'Setup'], ['請求', 'setup']]) assert.equal(sameName(a, b), false, `${a} / ${b}`);
});

test('record: a ticked phase needs no milestone pass and does not hold back the retro', () => {
  const ctx = setup('proj');
  bullets(ctx, ['- [ ] **Phase 3: Alpha** - x', '- [x] **Phase 4: Beta**', '- [x] **Phase 5: Gamma** - superseded']);
  assert.equal(run(ctx, ['milestone-check']).pass_due, false);
  assert.match(record(ctx, '3'), /NEXT STEP for the user: \/gsd-musk-retro/);
});

test('a phase ticked only under a shipped heading is still ticked', () => {
  const ctx = setup('fresh');
  fs.writeFileSync(path.join(ctx.cwd, '.planning/STATE.md'), '---\nmilestone: v1.2\n---\n');
  fs.writeFileSync(path.join(ctx.cwd, '.planning/ROADMAP.md'), '# Roadmap\n\n### ✅ v1.2 Store\n\n- [x] Phase 3: Alpha\n- [x] Phase 4: Beta\n');
  const mc = run(ctx, ['milestone-check']);
  assert.deepEqual([mc.phases, mc.pass_due], [['3', '4'], false]);
});
