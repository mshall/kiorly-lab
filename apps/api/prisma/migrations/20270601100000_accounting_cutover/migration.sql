-- ADR-113: the accrual view is off until an organisation has a cut-over date (the first day of a month, chosen later). Additive.
create table if not exists accounting_cutover (
  org_id text primary key,
  starts_on date not null check (extract(day from starts_on) = 1),
  set_by text not null,
  set_at timestamptz not null default now()
);
-- from the cut-over, a refund is asked for by one person and approved by another
create table if not exists refund_request (
  org_id text not null, id text not null, payment_id text not null, amount numeric(14,2) not null check (amount > 0), reason text not null,
  requested_by text not null, approved_by text, refund_id text, created_at timestamptz not null default now(), approved_at timestamptz,
  primary key (org_id, id),
  constraint refund_request_two_people check (approved_by is null or approved_by <> requested_by)
);
create index if not exists refund_request_payment on refund_request (org_id, payment_id);
alter table accounting_cutover enable row level security;
drop policy if exists tenant_isolation on accounting_cutover;
create policy tenant_isolation on accounting_cutover using (org_id = current_setting('app.org_id', true)) with check (org_id = current_setting('app.org_id', true));
alter table refund_request enable row level security;
drop policy if exists tenant_isolation on refund_request;
create policy tenant_isolation on refund_request using (org_id = current_setting('app.org_id', true)) with check (org_id = current_setting('app.org_id', true));
