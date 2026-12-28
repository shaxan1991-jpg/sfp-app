-- Run this complete file as one transaction in the T01/T02 demo lab. No external messages.
begin;set local role service_role;
do $check$
declare
 a text; f text; s text; v text; j text; other text; emp uuid;
 msg text:='Temporary coaching '||gen_random_uuid()::text;
 cmd jsonb:='{"action":"assign","month":"2026-12","date":"2026-12-28","due":"2026-12-29","note":"Demo only","rows":[{"id":"T01"}]}';
 file0 jsonb:='{"mime":"image/png","base64":"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="}';
 dashboard jsonb:='{"action":"dashboard","month":"2026-12"}';
 req jsonb; r jsonb; first_read text; first_mark text;
begin
 select subject into strict a from sfp_test.members where active and kind='ADMIN' and subject like 'lab:%' and expires is null;
 select subject into strict v from sfp_test.members where active and kind='OBSERVER' and subject like 'lab:%';
 select m.subject,e.id into strict f,emp from sfp_test.members m join sfp_test.employees e on e.id=m.employee_id where e.code='T01' and m.kind='HOSTESS' and m.active and m.subject like 'lab:%';
 select m.subject into strict s from sfp_test.members m join sfp_test.employees e on e.id=m.employee_id where e.code='T02' and m.kind='HOSTESS' and m.active and m.subject like 'lab:%';
 cmd:=cmd||jsonb_build_object('topic',msg,'file',file0);
 if public.sfp_test_request(f,cmd)->>'error' is distinct from 'DENIED'
    or public.sfp_test_request(v,cmd)->>'error' is distinct from 'DENIED' then raise exception 'assignment permissions';end if;
 if public.sfp_test_request(a,cmd||'{"rows":[{"id":"T01"},{"id":"T02"}]}'::jsonb)->>'error' is distinct from 'INVALID' then raise exception 'shared report';end if;
 r:=public.sfp_test_request(a,jsonb_set(cmd,'{file,base64}','"QQ=="'));
 if r->>'error' is distinct from 'INVALID' or exists(select from sfp_test.coaching where topic=msg) then raise exception 'orphan assignment after file failure';end if;

 r:=public.sfp_test_request(a,cmd);
 select job->>'id' into strict j from jsonb_array_elements(r->'jobs')job where job->>'topic'=msg and job->>'code'='T01';
 if not (r->'files' ? j) or (select count(*) from sfp_test.inbox where topic in ('job/'||j,'file/'||j) and employee_id=emp)<>1 then raise exception 'atomic assignment';end if;
 if public.sfp_test_request(a,cmd)->>'error' is distinct from 'CONFLICT' or (select count(*) from sfp_test.coaching where topic=msg)<>1 then raise exception 'duplicate';end if;
 r:=public.sfp_test_request(f,dashboard);
 if not (r->'files' ? j) or not exists(select from jsonb_array_elements(r->'jobs') job where job->>'id'=j) then raise exception 'recipient visibility';end if;
 r:=public.sfp_test_request(s,dashboard);
 if r->'files' ? j or exists(select from jsonb_array_elements(r->'jobs') job where job->>'id'=j)
    or exists(select from jsonb_array_elements(r->'messages') it where position(msg in it->>'message')>0) then raise exception 'wrong employee';end if;
 req:=dashboard||jsonb_build_object('action','download','job',j);
 if public.sfp_test_request(f,req)->>'base64' is distinct from file0->>'base64'
    or public.sfp_test_request(a,req)->>'base64' is distinct from file0->>'base64'
    or public.sfp_test_request(s,req)->>'error' is distinct from 'DENIED'
    or public.sfp_test_request(v,req)->>'error' is distinct from 'DENIED' then raise exception 'download permissions or bytes';end if;
 req:=req||'{"action":"confirm","step":"read"}'::jsonb;
 if public.sfp_test_request(s,req)->>'error' is distinct from 'DENIED'
    or public.sfp_test_request(a,req)->>'error' is distinct from 'DENIED'
    or public.sfp_test_request(v,req)->>'error' is distinct from 'DENIED'
    or public.sfp_test_request(f,req||'{"step":"uploaded"}'::jsonb)->>'error' is distinct from 'DENIED' then raise exception 'confirmation permissions';end if;
 r:=public.sfp_test_request(f,req);
 select acknowledged::text into strict first_read from sfp_test.coaching where id=j::uuid and self_reported is null;
 if first_read is null or exists(select from sfp_test.inbox where topic='job/'||j and seen is null) then raise exception 'reading not recorded';end if;
 perform public.sfp_test_request(f,req||'{"step":"uploaded"}'::jsonb);
 select self_reported::text into strict first_mark from sfp_test.coaching where id=j::uuid;
 perform public.sfp_test_request(f,req);
 perform public.sfp_test_request(f,req||'{"step":"uploaded"}'::jsonb);
 if first_mark is null or not exists(select from sfp_test.coaching where id=j::uuid and acknowledged::text=first_read and self_reported::text=first_mark) then raise exception 'duplicate confirmation';end if;
 r:=public.sfp_test_request(a,dashboard);
 if not exists(select from jsonb_array_elements(r->'jobs') job where job->>'id'=j and job->>'uploaded' is not null and job->>'read' is not null) then raise exception 'missing coordinator view';end if;

 cmd:=(cmd-'file')||jsonb_build_object('topic',msg||' later');
 r:=public.sfp_test_request(a,cmd);
 select job->>'id' into strict other from jsonb_array_elements(r->'jobs')job where job->>'topic'=cmd->>'topic';
 req:=req||jsonb_build_object('job',other);
 if public.sfp_test_request(f,req)->>'error' is distinct from 'DENIED'
    or public.sfp_test_request(f,req||'{"step":"uploaded"}'::jsonb)->>'error' is distinct from 'DENIED' then raise exception 'no attachment';end if;
 cmd:=dashboard||jsonb_build_object('action','attach','job',other)||file0;
 if public.sfp_test_request(s,cmd)->>'error' is distinct from 'DENIED'
    or public.sfp_test_request(a,cmd||jsonb_build_object('job',j))->>'error' is distinct from 'CONFLICT' then raise exception 'replace';end if;
 r:=public.sfp_test_request(a,cmd);
 if not (r->'files' ? other) or public.sfp_test_request(a,cmd)->>'error' is distinct from 'CONFLICT' then raise exception 'late attachment';end if;
 perform public.sfp_test_request(f,req);
 if not exists(select from sfp_test.coaching where id=other::uuid and acknowledged is not null and self_reported is null)
    or exists(select from sfp_test.inbox where topic in ('job/'||other,'file/'||other) and seen is null) then raise exception 'late receipt';end if;
end $check$;
select 'passed' as coaching_check;
rollback;
