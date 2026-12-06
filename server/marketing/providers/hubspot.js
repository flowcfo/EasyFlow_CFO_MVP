import { MarketingError, leadRow, toDay } from '../shape.js';

/**
 * HubSpot: contacts (leads) and won deals, read only.
 *
 * APIs used (checked against developers.hubspot.com, December 2026):
 * - OAuth: install page app.hubspot.com/oauth/authorize; tokens at the dated
 *   POST /oauth/2026-03/token (the old v1 token calls stop working February 16, 2027).
 *   The token answer carries hub_id; if it is missing we ask /oauth/2026-03/token/introspect.
 *   Disconnect calls POST /oauth/2026-03/token/revoke, which only deletes our own key.
 * - CRM: POST /crm/v3/objects/{contacts|deals}/search (a read), POST /crm/v4/associations/.../batch/read
 *   and POST /crm/v3/objects/.../batch/read (reads). Nothing here creates, changes or deletes.
 *
 * Search gives back at most 10,000 results per query, so long lists are read in slices:
 * sorted by record id, and each new slice starts after the last id seen.
 */

const API = 'https://api.hubapi.com';
const AUTH = 'https://app.hubspot.com/oauth/authorize';
const TOKEN = `${API}/oauth/2026-03/token`;
const SCOPES = ['oauth', 'crm.objects.contacts.read', 'crm.objects.deals.read', 'crm.objects.companies.read'];
const LABEL = 'HubSpot';
const MAX_ROWS = 50000;
const PAGE = 200; // the most search returns per page
const SEARCH_CAP = 10000; // HubSpot stops paging one search after this many results
const BATCH = 100; // records per batch read

const reconnect = () => new MarketingError(`${LABEL} needs to be connected again.`, 409, 'reconnect');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const keys = () => ({ client_id: process.env.HUBSPOT_CLIENT_ID || '', client_secret: process.env.HUBSPOT_CLIENT_SECRET || '' });
const form = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' };
const authed = (access_token) => ({ authorization: `Bearer ${access_token}`, 'content-type': 'application/json', accept: 'application/json' });

/** Log only the status and HubSpot's request id. Never keys, names, emails or amounts. */
function note(res, what) {
  const id = res.headers?.get?.('x-hubspot-correlation-id') || res.headers?.get?.('x-request-id') || '';
  console.warn(`${LABEL} ${what} failed: status ${res.status}${id ? ` request ${id}` : ''}`);
}

/** fetch with a 20 second timeout. A 429 waits (Retry-After, at most 10 seconds) and tries once more. */
async function call(url, init) {
  for (let attempt = 0; ; attempt += 1) {
    let res;
    try {
      res = await fetch(url, { ...init, signal: AbortSignal.timeout(20000) });
    } catch {
      throw new MarketingError(`${LABEL} did not answer in time. Try again in a few minutes.`, 504);
    }
    if (res.status !== 429 || attempt > 0) return res;
    const wait = Number(res.headers?.get?.('retry-after'));
    await sleep(Math.min(Number.isFinite(wait) && wait >= 0 ? wait : 1, 10) * 1000);
  }
}

/** A read call. Turns HubSpot's refusals into plain messages. */
async function send(url, init, what) {
  const res = await call(url, init);
  if (res.ok) return res.status === 204 ? {} : res.json().catch(() => ({}));
  note(res, what);
  if (res.status === 401) throw reconnect();
  if (res.status === 403) throw new MarketingError(`${LABEL} did not allow reading the ${what}. Connect again and allow every read permission.`, 403, 'reconnect');
  if (res.status === 429) throw new MarketingError(`${LABEL} is busy right now. Try again in a few minutes.`, 429);
  throw new MarketingError(`${LABEL} could not send the ${what} right now. Try again later.`, 502);
}

/** The token endpoint. A refused grant (dead or removed key) means connecting again. */
async function token(fields) {
  const res = await call(TOKEN, { method: 'POST', headers: form, body: new URLSearchParams({ ...fields, ...keys() }) });
  const body = await res.json().catch(() => ({}));
  if (res.ok && body.access_token) return body;
  note(res, 'sign-in');
  if (res.status === 400 || res.status === 401) throw reconnect();
  throw new MarketingError(`${LABEL} did not finish signing in. Try again in a few minutes.`, 502);
}

/** Day range as HubSpot millisecond times, the whole end day included (UTC). */
const msRange = ({ start, end }) => [String(Date.parse(`${start}T00:00:00.000Z`)), String(Date.parse(`${end}T23:59:59.999Z`))];

/**
 * Every record matching the filters, read through the search endpoint page by page.
 * `counter` is shared across the whole pull so the 50,000 cap counts every row.
 */
async function searchAll(access_token, object, filters, properties, counter) {
  const out = [];
  let lastId = null;
  for (;;) {
    let after;
    let inSlice = 0;
    do {
      const sliceFilters = lastId ? [...filters, { propertyName: 'hs_object_id', operator: 'GT', value: lastId }] : filters;
      const body = {
        filterGroups: [{ filters: sliceFilters }],
        sorts: [{ propertyName: 'hs_object_id', direction: 'ASCENDING' }],
        properties,
        limit: PAGE,
        ...(after ? { after } : {}),
      };
      const page = await send(`${API}/crm/v3/objects/${object}/search`, { method: 'POST', headers: authed(access_token), body: JSON.stringify(body) }, object);
      const results = page.results || [];
      out.push(...results);
      counter.rows += results.length;
      inSlice += results.length;
      if (counter.rows > MAX_ROWS) {
        throw new MarketingError(`${LABEL} has more than 50,000 contacts and deals in this date range. Pick a shorter range.`, 422, 'too_many');
      }
      if (results.length) lastId = String(results[results.length - 1].id);
      after = page.paging?.next?.after;
    } while (after && inSlice + PAGE <= SEARCH_CAP);
    if (!after) return out;
    // This slice reached the search limit; start a fresh search after the last id seen.
  }
}

/** Read records by id, 100 at a time. */
async function batchRead(access_token, object, ids, properties) {
  const out = new Map();
  for (let i = 0; i < ids.length; i += BATCH) {
    const inputs = ids.slice(i, i + BATCH).map((id) => ({ id: String(id) }));
    const page = await send(`${API}/crm/v3/objects/${object}/batch/read`, {
      method: 'POST', headers: authed(access_token), body: JSON.stringify({ inputs, properties }),
    }, object);
    for (const r of page.results || []) out.set(String(r.id), r);
  }
  return out;
}

const byId = (a, b) => (a.length - b.length) || (a < b ? -1 : a > b ? 1 : 0);

/** For each deal, its lowest-id (first created) linked record of the other type. */
async function firstLinked(access_token, toObject, dealIds) {
  const out = new Map();
  for (let i = 0; i < dealIds.length; i += BATCH) {
    const inputs = dealIds.slice(i, i + BATCH).map((id) => ({ id: String(id) }));
    const page = await send(`${API}/crm/v4/associations/deals/${toObject}/batch/read`, {
      method: 'POST', headers: authed(access_token), body: JSON.stringify({ inputs }),
    }, `deal ${toObject} links`);
    for (const r of page.results || []) {
      const ids = (r.to || []).map((t) => String(t.toObjectId ?? '')).filter(Boolean).sort(byId);
      if (ids.length) out.set(String(r.from?.id), ids[0]);
    }
  }
  return out;
}

const CONTACT_PROPS = ['createdate', 'hs_analytics_source', 'company', 'email'];
const DEAL_PROPS = ['amount', 'closedate', 'createdate', 'hs_is_closed_won'];

export default {
  id: 'hubspot',
  label: LABEL,
  kind: 'crm',
  env: ['HUBSPOT_CLIENT_ID', 'HUBSPOT_CLIENT_SECRET'],
  built: true,
  scopes: SCOPES,

  authorizeUrl({ state, redirectUri }) {
    const q = new URLSearchParams({ client_id: process.env.HUBSPOT_CLIENT_ID || '', redirect_uri: redirectUri, scope: SCOPES.join(' '), state });
    return `${AUTH}?${q}`;
  },

  async exchangeCode({ query, redirectUri }) {
    if (!query?.code) throw new MarketingError(`${LABEL} did not finish connecting.`, 400);
    const t = await token({ grant_type: 'authorization_code', code: String(query.code), redirect_uri: redirectUri });
    let hub = t.hub_id;
    if (!hub) {
      // Some answers leave hub_id out; the introspect call (a read of our own key) has it.
      const info = await send(`${TOKEN}/introspect`, {
        method: 'POST', headers: form, body: new URLSearchParams({ ...keys(), token_type_hint: 'access_token', token: t.access_token }),
      }, 'account details');
      hub = info.hub_id ?? info.signed_access_token?.hubId;
    }
    if (!hub) throw new MarketingError(`${LABEL} did not say which account was connected. Try connecting again.`, 502);
    return { access_token: t.access_token, refresh_token: t.refresh_token || null, expires_in: t.expires_in, account_id: String(hub) };
  },

  async refresh({ refresh_token }) {
    if (!refresh_token) throw reconnect();
    const t = await token({ grant_type: 'refresh_token', refresh_token });
    return { access_token: t.access_token, refresh_token: t.refresh_token || null, expires_in: t.expires_in };
  },

  async pull({ access_token }, range) {
    const [lo, hi] = msRange(range);
    const counter = { rows: 0 };
    const between = (propertyName) => ({ propertyName, operator: 'BETWEEN', value: lo, highValue: hi });

    const contacts = await searchAll(access_token, 'contacts', [between('createdate')], CONTACT_PROPS, counter);
    const deals = await searchAll(access_token, 'deals', [{ propertyName: 'hs_is_closed_won', operator: 'EQ', value: 'true' }, between('closedate')], DEAL_PROPS, counter);

    const people = new Map(contacts.map((c) => [String(c.id), c]));
    const dealContact = deals.length ? await firstLinked(access_token, 'contacts', deals.map((d) => String(d.id))) : new Map();

    // Won deals whose contact was created before the range: read those contacts too.
    const older = [...new Set([...dealContact.values()].filter((id) => !people.has(id)))];
    if (older.length) for (const [id, c] of await batchRead(access_token, 'contacts', older, CONTACT_PROPS)) people.set(id, c);

    // Deals with no contact: use the deal's company for a name, when it has one.
    const loose = deals.filter((d) => !people.has(dealContact.get(String(d.id)) || ''));
    const dealCompany = loose.length ? await firstLinked(access_token, 'companies', loose.map((d) => String(d.id))) : new Map();
    const companies = dealCompany.size ? await batchRead(access_token, 'companies', [...new Set(dealCompany.values())], ['name']) : new Map();

    // One row per contact; its won deals in the range add up onto it.
    const wins = new Map();
    const rows = [];
    for (const d of deals) {
      const p = d.properties || {};
      const cid = dealContact.get(String(d.id));
      if (cid && people.has(cid)) {
        const w = wins.get(cid) || { amount: 0, won_date: null };
        w.amount += Number(p.amount) || 0;
        const day = toDay(p.closedate);
        if (day && (!w.won_date || day < w.won_date)) w.won_date = day; // the first win in the range
        wins.set(cid, w);
      } else {
        const co = companies.get(dealCompany.get(String(d.id)) || '');
        rows.push(leadRow({
          source: 'hubspot', id: `deal-${d.id}`, created: p.createdate || p.closedate, lead_source: 'Unknown',
          company: co?.properties?.name || '', email: '', won: true, won_date: p.closedate, amount: Number(p.amount) || 0,
        }));
      }
    }
    for (const [id, c] of people) {
      const p = c.properties || {};
      const w = wins.get(id);
      rows.push(leadRow({
        source: 'hubspot', id, created: p.createdate, lead_source: p.hs_analytics_source || 'Unknown',
        company: p.company || '', email: p.email || '', won: Boolean(w), won_date: w?.won_date || null, amount: w ? w.amount : 0,
      }));
    }
    return { leads: rows.filter(Boolean) };
  },

  async revoke({ refresh_token }) {
    if (!refresh_token) return true;
    await send(`${TOKEN}/revoke`, {
      method: 'POST', headers: form, body: new URLSearchParams({ ...keys(), token_type_hint: 'refresh_token', token: refresh_token }),
    }, 'disconnect');
    return true;
  },
};
