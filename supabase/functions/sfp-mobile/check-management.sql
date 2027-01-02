-- Fixture assumptions: immediately after migration, no January plans, revision 1. Run in an isolated copy.
begin;
do $test$
declare u text; req jsonb; result jsonb; staffcode text; old_data jsonb; sync jsonb; 
begin
 select telegram_id into strict u from sfp_private.roles where state='ready' and kind='ADMIN';
 old_data:=sfp_private.pilot_mobile_read(u,'2026-12-01')->'cards';
 req:='{"kind":"plans","month":"2027-01","rev":1,"rows":[{"code":"E1","values":[300,61,10,120.5]}]}';
 if sfp_private.coord_write('0',req) is not null then raise exception 'gate';end if;
 if (sfp_private.coord_write(u,req)->>'rev')::int is distinct from 2 then raise exception 'plans';end if;
 if sfp_private.coord_write(u,req)->>'error' is distinct from 'stale' then raise exception 'repeat';end if;
 result:=sfp_private.coord_write(u,'{"kind":"thresholds","rev":2,"month":"2027-01","rows":[{"code":"E1","values":[95,25,65,0]},{"code":"E2","values":[90,40,50,1]}]}');
 if result->>'error' is distinct from 'invalid' or exists(select from sfp_private.plans where staff_code='E1' and month_start='2027-01-01' and gt is not null) then raise exception 'atomic';end if;
 result:=sfp_private.coord_write(u,'{"kind":"thresholds","rev":2,"month":"2027-01","rows":[{"code":"E1","values":[95,25,65,0]}]}');
 if result->>'rev' is distinct from '3' then raise exception 'thresholds';end if;
 result:=sfp_private.coord_write(u,'{"kind":"official","date":"2027-01-01","month":"2027-01","rev":3,"rows":[{"code":"E1","values":[10,3,1,6]},{"code":"E2","values":[20,4,2,6]}]}');
 if result->>'rev' is distinct from '4' then raise exception 'official';end if;
 result:=sfp_private.coord_write(u,'{"kind":"add","rev":4,"month":"2027-01","team":"IQOS","name":"Тест откат","grade":"Мастер"}');
 if result->>'rev' is distinct from '5' or jsonb_array_length(sfp_private.pilot_mobile_read(u,'2027-01-01')->'cards')<>9 then raise exception 'add';end if;
 result:=sfp_private.coord_write(u,'{"kind":"archive","rev":5,"month":"2027-01","code":"N4"}');
 if result->>'rev' is distinct from '6' or jsonb_array_length(sfp_private.pilot_mobile_read(u,'2027-01-01')->'cards')<>8 then raise exception 'archive';end if;
 result:=sfp_private.coord_write(u,'{"kind":"restore","rev":6,"month":"2027-01","code":"N4"}');
 if result->>'rev' is distinct from '7' then raise exception 'restore';end if;
 sync:=sfp_private.coord_import('[["official","2027-01-01|E1","19","2","1","2"],["daily","2027-01-02|E1","20","5","1","6"],["shift","2027-01-02|E1","12:00","8","12:02","6","2","0","",""]]');
 if sync->>'changed' is distinct from '2' or sync->>'conflicts' is distinct from '1' or (select ecc from sfp_private.facts where work_date='2027-01-01' and staff_code='E1' and source='official')<>10 then raise exception 'sync';end if;
 if old_data is distinct from sfp_private.pilot_mobile_read(u,'2026-12-01')->'cards' then raise exception 'history';end if;
end $test$;
rollback;
