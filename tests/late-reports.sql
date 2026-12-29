-- Synthetic profile only. No Telegram calls. Run after late-reports.sql.
begin;
insert into sfp_test.employees(code,display_name,team) values('T9997','Тест Демо','IQOS');
insert into sfp_test.members(subject,kind,employee_id) select 'tg:111111:555555','HOSTESS',id from sfp_test.employees where code='T9997';
set local role service_role;
do $check$
declare
 actor text:='tg:111111:555555';
 manager text;
 stamp bigint:=floor(extract(epoch from clock_timestamp()))::bigint;
 d date:=sfp_test.event_day(to_timestamp(stamp),'report');
 mon date:=date_trunc('month',d)::date;
 staff uuid;
 message jsonb; r jsonb;
begin
 select subject into strict manager from sfp_test.members where active and kind='ADMIN' and subject like 'lab:%' and expires is null;
 perform 1 from sfp_test.revision where id for update;
 select id into strict staff from sfp_test.employees where code='T9997';
 message:=jsonb_build_object('action','hook','month',to_char(mon,'YYYY-MM'),'timestamp',stamp,'updated',stamp,'event','report',
    'values',jsonb_build_object('ecc',18),'eventKey','fixture/8900123001112');
 r:=public.sfp_test_request(actor,message);
 if r->>'accepted' is distinct from 'true' then raise exception 'partial rejected';end if;
 message:=message||'{"values":{"ecc":11,"meet":2,"ea":1,"h":5.5},"eventKey":"fixture/8900123001111"}';
 r:=public.sfp_test_request(actor,message);
 if r->>'accepted' is distinct from 'true' then raise exception 'missing plan lost event';end if;
 perform public.sfp_test_request(actor,message);
 if not exists(select from sfp_test.kpi_daily where employee_id=staff and work_date=d and source='daily'
    and ecc=18 and meet=2 and ea=1 and hours=5.5) then raise exception 'same second or reordering';end if;
 r:=public.sfp_test_request(manager,jsonb_build_object('action','dashboard','month',to_char(mon,'YYYY-MM')));
 if coalesce((r->>'waitingForPlan')::int,0)<1 then raise exception 'missing admin warning';end if;
 insert into sfp_test.plans(employee_id,ym,grade,ecc,meet,ea,h) values(staff,mon,'Базовый',350,60,18,126);
 r:=public.sfp_test_request(actor,jsonb_build_object('action','dashboard','month',to_char(mon,'YYYY-MM')));
 if jsonb_array_length(r->'roster') is distinct from 1 or not exists(select from jsonb_array_elements(r#>'{roster,0,reports}') v
   where v->>'date'=d::text and v->>'source'='daily' and v->>'ecc'='18') then raise exception 'report not visible';end if;
 r:=public.sfp_test_request(manager,jsonb_build_object('action','reports','month',to_char(mon,'YYYY-MM'),
   'revision',(select rev from sfp_test.revision where id),'date',d,'source','manual',
   'rows','[{"id":"T9997","ecc":33,"meet":5,"ea":2,"h":8}]'::jsonb));
 if r?'error' then raise exception 'manual correction';end if;
 perform public.sfp_test_request(actor,message||'{"eventKey":"fixture/8900123001113"}');
 if not exists(select from sfp_test.kpi_daily where employee_id=staff and work_date=d and source='daily' and ecc=33 and hours=8)
   then raise exception 'stale event overwrote manual result';end if;
end $check$;
select 'passed' as late_reports;
rollback;
