-- Test-only optional Telegram relay. No subscriptions by default.
create table sfp_test.notify_members(
 subject text primary key references sfp_test.members(subject) check(subject like 'tg:%'),
 enabled_at timestamptz not null default clock_timestamp()
);
create table sfp_test.deliveries(
 notice_id bigint primary key references sfp_test.inbox(id),
 subject text not null references sfp_test.members(subject),
 state text not null check(state in ('sending','sent','unconfirmed')),
 changed_at timestamptz default clock_timestamp() not null
);
create index sfp_delivery_subject on sfp_test.deliveries(subject);
alter table sfp_test.notify_members enable row level security;
alter table sfp_test.deliveries enable row level security;
revoke all on sfp_test.notify_members,sfp_test.deliveries from public,anon,authenticated;
create policy backend_only on sfp_test.notify_members for select to service_role using (true);
create policy backend_only on sfp_test.deliveries for all to service_role using(true) with check(true);
grant select on sfp_test.notify_members to service_role;
grant select,insert,update on sfp_test.deliveries to service_role;

create function public.sfp_test_notices(bot text,ack bigint default null,delivered boolean default null) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result jsonb;
begin
 if bot is null or bot !~ '^[0-9]{5,15}$' then return '[]'::jsonb;end if;
 if ack is not null then
   update sfp_test.deliveries set state=case when delivered then 'sent' else 'unconfirmed' end, changed_at=now()
     where notice_id=ack and state='sending' and split_part(subject,':',2)=bot;
   return '[]'::jsonb;
 end if;
 with next_up as (
  select b.id,m.subject from sfp_test.inbox b join sfp_test.employees e on e.id=b.employee_id
   join sfp_test.members m on e.id=m.employee_id join sfp_test.notify_members n on n.subject=m.subject
   where m.active and e.active and m.kind='HOSTESS' and (m.expires is null or m.expires>now())
    and split_part(m.subject,':',2)=bot and b.seen is null and b.created>=n.enabled_at
    and b.created>now()-interval '1 hour' and not exists(select from sfp_test.deliveries t where t.notice_id=b.id)
   order by b.id limit 8 for update of b skip locked
 ), claimed as (
   insert into sfp_test.deliveries(notice_id,subject,state)
    select id,subject,'sending' from next_up on conflict do nothing returning notice_id,subject
 )
 select coalesce(jsonb_agg(jsonb_build_object('notice',c.notice_id,'recipient',split_part(c.subject,':',3),
   'kind',split_part(b.topic,'/',1))),'[]'::jsonb) into result from claimed c join sfp_test.inbox b on b.id=c.notice_id;
 return result;
end $$;
revoke all on function public.sfp_test_notices(text,bigint,boolean) from public,anon,authenticated;
grant execute on function public.sfp_test_notices(text,bigint,boolean) to service_role;
notify pgrst,'reload schema';
