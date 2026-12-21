// The Game Plan screen reads the workbook's own cells: nothing is recalculated on the server.
// Fixture: the cells of the HVAC sample (Northfield) loaded into the v2 workbook, as Graph returns them
// (dates as Excel serial numbers, empty cells as "").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildGamePlan, excelDateToIso, GAME_PLAN_RANGES } from '../workbook/gamePlan.js';

const ranges = JSON.parse(readFileSync(new URL('./fixtures/northfield-game-plan-ranges.json', import.meta.url), 'utf8'));
const near = (a, b, tol) => Math.abs(a - b) <= tol;

test('Excel dates become ISO dates', () => {
  assert.equal(excelDateToIso(46296), '2026-10-01');
  assert.equal(excelDateToIso(45231), '2023-11-01');
  assert.equal(excelDateToIso(''), null);
  assert.equal(excelDateToIso(0), null);
});

test('every range the screen reads is in the fixture', () => {
  assert.deepEqual(Object.keys(GAME_PLAN_RANGES).sort(), Object.keys(ranges).sort());
});

test('HVAC sample: the four targets match the answer key', () => {
  const plan = buildGamePlan(ranges);
  assert.equal(plan.isSample, false);
  assert.equal(plan.empty, false);
  assert.equal(plan.businessName, 'Northfield Heating & Air (SAMPLE)');
  assert.equal(plan.closedThrough, '2026-10-01');
  assert.equal(plan.planStart, '2026-11-01');
  assert.equal(plan.planEnd, '2027-10-01');

  const t = plan.targets;
  assert.equal(t.revenue.target, 5000000);
  assert.equal(t.revenue.current, 5000000);
  assert.ok(near(t.pretaxProfit.target, 350300, 1500), `plan profit ${t.pretaxProfit.target}`);
  assert.ok(near(t.pretaxProfit.current, 168000, 600), `profit now ${t.pretaxProfit.current}`);
  assert.ok(near(t.pretaxProfit.currentPct, 0.034, 0.0005));
  assert.ok(near(t.pretaxProfit.targetPct, 0.07, 0.001));
  assert.equal(t.ownerPay.target, 137000);
  assert.equal(t.ownerPay.current, 0);
  assert.ok(near(t.coreCapital.target, 488667, 400));
  assert.equal(t.coreCapital.current, 158000);
  assert.equal(t.coreCapital.months, 2);
});

test('HVAC sample: guardrails use this client\'s plan, and 2x management ratio is on target', () => {
  const plan = buildGamePlan(ranges);
  const [lpr, mpr, manpr] = plan.guardrails;
  assert.equal(lpr.current, 1.66);
  assert.equal(lpr.low, 1.84);
  assert.match(lpr.note, /floor needs 2\.02×, the profit target 2\.99×/);
  assert.equal(mpr.current, 36.5);
  assert.equal(mpr.low, 5);
  assert.ok(mpr.scaleMax >= 40);
  assert.equal(manpr.current, 2.06);
  assert.equal(manpr.low, 1);
  assert.ok(manpr.current >= manpr.low);
  assert.equal(plan.paceNotSet, false);
});

test('HVAC sample: twelve plan months add to the revenue target, with no actuals yet', () => {
  const plan = buildGamePlan(ranges);
  assert.equal(plan.months.length, 12);
  assert.equal(plan.months[0].month, '2026-11-01');
  assert.equal(plan.months[11].month, '2027-10-01');
  assert.ok(near(plan.months.reduce((s, m) => s + m.target, 0), 5000000, 1));
  assert.ok(plan.months.every((m) => m.actual === null));
});

test('HVAC sample: gaps come from the workbook', () => {
  const gaps = Object.fromEntries(buildGamePlan(ranges).gaps.map((g) => [g.key, g.amount]));
  assert.equal(gaps.revenue, 0);
  assert.ok(near(gaps.profit, 182300, 1500));
  assert.equal(gaps.pay, 137000);
  assert.ok(near(gaps.cash, 330667, 400));
});

test('a month that is closed shows its actual revenue from INPUT', () => {
  // Pretend the plan year started a year earlier: the plan months are then the 12 closed months.
  const moved = JSON.parse(JSON.stringify(ranges));
  const row27 = moved.gamePlan[27 - 6];
  for (let c = 1; c <= 12; c += 1) row27[c] = moved.input[0][23 + c]; // INPUT months 25..36 = Nov 2025..Oct 2026
  const plan = buildGamePlan(moved);
  assert.equal(plan.months[0].month, '2025-11-01');
  assert.ok(plan.months.every((m) => typeof m.actual === 'number' && m.actual > 0));
  assert.ok(near(plan.months.reduce((s, m) => s + m.actual, 0), 5000000, 1));
});

test('a brand-new workbook reads as empty, not as an error', () => {
  const blank = Object.fromEntries(Object.keys(ranges).map((k) => [k, [['']]]));
  const plan = buildGamePlan(blank);
  assert.equal(plan.empty, true);
  assert.equal(plan.months.length, 0);
  assert.equal(plan.targets.revenue.target, 0);
});

// Gross margin on the Game Plan (Dec 21, 2026). Fixture: the same HVAC sample in the Dec 21 workbook build.
const dec21 = JSON.parse(readFileSync(new URL('./fixtures/northfield-game-plan-ranges-dec21.json', import.meta.url), 'utf8'));

test('gross margin is one of the four targets: $3,100,000, 62% of revenue', () => {
  const { grossMargin, revenue } = buildGamePlan(dec21).targets;
  assert.ok(near(grossMargin.target, 3100000, 1));
  assert.ok(near(grossMargin.current, 3100000, 1));
  assert.ok(near(grossMargin.targetPct, 0.62, 1e-9));
  assert.ok(near(revenue.target, 5000000, 1));
});

test('each plan month has a gross margin target, and they add to the year', () => {
  const plan = buildGamePlan(dec21);
  assert.equal(plan.months.length, 12);
  assert.ok(near(plan.months.reduce((s, m) => s + m.gmTarget, 0), 3100000, 1));
  assert.ok(plan.months.every((m) => m.gmActual === null));         // the plan year has not started
});

test('a month that is closed shows its actual gross margin from INPUT', () => {
  const moved = JSON.parse(JSON.stringify(dec21));
  const row27 = moved.gamePlan[27 - 6];
  for (let c = 1; c <= 12; c += 1) row27[c] = moved.input[0][23 + c]; // INPUT months 25..36 = Nov 2025..Oct 2026
  const plan = buildGamePlan(moved);
  assert.ok(near(plan.months.reduce((s, m) => s + m.gmActual, 0), 3100000, 1));
  assert.ok(near(plan.months.reduce((s, m) => s + m.actual, 0), 5000000, 1));
});

test('a workbook read without the gross margin row still shows revenue, with no gross margin actuals', () => {
  const moved = JSON.parse(JSON.stringify(ranges));                   // the older fixture: INPUT rows 3 to 10 only
  const row27 = moved.gamePlan[27 - 6];
  for (let c = 1; c <= 12; c += 1) row27[c] = moved.input[0][23 + c];
  const plan = buildGamePlan(moved);
  assert.ok(plan.months.every((m) => m.actual > 0 && m.gmActual === null));
});
