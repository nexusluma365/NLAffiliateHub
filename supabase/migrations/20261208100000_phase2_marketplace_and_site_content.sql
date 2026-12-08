-- Phase 2 (additive only): marketplace sorting by commission amount, and
-- admin-editable public site content (FAQ answers, program policy text).

-- Estimated gross commission per qualifying sale, derived from approved terms.
-- Integer division floors to the cent, matching shared/money.ts estimateCommissionCents.
alter table public.products
  add column estimated_commission_cents integer
  generated always as (
    case when commission_type = 'percentage'
         then (price_cents::bigint * commission_value / 10000)::integer
         else least(commission_value, price_cents) end
  ) stored;

create index products_estimated_commission_idx on public.products (estimated_commission_cents) where status = 'published';
create index products_published_at_idx on public.products (published_at desc) where status = 'published';

-- Settings whose key starts with "public." are site copy that visitors may read
-- (e.g. public.faq, public.program). All other settings remain admin-only.
create policy settings_public_read on public.platform_settings for select to anon, authenticated
  using (key like 'public.%');
grant select on public.platform_settings to anon;
