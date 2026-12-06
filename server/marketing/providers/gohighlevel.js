import { MarketingError, leadRow, toDay, inRange } from '../shape.js';

/**
 * GoHighLevel (HighLevel API v2): leads and won deals for one sub-account (location), read only.
 *
 * Sign-in: a HighLevel Marketplace app, installed at the sub-account level. The client picks one
 * sub-account on HighLevel's "choose location" page; the token answer names it (locationId), and that
 * is the account_id we keep. HighLevel swaps the refresh key every time it is used, so refresh()
 * always hands back the new one. HighLevel documents no revoke call, so there is no revoke here.
 *
 * Reads only. The only POST calls are the token endpoint and the contacts search endpoint
 * (HighLevel puts its search filters in a POST body; it changes nothing).
 *
 * Version header: every call sends `Version: v3`, the value the current endpoint pages list
 * (Search Contacts, Get Contact, Search Opportunity, Get Access Token) as the only option.
 */

const API = 'https://services.leadconnectorhq.com';
const AUTHORIZE = 'https://marketplace.gohighlevel.com/oauth/chooselocation';
const VERSION = 'v3';
export const SCOPES = ['contacts.readonly', 'opportunities.readonly'];
const LABEL = 'GoHighLevel';
const MAX_ROWS = 50000;
const CONTACT_PAGE = 500; // the most the contacts search allows
const DEAL_PAGE = 100; // the most the opportunities search allows
const MAX_WAIT_MS = 10000;

const reconnect = () => new MarketingError(`${LABEL} needs to be connected again.`, 409, 'reconnect');
const tooMany = () => new MarketingError(
  `${LABEL} has more than ${MAX_ROWS.toLocaleString('en-US')} records in that date range. Pick a shorter range and try again.`,
  422,
  'too_many_rows',
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** How long HighLevel asked us to wait, in milliseconds, never more than 10 seconds. */
function waitFor(res) {
  const h = res.headers.get('retry-after');
  if (!h) return 1000;
  const secs = Number(h);
  const ms = Number.isFinite(secs) ? secs * 1000 : Date.parse(h) - Date.now();
  return Math.min(MAX_WAIT_MS, Math.max(0, Number.isFinite(ms) ? ms : 1000));
}

/** Log only the status, which call it was and HighLevel's request id. Never keys, names, emails or amounts. */
function note(what, res) {
  const id = res.headers.get('x-request-id') || res.headers.get('x-correlation-id') || '';
  console.warn(`${LABEL} ${what} answered ${res.status}${id ? ` (request ${id})` : ''}`);
}

/** One call to HighLevel with a timeout, and one retry when it says "slow down". */
async function send(url, init) {
  for (let attempt = 0; ; attempt += 1) {
    let res;
    try {
      res = await fetch(url, { ...init, signal: AbortSignal.timeout(20000) });
    } catch (err) {
      if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
        throw new MarketingError(`${LABEL} took too long to answer. Try again in a few minutes.`, 504);
      }
      throw new MarketingError(`Could not reach ${LABEL}. Try again in a few minutes.`, 502);
    }
    if (res.status === 429 && attempt === 0) {
      await sleep(waitFor(res));
      continue;
    }
    return res;
  }
}

/** A read call to the API. Turns HighLevel's errors into plain words. */
async function api(token, path, { method = 'GET', query, body, what = 'data', allow404 = false } = {}) {
  const url = new URL(API + path);
  for (const [k, v] of Object.entries(query || {})) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  const res = await send(url, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      version: VERSION,
      accept: 'application/json',
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.ok) return res.json();
  if (allow404 && res.status === 404) return null;
  note(what, res);
  if (res.status === 401) throw reconnect();
  if (res.status === 403) {
    throw new MarketingError(`${LABEL} did not allow reading this sub-account. Connect it again and allow contacts and opportunities.`, 409, 'reconnect');
  }
  if (res.status === 429) throw new MarketingError(`${LABEL} is busy right now. Try again in a few minutes.`, 429);
  throw new MarketingError(`${LABEL} could not send the ${what}. Try again in a few minutes.`, 502);
}

/** The token endpoint, for both the first sign-in and each renewal. */
async function token(fields, what) {
  const res = await send(`${API}/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json', version: VERSION },
    body: new URLSearchParams({
      client_id: process.env.GHL_CLIENT_ID || '',
      client_secret: process.env.GHL_CLIENT_SECRET || '',
      user_type: 'Location',
      ...fields,
    }),
  });
  if (res.ok) return res.json();
  note(what, res);
  return { failed: res.status };
}

const mmddyyyy = (day) => `${day.slice(5, 7)}-${day.slice(8, 10)}-${day.slice(0, 4)}`;

/** Where the lead came from: the contact's own source, else first-touch, else last-touch attribution. */
function leadSource(c) {
  if (c?.source) return c.source;
  for (const a of [c?.attributionSource, c?.lastAttributionSource]) {
    const s = a?.utmSource || a?.sessionSource || a?.medium || a?.utmMedium;
    if (s) return s;
  }
  return 'Unknown';
}

/** Every contact added in the range, page by page. */
async function contactsAdded(token, locationId, { start, end }) {
  const out = [];
  let searchAfter = [];
  for (;;) {
    const body = {
      locationId,
      pageLimit: CONTACT_PAGE,
      filters: [{ field: 'dateAdded', operator: 'range', value: { gte: `${start}T00:00:00Z`, lte: `${end}T23:59:59Z` } }],
      sort: [{ field: 'dateAdded', direction: 'asc' }],
      ...(searchAfter.length ? { searchAfter } : {}),
    };
    const data = await api(token, '/contacts/search', { method: 'POST', body, what: 'contacts' });
    const page = data?.contacts || [];
    out.push(...page);
    if (out.length > MAX_ROWS) throw tooMany();
    const next = page.at(-1)?.searchAfter;
    if (page.length < CONTACT_PAGE || !Array.isArray(next) || !next.length) break;
    if (Number.isFinite(data?.total) && out.length >= data.total) break;
    if (JSON.stringify(next) === JSON.stringify(searchAfter)) break; // same cursor twice: stop rather than loop
    searchAfter = next;
  }
  return out;
}

/** The day an opportunity was marked won. */
const wonDay = (o) => toDay(o.lastStatusChangeAt || o.lastStageChangeAt || o.updatedAt);

/** Every won opportunity whose win falls in the range, page by page. */
async function dealsWon(token, locationId, range) {
  const out = [];
  let seen = 0;
  let cursor = null;
  for (;;) {
    const query = {
      locationId,
      status: 'won',
      limit: DEAL_PAGE,
      order: 'added_desc',
      endDate: mmddyyyy(range.end), // nothing created after the range can have been won inside it
      ...(cursor ? { startAfter: cursor.startAfter, startAfterId: cursor.startAfterId } : {}),
    };
    const data = await api(token, '/opportunities/search', { query, what: 'opportunities' });
    const page = data?.opportunities || [];
    seen += page.length;
    if (seen > MAX_ROWS) throw tooMany();
    for (const o of page) {
      if (String(o.status || 'won').toLowerCase() === 'won' && inRange(wonDay(o), range)) out.push(o);
    }
    const meta = data?.meta || {};
    if (page.length < DEAL_PAGE || !meta.startAfterId || meta.nextPage === '' || meta.nextPage === null) break;
    if (cursor && cursor.startAfterId === meta.startAfterId && String(cursor.startAfter) === String(meta.startAfter)) break;
    cursor = { startAfter: meta.startAfter, startAfterId: meta.startAfterId };
  }
  return out;
}

const fromContact = (c) => ({
  id: c.id,
  created: c.dateAdded,
  lead_source: leadSource(c),
  company: c.companyName,
  email: c.email,
  won: false,
  won_date: null,
  amount: 0,
});

export default {
  id: 'gohighlevel',
  label: LABEL,
  kind: 'crm',
  env: ['GHL_CLIENT_ID', 'GHL_CLIENT_SECRET'],
  built: true,

  authorizeUrl({ state, redirectUri }) {
    const q = new URLSearchParams({
      response_type: 'code',
      client_id: process.env.GHL_CLIENT_ID || '',
      redirect_uri: redirectUri,
      scope: SCOPES.join(' '),
      state,
    });
    return `${AUTHORIZE}?${q}`;
  },

  async exchangeCode({ query, redirectUri }) {
    if (!query?.code) throw new MarketingError(`${LABEL} did not finish connecting.`, 400);
    const t = await token({ grant_type: 'authorization_code', code: query.code, redirect_uri: redirectUri }, 'sign-in');
    if (t.failed || !t.access_token) throw new MarketingError(`${LABEL} did not finish connecting. Try again.`, 400);
    if (!t.locationId) {
      throw new MarketingError(`${LABEL} connected an agency instead of one sub-account. Connect again and pick the client's sub-account.`, 400);
    }
    return { access_token: t.access_token, refresh_token: t.refresh_token || null, expires_in: t.expires_in, account_id: t.locationId };
  },

  async refresh({ refresh_token }) {
    if (!refresh_token) throw reconnect();
    const t = await token({ grant_type: 'refresh_token', refresh_token }, 'renewal');
    if (t.failed) {
      if ([400, 401, 403].includes(t.failed)) throw reconnect();
      throw new MarketingError(`${LABEL} could not renew the sign-in. Try again in a few minutes.`, 502);
    }
    if (!t.access_token) throw reconnect();
    // HighLevel retires the old refresh key as soon as it is used, so the new one must be kept.
    return { access_token: t.access_token, refresh_token: t.refresh_token || null, expires_in: t.expires_in };
  },

  async pull({ access_token, account_id }, range) {
    const locationId = account_id;
    if (!access_token || !locationId) throw reconnect();

    const rows = new Map();
    for (const c of await contactsAdded(access_token, locationId, range)) {
      if (c?.id && inRange(toDay(c.dateAdded), range)) rows.set(c.id, fromContact(c));
    }

    const deals = await dealsWon(access_token, locationId, range);

    // Won deals whose contact was added before the range: read each contact so it shows with its own date and source.
    const missing = [...new Set(deals.map((o) => o.contactId || o.contact?.id).filter((id) => id && !rows.has(id)))];
    for (let i = 0; i < missing.length; i += 5) {
      const batch = missing.slice(i, i + 5);
      const found = await Promise.all(batch.map((id) => api(access_token, `/contacts/${encodeURIComponent(id)}`, { what: 'contact', allow404: true })));
      found.forEach((data, n) => { if (data?.contact) rows.set(batch[n], fromContact({ ...data.contact, id: batch[n] })); });
    }

    for (const o of deals) {
      const contactId = o.contactId || o.contact?.id;
      const key = contactId || `opportunity:${o.id}`;
      let row = rows.get(key);
      if (!row) {
        // No contact, or the contact is gone: the deal stands on its own.
        row = {
          id: key,
          created: o.createdAt || o.lastStatusChangeAt,
          lead_source: o.source || leadSource(o.contact),
          company: o.contact?.companyName,
          email: o.contact?.email,
          won: false,
          won_date: null,
          amount: 0,
        };
        rows.set(key, row);
      }
      const day = wonDay(o);
      row.won = true;
      row.won_date = !row.won_date || day > row.won_date ? day : row.won_date;
      row.amount += Number(o.monetaryValue) || 0;
      if (rows.size > MAX_ROWS) throw tooMany();
    }

    return { leads: [...rows.values()].map((r) => leadRow({ source: 'gohighlevel', ...r })).filter(Boolean) };
  },
};
