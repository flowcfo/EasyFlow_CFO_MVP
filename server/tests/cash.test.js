// The Cash screen reads the workbook's own cells: nothing is recalculated on the server.
// Fixture: the HVAC sample (Northfield) in the v2 workbook, as Microsoft Graph returns the ranges.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildCash, CASH_RANGES } from '../workbook/cash.js';

const ranges = JSON.parse(readFileSync(new URL('./fixtures/northfield-cash-ranges.json', import.meta.url), 'utf8'));
const near = (a, b, tol = 1) => Math.abs(a - b) <= tol;

test('every range the screen reads is in the fixture', () => {
  assert.deepEqual(Object.keys(CASH_RANGES).sort(), Object.keys(ranges).sort());
});

test('HVAC sample: cash you can use matches the answer key', () => {
  const { position, businessName, closedThrough, empty } = buildCash(ranges);
  assert.equal(empty, false);
  assert.equal(businessName, 'Northfield Heating & Air (SAMPLE)');
  assert.equal(closedThrough, '2026-10-01');
  assert.equal(position.asOf, '2026-10-01');
  assert.equal(position.inBank, 418000);
  assert.equal(position.lineOfCredit, 80000);
  assert.equal(position.customerDeposits, 180000);
  assert.equal(position.usable, 158000);                       // 418,000 - 80,000 - 180,000
  assert.ok(near(position.target, 488667, 400));
  assert.ok(near(position.gap, 330667, 400));
  assert.ok(near(position.gap, position.target - position.usable, 0.01));
  assert.equal(position.targetMonths, 2);
  assert.ok(near(position.monthsCovered, 0.65, 0.005));
  assert.equal(position.status, 'Underfunded');
});

test('HVAC sample: the Roadmap for the last 12 months adds up and shows the draws taken', () => {
  const { last12, ownerMarketWage, ownerPayOnBooks, taxReserveSet } = buildCash(ranges).roadmap;
  assert.ok(near(last12.operatingCash, 168000, 600));
  assert.equal(last12.months.length, 12);
  assert.equal(last12.months[0].month, '2025-11-01');
  assert.equal(last12.months[11].month, '2026-10-01');
  assert.ok(near(last12.months.reduce((s, m) => s + m.operatingCash, 0), last12.operatingCash, 0.01));
  // every dollar the year produced, plus the hole still open, went to tax, debt, the cushion or distributions
  assert.ok(near(last12.tax + last12.debt + last12.cushion + last12.distributions, last12.operatingCash + last12.holeLeft, 0.01));
  assert.equal(last12.distributions, 0);
  assert.equal(last12.ownerDrawsTaken, 250000);
  assert.equal(ownerMarketWage, 137000);
  assert.equal(ownerPayOnBooks, 0);
  assert.equal(taxReserveSet, true);
});

test('HVAC sample: the plan year Roadmap is the year-one plan profit', () => {
  const { plan, last12 } = buildCash(ranges).roadmap;
  assert.ok(near(plan.operatingCash, 350300, 1500));
  assert.equal(plan.months[0].month, '2026-11-01');
  assert.equal(plan.months.length, 12);
  // the plan year first fills the hole the last 12 months left, then hands out the rest
  assert.ok(near(plan.tax + plan.debt + plan.cushion + plan.distributions, plan.operatingCash - last12.holeLeft + plan.holeLeft, 0.01));
  assert.ok(plan.months.some((m) => m.operatingCash < 0), 'the slow months show as negative');
});

test('HVAC sample: getting paid', () => {
  const g = buildCash(ranges).gettingPaid;
  assert.equal(g.receivables, 337000);
  assert.equal(g.agingEntered, true);
  assert.deepEqual(g.buckets.map((b) => b.amount), [160000, 111000, 65000, 1000]);
  assert.ok(near(g.buckets.reduce((s, b) => s + b.amount, 0), g.receivables));
  assert.equal(g.overdue, 177000);
  assert.ok(near(g.overdueShare, 0.525, 0.001));
  assert.equal(g.overdueStatus, 'Problem');
  assert.ok(near(g.daysToCollect, 24.6, 0.05));               // 337,000 / 5,000,000 x 365
  assert.equal(g.targetDays, 30);
  assert.equal(g.daysStatus, 'On Target');
  assert.deepEqual(g.faster.map((f) => f.days), [5, 10, 15]);
  assert.ok(near(g.faster[0].cashFreed, 5 * 5000000 / 365, 1));
  assert.equal(g.flags, 2);
  assert.match(g.priorityAction, /90\+ day balance/);
});

test('HVAC sample: debt shows what is owed even though no payments are entered', () => {
  const { debt } = buildCash(ranges);
  assert.equal(debt.lineOfCredit, 80000);
  assert.equal(debt.securedDebt, 160000);
  assert.equal(debt.paymentsPerYear, 0);
  assert.equal(debt.coverage, null);
});

test('a brand-new workbook reads as empty, not as an error', () => {
  const blank = Object.fromEntries(Object.keys(ranges).map((k) => [k, [['']]]));
  const cash = buildCash(blank);
  assert.equal(cash.empty, true);
  assert.equal(cash.roadmap.last12.months.length, 0);
  assert.equal(cash.position.usable, 0);
});

test('a workbook with nothing entered but an owner wage in the plan still reads as empty', () => {
  // A new copy of the template shows a plan-year loss equal to the owner's wage. That is not client data.
  const fresh = JSON.parse(JSON.stringify(ranges));
  fresh.rolling[3][0] = 0;                 // ROLLING_12 B5: no revenue in the last 12 months
  fresh.balance[18][0] = 0;                // BALANCE_SHEET B22: nothing in the bank
  fresh.paid[1][0] = 0;                    // GET_PAID_FASTER B8: no receivables
  assert.equal(buildCash(fresh).empty, true);
  assert.equal(buildCash(ranges).empty, false);
});
