/**
 * Sample Cash numbers, shown until the client's workbook has their own.
 * Same shape as the server builds from the workbook (server/workbook/cash.js).
 */
const months = (start, values) => values.map((operatingCash, i) => {
  const d = new Date(Date.UTC(start[0], start[1] - 1 + i, 1));
  return { month: d.toISOString().slice(0, 10), operatingCash };
});

export const SAMPLE_CASH = {
  isSample: true,
  businessName: 'Sample Company',
  closedThrough: '2026-10-01',
  position: {
    asOf: '2026-10-01',
    inBank: 96000,
    lineOfCredit: 25000,
    customerDeposits: 36000,
    usable: 35000,
    target: 65000,
    gap: 30000,
    targetMonths: 2,
    monthsCovered: 1.1,
    monthlyOperatingCost: 32500,
    status: 'Building',
  },
  roadmap: {
    ownerMarketWage: 160000,
    ownerPayOnBooks: 120000,
    taxReserveSet: true,
    ownerLast: true,
    last12: {
      months: months([2025, 11], [12000, 7000, -3000, -6000, 5000, 17000, 24000, 29000, 28000, 26000, 20000, 12000]),
      operatingCash: 171000,
      unpaidWage: 40000,
      wageCovered: 40000,
      tax: 52000,
      debt: 24000,
      cushion: 20000,
      distributions: 75000,
      holeLeft: 0,
      ownerDrawsTaken: 60000,
    },
    plan: {
      months: months([2026, 11], [27000, 20000, 9000, 6000, 23000, 39000, 47000, 53000, 51000, 46000, 35000, 24000]),
      operatingCash: 380000,
      unpaidWage: 40000,
      wageCovered: 40000,
      tax: 120000,
      debt: 24000,
      cushion: 30000,
      distributions: 206000,
      holeLeft: 0,
    },
  },
  gettingPaid: {
    receivables: 290000,
    termsDays: 30,
    agingEntered: true,
    buckets: [
      { label: 'Current (0 to 30 days)', amount: 203000, share: 0.7 },
      { label: '31 to 60 days', amount: 52000, share: 0.18 },
      { label: '61 to 90 days', amount: 26000, share: 0.09 },
      { label: 'Over 90 days', amount: 9000, share: 0.03 },
    ],
    overdue: 87000,
    overdueShare: 0.3,
    overdueStatus: 'Problem',
    daysToCollect: 33.9,
    targetDays: 30,
    daysStatus: 'Slow',
    faster: [
      { days: 5, cashFreed: 42700 },
      { days: 10, cashFreed: 85500 },
      { days: 15, cashFreed: 128200 },
    ],
    flags: 2,
    priorityAction: 'Resolve every 90+ day balance this month: collect, settle, or write off.',
  },
  debt: {
    lineOfCredit: 25000,
    securedDebt: 110000,
    loansListed: 110000,
    paymentsPerYear: 36000,
    coverage: 3.6,
    coverageStatus: 'Healthy',
  },
};
