/**
 * The Trends screen, read from the client's Profit System workbook (builds from Dec 21, 2026 with a TRENDS tab).
 *
 * Excel is the master: this only picks cells. TRENDS holds the last 24 months, each with its rolling 12 months
 * and the same 12 months a year earlier (a blank cell means that year is not complete on INPUT). YEARLY holds
 * whole fiscal years, and INPUT holds each month's own figures (revenue, gross margin, profit and the ratios,
 * each on its own row). Nothing is added up here. The one division: a workbook from before INPUT had its
 * profit to gross margin row (row 57, added Dec 21, 2026) gets that month's profit over its gross margin.
 */
import { num, text, excelDateToIso, reader } from './cells.js';

export const TRENDS_RANGES = {
  assumptions: { sheet: 'ASSUMPTIONS', address: 'B3:F34' },     // B3 name, F15 profit floor, F16 profit target, B33 MPR and B34 ManPR marks
  rolling: { sheet: 'ROLLING_12', address: 'B2:B2' },           // closed month
  plan: { sheet: 'PROFIT_TARGET', address: 'B8:B8' },           // labor ratio in this year's plan
  trends: { sheet: 'TRENDS', address: 'A6:V29' },               // 24 months of rolling 12, year over year
  yearly: { sheet: 'YEARLY', address: 'A3:L17' },               // fiscal years, then the plan year (column L; G on a 5-year workbook)
  input: { sheet: 'INPUT', address: 'B3:DQ57' },                // every month on the workbook, one column each (rows listed in INPUT_ROWS)
};

// INPUT rows, by what they hold. A ratio is left blank in a month where its bottom number is zero.
const INPUT_ROWS = {
  month: 3, revenue: 10, grossMargin: 19, directLabor: 27, laborRatio: 28, marketing: 37, marketingRatio: 38,
  managementPay: 51, managementRatio: 53, profit: 55, profitToRevenue: 56, profitToGrossMargin: 57,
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

  // Fiscal years with sales, oldest first, then the plan year (its heading starts with "Plan").
  const years = [];
  for (const col of ['B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L']) {
    const revenue = num(yr(`${col}4`));
    if (revenue <= 0) continue;
    years.push({
      label: text(yr(`${col}3`)),
      isPlan: text(yr(`${col}3`)).startsWith('Plan'),
      revenue,
      grossMargin: num(yr(`${col}6`)),
      grossMarginPct: num(yr(`${col}7`)),
      laborRatio: num(yr(`${col}9`)),
      managementRatio: num(yr(`${col}15`)),
      profit: num(yr(`${col}16`)),
      profitToRevenue: num(yr(`${col}17`)),
    });
  }

  // Each month's own figures, from the first month with sales through the closed month.
  const closed = excelDateToIso(v.rolling?.[0]?.[0]);
  const line = (key) => v.input?.[INPUT_ROWS[key] - 3] || [];
  const monthly = [];
  line('month').forEach((serial, i) => {
    const month = excelDateToIso(serial);
    if (!month || (closed && month > closed)) return;
    const at = (key) => num(line(key)[i]);
    const revenue = at('revenue');
    if (!monthly.length && revenue === 0) return;                    // history starts at the first month with sales
    const grossMargin = at('grossMargin');
    const profit = val(line('profit')[i]);
    const over = (key, bottom) => (bottom !== 0 && val(line(key)[i]) != null ? at(key) : null);
    const stored = val(line('profitToGrossMargin')[i]);
    monthly.push({
      month,
      revenue,
      grossMargin,
      profit,
      profitToRevenue: profit == null ? null : over('profitToRevenue', revenue),
      profitToGrossMargin: profit == null || grossMargin === 0 ? null : (stored != null ? stored : profit / grossMargin),
      laborRatio: over('laborRatio', at('directLabor')),
      marketingRatio: over('marketingRatio', at('marketing')),
      managementRatio: over('managementRatio', at('managementPay')),
    });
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
