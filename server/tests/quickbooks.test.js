// The QuickBooks connection from sign-in to report, with Supabase and Intuit faked.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { fakeWorld, fakeEnv, CFO, CFO_PASSWORD_ONLY } from './fixtures/fakeQuickBooks.js';

fakeEnv();
const realFetch = globalThis.fetch;
let w;
let srv;
let base;
globalThis.fetch = (...a) => w.fetch(...a);
const { default: app } = await import('../index.js');
const { unlockRealm } = await import('../integrations/qbo/api.js');

before(() => new Promise((r) => { srv = app.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${srv.address().port}`; r(); }); }));
after(() => { srv.close(); globalThis.fetch = realFetch; });
beforeEach(() => { w = fakeWorld(); });

const call = (path, { method = 'GET', token = CFO } = {}) => realFetch(base + path, { method, redirect: 'manual', headers: token ? { authorization: `Bearer ${token}` } : {} });
const year = 'start=2026-09-01&end=2026-11-30';
async function connect() {
  const { url } = await (await call('/quickbooks/client-1/connect', { method: 'POST' })).json();
  const state = new URL(url).searchParams.get('state');
  return { url, state, res: await call(`/integrations/qbo/callback?code=good&state=${state}&realmId=9130`, { token: null }) };
}

test('connects the right client, and stores the tokens locked', async () => {
  const { url, res } = await connect();
  assert.equal(new URL(url).searchParams.get('scope'), 'com.intuit.quickbooks.accounting');
  assert.equal(res.headers.get('location'), 'https://portal.test/quickbooks-connected.html?done=1');
  const [row] = w.integrations;
  assert.equal(row.user_id, 'client-1');
  assert.equal(unlockRealm(row.realm_id), '9130');
  assert.doesNotMatch(JSON.stringify(row), /access-2|refresh-2|9130/);
  const s = await (await call('/quickbooks/client-1')).json();
  assert.deepEqual([s.connected, s.company, s.sandbox], [true, 'Larkfield Marketing', true]);
  assert.doesNotMatch(JSON.stringify(s), /token/);
});

test('a sign-in link works once, and a declined or unknown one changes nothing', async () => {
  const { state } = await connect();
  const again = await call(`/integrations/qbo/callback?code=good&state=${state}&realmId=666`, { token: null });
  assert.match(again.headers.get('location'), /failed=1/);
  assert.equal(unlockRealm(w.integrations[0].realm_id), '9130');
  const { url } = await (await call('/quickbooks/client-1/connect', { method: 'POST' })).json();
  const no = await call(`/integrations/qbo/callback?error=access_denied&state=${new URL(url).searchParams.get('state')}`, { token: null });
  assert.match(no.headers.get('location'), /failed=1/);
  assert.equal(unlockRealm(w.integrations[0].realm_id), '9130');
});

test('only the CFO, and only for their own clients', async () => {
  await connect();
  assert.equal((await call('/quickbooks/client-1', { token: null })).status, 401);
  for (const p of ['', '/monthly?' + year, '/detail?' + year]) assert.equal((await call('/quickbooks/client-1' + p, { token: 'owner-token' })).status, 403);
  assert.equal((await call('/quickbooks/client-2/detail?' + year)).status, 403);
});

test('a CFO who only gave the password cannot read the books', async () => {
  await connect();
  for (const p of ['', '/detail?' + year]) {
    const res = await call('/quickbooks/client-1' + p, { token: CFO_PASSWORD_ONLY });
    assert.equal(res.status, 403);
    assert.equal((await res.json()).code, 'two_step_required');
  }
  assert.equal((await call('/quickbooks/client-1/connect', { method: 'POST', token: CFO_PASSWORD_ONLY })).status, 403);
});

test('reads both reports, and only ever reads', async () => {
  await connect();
  assert.equal((await call(`/quickbooks/client-1/detail?${year}&basis=Cash`)).status, 200);
  assert.equal((await call(`/quickbooks/client-1/monthly?${year}`)).status, 200);
  const books = w.calls.filter((c) => c.host === 'sandbox-quickbooks.api.intuit.com');
  assert.ok(books.every((c) => c.method === 'GET'));
  const [detail, monthly] = books;
  assert.match(detail.path, /9130\/reports\/ProfitAndLossDetail$/);
  assert.equal(detail.query.accounting_method, 'Cash');
  assert.match(detail.query.columns, /subt_nat_amount/);
  assert.deepEqual([monthly.query.accounting_method, monthly.query.summarize_column_by], ['Accrual', 'Month']);
  assert.equal((await call('/quickbooks/client-1/detail?start=2026-02-30&end=2026-11-30')).status, 400);
  assert.equal((await call('/quickbooks/client-1/detail?start=2020-01-01&end=2026-11-30')).status, 400);
});

test('renews an expired sign-in and keeps the new one', async () => {
  await connect();
  w.integrations[0].token_expires_at = new Date(Date.now() - 1000).toISOString();
  assert.equal((await call('/quickbooks/client-1/detail?' + year)).status, 200);
  assert.equal(w.calls.at(-1).auth, 'Bearer access-3');
  w.integrations[0].token_expires_at = new Date(Date.now() - 1000).toISOString();
  assert.equal((await call('/quickbooks/client-1/detail?' + year)).status, 200);
  assert.equal(w.calls.at(-1).auth, 'Bearer access-4');
});

test('says to connect again when QuickBooks was cut off from their side', async () => {
  await connect();
  w.refuse = 401;
  const res = await call('/quickbooks/client-1/detail?' + year);
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /connected again/);
  assert.equal((await (await call('/quickbooks/client-1')).json()).connected, false);
});

test('a connection made before the company number was locked still reads', async () => {
  await connect();
  w.integrations[0].realm_id = '9130';
  assert.equal((await call('/quickbooks/client-1/detail?' + year)).status, 200);
  assert.match(w.calls.at(-1).path, /company\/9130\//);
});

test('a refused sign-in is renewed once and tried again', async () => {
  await connect();
  w.refuseOnce = 401;
  assert.equal((await call('/quickbooks/client-1/detail?' + year)).status, 200);
  assert.equal(w.calls.at(-1).auth, 'Bearer access-3');
});

test('a failure is logged with the id Intuit support asks for, and no tokens', async () => {
  await connect();
  const lines = [];
  const keep = console.warn;
  console.warn = (...a) => lines.push(a.join(' '));
  w.refuse = 400;
  const res = await call('/quickbooks/client-1/detail?' + year);
  console.warn = keep;
  assert.equal(res.status, 502);
  const line = lines.find((l) => /intuit_tid tid-77/.test(l));
  assert.match(line, /reports\/ProfitAndLossDetail, status 400.*3200/);
  assert.doesNotMatch(lines.join(), /access-|refresh-\d/);
});

test('owners cannot connect or pull QuickBooks themselves', async () => {
  for (const [p, method] of [['connect', 'GET'], ['pull', 'POST'], ['pull-confirm', 'POST']]) assert.equal((await call('/integrations/qbo/' + p, { method, token: 'owner-token' })).status, 410);
});

test('disconnect tells Intuit and forgets the tokens', async () => {
  await connect();
  assert.deepEqual(await (await call('/quickbooks/client-1', { method: 'DELETE' })).json(), { revoked: true });
  assert.match(w.calls.at(-1).body, /refresh-2/);
  assert.equal(w.integrations.length, 0);
});

test('without the app settings, it says so and does not break', async () => {
  const keep = process.env.INTUIT_CLIENT_ID;
  delete process.env.INTUIT_CLIENT_ID;
  assert.deepEqual(await (await call('/quickbooks/client-1')).json(), { configured: false, sandbox: true, connected: false });
  assert.equal((await call('/quickbooks/client-1/connect', { method: 'POST' })).status, 503);
  process.env.INTUIT_CLIENT_ID = keep;
});
