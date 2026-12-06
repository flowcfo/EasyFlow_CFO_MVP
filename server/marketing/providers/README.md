# Marketing sources: one file each

Every source is one file here that exports a default object with this shape. The shared code
(`../connections.js`) does everything else: the single-use state, storing keys encrypted,
renewing keys, disconnecting, and the report. A source file never touches the database.

```js
export default {
  id: 'hubspot',              // also the integrations.provider value
  label: 'HubSpot',
  kind: 'crm',                // 'crm' gives lead rows, 'ads' gives spend rows (see ../shape.js)
  env: ['HUBSPOT_CLIENT_ID', 'HUBSPOT_CLIENT_SECRET'], // all must be set for the source to show as ready
  built: true,                // false until the real calls are written

  // Where to send the CFO or client to click Allow. Ask only for READ scopes.
  authorizeUrl({ state, redirectUri }) { return 'https://...'; },

  // After Allow. `query` is the callback's query string as an object.
  // account_id = which account inside the source (ad account, Salesforce instance URL, location id...).
  async exchangeCode({ query, redirectUri }) { return { access_token, refresh_token, expires_in, account_id }; },

  // Renew. Return null refresh_token to keep the old one. Throw MarketingError(..., 409, 'reconnect') when it is dead.
  async refresh({ refresh_token, account_id }) { return { access_token, refresh_token, expires_in }; },

  // Read only. range = { start: 'YYYY-MM-DD', end: 'YYYY-MM-DD' }.
  // Return { spend: [...] } for ads or { leads: [...] } for a CRM, rows built with spendRow / leadRow from ../shape.js.
  // A 401 from the source: throw MarketingError('...', 409, 'reconnect') and the shared code renews once and retries.
  async pull({ access_token, account_id }, range) { return { leads: [] }; },

  // Optional: tell the source to forget the keys. Return true when it confirmed.
  async revoke({ access_token, refresh_token, account_id }) { return true; },
};
```

Rules for every source:
- **Read only.** Never call anything that creates, changes or deletes in the client's account.
- Use `fetch` with a timeout (`AbortSignal.timeout(20000)`); turn failures into `MarketingError` with a plain message.
- Never log keys, names, emails or amounts. Log the source's request id and error code only.
- Page through results until done; stop at a sane cap (for example 50,000 rows) and say so in the error.
- Tests use a stand-in for the source (replace `globalThis.fetch`), never the real service.
