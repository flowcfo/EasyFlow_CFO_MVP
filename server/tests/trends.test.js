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

test('HVAC sample: each month also carries its own profit and ratios, picked from INPUT', () => {
  const { monthly } = buildTrends(ranges);
  const oct = monthly[35];
  assert.ok(near(oct.profit, -10623.67, 0.01));                    // a slow month loses money: INPUT row 55
  assert.ok(near(oct.profitToRevenue, oct.profit / oct.revenue, 1e-9));           // row 56
  assert.ok(near(oct.profitToGrossMargin, oct.profit / oct.grossMargin, 1e-9));   // row 57
  assert.ok(near(oct.laborRatio, 1.8021, 0.0001));                 // row 28
  assert.ok(near(oct.marketingRatio, 29.7406, 0.0001));            // row 38
  assert.ok(near(oct.managementRatio, 2.2089, 0.0001));            // row 53
  // the 12 months of profit add up to the rolling 12 on the TRENDS tab: $168,000
  assert.ok(near(monthly.slice(-12).reduce((t, m) => t + m.profit, 0), 168000));
});

test('a ratio is blank, not zero, in a month with nothing under it', () => {
  const quiet = JSON.parse(JSON.stringify(ranges));
  const last = 35;                                                 // October 2026 is the 36th month on INPUT
  quiet.input[37 - 3][last] = 0;                                   // no marketing spend that month
  quiet.input[38 - 3][last] = 0;                                   // the workbook shows 0 for the ratio
  const oct = buildTrends(quiet).monthly[35];
  assert.equal(oct.marketingRatio, null);
  assert.ok(oct.laborRatio > 0);
});

test('a workbook from before the profit to gross margin row gets that month\'s profit over its gross margin', () => {
  const older = JSON.parse(JSON.stringify(ranges));
  older.input[57 - 3] = older.input[57 - 3].map(() => '');
  const oct = buildTrends(older).monthly[35];
  assert.ok(near(oct.profitToGrossMargin, oct.profit / oct.grossMargin, 1e-12));
});

test('months after the closed month are left out', () => {
  const earlier = JSON.parse(JSON.stringify(ranges));
  earlier.rolling[0][0] = 46204;                                  // July 1, 2026
  const { monthly } = buildTrends(earlier);
  assert.equal(monthly[monthly.length - 1].month, '2026-07-01');
  assert.equal(monthly.length, 33);
});

test('a workbook from before the ten-year change (plan year in column G) still reads its years and its plan', () => {
  const older = JSON.parse(readFileSync(new URL('./fixtures/northfield-trends-ranges-5yr.json', import.meta.url), 'utf8'));
  const t = buildTrends(older);
  assert.deepEqual(t.years.map((y) => y.revenue), [4600000, 4850000, 5000000, 5000000]);
  assert.deepEqual(t.years.map((y) => y.isPlan), [false, false, false, true]);
  assert.equal(t.monthly.length, 36);
  assert.equal(t.monthly[35].profit, null);                        // that saved read has no profit rows: the chart says so
  assert.equal(t.monthly[35].laborRatio, null);
});

// Ten years of history (Dec 21, 2026). Fixture: the same HVAC sample with seven earlier years in front of it.
test('ten years of history: 120 months, ten fiscal years and the plan, and the last 12 months are unchanged', () => {
  const ten = JSON.parse(readFileSync(new URL('./fixtures/northfield-trends-ranges-10yr.json', import.meta.url), 'utf8'));
  const t = buildTrends(ten);
  assert.equal(t.monthly.length, 120);
  assert.equal(t.monthly[0].month, '2016-11-01');
  assert.equal(t.monthly[119].month, '2026-10-01');
  assert.deepEqual(t.monthly.slice(-12), buildTrends(ranges).monthly.slice(-12));
  assert.equal(t.years.length, 11);
  assert.deepEqual(t.years.map((y) => y.isPlan), [...Array(10).fill(false), true]);
  assert.ok(near(t.years[9].revenue, 5000000) && near(t.years[0].revenue, 2350000, 200));
});
