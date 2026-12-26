-- Optional, for the four synthetic profiles only.
insert into sfp_test.schedule(employee_id,day,start_at,hours,place)
 select e.id,d::date,case when e.team='IQOS' then time '12:00' else time '13:00' end,6,
 case when extract(day from d)::int%2=0 then 'Учебная точка А' else 'Учебная точка Б' end
 from sfp_test.employees e cross join generate_series(date '2026-12-01',date '2026-12-31',interval '1 day') d
 where e.code in ('T01','T02','T03','T04') and e.display_name like '% Демо'
 and (extract(day from d)::int-1)%7 not in (4,5)
 on conflict do nothing;
insert into sfp_test.visit(employee_id,day,started,ended,place,source)
 select s.employee_id,s.day,(s.day+s.start_at) at time zone 'Asia/Tashkent',
 (s.day+s.start_at+interval '6 hours') at time zone 'Asia/Tashkent',s.place,'fixture'
 from sfp_test.schedule s join sfp_test.employees e on e.id=s.employee_id
 where s.day in ('2026-12-23','2026-12-24') and e.display_name like '% Демо';
insert into sfp_test.signals(employee_id,day,kind,marked,source)
 select employee_id,day,'live',started,'fixture' from sfp_test.visit where source='fixture' on conflict do nothing;
insert into sfp_test.article(category,title,body,audience) values
 ('standard','Начало и завершение визита','Учебный пример

1. На точке открой визит в Smartbol.
2. При смене локации заверши текущий визит и открой следующий.
3. В конце работы закрой последний визит и проверь часы.

Отметка в этом кабинете ведётся отдельно от Smartbol.','all'),
 ('brief','Как читать показатели за месяц','Учебный бриф

Официальный отчёт включает все дни до даты среза. Для текущего итога добавь только более поздние отчёты.

Например, 80 ECC по 20-е число и 6 ECC за 21-е дают 86 ECC. Зарплата считается по 80 ECC до нового среза.

Открой «Результаты» и сравни цифры на своей карточке.','all'),
 ('course','Открытые вопросы на практике','Учебное упражнение

Задай открытый вопрос и выслушай ответ. Уточни, что именно было сложно. Перескажи ответ своими словами и спроси, верно ли ты его понял.

На следующем обучении приведи два примера без имён и личных данных.','all');
insert into sfp_test.inbox(employee_id,topic,message,destination)
 select id,'welcome-v3','В библиотеке появился учебный бриф. Прочитай его и отметь ознакомление.','library' from sfp_test.employees where display_name like '% Демо' on conflict do nothing;
