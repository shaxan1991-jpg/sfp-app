-- Limited restore rehearsal, SFP TEST fixtures only. No permanent writes, no calls to Telegram.
-- Temporary copies never contain tokens, names, Telegram logins or attachments.
begin;
set local role service_role;
create temporary table staff_copy on commit drop as
 select id,code,team,active,started_on,retired_on from sfp_test.employees;
create temporary table plan_copy on commit drop as
 select employee_id,ym,ecc,meet,ea,h,grade,gt,tg,calls,yap from sfp_test.plans;
create temporary table fact_copy on commit drop as
 select employee_id,work_date,source,ecc,meet,ea,hours,origin,saved_at from sfp_test.kpi_daily;
alter table staff_copy add primary key(id), add unique(code);
alter table plan_copy add primary key(employee_id,ym), add foreign key(employee_id) references staff_copy(id);
alter table fact_copy add primary key(employee_id,work_date,source), add foreign key(employee_id) references staff_copy(id);
create temporary table restored (like fact_copy including all) on commit drop;
create temporary table booked on commit drop as
 select * from fact_copy where source='daily' order by work_date desc, employee_id limit 1;
do $check$
begin
 if (select count(*) from staff_copy)<>4 or not exists(select from booked) or
    exists(select from fact_copy f where not exists(select from plan_copy p
      where p.employee_id=f.employee_id and p.ym=date_trunc('month',f.work_date)::date))
    then raise exception 'Use four complete SFP TEST fixtures';end if;
 -- Rebuild a snapshot missing one entry and verify that the gap is detected.
 insert into restored select * from fact_copy except select * from booked;
 if not exists(select * from fact_copy except select * from restored) then raise exception 'Missing entry not detected';end if;
 insert into restored select * from booked on conflict do nothing;
 insert into restored select * from booked on conflict do nothing;
 if exists(select * from fact_copy except select * from restored) or
    exists(select * from restored except select * from fact_copy) then raise exception 'Invalid restore or duplicate';end if;
 -- A correction made after the backup must survive replay of the older snapshot.
 update restored f set ecc=f.ecc+1,saved_at=f.saved_at+interval '1 minute' from booked b
  where (f.employee_id,f.work_date,f.source)=(b.employee_id,b.work_date,b.source);
 insert into restored select * from fact_copy
  on conflict(employee_id,work_date,source) do update set ecc=excluded.ecc,saved_at=excluded.saved_at
  where excluded.saved_at>restored.saved_at;
 if (select count(*) from restored)<>(select count(*) from fact_copy)
    or not exists(select from restored f join booked b using(employee_id,work_date,source)
      where f.ecc=b.ecc+1 and f.saved_at>b.saved_at)
    then raise exception 'Lost post-snapshot correction';end if;
end $check$;
select 'passed' as restore_drill,(select count(*) from staff_copy) profiles,
 (select count(*) from plan_copy) plans,(select count(*) from fact_copy) reports;
rollback;
