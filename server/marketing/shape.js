/**
 * The one shape every marketing source is turned into, so the report never cares where a row came from.
 *
 * Spend row (ad platforms, spend uploads):
 *   { source, account, campaign, month: 'YYYY-MM', spend, impressions, clicks }
 *   `source` is the platform ('google_ads', 'meta_ads', 'linkedin_ads' or an upload's name).
 *   The channel a spend row counts toward comes from the client's channel list, keyed by `source`.
 *
 * Lead row (CRMs, lead uploads), one per lead or deal:
 *   { source, id, created: 'YYYY-MM-DD', lead_source, company, email, won: true|false, won_date: 'YYYY-MM-DD'|null, amount }
 *   `lead_source` is the CRM's own words for where the lead came from (HubSpot "original source",
 *   Salesforce "Lead Source", GoHighLevel source/UTM). The channel comes from the client's channel list, keyed by it.
 *   `amount` is the booked sale when won (0 otherwise).
 */

export class MarketingError extends Error {
  constructor(message, status = 502, code = '') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const text = (v, max = 200) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const money = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
  const s = String(v ?? '').trim();
  if (!s) return 0;
  const neg = /^\(.*\)$/.test(s) || s.startsWith('-');
  const n = Number(s.replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? Math.round((neg ? -n : n) * 100) / 100 : 0;
};
const count = (v) => Math.max(0, Math.round(money(v)));

/** A date from a CRM, a sheet (Excel serial number) or text, as YYYY-MM-DD. Null when it is not a date. */
export function toDay(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    return new Date(Date.UTC(1899, 11, 30) + v * 864e5).toISOString().slice(0, 10);
  }
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  const s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  if (/^\d{4}-\d{2}$/.test(s)) return `${s}-01`;
  if (/^\d{12,13}$/.test(s)) return new Date(Number(s)).toISOString().slice(0, 10); // milliseconds (HubSpot)
  const us = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (us) {
    const y = us[3].length === 2 ? `20${us[3]}` : us[3];
    return `${y}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`;
  }
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t).toISOString().slice(0, 10);
}

export const toMonth = (v) => toDay(v)?.slice(0, 7) || null;

export function spendRow(r) {
  const month = toMonth(r.month ?? r.date);
  if (!month) return null;
  return {
    source: text(r.source, 80) || 'unknown',
    account: text(r.account, 120),
    campaign: text(r.campaign, 200),
    month,
    spend: money(r.spend),
    impressions: count(r.impressions),
    clicks: count(r.clicks),
  };
}

export function leadRow(r) {
  const created = toDay(r.created);
  if (!created) return null;
  const wonDate = toDay(r.won_date);
  const won = Boolean(r.won) || Boolean(wonDate);
  return {
    source: text(r.source, 80) || 'unknown',
    id: text(r.id, 120),
    created,
    lead_source: text(r.lead_source, 120) || 'Unknown',
    company: text(r.company, 200),
    email: text(r.email, 200).toLowerCase(),
    won,
    won_date: won ? (wonDate || created) : null,
    amount: won ? money(r.amount) : 0,
  };
}

/** Keep only rows inside the range (YYYY-MM-DD, both ends included). */
export const inRange = (day, { start, end }) => Boolean(day) && day >= start && day <= end;

/** The months from start to end, as YYYY-MM. */
export function monthsBetween(start, end) {
  const out = [];
  let [y, m] = start.slice(0, 7).split('-').map(Number);
  const [ey, em] = end.slice(0, 7).split('-').map(Number);
  while (y < ey || (y === ey && m <= em)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out;
}
