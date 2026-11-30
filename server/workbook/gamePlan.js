/**
 * The Game Plan screen, read from the client's Profit System workbook (v2 layout).
 *
 * Excel is the master: nothing here is calculated beyond picking cells and turning
 * Excel dates into ISO dates. If a number is wrong, fix the workbook.
 *
 * buildGamePlan() is a pure function over the values of five ranges, so it can be
 * tested without Microsoft Graph.
 */

/** The ranges the screen needs. Keys are used in the values object passed to buildGamePlan. */
export const GAME_PLAN_RANGES = {
  assumptions: { sheet: 'ASSUMPTIONS', address: 'B3:B37' },     // B3 business name, B37 cash reserve months
  rolling: { sheet: 'ROLLING_12', address: 'B2:B18' },          // B2 closed month, B18 pretax %
  gamePlan: { sheet: 'GAME_PLAN', address: 'A6:N47' },          // targets, ratios, months, gaps
  input: { sheet: 'INPUT', address: 'B3:AW10' },                // row 3 months, row 10 revenue
  path: { sheet: 'PROFIT_TARGET', address: 'B53:C57' },         // labor ratio for floor / target, pace note
};

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const text = (v) => (v == null ? '' : String(v).trim());

/** Excel serial date -> 'YYYY-MM-DD' (or null). Graph returns dates as serial numbers in `values`. */
export function excelDateToIso(serial) {
  if (typeof serial !== 'number' || !Number.isFinite(serial) || serial < 20000 || serial > 80000) return null;
  const ms = Math.round((serial - 25569) * 86400 * 1000);
  return new Date(ms).toISOString().slice(0, 10);
}

/** Cell from a range's 2D values, by its real address (e.g. 'B10') and the range's top-left cell. */
function cellAt(values, topLeft, address) {
  const split = (a) => {
    const m = /^([A-Z]+)(\d+)$/.exec(a);
    const col = [...m[1]].reduce((n, ch) => n * 26 + (ch.charCodeAt(0) - 64), 0);
    return [Number(m[2]), col];
  };
  const [r0, c0] = split(topLeft);
  const [r, c] = split(address);
  return values?.[r - r0]?.[c - c0];
}

const round2 = (x) => Math.round(x * 100) / 100;
const round1 = (x) => Math.round(x * 10) / 10;

/**
 * @param {object} v  { assumptions, rolling, gamePlan, input, path }: each a 2D array of cell values
 * @returns the shape the Game Plan screen renders (same as the old sample data), plus `empty`
 */
export function buildGamePlan(v) {
  const gp = (a) => cellAt(v.gamePlan, 'A6', a);
  const as = (a) => cellAt(v.assumptions, 'B3', a);
  const r12 = (a) => cellAt(v.rolling, 'B2', a);
  const pt = (a) => cellAt(v.path, 'B53', a);

  const revenue = { target: num(gp('B10')), current: num(gp('D10')) };
  const pretaxTarget = num(gp('B16'));
  const pretaxProfit = {
    target: pretaxTarget,
    current: num(gp('D16')),
    targetPct: num(gp('C16')),
    currentPct: num(r12('B18')),
  };
  const ownerPay = { target: num(gp('B17')), current: num(gp('D17')) };
  const coreCapital = { target: num(gp('B18')), current: num(gp('D18')), months: num(as('B37')) || 2 };

  const closedThrough = excelDateToIso(r12('B2'));

  // Revenue actually booked, by month, from INPUT (row 3 = months, row 10 = total revenue).
  const actualByMonth = new Map();
  const inputMonths = v.input?.[0] || [];
  const inputRevenue = v.input?.[7] || [];
  inputMonths.forEach((serial, i) => {
    const iso = excelDateToIso(serial);
    if (iso) actualByMonth.set(iso, num(inputRevenue[i]));
  });

  const months = [];
  for (let c = 1; c <= 12; c += 1) {
    const col = String.fromCharCode(65 + c); // B..M
    const month = excelDateToIso(gp(`${col}27`));
    if (!month) continue;
    const closed = closedThrough && month <= closedThrough;
    months.push({ month, target: num(gp(`${col}29`)), actual: closed && actualByMonth.has(month) ? actualByMonth.get(month) : null });
  }

  const lprPlan = num(gp('B21'));
  const lprNow = num(gp('D21'));
  const mprNow = num(gp('D22'));
  const manprNow = num(gp('D23'));
  const floorRatio = num(pt('B53'));
  const targetRatio = num(pt('B54'));
  const paceNote = text(pt('C57'));

  const guardrails = [
    {
      key: 'lpr',
      name: 'Labor',
      what: 'Gross margin for every $1 of direct labor',
      current: round2(lprNow),
      low: round2(lprPlan),
      high: null,
      scaleMin: 1,
      scaleMax: Math.max(3.5, Math.ceil(Math.max(lprNow, lprPlan) * 1.2 * 2) / 2),
      note: floorRatio > 0
        ? `This year's plan. The profit floor needs ${floorRatio.toFixed(2)}×${targetRatio > 0 ? `, the profit target ${targetRatio.toFixed(2)}×` : ''}.`
        : '',
    },
    {
      key: 'mpr',
      name: 'Marketing',
      what: 'Gross margin for every $1 of marketing',
      current: round1(mprNow),
      low: num(gp('B22')) || 5,
      high: null,
      scaleMin: 0,
      scaleMax: Math.max(12, Math.ceil((mprNow * 1.1) / 5) * 5),
    },
    {
      key: 'manpr',
      name: 'Overhead',
      what: 'Contribution margin for every $1 of management pay',
      current: round2(manprNow),
      low: num(gp('B23')) || 1,
      high: null,
      scaleMin: 0,
      scaleMax: Math.max(2, Math.ceil(manprNow * 1.2)),
    },
  ];

  const biggestLeak = text(gp('B42'));
  const gaps = [
    { key: 'profit', label: 'Profit gap', note: biggestLeak ? `Biggest leak: ${biggestLeak}.` : 'The gap between the last 12 months and the plan.', amount: Math.max(0, num(gp('B44'))) },
    { key: 'revenue', label: 'Revenue gap', note: 'Close with price, mix or volume.', amount: Math.max(0, num(gp('B43'))) },
    { key: 'pay', label: 'Your pay gap', note: 'Paid from what is left after tax, debt and the cash cushion.', amount: Math.max(0, num(gp('B45'))) },
    { key: 'cash', label: 'Cash cushion gap', note: 'Funded before any raise or distribution.', amount: Math.max(0, num(gp('B46'))) },
  ];

  return {
    isSample: false,
    empty: revenue.current <= 0 && revenue.target <= 0,
    businessName: text(as('B3')),
    planStart: excelDateToIso(gp('B6')),
    planEnd: excelDateToIso(gp('B7')),
    closedThrough,
    targets: { revenue, pretaxProfit, ownerPay, coreCapital },
    guardrails,
    months,
    gaps,
    paceNotSet: paceNote.startsWith('PACE NOT SET'),
  };
}
