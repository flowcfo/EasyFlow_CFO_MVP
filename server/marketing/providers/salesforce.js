import { MarketingError, leadRow } from '../shape.js';

/**
 * Salesforce: leads and won deals, read only.
 *
 * Built against the Salesforce REST API version 67.0 (Summer '26) and the OAuth 2.0 web server
 * (authorization code) flow. See README.md in this folder for the shape every source follows.
 *
 * Read only, on purpose: Salesforce has no read-only OAuth scope. The `api` scope would allow writes,
 * so read-only is enforced here by only ever calling the SOQL query endpoint with GET
 * ({instance_url}/services/data/vXX.0/query). The one other call that is not a read is the revoke at
 * disconnect, and that only removes our own key, never the client's data.
 *
 * Only production and Developer Edition orgs sign in through login.salesforce.com. Sandboxes
 * (test.salesforce.com) are not supported yet.
 */

const LABEL = 'Salesforce';
const API_VERSION = 'v67.0';
const LOGIN = 'https://login.salesforce.com';
const MAX_ROWS = 50000;
const TIMEOUT_MS = 20000;
const MAX_WAIT_MS = 10000;

const reconnect = () => new MarketingError(`${LABEL} needs to be connected again.`, 409, 'reconnect');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** How long the service asked us to wait, in ms, capped at 10 seconds. */
function retryWait(res) {
  const h = res.headers?.get?.('retry-after');
  if (h == null || h === '') return 1000;
  const secs = Number(h);
  if (Number.isFinite(secs)) return Math.min(Math.max(secs, 0) * 1000, MAX_WAIT_MS);
  const at = Date.parse(h);
  return Number.isNaN(at) ? 1000 : Math.min(Math.max(at - Date.now(), 0), MAX_WAIT_MS);
}

/** One call with a timeout. Retries once when the service says it is busy (429 or 503). */
async function send(url, init) {
  for (let attempt = 0; ; attempt += 1) {
    let res;
    try {
      res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (err) {
      const slow = err?.name === 'TimeoutError' || err?.name === 'AbortError';
      throw new MarketingError(slow ? `${LABEL} took too long to answer. Try again in a few minutes.` : `Could not reach ${LABEL}. Try again in a few minutes.`, 502);
    }
    if ((res.status === 429 || res.status === 503) && attempt === 0) {
      await sleep(retryWait(res));
      continue;
    }
    return res;
  }
}

const readJson = async (res) => {
  try { return await res.json(); } catch { return null; }
};

/** Salesforce data errors come back as [{ message, errorCode }]. Only the code is ever kept. */
const errorCode = (body) => (Array.isArray(body) ? body[0]?.errorCode : body?.errorCode || body?.error) || '';

// ---------- sign-in ----------

function appKeys() {
  const id = process.env.SALESFORCE_CLIENT_ID;
  const secret = process.env.SALESFORCE_CLIENT_SECRET;
  if (!id || !secret) throw new MarketingError(`The ${LABEL} app settings are not saved in the portal yet.`, 503, 'not_configured');
  return { id, secret };
}

async function tokenCall(fields) {
  return send(`${LOGIN}/services/oauth2/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams(fields).toString(),
  });
}

/** The org's own address. All data calls go there. Must be a plain https address. */
function cleanInstance(v) {
  let u;
  try { u = new URL(String(v || '')); } catch { return ''; }
  if (u.protocol !== 'https:') return '';
  return u.origin;
}

function authorizeUrl({ state, redirectUri }) {
  const { id } = appKeys();
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: id,
    redirect_uri: redirectUri,
    // No read-only scope exists in Salesforce. `api` lets us run queries; `refresh_token` keeps the link alive.
    scope: 'api refresh_token',
    state,
  });
  return `${LOGIN}/services/oauth2/authorize?${q}`;
}

async function exchangeCode({ query, redirectUri }) {
  if (!query?.code) throw new MarketingError(`${LABEL} did not finish connecting.`, 400);
  const { id, secret } = appKeys();
  const res = await tokenCall({ grant_type: 'authorization_code', code: String(query.code), client_id: id, client_secret: secret, redirect_uri: redirectUri });
  const body = await readJson(res);
  if (!res.ok || !body?.access_token) throw new MarketingError(`${LABEL} did not finish connecting. Try Connect again.`, 400);
  const instance = cleanInstance(body.instance_url);
  if (!instance) throw new MarketingError(`${LABEL} did not say which Salesforce account to read. Try Connect again.`, 400);
  return {
    access_token: body.access_token,
    refresh_token: body.refresh_token || null,
    // Salesforce does not say how long the key lasts. One hour keeps the shared code renewing in time.
    expires_in: Number(body.expires_in) || 3600,
    account_id: instance,
  };
}

async function refresh({ refresh_token }) {
  if (!refresh_token) throw reconnect();
  const { id, secret } = appKeys();
  const res = await tokenCall({ grant_type: 'refresh_token', refresh_token, client_id: id, client_secret: secret });
  const body = await readJson(res);
  if (res.status === 400 || res.status === 401) throw reconnect(); // invalid_grant: the key was revoked or expired
  if (!res.ok || !body?.access_token) throw new MarketingError(`${LABEL} did not renew the sign-in. Try again in a few minutes.`, 502);
  // A Salesforce refresh gives no new refresh key (null keeps the old one) and no expiry, so renew hourly.
  return { access_token: body.access_token, refresh_token: null, expires_in: Number(body.expires_in) || 3600 };
}

async function revoke({ refresh_token, access_token }) {
  const token = refresh_token || access_token;
  if (!token) return true;
  // The one call that is not a read. It only removes our own key from Salesforce.
  const res = await send(`${LOGIN}/services/oauth2/revoke`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token }).toString(),
  });
  return res.ok;
}

// ---------- reading ----------

/** Run one SOQL query (GET /query only) and follow nextRecordsUrl until done. */
async function query({ access_token, account_id }, soql, counter) {
  const instance = cleanInstance(account_id);
  if (!instance || !access_token) throw reconnect();
  const headers = { authorization: `Bearer ${access_token}`, accept: 'application/json' };
  const out = [];
  let url = `${instance}/services/data/${API_VERSION}/query?q=${encodeURIComponent(soql)}`;
  while (url) {
    const res = await send(url, { method: 'GET', headers });
    const body = await readJson(res);
    if (res.status === 401) throw reconnect();
    if (!res.ok) {
      const code = errorCode(body);
      if (code === 'REQUEST_LIMIT_EXCEEDED') throw new MarketingError(`${LABEL} says this account has used up its API calls for today. Try again tomorrow.`, 429);
      if (code === 'API_DISABLED_FOR_ORG') throw new MarketingError(`This ${LABEL} edition does not allow outside apps to read it (API access is off). The client's Salesforce admin can check this.`, 403);
      if (code === 'INVALID_TYPE' || code === 'INSUFFICIENT_ACCESS' || res.status === 403) throw new MarketingError(`The ${LABEL} user who connected cannot read Leads or Opportunities. Connect with a user who can.`, 403);
      if (res.status === 429 || res.status === 503) throw new MarketingError(`${LABEL} is busy right now. Try again in a few minutes.`, 503);
      console.warn(`Salesforce query failed: status ${res.status} ${code}`.trim());
      throw new MarketingError(`${LABEL} could not send the leads and deals. Try again in a few minutes.`, 502);
    }
    const records = Array.isArray(body?.records) ? body.records : [];
    counter.rows += records.length;
    if (counter.rows > MAX_ROWS) throw new MarketingError(`${LABEL} has more than ${MAX_ROWS.toLocaleString('en-US')} leads and deals in this date range. Pick a shorter range.`, 413);
    out.push(...records);
    const next = !body?.done && typeof body?.nextRecordsUrl === 'string' ? body.nextRecordsUrl : '';
    // Next pages stay on this org's query endpoint, nothing else.
    url = next && next.startsWith('/services/data/') && /\/query\//.test(next) ? instance + next : '';
    if (next && !url) throw new MarketingError(`${LABEL} sent a page link the portal does not follow.`, 502);
  }
  return out;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
function dayAfter(day) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** First contact email on the deal, primary contact first (the subquery already sorts it). */
const oppEmail = (o) => {
  const roles = o?.OpportunityContactRoles?.records || [];
  const primary = roles.find((r) => r?.IsPrimary) || roles[0];
  return primary?.Contact?.Email || '';
};

async function pull(conn, range) {
  const { start, end } = range || {};
  if (!DAY.test(start || '') || !DAY.test(end || '') || start > end) throw new MarketingError('Pick a start and end date for the report.', 400);
  const counter = { rows: 0 };

  // SOQL datetime literals are UTC and unquoted; date literals are plain YYYY-MM-DD.
  const leads = await query(conn, [
    'SELECT Id, CreatedDate, LeadSource, Company, Email, IsConverted, ConvertedOpportunityId FROM Lead',
    `WHERE CreatedDate >= ${start}T00:00:00Z AND CreatedDate < ${dayAfter(end)}T00:00:00Z`,
    'ORDER BY CreatedDate',
  ].join(' '), counter);

  const opps = await query(conn, [
    'SELECT Id, CreatedDate, CloseDate, Amount, LeadSource, Account.Name,',
    '(SELECT Contact.Email, IsPrimary FROM OpportunityContactRoles ORDER BY IsPrimary DESC LIMIT 1)',
    `FROM Opportunity WHERE IsWon = true AND CloseDate >= ${start} AND CloseDate <= ${end}`,
    'ORDER BY CloseDate',
  ].join(' '), counter);

  const wonById = new Map(opps.map((o) => [o.Id, o]));
  const used = new Set();
  const rows = [];

  for (const l of leads) {
    const o = l.IsConverted && l.ConvertedOpportunityId ? wonById.get(l.ConvertedOpportunityId) : null;
    if (o) used.add(o.Id);
    rows.push(leadRow({
      source: 'salesforce',
      id: l.Id,
      created: l.CreatedDate,
      lead_source: l.LeadSource || o?.LeadSource || '',
      company: l.Company || o?.Account?.Name || '',
      email: l.Email || (o ? oppEmail(o) : ''),
      won: Boolean(o),
      won_date: o ? o.CloseDate : null,
      amount: o ? Number(o.Amount) || 0 : 0,
    }));
  }

  // Won deals with no lead in range get their own row, dated when the deal was opened.
  for (const o of opps) {
    if (used.has(o.Id)) continue;
    rows.push(leadRow({
      source: 'salesforce',
      id: o.Id,
      created: o.CreatedDate,
      lead_source: o.LeadSource || 'Unknown',
      company: o.Account?.Name || '',
      email: oppEmail(o),
      won: true,
      won_date: o.CloseDate,
      amount: Number(o.Amount) || 0,
    }));
  }

  return { leads: rows.filter(Boolean) };
}

export default {
  id: 'salesforce',
  label: LABEL,
  kind: 'crm',
  env: ['SALESFORCE_CLIENT_ID', 'SALESFORCE_CLIENT_SECRET'],
  built: true,
  apiVersion: API_VERSION,
  authorizeUrl,
  exchangeCode,
  refresh,
  pull,
  revoke,
};
