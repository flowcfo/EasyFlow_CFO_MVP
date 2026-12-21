/**
 * Each client's own copy of the Profit System workbook (stage 3).
 *
 * The workbook lives on the EasyFlow Clients SharePoint site, one folder per client.
 * The client_workbooks table remembers which file belongs to which client.
 */
import { supabaseAdmin } from '../db/supabase.js';
import {
  isConfigured, copyTemplateTo, findTemplate, findWorkbookInFolder, openSession, closeSession, writeRange, readRanges, GraphError,
} from '../integrations/sharepoint/graph.js';
import { GAME_PLAN_RANGES, buildGamePlan } from './gamePlan.js';
import { CASH_RANGES, buildCash } from './cash.js';
import { TRENDS_RANGES, buildTrends } from './trends.js';
import { UNIT_ECONOMICS_RANGES, buildUnitEconomics, unitEconomicsWrites } from './unitEconomics.js';

/** The workbook row for a client, or null. Also null (not an error) if the table is not there yet. */
export async function getClientWorkbook(clientUserId) {
  const { data, error } = await supabaseAdmin
    .from('client_workbooks')
    .select('*')
    .eq('client_user_id', clientUserId)
    .maybeSingle();
  if (error) return null;
  return data || null;
}

/** Workbook rows for all of a partner's clients, keyed by client user id. */
export async function getPartnerWorkbooks(partnerId) {
  const { data, error } = await supabaseAdmin
    .from('client_workbooks')
    .select('client_user_id, web_url, folder_url, file_name, created_at, client_can_open')
    .eq('partner_id', partnerId);
  if (error) return new Map();
  return new Map((data || []).map((w) => [w.client_user_id, w]));
}

/** What the CFO sees about a client's workbook. Never includes ids the browser does not need. */
export function publicWorkbook(row) {
  if (!row) return null;
  return {
    file_name: row.file_name,
    web_url: row.web_url,
    folder_url: row.folder_url,
    created_at: row.created_at,
    client_can_open: row.client_can_open,
  };
}

/**
 * Make sure this client has a workbook: if not, copy the template into the client's
 * folder, put the business name on it, and remember the file. Safe to call twice.
 * Returns { workbook, created }.
 */
export async function ensureClientWorkbook(partnerId, clientRecord) {
  const existing = await getClientWorkbook(clientRecord.client_user_id);
  if (existing) return { workbook: existing, created: false };

  if (!isConfigured()) {
    throw new GraphError('The Microsoft connection is not set up, so a workbook cannot be created yet.', 503, 'not_configured');
  }

  const business = (clientRecord.business_name || clientRecord.client_name || 'Client').trim();
  const fileName = `${business} - Profit System`;
  const template = await findTemplate();
  // If an earlier try already made the copy (and then ran out of time), use that one.
  const already = await findWorkbookInFolder(business, fileName);
  const copy = already || await copyTemplateTo(business, fileName);

  const { data, error } = await supabaseAdmin
    .from('client_workbooks')
    .insert({
      client_user_id: clientRecord.client_user_id,
      partner_id: partnerId,
      drive_id: copy.driveId,
      item_id: copy.itemId,
      folder_id: copy.folderId,
      file_name: copy.name,
      web_url: copy.webUrl,
      folder_url: copy.folderUrl,
      template_name: template.name,
      template_modified: template.lastModifiedDateTime || null,
    })
    .select()
    .single();
  if (error) {
    throw new Error(`The workbook was copied to SharePoint (${copy.name}) but could not be saved to the client record: ${error.message}`);
  }

  // Last, put the business name on a new workbook. Not worth failing over: it can be typed in.
  if (!already) {
    let sessionId = null;
    try {
      sessionId = await openSession(copy.driveId, copy.itemId, { persist: true });
      await writeRange(copy.driveId, copy.itemId, 'ASSUMPTIONS', 'B3', [[business]], sessionId);
    } catch {
      // leave the name for later
    } finally {
      await closeSession(copy.driveId, copy.itemId, sessionId);
    }
  }
  return { workbook: data, created: !already };
}

/**
 * The screens that read a client's workbook. Each has the ranges it needs and a pure
 * function that turns those cells into what the screen shows.
 */
const SCREENS = {
  'game-plan': { ranges: GAME_PLAN_RANGES, build: buildGamePlan },
  cash: { ranges: CASH_RANGES, build: buildCash },
  // needsTab: a workbook made before this tab existed answers 'outdated', not an error
  trends: { ranges: TRENDS_RANGES, build: buildTrends, needsTab: 'TRENDS' },
};
export const SCREEN_NAMES = Object.keys(SCREENS);
// Not in SCREEN_NAMES: clients only see it when their CFO turns it on, so it has its own routes.
SCREENS['unit-economics'] = { ranges: UNIT_ECONOMICS_RANGES, build: buildUnitEconomics };

/**
 * One screen for a client, read live from their workbook. If Excel cannot be reached,
 * the last good read is returned and marked stale.
 * Returns { linked: false } when the client has no workbook yet.
 */
export async function readClientScreen(clientUserId, screen) {
  const def = SCREENS[screen];
  if (!def) throw Object.assign(new Error('Unknown screen'), { status: 404 });
  const wb = await getClientWorkbook(clientUserId);
  if (!wb) return { linked: false };

  const saved = wb.screen_cache?.[screen]
    || (screen === 'game-plan' && wb.game_plan_cache ? { plan: wb.game_plan_cache, readAt: wb.game_plan_cached_at } : null);
  try {
    const list = Object.entries(def.ranges).map(([key, r]) => ({ key, ...r }));
    const values = await readRanges(wb.drive_id, wb.item_id, list);
    const plan = def.build(values);
    if (plan.outdated) return { linked: true, outdated: true };
    const readAt = new Date().toISOString();
    // Saving the last good read is a convenience: never fail the screen over it.
    const { error } = await supabaseAdmin
      .from('client_workbooks')
      .update({ screen_cache: { ...(wb.screen_cache || {}), [screen]: { plan, readAt } } })
      .eq('id', wb.id);
    if (error && screen === 'game-plan') {
      await supabaseAdmin.from('client_workbooks').update({ game_plan_cache: plan, game_plan_cached_at: readAt }).eq('id', wb.id);
    }
    return { linked: true, stale: false, readAt, plan };
  } catch (err) {
    if (saved) return { linked: true, stale: true, readAt: saved.readAt, plan: saved.plan, error: err.message };
    if (def.needsTab && (err.status === 404 || err.code === 'ItemNotFound')) return { linked: true, outdated: true };
    throw err;
  }
}

export const readClientGamePlan = (clientUserId) => readClientScreen(clientUserId, 'game-plan');

/** Has the CFO turned Unit Economics on for this client? Off until they do. */
export async function unitEconomicsOn(clientUserId) {
  const wb = await getClientWorkbook(clientUserId);
  return wb?.unit_economics_on === true;
}

export async function setUnitEconomicsOn(clientUserId, on) {
  const wb = await getClientWorkbook(clientUserId);
  if (!wb) throw Object.assign(new Error('This client has no workbook yet.'), { status: 409 });
  const { error } = await supabaseAdmin.from('client_workbooks').update({ unit_economics_on: on === true }).eq('id', wb.id);
  if (error) throw new Error(`Could not save the switch: ${error.message}`);
  return { on: on === true };
}

/** Write leads, new customers and their revenue into the client's workbook. */
export async function saveUnitEconomics(clientUserId, entries) {
  const wb = await getClientWorkbook(clientUserId);
  if (!wb) throw Object.assign(new Error('This client has no workbook yet.'), { status: 409 });
  const list = ['labels', 'dates', 'closed'].map((key) => ({ key, ...UNIT_ECONOMICS_RANGES[key] }));
  const writes = unitEconomicsWrites(await readRanges(wb.drive_id, wb.item_id, list), entries);
  let sessionId = null;
  try {
    sessionId = await openSession(wb.drive_id, wb.item_id, { persist: true });
    for (const w of writes) await writeRange(wb.drive_id, wb.item_id, w.sheet, w.address, w.values, sessionId);
  } finally {
    await closeSession(wb.drive_id, wb.item_id, sessionId);
  }
  return { saved: writes.length };
}
