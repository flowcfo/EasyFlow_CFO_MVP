import { MarketingError, spendRow } from '../shape.js';

/**
 * LinkedIn Ads: spend, impressions and clicks by campaign and month, read only.
 * Uses the versioned Marketing API (https://api.linkedin.com/rest). Only GET calls go to the client's
 * account; the only POSTs are to LinkedIn's own sign-in server to swap a code or renew a key.
 * See README.md in this folder for the shape every source follows.
 */

// The Marketing API version every call asks for (YYYYMM). LinkedIn supports each version for about a year,
// so move this forward at least once a year and rerun the tests.
export const LINKEDIN_VERSION = '202611';

const LABEL = 'LinkedIn Ads';
const AUTH_URL = 'https://www.linkedin.com/oauth/v2/authorization';
const TOKEN_URL = 'https://www.linkedin.com/oauth/v2/accessToken';
const API = 'https://api.linkedin.com/rest';
const SCOPES = ['r_ads', 'r_ads_reporting']; // read only: see ad accounts and read their reports
const MAX_ROWS = 50000;
const ANALYTICS_LIMIT = 15000; // LinkedIn cuts one analytics answer off at 15,000 rows, with no next page
const ACCOUNTS_PER_CALL = 10; // keeps the address short
const CAMPAIGNS_PER_CALL = 100;

const reconnect = () => new MarketingError(`${LABEL} needs to be connected again.`, 409, 'reconnect');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Rest.li 2.0 wants the pieces inside List(...) encoded (urn%3Ali%3A...) but the List( , ) marks left alone. */
const restliList = (values) => `List(${values.map((v) => encodeURIComponent(String(v))).join(',')})`;
const accountUrn = (id) => `urn:li:sponsoredAccount:${id}`;
const idFromUrn = (urn) => String(urn ?? '').split(':').pop();

/** A Rest.li date: (year:2026,month:9,day:1). */
function restliDate(day) {
  const [y, m, d] = String(day).slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) throw new MarketingError('The date range for LinkedIn Ads is not a real date.', 400);
  return `(year:${y},month:${m},day:${d})`;
}

/** Wait time from a 429, in milliseconds, never more than 10 seconds. */
function retryWait(res) {
  const raw = res.headers.get('retry-after');
  const s = Number(raw);
  return Math.min(raw != null && raw !== '' && Number.isFinite(s) && s >= 0 ? s * 1000 : 2000, 10000);
}

/** One call with a 20 second timeout, retried once when LinkedIn says slow down. */
async function send(url, init) {
  let res;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      res = await fetch(url, { ...init, signal: AbortSignal.timeout(20000) });
    } catch (err) {
      const slow = err?.name === 'TimeoutError' || err?.name === 'AbortError';
      throw new MarketingError(slow ? `${LABEL} took too long to answer. Try again in a minute.` : `Could not reach ${LABEL}. Try again in a minute.`, 502);
    }
    if (res.status !== 429 || attempt === 1) break;
    await sleep(retryWait(res));
  }
  return res;
}

/** Log only LinkedIn's request id and error code, never keys, names or amounts. */
function logFailure(where, res, body) {
  const code = body?.serviceErrorCode ?? body?.code ?? body?.error ?? '';
  console.warn(`${LABEL} ${where} failed: status ${res.status}${code ? ` code ${code}` : ''} request ${res.headers.get('x-li-uuid') || res.headers.get('x-li-request-id') || 'unknown'}`);
}

const readJson = async (res) => { try { return await res.json(); } catch { return null; } };

/** Read-only GET to the Marketing API with the version headers. */
async function apiGet(path, token) {
  const res = await send(`${API}${path}`, {
    method: 'GET',
    headers: {
      authorization: `Bearer ${token}`,
      'LinkedIn-Version': LINKEDIN_VERSION,
      'X-Restli-Protocol-Version': '2.0.0',
      accept: 'application/json',
    },
  });
  const body = await readJson(res);
  if (res.ok) return body || {};
  logFailure('read', res, body);
  if (res.status === 401) throw reconnect();
  if (res.status === 403) throw new MarketingError(`${LABEL} did not allow reading this ad account. The person who connected needs at least Viewer access in Campaign Manager.`, 403);
  if (res.status === 429) throw new MarketingError(`${LABEL} is busy right now. Try again in a few minutes.`, 503);
  if (res.status === 414) throw new MarketingError(`Too many ${LABEL} accounts to read at once.`, 502);
  throw new MarketingError(`${LABEL} could not send the numbers right now (error ${res.status}). Try again later.`, 502);
}

/** POST to LinkedIn's sign-in server (not the client's account): swap a code or renew a key. */
async function tokenCall(fields) {
  const res = await send(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({
      ...fields,
      client_id: process.env.LINKEDIN_CLIENT_ID || '',
      client_secret: process.env.LINKEDIN_CLIENT_SECRET || '',
    }).toString(),
  });
  const body = await readJson(res);
  if (res.ok && body?.access_token) return body;
  logFailure('sign-in', res, body);
  return { failed: true, status: res.status };
}

const tokens = (t) => ({
  access_token: t.access_token,
  // Only approved Marketing partners get a refresh key. Without one the key lasts about 60 days, then the client connects again.
  refresh_token: t.refresh_token || null,
  expires_in: t.expires_in,
});

/** Every active ad account this sign-in can see, as plain ids. Pages with LinkedIn's page tokens. */
async function activeAccounts(token) {
  const ids = [];
  let pageToken = '';
  for (let page = 0; page < 100; page += 1) {
    const body = await apiGet(`/adAccounts?q=search&search=(status:(values:List(ACTIVE)))&pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`, token);
    const els = body.elements || [];
    for (const a of els) if (a?.id != null && (a.status ?? 'ACTIVE') === 'ACTIVE') ids.push(String(a.id));
    pageToken = body.metadata?.nextPageToken || '';
    if (!pageToken || !els.length) break;
  }
  return [...new Set(ids)];
}

/** Campaign id -> { name, account } for the ids given, looked up in each account (one batch GET per 100). */
async function campaignNames(token, accounts, campaignIds) {
  const out = new Map();
  for (const account of accounts) {
    const wanted = campaignIds.filter((id) => !out.has(id));
    for (let i = 0; i < wanted.length; i += CAMPAIGNS_PER_CALL) {
      const chunk = wanted.slice(i, i + CAMPAIGNS_PER_CALL);
      let body;
      try {
        body = await apiGet(`/adAccounts/${encodeURIComponent(account)}/adCampaigns?ids=${restliList(chunk)}`, token);
      } catch (err) {
        if (err.code === 'reconnect') throw err;
        continue; // names are nice to have; the ids still show
      }
      for (const [id, c] of Object.entries(body.results || {})) {
        out.set(String(id), { name: c?.name || '', account: c?.account ? idFromUrn(c.account) : account });
      }
    }
  }
  return out;
}

export default {
  id: 'linkedin_ads',
  label: LABEL,
  kind: 'ads',
  env: ['LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET'],
  built: true,

  authorizeUrl({ state, redirectUri }) {
    const q = new URLSearchParams({
      response_type: 'code',
      client_id: process.env.LINKEDIN_CLIENT_ID || '',
      redirect_uri: redirectUri,
      state,
      scope: SCOPES.join(' '),
    });
    return `${AUTH_URL}?${q.toString().replace(/\+/g, '%20')}`;
  },

  async exchangeCode({ query, redirectUri }) {
    if (!query?.code) throw new MarketingError(`${LABEL} did not finish connecting.`, 400);
    const t = await tokenCall({ grant_type: 'authorization_code', code: String(query.code), redirect_uri: redirectUri });
    if (t.failed) throw new MarketingError(`${LABEL} did not finish connecting. Try connecting again.`, 400);
    const accounts = await activeAccounts(t.access_token);
    if (!accounts.length) {
      throw new MarketingError('That LinkedIn sign-in cannot see any active ad accounts. Sign in as someone with access in Campaign Manager.', 400);
    }
    return { ...tokens(t), account_id: accounts.join(',') };
  },

  async refresh({ refresh_token }) {
    if (!refresh_token) throw reconnect();
    const t = await tokenCall({ grant_type: 'refresh_token', refresh_token });
    if (t.failed) {
      if (t.status === 400 || t.status === 401) throw reconnect();
      throw new MarketingError(`${LABEL} could not renew the sign-in right now. Try again later.`, 502);
    }
    return tokens(t);
  },

  async pull({ access_token, account_id }, { start, end }) {
    const accounts = String(account_id || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (!accounts.length) return { spend: [] };
    const dateRange = `(start:${restliDate(start)},end:${restliDate(end)})`;
    const fields = 'costInLocalCurrency,impressions,clicks,dateRange,pivotValues';

    const raw = [];
    for (let i = 0; i < accounts.length; i += ACCOUNTS_PER_CALL) {
      const urns = accounts.slice(i, i + ACCOUNTS_PER_CALL).map(accountUrn);
      const body = await apiGet(
        `/adAnalytics?q=analytics&pivot=CAMPAIGN&timeGranularity=MONTHLY&dateRange=${dateRange}&accounts=${restliList(urns)}&fields=${fields}`,
        access_token,
      );
      const els = body.elements || [];
      if (els.length >= ANALYTICS_LIMIT) {
        throw new MarketingError(`${LABEL} has too many campaign months to read at once. Pick a shorter date range.`, 413);
      }
      raw.push(...els);
      if (raw.length > MAX_ROWS) throw new MarketingError(`${LABEL} returned more than ${MAX_ROWS.toLocaleString('en-US')} rows. Pick a shorter date range.`, 413);
    }

    const campaignIds = [...new Set(raw.map((e) => idFromUrn(e?.pivotValues?.[0])).filter(Boolean))];
    const names = await campaignNames(access_token, accounts, campaignIds);

    const spend = [];
    for (const e of raw) {
      const s = e?.dateRange?.start;
      if (!s?.year || !s?.month) continue;
      const id = idFromUrn(e?.pivotValues?.[0]);
      const info = names.get(id);
      const row = spendRow({
        source: 'linkedin_ads',
        account: info?.account || (accounts.length === 1 ? accounts[0] : ''),
        campaign: info?.name || id,
        month: `${s.year}-${String(s.month).padStart(2, '0')}`,
        spend: e.costInLocalCurrency,
        impressions: e.impressions,
        clicks: e.clicks,
      });
      if (row) spend.push(row);
    }
    return { spend };
  },

  // No revoke here: LinkedIn's public docs do not list a revoke call for these keys.
  // The client can remove the app at linkedin.com > Settings > Data privacy > Permitted services.
};
