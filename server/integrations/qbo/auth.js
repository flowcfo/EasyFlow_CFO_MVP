import { supabaseAdmin } from '../../db/supabase.js';
import { createOAuthNonce } from '../oauthNonce.js';
import { authorizeUrl, tokenFromCode, revoke, lock, unlock, isConfigured, QuickBooksError } from './api.js';

const isDemo = (row) => String(row?.realm_id || '').startsWith('demo');

// userId is always the client's own user id, even when the CFO is the one connecting.
export async function getAuthorizationUrl(userId) {
  if (!isConfigured()) throw new QuickBooksError('The QuickBooks app settings are not saved in the portal yet.', 503, 'not_configured');
  return authorizeUrl(await createOAuthNonce(userId, 'qbo'));
}

export async function handleCallback({ code, realmId }, userId) {
  if (!code || !/^\d+$/.test(String(realmId || ''))) throw new QuickBooksError('QuickBooks did not finish connecting.', 400);
  const token = await tokenFromCode(code);
  const { error } = await supabaseAdmin
    .from('integrations')
    .upsert({
      user_id: userId,
      provider: 'qbo',
      realm_id: lock(realmId),
      access_token: lock(token.access_token),
      refresh_token: lock(token.refresh_token),
      token_expires_at: new Date(Date.now() + token.expires_in * 1000).toISOString(),
      last_pulled_at: null,
      pull_status: 'pending',
    }, { onConflict: 'user_id,provider' });
  if (error) throw new Error(`Failed to store QBO tokens: ${error.message}`);
}

export async function revokeTokens(userId) {
  const { data: row } = await supabaseAdmin
    .from('integrations').select('realm_id, refresh_token').eq('user_id', userId).eq('provider', 'qbo').maybeSingle();
  let revoked = true;
  if (row && !isDemo(row)) {
    try {
      revoked = await revoke(unlock(row.refresh_token));
    } catch (err) {
      revoked = false;
      console.warn('QuickBooks revoke failed:', err.message);
    }
  }
  const { error } = await supabaseAdmin.from('integrations').delete().eq('user_id', userId).eq('provider', 'qbo');
  if (error) throw new Error(`Failed to remove the QuickBooks connection: ${error.message}`);
  return { revoked };
}

export async function getIntegrationStatus(userId) {
  const { data } = await supabaseAdmin
    .from('integrations')
    .select('realm_id, last_pulled_at, pull_status')
    .eq('user_id', userId).eq('provider', 'qbo').maybeSingle();
  if (!data || isDemo(data)) return { connected: false };
  return { connected: true, last_pulled_at: data.last_pulled_at, pull_status: data.pull_status };
}
