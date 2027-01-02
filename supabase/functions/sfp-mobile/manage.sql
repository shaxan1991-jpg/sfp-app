-- Coordinator tools. Leave shared roles, webhook, and notification flags unchanged.
create table sfp_private.coord_state(
 single boolean primary key default true check(single), rev bigint not null default 1,
 synced_at timestamptz, sync_note jsonb, last_edit timestamptz);
insert into sfp_private.coord_state(single) values(true);
create table sfp_private.coord_roster(
 code text primary key references sfp_private.staff(code), created_here boolean not null default false,
 archived_from date);
insert into sfp_private.coord_roster(code) select staff_code from sfp_private.roles where kind='HOSTESS' and state='ready';
create table sfp_private.coord_log(revision bigint primary key, stamp timestamptz default now(), request jsonb not null, previous jsonb);
alter table sfp_private.coord_log enable row level security;
alter table sfp_private.coord_roster enable row level security;
alter table sfp_private.coord_state enable row level security;
revoke all on sfp_private.coord_state,sfp_private.coord_roster,sfp_private.coord_log from public,anon,authenticated,service_role;

create function sfp_private.in_roster(person text, m date) returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select from sfp_private.coord_roster z join sfp_private.staff s using(code)
 where s.code=person and s.profile_started<m+interval '1 month'
 and (z.archived_from is null or m<z.archived_from or
 exists(select from sfp_private.plans p where p.staff_code=person and p.month_start=m) or
 exists(select from sfp_private.facts f where f.staff_code=person and f.work_date>=m and f.work_date<m+interval '1 month') or
 exists(select from sfp_private.shifts f where f.staff_code=person and f.work_date>=m and f.work_date<m+interval '1 month')))
$$;
revoke all on function sfp_private.in_roster(text,date) from public,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION sfp_private.pilot_month_summary(actor_id text, first_day date)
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
 and sfp_private.in_roster(s.code,first_day)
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
CREATE OR REPLACE FUNCTION sfp_private.pilot_official_pay(actor_id text, first_day date)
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
 and sfp_private.in_roster(s.code,first_day)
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
CREATE OR REPLACE FUNCTION sfp_private.pilot_shift_line(actor_id text, target_day date)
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
 where sfp_private.in_roster(s.code,date_trunc('month',target_day)::date)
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
CREATE OR REPLACE FUNCTION sfp_private.pilot_mobile_read(actor text, first_day date, line_day date DEFAULT NULL::date)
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
 return result||jsonb_build_object('extra',extra,'manage',
 (select jsonb_build_object('rev',rev,'checked',to_char(synced_at at time zone 'Asia/Tashkent','DD.MM.YYYY HH24:MI'),'sync',sync_note,
 'edited',to_char(last_edit at time zone 'Asia/Tashkent','DD.MM.YYYY HH24:MI'),
 'team',(select coalesce(jsonb_agg(jsonb_build_object('code',s.code,'name',s.full_name,'grade',s.grade,'team',s.team,
 'archived',z.archived_from,'pending',z.created_here,'start',s.profile_started,
 'prior',(select jsonb_build_array(p.ecc,p.meet,p.ea,p.hours) from sfp_private.plans p where p.staff_code=s.code and p.month_start=first_day-interval '1 month')) order by s.code),'[]'::jsonb)
 from sfp_private.coord_roster z join sfp_private.staff s using(code))) from sfp_private.coord_state where single));
exception when no_data_found or too_many_rows then return null;
end $function$;

create function sfp_private.coord_write(actor text, req jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 today date:=(now() at time zone 'Asia/Tashkent')::date;
 m date; d date; v bigint; k text:=req->>'kind'; person text; rec jsonb; vals jsonb;
 nm text; team_name text; rank_name text; i int; seen text[]:='{}'; old jsonb; history jsonb:='{}';
begin
 if not sfp_private.pilot_allowed(actor) then return null;end if;
 select rev into strict v from sfp_private.coord_state where single for update;
 if req->>'rev' is distinct from v::text then return '{"error":"stale"}';end if;
 m:=((req->>'month')||'-01')::date;
 if m is null or m<'2026-12-01' or m>today or to_char(m,'YYYY-MM')<>req->>'month' then raise exception 'date';end if;
 if k='add' then
   nm:=btrim(req->>'name');team_name:=req->>'team';rank_name:=req->>'grade';
   if num_nonnulls(nm,team_name,rank_name)<>3 or length(nm) not between 2 and 80 or nm~'[[:cntrl:]<>]' or
    rank_name not in ('Базовый','Уверенный','Мастер') or team_name not in ('IQOS','B&B') then raise exception 'fields';end if;
   if exists(select from sfp_private.staff where lower(regexp_replace(full_name,'\s+',' ','g'))=lower(regexp_replace(nm,'\s+',' ','g'))) then return '{"error":"duplicate"}';end if;
   person:='N'||v::text;
   insert into sfp_private.staff(code,full_name,team,grade,profile_started) values(person,nm,team_name,rank_name,today);
   insert into sfp_private.coord_roster(code,created_here) values(person,true);
   history:=jsonb_build_object('newCode',person);
 elsif k in ('archive','restore') then
   person:=req->>'code';
   select to_jsonb(z) into strict history from sfp_private.coord_roster z where code=person;
   update sfp_private.coord_roster set archived_from=case when k='archive' then date_trunc('month',today)::date end
     where code=person and (archived_from is null)=(k='archive');
   if not found then raise exception 'state';end if;
 elsif k in ('plans','official','thresholds') then
   if k='official' then
    d:=(req->>'date')::date;
    if d is null or d<m or d>=m+interval '1 month' or d>today then raise exception 'cut';end if;
   end if;
   if jsonb_typeof(req->'rows') is distinct from 'array' or jsonb_array_length(req->'rows') not between 1 and 100 then raise exception 'rows';end if;
   for rec in select value from jsonb_array_elements(req->'rows') loop
     person:=rec->>'code'; vals:=rec->'values';
     if person is null or person=any(seen) or not sfp_private.in_roster(person,m)
       or jsonb_typeof(vals) is distinct from 'array' or jsonb_array_length(vals)<>4 then raise exception 'person'; end if;
     seen:=array_append(seen,person);
     for i in 0..3 loop
       if jsonb_typeof(vals->i) is distinct from 'number' or (vals->>i)::numeric not between 0 and 999999 or
         ((k='thresholds' and i=3 or k<>'thresholds' and i<3) and trunc((vals->>i)::numeric)<>(vals->>i)::numeric) then raise exception 'value';end if;
     end loop;
     if k='official' then
       select to_jsonb(f) into old from sfp_private.facts f where staff_code=person and work_date=d and source='official';
       insert into sfp_private.facts(staff_code,work_date,source,ecc,meet,ea,hours,legacy_history)
       values(person,d,'official',(vals->>0)::numeric,(vals->>1)::numeric,(vals->>2)::numeric,(vals->>3)::numeric,false)
       on conflict(staff_code,work_date,source) do update set ecc=excluded.ecc,meet=excluded.meet,ea=excluded.ea,hours=excluded.hours;
     else
       select to_jsonb(p) into old from sfp_private.plans p where staff_code=person and month_start=m;
       if k='plans' then
         if (vals->>3)::numeric>24*extract(day from (m+interval '1 month - 1 day')) then raise exception 'hours';end if;
         insert into sfp_private.plans(staff_code,month_start,grade,ecc,meet,ea,hours)
         select person,m,s.grade,(vals->>0)::numeric,(vals->>1)::numeric,(vals->>2)::numeric,(vals->>3)::numeric from sfp_private.staff s where code=person
         on conflict(staff_code,month_start) do update set ecc=excluded.ecc,meet=excluded.meet,ea=excluded.ea,hours=excluded.hours;
       else
         update sfp_private.plans set gt=(vals->>0)::numeric,tg=(vals->>1)::numeric,calls=(vals->>2)::numeric,yap=(vals->>3)::numeric where staff_code=person and month_start=m;
         if not found then raise exception 'plan needed';end if;
       end if;
     end if;
     history:=history||jsonb_build_object(person,old);
   end loop;
 else raise exception 'kind';end if;
 update sfp_private.coord_state set rev=v+1,last_edit=now() where single;
 insert into sfp_private.coord_log(revision,request,previous) values(v+1,req,history);
 return jsonb_build_object('ok',true,'rev',v+1);
exception when others then return '{"error":"invalid"}';
end $$;
revoke all on function sfp_private.coord_write(text,jsonb) from public,anon,authenticated,service_role;

-- Server-side Google import. Not exposed to the web client.
create function sfp_private.coord_import(batch jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
 t date:=(now() at time zone 'Asia/Tashkent')::date; kind text; person text; d date;
 rowdata jsonb; k text; v text[]; seen text[]:='{}'; added int:=0; conflicts int:=0; n int; result jsonb; j int;
begin
 perform 1 from sfp_private.coord_state where single for update;
 if not exists(select from sfp_private.integration where singleton and accept_from is null and not read_enabled)
 or not exists(select from sfp_private.pilot_access where enabled)
 or jsonb_typeof(batch) is distinct from 'array' or jsonb_array_length(batch) not between 1 and 3000 then raise exception 'import paused'; end if;
 for rowdata in select value from jsonb_array_elements(batch) loop
   kind:=rowdata->>0;k:=rowdata->>1;person:=split_part(k,'|',2);
   if kind is null or kind not in ('daily','official','shift','thresholds') or k is null or
      k!~'^20[0-9]{2}-[0-9]{2}(-[0-9]{2})?[|]E[0-9]+$' or kind||k=any(seen) then raise exception 'key';end if;
   seen:=array_append(seen,kind||k);
   d:=(split_part(k,'|',1)||case when kind='thresholds' then '-01' else '' end)::date;
   if d<'2026-12-01' or d>t or not exists(select from sfp_private.coord_roster z where code=person and not created_here and (archived_from is null or d<archived_from)) then continue;end if;
   select array_agg(nullif(btrim(val), '') order by ord) into v from jsonb_array_elements_text(rowdata) with ordinality as a(val,ord) where ord>2;
   if kind='shift' then
    if array_length(v,1) is distinct from 8 then raise exception 'shift';end if;
    for j in 1..8 loop
     if length(v[j])>48 or (j in(1,3,7,8) and v[j]!~'^[0-9]{1,2}:[0-9]{2}([ :()0-9а-яА-Я⚠️]+)?$') or
       (j in(2,4,5,6) and v[j]!~'^[0-9]{1,6}([.,][0-9]{1,4})?$') then raise exception 'shift label';end if;
    end loop;
    insert into sfp_private.shifts as q(staff_code,work_date,geo_start,geo_hours,video_start,video_seconds,late_minutes,breaks,finish_label,finish_video_label)
    values(person,d,v[1],v[2],v[3],v[4],v[5],v[6],v[7],v[8])
    on conflict(staff_code,work_date) do update set geo_start=coalesce(v[1],q.geo_start),geo_hours=coalesce(v[2],q.geo_hours),
    video_start=coalesce(v[3],q.video_start),video_seconds=coalesce(v[4],q.video_seconds),late_minutes=coalesce(v[5],q.late_minutes),
    breaks=coalesce(v[6],q.breaks),finish_label=coalesce(v[7],q.finish_label),finish_video_label=coalesce(v[8],q.finish_video_label)
    where d>=date '2027-01-01' and
    array[q.geo_start,q.geo_hours,q.video_start,q.video_seconds,q.late_minutes,q.breaks,q.finish_label,q.finish_video_label] is distinct from
    array[coalesce(v[1],q.geo_start),coalesce(v[2],q.geo_hours),coalesce(v[3],q.video_start),coalesce(v[4],q.video_seconds),coalesce(v[5],q.late_minutes),coalesce(v[6],q.breaks),coalesce(v[7],q.finish_label),coalesce(v[8],q.finish_video_label)];
    get diagnostics n=row_count;
   else
    if array_length(v,1) is distinct from 4 or exists(select from unnest(v) x where x is null or x!~'^[0-9]{1,6}([.][0-9]{1,6})?$') then conflicts:=conflicts+1;continue;end if;
    if kind='thresholds' then
     if v[4]!~'^[0-9]+$' then conflicts:=conflicts+1;continue;end if;
     update sfp_private.plans set gt=v[1]::numeric,tg=v[2]::numeric,calls=v[3]::numeric,yap=v[4]::int
     where staff_code=person and month_start=d and num_nonnulls(gt,tg,calls,yap)=0;
     get diagnostics n=row_count;
     if not exists(select from sfp_private.plans where staff_code=person and month_start=d and
      array[gt,tg,calls,yap::numeric]=v::numeric[]) then conflicts:=conflicts+1;end if;
    else
     if v[1]!~'^[0-9]+$' or v[2]!~'^[0-9]+$' or v[3]!~'^[0-9]+$' then conflicts:=conflicts+1;continue;end if;
     insert into sfp_private.facts as f(staff_code,work_date,source,ecc,meet,ea,hours,legacy_history)
      values(person,d,kind,v[1]::int,v[2]::int,v[3]::int,v[4]::numeric,false)
      on conflict(staff_code,work_date,source) do update set ecc=excluded.ecc,meet=excluded.meet,ea=excluded.ea,hours=excluded.hours
      where kind='daily' and d>=date '2027-01-01' and (f.ecc,f.meet,f.ea,f.hours) is distinct from (excluded.ecc,excluded.meet,excluded.ea,excluded.hours);
     get diagnostics n=row_count;
     if not exists(select from sfp_private.facts where staff_code=person and work_date=d and source=kind and array[ecc,meet,ea,hours]=v::numeric[]) then conflicts:=conflicts+1;end if;
    end if;
   end if;
   added:=added+n;
 end loop;
 result:=jsonb_build_object('changed',added,'conflicts',conflicts,'checked',cardinality(seen));
 update sfp_private.coord_state set synced_at=now(),sync_note=result,rev=rev+case when added>0 then 1 else 0 end where single;
 return result;
end $$;
revoke all on function sfp_private.coord_import(jsonb) from public,anon,authenticated,service_role;
