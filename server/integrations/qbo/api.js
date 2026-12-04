import { encryptMessages, decryptMessages } from '../../ai/conversationEncryption.js';

/**
 * Everything the portal says to Intuit. READ ONLY: companyGet() is the only call that touches a
 * company's books and it can only GET. Intuit has no read-only permission to ask for, so keep it that way.
 */
const AUTHORIZE = 'https://appcenter.intuit.com/connect/oauth2';
const TOKEN = 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer';
const REVOKE = 'https://developer.api.intuit.com/v2/oauth2/tokens/revoke';

export class QuickBooksError extends Error {
  constructor(message, status = 502, code = '') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function isConfigured() {
  return ['INTUIT_CLIENT_ID', 'INTUIT_CLIENT_SECRET', 'INTUIT_REDIRECT_URI', 'CONVERSATION_ENCRYPTION_KEY'].every((k) => process.env[k]);
}
export const isSandbox = () => process.env.INTUIT_ENVIRONMENT !== 'production';

// Tokens are stored encrypted, so reading the database is not enough to open a client's books.
export const lock = (token) => encryptMessages(token);
export const unlock = (stored) => {
  const t = decryptMessages(stored);
  return typeof t === 'string' ? t : '';
};

// Intuit wants its company number (realm id) locked too. Connections made before Dec 4, 2026 have it as plain digits.
export const unlockRealm = (stored) => (/^\d+$/.test(String(stored || '')) ? String(stored) : unlock(stored));

export function authorizeUrl(state) {
  return `${AUTHORIZE}?${new URLSearchParams({
    client_id: process.env.INTUIT_CLIENT_ID,
    response_type: 'code',
    scope: 'com.intuit.quickbooks.accounting',
    redirect_uri: process.env.INTUIT_REDIRECT_URI,
    state,
  })}`;
}

async function send(url, init) {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(20000) });
  } catch {
    throw new QuickBooksError('QuickBooks did not answer. Try again in a minute.');
  }
}

function basicAuth() {
  return `Basic ${Buffer.from(`${process.env.INTUIT_CLIENT_ID}:${process.env.INTUIT_CLIENT_SECRET}`).toString('base64')}`;
}

/** What Intuit support asks for: their id for the request, and the error. Never tokens, names or numbers from the books. */
function logProblem(what, res, body) {
  const e = body?.Fault?.Error?.[0];
  console.warn(`QuickBooks problem: ${what}, status ${res.status}, intuit_tid ${res.headers.get('intuit_tid') || 'none'}, error ${body?.error || e?.code || 'none'} ${e?.Message || ''}`.trim());
}

async function askForToken(fields) {
  const res = await send(TOKEN, {
    method: 'POST',
    headers: { Authorization: basicAuth(), Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields).toString(),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    logProblem(`sign-in (${fields.grant_type})`, res, body);
    if (body.error === 'invalid_grant') throw new QuickBooksError('QuickBooks needs to be connected again.', 409, 'reconnect');
    throw new QuickBooksError(`QuickBooks refused the sign-in (${body.error || res.status}).`);
  }
  return body;
}
export const tokenFromCode = (code) => askForToken({ grant_type: 'authorization_code', code, redirect_uri: process.env.INTUIT_REDIRECT_URI });
export const tokenFromRefresh = (refreshToken) => askForToken({ grant_type: 'refresh_token', refresh_token: refreshToken });

export async function revoke(token) {
  const res = await send(REVOKE, {
    method: 'POST',
    headers: { Authorization: basicAuth(), Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  });
  return res.ok;
}

export async function companyGet({ realm_id: realmId, access_token: accessToken }, path, query = {}) {
  const base = isSandbox() ? 'https://sandbox-quickbooks.api.intuit.com' : 'https://quickbooks.api.intuit.com';
  const url = `${base}/v3/company/${encodeURIComponent(realmId)}/${path}?${new URLSearchParams({ minorversion: '75', ...query })}`;
  const res = await send(url, { method: 'GET', headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' } });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body || body.Fault) logProblem(path.startsWith('reports/') ? path : 'company name', res, body);
  if (res.status === 401) throw new QuickBooksError('QuickBooks needs to be connected again.', 409, 'reconnect');
  if (res.status === 403) throw new QuickBooksError('This QuickBooks sign-in is not allowed to see reports for this company.', 409);
  if (res.status === 429) throw new QuickBooksError('QuickBooks is busy. Wait a minute and try again.', 429);
  if (!res.ok || !body || body.Fault) throw new QuickBooksError(`QuickBooks could not run that report (${res.status}).`);
  return body;
}
