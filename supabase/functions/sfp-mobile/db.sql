-- SFP Mini App, monthly dashboard and shift date. Invoker rights only.
create function sfp_private.mobile_read(actor text, first_day date, line_day date default null)
returns jsonb language plpgsql stable security invoker set search_path='' as $mobile$
declare
 today date:=(now() at time zone 'Asia/Tashkent')::date;
 next_day date:=(first_day+interval '1 month')::date;
 selected date:=coalesce(line_day,least(next_day-1,today));
 caller text; subject text; result jsonb; extra jsonb; pay jsonb;
begin
 if not exists(select from sfp_private.integration where singleton and read_enabled)
 or first_day is null or extract(day from first_day)<>1 or first_day>today or first_day<date '2000-01-01'
 or selected<first_day or selected>=next_day or selected>today then return null;end if;
 select kind,staff_code into strict caller,subject from sfp_private.roles
 where state='ready' and telegram_id=actor and kind in ('HOSTESS','OBSERVER','ADMIN');
 result:=sfp_private.month_summary(actor,first_day);
 if result->>'role' is distinct from caller then return null;end if;
 result:=result||jsonb_build_object('today',today,'line',sfp_private.shift_line(actor,selected));
 if caller='OBSERVER' then return result;end if;
 if caller='HOSTESS' and (subject is null or jsonb_array_length(result->'cards')>1
    or exists(select from jsonb_array_elements(result->'cards') f where f->>'code' is distinct from subject)) then return null; end if;
 pay:=sfp_private.official_pay(actor,first_day);
 select coalesce(jsonb_object_agg(s.code,jsonb_build_object(
   'grade',p.grade,
   'thresholds',case when p.staff_code is not null then jsonb_build_object('gt',p.gt,'tg',p.tg,'calls',p.calls,'yap',p.yap) end,
   'daily',coalesce((select jsonb_agg(to_jsonb(v) order by v.day desc)
      from sfp_private.daily_values(s.code,first_day,next_day) v where v.day<=today),'[]'::jsonb),
   'cuts',coalesce((select jsonb_agg(jsonb_build_object('day',f.work_date,'ecc',f.ecc,'meet',f.meet,'ea',f.ea,'hours',f.hours) order by f.work_date desc)
      from sfp_private.facts f where f.staff_code=s.code and f.source='official'
        and f.work_date>=first_day and f.work_date<next_day and f.work_date<=today),'[]'::jsonb),
   'pay',coalesce((select jsonb_agg(x-'name'-'code' order by x->>'cut' desc) from jsonb_array_elements(pay->'history') x where x->>'code'=s.code),'[]'::jsonb)
 )),'{}'::jsonb) into extra
 from sfp_private.staff s
 left join sfp_private.plans p on p.staff_code=s.code and p.month_start=first_day
 where (caller='ADMIN' or s.code=subject) and exists(select from jsonb_array_elements(result->'cards') f where f->>'code'=s.code);
 return result||jsonb_build_object('extra',extra);
exception when no_data_found or too_many_rows then return null;
end $mobile$;
revoke all on function sfp_private.mobile_read(text,date,date) from public,anon,authenticated,service_role;
