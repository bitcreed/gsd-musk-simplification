'use strict';

// The manual musk steps the loop can't run by itself, detected at verify:post so the user is
// told exactly when one is due (and never otherwise).

const path = require('node:path');
const planning = require('./planning.cjs');
const { milestoneStatus } = require('./milestone.cjs');

// Returns { skill, why } for the one manual step that is due now, or null.
function dueStep(deps, planDir, phase, stateDir = planDir, rootPlanDir = planDir) {
  const { report: mc, unstarted, ticked } = milestoneStatus(deps, planDir, stateDir, rootPlanDir);
  if (!mc.milestone || !mc.phases.length) return null;
  const current = phase ? planning.normPhase(String(phase)) : null;
  const slug = path.basename(mc.marker).replace(/^MILESTONE-|\.md$/g, '');

  const dirOf = planning.currentPhaseDirs(deps, planDir);
  const verified = (p) => { const d = dirOf(p); return Boolean(d) && planning.list(deps, d.dir).some((f) => /VERIFICATION\.md$/.test(f)); };
  const done = (p) => p === current || ticked.has(p) || verified(p);
  const retroExists = deps.fs.existsSync(path.join(stateDir, 'musk', `RETRO-${slug}.md`));
  if (current && mc.phases.includes(current) && mc.phases.every(done) && !retroExists) {
    return { skill: '/gsd-musk-retro', why: 'last phase of the milestone verified: review cuts, savings and process before /gsd-complete-milestone' };
  }

  const left = unstarted.filter((p) => p !== current);
  if (mc.pass_due && left.length) {
    return { skill: '/gsd-musk-roadmap', why: `milestone pass never ran; it can still trim the ${left.length} unstarted phase(s)` };
  }
  return null;
}

module.exports = { dueStep };
