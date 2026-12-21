-- Unit Economics is off for every client until their CFO turns it on.
alter table client_workbooks add column if not exists unit_economics_on boolean not null default false;
