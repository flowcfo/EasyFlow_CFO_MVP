/**
 * Match won deals from the CRM to customers in QuickBooks, so sales can be followed to cash.
 * Email first, then company name. More than one possible customer is never guessed: it goes to the review list.
 * A CFO's choice (match_choices) always wins: a customer id, or 'none' to leave the deal out.
 */

const SUFFIXES = /\b(incorporated|inc|llc|l\.l\.c|ltd|limited|co|corp|corporation|company|pllc|pc|lp|llp|the)\b/g;
export const plainName = (s) => String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9 ]+/g, ' ').replace(SUFFIXES, ' ').replace(/\s+/g, ' ').trim();

export const dealKey = (lead) => `${lead.source}:${lead.id}`;

/** Sub-customers (jobs) roll up to the top customer. */
export function rootOf(customers) {
  const byId = new Map(customers.map((c) => [c.id, c]));
  return (id) => {
    let c = byId.get(id);
    for (let hops = 0; c?.parent && byId.has(c.parent) && hops < 10; hops += 1) c = byId.get(c.parent);
    return c?.id || id;
  };
}

export function matchDeals(wonLeads, sales, choices = {}) {
  const root = rootOf(sales.customers);
  const byEmail = new Map();
  const byName = new Map();
  const add = (map, key, id) => {
    if (!key) return;
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(root(id));
  };
  for (const c of sales.customers) {
    add(byEmail, c.email, c.id);
    add(byName, plainName(c.company), c.id);
    add(byName, plainName(c.name), c.id);
  }
  for (const i of sales.invoiced) add(byEmail, i.email, i.customer);
  const known = new Set(sales.customers.map((c) => root(c.id)));

  return wonLeads.map((lead) => {
    const key = dealKey(lead);
    const chosen = choices[key];
    if (chosen === 'none') return { key, lead, status: 'excluded', customer: null, candidates: [] };
    if (chosen && known.has(root(chosen))) return { key, lead, status: 'chosen', customer: root(chosen), candidates: [] };

    const email = byEmail.get(lead.email);
    const name = byName.get(plainName(lead.company));
    const found = email?.size ? email : name;
    if (found?.size === 1) return { key, lead, status: 'matched', customer: [...found][0], candidates: [], by: email?.size ? 'email' : 'name' };
    if (found?.size > 1) return { key, lead, status: 'ambiguous', customer: null, candidates: [...found] };
    return { key, lead, status: 'unmatched', customer: null, candidates: [] };
  });
}
