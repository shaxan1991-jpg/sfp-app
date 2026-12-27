-- Only the paired account in the linked TEST group may request a reply prompt.
-- Reserve the update id once. A prompt never writes attendance or KPI data.
create function public.sfp_test_report_prompt(principal text, cmd jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 t sfp_test.telegram_lab%rowtype;
 sent_at timestamptz;
begin
 if principal is null or principal !~ '^hook:[a-f0-9]{64}$'
    or cmd->>'action' is distinct from 'prompt'
    or coalesce(cmd->>'update','') !~ '^[0-9]{1,16}$'
    or coalesce(cmd->>'timestamp','') !~ '^[0-9]{1,10}$'
 then return '{"allowed":false}'; end if;
 select * into t from sfp_test.telegram_lab
 where singleton and digest=substr(principal,6)
   and account=cmd->>'sender' and room=cmd->>'room' for update;
 if not found then return '{"allowed":false}'; end if;
 sent_at:=to_timestamp((cmd->>'timestamp')::bigint);
 if sent_at<greatest(date_trunc('second',greatest(t.issued,t.room_at)),now()-interval '10 minutes')
    or sent_at>now()+interval '2 minutes'
    or not exists(
      select from sfp_test.members m join sfp_test.employees e on e.id=m.employee_id
      where m.subject='tg:'||t.bot||':'||t.account and m.test_link and m.active and m.kind='HOSTESS'
        and (m.expires is null or m.expires>now()) and e.active and e.code='T01' and e.display_name like '% Демо'
    ) then return '{"allowed":false}'; end if;
 insert into sfp_test.event_ids(event_key) values(t.bot||'/'||(cmd->>'update')) on conflict do nothing;
 return jsonb_build_object('allowed',found);
end $$;
revoke all on function public.sfp_test_report_prompt(text,jsonb) from public,anon,authenticated;
grant execute on function public.sfp_test_report_prompt(text,jsonb) to service_role;
notify pgrst,'reload schema';
