-- Test lab only. Run as one transaction with both real demo links untouched.
begin;
set local role service_role;
do $qa$
declare
 admin_key text; viewer text; worker text; tg sfp_test.telegram_lab%rowtype;
 date0 date:=(now() at time zone 'Asia/Samarkand')::date;
 m text:=to_char(date0,'YYYY-MM'); next_m text:=to_char(date0+interval '1 month','YYYY-MM');
 rev0 bigint; id1 text; id2 text; code0 text; hook0 text; acct text; other text;
 req jsonb; a jsonb; b jsonb; c jsonb; r jsonb; stamp bigint; n int;
begin
 select subject into strict admin_key from sfp_test.members where kind='ADMIN' and active and subject like 'lab:%' and expires is null;
 select subject into strict viewer from sfp_test.members where kind='OBSERVER' and active and subject like 'lab:%';
 select subject into strict worker from sfp_test.members m0 join sfp_test.employees e on e.id=m0.employee_id where m0.active and e.code='T01' and m0.subject like 'lab:%';
 select * into strict tg from sfp_test.telegram_lab where singleton and room is not null for update;
 select rev into rev0 from sfp_test.revision where id for update;
 hook0:='hook:'||tg.digest;acct:='tg:'||tg.bot||':9988011122334';other:='tg:'||tg.bot||':9988011122335';
 if exists(select from sfp_test.members where subject in (acct,other)) then raise exception 'fixture occupied';end if;
 req:=jsonb_build_object('month',m,'revision',rev0,'action','addStaff','name','Аудит 1','team','IQOS','grade','Базовый','ecc',320,'meet',55,'ea',13,'h',127);
 if public.sfp_test_request(viewer,req)->>'error' is distinct from 'DENIED' or public.sfp_test_request(worker,req)->>'error' is distinct from 'DENIED'
 or public.sfp_test_request(admin_key,req||'{"action":"archiveStaff","id":"T01"}')->>'error' is distinct from 'DENIED'
 or public.sfp_test_request(admin_key,req||'{"month":"2025-01"}')->>'error' is distinct from 'CURRENT_ONLY'
 then raise exception 'permissions';end if;
 r:=public.sfp_test_request(admin_key,req);
 id1:=r->>'staffChanged';
 if id1 is null or id1 in ('T01','T02','T03','T04') or public.sfp_test_request(admin_key,req)->>'error' is distinct from 'CONFLICT'
 then raise exception 'add/duplicate';end if;
 rev0:=rev0+1;
 if public.sfp_test_request(admin_key,req||jsonb_build_object('revision',rev0))->>'error' is distinct from 'SAME_NAME' then raise exception 'duplicate name';end if;
 a:=jsonb_build_object('action','peer','profile',id1,'bot',tg.bot,'hash',repeat('f',64));
 r:=public.sfp_test_pair(admin_key,a);
 if r->>'expires' is null then raise exception 'invite';end if;
 b:=jsonb_build_object('action','redeem','sender','9988011122334','room','9988011122334','purpose','peer','hash',repeat('f',64));
 r:=public.sfp_test_pair(hook0,b);code0:=r->>'ticket';
 if code0 is null or r->>'profile' is distinct from id1 or public.sfp_test_pair(hook0,b)->>'error' is distinct from 'DENIED'
 then raise exception 'ticket/replay';end if;
 stamp:=floor(extract(epoch from clock_timestamp()))::bigint+1;
 c:=jsonb_build_object('action','event','room',tg.room,'sender','9988011122334','update','8900123001111','standalone',true,'event',
  jsonb_build_object('action','hook','timestamp',stamp,'updated',stamp,'month',m,'event','report','values','{"ecc":18,"meet":3,"ea":1,"h":6.5}'::jsonb));
 if public.sfp_test_pair(hook0,c)->>'error' is distinct from 'DENIED' or
    public.sfp_test_pair(admin_key,a||'{"action":"approvePeer","ticket":"bad"}')->>'error' is distinct from 'CONFLICT'
 then raise exception 'unapproved';end if;
 r:=public.sfp_test_pair(admin_key,jsonb_build_object('action','approvePeer','profile',id1,'ticket',code0));
 update sfp_test.plans set ym=(ym-interval '1 month')::date where ym=(m||'-01')::date and employee_id=(select id from sfp_test.employees where code=id1);
 if r?'error' or public.sfp_test_pair(hook0,c)->>'accepted' is distinct from 'true' then raise exception 'approval';end if;
 if coalesce((public.sfp_test_request(admin_key,jsonb_build_object('action','dashboard','month',m))->>'waitingForPlan')::int,0)<1 then raise exception 'missing plan event';end if;
 update sfp_test.plans set ym=(m||'-01')::date where ym<(m||'-01')::date and employee_id=(select id from sfp_test.employees where code=id1);
 perform public.sfp_test_pair(hook0,c);
 perform public.sfp_test_pair(hook0,jsonb_set(c||'{"update":"8900123001100"}','{event,values,ecc}','2'));
 r:=public.sfp_test_request(acct,jsonb_build_object('action','dashboard','month',m));
 if r->>'own' is distinct from id1 or jsonb_array_length(r->'roster') is distinct from 1 or jsonb_array_length(r#>'{roster,0,reports}') is distinct from 1
   or r?'directory' or r#>>'{roster,0,reports,0,ecc}' is distinct from '18' then raise exception 'employee isolation';end if;
 rev0:=rev0+1;
 a:=jsonb_build_object('action','archiveStaff','month',m,'revision',rev0,'id',id1);
 r:=public.sfp_test_request(admin_key,a);
 if r->>'staffChanged' is distinct from id1 or public.sfp_test_request(acct,jsonb_build_object('action','myYear','month',m))->>'error' is distinct from 'DENIED'
   or public.sfp_test_pair(hook0,c||'{"update":"8900123001112"}')->>'error' is distinct from 'DENIED'
   or public.sfp_test_pair(hook0,b)->>'error' is distinct from 'DENIED'
 then raise exception 'revocation';end if;
 rev0:=rev0+1;
 r:=public.sfp_test_request(admin_key,jsonb_build_object('action','reports','month',m,'revision',rev0,'source','official','date',date0,'rows',
  jsonb_build_array(jsonb_build_object('id',id1,'ecc',30,'meet',7,'ea',2,'h',8))));
 if r?'error' or (select count(*) from sfp_test.kpi_daily k join sfp_test.employees e on k.employee_id=e.id where e.code=id1)<>2 then raise exception 'late settlement';end if;
 rev0:=rev0+1;
 r:=public.sfp_test_request(admin_key,req||jsonb_build_object('revision',rev0,'name','Аудит 2'));
 id2:=r->>'staffChanged';rev0:=rev0+1;
 if id2 is null or id2=id1 or exists(select from sfp_test.kpi_daily k join sfp_test.employees e on e.id=k.employee_id where e.code=id2)
    or exists(select from sfp_test.members m0 join sfp_test.employees e on e.id=m0.employee_id where e.code=id2)
    or exists(select from sfp_test.inbox i join sfp_test.employees e on i.employee_id=e.id where e.code in (id1,id2))
 then raise exception 'history inherited';end if;
 if not exists(select from sfp_test.plans where ym=(next_m||'-01')::date) then
   r:=public.sfp_test_request(admin_key,jsonb_build_object('month',next_m,'action','init','revision',rev0));rev0:=rev0+1;
 else r:=public.sfp_test_request(admin_key,jsonb_build_object('month',next_m,'action','dashboard'));end if;
 if exists(select from jsonb_array_elements(r->'roster') z where z->>'id'=id1) or not exists(select from jsonb_array_elements(r->'roster') z where z->>'id'=id2)
 then raise exception 'rollover';end if;
 r:=public.sfp_test_request(admin_key,a||jsonb_build_object('action','restoreStaff','revision',rev0));
 if r->>'staffChanged' is distinct from id1 or exists(select from sfp_test.members where subject=acct and active) then raise exception 'restore';end if;
 perform public.sfp_test_pair(admin_key,jsonb_build_object('action','peer','bot',tg.bot,'profile',id1,'hash',repeat('e',64)));
 if public.sfp_test_pair(hook0,b||jsonb_build_object('sender','9988011122335','room','9988011122335','hash',repeat('e',64)))->>'error' is distinct from 'DENIED' then raise exception 'card recycled';end if;
 if (select count(*) from sfp_test.staff_events se join sfp_test.employees e on e.id=se.employee_id where e.code=id1)<>3 then raise exception 'duplicates';end if;
end $qa$;
select 'passed' as staff_lifecycle;
rollback;
