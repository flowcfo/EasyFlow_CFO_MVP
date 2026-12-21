// The Cash screen on an owner-last workbook (Reset workbook builds from Dec 21, 2026).
// Fixture: the HVAC sample (Northfield) in that build, as Microsoft Graph returns the ranges.
// The older layout (no row 15, owner wage treated as already paid) is covered by cash.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildCash, CASH_RANGES } from '../workbook/cash.js';

const read = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const ranges = read('northfield-cash-ranges-owner-last.json');
const older = read('northfield-cash-ranges.json');
const near = (a, b, tol = 1) => Math.abs(a - b) <= tol;

test('every range the screen reads is in the fixture', () => {
  assert.deepEqual(Object.keys(CASH_RANGES).sort(), Object.keys(ranges).sort());
});

test('owner-last workbook: cash produced counts the market wage not paid as salary', () => {
  const { roadmap } = buildCash(ranges);
  assert.equal(roadmap.ownerLast, true);
  assert.ok(near(roadmap.last12.unpaidWage, 137000, 1));
  assert.ok(near(roadmap.plan.unpaidWage, 137000, 1));
  assert.ok(near(roadmap.last12.operatingCash, 305000, 600));          // $168,000 after the wage + $137,000 not paid
  assert.equal(roadmap.last12.months.length, 12);
  assert.ok(near(roadmap.last12.months.reduce((s, m) => s + m.operatingCash, 0), roadmap.last12.operatingCash, 0.01));
  assert.ok(near(roadmap.plan.months.reduce((s, m) => s + m.operatingCash, 0), roadmap.plan.operatingCash, 0.01));
});

test('owner-last workbook: tax, debt and the cushion come first, and the owner gets what is left', () => {
  const { last12, plan } = buildCash(ranges).roadmap;
  for (const [year, carriedIn] of [[last12, 0], [plan, last12.holeLeft]]) {
    assert.ok(near(year.tax + year.debt + year.cushion + year.distributions, year.operatingCash - carriedIn + year.holeLeft, 0.01));
    assert.ok(year.wageCovered <= year.unpaidWage + 0.01);
    assert.ok(year.wageCovered <= year.distributions + 0.01);
  }
  // HVAC sample at a 10-cent tax reserve: nothing is left for the owner in either year
  assert.equal(last12.distributions, 0);
  assert.equal(plan.distributions, 0);
  assert.equal(plan.wageCovered, 0);
  assert.equal(last12.ownerDrawsTaken, 250000);
  assert.ok(plan.tax > 300000 && plan.cushion > 150000);
});

test('owner-last workbook: the rest of the screen reads the same cells as before', () => {
  const cash = buildCash(ranges);
  assert.equal(cash.empty, false);
  assert.equal(cash.position.usable, 158000);
  assert.equal(cash.gettingPaid.receivables, 337000);
  assert.equal(cash.debt.securedDebt, 160000);
});

test('older workbook: still read the old way (no row 15, nothing added back)', () => {
  const { roadmap } = buildCash(older);
  assert.equal(roadmap.ownerLast, false);
  assert.equal(roadmap.last12.unpaidWage, 0);
  assert.equal(roadmap.last12.wageCovered, 0);
  assert.ok(near(roadmap.last12.operatingCash, 168000, 600));
});
