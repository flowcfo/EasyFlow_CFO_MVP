-- QuickBooks connection: the one-time codes that tie an Intuit sign-in to the right client.
-- Already in schema.sql, but the live database never got it, so no accounting connection could start.

create table if not exists oauth_nonces (
  nonce text primary key,
  user_id uuid not null references users(id) on delete cascade,
  provider text not null check (provider in ('qbo','xero','freshbooks','wave','sage','zoho')),
  expires_at timestamptz not null default (now() + interval '10 minutes'),
  created_at timestamptz not null default now()
);

create index if not exists idx_oauth_nonces_expires on oauth_nonces(expires_at);

alter table oauth_nonces enable row level security;

drop policy if exists "Service role full access to oauth_nonces" on oauth_nonces;
create policy "Service role full access to oauth_nonces" on oauth_nonces for all
  using (auth.role() = 'service_role');
