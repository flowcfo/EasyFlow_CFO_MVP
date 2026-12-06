import { MarketingError } from '../shape.js';

/**
 * Meta Ads: spend, impressions and clicks, read only.
 * Placeholder until the real calls are written. See README.md in this folder for the shape.
 */
const notBuilt = () => { throw new MarketingError('The Meta Ads connection is not built yet.', 501, 'not_built'); };

export default {
  id: 'meta_ads',
  label: 'Meta Ads',
  kind: 'ads',
  env: ['META_APP_ID', 'META_APP_SECRET'],
  built: false,
  authorizeUrl: notBuilt,
  exchangeCode: notBuilt,
  refresh: notBuilt,
  pull: notBuilt,
};
