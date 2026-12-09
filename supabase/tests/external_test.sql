-- External sales pages / delivery tokens / payouts additions (real PostgreSQL). Run by scripts/test-db.sh.
\set ON_ERROR_STOP on

-- https-only thank-you pages
do $$ begin
  begin
    update public.products set thank_you_page_url = 'http://insecure.example/thanks' where slug = 'smart-credit';
    raise exception 'http thank-you page accepted';
  exception when check_violation then null;
  end;
  update public.products set thank_you_page_url = 'https://smartcreditmethod.com/thank-you' where slug = 'smart-credit';
  insert into public.webhook_events (provider, external_event_id, event_type) values ('stripe_connect', 'evt_connect_1', 'payout.paid');
  if (select auto_payouts from public.program_settings) is not true then raise exception 'auto_payouts default'; end if;
end $$;

-- delivery tokens: server only
insert into public.delivery_access_tokens (order_id, token_hash, expires_at)
values ('30000000-0000-0000-0000-0000000000b1', 'hash-1', now() + interval '1 day');

set role authenticated;
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000a"}';
do $$ begin
  begin
    perform 1 from public.delivery_access_tokens;
    raise exception 'affiliate can read delivery tokens';
  exception when insufficient_privilege then null;
  end;
  if exists (select 1 from public.approved_domains) then raise exception 'affiliate can read approved domains'; end if;
  begin
    insert into public.approved_domains (domain) values ('evil.example');
    raise exception 'affiliate approved a domain';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

set role anon;
set request.jwt.claims = '{"role":"anon"}';
do $$ begin
  begin
    perform 1 from public.approved_domains;
    raise exception 'anon can read approved domains';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

set role authenticated;
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-0000000000ad"}';
do $$ begin
  insert into public.approved_domains (domain) values ('smartcreditmethod.com');
  begin
    insert into public.approved_domains (domain) values ('https://bad value');
    raise exception 'invalid domain accepted';
  exception when check_violation then null;
  end;
  if (select count(*) from public.approved_domains) <> 1 then raise exception 'admin cannot manage approved domains'; end if;
end $$;
reset role;

select 'ALL EXTERNAL-PAGE TESTS PASSED' as result;
