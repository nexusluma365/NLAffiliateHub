-- Row Level Security / trigger assertions. Run with scripts/test-db.sh.
-- Every block raises an exception (failing the run) if a guarantee is broken.
\set ON_ERROR_STOP on

-- Fixtures (as superuser) ------------------------------------------------
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'alice@example.com', '{"full_name":"Alice A","signup_type":"affiliate","terms_accepted":"true"}'),
  ('00000000-0000-0000-0000-00000000000b', 'bob@example.com',   '{"full_name":"Bob B","signup_type":"affiliate","terms_accepted":"true"}'),
  ('00000000-0000-0000-0000-0000000000ad', 'admin@example.com', '{"full_name":"Admin"}'),
  ('00000000-0000-0000-0000-0000000000c1', 'carol@example.com', '{"full_name":"Carol Customer"}');
update public.profiles set role = 'admin' where email = 'admin@example.com';
update public.profiles set role = 'customer' where email = 'carol@example.com';

insert into public.products (id, name, slug, price_cents, status) values
  ('10000000-0000-0000-0000-000000000001', 'Draft Product', 'draft-product', 1000, 'draft'),
  ('10000000-0000-0000-0000-000000000002', 'Live Product', 'live-product', 2000, 'published');

insert into public.product_assets (product_id, asset_type, storage_key, file_name, mime_type, file_size)
values ('10000000-0000-0000-0000-000000000002', 'deliverable', 'products/live/file.zip', 'file.zip', 'application/zip', 100);

insert into public.customers (id, email, auth_user_id) values
  ('20000000-0000-0000-0000-000000000001', 'carol@example.com', '00000000-0000-0000-0000-0000000000c1'),
  ('20000000-0000-0000-0000-000000000002', 'dave@example.com', null);
insert into public.orders (id, customer_id, product_id, stripe_checkout_session_id, amount_cents, currency, payment_status) values
  ('30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000002', 'cs_1', 2000, 'usd', 'paid'),
  ('30000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002', 'cs_2', 2000, 'usd', 'paid');
insert into public.download_entitlements (order_id, customer_id, product_id, access_token_hash) values
  ('30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000002', 'h1'),
  ('30000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002', 'h2');

insert into public.commission_snapshots (affiliate_id, provider_commission_id, provider_state, amount_cents, currency, status)
select a.id, 'com_' || p.email, 'pending', 500, 'usd', 'pending'
from public.affiliates a join public.profiles p on p.id = a.user_id;

-- 1. Signup trigger created profiles and affiliate applications -----------
do $$ begin
  if (select count(*) from public.affiliates) <> 2 then raise exception 'expected 2 affiliate applications'; end if;
  if exists (select 1 from public.affiliates where status <> 'pending') then raise exception 'new affiliates must start pending'; end if;
end $$;

-- 2. Anonymous visitors see only published products, never deliverables ----
set role anon;
set request.jwt.claims = '{"role":"anon"}';
do $$ begin
  if exists (select 1 from public.products where status <> 'published') then raise exception 'anon can see unpublished products'; end if;
  if not exists (select 1 from public.products where slug = 'live-product') then raise exception 'anon cannot see published product'; end if;
  if exists (select 1 from public.product_assets where asset_type = 'deliverable') then raise exception 'anon can see deliverable assets'; end if;
end $$;
reset role;

-- 3. Affiliate isolation ----------------------------------------------------
set role authenticated;
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000a"}';
do $$ begin
  if (select count(*) from public.affiliates) <> 1 then raise exception 'affiliate sees other affiliates'; end if;
  if (select count(*) from public.profiles) <> 1 then raise exception 'affiliate sees other profiles'; end if;
  if (select count(*) from public.commission_snapshots) <> 1 then raise exception 'affiliate sees other commissions'; end if;
  if exists (select 1 from public.orders) then raise exception 'affiliate can see orders'; end if;
  if exists (select 1 from public.customers) then raise exception 'affiliate can see customers'; end if;
  if exists (select 1 from public.download_entitlements) then raise exception 'affiliate can see entitlements'; end if;
  if exists (select 1 from public.product_assets where asset_type = 'deliverable') then raise exception 'affiliate can see deliverables'; end if;
  if exists (select 1 from public.products where status <> 'published') then raise exception 'affiliate sees drafts'; end if;
end $$;

-- 3b. Affiliate cannot update another affiliate (0 rows affected)
do $$ declare n int; begin
  update public.affiliates set website_url = 'https://evil.example'
  where user_id = (select id from public.profiles where email = 'bob@example.com');
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'affiliate updated another affiliate'; end if;
end $$;

-- 3c. Affiliate cannot change own tracking identity or status
do $$ begin
  begin
    update public.affiliates set rewardful_affiliate_id = 'hijack', status = 'active';
    raise exception 'affiliate changed managed fields';
  exception when insufficient_privilege then null;
  end;
end $$;

-- 3d. Affiliate cannot escalate role
do $$ begin
  begin
    update public.profiles set role = 'admin';
    raise exception 'affiliate escalated role';
  exception when insufficient_privilege then null;
  end;
end $$;

-- 3e. Affiliate cannot create products or self-enroll with an arbitrary link
do $$ begin
  begin
    insert into public.products (name, slug, price_cents) values ('X', 'x-prod', 100);
    raise exception 'affiliate created product';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.affiliate_products (affiliate_id, product_id, referral_url)
    values (public.current_affiliate_id(), '10000000-0000-0000-0000-000000000002', 'https://evil.example');
    raise exception 'affiliate inserted enrollment';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- 4. Customer isolation ------------------------------------------------------
set role authenticated;
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-0000000000c1"}';
do $$ begin
  if (select count(*) from public.orders) <> 1 then raise exception 'customer sees other orders'; end if;
  if (select count(*) from public.download_entitlements) <> 1 then raise exception 'customer sees other entitlements'; end if;
end $$;
reset role;

-- 5. Admin can manage products but cannot publish directly -------------------
set role authenticated;
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-0000000000ad"}';
do $$ begin
  insert into public.products (name, slug, price_cents) values ('Admin Draft', 'admin-draft', 4900);
  if (select count(*) from public.products) < 3 then raise exception 'admin cannot see drafts'; end if;
  begin
    update public.products set status = 'published' where slug = 'admin-draft';
    raise exception 'admin bypassed publish workflow';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.products set price_cents = 1 where slug = 'live-product';
    raise exception 'admin changed price of live product';
  exception when insufficient_privilege then null;
  end;
  update public.products set full_description = 'Updated copy' where slug = 'live-product';
  if (select metrics ->> 'published_products' from (select public.admin_metrics() as metrics) m) is null then
    raise exception 'admin_metrics failed';
  end if;
end $$;
reset role;

-- 6. Service role publishes; audit log written --------------------------------
set request.jwt.claims = '{"role":"service_role"}';
update public.products set status = 'published' where slug = 'admin-draft';
do $$ begin
  if (select published_at from public.products where slug = 'admin-draft') is null then raise exception 'published_at not set'; end if;
  if (select count(*) from public.audit_logs where resource_type = 'products') < 3 then raise exception 'audit logs missing'; end if;
end $$;

-- 7. Paid commissions require provider confirmation ---------------------------
do $$ begin
  begin
    insert into public.commission_snapshots (provider_commission_id, provider_state, amount_cents, currency, status)
    values ('com_fake_paid', 'due', 100, 'usd', 'paid');
    raise exception 'commission marked paid without provider confirmation';
  exception when check_violation then null;
  end;
end $$;

-- 8. Webhook idempotency key and order uniqueness -----------------------------
do $$ begin
  insert into public.webhook_events (provider, external_event_id, event_type) values ('stripe', 'evt_1', 'checkout.session.completed');
  begin
    insert into public.webhook_events (provider, external_event_id, event_type) values ('stripe', 'evt_1', 'checkout.session.completed');
    raise exception 'duplicate webhook event accepted';
  exception when unique_violation then null;
  end;
  begin
    insert into public.download_entitlements (order_id, product_id, access_token_hash)
    values ('30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000002', 'h3');
    raise exception 'duplicate entitlement for one order accepted';
  exception when unique_violation then null;
  end;
end $$;

-- 9. Rate limiter --------------------------------------------------------------
do $$ begin
  if not public.hit_rate_limit('t', 2, 60) then raise exception 'first hit blocked'; end if;
  if not public.hit_rate_limit('t', 2, 60) then raise exception 'second hit blocked'; end if;
  if public.hit_rate_limit('t', 2, 60) then raise exception 'third hit allowed'; end if;
end $$;

-- 10. Atomic download accounting respects limits and status ------------------
do $$ declare e uuid; begin
  select id into e from public.download_entitlements where access_token_hash = 'h1';
  update public.download_entitlements set max_downloads = 1 where id = e;
  if not public.consume_download(e, null) then raise exception 'first download refused'; end if;
  if public.consume_download(e, null) then raise exception 'download limit not enforced'; end if;
  update public.download_entitlements set max_downloads = null, status = 'revoked' where id = e;
  if public.consume_download(e, null) then raise exception 'revoked entitlement allowed download'; end if;
end $$;

-- 11. Affiliates cannot execute service-only functions ---------------------------
set role authenticated;
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000a"}';
do $$ begin
  begin
    perform public.consume_download(gen_random_uuid(), null);
    raise exception 'authenticated user executed consume_download';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.admin_metrics();
    raise exception 'affiliate executed admin_metrics';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- 12. Phase 2: generated commission column and public site-content read ------------
insert into public.platform_settings (key, value) values ('public.faq', '[]'::jsonb), ('stripe.internal', '"secret-ish"'::jsonb);
do $$ begin
  if (select estimated_commission_cents from public.products where slug = 'sample-product-01') is null then raise exception 'estimated commission not generated'; end if;
  if exists (select 1 from public.products where commission_type = 'percentage'
             and estimated_commission_cents <> (price_cents * commission_value / 10000)) then raise exception 'estimated commission mismatch'; end if;
end $$;
set role anon;
set request.jwt.claims = '{"role":"anon"}';
do $$ begin
  if not exists (select 1 from public.platform_settings where key = 'public.faq') then raise exception 'anon cannot read public site content'; end if;
  if exists (select 1 from public.platform_settings where key not like 'public.%') then raise exception 'anon can read private settings'; end if;
end $$;
reset role;

-- 13. Phase 3: notifications, alerts, attribution source, realtime ------------
insert into public.referral_attributions (order_id, affiliate_id, product_id, provider_referral_id, attribution_status, attribution_source, sale_amount_cents, currency)
select '30000000-0000-0000-0000-000000000001', a.id, '10000000-0000-0000-0000-000000000002', 'ref-1', 'submitted', 'checkout_candidate', 2000, 'usd'
from public.affiliates a join public.profiles p on p.id = a.user_id where p.email = 'alice@example.com';
insert into public.affiliate_notifications (affiliate_id, kind, title, body, dedupe_key)
select a.id, 'sale_detected', 'Sale detected', 'x', 'sale:' || p.email
from public.affiliates a join public.profiles p on p.id = a.user_id;

do $$ begin
  -- a checkout candidate can never be stored as confirmed
  begin
    update public.referral_attributions set attribution_status = 'confirmed' where provider_referral_id = 'ref-1';
    raise exception 'candidate attribution was confirmed without provider';
  exception when check_violation then null;
  end;
  -- alerts: insert returns true, repeat returns false and counts, resolve then re-raise reopens
  if public.raise_system_alert('t:1', 'critical', 'test', 'T', 'm', 'a') is not true then raise exception 'new alert not reported as opened'; end if;
  if public.raise_system_alert('t:1', 'critical', 'test', 'T', 'm', 'a') is not false then raise exception 'repeat alert reported as new'; end if;
  if (select occurrences from public.system_alerts where dedupe_key = 't:1') <> 2 then raise exception 'occurrences not counted'; end if;
  if public.resolve_system_alerts(array['t:1']) <> 1 then raise exception 'alert not resolved'; end if;
  if public.raise_system_alert('t:1', 'critical', 'test', 'T', 'm', 'a') is not true then raise exception 'reopened alert not reported'; end if;
  -- realtime publication contains the affiliate-visible tables
  if (select count(*) from pg_publication_tables where pubname = 'supabase_realtime'
      and tablename in ('referral_attributions', 'commission_snapshots', 'affiliate_notifications', 'system_alerts')) <> 4 then
    raise exception 'realtime publication incomplete';
  end if;
end $$;

set role authenticated;
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000a"}';
do $$ begin
  if (select count(*) from public.affiliate_notifications) <> 1 then raise exception 'affiliate sees other notifications'; end if;
  if (select count(*) from public.referral_attributions) <> 1 then raise exception 'affiliate cannot see own candidate sale'; end if;
  if exists (select 1 from public.system_alerts) then raise exception 'affiliate can see system alerts'; end if;
  begin
    insert into public.affiliate_notifications (affiliate_id, kind, title, body, dedupe_key)
    select affiliate_id, 'welcome', 'x', 'x', 'forged' from public.affiliate_notifications limit 1;
    raise exception 'affiliate inserted a notification';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.raise_system_alert('t:2', 'info', 'x', 'x', 'x', 'x');
    raise exception 'affiliate raised a system alert';
  exception when insufficient_privilege then null;
  end;
  perform public.mark_notifications_read();
  if exists (select 1 from public.affiliate_notifications where read_at is null) then raise exception 'notifications not marked read'; end if;
  update public.profiles set email_notifications = false where email = 'alice@example.com';
  if (select email_notifications from public.profiles) is not false then raise exception 'affiliate cannot change email preference'; end if;
end $$;
reset role;
do $$ begin
  if (select count(*) from public.affiliate_notifications where read_at is null) <> 1 then raise exception 'mark_notifications_read touched another affiliate'; end if;
end $$;

set role authenticated;
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-0000000000ad"}';
do $$ begin
  if not exists (select 1 from public.system_alerts) then raise exception 'admin cannot read alerts'; end if;
  update public.system_alerts set status = 'resolved', resolved_at = now() where dedupe_key = 't:1';
  if (select status from public.system_alerts where dedupe_key = 't:1') <> 'resolved' then raise exception 'admin cannot resolve alerts'; end if;
end $$;
reset role;

-- Account settings hardening (20261212000000): terms acceptance is server-managed, and a verified
-- auth email change is copied to the profile.
set role authenticated;
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000a"}';
do $$ begin
  begin
    update public.affiliates set terms_accepted_at = now() - interval '5 years';
    raise exception 'affiliate rewrote terms_accepted_at';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.affiliates set application_date = now() - interval '5 years';
    raise exception 'affiliate rewrote application_date';
  exception when insufficient_privilege then null;
  end;
  update public.affiliates set website_url = 'https://alice.example.com';
  if (select website_url from public.affiliates) <> 'https://alice.example.com' then raise exception 'affiliate cannot edit website'; end if;
end $$;
reset role;
update auth.users set email = 'Alice.New@Example.com' where id = '00000000-0000-0000-0000-00000000000a';
do $$ begin
  if not exists (select 1 from public.profiles where email = 'alice.new@example.com') then raise exception 'auth email change not synced to profile'; end if;
end $$;
update auth.users set email = 'alice@example.com' where id = '00000000-0000-0000-0000-00000000000a';

select 'ALL RLS TESTS PASSED' as result;
