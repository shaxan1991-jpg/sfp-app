-- Upgrade the test RPC after operations.sql. Keep the role checks and other routes unchanged.
-- An assignment can include a report for a single recipient. Never acknowledge an absent file.
create or replace function public.sfp_test_request(principal text,cmd jsonb)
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
   select id,code into strict emp,emp_code from sfp_test.employees where active and code=cmd->>'id';
   if not exists(select from sfp_test.plans where employee_id=emp and ym=mon) then return '{"error":"INVALID"}';end if;
  end if;
  if op='assign' and cmd?'file' then
   -- An individual Effie report and its assignment must commit together.
   if not adm then return '{"error":"DENIED"}';end if;
   if jsonb_array_length(cmd->'rows') is distinct from 1 then return '{"error":"INVALID"}';end if;
   day0:=(cmd->>'date')::date;
   if day0 is null or day0<mon or day0>=lastday or day0>today then return '{"error":"INVALID"}';end if;
   select e.id into strict emp from sfp_test.employees e join sfp_test.plans p on p.employee_id=e.id and p.ym=mon
     where e.active and e.code=cmd#>>'{rows,0,id}';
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
      where e.active and p.ym<mon order by e.id,p.ym desc;
    if not found then return '{"error":"INVALID"}';end if;
  elsif op='manager' then
    insert into sfp_test.manager_plan(ym,ecc,meet,ea,h) values(mon,(cmd->>'ecc')::integer,(cmd->>'meet')::integer,(cmd->>'ea')::integer,(cmd->>'h')::numeric)
    on conflict(ym) do update set ecc=excluded.ecc,meet=excluded.meet,ea=excluded.ea,h=excluded.h;
  elsif op='schedule' then
    for item in select jsonb_array_elements(cmd->'days') loop
     day0:=(item->>'date')::date;
     if day0<mon or day0>=lastday then raise exception 'bad month' using errcode='22000';end if;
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
      select id,'material/'||art.id,'Новый материал «'||art.title||'»','library' from sfp_test.employees where active and (art.audience='all' or team=art.audience);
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
      if is_hook and incoming.changed>to_timestamp((cmd->>'updated')::bigint) then return '{"accepted":true}'; end if;
      part:=coalesce(orig,case when incoming.pending then incoming.values_seen end,'{}'::jsonb) || (cmd->'values');
      delivered:=part ?& array['ecc','meet','ea','h'];
      if delivered and orig is distinct from part then
       if not exists(select from sfp_test.plans where employee_id=emp and ym=mon) then return '{"error":"INVALID"}';end if;
       insert into sfp_test.kpi_daily(employee_id,work_date,source,ecc,meet,ea,hours,origin)
        values(emp,day0,'daily',(part->>'ecc')::int,(part->>'meet')::int,(part->>'ea')::int,(part->>'h')::numeric,source0)
        on conflict(employee_id,work_date,source) do update set ecc=excluded.ecc,meet=excluded.meet,ea=excluded.ea,hours=excluded.hours,origin=excluded.origin,saved_at=clock_timestamp();
       insert into sfp_test.audit(employee_id,day,kind,origin,old_values,new_values) values(emp,day0,'daily',source0,orig,part);
      end if;
      insert into sfp_test.incoming(employee_id,day,values_seen,changed,pending) values(emp,day0,part,case when is_hook then to_timestamp((cmd->>'updated')::bigint) else clock_timestamp() end,not delivered)
        on conflict(employee_id,day) do update set values_seen=excluded.values_seen,changed=excluded.changed,pending=excluded.pending;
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
        update sfp_test.incoming i set pending=false,changed=clock_timestamp() from sfp_test.employees e
          where e.id=i.employee_id and i.day=(cmd->>'date')::date and e.code in (select x->>'id' from jsonb_array_elements(cmd->'rows') x);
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
 if adm then result:=result||jsonb_build_object('manager',(select to_jsonb(p)-'ym' from sfp_test.manager_plan p where ym=mon)); end if;
 return result;
exception when data_exception or integrity_constraint_violation or no_data_found or too_many_rows then return '{"error":"INVALID"}';
end $$;
revoke all on function public.sfp_test_request(text,jsonb) from public,anon,authenticated;
grant execute on function public.sfp_test_request(text,jsonb) to service_role;
notify pgrst,'reload schema';
