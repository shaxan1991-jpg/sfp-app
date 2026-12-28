-- Run as a single transaction on the four-profile lab. Use an unopened January.
begin;
set local role service_role;
do $qa$
declare
 owner_key text; employee_key text; observer_key text;
 jan date:=(date_trunc('year',now() at time zone 'Asia/Tashkent')+interval '1 year')::date;
 cmd jsonb:=jsonb_build_object('action','dashboard','month',to_char(jan,'YYYY-MM'));
 r jsonb; entry jsonb; edit jsonb; batch jsonb; k text; rev0 bigint;
begin
 select subject into strict owner_key from sfp_test.members where kind='ADMIN' and active and subject like 'lab:%' and expires is null;
 select subject into strict observer_key from sfp_test.members where kind='OBSERVER' and active and subject like 'lab:%';
 select subject into strict employee_key from sfp_test.members m join sfp_test.employees e on e.id=m.employee_id where e.code='T01' and m.active and m.subject like 'lab:%';
 select rev into strict rev0 from sfp_test.revision where id for update;
 if sfp_test.event_day(jan::timestamp at time zone 'Asia/Samarkand','report') is distinct from jan-1
 or sfp_test.event_day((jan+time '00:59:59') at time zone 'Asia/Samarkand','report') is distinct from jan-1
 or sfp_test.event_day((jan+time '01:00') at time zone 'Asia/Samarkand','report') is distinct from jan
 then raise exception 'late report date';end if;
 if exists(select from sfp_test.plans where ym=jan) then raise exception 'January already open';end if;
 r:=public.sfp_test_request(owner_key,cmd||jsonb_build_object('action','init','revision',rev0));
 if jsonb_array_length(r->'roster') is distinct from 4 or
  exists(select from sfp_test.plans where ym=jan and num_nonnulls(gt,tg,calls,yap)>0) or
  exists(select from sfp_test.schedule where day>=jan and day<jan+interval '1 month')
 then raise exception 'bad rollover';end if;
 rev0:=rev0+1;
 if public.sfp_test_request(owner_key,cmd||jsonb_build_object('action','init','revision',rev0))->>'error' is distinct from 'CONFLICT'
 then raise exception 'duplicate init';end if;
 entry:='{"id":"T01","grade":"Мастер","h":120,"ecc":326,"meet":60,"ea":18,"tg":null,"gt":null,"calls":null,"yap":null}';
 edit:=cmd||jsonb_build_object('action','settings','rows',jsonb_build_array(entry),'revision',rev0);
 if public.sfp_test_request(employee_key,edit)->>'error' is distinct from 'DENIED' or
    public.sfp_test_request(observer_key,edit)->>'error' is distinct from 'DENIED'
 then raise exception 'write permissions';end if;
 r:=public.sfp_test_request(owner_key,edit);
 if r#>>'{roster,0,settings,ecc}' is distinct from '326' or r#>>'{roster,0,settings,grade}' is distinct from 'Мастер'
 then raise exception 'future plan';end if;
 if public.sfp_test_request(owner_key,edit)->>'error' is distinct from 'CONFLICT' then raise exception 'stale revision';end if;
 rev0:=rev0+1;
 foreach k in array array['tg','gt','calls','yap'] loop
   batch:=jsonb_build_array(entry||'{"ecc":999}',entry||jsonb_build_object('id','T02',k,0));
   r:=public.sfp_test_request(owner_key,edit||jsonb_build_object('rows',batch,'revision',rev0));
   if r->>'error' is distinct from 'INVALID' then raise exception 'early result %',k;end if;
 end loop;
 foreach k in array array['manual','official','telegram'] loop
   r:=public.sfp_test_request(owner_key,cmd||jsonb_build_object('action','reports','source',k,'date',jan,
     'revision',rev0,'rows','[{"id":"T01","ecc":1,"meet":1,"ea":0,"h":1}]'::jsonb));
   if r->>'error' is distinct from 'INVALID' then raise exception 'future report %',k;end if;
 end loop;
 if exists(select from sfp_test.kpi_daily where work_date>=jan and work_date<jan+interval '1 month')
 or (select rev from sfp_test.revision where id) is distinct from rev0 then raise exception 'invalid writes';end if;
 r:=public.sfp_test_request(owner_key,cmd||jsonb_build_object('action','schedule','id','T01','days',
    jsonb_build_array(jsonb_build_object('date',jan+3,'off',false,'start','12:00','place','','h',6)),'revision',rev0));
 if r#>>'{ops,0,schedule,0,date}' is distinct from (jan+3)::text then raise exception 'calendar';end if;
 r:=public.sfp_test_request(employee_key,cmd);
 if r->>'own' is distinct from 'T01' or jsonb_array_length(r->'roster') is distinct from 1
  or r#>>'{roster,0,id}' is distinct from 'T01' or r#>>'{roster,0,settings,ecc}' is distinct from '326'
 then raise exception 'employee visibility or partial write'; end if;
 r:=public.sfp_test_request(observer_key,cmd);
 if jsonb_array_length(r->'roster') is distinct from 4 or exists(
    select from jsonb_array_elements(r->'roster') x where x->>'rates' is not null or x->>'history' is not null)
 then raise exception 'observer visibility';end if;
end $qa$;
select 'passed' as january_rollover;
rollback;
