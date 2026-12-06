import { ensureFreshToken } from '../integrations/qbo/refresher.js';
import { companyGet, QuickBooksError } from '../integrations/qbo/api.js';

/**
 * Sales and cash by customer from the client's QuickBooks, to follow won deals to money in the bank.
 * READ ONLY: QuickBooks' query endpoint can only select.
 */

const PAGE = 1000;
const MAX_ROWS = 50000;
const day = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) ? s : null;

async function read(userId, connection, query) {
  try {
    return { connection, body: await companyGet(connection, 'query', { query }) };
  } catch (err) {
    if (err.code !== 'reconnect') throw err;
    const renewed = await ensureFreshToken(userId, { refused: connection.access_token });
    return { connection: renewed, body: await companyGet(renewed, 'query', { query }) };
  }
}

/** Every row of one kind, a page at a time. */
async function queryAll(userId, entity, where = '') {
  let connection = await ensureFreshToken(userId);
  const rows = [];
  for (let start = 1; ; start += PAGE) {
    const q = `select * from ${entity}${where ? ` where ${where}` : ''} startposition ${start} maxresults ${PAGE}`;
    const r = await read(userId, connection, q);
    connection = r.connection;
    const page = r.body?.QueryResponse?.[entity] || [];
    rows.push(...page);
    if (page.length < PAGE) return rows;
    if (rows.length >= MAX_ROWS) throw new QuickBooksError(`More than ${MAX_ROWS} ${entity} records in this range. Pick a shorter range.`, 413);
  }
}

/**
 * Customers (name, company, email), invoices and money collected in the range.
 * Sales receipts are paid on the spot, so they count as invoiced and collected the same day.
 */
export async function pullSales(userId, { start, end }) {
  if (!day(start) || !day(end)) throw new QuickBooksError('Pick a start and end date.', 400);
  const when = `TxnDate >= '${start}' and TxnDate <= '${end}'`;
  const customers = await queryAll(userId, 'Customer');
  const invoices = await queryAll(userId, 'Invoice', when);
  const payments = await queryAll(userId, 'Payment', when);
  const receipts = await queryAll(userId, 'SalesReceipt', when);

  const id = (ref) => String(ref?.value || '');
  return {
    customers: customers.map((c) => ({
      id: String(c.Id),
      name: String(c.DisplayName || ''),
      company: String(c.CompanyName || ''),
      email: String(c.PrimaryEmailAddr?.Address || '').toLowerCase(),
      parent: id(c.ParentRef),
    })),
    invoiced: [
      ...invoices.map((i) => ({ customer: id(i.CustomerRef), date: i.TxnDate, amount: Number(i.TotalAmt) || 0, email: String(i.BillEmail?.Address || '').toLowerCase() })),
      ...receipts.map((r) => ({ customer: id(r.CustomerRef), date: r.TxnDate, amount: Number(r.TotalAmt) || 0, email: String(r.BillEmail?.Address || '').toLowerCase() })),
    ],
    collected: [
      ...payments.map((p) => ({ customer: id(p.CustomerRef), date: p.TxnDate, amount: Number(p.TotalAmt) || 0 })),
      ...receipts.map((r) => ({ customer: id(r.CustomerRef), date: r.TxnDate, amount: Number(r.TotalAmt) || 0 })),
    ],
  };
}
