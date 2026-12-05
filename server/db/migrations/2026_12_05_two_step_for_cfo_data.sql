-- Two-step sign-in for CFO data, enforced in the database too (Dec 5, 2026).
-- The portal's server already refuses a CFO account that has only given its password.
-- These rules close the other door: a browser holding a password-only session cannot read
-- CFO data straight from the database. A session that passed the authenticator code has aal = 'aal2'.
-- RESTRICTIVE: each rule is added on top of the existing ones, so nothing new is opened.
-- The server's service role skips row security, so the portal itself is not affected.

create policy "CFO data needs two-step sign-in" on public.partners
  as restrictive for all to public
  using (auth.role() = 'service_role' or coalesce(auth.jwt() ->> 'aal', '') = 'aal2')
  with check (auth.role() = 'service_role' or coalesce(auth.jwt() ->> 'aal', '') = 'aal2');

create policy "CFO data needs two-step sign-in" on public.partner_clients
  as restrictive for all to public
  using (auth.role() = 'service_role' or client_user_id = auth.uid() or coalesce(auth.jwt() ->> 'aal', '') = 'aal2')
  with check (auth.role() = 'service_role' or coalesce(auth.jwt() ->> 'aal', '') = 'aal2');

create policy "CFO data needs two-step sign-in" on public.partner_drafts
  as restrictive for all to public
  using (auth.role() = 'service_role' or coalesce(auth.jwt() ->> 'aal', '') = 'aal2')
  with check (auth.role() = 'service_role' or coalesce(auth.jwt() ->> 'aal', '') = 'aal2');

create policy "CFO data needs two-step sign-in" on public.partner_notes
  as restrictive for all to public
  using (auth.role() = 'service_role' or client_user_id = auth.uid() or coalesce(auth.jwt() ->> 'aal', '') = 'aal2')
  with check (auth.role() = 'service_role' or coalesce(auth.jwt() ->> 'aal', '') = 'aal2');

create policy "CFO data needs two-step sign-in" on public.client_workbooks
  as restrictive for all to public
  using (auth.role() = 'service_role' or coalesce(auth.jwt() ->> 'aal', '') = 'aal2')
  with check (auth.role() = 'service_role' or coalesce(auth.jwt() ->> 'aal', '') = 'aal2');

-- Owners and clients keep reading their own snapshots; only the CFO's view of client snapshots needs the code.
create policy "CFO data needs two-step sign-in" on public.snapshots
  as restrictive for select to public
  using (auth.role() = 'service_role' or user_id = auth.uid() or coalesce(auth.jwt() ->> 'aal', '') = 'aal2');
