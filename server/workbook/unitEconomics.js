/**
 * Unit Economics: what marketing spend turns into, read from the client's workbook.
 *
 * Leads, new customers and their revenue are typed by month on INPUT rows 66-68. The math is
 * the workbook's own (MARKETING_RETURN and MARKETING_ECON); this only picks cells, plus
 * "months to earn it back", which the workbook does not have.
 */
import { num, text, excelDateToIso, reader, colLetter } from './cells.js';

export const UNIT_ECONOMICS_RANGES = {
  labels: { sheet: 'INPUT', address: 'A66:A68' },
  dates: { sheet: 'INPUT', address: 'B3:DQ3' },
  results: { sheet: 'INPUT', address: 'B66:DQ68' },
  tracker: { sheet: 'MARKETING_RETURN', address: 'B7:N19' },
  econ: { sheet: 'MARKETING_ECON', address: 'B5:B23' },
  closed: { sheet: 'ROLLING_12', address: 'B2' },
};

const blank = (v) => v === '' || v == null;
const round2 = (n) => Math.round(n * 100) / 100;

/** True when the workbook has the marketing-results rows (made Dec 21, 2026 or later). */
export const hasResultRows = (labels) => text(labels?.[0]?.[0]) === 'Leads';

/** The 12 months ending with the closed month, each with its INPUT column. */
export function trailingMonths(values) {
  const end = excelDateToIso(values.closed?.[0]?.[0]);
  const dates = (values.dates?.[0] || []).map(excelDateToIso);
  const at = dates.indexOf(end);
  if (!end || at < 0) return [];
  const out = [];
  for (let i = Math.max(0, at - 11); i <= at; i += 1) {
    out.push({ month: dates[i], index: i, column: colLetter(i + 2) });
  }
  return out;
}

export function buildUnitEconomics(values) {
  if (!hasResultRows(values.labels)) return { outdated: true };

  const tracker = reader(values.tracker, 'B7');
  const econ = reader(values.econ, 'B5');
  const trailing = trailingMonths(values);

  const months = trailing.map(({ month, index }, i) => {
    const [leads, customers, revenue] = [0, 1, 2].map((r) => {
      const v = values.results?.[r]?.[index];
      return blank(v) ? null : num(v);
    });
    // MARKETING_RETURN B:M are these same 12 months, oldest first
    const marketing = num(tracker(`${colLetter(2 + 12 - trailing.length + i)}8`));
    return { month, leads, customers, revenue, marketing };
  });
  const entered = months.filter((m) => m.leads != null && m.customers != null && m.revenue != null).length;
  // A few months of customers against a full year of spend would overstate the cost of each one.
  const complete = months.length === 12 && entered === 12;

  const totals = {
    marketing: num(tracker('N8')),
    leads: num(tracker('N9')),
    customers: num(tracker('N10')),
    revenue: num(tracker('N11')),
    grossMargin: num(tracker('N12')),
    contribution: num(tracker('N13')),
  };
  totals.afterMarketing = totals.contribution - totals.marketing;

  const usable = complete && totals.customers > 0 && totals.marketing > 0;
  const perCustomer = usable ? {
    revenue: num(econ('B10')),
    grossMargin: num(econ('B11')),
    contribution: num(econ('B12')),
    cost: num(econ('B17')),
  } : null;

  return {
    asOf: months.length ? months[months.length - 1].month : null,
    empty: !months.some((m) => m.marketing > 0),
    months,
    monthsEntered: entered,
    complete,
    totals,
    perCustomer,
    costLimit: usable ? num(econ('B22')) : null,
    perDollar: complete && totals.marketing > 0 ? round2(num(tracker('N18'))) : null,
    perDollarFloor: num(econ('B14')),
    paybackMonths: perCustomer && perCustomer.grossMargin > 0
      ? round2(perCustomer.cost / (perCustomer.grossMargin / 12)) : null,
  };
}

const FIELDS = ['leads', 'customers', 'revenue'];

/**
 * Check what the screen wants to save and turn it into cell writes.
 * entries: [{ month: 'YYYY-MM-DD', leads, customers, revenue }]; null or '' clears a cell.
 */
export function unitEconomicsWrites(values, entries) {
  const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
  if (!hasResultRows(values.labels)) fail('This workbook needs an update before these numbers can be saved.', 409);
  if (!Array.isArray(entries) || !entries.length || entries.length > 12) fail('Send between 1 and 12 months.');
  const columns = new Map(trailingMonths(values).map((m) => [m.month, m.column]));

  return entries.map((entry) => {
    const column = columns.get(entry?.month);
    if (!column) fail('That month is not one of the last 12 months in the workbook.');
    const cells = FIELDS.map((field) => {
      const v = entry[field];
      if (blank(v)) return [''];
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0 || n > 1e10) fail(`${field} must be a number, zero or more.`);
      return [n];
    });
    return { sheet: 'INPUT', address: `${column}66:${column}68`, values: cells };
  });
}
