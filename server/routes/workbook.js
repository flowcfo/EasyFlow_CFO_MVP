import { Router } from 'express';
import { authGuard } from '../middleware/authGuard.js';
import { partnerGuard, loadPartnerProfile, partnerClientAccess } from '../middleware/partnerGuard.js';
import {
  connectionStatus, copyTemplateTo, getSiteAndDrive, openSession, closeSession,
  writeRange, readRange, GraphError,
} from '../integrations/sharepoint/graph.js';
import {
  readClientScreen, SCREEN_NAMES, unitEconomicsOn, setUnitEconomicsOn, saveUnitEconomics,
} from '../workbook/clientWorkbooks.js';

/**
 * Workbook routes, mounted at /workbook.
 *   - A signed-in client reads their own numbers (stage 3).
 *   - The CFO reads a client's numbers and runs the connection checks (stage 2).
 */
const router = Router();
router.use(authGuard);

function sendGraphError(res, err, next) {
  if (err instanceof GraphError) {
    return res.status(err.status && err.status < 600 ? err.status : 500).json({ error: err.message, code: err.code });
  }
  return next(err);
}

// The signed-in client's own screens (Game Plan, Cash), read from their workbook.
for (const screen of SCREEN_NAMES) {
  router.get(`/${screen}`, async (req, res, next) => {
    try {
      res.json(await readClientScreen(req.user.id, screen));
    } catch (err) {
      sendGraphError(res, err, next);
    }
  });
}

// Which extra screens this person's menu shows.
router.get('/features', async (req, res, next) => {
  try {
    res.json({ unitEconomics: await unitEconomicsOn(req.user.id) });
  } catch (err) {
    next(err);
  }
});

// The client's own Unit Economics: only once their CFO has turned it on.
router.get('/unit-economics', async (req, res, next) => {
  try {
    if (!(await unitEconomicsOn(req.user.id))) return res.json({ off: true });
    res.json(await readClientScreen(req.user.id, 'unit-economics'));
  } catch (err) {
    sendGraphError(res, err, next);
  }
});

router.put('/unit-economics', async (req, res, next) => {
  try {
    if (!(await unitEconomicsOn(req.user.id))) return res.status(403).json({ error: 'This page is not turned on for you.' });
    res.json(await saveUnitEconomics(req.user.id, req.body?.months));
  } catch (err) {
    if (err.status && !(err instanceof GraphError)) return res.status(err.status).json({ error: err.message });
    sendGraphError(res, err, next);
  }
});

// ---------------------------------------------------------------- CFO only below
const cfo = Router();
cfo.use(partnerGuard);
cfo.use(loadPartnerProfile);

// A client's screens, for the CFO looking at that client.
for (const screen of SCREEN_NAMES) {
  cfo.get(`/client/:clientId/${screen}`, partnerClientAccess, async (req, res, next) => {
    try {
      res.json(await readClientScreen(req.params.clientId, screen));
    } catch (err) {
      sendGraphError(res, err, next);
    }
  });
}

cfo.get('/client/:clientId/unit-economics', partnerClientAccess, async (req, res, next) => {
  try {
    const [data, on] = await Promise.all([
      readClientScreen(req.params.clientId, 'unit-economics'),
      unitEconomicsOn(req.params.clientId),
    ]);
    res.json({ ...data, clientCanSee: on });
  } catch (err) {
    sendGraphError(res, err, next);
  }
});

cfo.put('/client/:clientId/unit-economics', partnerClientAccess, async (req, res, next) => {
  try {
    res.json(await saveUnitEconomics(req.params.clientId, req.body?.months));
  } catch (err) {
    if (err.status && !(err instanceof GraphError)) return res.status(err.status).json({ error: err.message });
    sendGraphError(res, err, next);
  }
});

cfo.put('/client/:clientId/unit-economics/switch', partnerClientAccess, async (req, res, next) => {
  try {
    res.json(await setUnitEconomicsOn(req.params.clientId, req.body?.on === true));
  } catch (err) {
    if (err.status && !(err instanceof GraphError)) return res.status(err.status).json({ error: err.message });
    sendGraphError(res, err, next);
  }
});

// Can the portal sign in to Microsoft, see the EasyFlow Clients site and find the template?
cfo.get('/status', async (_req, res, next) => {
  try {
    res.json(await connectionStatus());
  } catch (err) {
    sendGraphError(res, err, next);
  }
});

// Proof step 1: copy the master template into _Connection Test (never touches the master).
cfo.post('/test/copy', async (_req, res, next) => {
  try {
    const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '.');
    const copy = await copyTemplateTo('_Connection Test', `Connection test ${stamp}`);
    res.json(copy);
  } catch (err) {
    sendGraphError(res, err, next);
  }
});

// Proof step 2: write two inputs into the test copy and read the recalculated answer.
// ASSUMPTIONS!B22 = customer hourly rate, B23 = highest loaded employee rate,
// B24 = price-to-labor ratio, a formula (=B22/B23) the workbook recalculates.
cfo.post('/test/write-read', async (req, res, next) => {
  const { itemId } = req.body || {};
  if (!itemId) return res.status(400).json({ error: 'itemId from the copy step is required' });
  let sessionId = null;
  let driveId = null;
  try {
    ({ driveId } = await getSiteAndDrive());
    sessionId = await openSession(driveId, itemId, { persist: true });

    const before = await readRange(driveId, itemId, 'ASSUMPTIONS', 'B22:B24', sessionId);
    await writeRange(driveId, itemId, 'ASSUMPTIONS', 'B3', [['Portal Connection Test Co']], sessionId);
    await writeRange(driveId, itemId, 'ASSUMPTIONS', 'B22:B23', [[150], [40]], sessionId);
    const after = await readRange(driveId, itemId, 'ASSUMPTIONS', 'B22:B24', sessionId);
    const name = await readRange(driveId, itemId, 'ASSUMPTIONS', 'B3', sessionId);

    const ratio = Number(after.values?.[2]?.[0]);
    res.json({
      before: { hourlyRate: before.values?.[0]?.[0], employeeRate: before.values?.[1]?.[0], ratio: before.values?.[2]?.[0] },
      after: { hourlyRate: after.values?.[0]?.[0], employeeRate: after.values?.[1]?.[0], ratio, ratioText: after.text?.[2]?.[0] },
      businessName: name.values?.[0]?.[0],
      recalculated: Math.abs(ratio - 150 / 40) < 0.0001,
    });
  } catch (err) {
    sendGraphError(res, err, next);
  } finally {
    if (driveId && sessionId) await closeSession(driveId, itemId, sessionId);
  }
});

router.use(cfo);

export default router;
