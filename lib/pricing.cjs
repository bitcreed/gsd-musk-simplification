'use strict';

// Rounded pooled p50s from docs/stats.md, used until n >= 5 locally; per_plan_overhead is a weak
// fit (r² 0.03).
const PRIORS = { per_task: 95000, per_plan_overhead: 150000, per_phase: 4000000, per_quick_task: 450000, per_req: 600000 };
// One /gsd-fast orchestrator run, rounded (docs/stats.md).
const FAST_COST = 45000;
const PHASE_MERGE_SHARE = 0.35;
// Easy to count in the hundreds without being that much work.
const COUNTED = ['test', 'doc', 'file', 'flag'];
const COUNTED_MAX = 5;
// Median 5 criteria per phase (162 phases) x executors' 31% of GSD tokens = 0.06; fixed ceremony is
// not saved.
const CRITERION_SHARE = 0.06;
// Lean skips only researcher and pattern mapper: (3.4% + 0.9%) of all tokens / 82.5% GSD share =
// 5.2% of per_phase (docs/stats.md).
const LEAN_SHARE = 0.05;
const Q = ['p25', 'p50', 'p75'];

function effectivePrices(calibration) {
  const cal = (calibration && calibration.prices) || {};
  const out = {};
  for (const [k, v] of Object.entries(PRIORS)) {
    out[k] = cal[k] ? { ...cal[k], basis: 'harness' } : { p25: v, p50: v, p75: v, n: 0, basis: 'prior' };
  }
  return out;
}

const map = (price, f) => Object.fromEntries(Q.map((q) => [q, Math.max(0, Math.round(f(price[q], q)))]));

// null: unpriced unit.
function priceCut(cut, prices) {
  const qty = Number(cut.qty) || 1;
  // A `reroute-quick` row with reason "lean" is a lean-lane cut.
  const u = cut.unit === 'reroute-quick' && cut.reason === 'lean' ? 'lean-lane' : cut.unit;
  let v;
  let basis;
  const use = (...keys) => { basis = keys.every((k) => prices[k].basis === 'harness') ? 'harness' : 'prior'; };
  if (COUNTED.includes(u)) {
    use('per_task'); v = map(prices.per_task, (x) => x * Math.min(qty, COUNTED_MAX));
  } else if (['task', 'abstraction', 'layer', 'dep'].includes(u)) {
    use('per_task'); v = map(prices.per_task, (x) => x * qty);
  } else if (u === 'feature' && cut.point === 'plan:pre') {
    // A left-out feature is about a task of work, not a requirement.
    use('per_task'); v = map(prices.per_task, (x) => x * qty);
  } else if (u === 'criterion') {
    use('per_phase'); v = map(prices.per_phase, (x) => x * CRITERION_SHARE * qty);
  } else if (['req', 'feature'].includes(u)) {
    use('per_req'); v = map(prices.per_req, (x) => x * qty);
  } else if (u === 'milestone-phase') {
    use('per_phase'); v = map(prices.per_phase, (x) => x * qty);
  } else if (u === 'phase-merge') {
    use('per_phase'); v = map(prices.per_phase, (x) => x * PHASE_MERGE_SHARE * qty);
  } else if (u === 'plan-merge') {
    use('per_plan_overhead'); v = map(prices.per_plan_overhead, (x) => x * qty);
  } else if (u === 'lean-lane') {
    use('per_phase'); v = map(prices.per_phase, (x) => x * LEAN_SHARE * qty);
  } else if (u === 'reroute-quick') {
    // Quantiles don't subtract: pair opposite ends so the range stays ordered.
    use('per_phase', 'per_quick_task');
    const pq = prices.per_quick_task;
    const opp = { p25: 'p75', p50: 'p50', p75: 'p25' };
    v = map(prices.per_phase, (x, q) => (x - pq[opp[q]]) * qty);
  } else if (u === 'reroute-fast') {
    use('per_phase'); v = map(prices.per_phase, (x) => (x - FAST_COST) * qty);
  } else {
    return null;
  }
  return { ...v, basis };
}

module.exports = { PRIORS, FAST_COST, CRITERION_SHARE, Q, effectivePrices, priceCut };
