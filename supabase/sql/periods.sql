-- Apply once after advance-plans.sql, in one transaction. The previous implementation
-- moves out of the API schema. All existing callers keep the public function name.
create table sfp_test.month_events(
 revision bigint primary key,
 ym date not null check (extract(day from ym)=1),
 closed boolean not null,
 changed_at timestamptz not null default clock_timestamp(),
 actor text not null,
 snapshot jsonb not null check(jsonb_typeof(snapshot)='object')
);
create index month_events_latest on sfp_test.month_events (ym,revision desc);
alter table sfp_test.month_events enable row level security;
revoke all on sfp_test.month_events from public,anon,authenticated,service_role;
grant select,insert on sfp_test.month_events to service_role;

alter function public.sfp_test_request(text,jsonb) set schema sfp_test;
alter function sfp_test.sfp_test_request(text,jsonb) rename to before_periods;
revoke all on function sfp_test.before_periods(text,jsonb) from public,anon,authenticated;
grant execute on function sfp_test.before_periods(text,jsonb) to service_role;

create function public.sfp_test_request(principal text, cmd jsonb)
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
begin
 select * into m from sfp_test.members where subject=principal and active and (expires is null or expires>now());
 if not found or (m.kind='HOSTESS' and not exists(select from sfp_test.employees where id=m.employee_id and active)) then
   return '{"error":"DENIED"}';
 end if;
 if mon is null or to_char(mon,'YYYY-MM')<>cmd->>'month' then return '{"error":"INVALID"}';end if;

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
      where p.ym=mon and e.active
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
     from sfp_test.employees e join sfp_test.plans p on p.employee_id=e.id where e.active and p.ym=mon;
   res:=sfp_test.before_periods(principal,jsonb_build_object('action','dashboard','month',cmd->>'month'));
   if res?'error' then raise exception 'failed dashboard' using errcode='22000';end if;
 else
   if last_rev is not null and period.closed then return '{"error":"LOCKED"}';end if;
   res:=sfp_test.before_periods(principal,cmd);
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
 return res||jsonb_build_object('period',jsonb_build_object('closed',coalesce(period.closed,false),
   'changedAt',period.changed_at,'canClose',allowed and m.kind='ADMIN' and not coalesce(period.closed,false)));
exception when data_exception or integrity_constraint_violation or no_data_found or too_many_rows then
 return '{"error":"INVALID"}';
end $$;
revoke all on function public.sfp_test_request(text,jsonb) from public,anon,authenticated;
grant execute on function public.sfp_test_request(text,jsonb) to service_role;
