-- Marketing pull (Dec 5, 2026): read a client's ad platforms and CRM, read-only, next to their QuickBooks.

-- New connection kinds. Keys stay encrypted by the server, like QuickBooks.
alter table public.integrations drop constraint if exists integrations_provider_check;
alter table public.integrations add constraint integrations_provider_check
  check (provider = any (array['qbo','xero','freshbooks','wave','sage','zoho',
    'hubspot','salesforce','gohighlevel','google_ads','meta_ads','linkedin_ads']));
alter table public.oauth_nonces drop constraint if exists oauth_nonces_provider_check;
alter table public.oauth_nonces add constraint oauth_nonces_provider_check
  check (provider = any (array['qbo','xero','freshbooks','wave','sage','zoho',
    'hubspot','salesforce','gohighlevel','google_ads','meta_ads','linkedin_ads']));

-- Which account inside the source (ad account, CRM instance, location), encrypted. QuickBooks keeps using realm_id.
alter table public.integrations add column if not exists account_id text;

-- Per client, shared by the CFO team: which source names count as which channel, match choices, gross margin %.
create table if not exists public.marketing_settings (
  client_user_id uuid primary key references public.users(id) on delete cascade,
  channel_map jsonb not null default '{}'::jsonb,
  match_choices jsonb not null default '{}'::jsonb,
  gross_margin_pct numeric,
  updated_by uuid references public.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- Files for sources with no connection (custom CRMs, smaller ad sites). Rows are stored encrypted.
create table if not exists public.marketing_uploads (
  id uuid primary key default gen_random_uuid(),
  client_user_id uuid not null references public.users(id) on delete cascade,
  kind text not null check (kind in ('spend','leads')),
  source text not null,
  filename text not null,
  row_count integer not null default 0,
  rows_locked text not null,
  uploaded_by uuid references public.users(id) on delete set null,
  uploaded_at timestamptz not null default now()
);
create index if not exists marketing_uploads_client on public.marketing_uploads (client_user_id);

-- Only the server (service role) reads or writes these. No one signs in to them directly.
alter table public.marketing_settings enable row level security;
alter table public.marketing_uploads enable row level security;
