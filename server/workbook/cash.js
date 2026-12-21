/**
 * The Cash screen, read from the client's Profit System workbook (v2 layout).
 *
 * Excel is the master: this only picks cells. Three parts:
 *   1. cash you can use, against the cash cushion target (BALANCE_SHEET, CORE_CAPITAL);
 *   2. the Cash Flow Roadmap for the last 12 months and the plan year (CASH_FLOW);
 *   3. getting paid: receivables, how old they are, how fast customers pay (GET_PAID_FASTER).
 *
 * Left out on purpose: the workbook's WEEKLY_CASH tab (flat averages from a typed starting
 * balance) and CASH_FLOW's beginning / ending cash rows (they start the past year from
 * today's balance). Neither is right yet, so the portal does not show them.
 */
import { num, text, excelDateToIso, reader, colLetter } from './cells.js';

export const CASH_RANGES = {
  assumptions: { sheet: 'ASSUMPTIONS', address: 'B3:B37' },      // B3 name, B10 market wage, B11 pay on the books, B37 months
  rolling: { sheet: 'ROLLING_12', address: 'B2:B25' },           // B2 closed month, B24 monthly operating cost
  balance: { sheet: 'BALANCE_SHEET', address: 'B4:B27' },        // cash, line of credit, deposits, usable cash, target
  cover: { sheet: 'WHATS_MY_NUMBER', address: 'B14:B15' },       // months of operating cost covered, status
  cashFlow: { sheet: 'CASH_FLOW', address: 'A9:AA49' },          // months, cash produced, draws, the Roadmap rows
  paid: { sheet: 'GET_PAID_FASTER', address: 'B7:D78' },         // receivables, aging, DSO, what faster collection frees
  debt: { sheet: 'DEBT_SCHEDULE', address: 'B12:D30' },          // loans listed, yearly payments, coverage
};

const STATUS_WORDS = { Underfunded: 'Underfunded', Building: 'Building', 'At Target': 'At target' };

export function buildCash(v) {
  const as = reader(v.assumptions, 'B3');
  const r12 = reader(v.rolling, 'B2');
  const bs = reader(v.balance, 'B4');
  const cov = reader(v.cover, 'B14');
  const cf = reader(v.cashFlow, 'A9');
  const gp = reader(v.paid, 'B7');
  const ds = reader(v.debt, 'B12');

  // ---- 1. cash you can use
  const position = {
    asOf: excelDateToIso(bs('B4')),
    inBank: num(bs('B22')),
    lineOfCredit: num(bs('B23')),
    customerDeposits: num(bs('B12')),
    usable: num(bs('B25')),
    target: num(bs('B26')),
    gap: Math.max(0, -num(bs('B27'))),
    targetMonths: num(as('B37')) || 2,
    monthsCovered: num(cov('B14')),
    monthlyOperatingCost: num(r12('B24')),
    status: STATUS_WORDS[text(cov('B15'))] || text(cov('B15')),
  };

  // ---- 2. the Roadmap: one block for the last 12 months (columns B..M, total N), one for the plan year (O..Z, total AA)
  // Workbooks built from Dec 21, 2026 put the owner last: row 15 adds back the market wage not paid as salary,
  // row 44 is everything left for the owner, and row 49 is how much of that unpaid wage it covered. Older
  // workbooks have no row 15: there the wage was treated as already paid and row 44 was distributions only.
  const ownerLast = text(cf('A15')) !== '';
  const block = (firstCol, totalCol) => {
    const months = [];
    for (let c = firstCol; c < firstCol + 12; c += 1) {
      const L = colLetter(c);
      const month = excelDateToIso(cf(`${L}9`));
      if (month) months.push({ month, operatingCash: num(cf(`${L}14`)) + (ownerLast ? num(cf(`${L}15`)) : 0) });
    }
    const T = colLetter(totalCol);
    return {
      months,
      operatingCash: num(cf(`${T}14`)) + (ownerLast ? num(cf(`${T}15`)) : 0),
      unpaidWage: ownerLast ? num(cf(`${T}15`)) : 0,
      wageCovered: ownerLast ? num(cf(`${T}49`)) : 0,
      tax: num(cf(`${T}41`)),
      debt: num(cf(`${T}42`)),
      cushion: num(cf(`${T}43`)),
      distributions: num(cf(`${T}44`)),
      holeLeft: num(cf(`${T}45`)),
    };
  };
  const last12 = { ...block(2, 14), ownerDrawsTaken: num(cf('N22')) };
  const plan = block(15, 27);
  const roadmap = {
    ownerLast,
    last12,
    plan,
    ownerMarketWage: num(as('B10')),
    ownerPayOnBooks: num(as('B11')),
    taxReserveSet: num(v.assumptions?.[33]?.[0]) > 0,          // ASSUMPTIONS B36
  };

  // ---- 3. getting paid
  const receivables = num(gp('B8'));
  const buckets = [['Current (0 to 30 days)', 13], ['31 to 60 days', 14], ['61 to 90 days', 15], ['Over 90 days', 16]]
    .map(([label, row]) => ({ label, amount: num(gp(`B${row}`)), share: num(gp(`C${row}`)) }));
  const gettingPaid = {
    receivables,
    termsDays: num(gp('B7')),
    agingEntered: text(gp('B10')) === 'OK',
    buckets,
    overdue: num(gp('B19')),
    overdueShare: num(gp('C19')),
    overdueStatus: text(gp('D19')),
    daysToCollect: num(gp('B28')),
    targetDays: num(gp('B29')),
    daysStatus: text(gp('B31')),
    faster: [44, 45, 46].map((row) => ({ days: num(gp(`B${row}`)), cashFreed: num(gp(`C${row}`)) })),
    flags: num(gp('B77')),
    priorityAction: text(gp('B78')),
  };

  // ---- debt, kept short: what is owed and what a year of payments is
  const coverage = ds('B29');
  const debt = {
    lineOfCredit: num(bs('B23')),
    securedDebt: num(bs('B18')),
    loansListed: num(ds('D12')),
    paymentsPerYear: num(ds('B27')),
    coverage: typeof coverage === 'number' ? coverage : null,
    coverageStatus: text(ds('C30')) === '-' ? '' : text(ds('C30')),
  };

  return {
    isSample: false,
    // Nothing entered yet: no sales in the last 12 months, no cash and no receivables. (A blank workbook still
    // shows a small plan-year loss from the owner's wage, so cash produced is not a safe test.)
    empty: num(r12('B5')) <= 0 && position.inBank === 0 && receivables === 0,
    businessName: text(as('B3')),
    closedThrough: excelDateToIso(r12('B2')),
    position,
    roadmap,
    gettingPaid,
    debt,
  };
}
