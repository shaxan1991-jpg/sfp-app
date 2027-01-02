-- Snapshot of report functions with a separate coordinator-only gate.
create table sfp_private.pilot_access (
 singleton boolean primary key default true check (singleton),
 telegram_id text not null check (telegram_id ~ '^[1-9][0-9]{4,15}$'),
 enabled boolean not null default false
);
alter table sfp_private.pilot_access enable row level security;
revoke all on sfp_private.pilot_access from public, anon, authenticated, service_role;
insert into sfp_private.pilot_access(telegram_id)
select telegram_id from sfp_private.roles where kind='ADMIN' and state='ready';
create function sfp_private.pilot_allowed(actor text) returns boolean
language sql stable security invoker set search_path='' as $gate$
select exists(select from sfp_private.pilot_access p join sfp_private.roles r on r.telegram_id=p.telegram_id
 where p.singleton and p.enabled and r.kind='ADMIN' and r.state='ready' and p.telegram_id=actor)
 and 1=(select count(*) from sfp_private.roles where kind='ADMIN' and state='ready')
 and 1=(select count(*) from sfp_private.roles where telegram_id=actor and state='ready')
$gate$;
revoke all on function sfp_private.pilot_allowed(text) from public,anon,authenticated,service_role;
CREATE FUNCTION sfp_private.pilot_month_summary(actor_id text, first_day date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
with caller as (
 select r.kind,r.staff_code from sfp_private.roles r
 where r.state='ready' and r.telegram_id=actor_id and r.kind in ('HOSTESS','ADMIN','OBSERVER')
 and extract(day from first_day)=1 and sfp_private.pilot_allowed(actor_id)
), roster as (
 select s.code,s.full_name,s.team,c.kind
 from caller c join sfp_private.staff s on (c.kind in ('ADMIN','OBSERVER') or (c.kind='HOSTESS' and s.code=c.staff_code))
 where s.profile_started < first_day + interval '1 month'
 and exists (select from sfp_private.roles r where r.kind='HOSTESS' and r.state='ready' and r.staff_code=s.code)
), days as (
 select r.code,v.*,num_nonnulls(v.ecc,v.meet,v.ea,v.hours)=4 as complete
 from roster r cross join lateral sfp_private.daily_values(r.code,first_day,(first_day+interval '1 month')::date) v
), cards as (
 select r.code, jsonb_build_object(
 'name',r.full_name,'team',r.team,
 'plan',case when p.staff_code is not null then jsonb_build_object('ecc',p.ecc,'meet',p.meet,'ea',p.ea,'hours',p.hours) end,
 'official',to_jsonb(o),
 'dailyCount',d.n,'group',case when d.n>0 then jsonb_build_object('ecc',d.e,'meet',d.m,'ea',d.a,'hours',d.h) end,
 'current',case when d.n>0 or o.day is not null then jsonb_build_object(
 'ecc',coalesce(o.ecc,0)+coalesce(d.ae,0),'meet',coalesce(o.meet,0)+coalesce(d.am,0),
 'ea',coalesce(o.ea,0)+coalesce(d.aa,0),'hours',coalesce(o.hours,0)+coalesce(d.ah,0)) end
 )||case when r.kind='OBSERVER' then '{}'::jsonb else jsonb_build_object(
 'code',r.code,
 'draftDays',coalesce((select jsonb_agg(x.day order by x.day) from days x where x.code=r.code and not x.complete),'[]'::jsonb),
 'missingDays',coalesce((select jsonb_agg(s.work_date order by s.work_date) from sfp_private.shifts s
 where s.staff_code=r.code and s.work_date>=first_day and s.work_date<first_day+interval '1 month'
 and s.work_date < (now() at time zone 'Asia/Tashkent'-interval '1 hour')::date
 and not exists(select from days x where x.code=r.code and x.day=s.work_date)),'[]'::jsonb)) end as card
 from roster r left join sfp_private.plans p on p.staff_code=r.code and p.month_start=first_day
 left join lateral (select f.work_date as day,f.ecc,f.meet,f.ea,f.hours from sfp_private.facts f
 where f.staff_code=r.code and f.source='official' and f.work_date>=first_day and f.work_date<first_day+interval '1 month'
 order by f.work_date desc limit 1) o on true
 cross join lateral (select count(*) n,sum(ecc) e,sum(meet) m,sum(ea) a,sum(hours) h,
 sum(ecc) filter(where o.day is null or day>o.day) ae,sum(meet) filter(where o.day is null or day>o.day) am,
 sum(ea) filter(where o.day is null or day>o.day) aa,sum(hours) filter(where o.day is null or day>o.day) ah
 from days x where x.code=r.code and complete) d
)
select jsonb_build_object('role',kind,'month',to_char(first_day,'YYYY-MM'),'cards',coalesce((select jsonb_agg(card order by code) from cards),'[]'::jsonb))
from caller
$function$;
revoke all on function sfp_private.pilot_month_summary(text,date) from public,anon,authenticated,service_role;
CREATE FUNCTION sfp_private.pilot_shift_line(actor_id text, target_day date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
with caller as (
 select kind,staff_code from sfp_private.roles where telegram_id=actor_id and state='ready'
 and kind in ('ADMIN','OBSERVER','HOSTESS') and sfp_private.pilot_allowed(actor_id)
 and target_day is not null
), people as (
 select s.code,s.full_name,r.kind,x.staff_code is not null as recorded,
 nullif(btrim(x.geo_start),'') as geo_start,nullif(btrim(x.video_start),'') as video_start,
 nullif(x.geo_hours,'') as geo_hours,nullif(x.finish_label,'') as finish,x.finish_video_label,
 case when x.late_minutes~'^[0-9]{1,6}$' then x.late_minutes::integer else 0 end as delay,
 case when x.video_seconds~'^[0-9]{1,6}$' then x.video_seconds::integer end as duration,
 case when x.breaks~'^[0-9]{1,6}$' then x.breaks::integer else 0 end as breaks
 from caller r join sfp_private.staff s on (r.kind in ('ADMIN','OBSERVER') or s.code=r.staff_code)
 left join sfp_private.shifts x on x.staff_code=s.code and x.work_date=target_day
 where exists(select from sfp_private.roles a where a.kind='HOSTESS' and a.state='ready' and a.staff_code=s.code)
 and s.profile_started<=target_day
), flags as (
 select *, geo_start is not null and video_start is not null as opened,
 video_start is not null and coalesce(duration<4,false) as short,
 geo_start is not null and coalesce(geo_hours~'^0+([.,]0+)?$',false) as static_geo
 from people
)
select jsonb_build_object('date',target_day,'role',c.kind,'summary',(
 select jsonb_build_object('total',count(*),'recorded',count(*) filter(where recorded),
 'opened',count(*) filter(where opened),'late',count(*) filter(where opened and delay>0),
 'finished',count(finish),'shortVideo',count(*) filter(where short),'finishVideo',count(finish_video_label)) from flags),
 'staff',coalesce((select jsonb_agg(jsonb_build_object('name',f.full_name,'recorded',f.recorded,
 'opened',f.opened,'late',f.opened and f.delay>0,'finished',f.finish is not null,
 'geoStart',f.geo_start,'geoHours',f.geo_hours,'staticGeo',f.static_geo,'videoStart',f.video_start,
 'videoSeconds',f.duration,'shortVideo',f.short,'lateMinutes',f.delay,'breaks',f.breaks,
 'finish',f.finish,'finishVideo',f.finish_video_label) order by f.code) from flags f),'[]'::jsonb))
from caller c
$function$;
revoke all on function sfp_private.pilot_shift_line(text,date) from public,anon,authenticated,service_role;
CREATE FUNCTION sfp_private.pilot_official_pay(actor_id text, first_day date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
with caller as (
 select kind,staff_code from sfp_private.roles where telegram_id=actor_id and kind in ('ADMIN','HOSTESS')
 and state='ready' and extract(day from first_day)=1 and sfp_private.pilot_allowed(actor_id)
), rates(grade,h,ecc,meet,ea,bonus) as (values
 ('Базовый',1500000,3000000,1500000,1500000,1200000),
 ('Уверенный',1600000,3300000,1800000,1800000,1500000),
 ('Мастер',1800000,3800000,2300000,2300000,1800000)
), entries as (
 select s.code,s.full_name,c.kind,f.work_date,p.grade,p.gt,p.tg,p.calls,p.yap,
 (p.gt is not null and p.gt<80)::int+(p.tg is not null and p.tg<30)::int+(p.calls is not null and p.calls<50)::int as below,
 greatest(coalesce(p.yap,0)-2,0) as overlimit,
 num_nonnulls(p.gt,p.tg,p.calls,p.yap)<4 as incomplete,
 case when f.ecc>=p.ecc then r.bonus else 0 end as bonus,
 least(f.hours::double precision/p.hours,1.5)*r.h+
 least(f.ecc::double precision/p.ecc,1.5)*r.ecc+
 least(f.meet::double precision/p.meet,1.5)*r.meet+
 (case when f.ecc>=p.ecc and f.meet>=p.meet then f.ea::double precision/p.ea else least(f.ea::double precision/p.ea,1.5) end)*r.ea as base
 from caller c join sfp_private.staff s on (c.kind='ADMIN' or s.code=c.staff_code)
 join sfp_private.plans p on p.staff_code=s.code and p.month_start=first_day
 join rates r on r.grade=p.grade
 join sfp_private.facts f on f.staff_code=s.code and f.source='official' and f.work_date>=first_day and f.work_date<first_day+interval '1 month'
 where first_day=date '2026-12-01' and p.ecc>0 and p.meet>0 and p.ea>0 and p.hours>0
 and num_nonnulls(f.ecc,f.meet,f.ea,f.hours)=4
 and exists(select from sfp_private.roles rr where rr.kind='HOSTESS' and rr.state='ready' and rr.staff_code=s.code)
), calc as (select *,floor(base+bonus+0.5)::bigint gross from entries),
 amounts as (select *,((gross+5)/10)*below+overlimit::bigint*500000 deductions from calc)
 select jsonb_build_object('month',to_char(first_day,'YYYY-MM'),'preliminary',true,'source','official',
 'basis','month_settings','history',coalesce((select jsonb_agg(
 jsonb_build_object('name',full_name,'code',code,'cut',work_date,'grade',grade,'bonus',bonus,
 'gross',gross,'deductions',deductions,'net',greatest(0,gross-deductions),'incomplete',incomplete,
 'gt',gt,'tg',tg,'calls',calls,'yap',yap,'failed',below,'yapFine',overlimit*500000)
 ||case when kind='ADMIN' then jsonb_build_object('coordinatorRisk',case when overlimit>0 then 350000 else 0 end) else '{}'::jsonb end
 order by code,work_date) from amounts),'[]'::jsonb)) from caller
$function$;
revoke all on function sfp_private.pilot_official_pay(text,date) from public,anon,authenticated,service_role;
CREATE FUNCTION sfp_private.pilot_mobile_read(actor text, first_day date, line_day date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
 today date:=(now() at time zone 'Asia/Tashkent')::date;
 next_day date:=(first_day+interval '1 month')::date;
 selected date:=coalesce(line_day,least(next_day-1,today));
 caller text; subject text; result jsonb; extra jsonb; pay jsonb;
begin
 if not sfp_private.pilot_allowed(actor)
 or first_day is null or extract(day from first_day)<>1 or first_day>today or first_day<date '2000-01-01'
 or selected<first_day or selected>=next_day or selected>today then return null;end if;
 select kind,staff_code into strict caller,subject from sfp_private.roles
 where state='ready' and telegram_id=actor and kind in ('HOSTESS','OBSERVER','ADMIN');
 result:=sfp_private.pilot_month_summary(actor,first_day);
 if result->>'role' is distinct from caller then return null;end if;
 result:=result||jsonb_build_object('today',today,'line',sfp_private.pilot_shift_line(actor,selected));
 if caller='OBSERVER' then return result;end if;
 if caller='HOSTESS' and (subject is null or jsonb_array_length(result->'cards')>1
    or exists(select from jsonb_array_elements(result->'cards') f where f->>'code' is distinct from subject)) then return null; end if;
 pay:=sfp_private.pilot_official_pay(actor,first_day);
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
end $function$;
revoke all on function sfp_private.pilot_mobile_read(text,date,date) from public,anon,authenticated,service_role;
