// The Trends screen reads the workbook's TRENDS and YEARLY tabs: nothing is added up or divided on the server.
// Fixture: the HVAC sample (Northfield) in the Dec 21, 2026 workbook build, as Microsoft Graph returns the ranges
// (dates as Excel serial numbers, blank cells as "").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildTrends, TRENDS_RANGES } from '../workbook/trends.js';

const ranges = JSON.parse(readFileSync(new URL('./fixtures/northfield-trends-ranges.json', import.meta.url), 'utf8'));
const near = (a, b, tol = 1) => Math.abs(a - b) <= tol;

test('every range the screen reads is in the fixture', () => {
  assert.deepEqual(Object.keys(TRENDS_RANGES).sort(), Object.keys(ranges).sort());
});

test('HVAC sample: 24 months ending at the closed month', () => {
  const t = buildTrends(ranges);
  assert.equal(t.empty, false);
  assert.equal(t.businessName, 'Northfield Heating & Air (SAMPLE)');
  assert.equal(t.closedThrough, '2026-10-01');
  assert.equal(t.months.length, 24);
  assert.equal(t.months[0].month, '2024-11-01');
  assert.equal(t.months[23].month, '2026-10-01');
});

test('HVAC sample: the closed month matches the answer key, this year and a year earlier', () => {
  const m = buildTrends(ranges).months[23];
  assert.equal(m.revenue.now, 5000000);
  assert.equal(m.revenue.ago, 4850000);
  assert.ok(near(m.revenue.change, 5000000 / 4850000 - 1, 1e-9));
  assert.equal(m.grossMargin.now, 3100000);
  assert.equal(m.grossMargin.ago, 3090000);
  assert.ok(near(m.grossMarginPct.now, 0.62, 1e-9));
  assert.ok(near(m.profit.now, 168000, 600));
  assert.ok(near(m.profit.ago, 408000, 800));
  assert.ok(near(m.profit.change, m.profit.now - m.profit.ago, 0.5));
  assert.ok(near(m.profitToRevenue.now, 0.034, 0.0005));
  assert.ok(near(m.profitToGrossMargin.now, 168000 / 3100000, 0.0005));
  assert.ok(near(m.laborRatio.now, 1.93, 0.005));          // wages-only labor
  assert.ok(near(m.marketingRatio.now, 36.5, 0.05));
  assert.ok(m.managementRatio.now >= 1);
});

test('HVAC sample: a month without a full year earlier stays blank, not zero', () => {
  const first = buildTrends(ranges).months[0];
  assert.ok(first.revenue.now > 0);
  assert.equal(first.revenue.ago, null);
  assert.equal(first.revenue.change, null);
  assert.equal(first.laborRatio.ago, null);
  const withYearEarlier = buildTrends(ranges).months.filter((m) => m.revenue.ago != null).length;
  assert.equal(withYearEarlier, 13);
});

test('HVAC sample: fiscal years, then the plan year', () => {
  const { years, marks } = buildTrends(ranges);
  assert.deepEqual(years.map((y) => y.revenue), [4600000, 4850000, 5000000, 5000000]);
  assert.deepEqual(years.map((y) => y.isPlan), [false, false, false, true]);
  assert.ok(near(years[0].profit, 593000, 800));
  assert.ok(near(years[2].profitToRevenue, 0.034, 0.0005));
  assert.equal(marks.profitFloor, 0.1);
  assert.equal(marks.profitTarget, 0.2);
  assert.equal(marks.managementMin, 1);
  assert.ok(marks.laborPlan > 1.9);
});

test('a brand-new workbook reads as empty, not as an error', () => {
  const blank = Object.fromEntries(Object.keys(ranges).map((k) => [k, [['']]]));
  const t = buildTrends(blank);
  assert.equal(t.empty, true);
  assert.equal(t.months.length, 0);
  assert.equal(t.years.length, 0);
});

test('HVAC sample: each month on its own, from the first month with sales through the closed month', () => {
  const { monthly } = buildTrends(ranges);
  assert.equal(monthly.length, 36);
  assert.equal(monthly[0].month, '2023-11-01');
  assert.equal(monthly[35].month, '2026-10-01');
  assert.equal(monthly[35].revenue, 368400);                      // October 2026 on INPUT
  assert.equal(monthly[24].revenue, 368000);                      // November 2025
  // the last 12 months add up to the rolling 12 on the TRENDS tab: $5,000,000 and $3,100,000
  assert.ok(near(monthly.slice(-12).reduce((t, m) => t + m.revenue, 0), 5000000));
  assert.ok(near(monthly.slice(-12).reduce((t, m) => t + m.grossMargin, 0), 3100000));
  // and the 12 before them to the year earlier: $4,850,000 and $3,090,000
  assert.ok(near(monthly.slice(12, 24).reduce((t, m) => t + m.revenue, 0), 4850000));
  assert.ok(near(monthly.slice(12, 24).reduce((t, m) => t + m.grossMargin, 0), 3090000));
});

test('months after the closed month are left out', () => {
  const earlier = JSON.parse(JSON.stringify(ranges));
  earlier.rolling[0][0] = 46204;                                  // July 1, 2026
  const { monthly } = buildTrends(earlier);
  assert.equal(monthly[monthly.length - 1].month, '2026-07-01');
  assert.equal(monthly.length, 33);
});
