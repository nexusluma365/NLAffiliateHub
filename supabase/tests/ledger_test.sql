-- First-party tracking, commission ledger and payout assertions (real PostgreSQL).
-- Run by scripts/test-db.sh after rls_test.sql. Every block raises on a broken guarantee.
\set ON_ERROR_STOP on

-- Fixtures --------------------------------------------------------------------
update public.affiliates set status = 'active'
 where user_id in (select id from public.profiles where email in ('alice@example.com', 'bob@example.com'));
insert into public.products (id, name, slug, price_cents, status, commission_type, commission_value) values
  ('10000000-0000-0000-0000-0000000000a1', 'Smart Credit DIY Playbook', 'smart-credit', 9700, 'published', 'percentage', 5000),
  ('10000000-0000-0000-0000-0000000000a2', 'Complete Digital Skill Bundle', 'digital-skills', 102700, 'published', 'percentage', 3000),
  ('10000000-0000-0000-0000-0000000000a3', 'Third Product', 'third-product', 4900, 'published', 'percentage', 4000),
  ('10000000-0000-0000-0000-0000000000a4', 'Fourth Product', 'fourth-product', 4900, 'published', 'percentage', 4000),
  ('10000000-0000-0000-0000-0000000000a5', 'Fifth Product', 'fifth-product', 4900, 'published', 'percentage', 4000);

create temporary table ids as
select (select a.id from public.affiliates a join public.profiles p on p.id = a.user_id where p.email = 'alice@example.com') as alice,
       (select a.id from public.affiliates a join public.profiles p on p.id = a.user_id where p.email = 'bob@example.com') as bob;
grant select on ids to authenticated;

-- 1. Public affiliate ids ---------------------------------------------------------
do $$ begin
  if exists (select 1 from public.affiliates where public_id !~ '^NL-AF-[0-9]{6}$') then raise exception 'bad public id format'; end if;
  if (select count(distinct public_id) from public.affiliates) <> (select count(*) from public.affiliates) then raise exception 'public ids not unique'; end if;
end $$;

-- 2. Two-product limit, replacement, history kept ---------------------------------
select 1 from public.select_affiliate_product((select alice from ids), '10000000-0000-0000-0000-0000000000a1', 'https://x/go/smart-credit?ref=A');
select 1 from public.select_affiliate_product((select alice from ids), '10000000-0000-0000-0000-0000000000a2', 'https://x/go/digital-skills?ref=A');
-- re-selecting an already active product is a no-op, not a limit violation
select 1 from public.select_affiliate_product((select alice from ids), '10000000-0000-0000-0000-0000000000a2', 'https://x/go/digital-skills?ref=A');
do $$ begin
  begin
    perform public.select_affiliate_product((select alice from ids), '10000000-0000-0000-0000-0000000000a3', 'https://x/go/third-product?ref=A');
    raise exception 'third product was accepted';
  exception when raise_exception then
    if sqlerrm not like 'selection_limit%' then raise; end if;
  end;
  -- direct writes (even as the service role) are also capped by the trigger
  begin
    insert into public.affiliate_products (affiliate_id, product_id, enrollment_status)
    values ((select alice from ids), '10000000-0000-0000-0000-0000000000a4', 'active');
    raise exception 'direct insert bypassed the limit';
  exception when raise_exception then
    if sqlerrm not like 'selection_limit%' then raise; end if;
  end;
end $$;
-- replace product 2 with product 3 atomically
select 1 from public.select_affiliate_product((select alice from ids), '10000000-0000-0000-0000-0000000000a3', 'https://x/go/third-product?ref=A', '10000000-0000-0000-0000-0000000000a2');
do $$ begin
  if (select count(*) from public.affiliate_products where affiliate_id = (select alice from ids) and enrollment_status = 'active') <> 2 then
    raise exception 'replace did not keep exactly two active selections'; end if;
  if not exists (select 1 from public.affiliate_products where affiliate_id = (select alice from ids)
                 and product_id = '10000000-0000-0000-0000-0000000000a2' and enrollment_status = 'removed' and removed_at is not null) then
    raise exception 'removed selection history was lost'; end if;
end $$;

-- 3. Click recording -----------------------------------------------------------------
create temporary table clicks (label text, click_id uuid, eligible boolean);
insert into clicks select 'c1', click_id, eligible from public.record_referral_click('smart-credit', (select public_id from public.affiliates where id = (select alice from ids)), 'visitor-aaaaaaaaaaaa', 'ip1', 'mobile', 'facebook.com', '{"utm_source":"fb"}');
insert into clicks select 'c2', click_id, eligible from public.record_referral_click('smart-credit', lower((select public_id from public.affiliates where id = (select alice from ids))), 'visitor-aaaaaaaaaaaa', 'ip1', 'mobile', null, '{}');
insert into clicks select 'not_selected', click_id, eligible from public.record_referral_click('fifth-product', (select public_id from public.affiliates where id = (select alice from ids)), 'visitor-bbbbbbbbbbbb', 'ip2', 'desktop', null, '{}');
insert into clicks select 'bad_ref', click_id, eligible from public.record_referral_click('smart-credit', 'NL-AF-999999', 'visitor-cccccccccccc', 'ip3', 'desktop', null, '{}');
do $$ begin
  if (select click_id from clicks where label = 'c1') is null or not (select eligible from clicks where label = 'c1') then raise exception 'eligible click not recorded'; end if;
  if (select is_unique from public.referral_clicks where id = (select click_id from clicks where label = 'c1')) is not true then raise exception 'first click not unique'; end if;
  if (select is_unique from public.referral_clicks where id = (select click_id from clicks where label = 'c2')) is not false then raise exception 'repeat click counted as unique'; end if;
  if (select eligible from clicks where label = 'not_selected') then raise exception 'click on unselected product marked eligible'; end if;
  if (select click_id from clicks where label = 'bad_ref') is not null then raise exception 'unknown affiliate recorded a click'; end if;
  if exists (select 1 from public.record_referral_click('no-such-product', 'NL-AF-001001', 'visitor-dddddddddddd', null, null, null, null)) then
    raise exception 'unknown product returned routing data'; end if;
end $$;
-- last click wins; click id fallback works without the cookie
do $$ declare r record; begin
  select * into r from public.resolve_referral('10000000-0000-0000-0000-0000000000a1', 'visitor-aaaaaaaaaaaa', null);
  if r.click_id <> (select click_id from clicks where label = 'c2') then raise exception 'resolve_referral is not last-click'; end if;
  select * into r from public.resolve_referral('10000000-0000-0000-0000-0000000000a1', null, (select click_id from clicks where label = 'c1'));
  if r.click_id is null then raise exception 'click id fallback failed'; end if;
  -- a click for product 1 never attributes a purchase of product 2
  if exists (select 1 from public.resolve_referral('10000000-0000-0000-0000-0000000000a2', 'visitor-aaaaaaaaaaaa', null)) then
    raise exception 'cross-product attribution'; end if;
  -- outside the attribution window
  update public.referral_clicks set created_at = now() - interval '31 days' where visitor_id = 'visitor-aaaaaaaaaaaa';
  if exists (select 1 from public.resolve_referral('10000000-0000-0000-0000-0000000000a1', 'visitor-aaaaaaaaaaaa', null)) then
    raise exception 'expired click attributed'; end if;
  update public.referral_clicks set created_at = now() where visitor_id = 'visitor-aaaaaaaaaaaa';
end $$;

-- 4. Commissions: idempotent, snapshot, partial refund, reversal --------------------------
insert into public.orders (id, product_id, stripe_checkout_session_id, amount_cents, currency, payment_status, affiliate_id) values
  ('30000000-0000-0000-0000-0000000000b1', '10000000-0000-0000-0000-0000000000a1', 'cs_l1', 9700, 'usd', 'paid', (select alice from ids)),
  ('30000000-0000-0000-0000-0000000000b2', '10000000-0000-0000-0000-0000000000a1', 'cs_l2', 9700, 'usd', 'paid', (select alice from ids)),
  ('30000000-0000-0000-0000-0000000000b3', '10000000-0000-0000-0000-0000000000a2', 'cs_l3', 102700, 'usd', 'paid', (select bob from ids));
do $$ declare r record; begin
  select * into r from public.record_commission('30000000-0000-0000-0000-0000000000b1', (select alice from ids), '10000000-0000-0000-0000-0000000000a1', null, 9700, 'percentage', 5000, 4850, 'usd', now() - interval '1 minute');
  if not r.created then raise exception 'commission not created'; end if;
  select * into r from public.record_commission('30000000-0000-0000-0000-0000000000b1', (select alice from ids), '10000000-0000-0000-0000-0000000000a1', null, 9700, 'percentage', 5000, 4850, 'usd', now());
  if r.created then raise exception 'duplicate commission created'; end if;
  if (select count(*) from public.commission_ledger where commission_id = r.commission_id) <> 1 then raise exception 'duplicate ledger entry'; end if;
  perform public.record_commission('30000000-0000-0000-0000-0000000000b2', (select alice from ids), '10000000-0000-0000-0000-0000000000a1', null, 9700, 'percentage', 5000, 4850, 'usd', null);
  if (select hold_until from public.commissions where order_id = '30000000-0000-0000-0000-0000000000b2') < now() + interval '29 days' then
    raise exception 'default hold period not applied'; end if;
  perform public.record_commission('30000000-0000-0000-0000-0000000000b3', (select bob from ids), '10000000-0000-0000-0000-0000000000a2', null, 102700, 'percentage', 3000, 30810, 'usd', now() - interval '1 minute');
end $$;

-- a later rate change does not touch existing commissions; snapshots are immutable
update public.products set commission_value = 1000 where id = '10000000-0000-0000-0000-0000000000a1';
do $$ begin
  if (select commission_value from public.commissions where order_id = '30000000-0000-0000-0000-0000000000b1') <> 5000 then raise exception 'rate change rewrote history'; end if;
  begin
    update public.commissions set commission_value = 9000 where order_id = '30000000-0000-0000-0000-0000000000b1';
    raise exception 'commission snapshot was editable';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.commission_ledger set amount_cents = 999999;
    raise exception 'ledger amount was editable';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.commission_ledger;
    raise exception 'ledger was deletable';
  exception when insufficient_privilege then null;
  end;
end $$;

-- partial refund (half) then replay, then full reversal of order b2
do $$ declare r record; begin
  select * into r from public.adjust_commission('30000000-0000-0000-0000-0000000000b2', 2425, 'partial refund');
  if r.delta_cents <> -2425 or r.new_status <> 'pending' then raise exception 'partial adjustment wrong: %', r; end if;
  select * into r from public.adjust_commission('30000000-0000-0000-0000-0000000000b2', 2425, 'partial refund');
  if r.delta_cents <> 0 then raise exception 'adjustment replay was not a no-op'; end if;
  select * into r from public.adjust_commission('30000000-0000-0000-0000-0000000000b2', 0, 'refunded');
  if r.new_status <> 'reversed' or r.delta_cents <> -2425 then raise exception 'reversal wrong: %', r; end if;
  if (select sum(amount_cents) from public.commission_ledger where commission_id = r.commission_id) <> 0 then raise exception 'reversed commission does not net to zero'; end if;
end $$;

-- 5. Approval and payouts -------------------------------------------------------------
do $$ declare n int; p public.payouts; begin
  select count(*) into n from public.approve_due_commissions();
  if n <> 2 then raise exception 'expected 2 approvals, got %', n; end if;
  -- below the minimum: no payout
  p := public.create_payout((select alice from ids), 'manual', 'usd', 999999, null);
  if p.id is not null then raise exception 'payout below minimum was created'; end if;
  p := public.create_payout((select alice from ids), 'manual', 'usd', 100, null);
  -- alice: approved 4850 + reversed b2 (+4850 -2425 -2425 = 0) => 4850
  if p.amount_cents <> 4850 then raise exception 'wrong payout amount %', p.amount_cents; end if;
  if public.create_payout((select alice from ids), 'manual', 'usd', 100, null) is not null then raise exception 'second in-flight payout created'; end if;
  if (select status from public.commissions where order_id = '30000000-0000-0000-0000-0000000000b1') <> 'scheduled' then raise exception 'commission not scheduled'; end if;
  begin
    perform public.complete_payout(p.id, null, null);
    raise exception 'payout marked paid without a reference';
  exception when check_violation then null;
  end;
  if not public.complete_payout(p.id, null, 'PAYPAL-TXN-1') then raise exception 'payout not completed'; end if;
  if public.complete_payout(p.id, null, 'PAYPAL-TXN-1') then raise exception 'payout completed twice'; end if;
  if (select status from public.commissions where order_id = '30000000-0000-0000-0000-0000000000b1') <> 'paid' then raise exception 'commission not paid'; end if;
end $$;

-- refund after payout => negative balance carried into the next payout
do $$ declare r record; bal int; begin
  update public.orders set payment_status = 'refunded' where id = '30000000-0000-0000-0000-0000000000b1';
  select * into r from public.adjust_commission('30000000-0000-0000-0000-0000000000b1', 0, 'refunded after payout');
  if r.previous_status <> 'paid' or r.new_status <> 'reversed' then raise exception 'clawback status wrong'; end if;
  select coalesce(sum(amount_cents), 0) into bal from public.payable_ledger_entries where affiliate_id = (select alice from ids);
  if bal <> -4850 then raise exception 'clawback balance wrong: %', bal; end if;
  if public.create_payout((select alice from ids), 'manual', 'usd', 0, null) is not null then raise exception 'payout created on negative balance'; end if;
end $$;

-- failed payout releases the balance and restores approval
do $$ declare p public.payouts; begin
  p := public.create_payout((select bob from ids), 'stripe_connect', 'usd', 100, null);
  if p.amount_cents <> 30810 then raise exception 'bob payout wrong'; end if;
  if not public.fail_payout(p.id, 'insufficient funds') then raise exception 'fail_payout did nothing'; end if;
  if (select status from public.commissions where order_id = '30000000-0000-0000-0000-0000000000b3') <> 'approved' then raise exception 'failed payout did not restore approval'; end if;
  if (select coalesce(sum(amount_cents), 0) from public.payable_ledger_entries where affiliate_id = (select bob from ids)) <> 30810 then raise exception 'failed payout did not release balance'; end if;
  if (select count(*) from public.payout_items where payout_id = p.id) <> 1 then raise exception 'payout history lost'; end if;
end $$;

-- dispute hold blocks approval; release re-enables it
insert into public.orders (id, product_id, stripe_checkout_session_id, amount_cents, currency, payment_status, affiliate_id) values
  ('30000000-0000-0000-0000-0000000000b4', '10000000-0000-0000-0000-0000000000a3', 'cs_l4', 4900, 'usd', 'paid', (select alice from ids));
do $$ begin
  perform public.record_commission('30000000-0000-0000-0000-0000000000b4', (select alice from ids), '10000000-0000-0000-0000-0000000000a3', null, 4900, 'percentage', 4000, 1960, 'usd', now() - interval '1 minute');
  perform public.hold_commission('30000000-0000-0000-0000-0000000000b4', 'dispute');
  update public.orders set payment_status = 'disputed' where id = '30000000-0000-0000-0000-0000000000b4';
  perform count(*) from public.approve_due_commissions();
  if (select status from public.commissions where order_id = '30000000-0000-0000-0000-0000000000b4') <> 'pending' then raise exception 'held commission approved'; end if;
  update public.orders set payment_status = 'paid' where id = '30000000-0000-0000-0000-0000000000b4';
  perform public.release_commission_hold('30000000-0000-0000-0000-0000000000b4');
  perform count(*) from public.approve_due_commissions();
  if (select status from public.commissions where order_id = '30000000-0000-0000-0000-0000000000b4') <> 'approved' then raise exception 'released commission not approved'; end if;
end $$;

-- 6. RLS: affiliates see only their own financial data and cannot write it -------------------
set role authenticated;
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000a"}';
do $$ declare s jsonb; begin
  if exists (select 1 from public.commissions where affiliate_id <> public.current_affiliate_id()) then raise exception 'affiliate sees other commissions'; end if;
  if (select count(*) from public.commissions) <> 3 then raise exception 'affiliate cannot see own commissions'; end if;
  if exists (select 1 from public.commission_ledger where affiliate_id <> public.current_affiliate_id()) then raise exception 'affiliate sees other ledger'; end if;
  if exists (select 1 from public.payouts where affiliate_id <> public.current_affiliate_id()) then raise exception 'affiliate sees other payouts'; end if;
  if exists (select 1 from public.referral_clicks) then raise exception 'affiliate can read raw clicks'; end if;
  if exists (select 1 from public.checkout_sessions) then raise exception 'affiliate can read checkout sessions'; end if;
  s := public.affiliate_dashboard_stats(30);
  if (s -> 'totals' ->> 'clicks')::int <> 3 then raise exception 'stats clicks wrong: %', s -> 'totals'; end if;
  if (s -> 'totals' ->> 'unique_clicks')::int <> 2 then raise exception 'stats unique clicks wrong'; end if;
  if (s -> 'totals' ->> 'orders')::int <> 3 then raise exception 'stats orders wrong'; end if;
  if (s -> 'totals' ->> 'paid_cents')::int <> 4850 then raise exception 'stats paid wrong'; end if;
  if jsonb_array_length(s -> 'daily') <> 30 then raise exception 'daily series wrong length'; end if;
  -- non-admins cannot read another affiliate's stats: the parameter is ignored
  s := public.affiliate_dashboard_stats(30, (select bob from ids));
  if (s -> 'totals' ->> 'paid_cents')::int <> 4850 then raise exception 'affiliate read another affiliate stats'; end if;
  begin
    perform public.admin_metrics();
    raise exception 'affiliate ran admin_metrics';
  exception when insufficient_privilege then null;
  end;
end $$;
do $$ begin
  begin
    insert into public.commissions (order_id, affiliate_id, product_id, basis_cents, commission_type, commission_value, original_amount_cents, amount_cents, currency)
    values ('30000000-0000-0000-0000-000000000001', public.current_affiliate_id(), '10000000-0000-0000-0000-0000000000a1', 1, 'percentage', 10000, 999999, 999999, 'usd');
    raise exception 'affiliate inserted a commission';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.commissions set amount_cents = 999999;
    raise exception 'affiliate updated a commission';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.affiliate_products (affiliate_id, product_id) values (public.current_affiliate_id(), '10000000-0000-0000-0000-0000000000a5');
    raise exception 'affiliate selected a product directly';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.products set commission_value = 10000 where id = '10000000-0000-0000-0000-0000000000a1';
    if found then raise exception 'affiliate changed a commission rate'; end if;
  exception when insufficient_privilege then null;
  end;
  begin
    update public.affiliates set payout_email = 'evil@example.com', public_id = 'NL-AF-000001';
    raise exception 'affiliate changed payout routing';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.select_affiliate_product(public.current_affiliate_id(), '10000000-0000-0000-0000-0000000000a5', 'x');
    raise exception 'affiliate called a service-role function';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.create_payout(public.current_affiliate_id(), 'manual', 'usd', 0, null);
    raise exception 'affiliate created a payout';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- 7. Admin reporting --------------------------------------------------------------------
set role authenticated;
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-0000000000ad"}';
do $$ declare m jsonb; begin
  m := public.admin_metrics();
  if (m ->> 'commissions_earned_cents') is null or (m ->> 'net_revenue_cents') is null then raise exception 'admin metrics incomplete'; end if;
  if (m ->> 'payouts_completed_cents')::int <> 4850 then raise exception 'completed payouts wrong'; end if;
  if (select count(*) from public.admin_affiliate_summary()) < 2 then raise exception 'affiliate summary missing rows'; end if;
  if (select count(*) from public.referral_clicks) = 0 then raise exception 'admin cannot read clicks'; end if;
end $$;
reset role;

select 'ALL LEDGER TESTS PASSED' as result;
