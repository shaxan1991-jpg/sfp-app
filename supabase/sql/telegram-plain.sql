-- Track a complete standalone report separately from bot replies and commands.
-- No message text is saved.
alter table sfp_test.telegram_lab add column last_plain_report timestamptz;

create or replace function public.sfp_test_pair(principal text, cmd jsonb)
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
revoke all on function public.sfp_test_pair(text,jsonb) from public,anon,authenticated;
grant execute on function public.sfp_test_pair(text,jsonb) to service_role;
notify pgrst,'reload schema';
