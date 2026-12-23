'use strict';

// What is left to do in a milestone, for milestone-check, phase-check and the verify:post reminder.

const path = require('node:path');
const planning = require('./planning.cjs');
const { muskConfig } = require('./config.cjs');

// -> { report, unstarted, ticked }. `report` is milestone-check's output: planning.milestoneCheck
// plus the settings in effect and `pass_due` (the milestone pass never ran, it is enabled, and
// unstarted phases remain for it to trim). `entry`: a --milestone match to check instead of
// planDir's current milestone.
function milestoneStatus(deps, planDir, stateDir, rootPlanDir, root = null, entry = null, ws = null) {
  const mc = planning.milestoneCheck(deps, planDir, stateDir, root, entry);
  const config = muskConfig(deps, planDir, rootPlanDir);
  // A phase ticked `[x]` in ROADMAP.md (done or superseded) has nothing left to trim.
  const text = planning.read(deps, (entry && entry.roadmap) || path.join(planDir, 'ROADMAP.md'));
  const listed = entry && !entry.live ? planning.roadmapPhases(text) : planning.currentPhases(text);
  const ticked = new Set([...listed].filter(([, p]) => p.ticked).map(([n]) => n));
  const unstarted = mc.phases.filter((p) => !mc.phases_started.includes(p) && !ticked.has(p));
  const passDue = Boolean(mc.milestone) && !mc.marker_exists && unstarted.length > 0 && config.milestone_pass !== false && config.enabled !== false;
  return { report: { ...mc, ...(ws ? { ws } : {}), pass_due: passDue, config }, unstarted, ticked };
}

module.exports = { milestoneStatus };
