-- Only the in-app inbox of the isolated test project is affected.
create or replace function sfp_test.remind(at_time timestamptz) returns integer
language plpgsql security invoker set search_path='' as $$
declare
 local_time timestamp:=at_time at time zone 'Asia/Tashkent';
 d date:=local_time::date;
 h int:=extract(hour from local_time);
 n int;
begin
 if h not in (9,15,21) then return 0;end if;
 insert into sfp_test.inbox(employee_id,topic,message,destination,day)
 select e.id,'clock/'||d||'/'||h,
  case h when 9 then 'Смена в '||to_char(s.start_at,'HH24:MI')||'. Проверь график и план на день.'
    when 15 then case when v.started then 'Проверь дневные результаты и оставшийся план.' else 'По графику сегодня смена. Проверь отметку о начале работы.' end
    else case when v.opened then 'Открыта точка. В конце работы заверши визит.'
      when k.work_date is not null then 'Дневной отчёт получен. Сверь итог за '||to_char(d,'DD.MM')||'.'
      when i.pending then 'Отчёт за '||to_char(d,'DD.MM')||' неполный. Проверь недостающие поля и дополни до 01:00.'
      else 'Ждём дневной отчёт за '||to_char(d,'DD.MM')||' до 01:00.' end end,
  case when h=9 or (h=15 and not v.started) or (h=21 and v.opened) then 'calendar' else 'results' end,d
 from sfp_test.employees e
 left join sfp_test.schedule s on s.employee_id=e.id and s.day=d
 left join sfp_test.kpi_daily k on k.employee_id=e.id and k.work_date=d and k.source='daily'
 left join sfp_test.incoming i on i.employee_id=e.id and i.day=d
 cross join lateral (select count(*)>0 as started,coalesce(bool_or(ended is null),false) as opened from sfp_test.visit where employee_id=e.id and day=d) v
 where e.active and case when h=9 then s.day is not null
     else v.started or s.start_at<=local_time::time end
 on conflict(employee_id,topic) do nothing;
 get diagnostics n=row_count;
 return n;
end $$;
revoke all on function sfp_test.remind(timestamptz) from public,anon,authenticated;
grant execute on function sfp_test.remind(timestamptz) to service_role;

-- Resolve only an existing request for a missing report, never an open-visit alert.
create or replace function sfp_test.close_report_reminder() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 update sfp_test.inbox set seen=coalesce(seen,clock_timestamp()),
   message='Дневной отчёт за '||to_char(new.work_date,'DD.MM')||' получен.'
 where employee_id=new.employee_id and day=new.work_date
   and topic='clock/'||new.work_date||'/21' and destination='results';
 return new;
end $$;
revoke all on function sfp_test.close_report_reminder() from public,anon,authenticated;
grant execute on function sfp_test.close_report_reminder() to service_role;
create or replace trigger sfp_close_report_reminder after insert on sfp_test.kpi_daily
 for each row when (new.source='daily') execute function sfp_test.close_report_reminder();
