import { ensureFreshToken } from './refresher.js';
import { supabaseAdmin } from '../../db/supabase.js';
import { companyGet } from './api.js';

/** One read. If Intuit refuses the sign-in, renew it once and try again before asking anyone to reconnect. */
async function read(userId, connection, path, query) {
  try {
    return await companyGet(connection, path, query);
  } catch (err) {
    if (err.code !== 'reconnect') throw err;
    return companyGet(await ensureFreshToken(userId, { refused: connection.access_token }), path, query);
  }
}

async function runReport(userId, name, query) {
  const connection = await ensureFreshToken(userId);
  const mark = (fields) => supabaseAdmin.from('integrations').update(fields).eq('id', connection.id);
  try {
    const report = await read(userId, connection, `reports/${name}`, query);
    await mark({ last_pulled_at: new Date().toISOString(), pull_status: 'success' });
    return report;
  } catch (err) {
    await mark({ pull_status: 'failed' });
    throw err;
  }
}

/** The detailed income statement: every entry with its date, name and amount. Ask for about three months at a time. */
export function pullDetail(userId, { start, end, basis }) {
  return runReport(userId, 'ProfitAndLossDetail', {
    start_date: start, end_date: end, accounting_method: basis,
    columns: 'tx_date,txn_type,doc_num,name,memo,split_acc,subt_nat_amount',
  });
}

/** Profit by month straight from QuickBooks, to check the entries against. */
export function pullMonthly(userId, { start, end, basis }) {
  return runReport(userId, 'ProfitAndLoss', { start_date: start, end_date: end, accounting_method: basis, summarize_column_by: 'Month' });
}

export async function companyName(userId) {
  const connection = await ensureFreshToken(userId);
  const body = await read(userId, connection, `companyinfo/${connection.realm_id}`);
  return body.CompanyInfo?.CompanyName || '';
}
