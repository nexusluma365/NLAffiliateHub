-- Phase 3 (additive only): live commission visibility, affiliate notifications,
-- email preferences, and the operational health monitor.

-- ---------------------------------------------------------------------
-- 1. Attribution details shown to the affiliate
-- ---------------------------------------------------------------------
-- The affiliate may see the eligible sale amount of THEIR attributed sale (no customer data).
-- attribution_source records who named the affiliate:
--   checkout_candidate = Rewardful.affiliate.id read on the sales page at checkout (unverified)
--   rewardful          = Rewardful's own referral/commission record (authoritative)
alter table public.referral_attributions
  add column sale_amount_cents  integer check (sale_amount_cents is null or sale_amount_cents >= 0),
  add column currency           text,
  add column attribution_source text not null default 'rewardful'
    check (attribution_source in ('rewardful', 'checkout_candidate')),
  add column confirmed_at       timestamptz;

-- A candidate (unverified) attribution can never be "confirmed".
alter table public.referral_attributions add constraint confirmed_requires_provider
  check (attribution_status <> 'confirmed' or attribution_source = 'rewardful');

create index referral_attributions_status_idx on public.referral_attributions (attribution_status, created_at);

-- When Rewardful created the commission (≈ sale date), for time-series reporting.
alter table public.commission_snapshots add column provider_created_at timestamptz;
create index commission_snapshots_created_idx on public.commission_snapshots (affiliate_id, provider_created_at desc);

-- ---------------------------------------------------------------------
-- 2. Email preferences (affiliates may opt out of non-essential emails)
-- ---------------------------------------------------------------------
alter table public.profiles add column email_notifications boolean not null default true;

-- ---------------------------------------------------------------------
-- 3. Affiliate notifications (dashboard bell + realtime toasts)
-- ---------------------------------------------------------------------
create table public.affiliate_notifications (
  id            uuid primary key default gen_random_uuid(),
  affiliate_id  uuid not null references public.affiliates (id) on delete cascade,
  kind          text not null check (kind in (
                  'welcome', 'application_received', 'approved', 'sale_detected', 'commission_earned',
                  'commission_approved', 'commission_reversed', 'commission_paid', 'account_status')),
  title         text not null,
  body          text not null,
  product_id    uuid references public.products (id) on delete set null,
  dedupe_key    text not null unique,
  read_at       timestamptz,
  created_at    timestamptz not null default now()
);
create index affiliate_notifications_affiliate_idx on public.affiliate_notifications (affiliate_id, created_at desc);
alter table public.affiliate_notifications enable row level security;
create policy notifications_self_read on public.affiliate_notifications for select to authenticated
  using (affiliate_id = public.current_affiliate_id() or public.is_admin());
-- No client write policies: rows are created by the server; reads are marked via the RPC below.
grant select on public.affiliate_notifications to authenticated;
revoke insert, update, delete on public.affiliate_notifications from authenticated;

create or replace function public.mark_notifications_read()
returns void language sql security definer set search_path = public as $$
  update affiliate_notifications set read_at = now()
  where affiliate_id = public.current_affiliate_id() and read_at is null
$$;
revoke all on function public.mark_notifications_read() from public, anon;
grant execute on function public.mark_notifications_read() to authenticated;

-- ---------------------------------------------------------------------
-- 4. Operational alerts (System Health)
-- ---------------------------------------------------------------------
create table public.system_alerts (
  id                  uuid primary key default gen_random_uuid(),
  dedupe_key          text not null unique,
  severity            text not null check (severity in ('info', 'warning', 'critical')),
  category            text not null,
  title               text not null,
  message             text not null,
  recommended_action  text not null,
  product_id          uuid references public.products (id) on delete set null,
  order_id            uuid references public.orders (id) on delete set null,
  status              text not null default 'open' check (status in ('open', 'resolved')),
  occurrences         integer not null default 1,
  first_seen_at       timestamptz not null default now(),
  last_seen_at        timestamptz not null default now(),
  resolved_at         timestamptz,
  resolved_by         uuid
);
create index system_alerts_open_idx on public.system_alerts (status, severity, last_seen_at desc);
alter table public.system_alerts enable row level security;
create policy system_alerts_admin_read on public.system_alerts for select to authenticated using (public.is_admin());
create policy system_alerts_admin_update on public.system_alerts for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
grant select, update on public.system_alerts to authenticated;
revoke insert, delete on public.system_alerts from authenticated;

-- Raise (or re-raise) an alert. Returns true when the alert is newly opened (insert or reopen),
-- which is when the server emails administrators about critical alerts.
create or replace function public.raise_system_alert(
  p_key text, p_severity text, p_category text, p_title text, p_message text, p_action text,
  p_product uuid default null, p_order uuid default null
) returns boolean language plpgsql security definer set search_path = public as $$
declare v_prev text;
begin
  insert into system_alerts (dedupe_key, severity, category, title, message, recommended_action, product_id, order_id)
  values (p_key, p_severity, p_category, p_title, left(p_message, 2000), p_action, p_product, p_order)
  on conflict (dedupe_key) do nothing;
  if found then return true; end if;

  select status into v_prev from system_alerts where dedupe_key = p_key for update;
  update system_alerts set
    occurrences   = occurrences + 1,
    last_seen_at  = now(),
    severity      = p_severity,
    message       = left(p_message, 2000),
    status        = 'open',
    resolved_at   = null,
    resolved_by   = null,
    first_seen_at = case when v_prev = 'resolved' then now() else first_seen_at end
  where dedupe_key = p_key;
  return v_prev = 'resolved';
end $$;
revoke all on function public.raise_system_alert(text, text, text, text, text, text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.raise_system_alert(text, text, text, text, text, text, uuid, uuid) to service_role;

-- Resolve alerts by key when the condition clears (server-side only).
create or replace function public.resolve_system_alerts(p_keys text[])
returns integer language sql security definer set search_path = public as $$
  with u as (
    update system_alerts set status = 'resolved', resolved_at = now()
    where status = 'open' and dedupe_key = any(p_keys) returning 1
  ) select count(*)::integer from u
$$;
revoke all on function public.resolve_system_alerts(text[]) from public, anon, authenticated;
grant execute on function public.resolve_system_alerts(text[]) to service_role;

create trigger audit_system_alerts after update on public.system_alerts
  for each row when (old.status is distinct from new.status)
  execute function public.audit_row_change();

-- ---------------------------------------------------------------------
-- 5. Supabase Realtime: push affiliate-visible changes to open dashboards.
-- Realtime postgres_changes respects the RLS policies above, so each affiliate
-- only receives their own rows.
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['referral_attributions', 'commission_snapshots', 'affiliate_notifications', 'system_alerts'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;
