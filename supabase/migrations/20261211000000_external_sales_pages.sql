-- =====================================================================
-- External sales pages, thank-you pages, secure delivery access, and
-- automatic Stripe Connect payouts with bank-payout tracking.
-- Additive and backward compatible with existing products/orders/payouts.
-- =====================================================================

-- 1. Per-product thank-you page (customers are sent here after Stripe confirms payment)
alter table public.products add column thank_you_page_url text
  check (thank_you_page_url is null or thank_you_page_url ~ '^https://[^\s]+$');

-- 2. Domains approved to host sales pages and thank-you pages.
-- Affiliate links and post-payment redirects only ever go to the site itself or to these hosts,
-- which prevents open redirects. Managed by admins in Admin → Settings.
create table public.approved_domains (
  domain      text primary key check (domain ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'),
  note        text,
  created_by  uuid,
  created_at  timestamptz not null default now()
);
alter table public.approved_domains enable row level security;
create policy approved_domains_admin_all on public.approved_domains for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
revoke all on public.approved_domains from anon;
grant select, insert, update, delete on public.approved_domains to authenticated;
grant all on public.approved_domains to service_role;
create trigger audit_approved_domains after insert or update or delete on public.approved_domains
  for each row execute function public.audit_row_change();

-- 3. Short-lived delivery access tokens issued after a verified payment (thank-you pages).
-- Only a SHA-256 hash is stored; the token itself lives in the redirect URL for a limited time.
create table public.delivery_access_tokens (
  id          uuid primary key default gen_random_uuid(),
  order_id    uuid not null references public.orders (id) on delete cascade,
  token_hash  text not null unique,
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now()
);
create index delivery_access_tokens_order_idx on public.delivery_access_tokens (order_id);
alter table public.delivery_access_tokens enable row level security;
-- No client policies: server (service role) only.
revoke all on public.delivery_access_tokens from anon, authenticated;
grant all on public.delivery_access_tokens to service_role;

-- 4. Automatic payouts and bank-payout confirmation
alter table public.program_settings add column auto_payouts boolean not null default true;
alter table public.payouts
  add column bank_payout_id text,
  add column bank_paid_at   timestamptz;

-- Connect webhook events are logged and de-duplicated like platform events.
alter table public.webhook_events drop constraint if exists webhook_events_provider_check;
alter table public.webhook_events add constraint webhook_events_provider_check
  check (provider in ('stripe', 'stripe_connect', 'rewardful'));
