import { MarketingError } from '../shape.js';

/**
 * GoHighLevel: leads and won deals, read only.
 * Placeholder until the real calls are written. See README.md in this folder for the shape.
 */
const notBuilt = () => { throw new MarketingError('The GoHighLevel connection is not built yet.', 501, 'not_built'); };

export default {
  id: 'gohighlevel',
  label: 'GoHighLevel',
  kind: 'crm',
  env: ['GHL_CLIENT_ID', 'GHL_CLIENT_SECRET'],
  built: false,
  authorizeUrl: notBuilt,
  exchangeCode: notBuilt,
  refresh: notBuilt,
  pull: notBuilt,
};
