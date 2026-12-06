// HubSpot source: OAuth, paging, won deals onto contacts, refusals. HubSpot itself is a stand-in (no real calls).
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.HUBSPOT_CLIENT_ID = 'hs-client';
process.env.HUBSPOT_CLIENT_SECRET = 'hs-secret';
const { default: hubspot } = await import('../marketing/providers/hubspot.js');

const realFetch = globalThis.fetch;
after(() => { globalThis.fetch = realFetch; });

const REDIRECT = 'https://easyflowcfoapp.netlify.app/backend/integrations/marketing/hubspot/callback';
const TOKEN = 'https://api.hubapi.com/oauth/2026-03/token';
let calls;
let handler;
const reply = (status, body, headers = {}) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

beforeEach(() => {
  calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const method = init.method || 'GET';
    const body = init.body instanceof URLSearchParams ? Object.fromEntries(init.body) : init.body ? JSON.parse(init.body) : null;
    const call = { url: String(url), method, body, auth: init.headers?.authorization || '' };
    calls.push(call);
    return handler(call);
  };
});

/** Every call must be a read: GET, a search or batch read POST, or one of our own token calls. */
function assertReadOnly() {
  for (const c of calls) {
    const u = new URL(c.url);
    const ok = c.method === 'GET'
      || (c.method === 'POST' && /^\/crm\/v3\/objects\/\w+\/search$/.test(u.pathname))
      || (c.method === 'POST' && /^\/crm\/v(3\/objects|4\/associations\/deals)\/\w+\/batch\/read$/.test(u.pathname))
      || (c.method === 'POST' && /^\/oauth\/2026-03\/token(\/introspect|\/revoke)?$/.test(u.pathname));
    assert.ok(ok, `not a read call: ${c.method} ${u.pathname}`);
  }
}

const contact = (id, createdate, src, company, email) => ({ id, properties: { createdate, hs_analytics_source: src, company, email } });
const deal = (id, closedate, amount, createdate = '2026-09-01T10:00:00Z') => ({ id, properties: { closedate, amount, createdate, hs_is_closed_won: 'true' } });

/** A tiny HubSpot: contacts and deals answered by search, links and batch reads. */
function crm({ contacts = [], deals = [], links = {}, companyLinks = {}, oldContacts = [], companies = [], pageSize = 2 }) {
  const all = { contacts, deals };
  return (c) => {
    const path = new URL(c.url).pathname;
    const search = path.match(/^\/crm\/v3\/objects\/(contacts|deals)\/search$/);
    if (search) {
      const list = all[search[1]];
      const start = Number(c.body.after || 0);
      const results = list.slice(start, start + pageSize);
      const next = start + pageSize < list.length ? { next: { after: String(start + pageSize) } } : undefined;
      return reply(200, { total: list.length, results, ...(next ? { paging: next } : {}) });
    }
    const assoc = path.match(/^\/crm\/v4\/associations\/deals\/(contacts|companies)\/batch\/read$/);
    if (assoc) {
      const map = assoc[1] === 'contacts' ? links : companyLinks;
      return reply(200, { results: c.body.inputs.filter((i) => map[i.id]).map((i) => ({ from: { id: i.id }, to: map[i.id].map((t) => ({ toObjectId: Number(t), associationTypes: [] })) })) });
    }
    if (path === '/crm/v3/objects/contacts/batch/read') return reply(200, { results: oldContacts.filter((o) => c.body.inputs.some((i) => i.id === o.id)) });
    if (path === '/crm/v3/objects/companies/batch/read') return reply(200, { results: companies.filter((o) => c.body.inputs.some((i) => i.id === o.id)) });
    return reply(404, {});
  };
}

const range = { start: '2026-10-01', end: '2026-11-30' };

test('authorize link asks HubSpot for read scopes only', () => {
  const url = new URL(hubspot.authorizeUrl({ state: 'st-1', redirectUri: REDIRECT }));
  assert.equal(url.origin + url.pathname, 'https://app.hubspot.com/oauth/authorize');
  assert.equal(url.searchParams.get('client_id'), 'hs-client');
  assert.equal(url.searchParams.get('redirect_uri'), REDIRECT);
  assert.equal(url.searchParams.get('state'), 'st-1');
  const scopes = url.searchParams.get('scope').split(' ');
  assert.deepEqual(scopes.sort(), ['crm.objects.companies.read', 'crm.objects.contacts.read', 'crm.objects.deals.read', 'oauth']);
  assert.ok(scopes.every((s) => s === 'oauth' || s.endsWith('.read')));
  assert.equal(hubspot.built, true);
  assert.equal(hubspot.kind, 'crm');
});

test('code exchange gives keys and the hub id as the account', async () => {
  handler = (c) => reply(200, { token_type: 'bearer', access_token: 'a1', refresh_token: 'r1', expires_in: 1800, hub_id: 4455 });
  const t = await hubspot.exchangeCode({ query: { code: 'the-code' }, redirectUri: REDIRECT });
  assert.deepEqual(t, { access_token: 'a1', refresh_token: 'r1', expires_in: 1800, account_id: '4455' });
  assert.equal(calls[0].url, TOKEN);
  assert.deepEqual(calls[0].body, { grant_type: 'authorization_code', code: 'the-code', redirect_uri: REDIRECT, client_id: 'hs-client', client_secret: 'hs-secret' });
  assertReadOnly();
});

test('code exchange asks introspect for the hub id when the token answer leaves it out', async () => {
  handler = (c) => (c.url.endsWith('/introspect') ? reply(200, { active: true, hub_id: 9988 }) : reply(200, { access_token: 'a1', refresh_token: 'r1', expires_in: 1800 }));
  const t = await hubspot.exchangeCode({ query: { code: 'x' }, redirectUri: REDIRECT });
  assert.equal(t.account_id, '9988');
  assert.equal(calls[1].body.token_type_hint, 'access_token');
  assertReadOnly();
});

test('refresh renews the key; a refused refresh means connect again', async () => {
  handler = () => reply(200, { access_token: 'a2', refresh_token: 'r2', expires_in: 1800 });
  assert.deepEqual(await hubspot.refresh({ refresh_token: 'r1' }), { access_token: 'a2', refresh_token: 'r2', expires_in: 1800 });
  assert.deepEqual(calls[0].body, { grant_type: 'refresh_token', refresh_token: 'r1', client_id: 'hs-client', client_secret: 'hs-secret' });
  handler = () => reply(400, { error: 'invalid_grant', status: 'BAD_REFRESH_TOKEN' });
  await assert.rejects(hubspot.refresh({ refresh_token: 'dead' }), (e) => e.code === 'reconnect' && e.status === 409 && e.message === 'HubSpot needs to be connected again.');
});

test('pull pages through 2+ pages and merges a won deal onto its contact', async () => {
  handler = crm({
    contacts: [
      contact('1', '2026-10-03T12:00:00Z', 'PAID_SEARCH', 'Acme Inc', 'A@Acme.com'),
      contact('2', '2026-10-05T12:00:00Z', 'ORGANIC_SEARCH', 'Nope', 'n@nope.com'),
      contact('3', '2026-11-01T12:00:00Z', 'REFERRALS', 'Beta', 'b@beta.com'),
      contact('4', '2026-11-02T12:00:00Z', null, '', ''),
      contact('5', '2026-11-09T12:00:00Z', 'PAID_SOCIAL', 'Echo', 'e@echo.com'),
    ],
    deals: [deal('90', '2026-10-20T00:00:00Z', '5000'), deal('91', '2026-11-25T00:00:00Z', '1500.50'), deal('92', '2026-11-10T00:00:00Z', '3000')],
    links: { 90: ['1'], 91: ['7', '1'], 92: ['3'] },
  });
  const { leads } = await hubspot.pull({ access_token: 'tok', account_id: '4455' }, range);
  const searches = calls.filter((c) => c.url.endsWith('/contacts/search'));
  assert.equal(searches.length, 3, 'five contacts at two a page is three pages');
  assert.equal(searches[0].body.limit, 200);
  assert.deepEqual(searches[0].body.filterGroups[0].filters[0], { propertyName: 'createdate', operator: 'BETWEEN', value: String(Date.parse('2026-10-01T00:00:00Z')), highValue: String(Date.parse('2026-11-30T23:59:59.999Z')) });
  assert.equal(searches[1].body.after, '2');
  const dealSearch = calls.find((c) => c.url.endsWith('/deals/search'));
  assert.deepEqual(dealSearch.body.filterGroups[0].filters[0], { propertyName: 'hs_is_closed_won', operator: 'EQ', value: 'true' });
  assert.ok(calls.every((c) => c.url.startsWith(TOKEN) || c.auth === 'Bearer tok'));

  assert.equal(leads.length, 5, 'one row per contact');
  const by = Object.fromEntries(leads.map((l) => [l.id, l]));
  // Deal 91 links to contacts 7 and 1: the first (lowest id) is 1, so both deals add up on contact 1.
  assert.deepEqual(by[1], { source: 'hubspot', id: '1', created: '2026-10-03', lead_source: 'PAID_SEARCH', company: 'Acme Inc', email: 'a@acme.com', won: true, won_date: '2026-10-20', amount: 6500.5 });
  assert.deepEqual([by[3].won, by[3].won_date, by[3].amount], [true, '2026-11-10', 3000]);
  assert.deepEqual([by[2].won, by[2].won_date, by[2].amount], [false, null, 0]);
  assert.equal(by[4].lead_source, 'Unknown');
  assertReadOnly();
});

test('a won deal whose contact came in before the range still shows, with the contact\'s own date', async () => {
  handler = crm({
    contacts: [contact('1', '2026-10-03T12:00:00Z', 'DIRECT_TRAFFIC', 'New Co', 'n@new.com')],
    deals: [deal('80', '2026-11-15T00:00:00Z', '2200'), deal('81', '2026-11-20T00:00:00Z', '800', '2026-11-01T00:00:00Z')],
    links: { 80: ['55'] },
    oldContacts: [contact('55', '2025-06-10T08:00:00Z', 'OFFLINE', 'Old Co', 'o@old.com')],
    companyLinks: { 81: ['300'] },
    companies: [{ id: '300', properties: { name: 'Loose Deal LLC' } }],
  });
  const { leads } = await hubspot.pull({ access_token: 'tok' }, range);
  const by = Object.fromEntries(leads.map((l) => [l.id, l]));
  assert.deepEqual(by[55], { source: 'hubspot', id: '55', created: '2025-06-10', lead_source: 'OFFLINE', company: 'Old Co', email: 'o@old.com', won: true, won_date: '2026-11-15', amount: 2200 });
  // A deal with no contact: its own row, source Unknown, created = the deal's create date.
  assert.deepEqual(by['deal-81'], { source: 'hubspot', id: 'deal-81', created: '2026-11-01', lead_source: 'Unknown', company: 'Loose Deal LLC', email: '', won: true, won_date: '2026-11-20', amount: 800 });
  assert.equal(by[1].won, false);
  assert.equal(leads.length, 3);
  assertReadOnly();
});

test('a 401 from HubSpot means connect again', async () => {
  handler = () => reply(401, { status: 'error', message: 'expired' });
  await assert.rejects(hubspot.pull({ access_token: 'old' }, range), (e) => e.status === 409 && e.code === 'reconnect' && e.message === 'HubSpot needs to be connected again.');
});

test('a 429 waits for Retry-After and tries once more; a second 429 is a plain error', async () => {
  let n = 0;
  const inner = crm({ contacts: [contact('1', '2026-10-03T12:00:00Z', 'PAID_SEARCH', 'A', 'a@a.com')] });
  handler = (c) => (n++ === 0 ? reply(429, {}, { 'retry-after': '0' }) : inner(c));
  const { leads } = await hubspot.pull({ access_token: 'tok' }, range);
  assert.equal(leads.length, 1);
  assert.equal(calls.filter((c) => c.url.endsWith('/contacts/search')).length, 2);

  calls = [];
  handler = () => reply(429, {}, { 'retry-after': '0' });
  await assert.rejects(hubspot.pull({ access_token: 'tok' }, range), (e) => e.status === 429 && /busy/.test(e.message));
  assert.equal(calls.length, 2, 'only one retry');
});

test('more than 50,000 rows stops with a plain message', async () => {
  const many = Array.from({ length: 200 }, (_, i) => contact(String(i + 1), '2026-10-03T12:00:00Z', 'X', '', ''));
  let page = 0;
  handler = () => { page += 1; return reply(200, { results: many, paging: { next: { after: String(page * 200) } } }); };
  await assert.rejects(hubspot.pull({ access_token: 'tok' }, range), (e) => e.code === 'too_many' && /50,000/.test(e.message));
  // After 10,000 results in one search, the next search starts after the last id seen.
  const restart = calls[50].body;
  assert.equal(restart.after, undefined);
  assert.deepEqual(restart.filterGroups[0].filters.at(-1), { propertyName: 'hs_object_id', operator: 'GT', value: '200' });
  assertReadOnly();
});

test('disconnect revokes only our own refresh key', async () => {
  handler = () => reply(200, {});
  assert.equal(await hubspot.revoke({ access_token: 'a', refresh_token: 'r9' }), true);
  assert.equal(calls[0].url, `${TOKEN}/revoke`);
  assert.deepEqual(calls[0].body, { client_id: 'hs-client', client_secret: 'hs-secret', token_type_hint: 'refresh_token', token: 'r9' });
  assertReadOnly();
});
