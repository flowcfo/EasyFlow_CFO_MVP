/**
 * The Trends screen, read from the client's Profit System workbook (builds from Dec 21, 2026 with a TRENDS tab).
 *
 * Excel is the master: this only picks cells. TRENDS holds the last 24 months, each with its rolling 12 months
 * and the same 12 months a year earlier (a blank cell means that year is not complete on INPUT). YEARLY holds
 * whole fiscal years, and INPUT holds each month's own revenue and gross margin. Nothing is added up or
 * divided here.
 */
import { num, text, excelDateToIso, reader } from './cells.js';

export const TRENDS_RANGES = {
  assumptions: { sheet: 'ASSUMPTIONS', address: 'B3:F34' },     // B3 name, F15 profit floor, F16 profit target, B33 MPR and B34 ManPR marks
  rolling: { sheet: 'ROLLING_12', address: 'B2:B2' },           // closed month
  plan: { sheet: 'PROFIT_TARGET', address: 'B8:B8' },           // labor ratio in this year's plan
  trends: { sheet: 'TRENDS', address: 'A6:V29' },               // 24 months of rolling 12, year over year
  yearly: { sheet: 'YEARLY', address: 'A3:G17' },               // fiscal years B:F, plan year G
  input: { sheet: 'INPUT', address: 'B3:BI19' },                // every month on the workbook: row 3 month, 10 revenue, 19 gross margin
};

const val = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);   // a blank cell stays blank

// TRENDS columns, by what they hold: [this year, a year earlier, change]
const MEASURES = {
  revenue: ['B', 'C', 'D'],
  grossMargin: ['E', 'F', 'G'],
  grossMarginPct: ['H', 'I'],
  profit: ['J', 'K', 'L'],
  profitToRevenue: ['M', 'N'],
  profitToGrossMargin: ['O', 'P'],
  laborRatio: ['Q', 'R'],
  marketingRatio: ['S', 'T'],
  managementRatio: ['U', 'V'],
};

export function buildTrends(v) {
  const as = reader(v.assumptions, 'B3');
  const tr = reader(v.trends, 'A6');
  const yr = reader(v.yearly, 'A3');

  const months = [];
  for (let r = 6; r <= 29; r += 1) {
    const month = excelDateToIso(tr(`A${r}`));
    if (!month) continue;
    const row = { month };
    for (const [key, [now, ago, change]] of Object.entries(MEASURES)) {
      row[key] = { now: val(tr(`${now}${r}`)), ago: val(tr(`${ago}${r}`)) };
      if (change) row[key].change = val(tr(`${change}${r}`));
    }
    months.push(row);
  }

  // Fiscal years with sales, oldest first, then the plan year (YEARLY column G).
  const years = [];
  for (const col of ['B', 'C', 'D', 'E', 'F', 'G']) {
    const revenue = num(yr(`${col}4`));
    if (revenue <= 0) continue;
    years.push({
      label: text(yr(`${col}3`)),
      isPlan: col === 'G',
      revenue,
      grossMargin: num(yr(`${col}6`)),
      grossMarginPct: num(yr(`${col}7`)),
      laborRatio: num(yr(`${col}9`)),
      managementRatio: num(yr(`${col}15`)),
      profit: num(yr(`${col}16`)),
      profitToRevenue: num(yr(`${col}17`)),
    });
  }

  // Each month's own revenue and gross margin, from the first month with sales through the closed month.
  const closed = excelDateToIso(v.rolling?.[0]?.[0]);
  const [dates = [], , , , , , , revenueRow = [], , , , , , , , , grossMarginRow = []] = v.input || [];
  const monthly = [];
  dates.forEach((serial, i) => {
    const month = excelDateToIso(serial);
    if (!month || (closed && month > closed)) return;
    if (!monthly.length && num(revenueRow[i]) === 0) return;          // history starts at the first month with sales
    monthly.push({ month, revenue: num(revenueRow[i]), grossMargin: num(grossMarginRow[i]) });
  });

  return {
    isSample: false,
    empty: !months.some((m) => m.revenue.now != null),
    monthly,
    businessName: text(as('B3')),
    closedThrough: excelDateToIso(v.rolling?.[0]?.[0]),
    months,
    years,
    marks: {
      profitFloor: num(as('F15')),
      profitTarget: num(as('F16')),
      laborPlan: num(v.plan?.[0]?.[0]),
      marketingMin: num(as('B33')),
      managementMin: num(as('B34')) || 1,
    },
  };
}
