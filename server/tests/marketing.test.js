// Marketing pull: spend -> leads -> won -> invoiced -> collected. Supabase, QuickBooks and the sources are all faked.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { fakeWorld, fakeEnv, CFO, CFO_PASSWORD_ONLY } from './fixtures/fakeQuickBooks.js';

fakeEnv();
Object.assign(process.env, {
  HUBSPOT_CLIENT_ID: 'hs', HUBSPOT_CLIENT_SECRET: 'hs-shh',
  GOOGLE_ADS_CLIENT_ID: 'g', GOOGLE_ADS_CLIENT_SECRET: 'g-shh',
  MARKETING_REDIRECT_BASE: 'https://portal.test/backend/integrations/marketing',
});
const realFetch = globalThis.fetch;
let w;
let srv;
let base;
globalThis.fetch = (...a) => w.fetch(...a);
const { default: app } = await import('../index.js');
const { PROVIDERS } = await import('../marketing/providers/index.js');
const { unlock } = await import('../integrations/qbo/api.js');
const { toDay, spendRow, leadRow, monthsBetween } = await import('../marketing/shape.js');
const { matchDeals, plainName } = await import('../marketing/match.js');
const { parseUpload } = await import('../marketing/uploads.js');
const { channelFor, NOT_TRACKED } = await import('../marketing/report.js');

// Stand-in sources. The real files are built separately; these follow the same shape (providers/README.md).
const seen = { pulls: [], refreshes: 0 };
const hubspot = PROVIDERS.find((p) => p.id === 'hubspot');
const google = PROVIDERS.find((p) => p.id === 'google_ads');
const leadsFromCrm = () => [
  { id: 'L1', created: '2026-10-03', lead_source: 'PAID_SEARCH', company: 'Acme Inc', email: 'A@acme.com', won_date: '2026-10-20', amount: 5000 },
  { id: 'L2', created: '2026-10-05', lead_source: 'PAID_SEARCH', company: 'Nope', email: 'n@nope.com' },
  { id: 'L3', created: '2026-11-01', lead_source: 'REFERRALS', company: 'Beta', email: 'b@beta.com', won_date: '2026-11-10', amount: 3000 },
  { id: 'L4', created: '2026-11-02', lead_source: 'Trade show', company: 'Gamma', email: 'g@x.com', won_date: '2026-11-15', amount: 1000 },
  { id: 'L5', created: '2026-11-03', lead_source: 'Trade show', company: 'Delta', email: 'd@delta.com', won_date: '2026-11-16', amount: 700 },
].map((l) => leadRow({ source: 'hubspot', ...l }));
Object.assign(hubspot, {
  built: true,
  authorizeUrl: ({ state, redirectUri }) => `https://app.hubspot.test/oauth?${new URLSearchParams({ state, redirect_uri: redirectUri, scope: 'crm.objects.deals.read' })}`,
  exchangeCode: async ({ query }) => (query.code === 'ok' ? { access_token: 'hs-old', refresh_token: 'hs-r1', expires_in: 3600, account_id: 'portal-77' } : null),
  refresh: async ({ refresh_token: r }) => { seen.refreshes += 1; assert.equal(r, 'hs-r1'); return { access_token: 'hs-new', refresh_token: 'hs-r2', expires_in: 3600 }; },
  pull: async (conn, range) => {
    seen.pulls.push({ id: 'hubspot', token: conn.access_token, account: conn.account_id, range });
    if (conn.access_token === 'hs-old' && seen.refuseOld) { const e = new Error('expired'); e.code = 'reconnect'; throw e; }
    return { leads: leadsFromCrm() };
  },
  revoke: async () => true,
});
Object.assign(google, {
  built: true,
  authorizeUrl: ({ state }) => `https://accounts.google.test/o/oauth2?state=${state}`,
  exchangeCode: async () => ({ access_token: 'g-a', refresh_token: 'g-r', expires_in: 3600, account_id: '123-456-7890' }),
  refresh: async () => ({ access_token: 'g-a2', expires_in: 3600 }),
  pull: async () => ({ spend: [
    spendRow({ source: 'google_ads', campaign: 'Search', month: '2026-10', spend: 1000, clicks: 200, impressions: 9000 }),
    spendRow({ source: 'google_ads', campaign: 'Search', month: '2026-11', spend: 500, clicks: 90, impressions: 4000 }),
    spendRow({ source: 'google_ads', campaign: 'Old', month: '2026-06', spend: 999 }), // outside the range
  ] }),
});

// Stand-in QuickBooks: customers, invoices, payments, sales receipts.
const books = {
  Customer: [
    { Id: '1', DisplayName: 'Acme', CompanyName: 'Acme, Inc.', PrimaryEmailAddr: { Address: 'a@acme.com' } },
    { Id: '6', DisplayName: 'Acme:Job 1', ParentRef: { value: '1' } },
    { Id: '2', DisplayName: 'Beta Co' },
    { Id: '3', DisplayName: 'Delta Co' },
    { Id: '4', DisplayName: 'Delta LLC' },
    { Id: '5', DisplayName: 'Old Client' },
  ],
  Invoice: [
    { CustomerRef: { value: '6' }, TxnDate: '2026-10-25', TotalAmt: 5000 },
    { CustomerRef: { value: '2' }, TxnDate: '2026-11-12', TotalAmt: 3000 },
    { CustomerRef: { value: '5' }, TxnDate: '2026-11-01', TotalAmt: 2000 },
  ],
  Payment: [
    { CustomerRef: { value: '1' }, TxnDate: '2026-11-05', TotalAmt: 5000 },
    { CustomerRef: { value: '5' }, TxnDate: '2026-11-20', TotalAmt: 2000 },
  ],
  SalesReceipt: [],
};
const queries = [];
const reports = {
  query: ({ query }) => {
    queries.push(query);
    const entity = query.match(/from (\w+)/)[1];
    return { QueryResponse: { [entity]: /startposition 1 /.test(query) ? books[entity] : [] } };
  },
};

before(() => new Promise((r) => { srv = app.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${srv.address().port}`; r(); }); }));
after(() => { srv.close(); globalThis.fetch = realFetch; });
beforeEach(() => { w = fakeWorld({ reports }); seen.pulls = []; seen.refreshes = 0; seen.refuseOld = false; queries.length = 0; });

const call = (path, { method = 'GET', token = CFO, body } = {}) => realFetch(base + path, {
  method,
  redirect: 'manual',
  headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
  body: body ? JSON.stringify(body) : undefined,
});
const range = 'start=2026-09-01&end=2026-11-30';

async function connectSource(id, code = 'ok') {
  const res = await call(`/marketing/client-1/sources/${id}/connect`, { method: 'POST' });
  const { url } = await res.json();
  const state = new URL(url).searchParams.get('state');
  return call(`/integrations/marketing/${id}/callback?code=${code}&state=${state}`, { token: null });
}
async function connectBooks() {
  const { url } = await (await call('/quickbooks/client-1/connect', { method: 'POST' })).json();
  await call(`/integrations/qbo/callback?code=good&state=${new URL(url).searchParams.get('state')}&realmId=9130`, { token: null });
}

// ---------- pieces ----------

test('dates from CRMs and sheets all become YYYY-MM-DD', () => {
  assert.equal(toDay('2026-11-05T14:00:00Z'), '2026-11-05');
  assert.equal(toDay('11/5/2026'), '2026-11-05');
  assert.equal(toDay('2026-11'), '2026-11-01');
  assert.equal(toDay(46331), '2026-11-05'); // Excel serial
  assert.equal(toDay('1793836800000'), '2026-11-05'); // milliseconds
  assert.equal(toDay('not a date'), null);
  assert.deepEqual(monthsBetween('2026-11-15', '2027-02-01'), ['2026-11', '2026-12', '2027-01', '2027-02']);
  assert.deepEqual(spendRow({ source: 'x', month: '2026-11-30', spend: '$1,234.50', clicks: '12' }), { source: 'x', account: '', campaign: '', month: '2026-11', spend: 1234.5, impressions: 0, clicks: 12 });
  assert.equal(leadRow({ created: '2026-11-01', amount: 900 }).amount, 0, 'a lead that is not won books nothing');
  assert.equal(spendRow({ spend: 5 }), null);
});

test('matching: email, then company name; two possible customers are never guessed', () => {
  assert.equal(plainName('Acme, Inc.'), plainName('acme'));
  const sales = { customers: books.Customer.map((c) => ({ id: c.Id, name: c.DisplayName, company: c.CompanyName || '', email: (c.PrimaryEmailAddr?.Address || '').toLowerCase(), parent: c.ParentRef?.value || '' })), invoiced: [] };
  const won = leadsFromCrm().filter((l) => l.won);
  const m = Object.fromEntries(matchDeals(won, sales).map((x) => [x.lead.id, x]));
  assert.deepEqual([m.L1.status, m.L1.customer, m.L1.by], ['matched', '1', 'email']);
  assert.deepEqual([m.L3.status, m.L3.customer, m.L3.by], ['matched', '2', 'name']);
  assert.equal(m.L4.status, 'unmatched');
  assert.deepEqual([m.L5.status, m.L5.candidates.sort()], ['ambiguous', ['3', '4']]);
  const chosen = Object.fromEntries(matchDeals(won, sales, { 'hubspot:L5': '4', 'hubspot:L4': 'none' }).map((x) => [x.lead.id, x.status]));
  assert.deepEqual([chosen.L5, chosen.L4], ['chosen', 'excluded']);
});

test('channels: the client\'s choice wins, else a guess, else the name as it is', () => {
  assert.deepEqual(channelFor('lead', 'PAID_SEARCH'), { channel: 'Google Ads', how: 'guessed' });
  assert.deepEqual(channelFor('spend', 'meta_ads'), { channel: 'Meta Ads', how: 'guessed' });
  assert.deepEqual(channelFor('lead', 'PAID_SEARCH', { 'lead:PAID_SEARCH': 'Bing' }), { channel: 'Bing', how: 'chosen' });
  assert.deepEqual(channelFor('lead', 'Billboard'), { channel: 'Billboard', how: 'unmapped' });
});

test('uploads: loose headers, money and dates cleaned, missing columns refused', () => {
  const csv = (s) => Buffer.from(s).toString('base64');
  const leads = parseUpload({ kind: 'leads', source: 'Our CRM', fileBase64: csv('Lead ID,Created Date,Source,Company Name,Email,Won,Close Date,Deal Amount\nX1,11/2/2026,Yelp,Zed LLC,z@zed.com,Yes,11/20/2026,"$2,500.00"\nX2,,Yelp,,,,,\n') });
  assert.equal(leads.rows.length, 1);
  assert.equal(leads.skipped, 1);
  assert.deepEqual(leads.rows[0], { source: 'Our CRM', id: 'X1', created: '2026-11-02', lead_source: 'Yelp', company: 'Zed LLC', email: 'z@zed.com', won: true, won_date: '2026-11-20', amount: 2500 });
  const spend = parseUpload({ kind: 'spend', source: 'Yelp', fileBase64: csv('Month,Campaign,Cost,Clicks\n2026-11,Profile,300,40\n') });
  assert.deepEqual(spend.rows[0], { source: 'Yelp', account: '', campaign: 'Profile', month: '2026-11', spend: 300, impressions: 0, clicks: 40 });
  assert.throws(() => parseUpload({ kind: 'spend', source: 'Yelp', fileBase64: csv('Campaign,Clicks\nA,1\n') }), /Missing column: month, spend/);
  assert.throws(() => parseUpload({ kind: 'spend', source: '', fileBase64: csv('a,b') }), /Name the source/);
});

// ---------- through the portal ----------

test('connecting a source: one-time link, keys stored locked, unbuilt or unset sources refuse', async () => {
  const res = await connectSource('hubspot');
  assert.equal(res.headers.get('location'), 'https://portal.test/marketing-connected.html?done=1&source=HubSpot');
  const row = w.integrations.find((r) => r.provider === 'hubspot');
  assert.equal(row.user_id, 'client-1');
  assert.equal(unlock(row.access_token), 'hs-old');
  assert.equal(unlock(row.account_id), 'portal-77');
  assert.doesNotMatch(JSON.stringify(row), /hs-old|hs-r1|portal-77/);

  const list = await (await call('/marketing/client-1')).json();
  const hs = list.sources.find((s) => s.id === 'hubspot');
  assert.deepEqual([hs.built, hs.configured, hs.connected], [true, true, true]);
  assert.doesNotMatch(JSON.stringify(list), /hs-old|portal-77/);

  const salesforce = PROVIDERS.find((p) => p.id === 'salesforce');
  const wasBuilt = salesforce.built;
  salesforce.built = false; // a source that is not built yet refuses to connect
  try {
    assert.equal((await call('/marketing/client-1/sources/salesforce/connect', { method: 'POST' })).status, 501);
  } finally {
    salesforce.built = wasBuilt;
  }
  assert.equal((await call('/marketing/client-1/sources/nope/connect', { method: 'POST' })).status, 404);
  delete process.env.GOOGLE_ADS_CLIENT_SECRET;
  assert.equal((await call('/marketing/client-1/sources/google_ads/connect', { method: 'POST' })).status, 503);
  process.env.GOOGLE_ADS_CLIENT_SECRET = 'g-shh';

  const { url } = await (await call('/marketing/client-1/sources/hubspot/connect', { method: 'POST' })).json();
  const state = new URL(url).searchParams.get('state');
  assert.match((await call(`/integrations/marketing/hubspot/callback?error=access_denied&state=${state}`, { token: null })).headers.get('location'), /failed=1/);
  // The same link cannot be used for another source.
  const { url: u2 } = await (await call('/marketing/client-1/sources/hubspot/connect', { method: 'POST' })).json();
  assert.match((await call(`/integrations/marketing/google_ads/callback?code=ok&state=${new URL(u2).searchParams.get('state')}`, { token: null })).headers.get('location'), /failed=1/);
});

test('only the CFO who has the client, after the code', async () => {
  assert.equal((await call('/marketing/client-1', { token: null })).status, 401);
  assert.equal((await call('/marketing/client-1', { token: 'owner-token' })).status, 403);
  assert.equal((await call('/marketing/client-2')).status, 403);
  assert.equal((await call(`/marketing/client-2/report?${range}`)).status, 403);
  const res = await call('/marketing/client-1', { token: CFO_PASSWORD_ONLY });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, 'two_step_required');
});

test('the report follows spend to leads, won sales, invoices and cash, and ties to the books', async () => {
  await connectSource('hubspot');
  await connectSource('google_ads');
  await connectBooks();
  const res = await call(`/marketing/client-1/report?${range}`);
  assert.equal(res.status, 200);
  const r = await res.json();
  const ch = Object.fromEntries(r.channels.map((c) => [c.channel, c.total]));

  assert.deepEqual(
    [ch['Google Ads'].spend, ch['Google Ads'].clicks, ch['Google Ads'].leads, ch['Google Ads'].won, ch['Google Ads'].booked, ch['Google Ads'].invoiced, ch['Google Ads'].collected],
    [1500, 290, 2, 1, 5000, 5000, 5000],
  );
  assert.equal(ch['Google Ads'].cost_per_lead, 750);
  assert.equal(ch['Google Ads'].collected_per_dollar, 3.33);
  assert.deepEqual([ch.Referral.won, ch.Referral.invoiced, ch.Referral.collected], [1, 3000, 0]);
  assert.deepEqual([ch[NOT_TRACKED].invoiced, ch[NOT_TRACKED].collected], [2000, 2000]);
  assert.equal(r.totals.invoiced, 10000, 'invoiced ties to QuickBooks');
  assert.equal(r.totals.collected, 7000, 'collected ties to QuickBooks');

  const oct = r.channels.find((c) => c.channel === 'Google Ads').monthly.find((m) => m.month === '2026-10');
  assert.deepEqual([oct.spend, oct.leads, oct.won, oct.invoiced], [1000, 2, 1, 5000]);
  assert.deepEqual(r.months, ['2026-09', '2026-10', '2026-11']);

  assert.equal(r.matching.matched.count, 2);
  assert.deepEqual(r.matching.review.map((x) => [x.key, x.status]).sort(), [['hubspot:L4', 'unmatched'], ['hubspot:L5', 'ambiguous']]);
  assert.ok(r.names.some((n) => n.name === 'Trade show' && n.channel === 'Events' && n.how === 'guessed'));
  assert.deepEqual(r.problems, []);
  assert.match(r.method, /Attributed, not proof/);

  // Read only: QuickBooks was only ever asked to select, and the sources only to pull.
  assert.ok(queries.length >= 4 && queries.every((q) => /^select \* from \w+/.test(q)));
  assert.ok(w.calls.every((c) => c.method === 'GET' || c.host === 'oauth.platform.intuit.com'));
  assert.deepEqual(seen.pulls[0].range, { start: '2026-09-01', end: '2026-11-30' });
  assert.equal(seen.pulls[0].account, 'portal-77');
});

test('choices are shared per client and change the report', async () => {
  await connectSource('hubspot');
  await connectBooks();
  const put = await call('/marketing/client-1/settings', { method: 'PUT', body: { channel_map: { 'lead:Trade show': 'Shows', bad: 5 }, match_choices: { 'hubspot:L5': '4', 'hubspot:L4': 'none' }, gross_margin_pct: 60 } });
  assert.equal(put.status, 200);
  assert.deepEqual((await put.json()).channel_map, { 'lead:Trade show': 'Shows' });
  const r = await (await call(`/marketing/client-1/report?${range}`)).json();
  assert.ok(r.channels.some((c) => c.channel === 'Shows'));
  assert.deepEqual(r.matching.review, []);
  assert.deepEqual([r.matching.matched.count, r.matching.excluded.count], [3, 1]);
  assert.equal(r.gross_margin_pct, 60);
  assert.equal((await call('/marketing/client-1/settings', { method: 'PUT', body: { gross_margin_pct: 140 } })).status, 400);
});

test('a refused key is renewed once and the new one saved locked', async () => {
  await connectSource('hubspot');
  seen.refuseOld = true;
  const r = await (await call(`/marketing/client-1/report?${range}`)).json();
  assert.equal(seen.refreshes, 1);
  assert.deepEqual(seen.pulls.map((p) => p.token), ['hs-old', 'hs-new']);
  const row = w.integrations.find((x) => x.provider === 'hubspot');
  assert.deepEqual([unlock(row.access_token), unlock(row.refresh_token)], ['hs-new', 'hs-r2']);
  assert.equal(r.channels.find((c) => c.channel === 'Google Ads').total.leads, 2);
  assert.ok(r.problems.some((p) => p.source === 'QuickBooks'), 'says the books are not connected');
});

test('one source failing does not stop the report', async () => {
  await connectSource('hubspot');
  await connectSource('google_ads');
  const realPull = google.pull;
  google.pull = async () => { const e = new Error('Google Ads is busy.'); throw e; };
  try {
    const r = await (await call(`/marketing/client-1/report?${range}`)).json();
    assert.ok(r.problems.some((p) => p.source === 'Google Ads' && /busy/.test(p.error)));
    assert.equal(r.totals.leads, 5);
    assert.equal(w.integrations.find((x) => x.provider === 'google_ads').pull_status, 'failed');
  } finally {
    google.pull = realPull;
  }
});

test('uploaded files are stored locked, count in the report, and can be removed', async () => {
  const file = Buffer.from('Lead ID,Created,Lead source,Company,Email,Won,Won date,Amount\nX1,2026-11-02,Yelp,Zed LLC,z@zed.com,Yes,2026-11-20,2500\n').toString('base64');
  const res = await call('/marketing/client-1/uploads', { method: 'POST', body: { kind: 'leads', source: 'Our CRM', filename: 'leads.csv', file_base64: file } });
  assert.equal(res.status, 200);
  const up = await res.json();
  assert.deepEqual([up.kind, up.source, up.row_count, up.skipped], ['leads', 'Our CRM', 1, 0]);
  assert.doesNotMatch(JSON.stringify(w.uploads), /zed/i);
  const r = await (await call(`/marketing/client-1/report?${range}`)).json();
  assert.equal(r.channels.find((c) => c.channel === 'Yelp').total.booked, 2500);
  assert.equal((await call(`/marketing/client-1/uploads/${up.id}`, { method: 'DELETE' })).status, 200);
  assert.equal(w.uploads.length, 0);
  assert.equal((await call('/marketing/client-1/uploads', { method: 'POST', body: { kind: 'other', source: 'x', file_base64: file } })).status, 400);
});

test('disconnecting forgets the keys and tells the source', async () => {
  await connectSource('hubspot');
  const res = await call('/marketing/client-1/sources/hubspot', { method: 'DELETE' });
  assert.deepEqual(await res.json(), { revoked: true });
  assert.equal(w.integrations.filter((r) => r.provider === 'hubspot').length, 0);
});
