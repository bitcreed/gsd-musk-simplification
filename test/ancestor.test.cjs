'use strict';

// Sessions filed under an ancestor's transcript dir: a coordinator started in a workspace root
// (<tmp>/ws) that works on the project (<tmp>/ws/app) through subagents. Fixtures are synthetic.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { projectSlug, ancestorDirs, mentionsPath } = require('../lib/transcripts.cjs');
const { calibrate } = require('../lib/calibrate.cjs');

let n = 0;
const usage = (tokens) => ({ input_tokens: tokens, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 });
const ts = () => `2026-09-01T10:${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}.000Z`;
const asst = (cwd, tokens, content = [{ type: 'text', text: 'ok' }]) => { n++; return { type: 'assistant', cwd, timestamp: ts(), message: { id: `msg_${n}`, role: 'assistant', content, usage: usage(tokens) } }; };
const user = (cwd, content) => { n++; return { type: 'user', cwd, timestamp: ts(), message: { role: 'user', content } }; };
const spawn = (cwd, id, input) => asst(cwd, 1, [{ type: 'tool_use', id, name: 'Agent', input }]);
const result = (cwd, id, agentId) => { n++; return { type: 'user', cwd, timestamp: ts(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'done' }] }, toolUseResult: { agentId } }; };

// home = <tmp>, so the only ancestor below $HOME is <tmp>/ws.
function workspace() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'musk-anc-'));
  const ws = path.join(home, 'ws');
  const app = path.join(ws, 'app');
  fs.mkdirSync(path.join(app, '.planning'), { recursive: true });
  fs.writeFileSync(path.join(app, '.planning', 'ROADMAP.md'), '### Phase 3: Thing\n');
  const dirOf = (p) => path.join(home, '.claude', 'projects', projectSlug(p));
  const deps = { fs, homedir: () => home, now: () => new Date('2026-09-02T00:00:00Z') };
  const write = (file, lines) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n');
  };
  const sub = (session, id, lines, meta) => {
    write(path.join(dirOf(ws), session, 'subagents', `agent-${id}.jsonl`), lines);
    if (meta) fs.writeFileSync(path.join(dirOf(ws), session, 'subagents', `agent-${id}.meta.json`), JSON.stringify(meta));
  };
  return { home, ws, app, dirOf, deps, write, sub, scratch: path.join(home, 'scratch') };
}

test('ancestorDirs: nearest first, up to but not including $HOME', () => {
  const w = workspace();
  assert.deepEqual(ancestorDirs(w.deps, w.app), [w.dirOf(w.ws)]);
  assert.deepEqual(ancestorDirs(w.deps, path.join(w.app, 'pkg')), [w.dirOf(w.app), w.dirOf(w.ws)]);
  assert.deepEqual(ancestorDirs(w.deps, w.ws), []);
});

test('mentionsPath: the project path as a whole path only', () => {
  const m = mentionsPath('/ws/app');
  for (const t of ['read /ws/app/.planning/phases/03-x/PLAN.md', 'cd /ws/app', 'in `/ws/app`.', '"/ws/app"']) assert.ok(m(t), t);
  for (const t of ['/ws/app2/.planning', '/ws/app-old', '/ws/app.bak', '/x/ws/app/y', 'ws/app', '']) assert.ok(!m(t), t);
});

test('ancestor session: main lines count only when their own cwd is in the project', () => {
  const w = workspace();
  w.write(path.join(w.dirOf(w.ws), 's1.jsonl'), [
    user(w.ws, 'look around'),
    asst(w.ws, 1000),
    asst(w.app, 100),
    asst(path.join(w.app, 'src'), 20),
    asst(path.join(w.ws, 'app2'), 3000),
    asst(path.join(w.ws, 'other'), 4000),
    asst(path.join(w.scratch, 'x'), 5000),
    asst(w.app, 3),
  ]);
  const c = calibrate(w.deps, w.app);
  assert.equal(c.basis, 'harness');
  assert.equal(c.totals.tokens, 123);
  assert.equal(c.sessions, 1);
  assert.equal(c.ancestor_transcript_sessions, 1);
  assert.equal(c.worktree_transcript_dirs, 0);
});

test('ancestor session: subagents by prompt path, description or cwd; unrelated ones and /ws/app2 are skipped', () => {
  const w = workspace();
  const planPath = path.join(w.app, '.planning', 'phases', '03-thing', '03-01-PLAN.md');
  w.write(path.join(w.dirOf(w.ws), 's1.jsonl'), [
    user(w.ws, 'coordinate'),
    spawn(w.ws, 'tu_ex', { subagent_type: 'gsd-executor', description: 'Execute plan', prompt: `Execute ${planPath}` }),
    result(w.ws, 'tu_ex', 'ex'),
    spawn(w.ws, 'tu_desc', { subagent_type: 'general-purpose', description: `Review ${w.app}`, prompt: 'review the diff' }),
    result(w.ws, 'tu_desc', 'desc'),
    spawn(w.ws, 'tu_cd', { subagent_type: 'general-purpose', description: 'tidy', prompt: 'tidy up' }),
    result(w.ws, 'tu_cd', 'cd'),
    spawn(w.ws, 'tu_other', { subagent_type: 'general-purpose', description: 'other work', prompt: `Fix ${path.join(w.ws, 'other')}/README.md` }),
    result(w.ws, 'tu_other', 'other'),
    spawn(w.ws, 'tu_app2', { subagent_type: 'gsd-executor', description: 'Execute plan', prompt: `Execute ${path.join(w.ws, 'app2')}/.planning/phases/03-x/03-01-PLAN.md` }),
    result(w.ws, 'tu_app2', 'app2'),
  ]);
  // never enters the project: cwd stays in a scratchpad, the prompt names the plan by absolute path
  w.sub('s1', 'ex', [user(w.scratch, `Execute ${planPath}`), asst(w.scratch, 700)]);
  w.sub('s1', 'desc', [user(w.scratch, 'review the diff'), asst(w.scratch, 60)], { agentType: 'general-purpose', description: `Review ${w.app}` });
  // a later line's cwd is in the project
  w.sub('s1', 'cd', [user(path.join(w.ws, 'other'), 'tidy up'), asst(path.join(w.ws, 'other'), 5), asst(w.app, 4)]);
  w.sub('s1', 'other', [user(path.join(w.ws, 'other'), 'fix'), asst(path.join(w.ws, 'other'), 90000)]);
  w.sub('s1', 'app2', [user(path.join(w.ws, 'app2'), 'execute'), asst(path.join(w.ws, 'app2'), 80000)]);
  const c = calibrate(w.deps, w.app);
  assert.equal(c.subagents, 3);
  assert.equal(c.totals.tokens, 700 + 60 + 5 + 4, 'the coordinator\'s own lines ran outside the project');
  assert.equal(c.by_agent_type['gsd-executor'].tokens_total, 700);
  assert.equal(c.by_phase['3'].tokens_total, 700, 'attributed like any subagent');
  assert.equal(c.ancestor_transcript_sessions, 1);
});

test('ancestor session: a kept subagent\'s children count, a session with nothing for the project is unused', () => {
  const w = workspace();
  w.write(path.join(w.dirOf(w.ws), 's1.jsonl'), [
    user(w.ws, 'go'),
    spawn(w.ws, 'tu_p', { subagent_type: 'general-purpose', description: 'drive', prompt: `Drive phase 3 in ${w.app}` }),
    result(w.ws, 'tu_p', 'p'),
  ]);
  w.sub('s1', 'p', [
    user(w.scratch, `Drive phase 3 in ${w.app}`),
    asst(w.scratch, 10, [{ type: 'tool_use', id: 'tu_c', name: 'Agent', input: { subagent_type: 'gsd-planner', description: 'Plan', prompt: 'plan it' } }]),
    result(w.scratch, 'tu_c', 'c'),
  ]);
  w.sub('s1', 'c', [user(w.scratch, 'plan it'), asst(w.scratch, 200)]);
  w.write(path.join(w.dirOf(w.ws), 's2.jsonl'), [user(w.ws, 'unrelated'), asst(w.ws, 999)]);
  const c = calibrate(w.deps, w.app);
  assert.equal(c.totals.tokens, 10 + 200, 'the spawn line itself ran in the workspace root');
  assert.equal(c.subagents, 2);
  assert.equal(c.by_phase['3'].tokens_total, 210, 'the child inherits its parent\'s phase');
  assert.equal(c.ancestor_transcript_sessions, 1);
  assert.equal(c.sessions, 1);
});

test('ancestor dirs: no file or message counts twice, own and worktree dirs keep their behavior', () => {
  const w = workspace();
  const own = [asst(w.app, 100), asst(w.app, 20)];
  w.write(path.join(w.dirOf(w.app), 's1.jsonl'), own);
  w.write(path.join(`${w.dirOf(w.app)}--claude-worktrees-wf`, 's2.jsonl'), [asst(path.join(w.app, '.claude', 'worktrees', 'wf'), 7)]);
  // the same session id under the ancestor (a copy): skipped
  w.write(path.join(w.dirOf(w.ws), 's1.jsonl'), [...own, asst(w.app, 5000)]);
  // a fork into the workspace root: copied history counts once, its new line counts
  w.write(path.join(w.dirOf(w.ws), 's3.jsonl'), [...own, asst(w.ws, 6000), asst(w.app, 3)]);
  const c = calibrate(w.deps, w.app);
  assert.equal(c.totals.tokens, 100 + 20 + 7 + 3);
  assert.equal(c.worktree_transcript_dirs, 1);
  assert.equal(c.ancestor_transcript_sessions, 1);
  assert.equal(c.sessions, 3);
});

test('an ancestor dir with nothing for the project leaves calibrate without transcripts', () => {
  const w = workspace();
  w.write(path.join(w.dirOf(w.ws), 's1.jsonl'), [user(w.ws, 'x'), asst(w.ws, 50), asst(path.join(w.ws, 'app2'), 60)]);
  const c = calibrate(w.deps, w.app);
  assert.equal(c.basis, 'none');
  assert.equal(c.ancestor_transcript_sessions, 0);
});
