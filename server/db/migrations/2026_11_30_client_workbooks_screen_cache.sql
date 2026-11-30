-- The last good read of each workbook-backed screen (Game Plan, Cash, ...), keyed by screen name.
-- Shown, marked as saved numbers, when Excel cannot be reached.
alter table client_workbooks add column if not exists screen_cache jsonb not null default '{}'::jsonb;
