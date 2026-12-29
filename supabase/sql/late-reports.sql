-- Test schema only. Apply after periods.sql in one transaction.
-- Store the original report day even before a plan exists. Order partial updates per field.
alter table sfp_test.incoming add column metric_versions jsonb not null default '{}'::jsonb;
do $patch$
declare
 body text:=pg_get_functiondef('sfp_test.before_periods(text,jsonb)'::regprocedure);
 orig text;
begin
 orig:=body;
 body:=replace(body,$was$ incoming sfp_test.incoming%rowtype;$was$,$now$ incoming sfp_test.incoming%rowtype;
 metric text; versions jsonb; ordering jsonb; delta jsonb;
 moment timestamptz; seq_id bigint;$now$);
 if body=orig then raise exception 'Unexpected before_periods version';end if;
 orig:=body;
 body:=replace(body,$was$      if is_hook and incoming.changed>to_timestamp((cmd->>'updated')::bigint) then return '{"accepted":true}'; end if;
      part:=coalesce(orig,case when incoming.pending then incoming.values_seen end,'{}'::jsonb) || (cmd->'values');$was$,$now$      moment:=case when is_hook then to_timestamp((cmd->>'updated')::bigint) else clock_timestamp() end;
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
      part:=part||delta;$now$);
 if body=orig then raise exception 'Unexpected before_periods version';end if;
 orig:=body;
 body:=replace(body,$was$       if not exists(select from sfp_test.plans where employee_id=emp and ym=mon) then return '{"error":"INVALID"}';end if;$was$,$now$       if not is_hook and not exists(select from sfp_test.plans where employee_id=emp and ym=mon) then return '{"error":"INVALID"}';end if;$now$);
 if body=orig then raise exception 'Unexpected before_periods version';end if;
 orig:=body;
 body:=replace(body,$was$      insert into sfp_test.incoming(employee_id,day,values_seen,changed,pending) values(emp,day0,part,case when is_hook then to_timestamp((cmd->>'updated')::bigint) else clock_timestamp() end,not delivered)
        on conflict(employee_id,day) do update set values_seen=excluded.values_seen,changed=excluded.changed,pending=excluded.pending;$was$,$now$      insert into sfp_test.incoming(employee_id,day,values_seen,changed,pending,metric_versions)
        values(emp,day0,part,greatest(moment,incoming.changed),not delivered,versions)
        on conflict(employee_id,day) do update set values_seen=excluded.values_seen,changed=excluded.changed,
          pending=excluded.pending,metric_versions=excluded.metric_versions;$now$);
 if body=orig then raise exception 'Unexpected before_periods version';end if;
 orig:=body;
 body:=replace(body,$was$        update sfp_test.incoming i set pending=false,changed=clock_timestamp() from sfp_test.employees e
          where e.id=i.employee_id and i.day=(cmd->>'date')::date and e.code in (select x->>'id' from jsonb_array_elements(cmd->'rows') x);$was$,$now$        insert into sfp_test.incoming(employee_id,day,values_seen,changed,pending,metric_versions)
          select e.id,(cmd->>'date')::date,x.v-'id',clock_timestamp(),false,'{}'::jsonb
          from jsonb_array_elements(cmd->'rows') x(v) join sfp_test.employees e on e.code=x.v->>'id'
          on conflict(employee_id,day) do update set values_seen=excluded.values_seen,changed=excluded.changed,
            pending=false,metric_versions='{}'::jsonb;$now$);
 if body=orig then raise exception 'Unexpected before_periods version';end if;
 orig:=body;
 body:=replace(body,$was$ if adm then result:=result||jsonb_build_object('manager',$was$,$now$ if adm then result:=result||jsonb_build_object('waitingForPlan',(select count(*) from sfp_test.kpi_daily k
   where k.source='daily' and k.work_date>=mon and k.work_date<lastday
     and not exists(select from sfp_test.plans p where p.employee_id=k.employee_id and p.ym=mon)),'manager',$now$);
 if body=orig then raise exception 'Unexpected before_periods version';end if;
 execute body;
end $patch$;
