import { inRange, monthsBetween } from './shape.js';
import { matchDeals, rootOf } from './match.js';

/**
 * Spend → leads → won → invoiced → collected, by channel and month.
 *
 * Method, said on the page too:
 * - A lead's channel is its CRM lead source, put into a channel by the client's channel list.
 * - Ad spend counts toward the channel its platform is mapped to.
 * - A QuickBooks customer gets the channel of its earliest won deal that is matched to it. Its invoices and
 *   payments dated on or after that lead was created count toward that channel. Everything else in the books
 *   shows as "Not from tracked leads", so invoiced and collected always tie to QuickBooks.
 * - These are attributed numbers, not proof that the channel caused the sale.
 */

export const NOT_TRACKED = 'Not from tracked leads';

const GUESSES = [
  [/^google_ads$|google|adwords|paid[ _]search|ppc|\bcpc\b/i, 'Google Ads'],
  [/^meta_ads$|facebook|instagram|\bmeta\b|\bfb\b|\big\b/i, 'Meta Ads'],
  [/^linkedin_ads$|linkedin/i, 'LinkedIn Ads'],
  [/referr|word of mouth/i, 'Referral'],
  [/paid[ _]social/i, 'Paid social'],
  [/partner/i, 'Partner'],
  [/organic|seo/i, 'Organic search'],
  [/e-?mail/i, 'Email'],
  [/direct/i, 'Direct'],
  [/event|trade ?show|seminar|webinar/i, 'Events'],
];

/** The channel for a spend source or lead source: the client's choice, else a guess, else the name as it is. */
export function channelFor(kind, name, map = {}) {
  const key = `${kind}:${name}`;
  if (map[key]) return { channel: map[key], how: 'chosen' };
  const hit = GUESSES.find(([re]) => re.test(name));
  return hit ? { channel: hit[1], how: 'guessed' } : { channel: name || 'Unknown', how: 'unmapped' };
}

const r2 = (n) => Math.round(n * 100) / 100;
const ratio = (a, b) => (b > 0 ? r2(a / b) : null);
/** No spend means no cost per lead to show, not $0. */
const perLead = (spend, leads) => (spend > 0 ? ratio(spend, leads) : null);
const blank = () => ({ spend: 0, impressions: 0, clicks: 0, leads: 0, won: 0, booked: 0, invoiced: 0, collected: 0 });
const addInto = (a, b) => { for (const k of Object.keys(a)) a[k] = r2(a[k] + (b[k] || 0)); return a; };

export function buildReport({ range, spend = [], leads = [], sales = null, settings = {}, problems = [] }) {
  const map = settings.channel_map || {};
  const months = monthsBetween(range.start, range.end);
  const cells = new Map(); // channel -> month -> totals
  const cell = (channel, month) => {
    if (!cells.has(channel)) cells.set(channel, new Map());
    const row = cells.get(channel);
    if (!row.has(month)) row.set(month, blank());
    return row.get(month);
  };
  const names = new Map(); // `${kind}:${name}` -> { kind, name, channel, how, rows }
  const note = (kind, name) => {
    const k = `${kind}:${name}`;
    if (!names.has(k)) names.set(k, { kind, name, ...channelFor(kind, name, map), rows: 0 });
    const n = names.get(k);
    n.rows += 1;
    return n.channel;
  };

  for (const s of spend) {
    if (!inRange(`${s.month}-01`, { start: `${range.start.slice(0, 7)}-01`, end: range.end })) continue;
    const c = cell(note('spend', s.source), s.month);
    c.spend = r2(c.spend + s.spend);
    c.impressions += s.impressions;
    c.clicks += s.clicks;
  }
  for (const l of leads) {
    const ch = note('lead', l.lead_source);
    if (inRange(l.created, range)) cell(ch, l.created.slice(0, 7)).leads += 1;
    if (l.won && inRange(l.won_date, range)) {
      const c = cell(ch, l.won_date.slice(0, 7));
      c.won += 1;
      c.booked = r2(c.booked + l.amount);
    }
  }

  // Follow won deals to QuickBooks.
  let matches = [];
  if (sales) {
    const won = leads.filter((l) => l.won);
    matches = matchDeals(won, sales, settings.match_choices || {});
    const root = rootOf(sales.customers);
    const owner = new Map(); // root customer -> { channel, from }
    for (const m of matches) {
      if (!m.customer) continue;
      const ch = channelFor('lead', m.lead.lead_source, map).channel;
      const was = owner.get(m.customer);
      if (!was || m.lead.created < was.from) owner.set(m.customer, { channel: ch, from: m.lead.created });
    }
    const credit = (field) => (t) => {
      if (!inRange(t.date, range)) return;
      const o = owner.get(root(t.customer));
      const ch = o && t.date >= o.from ? o.channel : NOT_TRACKED;
      const c = cell(ch, t.date.slice(0, 7));
      c[field] = r2(c[field] + t.amount);
    };
    sales.invoiced.forEach(credit('invoiced'));
    sales.collected.forEach(credit('collected'));
  }

  const gm = Number(settings.gross_margin_pct);
  const hasGm = Number.isFinite(gm) && gm > 0 && gm <= 100;
  const channels = [...cells.entries()].map(([channel, byMonth]) => {
    const total = blank();
    const monthly = months.map((month) => {
      const c = byMonth.get(month) || blank();
      addInto(total, c);
      return { month, ...c };
    });
    return {
      channel,
      monthly,
      total: {
        ...total,
        cost_per_lead: perLead(total.spend, total.leads),
        close_rate: ratio(total.won, total.leads),
        collected_per_dollar: ratio(total.collected, total.spend),
        gross_margin_per_dollar: hasGm ? ratio((total.collected * gm) / 100, total.spend) : null,
      },
    };
  }).sort((a, b) => (a.channel === NOT_TRACKED) - (b.channel === NOT_TRACKED) || b.total.spend - a.total.spend || b.total.collected - a.total.collected);

  const all = channels.reduce((t, c) => addInto(t, c.total), blank());
  const sum = (list) => r2(list.reduce((s, m) => s + m.lead.amount, 0));
  const by = (status) => matches.filter((m) => m.status === status);
  return {
    range,
    months,
    channels,
    totals: { ...all, cost_per_lead: perLead(all.spend, all.leads), collected_per_dollar: ratio(all.collected, all.spend) },
    gross_margin_pct: hasGm ? gm : null,
    names: [...names.values()].sort((a, b) => (a.how === 'chosen') - (b.how === 'chosen') || b.rows - a.rows),
    matching: sales ? {
      matched: { count: by('matched').length + by('chosen').length, booked: sum([...by('matched'), ...by('chosen')]) },
      review: [...by('ambiguous'), ...by('unmatched')].map((m) => ({
        key: m.key, status: m.status, company: m.lead.company, email: m.lead.email, won_date: m.lead.won_date, amount: m.lead.amount, candidates: m.candidates,
      })),
      excluded: { count: by('excluded').length, booked: sum(by('excluded')) },
      customers: sales.customers.filter((c) => !c.parent).map((c) => ({ id: c.id, name: c.name, company: c.company })),
    } : null,
    problems,
    method: 'Channel = the CRM lead source, sorted by the channel list. A QuickBooks customer takes the channel of its earliest matched won deal; its invoices and payments from that lead\'s first date on count there. Everything else is "Not from tracked leads", so invoiced and collected tie to QuickBooks. Attributed, not proof of cause.',
  };
}
