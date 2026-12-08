-- =====================================================================
-- Nexus Luma Affiliate Marketplace — initial schema
-- Money is always stored as integer minor units (cents).
-- Percentage commissions are stored in basis points (5000 = 50.00%).
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- True when the request is made with the Supabase service role key
-- (server-side functions only).
create or replace function public.is_service_role()
returns boolean language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
    ''
  ) = 'service_role'
  or current_user in ('postgres', 'service_role', 'supabase_admin')
$$;

-- ---------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------
create table public.profiles (
  id            uuid primary key default gen_random_uuid(),
  auth_user_id  uuid not null unique references auth.users (id) on delete cascade,
  full_name     text not null default '',
  email         text not null,
  role          text not null default 'affiliate' check (role in ('affiliate', 'admin', 'customer')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create unique index profiles_email_lower_idx on public.profiles (lower(email));
create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where auth_user_id = auth.uid() and role = 'admin'
  )
$$;

create or replace function public.current_profile_id()
returns uuid language sql stable security definer set search_path = public as $$
  select id from public.profiles where auth_user_id = auth.uid()
$$;

-- Users may never change their own role / auth link.
create or replace function public.protect_profile_columns()
returns trigger language plpgsql as $$
begin
  if public.is_service_role() then
    return new;
  end if;
  if new.role is distinct from old.role
     or new.auth_user_id is distinct from old.auth_user_id
     or new.email is distinct from old.email then
    raise exception 'Not permitted to change role, auth link or email' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger profiles_protect before update on public.profiles
  for each row execute function public.protect_profile_columns();

-- ---------------------------------------------------------------------
-- affiliates
-- ---------------------------------------------------------------------
create table public.affiliates (
  id                      uuid primary key default gen_random_uuid(),
  user_id                 uuid not null unique references public.profiles (id) on delete cascade,
  rewardful_affiliate_id  text unique,
  rewardful_link_token    text,
  rewardful_campaign_id   text,
  status                  text not null default 'pending'
                          check (status in ('pending', 'active', 'suspended', 'rejected')),
  website_url             text,
  promo_channel           text,
  terms_accepted_at       timestamptz,
  application_date        timestamptz not null default now(),
  approved_at             timestamptz,
  payout_setup_status     text not null default 'unknown'
                          check (payout_setup_status in ('unknown', 'not_started', 'complete')),
  provisioning_status     text not null default 'not_started'
                          check (provisioning_status in ('not_started', 'provisioned', 'failed')),
  last_provision_error    text,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);
create index affiliates_status_idx on public.affiliates (status);
create trigger affiliates_updated_at before update on public.affiliates
  for each row execute function public.set_updated_at();

create or replace function public.current_affiliate_id()
returns uuid language sql stable security definer set search_path = public as $$
  select a.id from public.affiliates a
  join public.profiles p on p.id = a.user_id
  where p.auth_user_id = auth.uid()
$$;

-- Affiliates can edit website/channel only; tracking identity & status are server/admin-managed.
create or replace function public.protect_affiliate_columns()
returns trigger language plpgsql as $$
begin
  if public.is_service_role() or public.is_admin() then
    return new;
  end if;
  if new.rewardful_affiliate_id is distinct from old.rewardful_affiliate_id
     or new.rewardful_link_token is distinct from old.rewardful_link_token
     or new.rewardful_campaign_id is distinct from old.rewardful_campaign_id
     or new.status is distinct from old.status
     or new.user_id is distinct from old.user_id
     or new.approved_at is distinct from old.approved_at
     or new.payout_setup_status is distinct from old.payout_setup_status
     or new.provisioning_status is distinct from old.provisioning_status then
    raise exception 'Not permitted to change managed affiliate fields' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger affiliates_protect before update on public.affiliates
  for each row execute function public.protect_affiliate_columns();

-- ---------------------------------------------------------------------
-- New auth user -> profile (+ affiliate application when signing up as affiliate)
-- ---------------------------------------------------------------------
create or replace function public.handle_new_auth_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_profile_id uuid;
  v_meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  insert into public.profiles (auth_user_id, full_name, email, role)
  values (new.id, coalesce(v_meta ->> 'full_name', ''), new.email, 'affiliate')
  on conflict (auth_user_id) do nothing
  returning id into v_profile_id;

  if v_profile_id is not null and (v_meta ->> 'signup_type') = 'affiliate' then
    insert into public.affiliates (user_id, website_url, promo_channel, terms_accepted_at)
    values (
      v_profile_id,
      nullif(v_meta ->> 'website_url', ''),
      nullif(v_meta ->> 'promo_channel', ''),
      case when (v_meta ->> 'terms_accepted') = 'true' then now() end
    )
    on conflict (user_id) do nothing;
  end if;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_auth_user();

-- ---------------------------------------------------------------------
-- Catalog
-- ---------------------------------------------------------------------
create table public.product_categories (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique,
  slug        text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  description text
);

create table public.products (
  id                          uuid primary key default gen_random_uuid(),
  name                        text not null check (length(name) between 2 and 160),
  slug                        text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  short_description           text not null default '',
  transformation_description  text not null default '',
  full_description            text not null default '',
  category_id                 uuid references public.product_categories (id) on delete set null,
  price_cents                 integer not null check (price_cents > 0),
  currency                    text not null default 'usd' check (currency ~ '^[a-z]{3}$'),
  commission_display          text not null default '',
  commission_type             text not null default 'percentage' check (commission_type in ('percentage', 'fixed')),
  commission_value            integer not null default 0 check (commission_value >= 0),
  sales_page_url              text,
  checkout_configuration_id   text,           -- optional Stripe Price ID (price_...) to cross-check
  image_url                   text,
  status                      text not null default 'draft'
                              check (status in ('draft', 'ready_for_review', 'published', 'archived')),
  featured                    boolean not null default false,
  is_sample                   boolean not null default false,
  -- sales information
  marketing_headline          text,
  cta_text                    text,
  target_audience             text,
  benefits                    text[] not null default '{}',
  -- affiliate information
  rewardful_campaign_id       text,
  promo_description           text,
  promo_image_url             text,
  affiliate_instructions      text,
  approved_claims             text[] not null default '{}',
  email_templates             jsonb not null default '[]'::jsonb,
  social_captions             text[] not null default '{}',
  -- delivery
  max_downloads               integer check (max_downloads is null or max_downloads > 0),
  access_days                 integer check (access_days is null or access_days > 0),
  published_at                timestamptz,
  created_by                  uuid references public.profiles (id) on delete set null,
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now(),
  constraint commission_percentage_bounds
    check (commission_type <> 'percentage' or commission_value <= 10000),
  constraint commission_fixed_bounds
    check (commission_type <> 'fixed' or commission_value <= price_cents)
);
create index products_status_idx on public.products (status);
create index products_category_idx on public.products (category_id);
create index products_featured_idx on public.products (featured) where status = 'published';
create index products_price_idx on public.products (price_cents);
create index products_search_idx on public.products
  using gin (to_tsvector('english', name || ' ' || short_description || ' ' || transformation_description));
create trigger products_updated_at before update on public.products
  for each row execute function public.set_updated_at();

-- Publishing is only possible through the server-side publish workflow,
-- which runs every validation (license, checkout, tracking, files).
create or replace function public.guard_product_publish()
returns trigger language plpgsql as $$
begin
  if new.status = 'published'
     and (tg_op = 'INSERT' or old.status is distinct from 'published')
     and not public.is_service_role() then
    raise exception 'Products can only be published through the publish workflow' using errcode = '42501';
  end if;
  -- Commercial terms of a live product cannot drift away from what was validated.
  if tg_op = 'UPDATE' and old.status = 'published' and new.status = 'published'
     and not public.is_service_role()
     and (new.price_cents, new.currency, new.commission_type, new.commission_value,
          coalesce(new.rewardful_campaign_id, ''), coalesce(new.checkout_configuration_id, ''),
          coalesce(new.sales_page_url, ''), new.slug)
         is distinct from
         (old.price_cents, old.currency, old.commission_type, old.commission_value,
          coalesce(old.rewardful_campaign_id, ''), coalesce(old.checkout_configuration_id, ''),
          coalesce(old.sales_page_url, ''), old.slug) then
    raise exception 'Move the product back to draft before changing price, commission, tracking, checkout, slug or sales page'
      using errcode = '42501';
  end if;
  if new.status = 'published' and (tg_op = 'INSERT' or old.status is distinct from 'published') then
    new.published_at := now();
  end if;
  return new;
end $$;
create trigger products_guard_publish before insert or update on public.products
  for each row execute function public.guard_product_publish();

create table public.product_assets (
  id          uuid primary key default gen_random_uuid(),
  product_id  uuid not null references public.products (id) on delete cascade,
  asset_type  text not null check (asset_type in ('deliverable', 'product_image', 'promo_image', 'marketing_resource', 'license_document')),
  storage_key text not null unique,
  file_name   text not null,
  mime_type   text not null,
  file_size   bigint not null check (file_size > 0),
  verified    boolean not null default false,
  created_at  timestamptz not null default now()
);
create index product_assets_product_idx on public.product_assets (product_id, asset_type);

create table public.product_licenses (
  id                    uuid primary key default gen_random_uuid(),
  product_id            uuid not null unique references public.products (id) on delete cascade,
  supplier_name         text not null default '',
  license_type          text not null default '',
  permitted_uses        text not null default '',
  license_document_key  text,
  verification_status   text not null default 'unverified'
                        check (verification_status in ('unverified', 'pending', 'verified', 'rejected')),
  verified_at           timestamptz,
  verified_by           uuid references public.profiles (id) on delete set null,
  notes                 text
);

create table public.affiliate_products (
  id                    uuid primary key default gen_random_uuid(),
  affiliate_id          uuid not null references public.affiliates (id) on delete cascade,
  product_id            uuid not null references public.products (id) on delete cascade,
  enrollment_status     text not null default 'active'
                        check (enrollment_status in ('active', 'campaign_conflict', 'paused', 'removed')),
  referral_url          text,
  rewardful_campaign_id text,
  created_at            timestamptz not null default now(),
  unique (affiliate_id, product_id)
);
create index affiliate_products_product_idx on public.affiliate_products (product_id);

-- ---------------------------------------------------------------------
-- Commerce
-- ---------------------------------------------------------------------
create table public.customers (
  id                  uuid primary key default gen_random_uuid(),
  email               text not null,
  full_name           text,
  stripe_customer_id  text unique,
  auth_user_id        uuid unique references auth.users (id) on delete set null,
  created_at          timestamptz not null default now()
);
create unique index customers_email_lower_idx on public.customers (lower(email));

create table public.orders (
  id                          uuid primary key default gen_random_uuid(),
  customer_id                 uuid references public.customers (id) on delete set null,
  product_id                  uuid not null references public.products (id) on delete restrict,
  stripe_checkout_session_id  text not null unique,
  stripe_payment_intent_id    text unique,
  amount_cents                integer not null check (amount_cents >= 0),
  currency                    text not null,
  payment_status              text not null default 'pending'
                              check (payment_status in ('pending', 'paid', 'failed', 'refunded', 'partially_refunded', 'disputed')),
  fulfillment_status          text not null default 'pending'
                              check (fulfillment_status in ('pending', 'fulfilled', 'revoked', 'suspended', 'failed')),
  refunded_amount_cents       integer not null default 0 check (refunded_amount_cents >= 0),
  rewardful_referral_id       text,
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now()
);
create index orders_customer_idx on public.orders (customer_id);
create index orders_product_idx on public.orders (product_id);
create index orders_referral_idx on public.orders (rewardful_referral_id);
create index orders_created_idx on public.orders (created_at desc);
create trigger orders_updated_at before update on public.orders
  for each row execute function public.set_updated_at();

create table public.referral_attributions (
  id                    uuid primary key default gen_random_uuid(),
  order_id              uuid not null unique references public.orders (id) on delete cascade,
  affiliate_id          uuid references public.affiliates (id) on delete set null,
  product_id            uuid not null references public.products (id) on delete cascade,
  provider              text not null default 'rewardful',
  provider_referral_id  text not null,
  attribution_status    text not null default 'submitted'
                        check (attribution_status in ('submitted', 'confirmed', 'unmatched', 'reversed')),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);
create index referral_attributions_affiliate_idx on public.referral_attributions (affiliate_id, product_id);
create index referral_attributions_provider_idx on public.referral_attributions (provider_referral_id);
create trigger referral_attributions_updated_at before update on public.referral_attributions
  for each row execute function public.set_updated_at();

-- Local cache of Rewardful commissions. Rewardful remains system of record.
create table public.commission_snapshots (
  id                      uuid primary key default gen_random_uuid(),
  affiliate_id            uuid references public.affiliates (id) on delete set null,
  order_id                uuid references public.orders (id) on delete set null,
  product_id              uuid references public.products (id) on delete set null,
  provider                text not null default 'rewardful',
  provider_commission_id  text not null unique,
  provider_affiliate_id   text,
  provider_sale_id        text,
  provider_payout_id      text,
  provider_state          text not null,
  amount_cents            integer not null,
  currency                text not null,
  status                  text not null check (status in ('pending', 'approved', 'scheduled', 'paid', 'reversed')),
  due_at                  timestamptz,
  paid_at                 timestamptz,
  voided_at               timestamptz,
  last_synced_at          timestamptz not null default now()
);
create index commission_snapshots_affiliate_idx on public.commission_snapshots (affiliate_id, status);
create index commission_snapshots_product_idx on public.commission_snapshots (product_id);
create index commission_snapshots_payout_idx on public.commission_snapshots (provider_payout_id);

-- A commission may only be stored as paid when the provider reports it paid.
alter table public.commission_snapshots add constraint paid_requires_provider_paid
  check (status <> 'paid' or (provider_state = 'paid' and paid_at is not null));

create table public.download_entitlements (
  id                uuid primary key default gen_random_uuid(),
  order_id          uuid not null unique references public.orders (id) on delete cascade,
  customer_id       uuid references public.customers (id) on delete set null,
  product_id        uuid not null references public.products (id) on delete cascade,
  status            text not null default 'active' check (status in ('active', 'revoked', 'suspended')),
  access_token_hash text not null unique,
  download_count    integer not null default 0,
  max_downloads     integer,
  expires_at        timestamptz,
  granted_at        timestamptz not null default now(),
  revoked_at        timestamptz,
  revoke_reason     text
);
create index download_entitlements_customer_idx on public.download_entitlements (customer_id);

create table public.download_events (
  id              uuid primary key default gen_random_uuid(),
  entitlement_id  uuid not null references public.download_entitlements (id) on delete cascade,
  asset_id        uuid references public.product_assets (id) on delete set null,
  created_at      timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Ops
-- ---------------------------------------------------------------------
create table public.webhook_events (
  id                  uuid primary key default gen_random_uuid(),
  provider            text not null check (provider in ('stripe', 'rewardful')),
  external_event_id   text not null,
  event_type          text not null,
  processing_status   text not null default 'received'
                      check (processing_status in ('received', 'processed', 'failed', 'ignored')),
  attempts            integer not null default 1,
  last_error          text,
  received_at         timestamptz not null default now(),
  processed_at        timestamptz,
  unique (provider, external_event_id)
);

create table public.audit_logs (
  id              uuid primary key default gen_random_uuid(),
  actor_user_id   uuid,
  action          text not null,
  resource_type   text not null,
  resource_id     text,
  metadata        jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now()
);
create index audit_logs_created_idx on public.audit_logs (created_at desc);
create index audit_logs_resource_idx on public.audit_logs (resource_type, resource_id);

create table public.sync_state (
  key             text primary key,
  last_synced_at  timestamptz,
  last_status     text,
  last_error      text
);

create table public.platform_settings (
  key         text primary key,
  value       jsonb not null,
  updated_at  timestamptz not null default now()
);

create table public.contact_messages (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  email       text not null,
  message     text not null,
  created_at  timestamptz not null default now()
);

create table public.rate_limits (
  key           text not null,
  window_start  timestamptz not null,
  hits          integer not null default 0,
  primary key (key, window_start)
);

-- Returns true when the call is ALLOWED.
create or replace function public.hit_rate_limit(p_key text, p_limit integer, p_window_seconds integer)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_window timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_hits integer;
begin
  insert into public.rate_limits (key, window_start, hits) values (p_key, v_window, 1)
  on conflict (key, window_start) do update set hits = public.rate_limits.hits + 1
  returning hits into v_hits;
  delete from public.rate_limits where window_start < now() - interval '1 day';
  return v_hits <= p_limit;
end $$;
revoke all on function public.hit_rate_limit(text, integer, integer) from public, anon, authenticated;

-- Atomic download accounting (service role only). Returns false when the
-- entitlement is inactive, expired, or out of downloads.
create or replace function public.consume_download(p_entitlement_id uuid, p_asset_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_ok boolean;
begin
  update public.download_entitlements
     set download_count = download_count + 1
   where id = p_entitlement_id
     and status = 'active'
     and (expires_at is null or expires_at > now())
     and (max_downloads is null or download_count < max_downloads)
  returning true into v_ok;
  if v_ok then
    insert into public.download_events (entitlement_id, asset_id) values (p_entitlement_id, p_asset_id);
  end if;
  return coalesce(v_ok, false);
end $$;
revoke all on function public.consume_download(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Audit triggers (admin-managed resources)
-- ---------------------------------------------------------------------
create or replace function public.audit_row_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_id text;
  v_meta jsonb := '{}'::jsonb;
begin
  v_id := coalesce((case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end) ->> 'id', null);
  if tg_op = 'UPDATE' then
    select coalesce(jsonb_object_agg(n.key, n.value), '{}'::jsonb) into v_meta
    from jsonb_each(to_jsonb(new)) n
    where n.key not in ('updated_at') and (to_jsonb(old) -> n.key) is distinct from n.value;
  end if;
  insert into public.audit_logs (actor_user_id, action, resource_type, resource_id, metadata)
  values (auth.uid(), lower(tg_op), tg_table_name, v_id, jsonb_build_object('changes', v_meta));
  return coalesce(new, old);
end $$;

create trigger audit_products after insert or update or delete on public.products
  for each row execute function public.audit_row_change();
create trigger audit_product_licenses after insert or update or delete on public.product_licenses
  for each row execute function public.audit_row_change();
create trigger audit_product_assets after insert or delete on public.product_assets
  for each row execute function public.audit_row_change();
create trigger audit_affiliates after update on public.affiliates
  for each row execute function public.audit_row_change();
create trigger audit_platform_settings after insert or update or delete on public.platform_settings
  for each row execute function public.audit_row_change();
create trigger audit_profiles_role after update of role on public.profiles
  for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------
alter table public.profiles              enable row level security;
alter table public.affiliates            enable row level security;
alter table public.product_categories    enable row level security;
alter table public.products              enable row level security;
alter table public.product_assets        enable row level security;
alter table public.product_licenses      enable row level security;
alter table public.affiliate_products    enable row level security;
alter table public.customers             enable row level security;
alter table public.orders                enable row level security;
alter table public.referral_attributions enable row level security;
alter table public.commission_snapshots  enable row level security;
alter table public.download_entitlements enable row level security;
alter table public.download_events       enable row level security;
alter table public.webhook_events        enable row level security;
alter table public.audit_logs            enable row level security;
alter table public.sync_state            enable row level security;
alter table public.platform_settings     enable row level security;
alter table public.contact_messages      enable row level security;
alter table public.rate_limits           enable row level security;

-- profiles
create policy profiles_self_read on public.profiles for select to authenticated
  using (auth_user_id = auth.uid() or public.is_admin());
create policy profiles_self_update on public.profiles for update to authenticated
  using (auth_user_id = auth.uid() or public.is_admin())
  with check (auth_user_id = auth.uid() or public.is_admin());

-- affiliates
create policy affiliates_self_read on public.affiliates for select to authenticated
  using (id = public.current_affiliate_id() or public.is_admin());
create policy affiliates_self_update on public.affiliates for update to authenticated
  using (id = public.current_affiliate_id() or public.is_admin())
  with check (id = public.current_affiliate_id() or public.is_admin());

-- catalog: public sees published only; admins see/manage all
create policy categories_public_read on public.product_categories for select to anon, authenticated using (true);
create policy categories_admin_write on public.product_categories for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy products_public_read on public.products for select to anon, authenticated
  using (status = 'published' or public.is_admin());
create policy products_admin_insert on public.products for insert to authenticated
  with check (public.is_admin());
create policy products_admin_update on public.products for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy products_admin_delete on public.products for delete to authenticated
  using (public.is_admin());

-- Assets: public may see image/promo metadata of published products; deliverables are admin-only.
create policy assets_public_promo_read on public.product_assets for select to anon, authenticated
  using (
    asset_type in ('product_image', 'promo_image', 'marketing_resource')
    and exists (select 1 from public.products p where p.id = product_id and p.status = 'published')
  );
create policy assets_admin_all on public.product_assets for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy licenses_admin_all on public.product_licenses for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Enrollment rows are created by the server (tracking link provisioning); affiliates read their own.
create policy affiliate_products_self_read on public.affiliate_products for select to authenticated
  using (affiliate_id = public.current_affiliate_id() or public.is_admin());
create policy affiliate_products_admin_write on public.affiliate_products for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Customers / orders / entitlements: customers see their own; admins see all; affiliates never.
create policy customers_self_read on public.customers for select to authenticated
  using (auth_user_id = auth.uid() or public.is_admin());
create policy orders_customer_read on public.orders for select to authenticated
  using (
    public.is_admin()
    or customer_id in (select c.id from public.customers c where c.auth_user_id = auth.uid())
  );
create policy entitlements_customer_read on public.download_entitlements for select to authenticated
  using (
    public.is_admin()
    or customer_id in (select c.id from public.customers c where c.auth_user_id = auth.uid())
  );
create policy download_events_admin_read on public.download_events for select to authenticated
  using (public.is_admin());

-- Attribution & commissions: affiliates see their own (no customer PII in these tables).
create policy attributions_self_read on public.referral_attributions for select to authenticated
  using (affiliate_id = public.current_affiliate_id() or public.is_admin());
create policy commissions_self_read on public.commission_snapshots for select to authenticated
  using (affiliate_id = public.current_affiliate_id() or public.is_admin());

-- Ops tables: admin read only (writes happen with service role)
create policy webhook_events_admin_read on public.webhook_events for select to authenticated using (public.is_admin());
create policy audit_logs_admin_read on public.audit_logs for select to authenticated using (public.is_admin());
create policy sync_state_auth_read on public.sync_state for select to authenticated using (true);
create policy settings_admin_all on public.platform_settings for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy contact_admin_read on public.contact_messages for select to authenticated using (public.is_admin());
-- rate_limits: no policies -> no client access

-- ---------------------------------------------------------------------
-- Reporting RPCs
-- ---------------------------------------------------------------------
create or replace function public.admin_metrics()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v jsonb;
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'published_products', (select count(*) from products where status = 'published' and not is_sample),
    'registered_affiliates', (select count(*) from affiliates),
    'active_affiliates', (select count(*) from affiliates where status = 'active'),
    'total_orders', (select count(*) from orders where payment_status <> 'pending' and payment_status <> 'failed'),
    'gross_sales_cents', (select coalesce(sum(amount_cents), 0) from orders where payment_status in ('paid', 'refunded', 'partially_refunded', 'disputed')),
    'refunds_cents', (select coalesce(sum(refunded_amount_cents), 0) from orders),
    'affiliate_sales_cents', (
      select coalesce(sum(o.amount_cents), 0) from orders o
      join referral_attributions r on r.order_id = o.id
      where r.attribution_status = 'confirmed' and o.payment_status in ('paid', 'partially_refunded')),
    'commission_liabilities_cents', (select coalesce(sum(amount_cents), 0) from commission_snapshots where status in ('pending', 'approved', 'scheduled')),
    'paid_commissions_cents', (select coalesce(sum(amount_cents), 0) from commission_snapshots where status = 'paid'),
    'commission_last_synced_at', (select last_synced_at from sync_state where key = 'rewardful_commissions'),
    'top_products', (
      select coalesce(jsonb_agg(t), '[]'::jsonb) from (
        select p.id, p.name, count(o.id) as orders, coalesce(sum(o.amount_cents), 0) as sales_cents
        from orders o join products p on p.id = o.product_id
        where o.payment_status in ('paid', 'partially_refunded')
        group by p.id, p.name order by sales_cents desc limit 10) t),
    'top_affiliates', (
      select coalesce(jsonb_agg(t), '[]'::jsonb) from (
        select a.id, pr.full_name, count(r.id) as conversions, coalesce(sum(o.amount_cents), 0) as sales_cents
        from referral_attributions r
        join affiliates a on a.id = r.affiliate_id
        join profiles pr on pr.id = a.user_id
        join orders o on o.id = r.order_id
        where r.attribution_status = 'confirmed' and o.payment_status in ('paid', 'partially_refunded')
        group by a.id, pr.full_name order by sales_cents desc limit 10) t),
    'sales_by_category', (
      select coalesce(jsonb_agg(t), '[]'::jsonb) from (
        select coalesce(c.name, 'Uncategorized') as category, count(o.id) as orders, coalesce(sum(o.amount_cents), 0) as sales_cents
        from orders o join products p on p.id = o.product_id
        left join product_categories c on c.id = p.category_id
        where o.payment_status in ('paid', 'partially_refunded')
        group by c.name order by sales_cents desc) t)
  ) into v;
  return v;
end $$;
revoke all on function public.admin_metrics() from public, anon;
grant execute on function public.admin_metrics() to authenticated;

-- Per-affiliate, per-product performance from LOCAL attribution records.
create or replace function public.affiliate_product_performance(p_product_id uuid default null)
returns table (product_id uuid, conversions bigint, refunded bigint)
language sql stable security definer set search_path = public as $$
  select r.product_id,
         count(*) filter (where r.attribution_status = 'confirmed'),
         count(*) filter (where r.attribution_status = 'reversed')
  from referral_attributions r
  where r.affiliate_id = public.current_affiliate_id()
    and (p_product_id is null or r.product_id = p_product_id)
  group by r.product_id
$$;
revoke all on function public.affiliate_product_performance(uuid) from public, anon;
grant execute on function public.affiliate_product_performance(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Grants (Supabase roles)
-- ---------------------------------------------------------------------
grant usage on schema public to anon, authenticated;
grant select on public.products, public.product_categories, public.product_assets to anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
revoke all on public.rate_limits from anon, authenticated;
