import { Router } from 'express';
import { authGuard } from '../middleware/authGuard.js';
import { partnerGuard, loadPartnerProfile, partnerClientAccess } from '../middleware/partnerGuard.js';
import { supabaseAdmin } from '../db/supabase.js';
import { PROVIDERS } from '../marketing/providers/index.js';
import { isConfigured, startConnect, finishConnect, connectedSources, pullSource, disconnect, getProvider } from '../marketing/connections.js';
import { saveUpload, listUploads, uploadedRows, removeUpload } from '../marketing/uploads.js';
import { pullSales } from '../marketing/qboSales.js';
import { buildReport } from '../marketing/report.js';
import { MarketingError } from '../marketing/shape.js';
import { QuickBooksError } from '../integrations/qbo/api.js';
import { getIntegrationStatus } from '../integrations/qbo/auth.js';
import { readRange } from './quickbooks.js';

/**
 * CFO only, one client at a time, mounted at /marketing. Reads a client's ad platforms, CRM and QuickBooks,
 * READ ONLY, and follows spend to leads, won sales, invoiced and collected by channel.
 * What is read is not saved; only the keys (encrypted), uploaded files (encrypted) and the client's choices are.
 * Sources send people back to /integrations/marketing/:provider/callback (callbackRouter below).
 */
const router = Router();
router.use(authGuard, partnerGuard, loadPartnerProfile);

const handle = (fn) => async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await fn(req));
  } catch (err) {
    if (err instanceof MarketingError || err instanceof QuickBooksError) return res.status(err.status).json({ error: err.message, code: err.code });
    next(err);
  }
};

async function readSettings(clientId) {
  const { data, error } = await supabaseAdmin.from('marketing_settings')
    .select('channel_map, match_choices, gross_margin_pct, updated_at').eq('client_user_id', clientId).maybeSingle();
  if (error) throw new Error(`Could not read the marketing settings: ${error.message}`);
  return data || { channel_map: {}, match_choices: {}, gross_margin_pct: null };
}

const cleanMap = (m, maxKey = 200, maxVal = 120) => Object.fromEntries(
  Object.entries(m && typeof m === 'object' && !Array.isArray(m) ? m : {})
    .filter(([k, v]) => typeof k === 'string' && typeof v === 'string' && k.length <= maxKey && v.trim() && v.length <= maxVal)
    .slice(0, 2000)
    .map(([k, v]) => [k, v.trim()]),
);

/** Every source, and whether this client has it connected. */
router.get('/:clientId', partnerClientAccess, handle(async (req) => {
  const connected = await connectedSources(req.params.clientId);
  const qbo = await getIntegrationStatus(req.params.clientId);
  return {
    sources: PROVIDERS.map((p) => ({
      id: p.id,
      label: p.label,
      kind: p.kind,
      built: Boolean(p.built),
      configured: isConfigured(p),
      connected: connected.has(p.id),
      last_pulled_at: connected.get(p.id)?.last_pulled_at || null,
      pull_status: connected.get(p.id)?.pull_status || null,
    })),
    quickbooks: { connected: qbo.connected },
    uploads: await listUploads(req.params.clientId),
    settings: await readSettings(req.params.clientId),
  };
}));

router.post('/:clientId/sources/:provider/connect', partnerClientAccess, handle(async (req) => ({ url: await startConnect(req.params.provider, req.params.clientId) })));
router.delete('/:clientId/sources/:provider', partnerClientAccess, handle((req) => disconnect(req.params.provider, req.params.clientId)));

router.post('/:clientId/uploads', partnerClientAccess, handle((req) => saveUpload(req.params.clientId, req.user.id, {
  kind: req.body?.kind, source: req.body?.source, filename: req.body?.filename, fileBase64: req.body?.file_base64,
})));
router.delete('/:clientId/uploads/:uploadId', partnerClientAccess, handle((req) => removeUpload(req.params.clientId, req.params.uploadId)));

router.put('/:clientId/settings', partnerClientAccess, handle(async (req) => {
  const b = req.body || {};
  const gm = b.gross_margin_pct === null || b.gross_margin_pct === '' || b.gross_margin_pct === undefined ? null : Number(b.gross_margin_pct);
  if (gm !== null && !(gm > 0 && gm <= 100)) throw new MarketingError('Gross margin must be a percent between 0 and 100.', 400);
  const row = {
    client_user_id: req.params.clientId,
    channel_map: cleanMap(b.channel_map),
    match_choices: cleanMap(b.match_choices, 300, 64),
    gross_margin_pct: gm,
    updated_by: req.user.id,
    updated_at: new Date().toISOString(),
  };
  const { error } = await supabaseAdmin.from('marketing_settings').upsert(row, { onConflict: 'client_user_id' });
  if (error) throw new Error(`Could not save the marketing settings: ${error.message}`);
  return readSettings(req.params.clientId);
}));

/** The report. One source failing does not stop the others: it is listed under problems. */
router.get('/:clientId/report', partnerClientAccess, handle(async (req) => {
  const clientId = req.params.clientId;
  const { start, end } = readRange(req.query);
  const range = { start, end };
  const connected = await connectedSources(clientId);
  const problems = [];
  const spend = [];
  const leads = [];

  const live = PROVIDERS.filter((p) => connected.has(p.id) && p.built);
  const results = await Promise.allSettled(live.map((p) => pullSource(p.id, clientId, range)));
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') {
      spend.push(...r.value.spend);
      leads.push(...r.value.leads);
    } else {
      problems.push({ source: live[i].label, error: r.reason?.message || 'Could not read it.', reconnect: r.reason?.code === 'reconnect' });
    }
  });

  const files = await uploadedRows(clientId);
  spend.push(...files.spend);
  leads.push(...files.leads);

  let sales = null;
  if ((await getIntegrationStatus(clientId)).connected) {
    try {
      sales = await pullSales(clientId, range);
    } catch (err) {
      problems.push({ source: 'QuickBooks', error: err.message || 'Could not read it.', reconnect: err.code === 'reconnect' });
    }
  } else {
    problems.push({ source: 'QuickBooks', error: 'Not connected, so won sales cannot be followed to invoices and cash.', reconnect: true });
  }

  return buildReport({ range, spend, leads, sales, settings: await readSettings(clientId), problems });
}));

export default router;

/** Public: where each source sends people back after Allow. The single-use state says which client it was. */
export const callbackRouter = Router();
callbackRouter.get('/:provider/callback', async (req, res) => {
  const portal = (process.env.FRONTEND_URL || 'http://localhost:5173').split(',')[0].trim().replace(/\/+$/, '');
  let label = 'The source';
  try {
    label = getProvider(req.params.provider).label;
    await finishConnect(req.params.provider, req.query);
    // Something after the ? keeps Netlify from copying the one-time code onto the page's address.
    res.redirect(`${portal}/marketing-connected.html?done=1&source=${encodeURIComponent(label)}`);
  } catch (err) {
    console.warn(`Marketing connection failed (${req.params.provider}): ${err.message}`);
    res.redirect(`${portal}/marketing-connected.html?failed=1&source=${encodeURIComponent(label)}`);
  }
});
