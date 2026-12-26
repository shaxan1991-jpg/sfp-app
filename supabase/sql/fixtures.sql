-- Fictional test team. Supply the grade rates and hashed lab subjects privately.
insert into sfp_test.employees(display_name,code,team) values 
 ('Алина Демо','T01','IQOS'),('Роман Демо','T02','B&B'),('Малика Демо','T03','IQOS'),('Тимур Демо','T04','B&B');
insert into sfp_test.plans(employee_id,ym,grade,ecc,meet,ea,h,gt,tg,calls,yap)
select id,ym,case code when 'T01' then 'Уверенный' when 'T02' then 'Мастер' else 'Базовый' end,
 case team when 'IQOS' then 400 else 350 end,case team when 'IQOS' then 72 else 60 end,
 case team when 'IQOS' then 12 else 18 end,126,
 case code when 'T03' then 72 when 'T04' then null else 89 end,
 case code when 'T02' then 26 when 'T04' then null else 38 end,
 case code when 'T04' then null else 57 end,
 case code when 'T02' then 3 when 'T04' then null else 1 end
from sfp_test.employees cross join (values(date '2026-11-01'),(date '2026-12-01')) d(ym);
insert into sfp_test.kpi_daily(employee_id,work_date,source,ecc,meet,ea,hours,origin,saved_at)
select id,ym+n,'daily',case code when 'T01' then 17 when 'T02' then 14 when 'T03' then 16 else 12 end+(n%3),
 3+n%2,case when team='B&B' or n%2=0 then 1 else 0 end,6,'fixture',(ym+n+time '19:30') at time zone 'Asia/Tashkent'
 from sfp_test.employees cross join (values(date '2026-11-01'),(date '2026-12-01')) d(ym) cross join generate_series(0,29) n
 where n%7 not in (4,5) and (ym < '2026-12-01' or n<26);
insert into sfp_test.kpi_daily(employee_id,work_date,source,ecc,meet,ea,hours,origin,saved_at)
select id,cut,'official',sum(ecc)+2,sum(meet)-1,sum(ea),sum(hours),'official',(cut+1+time '10:10') at time zone 'Asia/Tashkent'
from sfp_test.employees cross join (values(date '2026-11-30'),(date '2026-12-12'),(date '2026-12-23')) z(cut)
join sfp_test.kpi_daily k on k.work_date between date_trunc('month',z.cut) and z.cut
where k.employee_id=id and (cut<'2026-12-01' or code<>'T04') group by id,cut;
insert into sfp_test.audit(employee_id,day,kind,origin,new_values,changed_at)
 select employee_id,work_date,source,origin,jsonb_build_object('ecc',ecc,'meet',meet,'ea',ea,'h',hours),saved_at from sfp_test.kpi_daily order by saved_at;
insert into sfp_test.coaching(employee_id,day,topic,note,due)
 select id,'2026-12-23','Открытые вопросы','На следующей встрече приведи два примера открытых вопросов. Объясни, как ты убедилась, что правильно поняла собеседника.','2026-12-30' from sfp_test.employees where code='T01';
