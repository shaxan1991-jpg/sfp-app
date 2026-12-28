-- Run this complete file on the private test project with T01 and T02 and no active quiz.
-- Only creates transactional in-app fixtures. No messages leave the database.
begin;
set local role service_role;
do $quiz$
declare
a text; u1 text; u2 text; o text; r jsonb; t jsonb; qid uuid;
b jsonb:=jsonb_build_object('month',to_char(now() at time zone 'Asia/Tashkent','YYYY-MM'));
begin
 select subject into strict a from sfp_test.members where kind='ADMIN' and active and subject like 'lab:%' and expires is null;
 select subject into strict o from sfp_test.members where kind='OBSERVER' and active and subject like 'lab:%';
 select subject into strict u1 from sfp_test.members m join sfp_test.employees e on e.id=m.employee_id where e.code='T01' and m.active and m.subject like 'lab:%';
 select subject into strict u2 from sfp_test.members m join sfp_test.employees e on e.id=m.employee_id where e.code='T02' and m.active and m.subject like 'lab:%';
 if exists(select from sfp_test.quiz where deadline>now() and closed is null) then raise exception 'lab is busy';end if;
 t:=b||'{"action":"start","title":"QA: day boundary","minutes":10,"pass":80,"questions":[{"text":"Когда начинается отчётный день?","options":["01:00","02:00"],"correct":0}],"recipients":["T01","T02"]}';
 if public.sfp_test_request(o,t)->>'error' is distinct from 'DENIED' then raise exception 'observer edit';end if;
 r:=public.sfp_test_request(a,t);
 select id into strict qid from sfp_test.quiz where closed is null and deadline>now();
 if (select count(*) from sfp_test.attempt where quiz_id=qid)<>2 or (select count(*) from sfp_test.inbox where topic='quiz/'||qid)<>2 then raise exception 'participants';end if;
 if public.sfp_test_request(a,t)->>'error' is distinct from 'CONFLICT' then raise exception 'repeat start';end if;
 t:=b||jsonb_build_object('quiz',qid,'action','answer','index',0,'option',0);
 r:=public.sfp_test_request(u1,t);
 if r#>>'{quizzes,0,attempts,0,id}' is distinct from 'T01' or jsonb_array_length(r#>'{quizzes,0,attempts}') is distinct from 1 then raise exception 'personal attempt';end if;
 r:=public.sfp_test_request(u2,t||'{"option":1}');
 if r#>>'{quizzes,0,attempts,0,id}' is distinct from 'T02' then raise exception 'second attempt';end if;
 r:=public.sfp_test_request(u1,b||jsonb_build_object('quiz',qid,'action','finish'));
 if public.sfp_test_request(u1,t)->>'error' is distinct from 'CLOSED' then raise exception 'second submission';end if;
 r:=public.sfp_test_request(a,b||jsonb_build_object('quiz',qid,'action','end'));
 if public.sfp_test_request(u2,t)->>'error' is distinct from 'CLOSED' then raise exception 'answer after close';end if;
 if (select count(distinct answers->>'0') from sfp_test.attempt where quiz_id=qid)<>2 then raise exception 'mixed answers';end if;
end $quiz$;
select 'passed' as training_flow;
rollback;
