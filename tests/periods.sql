-- Run the whole file as a single transaction on the four-profile Nov/Dec 2026 fixture.
begin;
set local role service_role;
do $qa$
declare
 a text; u text; v text; obs text; cmd jsonb:='{"month":"2026-11","action":"closeMonth"}';
 rev0 bigint; x jsonb; r jsonb; snap jsonb; before0 jsonb; item jsonb;
 personal jsonb:='{"action":"myYear","month":"2026-01"}';
begin
 select subject into strict a from sfp_test.members where active and kind='ADMIN' and subject like 'lab:%' and expires is null;
 select subject into strict obs from sfp_test.members where active and kind='OBSERVER' and subject like 'lab:%';
 select subject into strict u from sfp_test.members m join sfp_test.employees e on e.id=m.employee_id where e.code='T01' and m.active and m.subject like 'lab:%';
 select subject into strict v from sfp_test.members m join sfp_test.employees e on e.id=m.employee_id where e.code='T02' and m.active and m.subject like 'lab:%';
 select rev into strict rev0 from sfp_test.revision where id for update;
 if exists(select from sfp_test.month_events where ym='2026-11-01') then raise exception 'use the untouched fixture';end if;
 if has_table_privilege('anon','sfp_test.month_events','select') or has_table_privilege('authenticated','sfp_test.month_events','select')
 or has_function_privilege('authenticated','public.sfp_test_request(text,jsonb)','execute')
 or has_function_privilege('anon','sfp_test.before_periods(text,jsonb)','execute') then raise exception 'privileges';end if;
 cmd:=cmd||jsonb_build_object('revision',rev0);
 if public.sfp_test_request(obs,cmd)->>'error' is distinct from 'DENIED'
 or public.sfp_test_request(u,cmd)->>'error' is distinct from 'DENIED'
 or public.sfp_test_request(a,personal)->>'error' is distinct from 'DENIED'
 or public.sfp_test_request(obs,personal)->>'error' is distinct from 'DENIED'
 or public.sfp_test_request(u,personal||'{"id":"T02"}')->>'error' is distinct from 'DENIED'
 then raise exception 'role boundary';end if;
 if public.sfp_test_request(a,cmd||'{"month":"2099-12"}')->>'error' is distinct from 'TOO_EARLY'
 or public.sfp_test_request(a,cmd||'{"revision":0}')->>'error' is distinct from 'CONFLICT'
 then raise exception 'future or stale close';end if;
 -- A plan with only a mid-month cut cannot be closed.
 begin
    insert into sfp_test.plans(employee_id,ym,grade,ecc,meet,ea,h)
     select id,'2026-10-01','Базовый',100,20,4,60 from sfp_test.employees where code='T01';
    insert into sfp_test.kpi_daily(employee_id,work_date,source,ecc,meet,ea,hours,origin)
     select id,'2026-10-27','official',12,5,1,20,'official' from sfp_test.employees where code='T01';
    if public.sfp_test_request(a,cmd||'{"month":"2026-10"}')->>'error' is distinct from 'MISSING_CUT' then raise exception 'missing final cut';end if;
    raise exception using errcode='Z0001';
 exception when sqlstate 'Z0001' then null;
 end;
 before0:=public.sfp_test_request(a,'{"action":"dashboard","month":"2026-12"}')->'roster';
 r:=public.sfp_test_request(a,cmd);
 if r#>>'{period,closed}' is distinct from 'true' or (r->>'revision')::bigint is distinct from rev0+1
 or (select count(*) from sfp_test.inbox where topic='period/'||(rev0+1))<>4 then raise exception 'closing';end if;
 if public.sfp_test_request(a,cmd)->>'error' is distinct from 'CONFLICT' then raise exception 'duplicate close';end if;
 snap:=public.sfp_test_request(u,personal);
 if snap->>'own' is distinct from 'T01' or jsonb_array_length(snap->'archiveRows') is distinct from 2
 or not exists(select from jsonb_array_elements(snap->'archiveRows') y where y->>'month'='2026-11' and y->>'closed'='true')
 or exists(select from jsonb_array_elements(snap->'archiveRows') y where y->>'id'<>'T01')
 or exists(select from jsonb_array_elements(public.sfp_test_request(v,personal)->'archiveRows') y where y->>'id'<>'T02')
 then raise exception 'archive scope';end if;
 if public.sfp_test_request(a,'{"action":"dashboard","month":"2026-12"}')->'roster' is distinct from before0 then raise exception 'other month';end if;
 cmd:=cmd||jsonb_build_object('revision',rev0+1);
 for item in select jsonb_array_elements('[
  {"action":"reports","source":"official","date":"2026-11-30","rows":[{"id":"T01","ecc":375,"meet":60,"ea":15,"h":120.5}]},
  {"action":"reports","source":"manual","date":"2026-11-30"},
  {"action":"settings"},{"action":"manager"},{"action":"init"},{"action":"import","event":"report"},
  {"action":"schedule"},{"action":"hook","event":"report"}]'::jsonb) loop
   if public.sfp_test_request(a,cmd||item)->>'error' is distinct from 'LOCKED' then raise exception 'unlocked %',item->>'action';end if;
 end loop;
 if public.sfp_test_request(a,cmd)->>'error' is distinct from 'CONFLICT' then raise exception 'repeat close';end if;
 -- Check that the snapshot matches both views. Service accounts may not edit it.
 if has_table_privilege('service_role','sfp_test.month_events','update') or has_table_privilege('service_role','sfp_test.month_events','delete')
 or (select snapshot#>'{T01,rates}' from sfp_test.month_events where revision=rev0+1) is distinct from snap#>'{archiveRows,0,rates}'
 or public.sfp_test_request(u,'{"action":"dashboard","month":"2026-11"}')#>'{roster,0,rates}' is distinct from snap#>'{archiveRows,0,rates}' then raise exception 'frozen rates';end if;
 cmd:=cmd||'{"action":"reopenMonth"}';
 if public.sfp_test_request(v,cmd)->>'error' is distinct from 'DENIED' or public.sfp_test_request(obs,cmd)->>'error' is distinct from 'DENIED' then raise exception 'reopen role';end if;
 if public.sfp_test_request(a,cmd)#>>'{period,closed}' is distinct from 'false' then raise exception 'reopen';end if;
 r:=public.sfp_test_request(a,cmd||jsonb_build_object('revision',rev0+2)||'{"action":"reports","source":"official","date":"2026-11-30","rows":[{"id":"T01","ecc":375,"meet":60,"ea":15,"h":120.5}]}');
 if (r->>'revision')::bigint is distinct from rev0+3 then raise exception 'correction';end if;
 r:=public.sfp_test_request(a,cmd||jsonb_build_object('action','closeMonth','revision',rev0+3));
 if r#>>'{period,closed}' is distinct from 'true' or (select count(*) from sfp_test.month_events where ym='2026-11-01')<>3
 or (public.sfp_test_request(u,personal)#>>'{archiveRows,0,cut,h}')::numeric is distinct from 120.5 then raise exception 'new snapshot';end if;
end $qa$;
select 'passed' as month_closing_and_private_archive;
rollback;
