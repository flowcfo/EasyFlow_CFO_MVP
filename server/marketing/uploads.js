import XLSX from 'xlsx';
import { supabaseAdmin } from '../db/supabase.js';
import { lock, unlock } from '../integrations/qbo/api.js';
import { MarketingError, spendRow, leadRow } from './shape.js';

/**
 * Files for sources with no live connection: custom CRMs and smaller ad sites.
 * Two layouts, downloadable from /marketing-templates. Header names are matched loosely.
 * Rows are stored encrypted, per client.
 */

const MAX_BYTES = 3 * 1024 * 1024;
const MAX_ROWS = 50000;

const HEADERS = {
  spend: {
    month: ['month', 'date', 'day', 'period'],
    source: ['source', 'platform', 'site', 'channel'],
    account: ['account', 'ad account'],
    campaign: ['campaign', 'campaign name', 'ad set', 'ad group'],
    spend: ['spend', 'cost', 'amount spent', 'amount', 'spent'],
    impressions: ['impressions', 'views'],
    clicks: ['clicks', 'link clicks'],
  },
  leads: {
    id: ['lead id', 'id', 'record id', 'deal id', 'contact id'],
    created: ['created', 'created date', 'create date', 'date', 'lead date'],
    lead_source: ['lead source', 'source', 'original source', 'channel', 'how did you hear'],
    company: ['company', 'company name', 'business', 'account name', 'customer'],
    email: ['email', 'email address', 'e-mail'],
    won: ['won', 'closed won', 'is won', 'customer'],
    won_date: ['won date', 'close date', 'closed date', 'sale date'],
    amount: ['amount', 'deal amount', 'sale amount', 'value', 'revenue'],
  },
};

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const yes = (v) => /^(y|yes|true|1|won|closed won)$/i.test(String(v ?? '').trim());

/** Turn a file into rows of the common shape. kind = 'spend' or 'leads'. */
export function parseUpload({ kind, source, fileBase64 }) {
  if (!HEADERS[kind]) throw new MarketingError('Pick spend or leads.', 400);
  const name = String(source || '').trim().slice(0, 80);
  if (!name) throw new MarketingError('Name the source, for example "Yelp" or "Our CRM".', 400);
  const buf = Buffer.from(String(fileBase64 || ''), 'base64');
  if (!buf.length) throw new MarketingError('The file is empty.', 400);
  if (buf.length > MAX_BYTES) throw new MarketingError('The file is over 3 MB. Split it by year.', 413);

  let sheet;
  try {
    const book = XLSX.read(buf, { type: 'buffer', cellDates: true });
    sheet = book.Sheets[book.SheetNames[0]];
  } catch {
    throw new MarketingError('Could not read that file. Use .csv or .xlsx in the template layout.', 400);
  }
  const grid = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: true });
  const headerAt = grid.findIndex((r) => r.filter((c) => String(c).trim()).length >= 2);
  if (headerAt < 0) throw new MarketingError('No header row found. Use the template layout.', 400);

  const head = grid[headerAt].map(norm);
  const col = {};
  for (const [field, names] of Object.entries(HEADERS[kind])) {
    const i = head.findIndex((h) => names.includes(h));
    if (i >= 0) col[field] = i;
  }
  const need = kind === 'spend' ? ['month', 'spend'] : ['created'];
  const missing = need.filter((f) => col[f] == null);
  if (missing.length) throw new MarketingError(`Missing column: ${missing.join(', ')}. Use the template layout.`, 400);

  const body = grid.slice(headerAt + 1).filter((r) => r.some((c) => String(c).trim()));
  if (body.length > MAX_ROWS) throw new MarketingError(`More than ${MAX_ROWS} rows. Split the file.`, 413);
  const get = (r, f) => (col[f] == null ? '' : r[col[f]]);

  const rows = [];
  let skipped = 0;
  body.forEach((r, n) => {
    const row = kind === 'spend'
      ? spendRow({ source: get(r, 'source') || name, account: get(r, 'account'), campaign: get(r, 'campaign'), month: get(r, 'month'), spend: get(r, 'spend'), impressions: get(r, 'impressions'), clicks: get(r, 'clicks') })
      : leadRow({ source: name, id: get(r, 'id') || `row-${n + 1}`, created: get(r, 'created'), lead_source: get(r, 'lead_source'), company: get(r, 'company'), email: get(r, 'email'), won: yes(get(r, 'won')), won_date: get(r, 'won_date'), amount: get(r, 'amount') });
    if (row) rows.push(row);
    else skipped += 1;
  });
  if (!rows.length) throw new MarketingError('No usable rows. Check the dates in the file.', 400);
  return { rows, skipped, source: name };
}

export async function saveUpload(clientId, userId, { kind, source, filename, fileBase64 }) {
  const { rows, skipped, source: name } = parseUpload({ kind, source, fileBase64 });
  const { data, error } = await supabaseAdmin.from('marketing_uploads').insert({
    client_user_id: clientId,
    kind,
    source: name,
    filename: String(filename || 'upload').slice(0, 200),
    row_count: rows.length,
    rows_locked: lock(JSON.stringify(rows)),
    uploaded_by: userId,
  }).select('id, kind, source, filename, row_count, uploaded_at').single();
  if (error) throw new Error(`Could not save the file: ${error.message}`);
  return { ...data, skipped };
}

export async function listUploads(clientId) {
  const { data, error } = await supabaseAdmin.from('marketing_uploads')
    .select('id, kind, source, filename, row_count, uploaded_at').eq('client_user_id', clientId).order('uploaded_at', { ascending: false });
  if (error) throw new Error(`Could not read the files: ${error.message}`);
  return data || [];
}

export async function uploadedRows(clientId) {
  const { data, error } = await supabaseAdmin.from('marketing_uploads').select('kind, rows_locked').eq('client_user_id', clientId);
  if (error) throw new Error(`Could not read the files: ${error.message}`);
  const out = { spend: [], leads: [] };
  for (const u of data || []) {
    let rows = [];
    try { rows = JSON.parse(unlock(u.rows_locked) || '[]'); } catch { rows = []; }
    out[u.kind === 'spend' ? 'spend' : 'leads'].push(...rows);
  }
  return out;
}

export async function removeUpload(clientId, id) {
  const { error } = await supabaseAdmin.from('marketing_uploads').delete().eq('client_user_id', clientId).eq('id', id);
  if (error) throw new Error(`Could not remove the file: ${error.message}`);
  return { removed: true };
}
