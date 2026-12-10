-- A person's saved command center arrangement. Additive. RLS applies to non-owner database roles.
create table if not exists command_center_layout (
  org_id text not null, user_id text not null, surface text not null, body jsonb not null, updated_at timestamptz not null default now(),
  primary key (org_id, user_id, surface)
);
alter table command_center_layout enable row level security;
drop policy if exists tenant_isolation on command_center_layout;
create policy tenant_isolation on command_center_layout using (org_id = current_setting('app.org_id', true)) with check (org_id = current_setting('app.org_id', true));
