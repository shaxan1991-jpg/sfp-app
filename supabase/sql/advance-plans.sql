-- Apply after operations.sql and the subsequent test migrations. Keep base_v2's existing signature and privileges.
create or replace function sfp_test.base_v2(principal text, cmd jsonb)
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
       select e.id into strict emp from sfp_test.employees e join sfp_test.plans p on p.employee_id=e.id and p.ym=mon where e.active and e.code=item->>'id';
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
      select q.id,id from sfp_test.employees where active and code in (select jsonb_array_elements_text(cmd->'recipients'));
     if not found or (select count(*) from sfp_test.attempt where quiz_id=q.id)<>jsonb_array_length(cmd->'recipients') then raise exception 'invalid participants'; end if;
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
   ) order by p.ym,e.code),'[]'::jsonb) from sfp_test.plans p join sfp_test.employees e on e.id=p.employee_id where p.ym>=yr and p.ym<yr+interval '1 year'));
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',e.code,'name',e.display_name,'team',e.team,
   'settings',to_jsonb(p)-'employee_id'-'ym','rates',case when m.kind<>'OBSERVER' then r.rates end,
   'reports',(select coalesce(jsonb_agg(jsonb_build_object('date',k.work_date,'source',k.source,'origin',k.origin,'time',k.saved_at,
      'ecc',k.ecc,'meet',k.meet,'ea',k.ea,'h',k.hours) order by k.work_date,k.source),'[]'::jsonb) from sfp_test.kpi_daily k
      where k.employee_id=e.id and k.work_date>=mon and k.work_date<mon+interval '1 month' and k.work_date<=today),
   'history',case when m.kind<>'OBSERVER' then (select coalesce(jsonb_agg(jsonb_build_object('date',a.day,'time',a.changed_at,'kind',a.kind,'origin',a.origin,'before',a.old_values,'after',a.new_values)
     order by a.seq desc),'[]'::jsonb) from sfp_test.audit a where a.employee_id=e.id and a.day>=mon and a.day<mon+interval '1 month') end
 ) order by e.code),'[]'::jsonb) into roster
 from sfp_test.employees e join sfp_test.plans p on e.id=p.employee_id and p.ym=mon join sfp_test.rates r on p.grade=r.grade
 where e.active and (m.kind in ('ADMIN','OBSERVER') or e.id=m.employee_id);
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
revoke all on function sfp_test.base_v2(text,jsonb) from public,anon,authenticated;
grant execute on function sfp_test.base_v2(text,jsonb) to service_role;
