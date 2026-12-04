import { supabaseAdmin } from '../../db/supabase.js';
import { tokenFromRefresh, lock, unlock, unlockRealm, QuickBooksError } from './api.js';

/** The client's connection with a usable access token. Tokens last an hour, so renew when under 5 minutes are left, or when Intuit refused the one we had. */
export async function ensureFreshToken(userId, { refused = '' } = {}) {
  const { data: row, error } = await supabaseAdmin
    .from('integrations').select('*').eq('user_id', userId).eq('provider', 'qbo').maybeSingle();
  if (error) throw new Error(`Could not read the QuickBooks connection: ${error.message}`);
  if (!row || String(row.realm_id).startsWith('demo')) throw new QuickBooksError('QuickBooks is not connected for this client yet.', 409, 'reconnect');

  const now = { ...row, realm_id: unlockRealm(row.realm_id), access_token: unlock(row.access_token), refresh_token: unlock(row.refresh_token) };
  if (now.access_token !== refused && new Date(row.token_expires_at).getTime() > Date.now() + 5 * 60 * 1000) return now;

  const token = await tokenFromRefresh(now.refresh_token);
  // Intuit swaps the refresh token from time to time. Losing the new one means connecting again, so a failed save is an error.
  const { error: saveError } = await supabaseAdmin
    .from('integrations')
    .update({
      access_token: lock(token.access_token),
      refresh_token: lock(token.refresh_token),
      token_expires_at: new Date(Date.now() + token.expires_in * 1000).toISOString(),
    })
    .eq('id', row.id);
  if (saveError) throw new Error(`Could not save the renewed QuickBooks sign-in: ${saveError.message}`);
  return { ...now, access_token: token.access_token, refresh_token: token.refresh_token };
}
