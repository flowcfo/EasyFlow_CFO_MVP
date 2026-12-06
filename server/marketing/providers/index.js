import hubspot from './hubspot.js';
import salesforce from './salesforce.js';
import gohighlevel from './gohighlevel.js';
import googleAds from './google_ads.js';
import metaAds from './meta_ads.js';
import linkedinAds from './linkedin_ads.js';

/** Every live marketing source. Files with no connection (custom CRMs, other ad sites) come in as uploads instead. */
export const PROVIDERS = [hubspot, salesforce, gohighlevel, googleAds, metaAds, linkedinAds];

export const providerById = (id) => PROVIDERS.find((p) => p.id === id) || null;
