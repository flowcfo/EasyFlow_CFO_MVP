import { MarketingError } from '../shape.js';

/**
 * HubSpot: leads and won deals, read only.
 * Placeholder until the real calls are written. See README.md in this folder for the shape.
 */
const notBuilt = () => { throw new MarketingError('The HubSpot connection is not built yet.', 501, 'not_built'); };

export default {
  id: 'hubspot',
  label: 'HubSpot',
  kind: 'crm',
  env: ['HUBSPOT_CLIENT_ID', 'HUBSPOT_CLIENT_SECRET'],
  built: false,
  authorizeUrl: notBuilt,
  exchangeCode: notBuilt,
  refresh: notBuilt,
  pull: notBuilt,
};
