'use strict';

// Projects that run GSD workstreams in parallel: a root milestone, live workstreams alpha and
// beta, and workstream gamma archived to milestones/ws-gamma-<date>/. Phase 3 is the root's and
// gamma's, phase 7 alpha's and beta's (fixtures/multi). Hooks run without --ws, all musk state
// lives in the root .planning/musk, and transcripts name the workstream through --ws or paths.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setup, run } = require('./helpers.cjs');
const { projectSlug, commandSwitch, wsOf } = require('../lib/transcripts.cjs');
const { parseArgs } = require('../musk-router.cjs');

const ledgerOf = (ctx) => fs.readFileSync(path.join(ctx.cwd, '.planning/musk/ledger.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
const appendRows = (ctx, rows) => {
  fs.mkdirSync(path.join(ctx.cwd, '.planning/musk'), { recursive: true });
  fs.appendFileSync(path.join(ctx.cwd, '.planning/musk/ledger.jsonl'), rows.map((r) => JSON.stringify(r) + '\n').join(''));
};
const cut = (extra) => ['log', '--class', 'impl', '--unit', 'task', '--ref', 'T', '--reason', 'r', ...extra];

// --- transcripts ---------------------------------------------------------------------------
let n = 0;
const ts = () => `2026-10-05T10:${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}.000Z`;
const usage = (t) => ({ input_tokens: t, cache_creation_input_tokens: 0, cache_read_input_tokens: 10, output_tokens: 0 });
const asst = (t, content = [{ type: 'text', text: 'ok' }]) => { n++; return { type: 'assistant', timestamp: ts(), message: { id: `msg_${n}`, role: 'assistant', content, usage: usage(t) } }; };
const cmd = (name, args = '') => { n++; return { type: 'user', timestamp: ts(), message: { role: 'user', content: `<command-name>${name}</command-name>\n<command-args>${args}</command-args>` } }; };
const result = (id, agentId) => { n++; return { type: 'user', timestamp: ts(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'done' }] }, toolUseResult: { agentId } }; };
const tool = (name, input, id = `toolu_${n + 1}`) => ({ type: 'tool_use', id, name, input });
const spawn = (type, description, prompt, id) => tool('Agent', { subagent_type: type, description, prompt }, id);

function withTranscripts(ctx) {
  const dir = path.join(ctx.home, '.claude', 'projects', projectSlug(ctx.cwd));
  const write = (file, lines) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  };
  const sub = (id, meta, prompt, lines) => {
    write(path.join(dir, 's1', 'subagents', `agent-${id}.jsonl`), [{ type: 'user', timestamp: ts(), message: { role: 'user', content: prompt } }, ...lines]);
    fs.writeFileSync(path.join(dir, 's1', 'subagents', `agent-${id}.meta.json`), JSON.stringify(meta));
  };
  const drive = 'Run `/gsd-execute-phase 8 --ws beta`. Another session runs Phase 5 of workstream alpha.';
  const exec5 = 'Execute .planning/workstreams/alpha/phases/05-alpha-five/05-01-PLAN.md';
  const exec6 = 'Read .planning/milestones/ws-gamma-2026-10-01/milestones/v1.5-phases/06-gamma-six/06-01-PLAN.md';
  write(path.join(dir, 's1.jsonl'), [
    cmd('/gsd-execute-phase', '7 --ws beta'), asst(1000),
    cmd('/gsd-execute-phase', '7'), asst(50), // alpha and beta both have a phase 7
    cmd('/gsd-plan-phase', '5'), asst(200), // only alpha has a phase 5
    cmd('/gsd-discuss-phase', '3'), asst(30), // the root and gamma have a phase 3
    cmd('/gsd-execute-phase', '3 --ws gamma'), asst(70),
    cmd('/gsd-verify-work', '7'), asst(15), asst(25, [tool('Bash', { command: 'gsd_run state load --ws alpha' })]),
    cmd('/gsd-execute-phase', '99'), asst(9), // no scope has a phase 99: the spawns below are unattributed
    asst(40, [spawn('general-purpose', 'Drive the other workstream', drive, 'toolu_d')]), result('toolu_d', 'd'),
    asst(5, [spawn('gsd-executor', 'Execute plan 01 of phase 5', exec5, 'toolu_e5')]), result('toolu_e5', 'e5'),
    asst(5, [spawn('gsd-executor', 'Execute plan 01 of phase 6', exec6, 'toolu_g6')]), result('toolu_g6', 'g6'),
  ]);
  sub('d', { agentType: 'general-purpose', description: 'Drive the other workstream' }, drive, [
    asst(100, [tool('Skill', { skill: 'gsd-execute-phase', args: '8 --ws beta' })]),
    asst(300, [spawn('gsd-planner', 'Plan Phase 8', 'plan', 'toolu_p8')]), result('toolu_p8', 'p8'),
    asst(20, [spawn('gsd-planner', 'Plan Phase 99', 'plan', 'toolu_p99')]), result('toolu_p99', 'p99'),
  ]);
  sub('p8', { agentType: 'gsd-planner', description: 'Plan Phase 8', parentAgentId: 'd' }, 'plan', [asst(500)]);
  sub('p99', { agentType: 'gsd-planner', description: 'Plan Phase 99', parentAgentId: 'd' }, 'plan', [asst(600)]);
  sub('e5', { agentType: 'gsd-executor', description: 'Execute plan 01 of phase 5' }, exec5, [asst(4000)]);
  sub('g6', { agentType: 'gsd-executor', description: 'Execute plan 01 of phase 6' }, exec6, [asst(8000)]);
  return ctx;
}

test('workstream names: --ws in command and Skill args, live and archived paths', () => {
  assert.deepEqual(commandSwitch('/gsd-execute-phase', '38 --ws side-b'), { cmd: '/gsd-execute-phase', phase: '38', ws: 'side-b' });
  assert.deepEqual(commandSwitch('gsd-plan-phase', '--ws=2 4'), { cmd: '/gsd-plan-phase', phase: '4', ws: '2' }, 'the ws value is not the phase');
  assert.equal(wsOf('see `.planning/workstreams/alpha/ROADMAP.md`'), 'alpha');
  assert.equal(wsOf('in .planning/milestones/ws-v1-2-x-2026-10-01/milestones/'), 'v1-2-x');
  assert.equal(wsOf('run it with --ws beta. Then stop'), 'beta');
  assert.equal(wsOf('no workstream here'), null);
});

test('calibrate: one calibration over every scope, phases keyed by workstream', () => {
  const ctx = withTranscripts(setup('multi'));
  const c = run(ctx, ['calibrate'], { env: { GSD_WORKSTREAM: 'beta' } });
  const bp = c.by_phase;
  assert.equal(bp['beta:7'].tokens_total, 1000);
  assert.equal(bp['7'].tokens_total, 50, 'phase 7 without a ws is ambiguous: kept bare');
  assert.match(c.notes.join('\n'), /2 phase number\(s\) owned by several scopes.*\(3, 7\)/);
  assert.equal(bp['alpha:5'].tokens_total, 200 + 4000, 'unique owner; executor via its workstream path');
  assert.equal(bp['3'].tokens_total, 30);
  assert.equal(bp['gamma:3'].tokens_total, 70, 'an archived workstream named by --ws');
  assert.equal(bp['gamma:6'].tokens_total, 8000, 'an archived milestone phase dir');
  assert.equal(bp['alpha:7'].tokens_total, 15 + 25, 'a gsd-tools call with --ws names the segment\'s workstream');
  // The driver mentions alpha's phase 5 but works on beta; its planner for an unknown phase 99 is
  // dropped, never charged to the driver's phase.
  assert.equal(bp['beta:8'].tokens_total, 100 + 300 + 20 + 500, 'its prompt runs phase 8');
  assert.equal(c.totals.attributed_to_phase, 1000 + 50 + 4200 + 30 + 70 + 8000 + 40 + 920);
  assert.equal(Object.keys(bp).some((k) => /99/.test(k)), false);
  assert.deepEqual(c.by_milestone['v1.5'], { ws: 'gamma', phases: ['gamma:3', 'gamma:6'], tokens_total: 70 + 8000, cache_read_total: 20 });
  assert.equal(c.by_milestone['v2.0'].tokens_total, 4200 + 40);
  assert.equal(c.by_milestone['v1.1'].tokens_total, 30, 'the root milestone: bare keys');
});

test('archived workstream milestones: milestone-check, audit and stats reach them with --milestone', () => {
  const ctx = withTranscripts(setup('multi'));
  const mc = run(ctx, ['milestone-check', '--milestone', 'v1.5']);
  assert.equal(mc.milestone, 'v1.5 Side');
  assert.equal(mc.ws, 'gamma');
  assert.deepEqual(mc.phases, ['3', '6']);
  assert.deepEqual(mc.phases_started, ['3', '6']);
  assert.equal(mc.marker, path.join('.planning', 'musk', 'MILESTONE-v1.5.md'), 'the retro writes RETRO-v1.5.md beside it');
  assert.equal(mc.pass_due, false);
  assert.throws(() => run(ctx, ['milestone-check', '--milestone', 'v9.9']), /no milestone v9\.9/);

  // A phase only an archive holds is found without --milestone; a shared number needs it.
  assert.deepEqual([run(ctx, ['audit', '--phase', '6']).plans, run(ctx, ['audit', '--phase', '6']).milestone], [1, 'v1.5']);
  const a3 = run(ctx, ['audit', '--phase', '3', '--milestone', 'v1.5']);
  assert.deepEqual([a3.plans, a3.total_tasks, a3.ws], [1, 1, 'gamma']);
  assert.equal(run(ctx, ['audit', '--phase', '3']).total_tasks, 2, 'the live root phase 3');

  run(ctx, ['calibrate']);
  appendRows(ctx, [
    { id: 'M-0001', ts: '2026-09-20T00:00:00Z', type: 'cut', class: 'impl', unit: 'task', ref: 'x', reason: 'r', phase: '6', status: 'applied', qty: 1 },
    { id: 'M-0002', ts: '2026-09-20T00:00:00Z', type: 'cut', class: 'impl', unit: 'task', ref: 'y', reason: 'r', phase: '3', status: 'applied', qty: 1 },
    { ts: '2026-09-20T00:00:00Z', type: 'pass', phase: '6', point: 'discuss:pre' },
  ]);
  const s = run(ctx, ['stats', '--milestone', 'v1.5']);
  assert.equal(s.milestone, 'v1.5');
  assert.equal(s.cuts.applied, 1, 'phase 6 is only v1.5\'s; phase 3 is ambiguous');
  assert.equal(s.ambiguous, 1);
  assert.deepEqual(s.measured, { phases: ['gamma:3', 'gamma:6'], tokens: 8070, cache_read: 20, basis: 'harness' });
  assert.equal(s.pass_cost.injections.discuss, 1);
  const s6 = run(ctx, ['stats', '--phase', '6']);
  assert.deepEqual([s6.key, s6.measured.tokens], ['gamma:6', 8000], 'an archived phase keeps its workstream key');
});

test('hooks without --ws act on the scope that owns the phase, whatever GSD_WORKSTREAM says', () => {
  const ctx = withTranscripts(setup('multi'));
  const stale = { GSD_WORKSTREAM: 'beta' };
  // verify:post for alpha's phase 5 under a stale beta pointer
  const line = run(ctx, ['record', '--phase', '5'], { json: false, env: stale });
  assert.match(line, /^musk: net /);
  const snap = ledgerOf(ctx).at(-1);
  assert.deepEqual([snap.phase, snap.ws, snap.milestone], ['5', 'alpha', 'v2.0']);
  assert.deepEqual(snap.measured, { plans: 1, tasks: 3, tokens: 4200, cache_read: 20, basis: 'harness' });

  assert.equal(run(ctx, ['milestone-check', '--phase', '8']).milestone, 'v3.0');
  assert.equal(run(ctx, ['milestone-check', '--phase', '8']).ws, 'beta');
  assert.equal(run(ctx, ['milestone-check', '--phase', '7'], { env: { GSD_WORKSTREAM: 'alpha' } }).ws, 'alpha', 'the pointer wins when it owns the phase');
  assert.equal(run(ctx, ['milestone-check', '--phase', '7']).milestone, 'v1.1 Line', 'two owners and no pointer: as before');

  const p = run(ctx, ['pass', '--phase', '8'], { env: stale });
  assert.deepEqual([p.ws, p.milestone], ['beta', 'v3.0']);
  run(ctx, ['pass', '--phase', '7'], { env: { GSD_WORKSTREAM: 'beta' } });
  // A pass for beta's phase 7 is not alpha's.
  assert.equal(run(ctx, ['phase-check', '--phase', '7'], { env: { GSD_WORKSTREAM: 'alpha' } }).recorded, false);
  assert.equal(run(ctx, ['phase-check', '--phase', '7'], { env: stale }).recorded, true);
  assert.equal(run(ctx, ['audit', '--phase', '7'], { env: stale }).plans, 2);
  assert.equal(run(ctx, ['audit', '--phase', '5'], { env: stale }).plans, 1);
});

test('record reminds about the retro of the workstream milestone that just finished', () => {
  const ctx = setup('multi');
  const beta = path.join(ctx.cwd, '.planning/workstreams/beta/phases');
  fs.writeFileSync(path.join(beta, '07-beta-seven/07-VERIFICATION.md'), 'ok');
  assert.match(run(ctx, ['record', '--phase', '8'], { json: false, env: { GSD_WORKSTREAM: 'alpha' } }), /NEXT STEP for the user: \/gsd-musk-retro/);
});

test('new rows record ws and milestone; quick:<id> names the quick task and its scope', () => {
  const ctx = setup('multi');
  const a = run(ctx, cut(['--phase', '7']), { env: { GSD_WORKSTREAM: 'alpha' } });
  assert.deepEqual([a.phase, a.ws, a.milestone], ['7', 'alpha', 'v2.0']);
  const r = run(ctx, cut(['--phase', '4']));
  assert.deepEqual([r.phase, r.ws, r.milestone], ['4', undefined, 'v1.1']);
  const q = run(ctx, cut(['--phase', 'quick:261002-def']));
  assert.deepEqual([q.phase, q.quick, q.ws, q.milestone], ['quick', '261002-def', 'alpha', 'v2.0']);
  const qa = run(ctx, cut(['--phase', 'quick:260915-ghi']));
  assert.deepEqual([qa.ws, qa.milestone], ['gamma', 'v1.5'], 'a quick task in an archived workstream');
  assert.equal(run(ctx, cut(['--phase', 'quick'])).phase, 'quick', 'the older spelling still logs');
  const late = run(ctx, cut(['--phase', '6']));
  assert.deepEqual([late.ws, late.milestone], ['gamma', 'v1.5'], 'a phase only an archive holds');
  assert.equal(run(ctx, cut(['--phase', '6', '--milestone', 'v1.5'])).ws, 'gamma');
  assert.throws(() => run(ctx, cut(['--phase', '6', '--milestone', 'v7'])), /no milestone v7/);
});

test('older rows: milestone derived from a phase one milestone holds, quick ids from ref; attribute settles the rest', () => {
  const ctx = setup('multi');
  const row = (id, phase, ref) => ({ id, ts: '2026-09-20T00:00:00Z', type: 'cut', class: 'impl', unit: 'task', ref, reason: 'r', phase, status: 'applied', qty: 1 });
  appendRows(ctx, [row('M-0001', '6', 'a'), row('M-0002', '7', 'b'), row('M-0003', 'quick', '260915-ghi: tidy'), row('M-0004', '1', 'c'), row('M-0005', 'quick', '261001-abc: x')]);
  const before = fs.readFileSync(path.join(ctx.cwd, '.planning/musk/ledger.jsonl'), 'utf8');
  const list = Object.fromEntries(run(ctx, ['list']).map((c) => [c.id, c]));
  assert.deepEqual([list['M-0001'].ws, list['M-0001'].milestone], ['gamma', 'v1.5']);
  assert.deepEqual(list['M-0002'].ambiguous, ['alpha:v2.0', 'beta:v3.0']);
  assert.equal(list['M-0002'].milestone, null);
  assert.deepEqual([list['M-0003'].ws, list['M-0003'].milestone], ['gamma', 'v1.5']);
  assert.deepEqual([list['M-0004'].ws, list['M-0004'].milestone], [null, 'v1.0']);
  assert.deepEqual([list['M-0005'].ws, list['M-0005'].milestone], [null, 'v1.1'], 'a live root quick task: the current milestone');
  assert.match(run(ctx, ['list'], { json: false }), /M-0002 .*\[AMBIGUOUS alpha:v2\.0\|beta:v3\.0\]/);

  assert.throws(() => run(ctx, ['attribute', 'M-0002', '--milestone', 'v9']), /no milestone v9/);
  assert.throws(() => run(ctx, ['attribute', 'M-0002', 'M-0099', '--milestone', 'v3.0']), /no cut with id M-0099/);
  assert.equal(fs.readFileSync(path.join(ctx.cwd, '.planning/musk/ledger.jsonl'), 'utf8'), before, 'a bad id writes nothing');
  const added = run(ctx, ['attribute', 'M-0002', '--milestone', 'v3.0']);
  assert.deepEqual(added.map((x) => [x.type, x.id, x.milestone, x.ws]), [['attribute', 'M-0002', 'v3.0', 'beta']]);
  assert.ok(fs.readFileSync(path.join(ctx.cwd, '.planning/musk/ledger.jsonl'), 'utf8').startsWith(before), 'append-only');

  assert.deepEqual(run(ctx, ['list', '--milestone', 'v3.0']).map((c) => c.id), ['M-0002']);
  assert.deepEqual(run(ctx, ['list', '--workstream', 'gamma']).map((c) => c.id), ['M-0001', 'M-0003']);
  assert.deepEqual(run(ctx, ['list', '--ws', 'gamma', '--phase', 'quick']).map((c) => c.id), ['M-0003']);
  assert.deepEqual(run(ctx, ['list', '--phase', 'quick:261001-abc']).map((c) => c.id), ['M-0005']);
  assert.equal(run(ctx, ['stats', '--phase', '7', '--milestone', 'v3.0']).cuts.applied, 1);
  assert.equal(run(ctx, ['stats', '--phase', '7', '--milestone', 'v2.0']).cuts.applied, 0);
  assert.equal(run(ctx, ['stats', '--workstream', 'gamma']).cuts.applied, 2);
  assert.equal(run(ctx, ['stats']).cuts.applied, 5, 'no filter: every row');
});

test('a phase with no transcript data keeps the cost its snapshots measured', () => {
  const ctx = setup('multi');
  const snap = (tokens, at) => ({ ts: at, type: 'snapshot', phase: '1', measured: { plans: 1, tasks: 1, tokens, cache_read: 9, basis: 'harness' }, estimated: {} });
  appendRows(ctx, [snap(1000, '2026-08-01T00:00:00Z'), snap(5000, '2026-08-02T00:00:00Z'), { ts: '2026-08-03T00:00:00Z', type: 'snapshot', phase: '2', measured: { plans: null, tokens: null, basis: 'none' } }]);
  withTranscripts(ctx);
  const c = run(ctx, ['calibrate']);
  assert.deepEqual(c.by_phase['1'], { tokens_total: 5000, cache_read_total: 9, by_agent_type: {}, basis: 'snapshot', snapshot_ts: '2026-08-02T00:00:00Z' });
  assert.equal(c.by_phase['2'], undefined);
  assert.equal(c.by_milestone['v1.0'].tokens_total, 5000);
  assert.match(c.notes.join('\n'), /1 phase\(s\) whose transcripts are gone or incomplete take the cost a snapshot measured/);
  assert.equal(run(ctx, ['stats', '--milestone', 'v1.0']).measured.basis, 'snapshot');
  // A snapshot never re-records a snapshot-derived figure as a measurement of its own.
  run(ctx, ['record', '--phase', '1'], { json: false });
  assert.deepEqual(ledgerOf(ctx).at(-1).measured.basis, 'none');
  // Phase 7 is alpha's and beta's: a row naming neither replaces no live data.
  appendRows(ctx, [{ ...snap(9000000, '2026-08-01T00:00:00Z'), phase: '7', attribution: 2 }]);
  assert.equal(run(ctx, ['calibrate']).by_phase['7'].tokens_total, 50);
});

test('--workstream root names the root scope, unless a workstream has that name', () => {
  const ctx = setup('multi');
  run(ctx, cut(['--phase', '4']));
  run(ctx, cut(['--phase', '5']));
  assert.deepEqual(run(ctx, ['list', '--workstream', 'root']).map((c) => c.phase), ['4']);
  assert.equal(run(ctx, ['stats', '--workstream', 'root']).cuts.applied, 1);
  fs.mkdirSync(path.join(ctx.cwd, '.planning/workstreams/root'));
  assert.deepEqual(run(ctx, ['list', '--workstream', 'root']), []);
});

test('--milestone, --ws and --workstream take values', () => {
  assert.deepEqual(parseArgs(['--milestone', 'v1.5', '--ws', 'a', '--workstream', 'b', 'M-1']).flags, { milestone: 'v1.5', ws: 'a', workstream: 'b' });
});

test('prompts name the quick id and the phase for the milestone check', () => {
  const frag = (f) => fs.readFileSync(path.join(__dirname, '..', 'fragments', f), 'utf8');
  assert.match(frag('plan-pre-planner.md'), /--phase <N\|quick:<id>>/);
  assert.match(frag('discuss-pre-milestone.md'), /milestone-check --phase <N>/);
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'capability.json'), 'utf8'));
  assert.ok(manifest.commands[0].subcommands.includes('attribute'));
});

test('real-world-stats: workstream phases, plans and phase dirs count like calibrate', () => {
  const { analyse, render, rawSamples } = require('../scripts/real-world-stats.cjs');
  const ctx = withTranscripts(setup('multi'));
  const c = run(ctx, ['calibrate']);
  const [p] = analyse([ctx.cwd], { fs, homedir: () => ctx.home, env: {}, now: () => new Date('2026-10-06T00:00:00Z') });
  // Executed phases are alpha:5 (planned at the root of the session, executed via its workstream
  // path) and gamma:6 (an archived workstream milestone): both only a workstream knows.
  assert.equal(c.samples.per_phase, 2);
  assert.deepEqual(p.t.phase.slice().sort((a, b) => a - b), [4200, 8000]);
  assert.deepEqual(p.t.points.map((x) => x.y).sort((a, b) => a - b), [4000, 8000], 'workstream plans have task counts');
  assert.equal(p.t.phaseTotal, c.totals.attributed_to_phase);
  // Phase dirs in every scope: root 1-4, alpha 5 and 7, beta 7 and 8, gamma 3 and 6.
  assert.equal(p.nPhases, 10);
  assert.equal(p.shape.length, 10);
  const [raw] = rawSamples([p]);
  assert.deepEqual(raw.phase, p.t.phase, '--samples emits the raw samples');
  assert.deepEqual(raw.points, p.t.points);
  assert.match(render([p]), /\| \*\*Pooled\*\* \| – \(n=2\) \| – \(n=2\) \|/);
});

test('real-world-stats: projects without transcripts still get their ceremony shape', () => {
  const { analyse, render } = require('../scripts/real-world-stats.cjs');
  const ctx = setup('multi');
  const deps = { fs, homedir: () => ctx.home, env: {}, now: () => new Date('2026-10-06T00:00:00Z') };
  const text = render(analyse([ctx.cwd], deps));
  assert.match(text, /### Ceremony shape/);
  assert.doesNotMatch(text, /NaN|undefined|Infinity/);
});
