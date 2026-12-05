import { supabaseAdmin } from '../db/supabase.js';

/**
 * Two-step sign-in (a 6-digit code from an authenticator app) on top of the password.
 * Supabase does the codes. A session that passed both steps carries aal = 'aal2' in its token.
 * CFO accounts must use it: one password would otherwise open every client's books.
 * Client accounts only see their own numbers, so they are not asked (yet).
 */
export const twoStepRequired = (user) => user?.user_type === 'partner';

/** The token was already checked by Supabase (auth.getUser), so its claims can be read as they are. */
export function sessionLevel(token) {
  try {
    const part = String(token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(Buffer.from(part, 'base64').toString('utf8')).aal || 'aal1';
  } catch {
    return 'aal1';
  }
}

/** "Keep me signed in" lasts this long from the last time the password (and code) were given. */
export const STAY_SIGNED_IN_DAYS = 30;

/** When this session last gave its password or code (Supabase keeps these times in the token's amr list). */
export function lastSignInSeconds(token) {
  try {
    const part = String(token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const amr = JSON.parse(Buffer.from(part, 'base64').toString('utf8')).amr || [];
    const times = amr.map((a) => Number(a?.timestamp) || 0);
    return times.length ? Math.max(...times) : 0;
  } catch {
    return 0;
  }
}

/**
 * Trade a refresh token for a fresh session, so a computer the person chose to trust stays signed in.
 * A session keeps the steps it passed, so a CFO who gave the code stays at aal2.
 * Refused once the last password or code is more than 30 days old: then they sign in again.
 */
export async function renewSession(refreshToken) {
  if (!refreshToken || typeof refreshToken !== 'string') throw new TwoStepError('Sign in again.', 401);
  let res;
  try {
    res = await fetch(`${process.env.SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: { apikey: process.env.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
  } catch {
    throw new TwoStepError('Sign-in service did not answer. Try again in a minute.', 502);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new TwoStepError('Sign in again.', 401);
  const age = Date.now() / 1000 - lastSignInSeconds(data.access_token);
  if (age > STAY_SIGNED_IN_DAYS * 86400) throw new TwoStepError('It has been 30 days. Sign in again.', 401);
  return { access_token: data.access_token, refresh_token: data.refresh_token };
}

export function twoStepStatus(user, token) {
  return {
    required: twoStepRequired(user),
    enrolled: (user?.factors || []).some((f) => f.factor_type === 'totp' && f.status === 'verified'),
    done: sessionLevel(token) === 'aal2',
  };
}

export class TwoStepError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

/** Supabase's own auth endpoints, called as the signed-in person (never as admin). */
async function asPerson(path, token, body) {
  let res;
  try {
    res = await fetch(`${process.env.SUPABASE_URL}/auth/v1${path}`, {
      method: 'POST',
      headers: { apikey: process.env.SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
  } catch {
    throw new TwoStepError('Sign-in service did not answer. Try again in a minute.', 502);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const wrongCode = res.status === 422 || /invalid|expired|code/i.test(data.msg || data.message || data.error_description || '');
    throw new TwoStepError(wrongCode ? 'That code did not work. Codes change every 30 seconds, so use the newest one.' : 'Could not check the code. Try again.', wrongCode ? 400 : 502);
  }
  return data;
}

/** First time: make a new authenticator setup and hand back its QR code. Half-finished setups are cleared first. */
export async function startSetup(user, token) {
  const status = twoStepStatus(user, token);
  if (!status.required) throw new TwoStepError('This account does not use two-step sign-in.');
  if (status.enrolled) throw new TwoStepError('Two-step sign-in is already set up. Enter the code from your app.');
  for (const f of (user.factors || []).filter((x) => x.status !== 'verified')) {
    let failed;
    try {
      failed = (await supabaseAdmin.auth.admin.mfa.deleteFactor({ id: f.id, userId: user.id })).error;
    } catch (err) {
      failed = err;
    }
    if (failed) throw new TwoStepError('Could not start the setup. Try again.', 502);
  }
  const f = await asPerson('/factors', token, { factor_type: 'totp', friendly_name: `Authenticator ${Date.now()}`, issuer: 'EasyFlow CFO' });
  return { factor_id: f.id, qr_code: f.totp?.qr_code, secret: f.totp?.secret };
}

/**
 * Check a 6-digit code. Works for the first setup (factor_id from startSetup) and every sign-in after.
 * Returns the new session tokens, which carry the second step.
 */
export async function checkCode(user, token, { factor_id: setupId, code } = {}) {
  const digits = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(digits)) throw new TwoStepError('Enter the 6-digit code from your authenticator app.');
  const id = setupId || (user.factors || []).find((f) => f.factor_type === 'totp' && f.status === 'verified')?.id;
  if (!id) throw new TwoStepError('Set up two-step sign-in first.');
  const challenge = await asPerson(`/factors/${encodeURIComponent(id)}/challenge`, token);
  const session = await asPerson(`/factors/${encodeURIComponent(id)}/verify`, token, { challenge_id: challenge.id, code: digits });
  if (!session.access_token || !session.refresh_token) throw new TwoStepError('Could not finish signing in. Try again.', 502);
  return { access_token: session.access_token, refresh_token: session.refresh_token };
}
