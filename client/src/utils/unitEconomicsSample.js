// Sample numbers for the Unit Economics screen: a $5M service business.
const share = [6, 6, 7, 8, 9, 10, 11, 11, 10, 8, 7, 7];
const spread = (total) => {
  const sum = share.reduce((a, b) => a + b, 0);
  const out = share.map((s) => Math.round((total * s) / sum));
  out[6] += total - out.reduce((a, b) => a + b, 0);
  return out;
};
const [leads, customers, revenue, marketing] = [900, 250, 900000, 85000].map(spread);

export const SAMPLE_UNIT_ECONOMICS = {
  asOf: '2026-10-01',
  months: share.map((_, i) => ({
    month: new Date(Date.UTC(2025, 10 + i, 1)).toISOString().slice(0, 10),
    leads: leads[i], customers: customers[i], revenue: revenue[i], marketing: marketing[i],
  })),
  monthsEntered: 12,
  complete: true,
  totals: {
    marketing: 85000, leads: 900, customers: 250, revenue: 900000,
    grossMargin: 558000, contribution: 221580, afterMarketing: 136580,
  },
  perCustomer: { revenue: 3600, grossMargin: 2232, contribution: 886, cost: 340 },
  costLimit: 446,
  perDollar: 6.56,
  perDollarFloor: 5,
  paybackMonths: 1.83,
};
