import { Router } from 'express';
import { authGuard } from '../middleware/authGuard.js';
import { partnerGuard, loadPartnerProfile, partnerClientAccess } from '../middleware/partnerGuard.js';
import { getAuthorizationUrl, getIntegrationStatus, revokeTokens } from '../integrations/qbo/auth.js';
import { pullDetail, pullMonthly, companyName } from '../integrations/qbo/puller.js';
import { isConfigured, isSandbox, QuickBooksError } from '../integrations/qbo/api.js';

/**
 * CFO only, one client at a time, mounted at /quickbooks. Reads a client's QuickBooks for the books sorter.
 * Reports pass straight through to the browser. Nothing from the books is saved here, and nothing is ever written to QuickBooks.
 * Intuit sends people back to /integrations/qbo/callback.
 */
const router = Router();
router.use(authGuard, partnerGuard, loadPartnerProfile);

const handle = (fn) => async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await fn(req));
  } catch (err) {
    if (err instanceof QuickBooksError) return res.status(err.status).json({ error: err.message, code: err.code });
    next(err);
  }
};

export function readRange(query) {
  const day = (v) => {
    const s = String(v || '');
    const t = /^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(`${s}T00:00:00Z`) : NaN;
    return Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== s ? null : t;
  };
  const from = day(query.start);
  const to = day(query.end);
  if (from == null || to == null || from >= to || to - from > 400 * 864e5) throw new QuickBooksError('Pick a start and end date within about a year.', 400);
  return { start: query.start, end: query.end, basis: query.basis === 'Cash' ? 'Cash' : 'Accrual' };
}

router.get('/:clientId', partnerClientAccess, handle(async (req) => {
  const base = { configured: isConfigured(), sandbox: isSandbox() };
  if (!base.configured) return { ...base, connected: false };
  const status = await getIntegrationStatus(req.params.clientId);
  if (!status.connected) return { ...base, connected: false };
  try {
    return { ...base, connected: true, company: await companyName(req.params.clientId), last_pulled_at: status.last_pulled_at };
  } catch (err) {
    if (err instanceof QuickBooksError) return { ...base, connected: err.code !== 'reconnect', problem: err.message };
    throw err;
  }
}));

router.post('/:clientId/connect', partnerClientAccess, handle(async (req) => ({ url: await getAuthorizationUrl(req.params.clientId) })));
router.get('/:clientId/detail', partnerClientAccess, handle((req) => pullDetail(req.params.clientId, readRange(req.query))));
router.get('/:clientId/monthly', partnerClientAccess, handle((req) => pullMonthly(req.params.clientId, readRange(req.query))));
router.delete('/:clientId', partnerClientAccess, handle((req) => revokeTokens(req.params.clientId)));

export default router;
