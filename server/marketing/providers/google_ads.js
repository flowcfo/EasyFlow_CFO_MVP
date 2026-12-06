import { MarketingError, spendRow } from '../shape.js';

/**
 * Google Ads: spend, impressions and clicks by campaign and month, read only.
 * See README.md in this folder for the shape every source follows.
 *
 * READ ONLY. Google has no read-only Google Ads scope: the one scope (adwords) could change campaigns.
 * So read only is kept here in the code: the only Google Ads calls this file makes are
 * customers:listAccessibleCustomers and googleAds:search. Nothing else in the Ads API is ever called.
 * The one non-read call is the key revoke at oauth2.googleapis.com, which only removes our own key.
 *
 * Developer token: Google retired developer tokens on September 9, 2026. Access now comes from the
 * Google Cloud project that owns the OAuth client, and Google says the developer-token header is ignored
 * and will be refused in a future version. So this file does not send it, and no token setting is needed.
 *
 * Manager account: set GOOGLE_ADS_LOGIN_CUSTOMER_ID only when clients are read through the CFO's own manager
 * account. It is then sent as the login-customer-id header on every Ads call.
 *
 * Money: Google reports cost in micros (millionths) of the ad account's own currency.
 * We assume the account is in US dollars.
 */

/** The Google Ads API version. Bump this one line when Google retires it (see the API's sunset dates page). */
export const ADS_API_VERSION = 'v26';
const ADS_BASE = `https://googleads.googleapis.com/${ADS_API_VERSION}`;
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const SCOPE = 'https://www.googleapis.com/auth/adwords';
const LABEL = 'Google Ads';
const MAX_ROWS = 50000;
const MAX_WAIT_MS = 10000;
const NOT_APPROVED = /DEVELOPER_TOKEN|ACCESS_LEVEL|NOT_APPROVED|PROJECT_/i;

const reconnect = () => new MarketingError(`${LABEL} needs to be connected again.`, 409, 'reconnect');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const digits = (id) => String(id || '').replace(/\D/g, '');
const loginCustomerId = () => digits(process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID);
const pick = (obj, camel, snake) => obj?.[camel] ?? obj?.[snake];
const validDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));

/** Google's own failure details (request id and error code), when the body has them. */
const failureOf = (body) => (body?.error?.details || []).find((d) => d?.errors) || null;

/** The error code Google put in the body, as one string, for example "authorizationError:USER_PERMISSION_DENIED". */
function errorCode(body) {
  const ec = failureOf(body)?.errors?.[0]?.errorCode;
  if (ec && typeof ec === 'object') {
    const [k, v] = Object.entries(ec)[0] || [];
    if (k) return `${k}:${v}`;
  }
  return String(body?.error?.status || (typeof body?.error === 'string' ? body.error : ''));
}

/** Plain log line: the request id and error code only, never keys, names or amounts. */
function logFailure(what, status, body) {
  console.warn(`${LABEL} ${what} failed: http ${status} ${errorCode(body)} request ${failureOf(body)?.requestId || 'none'}`);
}

/** How long Google asked us to wait, capped at 10 seconds. Retry-After header first, then the body's retry delay. */
function waitMs(res, body) {
  const raw = res.headers?.get?.('retry-after');
  const header = raw == null || raw === '' ? NaN : Number(raw);
  if (Number.isFinite(header) && header >= 0) return Math.min(header * 1000, MAX_WAIT_MS);
  const delay = (body?.error?.details || [])
    .map((d) => d?.retryDelay || d?.errors?.[0]?.details?.quotaErrorDetails?.retryDelay)
    .find(Boolean);
  const secs = parseFloat(String(delay || ''));
  return Math.min(Number.isFinite(secs) ? secs * 1000 : 2000, MAX_WAIT_MS);
}

const readJson = async (res) => {
  try { return await res.json(); } catch { return null; }
};

/**
 * One call to Google. Retries once when Google says slow down (429 or RESOURCE_EXHAUSTED).
 * A 401 means the key is no longer good. Other failures come back as { ok: false } for the caller to judge.
 */
async function call(url, init, what) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let res;
    try {
      res = await fetch(url, { ...init, signal: AbortSignal.timeout(20000) });
    } catch {
      throw new MarketingError(`${LABEL} did not answer in time. Try again in a few minutes.`, 504);
    }
    const body = await readJson(res);
    if (res.ok) return { ok: true, body };
    if (res.status === 401) throw reconnect();
    const busy = res.status === 429 || body?.error?.status === 'RESOURCE_EXHAUSTED';
    if (busy && attempt === 0) {
      await sleep(waitMs(res, body));
      continue;
    }
    logFailure(what, res.status, body);
    if (busy) break;
    return { ok: false, status: res.status, body, code: errorCode(body) };
  }
  throw new MarketingError(`${LABEL} is busy right now. Try again in a few minutes.`, 429, 'busy');
}

function adsHeaders(access_token) {
  const h = { authorization: `Bearer ${access_token}`, 'content-type': 'application/json' };
  const login = loginCustomerId();
  if (login) h['login-customer-id'] = login;
  return h;
}

/** The account cannot be read with this sign-in (no access, closed, or not allowed). Skip it and keep the rest. */
const isAccountRefusal = (r) => r.status === 403 || /PERMISSION_DENIED|CUSTOMER_NOT_ENABLED|NOT_ACTIVE/.test(r.code);

function plainFailure(r) {
  if (NOT_APPROVED.test(r.code)) {
    return new MarketingError(`Google has not approved the portal's ${LABEL} access for live accounts yet.`, 503, 'not_approved');
  }
  if (isAccountRefusal(r)) {
    return new MarketingError(`This Google sign-in cannot read the ${LABEL} account. Connect with a sign-in that has access to the ad account.`, 403, 'no_access');
  }
  return new MarketingError(`${LABEL} could not be read right now. Try again in a few minutes.`, 502);
}

/** Read only: the accounts this Google sign-in can open directly. */
async function listAccessible(access_token) {
  const r = await call(`${ADS_BASE}/customers:listAccessibleCustomers`, { method: 'GET', headers: adsHeaders(access_token) }, 'account list');
  if (!r.ok) throw plainFailure(r);
  return (r.body?.resourceNames || []).map((n) => digits(String(n).split('/').pop())).filter(Boolean);
}

/** Read only: one GAQL query, every page. Returns { rows }, or { failed } when Google refused this account. */
async function search(access_token, customerId, query, budget = { used: 0 }) {
  const rows = [];
  let pageToken = '';
  do {
    const r = await call(`${ADS_BASE}/customers/${customerId}/googleAds:search`, {
      method: 'POST',
      headers: adsHeaders(access_token),
      body: JSON.stringify(pageToken ? { query, pageToken } : { query }),
    }, 'search');
    if (!r.ok) return { failed: r };
    for (const row of r.body?.results || []) {
      rows.push(row);
      if (rows.length + budget.used > MAX_ROWS) {
        throw new MarketingError(`${LABEL} has more than ${MAX_ROWS.toLocaleString('en-US')} rows for these dates. Pick a shorter date range.`, 413, 'too_many_rows');
      }
    }
    pageToken = r.body?.nextPageToken || '';
  } while (pageToken);
  budget.used += rows.length;
  return { rows };
}

function postForm(url, params, what) {
  return call(url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  }, what);
}

export default {
  id: 'google_ads',
  label: LABEL,
  kind: 'ads',
  env: ['GOOGLE_ADS_CLIENT_ID', 'GOOGLE_ADS_CLIENT_SECRET'],
  built: true,

  authorizeUrl({ state, redirectUri }) {
    const q = new URLSearchParams({
      client_id: process.env.GOOGLE_ADS_CLIENT_ID,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: SCOPE,
      access_type: 'offline', // gives a refresh key so the portal can read again later
      prompt: 'consent', // makes Google hand back the refresh key every time
      state,
    });
    return `${AUTH_URL}?${q}`;
  },

  async exchangeCode({ query, redirectUri }) {
    if (!query?.code) throw new MarketingError(`${LABEL} did not finish connecting.`, 400);
    const r = await postForm(TOKEN_URL, {
      code: query.code,
      client_id: process.env.GOOGLE_ADS_CLIENT_ID,
      client_secret: process.env.GOOGLE_ADS_CLIENT_SECRET,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }, 'sign-in');
    if (!r.ok || !r.body?.access_token) throw new MarketingError(`${LABEL} did not finish connecting. Try again.`, 400);
    const { access_token, refresh_token, expires_in } = r.body;

    // Which ad accounts this sign-in can read. Manager accounts have no spend of their own, and test accounts
    // are not real, so both are left out. An account Google will not let us read is left out too.
    const ids = await listAccessible(access_token);
    const keep = [];
    let refused = null;
    for (const id of ids) {
      const s = await search(access_token, id, 'SELECT customer.id, customer.manager, customer.test_account FROM customer LIMIT 1');
      if (s.failed) {
        if (!isAccountRefusal(s.failed)) throw plainFailure(s.failed);
        refused = refused || s.failed;
        continue;
      }
      const c = s.rows[0]?.customer || {};
      if (c.manager === true) continue;
      if (pick(c, 'testAccount', 'test_account') === true) continue;
      keep.push(id);
    }
    if (!keep.length) {
      if (refused && NOT_APPROVED.test(refused.code)) throw plainFailure(refused);
      throw new MarketingError(`This Google sign-in has no ${LABEL} account with its own ads to read. Manager accounts are skipped; connect with a sign-in that has the client's ad account.`, 400, 'no_accounts');
    }
    return { access_token, refresh_token, expires_in, account_id: keep.join(',') };
  },

  async refresh({ refresh_token }) {
    const r = await postForm(TOKEN_URL, {
      refresh_token,
      client_id: process.env.GOOGLE_ADS_CLIENT_ID,
      client_secret: process.env.GOOGLE_ADS_CLIENT_SECRET,
      grant_type: 'refresh_token',
    }, 'renew');
    if (!r.ok) {
      if (r.status === 400 || r.status === 403) throw reconnect(); // invalid_grant: the client removed access or the key expired
      throw new MarketingError(`${LABEL} could not renew the sign-in right now. Try again in a few minutes.`, 502);
    }
    if (!r.body?.access_token) throw reconnect();
    // Google keeps the same refresh key, so null tells the shared code to keep the old one.
    return { access_token: r.body.access_token, refresh_token: r.body.refresh_token || null, expires_in: r.body.expires_in };
  },

  async pull({ access_token, account_id }, { start, end } = {}) {
    if (!validDay(start) || !validDay(end)) throw new MarketingError('The dates must look like 2026-11-30.', 400);
    const ids = String(account_id || '').split(',').map(digits).filter(Boolean);
    if (!ids.length) throw new MarketingError(`No ${LABEL} account is saved for this client.`, 409, 'reconnect');

    const query = 'SELECT campaign.name, segments.month, metrics.cost_micros, metrics.impressions, metrics.clicks '
      + `FROM campaign WHERE segments.date BETWEEN '${start}' AND '${end}'`;
    const budget = { used: 0 };
    const spend = [];
    let firstRefusal = null;
    let readAny = false;
    for (const id of ids) {
      const s = await search(access_token, id, query, budget);
      if (s.failed) {
        if (!isAccountRefusal(s.failed)) throw plainFailure(s.failed);
        firstRefusal = firstRefusal || s.failed;
        continue; // one account we cannot read does not stop the others
      }
      readAny = true;
      for (const row of s.rows) {
        const m = row.metrics || {};
        const out = spendRow({
          source: 'google_ads',
          account: id,
          campaign: row.campaign?.name,
          month: row.segments?.month,
          spend: Number(pick(m, 'costMicros', 'cost_micros') || 0) / 1e6, // micros to dollars
          impressions: Number(m.impressions || 0),
          clicks: Number(m.clicks || 0),
        });
        if (out) spend.push(out);
      }
    }
    if (!readAny && firstRefusal) throw plainFailure(firstRefusal);
    return { spend };
  },

  // Removes only our own key at Google. It does not change anything in the ad account.
  async revoke({ access_token, refresh_token }) {
    const token = refresh_token || access_token;
    if (!token) return true;
    const r = await postForm(REVOKE_URL, { token }, 'revoke');
    return r.ok;
  },
};
