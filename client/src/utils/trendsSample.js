/**
 * Sample Trends numbers, shown until the client's workbook has their own.
 * Same shape as the server builds from the workbook (server/workbook/trends.js).
 * A $3.1M service firm growing about 9% a year, with profit climbing toward the floor.
 */
const START = [2024, 11];
const months = Array.from({ length: 24 }, (_, i) => {
  const d = new Date(Date.UTC(START[0], START[1] - 1 + i, 1));
  const now = step(i + 12);
  const ago = i >= 11 ? step(i) : null;
  const pair = (key) => ({ now: now[key], ago: ago ? ago[key] : null });
  return {
    month: d.toISOString().slice(0, 10),
    revenue: { ...pair('revenue'), change: ago ? now.revenue / ago.revenue - 1 : null },
    grossMargin: { ...pair('grossMargin'), change: ago ? now.grossMargin / ago.grossMargin - 1 : null },
    grossMarginPct: pair('grossMarginPct'),
    profit: { ...pair('profit'), change: ago ? now.profit - ago.profit : null },
    profitToRevenue: pair('profitToRevenue'),
    profitToGrossMargin: pair('profitToGrossMargin'),
    laborRatio: pair('laborRatio'),
    marketingRatio: pair('marketingRatio'),
    managementRatio: pair('managementRatio'),
  };
});

/** The sample company's rolling 12 months at step k (k = 0 is three years back). */
function step(k) {
  const revenue = Math.round(2560000 * 1.0072 ** k / 1000) * 1000;
  const grossMarginPct = 0.6 + 0.0006 * k;
  const grossMargin = Math.round(revenue * grossMarginPct);
  const laborRatio = 1.92 + 0.006 * k;
  const profitToRevenue = 0.012 + 0.0009 * k;
  const profit = Math.round(revenue * profitToRevenue);
  return {
    revenue, grossMargin, grossMarginPct, profit, profitToRevenue,
    profitToGrossMargin: profit / grossMargin,
    laborRatio,
    marketingRatio: 10.4 - 0.02 * k,
    managementRatio: 1.05 + 0.004 * k,
  };
}

// Each month's own figures for three years: a seasonal business growing about 9% a year. Pay and overhead are
// steady month to month, so the slow months lose money and the busy months make it, the way a real year runs.
const SEASON = [0.066, 0.062, 0.058, 0.064, 0.078, 0.09, 0.098, 0.104, 0.102, 0.098, 0.094, 0.086];
const monthly = Array.from({ length: 36 }, (_, i) => {
  const d = new Date(Date.UTC(START[0] - 1, START[1] - 1 + i, 1));
  const year = Math.floor(i / 12);
  const annual = 2620000 * 1.09 ** year;
  const revenue = Math.round((annual * SEASON[i % 12]) / 100) * 100;
  const grossMargin = Math.round(revenue * (0.6 + 0.008 * year));
  const directLabor = Math.round((annual * 0.3) / 12 * (0.8 + 2.4 * SEASON[i % 12]));     // crews flex a little with the season
  const marketing = Math.round((annual * 0.06) / 12);
  const managementPay = Math.round((annual * 0.13) / 12);
  const otherCosts = Math.round((annual * (0.098 - 0.006 * year)) / 12);
  const profit = grossMargin - directLabor - marketing - managementPay - otherCosts;
  return {
    month: d.toISOString().slice(0, 10),
    revenue,
    grossMargin,
    profit,
    profitToRevenue: profit / revenue,
    profitToGrossMargin: profit / grossMargin,
    laborRatio: grossMargin / directLabor,
    marketingRatio: grossMargin / marketing,
    managementRatio: (grossMargin - directLabor) / managementPay,
  };
});

export const SAMPLE_TRENDS = {
  isSample: true,
  monthly,
  businessName: 'Sample Company',
  closedThrough: months[23].month,
  months,
  years: [
    { label: '12 mo. ending Oct 2024', isPlan: false, revenue: 2790000, grossMargin: 1694000, grossMarginPct: 0.607, laborRatio: 1.99, managementRatio: 1.1, profit: 64000, profitToRevenue: 0.023 },
    { label: '12 mo. ending Oct 2025', isPlan: false, revenue: 3041000, grossMargin: 1868000, grossMarginPct: 0.614, laborRatio: 2.06, managementRatio: 1.15, profit: 103000, profitToRevenue: 0.034 },
    { label: '12 mo. ending Oct 2026', isPlan: false, revenue: 3120000, grossMargin: 1938000, grossMarginPct: 0.621, laborRatio: 2.13, managementRatio: 1.19, profit: 131000, profitToRevenue: 0.042 },
    { label: 'Plan: 12 mo. ending Oct 2027', isPlan: true, revenue: 3400000, grossMargin: 2125000, grossMarginPct: 0.625, laborRatio: 2.3, managementRatio: 1.3, profit: 340000, profitToRevenue: 0.1 },
  ],
  marks: { profitFloor: 0.1, profitTarget: 0.2, laborPlan: 2.3, marketingMin: 5, managementMin: 1 },
};
