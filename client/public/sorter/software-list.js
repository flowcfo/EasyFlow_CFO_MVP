/* What each software tool does, so the sorter knows where its cost goes.
   group:
     work   = used to do or deliver client work            -> direct cost
     office = used to run the company                      -> management
     shared = everyone has a license                       -> split by counting people, else management
     trade  = client work only for the company types listed in "for", otherwise management
     ads    = ad spend sitting in a software account       -> marketing
     other  = not software at all (supplies, dues, news)   -> other operating expenses
   prices = US price per person per month (looked up Dec 4, 2026). Used only to estimate how many licenses a bill covers.
   check  = the name on the bill is not enough to be sure.
   The first match wins, so specific names come first. */
(function (root) {
  var t = [];
  function add(re, name, group, what, more) { t.push(Object.assign({ re: re, name: name, group: group, what: what }, more || {})); }

  add(/google\s*\*?\s*ads|adwords/i, 'Google Ads', 'ads', 'Ad spend, not software');
  add(/facebk|facebook|meta platforms|linkedin.*(ads|marketing)/i, 'Social media ads', 'ads', 'Ad spend, not software', { check: true });

  add(/\baws\b|amazon web|amzn.*(web|aws)/i, 'Amazon Web Services', 'work', 'Hosting that runs client work');
  add(/azure/i, 'Microsoft Azure', 'work', 'Hosting that runs client work');
  add(/google\s*\*?\s*cloud|\bgcp\b/i, 'Google Cloud', 'work', 'Hosting that runs client work');
  add(/vercel|netlify|heroku|digital\s?ocean|cloudflare|render\.com|linode|wp ?engine|kinsta|supabase|mongodb|snowflake|rackspace/i, null, 'work', 'Hosting and databases that run client work');
  add(/chatgpt/i, 'ChatGPT', 'shared', 'AI assistant people use day to day');
  add(/claude\.ai|claude (pro|team|max)/i, 'Claude', 'shared', 'AI assistant people use day to day');
  add(/openai|anthropic|pinecone|hugging ?face|eleven ?labs|replicate/i, null, 'work', 'AI usage that runs client work');
  add(/twilio|sendgrid/i, null, 'work', 'Messages sent as part of client work', { check: true });

  add(/github|gitlab|bitbucket|jetbrains|\bcursor\b|datadog|\bsentry\b|postman|docker|browserstack|circleci|new relic|launchdarkly/i, null, 'work', 'Used by developers to build client work');
  add(/atlassian|\bjira\b|\blinear\b/i, null, 'work', 'Tracks client projects', { check: true });
  add(/figma|invision/i, null, 'work', 'Used to design client work');
  add(/connectwise|ninja(one|rmm)|\bdatto\b|kaseya|autotask|n-able|sentinel ?one|huntress|pax8|halo ?psa|syncro|auvik|it ?glue|crowdstrike/i, null, 'trade', 'Runs or protects client systems', { for: ['tech'] });
  add(/semrush|ahrefs|supermetrics|shutterstock|istock|getty ?images|envato|buffer|later\.com|\bmoz\b|sprout social|hootsuite|agency ?analytics|whatconverts|callrail|canva|unbounce/i, null, 'trade', 'Marketing work', { for: ['agency'] });
  add(/adobe/i, 'Adobe', 'trade', 'Design work', { for: ['agency', 'tech'] });
  add(/autodesk|autocad|bluebeam|procore|buildertrend|jobtread|companycam|solidworks|planswift|eagleview/i, null, 'trade', 'Plans and runs jobs', { for: ['trades', 'services'] });
  add(/service ?titan|housecall|jobber|fieldedge|service ?fusion|fleetio|samsara/i, null, 'trade', 'Schedules and runs field jobs', { for: ['trades'], check: true });
  add(/lexis|westlaw|\bclio\b|\bcch\b|drake software|lacerte|proconnect/i, null, 'trade', 'Used to do client work', { for: ['services'] });

  add(/microsoft|msft|office ?365|\bm365\b|outlook/i, 'Microsoft 365', 'shared', 'Email and Office apps', { prices: [6, 7, 12.5, 14, 22], ambiguous: /^(microsoft( corporation)?|msft)[\s.*]*$/i });
  add(/google\s*\*?\s*(workspace|gsuite|g suite)|g ?suite|^google( llc)?$/i, 'Google Workspace', 'shared', 'Email and documents', { prices: [7, 8.4, 14, 16.8, 22, 26.4], ambiguous: /^google( llc)?$/i });
  add(/zoominfo|apollo\.io|sales ?navigator|outreach\.io|salesloft/i, null, 'office', 'Finds new customers');
  add(/slack/i, 'Slack', 'shared', 'Team chat', { prices: [7.25, 8.75, 15, 18] });
  add(/\bzoom\b/i, 'Zoom', 'shared', 'Video meetings');
  add(/1password|agilebits|lastpass|bitwarden|keeper security|dashlane/i, null, 'shared', 'Passwords');
  add(/dropbox|box\.com|\bbox,? inc|egnyte/i, null, 'shared', 'File storage');
  add(/\bnotion\b|\basana\b|monday\.com|clickup|basecamp|smartsheet|\btrello\b|airtable|wrike/i, null, 'shared', 'Tracks tasks and projects');
  add(/ring ?central|dialpad|nextiva|\b8x8\b|grasshopper|vonage/i, null, 'shared', 'Phones');

  add(/hubspot|salesforce|pipedrive|\bzoho\b|go ?high ?level|\bkeap\b/i, null, 'office', 'Tracks sales');
  add(/mailchimp|constant contact|klaviyo|mailerlite|activecampaign/i, null, 'office', 'Sends marketing email');
  add(/intuit|quickbooks|qbooks|\bxero\b|\bsage\b|netsuite|freshbooks|bill\.?com|\bramp\b|expensify|\bfathom\b|melio/i, null, 'office', 'Accounting and bills');
  add(/gusto|\badp\b|paychex|rippling|bamboo ?hr|paylocity|paycom|justworks/i, null, 'office', 'Payroll and HR');
  add(/\bindeed\b|linkedin|zip ?recruiter|greenhouse/i, null, 'office', 'Hiring');
  add(/docusign|pandadoc|calendly|godaddy|squarespace|\bwix\b|zapier|grammarly|\bloom\b/i, null, 'office', 'Runs the office');

  add(/^amazon|amzn/i, 'Amazon', 'other', 'Supplies, not software', { check: true });
  add(/staples|office ?depot|costco|walmart|\btarget\b|best ?buy|sam'?s club|\buline\b/i, null, 'other', 'Supplies, not software');
  add(/chamber|association|rotary|\bbni\b|society/i, null, 'other', 'Membership dues, not software');
  add(/wall street journal|new york times|business journal|magazine|newspaper/i, null, 'other', 'News, not software');

  var seen = new Map();
  root.SoftwareList = {
    tools: t,
    find: function (vendor) {
      if (!seen.has(vendor)) seen.set(vendor, t.find(function (x) { return x.re.test(vendor); }) || null);
      return seen.get(vendor);
    }
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
