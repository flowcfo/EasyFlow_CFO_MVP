import { createHmac } from 'node:crypto';
import { MarketingError, spendRow } from '../shape.js';

/**
 * Meta Ads (Facebook and Instagram): spend, impressions and clicks by campaign and month. Read only.
 * Asks only for ads_read. Every data call is a GET. The one other call is revoke, which removes our own access.
 * Meta gives no refresh key: the long-lived key lasts about 60 days, then the client connects again.
 * See README.md in this folder for the shape every source follows.
 */

/** The Graph API version, in one place. Check https://developers.facebook.com/docs/graph-api/changelog when moving it. */
export const GRAPH_VERSION = 'v26.0';
const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;
const LABEL = 'Meta Ads';
const MAX_ROWS = 50000;
const ACTIVE = 1; // account_status 1 = active

/** How long to wait before the one retry after Meta says to slow down. Tests set this to 0. Never more than 10 seconds. */
export const settings = { retryWaitMs: 5000 };

const RATE_LIMIT = new Set([4, 17, 32, 613]);
const isRateLimit = (code) => RATE_LIMIT.has(code) || (code >= 80000 && code <= 80014);
const isDeadKey = (status, code) => status === 401 || code === 190 || code === 102;
// No access to this one ad account: 10 = permission denied, 200 to 299 = permission errors.
const isNoAccess = (status, code) => code === 10 || (code >= 200 && code <= 299) || (status === 403 && !code);

const appId = () => process.env.META_APP_ID || '';
const appSecret = () => process.env.META_APP_SECRET || '';

/** Proof that the call comes from our app, so a stolen key alone is not enough. */
export const appsecretProof = (token) => createHmac('sha256', appSecret()).update(token).digest('hex');

const reconnect = () => new MarketingError(`${LABEL} needs to be connected again.`, 409, 'reconnect');
const wait = (ms) => new Promise((r) => setTimeout(r, Math.min(Math.max(0, ms), 10000)));
const tooMany = () => new MarketingError(`${LABEL} has more than ${MAX_ROWS.toLocaleString('en-US')} rows for these dates. Pick a shorter date range.`, 413, 'too_many_rows');

/** Only ever send the key to Meta's own Graph address (a paging link is checked before we follow it). */
function onGraph(link) {
  const u = new URL(link);
  if (u.protocol !== 'https:' || u.hostname !== 'graph.facebook.com') {
    throw new MarketingError(`${LABEL} sent back a link the portal will not follow.`, 502);
  }
  return u;
}

/**
 * One call to Meta. Turns Meta's errors into plain words. Retries once when Meta says to slow down.
 * Logs only the status, Meta's error code and trace id, never keys, names or amounts.
 */
async function call(link, { method = 'GET', token = '' } = {}) {
  const u = onGraph(link);
  if (token) {
    u.searchParams.set('access_token', token);
    u.searchParams.set('appsecret_proof', appsecretProof(token));
  }
  for (let attempt = 0; ; attempt += 1) {
    let res;
    try {
      res = await fetch(u.toString(), { method, signal: AbortSignal.timeout(20000) });
    } catch {
      throw new MarketingError(`${LABEL} did not answer. Try again in a few minutes.`, 502);
    }
    const body = await res.json().catch(() => ({}));
    if (res.ok && !body?.error) return body;

    const err = body?.error || {};
    const code = Number(err.code) || 0;
    console.warn(`${LABEL} call failed: status ${res.status}, code ${code}, subcode ${Number(err.error_subcode) || 0}, trace ${err.fbtrace_id || '-'}`);
    if (isDeadKey(res.status, code)) throw reconnect();
    const slowDown = isRateLimit(code) || res.status === 429;
    if (slowDown && attempt === 0) {
      await wait(settings.retryWaitMs);
      continue;
    }
    if (slowDown) {
      throw new MarketingError(`${LABEL} says too many requests right now. Try again in a little while.`, 429, 'rate_limited');
    }
    if (isNoAccess(res.status, code)) {
      throw new MarketingError(`${LABEL} did not allow reading this ad account.`, 403, 'no_access');
    }
    throw new MarketingError(`${LABEL} could not send the numbers right now. Try again in a few minutes.`, 502);
  }
}

/** Every page of a list, following paging.next, up to the row cap. */
async function allPages(firstLink, token) {
  const rows = [];
  let next = firstLink;
  while (next) {
    const page = await call(next, { token });
    rows.push(...(page.data || []));
    if (rows.length > MAX_ROWS) throw tooMany();
    next = page.paging?.next || '';
  }
  return rows;
}

const graphUrl = (path, params = {}) => `${GRAPH}${path}?${new URLSearchParams(params)}`;

export default {
  id: 'meta_ads',
  label: LABEL,
  kind: 'ads',
  env: ['META_APP_ID', 'META_APP_SECRET'],
  built: true,

  authorizeUrl({ state, redirectUri }) {
    const q = new URLSearchParams({
      client_id: appId(),
      redirect_uri: redirectUri,
      state,
      scope: 'ads_read',
      response_type: 'code',
    });
    return `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth?${q}`;
  },

  async exchangeCode({ query, redirectUri }) {
    if (!query?.code) throw new MarketingError(`${LABEL} did not finish connecting.`, 400);
    // A refused or used code comes back as a plain "did not finish connecting".
    const connectCall = (link) => call(link).catch((err) => {
      if (err.code === 'rate_limited') throw err;
      throw new MarketingError(`${LABEL} did not finish connecting. Try connecting again.`, 400);
    });
    // 1. The short key (good for an hour or two).
    const short = await connectCall(graphUrl('/oauth/access_token', {
      client_id: appId(),
      client_secret: appSecret(),
      redirect_uri: redirectUri,
      code: String(query.code),
    }));
    if (!short.access_token) throw new MarketingError(`${LABEL} did not finish connecting.`, 400);
    // 2. Swap it for the long key (about 60 days). Meta has no refresh key.
    const long = await connectCall(graphUrl('/oauth/access_token', {
      grant_type: 'fb_exchange_token',
      client_id: appId(),
      client_secret: appSecret(),
      fb_exchange_token: short.access_token,
    }));
    if (!long.access_token) throw new MarketingError(`${LABEL} did not finish connecting.`, 400);
    // 3. Which ad accounts this login can read. Keep the active ones.
    const accounts = await allPages(graphUrl('/me/adaccounts', { fields: 'id,account_status', limit: '100' }), long.access_token);
    const ids = accounts.filter((a) => Number(a.account_status) === ACTIVE && a.id).map((a) => String(a.id));
    if (!ids.length) {
      throw new MarketingError(`No active ${LABEL} ad accounts were found for this login. Connect with a login that can see the client's ad account.`, 400, 'no_accounts');
    }
    return {
      access_token: long.access_token,
      refresh_token: null,
      expires_in: long.expires_in ?? null,
      account_id: ids.join(','),
    };
  },

  // Meta has no refresh key. When the 60 days run out, the client connects again.
  async refresh() {
    throw reconnect();
  },

  async pull({ access_token, account_id }, { start, end }) {
    const accounts = String(account_id || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (!accounts.length) throw reconnect();
    const spend = [];
    let blocked = 0;
    for (const act of accounts) {
      let rows;
      try {
        rows = await allPages(graphUrl(`/${encodeURIComponent(act)}/insights`, {
          level: 'campaign',
          time_increment: 'monthly',
          time_range: JSON.stringify({ since: start, until: end }),
          fields: 'campaign_name,spend,impressions,clicks,date_start',
          limit: '500',
        }), access_token);
      } catch (err) {
        // One account we can no longer read is skipped. If every account is like that, say so below.
        if (err.code === 'no_access') { blocked += 1; continue; }
        throw err;
      }
      for (const r of rows) {
        const row = spendRow({
          source: 'meta_ads',
          account: act,
          campaign: r.campaign_name,
          month: r.date_start,
          spend: Number(r.spend) || 0,
          impressions: r.impressions,
          clicks: r.clicks,
        });
        if (row) spend.push(row);
      }
      if (spend.length > MAX_ROWS) throw tooMany();
    }
    if (blocked === accounts.length) {
      throw new MarketingError(`${LABEL} did not allow reading any of the connected ad accounts. Ask the client to check the login still has access, then connect again.`, 403, 'no_access');
    }
    return { spend };
  },

  // Removes our own access to the client's Meta login. It changes nothing in their ads.
  async revoke({ access_token }) {
    const out = await call(graphUrl('/me/permissions'), { method: 'DELETE', token: access_token });
    return out?.success === true;
  },
};
