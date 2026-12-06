// GoHighLevel source: sign-in, renewal, paging, won deals and read-only calls. HighLevel itself is a stand-in.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.GHL_CLIENT_ID = 'ghl-id';
process.env.GHL_CLIENT_SECRET = 'ghl-shh';
const { default: ghl } = await import('../marketing/providers/gohighlevel.js');

const API = 'https://services.leadconnectorhq.com';
const REDIRECT = 'https://easyflowcfoapp.netlify.app/backend/integrations/marketing/gohighlevel/callback';
const range = { start: '2026-10-01', end: '2026-11-30' };

const realFetch = globalThis.fetch;
const realWarn = console.warn;
let calls;
let routes;
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

before(() => {
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body instanceof URLSearchParams ? Object.fromEntries(init.body) : (init.body ? JSON.parse(init.body) : null);
    const headers = Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    const call = { method, url, path: url.pathname, body, headers };
    calls.push(call);
    for (const [match, handler] of routes) if (match(call)) return handler(call);
    return json({ message: 'not found' }, 404);
  };
  console.warn = () => {};
});
after(() => { globalThis.fetch = realFetch; console.warn = realWarn; });
beforeEach(() => { calls = []; routes = []; });
const on = (method, path, handler) => routes.push([(c) => c.method === method && c.path === path, handler]);

/** Only reads: GET, or POST to the token endpoint and the documented contacts search. */
function onlyReads() {
  for (const c of calls) {
    const ok = c.method === 'GET' || (c.method === 'POST' && ['/oauth/token', '/contacts/search'].includes(c.path));
    assert.ok(ok, `${c.method} ${c.path} is not a read`);
    assert.equal(c.url.origin, API);
    assert.equal(c.headers.version, 'v3');
  }
}

test('the Allow link asks HighLevel for one sub-account with read-only scopes', () => {
  assert.equal(ghl.built, true);
  assert.equal(ghl.kind, 'crm');
  assert.deepEqual(ghl.env, ['GHL_CLIENT_ID', 'GHL_CLIENT_SECRET']);
  const u = new URL(ghl.authorizeUrl({ state: 'st-1', redirectUri: REDIRECT }));
  assert.equal(u.origin + u.pathname, 'https://marketplace.gohighlevel.com/oauth/chooselocation');
  assert.equal(u.searchParams.get('response_type'), 'code');
  assert.equal(u.searchParams.get('client_id'), 'ghl-id');
  assert.equal(u.searchParams.get('redirect_uri'), REDIRECT);
  assert.equal(u.searchParams.get('state'), 'st-1');
  const scopes = u.searchParams.get('scope').split(' ');
  assert.deepEqual(scopes.sort(), ['contacts.readonly', 'opportunities.readonly']);
  assert.ok(scopes.every((s) => s.endsWith('.readonly')));
  assert.equal(u.searchParams.get('client_secret'), null);
});

test('the code is swapped for keys; account_id is the sub-account (locationId)', async () => {
  on('POST', '/oauth/token', () => json({ access_token: 'a1', refresh_token: 'r1', expires_in: 86399, userType: 'Location', locationId: 'loc-9', companyId: 'co-1' }));
  const t = await ghl.exchangeCode({ query: { code: 'c-1', state: 's' }, redirectUri: REDIRECT });
  assert.deepEqual(t, { access_token: 'a1', refresh_token: 'r1', expires_in: 86399, account_id: 'loc-9' });
  const [c] = calls;
  assert.equal(c.headers['content-type'], 'application/x-www-form-urlencoded');
  assert.deepEqual(c.body, { client_id: 'ghl-id', client_secret: 'ghl-shh', user_type: 'Location', grant_type: 'authorization_code', code: 'c-1', redirect_uri: REDIRECT });
  onlyReads();

  // An agency-level install has no sub-account: refuse with plain words.
  routes = [];
  on('POST', '/oauth/token', () => json({ access_token: 'a1', refresh_token: 'r1', userType: 'Company', companyId: 'co-1' }));
  await assert.rejects(ghl.exchangeCode({ query: { code: 'c-2' }, redirectUri: REDIRECT }), (e) => e.status === 400 && /sub-account/.test(e.message));
  routes = [];
  on('POST', '/oauth/token', () => json({ error: 'invalid_grant' }, 400));
  await assert.rejects(ghl.exchangeCode({ query: { code: 'bad' }, redirectUri: REDIRECT }), (e) => e.status === 400);
});

test('renewal hands back the new refresh key HighLevel swaps in; a dead key means reconnect', async () => {
  on('POST', '/oauth/token', (c) => (c.body.refresh_token === 'r1'
    ? json({ access_token: 'a2', refresh_token: 'r2', expires_in: 86399, locationId: 'loc-9' })
    : json({ error: 'invalid_grant' }, 400)));
  const t = await ghl.refresh({ refresh_token: 'r1', account_id: 'loc-9' });
  assert.deepEqual(t, { access_token: 'a2', refresh_token: 'r2', expires_in: 86399 });
  assert.deepEqual(calls[0].body, { client_id: 'ghl-id', client_secret: 'ghl-shh', user_type: 'Location', grant_type: 'refresh_token', refresh_token: 'r1' });
  await assert.rejects(ghl.refresh({ refresh_token: 'r1-used', account_id: 'loc-9' }), (e) => e.status === 409 && e.code === 'reconnect' && e.message === 'GoHighLevel needs to be connected again.');
  onlyReads();
});

// A sub-account with 501 contacts added in the range (two pages), plus won deals.
function fakeAccount() {
  const contacts = Array.from({ length: 501 }, (_, i) => ({
    id: `c${i}`,
    dateAdded: `2026-10-${String((i % 28) + 1).padStart(2, '0')}T15:00:00.000Z`,
    source: i === 0 ? 'Facebook Ad' : (i === 1 ? '' : 'Website Form'),
    companyName: `Co ${i}`,
    email: `Person${i}@Example.com`,
    ...(i === 1 ? { attributionSource: { url: 'https://x.test', utmSource: 'google' } } : {}),
    searchAfter: [1790000000000 + i, `c${i}`],
  }));
  on('POST', '/contacts/search', (c) => {
    assert.equal(c.body.locationId, 'loc-9');
    assert.deepEqual(c.body.filters, [{ field: 'dateAdded', operator: 'range', value: { gte: '2026-10-01T00:00:00Z', lte: '2026-11-30T23:59:59Z' } }]);
    const from = c.body.searchAfter ? contacts.findIndex((x) => x.id === c.body.searchAfter[1]) + 1 : 0;
    return json({ contacts: contacts.slice(from, from + c.body.pageLimit), total: contacts.length });
  });
  const deals = [
    // Two wins for the same in-range contact: amounts add up, the later win date is kept.
    { id: 'o1', status: 'won', monetaryValue: 4000, contactId: 'c0', createdAt: '2026-10-02T00:00:00Z', lastStatusChangeAt: '2026-10-20T10:00:00Z' },
    { id: 'o2', status: 'won', monetaryValue: 1500.5, contactId: 'c0', createdAt: '2026-10-03T00:00:00Z', lastStatusChangeAt: '2026-11-02T10:00:00Z' },
    // Won in range, but the contact was added in the spring.
    { id: 'o3', status: 'won', monetaryValue: 9000, contactId: 'old-1', contact: { id: 'old-1' }, createdAt: '2026-05-01T00:00:00Z', lastStatusChangeAt: '2026-11-10T09:00:00Z' },
    // Won before the range: left out.
    { id: 'o4', status: 'won', monetaryValue: 777, contactId: 'c5', createdAt: '2026-08-01T00:00:00Z', lastStatusChangeAt: '2026-09-15T00:00:00Z' },
  ];
  const filler = Array.from({ length: 100 }, (_, i) => ({ id: `f${i}`, status: 'won', monetaryValue: 1, contactId: 'c9', createdAt: '2025-01-01T00:00:00Z', lastStatusChangeAt: '2025-02-01T00:00:00Z' }));
  const allDeals = [...filler, ...deals]; // 104 deals: two pages of 100
  on('GET', '/opportunities/search', (c) => {
    const q = c.url.searchParams;
    assert.equal(q.get('locationId'), 'loc-9');
    assert.equal(q.get('status'), 'won');
    assert.equal(q.get('endDate'), '11-30-2026');
    const limit = Number(q.get('limit'));
    const from = q.get('startAfterId') ? allDeals.findIndex((d) => d.id === q.get('startAfterId')) + 1 : 0;
    const page = allDeals.slice(from, from + limit);
    const last = page.at(-1);
    const more = from + limit < allDeals.length;
    return json({ opportunities: page, meta: { total: allDeals.length, startAfterId: last?.id, startAfter: 1790000000000 + from, nextPage: more ? 2 : '' } });
  });
  on('GET', '/contacts/old-1', () => json({ contact: { id: 'old-1', dateAdded: '2026-04-15T12:00:00Z', source: '', lastAttributionSource: { utmSource: 'linkedin' }, companyName: 'Old Co', email: 'Owner@Old.co' } }));
}

test('pull: pages through contacts and won deals, merges wins onto contacts, fetches older contacts', async () => {
  fakeAccount();
  const { leads } = await ghl.pull({ access_token: 'a1', account_id: 'loc-9' }, range);

  assert.equal(calls.filter((c) => c.path === '/contacts/search').length, 2, 'two pages of contacts');
  assert.equal(calls.filter((c) => c.path === '/opportunities/search').length, 2, 'two pages of deals');
  assert.equal(calls.find((c) => c.path === '/contacts/search' && c.body.searchAfter)?.body.searchAfter[1], 'c499');
  assert.equal(leads.length, 502, '501 contacts in range plus one older contact with a win');

  const by = Object.fromEntries(leads.map((l) => [l.id, l]));
  assert.deepEqual(by.c0, { source: 'gohighlevel', id: 'c0', created: '2026-10-01', lead_source: 'Facebook Ad', company: 'Co 0', email: 'person0@example.com', won: true, won_date: '2026-11-02', amount: 5500.5 });
  assert.equal(by.c1.lead_source, 'google', 'falls back to the UTM source');
  assert.equal(by.c2.won, false);
  assert.equal(by.c5.won, false, 'a win before the range does not count');
  assert.equal(by.c9.won, false, 'old wins on page one do not count');
  assert.deepEqual(by['old-1'], { source: 'gohighlevel', id: 'old-1', created: '2026-04-15', lead_source: 'linkedin', company: 'Old Co', email: 'owner@old.co', won: true, won_date: '2026-11-10', amount: 9000 });
  assert.equal(calls.filter((c) => c.path.startsWith('/contacts/') && c.method === 'GET').length, 1, 'only the older contact is read on its own');
  onlyReads();
  for (const c of calls) assert.equal(c.headers.authorization, 'Bearer a1');
});

test('a 401 from HighLevel means connect again', async () => {
  on('POST', '/contacts/search', () => json({ message: 'Invalid JWT' }, 401));
  await assert.rejects(
    ghl.pull({ access_token: 'expired', account_id: 'loc-9' }, range),
    (e) => e.status === 409 && e.code === 'reconnect' && e.message === 'GoHighLevel needs to be connected again.',
  );
  await assert.rejects(ghl.pull({ access_token: 'a1', account_id: '' }, range), (e) => e.code === 'reconnect');
});

test('a 429 is retried once after the wait HighLevel asks for; a second 429 is a plain error', async () => {
  let n = 0;
  on('POST', '/contacts/search', () => (n++ === 0 ? json({}, 429, { 'retry-after': '0' }) : json({ contacts: [], total: 0 })));
  on('GET', '/opportunities/search', () => json({ opportunities: [], meta: { total: 0, nextPage: '' } }));
  const { leads } = await ghl.pull({ access_token: 'a1', account_id: 'loc-9' }, range);
  assert.deepEqual(leads, []);
  assert.equal(n, 2);

  routes = [];
  on('POST', '/contacts/search', () => json({}, 429, { 'retry-after': '0' }));
  await assert.rejects(ghl.pull({ access_token: 'a1', account_id: 'loc-9' }, range), (e) => e.status === 429 && /busy/.test(e.message));
  onlyReads();
});

test('more than 50,000 records stops with a plain message', async () => {
  let page = 0;
  on('POST', '/contacts/search', () => {
    page += 1;
    const contacts = Array.from({ length: 500 }, (_, i) => ({ id: `p${page}-${i}`, dateAdded: '2026-10-05T00:00:00Z', searchAfter: [page, `p${page}-${i}`] }));
    return json({ contacts, total: 999999 });
  });
  await assert.rejects(ghl.pull({ access_token: 'a1', account_id: 'loc-9' }, range), (e) => e.status === 422 && /50,000/.test(e.message));
  assert.equal(page, 101);
});
