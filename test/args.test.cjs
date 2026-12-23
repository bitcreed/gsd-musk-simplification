'use strict';

// Agents type these commands from a template, so slips are normal: each must fail with a message
// that names the flag, before anything is written to the append-only ledger.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setup, run } = require('./helpers.cjs');

const log = (...extra) => ['log', '--class', 'impl', '--unit', 'task', '--ref', 'T', ...extra];

test('a flag without its value fails instead of taking the next flag', () => {
  const ctx = setup('proj');
  assert.throws(() => run(ctx, log('--reason', '--inferred', '--phase', '3')), /--reason needs a value/);
  assert.throws(() => run(ctx, log('--reason', '--phase=3')), /--reason needs a value/);
  assert.throws(() => run(ctx, ['stats', '--milestone']), /--milestone needs a value/);
  assert.throws(() => run(ctx, log('--reason', 'r', '--inferred=false')), /--inferred takes no value/);
  assert.equal(fs.existsSync(path.join(ctx.cwd, '.planning/musk/ledger.jsonl')), false);
  assert.equal(run(ctx, log('--reason=--inferred')).reason, '--inferred', '= passes any text');
  assert.equal(run(ctx, log('--reason', '--no-verify is gone')).reason, '--no-verify is gone');
});

test('unknown flags and names fail', () => {
  const ctx = setup('multi');
  assert.throws(() => run(ctx, log('--reason', 'r', '--stauts', 'proposed')), /unknown flag --stauts for log.*--status/);
  assert.throws(() => run(ctx, ['pass', '--phase', '3', '--qty', '2']), /unknown flag --qty for pass/);
  assert.throws(() => run(ctx, ['stats', '--workstream', 'typo']), /no workstream typo \(alpha, beta, gamma\)/);
  assert.throws(() => run(ctx, ['list', '--workstream', 'typo']), /no workstream typo/);
  assert.throws(() => run(ctx, ['list', '--class', 'imp']), /--class must be one of scope\|impl\|ceremony/);
  assert.throws(() => run(ctx, ['calibrate', '--since', 'lastweek']), /--since must be an ISO date/);
  assert.equal(run(ctx, ['stats', '--workstream', '']).cuts.applied, 0, 'empty: the root');
});

test('every subcommand accepts the flags gsd-core and gsd_run callers add', () => {
  const ctx = setup('multi');
  for (const sub of ['commit', 'list', 'pass', 'phase-check', 'milestone-check', 'audit', 'calibrate', 'stats']) {
    run(ctx, [sub, '--phase', '3', '--raw', '--json', '--workstream', 'alpha']);
  }
  // The step hooks run as `musk commit|record --phase "N" --raw`; an unset N or a flag a newer host
  // adds must not stop the commit.
  for (const extra of [['--phase', '', '--raw'], ['--phase', '--raw'], ['--phase'], ['--phase', '3', '--new-flag']]) {
    run(ctx, ['commit', ...extra]);
    assert.match(run(ctx, ['record', ...extra], { json: false }), /^musk: net/);
  }
});

test('help lists the subcommands with their flags and writes nothing', () => {
  const ctx = setup('proj');
  const all = run(ctx, ['help'], { json: false });
  for (const sub of ['log', 'record', 'milestone-check']) assert.match(all, new RegExp(`^musk ${sub} `, 'm'));
  assert.equal(run(ctx, ['--help'], { json: false }), all);
  assert.match(run(ctx, ['log', '--help'], { json: false }), /^musk log --class .*--unit .*\[--inferred\]/);
  assert.equal(fs.existsSync(path.join(ctx.cwd, '.planning/musk')), false);
});
