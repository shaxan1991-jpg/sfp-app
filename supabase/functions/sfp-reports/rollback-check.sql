begin;
do $$
declare id1 text; id2 text; grp text; t bigint:=extract(epoch from timestamptz '2027-01-01 00:59:59+05'); r jsonb; outsider text; admin_id text;
begin
 select min(telegram_id),max(telegram_id) into id1,id2 from sfp_private.roles where kind='HOSTESS' and state='ready';
 select telegram_id into admin_id from sfp_private.roles where kind='ADMIN' and state='ready';
 select group_id into strict grp from sfp_private.configuration;
 if id1 is null or id1=id2 or admin_id is null then raise exception 'fixture'; end if;
 if sfp_private.my_month(id1,'2026-12-01') is not null or sfp_private.ingest_report(id1,grp,1,1,t,t,1,1,1,1)<>'offline' then raise exception 'offline'; end if;
 update sfp_private.integration set bot_id='100000',read_enabled=true,accept_from=to_timestamp(t-100);
 if sfp_private.my_month(admin_id,'2026-12-01') is not null or sfp_private.my_month('unknown','2026-12-01') is not null then raise exception 'denied'; end if;
 if sfp_private.ingest_report(id1,'wrong',1,1,t,t,1,1,1,1)<>'ignored' or sfp_private.ingest_report('other',grp,1,1,t,t,1,1,1,1)<>'ignored' or sfp_private.ingest_report(id1,grp,1,1,t-101,t,1,1,1,1)<>'ignored' then raise exception 'gate'; end if;
 if sfp_private.ingest_report(id1,grp,1,1,t,t,99991,5,0,7.5)<>'stored' or sfp_private.ingest_report(id1,grp,1,1,t,t,1,1,1,1)<>'duplicate' then raise exception 'replay'; end if;
 perform sfp_private.ingest_report(id1,grp,2,2,t+1,t+1,99992,1,0,0);
 perform sfp_private.ingest_report(id1,grp,3,2,t+1,t+2,99993,2,0,0);
 perform sfp_private.ingest_report(id1,grp,4,2,t+1,t+1,99992,1,0,0);
 if sfp_private.ingest_report(id1,grp,5,3,t+3,t+3,99994,0,0,null)<>'incomplete' then raise exception 'partial'; end if;
 r:=sfp_private.my_month(id1,'2026-12-01');
 if (r#>>'{daily,-1,ecc}')::int is distinct from 99991 or r#>>'{official,day}' is distinct from '2026-12-29' then raise exception 'dec'; end if;
 r:=sfp_private.my_month(id1,'2027-01-01');
 if (r#>>'{daily,0,ecc}')::int is distinct from 99993 or jsonb_array_length(r->'daily')<>1 or r->>'official' is not null then raise exception 'jan'; end if;
 if jsonb_array_length(sfp_private.my_month(id2,'2027-01-01')->'daily') is distinct from 0 then raise exception 'leak'; end if;
 update sfp_private.roles set telegram_id=null,state='disabled' where telegram_id=id1;
 if sfp_private.my_month(id1,'2027-01-01') is not null or sfp_private.ingest_report(id1,grp,6,4,t,t,1,1,1,1)<>'ignored' then raise exception 'disabled'; end if;
end $$;select count(*) as simulated from sfp_private.receipts;rollback;