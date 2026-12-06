// LinkedIn Ads source: sign-in, renew, and monthly spend. LinkedIn is a stand-in (globalThis.fetch), never the real service.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.LINKEDIN_CLIENT_ID = 'li-id';
process.env.LINKEDIN_CLIENT_SECRET = 'li-shh';

const { default: linkedin, LINKEDIN_VERSION } = await import('../marketing/providers/linkedin_ads.js');

const realFetch = globalThis.fetch;
const realWarn = console.warn;
const REDIRECT = 'https://portal.test/backend/integrations/marketing/linkedin_ads/callback';
let calls;
let routes;

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

beforeEach(() => {
  calls = [];
  routes = [];
  console.warn = () => {};
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    const headers = Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    const call = { url: u, method: init.method || 'GET', headers, body: init.body ? String(init.body) : '' };
    calls.push(call);
    const hit = routes.find((r) => r.match(call));
    if (!hit) return json({ message: 'no stand-in for this call' }, 404);
    return hit.reply(call);
  };
});
afterEach(() => { globalThis.fetch = realFetch; console.warn = realWarn; });

const route = (match, reply) => routes.push({ match, reply });
const isApi = (c) => c.url.startsWith('https://api.linkedin.com/rest/');
const apiCalls = () => calls.filter(isApi);
const form = (c) => Object.fromEntries(new URLSearchParams(c.body));

test('Allow page asks only for the read-only ad scopes', () => {
  const url = new URL(linkedin.authorizeUrl({ state: 'st-1', redirectUri: REDIRECT }));
  assert.equal(url.origin + url.pathname, 'https://www.linkedin.com/oauth/v2/authorization');
  assert.equal(url.searchParams.get('scope'), 'r_ads r_ads_reporting');
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('client_id'), 'li-id');
  assert.equal(url.searchParams.get('redirect_uri'), REDIRECT);
  assert.equal(url.searchParams.get('state'), 'st-1');
  assert.ok(!/rw_ads|w_/.test(url.searchParams.get('scope')));
  assert.equal(linkedin.built, true);
  assert.equal(linkedin.kind, 'ads');
});

test('code exchange keeps the keys and the active ad account ids, paging through accounts', async () => {
  route((c) => c.url === 'https://www.linkedin.com/oauth/v2/accessToken', () => json({ access_token: 'tok-1', expires_in: 5184000, scope: 'r_ads,r_ads_reporting' }));
  route((c) => c.url.includes('/adAccounts?q=search') && !c.url.includes('pageToken'), () => json({
    elements: [{ id: 111, status: 'ACTIVE' }, { id: 222, status: 'ACTIVE' }],
    metadata: { nextPageToken: 'next/page=' },
  }));
  route((c) => c.url.includes('/adAccounts?q=search') && c.url.includes('pageToken='), () => json({
    elements: [{ id: 333, status: 'ACTIVE' }, { id: 444, status: 'CANCELED' }],
    metadata: {},
  }));

  const t = await linkedin.exchangeCode({ query: { code: 'abc', state: 'st-1' }, redirectUri: REDIRECT });
  assert.deepEqual(t, { access_token: 'tok-1', refresh_token: null, expires_in: 5184000, account_id: '111,222,333' });

  const tokenCall = calls[0];
  assert.equal(tokenCall.method, 'POST');
  assert.deepEqual(form(tokenCall), { grant_type: 'authorization_code', code: 'abc', redirect_uri: REDIRECT, client_id: 'li-id', client_secret: 'li-shh' });
  const search = apiCalls()[0];
  assert.ok(search.url.includes('search=(status:(values:List(ACTIVE)))'));
  assert.ok(apiCalls()[1].url.includes(`pageToken=${encodeURIComponent('next/page=')}`));
  assert.equal(search.headers.authorization, 'Bearer tok-1');
});

test('code exchange with no active ad accounts says so plainly', async () => {
  route((c) => c.url.endsWith('/oauth/v2/accessToken'), () => json({ access_token: 'tok-1', expires_in: 100 }));
  route((c) => c.url.includes('/adAccounts?q=search'), () => json({ elements: [] }));
  await assert.rejects(linkedin.exchangeCode({ query: { code: 'abc' }, redirectUri: REDIRECT }), /cannot see any active ad accounts/);
});

test('refresh with a refresh key renews it', async () => {
  route((c) => c.url.endsWith('/oauth/v2/accessToken'), () => json({ access_token: 'tok-2', refresh_token: 'ref-2', expires_in: 5184000, refresh_token_expires_in: 31536000 }));
  const t = await linkedin.refresh({ refresh_token: 'ref-1', account_id: '111' });
  assert.deepEqual(t, { access_token: 'tok-2', refresh_token: 'ref-2', expires_in: 5184000 });
  assert.deepEqual(form(calls[0]), { grant_type: 'refresh_token', refresh_token: 'ref-1', client_id: 'li-id', client_secret: 'li-shh' });
});

test('code exchange that does come with a refresh key keeps it', async () => {
  route((c) => c.url.endsWith('/oauth/v2/accessToken'), () => json({ access_token: 'tok-1', refresh_token: 'ref-1', expires_in: 5184000 }));
  route((c) => c.url.includes('/adAccounts?q=search'), () => json({ elements: [{ id: 111, status: 'ACTIVE' }] }));
  const t = await linkedin.exchangeCode({ query: { code: 'abc' }, redirectUri: REDIRECT });
  assert.equal(t.refresh_token, 'ref-1');
  assert.equal(t.account_id, '111');
});

test('refresh without a refresh key, or with a dead one, asks to connect again', async () => {
  await assert.rejects(linkedin.refresh({ refresh_token: '', account_id: '111' }), (e) => e.status === 409 && e.code === 'reconnect' && e.message === 'LinkedIn Ads needs to be connected again.');
  assert.equal(calls.length, 0);
  route((c) => c.url.endsWith('/oauth/v2/accessToken'), () => json({ error: 'invalid_request' }, 400));
  await assert.rejects(linkedin.refresh({ refresh_token: 'old', account_id: '111' }), (e) => e.code === 'reconnect');
});

test('monthly spend over two accounts: version headers, Rest.li encoding, campaign names', async () => {
  route((c) => c.url.includes('/adAnalytics?'), () => json({
    elements: [
      { pivotValues: ['urn:li:sponsoredCampaign:501'], dateRange: { start: { year: 2026, month: 9, day: 1 }, end: { year: 2026, month: 9, day: 30 } }, costInLocalCurrency: '1200.50', impressions: 40000, clicks: 310 },
      { pivotValues: ['urn:li:sponsoredCampaign:501'], dateRange: { start: { year: 2026, month: 10, day: 1 }, end: { year: 2026, month: 10, day: 31 } }, costInLocalCurrency: '800.25', impressions: 22000, clicks: 150 },
      { pivotValues: ['urn:li:sponsoredCampaign:702'], dateRange: { start: { year: 2026, month: 10, day: 1 }, end: { year: 2026, month: 10, day: 31 } }, costInLocalCurrency: '99.999', impressions: 1000, clicks: 9 },
      { pivotValues: ['urn:li:sponsoredCampaign:999'], dateRange: { start: { year: 2026, month: 11, day: 1 }, end: { year: 2026, month: 11, day: 30 } }, costInLocalCurrency: '10', impressions: 5, clicks: 1 },
    ],
    paging: { count: 10, start: 0, links: [] },
  }));
  route((c) => c.url.includes('/adAccounts/111/adCampaigns?ids='), () => json({
    results: { 501: { id: 501, name: 'CFO guide - owners', account: 'urn:li:sponsoredAccount:111' } },
    errors: { 702: { status: 404 }, 999: { status: 404 } },
  }));
  route((c) => c.url.includes('/adAccounts/222/adCampaigns?ids='), () => json({
    results: { 702: { id: 702, name: 'Retargeting', account: 'urn:li:sponsoredAccount:222' } },
    errors: { 999: { status: 404 } },
  }));

  const out = await linkedin.pull({ access_token: 'tok-1', account_id: '111,222' }, { start: '2026-09-01', end: '2026-11-30' });
  assert.deepEqual(out.spend, [
    { source: 'linkedin_ads', account: '111', campaign: 'CFO guide - owners', month: '2026-09', spend: 1200.5, impressions: 40000, clicks: 310 },
    { source: 'linkedin_ads', account: '111', campaign: 'CFO guide - owners', month: '2026-10', spend: 800.25, impressions: 22000, clicks: 150 },
    { source: 'linkedin_ads', account: '222', campaign: 'Retargeting', month: '2026-10', spend: 100, impressions: 1000, clicks: 9 },
    { source: 'linkedin_ads', account: '', campaign: '999', month: '2026-11', spend: 10, impressions: 5, clicks: 1 },
  ]);

  const analytics = apiCalls().find((c) => c.url.includes('/adAnalytics?'));
  assert.equal(analytics.url,
    'https://api.linkedin.com/rest/adAnalytics?q=analytics&pivot=CAMPAIGN&timeGranularity=MONTHLY'
    + '&dateRange=(start:(year:2026,month:9,day:1),end:(year:2026,month:11,day:30))'
    + '&accounts=List(urn%3Ali%3AsponsoredAccount%3A111,urn%3Ali%3AsponsoredAccount%3A222)'
    + '&fields=costInLocalCurrency,impressions,clicks,dateRange,pivotValues');
  // Only one analytics call for both accounts, and the second account only looked up the id the first could not find.
  assert.equal(apiCalls().filter((c) => c.url.includes('/adAnalytics?')).length, 1);
  assert.ok(apiCalls().find((c) => c.url.includes('/adAccounts/111/')).url.endsWith('ids=List(501,702,999)'));
  assert.ok(apiCalls().find((c) => c.url.includes('/adAccounts/222/')).url.endsWith('ids=List(702,999)'));

  for (const c of apiCalls()) {
    assert.equal(c.headers['linkedin-version'], LINKEDIN_VERSION);
    assert.match(LINKEDIN_VERSION, /^\d{6}$/);
    assert.equal(c.headers['x-restli-protocol-version'], '2.0.0');
    assert.equal(c.headers.authorization, 'Bearer tok-1');
  }
});

test('a 401 from LinkedIn becomes "connect again"', async () => {
  route((c) => c.url.includes('/adAnalytics?'), () => json({ status: 401, serviceErrorCode: 65601, message: 'expired' }, 401));
  await assert.rejects(
    linkedin.pull({ access_token: 'old', account_id: '111' }, { start: '2026-10-01', end: '2026-10-31' }),
    (e) => e.status === 409 && e.code === 'reconnect' && e.message === 'LinkedIn Ads needs to be connected again.',
  );
});

test('a 429 waits as told and tries once more', async () => {
  let n = 0;
  route((c) => c.url.includes('/adAnalytics?'), () => {
    n += 1;
    return n === 1 ? json({ status: 429 }, 429, { 'retry-after': '0' }) : json({ elements: [] });
  });
  const out = await linkedin.pull({ access_token: 'tok', account_id: '111' }, { start: '2026-10-01', end: '2026-10-31' });
  assert.deepEqual(out.spend, []);
  assert.equal(n, 2);
});

test('two 429s in a row give a plain "busy" message', async () => {
  route((c) => c.url.includes('/adAnalytics?'), () => json({ status: 429 }, 429, { 'retry-after': '0' }));
  await assert.rejects(
    linkedin.pull({ access_token: 'tok', account_id: '111' }, { start: '2026-10-01', end: '2026-10-31' }),
    /busy right now/,
  );
  assert.equal(apiCalls().length, 2);
});

test('too many rows in one answer stops with a plain message', async () => {
  const el = { pivotValues: ['urn:li:sponsoredCampaign:1'], dateRange: { start: { year: 2026, month: 1, day: 1 } }, costInLocalCurrency: '1' };
  route((c) => c.url.includes('/adAnalytics?'), () => json({ elements: Array.from({ length: 15000 }, () => el) }));
  await assert.rejects(
    linkedin.pull({ access_token: 'tok', account_id: '111' }, { start: '2024-01-01', end: '2026-10-31' }),
    /shorter date range/,
  );
});

test('every call into the client account is a GET; only the sign-in server gets a POST', async () => {
  route((c) => c.url.endsWith('/oauth/v2/accessToken'), () => json({ access_token: 'tok-1', refresh_token: 'r', expires_in: 100 }));
  route((c) => c.url.includes('/adAccounts?q=search'), () => json({ elements: [{ id: 111, status: 'ACTIVE' }] }));
  route((c) => c.url.includes('/adAnalytics?'), () => json({ elements: [
    { pivotValues: ['urn:li:sponsoredCampaign:5'], dateRange: { start: { year: 2026, month: 10, day: 1 } }, costInLocalCurrency: '5', impressions: 1, clicks: 1 },
  ] }));
  route((c) => c.url.includes('/adCampaigns?ids='), () => json({ results: { 5: { id: 5, name: 'Only one', account: 'urn:li:sponsoredAccount:111' } } }));

  const t = await linkedin.exchangeCode({ query: { code: 'x' }, redirectUri: REDIRECT });
  await linkedin.refresh({ refresh_token: 'r' });
  const out = await linkedin.pull(t, { start: '2026-10-01', end: '2026-10-31' });
  assert.equal(out.spend[0].campaign, 'Only one');

  assert.ok(apiCalls().length >= 3);
  for (const c of calls) {
    if (isApi(c)) assert.equal(c.method, 'GET', c.url);
    else assert.equal(c.url, 'https://www.linkedin.com/oauth/v2/accessToken');
    assert.ok(!c.url.includes('li-shh'), 'the app secret never goes in an address');
  }
  assert.equal(linkedin.revoke, undefined);
});
