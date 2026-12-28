-- Isolated fixtures only. Run the entire file as a single transaction.
begin;
set local role service_role;
do $test$
declare
 owner_key text; employee_key text; r jsonb; req jsonb; n bigint; h integer;
 a uuid; b uuid; c uuid; f uuid;
 dt date:=date '2091-02-12';
begin
 select subject into strict owner_key from sfp_test.members where active and kind='ADMIN' and subject like 'lab:%' and expires is null;
 select id into strict a from sfp_test.employees where code='T01' and active;
 select id into strict b from sfp_test.employees where code='T02' and active;
 select id into strict c from sfp_test.employees where code='T03' and active;
 select id into strict f from sfp_test.employees where code='T04' and active;
 select subject into strict employee_key from sfp_test.members where active and kind='HOSTESS' and employee_id=a and subject like 'lab:%';
 if exists(select from sfp_test.plans where ym='2091-02-01') or exists(select from sfp_test.inbox where day between dt and dt+1) then raise exception 'fixture month not empty';end if;
 select rev into n from sfp_test.revision where id for update;
 r:=public.sfp_test_request(owner_key,jsonb_build_object('action','init','month','2091-02','revision',n));
 if r?'error' then raise exception 'fixture month';end if;
 req:=jsonb_build_object('action','schedule','id','T01','month','2091-02','revision',n+1,'days',
    '[{"date":"2091-02-12","off":false,"start":"12:00","place":"","h":6},{"date":"2091-02-13","off":false,"start":"14:00","place":"","h":5}]'::jsonb);
 if public.sfp_test_request(employee_key,req)->>'error' is distinct from 'DENIED' then raise exception 'staff edit';end if;
 r:=public.sfp_test_request(owner_key,req);
 if r?'error' or (select count(*) from sfp_test.schedule where employee_id=a and day in (dt,dt+1))<>2 then raise exception 'schedule';end if;
 if public.sfp_test_request(owner_key,req)->>'error' is distinct from 'CONFLICT' then raise exception 'old revision';end if;
 if (select count(*) from sfp_test.inbox where day='2091-02-01' and topic like 'plan/%' and employee_id=a)<>1 then raise exception 'plan notice';end if;
 r:=public.sfp_test_request(employee_key,'{"action":"dashboard","month":"2091-02"}');
 if jsonb_array_length(r->'ops') is distinct from 1 or jsonb_array_length(r#>'{ops,0,schedule}') is distinct from 2 then raise exception 'private schedule';end if;
 r:=public.sfp_test_request(owner_key,req||jsonb_build_object('revision',n+2,'days','[{"date":"2091-02-13","off":true}]'::jsonb));
 if r?'error' or exists(select from sfp_test.schedule where employee_id=a and day=dt+1) then raise exception 'day off';end if;

 insert into sfp_test.schedule(employee_id,day,start_at,hours) values(b,dt,'22:00',2),(c,dt,'13:00',6);
 insert into sfp_test.incoming(employee_id,day,values_seen,changed,pending) values(c,dt,'{"ecc":0,"meet":0}',now(),true);
 foreach h in array array[8,9,15,21,22] loop
  perform sfp_test.remind((dt+make_time(h,0,0)) at time zone 'Asia/Samarkand');
  if sfp_test.remind((dt+make_time(h,0,0)) at time zone 'Asia/Samarkand')<>0 then raise exception 'duplicate';end if;
 end loop;
 if (select count(*) from sfp_test.inbox where employee_id=a and day=dt and topic like 'clock/%')<>3
   or not exists(select from sfp_test.inbox where employee_id=a and day=dt and topic like 'clock/%/9' and message like '%12:00%')
   or not exists(select from sfp_test.inbox where employee_id=a and day=dt and topic like 'clock/%/15' and destination='calendar')
   or not exists(select from sfp_test.inbox where employee_id=a and day=dt and topic like 'clock/%/21' and message like '%01:00%' and seen is null)
   then raise exception 'daily clock';end if;
 if (select count(*) from sfp_test.inbox where employee_id=b and day=dt)<>1
   or not exists(select from sfp_test.inbox where employee_id=b and day=dt and topic like 'clock/%/9')
   or exists(select from sfp_test.inbox where employee_id=f and day=dt) then raise exception 'future or free';end if;
 if not exists(select from sfp_test.inbox where employee_id=c and day=dt and topic like 'clock/%/21' and message like '%неполный%') then raise exception 'partial';end if;
 if sfp_test.event_day('2091-02-13 00:59:59+05','report')<>dt
   or sfp_test.event_day('2091-02-13 01:00:00+05','report')<>dt+1
   or sfp_test.event_day('2091-02-13 01:59:59+05','start')<>dt then raise exception 'wrong date';end if;
 insert into sfp_test.kpi_daily(employee_id,work_date,source,ecc,meet,ea,hours,origin)
   values(a,dt,'official',40,5,1,6,'official');
 if exists(select from sfp_test.inbox where employee_id=a and day=dt and seen is not null) then raise exception 'official is not daily';end if;
 insert into sfp_test.kpi_daily(employee_id,work_date,source,ecc,meet,ea,hours,origin)
   values(a,sfp_test.event_day('2091-02-13 00:59:59+05','report'),'daily',0,0,0,0,'telegram');
 if (select count(*) from sfp_test.inbox where employee_id=a and day=dt and seen is not null)<>1
   or not exists(select from sfp_test.inbox where employee_id=a and day=dt and topic like 'clock/%/21' and seen is not null and message like '%получен%')
   or exists(select from sfp_test.inbox where employee_id=c and day=dt and seen is not null) then raise exception 'late resolution';end if;

 -- A closed unscheduled visit still counts. An open visit keeps its own alert.
 insert into sfp_test.visit(employee_id,day,started,ended,source) values
   (b,dt+1,'2091-02-13 10:00+05','2091-02-13 13:00+05','fixture');
 insert into sfp_test.kpi_daily(employee_id,work_date,source,ecc,meet,ea,hours,origin)
   values(b,dt+1,'daily',6,1,1,3,'manual');
 if exists(select from sfp_test.visit where employee_id=f and ended is null) then raise exception 'T04 busy';end if;
 insert into sfp_test.visit(employee_id,day,started,source) values(f,dt+1,'2091-02-13 10:00+05','fixture');
 perform sfp_test.remind('2091-02-13 15:00+05');
 perform sfp_test.remind('2091-02-13 21:00+05');
 insert into sfp_test.kpi_daily(employee_id,work_date,source,ecc,meet,ea,hours,origin)
   values(f,dt+1,'daily',4,1,0,3,'manual');
 if exists(select from sfp_test.inbox where employee_id=a and day=dt+1)
   or not exists(select from sfp_test.inbox where employee_id=b and day=dt+1 and topic like 'clock/%/15' and destination='results')
   or not exists(select from sfp_test.inbox where employee_id=b and day=dt+1 and topic like 'clock/%/21' and message like '%получен%')
   or not exists(select from sfp_test.inbox where employee_id=f and day=dt+1 and topic like 'clock/%/21' and destination='calendar' and seen is null)
   then raise exception 'visit reminders';end if;
end $test$;
select 'passed' as shift_and_inbox_checks;
rollback;
