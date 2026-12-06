// Google Ads source: sign-in, renew, read spend. Google is a stand-in here; the real service is never called.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

Object.assign(process.env, {
  GOOGLE_ADS_CLIENT_ID: 'g-id', GOOGLE_ADS_CLIENT_SECRET: 'g-shh', GOOGLE_ADS_DEVELOPER_TOKEN: 'g-dev',
});
const { default: google, ADS_API_VERSION } = await import('../marketing/providers/google_ads.js');

const ADS = `https://googleads.googleapis.com/${ADS_API_VERSION}`;
const REDIRECT = 'https://portal.test/backend/integrations/marketing/google_ads/callback';
const realFetch = globalThis.fetch;
const realWarn = console.warn;
let calls;
let routes;

const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const denied = (code = 'USER_PERMISSION_DENIED') => json(403, { error: { code: 403, status: 'PERMISSION_DENIED', details: [{ '@type': 'type.googleapis.com/google.ads.googleads.v26.errors.GoogleAdsFailure', errors: [{ errorCode: { authorizationError: code } }], requestId: 'req-1' }] } });

beforeEach(() => {
  calls = [];
  routes = [];
  console.warn = () => {};
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    const body = typeof init.body === 'string' ? init.body : '';
    const headers = Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    const c = { url: u, method: init.method || 'GET', headers, body, json: (() => { try { return JSON.parse(body); } catch { return null; } })(), form: new URLSearchParams(body), signal: init.signal };
    calls.push(c);
    const route = routes.find((r) => r.match(c));
    if (!route) throw new Error(`no stand-in for ${c.method} ${u}`);
    return route.reply(c);
  };
});
afterEach(() => { globalThis.fetch = realFetch; console.warn = realWarn; delete process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID; });

const on = (match, reply) => routes.push({ match, reply });
const searchOf = (id) => (c) => c.url === `${ADS}/customers/${id}/googleAds:search`;
const adsCalls = () => calls.filter((c) => c.url.startsWith('https://googleads.googleapis.com/'));

test('the source is built and shaped like every other ads source', () => {
  assert.equal(google.id, 'google_ads');
  assert.equal(google.kind, 'ads');
  assert.equal(google.built, true);
  assert.match(ADS_API_VERSION, /^v\d+$/);
  for (const k of ['GOOGLE_ADS_CLIENT_ID', 'GOOGLE_ADS_CLIENT_SECRET']) assert.ok(google.env.includes(k));
});

test('the Allow link asks for the Ads scope, a refresh key and the consent screen', () => {
  const u = new URL(google.authorizeUrl({ state: 'st-1', redirectUri: REDIRECT }));
  assert.equal(u.origin + u.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  const q = u.searchParams;
  assert.equal(q.get('scope'), 'https://www.googleapis.com/auth/adwords');
  assert.equal(q.get('access_type'), 'offline');
  assert.equal(q.get('prompt'), 'consent');
  assert.equal(q.get('response_type'), 'code');
  assert.equal(q.get('client_id'), 'g-id');
  assert.equal(q.get('redirect_uri'), REDIRECT);
  assert.equal(q.get('state'), 'st-1');
});

test('after Allow: keys, and the readable ad accounts with managers and test accounts left out', async () => {
  on((c) => c.url === 'https://oauth2.googleapis.com/token', () => json(200, { access_token: 'acc-1', refresh_token: 'ref-1', expires_in: 3599, token_type: 'Bearer' }));
  on((c) => c.url === `${ADS}/customers:listAccessibleCustomers`, () => json(200, { resourceNames: ['customers/1112223333', 'customers/9998887777', 'customers/5550001111', 'customers/4440001111', 'customers/7770001111'] }));
  on(searchOf('1112223333'), () => json(200, { results: [{ customer: { resourceName: 'customers/1112223333', id: '1112223333', manager: false, testAccount: false } }] }));
  on(searchOf('9998887777'), () => json(200, { results: [{ customer: { id: '9998887777', manager: true, testAccount: false } }] }));
  on(searchOf('5550001111'), () => json(200, { results: [{ customer: { id: '5550001111', manager: false } }] }));
  on(searchOf('4440001111'), () => json(200, { results: [{ customer: { id: '4440001111', manager: false, testAccount: true } }] }));
  on(searchOf('7770001111'), () => denied('CUSTOMER_NOT_ENABLED'));

  const t = await google.exchangeCode({ query: { code: 'the-code', state: 's' }, redirectUri: REDIRECT });
  assert.deepEqual(t, { access_token: 'acc-1', refresh_token: 'ref-1', expires_in: 3599, account_id: '1112223333,5550001111' });

  const tok = calls[0];
  assert.equal(tok.method, 'POST');
  assert.equal(tok.form.get('grant_type'), 'authorization_code');
  assert.equal(tok.form.get('code'), 'the-code');
  assert.equal(tok.form.get('redirect_uri'), REDIRECT);
  assert.equal(tok.form.get('client_secret'), 'g-shh');
  const list = calls[1];
  assert.equal(list.method, 'GET');
  assert.equal(list.headers.authorization, 'Bearer acc-1');
  assert.equal(list.headers['login-customer-id'], undefined, 'no manager header unless the setting is saved');
  assert.match(calls[2].json.query, /customer\.manager/);
  assert.ok(calls.every((c) => c.signal), 'every call has a timeout');
});

test('after Allow with only a manager account: a plain error', async () => {
  on((c) => c.url === 'https://oauth2.googleapis.com/token', () => json(200, { access_token: 'acc-1', refresh_token: 'ref-1', expires_in: 3599 }));
  on((c) => c.url === `${ADS}/customers:listAccessibleCustomers`, () => json(200, { resourceNames: ['customers/9998887777'] }));
  on(searchOf('9998887777'), () => json(200, { results: [{ customer: { manager: true } }] }));
  await assert.rejects(google.exchangeCode({ query: { code: 'x' }, redirectUri: REDIRECT }), (e) => e.code === 'no_accounts' && /Manager accounts are skipped/.test(e.message));
});

test('renew: a new access key, the refresh key kept; a dead refresh key means connect again', async () => {
  on((c) => c.form.get('refresh_token') === 'ref-1', () => json(200, { access_token: 'acc-2', expires_in: 3599 }));
  on((c) => c.form.get('refresh_token') === 'dead', () => json(400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }));
  assert.deepEqual(await google.refresh({ refresh_token: 'ref-1', account_id: '1112223333' }), { access_token: 'acc-2', refresh_token: null, expires_in: 3599 });
  assert.equal(calls[0].url, 'https://oauth2.googleapis.com/token');
  assert.equal(calls[0].form.get('grant_type'), 'refresh_token');
  await assert.rejects(google.refresh({ refresh_token: 'dead' }), (e) => e.status === 409 && e.code === 'reconnect' && e.message === 'Google Ads needs to be connected again.');
});

test('pull: two accounts, pages followed, micros turned into dollars, the manager header sent when saved', async () => {
  process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID = '123-456-7890';
  on(searchOf('1112223333'), (c) => (c.json.pageToken === 'p2'
    ? json(200, { results: [{ campaign: { name: 'Brand' }, segments: { month: '2026-11-01' }, metrics: { costMicros: '250000000', impressions: '4000', clicks: '90' } }] })
    : json(200, { results: [{ campaign: { name: 'Search' }, segments: { month: '2026-10-01' }, metrics: { costMicros: '1234567890', impressions: '9000', clicks: '200' } }], nextPageToken: 'p2' })));
  on(searchOf('5550001111'), () => json(200, { results: [{ campaign: { name: 'Display' }, segments: { month: '2026-11-01' }, metrics: { costMicros: '1500000', impressions: '10', clicks: '1' } }] }));

  const out = await google.pull({ access_token: 'acc-1', account_id: '1112223333,5550001111' }, { start: '2026-09-01', end: '2026-11-30' });
  assert.deepEqual(out.spend, [
    { source: 'google_ads', account: '1112223333', campaign: 'Search', month: '2026-10', spend: 1234.57, impressions: 9000, clicks: 200 },
    { source: 'google_ads', account: '1112223333', campaign: 'Brand', month: '2026-11', spend: 250, impressions: 4000, clicks: 90 },
    { source: 'google_ads', account: '5550001111', campaign: 'Display', month: '2026-11', spend: 1.5, impressions: 10, clicks: 1 },
  ]);
  assert.equal(calls.length, 3);
  const q = calls[0].json.query;
  for (const f of ['campaign.name', 'segments.month', 'metrics.cost_micros', 'metrics.impressions', 'metrics.clicks']) assert.ok(q.includes(f), f);
  assert.match(q, /segments\.date BETWEEN '2026-09-01' AND '2026-11-30'/);
  assert.equal(calls[1].json.pageToken, 'p2');
  for (const c of calls) {
    assert.equal(c.headers['login-customer-id'], '1234567890');
    assert.equal(c.headers.authorization, 'Bearer acc-1');
    assert.equal(c.headers['developer-token'], undefined, 'Google retired developer tokens; the header is not sent');
  }
});

test('pull: an account we may not read is skipped; when every account refuses, a plain error', async () => {
  on(searchOf('1112223333'), () => denied());
  on(searchOf('5550001111'), () => json(200, { results: [{ campaign: { name: 'Search' }, segments: { month: '2026-11-01' }, metrics: { costMicros: '2000000' } }] }));
  const out = await google.pull({ access_token: 'a', account_id: '1112223333,5550001111' }, { start: '2026-11-01', end: '2026-11-30' });
  assert.deepEqual(out.spend.map((r) => [r.account, r.spend]), [['5550001111', 2]]);

  routes = [];
  on(searchOf('1112223333'), () => denied());
  await assert.rejects(google.pull({ access_token: 'a', account_id: '1112223333' }, { start: '2026-11-01', end: '2026-11-30' }), (e) => e.status === 403 && e.code === 'no_access');
});

test('pull: a 401 from Google means connect again', async () => {
  on(searchOf('1112223333'), () => json(401, { error: { code: 401, status: 'UNAUTHENTICATED' } }));
  await assert.rejects(google.pull({ access_token: 'old', account_id: '1112223333' }, { start: '2026-11-01', end: '2026-11-30' }), (e) => e.status === 409 && e.code === 'reconnect' && e.message === 'Google Ads needs to be connected again.');
});

test('pull: Google says slow down once, we wait as asked and try again', async () => {
  let n = 0;
  on(searchOf('1112223333'), () => {
    n += 1;
    return n === 1 ? json(429, { error: { code: 429, status: 'RESOURCE_EXHAUSTED' } }, { 'retry-after': '0' }) : json(200, { results: [] });
  });
  assert.deepEqual(await google.pull({ access_token: 'a', account_id: '1112223333' }, { start: '2026-11-01', end: '2026-11-30' }), { spend: [] });
  assert.equal(n, 2);

  routes = [];
  on(searchOf('1112223333'), () => json(429, { error: { status: 'RESOURCE_EXHAUSTED' } }, { 'retry-after': '0' }));
  await assert.rejects(google.pull({ access_token: 'a', account_id: '1112223333' }, { start: '2026-11-01', end: '2026-11-30' }), (e) => e.code === 'busy');
});

test('pull: bad dates are refused before anything reaches Google, and huge pulls stop with a plain error', async () => {
  await assert.rejects(google.pull({ access_token: 'a', account_id: '1' }, { start: "2026-11-01' OR 1=1", end: '2026-11-30' }), (e) => e.status === 400);
  assert.equal(calls.length, 0);

  const page = Array.from({ length: 10000 }, () => ({ campaign: { name: 'C' }, segments: { month: '2026-11-01' }, metrics: { costMicros: '1' } }));
  on(searchOf('1112223333'), () => json(200, { results: page, nextPageToken: 'more' }));
  await assert.rejects(google.pull({ access_token: 'a', account_id: '1112223333' }, { start: '2026-11-01', end: '2026-11-30' }), (e) => e.code === 'too_many_rows' && /50,000/.test(e.message));
});

test('read only: the only Google Ads calls are listAccessibleCustomers and search', async () => {
  on((c) => c.url === 'https://oauth2.googleapis.com/token', () => json(200, { access_token: 'acc-1', refresh_token: 'ref-1', expires_in: 3599 }));
  on((c) => c.url === `${ADS}/customers:listAccessibleCustomers`, () => json(200, { resourceNames: ['customers/1112223333'] }));
  on(searchOf('1112223333'), (c) => (/FROM customer/.test(c.json.query)
    ? json(200, { results: [{ customer: { manager: false } }] })
    : json(200, { results: [{ campaign: { name: 'S' }, segments: { month: '2026-11-01' }, metrics: { costMicros: '1000000' } }] })));
  on((c) => c.url === 'https://oauth2.googleapis.com/revoke', () => json(200, {}));

  const t = await google.exchangeCode({ query: { code: 'c' }, redirectUri: REDIRECT });
  await google.pull({ access_token: t.access_token, account_id: t.account_id }, { start: '2026-11-01', end: '2026-11-30' });
  assert.equal(await google.revoke({ access_token: 'acc-1', refresh_token: 'ref-1', account_id: t.account_id }), true);
  assert.equal(calls.at(-1).form.get('token'), 'ref-1');

  const ads = adsCalls();
  assert.ok(ads.length >= 3);
  for (const c of ads) {
    assert.ok(
      (c.method === 'GET' && c.url === `${ADS}/customers:listAccessibleCustomers`)
      || (c.method === 'POST' && /\/customers\/\d+\/googleAds:search$/.test(c.url) && /^\s*SELECT\b/i.test(c.json.query)),
      `unexpected Ads call ${c.method} ${c.url}`,
    );
  }
  const others = calls.filter((c) => !ads.includes(c)).map((c) => c.url);
  assert.ok(others.every((u) => u === 'https://oauth2.googleapis.com/token' || u === 'https://oauth2.googleapis.com/revoke'));
});
