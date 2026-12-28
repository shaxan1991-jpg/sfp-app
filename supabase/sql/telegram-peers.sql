-- Extra synthetic participants share only the group, never the owner's identity.
-- A private invitation reserves a slot. The first group report proves membership.
create table sfp_test.telegram_peers (
 code text primary key check(code in ('T02','T03','T04')),
 invite text unique check(invite ~ '^[a-f0-9]{64}$'),
 expires timestamptz,
 account text unique check(account ~ '^[1-9][0-9]{0,15}$'),
 claimed timestamptz,
 confirmed boolean not null default false,
 last_report timestamptz,
 last_group_report timestamptz,
 last_plain_report timestamptz,
 check(not confirmed or account is not null),
 check((account is null)=(claimed is null)),
 check(account is null or invite is null),
 check((expires is not null)=(invite is not null or (account is not null and not confirmed)))
);
alter table sfp_test.telegram_peers enable row level security;
revoke all on sfp_test.telegram_peers from public,anon,authenticated;
grant select,update on sfp_test.telegram_peers to service_role;
create policy backend_only on sfp_test.telegram_peers for all to service_role using(true) with check(true);
insert into sfp_test.telegram_peers(code) values ('T02'),('T03'),('T04');

-- Keep membership writes out of the API role. A trigger can only activate or
-- deactivate the matching dedicated HOSTESS login. No role changes are allowed.
create function sfp_test.sync_demo_peer() returns trigger
language plpgsql security definer set search_path='' as $$
declare t sfp_test.telegram_lab%rowtype; target uuid; subject_id text;
begin
 if new.code<>old.code or (old.confirmed and new.confirmed and new.account is distinct from old.account)
    then raise exception 'Invalid profile change';end if;
 if new.confirmed=old.confirmed then return new;end if;
 select * into strict t from sfp_test.telegram_lab where singleton for update;
 select id into strict target from sfp_test.employees where code=old.code;
 if not new.confirmed then
  update sfp_test.members set active=false where subject='tg:'||t.bot||':'||old.account
    and kind='HOSTESS' and employee_id=target and test_link;
  return new;
 end if;
 if t.room is null or t.account is null or t.account=new.account or new.account is distinct from old.account
    or old.expires is null or old.expires<=clock_timestamp()
    or not exists(select from sfp_test.employees where id=target and active and display_name like '% Демо')
    or exists(select from sfp_test.members where employee_id=target and subject like 'tg:%' and active)
    then raise exception 'Slot unavailable'; end if;
 subject_id:='tg:'||t.bot||':'||new.account;
 insert into sfp_test.members(subject,kind,employee_id,test_link) values(subject_id,'HOSTESS',target,true)
 on conflict(subject) do update set active=true
  where sfp_test.members.test_link and not sfp_test.members.active and sfp_test.members.kind='HOSTESS'
    and sfp_test.members.employee_id=target and sfp_test.members.expires is null;
 if not found then raise exception 'Existing login';end if;
 return new;
end $$;
revoke all on function sfp_test.sync_demo_peer() from public,anon,authenticated;
create trigger sync_demo_peer before update on sfp_test.telegram_peers
 for each row execute function sfp_test.sync_demo_peer();

-- Retain the verified T01 flow unchanged as a private implementation.
alter function public.sfp_test_pair(text,jsonb) set schema sfp_test;
alter function sfp_test.sfp_test_pair(text,jsonb) rename to owner_pair;
alter function public.sfp_test_report_prompt(text,jsonb) set schema sfp_test;
alter function sfp_test.sfp_test_report_prompt(text,jsonb) rename to owner_prompt;

create function public.sfp_test_pair(principal text, cmd jsonb)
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
 if op in ('state','arm','invite','unlink','peer','dropPeer') then
  if principal is null or principal not like 'lab:%' or not exists(
    select from sfp_test.members m where m.subject=principal and m.kind='ADMIN' and m.active and (m.expires is null or m.expires>now())
  ) then return '{"error":"DENIED"}';end if;
  select * into t from sfp_test.telegram_lab where singleton for update;
  if op in ('peer','dropPeer') then
   if t.room is null or t.account is null or target_code is null or target_code not in ('T02','T03','T04')
    then return '{"error":"DENIED"}'; end if;
   select * into strict p from sfp_test.telegram_peers where code=target_code for update;
   if op='peer' then
    if t.bot is distinct from cmd->>'bot' or coalesce(cmd->>'hash','') !~ '^[a-f0-9]{64}$' or p.confirmed
       or (p.account is not null and p.expires>clock_timestamp())
       or not exists(select from sfp_test.employees e where e.code=target_code and e.active and e.display_name like '% Демо'
          and not exists(select from sfp_test.members m where m.employee_id=e.id and m.subject like 'tg:%' and m.active))
       then return '{"error":"CONFLICT"}';end if;
    exp:=clock_timestamp()+interval '10 minutes';
    update sfp_test.telegram_peers set invite=cmd->>'hash',expires=exp,account=null,claimed=null where code=target_code;
   else
    update sfp_test.telegram_peers set invite=null,expires=null,account=null,claimed=null,confirmed=false,
      last_report=null,last_group_report=null,last_plain_report=null where code=target_code;
   end if;
   outcome:=sfp_test.owner_pair(principal,'{"action":"state"}')||jsonb_build_object('expires',exp);
  else
   outcome:=sfp_test.owner_pair(principal,cmd);
   if outcome ? 'error' then return outcome;end if;
   if op='unlink' then
    update sfp_test.telegram_peers set invite=null,expires=null,account=null,claimed=null,confirmed=false,
      last_report=null,last_group_report=null,last_plain_report=null;
   elsif op='arm' then
    update sfp_test.telegram_peers set invite=null,expires=null,account=null,claimed=null where not confirmed;
   end if;
  end if;
  select jsonb_agg(jsonb_build_object('profile',p1.code,'status',
    case when p1.confirmed then 'active' when p1.expires>clock_timestamp() and p1.account is not null then 'waiting'
         when p1.expires>clock_timestamp() then 'invited' else 'free' end,
    'expires',p1.expires,'lastReport',p1.last_report,'lastGroupReport',p1.last_group_report,
    'lastPlainReport',p1.last_plain_report) order by p1.code)
   into profiles from sfp_test.telegram_peers p1 join sfp_test.employees e on e.code=p1.code
   where e.active and e.display_name like '% Демо';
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
      or (m.subject like 'tg:%' and m.active and m.employee_id=e.id))
    or not exists(select from sfp_test.employees e where e.code=p.code and e.active and e.display_name like '% Демо')
    then return '{"error":"DENIED"}';end if;
  update sfp_test.telegram_peers set account=null,claimed=null,expires=null where account=sender and not confirmed;
  update sfp_test.telegram_peers set account=sender,invite=null,claimed=clock_timestamp(),expires=clock_timestamp()+interval '10 minutes' where code=p.code;
  return jsonb_build_object('linked',true,'profile',p.code);
 end if;
 if op='redeem' or (sender=t.account and op='event') then return sfp_test.owner_pair(principal,cmd);end if;
 if op='prompt' and sender=t.account then return sfp_test.owner_prompt(principal,cmd);end if;
 if t.room is null or room_id is null or room_id not in (sender,t.room) or op not in ('event','prompt')
    or coalesce(cmd->>'update','') !~ '^[0-9]{1,16}$' then return '{"error":"DENIED"}';end if;
 select * into p from sfp_test.telegram_peers where account=sender and (confirmed or expires>clock_timestamp()) for update;
 if not found then return '{"error":"DENIED"}';end if;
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
revoke all on function public.sfp_test_pair(text,jsonb) from public,anon,authenticated;
grant execute on function public.sfp_test_pair(text,jsonb) to service_role;
create function public.sfp_test_report_prompt(principal text,cmd jsonb)
returns jsonb language sql security invoker set search_path='' as $$
 select public.sfp_test_pair(principal,cmd||'{"action":"prompt"}'::jsonb)
$$;
revoke all on function public.sfp_test_report_prompt(text,jsonb) from public,anon,authenticated;
grant execute on function public.sfp_test_report_prompt(text,jsonb) to service_role;
notify pgrst,'reload schema';
