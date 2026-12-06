import { supabaseAdmin } from '../db/supabase.js';
import { createOAuthNonce, consumeOAuthNonce } from '../integrations/oauthNonce.js';
import { lock, unlock } from '../integrations/qbo/api.js';
import { MarketingError } from './shape.js';
import { providerById } from './providers/index.js';

/**
 * The shared part of every marketing connection: Allow, store keys encrypted, renew, read, disconnect.
 * userId is always the client's own user id, even when the CFO is the one connecting.
 * Each source's own calls live in ./providers (one file each).
 */

/** Where each source sends people back after Allow. Must match what is saved in that source's developer settings. */
export function redirectUri(providerId) {
  const base = (process.env.MARKETING_REDIRECT_BASE || 'https://easyflowcfoapp.netlify.app/backend/integrations/marketing').replace(/\/+$/, '');
  return `${base}/${providerId}/callback`;
}

export function getProvider(id) {
  const p = providerById(id);
  if (!p) throw new MarketingError('That is not a marketing source the portal knows.', 404);
  return p;
}

export const isConfigured = (p) => Boolean(p.built) && Boolean(process.env.CONVERSATION_ENCRYPTION_KEY) && p.env.every((k) => process.env[k]);

export async function startConnect(providerId, userId) {
  const p = getProvider(providerId);
  if (!p.built) throw new MarketingError(`The ${p.label} connection is not built yet.`, 501, 'not_built');
  if (!isConfigured(p)) throw new MarketingError(`The ${p.label} app settings are not saved in the portal yet.`, 503, 'not_configured');
  return p.authorizeUrl({ state: await createOAuthNonce(userId, p.id), redirectUri: redirectUri(p.id) });
}

const expiry = (seconds) => (seconds ? new Date(Date.now() + Number(seconds) * 1000).toISOString() : null);

export async function finishConnect(providerId, query) {
  const p = getProvider(providerId);
  if (query.error) throw new MarketingError(`${p.label} did not finish connecting.`, 400);
  const userId = await consumeOAuthNonce(query.state, p.id);
  const t = await p.exchangeCode({ query, redirectUri: redirectUri(p.id) });
  if (!t?.access_token) throw new MarketingError(`${p.label} did not finish connecting.`, 400);
  const { error } = await supabaseAdmin.from('integrations').upsert({
    user_id: userId,
    provider: p.id,
    account_id: t.account_id ? lock(String(t.account_id)) : null,
    access_token: lock(t.access_token),
    refresh_token: t.refresh_token ? lock(t.refresh_token) : null,
    token_expires_at: expiry(t.expires_in),
    last_pulled_at: null,
    pull_status: 'pending',
  }, { onConflict: 'user_id,provider' });
  if (error) throw new Error(`Could not save the ${p.label} connection: ${error.message}`);
  return userId;
}

async function readRow(p, userId) {
  const { data, error } = await supabaseAdmin
    .from('integrations').select('*').eq('user_id', userId).eq('provider', p.id).maybeSingle();
  if (error) throw new Error(`Could not read the ${p.label} connection: ${error.message}`);
  return data;
}

/** Which sources this client has connected (no keys, no account ids). */
export async function connectedSources(userId) {
  const { data, error } = await supabaseAdmin
    .from('integrations').select('provider, last_pulled_at, pull_status').eq('user_id', userId);
  if (error) throw new Error(`Could not read the connections: ${error.message}`);
  return new Map((data || []).map((r) => [r.provider, r]));
}

/** The connection with a usable key. Renews when under 5 minutes are left, or when the source refused the key we had. */
async function fresh(p, userId, { refused = '' } = {}) {
  const row = await readRow(p, userId);
  if (!row) throw new MarketingError(`${p.label} is not connected for this client.`, 409, 'reconnect');
  const now = {
    id: row.id,
    access_token: unlock(row.access_token),
    refresh_token: row.refresh_token ? unlock(row.refresh_token) : '',
    account_id: row.account_id ? unlock(row.account_id) : '',
  };
  const expires = row.token_expires_at ? new Date(row.token_expires_at).getTime() : Infinity;
  if (now.access_token !== refused && expires > Date.now() + 5 * 60 * 1000) return now;
  if (!now.refresh_token) throw new MarketingError(`${p.label} needs to be connected again.`, 409, 'reconnect');

  const t = await p.refresh({ refresh_token: now.refresh_token, account_id: now.account_id });
  const next = { ...now, access_token: t.access_token, refresh_token: t.refresh_token || now.refresh_token };
  // Some sources swap the refresh key each time. Losing the new one means connecting again, so a failed save is an error.
  const { error } = await supabaseAdmin.from('integrations').update({
    access_token: lock(next.access_token),
    refresh_token: lock(next.refresh_token),
    token_expires_at: expiry(t.expires_in),
  }).eq('id', row.id);
  if (error) throw new Error(`Could not save the renewed ${p.label} sign-in: ${error.message}`);
  return next;
}

/** Read one source for one client. If the source refuses the key, renew once and try again. */
export async function pullSource(providerId, userId, range) {
  const p = getProvider(providerId);
  let conn = await fresh(p, userId);
  const mark = (fields) => supabaseAdmin.from('integrations').update(fields).eq('id', conn.id);
  try {
    let out;
    try {
      out = await p.pull(conn, range);
    } catch (err) {
      if (err.code !== 'reconnect' || !conn.refresh_token) throw err;
      conn = await fresh(p, userId, { refused: conn.access_token });
      out = await p.pull(conn, range);
    }
    await mark({ last_pulled_at: new Date().toISOString(), pull_status: 'success' });
    return { spend: out?.spend || [], leads: out?.leads || [] };
  } catch (err) {
    await mark({ pull_status: 'failed' });
    throw err;
  }
}

export async function disconnect(providerId, userId) {
  const p = getProvider(providerId);
  const row = await readRow(p, userId);
  // A source with no way to cancel our key (LinkedIn, GoHighLevel) is not confirmed: the client removes the app there.
  let revoked = !row ? true : Boolean(p.revoke);
  if (row && p.revoke) {
    try {
      revoked = await p.revoke({
        access_token: unlock(row.access_token),
        refresh_token: row.refresh_token ? unlock(row.refresh_token) : '',
        account_id: row.account_id ? unlock(row.account_id) : '',
      });
    } catch (err) {
      revoked = false;
      console.warn(`${p.label} revoke failed: ${err.message}`);
    }
  }
  const { error } = await supabaseAdmin.from('integrations').delete().eq('user_id', userId).eq('provider', p.id);
  if (error) throw new Error(`Could not remove the ${p.label} connection: ${error.message}`);
  return { revoked };
}
