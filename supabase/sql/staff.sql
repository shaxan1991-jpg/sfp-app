-- Test project only. Apply once, as a transaction, after late-reports.sql.
-- Preserve past plans, settlements and reports. Never recycle an employee code.
alter table sfp_test.employees add column started_on date, add column retired_on date;
alter table sfp_test.employees add constraint valid_staff_dates check (retired_on is null or started_on is null or retired_on>=started_on);
alter table sfp_test.telegram_peers drop constraint telegram_peers_code_check;
alter table sfp_test.telegram_peers add constraint peer_code_range check(code ~ '^T(0[2-9]|[1-9][0-9]{1,3})$');
alter table sfp_test.telegram_peers add constraint existing_profile foreign key(code) references sfp_test.employees(code);
alter table sfp_test.telegram_peers add column approval_code text;
-- Only pending claims need verification. Do not change already linked accounts.
do $$begin
 if exists(select from sfp_test.telegram_peers where not confirmed and account is not null and expires>clock_timestamp()) then
   raise exception 'Finish pending connections first';
 end if;
end$$;

create table sfp_test.staff_events (
 rev bigint primary key,
 employee_id uuid not null references sfp_test.employees(id),
 event text not null check(event in ('addStaff','archiveStaff','restoreStaff')),
 actor text not null,
 changed_at timestamptz not null default clock_timestamp()
);
create index staff_events_member on sfp_test.staff_events(employee_id,rev desc);
alter table sfp_test.staff_events enable row level security;
revoke all on sfp_test.staff_events from public,anon,authenticated,service_role;
grant select on sfp_test.staff_events to service_role;

-- Keep service accounts read-only on employee and membership rows.
create function sfp_test.manage_staff(principal text,cmd jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 op text:=cmd->>'action';
 requested text:=cmd->>'id';
 day0 date:=(clock_timestamp() at time zone 'Asia/Samarkand')::date;
 first0 date:=date_trunc('month',day0)::date;
 rev0 bigint;
 target sfp_test.employees%rowtype;
 label text:=trim(cmd->>'name');
 next_no int;
begin
 if not exists(select from sfp_test.members where subject=principal and kind='ADMIN' and active and (expires is null or expires>now()))
    or op is null or op not in ('addStaff','archiveStaff','restoreStaff') then return '{"error":"DENIED"}';end if;
 if cmd->>'month' is distinct from to_char(first0,'YYYY-MM') then return '{"error":"CURRENT_ONLY"}';end if;
 -- Same lock order as pairing and webhook processing. No partially revoked accounts.
 perform 1 from sfp_test.telegram_lab where singleton for update;
 select rev into strict rev0 from sfp_test.revision where id for update;
 if (cmd->>'revision')::bigint is distinct from rev0 then return '{"error":"CONFLICT"}';end if;
 if op='addStaff' then
   if label is null or char_length(label) not between 2 and 48 or label ~ '[[:cntrl:]<>/]' or
      cmd->>'team' not in ('B&B','IQOS') or cmd->>'grade' not in ('Базовый','Уверенный','Мастер') or
      not exists(select from sfp_test.rates where grade=cmd->>'grade') then return '{"error":"INVALID"}';end if;
   if not exists(select from sfp_test.plans where ym=first0) then return '{"error":"NO_MONTH"}';end if;
   if exists(select from sfp_test.employees e where e.active and e.retired_on is null and
     lower(trim(e.display_name))=lower(label||' Демо')) then return '{"error":"SAME_NAME"}';end if;
   select coalesce(max(substring(code from 2)::int),4)+1 into next_no from sfp_test.employees;
   if next_no>9999 then return '{"error":"INVALID"}';end if;
   insert into sfp_test.employees(code,display_name,team,started_on)
    values('T'||case when next_no<10 then '0' else '' end||next_no,label||' Демо',cmd->>'team',day0) returning * into target;
   insert into sfp_test.telegram_peers(code) values(target.code);
   insert into sfp_test.plans(employee_id,ym,grade,ecc,meet,ea,h)
    select target.id,ym,cmd->>'grade',(cmd->>'ecc')::int,(cmd->>'meet')::int,(cmd->>'ea')::int,(cmd->>'h')::numeric
     from (select distinct ym from sfp_test.plans where ym>=first0) months;
 else
   if requested is null or requested='T01' then return '{"error":"DENIED"}';end if;
   select * into target from sfp_test.employees where code=requested and active for update;
   if not found or not exists(select from sfp_test.telegram_peers where code=requested)
     or exists(select from sfp_test.members where employee_id=target.id and kind<>'HOSTESS')
     then return '{"error":"DENIED"}';end if;
   if op='archiveStaff' then
     if target.retired_on is not null then return '{"error":"CONFLICT"}';end if;
     update sfp_test.telegram_peers set invite=null,account=null,confirmed=false,expires=null,claimed=null,
       approval_code=null,last_report=null,last_group_report=null,last_plain_report=null where code=requested;
     update sfp_test.members set active=false where employee_id=target.id and kind='HOSTESS' and active and subject like 'tg:%';
     delete from sfp_test.notify_members n using sfp_test.members m where n.subject=m.subject and m.employee_id=target.id;
     update sfp_test.employees set retired_on=day0 where id=target.id;
   else
     if target.retired_on is null or target.retired_on<first0 then return '{"error":"CURRENT_ONLY"}';end if;
     if exists(select from sfp_test.employees e where e.active and e.retired_on is null and lower(e.display_name)=lower(target.display_name))
       then return '{"error":"SAME_NAME"}';end if;
     update sfp_test.employees set retired_on=null where id=target.id;
     -- An admin may have prepared another month before undoing the archive.
     insert into sfp_test.plans(employee_id,ym,grade,ecc,meet,ea,h)
       select target.id,f.ym,p.grade,p.ecc,p.meet,p.ea,p.h from (select distinct ym from sfp_test.plans where ym>first0) f
       cross join lateral (select * from sfp_test.plans where employee_id=target.id and ym<=first0 order by ym desc limit 1) p
       on conflict do nothing;
     -- No automatic reactivation of a Telegram login or a previously disabled lab member.
   end if;
 end if;
 insert into sfp_test.staff_events(rev,employee_id,event,actor) values(rev0+1,target.id,op,principal);
 update sfp_test.revision set rev=rev+1 where id;
 return jsonb_build_object('code',target.code);
exception when data_exception or integrity_constraint_violation or no_data_found or too_many_rows then
 return '{"error":"INVALID"}';
end $$;
revoke all on function sfp_test.manage_staff(text,jsonb) from public,anon,authenticated;
grant execute on function sfp_test.manage_staff(text,jsonb) to service_role;

-- Suppress even in-app reminders for departed staff, including old outstanding tasks.
create function sfp_test.skip_archived_notices() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if exists(select from sfp_test.employees where id=new.employee_id and active and retired_on is null) then return new;end if;
 return null;
end $$;
revoke all on function sfp_test.skip_archived_notices() from public,anon,authenticated;
create trigger skip_archived_notices before insert on sfp_test.inbox for each row execute function sfp_test.skip_archived_notices();

create or replace function sfp_test.base_v2(principal text,cmd jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$

declare
  m sfp_test.members%rowtype;
  yr date;
  mon date;
  today date := (now() at time zone 'Asia/Tashkent')::date;
  day0 date;
  emp uuid;
  op text := cmd->>'action';
  src text;
  kind0 text;
  item jsonb;
  oldrow jsonb;
  newrow jsonb;
  rev0 bigint;
  q sfp_test.quiz%rowtype;
  att sfp_test.attempt%rowtype;
  jobs jsonb;
  roster jsonb;
  learn jsonb;
  idx int;
  val int;
begin
 select * into m from sfp_test.members where subject=principal and active and (expires is null or expires>now());
 if not found or (m.kind='HOSTESS' and not exists(select from sfp_test.employees where id=m.employee_id and active)) then
    return '{"error":"DENIED"}'; end if;
 if op is null or op not in ('dashboard','annual','reports','settings','start','end','answer','finish','assign','confirm')
    or (op in ('annual','reports','settings','start','end','assign') and m.kind<>'ADMIN')
    or (op in ('answer','finish','confirm') and m.kind<>'HOSTESS') then return '{"error":"DENIED"}'; end if;
 mon:= ((cmd->>'month')||'-01')::date;
 if mon is null or to_char(mon,'YYYY-MM') <> cmd->>'month' then return '{"error":"INVALID"}'; end if;
 yr:=date_trunc('year',mon)::date;
 if op not in ('dashboard','annual') then
   select rev into rev0 from sfp_test.revision where id for update;
   if op in ('reports','settings') and rev0 is distinct from (cmd->>'revision')::bigint then return '{"error":"CONFLICT"}'; end if;
   if op in ('reports','settings','assign') then
     day0:=coalesce((cmd->>'date')::date,mon);
     if date_trunc('month',day0)::date<>mon or (op<>'settings' and day0>today) then return '{"error":"INVALID"}'; end if;
     -- Plans and grades may be prepared in advance. Reject the entire batch if it includes results.
     if op='settings' and mon>today and exists(
       select from jsonb_array_elements(cmd->'rows') as x(v)
       where coalesce(v->>'gt',v->>'tg',v->>'calls',v->>'yap') is not null
     ) then return '{"error":"INVALID"}'; end if;
     if jsonb_array_length(cmd->'rows') not between 1 and 100 then raise exception 'invalid batch'; end if;
     for item in select jsonb_array_elements(cmd->'rows') loop
       select e.id into strict emp from sfp_test.employees e join sfp_test.plans p on p.employee_id=e.id and p.ym=mon where e.active and e.code=item->>'id' and (e.retired_on is null or (mon<=e.retired_on and
         (op='settings' or (op='reports' and (cmd->>'source'='official' or day0<=e.retired_on)))))
         and (e.started_on is null or op='settings' or day0>=e.started_on);
       if op='reports' then
         src:=cmd->>'source';
         kind0:=case when src='official' then 'official' else 'daily' end;
         select jsonb_build_object('ecc',ecc,'meet',meet,'ea',ea,'h',hours) into oldrow
           from sfp_test.kpi_daily where employee_id=emp and work_date=day0 and source=kind0;
         insert into sfp_test.kpi_daily(employee_id,work_date,source,ecc,meet,ea,hours,origin)
         values(emp,day0,kind0,(item->>'ecc')::int,(item->>'meet')::int,(item->>'ea')::int,(item->>'h')::numeric,src)
         on conflict(employee_id,work_date,source) do update set ecc=excluded.ecc,meet=excluded.meet,
           ea=excluded.ea,hours=excluded.hours,origin=excluded.origin,saved_at=clock_timestamp()
         returning jsonb_build_object('ecc',ecc,'meet',meet,'ea',ea,'h',hours) into newrow;
       elsif op='settings' then
         src:='manual';kind0:='settings';
         select to_jsonb(p)-'employee_id'-'ym' into strict oldrow from sfp_test.plans p where p.employee_id=emp and p.ym=mon;
         update sfp_test.plans p set grade=item->>'grade',ecc=(item->>'ecc')::int,meet=(item->>'meet')::int,ea=(item->>'ea')::int,h=(item->>'h')::numeric,
            gt=(item->>'gt')::numeric,tg=(item->>'tg')::numeric,calls=(item->>'calls')::numeric,yap=(item->>'yap')::int
          where p.employee_id=emp and p.ym=mon returning to_jsonb(p)-'employee_id'-'ym' into newrow;
       else
         insert into sfp_test.coaching(employee_id,day,topic,note,due)
         values(emp,day0,cmd->>'topic',cmd->>'note',(cmd->>'due')::date);
         continue;
       end if;
       if oldrow is distinct from newrow then
         insert into sfp_test.audit(employee_id,day,kind,origin,old_values,new_values) values(emp,day0,kind0,src,oldrow,newrow);
       end if;
     end loop;
   elsif op='start' then
     if exists(select from sfp_test.quiz where closed is null and deadline>clock_timestamp()) then return '{"error":"CONFLICT"}'; end if;
     insert into sfp_test.quiz(title,deadline,pass_mark,questions)
       values(cmd->>'title',clock_timestamp()+make_interval(mins=>(cmd->>'minutes')::int),(cmd->>'pass')::int,cmd->'questions') returning * into q;
     insert into sfp_test.attempt(quiz_id,employee_id)
      select q.id,id from sfp_test.employees where active and retired_on is null and code in (select jsonb_array_elements_text(cmd->'recipients'));
     if not found or (select count(*) from sfp_test.attempt where quiz_id=q.id)<>jsonb_array_length(cmd->'recipients') then raise exception 'invalid participants' using errcode='22000'; end if;
   elsif op='end' then
     update sfp_test.quiz set closed=clock_timestamp() where id=(cmd->>'quiz')::uuid and closed is null and deadline>clock_timestamp();
     if not found then return '{"error":"CLOSED"}'; end if;
   elsif op in ('answer','finish') then
     select * into q from sfp_test.quiz where id=(cmd->>'quiz')::uuid;
     select * into att from sfp_test.attempt where quiz_id=q.id and employee_id=m.employee_id for update;
     if not found then return '{"error":"DENIED"}'; end if;
     if q.closed is not null or att.submitted is not null or q.deadline<=clock_timestamp() then return '{"error":"CLOSED"}'; end if;
     if op='answer' then
       idx:=(cmd->>'index')::int;val:=(cmd->>'option')::int;
       if idx is null or val is null or idx<0 or idx>=jsonb_array_length(q.questions)
         or val<0 or val>=jsonb_array_length(q.questions->idx->'options') then return '{"error":"INVALID"}';end if;
       update sfp_test.attempt set answers=jsonb_set(answers,array[idx::text],to_jsonb(val))
        where quiz_id=q.id and employee_id=m.employee_id;
     else
       update sfp_test.attempt set submitted=clock_timestamp() where quiz_id=q.id and employee_id=m.employee_id;
     end if;
   elsif op='confirm' then
     update sfp_test.coaching set acknowledged=coalesce(acknowledged,clock_timestamp()),
       self_reported=case when cmd->>'step'='uploaded' and acknowledged is not null then coalesce(self_reported,clock_timestamp()) else self_reported end
      where employee_id=m.employee_id and id=(cmd->>'job')::uuid and (cmd->>'step'='read' or (cmd->>'step'='uploaded' and acknowledged is not null));
     if not found then return '{"error":"DENIED"}'; end if;
   end if;
   if op in ('reports','settings') then update sfp_test.revision set rev=rev+1 where id; end if;
 end if;
 if op='annual' then
   return jsonb_build_object('kind',m.kind,'yearRows',(select coalesce(jsonb_agg(jsonb_build_object(
    'month',to_char(p.ym,'YYYY-MM'),'id',e.code,'team',e.team,'name',e.display_name,
    'plan',jsonb_build_object('ecc',p.ecc,'meet',p.meet,'ea',p.ea,'h',p.h),
    'daily',(select jsonb_build_object('ecc',sum(k.ecc),'meet',sum(k.meet),'ea',sum(k.ea),'h',sum(k.hours)) from sfp_test.kpi_daily k
       where k.employee_id=e.id and k.source='daily' and k.work_date>=p.ym and k.work_date<p.ym+interval '1 month' and k.work_date<=today having count(*)>0),
    'official',(select jsonb_build_object('ecc',k.ecc,'meet',k.meet,'ea',k.ea,'h',k.hours) from sfp_test.kpi_daily k
       where k.employee_id=e.id and k.source='official' and k.work_date>=p.ym and k.work_date<p.ym+interval '1 month' and k.work_date<=today order by k.work_date desc limit 1)
   ) order by p.ym,e.code),'[]'::jsonb) from sfp_test.plans p join sfp_test.employees e on e.id=p.employee_id where p.ym>=yr and p.ym<yr+interval '1 year' and (e.retired_on is null or p.ym<=e.retired_on)));
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',e.code,'name',e.display_name,'team',e.team,
   'startedOn',e.started_on,'retiredOn',e.retired_on,'settings',to_jsonb(p)-'employee_id'-'ym','rates',case when m.kind<>'OBSERVER' then r.rates end,
   'reports',(select coalesce(jsonb_agg(jsonb_build_object('date',k.work_date,'source',k.source,'origin',k.origin,'time',k.saved_at,
      'ecc',k.ecc,'meet',k.meet,'ea',k.ea,'h',k.hours) order by k.work_date,k.source),'[]'::jsonb) from sfp_test.kpi_daily k
      where k.employee_id=e.id and k.work_date>=mon and k.work_date<mon+interval '1 month' and k.work_date<=today),
   'history',case when m.kind<>'OBSERVER' then (select coalesce(jsonb_agg(jsonb_build_object('date',a.day,'time',a.changed_at,'kind',a.kind,'origin',a.origin,'before',a.old_values,'after',a.new_values)
     order by a.seq desc),'[]'::jsonb) from sfp_test.audit a where a.employee_id=e.id and a.day>=mon and a.day<mon+interval '1 month') end
 ) order by e.code),'[]'::jsonb) into roster
 from sfp_test.employees e join sfp_test.plans p on e.id=p.employee_id and p.ym=mon join sfp_test.rates r on p.grade=r.grade
 where e.active and (e.retired_on is null or mon<=e.retired_on) and (m.kind in ('ADMIN','OBSERVER') or e.id=m.employee_id);
 if m.kind<>'OBSERVER' then
   select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'code',e.code,'day',c.day,'topic',c.topic,'note',c.note,'due',c.due,'read',c.acknowledged,'uploaded',c.self_reported) order by c.day desc),'[]'::jsonb) into jobs
   from sfp_test.coaching c join sfp_test.employees e on c.employee_id=e.id
   where c.day>=mon and c.day<mon+interval '1 month' and (m.kind='ADMIN' or e.id=m.employee_id);
   select coalesce(jsonb_agg(t.data order by t.opened desc),'[]'::jsonb) into learn from (
    select z.opened,jsonb_build_object('id',z.id,'title',z.title,'deadline',z.deadline,'opened',z.opened,'closed',z.closed,'pass',z.pass_mark,
     'questions',z.questions,'attempts',(select jsonb_agg(jsonb_build_object('id',e.code,'answers',a.answers,'submitted',a.submitted) order by e.code)
     from sfp_test.attempt a join sfp_test.employees e on e.id=a.employee_id where a.quiz_id=z.id and (m.kind='ADMIN' or e.id=m.employee_id))) as data
    from sfp_test.quiz z where m.kind='ADMIN' or exists (select from sfp_test.attempt b where b.quiz_id=z.id and b.employee_id=m.employee_id)
    order by z.opened desc limit 12) t;
 end if;
 return jsonb_build_object('kind',m.kind,'own',(select code from sfp_test.employees where id=m.employee_id),'roster',roster,'jobs',jobs,'quizzes',learn,
    'today',today,'now',clock_timestamp(),'revision',case when m.kind='ADMIN' then (select rev from sfp_test.revision where id) end);
exception when data_exception or integrity_constraint_violation or no_data_found or too_many_rows then return '{"error":"INVALID"}';
end $$;

create or replace function sfp_test.before_periods(principal text,cmd jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 m sfp_test.members%rowtype;
 op text:=cmd->>'action';
 mon date:=((cmd->>'month')||'-01')::date;
 lastday date:=(mon+interval '1 month')::date;
 local_time timestamp:=clock_timestamp() at time zone 'Asia/Tashkent';
 workday date:=(local_time-interval '2 hours')::date;
 today date:=local_time::date;
 day0 date;
 event_at timestamptz;
 emp uuid;
 emp_code text;
 target uuid;
 adm boolean;
 val jsonb;
 part jsonb;
 item jsonb;
 res jsonb;
 orig jsonb;
 result jsonb;
 rev_now bigint;
 open_visit sfp_test.visit%rowtype;
 art sfp_test.article%rowtype;
 incoming sfp_test.incoming%rowtype;
 metric text; versions jsonb; ordering jsonb; delta jsonb;
 moment timestamptz; seq_id bigint;
 is_hook boolean:=op='hook';
 act text;
 delivered boolean:=false;
 source0 text;
begin
 select * into m from sfp_test.members where subject=principal and active and (expires is null or expires>now());
 if not found or (m.kind='HOSTESS' and not exists(select from sfp_test.employees where id=m.employee_id and active)) then return '{"error":"DENIED"}';end if;
 adm:=m.kind='ADMIN';
 if op='annual' then return sfp_test.base_v2(principal,cmd);end if;
 if op is null or mon is null or to_char(mon,'YYYY-MM')<>cmd->>'month' then return '{"error":"INVALID"}';end if;
 if op='download' then
    select jsonb_build_object('kind',m.kind,'mime',a.mime,'base64',replace(encode(a.bytes,'base64'),E'\n',''))
     into result from sfp_test.attachment a join sfp_test.coaching c on c.id=a.job_id
     where a.job_id=(cmd->>'job')::uuid and (adm or c.employee_id=m.employee_id);
    return coalesce(result,'{"error":"DENIED"}'::jsonb);
 end if;
 if op<>'dashboard' then
  if m.kind='OBSERVER'
   or (op in ('schedule','manager','init','publish','archive','import','attach') and not adm)
   or (op in ('mark','hook','readArticle','seen') and m.kind<>'HOSTESS') then return '{"error":"DENIED"}';end if;
  select r.rev into rev_now from sfp_test.revision r where r.id for update;
  if op in ('schedule','manager','init','import') and rev_now is distinct from (cmd->>'revision')::bigint then return '{"error":"CONFLICT"}';end if;
  if op in ('schedule','import') then
   select id,code into strict emp,emp_code from sfp_test.employees where active and retired_on is null and code=cmd->>'id';
   if not exists(select from sfp_test.plans where employee_id=emp and ym=mon) then return '{"error":"INVALID"}';end if;
  end if;
  if op='assign' and cmd?'file' then
   -- An individual Effie report and its assignment must commit together.
   if not adm then return '{"error":"DENIED"}';end if;
   if jsonb_array_length(cmd->'rows') is distinct from 1 then return '{"error":"INVALID"}';end if;
   day0:=(cmd->>'date')::date;
   if day0 is null or day0<mon or day0>=lastday or day0>today then return '{"error":"INVALID"}';end if;
   select e.id into strict emp from sfp_test.employees e join sfp_test.plans p on p.employee_id=e.id and p.ym=mon
     where e.active and e.retired_on is null and e.code=cmd#>>'{rows,0,id}';
   if exists(select from sfp_test.coaching c join sfp_test.attachment a on a.job_id=c.id
     where c.employee_id=emp and c.day=day0 and c.topic=cmd->>'topic' and c.note=cmd->>'note'
       and c.due=(cmd->>'due')::date and a.bytes=decode(cmd#>>'{file,base64}','base64')) then
     return '{"error":"CONFLICT"}';
   end if;
   insert into sfp_test.coaching(employee_id,day,topic,note,due)
    values(emp,day0,cmd->>'topic',cmd->>'note',(cmd->>'due')::date) returning id into target;
   insert into sfp_test.attachment(job_id,mime,bytes)
    values(target,cmd#>>'{file,mime}',decode(cmd#>>'{file,base64}','base64'));
   insert into sfp_test.inbox(employee_id,topic,message,destination,day)
    values(emp,'job/'||target,'Отчёт Effie по теме «'||(cmd->>'topic')||'». Открой задание.','learn',day0);
  elsif op='init' then
    if exists(select from sfp_test.plans where ym=mon) then return '{"error":"CONFLICT"}'; end if;
    insert into sfp_test.plans(employee_id,ym,grade,ecc,meet,ea,h)
      select distinct on (e.id) e.id,mon,p.grade,p.ecc,p.meet,p.ea,p.h from sfp_test.plans p join sfp_test.employees e on e.id=p.employee_id
      where e.active and (e.retired_on is null or (e.retired_on>=mon and exists(
       select from sfp_test.kpi_daily f where f.employee_id=e.id and f.work_date>=mon and f.work_date<lastday)))
       and p.ym<mon order by e.id,p.ym desc;
    if not found then return '{"error":"INVALID"}';end if;
  elsif op='manager' then
    insert into sfp_test.manager_plan(ym,ecc,meet,ea,h) values(mon,(cmd->>'ecc')::integer,(cmd->>'meet')::integer,(cmd->>'ea')::integer,(cmd->>'h')::numeric)
    on conflict(ym) do update set ecc=excluded.ecc,meet=excluded.meet,ea=excluded.ea,h=excluded.h;
  elsif op='schedule' then
    for item in select jsonb_array_elements(cmd->'days') loop
     day0:=(item->>'date')::date;
     if day0<mon or day0>=lastday or exists(select from sfp_test.employees where id=emp and started_on>day0) then raise exception 'bad month' using errcode='22000';end if;
     if (item->>'off')::boolean then delete from sfp_test.schedule where employee_id=emp and day=day0;
     else
      insert into sfp_test.schedule(employee_id,day,start_at,hours,place)
       values(emp,day0,(item->>'start')::time,(item->>'h')::numeric,item->>'place')
       on conflict(employee_id,day) do update set start_at=excluded.start_at,hours=excluded.hours,place=excluded.place;
     end if;
    end loop;
    insert into sfp_test.inbox(employee_id,topic,message,destination,day)
    values(emp,'plan/'||rev_now,'Обновлён график на '||to_char(mon,'MM.YYYY')||'. Проверь смены.','calendar',mon);
  elsif op='publish' then
    insert into sfp_test.article(title,category,body,audience) values(cmd->>'title',cmd->>'category',cmd->>'body',cmd->>'audience') returning * into art;
    insert into sfp_test.inbox(employee_id,topic,message,destination)
      select id,'material/'||art.id,'Новый материал «'||art.title||'»','library' from sfp_test.employees where active and retired_on is null and (art.audience='all' or team=art.audience);
  elsif op='archive' then
    update sfp_test.article set archived=now() where id=(cmd->>'article')::uuid and archived is null;
    if not found then return '{"error":"CONFLICT"}';end if;
    update sfp_test.inbox set seen=coalesce(seen,now()) where topic='material/'||(cmd->>'article');
  elsif op='readArticle' then
    insert into sfp_test.article_read(article_id,employee_id)
      select a.id,e.id from sfp_test.employees e join sfp_test.article a on a.audience='all' or a.audience=e.team
      where e.id=m.employee_id and a.id=(cmd->>'article')::uuid and a.archived is null on conflict do nothing;
    if not found and not exists(select from sfp_test.article_read where employee_id=m.employee_id and article_id=(cmd->>'article')::uuid) then return '{"error":"DENIED"}';end if;
    update sfp_test.inbox set seen=coalesce(seen,now()) where topic='material/'||(cmd->>'article') and employee_id=m.employee_id;
  elsif op='seen' then
    update sfp_test.inbox set seen=now() where employee_id=m.employee_id and seen is null and id<=(cmd->>'through')::bigint;
  elsif op='attach' then
    target:=(cmd->>'job')::uuid;
    if not exists(select from sfp_test.coaching where id=target and acknowledged is null) or exists(select from sfp_test.attachment where job_id=target) then return '{"error":"CONFLICT"}';end if;
    insert into sfp_test.attachment(job_id,mime,bytes) values(target,cmd->>'mime',decode(cmd->>'base64','base64'));
    insert into sfp_test.inbox(employee_id,topic,message,destination,day)
      select employee_id,'file/'||id,'Добавлен отчёт по теме «'||topic||'».','learn',day from sfp_test.coaching where id=target;

  elsif op in ('hook','mark','import') then
    act:=cmd->>'event';
    event_at:=case when is_hook then to_timestamp((cmd->>'timestamp')::bigint) else clock_timestamp() end;
    source0:=case when is_hook then 'telegram' when op='import' then 'text' else 'app' end;
    if op<>'import' then
     select id,code into strict emp,emp_code from sfp_test.employees where active and id=m.employee_id;
    end if;
    day0:=case when op='import' then (cmd->>'date')::date else sfp_test.event_day(event_at,act) end;
    if op='mark' and act not in ('start','stop','move') then return '{"error":"DENIED"}';end if;
    if op='import' and act<>'report' then return '{"error":"DENIED"}';end if;
    if is_hook then
      if principal not like 'tg:%' or event_at>now()+interval '2 minutes' or event_at<now()-interval '7 days' then return '{"error":"DENIED"}';end if;
      insert into sfp_test.event_ids(event_key) values(cmd->>'eventKey') on conflict do nothing;
      if not found then return '{"accepted":true}';end if;
    end if;
    if day0>today or day0<mon or day0>=lastday then return '{"error":"INVALID"}';end if;
    if exists(select from sfp_test.employees where id=emp and (retired_on is not null or started_on>day0)) then return '{"error":"DENIED"}';end if;
    if act in ('start','move','stop') then
      select * into open_visit from sfp_test.visit where employee_id=emp and ended is null for update;
      if open_visit.id is not null and event_at<open_visit.started then return '{"error":"CONFLICT"}';end if;
      if act='start' and open_visit.id is not null then return '{"error":"CONFLICT"}';end if;
      if act in ('move','stop') and open_visit.id is null then return '{"error":"CONFLICT"}';end if;
      if act in ('move','stop') then update sfp_test.visit set ended=event_at where id=open_visit.id;end if;
      if act<>'stop' then
       insert into sfp_test.visit(employee_id,day,started,place,source) values(emp,day0,event_at,coalesce(cmd->>'place',''),source0);
      end if;
    elsif act in ('geo','live','video') and is_hook then
      insert into sfp_test.signals(employee_id,day,kind,marked,source) values(emp,day0,act,event_at,source0)
       on conflict(employee_id,day,kind) do update set marked=greatest(sfp_test.signals.marked,excluded.marked);
    elsif act='report' then
      select * into incoming from sfp_test.incoming where employee_id=emp and day=day0;
      select jsonb_build_object('ecc',ecc,'meet',meet,'ea',ea,'h',hours) into orig from sfp_test.kpi_daily
       where employee_id=emp and work_date=day0 and source='daily';
      moment:=case when is_hook then to_timestamp((cmd->>'updated')::bigint) else clock_timestamp() end;
      if moment is null or moment>clock_timestamp()+interval '2 minutes' then return '{"error":"INVALID"}';end if;
      seq_id:=case when is_hook and split_part(cmd->>'eventKey','/',2)~'^[0-9]{1,16}$'
                   then split_part(cmd->>'eventKey','/',2)::bigint else 0 end;
      ordering:=jsonb_build_array(extract(epoch from moment),seq_id);
      versions:=coalesce(incoming.metric_versions,'{}'::jsonb);
      part:=coalesce(orig,case when incoming.pending then incoming.values_seen end,'{}'::jsonb);
      if versions='{}'::jsonb and part<>'{}'::jsonb then
        if incoming.changed is null then
          select k.saved_at into incoming.changed from sfp_test.kpi_daily k
            where k.employee_id=emp and k.work_date=day0 and k.source='daily' and k.origin in ('manual','text');
        end if;
        if incoming.changed is not null then
          select jsonb_object_agg(k,jsonb_build_array(extract(epoch from incoming.changed),0)) into versions
            from jsonb_object_keys(part) k;
        end if;
      end if;
      delta:='{}'::jsonb;
      foreach metric in array array['ecc','meet','ea','h'] loop
        if (cmd->'values')?metric and (not is_hook or not (versions?metric) or ordering>versions->metric) then
          versions:=jsonb_set(versions,array[metric],ordering);
          delta:=jsonb_set(delta,array[metric],cmd->'values'->metric);
        end if;
      end loop;
      if delta='{}'::jsonb then return '{"accepted":true}';end if;
      part:=part||delta;
      delivered:=part ?& array['ecc','meet','ea','h'];
      if delivered and orig is distinct from part then
       if not is_hook and not exists(select from sfp_test.plans where employee_id=emp and ym=mon) then return '{"error":"INVALID"}';end if;
       insert into sfp_test.kpi_daily(employee_id,work_date,source,ecc,meet,ea,hours,origin)
        values(emp,day0,'daily',(part->>'ecc')::int,(part->>'meet')::int,(part->>'ea')::int,(part->>'h')::numeric,source0)
        on conflict(employee_id,work_date,source) do update set ecc=excluded.ecc,meet=excluded.meet,ea=excluded.ea,hours=excluded.hours,origin=excluded.origin,saved_at=clock_timestamp();
       insert into sfp_test.audit(employee_id,day,kind,origin,old_values,new_values) values(emp,day0,'daily',source0,orig,part);
      end if;
      insert into sfp_test.incoming(employee_id,day,values_seen,changed,pending,metric_versions)
        values(emp,day0,part,greatest(moment,incoming.changed),not delivered,versions)
        on conflict(employee_id,day) do update set values_seen=excluded.values_seen,changed=excluded.changed,
          pending=excluded.pending,metric_versions=excluded.metric_versions;
      if not delivered then
       insert into sfp_test.inbox(employee_id,topic,message,destination,day)
        values(emp,'partial/'||day0,'Неполный отчёт за '||to_char(day0,'DD.MM')||'. Проверь недостающие поля.','results',day0)
        on conflict(employee_id,topic) do update set seen=null,created=now();
      else
       update sfp_test.inbox set seen=coalesce(seen,now()),message='Отчёт дополнен за '||to_char(day0,'DD.MM')||'.' where employee_id=emp and topic='partial/'||day0;
      end if;
      update sfp_test.revision set rev=rev+1 where id;
    else return '{"error":"INVALID"}';end if;
    if is_hook then return '{"accepted":true}';end if;
  else
    if op='confirm' then
      if m.kind<>'HOSTESS' or not exists(select from sfp_test.coaching c
          join sfp_test.attachment a on a.job_id=c.id
          where c.id=(cmd->>'job')::uuid and c.employee_id=m.employee_id) then
        return '{"error":"DENIED"}';
      end if;
    end if;
    res:=sfp_test.base_v2(principal,cmd);
    if res ? 'error' then return res;end if;
    if op='confirm' then
      update sfp_test.inbox set seen=coalesce(seen,clock_timestamp()) where employee_id=m.employee_id
        and topic in ('job/'||(cmd->>'job'),'file/'||(cmd->>'job'));
    elsif op='reports' then
      if cmd->>'source'<>'official' then
        insert into sfp_test.incoming(employee_id,day,values_seen,changed,pending,metric_versions)
          select e.id,(cmd->>'date')::date,x.v-'id',clock_timestamp(),false,'{}'::jsonb
          from jsonb_array_elements(cmd->'rows') x(v) join sfp_test.employees e on e.code=x.v->>'id'
          on conflict(employee_id,day) do update set values_seen=excluded.values_seen,changed=excluded.changed,
            pending=false,metric_versions='{}'::jsonb;
        update sfp_test.inbox b set seen=now(),message='Дневной отчёт дополнен.' from sfp_test.employees e where e.id=b.employee_id and b.topic='partial/'||(cmd->>'date') and e.code in (select x->>'id' from jsonb_array_elements(cmd->'rows') x);
      end if;
      insert into sfp_test.inbox(employee_id,topic,message,destination,day)
        select e.id,'snapshot/'||a.seq,case when a.kind='official' then 'Официальный срез по ' else 'Дневной отчёт за ' end||to_char(a.day,'DD.MM')||' обновлён.','results',a.day
        from sfp_test.audit a join sfp_test.employees e on e.id=a.employee_id where a.changed_at>=transaction_timestamp() and a.day=(cmd->>'date')::date and a.kind in ('official','daily') on conflict do nothing;
    elsif op='start' then
      insert into sfp_test.inbox(employee_id,topic,message,destination)
        select a.employee_id,'quiz/'||q.id,'Начался тест «'||q.title||'».','learn' from sfp_test.attempt a join sfp_test.quiz q on a.quiz_id=q.id where q.opened>=transaction_timestamp() on conflict do nothing;
    elsif op='assign' then
      insert into sfp_test.inbox(employee_id,topic,message,destination,day)
        select c.employee_id,'job/'||c.id,'Новое задание «'||c.topic||'».','learn',c.day from sfp_test.coaching c where c.day=(cmd->>'date')::date and c.topic=cmd->>'topic' and c.employee_id in
         (select e.id from sfp_test.employees e where e.code in (select x->>'id' from jsonb_array_elements(cmd->'rows') x)) on conflict do nothing;
    end if;
  end if;
  if op in ('schedule','manager','init') then update sfp_test.revision set rev=rev+1 where id;end if;
 end if;
 if res is null then res:=sfp_test.base_v2(principal,jsonb_build_object('action','dashboard','month',cmd->>'month'));end if;
 if res ? 'error' or m.kind='OBSERVER' then return res;end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',e.code,
   'schedule',(select coalesce(jsonb_agg(jsonb_build_object('date',s.day,'start',to_char(s.start_at,'HH24:MI'),'h',s.hours,'place',s.place) order by day),'[]'::jsonb) from sfp_test.schedule s where s.employee_id=e.id and day>=mon and day<lastday),
   'visits',(select coalesce(jsonb_agg(jsonb_build_object('date',v.day,'start',v.started,'end',v.ended,'place',v.place,'source',v.source) order by started desc),'[]'::jsonb) from sfp_test.visit v where v.employee_id=e.id and ((day>=mon and day<lastday) or ended is null)),
   'signals',(select coalesce(jsonb_agg(jsonb_build_object('date',s.day,'kind',s.kind,'time',s.marked)),'[]'::jsonb) from sfp_test.signals s where s.employee_id=e.id and day>=mon and day<lastday),
   'pending',(select coalesce(jsonb_agg(jsonb_build_object('date',i.day,'values',i.values_seen)),'[]'::jsonb) from sfp_test.incoming i where i.employee_id=e.id and day>=mon and day<lastday and i.pending),
   'grades',(select coalesce(jsonb_agg(jsonb_build_object('month',to_char(p.ym,'YYYY-MM'),'grade',p.grade) order by p.ym desc),'[]'::jsonb) from sfp_test.plans p where p.employee_id=e.id and p.ym<=mon)
   ) order by e.code),'[]'::jsonb) into val
   from sfp_test.employees e where e.active and (adm or e.id=m.employee_id);
 result:=res||jsonb_build_object('ops',val,'workday',workday,
   'materials',(select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'title',a.title,'category',a.category,'body',a.body,'audience',a.audience,'posted',a.posted,
      'read',(select coalesce(jsonb_agg(jsonb_build_object('id',e.code,'at',r.seen)),'[]'::jsonb) from sfp_test.article_read r join sfp_test.employees e on e.id=r.employee_id where r.article_id=a.id and (adm or e.id=m.employee_id))
     ) order by a.posted desc),'[]'::jsonb)
     from sfp_test.article a where a.archived is null and (adm or a.audience='all' or exists(select from sfp_test.employees where id=m.employee_id and team=a.audience))),
   'files',(select coalesce(jsonb_agg(a.job_id),'[]'::jsonb) from sfp_test.attachment a join sfp_test.coaching c on c.id=a.job_id
      where c.day>=mon and c.day<lastday and (adm or c.employee_id=m.employee_id)),
   'messages',(select coalesce(jsonb_agg(t order by t.id desc),'[]'::jsonb) from (select b.id,b.day,b.message,b.destination,b.created,b.seen from sfp_test.inbox b where b.employee_id=m.employee_id order by b.id desc limit 60)t));
 if adm then result:=result||jsonb_build_object('waitingForPlan',(select count(*) from sfp_test.kpi_daily k
   where k.source='daily' and k.work_date>=mon and k.work_date<lastday
     and not exists(select from sfp_test.plans p where p.employee_id=k.employee_id and p.ym=mon)),'manager',(select to_jsonb(p)-'ym' from sfp_test.manager_plan p where ym=mon)); end if;
 return result;
exception when data_exception or integrity_constraint_violation or no_data_found or too_many_rows then return '{"error":"INVALID"}';
end $$;

create or replace function sfp_test.owner_pair(principal text,cmd jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 op text:=cmd->>'action';
 state sfp_test.telegram_lab%rowtype;
 sender text:=cmd->>'sender';
 room_id text:=cmd->>'room';
 sub text;
 at_ts timestamptz;
 outcome jsonb;
begin
 if op in ('state','arm','invite','unlink') then
  if principal not like 'lab:%' or not exists (
   select from sfp_test.members m where m.subject=principal and m.kind='ADMIN' and m.active and (m.expires is null or m.expires>now())
  ) then return '{"error":"DENIED"}';end if;
  if op='arm' then
   insert into sfp_test.telegram_lab(bot,digest) values(cmd->>'bot',cmd->>'digest')
   on conflict(singleton) do update set digest=excluded.digest,issued=clock_timestamp(),
     purpose=null,invitation=null,expires=null
    where sfp_test.telegram_lab.bot=excluded.bot;
   if not found then return '{"error":"CONFLICT"}';end if;
  end if;
  select * into state from sfp_test.telegram_lab where singleton for update;
  if op='invite' then
   if state.bot is null or state.bot is distinct from cmd->>'bot' or cmd->>'purpose' not in ('private','group')
      or (cmd->>'purpose'='private' and state.account is not null)
      or (cmd->>'purpose'='group' and (state.account is null or state.room is not null)) then return '{"error":"CONFLICT"}';end if;
   update sfp_test.telegram_lab set purpose=cmd->>'purpose',invitation=cmd->>'hash',expires=clock_timestamp()+interval '10 minutes'
   where singleton returning * into state;
  elsif op='unlink' and state.bot is not null then
   if state.account is not null then
    if not sfp_test.demo_link(state.account,false) then return '{"error":"CONFLICT"}';end if;
   end if;
   update sfp_test.telegram_lab set purpose=null,invitation=null,expires=null,account=null,paired_at=null,room=null,room_at=null,last_report=null,last_group_report=null,last_plain_report=null
     where singleton returning * into state;
  end if;
  return jsonb_build_object('bot',state.bot,'paired',state.account is not null,'grouped',state.room is not null,
    'expires',state.expires,'lastReport',state.last_report,'lastGroupReport',state.last_group_report,
    'lastPlainReport',state.last_plain_report);
 end if;

 if principal is null or principal !~ '^hook:[a-f0-9]{64}$' or sender is null or sender !~ '^[1-9][0-9]{0,15}$' then return '{"error":"DENIED"}';end if;
 select * into state from sfp_test.telegram_lab where singleton and digest=substr(principal,6) for update;
 if not found then return '{"error":"DENIED"}';end if;
 sub:='tg:'||state.bot||':'||sender;
 if op='redeem' then
  if state.invitation is null or state.expires<=clock_timestamp() or state.invitation is distinct from cmd->>'hash'
    or state.purpose is distinct from cmd->>'purpose' then return '{"error":"DENIED"}';end if;
  if state.purpose='private' and state.account is null and room_id=sender then
   if exists(select from sfp_test.members m join sfp_test.employees e on e.id=m.employee_id
     where e.code='T01' and m.subject like 'tg:%' and m.subject<>sub) then return '{"error":"DENIED"}';end if;
   if not sfp_test.demo_link(sender,true) then return '{"error":"CONFLICT"}';end if;
   update sfp_test.telegram_lab set account=sender,paired_at=clock_timestamp(),invitation=null,expires=null,purpose=null where singleton;
  elsif state.purpose='group' and state.account=sender and state.room is null and room_id ~ '^-[0-9]{1,16}$' then
   update sfp_test.telegram_lab set room=room_id,room_at=clock_timestamp(),invitation=null,expires=null,purpose=null where singleton;
  else return '{"error":"DENIED"}'; end if;
  return '{"linked":true}';
 end if;
 if op='event' and state.account=sender and (room_id=sender or room_id=state.room) then
  at_ts:=to_timestamp((cmd#>>'{event,timestamp}')::bigint);
  if at_ts is null or at_ts<date_trunc('second',greatest(state.issued,case when room_id=sender then state.paired_at else state.room_at end))
    or cmd#>>'{event,action}' is distinct from 'hook' then return '{"error":"DENIED"}';end if;
  if not exists(select from sfp_test.members m join sfp_test.employees e on e.id=m.employee_id
        where m.subject=sub and e.code='T01' and e.display_name like '% Демо' and e.active and m.active and m.kind='HOSTESS')
    then return '{"error":"DENIED"}';end if;
  outcome:=public.sfp_test_request(sub,jsonb_set(cmd->'event','{eventKey}',to_jsonb(state.bot||'/'||(cmd->>'update'))));
  if outcome->>'accepted'='true' and cmd#>>'{event,event}'='report' then
    update sfp_test.telegram_lab set last_report=greatest(last_report,at_ts),
     last_group_report=case when room_id=state.room then greatest(last_group_report,at_ts) else last_group_report end,
     last_plain_report=case when room_id=state.room and cmd->'standalone'='true'::jsonb
       and (cmd#>'{event,values}') ?& array['ecc','meet','ea','h']
       then greatest(last_plain_report,at_ts) else last_plain_report end where singleton;
  end if;
  return outcome;
 end if;
 return '{"error":"DENIED"}';
end $$;

create or replace function public.sfp_test_pair(principal text,cmd jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 op text:=cmd->>'action';
 t sfp_test.telegram_lab%rowtype;
 p sfp_test.telegram_peers%rowtype;
 sender text:=cmd->>'sender';
 room_id text:=cmd->>'room';
 target_code text:=cmd->>'profile';
 sub text; sent_at timestamptz; outcome jsonb; profiles jsonb; exp timestamptz;
begin
 if op in ('state','arm','invite','unlink','peer','dropPeer','approvePeer') then
  if principal is null or principal not like 'lab:%' or not exists(
    select from sfp_test.members m where m.subject=principal and m.kind='ADMIN' and m.active and (m.expires is null or m.expires>now())
  ) then return '{"error":"DENIED"}';end if;
  select * into t from sfp_test.telegram_lab where singleton for update;
  if op in ('peer','dropPeer','approvePeer') then
   if t.room is null or t.account is null or target_code is null or not exists(select from sfp_test.employees e join sfp_test.telegram_peers tp on tp.code=e.code
       where e.code=target_code and e.retired_on is null and e.active)
    then return '{"error":"DENIED"}'; end if;
   select * into strict p from sfp_test.telegram_peers where code=target_code for update;
   if op='peer' then
    if t.bot is distinct from cmd->>'bot' or coalesce(cmd->>'hash','') !~ '^[a-f0-9]{64}$' or p.confirmed
       or (p.account is not null and p.expires>clock_timestamp())
       or not exists(select from sfp_test.employees e where e.code=target_code and e.active and e.display_name like '% Демо'
          and not exists(select from sfp_test.members m where m.employee_id=e.id and m.subject like 'tg:%' and m.active))
       then return '{"error":"CONFLICT"}';end if;
    exp:=clock_timestamp()+interval '10 minutes';
    update sfp_test.telegram_peers set approval_code=null,invite=cmd->>'hash',expires=exp,account=null,claimed=null where code=target_code;
   elsif op='approvePeer' then
    if p.confirmed or p.account is null or p.expires is null or p.expires<=clock_timestamp()
      or p.approval_code is null or p.approval_code is distinct from cmd->>'ticket'
      then return '{"error":"CONFLICT"}';end if;
    update sfp_test.telegram_peers set approval_code=null,claimed=clock_timestamp(),expires=clock_timestamp()+interval '10 minutes' where code=target_code;
   else
    update sfp_test.telegram_peers set approval_code=null,invite=null,expires=null,account=null,claimed=null,confirmed=false,
      last_report=null,last_group_report=null,last_plain_report=null where code=target_code;
   end if;
   outcome:=sfp_test.owner_pair(principal,'{"action":"state"}')||jsonb_build_object('expires',exp);
  else
   outcome:=sfp_test.owner_pair(principal,cmd);
   if outcome ? 'error' then return outcome;end if;
   if op='unlink' then
    update sfp_test.telegram_peers set approval_code=null,invite=null,expires=null,account=null,claimed=null,confirmed=false,
      last_report=null,last_group_report=null,last_plain_report=null;
   elsif op='arm' then
    update sfp_test.telegram_peers set approval_code=null,invite=null,expires=null,account=null,claimed=null where not confirmed;
   end if;
  end if;
  select jsonb_agg(jsonb_build_object('profile',p1.code,'status',
    case when p1.confirmed then 'active' when p1.expires>clock_timestamp() and p1.approval_code is not null then 'approval' when p1.expires>clock_timestamp() and p1.account is not null then 'waiting'
         when p1.expires>clock_timestamp() then 'invited' else 'free' end,
    'expires',p1.expires,'lastReport',p1.last_report,'lastGroupReport',p1.last_group_report,
    'lastPlainReport',p1.last_plain_report) order by p1.code)
   into profiles from sfp_test.telegram_peers p1 join sfp_test.employees e on e.code=p1.code
   where e.active and e.retired_on is null and e.display_name like '% Демо';
  return outcome||jsonb_build_object('peers',coalesce(profiles,'[]'::jsonb));
 end if;
 if principal is null or principal !~ '^hook:[a-f0-9]{64}$' or sender is null or sender !~ '^[1-9][0-9]{0,15}$'
    then return '{"error":"DENIED"}';end if;
 select * into t from sfp_test.telegram_lab where singleton and digest=substr(principal,6) for update;
 if not found then return '{"error":"DENIED"}';end if;
 sub:='tg:'||t.bot||':'||sender;
 if op='redeem' and cmd->>'purpose'='peer' then
  if t.account is null or t.room is null or sender=t.account or room_id is distinct from sender then return '{"error":"DENIED"}';end if;
  select * into p from sfp_test.telegram_peers where invite=cmd->>'hash' and expires>clock_timestamp() and not confirmed for update;
  if not found then return '{"error":"DENIED"}';end if;
  if exists(select from sfp_test.telegram_peers where account=sender and (confirmed or expires>clock_timestamp()))
    or exists(select from sfp_test.members m join sfp_test.employees e on e.code=p.code where
      (m.subject=sub and not (m.test_link and not m.active and m.employee_id=e.id and m.kind='HOSTESS' and m.expires is null))
      or (m.subject like 'tg:%' and (m.active or m.subject<>sub) and m.employee_id=e.id))
    or not exists(select from sfp_test.employees e where e.code=p.code and e.active and e.retired_on is null and e.display_name like '% Демо')
    then return '{"error":"DENIED"}';end if;
  update sfp_test.telegram_peers set account=null,approval_code=null,claimed=null,expires=null where account=sender and not confirmed;
  update sfp_test.telegram_peers set account=sender,invite=null,approval_code=substr(gen_random_uuid()::text,1,8),claimed=clock_timestamp(),expires=clock_timestamp()+interval '10 minutes' where code=p.code returning * into p;
  return jsonb_build_object('linked',true,'profile',p.code,'ticket',p.approval_code);
 end if;
 if op='redeem' or (sender=t.account and op='event') then return sfp_test.owner_pair(principal,cmd);end if;
 if op='prompt' and sender=t.account then return sfp_test.owner_prompt(principal,cmd);end if;
 if t.room is null or room_id is null or room_id not in (sender,t.room) or op not in ('event','prompt')
    or coalesce(cmd->>'update','') !~ '^[0-9]{1,16}$' then return '{"error":"DENIED"}';end if;
 select * into p from sfp_test.telegram_peers where account=sender and (confirmed or expires>clock_timestamp()) for update;
 if not found or p.approval_code is not null or not exists(select from sfp_test.employees where code=p.code and active and retired_on is null) then return '{"error":"DENIED"}';end if;
 sent_at:=to_timestamp((case when op='prompt' then cmd->>'timestamp' else cmd#>>'{event,timestamp}' end)::bigint);
 if sent_at is null or sent_at<date_trunc('second',greatest(t.issued,t.room_at,p.claimed)) or sent_at>now()+interval '2 minutes'
    or sent_at<now()-interval '7 days' then return '{"error":"DENIED"}';end if;
 if p.confirmed and not exists(
   select from sfp_test.members m join sfp_test.employees e on e.id=m.employee_id
    where m.subject=sub and e.code=p.code and e.active and e.display_name like '% Демо' and m.active
      and m.test_link and m.kind='HOSTESS' and (m.expires is null or m.expires>now())
 ) then return '{"error":"DENIED"}';end if;
 if op='prompt' then
   if room_id<>t.room or sent_at<now()-interval '10 minutes' then return '{"allowed":false}';end if;
   insert into sfp_test.event_ids(event_key) values(t.bot||'/'||(cmd->>'update')) on conflict do nothing;
   return jsonb_build_object('allowed',found);
 end if;
 if cmd#>>'{event,action}' is distinct from 'hook' then return '{"error":"DENIED"}';end if;
 if not p.confirmed and (room_id<>t.room or cmd#>>'{event,event}' is distinct from 'report'
    or not coalesce((cmd#>'{event,values}') ?& array['ecc','meet','ea','h'],false))
   then return '{"error":"DENIED"}';end if;
 if exists(select from sfp_test.event_ids where event_key=t.bot||'/'||(cmd->>'update')) then return '{"accepted":true}';end if;
 begin
  if not p.confirmed then update sfp_test.telegram_peers set confirmed=true,expires=null where code=p.code;end if;
  outcome:=public.sfp_test_request(sub,jsonb_set(cmd->'event','{eventKey}',to_jsonb(t.bot||'/'||(cmd->>'update'))));
  if outcome->>'accepted' is distinct from 'true' then raise exception using errcode='P1701';end if;
 exception when sqlstate 'P1701' then return coalesce(outcome,'{"error":"DENIED"}');
 end;
 if cmd#>>'{event,event}'='report' then
   update sfp_test.telegram_peers set last_report=greatest(last_report,sent_at),
    last_group_report=case when room_id=t.room then greatest(last_group_report,sent_at) else last_group_report end,
    last_plain_report=case when room_id=t.room and cmd->'standalone'='true'::jsonb
     and (cmd#>'{event,values}') ?& array['ecc','meet','ea','h'] then greatest(last_plain_report,sent_at) else last_plain_report end
    where code=p.code;
 end if;
 return outcome||jsonb_build_object('profile',p.code);
end $$;

create or replace function public.sfp_test_request(principal text,cmd jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 m sfp_test.members%rowtype;
 op text:=cmd->>'action';
 mon date:=((cmd->>'month')||'-01')::date;
 first_of_year date:=date_trunc('year',mon)::date;
 last_date date:=(mon+interval '1 month')::date-1;
 today date:=(now() at time zone 'Asia/Samarkand')::date;
 period sfp_test.month_events%rowtype;
 last_rev bigint;
 closing boolean:=op='closeMonth';
 allowed boolean;
 frozen jsonb;
 archive_rows jsonb;
 res jsonb;
 staff_result jsonb;
begin
 select * into m from sfp_test.members where subject=principal and active and (expires is null or expires>now());
 if not found or (m.kind='HOSTESS' and not exists(select from sfp_test.employees where id=m.employee_id and active and retired_on is null)) then
   return '{"error":"DENIED"}';
 end if;
 if mon is null or to_char(mon,'YYYY-MM')<>cmd->>'month' then return '{"error":"INVALID"}';end if;

 -- Re-check staff status under the same revision lock as writes and revocations.
 if op in ('addStaff','archiveStaff','restoreStaff') then
   if m.kind<>'ADMIN' then return '{"error":"DENIED"}';end if;
   staff_result:=sfp_test.manage_staff(principal,cmd);
   if staff_result?'error' then return staff_result;end if;
   cmd:=jsonb_build_object('action','dashboard','month',to_char(mon,'YYYY-MM'));
   op:='dashboard';
 elsif op not in ('myYear','dashboard','annual','download') then
   perform 1 from sfp_test.revision where id for update;
   if m.kind='HOSTESS' and not exists(select from sfp_test.members z join sfp_test.employees e on e.id=z.employee_id
      where z.subject=principal and z.active and e.active and e.retired_on is null) then return '{"error":"DENIED"}';end if;
   if op='attach' and exists(select from sfp_test.coaching j join sfp_test.employees e on e.id=j.employee_id
      where j.id=(cmd->>'job')::uuid and e.retired_on is not null) then return '{"error":"DENIED"}';end if;
 end if;

 -- The employee identity always comes from the authenticated principal.
 if op='myYear' then
   if m.kind<>'HOSTESS' or cmd-array['action','month']<>'{}'::jsonb then return '{"error":"DENIED"}';end if;
   -- Include the preceding December only for the Jan vs Dec comparison.
   select coalesce(jsonb_agg(jsonb_build_object(
     'id',e.code,'month',to_char(p.ym,'YYYY-MM'),'closed',coalesce(ev.closed,false),
     'settings',case when ev.closed then ev.snapshot->e.code->'settings' else to_jsonb(p)-'employee_id'-'ym' end,
     'rates',case when ev.closed then ev.snapshot->e.code->'rates' else g.rates end,
     'cut',case when ev.closed then ev.snapshot->e.code->'cut' else k.cut end
    ) order by p.ym),'[]'::jsonb) into archive_rows
   from sfp_test.plans p join sfp_test.employees e on e.id=p.employee_id
   join sfp_test.rates g on g.grade=p.grade
   left join lateral (
     select h.closed,h.snapshot from sfp_test.month_events h where h.ym=p.ym order by h.revision desc limit 1
   ) ev on true
   left join lateral (
     select jsonb_build_object('date',work_date,'ecc',ecc,'meet',meet,'ea',ea,'h',hours) as cut
     from sfp_test.kpi_daily where employee_id=p.employee_id and source='official'
      and work_date>=p.ym and work_date<p.ym+interval '1 month' and work_date<=today
     order by work_date desc limit 1
   ) k on true
   where p.employee_id=m.employee_id and p.ym>=first_of_year-interval '1 month' and p.ym<first_of_year+interval '1 year';
   return jsonb_build_object('kind',m.kind,'own',(select code from sfp_test.employees where id=m.employee_id),
      'today',today,'archiveRows',archive_rows);
 end if;

 -- Serialize closes, corrections, Telegram edits and plan writes on the same revision.
 if op in ('closeMonth','reopenMonth','reports','settings','init','schedule','manager','import')
    or (op='hook' and cmd->>'event'='report') then
   select rev into strict last_rev from sfp_test.revision where id for update;
 end if;
 select * into period from sfp_test.month_events where ym=mon order by revision desc limit 1;
 allowed:=sfp_test.event_day(clock_timestamp(),'report')>last_date;
 if op in ('closeMonth','reopenMonth') then
   if m.kind<>'ADMIN' then return '{"error":"DENIED"}';end if;
   if last_rev is distinct from (cmd->>'revision')::bigint or closing=coalesce(period.closed,false) then return '{"error":"CONFLICT"}';end if;
   if closing and not allowed then return '{"error":"TOO_EARLY"}';end if;
   if closing then
     -- A mid-month cut can never serve as the final monthly statement.
     select jsonb_object_agg(e.code,jsonb_build_object('settings',to_jsonb(p)-'employee_id'-'ym','rates',g.rates,
        'cut',jsonb_build_object('date',k.work_date,'ecc',k.ecc,'meet',k.meet,'ea',k.ea,'h',k.hours)))
      into frozen from sfp_test.plans p join sfp_test.employees e on e.id=p.employee_id
      left join sfp_test.rates g on g.grade=p.grade
      left join sfp_test.kpi_daily k on k.employee_id=p.employee_id and k.work_date=last_date and k.source='official'
      where p.ym=mon and e.active and (e.retired_on is null or p.ym<=e.retired_on)
      having count(*)>0 and count(*)=count(k.work_date) and count(*)=count(g.rates);
     if frozen is null then return '{"error":"MISSING_CUT"}';end if;
   end if;
   insert into sfp_test.month_events(revision,ym,closed,actor,snapshot)
     values(last_rev+1,mon,closing,principal,coalesce(frozen,'{}'::jsonb)) returning * into period;
   update sfp_test.revision set rev=rev+1 where id;
   insert into sfp_test.inbox(employee_id,topic,message,destination,day)
    select e.id,'period/'||period.revision,
      case when closing then 'Итоги за '||to_char(mon,'MM.YYYY')||' подтверждены. Посмотри свои результаты.'
           else 'Итоги за '||to_char(mon,'MM.YYYY')||' открыты для уточнения.' end,
      'results',last_date
     from sfp_test.employees e join sfp_test.plans p on p.employee_id=e.id where e.active and e.retired_on is null and p.ym=mon;
   res:=sfp_test.before_periods(principal,jsonb_build_object('action','dashboard','month',cmd->>'month'));
   if res?'error' then raise exception 'failed dashboard' using errcode='22000';end if;
 else
   if last_rev is not null and period.closed then return '{"error":"LOCKED"}';end if;
   res:=sfp_test.before_periods(principal,cmd);
   if staff_result is not null and (res?'error' or not(res?'roster')) then raise exception 'staff dashboard' using errcode='22000';end if;
   if res?'error' or not(res?'roster') then return res;end if;
 end if;
 -- A rate edit in a later month must not change a previously confirmed calculation.
 if period.closed and m.kind<>'OBSERVER' then
   res:=jsonb_set(res,'{roster}',coalesce((
     select jsonb_agg(jsonb_set(x,'{rates}',period.snapshot->(x->>'id')->'rates') order by n)
       from jsonb_array_elements(res->'roster') with ordinality r(x,n)
       where period.snapshot ? (x->>'id')
    ),'[]'::jsonb));
 end if;
 if m.kind='ADMIN' then
   res:=res||jsonb_build_object('staffChanged',staff_result->>'code',
     'directory',
     (select coalesce(jsonb_agg(jsonb_build_object('id',e.code,'name',e.display_name,'team',e.team,'startedOn',e.started_on,'retiredOn',e.retired_on,
       'connected',exists(select from sfp_test.members z where z.employee_id=e.id and z.active and z.subject like 'tg:%' and (z.expires is null or z.expires>now())))
       order by e.retired_on nulls first,e.code),'[]'::jsonb) from sfp_test.employees e where e.active));
 end if;
 return res||jsonb_build_object('period',jsonb_build_object('closed',coalesce(period.closed,false),
   'changedAt',period.changed_at,'canClose',allowed and m.kind='ADMIN' and not coalesce(period.closed,false)));
exception when data_exception or integrity_constraint_violation or no_data_found or too_many_rows then
 return '{"error":"INVALID"}';
end $$;

notify pgrst,'reload schema';
