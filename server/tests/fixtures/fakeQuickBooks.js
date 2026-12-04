// Stands in for Supabase and Intuit by replacing fetch. Nothing leaves the computer.
export function fakeWorld({ reports = {} } = {}) {
  const w = { calls: [], integrations: [], nonces: [], validRefresh: 'refresh-1', n: 1, refuse: 0, company: 'Larkfield Marketing' };
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const people = { 'cfo-token': { id: 'cfo', user_type: 'partner' }, 'owner-token': { id: 'client-1', user_type: 'owner' } };
  const tables = {
    users: () => Object.values(people),
    partners: () => [{ id: 'p1', user_id: 'cfo' }],
    partner_clients: () => [{ id: 'pc1', partner_id: 'p1', client_user_id: 'client-1' }],
    integrations: () => w.integrations,
    oauth_nonces: () => w.nonces,
  };
  const token = () => { w.n += 1; w.validRefresh = `refresh-${w.n}`; return json({ access_token: `access-${w.n}`, refresh_token: w.validRefresh, expires_in: 3600 }); };

  w.fetch = async (input, init = {}) => {
    const u = new URL(typeof input === 'string' ? input : input.url || String(input));
    const method = init.method || 'GET';
    const headers = new Headers(init.headers);
    if (u.pathname.startsWith('/auth/v1/user')) {
      const p = people[(headers.get('authorization') || '').replace('Bearer ', '')];
      return p ? json(p) : json({ message: 'bad token' }, 401);
    }
    if (u.pathname.startsWith('/rest/v1/')) {
      const name = u.pathname.split('/').pop();
      const list = tables[name]();
      const match = (r) => [...u.searchParams].every(([k, v]) => !v.startsWith('eq.') || String(r[k]) === v.slice(3));
      const body = init.body ? JSON.parse(init.body) : null;
      let rows = list.filter(match);
      if (method === 'POST') {
        const old = name === 'integrations' && list.find((r) => r.user_id === body.user_id && r.provider === body.provider);
        if (old) Object.assign(old, body);
        else list.push({ id: `${name}-${list.length + 1}`, expires_at: new Date(Date.now() + 6e5).toISOString(), ...body });
        rows = [];
      }
      if (method === 'PATCH') rows.forEach((r) => Object.assign(r, body));
      if (method === 'DELETE') rows.forEach((r) => list.splice(list.indexOf(r), 1));
      if ((headers.get('accept') || '').includes('vnd.pgrst.object')) return rows.length ? json(rows[0]) : json({ code: 'PGRST116', message: 'no rows', details: 'The result contains 0 rows' }, 406);
      return json(rows);
    }
    w.calls.push({ method, host: u.host, path: u.pathname, query: Object.fromEntries(u.searchParams), auth: headers.get('authorization'), body: init.body });
    if (u.host === 'oauth.platform.intuit.com') {
      const f = new URLSearchParams(init.body);
      if (f.get('grant_type') === 'refresh_token' && f.get('refresh_token') !== w.validRefresh) return json({ error: 'invalid_grant' }, 400);
      if (f.get('grant_type') === 'authorization_code' && f.get('code') !== 'good') return json({ error: 'invalid_grant' }, 400);
      return token();
    }
    if (u.host === 'developer.api.intuit.com') return new Response('', { status: 200 });
    if (u.host.endsWith('quickbooks.api.intuit.com')) {
      if (w.refuseOnce) { const s = w.refuseOnce; w.refuseOnce = 0; return json({}, s); }
      if (w.refuse) return new Response(JSON.stringify({ Fault: { Error: [{ Message: 'Refused', code: '3200' }] } }), { status: w.refuse, headers: { intuit_tid: 'tid-77' } });
      if (u.pathname.includes('/companyinfo/')) return json({ CompanyInfo: { CompanyName: w.company } });
      const make = reports[u.pathname.split('/').pop()];
      return json(make ? make(Object.fromEntries(u.searchParams)) : { Header: {}, Columns: {}, Rows: {} });
    }
    throw new Error(`Unexpected call to ${u.host}`);
  };
  return w;
}

export function fakeEnv() {
  Object.assign(process.env, {
    SUPABASE_URL: 'http://supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon',
    INTUIT_CLIENT_ID: 'id', INTUIT_CLIENT_SECRET: 'shh', INTUIT_ENVIRONMENT: 'sandbox',
    INTUIT_REDIRECT_URI: 'https://portal.test/backend/integrations/qbo/callback',
    CONVERSATION_ENCRYPTION_KEY: 'ab'.repeat(32), FRONTEND_URL: 'https://portal.test,https://other.test',
    AWS_LAMBDA_FUNCTION_NAME: 'test', // stops index.js from opening its own port
  });
}
