// Meta Ads source: Allow link, code swap, monthly spend, errors. Meta itself is a stand-in (globalThis.fetch).
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

process.env.META_APP_ID = 'app-1';
process.env.META_APP_SECRET = 'app-shh';
const { default: meta, GRAPH_VERSION, settings } = await import('../marketing/providers/meta_ads.js');

settings.retryWaitMs = 0;
const realFetch = globalThis.fetch;
const realWarn = console.warn;
console.warn = () => {};
after(() => { globalThis.fetch = realFetch; console.warn = realWarn; });

const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;
const REDIRECT = 'https://portal.test/backend/integrations/marketing/meta_ads/callback';
const proof = (t) => createHmac('sha256', 'app-shh').update(t).digest('hex');

let calls;
let answer; // (url, method) => [status, body]
beforeEach(() => {
  calls = [];
  globalThis.fetch = async (u, opts = {}) => {
    const url = new URL(u);
    const method = opts.method || 'GET';
    calls.push({ url, method, signal: opts.signal });
    const [status, body] = answer(url, method);
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  };
});
const dataCalls = () => calls.filter((c) => !c.url.pathname.endsWith('/oauth/access_token'));

test('the Allow link asks for ads_read only and carries state and the redirect', () => {
  const link = new URL(meta.authorizeUrl({ state: 'st-1', redirectUri: REDIRECT }));
  assert.equal(`${link.origin}${link.pathname}`, `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`);
  assert.equal(link.searchParams.get('scope'), 'ads_read');
  assert.equal(link.searchParams.get('client_id'), 'app-1');
  assert.equal(link.searchParams.get('state'), 'st-1');
  assert.equal(link.searchParams.get('redirect_uri'), REDIRECT);
  assert.equal(meta.built, true);
  assert.equal(meta.kind, 'ads');
});

test('code swap: short key, then the 60-day key, then the active ad accounts (two pages)', async () => {
  answer = (url) => {
    const q = url.searchParams;
    if (url.pathname.endsWith('/oauth/access_token') && q.get('code')) return [200, { access_token: 'short-1', token_type: 'bearer', expires_in: 5000 }];
    if (url.pathname.endsWith('/oauth/access_token') && q.get('grant_type') === 'fb_exchange_token') {
      assert.equal(q.get('fb_exchange_token'), 'short-1');
      return [200, { access_token: 'long-1', token_type: 'bearer', expires_in: 5183944 }];
    }
    if (url.pathname.endsWith('/me/adaccounts') && !q.get('after')) {
      return [200, { data: [{ id: 'act_111', account_status: 1 }, { id: 'act_222', account_status: 2 }], paging: { next: `${GRAPH}/me/adaccounts?fields=id,account_status&limit=100&after=c1&access_token=long-1` } }];
    }
    if (url.pathname.endsWith('/me/adaccounts')) return [200, { data: [{ id: 'act_333', account_status: 1 }], paging: {} }];
    return [404, { error: { code: 100 } }];
  };
  const t = await meta.exchangeCode({ query: { code: 'c-1', state: 's' }, redirectUri: REDIRECT });
  assert.deepEqual(t, { access_token: 'long-1', refresh_token: null, expires_in: 5183944, account_id: 'act_111,act_333' });
  const first = calls[0].url.searchParams;
  assert.equal(first.get('redirect_uri'), REDIRECT);
  assert.equal(first.get('client_id'), 'app-1');
  assert.equal(dataCalls().length, 2);
  for (const c of dataCalls()) assert.equal(c.url.searchParams.get('appsecret_proof'), proof('long-1'));
  for (const c of calls) assert.ok(c.signal, 'every call has a timeout');
});

test('a refused code is a plain "did not finish connecting"', async () => {
  answer = () => [400, { error: { code: 100, message: 'Invalid verification code format.' } }];
  await assert.rejects(meta.exchangeCode({ query: { code: 'bad' }, redirectUri: REDIRECT }), (e) => e.status === 400 && /did not finish connecting/.test(e.message));
});

test('refresh always asks to connect again (Meta has no refresh key)', async () => {
  await assert.rejects(meta.refresh({ refresh_token: 'x', account_id: 'act_1' }), (e) => e.status === 409 && e.code === 'reconnect' && e.message === 'Meta Ads needs to be connected again.');
});

test('monthly spend over two ad accounts, with paging, all GET with appsecret_proof', async () => {
  answer = (url) => {
    const q = url.searchParams;
    assert.equal(q.get('level'), 'campaign');
    assert.equal(q.get('time_increment'), 'monthly');
    assert.deepEqual(JSON.parse(q.get('time_range')), { since: '2026-09-01', until: '2026-11-30' });
    assert.equal(q.get('fields'), 'campaign_name,spend,impressions,clicks,date_start');
    if (url.pathname.endsWith('/act_111/insights') && !q.get('after')) {
      return [200, {
        data: [
          { campaign_name: 'Leads - Owners', spend: '1234.56', impressions: '50000', clicks: '800', date_start: '2026-09-01', date_stop: '2026-09-30' },
          { campaign_name: 'Leads - Owners', spend: '900.10', impressions: '40000', clicks: '600', date_start: '2026-10-01', date_stop: '2026-10-31' },
        ],
        paging: { cursors: { after: 'p2' }, next: `${GRAPH}/act_111/insights?level=campaign&time_increment=monthly&time_range=${encodeURIComponent('{"since":"2026-09-01","until":"2026-11-30"}')}&fields=campaign_name,spend,impressions,clicks,date_start&after=p2&access_token=tok-1` },
      }];
    }
    if (url.pathname.endsWith('/act_111/insights')) {
      return [200, { data: [{ campaign_name: 'Retarget', spend: '50', impressions: '3000', clicks: '40', date_start: '2026-11-01' }], paging: {} }];
    }
    if (url.pathname.endsWith('/act_333/insights')) {
      return [200, { data: [{ campaign_name: 'Instagram Reels', spend: '75.25', impressions: '9000', clicks: '120', date_start: '2026-11-01' }] }];
    }
    return [404, { error: { code: 100 } }];
  };
  const out = await meta.pull({ access_token: 'tok-1', account_id: 'act_111,act_333' }, { start: '2026-09-01', end: '2026-11-30' });
  assert.deepEqual(out.spend, [
    { source: 'meta_ads', account: 'act_111', campaign: 'Leads - Owners', month: '2026-09', spend: 1234.56, impressions: 50000, clicks: 800 },
    { source: 'meta_ads', account: 'act_111', campaign: 'Leads - Owners', month: '2026-10', spend: 900.1, impressions: 40000, clicks: 600 },
    { source: 'meta_ads', account: 'act_111', campaign: 'Retarget', month: '2026-11', spend: 50, impressions: 3000, clicks: 40 },
    { source: 'meta_ads', account: 'act_333', campaign: 'Instagram Reels', month: '2026-11', spend: 75.25, impressions: 9000, clicks: 120 },
  ]);
  assert.equal(calls.length, 3);
  for (const c of calls) {
    assert.equal(c.method, 'GET', 'every data call is a GET');
    assert.equal(c.url.hostname, 'graph.facebook.com');
    assert.equal(c.url.searchParams.get('appsecret_proof'), proof('tok-1'));
    assert.equal(c.url.searchParams.get('access_token'), 'tok-1');
  }
});

test('error 190 (dead key) asks to connect again', async () => {
  answer = () => [400, { error: { code: 190, error_subcode: 463, type: 'OAuthException', fbtrace_id: 'T1' } }];
  await assert.rejects(meta.pull({ access_token: 'old', account_id: 'act_1' }, { start: '2026-11-01', end: '2026-11-30' }), (e) => e.code === 'reconnect' && e.status === 409);
  answer = () => [401, {}];
  await assert.rejects(meta.pull({ access_token: 'old', account_id: 'act_1' }, { start: '2026-11-01', end: '2026-11-30' }), (e) => e.code === 'reconnect');
});

test('rate limit: waits and retries once, then gives a plain error if it happens again', async () => {
  let n = 0;
  answer = () => {
    n += 1;
    return n === 1 ? [400, { error: { code: 80004, message: 'too many calls' } }] : [200, { data: [{ campaign_name: 'A', spend: '10', impressions: '1', clicks: '1', date_start: '2026-11-01' }] }];
  };
  const out = await meta.pull({ access_token: 't', account_id: 'act_1' }, { start: '2026-11-01', end: '2026-11-30' });
  assert.equal(n, 2);
  assert.equal(out.spend.length, 1);

  answer = () => [400, { error: { code: 17 } }];
  calls.length = 0;
  await assert.rejects(meta.pull({ access_token: 't', account_id: 'act_1' }, { start: '2026-11-01', end: '2026-11-30' }), (e) => e.code === 'rate_limited' && /too many requests/.test(e.message));
  assert.equal(calls.length, 2, 'only one retry');
});

test('one ad account without permission is skipped; all of them refused is an error', async () => {
  answer = (url) => (url.pathname.includes('act_9')
    ? [403, { error: { code: 200, message: 'Permissions error' } }]
    : [200, { data: [{ campaign_name: 'A', spend: '5', impressions: '1', clicks: '1', date_start: '2026-11-01' }] }]);
  const out = await meta.pull({ access_token: 't', account_id: 'act_9,act_1' }, { start: '2026-11-01', end: '2026-11-30' });
  assert.deepEqual(out.spend.map((r) => r.account), ['act_1']);

  answer = () => [400, { error: { code: 10 } }];
  await assert.rejects(meta.pull({ access_token: 't', account_id: 'act_9,act_8' }, { start: '2026-11-01', end: '2026-11-30' }), (e) => e.code === 'no_access' && e.status === 403);
});

test('a paging link that leaves Meta is never followed with the key', async () => {
  answer = () => [200, { data: [], paging: { next: 'https://evil.test/steal?after=x' } }];
  await assert.rejects(meta.pull({ access_token: 't', account_id: 'act_1' }, { start: '2026-11-01', end: '2026-11-30' }), /will not follow/);
  assert.equal(calls.length, 1);
});

test('revoke removes our own access with DELETE /me/permissions', async () => {
  answer = () => [200, { success: true }];
  assert.equal(await meta.revoke({ access_token: 'tok-9' }), true);
  assert.equal(calls[0].method, 'DELETE');
  assert.equal(calls[0].url.pathname, `/${GRAPH_VERSION}/me/permissions`);
  assert.equal(calls[0].url.searchParams.get('appsecret_proof'), proof('tok-9'));
});
