-- =====================================================================
-- First-party affiliate tracking, commission ledger and payouts.
--
-- Nexus Luma now records referral clicks, attributes sales, calculates
-- commissions and runs payouts itself (Stripe stays the payment system).
-- This replaces Rewardful as the affiliate system of record.
--
-- Additive and safe on existing deployments: the legacy Rewardful columns
-- and the commission_snapshots table are left in place (unused) so that no
-- historical data is destroyed.
--
-- Money: integer minor units (cents). Percentages: basis points (5000 = 50%).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Program settings (single row, editable by admins without code)
-- ---------------------------------------------------------------------
create table public.program_settings (
  id                          boolean primary key default true check (id),
  attribution_window_days     integer not null default 30 check (attribution_window_days between 1 and 365),
  commission_hold_days        integer not null default 30 check (commission_hold_days between 0 and 365),
  max_products_per_affiliate  integer not null default 2 check (max_products_per_affiliate between 1 and 20),
  payout_minimum_cents        integer not null default 2500 check (payout_minimum_cents >= 0),
  -- true = commissions wait for an admin to approve them even after the hold period
  require_commission_review   boolean not null default false,
  updated_at                  timestamptz not null default now()
);
insert into public.program_settings default values on conflict do nothing;
create trigger program_settings_updated_at before update on public.program_settings
  for each row execute function public.set_updated_at();
create trigger audit_program_settings after update on public.program_settings
  for each row execute function public.audit_row_change();

alter table public.program_settings enable row level security;
create policy program_settings_read on public.program_settings for select to anon, authenticated using (true);
create policy program_settings_admin_update on public.program_settings for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
grant select on public.program_settings to anon, authenticated;
grant update on public.program_settings to authenticated;

-- ---------------------------------------------------------------------
-- 2. Affiliate identity and payout details
-- ---------------------------------------------------------------------
-- Public affiliate IDs (NL-AF-000123) identify an affiliate in tracking links.
-- They are NOT credentials: they grant no access to anything.
create sequence public.affiliate_public_id_seq start 1001;

alter table public.affiliates
  add column public_id                 text unique,
  add column payout_method             text not null default 'none'
                                       check (payout_method in ('none', 'stripe_connect', 'manual')),
  add column payout_email              text,
  add column stripe_connect_account_id text unique,
  add column stripe_payouts_enabled    boolean not null default false,
  add column status_reason             text;

create or replace function public.assign_affiliate_public_id()
returns trigger language plpgsql as $$
begin
  if new.public_id is null then
    new.public_id := 'NL-AF-' || lpad(nextval('public.affiliate_public_id_seq')::text, 6, '0');
  end if;
  return new;
end $$;
create trigger affiliates_public_id before insert on public.affiliates
  for each row execute function public.assign_affiliate_public_id();

update public.affiliates
   set public_id = 'NL-AF-' || lpad(nextval('public.affiliate_public_id_seq')::text, 6, '0')
 where public_id is null;
alter table public.affiliates alter column public_id set not null;
alter table public.affiliates add constraint affiliates_public_id_format check (public_id ~ '^NL-AF-[0-9]{6,}$');

-- Affiliates may edit their website/channel only. Identity, status and payout routing are server-managed.
create or replace function public.protect_affiliate_columns()
returns trigger language plpgsql as $$
begin
  if public.is_service_role() or public.is_admin() then
    return new;
  end if;
  if new.public_id is distinct from old.public_id
     or new.rewardful_affiliate_id is distinct from old.rewardful_affiliate_id
     or new.rewardful_link_token is distinct from old.rewardful_link_token
     or new.rewardful_campaign_id is distinct from old.rewardful_campaign_id
     or new.status is distinct from old.status
     or new.status_reason is distinct from old.status_reason
     or new.user_id is distinct from old.user_id
     or new.approved_at is distinct from old.approved_at
     or new.payout_setup_status is distinct from old.payout_setup_status
     or new.provisioning_status is distinct from old.provisioning_status
     or new.payout_method is distinct from old.payout_method
     or new.payout_email is distinct from old.payout_email
     or new.stripe_connect_account_id is distinct from old.stripe_connect_account_id
     or new.stripe_payouts_enabled is distinct from old.stripe_payouts_enabled then
    raise exception 'Not permitted to change managed affiliate fields' using errcode = '42501';
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------
-- 3. Product selections (max N per affiliate, enforced in the database)
-- ---------------------------------------------------------------------
alter table public.affiliate_products
  add column selected_at timestamptz not null default now(),
  add column removed_at  timestamptz;
create index affiliate_products_active_idx on public.affiliate_products (affiliate_id) where enrollment_status = 'active';

-- Serialises selections per affiliate (row lock) and rejects more than the allowed number of
-- active selections. Runs for every writer, including the service role, so no code path can bypass it.
create or replace function public.enforce_selection_limit()
returns trigger language plpgsql as $$
declare
  v_max   integer;
  v_count integer;
begin
  if new.enrollment_status <> 'active' then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.enrollment_status = 'active' then
    return new;
  end if;
  perform 1 from public.affiliates where id = new.affiliate_id for update;
  select max_products_per_affiliate into v_max from public.program_settings where id;
  select count(*) into v_count from public.affiliate_products
   where affiliate_id = new.affiliate_id and enrollment_status = 'active'
     and id <> new.id and product_id <> new.product_id;  -- an upsert of the same product is not a new slot
  if v_count >= coalesce(v_max, 2) then
    raise exception 'selection_limit: an affiliate can promote at most % products at a time', coalesce(v_max, 2)
      using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger affiliate_products_limit before insert or update on public.affiliate_products
  for each row execute function public.enforce_selection_limit();
-- Selections are written only by the server (select/replace/remove endpoints), never directly by clients.
revoke insert, update, delete on public.affiliate_products from anon, authenticated;

-- Atomic select / replace (service role only). Replacing removes the old selection and activates the
-- new one in one transaction, so a replace can never exceed the limit or leave the affiliate with neither.
create or replace function public.select_affiliate_product(
  p_affiliate_id uuid, p_product_id uuid, p_referral_url text, p_replace_product_id uuid default null
) returns public.affiliate_products language plpgsql security definer set search_path = public as $$
declare
  v_row public.affiliate_products;
begin
  perform 1 from affiliates where id = p_affiliate_id for update;
  if p_replace_product_id is not null and p_replace_product_id <> p_product_id then
    update affiliate_products
       set enrollment_status = 'removed', removed_at = now()
     where affiliate_id = p_affiliate_id and product_id = p_replace_product_id and enrollment_status = 'active';
  end if;
  insert into affiliate_products (affiliate_id, product_id, enrollment_status, referral_url, selected_at, removed_at)
  values (p_affiliate_id, p_product_id, 'active', p_referral_url, now(), null)
  on conflict (affiliate_id, product_id) do update
     set enrollment_status = 'active',
         referral_url      = excluded.referral_url,
         selected_at       = case when affiliate_products.enrollment_status = 'active' then affiliate_products.selected_at else now() end,
         removed_at        = null
  returning * into v_row;
  return v_row;
end $$;
revoke all on function public.select_affiliate_product(uuid, uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.select_affiliate_product(uuid, uuid, text, uuid) to service_role;

-- ---------------------------------------------------------------------
-- 4. Referral clicks (first-party tracking)
-- ---------------------------------------------------------------------
-- No raw IP addresses or full user agents are stored: ip_hash is a keyed hash,
-- visitor_id is a random first-party cookie value.
create table public.referral_clicks (
  id                 uuid primary key default gen_random_uuid(),
  affiliate_id       uuid not null references public.affiliates (id) on delete cascade,
  product_id         uuid not null references public.products (id) on delete cascade,
  visitor_id         text not null check (visitor_id ~ '^[A-Za-z0-9_-]{16,64}$'),
  ip_hash            text,
  device             text not null default 'unknown' check (device in ('mobile', 'tablet', 'desktop', 'unknown')),
  referrer_host      text,
  landing_params     jsonb not null default '{}'::jsonb,
  is_unique          boolean not null,
  eligible           boolean not null,
  ineligible_reason  text,
  created_at         timestamptz not null default now()
);
create index referral_clicks_visitor_idx on public.referral_clicks (visitor_id, product_id, created_at desc);
create index referral_clicks_affiliate_idx on public.referral_clicks (affiliate_id, created_at desc);
create index referral_clicks_affiliate_product_idx on public.referral_clicks (affiliate_id, product_id, created_at desc);
create index referral_clicks_ip_idx on public.referral_clicks (ip_hash, created_at desc);
alter table public.referral_clicks enable row level security;
create policy referral_clicks_admin_read on public.referral_clicks for select to authenticated using (public.is_admin());
-- Affiliates read aggregated click data through affiliate_dashboard_stats() only.
revoke all on public.referral_clicks from anon, authenticated;
grant select on public.referral_clicks to authenticated;

-- Records one click (service role only, called by /go/<slug>). Bots are never recorded.
-- Returns the product's routing data; click_id is null when nothing was recorded.
create or replace function public.record_referral_click(
  p_slug text, p_public_id text, p_visitor_id text, p_ip_hash text, p_device text,
  p_referrer_host text, p_params jsonb, p_max_clicks_per_ip integer default 60
) returns table (product_id uuid, product_slug text, sales_page_url text, click_id uuid, eligible boolean)
language plpgsql security definer set search_path = public as $$
declare
  v_product  products;
  v_aff      affiliates;
  v_eligible boolean := false;
  v_reason   text;
  v_unique   boolean;
  v_click    uuid;
begin
  select * into v_product from products p where p.slug = p_slug and p.status = 'published';
  if not found then
    return;
  end if;
  product_id := v_product.id; product_slug := v_product.slug; sales_page_url := v_product.sales_page_url;
  click_id := null; eligible := false;

  select * into v_aff from affiliates a where a.public_id = upper(p_public_id);
  if not found then
    return next; return;
  end if;

  -- Abuse protection: cap recorded clicks per network address.
  if p_ip_hash is not null and (
    select count(*) from referral_clicks c where c.ip_hash = p_ip_hash and c.created_at > now() - interval '10 minutes'
  ) >= p_max_clicks_per_ip then
    return next; return;
  end if;

  if v_aff.status <> 'active' then
    v_reason := 'affiliate_' || v_aff.status;
  elsif v_product.is_sample then
    v_reason := 'sample_product';
  elsif not exists (select 1 from affiliate_products s where s.affiliate_id = v_aff.id and s.product_id = v_product.id and s.enrollment_status = 'active') then
    v_reason := 'product_not_selected';
  else
    v_eligible := true;
  end if;

  v_unique := not exists (
    select 1 from referral_clicks c
     where c.visitor_id = p_visitor_id and c.affiliate_id = v_aff.id and c.product_id = v_product.id
       and c.created_at > now() - interval '24 hours'
  );

  insert into referral_clicks (affiliate_id, product_id, visitor_id, ip_hash, device, referrer_host, landing_params, is_unique, eligible, ineligible_reason)
  values (v_aff.id, v_product.id, p_visitor_id, p_ip_hash, coalesce(p_device, 'unknown'), left(p_referrer_host, 200),
          coalesce(p_params, '{}'::jsonb), v_unique, v_eligible, v_reason)
  returning id into v_click;

  click_id := v_click; eligible := v_eligible;
  return next;
end $$;
revoke all on function public.record_referral_click(text, text, text, text, text, text, jsonb, integer) from public, anon, authenticated;
grant execute on function public.record_referral_click(text, text, text, text, text, text, jsonb, integer) to service_role;

-- Last eligible click for this product from this visitor (cookie) or this click id (URL fallback),
-- inside the attribution window, whose affiliate is still active.
create or replace function public.resolve_referral(p_product_id uuid, p_visitor_id text, p_click_id uuid)
returns table (click_id uuid, affiliate_id uuid, clicked_at timestamptz)
language sql stable security definer set search_path = public as $$
  select c.id, c.affiliate_id, c.created_at
    from referral_clicks c
    join affiliates a on a.id = c.affiliate_id and a.status = 'active'
   where c.product_id = p_product_id
     and c.eligible
     and c.created_at > now() - make_interval(days => (select attribution_window_days from program_settings where id))
     and ((p_visitor_id is not null and c.visitor_id = p_visitor_id) or (p_click_id is not null and c.id = p_click_id))
   order by c.created_at desc
   limit 1
$$;
revoke all on function public.resolve_referral(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.resolve_referral(uuid, text, uuid) to service_role;

-- ---------------------------------------------------------------------
-- 5. Checkout sessions (server-side snapshot of what the customer was offered)
-- ---------------------------------------------------------------------
create table public.checkout_sessions (
  id                          uuid primary key default gen_random_uuid(),
  idempotency_key             text not null unique,
  stripe_checkout_session_id  text unique,
  checkout_url                text,
  product_id                  uuid not null references public.products (id) on delete restrict,
  affiliate_id                uuid references public.affiliates (id) on delete restrict,
  click_id                    uuid references public.referral_clicks (id) on delete set null,
  unit_amount_cents           integer not null check (unit_amount_cents > 0),
  currency                    text not null,
  commission_type             text not null check (commission_type in ('percentage', 'fixed')),
  commission_value            integer not null check (commission_value >= 0),
  status                      text not null default 'creating'
                              check (status in ('creating', 'open', 'completed', 'expired', 'failed')),
  last_error                  text,
  expires_at                  timestamptz,
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now()
);
create index checkout_sessions_product_idx on public.checkout_sessions (product_id, created_at desc);
create trigger checkout_sessions_updated_at before update on public.checkout_sessions
  for each row execute function public.set_updated_at();
alter table public.checkout_sessions enable row level security;
create policy checkout_sessions_admin_read on public.checkout_sessions for select to authenticated using (public.is_admin());
revoke all on public.checkout_sessions from anon, authenticated;
grant select on public.checkout_sessions to authenticated;

-- ---------------------------------------------------------------------
-- 6. Orders: attribution, tax/discount breakdown, Stripe fees, disputes
-- ---------------------------------------------------------------------
alter table public.orders
  add column checkout_id          uuid references public.checkout_sessions (id) on delete set null,
  add column affiliate_id         uuid references public.affiliates (id) on delete restrict,
  add column click_id             uuid references public.referral_clicks (id) on delete set null,
  add column attribution_note     text,
  add column subtotal_cents       integer check (subtotal_cents is null or subtotal_cents >= 0),
  add column discount_cents       integer not null default 0 check (discount_cents >= 0),
  add column tax_cents            integer not null default 0 check (tax_cents >= 0),
  add column stripe_charge_id     text,
  add column stripe_fee_cents     integer check (stripe_fee_cents is null or stripe_fee_cents >= 0),
  add column net_amount_cents     integer,
  add column dispute_status       text check (dispute_status is null or dispute_status in ('open', 'won', 'lost')),
  add column dispute_amount_cents integer not null default 0 check (dispute_amount_cents >= 0),
  add column dispute_fee_cents    integer not null default 0 check (dispute_fee_cents >= 0),
  add column paid_at              timestamptz;
create index orders_affiliate_idx on public.orders (affiliate_id, created_at desc);
create index orders_fee_pending_idx on public.orders (created_at) where stripe_fee_cents is null and payment_status = 'paid';

alter table public.orders drop constraint if exists orders_payment_status_check;
alter table public.orders add constraint orders_payment_status_check
  check (payment_status in ('pending', 'paid', 'failed', 'refunded', 'partially_refunded', 'disputed', 'charged_back'));

-- ---------------------------------------------------------------------
-- 7. Commissions, immutable ledger, payouts
-- ---------------------------------------------------------------------
create table public.payouts (
  id                  uuid primary key default gen_random_uuid(),
  affiliate_id        uuid not null references public.affiliates (id) on delete restrict,
  amount_cents        integer not null check (amount_cents > 0),
  currency            text not null,
  method              text not null check (method in ('stripe_connect', 'manual')),
  status              text not null default 'processing' check (status in ('processing', 'paid', 'failed', 'canceled')),
  stripe_transfer_id  text unique,
  external_reference  text,
  failure_reason      text,
  created_by          uuid,
  created_at          timestamptz not null default now(),
  paid_at             timestamptz,
  failed_at           timestamptz,
  updated_at          timestamptz not null default now(),
  constraint paid_requires_reference check (status <> 'paid' or stripe_transfer_id is not null or external_reference is not null)
);
-- One payout in flight per affiliate: a second concurrent payout run cannot pay the same balance twice.
create unique index payouts_one_in_flight on public.payouts (affiliate_id) where status = 'processing';
create index payouts_affiliate_idx on public.payouts (affiliate_id, created_at desc);
create trigger payouts_updated_at before update on public.payouts
  for each row execute function public.set_updated_at();

create table public.commissions (
  id                     uuid primary key default gen_random_uuid(),
  order_id               uuid not null unique references public.orders (id) on delete restrict,
  affiliate_id           uuid not null references public.affiliates (id) on delete restrict,
  product_id             uuid not null references public.products (id) on delete restrict,
  click_id               uuid references public.referral_clicks (id) on delete set null,
  basis_cents            integer not null check (basis_cents >= 0),       -- sale amount the rate applies to (excl. tax & discounts)
  commission_type        text not null check (commission_type in ('percentage', 'fixed')),
  commission_value       integer not null check (commission_value >= 0),  -- rate snapshot at the time of sale
  original_amount_cents  integer not null check (original_amount_cents >= 0),
  amount_cents           integer not null check (amount_cents >= 0),      -- after partial refunds
  currency               text not null,
  status                 text not null default 'pending'
                         check (status in ('pending', 'approved', 'scheduled', 'paid', 'reversed')),
  hold_until             timestamptz,      -- null while held indefinitely (dispute / review)
  hold_reason            text,
  approved_at            timestamptz,
  paid_at                timestamptz,
  reversed_at            timestamptz,
  reversal_reason        text,
  payout_id              uuid references public.payouts (id) on delete set null,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  constraint amount_not_above_original check (amount_cents <= original_amount_cents),
  constraint paid_requires_paid_at check (status <> 'paid' or paid_at is not null)
);
create index commissions_affiliate_idx on public.commissions (affiliate_id, created_at desc);
create index commissions_status_idx on public.commissions (status, hold_until);
create index commissions_product_idx on public.commissions (product_id);
create trigger commissions_updated_at before update on public.commissions
  for each row execute function public.set_updated_at();

-- Commission snapshots cannot be rewritten: rate, basis, ownership and order are fixed at the sale.
create or replace function public.protect_commission_snapshot()
returns trigger language plpgsql as $$
begin
  if (new.order_id, new.affiliate_id, new.product_id, new.basis_cents, new.commission_type,
      new.commission_value, new.original_amount_cents, new.currency)
     is distinct from
     (old.order_id, old.affiliate_id, old.product_id, old.basis_cents, old.commission_type,
      old.commission_value, old.original_amount_cents, old.currency) then
    raise exception 'Commission snapshots are immutable' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger commissions_protect before update on public.commissions
  for each row execute function public.protect_commission_snapshot();

-- Append-only financial journal. Positive = owed to the affiliate, negative = deducted.
-- payout_id is the only mutable column: it links an entry to the payout that settled it.
create table public.commission_ledger (
  id             uuid primary key default gen_random_uuid(),
  affiliate_id   uuid not null references public.affiliates (id) on delete restrict,
  commission_id  uuid not null references public.commissions (id) on delete restrict,
  entry_type     text not null check (entry_type in ('commission', 'adjustment', 'reversal')),
  amount_cents   integer not null,
  currency       text not null,
  memo           text,
  dedupe_key     text not null unique,
  payout_id      uuid references public.payouts (id) on delete restrict,
  created_at     timestamptz not null default now(),
  constraint sign_matches_type check ((entry_type = 'commission' and amount_cents >= 0) or (entry_type <> 'commission' and amount_cents <= 0))
);
create index commission_ledger_affiliate_idx on public.commission_ledger (affiliate_id, payout_id);
create index commission_ledger_commission_idx on public.commission_ledger (commission_id);

create or replace function public.protect_ledger()
returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Ledger entries cannot be deleted' using errcode = '42501';
  end if;
  if (new.affiliate_id, new.commission_id, new.entry_type, new.amount_cents, new.currency, new.memo, new.dedupe_key, new.created_at)
     is distinct from
     (old.affiliate_id, old.commission_id, old.entry_type, old.amount_cents, old.currency, old.memo, old.dedupe_key, old.created_at) then
    raise exception 'Ledger entries are immutable' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger commission_ledger_protect before update or delete on public.commission_ledger
  for each row execute function public.protect_ledger();

create table public.payout_items (
  id               uuid primary key default gen_random_uuid(),
  payout_id        uuid not null references public.payouts (id) on delete restrict,
  ledger_entry_id  uuid not null references public.commission_ledger (id) on delete restrict,
  commission_id    uuid not null references public.commissions (id) on delete restrict,
  amount_cents     integer not null,
  created_at       timestamptz not null default now(),
  unique (payout_id, ledger_entry_id)
);
create index payout_items_commission_idx on public.payout_items (commission_id);

create trigger audit_payouts after insert or update on public.payouts
  for each row execute function public.audit_row_change();
create trigger audit_commissions after update on public.commissions
  for each row when (old.status is distinct from new.status or old.amount_cents is distinct from new.amount_cents)
  execute function public.audit_row_change();

alter table public.commissions       enable row level security;
alter table public.commission_ledger enable row level security;
alter table public.payouts           enable row level security;
alter table public.payout_items      enable row level security;
create policy commissions_self_read on public.commissions for select to authenticated
  using (affiliate_id = public.current_affiliate_id() or public.is_admin());
create policy ledger_self_read on public.commission_ledger for select to authenticated
  using (affiliate_id = public.current_affiliate_id() or public.is_admin());
create policy payouts_self_read on public.payouts for select to authenticated
  using (affiliate_id = public.current_affiliate_id() or public.is_admin());
create policy payout_items_self_read on public.payout_items for select to authenticated
  using (public.is_admin() or exists (select 1 from public.payouts p where p.id = payout_id and p.affiliate_id = public.current_affiliate_id()));
-- Financial records are written only by the server (service role) through the functions below.
revoke all on public.commissions, public.commission_ledger, public.payouts, public.payout_items from anon, authenticated;
grant select on public.commissions, public.commission_ledger, public.payouts, public.payout_items to authenticated;

-- 7a. Record a commission for a paid order (idempotent per order).
create or replace function public.record_commission(
  p_order_id uuid, p_affiliate_id uuid, p_product_id uuid, p_click_id uuid, p_basis_cents integer,
  p_commission_type text, p_commission_value integer, p_amount_cents integer, p_currency text, p_hold_until timestamptz
) returns table (commission_id uuid, created boolean)
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  insert into commissions (order_id, affiliate_id, product_id, click_id, basis_cents, commission_type, commission_value,
                           original_amount_cents, amount_cents, currency, status, hold_until)
  values (p_order_id, p_affiliate_id, p_product_id, p_click_id, p_basis_cents, p_commission_type, p_commission_value,
          p_amount_cents, p_amount_cents, lower(p_currency), 'pending',
          coalesce(p_hold_until, now() + make_interval(days => (select commission_hold_days from program_settings where id))))
  on conflict (order_id) do nothing
  returning id into v_id;
  if v_id is null then
    select c.id into v_id from commissions c where c.order_id = p_order_id;
    commission_id := v_id; created := false; return next; return;
  end if;
  insert into commission_ledger (affiliate_id, commission_id, entry_type, amount_cents, currency, memo, dedupe_key)
  values (p_affiliate_id, v_id, 'commission', p_amount_cents, lower(p_currency), 'Commission earned', 'commission:' || v_id);
  commission_id := v_id; created := true; return next;
end $$;
revoke all on function public.record_commission(uuid, uuid, uuid, uuid, integer, text, integer, integer, text, timestamptz) from public, anon, authenticated;
grant execute on function public.record_commission(uuid, uuid, uuid, uuid, integer, text, integer, integer, text, timestamptz) to service_role;

-- 7b. Reduce a commission to p_new_amount (partial refund) or reverse it (p_new_amount = 0).
-- Idempotent: replaying the same or an older refund is a no-op. Returns the previous and new status.
create or replace function public.adjust_commission(p_order_id uuid, p_new_amount integer, p_reason text)
returns table (commission_id uuid, previous_status text, new_status text, delta_cents integer)
language plpgsql security definer set search_path = public as $$
declare
  c commissions;
  v_delta integer;
  v_status text;
begin
  select * into c from commissions where order_id = p_order_id for update;
  if not found then return; end if;
  commission_id := c.id; previous_status := c.status;
  if c.status = 'reversed' or p_new_amount >= c.amount_cents then
    new_status := c.status; delta_cents := 0; return next; return;
  end if;
  v_delta := greatest(p_new_amount, 0) - c.amount_cents;
  v_status := case when p_new_amount <= 0 then 'reversed' else c.status end;
  insert into commission_ledger (affiliate_id, commission_id, entry_type, amount_cents, currency, memo, dedupe_key)
  values (c.affiliate_id, c.id, case when v_status = 'reversed' then 'reversal' else 'adjustment' end, v_delta, c.currency,
          left(p_reason, 200), 'adjust:' || c.id || ':' || greatest(p_new_amount, 0));
  update commissions set
    amount_cents    = greatest(p_new_amount, 0),
    status          = v_status,
    reversed_at     = case when v_status = 'reversed' then now() else reversed_at end,
    reversal_reason = case when v_status = 'reversed' then left(p_reason, 200) else reversal_reason end
  where id = c.id;
  new_status := v_status; delta_cents := v_delta; return next;
end $$;
revoke all on function public.adjust_commission(uuid, integer, text) from public, anon, authenticated;
grant execute on function public.adjust_commission(uuid, integer, text) to service_role;

-- 7c. Hold / release (disputes, manual review).
create or replace function public.hold_commission(p_order_id uuid, p_reason text)
returns void language sql security definer set search_path = public as $$
  update commissions set status = 'pending', hold_until = null, hold_reason = left(p_reason, 200), approved_at = null
   where order_id = p_order_id and status in ('pending', 'approved') and payout_id is null
$$;
create or replace function public.release_commission_hold(p_order_id uuid)
returns void language sql security definer set search_path = public as $$
  update commissions set hold_until = now(), hold_reason = null
   where order_id = p_order_id and status = 'pending' and hold_until is null
$$;
revoke all on function public.hold_commission(uuid, text) from public, anon, authenticated;
revoke all on function public.release_commission_hold(uuid) from public, anon, authenticated;
grant execute on function public.hold_commission(uuid, text) to service_role;
grant execute on function public.release_commission_hold(uuid) to service_role;

-- 7d. Move commissions past their hold period to Approved (scheduled hourly).
create or replace function public.approve_due_commissions()
returns table (commission_id uuid, affiliate_id uuid, product_id uuid, amount_cents integer, currency text)
language plpgsql security definer set search_path = public as $$
begin
  if (select require_commission_review from program_settings where id) then
    return;
  end if;
  return query
  update commissions c set status = 'approved', approved_at = now()
   where c.status = 'pending' and c.hold_until is not null and c.hold_until <= now()
     and exists (select 1 from orders o where o.id = c.order_id and o.payment_status in ('paid', 'partially_refunded'))
  returning c.id, c.affiliate_id, c.product_id, c.amount_cents, c.currency;
end $$;
revoke all on function public.approve_due_commissions() from public, anon, authenticated;
grant execute on function public.approve_due_commissions() to service_role;

-- Admin approval of a single pending commission (review mode or early approval).
create or replace function public.approve_commission(p_commission_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  update commissions c set status = 'approved', approved_at = now(), hold_until = coalesce(c.hold_until, now()), hold_reason = null
   where c.id = p_commission_id and c.status = 'pending'
     and exists (select 1 from orders o where o.id = c.order_id and o.payment_status in ('paid', 'partially_refunded'));
  get diagnostics n = row_count;
  return n > 0;
end $$;
revoke all on function public.approve_commission(uuid) from public, anon, authenticated;
grant execute on function public.approve_commission(uuid) to service_role;

-- Ledger entries that can be settled now. A commission's entries become payable when it is approved
-- (or reversed — its +/- entries then net to zero), and any deduction on an already-settled commission
-- (a refund after payout) is payable immediately and reduces the next payout.
create or replace view public.payable_ledger_entries with (security_invoker = true) as
select l.*
  from public.commission_ledger l
  join public.commissions c on c.id = l.commission_id
 where l.payout_id is null
   and (
     c.status in ('approved', 'reversed')
     or exists (
       select 1 from public.commission_ledger e
         join public.payouts p on p.id = e.payout_id and p.status in ('processing', 'paid')
        where e.commission_id = l.commission_id and e.entry_type = 'commission'
     )
   );
revoke all on public.payable_ledger_entries from anon, authenticated;

-- 7e. Create a payout for one affiliate from everything payable (service role only).
-- Returns no row when the balance is below the minimum or the affiliate already has a payout in flight.
create or replace function public.create_payout(
  p_affiliate_id uuid, p_method text, p_currency text, p_minimum_cents integer, p_actor uuid
) returns public.payouts language plpgsql security definer set search_path = public as $$
declare
  v_ids    uuid[];
  v_total  integer;
  v_payout payouts;
begin
  -- The affiliate row lock serialises payout creation per affiliate.
  perform 1 from affiliates where id = p_affiliate_id for update;
  if exists (select 1 from payouts where affiliate_id = p_affiliate_id and status = 'processing') then
    return null;
  end if;
  select coalesce(array_agg(e.id), '{}'::uuid[]), coalesce(sum(e.amount_cents), 0)
    into v_ids, v_total
    from payable_ledger_entries e
   where e.affiliate_id = p_affiliate_id and e.currency = lower(p_currency);
  if v_total <= 0 or v_total < p_minimum_cents then
    return null;
  end if;
  insert into payouts (affiliate_id, amount_cents, currency, method, status, created_by)
  values (p_affiliate_id, v_total, lower(p_currency), p_method, 'processing', p_actor)
  returning * into v_payout;
  insert into payout_items (payout_id, ledger_entry_id, commission_id, amount_cents)
  select v_payout.id, l.id, l.commission_id, l.amount_cents from commission_ledger l where l.id = any(v_ids);
  update commission_ledger set payout_id = v_payout.id where id = any(v_ids);
  update commissions set status = 'scheduled', payout_id = v_payout.id
   where status = 'approved' and id in (select l.commission_id from commission_ledger l where l.id = any(v_ids));
  return v_payout;
end $$;
revoke all on function public.create_payout(uuid, text, text, integer, uuid) from public, anon, authenticated;
grant execute on function public.create_payout(uuid, text, text, integer, uuid) to service_role;

-- 7f. Settle or fail a payout. Both are idempotent and only act on payouts still processing.
create or replace function public.complete_payout(p_payout_id uuid, p_transfer_id text, p_reference text)
returns boolean language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  update payouts set status = 'paid', paid_at = now(),
         stripe_transfer_id = coalesce(p_transfer_id, stripe_transfer_id),
         external_reference = coalesce(p_reference, external_reference)
   where id = p_payout_id and status = 'processing';
  get diagnostics n = row_count;
  if n = 0 then return false; end if;
  update commissions set status = 'paid', paid_at = now() where payout_id = p_payout_id and status = 'scheduled';
  return true;
end $$;

create or replace function public.fail_payout(p_payout_id uuid, p_reason text, p_canceled boolean default false)
returns boolean language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  update payouts set status = case when p_canceled then 'canceled' else 'failed' end, failed_at = now(), failure_reason = left(p_reason, 500)
   where id = p_payout_id and status = 'processing';
  get diagnostics n = row_count;
  if n = 0 then return false; end if;
  -- Release the entries back to the affiliate's balance (payout_items keeps the history).
  update commission_ledger set payout_id = null where payout_id = p_payout_id;
  update commissions set status = 'approved', payout_id = null where payout_id = p_payout_id and status = 'scheduled';
  update commissions set payout_id = null where payout_id = p_payout_id;
  return true;
end $$;
revoke all on function public.complete_payout(uuid, text, text) from public, anon, authenticated;
revoke all on function public.fail_payout(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.complete_payout(uuid, text, text) to service_role;
grant execute on function public.fail_payout(uuid, text, boolean) to service_role;

-- ---------------------------------------------------------------------
-- 8. Notifications: new kinds
-- ---------------------------------------------------------------------
alter table public.affiliate_notifications drop constraint if exists affiliate_notifications_kind_check;
alter table public.affiliate_notifications add constraint affiliate_notifications_kind_check check (kind in (
  'welcome', 'application_received', 'approved', 'sale_detected', 'commission_earned', 'commission_approved',
  'commission_reversed', 'commission_adjusted', 'commission_paid', 'payout_sent', 'payout_failed', 'account_status'));

-- Webhook log: remember when Stripe created the event (out-of-order diagnostics).
alter table public.webhook_events add column event_created_at timestamptz;

-- ---------------------------------------------------------------------
-- 9. Reporting
-- ---------------------------------------------------------------------
-- Affiliate dashboard numbers (own data; admins may pass an affiliate id). No customer data is returned.
create or replace function public.affiliate_dashboard_stats(p_days integer default 90, p_affiliate_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_aff  uuid;
  v_from timestamptz := date_trunc('day', now()) - make_interval(days => greatest(least(p_days, 730), 1) - 1);
  v      jsonb;
begin
  if p_affiliate_id is not null and public.is_admin() then
    v_aff := p_affiliate_id;
  else
    v_aff := public.current_affiliate_id();
  end if;
  if v_aff is null then
    raise exception 'not an affiliate' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'totals', jsonb_build_object(
      'clicks',          (select count(*) from referral_clicks where affiliate_id = v_aff),
      'unique_clicks',   (select count(*) from referral_clicks where affiliate_id = v_aff and is_unique),
      'orders',          (select count(*) from commissions where affiliate_id = v_aff),
      'refunded_orders', (select count(*) from commissions where affiliate_id = v_aff and status = 'reversed'),
      'gross_sales_cents', (select coalesce(sum(basis_cents), 0) from commissions where affiliate_id = v_aff and status <> 'reversed'),
      'pending_cents',   (select coalesce(sum(amount_cents), 0) from commissions where affiliate_id = v_aff and status = 'pending'),
      'approved_cents',  (select coalesce(sum(amount_cents), 0) from commissions where affiliate_id = v_aff and status = 'approved'),
      'scheduled_cents', (select coalesce(sum(amount_cents), 0) from commissions where affiliate_id = v_aff and status = 'scheduled'),
      'paid_cents',      (select coalesce(sum(amount_cents), 0) from payouts where affiliate_id = v_aff and status = 'paid'),
      'reversed_cents',  (select coalesce(sum(original_amount_cents - amount_cents), 0) from commissions where affiliate_id = v_aff),
      'available_cents', (select coalesce(sum(amount_cents), 0) from payable_ledger_entries where affiliate_id = v_aff),
      'lifetime_cents',  (select coalesce(sum(amount_cents), 0) from commissions where affiliate_id = v_aff and status <> 'reversed')
    ),
    'products', (
      select coalesce(jsonb_agg(t order by t.selected desc, t.commission_cents desc), '[]'::jsonb) from (
        select p.id as product_id, p.name, p.slug,
               exists (select 1 from affiliate_products s where s.affiliate_id = v_aff and s.product_id = p.id and s.enrollment_status = 'active') as selected,
               (select count(*) from referral_clicks c where c.affiliate_id = v_aff and c.product_id = p.id) as clicks,
               (select count(*) from referral_clicks c where c.affiliate_id = v_aff and c.product_id = p.id and c.is_unique) as unique_clicks,
               (select count(*) from commissions m where m.affiliate_id = v_aff and m.product_id = p.id) as orders,
               (select coalesce(sum(basis_cents), 0) from commissions m where m.affiliate_id = v_aff and m.product_id = p.id and m.status <> 'reversed') as sales_cents,
               (select coalesce(sum(amount_cents), 0) from commissions m where m.affiliate_id = v_aff and m.product_id = p.id and m.status <> 'reversed') as commission_cents
          from products p
         where p.id in (select product_id from affiliate_products where affiliate_id = v_aff
                        union select product_id from commissions where affiliate_id = v_aff)
      ) t),
    'daily', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'day', to_char(d, 'YYYY-MM-DD'),
               'clicks', (select count(*) from referral_clicks c where c.affiliate_id = v_aff and c.created_at >= d and c.created_at < d + interval '1 day'),
               'unique_clicks', (select count(*) from referral_clicks c where c.affiliate_id = v_aff and c.is_unique and c.created_at >= d and c.created_at < d + interval '1 day'),
               'orders', (select count(*) from commissions m where m.affiliate_id = v_aff and m.created_at >= d and m.created_at < d + interval '1 day'),
               'commission_cents', (select coalesce(sum(amount_cents), 0) from commissions m where m.affiliate_id = v_aff and m.status <> 'reversed' and m.created_at >= d and m.created_at < d + interval '1 day')
             ) order by d), '[]'::jsonb)
        from generate_series(v_from, date_trunc('day', now()), interval '1 day') d),
    'recent_clicks', (
      select coalesce(jsonb_agg(t), '[]'::jsonb) from (
        select c.id, p.name as product_name, c.product_id, c.created_at, c.device, c.is_unique, c.eligible, c.referrer_host
          from referral_clicks c join products p on p.id = c.product_id
         where c.affiliate_id = v_aff order by c.created_at desc limit 15) t)
  ) into v;
  return v;
end $$;
revoke all on function public.affiliate_dashboard_stats(integer, uuid) from public, anon;
grant execute on function public.affiliate_dashboard_stats(integer, uuid) to authenticated;

-- Admin financial overview. Gross revenue is not profit: every deduction is listed separately.
create or replace function public.admin_metrics()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v jsonb;
  s record;
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  select
    coalesce(sum(o.amount_cents), 0)                                    as gross,
    coalesce(sum(o.discount_cents), 0)                                  as discounts,
    coalesce(sum(o.tax_cents), 0)                                       as taxes,
    coalesce(sum(o.stripe_fee_cents), 0)                                as fees,
    count(*) filter (where o.stripe_fee_cents is null)                  as fees_unknown,
    coalesce(sum(o.refunded_amount_cents), 0)                           as refunds,
    coalesce(sum(o.dispute_amount_cents) filter (where o.dispute_status = 'lost'), 0) as chargebacks,
    coalesce(sum(o.dispute_fee_cents), 0)                               as dispute_fees,
    count(*)                                                            as orders,
    count(*) filter (where o.affiliate_id is not null)                  as affiliate_orders,
    coalesce(sum(o.amount_cents) filter (where o.affiliate_id is not null), 0) as affiliate_sales
  into s
  from orders o
  where o.payment_status in ('paid', 'refunded', 'partially_refunded', 'disputed', 'charged_back');

  select jsonb_build_object(
    'published_products', (select count(*) from products where status = 'published' and not is_sample),
    'registered_affiliates', (select count(*) from affiliates),
    'active_affiliates', (select count(*) from affiliates where status = 'active'),
    'total_orders', s.orders,
    'affiliate_orders', s.affiliate_orders,
    'affiliate_sales_cents', s.affiliate_sales,
    'gross_sales_cents', s.gross,
    'discounts_cents', s.discounts,
    'taxes_cents', s.taxes,
    'stripe_fees_cents', s.fees,
    'orders_missing_fee_data', s.fees_unknown,
    'refunds_cents', s.refunds,
    'chargebacks_cents', s.chargebacks,
    'dispute_fees_cents', s.dispute_fees,
    'commissions_earned_cents', (select coalesce(sum(amount_cents), 0) from commissions where status <> 'reversed'),
    'commissions_reversed_cents', (select coalesce(sum(original_amount_cents - amount_cents), 0) from commissions),
    'commission_pending_cents', (select coalesce(sum(amount_cents), 0) from commissions where status = 'pending'),
    'commission_approved_cents', (select coalesce(sum(amount_cents), 0) from commissions where status = 'approved'),
    'commission_scheduled_cents', (select coalesce(sum(amount_cents), 0) from payouts where status = 'processing'),
    'payouts_completed_cents', (select coalesce(sum(amount_cents), 0) from payouts where status = 'paid'),
    'commission_liabilities_cents', (select coalesce(sum(amount_cents), 0) from commission_ledger where payout_id is null
                                       or payout_id in (select id from payouts where status = 'processing')),
    'net_revenue_cents', s.gross - s.taxes - s.fees - s.refunds - s.chargebacks - s.dispute_fees
                         - (select coalesce(sum(amount_cents), 0) from commissions where status <> 'reversed'),
    'top_products', (
      select coalesce(jsonb_agg(t), '[]'::jsonb) from (
        select p.id, p.name, count(o.id) as orders, coalesce(sum(o.amount_cents - o.tax_cents), 0) as sales_cents
        from orders o join products p on p.id = o.product_id
        where o.payment_status in ('paid', 'partially_refunded')
        group by p.id, p.name order by sales_cents desc limit 10) t),
    'top_affiliates', (
      select coalesce(jsonb_agg(t), '[]'::jsonb) from (
        select a.id, a.public_id, pr.full_name, count(c.id) as conversions, coalesce(sum(c.basis_cents), 0) as sales_cents,
               coalesce(sum(c.amount_cents), 0) as commission_cents
        from commissions c
        join affiliates a on a.id = c.affiliate_id
        join profiles pr on pr.id = a.user_id
        where c.status <> 'reversed'
        group by a.id, a.public_id, pr.full_name order by sales_cents desc limit 10) t),
    'sales_by_category', (
      select coalesce(jsonb_agg(t), '[]'::jsonb) from (
        select coalesce(c.name, 'Uncategorized') as category, count(o.id) as orders, coalesce(sum(o.amount_cents - o.tax_cents), 0) as sales_cents
        from orders o join products p on p.id = o.product_id
        left join product_categories c on c.id = p.category_id
        where o.payment_status in ('paid', 'partially_refunded')
        group by c.name order by sales_cents desc) t)
  ) into v;
  return v;
end $$;
revoke all on function public.admin_metrics() from public, anon;
grant execute on function public.admin_metrics() to authenticated;

-- Per-affiliate summary for Admin → Affiliates.
create or replace function public.admin_affiliate_summary()
returns table (affiliate_id uuid, clicks bigint, orders bigint, sales_cents bigint, commission_cents bigint,
               available_cents bigint, paid_cents bigint, selected_products text[])
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  return query
  select a.id,
         (select count(*) from referral_clicks c where c.affiliate_id = a.id),
         (select count(*) from commissions m where m.affiliate_id = a.id),
         (select coalesce(sum(m.basis_cents), 0) from commissions m where m.affiliate_id = a.id and m.status <> 'reversed')::bigint,
         (select coalesce(sum(m.amount_cents), 0) from commissions m where m.affiliate_id = a.id and m.status <> 'reversed')::bigint,
         (select coalesce(sum(e.amount_cents), 0) from payable_ledger_entries e where e.affiliate_id = a.id)::bigint,
         (select coalesce(sum(p.amount_cents), 0) from payouts p where p.affiliate_id = a.id and p.status = 'paid')::bigint,
         array(select pr.name from affiliate_products s join products pr on pr.id = s.product_id
                where s.affiliate_id = a.id and s.enrollment_status = 'active' order by s.selected_at)
    from affiliates a;
end $$;
revoke all on function public.admin_affiliate_summary() from public, anon;
grant execute on function public.admin_affiliate_summary() to authenticated;

-- Payable balance per affiliate for Admin → Payouts.
create or replace function public.admin_payout_balances()
returns table (affiliate_id uuid, currency text, available_cents bigint, pending_cents bigint, in_flight boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  return query
  select a.id, 'usd'::text,
         (select coalesce(sum(e.amount_cents), 0) from payable_ledger_entries e where e.affiliate_id = a.id)::bigint,
         (select coalesce(sum(c.amount_cents), 0) from commissions c where c.affiliate_id = a.id and c.status = 'pending')::bigint,
         exists (select 1 from payouts p where p.affiliate_id = a.id and p.status = 'processing')
    from affiliates a;
end $$;
revoke all on function public.admin_payout_balances() from public, anon;
grant execute on function public.admin_payout_balances() to authenticated;

-- ---------------------------------------------------------------------
-- 10. Realtime: push affiliate-visible financial changes to open dashboards (RLS applies).
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['commissions', 'payouts', 'affiliate_products'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 11. Server (service role) privileges on the new objects
-- ---------------------------------------------------------------------
grant all on public.program_settings, public.referral_clicks, public.checkout_sessions, public.commissions,
             public.commission_ledger, public.payouts, public.payout_items to service_role;
grant select on public.payable_ledger_entries to service_role;
grant usage on sequence public.affiliate_public_id_seq to service_role;
