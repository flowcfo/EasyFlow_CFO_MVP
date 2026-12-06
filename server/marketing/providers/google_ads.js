import { MarketingError } from '../shape.js';

/**
 * Google Ads: spend, impressions and clicks, read only.
 * Placeholder until the real calls are written. See README.md in this folder for the shape.
 */
const notBuilt = () => { throw new MarketingError('The Google Ads connection is not built yet.', 501, 'not_built'); };

export default {
  id: 'google_ads',
  label: 'Google Ads',
  kind: 'ads',
  env: ['GOOGLE_ADS_CLIENT_ID', 'GOOGLE_ADS_CLIENT_SECRET', 'GOOGLE_ADS_DEVELOPER_TOKEN'],
  built: false,
  authorizeUrl: notBuilt,
  exchangeCode: notBuilt,
  refresh: notBuilt,
  pull: notBuilt,
};
