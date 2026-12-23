'use strict';
// Every command an agent runs from musk's prompt text goes through gsd-core's `gsd_run` launcher.
// A bare `gsd-tools` can resolve to another package's CLI that rejects musk's options, and then
// every log/pass/phase-check call fails without the agent noticing.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { setup, run } = require('./helpers.cjs');

const root = path.join(__dirname, '..');
const prompts = [
  ...fs.readdirSync(path.join(root, 'fragments')).map((f) => path.join('fragments', f)),
  ...fs.readdirSync(path.join(root, 'skills')).map((d) => path.join('skills', d, 'SKILL.md')),
  'musk-router.cjs',
];
const bare = /(^|[\s`(])gsd-tools (musk|config|query|loop)\b/m;

for (const rel of prompts) {
  test(`${rel} calls gsd_run, not bare gsd-tools`, () => {
    const text = fs.readFileSync(path.join(root, rel), 'utf8')
      .split('\n').filter((l) => !/^\s*(\/\/|\*)/.test(l)).join('\n'); // code comments may name the CLI
    assert.doesNotMatch(text, bare);
  });
}

test('approved cuts are not logged as inferred, and every cut is logged before the edit that names its id', () => {
  const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
  const frag = read('fragments/discuss-pre.md');
  assert.match(frag, /approved: omit `--inferred`/);
  assert.match(frag, /Log each cut before you edit/);
  assert.match(frag, /Status to `Deferred \(musk <M-id>\)`/);
  assert.match(read('skills/musk-roadmap/SKILL.md'), /Log each cut first/);
});

test('the retro reads one milestone, not the whole project', () => {
  const retro = fs.readFileSync(path.join(root, 'skills/musk-retro/SKILL.md'), 'utf8');
  assert.match(retro, /musk stats --milestone <slug> --json` and `gsd_run musk list --milestone <slug> --json/);
  assert.match(retro, /`milestone` is null[^.]*leave `--milestone` out/);
});

test('the retro reviews every unreviewed cut, also those no milestone holds', () => {
  const retro = fs.readFileSync(path.join(root, 'skills/musk-retro/SKILL.md'), 'utf8');
  assert.match(retro, /\*\*unreviewed cuts\*\* \(`unreviewed: true` in the project-wide `gsd_run musk list --json`/);
  const ctx = setup('proj');
  const add = (...a) => run(ctx, ['log', '--class', 'scope', '--unit', 'req', '--ref', 'R', '--reason', 'r', '--inferred', ...a]);
  const [placed, lost] = [add('--phase', '3'), add('--phase', 'quick')];
  assert.equal(lost.milestone, 'v1.1');
  const file = path.join(ctx.cwd, '.planning/musk/ledger.jsonl');
  const { milestone, ...older } = lost;
  fs.writeFileSync(file, [placed, older].map((r) => JSON.stringify(r) + '\n').join(''));
  assert.deepEqual(run(ctx, ['list', '--milestone', 'v1.1']).map((c) => c.id), [placed.id]);
  assert.deepEqual(run(ctx, ['list']).filter((c) => c.unreviewed).map((c) => [c.id, c.milestone]), [[placed.id, 'v1.1'], [lost.id, null]]);
});
