-- Integration check for a private demo project with T01 linked and T02 free.
-- Must be run inside a transaction. Discard all fixture events and invitations.
begin;
set local role service_role;
do $check$
declare
 owner_id text;
 b sfp_test.telegram_lab%rowtype;
 h text; r jsonb; invite jsonb; use_link jsonb; own jsonb; second jsonb; day0 date;
 actor2 text:='9988112233445'; user2 text;
 stamp bigint:=floor(extract(epoch from clock_timestamp()))::bigint;
begin
 select * into strict b from sfp_test.telegram_lab where singleton and room is not null for update;
 select subject into strict owner_id from sfp_test.members where kind='ADMIN' and active and subject like 'lab:%' and expires is null;
 if exists(select from sfp_test.telegram_peers x where x.code='T02' and (x.confirmed or x.account is not null or x.invite is not null)) then raise exception 'T02 in use';end if;
 h:='hook:'||b.digest;user2:='tg:'||b.bot||':'||actor2;
 day0:=sfp_test.event_day(to_timestamp(stamp),'report');
 invite:=jsonb_build_object('action','peer','hash',repeat('b',64),'bot',b.bot,'profile','T02');
 if public.sfp_test_pair(user2,invite)->>'error' is distinct from 'DENIED' then raise exception 'non-admin invite';end if;
 if public.sfp_test_pair(owner_id,invite||'{"profile":"T01"}')->>'error' is distinct from 'DENIED' then raise exception 'T01 reserved';end if;
 r:=public.sfp_test_pair(owner_id,invite);
 if r->>'expires' is null or r#>>'{peers,0,status}' is distinct from 'invited' then raise exception 'invite';end if;
 use_link:=jsonb_build_object('action','redeem','sender',actor2,'room',actor2,'purpose','peer','hash',repeat('b',64));
 if public.sfp_test_pair(h,use_link||jsonb_build_object('sender',b.account,'room',b.account))->>'error' is distinct from 'DENIED' then raise exception 'double binding';end if;
 if public.sfp_test_pair(h,use_link||jsonb_build_object('room',b.room))->>'error' is distinct from 'DENIED' then raise exception 'public link';end if;
 update sfp_test.telegram_peers set expires=now()-interval '1 minute' where code='T02';
 if public.sfp_test_pair(h,use_link)->>'error' is distinct from 'DENIED' then raise exception 'expired link';end if;
 perform public.sfp_test_pair(owner_id,invite);
 r:=public.sfp_test_pair(h,use_link);
 if r->>'profile' is distinct from 'T02' then raise exception 'redeem';end if;
 if r->>'ticket' is null then raise exception 'approval code';end if;
 if public.sfp_test_pair(owner_id,jsonb_build_object('action','approvePeer','profile','T02','ticket',r->>'ticket'))?'error' then raise exception 'approval';end if;
 if public.sfp_test_pair(h,use_link)->>'error' is distinct from 'DENIED' then raise exception 'replay';end if;
 if exists(select from sfp_test.members where subject=user2 and active) then raise exception 'premature login';end if;
 if public.sfp_test_pair(owner_id,invite)->>'error' is distinct from 'CONFLICT' then raise exception 'claim race';end if;
 second:=jsonb_build_object('action','event','room',b.room,'sender',actor2,'update','8999444333221','standalone',true,'event',
   jsonb_build_object('action','hook','timestamp',stamp+1,'updated',stamp+1,'event','report','month',to_char(day0,'YYYY-MM'),
    'values','{"ecc":12,"meet":3,"ea":1,"h":5.5}'::jsonb));
 own:=jsonb_set(second||jsonb_build_object('sender',b.account,'update','8999444333222'),'{event,values}','{"ecc":30,"meet":6,"ea":3,"h":7.5}');
 if public.sfp_test_pair(h,second||'{"room":"-1"}')->>'error' is distinct from 'DENIED' then raise exception 'foreign group';end if;
 if public.sfp_test_pair(h,second||jsonb_build_object('room',actor2))->>'error' is distinct from 'DENIED' then raise exception 'private activation';end if;
 if public.sfp_test_pair(h,jsonb_set(second,'{event,values}','{"ecc":12}'))->>'error' is distinct from 'DENIED' then raise exception 'partial activation';end if;
 if public.sfp_test_pair(h,own)->>'accepted' is distinct from 'true' then raise exception 'owner report';end if;
 if public.sfp_test_pair(h,second)->>'accepted' is distinct from 'true' then raise exception 'peer report';end if;
 perform public.sfp_test_pair(h,second);
 r:=public.sfp_test_report_prompt(h,jsonb_build_object('sender',actor2,'room',b.room,'timestamp',stamp+1,'update','8999444333223','action','prompt'));
 if r->>'allowed' is distinct from 'true' then raise exception 'peer prompt';end if;
 second:=jsonb_set(jsonb_set(second||'{"standalone":false,"update":"8999444333224"}','{event,values}','{"h":6.25}'),'{event,updated}',to_jsonb(stamp+2));
 if public.sfp_test_pair(h,second)->>'accepted' is distinct from 'true' then raise exception 'correction';end if;
 if (select count(*) from sfp_test.kpi_daily k join sfp_test.employees e on k.employee_id=e.id where k.work_date=day0 and k.source='daily' and
  ((e.code='T01' and k.ecc=30 and k.meet=6 and k.ea=3 and k.hours=7.5) or
   (e.code='T02' and k.ecc=12 and k.meet=3 and k.ea=1 and k.hours=6.25)))<>2 then raise exception 'mixed totals';end if;
 r:=public.sfp_test_request(user2,jsonb_build_object('action','dashboard','month',to_char(day0,'YYYY-MM')));
 if r->>'own' is distinct from 'T02' or jsonb_array_length(r->'roster') is distinct from 1 or r#>>'{roster,0,id}' is distinct from 'T02' then raise exception 'peer visibility';end if;
 r:=public.sfp_test_pair(owner_id,'{"action":"state"}');
 if r#>>'{peers,0,status}' is distinct from 'active' or r#>>'{peers,0,lastPlainReport}' is null or position(actor2 in r::text)>0 then raise exception 'admin summary';end if;
 if public.sfp_test_pair(owner_id,invite)->>'error' is distinct from 'CONFLICT' then raise exception 'active slot';end if;
 if public.sfp_test_pair(h,second||'{"sender":"123","update":"8999444333227"}')->>'error' is distinct from 'DENIED' then raise exception 'unknown sender';end if;
 perform public.sfp_test_pair(owner_id,'{"action":"dropPeer","profile":"T02"}');
 if exists(select from sfp_test.members where subject=user2 and active) or public.sfp_test_pair(h,second)->>'error' is distinct from 'DENIED'
    or not exists(select from sfp_test.telegram_lab where singleton and room=b.room and account=b.account)
    then raise exception 'revoke';end if;
end $check$;
select 'passed' as two_account_check,has_function_privilege('anon','public.sfp_test_pair(text,jsonb)','execute') as anon_access,has_table_privilege('authenticated','sfp_test.telegram_peers','select') as client_read;
rollback;
