// Salesforce source: sign-in, paging, merging leads with won deals. Salesforce itself is a stand-in (globalThis.fetch).
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';

Object.assign(process.env, { SALESFORCE_CLIENT_ID: 'sf-id', SALESFORCE_CLIENT_SECRET: 'sf-shh' });
const { default: sf } = await import('../marketing/providers/salesforce.js');

const INSTANCE = 'https://acme.my.salesforce.com';
const REDIRECT = 'https://portal.test/backend/integrations/marketing/salesforce/callback';
const realFetch = globalThis.fetch;
let calls;
let answer;
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

beforeEach(() => {
  calls = [];
  answer = () => json(404, [{ errorCode: 'NOT_FOUND' }]);
  globalThis.fetch = async (url, init = {}) => {
    const call = { url: String(url), method: init.method || 'GET', headers: init.headers || {}, body: init.body ? String(init.body) : '' };
    calls.push(call);
    return answer(call);
  };
});
after(() => { globalThis.fetch = realFetch; });

const form = (body) => Object.fromEntries(new URLSearchParams(body));
const soqlOf = (url) => new URL(url).searchParams.get('q') || '';
const conn = { access_token: 'sf-a', refresh_token: 'sf-r', account_id: INSTANCE };
const range = { start: '2026-10-01', end: '2026-11-30' };

/** A small Salesforce org: answers the two queries, the lead query in two pages. */
function org({ leads1, leads2, opps }) {
  return (c) => {
    if (c.url.startsWith(`${INSTANCE}/services/data/v67.0/query/01gLEADS-2000`)) return json(200, { done: true, totalSize: 3, records: leads2 });
    const q = soqlOf(c.url);
    if (/FROM Lead/.test(q)) return json(200, { done: false, totalSize: 3, nextRecordsUrl: '/services/data/v67.0/query/01gLEADS-2000', records: leads1 });
    if (/FROM Opportunity/.test(q)) return json(200, { done: true, totalSize: opps.length, records: opps });
    return json(400, [{ errorCode: 'MALFORMED_QUERY' }]);
  };
}

test('authorize link: Salesforce login, our app, the caller\'s return address, api + refresh_token scopes', () => {
  const u = new URL(sf.authorizeUrl({ state: 'st-1', redirectUri: REDIRECT }));
  assert.equal(u.origin + u.pathname, 'https://login.salesforce.com/services/oauth2/authorize');
  assert.equal(u.searchParams.get('response_type'), 'code');
  assert.equal(u.searchParams.get('client_id'), 'sf-id');
  assert.equal(u.searchParams.get('redirect_uri'), REDIRECT);
  assert.equal(u.searchParams.get('scope'), 'api refresh_token');
  assert.equal(u.searchParams.get('state'), 'st-1');
  assert.deepEqual([sf.id, sf.kind, sf.built], ['salesforce', 'crm', true]);
});

test('code exchange: account_id is the org\'s instance_url, renews hourly', async () => {
  answer = () => json(200, { access_token: 'sf-a', refresh_token: 'sf-r', instance_url: `${INSTANCE}/`, id: 'https://login.salesforce.com/id/00D/005', token_type: 'Bearer', issued_at: '1' });
  const t = await sf.exchangeCode({ query: { code: 'c-1', state: 'st' }, redirectUri: REDIRECT });
  assert.deepEqual(t, { access_token: 'sf-a', refresh_token: 'sf-r', expires_in: 3600, account_id: INSTANCE });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://login.salesforce.com/services/oauth2/token');
  assert.equal(calls[0].method, 'POST');
  assert.deepEqual(form(calls[0].body), { grant_type: 'authorization_code', code: 'c-1', client_id: 'sf-id', client_secret: 'sf-shh', redirect_uri: REDIRECT });

  answer = () => json(400, { error: 'invalid_grant', error_description: 'expired authorization code' });
  await assert.rejects(sf.exchangeCode({ query: { code: 'old' }, redirectUri: REDIRECT }), /did not finish connecting/);
});

test('refresh: new access key, no new refresh key, one hour; a dead key means connect again', async () => {
  answer = () => json(200, { access_token: 'sf-a2', instance_url: INSTANCE, token_type: 'Bearer' });
  assert.deepEqual(await sf.refresh({ refresh_token: 'sf-r', account_id: INSTANCE }), { access_token: 'sf-a2', refresh_token: null, expires_in: 3600 });
  assert.deepEqual(form(calls[0].body), { grant_type: 'refresh_token', refresh_token: 'sf-r', client_id: 'sf-id', client_secret: 'sf-shh' });

  answer = () => json(400, { error: 'invalid_grant', error_description: 'expired access/refresh token' });
  await assert.rejects(sf.refresh({ refresh_token: 'sf-r', account_id: INSTANCE }), (e) => e.status === 409 && e.code === 'reconnect' && e.message === 'Salesforce needs to be connected again.');
});

test('pull: pages with nextRecordsUrl, merges a converted lead with its won deal, keeps a won deal with no lead', async () => {
  answer = org({
    leads1: [
      { Id: '00Q1', CreatedDate: '2026-10-03T15:00:00.000+0000', LeadSource: 'Web', Company: 'Acme Inc', Email: 'Buyer@Acme.com', IsConverted: true, ConvertedOpportunityId: '006A' },
      { Id: '00Q2', CreatedDate: '2026-10-05T09:00:00.000+0000', LeadSource: 'Partner Referral', Company: 'Nope LLC', Email: 'n@nope.com', IsConverted: false, ConvertedOpportunityId: null },
    ],
    leads2: [
      // Converted, but its deal was not won in the range: stays a plain lead.
      { Id: '00Q3', CreatedDate: '2026-11-02T10:00:00.000+0000', LeadSource: null, Company: 'Gamma', Email: null, IsConverted: true, ConvertedOpportunityId: '006Z' },
    ],
    opps: [
      { Id: '006A', CreatedDate: '2026-10-04T12:00:00.000+0000', CloseDate: '2026-10-20', Amount: 5000, LeadSource: 'Other', Account: { Name: 'Acme, Inc.' }, OpportunityContactRoles: { records: [{ IsPrimary: true, Contact: { Email: 'ceo@acme.com' } }] } },
      { Id: '006B', CreatedDate: '2026-06-15T12:00:00.000+0000', CloseDate: '2026-11-10', Amount: 3000.5, LeadSource: null, Account: { Name: 'Beta Co' }, OpportunityContactRoles: null },
    ],
  });
  const { leads } = await sf.pull(conn, range);
  const byId = Object.fromEntries(leads.map((l) => [l.id, l]));
  assert.equal(leads.length, 4, 'three leads plus one deal with no lead; the merged deal is not counted twice');
  assert.deepEqual(byId['00Q1'], { source: 'salesforce', id: '00Q1', created: '2026-10-03', lead_source: 'Web', company: 'Acme Inc', email: 'buyer@acme.com', won: true, won_date: '2026-10-20', amount: 5000 });
  assert.deepEqual([byId['00Q2'].won, byId['00Q2'].amount, byId['00Q2'].lead_source], [false, 0, 'Partner Referral']);
  assert.deepEqual([byId['00Q3'].won, byId['00Q3'].lead_source], [false, 'Unknown']);
  assert.deepEqual(byId['006B'], { source: 'salesforce', id: '006B', created: '2026-06-15', lead_source: 'Unknown', company: 'Beta Co', email: '', won: true, won_date: '2026-11-10', amount: 3000.5 });
  assert.equal(byId['006A'], undefined);

  // Three reads: lead page 1, lead page 2 (from nextRecordsUrl), won deals.
  assert.equal(calls.length, 3);
  assert.equal(calls[1].url, `${INSTANCE}/services/data/v67.0/query/01gLEADS-2000`);
  const leadQ = soqlOf(calls[0].url);
  assert.match(leadQ, /CreatedDate >= 2026-10-01T00:00:00Z AND CreatedDate < 2026-12-01T00:00:00Z/);
  const oppQ = soqlOf(calls[2].url);
  assert.match(oppQ, /IsWon = true AND CloseDate >= 2026-10-01 AND CloseDate <= 2026-11-30/);
  assert.match(oppQ, /OpportunityContactRoles ORDER BY IsPrimary DESC LIMIT 1/);
  for (const c of calls) assert.equal(c.headers.authorization, 'Bearer sf-a');
});

test('a won deal with no lead uses the lead\'s source when there is one, the deal\'s otherwise', async () => {
  answer = org({
    leads1: [{ Id: '00Q9', CreatedDate: '2026-10-09T00:00:00.000+0000', LeadSource: null, Company: '', Email: '', IsConverted: true, ConvertedOpportunityId: '006C' }],
    leads2: [],
    opps: [
      { Id: '006C', CreatedDate: '2026-10-10T00:00:00.000+0000', CloseDate: '2026-10-30', Amount: null, LeadSource: 'Trade Show', Account: { Name: 'Cee Co' }, OpportunityContactRoles: { records: [{ IsPrimary: true, Contact: { Email: 'c@cee.com' } }] } },
      { Id: '006D', CreatedDate: '2026-09-01T00:00:00.000+0000', CloseDate: '2026-11-01', Amount: 800, LeadSource: 'Google Ads', Account: null },
    ],
  });
  const byId = Object.fromEntries((await sf.pull(conn, range)).leads.map((l) => [l.id, l]));
  assert.deepEqual([byId['00Q9'].lead_source, byId['00Q9'].company, byId['00Q9'].email, byId['00Q9'].amount], ['Trade Show', 'Cee Co', 'c@cee.com', 0]);
  assert.deepEqual([byId['006D'].lead_source, byId['006D'].created, byId['006D'].amount], ['Google Ads', '2026-09-01', 800]);
});

test('a 401 from Salesforce means connect again', async () => {
  answer = () => json(401, [{ message: 'Session expired or invalid', errorCode: 'INVALID_SESSION_ID' }]);
  await assert.rejects(sf.pull(conn, range), (e) => e.status === 409 && e.code === 'reconnect' && e.message === 'Salesforce needs to be connected again.');
});

test('busy: waits as told and tries once more; plain errors for limits and bad ranges', async () => {
  let n = 0;
  answer = (c) => {
    n += 1;
    if (n === 1) return json(503, [{ errorCode: 'SERVER_UNAVAILABLE' }], { 'retry-after': '0' });
    return json(200, { done: true, records: /FROM Lead/.test(soqlOf(c.url)) ? [] : [] });
  };
  assert.deepEqual(await sf.pull(conn, range), { leads: [] });
  assert.equal(calls.length, 3);

  answer = () => json(403, [{ errorCode: 'REQUEST_LIMIT_EXCEEDED' }]);
  await assert.rejects(sf.pull(conn, range), /used up its API calls/);
  await assert.rejects(sf.pull(conn, { start: '2026-12-01', end: '2026-11-01' }), /start and end date/);

  answer = () => json(200, { done: false, nextRecordsUrl: '/services/data/v67.0/query/01gBIG-2000', records: new Array(2000).fill({ Id: 'x', CreatedDate: '2026-10-01T00:00:00Z' }) });
  await assert.rejects(sf.pull(conn, range), /more than 50,000/);
});

test('every data call is a GET to the query endpoint, nothing that could change the org', async () => {
  answer = org({ leads1: [], leads2: [], opps: [] });
  await sf.pull(conn, range);
  assert.ok(calls.length > 0);
  for (const c of calls) {
    assert.equal(c.method, 'GET');
    assert.match(c.url, /^https:\/\/acme\.my\.salesforce\.com\/services\/data\/v67\.0\/query(\?q=|\/)/);
    assert.equal(c.body, '');
  }
  // Disconnect only revokes our own key.
  calls = [];
  answer = () => new Response('', { status: 200 });
  assert.equal(await sf.revoke({ access_token: 'sf-a', refresh_token: 'sf-r', account_id: INSTANCE }), true);
  assert.deepEqual([calls[0].method, calls[0].url, form(calls[0].body).token], ['POST', 'https://login.salesforce.com/services/oauth2/revoke', 'sf-r']);
});
