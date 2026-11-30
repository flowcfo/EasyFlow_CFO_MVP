-- Stage 3: which Excel workbook on the EasyFlow Clients SharePoint site belongs to which client.
-- One row per client. The server reads and writes it with the service role only.
-- client_can_open: Nick's per-client switch for opening the Excel file directly (off by default).

create table if not exists client_workbooks (
  id uuid primary key default uuid_generate_v4(),
  client_user_id uuid not null unique references users(id) on delete cascade,
  partner_id uuid not null references partners(id) on delete cascade,
  drive_id text not null,
  item_id text not null,
  folder_id text,
  file_name text,
  web_url text,
  folder_url text,
  template_name text,
  template_modified timestamptz,
  client_can_open boolean not null default false,
  game_plan_cache jsonb,
  game_plan_cached_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_client_workbooks_partner on client_workbooks(partner_id);

alter table client_workbooks enable row level security;

drop policy if exists "Service role full access to client_workbooks" on client_workbooks;
create policy "Service role full access to client_workbooks" on client_workbooks for all
  using (auth.role() = 'service_role');

drop policy if exists "Partners can read own client workbooks" on client_workbooks;
create policy "Partners can read own client workbooks" on client_workbooks for select
  using (partner_id in (select id from partners where user_id = auth.uid()));
