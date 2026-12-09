-- Account settings hardening (additive, no data changes).
--
-- 1. Keep profiles.email in step with auth.users.email. Affiliates change their email in Account
--    Settings through Supabase's verified email-change flow (double confirmation); once Supabase
--    applies the change, this trigger copies it to the profile. Users still cannot edit
--    profiles.email directly (protect_profile_columns blocks it).
-- 2. Affiliates may edit only website_url and promo_channel on their own row. terms_accepted_at,
--    application_date, created_at and last_provision_error are now server/admin-managed too, so the
--    record of when the affiliate terms were accepted cannot be rewritten from the browser.
--
-- Rollback (reverses both changes):
--   drop trigger if exists on_auth_user_email_changed on auth.users;
--   drop function if exists public.sync_profile_email();
--   then re-run the protect_affiliate_columns() definition from 20261210000000_first_party_affiliate_ledger.sql.

create or replace function public.sync_profile_email()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.email is not null and new.email is distinct from old.email then
    update public.profiles set email = lower(new.email) where auth_user_id = new.id;
  end if;
  return new;
end $$;

revoke all on function public.sync_profile_email() from public, anon, authenticated;

drop trigger if exists on_auth_user_email_changed on auth.users;
create trigger on_auth_user_email_changed after update of email on auth.users
  for each row execute function public.sync_profile_email();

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
     or new.stripe_payouts_enabled is distinct from old.stripe_payouts_enabled
     or new.terms_accepted_at is distinct from old.terms_accepted_at
     or new.application_date is distinct from old.application_date
     or new.created_at is distinct from old.created_at
     or new.last_provision_error is distinct from old.last_provision_error then
    raise exception 'Not permitted to change managed affiliate fields' using errcode = '42501';
  end if;
  return new;
end $$;
