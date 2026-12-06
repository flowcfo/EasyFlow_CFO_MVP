import { MarketingError } from '../shape.js';

/**
 * LinkedIn Ads: spend, impressions and clicks, read only.
 * Placeholder until the real calls are written. See README.md in this folder for the shape.
 */
const notBuilt = () => { throw new MarketingError('The LinkedIn Ads connection is not built yet.', 501, 'not_built'); };

export default {
  id: 'linkedin_ads',
  label: 'LinkedIn Ads',
  kind: 'ads',
  env: ['LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET'],
  built: false,
  authorizeUrl: notBuilt,
  exchangeCode: notBuilt,
  refresh: notBuilt,
  pull: notBuilt,
};
