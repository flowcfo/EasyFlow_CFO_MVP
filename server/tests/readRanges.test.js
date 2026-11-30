// readRanges asks Microsoft Graph for several ranges in one batch, and falls back to one
// request per range if the batch is refused. Graph itself is faked here.
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.MS_TENANT_ID = 'tenant';
process.env.MS_CLIENT_ID = 'client';
process.env.MS_CLIENT_SECRET = 'secret';

const { readRanges, GraphError } = await import('../integrations/sharepoint/graph.js');

const LIST = [
  { key: 'a', sheet: 'ASSUMPTIONS', address: 'B3:B4' },
  { key: 'g', sheet: 'GAME_PLAN', address: 'A6:B6' },
];
const VALUES = { ASSUMPTIONS: [['Acme'], [45231]], GAME_PLAN: [['Plan Start Month', 46327]] };
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const sheetOf = (url) => /worksheets\((?:%27|')([A-Z_0-9]+)(?:%27|')\)/.exec(url)[1];

function fakeGraph({ batch }) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    calls.push(`${init.method || 'GET'} ${u}`);
    if (u.includes('login.microsoftonline.com')) return json(200, { access_token: 't', expires_in: 3600 });
    if (u.endsWith('/$batch')) return batch(JSON.parse(init.body));
    return json(200, { values: VALUES[sheetOf(u)] });
  };
  return calls;
}

test('one batch request returns every range, keyed by name', async () => {
  const calls = fakeGraph({
    batch: (body) => json(200, {
      // Graph may answer in any order
      responses: body.requests.map((r) => ({ id: r.id, status: 200, body: { values: VALUES[sheetOf(r.url)] } })).reverse(),
    }),
  });
  const out = await readRanges('drive1', 'item1', LIST);
  assert.deepEqual(out, { a: VALUES.ASSUMPTIONS, g: VALUES.GAME_PLAN });
  assert.equal(calls.filter((c) => c.includes('/$batch')).length, 1);
  assert.equal(calls.filter((c) => c.includes('/range(')).length, 0);
});

test('if the batch is refused, it reads the ranges one by one', async () => {
  const calls = fakeGraph({ batch: () => json(400, { error: { code: 'BadRequest', message: 'no batching' } }) });
  const out = await readRanges('drive1', 'item1', LIST);
  assert.deepEqual(out, { a: VALUES.ASSUMPTIONS, g: VALUES.GAME_PLAN });
  assert.equal(calls.filter((c) => c.includes('/range(')).length, 2);
});

test('a workbook that is gone is reported, not retried', async () => {
  fakeGraph({
    batch: (body) => json(200, { responses: body.requests.map((r) => ({ id: r.id, status: 404, body: { error: { code: 'ItemNotFound', message: 'gone' } } })) }),
  });
  await assert.rejects(() => readRanges('drive1', 'item1', LIST), (err) => err instanceof GraphError && err.status === 404);
});
