// Stands in for Supabase and Intuit by replacing fetch. Nothing leaves the computer.

/** A token shaped like Supabase's: only the middle part (the claims) is read by the portal. */
export const fakeToken = (name, aal) => `h.${Buffer.from(JSON.stringify({ sub: name, aal })).toString('base64url')}.s`;
export const CFO = fakeToken('cfo', 'aal2'); // passed both steps
export const CFO_PASSWORD_ONLY = fakeToken('cfo', 'aal1');
export const NEW_CFO = fakeToken('00000000-0000-4000-8000-0000000000a1', 'aal1'); // never set up the app
export function fakeWorld({ reports = {} } = {}) {
  const w = { calls: [], integrations: [], nonces: [], validRefresh: 'refresh-1', n: 1, refuse: 0, company: 'Larkfield Marketing', deleted: [], marketingSettings: [], uploads: [] };
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const cfo = { id: 'cfo', user_type: 'partner', factors: [{ id: 'f-cfo', factor_type: 'totp', status: 'verified' }] };
  const newCfo = { id: '00000000-0000-4000-8000-0000000000a1', user_type: 'partner', factors: [{ id: '00000000-0000-4000-8000-0000000000f1', factor_type: 'totp', status: 'unverified' }] };
  const people = { [CFO]: cfo, [CFO_PASSWORD_ONLY]: cfo, [NEW_CFO]: newCfo, 'owner-token': { id: 'client-1', user_type: 'owner' } };
  people[fakeToken(newCfo.id, 'aal2')] = newCfo; // the session after the code
  w.people = people;
  const tables = {
    users: () => [cfo, newCfo, people['owner-token']].map(({ factors, ...p }) => p),
    partners: () => [{ id: 'p1', user_id: 'cfo' }],
    partner_clients: () => [{ id: 'pc1', partner_id: 'p1', client_user_id: 'client-1' }],
    integrations: () => w.integrations,
    oauth_nonces: () => w.nonces,
    marketing_settings: () => w.marketingSettings,
    marketing_uploads: () => w.uploads,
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
    if (u.pathname === '/auth/v1/token' && u.searchParams.get('grant_type') === 'refresh_token') {
      // 'fresh-rt': gave the code an hour ago. 'old-rt': 31 days ago. Anything else is not a real session.
      const rt = JSON.parse(init.body || '{}').refresh_token;
      const ago = { 'fresh-rt': 3600, 'old-rt': 31 * 86400 }[rt];
      if (headers.get('apikey') !== 'anon' || !ago) return json({ error: 'invalid_grant' }, 400);
      const t = Math.floor(Date.now() / 1000) - ago;
      const access = `h.${Buffer.from(JSON.stringify({ sub: 'cfo', aal: 'aal2', amr: [{ method: 'password', timestamp: t - 60 }, { method: 'totp', timestamp: t }] })).toString('base64url')}.s`;
      return json({ access_token: access, refresh_token: `${rt}-next` });
    }
    const admin = u.pathname.match(/^\/auth\/v1\/admin\/users\/([^/]+)\/factors\/([^/]+)$/);
    if (admin && method === 'DELETE') { w.deleted.push(`${admin[1]}/${admin[2]}`); return json({ id: admin[2] }); }
    const factor = u.pathname.match(/^\/auth\/v1\/factors(?:\/([^/]+)\/(challenge|verify))?$/);
    if (factor) {
      const who = people[(headers.get('authorization') || '').replace('Bearer ', '')];
      if (!who || headers.get('apikey') !== 'anon') return json({ msg: 'bad token' }, 401);
      const body = JSON.parse(init.body || '{}');
      w.factorCalls = [...(w.factorCalls || []), { who: who.id, step: factor[2] || 'enroll', id: factor[1], body }];
      if (!factor[1]) return json({ id: 'f-new', type: 'totp', totp: { qr_code: 'data:image/svg+xml;utf-8,<svg/>', secret: 'ABCDEF', uri: 'otpauth://x' } });
      if (factor[2] === 'challenge') return json({ id: `ch-${factor[1]}`, expires_at: 0 });
      if (body.code !== '123456' || body.challenge_id !== `ch-${factor[1]}`) return json({ code: 'mfa_verification_failed', msg: 'Invalid TOTP code entered' }, 422);
      return json({ access_token: fakeToken(who.id, 'aal2'), refresh_token: 'r2', token_type: 'bearer' });
    }
    if (u.pathname.startsWith('/rest/v1/')) {
      const name = u.pathname.split('/').pop();
      const list = tables[name]();
      const match = (r) => [...u.searchParams].every(([k, v]) => !v.startsWith('eq.') || String(r[k]) === v.slice(3));
      const body = init.body ? JSON.parse(init.body) : null;
      let rows = list.filter(match);
      if (method === 'POST') {
        const old = (name === 'integrations' && list.find((r) => r.user_id === body.user_id && r.provider === body.provider))
          || (name === 'marketing_settings' && list.find((r) => r.client_user_id === body.client_user_id));
        let added = old;
        if (old) Object.assign(old, body);
        else list.push(added = { id: `${name}-${list.length + 1}`, expires_at: new Date(Date.now() + 6e5).toISOString(), uploaded_at: new Date().toISOString(), ...body });
        rows = (headers.get('prefer') || '').includes('return=representation') ? [added] : [];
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
