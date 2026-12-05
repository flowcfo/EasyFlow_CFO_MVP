// Two-step sign-in for CFO accounts, with Supabase faked. Nothing leaves the computer.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { fakeWorld, fakeEnv, fakeToken, CFO, CFO_PASSWORD_ONLY, NEW_CFO } from './fixtures/fakeQuickBooks.js';

fakeEnv();
const realFetch = globalThis.fetch;
let w;
let srv;
let base;
globalThis.fetch = (...a) => w.fetch(...a);
const { default: app } = await import('../index.js');
const { sessionLevel } = await import('../auth/twoStep.js');

before(() => new Promise((r) => { srv = app.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${srv.address().port}`; r(); }); }));
after(() => { srv.close(); globalThis.fetch = realFetch; });
beforeEach(() => { w = fakeWorld(); });

const call = (path, token, body) => realFetch(base + path, {
  method: body ? 'POST' : 'GET',
  headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
  body: body ? JSON.stringify(body) : undefined,
});

test('the password alone shows who you are and that the code is still needed, nothing more', async () => {
  const me = await (await call('/auth/me', CFO_PASSWORD_ONLY)).json();
  assert.deepEqual(me.two_step, { required: true, enrolled: true, done: false });
  const res = await call('/partner/clients', CFO_PASSWORD_ONLY);
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, 'two_step_required');
});

test('after the code, the CFO gets in', async () => {
  const me = await (await call('/auth/me', CFO)).json();
  assert.deepEqual(me.two_step, { required: true, enrolled: true, done: true });
  assert.notEqual((await call('/partner/clients', CFO)).status, 403);
});

test('a right code gives a session that passed both steps; a wrong one gives nothing', async () => {
  const bad = await call('/auth/two-step/check', CFO_PASSWORD_ONLY, { code: '000000' });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /did not work/);
  for (const code of ['', '12345', 'abcdef']) assert.equal((await call('/auth/two-step/check', CFO_PASSWORD_ONLY, { code })).status, 400);
  const ok = await call('/auth/two-step/check', CFO_PASSWORD_ONLY, { code: '123 456' });
  assert.equal(ok.status, 200);
  const s = await ok.json();
  assert.equal(sessionLevel(s.access_token), 'aal2');
  assert.equal(s.refresh_token, 'r2');
  const used = w.factorCalls.filter((c) => c.step === 'verify');
  assert.equal(used.at(-1).id, 'f-cfo');
});

test('first time: old half-finished setups are cleared, then a QR code, then the code confirms it', async () => {
  const start = await call('/auth/two-step/setup', NEW_CFO, {});
  assert.equal(start.status, 200);
  const s = await start.json();
  assert.deepEqual(s, { factor_id: 'f-new', qr_code: 'data:image/svg+xml;utf-8,<svg/>', secret: 'ABCDEF' });
  assert.deepEqual(w.deleted, ['00000000-0000-4000-8000-0000000000a1/00000000-0000-4000-8000-0000000000f1']);
  assert.equal(w.factorCalls[0].body.issuer, 'EasyFlow CFO');
  const done = await call('/auth/two-step/check', NEW_CFO, { factor_id: 'f-new', code: '123456' });
  assert.equal(done.status, 200);
  assert.equal(sessionLevel((await done.json()).access_token), 'aal2');
});

test('a CFO who already has the app cannot start a new setup, and clients are not asked', async () => {
  assert.equal((await call('/auth/two-step/setup', CFO_PASSWORD_ONLY, {})).status, 400);
  assert.equal(w.factorCalls, undefined);
  const owner = await (await call('/auth/me', 'owner-token')).json();
  assert.equal(owner.two_step.required, false);
  assert.equal((await call('/auth/two-step/setup', 'owner-token', {})).status, 400);
});

test('no token, or a token Supabase refuses, gets nowhere', async () => {
  assert.equal((await call('/auth/me')).status, 401);
  assert.equal((await call('/auth/two-step/check', fakeToken('stranger', 'aal2'), { code: '123456' })).status, 401);
});

test('reading the session level never trusts a broken token', () => {
  for (const t of ['', 'abc', 'a.b.c', 'a.!!.c', null]) assert.equal(sessionLevel(t), 'aal1');
});

test('keep me signed in: a trusted computer gets a fresh session that still passed both steps, for 30 days only', async () => {
  const ok = await call('/auth/refresh', null, { refresh_token: 'fresh-rt' });
  assert.equal(ok.status, 200);
  const s = await ok.json();
  assert.equal(sessionLevel(s.access_token), 'aal2');
  assert.equal(s.refresh_token, 'fresh-rt-next');

  const old = await call('/auth/refresh', null, { refresh_token: 'old-rt' });
  assert.equal(old.status, 401);
  assert.match((await old.json()).error, /30 days/);

  for (const body of [{ refresh_token: 'made-up' }, {}, { refresh_token: 42 }]) {
    const res = await call('/auth/refresh', null, body);
    assert.equal(res.status, 401);
    assert.equal((await res.json()).access_token, undefined);
  }
});
