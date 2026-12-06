import { MarketingError } from '../shape.js';

/**
 * Salesforce: leads and won deals, read only.
 * Placeholder until the real calls are written. See README.md in this folder for the shape.
 */
const notBuilt = () => { throw new MarketingError('The Salesforce connection is not built yet.', 501, 'not_built'); };

export default {
  id: 'salesforce',
  label: 'Salesforce',
  kind: 'crm',
  env: ['SALESFORCE_CLIENT_ID', 'SALESFORCE_CLIENT_SECRET'],
  built: false,
  authorizeUrl: notBuilt,
  exchangeCode: notBuilt,
  refresh: notBuilt,
  pull: notBuilt,
};
