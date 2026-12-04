import { ensureFreshToken } from './refresher.js';
import { supabaseAdmin } from '../../db/supabase.js';
import { companyGet } from './api.js';

async function runReport(userId, name, query) {
  const connection = await ensureFreshToken(userId);
  const mark = (fields) => supabaseAdmin.from('integrations').update(fields).eq('id', connection.id);
  try {
    const report = await companyGet(connection, `reports/${name}`, query);
    await mark({ last_pulled_at: new Date().toISOString(), pull_status: 'success' });
    return report;
  } catch (err) {
    await mark({ pull_status: 'failed' });
    throw err;
  }
}

/** Older owner screens: one total for the year. */
export function pullProfitAndLoss(userId, dateRange = {}) {
  const now = new Date();
  const start = dateRange.start_date || new Date(now.getFullYear() - 1, now.getMonth(), now.getDate()).toISOString().split('T')[0];
  const end = dateRange.end_date || now.toISOString().split('T')[0];
  return runReport(userId, 'ProfitAndLoss', { start_date: start, end_date: end, summarize_column_by: 'Total' });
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
  const body = await companyGet(connection, `companyinfo/${connection.realm_id}`);
  return body.CompanyInfo?.CompanyName || '';
}
