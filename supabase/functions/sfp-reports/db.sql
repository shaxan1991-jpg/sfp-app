create table sfp_private.integration (
 singleton boolean primary key default true check(singleton),
 bot_id text unique check(bot_id ~ '^[1-9][0-9]{4,14}$'),
 read_enabled boolean not null default false,
 accept_from timestamptz,
 check ((not read_enabled and accept_from is null) or bot_id is not null)
);
insert into sfp_private.integration default values;
create table sfp_private.receipts (
 update_id bigint primary key check(update_id>=0),
 message_id bigint not null check(message_id>0),
 staff_code text not null references sfp_private.staff(code),
 day date not null, sent_at timestamptz not null, changed_at timestamptz not null check(changed_at>=sent_at),
 received_at timestamptz not null default clock_timestamp(),
 ecc integer check(ecc between 0 and 100000),
 meet integer check(meet between 0 and 100000),
 ea integer check(ea between 0 and 100000),
 hours numeric check(hours between 0 and 24 and round(hours,2)=hours),
 check(num_nonnulls(ecc,meet,ea,hours)>0)
);
create index receipts_staff_day on sfp_private.receipts(staff_code,day,message_id desc,changed_at desc,update_id desc);
alter table sfp_private.integration enable row level security;
alter table sfp_private.receipts enable row level security;
revoke all on sfp_private.integration,sfp_private.receipts from public,anon,authenticated,service_role;
do $$begin
 if not exists(select from vault.secrets where name='sfp_report_hook_v1') then
 perform vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'),'sfp_report_hook_v1','SFP report webhook validation');
 end if;
end$$;

create function sfp_private.ingest_report(actor_id text, chat text, uid bigint, mid bigint, sent bigint, changed bigint, e int, m int, a int, h numeric)
returns text language plpgsql security invoker set search_path='' as $$
declare person text; stamp timestamptz:=to_timestamp(sent); d date:=(stamp at time zone 'Asia/Tashkent' - interval '1 hour')::date; cutoff timestamptz;
begin
 select accept_from into cutoff from sfp_private.integration where singleton for share;
 if cutoff is null or cutoff>clock_timestamp() then return 'offline'; end if;
 if stamp<cutoff or changed<sent or to_timestamp(changed)>clock_timestamp()+interval '60 seconds'
 or not exists (select from sfp_private.configuration where group_id=chat) then return 'ignored'; end if;
 select r.staff_code into person from sfp_private.roles r join sfp_private.staff s on s.code=r.staff_code
 where r.telegram_id=actor_id and r.kind='HOSTESS' and r.state='ready' and s.profile_started<=d for share of r;
 if not found then return 'ignored'; end if;
 insert into sfp_private.receipts(update_id,message_id,staff_code,day,sent_at,changed_at,ecc,meet,ea,hours)
 values(uid,mid,person,d,stamp,to_timestamp(changed),e,m,a,h)
 on conflict(update_id) do nothing;
 if not found then return 'duplicate'; end if;
 if num_nonnulls(e,m,a,h)<4 then return 'incomplete'; end if;
 return 'stored';
end $$;

create function sfp_private.my_month(actor_id text, first_day date)
returns jsonb language sql stable security invoker set search_path='' as $$
with me as (
 select r.staff_code as code from sfp_private.roles r where r.kind='HOSTESS' and r.state='ready'
 and r.telegram_id=actor_id and extract(day from first_day)=1
 and exists(select from sfp_private.integration where read_enabled)
), latest as (
 select distinct on(day) day,ecc,meet,ea,hours from sfp_private.receipts x join me on me.code=x.staff_code
 where day>=first_day and day<first_day+interval '1 month' and num_nonnulls(ecc,meet,ea,hours)=4
 order by day,message_id desc,changed_at desc,update_id desc
), history as (
 select work_date as day,source,ecc,meet,ea,hours from sfp_private.facts f join me on me.code=f.staff_code
 where work_date>=first_day and work_date<first_day+interval '1 month'
 and (source='official' or not exists(select from latest where latest.day=f.work_date))
 union all select day,'daily',ecc,meet,ea,hours from latest
)
select jsonb_build_object('month',to_char(first_day,'YYYY-MM'),
 'plan',(select jsonb_build_object('ecc',ecc,'meet',meet,'ea',ea,'hours',hours) from sfp_private.plans where staff_code=me.code and month_start=first_day),
 'daily',coalesce((select jsonb_agg(to_jsonb(x)-'source' order by day) from history x where source='daily'),'[]'::jsonb),
 'official',(select to_jsonb(x)-'source' from history x where source='official' order by day desc limit 1))
from me
$$;
revoke all on function sfp_private.ingest_report(text,text,bigint,bigint,bigint,bigint,int,int,int,numeric), sfp_private.my_month(text,date) from public,anon,authenticated,service_role;